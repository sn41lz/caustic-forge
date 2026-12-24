/**
 * Procedural targets. Each is a function inside(x, y) on the unit square (y down)
 * rasterised with supersampling, so the same shapes work in Node and the browser
 * without a canvas. Text uses a small built-in stroke font.
 */

/** Rasterise a coverage function to an n x n Float64Array in [0, 1]. */
export function rasterise(inside, n, ss = 4) {
  const out = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let c = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          if (inside((x + (i + 0.5) / ss) / n, (y + (j + 0.5) / ss) / n)) c++;
        }
      }
      out[y * n + x] = c / (ss * ss);
    }
  }
  return out;
}

function heart(x, y) {
  const u = (x - 0.5) / 0.29;
  const v = (0.53 - y) / 0.29;
  const a = u * u + v * v - 1;
  return a * a * a - u * u * v * v * v <= 0;
}

function star(x, y) {
  const u = x - 0.5, v = y - 0.52;
  const r = Math.hypot(u, v);
  const sector = (2 * Math.PI) / 5;
  let a = Math.atan2(u, -v);
  a = Math.abs(a - sector * Math.round(a / sector));
  // Straight edge between an outer tip (angle 0) and an inner notch (sector / 2).
  const R = 0.38, q = 0.381966 * R; // regular pentagram
  const bx = q * Math.cos(sector / 2), by = q * Math.sin(sector / 2);
  const px = r * Math.cos(a), py = r * Math.sin(a);
  return (bx - R) * py - by * (px - R) >= 0;
}

function ring(x, y) {
  const r = Math.hypot(x - 0.5, y - 0.5);
  return r > 0.24 && r < 0.34;
}

function slits(x, y) {
  return Math.abs(y - 0.5) < 0.32 && Math.abs(Math.abs(x - 0.5) - 0.14) < 0.05;
}

function spiral(x, y) {
  const u = x - 0.5, v = y - 0.5;
  const r = Math.hypot(u, v);
  const pitch = 0.135, turns = 2.6;
  const a = Math.atan2(v, u) / (2 * Math.PI);
  const k = Math.round(r / pitch - a);
  const t = k + a; // turns along the arm nearest to this point
  return t > 0.15 && t < turns && Math.abs(r - pitch * t) < 0.029;
}

export const PRESETS = Object.freeze({ heart, star, ring, slits, spiral });

// ---------------------------------------------------------------------------
// Stroke font. Glyphs live in a box of width w and height 6, y down.
// 'L' polylines take x,y pairs; 'A' arcs take cx,cy,rx,ry,startDeg,endDeg
// (0 deg = +x, 90 deg = +y, i.e. clockwise on screen).
const L = (...p) => {
  const out = [];
  for (let i = 0; i < p.length; i += 2) out.push([p[i], p[i + 1]]);
  return out;
};
const A = (cx, cy, rx, ry, a0, a1) => {
  const steps = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 12));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
};
const G = (w, ...strokes) => ({ w, strokes });

