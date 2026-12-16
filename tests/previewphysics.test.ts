// The preview's physics tools: carrying the character (skeleton x) and extra wind make the springs swing.
import { describe, expect, it } from 'vitest';
import { Skeleton } from '../src/pose/skeleton';

const doc: any = {
  skeleton: { spine: '4.2.00' },
  bones: [{ name: 'root' }, { name: 'head', parent: 'root', y: 100 }, { name: 'hair', parent: 'head', rotation: -90, length: 60 }],
  physics: [{ name: 'hair', bone: 'hair', rotate: 1, inertia: 0.5, strength: 100, damping: 0.85, mass: 1, fps: 60 }],
  slots: [], skins: [{ name: 'default', attachments: {} }], animations: {},
};

function swing(move: (sk: Skeleton, i: number) => void) {
  const sk = new Skeleton(doc);
  sk.setToSetup(); sk.updateWorld();
  let most = 0;
  for (let i = 0; i < 60; i++) {
    sk.setToSetup(); move(sk, i);
    sk.physicsDelta = 1 / 60; sk.updateWorld();
    const h = sk.boneByName.get('hair')!;
    most = Math.max(most, Math.abs(Math.atan2(h.c, h.a) * 180 / Math.PI + 90));
  }
  return most;
}

describe('preview physics', () => {
  it('stays still when nothing moves', () => {
    expect(swing(() => {})).toBeLessThan(0.01);
  });
  it('swings when the character is carried sideways, as a preview drag does', () => {
    expect(swing((sk, i) => { sk.x = i < 10 ? i * 8 : 80; })).toBeGreaterThan(3);
  });
  it('leans in added wind', () => {
    expect(swing((sk) => { for (const c of sk.physics) c.wind += 60; })).toBeGreaterThan(3);
  });
});
