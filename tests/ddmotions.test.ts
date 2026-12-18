import { describe, expect, it } from 'vitest';
import { newDoc } from '../src/model/doc';
import { addHumanRig, fillDDMotions } from '../src/model/humanoid';
import { DD_HERO_ANIMS, ddChecks } from '../src/io/dd';

describe('filling Darkest Dungeon motions', () => {
  it('makes every usual hero animation that is missing, with no negative scale keys', () => {
    const doc = newDoc();
    addHumanRig(doc, { height: 360 });
    doc.animations = { walk: { bones: { hip: { rotate: [{ time: 0, value: 3 }] } } } };
    const r = fillDDMotions(doc, DD_HERO_ANIMS.filter((a) => a !== 'walk'));
    expect(r.made).toEqual(['idle', 'combat', 'afflicted', 'defend', 'investigate', 'riposte', 'heroic', 'camp']);
    expect(Object.keys(doc.animations).sort()).toEqual([...DD_HERO_ANIMS].sort());
    // The walk that was there is kept as it was.
    expect(doc.animations.walk.bones!.hip.rotate).toEqual([{ time: 0, value: 3 }]);
    expect(ddChecks(doc).filter((c) => c.includes('음수'))).toEqual([]);
    // Afflicted is a smaller version of defend: the body drops less far.
    const low = (n: string) => Math.min(...(doc.animations![n].bones!.hip.translate ?? []).map((k) => (k.y as number) ?? 0));
    expect(low('afflicted')).toBeGreaterThan(low('defend'));
  });
  it('camp starts seated, so it loops without sitting down again', () => {
    const doc = newDoc();
    addHumanRig(doc, { height: 360 });
    fillDDMotions(doc, ['camp']);
    const hip = doc.animations!.camp.bones!.hip.translate!;
    // Low from the first key to the last, and the loop closes on itself.
    expect(Math.max(...hip.map((k) => (k.y as number) ?? 0))).toBeLessThan(-100);
    expect(hip[0].y).toBeCloseTo(hip[hip.length - 1].y as number, 3);
  });
  it('makes nothing without a human rig', () => {
    const doc = newDoc();
    const r = fillDDMotions(doc, ['idle']);
    expect(r.made).toEqual([]);
    expect(r.notes.length).toBe(1);
  });
});

describe('sitting with a weapon', () => {
  it('lays the held sword forward and down instead of across the face', async () => {
    const { makeMotion } = await import('../src/model/humanoid');
    const { applyAnimation, Skeleton } = await import('../src/pose/skeleton');
    const doc = newDoc();
    addHumanRig(doc, { height: 360 });
    (doc.slots ??= []).push({ name: 'sword', bone: 'front-hand', attachment: 'sword' });
    const skin = doc.skins!.find((s) => s.name === 'default')!;
    // Long along the hand bone's y axis (height), as a sword picture usually sits in the fist.
    (skin.attachments ??= {}).sword = { sword: { x: 0, y: 90, rotation: 0, width: 12, height: 200 } as any };
    makeMotion(doc, 'sit', { seated: true });
    const sk = new Skeleton(doc); sk.setToSetup(); applyAnimation(sk, doc.animations!.sit, 0.5); sk.updateWorld();
    const hand = sk.findBone('front-hand'), head = sk.findBone('head');
    const ends = [190, -10].map((v) => hand.localToWorld(0, v));
    const tip = ends.sort((p, q) => Math.hypot(q[0] - hand.worldX, q[1] - hand.worldY) - Math.hypot(p[0] - hand.worldX, p[1] - hand.worldY))[0];
    expect(tip[1]).toBeLessThan(hand.worldY);
    expect(tip[0]).toBeGreaterThan(hand.worldX);
    expect(Math.hypot(tip[0] - head.worldX, tip[1] - head.worldY)).toBeGreaterThan(150);
  });
});