const FONT = {
  A: G(4, L(0, 6, 2, 0, 4, 6), L(0.7, 4, 3.3, 4)),
  B: G(3.6, L(2, 0, 0, 0, 0, 6, 2.1, 6), L(0, 2.8, 2.1, 2.8), A(2, 1.4, 1.4, 1.4, -90, 90), A(2.1, 4.4, 1.5, 1.6, -90, 90)),
  C: G(4, A(2.2, 3, 2.2, 3, -45, -315)),
  D: G(4, L(1.6, 0, 0, 0, 0, 6, 1.6, 6), A(1.6, 3, 2.4, 3, -90, 90)),
  E: G(3.4, L(3.4, 0, 0, 0, 0, 6, 3.4, 6), L(0, 3, 2.8, 3)),
  F: G(3.4, L(3.4, 0, 0, 0, 0, 6), L(0, 3, 2.8, 3)),
  G: G(4.2, A(2.2, 3, 2.2, 3, -45, -360), L(4.4, 3.2, 2.6, 3.2)),
  H: G(3.8, L(0, 0, 0, 6), L(3.8, 0, 3.8, 6), L(0, 3, 3.8, 3)),
  I: G(0, L(0, 0, 0, 6)),
  J: G(3, L(3, 0, 3, 4.5), A(1.5, 4.5, 1.5, 1.5, 0, 165)),
  K: G(3.8, L(0, 0, 0, 6), L(3.7, 0, 0, 3.6), L(1.4, 2.5, 3.8, 6)),
  L: G(3.2, L(0, 0, 0, 6, 3.2, 6)),
  M: G(4.8, L(0, 6, 0, 0, 2.4, 4, 4.8, 0, 4.8, 6)),
  N: G(4, L(0, 6, 0, 0, 4, 6, 4, 0)),
  O: G(4.4, A(2.2, 3, 2.2, 3, 0, 360)),
  P: G(3.6, L(0, 6, 0, 0, 2, 0), L(0, 3.4, 2, 3.4), A(2, 1.7, 1.6, 1.7, -90, 90)),
  Q: G(4.4, A(2.2, 3, 2.2, 3, 0, 360), L(2.7, 4.2, 4.4, 6.2)),
  R: G(3.7, L(0, 6, 0, 0, 2, 0), L(0, 3.2, 2, 3.2), A(2, 1.6, 1.6, 1.6, -90, 90), L(1.8, 3.2, 3.7, 6)),
  S: G(3.6, A(1.8, 1.5, 1.7, 1.5, -30, -270), A(1.8, 4.5, 1.8, 1.5, -90, 150)),
  T: G(4, L(0, 0, 4, 0), L(2, 0, 2, 6)),
  U: G(3.8, L(0, 0, 0, 4.1), A(1.9, 4.1, 1.9, 1.9, 180, 0), L(3.8, 4.1, 3.8, 0)),
  V: G(4, L(0, 0, 2, 6, 4, 0)),
  W: G(5.6, L(0, 0, 1.4, 6, 2.8, 1.4, 4.2, 6, 5.6, 0)),
  X: G(4, L(0, 0, 4, 6), L(4, 0, 0, 6)),
  Y: G(4, L(0, 0, 2, 3, 4, 0), L(2, 3, 2, 6)),
  Z: G(3.8, L(0, 0, 3.8, 0, 0, 6, 3.8, 6)),
  0: G(3.8, A(1.9, 3, 1.9, 3, 0, 360)),
  1: G(1.6, L(0, 1.3, 1.6, 0, 1.6, 6)),
  2: G(3.6, A(1.8, 1.8, 1.8, 1.8, -170, 35), L(3.27, 2.83, 0, 6, 3.6, 6)),
  3: G(3.6, A(1.7, 1.5, 1.6, 1.5, -150, 90), A(1.7, 4.4, 1.9, 1.6, -90, 150)),
  4: G(4, L(3, 6, 3, 0, 0, 4.2, 4, 4.2)),
  5: G(3.6, L(3.3, 0, 0.5, 0, 0.2, 2.7), A(1.7, 4.1, 1.9, 1.9, -138, 145)),
  6: G(3.6, A(1.8, 4.1, 1.8, 1.9, 0, 360), L(0.05, 3.7, 2.6, 0)),
  7: G(3.6, L(0, 0, 3.6, 0, 1.2, 6)),
  8: G(3.6, A(1.8, 1.45, 1.5, 1.45, 0, 360), A(1.8, 4.45, 1.8, 1.55, 0, 360)),
  9: G(3.6, A(1.8, 1.9, 1.8, 1.9, 0, 360), L(3.55, 2.3, 1, 6)),
  '+': G(3.4, L(0, 3, 3.4, 3), L(1.7, 1.3, 1.7, 4.7)),
  '-': G(2.6, L(0, 3, 2.6, 3)),
  '=': G(3.2, L(0, 2.1, 3.2, 2.1), L(0, 4.1, 3.2, 4.1)),
  '.': G(0, L(0, 6, 0, 5.99)),
  '!': G(0, L(0, 0, 0, 3.9), L(0, 6, 0, 5.99)),
  '?': G(3.2, A(1.6, 1.6, 1.6, 1.6, -170, 60), L(2.4, 2.99, 1.6, 4), L(1.6, 6, 1.6, 5.99)),
  '/': G(2.6, L(0, 6, 2.6, 0)),
  '&': G(4, L(4, 6, 0.9, 2.2), A(1.9, 1.3, 1.2, 1.3, 140, 400), L(2.8, 2.15, 0.7, 3.6), A(1.6, 4.5, 1.6, 1.5, -125, -325)),
  ' ': G(1.6),
};

