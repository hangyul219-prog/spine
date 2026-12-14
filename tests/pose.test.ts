import { describe, expect, it } from 'vitest';
import { newDoc, type SpineDoc } from '../src/model/doc';
import { applyAnimation, regionWorld, Skeleton } from '../src/pose/skeleton';
import { bezierAt, sample } from '../src/pose/curve';

const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 4);

function chain(): SpineDoc {
  const d = newDoc();
  d.bones.push({ name: 'arm', parent: 'root', x: 10, rotation: 90, length: 50 });
  d.bones.push({ name: 'hand', parent: 'arm', x: 50 });
  return d;
}

describe('world transform', () => {
  it('composes parent rotation and translation', () => {
    const sk = new Skeleton(chain());
    sk.updateWorld();
    const hand = sk.boneByName.get('hand')!;
    near(hand.worldX, 10); near(hand.worldY, 50);
    near(hand.worldRotationX, 90);
  });

  it('onlyTranslation ignores parent rotation', () => {
    const d = chain();
    d.bones[2].inherit = 'onlyTranslation';
    const sk = new Skeleton(d);
    sk.updateWorld();
    near(sk.boneByName.get('hand')!.worldRotationX, 0);
  });

  it('noScale keeps unit axes under scaled parent', () => {
    const d = chain();
    d.bones[1].scaleX = 3;
    d.bones[2].inherit = 'noScale';
    const sk = new Skeleton(d);
    sk.updateWorld();
    const h = sk.boneByName.get('hand')!;
    near(Math.hypot(h.a, h.c), 1);
    near(h.worldY, 150);
  });

  it('worldToLocal inverts localToWorld', () => {
    const sk = new Skeleton(chain());
    sk.updateWorld();
    const b = sk.boneByName.get('arm')!;
    const [wx, wy] = b.localToWorld(7, -3);
    const [lx, ly] = b.worldToLocal(wx, wy);
    near(lx, 7); near(ly, -3);
  });

  it('region corners follow the bone', () => {
    const sk = new Skeleton(chain());
    sk.updateWorld();
    const v = regionWorld(sk.boneByName.get('arm')!, { width: 20, height: 10 });
    // arm points up (+y); attachment x axis maps to world +y
    near(v[0], 10 + 5); near(v[1], -10);
  });
});

describe('curves and timelines', () => {
  it('linear, stepped and bezier', () => {
    const keys = [{ time: 0, value: 0 }, { time: 1, value: 10 }];
    near(sample(keys, 0.5, 0, (k) => k.value as number), 5);
    near(sample([{ ...keys[0], curve: 'stepped' as const }, keys[1]], 0.9, 0, (k) => k.value as number), 0);
    // straight-line handles must equal linear
    near(bezierAt(0, 0, 1 / 3, 10 / 3, 2 / 3, 20 / 3, 1, 10, 0.25), 2.5);
    // ease in-out: slow start
    expect(bezierAt(0, 0, 0.5, 0, 0.5, 10, 1, 10, 0.1)).toBeLessThan(1);
  });

  it('applies rotate offset, scale multiplier and attachment swap', () => {
    const d = chain();
    d.slots = [{ name: 's', bone: 'arm', attachment: 'a' }];
    d.animations = { walk: {
      bones: { arm: { rotate: [{ value: 0 }, { time: 1, value: 30 }], scale: [{ time: 0, x: 2, y: 2 }] } },
      slots: { s: { attachment: [{ time: 0.5, name: 'b' }], rgba: [{ time: 0, color: 'ffffffff' }, { time: 1, color: '000000ff' }] } },
    } };
    const sk = new Skeleton(d);
    applyAnimation(sk, d.animations.walk, 0.5);
    const arm = sk.boneByName.get('arm')!;
    near(arm.rotation, 105); near(arm.scaleX, 2);
    expect(sk.slotByName.get('s')!.attachmentName).toBe('b');
    near(sk.slotByName.get('s')!.color[0], 0.5);
    applyAnimation(sk, d.animations.walk, 0.2);
    expect(sk.slotByName.get('s')!.attachmentName).toBe('a');
  });
});
