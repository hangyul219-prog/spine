import { describe, expect, it } from 'vitest';
import { newDoc, type SpineDoc } from '../src/model/doc';
import { addPathConstraint, addShape, addTransform, pathLengths } from '../src/model/shapes';
import { deleteSlot, renameSlot } from '../src/model/ops';
import { Skeleton, applyAnimation, shapeWorld } from '../src/pose/skeleton';
import { exportJson, importJson } from '../src/io/versions';
import { readSkel, writeSkel } from '../src/io/binary';

function rig(): SpineDoc {
  const d = newDoc();
  d.bones.push({ name: 'body', parent: 'root', y: 100, length: 80 }, { name: 'arm', parent: 'body', x: 40, rotation: -30, length: 60 },
    { name: 't1', parent: 'root', length: 30 }, { name: 't2', parent: 't1', x: 30, length: 30 }, { name: 'eye', parent: 'body', x: 10, y: 60 });
  d.slots = [{ name: 'back', bone: 'body', attachment: 'back' }, { name: 'torso', bone: 'body', attachment: 'torso' }, { name: 'hand', bone: 'arm', attachment: 'hand' }];
  d.skins![0].attachments = {
    back: { back: { width: 40, height: 40 } },
    torso: { torso: { x: 0, y: 40, width: 60, height: 100 } },
    hand: { hand: { x: 30, width: 20, height: 20 } },
  };
  // A draw order key that moves the hand behind the back.
  d.animations = { swap: { drawOrder: [{ time: 0.5, offsets: [{ slot: 'hand', offset: -2 }] }] } };
  return d;
}

const order = (d: SpineDoc, anim: string, t: number) => { const sk = new Skeleton(d); applyAnimation(sk, d.animations![anim], t); return sk.drawOrder.map((s) => s.data.name); };

