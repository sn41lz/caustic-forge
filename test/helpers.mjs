/** Deterministic pseudo-random values in [-1, 1). */
export function noise(count, seed = 1) {
  let s = seed * 2654435761 >>> 0;
  return Float64Array.from({ length: count }, () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return (s / 2 ** 31) - 1;
  });
}

/** Run a solver to completion and return its first metrics. */
export function solve(solver) {
  const start = solver.metrics();
  while (!solver.done) solver.step();
  return start;
}

/** Central finite difference of f with respect to x[k]. */
export function finiteDifference(f, x, k, eps) {
  const a = x.slice(), b = x.slice();
  a[k] += eps;
  b[k] -= eps;
  return (f(a) - f(b)) / (2 * eps);
}
