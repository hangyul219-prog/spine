// Seamless loops: a cycle (idle, walk, run) loops cleanly only when the last frame matches the first. These find the
// rows whose end differs from their start, and set the end to the start (keeping each row's curve into the end).
import type { AnimationData, Key } from './doc';
import { channels, EPS, setKey, timelines, type TimelineRef } from './keys';

const valueFields = (k: Key) => {
  const out: Record<string, unknown> = {};
  for (const [f, v] of Object.entries(k)) if (f !== 'time' && f !== 'curve') out[f] = v;
  return out;
};

function same(ref: TimelineRef, a: Key, b: Key): boolean {
  const ch = channels(ref.name);
  if (ch.get.length) return ch.get.every((g) => Math.abs(g(a) - g(b)) < 1e-4);
  const fa = valueFields(a), fb = valueFields(b);
  const keys = new Set([...Object.keys(fa), ...Object.keys(fb)]);
  for (const f of keys) {
    const x = fa[f], y = fb[f];
    if (Array.isArray(x) || Array.isArray(y)) {
      const ax = (x ?? []) as number[], ay = (y ?? []) as number[];
      if (ax.length !== ay.length || ax.some((v, i) => Math.abs(v - ay[i]) > 1e-4)) return false;
    } else if ((x ?? null) !== (y ?? null)) return false;
  }
  return true;
}

/** Rows that can loop (first key at the start, more than one key) whose value at the end differs from the start. */
export function loopGaps(anim: AnimationData | undefined, dur: number): TimelineRef[] {
  if (!anim || !(dur > 0)) return [];
  return timelines(anim).filter((ref) => {
    if (ref.group === 'events' || ref.group === 'drawOrder' || ref.keys.length < 2) return false;
    const first = ref.keys[0];
    if ((first.time ?? 0) > EPS) return false;
    return !same(ref, first, ref.keys[ref.keys.length - 1]);
  });
}

/** Makes every gap row end where it starts: the key at the end takes the first key's values, or a new key is added there. */
export function sealLoop(anim: AnimationData, dur: number): { changed: number; added: number } {
  let changed = 0, added = 0;
  for (const ref of loopGaps(anim, dur)) {
    const first = ref.keys[0], last = ref.keys[ref.keys.length - 1];
    const fields = structuredClone(valueFields(first));
    if (Math.abs((last.time ?? 0) - dur) < EPS) {
      for (const f of Object.keys(valueFields(last))) delete last[f];
      Object.assign(last, fields);
      changed++;
    } else {
      setKey(ref.keys, ref.name, dur, fields);
      added++;
    }
  }
  return { changed, added };
}
