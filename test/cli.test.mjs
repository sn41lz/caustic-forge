import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectSTL } from '../src/stl.js';

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const run = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args], (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
});

async function inTemp(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'caustic-forge-'));
  try { await fn(dir); } finally { await rm(dir, { recursive: true }); }
}

test('writes a watertight STL and a complete SVG, and reports metrics as JSON', () => inTemp(async (dir) => {
  const stl = join(dir, 'nested', 'lens.stl'), svg = join(dir, 'report.svg');
  const r = await run('--preset', 'heart', '--grid', '64', '--out-stl', stl, '--out-svg', svg, '--json');
  assert.equal(r.code, 0, r.stderr);
  const json = JSON.parse(r.stdout);
  assert.ok(json.result.correlation > 0.95);
  assert.ok(json.result.psnr > json.initial.psnr + 10);

  const audit = inspectSTL(new Uint8Array(await readFile(stl)));
  assert.ok(audit.watertight);
  assert.equal(audit.triangles, json.stl.triangles);
  assert.equal(audit.triangles, 2 * (2 * 64 ** 2 + 4 * 64));

  const text = await readFile(svg, 'utf8');
  assert.match(text, /^<svg [^>]*viewBox/);
  assert.match(text, /<\/svg>\s*$/);
  assert.equal(text.match(/data:image\/png;base64,/g).length, 3);
  assert.ok(text.includes(json.result.correlation.toFixed(4)));
  assert.doesNotMatch(text, /NaN|undefined|Infinity/);
}));

test('wave mode writes a report with escaped text', () => inTemp(async (dir) => {
  const svg = join(dir, 'wave.svg');
  const r = await run('--mode', 'wave', '--text', 'A&B', '--grid', '32', '--steps', '20', '--distance', '3', '--out-svg', svg);
  assert.equal(r.code, 0, r.stderr);
  const text = await readFile(svg, 'utf8');
  assert.ok(text.includes('A&amp;B'));
  assert.doesNotMatch(text, /NaN|undefined|&(?!amp;|lt;|gt;|quot;|#39;)/);
}));

test('bad input fails with a clear message', async () => {
  const cases = [
    [['--preset', 'cube'], /unknown preset/],
    [['--focal', 'far'], /--focal must be a number/],
    [['--grid', '100'], /power of two/],
    [['--mode', 'wave', '--out-stl', 'x.stl'], /refractive/],
    [['--bogus'], /bogus/],
  ];
  await Promise.all(cases.map(async ([args, message]) => {
    const r = await run(...args);
    assert.equal(r.code, 1);
    assert.match(r.stderr, message);
  }));
});
