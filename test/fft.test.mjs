import test from 'node:test';
import assert from 'node:assert/strict';
import { DCT2D, fft1d, fft2d, gaussianSymbol } from '../src/fft2d.js';
import { noise } from './helpers.mjs';

const maxDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);
const energy = (re, im) => re.reduce((s, v, i) => s + v * v + im[i] * im[i], 0);

test('fft1d matches a direct DFT', () => {
  const n = 32;
  const re = noise(n, 1), im = noise(n, 2);
  const fr = re.slice(), fi = im.slice();
  fft1d(fr, fi);
  for (let k = 0; k < n; k++) {
    let sr = 0, si = 0;
    for (let i = 0; i < n; i++) {
      const a = (-2 * Math.PI * k * i) / n;
      sr += re[i] * Math.cos(a) - im[i] * Math.sin(a);
      si += re[i] * Math.sin(a) + im[i] * Math.cos(a);
    }
    assert.ok(Math.hypot(sr - fr[k], si - fi[k]) < 1e-11);
  }
});

test('fft2d round trip restores the input and satisfies Parseval', () => {
  const n = 64;
  const re = noise(n * n, 3), im = noise(n * n, 4);
  const fr = re.slice(), fi = im.slice();
  fft2d(fr, fi, n);
  const e = energy(re, im);
  assert.ok(Math.abs(energy(fr, fi) / (n * n) - e) < 1e-10 * e);
  fft2d(fr, fi, n, true);
  assert.ok(maxDiff(fr, re) < 1e-12);
  assert.ok(maxDiff(fi, im) < 1e-12);
});

test('fft2d puts a plane wave in the expected (row, column) bin', () => {
  const n = 16, kx = 3, ky = 5;
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      re[y * n + x] = Math.cos((2 * Math.PI * (kx * x + ky * y)) / n);
      im[y * n + x] = Math.sin((2 * Math.PI * (kx * x + ky * y)) / n);
    }
  }
  fft2d(re, im, n);
  assert.ok(Math.abs(re[ky * n + kx] - n * n) < 1e-9);
  assert.ok(Math.abs(energy(re, im) - n ** 4) < 1e-6);
});

test('DCT-II matches its definition, inverts, and blurs without losing energy', () => {
  const n = 16;
  const dct = new DCT2D(n);
  const x = noise(n * n, 5);
  const X = dct.forward(x.slice());
  const ky = 3, kx = 7;
  let direct = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      direct += x[j * n + i] * Math.cos((Math.PI * kx * (2 * i + 1)) / (2 * n)) * Math.cos((Math.PI * ky * (2 * j + 1)) / (2 * n));
    }
  }
  assert.ok(Math.abs(direct - X[ky * n + kx]) < 1e-11);
  assert.ok(maxDiff(dct.inverse(X), x) < 1e-12);
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(sum(dct.filter(x, gaussianSymbol(n, 2))) - sum(x)) < 1e-11);
});

test('non power-of-two sizes are rejected', () => {
  assert.throws(() => fft1d(new Float64Array(12), new Float64Array(12)), RangeError);
});
