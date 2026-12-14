// Key tools: stretching or squeezing chosen keys in time, and reversing them so the motion plays backwards.
import { describe, expect, it } from 'vitest';
import { reverseKeys, scaleKeys } from '../src/model/keys';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import type { Key, SpineDoc } from '../src/model/doc';

const doc = (keys: Key[]): SpineDoc => ({ skeleton: { spine: '4.2.43' }, bones: [{ name: 'root' }, { name: 'arm', parent: 'root', length: 40 }], slots: [], animations: { a: { bones: { arm: { rotate: keys } } } } } as any);
const rot = (d: SpineDoc, t: number) => { const s = new Skeleton(d); applyAnimation(s, d.animations!.a, t); return s.boneByName.get('arm')!.rotation; };
// Eased start, linear middle, stepped end: every kind of span.
const base = (): Key[] => [
  { value: 0, curve: [0.2, 0, 0.3, 40] },
  { time: 0.5, value: 40, curve: [0.6, 40, 0.9, 60] },
  { time: 1, value: 60 },
  { time: 1.5, value: -20, curve: 'stepped' },
  { time: 2, value: 10 },
];

describe('key tools', () => {
  it('stretches keys around the first chosen one and keeps every ease', () => {
    const src = doc(base()), d = doc(base());
    const keys = d.animations!.a.bones!.arm.rotate!;
    scaleKeys(keys, 'rotate', [0.5, 1, 1.5, 2], 0.5, 2);
    expect(keys.map((k) => k.time ?? 0)).toEqual([0, 0.5, 1.5, 2.5, 3.5]);
    // Inside the stretched span the pose at t matches the original at its squeezed time.
    for (let i = 0; i < 30; i++) { const t = 0.5 + (i / 30) * 3; expect(rot(d, t)).toBeCloseTo(rot(src, 0.5 + (t - 0.5) / 2), 4); }
  });

  it('squeezes, dropping a key that lands on another', () => {
    const d = doc(base()), keys = d.animations!.a.bones!.arm.rotate!;
    scaleKeys(keys, 'rotate', [1.5, 2], 1.5, 0.5);
    expect(keys.map((k) => k.time ?? 0)).toEqual([0, 0.5, 1, 1.5, 1.75]);
    scaleKeys(keys, 'rotate', [1, 1.5], 1, 0); // both on 1: the chosen one wins
    expect(keys.map((k) => k.time ?? 0)).toEqual([0, 0.5, 1, 1.75]);
  });

  it('reverses chosen keys so the span plays backwards, eases turned around', () => {
    const src = doc(base()), d = doc(base());
    const keys = d.animations!.a.bones!.arm.rotate!;
    reverseKeys(keys, 'rotate', [0, 0.5, 1, 1.5]);
    expect(keys.map((k) => k.value)).toEqual([-20, 60, 40, 0, 10]);
    // Between 0 and 1.5 the motion is the original run backwards.
    for (let i = 0; i <= 30; i++) {
      const t = (i / 30) * 1.5;
      // The runtime draws a bezier as short straight pieces, so a turned-around ease differs by a hair.
      expect(Math.abs(rot(d, t) - rot(src, 1.5 - t))).toBeLessThan(0.3);
    }
    // After the chosen span nothing moved.
    expect(keys[4]).toMatchObject({ time: 2, value: 10 });
  });
});
