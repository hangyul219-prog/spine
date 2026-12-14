import type { Curve, Key } from '../model/doc';

/** Value of one cubic bezier coordinate at parameter s. */
const bez = (p0: number, p1: number, p2: number, p3: number, s: number) => {
  const u = 1 - s;
  return u * u * u * p0 + 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s * p3;
};

/** Solve the bezier for the given time (monotonic in x by construction), return its y. */
export function bezierAt(t0: number, v0: number, cx1: number, cy1: number, cx2: number, cy2: number, t1: number, v1: number, t: number): number {
  let lo = 0, hi = 1, s = (t - t0) / (t1 - t0 || 1);
  for (let i = 0; i < 30; i++) {
    const x = bez(t0, cx1, cx2, t1, s);
    if (Math.abs(x - t) < 1e-7) break;
    if (x < t) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return bez(v0, cy1, cy2, v1, s);
}

/**
 * Interpolates channel `ch` of a keyframe list at time t.
 * `get(key)` reads that channel's value; curve arrays hold 4 numbers per channel (Spine 4.x).
 */
export function sample(keys: Key[], t: number, ch: number, get: (k: Key) => number): number {
  const n = keys.length;
  const time = (k: Key) => k.time ?? 0;
  if (t <= time(keys[0])) return get(keys[0]);
  if (t >= time(keys[n - 1])) return get(keys[n - 1]);
  let i = 0;
  while (i < n - 2 && time(keys[i + 1]) <= t) i++;
  const a = keys[i], b = keys[i + 1];
  const t0 = time(a), t1 = time(b), v0 = get(a), v1 = get(b);
  const c: Curve = a.curve;
  if (c === 'stepped') return v0;
  if (Array.isArray(c) && c.length >= ch * 4 + 4) {
    const o = ch * 4;
    return bezierAt(t0, v0, c[o], c[o + 1], c[o + 2], c[o + 3], t1, v1, t);
  }
  return v0 + (v1 - v0) * ((t - t0) / (t1 - t0 || 1));
}

/** Builds Spine's curve array for an ease preset between two keys (handles at 1/3 and 2/3 of time). */
export function easeCurve(a: Key, b: Key, channels: number[][], ease: [number, number, number, number]): number[] {
  const t0 = a.time ?? 0, t1 = b.time ?? 0, out: number[] = [];
  for (const [v0, v1] of channels) {
    out.push(t0 + (t1 - t0) * ease[0], v0 + (v1 - v0) * ease[1], t0 + (t1 - t0) * ease[2], v0 + (v1 - v0) * ease[3]);
  }
  return out;
}
