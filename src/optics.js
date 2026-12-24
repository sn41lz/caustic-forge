/**
 * Exact geometric optics of a plano-freeform slab, and its adjoint.
 *
 * Geometry (all lengths in mm). A collimated beam travels along +z, enters the
 * flat face of the slab at normal incidence (no deviation), and leaves through
 * the sculpted face z = h(x, y) into air. The screen is the plane z = f, with
 * z = 0 at the lowest point of the relief.
 *
 * With p = grad h, q = |p|^2 and s = sqrt(1 - (n^2 - 1) q), Snell's law gives
 *
 *     X = x + (f - h) k(q) p,      k(q) = (n - s) / (s + n q)
 *
 * This is exact: no thin-lens or paraxial step (k -> n - 1 is that limit).
 * Total internal reflection occurs when (n^2 - 1) q >= 1.
 */

/** Refract unit direction `d` at a surface with unit normal `N` (vector Snell). */
export function refract(d, N, n1, n2) {
  let [nx, ny, nz] = N;
  let cosI = d[0] * nx + d[1] * ny + d[2] * nz;
  if (cosI < 0) {
    nx = -nx; ny = -ny; nz = -nz;
    cosI = -cosI;
  }
  const eta = n1 / n2;
  const sin2T = eta * eta * (1 - cosI * cosI);
  if (sin2T > 1) return null; // total internal reflection
  const g = Math.sqrt(1 - sin2T) - eta * cosI;
  return [eta * d[0] + g * nx, eta * d[1] + g * ny, eta * d[2] + g * nz];
}

/** Closed-form lateral deflection factor k(q), or NaN under total internal reflection. */
export function deflectionFactor(q, n) {
  const s2 = 1 - (n * n - 1) * q;
  if (s2 <= 0) return NaN;
  const s = Math.sqrt(s2);
  return (n - s) / (s + n * q);
}

/** Largest surface slope |grad h| that still transmits light. */
export function criticalSlope(n) {
  return 1 / Math.sqrt(n * n - 1);
}

/** Unpolarised Fresnel transmittance through one interface (cosI on the n1 side). */
export function fresnelT(cosI, n1, n2) {
  const sin2T = (n1 / n2) ** 2 * (1 - cosI * cosI);
  if (sin2T >= 1) return 0;
  const cosT = Math.sqrt(1 - sin2T);
  const rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
  const rp = (n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI);
  return 1 - 0.5 * (rs * rs + rp * rp);
}

/**
 * 1-D table of uniform cubic B-spline weights for `count` samples.
 * Control points sit at cell centres (i + 1/2) / n and are mirrored at the
 * edges, so the surface is C2 with zero normal slope along the lens border.
 */
function splineTable(n, positions) {
  const count = positions.length;
  const idx = new Int32Array(count * 4);
  const w = new Float64Array(count * 4);
  const d = new Float64Array(count * 4);
  for (let r = 0; r < count; r++) {
    const u = positions[r] * n - 0.5;
    const i0 = Math.floor(u);
    const t = u - i0;
    const m = 1 - t;
    for (let k = 0; k < 4; k++) {
      let i = i0 - 1 + k;
      if (i < 0) i = -1 - i;
      if (i >= n) i = 2 * n - 1 - i;
      idx[r * 4 + k] = i;
    }
    w[r * 4] = (m * m * m) / 6;
    w[r * 4 + 1] = (3 * t * t * t - 6 * t * t + 4) / 6;
    w[r * 4 + 2] = (3 * m * m * m - 6 * m * m + 4) / 6;
    w[r * 4 + 3] = (t * t * t) / 6;
    d[r * 4] = (-m * m) / 2;
    d[r * 4 + 1] = (3 * t * t - 4 * t) / 2;
    d[r * 4 + 2] = (-3 * m * m + 4 * m) / 2;
    d[r * 4 + 3] = (t * t) / 2;
  }
  return { count, idx, w, d };
}

const mids = (count) => Float64Array.from({ length: count }, (_, i) => (i + 0.5) / count);

/** Sample the spline surface on a `count` x `count` vertex grid including the edges. */
export function sampleSurface(ctrl, n, count) {
  const tab = splineTable(n, Float64Array.from({ length: count }, (_, i) => i / (count - 1)));
  return tensorEval(ctrl, n, tab, tab.w, tab.w);
}

/** Sample the spline surface at the centres of a `count` x `count` cell grid. */
export function sampleSurfaceCells(ctrl, n, count) {
  const tab = splineTable(n, mids(count));
  return tensorEval(ctrl, n, tab, tab.w, tab.w);
}

/**
 * Trace `count` rays entering along the horizontal line y = `at` * width.
 * Used for the bench drawings. Returns [{ x, h, X, Y }] in mm; X is NaN under TIR.
 */
