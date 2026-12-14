// Sequences (Spine 4.1+): one region or mesh attachment that flips through numbered images, like a flip book.
// Frame paths, the runtime's frame choice for each mode, finding frames among images, and baking a
// sequence into plain attachment keys for versions that don't have sequences.

import type { AnimationData, Key, SpineDoc } from './doc';

export interface SequenceData { count: number; start?: number; digits?: number; setup?: number }
export const SEQ_MODES = ['hold', 'once', 'loop', 'pingpong', 'onceReverse', 'loopReverse', 'pingpongReverse'] as const;
export type SeqMode = (typeof SEQ_MODES)[number];

/** The runtime's Sequence.getPath: base path plus the frame number, zero-padded to `digits`. */
export function seqPath(base: string, s: SequenceData, index: number) {
  const frame = String((s.start ?? 1) + index);
  return base + '0'.repeat(Math.max(0, (s.digits ?? 0) - frame.length)) + frame;
}

/** Which frame shows: a slot's sequence index (-1 = setup), clamped to the frames there are. */
export function seqFrame(s: SequenceData, slotIndex: number) {
  const i = slotIndex === -1 ? s.setup ?? 0 : slotIndex;
  return Math.max(0, Math.min(Math.max(1, s.count) - 1, i));
}

/** SequenceTimeline.apply: the slot's sequence index at time t, or -1 before the first key. */
export function seqIndexAt(keys: Key[], t: number, count: number): number {
  if (!keys.length || t < Math.fround(keys[0].time ?? 0)) return -1;
  let i = 0;
  while (i + 1 < keys.length && t >= Math.fround(keys[i + 1].time ?? 0)) i++;
  return seqIndexFrom(keys, i, t, count);
}

function delayOf(keys: Key[], i: number) {
  // A key without a delay keeps the previous key's (as the JSON reader does).
  for (let j = i; j >= 0; j--) if (typeof keys[j].delay === 'number') return keys[j].delay as number;
  return 0;
}

function seqIndexFrom(keys: Key[], i: number, t: number, count: number) {
  const k = keys[i], before = Math.fround(k.time ?? 0), delay = Math.fround(delayOf(keys, i));
  let index = (k.index as number | undefined) ?? 0;
  const mode = ((k.mode as SeqMode | undefined) ?? 'hold');
  if (mode !== 'hold') {
    index += delay > 0 ? Math.floor((t - before) / delay + 0.00001) : 0;
    switch (mode) {
      case 'once': index = Math.min(count - 1, index); break;
      case 'loop': index %= count; break;
      case 'pingpong': { const n = (count << 1) - 2; index = n === 0 ? 0 : index % n; if (index >= count) index = n - index; break; }
      case 'onceReverse': index = Math.max(count - 1 - index, 0); break;
      case 'loopReverse': index = count - 1 - (index % count); break;
      case 'pingpongReverse': { const n = (count << 1) - 2; index = n === 0 ? 0 : (index + count - 1) % n; if (index >= count) index = n - index; }
    }
  }
  return index;
}

/**
 * Frames among image names for a base path: "fire_" finds fire_01, fire_02 …; a path that already ends in
 * a number ("fire_01") is read as its base plus that frame. Returns null when fewer than two frames exist.
 */
export function findFrames(path: string, images: Iterable<string>): { base: string; start: number; digits: number; count: number; setup: number } | null {
  const names = [...images];
  const m = /^(.*?)(\d+)$/.exec(path);
  const bases = m ? [m[1]] : [path, path + '_', path + '-'];
  for (const base of bases) {
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^' + esc + '(\\d+)$');
    const nums = new Map<number, string>();
    for (const n of names) { const r = re.exec(n); if (r) nums.set(+r[1], r[1]); }
    if (nums.size < 2) continue;
    const sorted = [...nums.keys()].sort((a, b) => a - b);
    // Take the run of consecutive numbers that holds the current frame (or the first run).
    const want = m ? +m[2] : sorted[0];
    let lo = want, hi = want;
    if (!nums.has(want)) { lo = hi = sorted[0]; }
    while (nums.has(lo - 1)) lo--;
    while (nums.has(hi + 1)) hi++;
    if (hi - lo + 1 < 2) continue;
    // Zero-padded names ("01") fix the digit count; plain numbers ("1", "12") use none.
    const run = [...nums.entries()].filter(([v]) => v >= lo && v <= hi).map(([, t]) => t);
    const padded = run.find((t) => t.length > String(+t).length);
    const digits = padded ? padded.length : 0;
    return { base, start: lo, digits, count: hi - lo + 1, setup: (nums.has(want) ? want : lo) - lo };
  }
  return null;
}

/** Every image a sequence attachment draws, in frame order. */
export function seqImages(base: string, s: SequenceData) {
  return Array.from({ length: Math.max(1, s.count) }, (_, i) => seqPath(base, s, i));
}

