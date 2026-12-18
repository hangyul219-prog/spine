import { describe, expect, it } from 'vitest';
import { cleanUpAnimation, steppedAnimation } from '../src/model/keys';
import { evalNumber } from '../src/model/expr';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import type { SpineDoc } from '../src/model/doc';

const doc = (): SpineDoc => ({
  skeleton: { spine: '4.2.00' }, bones: [{ name: 'root' }, { name: 'a', parent: 'root', length: 50 }],
  slots: [{ name: 's', bone: 'a', attachment: 'img' }], skins: [{ name: 'default', attachments: { s: { img: { width: 10, height: 10 } } } }],
  animations: {
    run: {
      bones: {
        a: {
          rotate: [{ time: 0, value: 10 }, { time: 0.2, value: 10 }, { time: 0.4, value: 10 }, { time: 0.6, value: 40, curve: [0.7, 40, 0.8, 20] }, { time: 1, value: 20 }],
          translate: [{ time: 0.3 }],
          scale: [{ time: 0, x: 2, y: 2 }, { time: 0.5, x: 2, y: 2 }],
        },
        root: { rotate: [{ time: 1, value: 0 }] },
      },
      slots: { s: { attachment: [{ time: 0, name: 'img' }], rgba: [{ time: 0.1, color: 'ff0000ff' }] } },
    },
  },
} as any);

describe('clean up', () => {
  it('drops keys that change nothing and keeps the motion', () => {
    const d = doc(), before = new Skeleton(doc());
    const n = cleanUpAnimation(d.animations!.run, { slotAttachment: () => 'img', slotColor: () => undefined });
    const a = d.animations!.run as any;
    expect(a.bones.a.rotate.map((k: any) => k.time)).toEqual([0, 0.4, 0.6, 1]);
    expect(a.bones.a.translate).toBeUndefined();
    expect(a.bones.a.scale.length).toBe(1);
    expect(a.bones.root.rotate.length).toBe(1); // sets the length
    expect(a.slots.s.attachment).toBeUndefined();
    expect(a.slots.s.rgba.length).toBe(1);
    expect(n).toBe(4);
    const after = new Skeleton(d);
    for (let t = 0; t <= 1.0001; t += 1 / 30) {
      applyAnimation(before, doc().animations!.run, t); before.updateWorld();
      applyAnimation(after, d.animations!.run, t); after.updateWorld();
      const b0 = before.boneByName.get('a')!, b1 = after.boneByName.get('a')!;
      expect(b1.worldX).toBeCloseTo(b0.worldX, 4); expect(b1.a).toBeCloseTo(b0.a, 4); expect(b1.c).toBeCloseTo(b0.c, 4);
    }
  });
  it('keeps setup-pose keys when asked (layered animations)', () => {
    const d = doc();
    cleanUpAnimation(d.animations!.run, {}, true);
    expect((d.animations!.run as any).bones.a.translate.length).toBe(1);
  });
  it('stepped playback holds each key', () => {
    const s = steppedAnimation(doc().animations!.run) as any;
    const sk = new Skeleton(doc());
    applyAnimation(sk, s, 0.9); sk.updateWorld();
    expect(sk.boneByName.get('a')!.rotation).toBeCloseTo(40, 4);
  });
});

describe('number fields', () => {
  it('evaluates arithmetic and relative edits', () => {
    expect(evalNumber('10+5', 0)).toBe(15);
    expect(evalNumber('(3*4)/2', 0)).toBe(6);
    expect(evalNumber('+10', 5)).toBe(15);
    expect(evalNumber('*2', 7)).toBe(14);
    expect(evalNumber('/4', 8)).toBe(2);
    expect(evalNumber('+-5', 8)).toBe(3);
    expect(evalNumber('-5', 8)).toBe(-5);
    expect(evalNumber('1,5', 0)).toBe(1.5);
    expect(evalNumber('abc', 1)).toBeNull();
    expect(evalNumber('2*', 1)).toBeNull();
  });
});