export function traceSection(ctrl, { n, width, focal, ior }, count, at = 0.5) {
  const tx = splineTable(n, mids(count));
  const ty = splineTable(n, [at]);
  const dot = (r, wx, wy) => {
    let s = 0;
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) s += wy[j] * wx[4 * r + i] * ctrl[ty.idx[j] * n + tx.idx[4 * r + i]];
    }
    return s;
  };
  return Array.from({ length: count }, (_, r) => {
    const x = ((r + 0.5) / count) * width;
    const h = dot(r, tx.w, ty.w);
    const p = (dot(r, tx.d, ty.w) * n) / width;
    const q = (dot(r, tx.w, ty.d) * n) / width;
    const k = (focal - h) * deflectionFactor(p * p + q * q, ior);
    return { x, h, X: x + k * p, Y: at * width + k * q };
  });
}

/** Evaluate sum_ij c_ij By_i(y) Bx_j(x) on the table's tensor grid. */
function tensorEval(c, n, tab, wx, wy, tmp, out) {
  const { count: R, idx } = tab;
  tmp ??= new Float64Array(n * R);
  out ??= new Float64Array(R * R);
  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let r = 0, p = 0; r < R; r++, p += 4) {
      tmp[y * R + r] =
        c[o + idx[p]] * wx[p] + c[o + idx[p + 1]] * wx[p + 1] +
        c[o + idx[p + 2]] * wx[p + 2] + c[o + idx[p + 3]] * wx[p + 3];
    }
  }
  for (let r = 0, p = 0; r < R; r++, p += 4) {
    const a = idx[p] * R, b = idx[p + 1] * R, e = idx[p + 2] * R, f = idx[p + 3] * R;
    const wa = wy[p], wb = wy[p + 1], we = wy[p + 2], wf = wy[p + 3];
    const o = r * R;
    for (let x = 0; x < R; x++) {
      out[o + x] = tmp[a + x] * wa + tmp[b + x] * wb + tmp[e + x] * we + tmp[f + x] * wf;
    }
  }
  return out;
}

/** Transpose of tensorEval: accumulates into `c`. */
function tensorAdjoint(v, n, tab, wx, wy, tmp, c) {
  const { count: R, idx } = tab;
  tmp.fill(0);
  for (let r = 0; r < R; r++) {
    const o = r * R;
    for (let k = r * 4; k < r * 4 + 4; k++) {
      const a = idx[k] * R;
      const w = wy[k];
      for (let x = 0; x < R; x++) tmp[a + x] += v[o + x] * w;
    }
  }
  for (let y = 0; y < n; y++) {
    const o = y * n;
    for (let r = 0, p = 0; r < R; r++, p += 4) {
      const t = tmp[y * R + r];
      c[o + idx[p]] += t * wx[p];
      c[o + idx[p + 1]] += t * wx[p + 1];
      c[o + idx[p + 2]] += t * wx[p + 2];
      c[o + idx[p + 3]] += t * wx[p + 3];
    }
  }
}

/**
 * Differentiable forward renderer: spline surface -> Snell refraction ->
 * bilinear splatting onto a `screen` x `screen` irradiance map.
 *
 * Irradiance is normalised so that the undisturbed beam has value 1. Every ray
 * ends up in exactly one ledger entry: on screen, spilled past its edge, or
 * totally internally reflected.
 */
export class RayTracer {
  constructor({ n, rays = 2 * n, screen = n, width, focal, ior }) {
    Object.assign(this, { n, rays, screen, width, focal, ior });
    this.tab = splineTable(n, mids(rays));
    const m = rays * rays;
    this.H = new Float64Array(m);
    this.P = new Float64Array(m);
    this.Q = new Float64Array(m);
    this.X = new Float64Array(m);
    this.Y = new Float64Array(m);
    this.tmp = new Float64Array(n * rays);
    this.image = new Float64Array(screen * screen);
    this.ledger = { screen: 0, spill: 0, tir: 0, total: m };
  }

