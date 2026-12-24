/** Pearson correlation coefficient of two equally sized arrays (0 if either is constant). */
export function pearson(a, b) {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    saa += x * x; sbb += y * y; sab += x * y;
  }
  const d = Math.sqrt(saa * sbb);
  return d > 1e-12 * n ? sab / d : 0;
}

/** PSNR in dB of `img` against `ref`, with the peak taken as max(ref). */
export function psnr(img, ref) {
  let mse = 0, peak = 0;
  for (let i = 0; i < ref.length; i++) {
    const d = img[i] - ref[i];
    mse += d * d;
    if (ref[i] > peak) peak = ref[i];
  }
  mse /= ref.length;
  return mse > 0 ? 10 * Math.log10((peak * peak) / mse) : Infinity;
}

export function range(a) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < min) min = a[i];
    if (a[i] > max) max = a[i];
  }
  return { min, max };
}

export function mean(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

/**
 * Turn a [0, 1] drawing into a design irradiance with mean 1 (the lens can only
 * move light, not create it). `ambient` is the residual background level: a
 * smooth lens cannot make a region perfectly black without tearing.
 */
export function designIrradiance(target, ambient) {
  const out = new Float64Array(target.length);
  let sum = 0;
  for (let i = 0; i < out.length; i++) {
    const t = Math.min(1, Math.max(0, target[i]));
    out[i] = ambient + (1 - ambient) * t;
    sum += out[i];
  }
  if (!(sum > 0)) return out.fill(1);
  const s = out.length / sum;
  for (let i = 0; i < out.length; i++) out[i] *= s;
  return out;
}
