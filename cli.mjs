#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { buildLens, createSolver } from './src/session.js';
import { makeTarget, PRESETS } from './src/targets.js';
import { renderReport } from './src/svg.js';

const HELP = `caustic-forge: design a lens that projects a picture

  node cli.mjs --preset heart --out-stl out/heart-lens.stl --out-svg out/heart.svg

Target
  --preset <name>      ${Object.keys(PRESETS).join(', ')} (default heart)
  --text <string>      short text instead of a preset, e.g. --text HI
Model
  --mode <name>        refractive (default) or wave
  --grid <n>           design grid, power of two (default 128)
  --steps <k>          total iterations (default 300 refractive, 200 wave)
  --ior <n>            refractive index (default 1.49)
Refractive lens
  --width <mm>         side length (default 60)
  --base <mm>          slab thickness under the relief (default 4)
  --focal <mm>         lens to screen (default 200)
  --ambient <0..1>     background level (default 0.04)
Phase mask
  --wavelength <nm>    (default 532)
  --pitch <um>         mask pixel (default 8)
  --distance <mm>      mask to screen (default 12)
Output
  --out-stl <file>     binary STL, refractive mode only
  --stl-vertices <N>   mesh vertices per side (default grid + 1)
  --rear-projection    orient the STL for a translucent screen seen from behind
  --out-svg <file>     three-panel report
  --json               print metrics as JSON
  --help
`;

const NUMERIC = {
  grid: [16, 1024], steps: [1, 100000], ior: [1.01, 4], width: [1, 2000], base: [0.1, 200],
  focal: [1, 100000], ambient: [0, 1], wavelength: [100, 20000], pitch: [0.1, 1000],
  distance: [0.01, 100000], 'stl-vertices': [2, 2049],
};
const INTEGERS = new Set(['grid', 'steps', 'stl-vertices']);

function parse(argv) {
  const string = { type: 'string' }, boolean = { type: 'boolean' };
  const { values } = parseArgs({
    args: argv,
    options: {
      preset: string, text: string, mode: string, 'out-stl': string, 'out-svg': string,
      'rear-projection': boolean, json: boolean, help: boolean,
      ...Object.fromEntries(Object.keys(NUMERIC).map((k) => [k, string])),
    },
  });
  for (const [key, [lo, hi]] of Object.entries(NUMERIC)) {
    if (values[key] === undefined) continue;
    const v = Number(values[key]);
    if (values[key].trim() === '' || !(v >= lo && v <= hi) || (INTEGERS.has(key) && !Number.isInteger(v))) {
      throw new Error(`--${key} must be ${INTEGERS.has(key) ? 'an integer' : 'a number'} from ${lo} to ${hi}`);
    }
    values[key] = v;
  }
  if (values.text !== undefined && values.preset !== undefined) throw new Error('use --preset or --text, not both');
  return values;
}

async function save(file, data) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

async function main() {
  const a = parse(process.argv.slice(2));
  if (a.help) return void process.stdout.write(HELP);

  const mode = a.mode ?? 'refractive';
  if (mode === 'wave' && a['out-stl']) {
    throw new Error('--out-stl needs --mode refractive: a sub-micron phase mask is not printable');
  }
  const n = a.grid ?? 128;
  const target = makeTarget(a.text !== undefined ? { preset: 'text', text: a.text } : { preset: a.preset }, n);
  const options = {};
  for (const k of ['steps', 'ior', 'width', 'base', 'focal', 'ambient', 'wavelength', 'pitch', 'distance']) {
    if (a[k] !== undefined) options[k] = a[k];
  }

  const solver = createSolver(mode, target, n, options);
  const t0 = performance.now();
  const start = solver.metrics();
  while (!solver.done) solver.step();
  const seconds = (performance.now() - t0) / 1000;
  const result = solver.validate();

  const name = a.text !== undefined ? `“${a.text}”` : (a.preset ?? 'heart');
  const report = {
    target: a.text ?? a.preset ?? 'heart', mode, grid: n, options: solver.opt,
    initial: { correlation: start.correlation, psnr: start.psnr },
    result: result.metrics, solveSeconds: Number(seconds.toFixed(3)),
  };

  if (mode === 'refractive') {
    const lens = buildLens(solver, { vertices: a['stl-vertices'], forWall: !a['rear-projection'] });
    report.stl = { ...lens.audit, bytes: lens.bytes.length, file: a['out-stl'] ?? null };
    if (a['out-stl']) await save(a['out-stl'], lens.bytes);
  }
  if (a['out-svg']) {
    const title = `${mode === 'wave' ? 'Holographic phase mask' : 'Caustic lens'}: ${name}`;
    await save(a['out-svg'], await renderReport(solver, target, { title, result, stlTriangles: report.stl?.triangles }));
    report.svg = a['out-svg'];
  }

  if (a.json) return void process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  const m = result.metrics;
  const lines = [
    `${name}, ${mode}, ${n} x ${n}, ${m.iteration} iterations in ${seconds.toFixed(1)} s`,
    `  Pearson r   ${m.correlation.toFixed(4)}`,
    `  PSNR        ${m.psnr.toFixed(2)} dB`,
    `  relief      ${mode === 'wave' ? `${(m.reliefMm * 1000).toFixed(3)} um` : `${m.reliefMm.toFixed(3)} mm`}`,
    `  on screen   ${(100 * m.lightOnScreen).toFixed(2)} % of the light`,
  ];
  if (report.stl) lines.push(`  STL         ${report.stl.triangles} triangles, watertight, ${(report.stl.volumeMm3 / 1000).toFixed(1)} cm3`);
  for (const f of [a['out-stl'], a['out-svg']]) if (f) lines.push(`  wrote       ${f}`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

main().catch((err) => {
  process.stderr.write(`caustic-forge: ${err.message}\n`);
  process.exitCode = 1;
});
