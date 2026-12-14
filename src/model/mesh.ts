// Mesh building: grid and outline meshes from an image, Delaunay triangulation, automatic weights,
// and conversion between weighted and plain vertices.

import { isWeighted, type MeshAttachment, type RegionAttachment } from './doc';

const RAD = Math.PI / 180;

/** Bowyer–Watson Delaunay triangulation. Returns triangle indices into pts (x,y pairs). */
export function delaunay(pts: number[]): number[] {
  const n = pts.length / 2;
  if (n < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) { minX = Math.min(minX, pts[i * 2]); maxX = Math.max(maxX, pts[i * 2]); minY = Math.min(minY, pts[i * 2 + 1]); maxY = Math.max(maxY, pts[i * 2 + 1]); }
  const d = Math.max(maxX - minX, maxY - minY) * 20 + 1, cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const P = pts.slice();
  P.push(cx - d, cy - d, cx + d, cy - d, cx, cy + d);
  type T = { a: number; b: number; c: number; x: number; y: number; r: number };
  const circ = (a: number, b: number, c: number): T => {
    const ax = P[a * 2], ay = P[a * 2 + 1], bx = P[b * 2], by = P[b * 2 + 1], qx = P[c * 2], qy = P[c * 2 + 1];
    const D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by)) || 1e-12;
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / D;
    return { a, b, c, x: ux, y: uy, r: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris: T[] = [circ(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const x = P[i * 2], y = P[i * 2 + 1];
    const bad: T[] = [], keep: T[] = [];
    for (const t of tris) ((x - t.x) ** 2 + (y - t.y) ** 2 < t.r * (1 + 1e-9) ? bad : keep).push(t);
    const edges = new Map<string, [number, number]>();
    for (const t of bad) for (const [p, q] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
      const k = p < q ? `${p},${q}` : `${q},${p}`;
      if (edges.has(k)) edges.delete(k); else edges.set(k, [p, q]);
    }
    tris = keep;
    for (const [p, q] of edges.values()) tris.push(circ(p, q, i));
  }
  const out: number[] = [];
  for (const t of tris) if (t.a < n && t.b < n && t.c < n) {
    // Counter-clockwise in y-up space.
    const cr = (P[t.b * 2] - P[t.a * 2]) * (P[t.c * 2 + 1] - P[t.a * 2 + 1]) - (P[t.b * 2 + 1] - P[t.a * 2 + 1]) * (P[t.c * 2] - P[t.a * 2]);
    if (Math.abs(cr) < 1e-9) continue;
    out.push(...(cr > 0 ? [t.a, t.b, t.c] : [t.a, t.c, t.b]));
  }
  return out;
}

export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length / 2 - 1; i < poly.length / 2; j = i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1], xj = poly[j * 2], yj = poly[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Triangulates hull + interior points (UV space, 0..1) and drops triangles outside the hull.
 * The first `hull` points must be the outline in order.
 */
export function triangulate(uvs: number[], hull: number): number[] {
  const tris = delaunay(uvs);
  if (hull < 3) return tris;
  const poly = uvs.slice(0, hull * 2);
  const out: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    const cx = (uvs[a * 2] + uvs[b * 2] + uvs[c * 2]) / 3, cy = (uvs[a * 2 + 1] + uvs[b * 2 + 1] + uvs[c * 2 + 1]) / 3;
    if (pointInPolygon(cx, cy, poly)) out.push(a, b, c);
  }
  return out;
}

/** Region's local transform: uv (0..1, v down) → bone-space point. */
export function regionUvToLocal(r: RegionAttachment) {
  const w = r.width, h = r.height, sx = r.scaleX ?? 1, sy = r.scaleY ?? 1, rot = (r.rotation ?? 0) * RAD, ox = r.x ?? 0, oy = r.y ?? 0;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  return (u: number, v: number): [number, number] => {
    const lx = (u - 0.5) * w * sx, ly = (0.5 - v) * h * sy;
    return [lx * cos - ly * sin + ox, lx * sin + ly * cos + oy];
  };
}

/** Grid mesh: outline vertices first (the hull), then interior points. */
export function gridMesh(r: RegionAttachment, cols: number, rows: number): MeshAttachment {
  const uvs: number[] = [];
  const at = (i: number, j: number) => uvs.push(i / cols, j / rows);
  for (let i = 0; i < cols; i++) at(i, 0);
  for (let j = 0; j < rows; j++) at(cols, j);
  for (let i = cols; i > 0; i--) at(i, rows);
  for (let j = rows; j > 0; j--) at(0, j);
  const hull = uvs.length / 2;
  for (let j = 1; j < rows; j++) for (let i = 1; i < cols; i++) at(i, j);
  return finishMesh(r, uvs, hull);
}

/**
 * Outline mesh: traces the image's opaque area into a polygon, simplifies it, and fills the inside with a grid.
 * `alpha(x, y)` returns 0..255 for pixel x,y.
 */
