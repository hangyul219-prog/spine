// Mirroring left to right: every bone and every picture, mesh and shape in every animation must land
// exactly where the original's mirror image is (x negated). Uses the official samples when present.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { newDoc, type SpineDoc } from '../src/model/doc';
import { addHumanRig, makeMotion } from '../src/model/humanoid';
import { mirrorSkeleton } from '../src/model/mirror';
import { animationDuration, applyAnimation, meshWorld, regionWorld, shapeWorld, Skeleton } from '../src/pose/skeleton';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const ready = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);

/** Every bone origin and every visible vertex, as one flat x,y list with a label per pair. */
function points(doc: SpineDoc, anim: string | null, t: number, skin?: string) {
  const sk = new Skeleton(doc);
  if (skin) sk.skin = skin;
  sk.setToSetup();
  if (anim) applyAnimation(sk, doc.animations![anim], t);
  sk.updateWorld();
  const out: [string, number, number][] = [];
  for (const b of sk.bones) {
    out.push([b.data.name, b.worldX, b.worldY]);
    const [tx, ty] = b.localToWorld(b.data.length ?? 0, 0);
    out.push([b.data.name + ':tip', tx, ty]);
  }
  for (const s of sk.slots) {
    const a: any = s.getAttachment();
    if (!a) continue;
    const t2 = a.type ?? 'region';
    let v: ArrayLike<number> = [];
    if (t2 === 'region') v = regionWorld(s.bone, a);
    else if (t2 === 'mesh') v = meshWorld(sk, s, a);
    else if (t2 === 'boundingbox' || t2 === 'clipping') v = shapeWorld(sk, s, a);
    else if (t2 === 'point') { const p = s.bone.localToWorld(a.x ?? 0, a.y ?? 0); const r = (a.rotation ?? 0) * Math.PI / 180; const q = s.bone.localToWorld((a.x ?? 0) + Math.cos(r), (a.y ?? 0) + Math.sin(r)); v = [p[0], p[1], q[0], q[1]]; }
    for (let i = 0; i + 1 < v.length; i += 2) out.push([`${s.data.name}#${i / 2}`, v[i], v[i + 1]]);
  }
  return out;
}

function expectMirrored(a: SpineDoc, b: SpineDoc, tol: number, skin?: string) {
  const runs: [string | null, number][] = [[null, 0]];
  for (const [name, anim] of Object.entries(a.animations ?? {})) {
    const d = animationDuration(anim) || 1;
    for (const f of [0, 0.23, 0.5, 0.77, 1]) runs.push([name, d * f]);
  }
  let worst = 0, where = '';
  for (const [anim, t] of runs) {
    const pa = points(a, anim, t, skin), pb = points(b, anim, t, skin);
    expect(pb.length).toBe(pa.length);
    for (let i = 0; i < pa.length; i++) {
      const e = Math.max(Math.abs(pb[i][1] + pa[i][1]), Math.abs(pb[i][2] - pa[i][2]));
      if (e > worst) { worst = e; where = `${anim}@${t.toFixed(3)} ${pa[i][0]}`; }
    }
  }
  expect(worst, where).toBeLessThan(tol);
}

describe('mirror left to right', () => {
  it('mirrors the human rig and its made motions exactly, keeping scales positive', () => {
    const doc = newDoc(); addHumanRig(doc, { height: 400, hairBones: 3 });
    for (const k of ['idle', 'walk', 'run', 'attack', 'hit', 'death', 'jump', 'defend'] as const) makeMotion(doc, k);
    const m = structuredClone(doc);
    mirrorSkeleton(m);
    expect(m.bones.every((b) => (b.scaleX ?? 1) > 0 && (b.scaleY ?? 1) > 0)).toBe(true);
    expectMirrored(doc, m, 1e-3);
    mirrorSkeleton(m);
    expectMirrored(m, structuredClone(doc), 1e9); // shape check only
    for (let i = 0; i < doc.bones.length; i++) {
      expect(m.bones[i].x ?? 0).toBeCloseTo(doc.bones[i].x ?? 0, 6);
      expect(m.bones[i].y ?? 0).toBeCloseTo(doc.bones[i].y ?? 0, 6);
    }
  });

  const samples: [string, string?][] = [['spineboy'], ['raptor'], ['stretchyman'], ['tank'], ['goblins', 'goblin'], ['coin'], ['celestial-circus']];
  for (const [name, skin] of samples)
    it.runIf(ready)(`mirrors the official ${name} sample in every animation`, () => {
      const doc = importJson(JSON.parse(readFileSync(`${DIR}/${name}-pro.json`, 'utf8'))).doc;
      const m = structuredClone(doc);
      mirrorSkeleton(m);
      expectMirrored(doc, m, 0.05, skin);
    });
});
