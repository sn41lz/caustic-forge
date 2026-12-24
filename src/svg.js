/** Self-contained SVG datasheet drawn from a solver's actual state. */
import { traceSection } from './optics.js';
import { pngDataURI } from './png.js';
import { beamTint, contourInterval, contours, renderRelief, renderScreen, renderTarget } from './render.js';
import { range } from './metrics.js';

export const escapeXml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const INK = '#141412', MUTED = '#5f5b50', RULE = '#d2cdc1', PAPER = '#f6f4ee', BENCH = '#0b0e12';
const f1 = (v) => v.toFixed(1);

/**
 * @param solver a finished RefractiveSolver or WaveSolver
 * @param {ArrayLike<number>} target the n x n drawing in [0, 1]
 * @param {{ title?: string, result?: object, stlTriangles?: number }} info
 */
export async function renderReport(solver, target, info = {}) {
  const { n, opt, kind } = solver;
  const wave = kind === 'wave';
  const { image, metrics: m } = info.result ?? solver.validate();
  const relief = solver.heightmap();
  const peak = range(solver.goal).max;
  const [imgTarget, imgRelief, imgScreen] = await Promise.all([
    pngDataURI(renderTarget(target), n, n),
    pngDataURI(renderRelief(relief, n, { shade: !wave }), n, n),
    pngDataURI(renderScreen(image, peak, beamTint(kind, opt.wavelength)), n, n),
  ]);

  const S = 352, X = [40, 424, 808], Y = 122;
  const side = wave ? (n * opt.pitch) / 1000 : opt.width;
  const heads = wave
    ? ['Target image', 'Phase relief h(x,y), µm', 'Simulated diffraction']
    : ['Target image', 'Sculpted relief h(x,y), mm', 'Simulated Snell caustic'];
  const notes = wave
    ? [`${n} × ${n} px, ink = light`, `0 to ${(m.reliefMm * 1000).toFixed(2)} µm, wrapped at 2π`, `λ ${opt.wavelength} nm at ${opt.distance} mm`]
    : [`${n} × ${n} px, ink = light`, `Δh ${m.reliefMm.toFixed(2)} mm, max slope ${f1(m.maxSlopeDeg)}°`, `screen at ${opt.focal} mm`];

  let overlay = '';
  if (!wave) {
    const step = contourInterval(m.reliefMm);
    const c = contours(solver.heightmap(64), 64, step);
    let d = '';
    for (let i = 0; i < c.length; i += 4) {
      d += `M${f1(c[i] * S)} ${f1(c[i + 1] * S)}L${f1(c[i + 2] * S)} ${f1(c[i + 3] * S)}`;
    }
    overlay = `<path transform="translate(${X[1]} ${Y})" d="${d}" fill="none" stroke="${INK}" stroke-opacity=".5" stroke-width=".7"/>`;
    notes[1] += `, contours ${Number(step.toPrecision(1))} mm`;
  }

  const panels = [imgTarget, imgRelief, imgScreen].map((src, i) => `
  <text x="${X[i]}" y="${Y - 12}" class="h">${heads[i]}</text>
  <rect x="${X[i]}" y="${Y}" width="${S}" height="${S}" fill="${i === 2 ? BENCH : PAPER}"/>
  <image x="${X[i]}" y="${Y}" width="${S}" height="${S}" href="${src}"/>${i === 1 ? overlay : ''}
  <rect x="${X[i]}" y="${Y}" width="${S}" height="${S}" fill="none" stroke="${i === 2 ? BENCH : MUTED}" stroke-width=".8"/>
  <text x="${X[i]}" y="${Y + S + 18}" class="m">${escapeXml(notes[i])}</text>`).join('');

  const rows = [
    ['Pearson r', m.correlation.toFixed(4)],
    ['PSNR', `${m.psnr.toFixed(2)} dB`],
    ['Iterations', String(m.iteration)],
    wave
      ? ['Max relief', `${(m.reliefMm * 1000).toFixed(2)} µm`]
      : ['Max relief', `${m.reliefMm.toFixed(3)} mm`],
    wave
      ? ['Power in window', `${(100 * m.lightOnScreen).toFixed(1)} %`]
      : ['Rays traced', m.raysTraced.toLocaleString('en-US')],
    wave
      ? ['Power propagated', `${(100 * m.lightConserved).toFixed(1)} %`]
      : ['Light on screen', `${(100 * m.lightOnScreen).toFixed(1)} %`],
  ];
  if (info.stlTriangles) rows.push(['STL triangles', info.stlTriangles.toLocaleString('en-US')]);
  const T = 530;
  const table = rows.map(([k, v], i) => `
  <text x="${X[2]}" y="${T + 14 + i * 21}" class="m">${k}</text>
  <text x="${X[2] + S}" y="${T + 14 + i * 21}" class="v" text-anchor="end">${v}</text>
  <path d="M${X[2]} ${T + 20 + i * 21}h${S}" stroke="${RULE}" stroke-width=".8"/>`).join('');

  const spec = wave
    ? `phase mask ${side.toFixed(3)} mm square, pitch ${opt.pitch} µm, n = ${opt.ior}`
    : `${opt.width} × ${opt.width} mm slab, base ${opt.base} mm, n = ${opt.ior}, throw ${opt.focal} mm`;
  const title = info.title ?? 'Caustic lens';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 704" width="1200" height="704" role="img" aria-label="${escapeXml(title)}: target, sculpted relief and simulated projection">
<style>
  text { fill: ${INK}; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px }
  .t { font: 30px Georgia, 'Times New Roman', serif }
  .h { font: 17px Georgia, 'Times New Roman', serif }
  .m { fill: ${MUTED} }
</style>
<rect width="1200" height="704" fill="${PAPER}"/>
<text x="40" y="52" class="t">${escapeXml(title)}</text>
<text x="1160" y="52" class="m" text-anchor="end">${escapeXml(spec)}</text>
<path d="M40 72H1160" stroke="${INK}" stroke-width="1"/>${panels}
${wave ? phaseSection(solver, X[0], T, 736) : raySection(solver, X[0], T, 736)}${table}
</svg>
`;
}

/** Side view to scale: real rays from the central row, through lens to screen. */
function raySection(solver, x0, y0, w) {
  const { opt, n, h } = solver;
  const { width, focal, base } = opt;
  const lead = 0.06 * focal;
  const H = 134;
  const s = Math.min(w / (focal + base + lead), H / width);
  const px = (z) => x0 + (z + base + lead) * s; // optical axis, left to right
  const py = (x) => y0 + x * s;
  const rays = traceSection(h, { n, width, focal, ior: opt.ior }, 64);
  let d = '';
  for (const r of rays) {
    if (Number.isFinite(r.X)) d += `M${f1(px(-base - lead))} ${f1(py(r.x))}H${f1(px(r.h))}L${f1(px(focal))} ${f1(py(r.X))}`;
  }
  const edge = traceSection(h, { n, width, focal, ior: opt.ior }, 96);
  const lens = `M${f1(px(-base))} ${f1(py(0))}L${f1(px(edge[0].h))} ${f1(py(0))}` +
    edge.map((r) => `L${f1(px(r.h))} ${f1(py(r.x))}`).join('') +
    `L${f1(px(edge.at(-1).h))} ${f1(py(width))}L${f1(px(-base))} ${f1(py(width))}Z`;
  return `<path d="${d}" fill="none" stroke="#a8741a" stroke-opacity=".6" stroke-width=".7"/>
<path d="${lens}" fill="#c9d3d6" fill-opacity=".85" stroke="${INK}" stroke-width=".9"/>
<path d="M${f1(px(focal))} ${f1(py(0))}V${f1(py(width))}" stroke="${INK}" stroke-width="2"/>
<text x="${x0}" y="${f1(py(width) + 20)}" class="m">Side view to scale: 64 traced rays from the central row, lens to screen</text>`;
}

/** Wrapped relief along the central row of a phase mask. */
function phaseSection(solver, x0, y0, w) {
  const { n } = solver;
  const h = solver.heightmap();
  const top = range(h).max || 1;
  let d = '';
  for (let x = 0; x < n; x++) {
    const y = y0 + 120 - (h[(n / 2) * n + x] / top) * 110;
    d += `${x ? 'L' : 'M'}${f1(x0 + (x * w) / n)} ${f1(y)}h${f1(w / n)}`;
  }
  return `<path d="${d}" fill="none" stroke="${INK}" stroke-width="1"/>
<path d="M${x0} ${y0 + 120}h${w}" stroke="${RULE}"/>
<text x="${x0}" y="${y0 + 140}" class="m">Relief along the central row, 0 to ${(top * 1000).toFixed(2)} µm</text>`;
}