  /** Trace all rays through control heights `ctrl` (mm). Returns the irradiance map. */
  forward(ctrl) {
    const { n, rays: R, screen: S, width: W, focal, ior, tab, H, P, Q, X, Y, tmp, image } = this;
    tensorEval(ctrl, n, tab, tab.w, tab.w, tmp, H);
    tensorEval(ctrl, n, tab, tab.d, tab.w, tmp, P);
    tensorEval(ctrl, n, tab, tab.w, tab.d, tmp, Q);
    image.fill(0);
    const slope = n / W; // spline derivatives are per cell; convert to mm/mm
    const toPx = S / W;
    const a2 = ior * ior - 1;
    const e = (S * S) / (R * R);
    let onScreen = 0, spill = 0, tir = 0;
    for (let j = 0, i = 0; j < R; j++) {
      const y = ((j + 0.5) / R) * W;
      for (let k = 0; k < R; k++, i++) {
        const p = P[i] * slope;
        const q = Q[i] * slope;
        P[i] = p;
        Q[i] = q;
        const g = p * p + q * q;
        const s2 = 1 - a2 * g;
        if (s2 <= 1e-9) { tir++; X[i] = NaN; continue; }
        const s = Math.sqrt(s2);
        const D = (focal - H[i]) * (ior - s) / (s + ior * g);
        const u = (((k + 0.5) / R) * W + D * p) * toPx;
        const v = (y + D * q) * toPx;
        if (!(u >= 0 && u <= S && v >= 0 && v <= S)) { spill++; X[i] = NaN; continue; }
        X[i] = u;
        Y[i] = v;
        onScreen++;
        const fx = u - 0.5, fy = v - 0.5;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy;
        const x0 = ix < 0 ? 0 : ix, x1 = ix + 1 >= S ? S - 1 : ix + 1;
        const y0 = (iy < 0 ? 0 : iy) * S, y1 = (iy + 1 >= S ? S - 1 : iy + 1) * S;
        image[y0 + x0] += e * (1 - tx) * (1 - ty);
        image[y0 + x1] += e * tx * (1 - ty);
        image[y1 + x0] += e * (1 - tx) * ty;
        image[y1 + x1] += e * tx * ty;
      }
    }
    this.ledger = { screen: onScreen, spill, tir, total: R * R };
    return image;
  }

  /**
   * Reverse mode. Given dL/dImage for the last forward() call, accumulate
   * dL/dctrl into `grad` (zeroed first). Destroys the cached ray state.
   */
  backward(dImage, grad) {
    const { n, rays: R, screen: S, width: W, focal, ior, tab, H, P, Q, X, Y, tmp } = this;
    const slope = n / W;
    const toPx = S / W;
    const a2 = ior * ior - 1;
    const e = (S * S) / (R * R);
    for (let i = 0; i < R * R; i++) {
      if (Number.isNaN(X[i])) { H[i] = P[i] = Q[i] = 0; continue; }
      const fx = X[i] - 0.5, fy = Y[i] - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy;
      const x0 = ix < 0 ? 0 : ix, x1 = ix + 1 >= S ? S - 1 : ix + 1;
      const y0 = (iy < 0 ? 0 : iy) * S, y1 = (iy + 1 >= S ? S - 1 : iy + 1) * S;
      const a = dImage[y0 + x0], b = dImage[y0 + x1], c = dImage[y1 + x0], d = dImage[y1 + x1];
      // dL/dX, dL/dY in 1/mm
      const gx = e * toPx * ((b - a) * (1 - ty) + (d - c) * ty);
      const gy = e * toPx * ((c - a) * (1 - tx) + (d - b) * tx);
      const p = P[i], q = Q[i];
      const g = p * p + q * q;
      const s = Math.sqrt(1 - a2 * g);
      const den = s + ior * g;
      const k = (ior - s) / den;
      const ds = -a2 / (2 * s);
      const dk = (-ds - k * (ds + ior)) / den; // dk/dq
      const L = focal - H[i];
      const dot = gx * p + gy * q;
      H[i] = -k * dot;
      P[i] = L * (k * gx + 2 * dk * p * dot) * slope;
      Q[i] = L * (k * gy + 2 * dk * q * dot) * slope;
    }
    grad.fill(0);
    tensorAdjoint(H, n, tab, tab.w, tab.w, tmp, grad);
    tensorAdjoint(P, n, tab, tab.d, tab.w, tmp, grad);
    tensorAdjoint(Q, n, tab, tab.w, tab.d, tmp, grad);
    return grad;
  }

  /** Slope and Fresnel statistics of the surface (independent of the screen). */
  surfaceStats(ctrl) {
    const { n, width: W, ior, tab, P, Q, tmp } = this;
    tensorEval(ctrl, n, tab, tab.d, tab.w, tmp, P);
    tensorEval(ctrl, n, tab, tab.w, tab.d, tmp, Q);
    let maxQ = 0, T = 0;
    const entry = fresnelT(1, 1, ior);
    for (let i = 0; i < P.length; i++) {
      const g = (P[i] * P[i] + Q[i] * Q[i]) * (n / W) ** 2;
      if (g > maxQ) maxQ = g;
      T += entry * fresnelT(1 / Math.sqrt(1 + g), ior, 1);
    }
    return { maxSlopeDeg: (Math.atan(Math.sqrt(maxQ)) * 180) / Math.PI, fresnelTransmission: T / P.length };
  }
}
