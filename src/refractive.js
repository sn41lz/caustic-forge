/**
 * Inverse caustic design in two stages.
 *
 *  1. Optimal transport. In the paraxial limit the ray map is X = x + grad(phi)
 *     with phi = (n - 1) f h, and energy conservation is the Monge-Ampere equation
 *         det(I + D^2 phi) = 1 / g(x + grad phi),
 *     g being the target irradiance. We iterate the Benamou-Froese-Oberman fixed
 *     point, each step being one Neumann Poisson solve by DCT. The target starts
 *     blurred and sharpens as the iteration proceeds.
 *  2. Gradient descent on the real thing. Adam descends the L2 image error through
 *     the exact Snell ray tracer (src/optics.js) using its hand-written adjoint.
 *     The surface is h = K w with K a Sobolev smoother, so updates stay smooth.
 */
import { DCT2D, gaussianSymbol, isPowerOfTwo } from './fft2d.js';
import { RayTracer, sampleSurface, sampleSurfaceCells } from './optics.js';
import { designIrradiance, pearson, psnr, range } from './metrics.js';

export const REFRACTIVE_DEFAULTS = Object.freeze({
  width: 60, // mm, square aperture
  base: 4, // mm, slab thickness under the relief
  ior: 1.49, // PMMA
  focal: 200, // mm, lens to screen
  ambient: 0.04, // background level of the design irradiance
  otSteps: 60,
  steps: 300, // total iterations, transport + descent
  rate: 0.3, // Adam step, as a fraction of the height that moves a ray one cell
});

export class RefractiveSolver {
  constructor(target, n, options = {}) {
    if (!isPowerOfTwo(n) || n < 16) throw new RangeError('grid must be a power of two >= 16');
    if (target.length !== n * n) throw new RangeError(`target must be ${n}x${n}`);
    this.kind = 'refractive';
    this.n = n;
    this.opt = { ...REFRACTIVE_DEFAULTS, ...options };
    const { width, focal, ior, base } = this.opt;
    if (!(width > 0 && base > 0 && focal > 0 && ior > 1)) {
      throw new RangeError('width, base and focal must be positive and ior > 1');
    }
    this.goal = designIrradiance(target, this.opt.ambient);
    this.dct = new DCT2D(n);
    this.tracer = new RayTracer({ n, width, focal, ior });
    this.phi = new Float64Array(n * n);
    this.rhs = new Float64Array(n * n);
    this.h = new Float64Array(n * n); // spline control heights, mm
    this.grad = new Float64Array(n * n);
    this.iteration = 0;
    this.phase = 'transport';
    this.#buildSymbols();
    this.image = this.tracer.forward(this.h);
  }

  get done() {
    return this.iteration >= this.opt.steps;
  }

