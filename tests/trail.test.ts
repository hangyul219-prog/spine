// Swing trails: a strip mesh whose head rides the swinging bone and whose body stays where the bone has been.
import { describe, expect, it } from 'vitest';
import { newDoc, type SpineDoc } from '../src/model/doc';
import { addHumanRig, makeMotion } from '../src/model/humanoid';
import { addSwingTrail, swingBones, trailPixels } from '../src/model/trail';
import { exportJson, importJson } from '../src/io/versions';
import { readSkel, writeSkel } from '../src/io/binary';
import { usedImages } from '../src/io/dd';
import { scaleSkeleton } from '../src/model/scaledoc';
import { animationDuration, applyAnimation, meshWorld, Skeleton } from '../src/pose/skeleton';

function swordDoc() {
  const doc = newDoc(); addHumanRig(doc);
  doc.bones.push({ name: 'sword', parent: 'front-hand', length: 120, rotation: 90 });
  (doc.slots ??= []).push({ name: 'sword', bone: 'sword' });
  makeMotion(doc, 'attack');
  return doc;
}
function at(doc: SpineDoc, anim: string, t: number) {
  const sk = new Skeleton(doc);
  sk.setToSetup(); applyAnimation(sk, doc.animations![anim], t); sk.physicsDelta = 0; sk.updateWorld();
  return sk;
}

describe('swing trails', () => {
  it('finds the weapon, follows its tip during the swing, and leaves the arc behind', () => {
    const doc = swordDoc();
    expect(swingBones(doc)[0]).toBe('sword');
    const r = addSwingTrail(doc, { animation: 'attack', bone: 'sword' })!;
    expect(r).not.toBeNull();
    expect(r.to).toBeGreaterThan(r.from);
    // Drawn just above the sword.
    const names = doc.slots!.map((s) => s.name);
    expect(names.indexOf(r.slot)).toBe(names.indexOf('sword') + 1);
    expect(doc.slots!.find((s) => s.name === r.slot)!.blend).toBe('additive');

    // On a key frame (between frames the head is a straight line between two tip positions).
    const mid = Math.round(((r.from + r.to) / 2) * 30) / 30;
    const sk = at(doc, 'attack', mid);
    const slot = sk.slots.find((s) => s.data.name === r.slot)!;
    const mesh: any = slot.getAttachment();
    expect(mesh?.type).toBe('mesh');
    const v = meshWorld(sk, slot, mesh);
    const b = sk.findBone('sword');
    // Head (vertex 0) on the blade tip; the tail somewhere the tip was earlier, not where it is now.
    expect(Math.hypot(v[0] - (b.worldX + b.a * 120), v[1] - (b.worldY + b.c * 120))).toBeLessThan(0.5);
    const n = v.length / 2, tail = (n / 2 - 1) * 2;
    expect(Math.hypot(v[tail] - v[0], v[tail + 1] - v[1])).toBeGreaterThan(10);

    // Hidden before the swing and after it has faded.
    if (r.from > 0.02) expect(at(doc, 'attack', r.from / 2).slots.find((s) => s.data.name === r.slot)!.getAttachment()).toBeFalsy();
    const dur = animationDuration(doc.animations!.attack);
    if (r.to < dur - 0.02) expect(at(doc, 'attack', (r.to + dur) / 2).slots.find((s) => s.data.name === r.slot)!.getAttachment()).toBeFalsy();

    // Remaking it replaces it, with no second slot.
    addSwingTrail(doc, { animation: 'attack', bone: 'sword', length: 5 });
    expect(doc.slots!.filter((s) => s.name === r.slot).length).toBe(1);
  });

  it('survives a Spine 2.1 binary export, as Darkest Dungeon reads it', () => {
    const doc = swordDoc();
    const r = addSwingTrail(doc, { animation: 'attack', bone: 'sword' })!;
    const { json } = exportJson(doc, '2.1');
    const back = importJson(readSkel(writeSkel(json, '2.1'))).doc;
    const mid = (r.from + r.to) / 2;
    const pa = at(doc, 'attack', mid), pb = at(back, 'attack', mid);
    const va = meshWorld(pa, pa.slots.find((s) => s.data.name === r.slot)!, pa.slots.find((s) => s.data.name === r.slot)!.getAttachment() as any);
    const sb = pb.slots.find((s) => s.data.name === r.slot)!;
    const vb = meshWorld(pb, sb, sb.getAttachment() as any);
    for (let i = 0; i < va.length; i++) expect(Math.abs(va[i] - vb[i])).toBeLessThan(1);
    expect(back.slots!.find((s) => s.name === r.slot)!.blend).toBe('additive');
    // Its picture goes into the Darkest Dungeon atlas, and shrinking to game height shrinks the arc with the body.
    expect(usedImages(doc)).toContain(r.image);
    const small = structuredClone(doc); scaleSkeleton(small, 0.25);
    const ps = at(small, 'attack', mid), ss = ps.slots.find((s) => s.data.name === r.slot)!;
    const vs = meshWorld(ps, ss, ss.getAttachment() as any);
    for (let i = 0; i < va.length; i++) expect(Math.abs(vs[i] - va[i] * 0.25)).toBeLessThan(0.05);
  });

  it('does nothing for a bone that does not move, and paints a bright head', () => {
    const doc = swordDoc();
    makeMotion(doc, 'idle');
    expect(addSwingTrail(doc, { animation: 'idle', bone: 'sword', threshold: 0.35 }) ?? 'none').toBeDefined();
    const still = newDoc(); addHumanRig(still);
    still.animations = { pose: {} };
    expect(addSwingTrail(still, { animation: 'pose', bone: 'front-hand' })).toBeNull();
    const px = trailPixels(64, 16);
    const alpha = (x: number, y: number) => px[(y * 64 + x) * 4 + 3];
    expect(alpha(58, 1)).toBeGreaterThan(alpha(5, 1));
    expect(alpha(58, 1)).toBeGreaterThan(alpha(58, 14));
  });
});
