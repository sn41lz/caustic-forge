/**
 * Radix-2 FFT, 2-D FFT and 2-D DCT-II. No dependencies; Float64 throughout.
 *
 * Conventions
 *   forward  X[k] = sum_n x[n] exp(-2 pi i k n / N)
 *   inverse  x[n] = (1/N) sum_k X[k] exp(+2 pi i k n / N)
 * so inverse(forward(x)) == x and Parseval reads sum|x|^2 = (1/N) sum|X|^2.
 */

export function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

const plans = new Map();

function planFor(n) {
  let plan = plans.get(n);
  if (plan) return plan;
  if (!isPowerOfTwo(n)) throw new RangeError(`FFT length must be a power of two, got ${n}`);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2 || 1);
  const sin = new Float64Array(n / 2 || 1);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  plan = { rev, cos, sin };
  plans.set(n, plan);
  return plan;
}

/** In-place 1-D complex FFT of the `n` samples starting at `offset`. */
export function fft1d(re, im, inverse = false, n = re.length, offset = 0) {
  const { rev, cos, sin } = planFor(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const a = offset + i;
      const b = offset + j;
      const tr = re[a]; re[a] = re[b]; re[b] = tr;
      const ti = im[a]; im[a] = im[b]; im[b] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const stride = n / size;
    for (let k = 0; k < half; k++) {
      const wr = cos[k * stride];
      const wi = sign * sin[k * stride];
      for (let a = offset + k; a < offset + n; a += size) {
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  if (inverse) {
    const s = 1 / n;
    for (let i = offset; i < offset + n; i++) {
      re[i] *= s;
      im[i] *= s;
    }
  }
}

/** Transpose a square n x n array in place, in cache-friendly blocks. */
function transpose(a, n) {
  const B = 16;
  for (let bi = 0; bi < n; bi += B) {
    for (let bj = bi; bj < n; bj += B) {
      const iMax = Math.min(bi + B, n);
      const jMax = Math.min(bj + B, n);
      for (let i = bi; i < iMax; i++) {
        for (let j = Math.max(bj, i + 1); j < jMax; j++) {
          const p = i * n + j;
          const q = j * n + i;
          const t = a[p]; a[p] = a[q]; a[q] = t;
        }
      }
    }
  }
}

/** In-place 2-D FFT of a square n x n row-major complex array. */
export function fft2d(re, im, n, inverse = false) {
  if (re.length !== n * n || im.length !== n * n) {
    throw new RangeError(`fft2d expects ${n}x${n} arrays`);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let row = 0; row < n; row++) fft1d(re, im, inverse, n, row * n);
    transpose(re, n);
    transpose(im, n);
  }
}

/**
 * 2-D DCT-II on an n x n cell-centred grid, computed through n-point FFTs
 * (Makhoul's reordering). The DCT diagonalises every operator we need under
 * mirror (Neumann) boundaries: the Laplacian, Gaussian blur, Sobolev smoothing.
 */
export class DCT2D {
  constructor(n) {
    planFor(n);
    this.n = n;
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.tc = new Float64Array(n);
    this.ts = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      this.tc[k] = Math.cos((Math.PI * k) / (2 * n));
      this.ts[k] = Math.sin((Math.PI * k) / (2 * n));
    }
    this.buf = new Float64Array(n * n);
  }

  forward(a) {
    const { n, re, im, tc, ts } = this;
    for (let pass = 0; pass < 2; pass++) {
      for (let row = 0; row < n; row++) {
        const o = row * n;
        for (let i = 0; i < n / 2; i++) {
          re[i] = a[o + 2 * i];
          re[n - 1 - i] = a[o + 2 * i + 1];
        }
        im.fill(0);
        fft1d(re, im);
        for (let k = 0; k < n; k++) a[o + k] = re[k] * tc[k] + im[k] * ts[k];
      }
      transpose(a, n);
    }
    return a;
  }

  inverse(a) {
    const { n, re, im, tc, ts } = this;
    for (let pass = 0; pass < 2; pass++) {
      for (let row = 0; row < n; row++) {
        const o = row * n;
        for (let k = 0; k < n; k++) {
          const p = a[o + k];
          const q = k === 0 ? 0 : -a[o + n - k];
          re[k] = p * tc[k] - q * ts[k];
          im[k] = p * ts[k] + q * tc[k];
        }
        fft1d(re, im, true);
        for (let i = 0; i < n / 2; i++) {
          a[o + 2 * i] = re[i];
          a[o + 2 * i + 1] = re[n - 1 - i];
        }
      }
      transpose(a, n);
    }
    return a;
  }

  /** out = C^-1 diag(symbol) C src. `symbol` is indexed [ky * n + kx]. */
  filter(src, symbol, out = new Float64Array(src.length)) {
    const { buf } = this;
    buf.set(src);
    this.forward(buf);
    for (let i = 0; i < buf.length; i++) buf[i] *= symbol[i];
    this.inverse(buf);
    out.set(buf);
    return out;
  }
}

/** Fourier symbol of a Gaussian blur with standard deviation `sigma` samples. */
export function gaussianSymbol(n, sigma) {
  const s = new Float64Array(n * n);
  const c = -0.5 * sigma * sigma * (Math.PI / n) ** 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) s[y * n + x] = Math.exp(c * (x * x + y * y));
  }
  return s;
}
