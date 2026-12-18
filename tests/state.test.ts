// Track playback and mixing against the official Spine 4.2 runtime: the same calls to both AnimationStates,
// then bones, slot colours, attachments, draw order and mesh vertices compared every frame at 30 fps.
// Needs the runtime's spine-core source in .ref/spine-core and the official 4.2 samples in SPINE_SAMPLES/4.2.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { Skeleton, meshWorld } from '../src/pose/skeleton';
import { buildAnimations } from '../src/pose/animation';
import { AnimationState, AnimationStateData } from '../src/pose/state';
import { isMesh } from '../src/model/doc';

const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const ready = existsSync(REF) && !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);
const DT = 1 / 30;

type Step = (s: any, t: number) => void; // called on both states at frame t
interface Scene { name: string; sample: string; skin?: string; frames: number; mix?: number; pairs?: [string, string, number][]; steps: Record<number, Step> }

async function load(sample: string) {
  const spine: any = await import(/* @vite-ignore */ REF);
  const text = readFileSync(`${DIR}/${sample}-pro.json`, 'utf8');
  const atlas = new spine.TextureAtlas(readFileSync(`${DIR}/${sample}.atlas`, 'utf8'));
  const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(text);
  return { spine, data, doc: importJson(JSON.parse(text)).doc };
}

async function run(sc: Scene) {
  const { spine, data, doc } = await load(sc.sample);
  const rs = new spine.Skeleton(data), os = new Skeleton(doc);
  if (sc.skin) { rs.setSkinByName(sc.skin); rs.setSlotsToSetupPose(); os.skin = sc.skin; os.setToSetup(); }
  const rd = new spine.AnimationStateData(data), od = new AnimationStateData(buildAnimations(os));
  rd.defaultMix = od.defaultMix = sc.mix ?? 0;
  for (const [a, b, d] of sc.pairs ?? []) { rd.setMixWith(data.findAnimation(a), data.findAnimation(b), d); od.setMix(a, b, d); }
  const ra = new spine.AnimationState(rd), oa = new AnimationState(od);
  const revents: string[] = [], oevents: string[] = [];
  const listen = (out: string[]) => ({
    start: (e: any) => out.push(`start ${e.animation.name}`), end: (e: any) => out.push(`end ${e.animation.name}`),
    complete: (e: any) => out.push(`complete ${e.animation.name}`), event: (_: any, ev: any) => out.push(`event ${ev.data?.name ?? ev.name}`),
  });
  ra.addListener(listen(revents)); oa.listeners.push(listen(oevents));
  rs.updateWorldTransform(spine.Physics.reset); os.resetPhysics(); os.updateWorld();
  let worst = 0, where = '';
  const note = (d: number, w: string) => { if (Number.isNaN(d)) d = Infinity; if (d > worst) { worst = d; where = w; } };
  for (let f = 0; f < sc.frames; f++) {
    const step = sc.steps[f];
    if (step) { step(ra, f); step(oa, f); }
    ra.update(DT); ra.apply(rs); rs.update(DT); rs.updateWorldTransform(spine.Physics.update);
    oa.update(DT); oa.apply(os); os.physicsDelta = DT; os.updateWorld();
    rs.bones.forEach((b: any, i: number) => {
      const o = os.bones[i];
      note(Math.max(Math.abs(b.worldX - o.worldX), Math.abs(b.worldY - o.worldY),
        50 * Math.abs(b.a - o.a), 50 * Math.abs(b.b - o.b), 50 * Math.abs(b.c - o.c), 50 * Math.abs(b.d - o.d)), `bone ${b.data.name} frame ${f}`);
    });
    rs.slots.forEach((s: any, i: number) => {
      const o = os.slots[i];
      const name = s.attachment?.name ?? null;
      if ((name ?? null) !== (o.attachmentName ?? null) && !(s.attachment && o.attachmentName && s.attachment.name === os.attachment(o)?.name))
        note(1000, `slot ${s.data.name} attachment ${name} vs ${o.attachmentName} frame ${f}`);
      note(100 * Math.max(Math.abs(s.color.r - o.color[0]), Math.abs(s.color.g - o.color[1]), Math.abs(s.color.b - o.color[2]), Math.abs(s.color.a - o.color[3])),
        `slot ${s.data.name} colour frame ${f}`);
      const m = os.attachment(o);
      if (s.attachment && isMesh(m as any)) {
        const n = s.attachment.worldVerticesLength, rv = new Float32Array(n);
        s.attachment.computeWorldVertices(s, 0, n, rv, 0, 2);
        const ov = meshWorld(os, o, m as any);
        for (let k = 0; k < n; k++) note(Math.abs(rv[k] - ov[k]), `mesh ${s.data.name} frame ${f}`);
      }
    });
    const rOrder = rs.drawOrder.map((s: any) => s.data.name).join(), oOrder = os.drawOrder.map((s) => s.data.name).join();
    if (rOrder !== oOrder) note(1000, `draw order frame ${f}`);
  }
  expect(worst, `${sc.name}: ${where}`).toBeLessThan(0.01);
  expect(oevents).toEqual(revents);
}