describe('shapes made in the editor', () => {
  it('puts each shape in its own slot, sized to the art, and keeps draw order keys looking the same', () => {
    const d = rig();
    const before = order(d, 'swap', 0.6);
    const box = addShape(d, 'torso', 'boundingbox');
    const clip = addShape(d, 'torso', 'clipping');
    const pt = addShape(d, 'hand', 'point');
    const path = addShape(d, 'torso', 'path');
    const names = d.slots!.map((s) => s.name);
    expect(names.indexOf(clip.slot)).toBe(names.indexOf('torso') - 1);
    expect(names.indexOf(box.slot)).toBeGreaterThan(names.indexOf('torso'));
    const box0: any = d.skins![0].attachments![box.slot][box.key];
    expect(box0.vertexCount).toBe(4);
    // Torso is 60×100 centred at (0, 40) in the body's space.
    expect(Math.min(...box0.vertices.filter((_: number, i: number) => i % 2))).toBeCloseTo(-10);
    expect(Math.max(...box0.vertices.filter((_: number, i: number) => i % 2 === 0))).toBeCloseTo(30);
    expect((d.skins![0].attachments![clip.slot][clip.key] as any).end).toBe('torso');
    expect((d.skins![0].attachments![pt.slot][pt.key] as any).x).toBeCloseTo(30);
    const p: any = d.skins![0].attachments![path.slot][path.key];
    expect(p.vertexCount).toBe(9);
    expect(p.lengths).toHaveLength(2);
    // The swap key still puts the hand behind the back, with the new slots beside their anchors.
    const after = order(d, 'swap', 0.6);
    expect(after.filter((n) => before.includes(n))).toEqual(before);
    expect(after.indexOf(pt.slot)).toBe(after.indexOf('hand') + 1);
  });

  it('measures path lengths along the curve', () => {
    // A straight open path from (0,0) to (90,0) with handles on the line.
    const v = [-10, 0, 0, 0, 30, 0, 60, 0, 90, 0, 100, 0];
    expect(pathLengths(v, false)).toEqual([90]);
  });

  it('keeps clip ends and path targets right when slots are renamed or deleted', () => {
    const d = rig();
    const clip = addShape(d, 'torso', 'clipping');
    const path = addShape(d, 'back', 'path');
    addPathConstraint(d, ['t1', 't2'], path.slot);
    renameSlot(d, 'torso', 'chest');
    expect((d.skins![0].attachments![clip.slot][clip.key] as any).end).toBe('chest');
    renameSlot(d, path.slot, 'tail-path');
    expect((d.path![0] as any).target).toBe('tail-path');
    deleteSlot(d, 'chest');
    expect((d.skins![0].attachments![clip.slot][clip.key] as any).end).toBeUndefined();
    deleteSlot(d, 'tail-path');
    expect(d.path ?? []).toHaveLength(0);
  });

  it('runs transform and path constraints made in the editor', () => {
    const d = rig();
    const path = addShape(d, 'back', 'path');
    addPathConstraint(d, ['t1', 't2'], path.slot);
    addTransform(d, ['eye'], 'arm');
    d.transform![0].mixX = 0; d.transform![0].mixY = 0;
    const sk = new Skeleton(d);
    sk.setToSetup(); sk.updateWorld();
    // The eye takes the arm's rotation (mixRotate 1) and stays where it was (mixX/Y 0).
    const eye = sk.boneByName.get('eye')!, arm = sk.boneByName.get('arm')!;
    expect(eye.worldRotationX).toBeCloseTo(arm.worldRotationX, 3);
    // t1 sits at the path's start: the first point, in the back slot's space.
    const slot = sk.slotByName.get(path.slot)!;
    const world = shapeWorld(sk, slot, d.skins![0].attachments![path.slot][path.key] as any);
    const t1 = sk.boneByName.get('t1')!;
    expect(t1.worldX).toBeCloseTo(world[2], 1);
    expect(t1.worldY).toBeCloseTo(world[3], 1);
  });

  it('saves every shape and constraint through JSON and .skel for 3.8 and 4.2', () => {
    const d = rig();
    for (const k of ['boundingbox', 'clipping', 'point', 'path'] as const) addShape(d, 'torso', k);
    addTransform(d, ['eye'], 'arm');
    addPathConstraint(d, ['t1', 't2'], d.slots!.find((s) => s.name.includes('경로'))!.name);
    d.animations!.move = {
      transform: { [d.transform![0].name as string]: [{ mixRotate: 0 }, { time: 1, mixRotate: 1 }] },
      path: { [d.path![0].name as string]: { position: [{}, { time: 1, value: 1 }] } },
    };
    for (const v of ['4.2', '3.8'] as const) {
      const json = exportJson(d, v).json;
      const back = importJson(JSON.parse(JSON.stringify(json))).doc;
      const bin = importJson(readSkel(writeSkel(json, v))).doc;
      for (const doc of [back, bin]) {
        const types = Object.values(doc.skins![0].attachments!).flatMap((a) => Object.values(a).map((x: any) => x.type ?? 'region')).sort();
        expect(types, v).toEqual(['boundingbox', 'clipping', 'path', 'point', 'region', 'region', 'region']);
        expect(doc.transform, v).toHaveLength(1);
        expect(doc.path, v).toHaveLength(1);
        const sk = new Skeleton(doc), ref = new Skeleton(d);
        for (const t of [0, 0.5, 1]) {
          applyAnimation(sk, doc.animations!.move, t); sk.updateWorld();
          applyAnimation(ref, d.animations!.move, t); ref.updateWorld();
          for (const b of ref.bones) {
            const o = sk.boneByName.get(b.data.name)!;
            expect(o.worldX, `${v} ${b.data.name} t=${t}`).toBeCloseTo(b.worldX, 0);
            expect(o.worldY, `${v} ${b.data.name} t=${t}`).toBeCloseTo(b.worldY, 0);
          }
        }
      }
    }
  });
});

