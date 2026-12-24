/**
 * Scalar wave optics: a phase-only mask designed by Wirtinger gradient descent.
 *
 * A unit plane wave crosses a thin phase mask phi(x, y). The field at distance z
 * is computed with the band-limited angular spectrum method,
 *     U_z = F^-1 { H F { exp(i phi) } },
 *     H(u, v) = exp(2 pi i z sqrt(1/lambda^2 - u^2 - v^2)),
 * on a grid zero-padded to twice the aperture so that light leaving the window
 * is not wrapped back in. Adam minimises the amplitude error against the target.
 */
import { fft2d, isPowerOfTwo } from './fft2d.js';
import { designIrradiance, pearson, psnr } from './metrics.js';

export const WAVE_DEFAULTS = Object.freeze({
  wavelength: 532, // nm
  pitch: 8, // um, mask pixel
  distance: 12, // mm, mask to screen
  ior: 1.49, // relief material, only used to convert phase to height
  ambient: 0, // diffraction can reach true black
  steps: 200,
  rate: 0.3, // rad
});

/** Angular-spectrum propagator on an m x m grid. All lengths in mm. */
export class AngularSpectrum {
  constructor(m, pitch, wavelength, z) {
    this.m = m;
    this.hr = new Float64Array(m * m);
    this.hi = new Float64Array(m * m);
    const k = 1 / wavelength;
    const du = 1 / (m * pitch);
    // Matsushima & Shimobaba (2009): beyond this frequency H itself is aliased.
    this.bandLimit = k / Math.sqrt((2 * du * z) ** 2 + 1);
    this.nyquist = 1 / (2 * pitch);
    for (let y = 0; y < m; y++) {
      const v = (y < m / 2 ? y : y - m) * du;
      for (let x = 0; x < m; x++) {
        const u = (x < m / 2 ? x : x - m) * du;
        const w2 = k * k - u * u - v * v;
        if (w2 <= 0 || Math.abs(u) > this.bandLimit || Math.abs(v) > this.bandLimit) continue;
        // Drop the constant phase k z: it is unobservable and costs precision.
        const phase = -2 * Math.PI * z * ((u * u + v * v) / (Math.sqrt(w2) + k));
        this.hr[y * m + x] = Math.cos(phase);
        this.hi[y * m + x] = Math.sin(phase);
      }
    }
  }

  /** Propagate in place; `adjoint` applies the conjugate transpose. */
  apply(re, im, adjoint = false) {
    const { m, hr, hi } = this;
    fft2d(re, im, m);
    const s = adjoint ? -1 : 1;
    for (let i = 0; i < re.length; i++) {
      const a = re[i], b = im[i], c = hr[i], d = s * hi[i];
      re[i] = a * c - b * d;
      im[i] = a * d + b * c;
    }
    fft2d(re, im, m, true);
  }
}

export class WaveSolver {
  constructor(target, n, options = {}) {
    if (!isPowerOfTwo(n) || n < 16) throw new RangeError('grid must be a power of two >= 16');
    if (target.length !== n * n) throw new RangeError(`target must be ${n}x${n}`);
    this.kind = 'wave';
    this.phase = 'descent';
    this.n = n;
    this.opt = { ...WAVE_DEFAULTS, ...options };
    const { wavelength, pitch, distance, ior } = this.opt;
    if (!(wavelength > 0 && pitch > 0 && distance > 0 && ior > 1)) {
      throw new RangeError('wavelength, pitch and distance must be positive and ior > 1');
    }
    this.goal = designIrradiance(target, this.opt.ambient);
    this.amplitude = this.goal.map(Math.sqrt);
    this.prop = new AngularSpectrum(2 * n, pitch * 1e-3, wavelength * 1e-6, distance);
    this.phi = new Float64Array(n * n);
    this.m1 = new Float64Array(n * n);
    this.m2 = new Float64Array(n * n);
    this.re = new Float64Array(4 * n * n);
    this.im = new Float64Array(4 * n * n);
    this.image = new Float64Array(n * n);
    this.iteration = 0;
    this.#forward();
  }

  get done() {
    return this.iteration >= this.opt.steps;
  }

