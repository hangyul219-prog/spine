// Jump to the previous or next key (Spine's dopesheet key arrows): the keys of what is picked when it has any,
// otherwise every key the dopesheet shows.
import type { TimelineRef } from './keys';

export interface PickedOwners { bones: Set<string>; slots: Set<string>; constraints: Set<string> }

const CONSTRAINT = new Set(['ik', 'transform', 'path', 'physics', 'slider']);

function owns(t: TimelineRef, p: PickedOwners) {
  if (t.group === 'bones') return p.bones.has(t.owner);
  if (t.group === 'slots' || t.group === 'deform') return p.slots.has(t.owner);
  return CONSTRAINT.has(t.group) && p.constraints.has(t.owner);
}

/** Sorted key times to step through, and whether they are the picked item's own (`picked`) or every shown key. */
export function keyTimesFor(tls: TimelineRef[], picked: PickedOwners | null): { times: number[]; picked: boolean } {
  const collect = (list: TimelineRef[]) => {
    const out: number[] = [];
    for (const t of list) for (const k of t.keys) out.push(k.time ?? 0);
    out.sort((a, b) => a - b);
    return out.filter((v, i) => i === 0 || v - out[i - 1] > 1e-6);
  };
  if (picked) {
    const mine = collect(tls.filter((t) => owns(t, picked)));
    if (mine.length) return { times: mine, picked: true };
  }
  return { times: collect(tls), picked: false };
}

/** The key time after (dir 1) or before (dir -1) `t`, or null when there is none that way. */
export function stepKey(times: number[], t: number, dir: 1 | -1, eps = 1e-4): number | null {
  if (dir > 0) { for (const v of times) if (v > t + eps) return v; return null; }
  for (let i = times.length - 1; i >= 0; i--) if (times[i] < t - eps) return times[i];
  return null;
}
