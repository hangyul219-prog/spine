// Weight tools from Spine's Weights view: smooth, prune, direct set, swap one bone for another, copy and paste.
// They work on a per-vertex list of influences ({bone, x, y, w}); x and y are the vertex in that bone's space, so a
// bone that a vertex newly depends on needs `local(bone, vertex)` to place it.

export type Inf = { bone: number; x: number; y: number; w: number };
export type Local = (bone: number, vertex: number) => [number, number];

function normalize(list: Inf[], min = 0.0005): Inf[] {
  const kept = list.filter((q) => q.w > min);
  const out = kept.length ? kept : list.slice().sort((a, b) => b.w - a.w).slice(0, 1);
  const s = out.reduce((t, q) => t + q.w, 0) || 1;
  for (const q of out) q.w = s ? q.w / s : 1 / out.length;
  if (out.length === 1) out[0].w = 1;
  return out;
}

/** Gives one vertex exactly these weights per bone (normalized), keeping each bone's local position where known. */
function assign(list: Inf[], weights: Map<number, number>, local: Local, vertex: number): Inf[] {
  const out: Inf[] = [];
  for (const [bone, w] of weights) {
    if (w <= 0) continue;
    const old = list.find((q) => q.bone === bone);
    const [x, y] = old ? [old.x, old.y] : local(bone, vertex);
    out.push({ bone, x, y, w });
  }
  return out.length ? normalize(out) : list;
}

/** Neighbours of each vertex along the triangle edges. */
export function neighbours(triangles: number[], n: number): Set<number>[] {
  const out = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < triangles.length; i += 3) {
    const t = [triangles[i], triangles[i + 1], triangles[i + 2]];
    for (const a of t) for (const b of t) if (a !== b) out[a].add(b);
  }
  return out;
}

/** Spine's Smooth: blends each chosen vertex's weights toward the average of its neighbours, `passes` times. */
export function smoothWeights(ws: Inf[][], triangles: number[], verts: Iterable<number> | null, strength: number, local: Local, passes = 1): Inf[][] {
  const nb = neighbours(triangles, ws.length);
  const pick = verts ? [...verts] : ws.map((_, i) => i);
  let cur = ws;
  for (let p = 0; p < passes; p++) {
    const next = cur.map((l) => l.map((q) => ({ ...q })));
    for (const i of pick) {
      if (!nb[i].size) continue;
      const avg = new Map<number, number>();
      for (const j of nb[i]) for (const q of cur[j]) avg.set(q.bone, (avg.get(q.bone) ?? 0) + q.w / nb[i].size);
      const mine = new Map(cur[i].map((q) => [q.bone, q.w] as [number, number]));
      const all = new Set([...avg.keys(), ...mine.keys()]);
      const blend = new Map<number, number>();
      for (const b of all) blend.set(b, (mine.get(b) ?? 0) * (1 - strength) + (avg.get(b) ?? 0) * strength);
      next[i] = assign(cur[i], blend, local, i);
    }
    cur = next;
  }
  return cur;
}

/** Spine's Prune: drops influences under `threshold` and keeps at most `maxBones` per vertex. Returns how many went. */
export function pruneWeights(ws: Inf[][], threshold: number, maxBones: number, verts: Iterable<number> | null = null): number {
  let removed = 0;
  for (const i of verts ? [...verts] : ws.map((_, k) => k)) {
    const sorted = ws[i].slice().sort((a, b) => b.w - a.w);
    let keep = sorted.filter((q) => q.w >= threshold);
    if (!keep.length) keep = sorted.slice(0, 1);
    if (maxBones > 0) keep = keep.slice(0, maxBones);
    removed += ws[i].length - keep.length;
    ws[i] = normalize(keep.map((q) => ({ ...q })), 0);
  }
  return removed;
}

/** Sets one bone's weight on the chosen vertices directly (0..1); the other bones share the rest as before. */
export function setBoneWeight(ws: Inf[][], verts: Iterable<number>, bone: number, value: number, local: Local) {
  const v = Math.max(0, Math.min(1, value));
  for (const i of verts) {
    const others = ws[i].filter((q) => q.bone !== bone), rest = others.reduce((s, q) => s + q.w, 0);
    const m = new Map<number, number>();
    if (!others.length && v < 1) continue; // nothing to give the remainder to
    for (const q of others) m.set(q.bone, rest > 1e-6 ? (q.w / rest) * (1 - v) : (1 - v) / others.length);
    m.set(bone, v);
    ws[i] = assign(ws[i], m, local, i);
  }
}

/** Moves all weight from one bone to another (Spine's Swap / Replace). */
export function swapBones(ws: Inf[][], from: number, to: number, local: Local, verts: Iterable<number> | null = null): number {
  let n = 0;
  for (const i of verts ? [...verts] : ws.map((_, k) => k)) {
    const q = ws[i].find((p) => p.bone === from);
    if (!q) continue;
    const m = new Map(ws[i].filter((p) => p.bone !== from).map((p) => [p.bone, p.w] as [number, number]));
    m.set(to, (m.get(to) ?? 0) + q.w);
    ws[i] = assign(ws[i], m, local, i);
    n++;
  }
  return n;
}