export const MAX_TEXT = 6;
export const SUPPORTED_CHARS = Object.keys(FONT).join('');

/** Rasterise short text, scaled to fill the frame. Unknown characters throw. */
export function textTarget(text, n) {
  const chars = [...String(text).trim().toUpperCase()];
  if (chars.length === 0) throw new RangeError('text is empty');
  if (chars.length > MAX_TEXT) throw new RangeError(`text is limited to ${MAX_TEXT} characters`);
  const gap = 2.1;
  const segs = [];
  let pen = 0;
  for (const ch of chars) {
    const g = Object.hasOwn(FONT, ch) ? FONT[ch] : null;
    if (!g) throw new RangeError(`unsupported character "${ch}" (available: ${SUPPORTED_CHARS})`);
    for (const s of g.strokes) {
      for (let i = 1; i < s.length; i++) segs.push([pen + s[i - 1][0], s[i - 1][1], pen + s[i][0], s[i][1]]);
    }
    pen += g.w + gap;
  }
  const textWidth = pen - gap;
  const half = 0.55; // stroke half-width in font units
  const scale = Math.min(0.74 / (textWidth + 2 * half), 0.52 / (6 + 2 * half));
  const ox = 0.5 - (textWidth * scale) / 2;
  const oy = 0.5 - 3 * scale;
  return rasterise((x, y) => {
    const u = (x - ox) / scale, v = (y - oy) / scale;
    for (const [ax, ay, bx, by] of segs) {
      const dx = bx - ax, dy = by - ay;
      const t = Math.min(1, Math.max(0, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy)));
      if ((u - ax - t * dx) ** 2 + (v - ay - t * dy) ** 2 < half * half) return true;
    }
    return false;
  }, n);
}

/** Target by preset name, or any short text via { preset: 'text', text }. */
export function makeTarget({ preset = 'heart', text = 'HI' } = {}, n = 128) {
  if (preset === 'text') return textTarget(text, n);
  if (!Object.hasOwn(PRESETS, preset)) {
    throw new RangeError(`unknown preset "${preset}" (available: ${Object.keys(PRESETS).join(', ')}, text)`);
  }
  return rasterise(PRESETS[preset], n);
}

/** Convert RGBA pixels (e.g. canvas ImageData) to a luminance target. */
export function targetFromRGBA(rgba, invert = false) {
  const out = new Float64Array(rgba.length / 4);
  let min = 1, max = 0;
  for (let i = 0; i < out.length; i++) {
    const a = rgba[4 * i + 3] / 255;
    const l = (0.2126 * rgba[4 * i] + 0.7152 * rgba[4 * i + 1] + 0.0722 * rgba[4 * i + 2]) / 255;
    out[i] = l * a;
    if (out[i] < min) min = out[i];
    if (out[i] > max) max = out[i];
  }
  const s = max - min > 1e-6 ? 1 / (max - min) : 0;
  for (let i = 0; i < out.length; i++) {
    const v = (out[i] - min) * s;
    out[i] = invert ? 1 - v : v;
  }
  return out;
}
