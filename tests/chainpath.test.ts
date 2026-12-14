import { describe, expect, it } from 'vitest';
import { addChainPath } from '../src/model/chainpath';
import { Skeleton } from '../src/pose/skeleton';
import type { SpineDoc } from '../src/model/doc';

function tailDoc(): SpineDoc {
  const bones: any[] = [{ name: 'root' }, { name: 'hip', parent: 'root', x: 10, y: 100, rotation: 15 }];
  let parent = 'hip';
  for (let i = 1; i <= 6; i++) { bones.push({ name: `tail${i}`, parent, x: i === 1 ? 20 : 30, rotation: i === 1 ? 160 : -8, length: 30 }); parent = `tail${i}`; }
  return { skeleton: { spine: '4.2.43' }, bones, slots: [], skins: [{ name: 'default', attachments: {} }], animations: {} } as any;
}
const pose = (doc: SpineDoc, tweak?: (sk: Skeleton) => void) => {
  const sk = new Skeleton(doc); sk.setToSetup(); tweak?.(sk); sk.updateWorld();
  return Object.fromEntries(sk.bones.map((b) => [b.data.name, [b.worldX, b.worldY, ...b.tip()]]));
};

describe('a path through a bone chain, held by control bones', () => {
  it('leaves the chain where it was, then bends it when a control bone moves', () => {
    const doc = tailDoc();
    const before = pose(doc);
    const res = addChainPath(doc, ['tail3', 'tail1', 'tail2', 'tail4', 'tail5', 'tail6']);
    expect('error' in res).toBe(false);
    if ('error' in res) return;
    expect(res.controls.length).toBeGreaterThanOrEqual(3);
    expect(doc.path![0].bones).toEqual(['tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6']);
    const after = pose(doc);
    for (let i = 1; i <= 6; i++) {
      const [x0, y0, tx0, ty0] = before[`tail${i}`], [x1, y1, tx1, ty1] = after[`tail${i}`];
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(1.5);
      expect(Math.hypot(tx1 - tx0, ty1 - ty0)).toBeLessThan(1.5);
    }
    // Lift the last control bone: the tip follows, the base stays.
    const lifted = pose(doc, (sk) => { sk.boneByName.get(res.controls[res.controls.length - 1])!.y += 40; });
    const tip0 = before.tail6, tip1 = lifted.tail6;
    expect(Math.hypot(tip1[2] - tip0[2], tip1[3] - tip0[3])).toBeGreaterThan(12);
    expect(Math.hypot(lifted.tail1[0] - before.tail1[0], lifted.tail1[1] - before.tail1[1])).toBeLessThan(1.5);
    // Links keep their lengths.
    for (let i = 1; i <= 6; i++) { const b = lifted[`tail${i}`]; expect(Math.hypot(b[2] - b[0], b[3] - b[1])).toBeCloseTo(30, 0); }
  });

  it('refuses bones that are not one chain', () => {
    const doc = tailDoc();
    expect(addChainPath(doc, ['tail1', 'tail3'])).toHaveProperty('error');
    expect(addChainPath(doc, ['tail1'])).toHaveProperty('error');
  });
});
