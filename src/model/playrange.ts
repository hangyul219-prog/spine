// Play range (Spine's loop range in the dopesheet): play only part of an animation, over and over, to polish one
// step of a walk or the hit of an attack without watching the whole thing each time.

export interface PlayRange { anim: string; a: number; b: number }

/** The range for this animation, cut to its length, or null when there is none or it is too short to play. */
export function activeRange(r: PlayRange | null, anim: string | null, dur: number): { a: number; b: number } | null {
  if (!r || !anim || r.anim !== anim || dur <= 0) return null;
  const a = Math.max(0, Math.min(r.a, r.b)), b = Math.min(dur, Math.max(r.a, r.b));
  return b - a > 1e-6 ? { a, b } : null;
}

/** A range from two times picked on the ruler, snapped to frames, in order; null when both are the same frame. */
export function makeRange(anim: string, t0: number, t1: number, fps: number): PlayRange | null {
  const f0 = Math.round(Math.min(t0, t1) * fps), f1 = Math.round(Math.max(t0, t1) * fps);
  if (f1 <= f0) return null;
  return { anim, a: Math.max(0, f0) / fps, b: f1 / fps };
}

/**
 * One step of playback. Without a range it wraps at the end (or stops there when not looping). With a range it starts
 * at the range's start if the playhead is outside, and wraps back to the start at its end. `wrapped` tells the caller
 * to reset physics; `spans` are the stretches of time that went by, for firing events in each.
 */
export function advance(t: number, dt: number, dur: number, loop: boolean, range: { a: number; b: number } | null) {
  if (dur <= 0) return { t: 0, wrapped: false, stopped: false, spans: [] as [number, number][] };
  const a = range ? range.a : 0, b = range ? range.b : dur;
  let from = t;
  if (range && (t < a - 1e-6 || t > b + 1e-6)) from = a;
  const to = from + dt;
  if (to <= b) return { t: to, wrapped: from !== t, stopped: false, spans: [[from, to]] as [number, number][] };
  if (!loop) return { t: b, wrapped: from !== t, stopped: true, spans: [[from, b]] as [number, number][] };
  const len = b - a, over = (to - b) % len;
  return { t: a + over, wrapped: true, stopped: false, spans: [[from, b], [a - 1e-9, a + over]] as [number, number][] };
}