  #buildSymbols() {
    const { n } = this;
    this.poisson = new Float64Array(n * n);
    this.sobolev = new Float64Array(n * n);
    this.unsmooth = new Float64Array(n * n);
    const lam = (k) => 2 - 2 * Math.cos((Math.PI * k) / n);
    const ell = 2.0; // smoothing length in cells
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const l = lam(x) + lam(y);
        // B-spline prefilter: makes the surface interpolate phi at cell centres.
        const pre = 1 / ((1 - lam(x) / 6) * (1 - lam(y) / 6));
        this.poisson[i] = l > 0 ? -1 / (l * n * n) : 0;
        this.sobolev[i] = 1 / (1 + ell * ell * l);
        this.unsmooth[i] = pre;
      }
    }
  }

  /** One solver iteration. Returns this.metrics(). */
  step() {
    if (this.iteration < this.opt.otSteps) this.#transportStep();
    else this.#descentStep();
    this.iteration++;
    this.image = this.tracer.forward(this.h);
    return this.metrics();
  }

  #transportStep() {
    const { n, phi, rhs } = this;
    const progress = this.iteration / Math.max(1, this.opt.otSteps - 1);
    const sigma = (n / 128) * (0.8 + 9 * (1 - progress) ** 2);
    const g = this.dct.filter(this.goal, gaussianSymbol(n, sigma));
    const n2 = n * n;
    let mean = 0;
    for (let y = 0; y < n; y++) {
      const ym = (y > 0 ? y - 1 : 0) * n, yc = y * n, yp = (y < n - 1 ? y + 1 : y) * n;
      for (let x = 0; x < n; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x < n - 1 ? x + 1 : x;
        const c = phi[yc + x];
        const dx = (phi[yc + xp] - phi[yc + xm]) * 0.5 * n;
        const dy = (phi[yp + x] - phi[ym + x]) * 0.5 * n;
        const xx = (phi[yc + xp] - 2 * c + phi[yc + xm]) * n2;
        const yy = (phi[yp + x] - 2 * c + phi[ym + x]) * n2;
        const xy = (phi[yp + xp] - phi[yp + xm] - phi[ym + xp] + phi[ym + xm]) * 0.25 * n2;
        const G = Math.max(1e-3, bilinear(g, n, x + dx * n, y + dy * n));
        const r = Math.sqrt((xx - yy) ** 2 + 4 * xy * xy + 4 / G) - 2;
        rhs[yc + x] = r;
        mean += r;
      }
    }
    mean /= n2;
    for (let i = 0; i < n2; i++) rhs[i] -= mean;
    const next = this.dct.filter(rhs, this.poisson);
    const relax = 0.7;
    for (let i = 0; i < n2; i++) phi[i] += relax * (next[i] - phi[i]);
    // Physical height from the transport potential (unit square -> mm).
    const { width, focal, ior } = this.opt;
    const toHeight = (width * width) / ((ior - 1) * focal);
    this.dct.filter(phi, this.unsmooth, this.h);
    for (let i = 0; i < n2; i++) this.h[i] *= toHeight;
    this.#ground();
  }

  #beginDescent() {
    const { n } = this;
    this.phase = 'descent';
    this.m = new Float64Array(n * n);
    this.v = new Float64Array(n * n);
    this.dw = new Float64Array(n * n);
    this.t = 0;
  }

  #descentStep() {
    if (this.phase !== 'descent') this.#beginDescent();
    const { n, opt, goal, image, grad, m, v, dw } = this;
    const total = Math.max(1, opt.steps - opt.otSteps);
    const progress = Math.min(1, this.t / total);
    const sigma = (n / 128) * (0.35 + 0.8 * (1 - progress) ** 2);
    const residual = new Float64Array(n * n);
    for (let i = 0; i < residual.length; i++) residual[i] = (2 / (n * n)) * (image[i] - goal[i]);
    this.dct.filter(residual, gaussianSymbol(n, sigma * Math.SQRT2), residual);
    this.tracer.backward(residual, grad);
    this.dct.filter(grad, this.sobolev, grad);
    // Step length in units of "ray displacement of a fraction of a pixel".
    const cell = opt.width / n;
    const lr = (opt.rate * cell * cell / ((opt.ior - 1) * opt.focal)) *
      (0.5 + 0.5 * Math.cos(Math.PI * progress) + 0.02);
    this.t++;
    const b1 = 0.9, b2 = 0.99;
    const c1 = 1 - b1 ** this.t, c2 = 1 - b2 ** this.t;
    let vmax = 0;
    for (let i = 0; i < grad.length; i++) {
      m[i] = b1 * m[i] + (1 - b1) * grad[i];
      v[i] = b2 * v[i] + (1 - b2) * grad[i] * grad[i];
      vmax += v[i];
    }
    const eps = 0.1 * Math.sqrt(vmax / grad.length / c2) + 1e-30;
    for (let i = 0; i < grad.length; i++) dw[i] = (m[i] / c1) / (Math.sqrt(v[i] / c2) + eps);
    this.dct.filter(dw, this.sobolev, dw);
    for (let i = 0; i < grad.length; i++) this.h[i] -= lr * dw[i];
    this.#ground();
  }

  /** Shift the relief so its lowest control point is z = 0 (the reference plane). */
  #ground() {
    const { min } = range(this.h);
    for (let i = 0; i < this.h.length; i++) this.h[i] -= min;
  }

  metrics(image = this.image, ledger = this.tracer.ledger) {
    const { min, max } = range(this.h);
    return {
      iteration: this.iteration,
      phase: this.phase,
      correlation: pearson(image, this.goal),
      psnr: psnr(image, this.goal),
      reliefMm: max - min,
      raysTraced: ledger.total,
      lightConserved: (ledger.screen + ledger.spill + ledger.tir) / ledger.total,
      lightOnScreen: ledger.screen / ledger.total,
    };
  }

  /** Relief sampled at cell centres, in mm. */
  heightmap(count = this.n) {
    return sampleSurfaceCells(this.h, this.n, count);
  }

  /** Relief sampled on a vertex grid including the lens edges, for meshing. */
  vertices(count) {
    return sampleSurface(this.h, this.n, count);
  }

  /**
   * Independent check: re-trace the finished surface with a denser ray grid than
   * the optimiser ever saw and measure the metrics on that.
   */
  validate(rays = 8 * this.n) {
    const { width, focal, ior } = this.opt;
    const tracer = new RayTracer({ n: this.n, rays, screen: this.n, width, focal, ior });
    const image = tracer.forward(this.h);
    return { image, metrics: { ...this.metrics(image, tracer.ledger), ...tracer.surfaceStats(this.h) } };
  }
}

function bilinear(a, n, x, y) {
  x = Math.min(n - 1, Math.max(0, x));
  y = Math.min(n - 1, Math.max(0, y));
  const x0 = Math.min(n - 2, Math.floor(x)), y0 = Math.min(n - 2, Math.floor(y));
  const tx = x - x0, ty = y - y0, i = y0 * n + x0;
  return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + n] * (1 - tx) + a[i + n + 1] * tx) * ty;
}
