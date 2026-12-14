// Mesh editing like Spine's Edit Mesh mode: add and delete vertices, re-triangulate, fill the inside with vertices,
// and keep the mesh's deform keys lined up with its vertices. All positions are world positions in the setup pose.

import { isWeighted, type MeshAttachment, type SpineDoc } from './doc';
import { hullEdges, pointInPolygon, readWeights, triangulate, writeWeights } from './mesh';

export interface BoneMath { index: number; worldToLocal(x: number, y: number): [number, number] }
/** What a mesh edit needs from the posed skeleton: the vertices in world space (setup pose) and the bones. */
export interface MeshCtx { world: number[]; bones: BoneMath[]; slotBone: BoneMath }

type Inf = { bone: number; x: number; y: number; w: number };

/** Barycentric weights of p in the triangle that holds it, or the nearest one (weights may then go negative). */
function locate(m: MeshAttachment, world: number[], px: number, py: number): { tri: [number, number, number]; bary: [number, number, number] } | null {
  let best: { tri: [number, number, number]; bary: [number, number, number] } | null = null, score = -Infinity;
  const t = m.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i], b = t[i + 1], c = t[i + 2];
    const ax = world[a * 2], ay = world[a * 2 + 1], bx = world[b * 2], by = world[b * 2 + 1], cx = world[c * 2], cy = world[c * 2 + 1];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, w = 1 - u - v;
    const s = Math.min(u, v, w);
    if (s > score) { score = s; best = { tri: [a, b, c], bary: [u, v, w] }; }
  }
  return best;
}

/** How many numbers each vertex takes in a deform key (2 per vertex, or 2 per bone influence when weighted). */
export function deformSizes(m: MeshAttachment): number[] {
  const n = m.uvs.length / 2;
  return isWeighted(m) ? readWeights(m, n).map((l) => l.length * 2) : new Array(n).fill(2);
}

/**
 * Rewrites the deform keys of one mesh after its vertices changed: `from[i]` is the old index of new vertex i, or -1
 * for a new vertex (which gets no offset).
 */
export function remapDeforms(doc: SpineDoc, skin: string, slot: string, key: string, oldSizes: number[], newSizes: number[], from: number[]) {
  const starts: number[] = [];
  oldSizes.reduce((s, v, i) => { starts[i] = s; return s + v; }, 0);
  for (const anim of Object.values(doc.animations ?? {})) {
    const keys = (anim.attachments?.[skin]?.[slot]?.[key] as any)?.deform as { offset?: number; vertices?: number[] }[] | undefined;
    if (!keys) continue;
    for (const k of keys) {
      const full = new Array((k.offset ?? 0)).fill(0).concat(k.vertices ?? []);
      const out: number[] = [];
      from.forEach((o, i) => {
        for (let j = 0; j < newSizes[i]; j++) out.push(o >= 0 && j < oldSizes[o] ? full[starts[o] + j] ?? 0 : 0);
      });
      let first = out.findIndex((v) => v !== 0), last = out.length - 1;
      while (last >= 0 && out[last] === 0) last--;
      if (first < 0) { delete k.offset; delete k.vertices; } else { if (first) k.offset = first; else delete k.offset; k.vertices = out.slice(first, last + 1); }
    }
  }
}

function rebuild(m: MeshAttachment, world: number[]) {
  m.triangles = triangulate(world, m.hull);
  m.edges = hullEdges(m.hull);
}

/**
 * Adds a vertex at world point (px, py). Inside the outline it becomes an inner vertex; outside it joins the outline
 * next to the nearest outline edge. UVs and weights come from the triangle around it. Returns the old→new index map.
 */
