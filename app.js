import { makeTarget, targetFromRGBA } from './src/targets.js';
import { beamTint, contourInterval, contours, renderRelief, renderScreen, renderTarget } from './src/render.js';
import { range } from './src/metrics.js';

const N = 128;
const BASE = 4; // mm
const STEPS = { refractive: 300, wave: 200 };
const INK = '#141412', MUTED = '#5f5b50', RULE = '#d2cdc1', AMBER = '#a8741a';
const $ = (id) => document.getElementById(id);

const SLIDERS = {
  refractive: {
    throw: { label: 'Throw f', min: 100, max: 600, step: 10, value: 200, unit: 'mm' },
    size: { label: 'Lens size', min: 30, max: 120, step: 5, value: 60, unit: 'mm' },
  },
  wave: {
    throw: { label: 'Distance z', min: 4, max: 14, step: 0.5, value: 12, unit: 'mm' },
    size: { label: 'Pixel pitch', min: 6, max: 16, step: 1, value: 8, unit: 'µm' },
  },
};

const state = {
  mode: 'refractive',
  target: makeTarget({ preset: 'heart' }, N),
  name: 'heart',
  tool: 'draw',
  id: 0, // design number; messages from older designs are ignored
  running: false,
  finished: false,
  blocked: false, // target is blank, nothing to solve
  frame: null,
};

// --- worker ---------------------------------------------------------------

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
worker.onerror = () => say('The solver could not start. Serve this folder over HTTP: node serve.mjs', true);
worker.onmessage = ({ data }) => {
  if (data.id !== state.id) return;
  if (data.type === 'frame' || data.type === 'finished') {
    state.frame = data;
    if (data.type === 'finished') {
      state.finished = true;
      setRunning(false);
      reportFinish(data.metrics);
    }
    scheduleDraw();
  } else if (data.type === 'paused') {
    setRunning(false);
    say('Paused.');
  } else if (data.type === 'stl') {
    download(new Blob([data.bytes], { type: 'model/stl' }), `${fileStem()}.stl`);
    const { triangles, volumeMm3 } = data.audit;
    say(`STL saved: ${triangles.toLocaleString('en-US')} triangles, watertight, ${(volumeMm3 / 1000).toFixed(1)} cm³.`);
  } else if (data.type === 'report') {
    download(new Blob([data.svg], { type: 'image/svg+xml' }), `${fileStem()}.svg`);
    say('SVG report saved.');
  } else if (data.type === 'error') {
    setRunning(false);
    say(data.message, true);
  }
};

function options() {
  const ior = Number($('material').value);
  const thrown = Number($('throw').value), size = Number($('size').value);
  return state.mode === 'wave'
    ? { ior, distance: thrown, pitch: size, wavelength: Number($('wavelength').value), steps: STEPS.wave }
    : { ior, focal: thrown, width: size, base: BASE, steps: STEPS.refractive };
}

/** Start a new design from the current target and settings. */
function configure(run) {
  clearTimeout(pending);
  state.id++;
  state.finished = false;
  const { min, max } = range(state.target);
  state.blocked = max - min < 0.02;
  const go = run && !state.blocked;
  worker.postMessage({
    type: 'configure', id: state.id, mode: state.mode, n: N,
    target: Float32Array.from(state.target), options: options(), run: go,
  });
  setRunning(go);
  if (state.blocked) say('The target is blank. Draw something or pick a shape.', true);
  else say(go ? 'Sculpting.' : 'Flat slab. Press Sculpt to start.');
}

let pending = 0;
function configureSoon() {
  clearTimeout(pending);
  pending = setTimeout(() => configure(true), 180);
}

function setRunning(on) {
  state.running = on;
  $('run').disabled = on || state.blocked;
  $('pause').disabled = !on;
  $('stl').disabled = state.mode === 'wave' || state.blocked;
  $('report').disabled = state.blocked;
}

function say(text, warn = false) {
  $('status').textContent = text;
  $('status').classList.toggle('warn', warn);
}

function reportFinish(m) {
  if (state.mode === 'wave') {
    say('Done. Sub-micron relief needs lithography, so there is no STL in this mode.');
  } else if (m.maxSlopeDeg > 30 || m.lightOnScreen < 0.99) {
    say(`Steep lens: slopes reach ${m.maxSlopeDeg.toFixed(0)}°. A longer throw or smaller lens is easier to make.`, true);
  } else {
    say(`Done. Checked with ${m.raysTraced.toLocaleString('en-US')} rays; steepest slope ${m.maxSlopeDeg.toFixed(1)}°.`);
  }
}

