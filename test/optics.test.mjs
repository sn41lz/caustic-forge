import test from 'node:test';
import assert from 'node:assert/strict';
import { RayTracer, criticalSlope, deflectionFactor, fresnelT, refract, sampleSurfaceCells, traceSection } from '../src/optics.js';
import { finiteDifference, noise } from './helpers.mjs';

const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const N_PMMA = 1.49;

test('normal incidence passes straight through', () => {
  assert.deepEqual(refract([0, 0, 1], [0, 0, 1], N_PMMA, 1), [0, 0, 1]);
  close(deflectionFactor(0, N_PMMA), N_PMMA - 1, 1e-15);
});

test('refraction obeys n1 sin(i) = n2 sin(t), stays unit length and in plane', () => {
  for (const deg of [5, 20, 40]) {
    const i = (deg * Math.PI) / 180;
    const t = refract([Math.sin(i), 0, Math.cos(i)], [0, 0, 1], N_PMMA, 1);
    close(t[0], N_PMMA * Math.sin(i), 1e-14);
    close(t[1], 0, 0);
    close(Math.hypot(...t), 1, 1e-14);
  }
});

test('total internal reflection starts at the critical angle', () => {
  const c = Math.asin(1 / N_PMMA);
  const at = (i) => refract([Math.sin(i), 0, Math.cos(i)], [0, 0, 1], N_PMMA, 1);
  assert.ok(at(c - 1e-6));
  assert.equal(at(c + 1e-6), null);
  close(Math.atan(criticalSlope(N_PMMA)), c, 1e-14);
  assert.ok(Number.isFinite(deflectionFactor((criticalSlope(N_PMMA) - 1e-6) ** 2, N_PMMA)));
  assert.ok(Number.isNaN(deflectionFactor((criticalSlope(N_PMMA) + 1e-6) ** 2, N_PMMA)));
});

test('closed-form ray map equals the vector form of Snell for tilted facets', () => {
  for (const [p, q] of [[0.1, 0], [-0.3, 0.2], [0.05, -0.7]]) {
    const l = Math.hypot(p, q, 1);
    const t = refract([0, 0, 1], [-p / l, -q / l, 1 / l], N_PMMA, 1);
    const k = deflectionFactor(p * p + q * q, N_PMMA);
    close(t[0] / t[2], k * p, 1e-13);
    close(t[1] / t[2], k * q, 1e-13);
  }
});

test('spherical lens focuses where theory says, including spherical aberration', () => {
  const R = 100;
  const crossing = (r) => {
    const slope = -r / Math.sqrt(R * R - r * r);
    return -r / (deflectionFactor(slope * slope, N_PMMA) * slope); // axial distance from the surface point
  };
  close(crossing(0.01), R / (N_PMMA - 1), 1e-4); // paraxial focal length
  for (const r of [10, 30, 60]) {
    const i = Math.asin(r / R);
    const t = Math.asin((N_PMMA * r) / R);
    close(crossing(r), r / Math.tan(t - i), 1e-9);
  }
  assert.ok(crossing(60) < crossing(10)); // marginal rays focus short
});

test('a parabolic spline surface brings its central rays to a point', () => {
  const n = 64, width = 40, focal = 400, f0 = focal * (N_PMMA - 1);
  const ctrl = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = ((x + 0.5) / n - 0.5) * width, v = ((y + 0.5) / n - 0.5) * width;
      ctrl[y * n + x] = -(u * u + v * v) / (2 * f0);
    }
  }
  for (const r of traceSection(ctrl, { n, width, focal, ior: N_PMMA }, 64).slice(16, 48)) {
    close(r.X, width / 2, 0.05);
    close(r.Y, width / 2, 0.05);
  }
});

test('Fresnel transmittance at normal incidence', () => {
  close(fresnelT(1, 1, 1.5), 0.96, 1e-14);
  close(fresnelT(1, 1.5, 1), 0.96, 1e-14);
  assert.equal(fresnelT(0.1, 1.5, 1), 0);
});

test('spline sampling reproduces a constant exactly', () => {
  for (const v of sampleSurfaceCells(new Float64Array(256).fill(2.5), 16, 40)) close(v, 2.5, 1e-14);
});

test('a flat slab gives a uniform screen and every ray is accounted for', () => {
  const tr = new RayTracer({ n: 32, width: 60, focal: 200, ior: N_PMMA });
  for (const v of tr.forward(new Float64Array(32 * 32))) close(v, 1, 1e-12);

  // A violent surface: some rays miss the screen, some are totally reflected.
  const image = tr.forward(noise(32 * 32, 9).map((v) => 6 * v));
  const { screen, spill, tir, total } = tr.ledger;
  assert.ok(spill > 0 && tir > 0);
  assert.equal(screen + spill + tir, total);
  close(image.reduce((a, b) => a + b, 0) / image.length, screen / total, 1e-12);
});

test('reverse-mode gradient matches finite differences', () => {
  const n = 16;
  const tr = new RayTracer({ n, width: 30, focal: 90, ior: N_PMMA });
  const h = noise(n * n, 11).map((v, i) => 0.15 * v + 0.8 * Math.cos(i / 40));
  const w = noise(n * n, 12);
  const loss = (c) => tr.forward(c).reduce((s, v, i) => s + v * w[i], 0);
  loss(h);
  const g = tr.backward(w, new Float64Array(n * n));
  const scale = Math.max(...g.map(Math.abs));
  for (const k of [0, 15, 37, 120, 136, 200, 255]) {
    close(g[k], finiteDifference(loss, h, k, 1e-7), 1e-4 * scale);
  }
});
