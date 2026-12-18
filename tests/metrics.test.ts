// The performance window's counts against the official runtime: for every official sample, every animation, every
// frame at 30 fps, the attachments drawn, vertices, triangles, draw calls and clipped triangles are counted the way
// spine-webgl's SkeletonRenderer walks the draw order, with the official spine-core 4.2.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import { advice, animationMetrics, poseMetrics, setupMetrics } from '../src/editor/metrics';
import { newDoc } from '../src/model/doc';

const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const NAMES = ['spineboy', 'raptor', 'goblins', 'coin', 'stretchyman', 'tank', 'celestial-circus'];
const ready = existsSync(REF) && !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);

/** spine-webgl's SkeletonRenderer loop, counting instead of drawing. */
function official(spine: any, sk: any) {
  const clipper = new spine.SkeletonClipping();
  const out = { drawn: 0, vertices: 0, triangles: 0, drawCalls: 0, clippedTriangles: 0, clips: 0 };
  let page: unknown = null, blend = -1;
  for (const slot of sk.drawOrder) {
    if (!slot.bone.active) { clipper.clipEndWithSlot(slot); continue; }
    const a = slot.getAttachment();
    if (slot.color.a === 0) { clipper.clipEndWithSlot(slot); continue; }
    let v = 0, t = 0, region: any = null;
    if (a instanceof spine.RegionAttachment) { v = 4; t = 2; region = a.region; }
    else if (a instanceof spine.MeshAttachment) { v = a.worldVerticesLength / 2; t = a.triangles.length / 3; region = a.region; }
    else if (a instanceof spine.ClippingAttachment) { if (!clipper.isClipping()) out.clips++; clipper.clipStart(slot, a); continue; }
    else { clipper.clipEndWithSlot(slot); continue; }
    if (a.sequence) { a.sequence.apply(slot, a); region = a.region; }
    out.drawn++; out.vertices += v; out.triangles += t;
    if (clipper.isClipping()) out.clippedTriangles += t;
    if (region.page !== page || slot.data.blendMode !== blend) { out.drawCalls++; page = region.page; blend = slot.data.blendMode; }
    clipper.clipEndWithSlot(slot);
  }
  clipper.clipEnd();
  return out;
}

describe.skipIf(!ready)('performance counts match the official runtime', () => {
  for (const name of NAMES) {
    it(`${name}: every animation, every frame`, async () => {
      const spine: any = await import(/* @vite-ignore */ REF);
      const text = readFileSync(`${DIR}/${name}-pro.json`, 'utf8');
      const atlas = new spine.TextureAtlas(readFileSync(`${DIR}/${name}.atlas`, 'utf8'));
      const pages = new Map<string, number>(atlas.regions.map((r: any) => [r.name, atlas.pages.indexOf(r.page)]));
      const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(text);
      const doc = importJson(JSON.parse(text)).doc;
      const skin = name === 'goblins' ? 'goblin' : null;
      let frames = 0;
      for (const anim of data.animations) {
        const rs = new spine.Skeleton(data), os = new Skeleton(doc);
        if (skin) { rs.setSkinByName(skin); os.skin = skin; }
        const dur = anim.duration || 0;
        for (let f = 0; f <= Math.ceil(dur * 30); f++) {
          const t = Math.min(dur, f / 30);
          rs.setToSetupPose();
          anim.apply(rs, 0, t, false, [], 1, spine.MixBlend.setup, spine.MixDirection.mixIn);
          rs.updateWorldTransform(spine.Physics.none);
          os.setToSetup(); applyAnimation(os, doc.animations![anim.name], t); os.updateWorld();
          const want = official(spine, rs), got = poseMetrics(os, (img) => pages.get(img) ?? -1);
          expect({ drawn: got.drawn, vertices: got.vertices, triangles: got.triangles, drawCalls: got.drawCalls, clippedTriangles: got.clippedTriangles, clips: got.clips },
            `${name} ${anim.name} at ${t}`).toEqual(want);
          frames++;
        }
      }
      expect(frames).toBeGreaterThan(10);
    });
  }

  it('finds the heaviest frame of an animation and the setup totals', async () => {
    const doc = importJson(JSON.parse(readFileSync(`${DIR}/spineboy-pro.json`, 'utf8'))).doc;
    const s = setupMetrics(doc);
    expect(s.bones).toBe(doc.bones!.length);
    expect(s.attachments.clipping).toBe(1);
    expect(s.attachments.mesh).toBeGreaterThan(0);
    expect(s.maxInfluences).toBeGreaterThan(1);
    expect(s.maxInfluences).toBe(5);
    // The portal clips the whole body while spineboy steps through it; shooting adds an additive flash.
    const portal = animationMetrics(doc, null, 'portal'), shoot = animationMetrics(doc, null, 'shoot');
    expect(portal.keys).toBeGreaterThan(portal.timelines);
    expect(portal.max.clippedTriangles[0]).toBe(343);
    expect(portal.max.clipVertices[0]).toBe(9);
    expect(shoot.max.blendChanges[0]).toBe(1);
    expect(animationMetrics(doc, null, 'run').max.clippedTriangles[0]).toBe(0);
  });
});

describe('advice', () => {
  it('names the clip, the blend switches and over-bound vertices, and stays quiet for a light character', () => {
    const doc = newDoc();
    const light = setupMetrics(doc);
    const zero = { activeBones: 1, drawn: 0, vertices: 0, triangles: 0, vertexTransforms: 0, deformed: 0, drawCalls: 0, blendChanges: 0, clips: 0, clipVertices: 0, clippedTriangles: 0 };
    expect(advice(light, zero)).toEqual([]);
    const tips = advice({ ...light, maxInfluences: 7, maxInfluencesAt: 'cape/cape' }, { ...zero, clips: 1, clipVertices: 14, clippedTriangles: 120, drawCalls: 9, blendChanges: 6 });
    expect(tips.join('\n')).toMatch(/클리핑을 지나가는 삼각형이 120개/);
    expect(tips.join('\n')).toMatch(/외곽 점이 14개/);
    expect(tips.join('\n')).toMatch(/그리기가 최대 9번/);
    expect(tips.join('\n')).toMatch(/뼈가 7개 묶인 곳.*cape\/cape/);
  });
});
