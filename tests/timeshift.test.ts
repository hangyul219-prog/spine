import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { shiftTime } from '../src/model/timeshift';
import { Skeleton, applyAnimation, animationDuration } from '../src/pose/skeleton';
import type { SpineDoc } from '../src/model/doc';

const S = process.env.SPINE_SAMPLES;
const file = S ? `${S}/4.3/spineboy-pro.json` : '';

function world(doc: SpineDoc, anim: string, t: number) {
  const sk = new Skeleton(doc); sk.setToSetup();
  applyAnimation(sk, doc.animations![anim], t); sk.updateWorld();
  return { pos: sk.bones.flatMap((b) => [b.worldX, b.worldY]), order: sk.drawOrder.map((s) => s.data.name), att: sk.slots.map((s) => s.attachmentName ?? null) };
}
const worst = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

describe('insert and remove time', () => {
  it('keeps every channel of the motion exactly when each timeline has a key at the playhead', () => {
    const a: any = { bones: { arm: { translate: [{ x: 0, y: 0, curve: [0.1, 5, 0.2, 10, 0.05, 0, 0.3, 40] }, { time: 0.4, x: 10, y: 40, curve: [0.5, 10, 0.7, 30, 0.6, 40, 0.8, 0] }, { time: 1, x: 30, y: 0 }] } } };
    const doc: any = { skeleton: {}, bones: [{ name: 'root' }, { name: 'arm', parent: 'root' }], slots: [], animations: { a: structuredClone(a) } };
    const before = (t: number) => world(doc, 'a', t).pos;
    const ts = [0, 0.1, 0.2, 0.3, 0.4, 1], ref = ts.map(before);
    shiftTime(doc.animations.a, 0.4, 0.3);
    // Up to the key on the playhead nothing changes, and the last key lands later with the same pose.
    ts.forEach((t, i) => expect(worst(before(t > 0.4 ? t + 0.3 : t), ref[i]), `t=${t}`).toBeLessThan(1e-4));
    // Taking the same time out again gives back the first motion everywhere.
    shiftTime(doc.animations.a, 0.4, -0.3);
    [0.05, 0.25, 0.5, 0.65, 0.85].forEach((t) => { doc.animations.b = a; expect(worst(world(doc, 'a', t).pos, world(doc, 'b', t).pos), `back t=${t}`).toBeLessThan(1e-4); });
  });
  it('moves later keys and deletes keys inside a cut, keeping events in step', () => {
    const a: any = {
      bones: { arm: { rotate: [{ value: 0 }, { time: 0.5, value: 90, curve: [0.6, 30, 0.8, 90] }, { time: 1, value: 0 }] } },
      events: [{ time: 0.2, name: 'step' }, { time: 0.5, name: 'hit' }],
    };
    expect(shiftTime(a, 0.4, 0.25)).toEqual({ moved: 3, removed: 0 });
    expect(a.bones.arm.rotate.map((k: any) => k.time ?? 0)).toEqual([0, 0.75, 1.25]);
    expect(a.events.map((k: any) => k.time)).toEqual([0.2, 0.75]);
    expect(a.bones.arm.rotate.map((k: any) => k.time ?? 0)).toEqual([0, 0.75, 1.25]);
    // The ease moved with its key (Spine stores curve x as absolute time).
    expect(a.bones.arm.rotate[1].curve[0]).toBeCloseTo(0.85, 3);
    expect(shiftTime(a, 0.1, -0.7)).toEqual({ moved: 1, removed: 3 });
    expect(a.bones.arm.rotate.map((k: any) => k.time ?? 0)).toEqual([0, 0.55]);
    expect(a.events).toBeUndefined();
  });
  it.skipIf(!file || !existsSync(file))('inserting then removing the same time gives the same motion (spineboy)', () => {
    const doc: SpineDoc = JSON.parse(readFileSync(file, 'utf8'));
    const orig: SpineDoc = structuredClone(doc);
    for (const name of ['walk', 'run', 'shoot', 'jump']) {
      const at = 0.3, d = 8 / 30, dur = animationDuration(orig.animations![name]);
      shiftTime(doc.animations![name], at, d);
      expect(animationDuration(doc.animations![name])).toBeCloseTo(dur + d, 4);
      // The start and the end pose are untouched (spans that cross the playhead stretch, as in other tools).
      for (const t of [0, dur]) {
        const t2 = t >= at ? t + d : t;
        const p = world(orig, name, t), q = world(doc, name, t2);
        expect(worst(p.pos, q.pos), `${name} t=${t}`).toBeLessThan(0.01);
        expect(q.order).toEqual(p.order); expect(q.att).toEqual(p.att);
      }
      shiftTime(doc.animations![name], at, -d);
      for (const f of [0.05, 0.13, 0.4, 0.66, 0.95]) {
        const t = dur * f;
        expect(worst(world(orig, name, t).pos, world(doc, name, t).pos), `${name} back t=${t}`).toBeLessThan(0.01);
      }
    }
  });
});