  /** Recompute the screen after `phi` has been edited from outside. */
  refresh() {
    this.#forward();
  }

  #forward() {
    const { n, re, im, phi, image } = this;
    const m = 2 * n, o = n / 2;
    re.fill(0);
    im.fill(0);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const p = (y + o) * m + x + o;
        re[p] = Math.cos(phi[y * n + x]);
        im[p] = Math.sin(phi[y * n + x]);
      }
    }
    this.prop.apply(re, im);
    let total = 0, inside = 0;
    for (let i = 0; i < re.length; i++) total += re[i] * re[i] + im[i] * im[i];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const p = (y + o) * m + x + o;
        const v = re[p] * re[p] + im[p] * im[p];
        image[y * n + x] = v;
        inside += v;
      }
    }
    this.energy = { propagated: total / (n * n), window: inside / (n * n) };
  }

  /** Current loss, sum over the window of (|U| - a)^2 / n^2. */
  loss() {
    let s = 0;
    for (let i = 0; i < this.image.length; i++) s += (Math.sqrt(this.image[i]) - this.amplitude[i]) ** 2;
    return s / this.image.length;
  }

  /** dLoss/dphi for the current phase, by Wirtinger calculus. Consumes the field. */
  gradient() {
    const { n, re, im, phi, amplitude } = this;
    const m = 2 * n, o = n / 2;
    // dL/dU* = (|U| - a) U / |U| in the window, 0 outside.
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < m; x++) {
        const p = y * m + x;
        const wx = x - o, wy = y - o;
        if (wx < 0 || wy < 0 || wx >= n || wy >= n) { re[p] = im[p] = 0; continue; }
        const mag = Math.hypot(re[p], im[p]);
        const s = 1 - amplitude[wy * n + wx] / Math.max(mag, 1e-9);
        re[p] *= s;
        im[p] *= s;
      }
    }
    this.prop.apply(re, im, true);
    const g = new Float64Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const p = (y + o) * m + x + o;
        const c = Math.cos(phi[y * n + x]), s = Math.sin(phi[y * n + x]);
        // dL/dphi = 2 Re( conj(i e^{i phi}) * dL/dE* )
        g[y * n + x] = (2 / (n * n)) * (c * im[p] - s * re[p]);
      }
    }
    return g;
  }

  step() {
    const { phi, m1, m2, opt } = this;
    const g = this.gradient();
    this.iteration++;
    const b1 = 0.9, b2 = 0.99;
    const c1 = 1 - b1 ** this.iteration, c2 = 1 - b2 ** this.iteration;
    const lr = opt.rate * (0.52 + 0.48 * Math.cos(Math.PI * Math.min(1, this.iteration / opt.steps)));
    for (let i = 0; i < phi.length; i++) {
      m1[i] = b1 * m1[i] + (1 - b1) * g[i];
      m2[i] = b2 * m2[i] + (1 - b2) * g[i] * g[i];
      phi[i] -= (lr * (m1[i] / c1)) / (Math.sqrt(m2[i] / c2) + 1e-12);
    }
    this.#forward();
    return this.metrics();
  }

  /** Phase wrapped to [0, 2 pi). */
  wrappedPhase() {
    const T = 2 * Math.PI;
    return this.phi.map((p) => {
      const w = p - T * Math.floor(p / T);
      return w >= T ? 0 : w;
    });
  }

  /** Physical relief lambda phi / (2 pi (n - 1)), in mm. */
  heightmap() {
    const k = (this.opt.wavelength * 1e-6) / (2 * Math.PI * (this.opt.ior - 1));
    return this.wrappedPhase().map((p) => p * k);
  }

  metrics() {
    const h = this.heightmap();
    return {
      iteration: this.iteration,
      phase: this.phase,
      correlation: pearson(this.image, this.goal),
      psnr: psnr(this.image, this.goal),
      reliefMm: h.reduce((a, b) => Math.max(a, b), 0) - h.reduce((a, b) => Math.min(a, b), Infinity),
      raysTraced: 0,
      lightConserved: this.energy.propagated,
      lightOnScreen: this.energy.window,
    };
  }

  validate() {
    return { image: this.image.slice(), metrics: this.metrics() };
  }
}
