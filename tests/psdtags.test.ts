import { describe, expect, it } from 'vitest';
import { planPsd, type PsdLayer } from '../src/model/psdtags';

const L = (name: string, left: number, top: number, right: number, bottom: number, extra: Partial<PsdLayer> = {}): PsdLayer => ({ name, left, top, right, bottom, ...extra });

describe('PSD tags', () => {
  it('bones, slots, skins, folders, merge, ignore and origin', () => {
    const tree: PsdLayer[] = [
      L('origin [origin]', 95, 195, 105, 205),
      { name: 'body [bone]', children: [L('torso', 60, 100, 140, 200), L('glow', 70, 110, 130, 150, { blendMode: 'linear dodge' })] },
      { name: 'weapon [slot]', children: [L('sword', 140, 60, 160, 160), L('axe', 140, 60, 170, 160, { hidden: true }), L('mace', 140, 60, 165, 160)] },
      { name: 'armor [skin:iron] [folder]', children: [L('helm', 80, 20, 120, 60)] },
      { name: 'armor2 [skin:gold] [folder:gold]', children: [L('helm', 80, 20, 120, 62)] },
      { name: 'cape [merge]', children: [L('a', 40, 100, 60, 180), L('b', 50, 100, 70, 190)] },
      L('notes [ignore]', 0, 0, 10, 10),
      L('face [mesh] [name:face_a] [path:faces/a]', 90, 40, 110, 60),
    ];
    const p = planPsd(tree, 200, 220);
    expect(p.origin).toEqual([100, 200]);
    expect(p.bones).toEqual([{ name: 'body', parent: 'root', x: 0, y: 0 }]);
    const slot = (n: string) => p.slots.find((s) => s.name === n)!;
    expect(slot('torso').bone).toBe('body');
    expect(slot('glow').blend).toBe('additive');
    expect(slot('weapon').attachments.map((a) => a.key)).toEqual(['sword', 'axe', 'mace']);
    expect(slot('weapon').setup).toBe('mace');
    expect(p.skins).toEqual(['iron', 'gold']);
    expect(slot('helm').attachments.map((a) => [a.skin, a.image])).toEqual([['iron', 'armor/helm'], ['gold', 'gold/helm']]);
    expect(p.images.find((i) => i.name === 'cape')!.merge).toBe(true);
    expect(p.slots.some((s) => s.name === 'notes')).toBe(false);
    const face = slot('face').attachments[0];
    expect([face.key, face.image, face.mesh]).toEqual(['face_a', 'faces/a', true]);
    expect([face.cx, face.cy]).toEqual([0, 150]);
  });
  it('scale tag halves the stored image', () => {
    const p = planPsd([L('big [scale:0.5]', 0, 0, 100, 100)], 100, 100);
    expect(p.images[0].scale).toBe(0.5);
  });
  it('pad, trim:false and linked meshes', () => {
    const tree: PsdLayer[] = [
      { name: 'skins [pad:2]', children: [
        L('body [mesh]', 80, 100, 120, 200),
        { name: 'red [skin]', children: [L('body [mesh:body] [pad:4]', 80, 100, 120, 200)] },
      ] },
      L('shadow [trim:false]', 60, 190, 140, 210),
      { name: 'fx [trim:false]', children: [L('spark', 10, 10, 20, 20)] },
    ];
    const p = planPsd(tree, 200, 220);
    const img = (n: string) => p.images.find((i) => i.name === n)!;
    expect(img('body').pad).toBe(2);
    expect(img('body2').pad).toBe(4);
    const body = p.slots.find((s) => s.name === 'body')!;
    expect(body.attachments.map((a) => [a.skin, a.mesh, a.linked])).toEqual([['default', true, undefined], ['red', true, 'body']]);
    // Untrimmed pictures are the whole canvas, centred on the canvas centre (origin is the bottom centre).
    expect(img('shadow').full).toEqual([200, 220]);
    const shadow = p.slots.find((s) => s.name === 'shadow')!.attachments[0];
    expect([shadow.cx, shadow.cy, shadow.width, shadow.height]).toEqual([0, 110, 200, 220]);
    expect(img('spark').full).toEqual([200, 220]);
    expect(img('body').full).toBeUndefined();
  });
});