const fileStem = () => {
  const o = options();
  const name = state.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design';
  return state.mode === 'wave'
    ? `caustic-${name}-${o.wavelength}nm-z${o.distance}mm`
    : `caustic-${name}-${o.width}mm-f${o.focal}`;
};

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// --- target ---------------------------------------------------------------

function setTarget(target, name) {
  state.target = target;
  state.name = name;
  drawTarget();
  configure(true);
}

function setTool(tool) {
  state.tool = tool;
  $('draw').setAttribute('aria-pressed', String(tool === 'draw'));
  $('erase').setAttribute('aria-pressed', String(tool === 'erase'));
}

/** Stamp a soft round brush along a segment, in target pixels. */
function stroke(x0, y0, x1, y1) {
  const R = 0.04 * N;
  const ink = state.tool === 'draw' ? 1 : 0;
  const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - R)); y <= Math.min(N - 1, Math.max(y0, y1) + R + 1); y++) {
    for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - R)); x <= Math.min(N - 1, Math.max(x0, x1) + R + 1); x++) {
      const px = x + 0.5 - x0, py = y + 0.5 - y0;
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / l2));
      const a = Math.min(1, Math.max(0, R + 0.5 - Math.hypot(px - t * dx, py - t * dy)));
      const i = y * N + x;
      state.target[i] += (ink - state.target[i]) * a;
    }
  }
  state.name = 'drawing';
  drawTarget();
}

let last = null;
const locate = (e) => {
  const r = $('target').getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * N, ((e.clientY - r.top) / r.height) * N];
};
$('target').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  $('target').setPointerCapture(e.pointerId);
  last = locate(e);
  stroke(...last, ...last);
});
$('target').addEventListener('pointermove', (e) => {
  if (!last) return;
  const p = locate(e);
  stroke(...last, ...p);
  last = p;
});
for (const type of ['pointerup', 'pointercancel']) {
  $('target').addEventListener(type, () => {
    if (!last) return;
    last = null;
    configure(true);
  });
}

async function loadImage(file) {
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const s = Math.min(N / bitmap.width, N / bitmap.height);
    const w = bitmap.width * s, h = bitmap.height * s;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (N - w) / 2, (N - h) / 2, w, h);
    setTarget(targetFromRGBA(ctx.getImageData(0, 0, N, N).data), file.name.replace(/\.[^.]*$/, ''));
    if (!state.blocked) say('Image loaded; bright areas receive light. Use Invert for dark artwork on white.');
  } catch {
    say('That file could not be read as an image.', true);
  }
}

for (const b of document.querySelectorAll('[data-preset]')) {
  b.addEventListener('click', () => setTarget(makeTarget({ preset: b.dataset.preset }, N), b.dataset.preset));
}
$('text-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('text').value;
  try {
    setTarget(makeTarget({ preset: 'text', text }, N), text);
  } catch (err) {
    say(`${err.message[0].toUpperCase()}${err.message.slice(1)}.`, true);
  }
});
$('draw').addEventListener('click', () => setTool('draw'));
$('erase').addEventListener('click', () => setTool('erase'));
$('clear').addEventListener('click', () => {
  setTool('draw');
  setTarget(new Float64Array(N * N), 'drawing');
});
$('invert').addEventListener('click', () => setTarget(state.target.map((v) => 1 - v), state.name));
$('upload').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => {
  loadImage($('file').files[0]);
  $('file').value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
  $('target').addEventListener(type, (e) => {
    e.preventDefault();
    $('target').classList.toggle('drop', type === 'dragover');
    if (type === 'drop') loadImage(e.dataTransfer.files[0]);
  });
}

// --- controls -------------------------------------------------------------

