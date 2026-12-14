// Our pose engine against the official Spine 4.2 runtime, frame by frame at 30 fps with physics.
// Needs the runtime's spine-core source in .ref/spine-core and the official 4.2 samples in SPINE_SAMPLES/4.2.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';

const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const NAMES = ['spineboy', 'raptor', 'goblins', 'coin', 'stretchyman', 'tank', 'celestial-circus'];
const ready = existsSync(REF) && !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);
const FPS = 30;

describe.skipIf(!ready)('poses match the official 4.2 runtime', () => {
  for (const name of NAMES) {
    it(`${name}: every animation within 0.01 px`, async () => {
      const spine: any = await import(/* @vite-ignore */ REF);
      const text = readFileSync(`${DIR}/${name}-pro.json`, 'utf8');
      const atlas = new spine.TextureAtlas(readFileSync(`${DIR}/${name}.atlas`, 'utf8'));
      const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(text);
      const doc = importJson(JSON.parse(text)).doc;
      for (const anim of data.animations) {
        const rs = new spine.Skeleton(data), os = new Skeleton(doc);
        if (name === 'goblins') { rs.setSkinByName('goblin'); os.skin = 'goblin'; }
        rs.setToSetupPose(); rs.updateWorldTransform(spine.Physics.reset);
        os.setToSetup(); os.resetPhysics(); os.updateWorld();
        const dur = anim.duration || 1, frames = Math.max(2, Math.round(anim.duration * FPS * 2));
        let worst = 0, where = '';
        for (let f = 0; f < frames; f++) {
          const t = (f / FPS) % dur;
          rs.setToSetupPose();
          anim.apply(rs, 0, t, false, [], 1, spine.MixBlend.setup, spine.MixDirection.mixIn);
          rs.update(1 / FPS);
          rs.updateWorldTransform(spine.Physics.update);
          os.setToSetup(); applyAnimation(os, doc.animations![anim.name], t); os.physicsDelta = 1 / FPS; os.updateWorld();
          rs.bones.forEach((b: any, i: number) => {
            const o = os.bones[i];
            const d = Math.max(Math.abs(b.worldX - o.worldX), Math.abs(b.worldY - o.worldY),
              50 * Math.abs(b.a - o.a), 50 * Math.abs(b.b - o.b), 50 * Math.abs(b.c - o.c), 50 * Math.abs(b.d - o.d));
            if (d > worst) { worst = d; where = `${b.data.name} frame ${f}`; }
          });
        }
        expect(worst, `${name} ${anim.name} at ${where}`).toBeLessThan(0.01);
      }
    });
  }
});
