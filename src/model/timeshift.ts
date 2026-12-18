// Insert or remove time after the playhead (ripple editing): every key after the playhead slides later, or a stretch
// of frames after it is cut out and the rest closes up. The key on the playhead and everything before it stay put. Bones, slots, constraints, deforms, draw order and events all move
// together, and each ease keeps its exact shape on every channel.
import type { AnimationData } from './doc';
import { EPS, timelines } from './keys';

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * delta > 0 inserts that much time after `at`: keys after it move later.
 * delta < 0 removes the time from `at` to `at - delta`: keys in (at, at - delta] are deleted, later keys move earlier.
 * Returns how many keys moved and how many were deleted.
 */
export function shiftTime(anim: AnimationData, at: number, delta: number): { moved: number; removed: number } {
  let moved = 0, removed = 0;
  if (!delta) return { moved, removed };
  const end = delta < 0 ? at - delta : at;
  const newTime = (t: number) => (t > end + EPS ? Math.max(0, r6(t + delta)) : t);
  for (const ref of timelines(anim)) {
    const ks = ref.keys;
    const old = ks.map((k) => k.time ?? 0);
    // Which keys stay, and the times they end up at.
    const keep: number[] = [];
    for (let i = 0; i < ks.length; i++) {
      if (delta < 0 && old[i] > at + EPS && old[i] <= end + EPS) { removed++; continue; }
      keep.push(i);
    }
    // Spine keeps a bezier's control x values as absolute times: map them from the old span to the new one, channel by
    // channel, so each ease keeps its exact shape (only a span that crosses the playhead gets longer or shorter).
    for (let j = 0; j < keep.length; j++) {
      const i = keep[j], k = ks[i];
      const t0 = old[i], n0 = newTime(t0);
      if (Array.isArray(k.curve)) {
        const nextOld = i + 1 < ks.length ? old[i + 1] : t0;
        const nextNew = j + 1 < keep.length ? newTime(old[keep[j + 1]]) : n0;
        const span0 = nextOld - t0, span1 = nextNew - n0;
        k.curve = (k.curve as number[]).map((v, c) => (c % 2 === 0 ? r6(span0 > 1e-9 ? n0 + ((v - t0) / span0) * span1 : n0) : v));
      }
      if (n0 !== t0) moved++;
      if (n0) k.time = n0; else delete k.time;
    }
    const kept = keep.map((i) => ks[i]);
    ks.length = 0; ks.push(...kept);
  }
  // Timelines left empty by a cut are dropped, as Spine would not write them.
  prune(anim);
  return { moved, removed };
}

function prune(o: any) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return;
  for (const [k, v] of Object.entries(o)) {
    if (Array.isArray(v)) { if (!v.length) delete o[k]; }
    else if (v && typeof v === 'object') { prune(v); if (!Object.keys(v).length) delete o[k]; }
  }
}
