import { describe, expect, it } from 'vitest';
import { staggerKeys } from '../src/model/keys';

const rot = (...v: [number, number][]) => v.map(([time, value]) => (time ? { time, value } : { value })) as any[];

describe('stagger keys', () => {
  it('offsets each bone further down the chain, keeping curves', () => {
    const a = rot([0, 0], [0.5, 30], [1, 0]), b = rot([0, 0], [0.5, 30], [1, 0]), c = rot([0, 0], [0.5, 30], [1, 0]);
    b[0].curve = [0.1, 0, 0.4, 30];
    const order = ['tail1', 'tail2', 'tail3'];
    const shifts = staggerKeys([
      { keys: c, name: 'rotate', owner: 'tail3', times: [0, 0.5, 1] },
      { keys: a, name: 'rotate', owner: 'tail1', times: [0, 0.5, 1] },
      { keys: b, name: 'rotate', owner: 'tail2', times: [0, 0.5, 1] },
    ], (o) => order.indexOf(o), 0.1);
    expect(shifts).toEqual([0.2, 0, 0.1]);
    expect(a.map((k) => k.time ?? 0)).toEqual([0, 0.5, 1]);
    expect(b.map((k) => k.time ?? 0)).toEqual([0.1, 0.6, 1.1]);
    expect(c.map((k) => k.time ?? 0)).toEqual([0.2, 0.7, 1.2]);
    expect(b[1].value).toBe(30);
    // The curve's time handles move with the key.
    expect(b[0].curve[0]).toBeCloseTo(0.2, 6); expect(b[0].curve[2]).toBeCloseTo(0.5, 6);
  });
  it('runs from the end of the chain with a negative step', () => {
    const a = rot([0, 0], [1, 10]), b = rot([0, 0], [1, 10]);
    staggerKeys([{ keys: a, name: 'rotate', owner: 'a', times: [0, 1] }, { keys: b, name: 'rotate', owner: 'b', times: [0, 1] }], (o) => (o === 'a' ? 0 : 1), -0.25);
    expect(a.map((k) => k.time ?? 0)).toEqual([0.25, 1.25]);
    expect(b.map((k) => k.time ?? 0)).toEqual([0, 1]);
  });
});
