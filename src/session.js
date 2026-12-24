/**
 * The optimisation session behind worker.js, kept free of worker globals so it
 * can be tested in Node.
 *
 * In:  { type: 'configure', id, mode, n, target, options, run }
 *      { type: 'run' | 'pause' | 'stl' | 'report' }
 * Out: frame | finished | paused | stl | report | error, each tagged with `id`,
 *      so the UI can discard messages from a superseded design.
 */
import { RefractiveSolver } from './refractive.js';
import { WaveSolver } from './wave.js';
import { heightfieldToSTL, inspectSTL } from './stl.js';
import { renderReport } from './svg.js';
import { traceSection } from './optics.js';

export function createSolver(mode, target, n, options) {
  if (mode === 'refractive') return new RefractiveSolver(target, n, options);
  if (mode === 'wave') return new WaveSolver(target, n, options);
  throw new RangeError(`unknown mode "${mode}"`);
}

/** Build the printable solid for a refractive solver and audit it. */
export function buildLens(solver, { vertices = solver.n + 1, forWall = true } = {}) {
  if (solver.kind !== 'refractive') throw new Error('STL export needs the refractive model');
  const { width, base } = solver.opt;
  const bytes = heightfieldToSTL(solver.vertices(vertices), { N: vertices, width, base, forWall });
  const audit = inspectSTL(bytes);
  if (!audit.watertight || !(audit.volumeMm3 > 0)) throw new Error('mesh audit failed: solid is not watertight');
  return { bytes, audit };
}

/** @param pace minimum milliseconds per iteration, so the evolution is visible. */
export function createSession(post, { pace = 12 } = {}) {
  let solver = null, target = null, id = 0, timer = null, result = null;

  const frame = (type, image, metrics) => {
    const msg = {
      type, id, metrics, n: solver.n,
      image: Float32Array.from(image),
      relief: Float32Array.from(solver.heightmap()),
      goal: Float32Array.from(solver.goal),
      section: null,
    };
    if (solver.kind === 'refractive') {
      const { width, focal, ior } = solver.opt;
      msg.section = traceSection(solver.h, { n: solver.n, width, focal, ior }, 128);
    }
    post(msg, [msg.image.buffer, msg.relief.buffer, msg.goal.buffer]);
  };

  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };

  const tick = () => {
    timer = null;
    const t0 = performance.now();
    const metrics = solver.step();
    if (solver.done) {
      result = solver.validate();
      frame('finished', result.image, result.metrics);
      return;
    }
    frame('frame', solver.image, metrics);
    timer = setTimeout(tick, Math.max(0, pace - (performance.now() - t0)));
  };

  const run = () => {
    if (!solver || solver.done || timer !== null) return;
    result = null;
    timer = setTimeout(tick, 0);
  };

  const handlers = {
    configure(msg) {
      stop();
      id = msg.id;
      solver = null;
      result = null;
      target = Float64Array.from(msg.target);
      solver = createSolver(msg.mode, target, msg.n, msg.options);
      frame('frame', solver.image, solver.metrics());
      if (msg.run) run();
    },
    run,
    pause() {
      stop();
      if (solver) post({ type: 'paused', id });
    },
    stl() {
      if (!solver) return;
      const { bytes, audit } = buildLens(solver);
      post({ type: 'stl', id, bytes, audit }, [bytes.buffer]);
    },
    async report(msg) {
      if (!solver) return;
      // Hold the design still while the figure is drawn asynchronously.
      if (timer !== null) handlers.pause();
      const forId = id;
      const lens = solver.kind === 'refractive' ? buildLens(solver) : null;
      const svg = await renderReport(solver, target, {
        title: msg.title,
        result: result ?? solver.validate(),
        stlTriangles: lens?.audit.triangles,
      });
      post({ type: 'report', id: forId, svg });
    },
  };

  return {
    async handle(msg) {
      try {
        if (!Object.hasOwn(handlers, msg.type)) throw new Error(`unknown message "${msg.type}"`);
        await handlers[msg.type](msg);
      } catch (err) {
        stop();
        post({ type: 'error', id, message: err.message });
      }
    },
    stop,
  };
}
