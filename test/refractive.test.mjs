import test from 'node:test';
import assert from 'node:assert/strict';
import { RefractiveSolver } from '../src/refractive.js';
import { makeTarget } from '../src/targets.js';
import { solve } from './helpers.mjs';

for (const preset of ['heart', 'star']) {
  test(`caustic solver converges on ${preset} and conserves light`, () => {
    const n = 128;
    const s = new RefractiveSolver(makeTarget({ preset }, n), n);
    const start = solve(s);
    const { image, metrics: m } = s.validate(); // 16x more rays than the optimiser used
    assert.equal(start.correlation, 0);
    assert.ok(m.correlation > 0.99, `r = ${m.correlation}`);
    assert.ok(m.psnr > start.psnr + 15, `PSNR ${start.psnr} -> ${m.psnr}`);
    assert.equal(m.lightConserved, 1);
    assert.equal(m.lightOnScreen, 1);
    assert.ok(Math.abs(image.reduce((a, b) => a + b, 0) / image.length - 1) < 1e-9);
    assert.ok(m.reliefMm > 0.5 && m.reliefMm < 10);
    assert.ok(m.maxSlopeDeg < 20);
  });
}

test('descent through the exact ray tracer improves on transport alone', () => {
  const n = 64, target = makeTarget({ preset: 'star' }, n);
  const transport = new RefractiveSolver(target, n, { steps: 60 });
  const full = new RefractiveSolver(target, n);
  solve(transport);
  solve(full);
  assert.ok(full.validate().metrics.psnr > transport.validate().metrics.psnr + 3);
});

test('a uniform target leaves the slab flat', () => {
  const s = new RefractiveSolver(new Float64Array(32 * 32).fill(1), 32, { steps: 70 });
  solve(s);
  assert.ok(s.metrics().reliefMm < 1e-9);
});

test('relief scales as width squared over throw in the paraxial regime', () => {
  const relief = (options) => {
    const s = new RefractiveSolver(makeTarget({ preset: 'ring' }, 32), 32, { steps: 60, ...options });
    solve(s);
    return s.metrics().reliefMm;
  };
  const ratio = relief({ width: 30, focal: 1000 }) / relief({ width: 60, focal: 2000 });
  assert.ok(Math.abs(ratio - 0.5) < 1e-9);
});

test('invalid designs are rejected', () => {
  assert.throws(() => new RefractiveSolver(new Float64Array(100), 10), RangeError);
  assert.throws(() => new RefractiveSolver(new Float64Array(100), 16), RangeError);
  assert.throws(() => new RefractiveSolver(new Float64Array(256), 16, { ior: 1 }), RangeError);
});
