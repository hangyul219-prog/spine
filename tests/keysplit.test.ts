import { describe, expect, it } from 'vitest';
import { setKey } from '../src/model/keys';
import { bezierAt, sample as runtimeSample } from '../src/pose/curve';

/** Exact bezier evaluation (the runtime's nine-point version differs by a hair, which would hide the check). */
function sample(keys: Key[], t: number, ch: number, get: (k: Key) => number): number {
  let i = 0;
  while (i < keys.length - 2 && (keys[i + 1].time ?? 0) <= t) i++;
  const a = keys[i], b = keys[i + 1], c = a.curve, o = ch * 4;
  if (!b || t <= (a.time ?? 0)) return get(a);
  if (Array.isArray(c)) return bezierAt(a.time ?? 0, get(a), c[o], c[o + 1], c[o + 2], c[o + 3], b.time ?? 0, get(b), t);
  return get(a) + (get(b) - get(a)) * ((t - (a.time ?? 0)) / ((b.time ?? 0) - (a.time ?? 0)));
}
import type { Key } from '../src/model/doc';

const x = (k: Key) => (k.x as number) ?? 0;
const y = (k: Key) => (k.y as number) ?? 0;

describe('keying inside an eased span', () => {
  it('splits each channel exactly so the motion keeps its shape', () => {
    // x eases in, y overshoots: two different shapes in one timeline.
    const keys: Key[] = [
      { x: 0, y: 0, curve: [0.4, 0, 0.9, 10, 0.1, 0, 0.3, 30] },
      { time: 1, x: 10, y: 20 },
    ];
    const before = [0.1, 0.3, 0.45, 0.6, 0.8, 0.95].map((t) => [sample(keys, t, 0, x), sample(keys, t, 1, y)]);
    setKey(keys, 'translate', 0.37, { x: sample(keys, 0.37, 0, x), y: sample(keys, 0.37, 1, y) });
    expect(keys).toHaveLength(3);
    const after = [0.1, 0.3, 0.45, 0.6, 0.8, 0.95].map((t) => [sample(keys, t, 0, x), sample(keys, t, 1, y)]);
    after.forEach((p, i) => { expect(p[0]).toBeCloseTo(before[i][0], 3); expect(p[1]).toBeCloseTo(before[i][1], 3); });
  });

  it('still reaches a new value and keeps both halves eased', () => {
    const v = (k: Key) => (k.value as number) ?? 0;
    const keys: Key[] = [{ value: 0, curve: [0.25, 0, 0.75, 90] }, { time: 1, value: 90 }];
    setKey(keys, 'rotate', 0.5, { value: 60 });
    expect(sample(keys, 0.5, 0, v)).toBeCloseTo(60, 4);
    expect(Array.isArray(keys[0].curve) && Array.isArray(keys[1].curve)).toBe(true);
    for (let t = 0.05; t < 1; t += 0.05) expect(sample(keys, t + 0.04, 0, v)).toBeGreaterThanOrEqual(sample(keys, t, 0, v) - 1e-6);
  });

  it('keeps the motion of a real walk cycle when a key is added between two keys', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = `${process.env.SPINE_SAMPLES ?? ''}/4.3/spineboy-pro.json`;
    if (!process.env.SPINE_SAMPLES || !existsSync(path)) return;
    const walk = JSON.parse(readFileSync(path, 'utf8')).animations.walk;
    let checked = 0;
    for (const [bone, tls] of Object.entries(walk.bones as Record<string, Record<string, Key[]>>)) {
      for (const name of ['rotate', 'translate'] as const) {
        const keys = tls[name];
        const i = keys?.findIndex((k, j) => Array.isArray(k.curve) && keys[j + 1]);
        if (!keys || i == null || i < 0) continue;
        const t0 = keys[i].time ?? 0, t1 = keys[i + 1].time ?? 0, tm = t0 + (t1 - t0) * 0.41;
        const gets = name === 'rotate' ? [(k: Key) => (k.value as number) ?? 0] : [x, y];
        const probe = (ks: Key[]) => [0.15, 0.3, 0.55, 0.8].map((f) => gets.map((g, c) => sample(ks, t0 + (t1 - t0) * f, c, g)));
        const before = probe(keys);
        const fields = name === 'rotate' ? { value: sample(keys, tm, 0, gets[0]) } : { x: sample(keys, tm, 0, x), y: sample(keys, tm, 1, y) };
        setKey(keys, name, tm, fields);
        probe(keys).forEach((p, a) => p.forEach((v, c) => expect(v, `${bone} ${name}`).toBeCloseTo(before[a][c], 2)));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('stays within a hair of the runtime curve', () => {
    const v = (k: Key) => (k.value as number) ?? 0;
    const keys: Key[] = [{ value: 0, curve: [0.4, 0, 0.6, 100] }, { time: 1, value: 100 }];
    const before = [0.2, 0.5, 0.8].map((t) => runtimeSample(keys, t, 0, v));
    setKey(keys, 'rotate', 0.35, { value: runtimeSample(keys, 0.35, 0, v) });
    [0.2, 0.5, 0.8].forEach((t, i) => expect(Math.abs(runtimeSample(keys, t, 0, v) - before[i])).toBeLessThan(0.3));
  });
});
