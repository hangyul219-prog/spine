// Scaling a whole skeleton: every bone and every visible vertex in every animation lands at k times where it was,
// physics included. Uses the official samples when present.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { newDoc, type SpineDoc } from '../src/model/doc';
import { addHumanRig, makeMotion } from '../src/model/humanoid';
import { addPhysicsTo } from '../src/model/physicsrig';
import { scaleSkeleton } from '../src/model/scaledoc';
import { animationDuration, applyAnimation, meshWorld, regionWorld, shapeWorld, Skeleton } from '../src/pose/skeleton';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const ready = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);

/** Every bone origin and every visible vertex after `steps` physics steps of the animation from 0 to t. */
function points(doc: SpineDoc, anim: string | null, t: number, steps = 0) {
  const sk = new Skeleton(doc);
  sk.setToSetup();
  const go = (time: number, dt: number) => { sk.setToSetup(); if (anim) applyAnimation(sk, doc.animations![anim], time); sk.physicsDelta = dt; sk.updateWorld(); };
  if (steps) for (let i = 0; i <= steps; i++) go((t * i) / steps, i ? t / steps : 0); else go(t, 0);
  const out: number[] = [];
  for (const b of sk.bones) out.push(b.worldX, b.worldY);
  for (const s of sk.slots) {
    const a: any = s.getAttachment();
    if (!a) continue;
    const ty = a.type ?? 'region';
    const v: ArrayLike<number> = ty === 'region' ? regionWorld(s.bone, a) : ty === 'mesh' ? meshWorld(sk, s, a) : ty === 'boundingbox' || ty === 'clipping' ? shapeWorld(sk, s, a) : [];
    for (let i = 0; i < v.length; i++) out.push(v[i]);
  }
  return out;
}
function expectScaled(a: SpineDoc, b: SpineDoc, k: number, tol: number, steps = 0) {
  const runs: [string | null, number][] = [[null, 0]];
  for (const [name, anim] of Object.entries(a.animations ?? {})) { const d = animationDuration(anim) || 1; for (const f of [0.23, 0.5, 1]) runs.push([name, d * f]); }
  let worst = 0, where = '';
  for (const [anim, t] of runs) {
    const pa = points(a, anim, t, steps), pb = points(b, anim, t, steps);
    expect(pb.length).toBe(pa.length);
    for (let i = 0; i < pa.length; i++) { const e = Math.abs(pb[i] - pa[i] * k); if (e > worst) { worst = e; where = `${anim}@${t.toFixed(2)} #${i}`; } }
  }
  expect(worst, where).toBeLessThan(tol);
}

describe('scaling a whole skeleton', () => {
  it('scales the human rig, its motions and swinging physics chains exactly', () => {
    const doc = newDoc(); addHumanRig(doc, { height: 400, hairBones: 3 });
    addPhysicsTo(doc, doc.bones.filter((b) => /^hair/.test(b.name)).map((b) => b.name), 'hair'); for (const p of doc.physics ?? []) p.gravity = 40;
    makeMotion(doc, 'walk'); makeMotion(doc, 'attack');
    const small = structuredClone(doc); scaleSkeleton(small, 0.25);
    expectScaled(doc, small, 0.25, 1e-3, 20);
    expect(small.skeleton.height ?? 0).toBeCloseTo((doc.skeleton.height ?? 0) * 0.25, 6);
  });
  it.runIf(ready)('scales the official examples (meshes, weights, deform keys, IK, paths, physics)', () => {
    for (const name of ['spineboy', 'raptor', 'tank', 'celestial-circus', 'stretchyman']) {
      const doc = importJson(JSON.parse(readFileSync(`${DIR}/${name}-pro.json`, 'utf8'))).doc;
      const big = structuredClone(doc); scaleSkeleton(big, 1.7);
      expectScaled(doc, big, 1.7, 0.02, name === 'celestial-circus' ? 10 : 0);
    }
  });
});