function setMode(mode) {
  state.mode = mode;
  const wave = mode === 'wave';
  $('mode-refractive').setAttribute('aria-pressed', String(!wave));
  $('mode-wave').setAttribute('aria-pressed', String(wave));
  $('wavelength-row').hidden = !wave;
  $('bench-section').hidden = wave;
  $('lens-title').textContent = wave ? 'Phase mask relief' : 'Lens relief';
  $('screen-title').textContent = wave ? 'Diffraction on the screen' : 'Projection on the wall';
  $('r-cons-label').textContent = wave ? 'Power propagated' : 'Light conserved';
  for (const key of ['throw', 'size']) {
    const c = SLIDERS[mode][key], el = $(key);
    $(`${key}-label`).textContent = c.label;
    el.min = c.min;
    el.max = c.max;
    el.step = c.step;
    el.value = c.value;
    showSlider(key);
  }
  state.frame = null;
  configure(true);
}

function showSlider(key) {
  const c = SLIDERS[state.mode][key];
  c.value = Number($(key).value);
  $(`${key}-out`).textContent = `${c.value} ${c.unit}`;
}

$('mode-refractive').addEventListener('click', () => state.mode !== 'refractive' && setMode('refractive'));
$('mode-wave').addEventListener('click', () => state.mode !== 'wave' && setMode('wave'));
for (const key of ['throw', 'size']) {
  $(key).addEventListener('input', () => {
    showSlider(key);
    configureSoon();
  });
}
for (const id of ['material', 'wavelength']) $(id).addEventListener('change', () => configure(true));

$('run').addEventListener('click', () => {
  if (state.finished) return configure(true);
  worker.postMessage({ type: 'run' });
  setRunning(true);
  say('Sculpting.');
});
$('pause').addEventListener('click', () => worker.postMessage({ type: 'pause' }));
$('reset').addEventListener('click', () => configure(false));
$('stl').addEventListener('click', () => worker.postMessage({ type: 'stl' }));
$('report').addEventListener('click', () => {
  const label = state.name.length > 24 ? `${state.name.slice(0, 23)}…` : state.name;
  worker.postMessage({ type: 'report', title: `${state.mode === 'wave' ? 'Holographic phase mask' : 'Caustic lens'}: ${label}` });
});

// --- drawing --------------------------------------------------------------

const scratch = document.createElement('canvas');
scratch.width = scratch.height = N;

function blit(canvas, rgba) {
  scratch.getContext('2d').putImageData(new ImageData(rgba, N, N), 0, 0);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(scratch, 0, 0, canvas.width, canvas.height);
  return ctx;
}

const drawTarget = () => blit($('target'), renderTarget(state.target));

let queued = false;
function scheduleDraw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (state.frame) drawFrame(state.frame);
  });
}

function drawFrame(f) {
  const wave = state.mode === 'wave';
  const o = options();
  const m = f.metrics;
  const peak = range(f.goal).max;

  const lens = blit($('lens'), renderRelief(f.relief, N, { shade: !wave && m.reliefMm > 1e-6 }));
  let caption = wave ? `0 to ${(m.reliefMm * 1000).toFixed(2)} µm, wrapped at 2π` : 'Flat slab';
  if (!wave && m.reliefMm > 1e-6) {
    const step = contourInterval(m.reliefMm);
    const c = contours(f.relief, N, step);
    const s = $('lens').width;
    lens.beginPath();
    for (let i = 0; i < c.length; i += 4) {
      lens.moveTo(c[i] * s, c[i + 1] * s);
      lens.lineTo(c[i + 2] * s, c[i + 3] * s);
    }
    lens.strokeStyle = 'rgba(20, 20, 18, 0.55)';
    lens.lineWidth = 1;
    lens.stroke();
    caption = `Thickness ${BASE.toFixed(1)} to ${(BASE + m.reliefMm).toFixed(2)} mm, contours every ${Number(step.toPrecision(1))} mm`;
  }
  $('lens-caption').textContent = caption;

  blit($('screen'), renderScreen(f.image, peak, beamTint(state.mode, o.wavelength)));
  const side = wave ? ((N * o.pitch) / 1000).toFixed(2) : o.width;
  $('screen-caption').textContent = `${side} × ${side} mm screen, ${wave ? o.distance : o.focal} mm from the ${wave ? 'mask' : 'lens'}`;

  $('r-iter').textContent = `${m.iteration} / ${STEPS[state.mode]}`;
  $('r-corr').textContent = m.correlation.toFixed(4);
  $('r-psnr').textContent = Number.isFinite(m.psnr) && m.psnr < 200 ? `${m.psnr.toFixed(2)} dB` : '–';
  $('r-relief').textContent = wave ? `${(m.reliefMm * 1000).toFixed(3)} µm` : `${m.reliefMm.toFixed(3)} mm`;
  $('r-cons').textContent = `${(100 * m.lightConserved).toFixed(1)} %`;
  $('r-screen').textContent = `${(100 * m.lightOnScreen).toFixed(1)} %`;
  $('progress').value = m.iteration / STEPS[state.mode];

  drawProfile(f, wave);
  drawCut(f);
  if (f.section) drawRays(f.section, o);
}