export function addMeshVertex(m: MeshAttachment, ctx: MeshCtx, px: number, py: number): { from: number[]; index: number } | null {
  const n = m.uvs.length / 2, world = ctx.world.slice();
  const hit = locate(m, world, px, py);
  if (!hit) return null;
  const [a, b, c] = hit.tri, [u, v, w] = hit.bary;
  const uv = [0, 1].map((k) => Math.max(0, Math.min(1, u * m.uvs[a * 2 + k] + v * m.uvs[b * 2 + k] + w * m.uvs[c * 2 + k])));
  const hull = world.slice(0, m.hull * 2);
  let at = n;
  if (!pointInPolygon(px, py, hull)) {
    // Nearest outline edge: insert between its two ends.
    let bd = Infinity;
    for (let i = 0; i < m.hull; i++) {
      const j = (i + 1) % m.hull, x0 = world[i * 2], y0 = world[i * 2 + 1], x1 = world[j * 2], y1 = world[j * 2 + 1];
      const dx = x1 - x0, dy = y1 - y0, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l)) : 0;
      const d = Math.hypot(px - x0 - dx * t, py - y0 - dy * t);
      if (d < bd) { bd = d; at = i + 1; }
    }
    m.hull++;
  }
  const from = Array.from({ length: n + 1 }, (_, i) => (i < at ? i : i === at ? -1 : i - 1));
  world.splice(at * 2, 0, px, py);
  m.uvs.splice(at * 2, 0, round6(uv[0]), round6(uv[1]));
  if (isWeighted(m, n)) {
    const ws = readWeights(m, n);
    const acc = new Map<number, number>();
    const cl = [u, v, w].map((q) => Math.max(0, q)), sum = cl[0] + cl[1] + cl[2] || 1;
    [a, b, c].forEach((vi, k) => { for (const q of ws[vi]) acc.set(q.bone, (acc.get(q.bone) ?? 0) + (q.w * cl[k]) / sum); });
    const inf: Inf[] = [...acc].filter(([, wt]) => wt > 1e-4).map(([bone, wt]) => { const [x, y] = ctx.bones[bone].worldToLocal(px, py); return { bone, x, y, w: wt }; });
    const tot = inf.reduce((s, q) => s + q.w, 0) || 1;
    for (const q of inf) q.w /= tot;
    ws.splice(at, 0, inf);
    m.vertices = writeWeights(ws);
  } else {
    const [x, y] = ctx.slotBone.worldToLocal(px, py);
    m.vertices.splice(at * 2, 0, round2(x), round2(y));
  }
  rebuild(m, world);
  return { from, index: at };
}

/** Deletes vertices (the outline keeps at least 3). Returns the old index of each remaining vertex, or null if refused. */
export function deleteMeshVertices(m: MeshAttachment, ctx: MeshCtx, del: Set<number>): number[] | null {
  const n = m.uvs.length / 2;
  const hullLeft = [...Array(m.hull).keys()].filter((i) => !del.has(i)).length;
  if (hullLeft < 3 || n - del.size < 3) return null;
  const keep = [...Array(n).keys()].filter((i) => !del.has(i));
  const world = keep.flatMap((i) => [ctx.world[i * 2], ctx.world[i * 2 + 1]]);
  m.uvs = keep.flatMap((i) => [m.uvs[i * 2], m.uvs[i * 2 + 1]]);
  if (isWeighted(m, n)) { const ws = readWeights(m, n); m.vertices = writeWeights(keep.map((i) => ws[i])); }
  else m.vertices = keep.flatMap((i) => [m.vertices[i * 2], m.vertices[i * 2 + 1]]);
  m.hull = hullLeft;
  rebuild(m, world);
  return keep;
}

/** Triangulates again from where the vertices are now (Spine does this whenever vertices change). */
export function retriangulate(m: MeshAttachment, ctx: MeshCtx) { rebuild(m, ctx.world); }

/** Spine's "Generate": fills the inside of the outline with evenly spaced vertices, `spacing` world units apart. */
export function fillMesh(m: MeshAttachment, ctx: MeshCtx, spacing: number): number[] {
  const hull = ctx.world.slice(0, m.hull * 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < hull.length; i += 2) { x0 = Math.min(x0, hull[i]); x1 = Math.max(x1, hull[i]); y0 = Math.min(y0, hull[i + 1]); y1 = Math.max(y1, hull[i + 1]); }
  const s = Math.max(spacing, Math.max(x1 - x0, y1 - y0) / 40);
  const pts: [number, number][] = [];
  for (let y = y0 + s / 2; y < y1; y += s) for (let x = x0 + s / 2; x < x1; x += s) {
    if (!pointInPolygon(x, y, hull)) continue;
    // Keep clear of the outline and of vertices already there.
    let near = false;
    for (let i = 0; i < ctx.world.length && !near; i += 2) if (Math.hypot(ctx.world[i] - x, ctx.world[i + 1] - y) < s * 0.45) near = true;
    for (let i = 0; i < m.hull && !near; i++) {
      const j = (i + 1) % m.hull, ax = hull[i * 2], ay = hull[i * 2 + 1], dx = hull[j * 2] - ax, dy = hull[j * 2 + 1] - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < s * 0.35) near = true;
    }
    if (!near) pts.push([x, y]);
  }
  const added: number[] = [];
  let world = ctx.world.slice();
  for (const [x, y] of pts) {
    const r = addMeshVertex(m, { ...ctx, world }, x, y);
    if (!r) continue;
    world.splice(r.index * 2, 0, x, y);
    added.push(r.index);
  }
  return added;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e5) / 1e5;
