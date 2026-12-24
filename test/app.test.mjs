/**
 * Boots the real app.js against a minimal DOM built from index.html, with the real
 * solver session behind a fake Worker. Checks wiring, not pixels.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSession } from '../src/session.js';
import { inspectSTL } from '../src/stl.js';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

class Element extends EventTarget {
  constructor(attrs = {}) {
    super();
    this.attrs = attrs;
    this.dataset = attrs['data-preset'] ? { preset: attrs['data-preset'] } : {};
    this.hidden = 'hidden' in attrs;
    this.disabled = 'disabled' in attrs;
    this.value = attrs.value ?? '';
    this.style = {};
    this.textContent = '';
    this.classes = new Set();
    this.classList = { toggle: (c, on) => (on ? this.classes.add(c) : this.classes.delete(c)) };
    this.width = this.height = 512;
    this.clientWidth = this.clientHeight = 300;
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  getContext() { return context; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 512, height: 512 }; }
  setPointerCapture() {}
  click() {
    if (this.download) downloads.push(this);
    else if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

// Any canvas call is accepted, but non-finite coordinates are an error.
const context = new Proxy({}, {
  get: (_, name) => (...args) => {
    for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${String(name)}(${args})`);
  },
  set: () => true,
});

const downloads = [];
const byId = new Map();
const presets = [];
for (const [tag] of html.matchAll(/<(?!!|\/)[^>]+>/g)) {
  const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].slice(1).map((m) => [m[1], m[2] ?? '']));
  const el = new Element(attrs);
  if (attrs.id) {
    assert.ok(!byId.has(attrs.id), `duplicate id ${attrs.id}`);
    byId.set(attrs.id, el);
  }
  if (attrs['data-preset']) presets.push(el);
}
byId.get('material').value = '1.49';
byId.get('wavelength').value = '532';
const $ = (id) => byId.get(id);

const blobs = new Map();
let session, finished = 0;
Object.assign(globalThis, {
  document: {
    getElementById: (id) => byId.get(id) ?? assert.fail(`app.js asks for missing #${id}`),
    createElement: () => new Element(),
    querySelectorAll: () => presets,
  },
  ImageData: class { constructor(data, w, h) { assert.equal(data.length, 4 * w * h); } },
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  Worker: class {
    constructor(url) {
      assert.match(String(url), /worker\.js$/);
      session = createSession((msg, transfer) => {
        const data = structuredClone(msg, { transfer }); // same rules as postMessage
        queueMicrotask(() => {
          this.onmessage({ data });
          if (data.type === 'finished') finished++;
        });
      }, { pace: 0 });
    }
    postMessage(msg) { session.handle(structuredClone(msg)); }
  },
});
globalThis.addEventListener ??= () => {};
URL.createObjectURL = (blob) => {
  const url = `blob:${blobs.size}`;
  blobs.set(url, blob);
  return url;
};
URL.revokeObjectURL = () => {};
// The app frees download URLs after 10 s; do not keep the test process alive for that.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  const t = realSetTimeout(fn, ms, ...args);
  return ms >= 10000 ? t.unref() : t;
};

async function until(what, cond) {
  const t0 = Date.now();
  while (!cond()) {
    assert.ok(Date.now() - t0 < 20000, `timed out waiting for ${what}; status: ${$('status').textContent}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

test('worker.js connects a session to the worker scope', async () => {
  const sent = [];
  globalThis.self = { postMessage: (m) => sent.push(m) };
  await import('../worker.js');
  await globalThis.self.onmessage({ data: { type: 'nonsense' } });
  assert.equal(sent[0].type, 'error');
});

test('the app sculpts on load, pauses, exports, and switches models', async () => {
  await import('../app.js');
  await until('first design', () => finished === 1);
  await until('final draw', () => $('r-iter').textContent === '300 / 300');
  assert.ok(Number($('r-corr').textContent) > 0.99);
  assert.equal($('r-cons').textContent, '100.0 %');
  assert.match($('status').textContent, /1,048,576 rays/);

  $('stl').click();
  await until('STL download', () => downloads.length === 1);
  assert.equal(downloads[0].download, 'caustic-heart-60mm-f200.stl');
  const stl = new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer());
  assert.ok(inspectSTL(stl).watertight);

  presets.find((b) => b.dataset.preset === 'star').click();
  assert.equal($('pause').disabled, false);
  $('pause').click();
  await until('pause', () => $('status').textContent === 'Paused.');
  assert.equal($('run').disabled, false);

  $('report').click();
  await until('SVG download', () => downloads.length === 2);
  assert.match(await blobs.get(downloads[1].href).text(), /Caustic lens: star/);

  $('clear').click();
  assert.match($('status').textContent, /blank/);
  assert.ok($('run').disabled && $('stl').disabled);

  $('text').value = 'ñ';
  $('text-form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.match($('status').textContent, /Unsupported character/);

  $('text').value = '42';
  $('text-form').dispatchEvent(new Event('submit', { cancelable: true }));
  $('mode-wave').click();
  assert.equal($('stl').disabled, true);
  assert.equal($('wavelength-row').hidden, false);
  await until('hologram', () => finished === 2);
  await until('final draw', () => $('r-iter').textContent === '200 / 200');
  assert.ok(Number($('r-corr').textContent) > 0.95);
  assert.match($('r-relief').textContent, /µm$/);
  session.stop();
});

test('drawing with the pointer inks the target and starts a new design', async () => {
  $('mode-refractive').click();
  $('clear').click();
  const event = (type, x, y) => Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId: 1, clientX: x, clientY: y });
  $('target').dispatchEvent(event('pointerdown', 150, 256));
  $('target').dispatchEvent(event('pointermove', 350, 256));
  $('target').dispatchEvent(event('pointerup', 350, 256));
  assert.equal($('status').textContent, 'Sculpting.');
  await until('the drawing', () => finished === 3);
  session.stop();
});
