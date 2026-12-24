import test from 'node:test';
import assert from 'node:assert/strict';
import { AngularSpectrum, WaveSolver } from '../src/wave.js';
import { makeTarget } from '../src/targets.js';
import { finiteDifference, noise, solve } from './helpers.mjs';

test('propagation is unitary and undone by its adjoint', () => {
  const m = 64;
  const prop = new AngularSpectrum(m, 8e-3, 532e-6, 5);
  assert.ok(prop.bandLimit > prop.nyquist);
  const re = noise(m * m, 1), im = noise(m * m, 2);
  const a = re.slice(), b = im.slice();
  const e = (x, y) => x.reduce((s, v, i) => s + v * v + y[i] * y[i], 0);
  prop.apply(a, b);
  assert.ok(Math.abs(e(a, b) / e(re, im) - 1) < 1e-12);
  prop.apply(a, b, true);
  assert.ok(a.every((v, i) => Math.abs(v - re[i]) < 1e-12));
});

test('a Gaussian beam spreads by the textbook amount', () => {
  const m = 256, pitch = 8e-3, lambda = 532e-6, w0 = 0.1, z = 60;
  const re = new Float64Array(m * m), im = new Float64Array(m * m);
  const at = (i) => (i - m / 2) * pitch;
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) re[y * m + x] = Math.exp(-(at(x) ** 2 + at(y) ** 2) / (w0 * w0));
  }
  new AngularSpectrum(m, pitch, lambda, z).apply(re, im);
  let power = 0, second = 0;
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) {
      const I = re[y * m + x] ** 2 + im[y * m + x] ** 2;
      power += I;
      second += I * at(x) ** 2;
    }
  }
  const measured = 2 * Math.sqrt(second / power);
  const expected = w0 * Math.sqrt(1 + ((z * lambda) / (Math.PI * w0 * w0)) ** 2);
  assert.ok(Math.abs(measured / expected - 1) < 1e-3, `${measured} vs ${expected}`);
});

test('Wirtinger gradient matches finite differences', () => {
  const n = 16;
  const at = (phi) => {
    const s = new WaveSolver(makeTarget({ preset: 'ring' }, n), n, { distance: 2 });
    s.phi.set(phi);
    s.refresh();
    return s;
  };
  const phi = noise(n * n, 5).map((v) => 3 * v);
  const g = at(phi).gradient();
  const scale = Math.max(...g.map(Math.abs));
  for (const k of [0, 40, 119, 136, 255]) {
    assert.ok(Math.abs(g[k] - finiteDifference((p) => at(p).loss(), phi, k, 1e-5)) < 1e-6 * scale);
  }
});

test('hologram solver converges on the heart', () => {
  const n = 64;
  const s = new WaveSolver(makeTarget({ preset: 'heart' }, n), n, { distance: 6 });
  const start = solve(s);
  const m = s.metrics();
  assert.ok(m.correlation > 0.97, `r = ${m.correlation}`);
  assert.ok(m.psnr > start.psnr + 8, `PSNR ${start.psnr} -> ${m.psnr}`);
  assert.ok(Math.abs(m.lightConserved - 1) < 1e-9);
  assert.ok(m.lightOnScreen > 0.6 && m.lightOnScreen < 1);
  for (const p of s.wrappedPhase()) assert.ok(p >= 0 && p < 2 * Math.PI);
  assert.ok(m.reliefMm * 1e6 <= 532 / 0.49);
});