export function outlineMesh(r: RegionAttachment, imgW: number, imgH: number, alpha: (x: number, y: number) => number, detail = 12, inner = 3): MeshAttachment {
  const cell = Math.max(2, Math.round(Math.max(imgW, imgH) / 64));
  const gw = Math.ceil(imgW / cell) + 2, gh = Math.ceil(imgH / cell) + 2;
  const grid = new Uint8Array(gw * gh);
  for (let gy = 1; gy < gh - 1; gy++) for (let gx = 1; gx < gw - 1; gx++) {
    let on = 0;
    for (let y = (gy - 1) * cell; y < Math.min(imgH, gy * cell) && !on; y++) for (let x = (gx - 1) * cell; x < Math.min(imgW, gx * cell); x++) if (alpha(x, y) > 8) { on = 1; break; }
    grid[gy * gw + gx] = on;
  }
  // Dilate by one cell so the outline sits outside the art.
  const g2 = grid.slice();
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) if (!grid[y * gw + x] && (grid[y * gw + x - 1] || grid[y * gw + x + 1] || grid[(y - 1) * gw + x] || grid[(y + 1) * gw + x])) g2[y * gw + x] = 1;
  const contour = traceLargest(g2, gw, gh);
  if (contour.length < 6) return gridMesh(r, 2, 2);
  // Grid corner (x, y) → uv; grid cells were offset by one.
  let poly: number[] = [];
  for (let i = 0; i < contour.length; i += 2) poly.push(clamp(((contour[i] - 1) * cell) / imgW), clamp(((contour[i + 1] - 1) * cell) / imgH));
  poly = simplify(poly, Math.max(0.004, 1 / (detail * 4)));
  if (poly.length / 2 > detail * 3) poly = simplify(poly, 1 / (detail * 2));
  const uvs = poly.slice();
  const hull = uvs.length / 2;
  for (let j = 1; j < inner; j++) for (let i = 1; i < inner; i++) {
    const u = i / inner, v = j / inner;
    if (pointInPolygon(u, v, poly)) uvs.push(u, v);
  }
  return finishMesh(r, uvs, hull);
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));

function finishMesh(r: RegionAttachment, uvs: number[], hull: number): MeshAttachment {
  const toLocal = regionUvToLocal(r);
  const vertices: number[] = [];
  for (let i = 0; i < uvs.length; i += 2) { const [x, y] = toLocal(uvs[i], uvs[i + 1]); vertices.push(round(x), round(y)); }
  const mesh: MeshAttachment = { type: 'mesh', uvs: uvs.map(round6), triangles: triangulate(uvs, hull), vertices, hull, width: r.width, height: r.height };
  if (r.path) mesh.path = r.path;
  if (r.color) mesh.color = r.color;
  mesh.edges = hullEdges(hull);
  return mesh;
}

export const hullEdges = (hull: number) => Array.from({ length: hull }, (_, i) => [i * 2, ((i + 1) % hull) * 2]).flat();

/** Outline of the largest filled area on a binary grid, as cell-corner coordinates (y down). */
function traceLargest(g: Uint8Array, w: number, h: number): number[] {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? g[y * w + x] : 0);
  const next = new Map<number, number[]>();
  const id = (x: number, y: number) => y * (w + 1) + x;
  const add = (x0: number, y0: number, x1: number, y1: number) => { const k = id(x0, y0); (next.get(k) ?? next.set(k, []).get(k)!).push(id(x1, y1)); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  let best: number[] = [];
  while (next.size) {
    const start = next.keys().next().value as number;
    const loop: number[] = [];
    let cur = start;
    for (let guard = 0; guard < (w + 1) * (h + 1) * 4; guard++) {
      const list = next.get(cur);
      if (!list?.length) break;
      const nx = list.pop()!;
      if (!list.length) next.delete(cur);
      loop.push(cur % (w + 1), Math.floor(cur / (w + 1)));
      cur = nx;
      if (cur === start) break;
    }
    if (loop.length > best.length) best = loop;
  }
  // Drop points in the middle of straight runs.
  const out: number[] = [], n = best.length / 2;
  for (let i = 0; i < n; i++) {
    const px = best[((i + n - 1) % n) * 2], py = best[((i + n - 1) % n) * 2 + 1], x = best[i * 2], y = best[i * 2 + 1], qx = best[((i + 1) % n) * 2], qy = best[((i + 1) % n) * 2 + 1];
    if ((x - px) * (qy - y) - (y - py) * (qx - x) !== 0) out.push(x, y);
  }
  return out;
}

/** Douglas–Peucker on a closed polygon. */
function simplify(poly: number[], tol: number): number[] {
  const n = poly.length / 2;
  if (n <= 4) return poly;
  // Split at the two farthest-apart points.
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) { const d = (poly[i * 2] - poly[0]) ** 2 + (poly[i * 2 + 1] - poly[1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const dp = (a: number, b: number) => {
    const ax = poly[a * 2], ay = poly[a * 2 + 1], bx = poly[(b % n) * 2], by = poly[(b % n) * 2 + 1];
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = poly[(i % n) * 2], py = poly[(i % n) * 2 + 1];
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1e-9;
      const d = Math.abs((px - ax) * dy - (py - ay) * dx) / l;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi % n] = 1; dp(a, mi); dp(mi, b); }
  };
  dp(0, far); dp(far, n);
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(poly[i * 2], poly[i * 2 + 1]);
  return out;
}