/**
 * For versions without sequences: each frame becomes its own attachment (named by its image path) and
 * the sequence keys become attachment keys, sampled every time the frame changes while the slot shows it.
 */
export function bakeSequences(doc: SpineDoc): { baked: number; notes: string[] } {
  const notes: string[] = [];
  let baked = 0;
  // Attachments with a sequence, by skin/slot/key.
  for (const skin of doc.skins ?? []) for (const [slot, atts] of Object.entries(skin.attachments ?? {})) for (const [key, a] of Object.entries({ ...atts })) {
    const s = (a as any).sequence as SequenceData | undefined;
    if (!s) continue;
    baked++;
    const base = ((a as any).path as string | undefined) ?? key;
    const frameKey = (i: number) => seqPath(base, s, i);
    for (let i = 0; i < s.count; i++) {
      const copy: any = structuredClone(a);
      delete copy.sequence;
      copy.path = frameKey(i);
      if (copy.type === 'mesh' && i > 0) {
        // Share the first frame's mesh so deform keys and weights stay in one place.
        atts[frameKey(i)] = { type: 'linkedmesh', path: frameKey(i), parent: frameKey(0), ...(skin.name !== 'default' ? { skin: skin.name } : {}), ...(copy.color ? { color: copy.color } : {}), width: copy.width, height: copy.height } as any;
      } else atts[frameKey(i)] = copy;
    }
    delete atts[key];
    const setupName = frameKey(seqFrame(s, -1));
    const slotData = (doc.slots ?? []).find((d) => d.name === slot);
    const setupShows = slotData?.attachment ?? null;
    if (setupShows === key) slotData!.attachment = setupName;
    for (const anim of Object.values(doc.animations ?? {})) {
      const seqKeys = (anim.attachments?.[skin.name]?.[slot]?.[key]?.sequence ?? []) as Key[];
      const dur = animDuration(anim);
      const slotTl = (((anim.slots ??= {})[slot] ??= {}) as any);
      const attKeys: Key[] = slotTl.attachment ?? [];
      // Name the slot shows at time t from its own attachment keys (before any rewrite).
      const shownAt = (t: number) => { let n: string | null = setupShows; for (const k of attKeys) if ((k.time ?? 0) <= t + 1e-6) n = k.name as string | null; return n; };
      const out: Key[] = [];
      const push = (t: number, name: string | null) => { const r = Math.round(t * 1e6) / 1e6; const last = out[out.length - 1]; if (last && Math.abs((last.time ?? 0) - r) < 1e-6) last.name = name; else if (!last || last.name !== name) out.push({ ...(r ? { time: r } : {}), name }); };
      // Times where something changes: existing attachment keys and every frame flip of the sequence.
      const times = new Set<number>(attKeys.map((k) => k.time ?? 0)), sampleAt = new Map<number, number>();
      seqKeys.forEach((k, i) => {
        const t0 = k.time ?? 0, t1 = i + 1 < seqKeys.length ? seqKeys[i + 1].time ?? 0 : Math.max(dur, t0);
        times.add(t0);
        const d = delayOf(seqKeys, i);
        // The runtime flips a hair early (it adds 0.00001 of a frame before rounding down), so the key goes there too.
        const b = Math.fround(t0), fd = Math.fround(d);
        if (((k.mode as string) ?? 'hold') !== 'hold' && d > 0) for (let n = 1; times.size < 5000; n++) { const t = b + (n - 0.00002) * fd; if (t >= t1 - 1e-6) break; times.add(t); sampleAt.set(t, b + n * fd); }
      });
      if (!seqKeys.length && !attKeys.some((k) => k.name === key)) continue;
      for (const t of [...times].sort((p, q) => p - q)) {
        const shown = shownAt(t);
        if (shown === key) push(t, frameKey(seqFrame(s, seqIndexAt(seqKeys, sampleAt.get(t) ?? t + 1e-6, s.count))));
        else push(t, shown ?? null);
      }
      if (out.length) slotTl.attachment = out;
      const holder = anim.attachments?.[skin.name]?.[slot]?.[key];
      if (holder) {
        delete holder.sequence;
        // Deform keys of a mesh sequence move to the first frame, which the others link to.
        if (Object.keys(holder).length) { anim.attachments![skin.name][slot][frameKey(0)] = holder; }
        delete anim.attachments![skin.name][slot][key];
      }
    }
  }
  if (baked) notes.push(`시퀀스 첨부물 ${baked}개를 프레임마다 따로 된 이미지와 첨부 교체 키로 바꿨어요.`);
  return { baked, notes };
}

function animDuration(a: AnimationData) {
  let d = 0;
  const walk = (o: unknown) => {
    if (Array.isArray(o)) { for (const k of o) if (k && typeof k === 'object' && typeof (k as Key).time === 'number') d = Math.max(d, (k as Key).time as number); }
    else if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v);
  };
  walk(a);
  return d;
}
