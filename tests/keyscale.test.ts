import { describe, expect, it } from 'vitest';
import { scaleValues, type ValueRef } from '../src/model/keyscale';
import type { Key } from '../src/model/doc';

const mk = (): Key[] => [
  { value: 0, curve: [0.1, 5, 0.2, 10] },
  { time: 0.3, value: 20, curve: [0.4, 25, 0.5, 15] },
  { time: 0.6, value: 10 },
];

describe('scale key values', () => {
  it('doubles the motion around the middle of the picked keys, handles included', () => {
    const ks = mk();
    const refs: ValueRef[] = ks.map((_, i) => ({ keys: ks, i, j: 0, field: 'value', def: 0 }));
    scaleValues(refs, 2);
    // middle is 10: 0 → -10, 20 → 30, 10 → 10
    expect(ks.map((k) => k.value)).toEqual([-10, 30, 10]);
    // a fully picked segment is scaled as a whole: handle 5 → 0, 10 → 10, 25 → 40, 15 → 20
    expect(ks[0].curve).toEqual([0.1, 0, 0.2, 10]);
    expect(ks[1].curve).toEqual([0.4, 40, 0.5, 20]);
  });
  it('scales each channel around its own middle and leaves other channels alone', () => {
    const ks: Key[] = [{ x: 0, y: 100, curve: [0.1, 0, 0.2, 0, 0.1, 100, 0.2, 100] }, { time: 0.3, x: 10, y: 100 }];
    const refs: ValueRef[] = [0, 1].map((i) => ({ keys: ks, i, j: 0, field: 'x', def: 0 }));
    scaleValues(refs, 0.5);
    expect(ks.map((k) => k.x)).toEqual([2.5, 7.5]);
    expect(ks.map((k) => k.y)).toEqual([100, 100]);
    expect(ks[0].curve).toEqual([0.1, 2.5, 0.2, 2.5, 0.1, 100, 0.2, 100]);
  });
  it('uses the default for a missing value', () => {
    const ks: Key[] = [{}, { time: 0.5, value: 4 }];
    scaleValues([0, 1].map((i) => ({ keys: ks, i, j: 0, field: 'value', def: 0 })), 3);
    expect(ks.map((k) => k.value)).toEqual([-4, 8]);
  });
});
