// Keyframe editing on 4.x timelines. Curves in 4.x are absolute (time, value) handles, so every edit
// first turns them into 0..1 handles, changes keys, then turns them back. That keeps easing shapes intact
// when keys move or values change.

import { parseColor, type AnimationData, type Key } from './doc';

export type Getter = (k: Key) => number;
const num = (f: string, d: number): Getter => (k) => (typeof k[f] === 'number' ? (k[f] as number) : d);
const col = (field: string, i: number): Getter => (k) => parseColor(k[field] as string)[i];

/** Channel readers for a timeline by name. `percent` means one 0..1 curve (deform-style). */
export function channels(name: string): { get: Getter[]; percent?: boolean; curve: boolean } {
  switch (name) {
    case 'rotate': case 'translatex': case 'translatey': case 'shearx': case 'sheary': case 'alpha':
      return { get: [num('value', 0)], curve: true };
    case 'scalex': case 'scaley': return { get: [num('value', 1)], curve: true };
    case 'translate': case 'shear': return { get: [num('x', 0), num('y', 0)], curve: true };
    case 'scale': return { get: [num('x', 1), num('y', 1)], curve: true };
    case 'rgba': return { get: [0, 1, 2, 3].map((i) => col('color', i)), curve: true };
    case 'rgb': return { get: [0, 1, 2].map((i) => col('color', i)), curve: true };
    case 'rgba2': return { get: [0, 1, 2, 3].map((i) => col('light', i)).concat([0, 1, 2].map((i) => col('dark', i))), curve: true };
    case 'ik': return { get: [num('mix', 1), num('softness', 0)], curve: true };
    case 'transform': return { get: ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY'].map((f) => num(f, 1)), curve: true };
    case 'position': case 'spacing': return { get: [num('value', 0)], curve: true };
    case 'pathmix': return { get: ['mixRotate', 'mixX', 'mixY'].map((f) => num(f, 1)), curve: true };
    case 'deform': return { get: [], percent: true, curve: true };
    case 'inertia': case 'strength': case 'damping': case 'mass': case 'wind': case 'gravity': case 'mix':
      return { get: [num('value', 0)], curve: true };
    case 'slidertime': case 'slidermix': return { get: [num('value', 1)], curve: true };
    default: return { get: [], curve: false };
  }
}

/** One normalized bezier [cx1, cy1, cx2, cy2] per key (first channel's shape), 'stepped' or null for linear. */
export type Norm = [number, number, number, number] | 'stepped' | null;

export function normalize(keys: Key[], name: string): Norm[] {
  const ch = channels(name);
  return keys.map((k, i) => {
    const n = keys[i + 1];
    if (k.curve === 'stepped') return 'stepped';
    if (!Array.isArray(k.curve) || !n || k.curve.length < 4) return null;
    const t0 = k.time ?? 0, t1 = n.time ?? 0, dt = t1 - t0 || 1;
    // Use the channel that moves the most so the shape is well defined.
    let best = 0, bestD = -1;
    const gets = ch.percent ? [] : ch.get;
    gets.forEach((g, j) => { const d = Math.abs(g(n) - g(k)); if (d > bestD && k.curve!.length >= j * 4 + 4) { bestD = d; best = j; } });
    const c = k.curve as number[], o = best * 4;
    const v0 = ch.percent ? 0 : gets[best]?.(k) ?? 0, v1 = ch.percent ? 1 : gets[best]?.(n) ?? 1, dv = v1 - v0;
    const nx1 = (c[o] - t0) / dt, nx2 = (c[o + 2] - t0) / dt;
    const ny1 = Math.abs(dv) > 1e-9 ? (c[o + 1] - v0) / dv : nx1, ny2 = Math.abs(dv) > 1e-9 ? (c[o + 3] - v0) / dv : nx2;
    return [nx1, ny1, nx2, ny2];
  });
}

export function denormalize(keys: Key[], name: string, norm: Norm[]) {
  const ch = channels(name);
  keys.forEach((k, i) => {
    const c = norm[i], n = keys[i + 1];
    if (c === 'stepped') { k.curve = 'stepped'; return; }
    if (!c || !n || !ch.curve) { delete k.curve; return; }
    const t0 = k.time ?? 0, t1 = n.time ?? 0, out: number[] = [];
    const nx1 = clamp01(c[0]), nx2 = clamp01(c[2]);
    if (ch.percent) out.push(t0 + (t1 - t0) * nx1, c[1], t0 + (t1 - t0) * nx2, c[3]);
    else for (const g of ch.get) { const v0 = g(k), v1 = g(n); out.push(t0 + (t1 - t0) * nx1, v0 + (v1 - v0) * c[1], t0 + (t1 - t0) * nx2, v0 + (v1 - v0) * c[3]); }
    k.curve = out;
  });
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Runs an edit on a key list with curves held in normalized form. */
export function editKeys(keys: Key[], name: string, fn: (keys: Key[], norm: Norm[]) => void) {
  const norm = normalize(keys, name);
  fn(keys, norm);
  // Keep norm aligned with keys if fn reordered: callers splice both together.
  const order = keys.map((k, i) => ({ k, n: norm[i] })).sort((a, b) => (a.k.time ?? 0) - (b.k.time ?? 0));
  keys.length = 0; norm.length = 0;
  for (const o of order) { keys.push(o.k); norm.push(o.n); }
  denormalize(keys, name, norm);
}

export const EPS = 1e-4;

/** Sets (or inserts) a key at time t with the given fields. Returns the key. */
export function setKey(keys: Key[], name: string, t: number, fields: Record<string, unknown>): Key {
  let out!: Key;
  // Remember the eased span a new key lands in, so it can be split exactly afterwards.
  const exists = keys.some((k) => Math.abs((k.time ?? 0) - t) < EPS);
  const sorted = [...keys].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const prevKey = exists ? undefined : [...sorted].reverse().find((k) => (k.time ?? 0) < t);
  const nextKey = exists ? undefined : sorted.find((k) => (k.time ?? 0) > t);
  const span = prevKey && nextKey && Array.isArray(prevKey.curve) ? { curve: [...(prevKey.curve as number[])], t0: prevKey.time ?? 0, t1: nextKey.time ?? 0 } : null;
  editKeys(keys, name, (ks, norm) => {
    const i = ks.findIndex((k) => Math.abs((k.time ?? 0) - t) < EPS);
    if (i >= 0) { Object.assign(ks[i], fields); out = ks[i]; return; }
    out = { time: round(t), ...fields };
    // A new key inside an eased span keeps that span's ease on the left part.
    const prev = [...ks].reverse().findIndex((k) => (k.time ?? 0) < t);
    const pi = prev < 0 ? -1 : ks.length - 1 - prev;
    ks.push(out);
    norm.push(pi >= 0 ? norm[pi] : null);
  });
  if (span && prevKey && nextKey) splitSpan(name, span, prevKey, out, nextKey, t);
  if (out.time === 0) delete out.time;
  return out;
}

/** Point on a cubic bezier and its two halves at parameter u (de Casteljau). */
function splitBezier(p: number[][], u: number) {
  const l = (a: number[], b: number[]) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const a = l(p[0], p[1]), b = l(p[1], p[2]), c = l(p[2], p[3]), d = l(a, b), e = l(b, c), m = l(d, e);
  return { left: [p[0], a, d, m], right: [m, e, c, p[3]] };
}

/** Parameter u where the bezier's x reaches x (x is monotonic for valid curves). */
function solveU(p: number[][], x: number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    const u = (lo + hi) / 2, v = 1 - u;
    const xu = v * v * v * p[0][0] + 3 * v * v * u * p[1][0] + 3 * v * u * u * p[2][0] + u * u * u * p[3][0];
    if (xu < x) lo = u; else hi = u;
  }
  return (lo + hi) / 2;
}

/**
 * A key placed inside an eased span splits that span's bezier exactly, per channel, so the motion keeps
 * its shape (Spine does the same). If the new key's value differs from the curve's value there, each half
 * is stretched to reach it.
 */
function splitSpan(name: string, span: { curve: number[]; t0: number; t1: number }, prev: Key, mid: Key, next: Key, t: number) {
  const ch = channels(name);
  if (!ch.curve) return;
  const gets: (Getter | null)[] = ch.percent ? [null] : ch.get;
  if (!gets.length || span.curve.length < gets.length * 4 || !(t > span.t0 && t < span.t1)) return;
  const left: number[] = [], right: number[] = [];
  gets.forEach((g, j) => {
    const c = span.curve, o = j * 4;
    const v0 = g ? g(prev) : 0, v1 = g ? g(next) : 1, vm = g ? g(mid) : 0;
    const pts = [[span.t0, v0], [c[o], c[o + 1]], [c[o + 2], c[o + 3]], [span.t1, v1]];
    const { left: L, right: R } = splitBezier(pts, solveU(pts, t));
    const vs = L[3][1];
    // Map each half's values from the curve's own [start, split] range to the keys' real values.
    const fit = (y: number, x: number, a: number, b: number, ta: number, tb: number, xa: number, xb: number) =>
      Math.abs(b - a) > 1e-9 ? ta + (y - a) * (tb - ta) / (b - a) : ta + (tb - ta) * (x - xa) / ((xb - xa) || 1);
    if (g) {
      left.push(L[1][0], fit(L[1][1], L[1][0], v0, vs, v0, vm, span.t0, t), L[2][0], fit(L[2][1], L[2][0], v0, vs, v0, vm, span.t0, t));
      right.push(R[1][0], fit(R[1][1], R[1][0], vs, v1, vm, v1, t, span.t1), R[2][0], fit(R[2][1], R[2][0], vs, v1, vm, v1, t, span.t1));
    } else {
      // Percent curves (deform, sequence): each half runs 0..1 on its own.
      left.push(L[1][0], fit(L[1][1], L[1][0], 0, vs, 0, 1, span.t0, t), L[2][0], fit(L[2][1], L[2][0], 0, vs, 0, 1, span.t0, t));
      right.push(R[1][0], fit(R[1][1], R[1][0], vs, 1, 0, 1, t, span.t1), R[2][0], fit(R[2][1], R[2][0], vs, 1, 0, 1, t, span.t1));
    }
  });
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  prev.curve = left.map(r);
  mid.curve = right.map(r);
}

export function deleteKeys(keys: Key[], name: string, times: number[]) {
  editKeys(keys, name, (ks, norm) => {
    for (let i = ks.length - 1; i >= 0; i--) if (times.some((t) => Math.abs((ks[i].time ?? 0) - t) < EPS)) { ks.splice(i, 1); norm.splice(i, 1); }
  });
}

/** Moves keys at `from` times by dt (keys landing on an existing key replace it). */
export function moveKeys(keys: Key[], name: string, from: number[], dt: number) {
  editKeys(keys, name, (ks, norm) => {
    const moving = new Set(ks.filter((k) => from.some((t) => Math.abs((k.time ?? 0) - t) < EPS)));
    for (const k of moving) k.time = Math.max(0, round((k.time ?? 0) + dt));
    for (let i = ks.length - 1; i >= 0; i--) {
      if (moving.has(ks[i])) continue;
      if ([...moving].some((m) => Math.abs((m.time ?? 0) - (ks[i].time ?? 0)) < EPS)) { ks.splice(i, 1); norm.splice(i, 1); }
    }
  });
  for (const k of keys) if (k.time === 0) delete k.time;
}

/** Sets the curve going out of the key at time t. */
export function setCurve(keys: Key[], name: string, t: number, c: Norm) {
  editKeys(keys, name, (ks, norm) => {
    const i = ks.findIndex((k) => Math.abs((k.time ?? 0) - t) < EPS);
    if (i >= 0) norm[i] = c;
  });
}

export function curveAt(keys: Key[], name: string, t: number): Norm {
  const i = keys.findIndex((k) => Math.abs((k.time ?? 0) - t) < EPS);
  return i < 0 ? null : normalize(keys, name)[i];
}

export const PRESETS: Record<string, Norm> = {
  '선형': null,
  '계단': 'stepped',
  '부드럽게': [0.25, 0, 0.75, 1],
  '천천히 시작': [0.42, 0, 1, 1],
  '천천히 끝': [0, 0, 0.58, 1],
  '빠르게 튕김': [0.34, 1.56, 0.64, 1],
  '묵직하게': [0.7, 0, 0.84, 0],
  '스냅': [0.1, 0.9, 0.2, 1],
};

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** Every timeline in an animation, with a path to reach it. */
export interface TimelineRef { group: 'bones' | 'slots' | 'ik' | 'transform' | 'path' | 'physics' | 'slider' | 'deform' | 'drawOrder' | 'events'; owner: string; name: string; keys: Key[]; skin?: string; att?: string }

export function timelines(anim: AnimationData): TimelineRef[] {
  const out: TimelineRef[] = [];
  for (const [owner, tls] of Object.entries(anim.bones ?? {})) for (const [name, keys] of Object.entries(tls)) if (keys?.length) out.push({ group: 'bones', owner, name, keys });
  for (const [owner, tls] of Object.entries(anim.slots ?? {})) for (const [name, keys] of Object.entries(tls)) if (keys?.length) out.push({ group: 'slots', owner, name, keys });
  for (const [owner, keys] of Object.entries(anim.ik ?? {})) if (keys.length) out.push({ group: 'ik', owner, name: 'ik', keys });
  for (const [owner, keys] of Object.entries((anim.transform ?? {}) as Record<string, Key[]>)) if (keys.length) out.push({ group: 'transform', owner, name: 'transform', keys });
  for (const [owner, tls] of Object.entries((anim.path ?? {}) as Record<string, Record<string, Key[]>>)) for (const [name, keys] of Object.entries(tls)) if (keys?.length) out.push({ group: 'path', owner, name: name === 'mix' ? 'pathmix' : name, keys });
  for (const [owner, tls] of Object.entries(anim.physics ?? {})) for (const [name, keys] of Object.entries(tls)) if (keys?.length) out.push({ group: 'physics', owner, name, keys });
  for (const [owner, tls] of Object.entries(anim.slider ?? {})) for (const [name, keys] of Object.entries(tls)) if (keys?.length) out.push({ group: 'slider', owner, name: name === 'mix' ? 'slidermix' : 'slidertime', keys });
  for (const [skin, slots] of Object.entries(anim.attachments ?? {})) for (const [owner, atts] of Object.entries(slots)) for (const [att, tls] of Object.entries(atts)) if (tls.deform?.length) out.push({ group: 'deform', owner, name: 'deform', keys: tls.deform, skin, att });
    for (const [skin, slots] of Object.entries(anim.attachments ?? {})) for (const [owner, atts] of Object.entries(slots)) for (const [att, tls] of Object.entries(atts)) if (tls.sequence?.length) out.push({ group: 'deform', owner, name: 'sequence', keys: tls.sequence, skin, att });
  if (anim.drawOrder?.length) out.push({ group: 'drawOrder', owner: '', name: 'drawOrder', keys: anim.drawOrder as Key[] });
  if (anim.events?.length) out.push({ group: 'events', owner: '', name: 'events', keys: anim.events as unknown as Key[] });
  return out;
}

/** A copy of the animation where every key holds until the next one (Spine's "Stepped" playback). */
export function steppedAnimation(a: AnimationData): AnimationData {
  const copy = structuredClone(a);
  const walk = (o: any) => {
    if (Array.isArray(o)) { for (const k of o) if (k && typeof k === 'object' && !Array.isArray(k)) k.curve = 'stepped'; return; }
    if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v);
  };
  for (const g of ['bones', 'slots', 'ik', 'transform', 'path', 'physics', 'slider', 'attachments'] as const) walk((copy as any)[g]);
  return copy;
}

