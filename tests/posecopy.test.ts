import { describe, expect, it } from 'vitest';
import { isRest, offsetOf, placePose, poseFrom } from '../src/model/posecopy';

const doc: any = { bones: [
  { name: 'root' },
  { name: 'front-arm', parent: 'root', rotation: 90, x: 5, scaleX: 2 },
  { name: 'back-arm', parent: 'root', rotation: 80, x: -5 },
  { name: 'head', parent: 'root', rotation: 0 },
] };

describe('pose copy and paste', () => {
  it('keeps a pose as the change from setup and gives it back', () => {
    const now = { rotation: 120, x: 15, y: 3, scaleX: 3, scaleY: 1, shearX: 4, shearY: 0 };
    const o = offsetOf(doc.bones[1], now);
    expect(o).toEqual({ rotate: 30, x: 10, y: 3, scaleX: 1.5, scaleY: 1, shearX: 4, shearY: 0 });
    expect(poseFrom(doc.bones[1], o)).toEqual(now);
    expect(isRest(offsetOf(doc.bones[3], { rotation: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 }))).toBe(true);
  });

  it('puts a pose on the same bones, or swaps sides', () => {
    const clip = { 'front-arm': { rotate: 30, x: 10, y: 3, scaleX: 1.5, scaleY: 1, shearX: 4, shearY: 0 }, head: { rotate: 10, x: 0, y: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 } };
    expect(placePose(doc, clip, false, false).map((p) => p.bone)).toEqual(['front-arm', 'head']);
    const side = placePose(doc, clip, true, false);
    expect(side.find((p) => p.bone === 'back-arm')!.offset.rotate).toBe(30);
    expect(side.find((p) => p.bone === 'head')!.offset.rotate).toBe(10);
    // A front-view rig mirrors: turns and sideways moves go the other way, up and down and sizes stay.
    const front = placePose(doc, clip, true, true).find((p) => p.bone === 'back-arm')!.offset;
    expect(front).toEqual({ rotate: -30, x: -10, y: 3, scaleX: 1.5, scaleY: 1, shearX: -4, shearY: -0 });
    // Back-arm keeps its own setup: pasting the front arm's turn adds to 80°, not 90°.
    expect(poseFrom(doc.bones[2], side.find((p) => p.bone === 'back-arm')!.offset).rotation).toBe(110);
  });
});