/** Size a plot canvas to its box at device resolution and clear it. */
function plot(canvas, cssHeight) {
  const dpr = globalThis.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300, h = cssHeight ?? (canvas.clientHeight || 118);
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (cssHeight) canvas.style.height = `${h}px`;
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.lineWidth = 1;
  return { ctx, w, h };
}

function line(ctx, count, x, y, color, close) {
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    if (i) ctx.lineTo(x(i), y(i));
    else ctx.moveTo(x(i), y(i));
  }
  if (close) close(ctx);
  ctx.strokeStyle = color;
  ctx.stroke();
}

function axis(ctx, w, y, label) {
  ctx.strokeStyle = RULE;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(w, y);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.fillText(label, 0, y - 4);
}

function drawProfile(f, wave) {
  const { ctx, w, h } = plot($('profile'));
  const row = f.relief.subarray((N / 2) * N, (N / 2 + 1) * N);
  const k = wave ? 1000 : 1, base = wave ? 0 : BASE;
  const top = Math.max(1e-9, base + f.metrics.reliefMm * k);
  const left = 62, y = (v) => h - 2 - ((h - 20) * v) / top;
  axis(ctx, w, y(top), `${top.toFixed(2)} ${wave ? 'µm' : 'mm'}`);
  axis(ctx, w, y(0), '0');
  const x = (i) => left + ((w - left) * i) / (N - 1);
  ctx.fillStyle = 'rgba(134, 155, 166, 0.35)';
  line(ctx, N, x, (i) => y(base + row[i] * k), INK, (c) => {
    c.lineTo(w, y(0));
    c.lineTo(left, y(0));
    c.closePath();
    c.fill();
  });
}

function drawCut(f) {
  const { ctx, w, h } = plot($('cut'));
  const from = (N / 2) * N;
  const top = range(f.goal).max * 1.25;
  const left = 62, y = (v) => h - 2 - ((h - 20) * Math.min(v, top)) / top;
  axis(ctx, w, y(top), `${top.toFixed(1)}× beam`);
  axis(ctx, w, y(0), '0');
  const x = (i) => left + ((w - left) * i) / (N - 1);
  ctx.setLineDash([3, 3]);
  line(ctx, N, x, (i) => y(f.goal[from + i]), MUTED);
  ctx.setLineDash([]);
  line(ctx, N, x, (i) => y(f.image[from + i]), AMBER);
}

function drawRays(rays, o) {
  const lead = 0.06 * o.focal;
  const boxWidth = $('rays').clientWidth || 300;
  const scale = Math.min(boxWidth / (o.focal + BASE + lead), 300 / o.width);
  const { ctx } = plot($('rays'), Math.ceil(o.width * scale) + 4);
  const px = (z) => (z + BASE + lead) * scale, py = (x) => 2 + x * scale;
  ctx.beginPath();
  for (const r of rays) {
    if (!Number.isFinite(r.X)) continue;
    ctx.moveTo(px(-BASE - lead), py(r.x));
    ctx.lineTo(px(r.h), py(r.x));
    ctx.lineTo(px(o.focal), py(r.X));
  }
  ctx.strokeStyle = 'rgba(168, 116, 26, 0.55)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(px(-BASE), py(0));
  ctx.lineTo(px(rays[0].h), py(0));
  for (const r of rays) ctx.lineTo(px(r.h), py(r.x));
  ctx.lineTo(px(rays.at(-1).h), py(o.width));
  ctx.lineTo(px(-BASE), py(o.width));
  ctx.closePath();
  ctx.fillStyle = 'rgba(201, 211, 214, 0.9)';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.fillRect(px(o.focal) - 2, py(0), 2, o.width * scale);
}

globalThis.addEventListener('resize', scheduleDraw);

drawTarget();
setMode('refractive');