const every = (n: number, names: string[], fn: (s: any, name: string, i: number) => void) => {
  const steps: Record<number, Step> = {};
  names.forEach((name, i) => { steps[i * n] = (s) => fn(s, name, i); });
  return steps;
};

describe.skipIf(!ready)('track playback matches the official 4.2 runtime', () => {
  it('spineboy: walk to run crossfade, shoot layered on track 1, then mixed out', () => run({
    name: 'spineboy layers', sample: 'spineboy', frames: 150, pairs: [['walk', 'run', 0.2], ['run', 'jump', 0.15], ['jump', 'run', 0.1]],
    steps: {
      0: (s) => s.setAnimation(0, 'walk', true),
      20: (s) => s.setAnimation(0, 'run', true),
      30: (s) => { const e = s.setAnimation(1, 'shoot', false); e.alpha = 0.8; e.mixDuration = 0.1; s.addEmptyAnimation(1, 0.25, 0); },
      60: (s) => { s.addAnimation(0, 'jump', false, 0); s.addAnimation(0, 'run', true, 0); },
      100: (s) => { s.setAnimation(1, 'aim', true).alpha = 0.5; },
      125: (s) => s.setEmptyAnimations(0.3),
    },
  }));

  it('spineboy: interrupting a mix with another mix, and additive aim', () => run({
    name: 'spineboy interrupt', sample: 'spineboy', frames: 90, mix: 0.3,
    steps: {
      0: (s) => s.setAnimation(0, 'idle', true),
      10: (s) => s.setAnimation(0, 'walk', true),
      15: (s) => s.setAnimation(0, 'run', true),
      18: (s) => s.setAnimation(0, 'hoverboard', true),
      40: (s) => { const e = s.setAnimation(1, 'aim', true); e.mixBlend = 3; e.alpha = 0.4; },
      70: (s) => { const e = s.setAnimation(0, 'death', false); e.holdPrevious = true; },
    },
  }));

  for (const [sample, skin, steps] of [
    ['raptor', undefined, 25], ['goblins', 'goblin', 25], ['stretchyman', undefined, 30], ['tank', undefined, 30], ['celestial-circus', undefined, 30],
  ] as const) {
    it(`${sample}: every animation in turn with 0.25 s crossfades`, async () => {
      const { data } = await load(sample);
      const names: string[] = data.animations.map((a: any) => a.name);
      await run({ name: sample, sample, skin, mix: 0.25, frames: names.length * steps + 30, steps: every(steps, names, (s, n, i) => {
        s.setAnimation(0, n, i % 2 === 0);
        if (i % 3 === 1 && names.length > 1) { const e = s.setAnimation(1, names[(i + 1) % names.length], false); e.alpha = 0.5; }
      }) });
    });
  }
});
