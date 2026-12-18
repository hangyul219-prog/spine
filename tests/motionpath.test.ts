import { describe, expect, it } from 'vitest';
import { motionPaths, pathTimes, sharpestTurn } from '../src/model/motionpath';
import { Skeleton } from '../src/pose/skeleton';
import type { SpineDoc } from '../src/model/doc';

describe('motion path', () => {
  it('samples each frame and ends on the last one', () => {
    expect(pathTimes(1, 4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(pathTimes(10, 30, 100).length).toBeLessThanOrEqual(102);
    expect(pathTimes(10, 30, 100).at(-1)).toBe(10);
  });

  it('traces a swinging arm tip along a circle', () => {
    const doc = { skeleton: {}, bones: [{ name: 'root' }, { name: 'arm', parent: 'root', length: 100 }], slots: [], skins: [], animations: {
      swing: { bones: { arm: { rotate: [{ value: 0 }, { time: 1, value: 90 }] } } } } } as unknown as SpineDoc;
    const sk = new Skeleton(doc);
    const pts = motionPaths(sk, doc.animations!.swing, ['arm'], pathTimes(1, 10)).get('arm')!;
    expect(pts).toHaveLength(11);
    for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeCloseTo(100, 3);
    expect(pts[0].x).toBeCloseTo(100, 3); expect(pts[10].y).toBeCloseTo(100, 3);
    expect(sharpestTurn(pts).deg).toBeLessThan(15);
  });

  it('finds a kink', () => {
    const pts = [[0, 0], [10, 0], [20, 0], [20, 10], [20, 20]].map(([x, y], i) => ({ t: i / 10, x, y }));
    expect(sharpestTurn(pts)).toEqual({ deg: 90, t: 0.2 });
  });
});