export interface BoneLike { index: number; a: number; b: number; c: number; d: number; worldX: number; worldY: number; length: number }

/**
 * Binds a mesh to bones. `world(i)` gives vertex i in world space now; weights come from distance
 * to each bone's segment (closest bones win, at most 4 per vertex, normalized).
 */
export function autoWeights(m: MeshAttachment, world: (i: number) => [number, number], bones: BoneLike[], falloff = 2): number[] {
  const n = m.uvs.length / 2, out: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = world(i);
    let ws = bones.map((b) => {
      const tx = b.worldX + b.a * b.length, ty = b.worldY + b.c * b.length;
      const dx = tx - b.worldX, dy = ty - b.worldY, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - b.worldX) * dx + (y - b.worldY) * dy) / l)) : 0;
      const d = Math.hypot(x - b.worldX - dx * t, y - b.worldY - dy * t);
      return { b, w: 1 / Math.pow(d + 1, falloff) };
    });
    ws.sort((p, q) => q.w - p.w);
    ws = ws.slice(0, 4);
    const sum = ws.reduce((s, q) => s + q.w, 0) || 1;
    ws = ws.map((q) => ({ b: q.b, w: q.w / sum })).filter((q) => q.w > 0.01);
    const s2 = ws.reduce((s, q) => s + q.w, 0) || 1;
    out.push(ws.length);
    for (const { b, w } of ws) {
      const det = b.a * b.d - b.b * b.c || 1e-9, px = x - b.worldX, py = y - b.worldY;
      out.push(b.index, round((px * b.d - py * b.b) / det), round((py * b.a - px * b.c) / det), round6(w / s2));
    }
  }
  return out;
}

/** Weighted vertex data → per-vertex list of influences. */
export function readWeights(m: { vertices: number[]; uvs?: number[] }, n = (m.uvs?.length ?? 0) / 2): { bone: number; x: number; y: number; w: number }[][] {
  const v = m.vertices, out: { bone: number; x: number; y: number; w: number }[][] = [];
  if (!isWeighted(m, n)) return out;
  let p = 0;
  for (let i = 0; i < n; i++) {
    const c = v[p++], list = [];
    for (let j = 0; j < c; j++, p += 4) list.push({ bone: v[p], x: v[p + 1], y: v[p + 2], w: v[p + 3] });
    out.push(list);
  }
  return out;
}

export function writeWeights(list: { bone: number; x: number; y: number; w: number }[][]): number[] {
  const out: number[] = [];
  for (const inf of list) { out.push(inf.length); for (const q of inf) out.push(q.bone, round(q.x), round(q.y), round6(q.w)); }
  return out;
}

/** Turns a weighted mesh back into plain vertices in the slot bone's space. */
export function unweight(m: MeshAttachment, world: (i: number) => [number, number], slotBone: BoneLike): number[] {
  const n = m.uvs.length / 2, out: number[] = [];
  const det = slotBone.a * slotBone.d - slotBone.b * slotBone.c || 1e-9;
  for (let i = 0; i < n; i++) {
    const [x, y] = world(i), px = x - slotBone.worldX, py = y - slotBone.worldY;
    out.push(round((px * slotBone.d - py * slotBone.b) / det), round((py * slotBone.a - px * slotBone.c) / det));
  }
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e5) / 1e5;

/**
 * An outline mesh with inside points every `spacing` pixels, so a piece can bend smoothly where weights change
 * (a limb at its joints). Inside points too close to the outline are left out to avoid sliver triangles.
 */
export function denseOutlineMesh(r: RegionAttachment, imgW: number, imgH: number, alpha: (x: number, y: number) => number, spacing: number, detail = 14): MeshAttachment {
  const base = outlineMesh(r, imgW, imgH, alpha, detail, 1);
  const hull = base.hull ?? base.uvs.length / 2;
  const poly = base.uvs.slice(0, hull * 2);
  const uvs = poly.slice();
  const step = Math.max(2, spacing);
  const near = (x: number, y: number) => {
    for (let i = 0; i < hull; i++) {
      const j = (i + 1) % hull;
      const ax = poly[i * 2] * imgW, ay = poly[i * 2 + 1] * imgH, bx = poly[j * 2] * imgW, by = poly[j * 2 + 1] * imgH;
      const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < step * 0.45) return true;
    }
    return false;
  };
  const nx = Math.max(1, Math.round(imgW / step)), ny = Math.max(1, Math.round(imgH / step));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = (i / nx) * imgW, y = (j / ny) * imgH;
    if (pointInPolygon(x / imgW, y / imgH, poly) && !near(x, y)) uvs.push(x / imgW, y / imgH);
  }
  return finishMesh(r, uvs, hull);
}
