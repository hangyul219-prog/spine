import { describe, it, expect } from 'vitest';
import { bakeConstraints } from '../src/io/bake';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import type { SpineDoc } from '../src/model/doc';

// A one-shot motion (a swing that ends somewhere else) should start its baked cloth at rest, the way the game
// starts it, not swinging from where the motion ended.
describe('baking physics for a motion that does not repeat', () => {
  const doc: SpineDoc = {
    skeleton: { spine: '4.2.0' },
    bones: [
      { name: 'root' },
      { name: 'arm', parent: 'root', length: 100 },
      { name: 'cape', parent: 'arm', x: 100, length: 80, rotation: -90 },
    ],
    physics: [{ name: 'cape', bone: 'cape', rotate: 1, inertia: 0.5, strength: 60, damping: 0.85, mass: 1 }],
    animations: {
      hit: { bones: { arm: { rotate: [{ time: 0, value: 0 }, { time: 0.4, value: 120 }] } } },
      sway: { bones: { arm: { rotate: [{ time: 0, value: 0 }, { time: 0.4, value: 120 }, { time: 0.8, value: 0 }] } } },
    },
  } as any;

  it('starts at rest', () => {
    const baked = bakeConstraints(doc, { physics: true }).doc;
    const plain = new Skeleton({ ...doc, physics: [] } as any), cooked = new Skeleton(baked);
    for (const sk of [plain, cooked]) { sk.setToSetup(); applyAnimation(sk, sk === plain ? doc.animations!.hit : baked.animations!.hit, 0); sk.updateWorld(); }
    const c = (sk: Skeleton) => sk.bones.find((b) => b.data.name === 'cape')!;
    const tip = (sk: Skeleton) => { const b = c(sk); return [b.worldX + b.a * 80, b.worldY + b.c * 80]; };
    const [ax, ay] = tip(plain), [bx, by] = tip(cooked);
    expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(1);
  });

  it('still carries the sway of the last frame into the first of a loop', () => {
    const baked = bakeConstraints(doc, { physics: true }).doc;
    const k = (baked.animations!.sway as any).bones.cape.rotate;
    const first = k[0].value ?? k[0].angle ?? 0, last = k[k.length - 1].value ?? k[k.length - 1].angle ?? 0;
    expect(Math.abs(first - last)).toBeLessThan(3);
  });
});
