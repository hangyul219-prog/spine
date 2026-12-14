import { describe, it, expect } from 'vitest';
import { counterpart, frontFacing, mirrorClipboard } from '../src/model/mirrorpaste';
import { addHumanRig } from '../src/model/humanoid';
import type { SpineDoc } from '../src/model/doc';

describe('pasting keys onto the other side', () => {
  it('finds the partner by name', () => {
    const have = new Set(['front-thigh', 'back-thigh', 'arm_L', 'arm_R', 'leftHand', 'rightHand', 'handL', 'handR', '왼팔', '오른팔', 'tail', 'tair', 'Front Arm', 'Back Arm']);
    expect(counterpart('front-thigh', have)).toBe('back-thigh');
    expect(counterpart('back-thigh', have)).toBe('front-thigh');
    expect(counterpart('arm_L', have)).toBe('arm_R');
    expect(counterpart('leftHand', have)).toBe('rightHand');
    expect(counterpart('handR', have)).toBe('handL');
    expect(counterpart('왼팔', have)).toBe('오른팔');
    expect(counterpart('Front Arm', have)).toBe('Back Arm');
    expect(counterpart('tail', have)).toBeNull();
  });

  it('swaps the legs of a side-view rig and leaves the middle alone', () => {
    const doc: SpineDoc = { skeleton: {}, bones: [{ name: 'root' }] } as any;
    const R = addHumanRig(doc, {} as any);
    expect(frontFacing(doc)).toBe(false);
    const thigh = doc.bones.find((b) => /front.*thigh/.test(b.name))!.name;
    const torso = doc.bones.find((b) => /torso/.test(b.name))!.name;
    const clip = [
      { path: `bones|${thigh}|rotate`, dt: 0, key: { value: 25 } },
      { path: `bones|${torso}|rotate`, dt: 0, key: { value: 5 } },
    ];
    const { keys, front } = mirrorClipboard(doc, clip);
    expect(front).toBe(false);
    expect(keys[0].path).toBe(`bones|${thigh.replace('front', 'back')}|rotate`);
    expect(keys[0].key.value).toBe(25);
    expect(keys[1]).toEqual(clip[1]);
    void R;
  });

  it('mirrors a front-view pose', () => {
    const doc: SpineDoc = { skeleton: {}, bones: [
      { name: 'root' }, { name: 'spine', parent: 'root', rotation: 90, length: 100 },
      { name: 'arm_L', parent: 'spine', x: 100, rotation: 90, length: 60 },
      { name: 'arm_R', parent: 'spine', x: 100, rotation: -90, length: 60 },
    ] } as any;
    expect(frontFacing(doc)).toBe(true);
    const { keys } = mirrorClipboard(doc, [
      { path: 'bones|arm_L|rotate', dt: 0, key: { value: 30, curve: [0.2, 10, 0.8, 30] } },
      { path: 'bones|spine|translate', dt: 0.1, key: { x: 4, y: 2 } },
    ]);
    expect(keys[0].path).toBe('bones|arm_R|rotate');
    expect(keys[0].key.value).toBe(-30);
    expect(keys[0].key.curve).toEqual([0.2, -10, 0.8, -30]);
    expect(keys[1].key).toEqual({ x: -4, y: 2 });
    expect(keys[1].dt).toBe(0.1);
  });
});