/** Average weights of some vertices, to paste onto others. */
export function copyWeights(ws: Inf[][], verts: Iterable<number>): Map<number, number> {
  const out = new Map<number, number>();
  let c = 0;
  for (const i of verts) { c++; for (const q of ws[i]) out.set(q.bone, (out.get(q.bone) ?? 0) + q.w); }
  for (const [b, w] of out) out.set(b, w / (c || 1));
  return out;
}

export function pasteWeights(ws: Inf[][], verts: Iterable<number>, weights: Map<number, number>, local: Local) {
  for (const i of verts) ws[i] = assign(ws[i], new Map(weights), local, i);
}

/** Smooth brush step for one vertex, used by the feather brush: blends toward the neighbours by `amount`. */
export function featherVertex(ws: Inf[][], nb: Set<number>[], i: number, amount: number, local: Local) {
  if (!nb[i].size) return;
  const avg = new Map<number, number>();
  for (const j of nb[i]) for (const q of ws[j]) avg.set(q.bone, (avg.get(q.bone) ?? 0) + q.w / nb[i].size);
  const mine = new Map(ws[i].map((q) => [q.bone, q.w] as [number, number]));
  const blend = new Map<number, number>();
  for (const b of new Set([...avg.keys(), ...mine.keys()])) blend.set(b, (mine.get(b) ?? 0) * (1 - amount) + (avg.get(b) ?? 0) * amount);
  ws[i] = assign(ws[i], blend, local, i);
}

/** One row of Spine's Weights table: a bone bound to the mesh, its average and largest weight and how many vertices it touches. */
export interface WeightRow { bone: number; avg: number; max: number; count: number }

/** The bones that weigh the chosen vertices (all of them when `verts` is null or empty), heaviest first. */
export function weightTable(ws: Inf[][], verts: Iterable<number> | null = null): WeightRow[] {
  const pick = verts ? [...verts] : [];
  const idx = pick.length ? pick : ws.map((_, i) => i);
  const rows = new Map<number, WeightRow>();
  for (const i of idx) for (const q of ws[i] ?? []) {
    if (q.w <= 0) continue;
    const r = rows.get(q.bone) ?? { bone: q.bone, avg: 0, max: 0, count: 0 };
    r.avg += q.w; r.max = Math.max(r.max, q.w); r.count++;
    rows.set(q.bone, r);
  }
  for (const r of rows.values()) r.avg /= idx.length || 1;
  return [...rows.values()].sort((a, b) => b.avg - a.avg || a.bone - b.bone);
}

/**
 * Takes a bone off the mesh: its weight goes to the other bones of each vertex in proportion. A vertex held by that
 * bone alone goes to `fallback` whole. Returns how many vertices changed.
 */
export function removeBone(ws: Inf[][], bone: number, fallback: number, local: Local, verts: Iterable<number> | null = null): number {
  let n = 0;
  for (const i of verts ? [...verts] : ws.map((_, k) => k)) {
    if (!ws[i].some((q) => q.bone === bone)) continue;
    const rest = ws[i].filter((q) => q.bone !== bone);
    if (rest.length) ws[i] = normalize(rest.map((q) => ({ ...q })), 0);
    else { const [x, y] = local(fallback, i); ws[i] = [{ bone: fallback, x, y, w: 1 }]; }
    n++;
  }
  return n;
}

/**
 * Spine's weight locks: after a tool changed `next` from `old`, puts back each locked bone's old weight exactly and
 * scales the unlocked bones to fill what is left. A vertex whose unlocked bones were all taken away keeps its old weights.
 */
export function keepLocked(old: Inf[][], next: Inf[][], locked: Set<number>): Inf[][] {
  if (!locked.size) return next;
  return next.map((list, i) => {
    const before = old[i] ?? [];
    const lockedOld = before.filter((q) => locked.has(q.bone));
    // A locked bone stays at its old weight, which is 0 where it did not weigh the vertex before.
    if (!lockedOld.length && !list.some((q) => locked.has(q.bone))) return list;
    const free = list.filter((q) => !locked.has(q.bone)), freeSum = free.reduce((s, q) => s + q.w, 0);
    const room = Math.max(0, 1 - lockedOld.reduce((s, q) => s + q.w, 0));
    if (room > 1e-6 && freeSum <= 1e-6) return before.map((q) => ({ ...q }));
    const out = lockedOld.map((q) => ({ ...q }));
    for (const q of free) if (freeSum > 1e-6 && q.w > 0) out.push({ ...q, w: (q.w / freeSum) * room });
    return out.filter((q) => q.w > 0.0005);
  });
}
