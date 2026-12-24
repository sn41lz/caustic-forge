import test from 'node:test';
import assert from 'node:assert/strict';
import { heightfieldToSTL, inspectSTL, triangleCount } from '../src/stl.js';
import { RefractiveSolver } from '../src/refractive.js';
import { buildLens } from '../src/session.js';
import { makeTarget } from '../src/targets.js';
import { designIrradiance, pearson } from '../src/metrics.js';
import { refract } from '../src/optics.js';
import { noise, solve } from './helpers.mjs';

test('mesh is a closed, consistently oriented solid with the exact triangle count', () => {
  for (const N of [2, 5, 33]) {
    const bytes = heightfieldToSTL(noise(N * N, N).map((v) => 1 + v), { N, width: 60, base: 4 });
    const expected = 2 * (2 * (N - 1) ** 2 + 4 * (N - 1));
    const r = inspectSTL(bytes);
    assert.equal(triangleCount(N), expected);
    assert.equal(r.triangles, expected);
    assert.equal(bytes.length, 84 + 50 * expected);
    assert.ok(r.finite && r.watertight);
    assert.equal(r.openEdges, 0); // every directed edge has its reverse
    assert.equal(r.repeatedEdges, 0); // and is used once
    assert.equal(r.eulerCharacteristic, 2); // topologically a sphere
    assert.equal(r.badNormals, 0);
    assert.ok(r.volumeMm3 > 0);
  }
});

test('a flat slab has the right volume and size', () => {
  const r = inspectSTL(heightfieldToSTL(new Float64Array(81), { N: 9, width: 60, base: 4 }));
  assert.ok(Math.abs(r.volumeMm3 - 60 * 60 * 4) < 1e-6);
  assert.deepEqual(r.bounds, { min: [0, 0, 0], max: [60, 60, 4] });
});

test('header does not look like ASCII STL', () => {
  const bytes = heightfieldToSTL(new Float64Array(4), { N: 2, width: 1, base: 1 });
  assert.notEqual(String.fromCharCode(...bytes.subarray(0, 5)), 'solid');
});

test('the audit notices a missing or flipped triangle', () => {
  const good = heightfieldToSTL(new Float64Array(16), { N: 4, width: 10, base: 2 });
  const cut = good.slice(0, good.length - 50);
  new DataView(cut.buffer).setUint32(80, triangleCount(4) - 1, true);
  assert.equal(inspectSTL(cut).watertight, false);

  const flipped = good.slice();
  const a = flipped.slice(84 + 12, 84 + 24);
  flipped.copyWithin(84 + 12, 84 + 24, 84 + 36);
  flipped.set(a, 84 + 24);
  assert.equal(inspectSTL(flipped).watertight, false);
});

test('non-finite or hole-making heights are refused', () => {
  const o = { N: 2, width: 1, base: 1 };
  assert.throws(() => heightfieldToSTL([0, NaN, 0, 0], o), RangeError);
  assert.throws(() => heightfieldToSTL([0, 0, Infinity, 0], o), RangeError);
  assert.throws(() => heightfieldToSTL([0, 0, 0, -1], o), RangeError);
});

test('rays traced through the exported STL facets draw the target, unmirrored, on a wall', () => {
  // Independent of the solver's renderer: reads triangles back from the file.
  const n = 64, focal = 200, base = 4, ior = 1.49, width = 60;
  const target = makeTarget({ preset: 'text', text: 'F4' }, n);
  const s = new RefractiveSolver(target, n, { focal, base, ior, width });
  solve(s);
  const { bytes, audit } = buildLens(s, { vertices: 257 });
  const view = new DataView(bytes.buffer);
  const wall = new Float64Array(n * n);
  for (let t = 0; t < audit.triangles; t++) {
    const f = Array.from({ length: 12 }, (_, i) => view.getFloat32(84 + 50 * t + 4 * i, true));
    if (f[2] < 0.1) continue; // keep the sculpted face only
    const d = refract([0, 0, 1], f.slice(0, 3), ior, 1);
    const c = [0, 1, 2].map((a) => (f[3 + a] + f[6 + a] + f[9 + a]) / 3);
    const flight = (base + focal - c[2]) / d[2];
    const X = c[0] + d[0] * flight, Y = c[1] + d[1] * flight;
    // Viewer beside the lamp, looking along +z with +y up: right is -x.
    const col = Math.floor(((width - X) / width) * n), row = Math.floor(((width - Y) / width) * n);
    if (col >= 0 && row >= 0 && col < n && row < n) wall[row * n + col]++;
  }
  const goal = designIrradiance(target, 0);
  assert.ok(pearson(wall, goal) > 0.93, `r = ${pearson(wall, goal)}`);
  const mirrored = wall.map((_, i) => wall[Math.floor(i / n) * n + n - 1 - (i % n)]);
  assert.ok(pearson(mirrored, goal) < 0.6);
});
