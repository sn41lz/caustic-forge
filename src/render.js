/** Pixel renderers and contouring shared by the canvas UI and the SVG report. */
import { range } from './metrics.js';

const encode = (v) => {
  const c = Math.min(1, Math.max(0, v));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};

/** Linear-light tint of the beam: warm white, or the approximate laser colour. */
export function beamTint(mode, wavelength) {
  if (mode !== 'wave') return [1, 0.8, 0.5];
  if (wavelength < 490) return [0.08, 0.22, 1];
  if (wavelength < 580) return [0.12, 1, 0.16];
  return [1, 0.09, 0.05];
}

/** Irradiance as RGBA. `peak` maps to full tint; anything brighter burns to white. */
export function renderScreen(image, peak, tint) {
  const out = new Uint8ClampedArray(image.length * 4);
  const floor = [0.0035, 0.0045, 0.006]; // unlit wall
  for (let i = 0; i < image.length; i++) {
    const v = image[i] / peak;
    const burn = Math.max(0, v - 1) * 0.8;
    for (let c = 0; c < 3; c++) out[4 * i + c] = encode(floor[c] + v * tint[c] + burn);
    out[4 * i + 3] = 255;
  }
  return out;
}

const PAPER = [246, 244, 238];
const INK = [20, 20, 18];

/** Target drawing as ink on paper. */
export function renderTarget(target) {
  const out = new Uint8ClampedArray(target.length * 4);
  for (let i = 0; i < target.length; i++) {
    for (let c = 0; c < 3; c++) out[4 * i + c] = PAPER[c] + (INK[c] - PAPER[c]) * target[i];
    out[4 * i + 3] = 255;
  }
  return out;
}

const LOW = [226, 221, 207];
const HIGH = [86, 108, 122];

/** Heightmap as a tinted, hill-shaded relief lit from the upper left. */
export function renderRelief(h, n, { shade = true } = {}) {
  const { min, max } = range(h);
  const span = max - min || 1;
  const out = new Uint8ClampedArray(n * n * 4);
  const gain = (0.16 * n) / span; // vertical exaggeration, relative to total relief
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const t = (h[i] - min) / span;
      let s = 1;
      if (shade) {
        const dx = (h[y * n + Math.min(n - 1, x + 1)] - h[y * n + Math.max(0, x - 1)]) * gain;
        const dy = (h[Math.min(n - 1, y + 1) * n + x] - h[Math.max(0, y - 1) * n + x]) * gain;
        s = 0.42 + 0.72 * Math.max(0, (0.5 * dx + 0.5 * dy + 0.8) / Math.sqrt(1 + dx * dx + dy * dy));
      }
      for (let c = 0; c < 3; c++) out[4 * i + c] = (LOW[c] + (HIGH[c] - LOW[c]) * t) * s;
      out[4 * i + 3] = 255;
    }
  }
  return out;
}

/** Round contour interval giving roughly `count` levels over `span`. */
export function contourInterval(span, count = 9) {
  if (!(span > 0)) return 0;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
}

/**
 * Marching-squares contours of an n x n cell-centred field. Returns a flat list
 * [x0, y0, x1, y1, ...] in unit-square coordinates.
 */
export function contours(h, n, interval) {
  const out = [];
  if (!(interval > 0)) return out;
  const u = (v) => (v + 0.5) / n;
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const a = h[y * n + x], b = h[y * n + x + 1], c = h[(y + 1) * n + x + 1], d = h[(y + 1) * n + x];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
      for (let k = Math.floor(lo / interval) + 1; k * interval < hi; k++) {
        const L = k * interval;
        const pts = [];
        if (a < L !== b < L) pts.push(u(x + (L - a) / (b - a)), u(y));
        if (b < L !== c < L) pts.push(u(x + 1), u(y + (L - b) / (c - b)));
        if (d < L !== c < L) pts.push(u(x + (L - d) / (c - d)), u(y + 1));
        if (a < L !== d < L) pts.push(u(x), u(y + (L - a) / (d - a)));
        for (let i = 0; i + 3 < pts.length; i += 4) out.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
      }
    }
  }
  return out;
}
