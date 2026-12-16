// Duplicating a bone copies it with everything under it, in the same place, and leaves the rest as it was.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { Skeleton, applyAnimation, animationDuration, meshWorld } from '../src/pose/skeleton';
import { copyName, duplicateBone } from '../src/model/duplicate';
import { isMesh } from '../src/model/doc';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
const have = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/raptor-pro.json`);
const load = (n: string) => importJson(JSON.parse(readFileSync(`${DIR}/${n}-pro.json`, 'utf8'))).doc;

function posed(doc: any, anim: string | null, t: number) {
  const sk = new Skeleton(doc); sk.setToSetup(); if (anim) applyAnimation(sk, doc.animations[anim], t); sk.updateWorld(); return sk;
}

describe('duplicate a bone', () => {
  it('names a copy after the other side when it can, else with a number', () => {
    const taken = new Set(['front-arm', 'back-arm', 'tail', 'arm_L']);
    const t = (n: string) => taken.has(n);
    expect(copyName('front-arm', t)).toBe('rear-arm');
    expect(copyName('arm_L', t)).toBe('arm_R');
    expect(copyName('tail', t)).toBe('tail2');
  });

  it.skipIf(!have)('raptor front leg: copy sits on the original in every animation, the rest is untouched', async () => {
    const doc = load('raptor'), before = structuredClone(doc);
    const n0 = doc.bones.length, s0 = doc.slots!.length;
    const r = duplicateBone(doc, 'front-leg1', { keys: true })!;
    expect(r.root).toBe('rear-leg1');
    expect(doc.bones.slice(0, n0)).toEqual(before.bones);
    expect(r.bones.size).toBeGreaterThan(3);
    expect(r.constraints).toBe(2);
    // The leg's IK targets come along, so the copy can be posed on its own.
    expect(r.bones.has('front-foot-target')).toBe(true);
    for (const c of doc.ik!.slice(-2)) expect([...r.bones.values()]).toContain(c.target);
    expect(doc.slots!.length - s0).toBe(r.slots.size);
    // Each copied slot sits right above its original.
    for (const [from, to] of r.slots) { const names = doc.slots!.map((s) => s.name); expect(names.indexOf(to)).toBe(names.indexOf(from) + 1); }
    for (const anim of [null, ...Object.keys(doc.animations!)]) {
      const dur = anim ? animationDuration(doc.animations![anim]) : 0;
      for (const f of [0, 0.31, 0.77]) {
        const a = posed(before, anim, dur * f), b = posed(doc, anim, dur * f);
        // Everything that was there poses exactly as before.
        a.bones.forEach((x, i) => expect(Math.abs(x.worldX - b.bones[i].worldX) + Math.abs(x.worldY - b.bones[i].worldY)).toBeLessThan(1e-6));
        // The copy lands on its original.
        for (const [from, to] of r.bones) {
          const o = b.boneByName.get(from)!, c = b.boneByName.get(to)!;
          expect(Math.abs(o.worldX - c.worldX) + Math.abs(o.worldY - c.worldY) + Math.abs(o.a - c.a) + Math.abs(o.d - c.d), `${anim} ${to}`).toBeLessThan(1e-6);
        }
        for (const [from, to] of r.slots) {
          const o = b.slotByName.get(from)!, c = b.slotByName.get(to)!;
          expect(c.attachmentName).toBe(o.attachmentName);
          const att = b.attachment(o) as any;
          if (isMesh(att)) expect(Array.from(meshWorld(b, c, b.attachment(c) as any))).toEqual(Array.from(meshWorld(b, o, att)));
        }
      }
    }
    // The official runtime reads the result and poses it the same.
    if (!existsSync(REF)) return;
    const spine: any = await import(/* @vite-ignore */ REF);
    const atlas = new spine.TextureAtlas(readFileSync(`${DIR}/raptor.atlas`, 'utf8'));
    const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(JSON.stringify(doc));
    const rs = new spine.Skeleton(data); rs.setToSetupPose();
    data.findAnimation('walk').apply(rs, 0, 0.4, false, [], 1, spine.MixBlend.setup, spine.MixDirection.mixIn);
    rs.updateWorldTransform(spine.Physics.none);
    const os = posed(doc, 'walk', 0.4);
    rs.bones.forEach((x: any, i: number) => expect(Math.abs(x.worldX - os.bones[i].worldX) + Math.abs(x.worldY - os.bones[i].worldY), x.data.name).toBeLessThan(0.01));
  });

  it.skipIf(!have)('moving the copied target moves only the copied leg', () => {
    const doc = load('raptor');
    const r = duplicateBone(doc, 'front-leg1')!;
    const t = doc.bones.find((b) => b.name === r.bones.get('front-foot-target'))!;
    t.x = (t.x ?? 0) + 120;
    const a = posed(load('raptor'), null, 0), b = posed(doc, null, 0);
    expect(Math.abs(a.boneByName.get('front-leg2')!.worldX - b.boneByName.get('front-leg2')!.worldX)).toBeLessThan(1e-6);
    expect(Math.abs(b.boneByName.get(r.bones.get('front-foot1')!)!.worldX - b.boneByName.get('front-foot1')!.worldX)).toBeGreaterThan(50);
    const plain = load('raptor'), q = duplicateBone(plain, 'front-leg1', { targets: false })!;
    expect(q.bones.has('front-foot-target')).toBe(false);
  });

  it.skipIf(!have)('without keys the copy keeps its setup pose and the root bone cannot be copied', () => {
    const doc = load('spineboy');
    expect(duplicateBone(doc, 'root')).toBeNull();
    const r = duplicateBone(doc, 'front-upper-arm')!;
    expect(r.keys).toBe(0);
    expect(Object.values(doc.animations!).some((a: any) => a.bones?.[r.root])).toBe(false);
  });
});