/** Removes empty timelines and groups so saved files stay clean. */
export function prune(anim: AnimationData) {
  const clean = (o: Record<string, any> | undefined) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (Array.isArray(v)) { if (!v.length) delete o[k]; }
      else if (v && typeof v === 'object') { clean(v); if (!Object.keys(v).length) delete o[k]; }
    }
  };
  for (const g of ['bones', 'slots', 'ik', 'transform', 'path', 'physics', 'slider', 'attachments'] as const) { clean(anim[g] as any); if (anim[g] && !Object.keys(anim[g] as object).length) delete anim[g]; }
  if (anim.drawOrder && !anim.drawOrder.length) delete anim.drawOrder;
  if (anim.events && !anim.events.length) delete anim.events;
}

const sameTime = (a: number, b: number) => Math.abs(a - b) < EPS;
const dropCollisions = (ks: Key[], norm: Norm[], moved: Set<Key>) => {
  for (let i = ks.length - 1; i >= 0; i--) if (!moved.has(ks[i]) && [...moved].some((m) => sameTime(m.time ?? 0, ks[i].time ?? 0))) { ks.splice(i, 1); norm.splice(i, 1); }
};

/** Stretches (factor > 1) or squeezes the chosen keys' times around `pivot`, keeping their curves' shapes. */
export function scaleKeys(keys: Key[], name: string, from: number[], pivot: number, factor: number) {
  editKeys(keys, name, (ks, norm) => {
    const moved = new Set(ks.filter((k) => from.some((t) => sameTime(k.time ?? 0, t))));
    for (const k of moved) k.time = Math.max(0, round(pivot + ((k.time ?? 0) - pivot) * factor));
    // Chosen keys squeezed onto one time: the later one in the original order stays.
    for (let i = ks.length - 2; i >= 0; i--) if (moved.has(ks[i]) && ks.slice(i + 1).some((k) => moved.has(k) && sameTime(k.time ?? 0, ks[i].time ?? 0))) { moved.delete(ks[i]); ks.splice(i, 1); norm.splice(i, 1); }
    dropCollisions(ks, norm, moved);
  });
  for (const k of keys) if (k.time === 0) delete k.time;
}

