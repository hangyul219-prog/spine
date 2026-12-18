import type { Key } from './doc';

/** One picked value: key i of a timeline, channel j (its slot in a curve array), stored under field (def when missing). */
export interface ValueRef { keys: Key[]; i: number; j: number; field: string; def: number }

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const get = (r: ValueRef) => { const v = r.keys[r.i][r.field]; return typeof v === 'number' ? v : r.def; };

/** The middle of the picked values on each channel, so each one scales around its own centre. */
export function pivots(refs: ValueRef[]): Map<string, number> {
  const sums = new Map<string, [number, number]>();
  for (const r of refs) { const id = chanId(r), s = sums.get(id) ?? [0, 0]; s[0] += get(r); s[1]++; sums.set(id, s); }
  return new Map([...sums].map(([id, [sum, n]]) => [id, sum / n]));
}

const ids = new WeakMap<Key[], number>();
let nextId = 0;
function chanId(r: ValueRef) { if (!ids.has(r.keys)) ids.set(r.keys, nextId++); return ids.get(r.keys) + '#' + r.j; }

/**
 * Scales the picked values away from (f > 1) or toward (f < 1) their channel's middle: a bigger or smaller version of
 * the same motion. The bezier handles touching each key scale with it, so the curve keeps its shape, only taller or flatter.
 */
export function scaleValues(refs: ValueRef[], f: number, mid = pivots(refs)) {
  for (const r of refs) {
    const k = r.keys[r.i], prev = r.keys[r.i - 1], o = r.j * 4, v = get(r), p = mid.get(chanId(r))!;
    const nv = p + (v - p) * f;
    k[r.field] = r4(nv);
    if (Array.isArray(k.curve) && k.curve.length >= o + 4) k.curve[o + 1] = r4(nv + (k.curve[o + 1] - v) * f);
    if (prev && Array.isArray(prev.curve) && prev.curve.length >= o + 4) prev.curve[o + 3] = r4(nv + (prev.curve[o + 3] - v) * f);
  }
}
