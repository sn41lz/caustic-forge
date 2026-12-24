/**
 * Binary STL export of a heightfield slab: sculpted top, flat bottom at z = 0,
 * four side walls. The mesh is closed, 2-manifold and outward-oriented.
 *
 * For N x N vertices the solid has exactly 2 (2 (N-1)^2 + 4 (N-1)) triangles.
 */

export const STL_HEADER_BYTES = 84;
export const STL_TRIANGLE_BYTES = 50;

export function triangleCount(N) {
  return 2 * (2 * (N - 1) ** 2 + 4 * (N - 1));
}

/**
 * @param {ArrayLike<number>} heights N x N relief in mm, row-major, row 0 = image top.
 * @param {object} o
 * @param {number} o.N       vertices per side
 * @param {number} o.width   side length, mm
 * @param {number} o.base    thickness under the lowest point of the relief, mm
 * @param {boolean} [o.forWall=true] Lay the lens out so that the picture reads
 *   correctly on an opaque wall, seen from the lamp side. With light travelling
 *   along +z and +y up, that viewer's right hand is -x, so image columns run
 *   along -x. Set false for a rear-projection screen viewed from behind.
 * @returns {Uint8Array} the .stl file
 */
export function heightfieldToSTL(heights, { N, width, base, forWall = true }) {
  if (!Number.isInteger(N) || N < 2) throw new RangeError('N must be an integer >= 2');
  if (heights.length !== N * N) throw new RangeError(`expected ${N * N} heights, got ${heights.length}`);
  if (!(width > 0 && base > 0)) throw new RangeError('width and base must be positive');

  // Vertex tables in a right-handed frame: ix grows along +x, iy along +y.
  const coord = Float32Array.from({ length: N }, (_, i) => (i / (N - 1)) * width);
  const z = new Float32Array(N * N);
  for (let iy = 0; iy < N; iy++) {
    for (let ix = 0; ix < N; ix++) {
      const h = heights[(N - 1 - iy) * N + (forWall ? N - 1 - ix : ix)];
      if (!Number.isFinite(h) || base + h <= 0) {
        throw new RangeError(`invalid height ${h} mm: the solid would not be closed`);
      }
      z[iy * N + ix] = base + h;
    }
  }

  const count = triangleCount(N);
  const bytes = new Uint8Array(STL_HEADER_BYTES + STL_TRIANGLE_BYTES * count);
  const view = new DataView(bytes.buffer);
  // The header must not start with "solid", or readers may take it for ASCII.
  const label = `caustic-forge lens ${width}x${width} mm, units mm`;
  for (let i = 0; i < label.length && i < 80; i++) bytes[i] = label.charCodeAt(i) & 0x7f;
  view.setUint32(80, count, true);

  let p = STL_HEADER_BYTES;
  // A vertex is (ix, iy, top?). Triangles are counter-clockwise seen from outside.
  const tri = (ax, ay, at, bx, by, bt, cx, cy, ct) => {
    const x0 = coord[ax], y0 = coord[ay], z0 = at ? z[ay * N + ax] : 0;
    const x1 = coord[bx], y1 = coord[by], z1 = bt ? z[by * N + bx] : 0;
    const x2 = coord[cx], y2 = coord[cy], z2 = ct ? z[cy * N + cx] : 0;
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const f of [nx / l, ny / l, nz / l, x0, y0, z0, x1, y1, z1, x2, y2, z2]) {
      view.setFloat32(p, f, true);
      p += 4;
    }
    p += 2; // attribute byte count = 0
  };

  const M = N - 1;
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < M; x++) {
      tri(x, y, 1, x + 1, y, 1, x + 1, y + 1, 1);
      tri(x, y, 1, x + 1, y + 1, 1, x, y + 1, 1);
      tri(x, y, 0, x + 1, y + 1, 0, x + 1, y, 0);
      tri(x, y, 0, x, y + 1, 0, x + 1, y + 1, 0);
    }
  }
  // Walls: walk each side counter-clockwise (seen from +z), a -> b.
  const wall = (ax, ay, bx, by) => {
    tri(ax, ay, 0, bx, by, 0, bx, by, 1);
    tri(ax, ay, 0, bx, by, 1, ax, ay, 1);
  };
  for (let i = 0; i < M; i++) {
    wall(i, 0, i + 1, 0);
    wall(M, i, M, i + 1);
    wall(M - i, M, M - i - 1, M);
    wall(0, M - i, 0, M - i - 1);
  }
  return bytes;
}

/**
 * Parse a binary STL and audit it. Vertices are matched by exact float value, as
 * slicers do. `watertight` means every directed edge is used exactly once and its
 * reverse exactly once.
 */
export function inspectSTL(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = view.getUint32(80, true);
  const sizeOk = bytes.byteLength === STL_HEADER_BYTES + STL_TRIANGLE_BYTES * triangles;
  if (!sizeOk) return { triangles, sizeOk, finite: false, watertight: false };

  const ids = new Map();
  const edges = new Map();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let finite = true, volume6 = 0, badNormals = 0, degenerate = 0, repeatedEdges = 0;
  const EDGE = 2 ** 26;
  for (let t = 0; t < triangles; t++) {
    const o = STL_HEADER_BYTES + STL_TRIANGLE_BYTES * t;
    const f = [];
    for (let i = 0; i < 12; i++) {
      f.push(view.getFloat32(o + 4 * i, true));
      if (!Number.isFinite(f[i])) finite = false;
    }
    const v = [];
    for (let i = 0; i < 3; i++) {
      const [x, y, z] = f.slice(3 + 3 * i, 6 + 3 * i);
      const key = `${x},${y},${z}`;
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      v.push(id);
      [x, y, z].forEach((c, a) => {
        min[a] = Math.min(min[a], c);
        max[a] = Math.max(max[a], c);
      });
    }
    const [, , , ax, ay, az, bx, by, bz, cx, cy, cz] = f;
    volume6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const area2 = Math.hypot(nx, ny, nz);
    if (!(area2 > 0)) degenerate++;
    else if ((nx * f[0] + ny * f[1] + nz * f[2]) / area2 < 0.999) badNormals++;
    for (let i = 0; i < 3; i++) {
      const e = v[i] * EDGE + v[(i + 1) % 3];
      const seen = edges.get(e) ?? 0;
      if (seen) repeatedEdges++;
      edges.set(e, seen + 1);
    }
  }
  let openEdges = 0;
  for (const e of edges.keys()) {
    const a = Math.floor(e / EDGE);
    const b = e - a * EDGE;
    if (!edges.has(b * EDGE + a)) openEdges++;
  }
  return {
    triangles, sizeOk, finite, degenerate, badNormals, openEdges, repeatedEdges,
    vertices: ids.size,
    eulerCharacteristic: ids.size - edges.size / 2 + triangles,
    volumeMm3: volume6 / 6,
    bounds: { min, max },
    watertight: finite && degenerate === 0 && openEdges === 0 && repeatedEdges === 0,
  };
}