/** Plays the chosen keys backwards: their times mirror inside their own span, and each ease between them turns around. */
export function reverseKeys(keys: Key[], name: string, from: number[]) {
  editKeys(keys, name, (ks, norm) => {
    const idx = ks.map((k, i) => i).filter((i) => from.some((t) => sameTime(ks[i].time ?? 0, t)));
    if (idx.length < 2) return;
    const t0 = ks[idx[0]].time ?? 0, t1 = ks[idx[idx.length - 1]].time ?? 0;
    const flip = (c: Norm): Norm => (c && c !== 'stepped' ? [1 - c[2], 1 - c[3], 1 - c[0], 1 - c[1]] : c);
    // Old key j (in order) lands at position n-j; its new ease is the mirror of the ease that used to lead into it.
    const old = idx.map((i) => norm[i]), n = idx.length - 1;
    idx.forEach((i, j) => {
      ks[i].time = round(t0 + t1 - (ks[i].time ?? 0));
      norm[i] = j === 0 ? old[n] : flip(old[j - 1]);
    });
    dropCollisions(ks, norm, new Set(idx.map((i) => ks[i])));
  });
  for (const k of keys) if (k.time === 0) delete k.time;
}

/**
 * Spine's "Clean Up": drops keys that change nothing. A key between two keys with the same value goes, and so does
 * a whole timeline that only holds the setup pose (unless `keepSetup`, for animations layered over others).
 * Keys that set the animation's length stay. Returns how many keys were removed.
 */
