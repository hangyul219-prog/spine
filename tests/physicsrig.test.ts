import { describe, expect, it } from 'vitest';
import { addPhysicsTo, applyPreset, chainPhysics, guessPreset, presetOf, PHYSICS_PRESETS } from '../src/model/physicsrig';
import { Skeleton } from '../src/pose/skeleton';

function hairDoc(): any {
  const bones: any[] = [{ name: 'root' }, { name: 'head', parent: 'root', y: 100, length: 40 }];
  let parent = 'head';
  for (let i = 1; i <= 4; i++) { bones.push({ name: `hair${i}`, parent, x: i === 1 ? 30 : 20, rotation: i === 1 ? -100 : 0, length: 20 }); parent = `hair${i}`; }
  bones.push({ name: 'ear', parent: 'head', x: 10, y: 5, length: 8 });
  return { skeleton: { spine: '4.2.43' }, bones, slots: [], skins: [{ name: 'default', attachments: {} }], animations: {} };
}

describe('physics on a chain with ready-made settings', () => {
  it('adds one constraint per link with the guessed preset and finds the chain again', () => {
    const doc = hairDoc();
    expect(guessPreset('hair1')).toBe('hair');
    expect(guessPreset('cape-2')).toBe('cloth');
    expect(guessPreset('left-earring')).toBe('dangle');
    const made = addPhysicsTo(doc, ['hair1', 'hair2', 'hair3', 'hair4']);
    expect(made).toEqual(['hair1-물리', 'hair2-물리', 'hair3-물리', 'hair4-물리']);
    expect(presetOf(doc.physics[2])).toBe('hair');
    // Running it twice adds nothing.
    expect(addPhysicsTo(doc, ['hair1'])).toEqual([]);
    expect(chainPhysics(doc, 'hair3-물리').map((c) => c.bone)).toEqual(['hair1', 'hair2', 'hair3', 'hair4']);
    applyPreset(doc.physics[0], 'soft');
    expect(presetOf(doc.physics[0])).toBe('soft');
    expect(doc.physics[0].x).toBe(1);
    expect(PHYSICS_PRESETS.soft.values.rotate).toBe(0);
    expect('rotate' in doc.physics[0]).toBe(false);
  });

  it('swings the hair when the skeleton moves, and settles back', () => {
    const doc = hairDoc();
    addPhysicsTo(doc, ['hair1', 'hair2', 'hair3', 'hair4']);
    const sk = new Skeleton(doc);
    sk.setToSetup(); sk.updateWorld();
    const tip = () => { const b = sk.boneByName.get('hair4')!; const [x, y] = b.tip(); return [x - sk.x, y - sk.y]; };
    const rest = tip();
    let most = 0;
    for (let f = 0; f < 120; f++) {
      sk.setToSetup();
      sk.x = f < 20 ? Math.sin(f / 20 * Math.PI * 2) * 30 : 0;
      sk.physicsDelta = 1 / 60; sk.updateWorld();
      const [x, y] = tip(); most = Math.max(most, Math.hypot(x - rest[0], y - rest[1]));
    }
    expect(most).toBeGreaterThan(5);
    for (let f = 0; f < 600; f++) { sk.setToSetup(); sk.physicsDelta = 1 / 60; sk.updateWorld(); }
    const [x, y] = tip();
    expect(Math.hypot(x - rest[0], y - rest[1])).toBeLessThan(0.5);
  });
});
