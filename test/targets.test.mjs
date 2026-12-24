import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { makeTarget, PRESETS, SUPPORTED_CHARS, targetFromRGBA, textTarget } from '../src/targets.js';
import { designIrradiance, pearson, psnr } from '../src/metrics.js';
import { contours } from '../src/render.js';
import { encodePNG } from '../src/png.js';

const inkOf = (t) => t.reduce((a, b) => a + b, 0) / t.length;

test('every preset is high contrast, in range and clear of the border', () => {
  const n = 64;
  for (const preset of Object.keys(PRESETS)) {
    const t = makeTarget({ preset }, n);
    assert.ok(t.every((v) => v >= 0 && v <= 1));
    assert.ok(inkOf(t) > 0.05 && inkOf(t) < 0.5, preset);
    for (let i = 0; i < n; i++) assert.equal(t[i] + t[i * n] + t[i * n + n - 1] + t[(n - 1) * n + i], 0, preset);
  }
});

test('every glyph renders and no two look alike', () => {
  const glyphs = [...SUPPORTED_CHARS].filter((c) => c !== ' ').map((c) => [c, textTarget(c, 48)]);
  for (const [c, t] of glyphs) assert.ok(inkOf(t) > 0.005, c);
  for (let i = 0; i < glyphs.length; i++) {
    for (let j = 0; j < i; j++) {
      assert.ok(pearson(glyphs[i][1], glyphs[j][1]) < 0.97, `${glyphs[i][0]} vs ${glyphs[j][0]}`);
    }
  }
});

test('bad names and text are rejected', () => {
  assert.throws(() => makeTarget({ preset: 'toString' }), /unknown preset/);
  assert.throws(() => textTarget('', 32), /empty/);
  assert.throws(() => textTarget('TOOLONG', 32), /limited/);
  assert.throws(() => textTarget('ñ', 32), /unsupported/);
});

test('image pixels become normalised luminance, and invert flips them', () => {
  const px = Uint8ClampedArray.from([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255, 255, 255, 255, 0]);
  const t = targetFromRGBA(px);
  assert.equal(t[0], 0);
  assert.ok(Math.abs(t[2] - 1) < 1e-12);
  assert.equal(t[3], 0); // transparent counts as dark
  assert.ok(Math.abs(targetFromRGBA(px, true)[0] - 1) < 1e-12);
});

test('design irradiance has unit mean; metrics behave at the limits', () => {
  const g = designIrradiance(makeTarget({ preset: 'star' }, 32), 0.04);
  assert.ok(Math.abs(inkOf(g) - 1) < 1e-12);
  assert.ok(Math.abs(pearson(g, g) - 1) < 1e-12);
  assert.equal(pearson(g, new Float64Array(g.length).fill(1)), 0);
  assert.equal(psnr(g, g), Infinity);
  assert.ok(Math.abs(psnr([0, 1], [0.1, 1.1]) - 20 * Math.log10(11)) < 1e-9);
});

test('contours of a cone lie on circles', () => {
  const n = 64;
  const cone = Float64Array.from({ length: n * n }, (_, i) =>
    Math.hypot(((i % n) + 0.5) / n - 0.5, (Math.floor(i / n) + 0.5) / n - 0.5));
  const c = contours(cone, n, 0.25);
  let onCircle = 0;
  for (let i = 0; i < c.length; i += 2) {
    const r = Math.hypot(c[i] - 0.5, c[i + 1] - 0.5);
    if (Math.abs(r - 0.25) < 1e-3) onCircle++;
    else assert.ok(Math.abs(r - 0.5) < 1e-3, `r = ${r}`);
  }
  assert.ok(onCircle > 100);
});

test('PNG encoder output decodes to the same pixels', async () => {
  const w = 5, h = 3;
  const rgba = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256));
  const png = Buffer.from(await encodePNG(rgba, w, h));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), w);
  const at = png.indexOf('IDAT');
  const raw = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
  for (let y = 0; y < h; y++) {
    const px = [0, 0, 0];
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        px[c] = (px[c] + raw[y * (3 * w + 1) + 1 + 3 * x + c]) & 255;
        assert.equal(px[c], rgba[4 * (y * w + x) + c]);
      }
    }
  }
});