export function cleanUpAnimation(anim: AnimationData, setup: { slotColor?: (slot: string) => string | undefined; slotAttachment?: (slot: string) => string | null } = {}, keepSetup = false): number {
  let removed = 0;
  const all = timelines(anim);
  const end = Math.max(0, ...all.map((t) => Math.max(...t.keys.map((k) => k.time ?? 0))));
  const valueOf = (t: TimelineRef): ((k: Key) => string) | null => {
    if (t.name === 'deform') return (k) => JSON.stringify(expandDeform(k));
    if (t.name === 'attachment') return (k) => String(k.name ?? null);
    if (t.group === 'drawOrder' || t.group === 'events' || t.name === 'sequence') return null;
    const ch = channels(t.name);
    if (!ch.get.length) return null;
    return (k) => ch.get.map((g) => Math.round(g(k) * 1e4) / 1e4).join(',');
  };
  for (const t of all) {
    const val = valueOf(t);
    if (!val) continue;
    editKeys(t.keys, t.name, (ks, norm) => {
      for (let i = ks.length - 2; i >= 1; i--) if (val(ks[i]) === val(ks[i - 1]) && val(ks[i]) === val(ks[i + 1])) { ks.splice(i, 1); norm.splice(i, 1); removed++; }
      // Two equal keys at the end: the last one only matters if it sets the length.
      const n = ks.length;
      if (n >= 2 && val(ks[n - 2]) === val(ks[n - 1]) && Math.abs((ks[n - 1].time ?? 0) - end) > EPS) { ks.splice(n - 1, 1); norm.splice(n - 1, 1); removed++; }
    });
    if (keepSetup || t.keys.length !== 1 || (Math.abs((t.keys[0].time ?? 0) - end) < EPS && end > 0)) continue;
    const k = t.keys[0];
    let isSetup = false;
    if (t.group === 'bones') isSetup = val(k) === val({});
    else if (t.group === 'slots' && t.name === 'attachment' && setup.slotAttachment) isSetup = (k.name ?? null) === setup.slotAttachment(t.owner);
    else if (t.group === 'slots' && (t.name === 'rgba' || t.name === 'rgb') && setup.slotColor) isSetup = val(k) === val({ color: setup.slotColor(t.owner) ?? 'ffffffff' });
    else if (t.name === 'deform') isSetup = !expandDeform(k).some((v) => v !== 0);
    if (!isSetup) continue;
    removed++;
    t.keys.length = 0;
  }
  prune(anim);
  return removed;
}

const expandDeform = (k: Key) => {
  const v = (k.vertices as number[] | undefined) ?? [], off = (k.offset as number | undefined) ?? 0;
  const out = new Array(off).fill(0).concat(v);
  while (out.length && out[out.length - 1] === 0) out.pop();
  return out;
};

/** Staggers chosen keys owner by owner, the way a tail or a cape follows through: the first owner
 * (by rank, e.g. bone order from the root out) stays, the next starts dt later, the next 2·dt, and so on.
 * A negative dt runs the other way (the last owner stays). Returns each group's shift in seconds. */
export function staggerKeys(groups: { keys: Key[]; name: string; owner: string; times: number[] }[], rank: (owner: string) => number, dt: number): number[] {
  const owners = [...new Set(groups.map((g) => g.owner))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const n = owners.length, step = Math.abs(dt);
  return groups.map((g) => {
    const i = owners.indexOf(g.owner), shift = round((dt >= 0 ? i : n - 1 - i) * step);
    if (shift) moveKeys(g.keys, g.name, g.times, shift);
    return shift;
  });
}
