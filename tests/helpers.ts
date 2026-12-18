import { expect } from 'vitest';
import type { SpineDoc } from '../src/model/doc';
import { Skeleton, applyAnimation, animationDuration } from '../src/pose/skeleton';

function pose(doc: SpineDoc, anim: string, t: number) {
  const sk = new Skeleton(doc);
  sk.setToSetup();
  applyAnimation(sk, doc.animations![anim], t);
  sk.updateWorld();
  return {
    bones: sk.bones.map((b) => [b.worldX, b.worldY, b.a, b.b, b.c, b.d]).flat(),
    att: sk.slots.map((s) => s.attachmentName ?? null),
    color: sk.slots.map((s) => [...s.color]).flat(),
    order: sk.drawOrder.map((s) => s.data.name),
  };
}

/** Checks two documents pose alike: bones, attachments, colours and draw order across every animation. */
export function expectSameDoc(a: SpineDoc, b: SpineDoc, tol = 1, label = '') {
  expect(b.bones.map((x) => x.name), `${label} bones`).toEqual(a.bones.map((x) => x.name));
  expect((b.slots ?? []).map((x) => x.name), `${label} slots`).toEqual((a.slots ?? []).map((x) => x.name));
  expect(Object.keys(b.animations ?? {}).sort(), `${label} animations`).toEqual(Object.keys(a.animations ?? {}).sort());
  for (const anim of Object.keys(a.animations ?? {})) {
    const dur = animationDuration(a.animations![anim]);
    for (const f of [0, 0.129, 0.377, 0.513, 0.707, 0.931, 0.999]) {
      const t = dur * f, p = pose(a, anim, t), q = pose(b, anim, t);
      let worst = 0, at = -1;
      // Positions in pixels; the 2x2 matrix as a share of its size, scaled so 0.01 counts like a pixel.
      p.bones.forEach((v, i) => { const d = i % 6 < 2 ? Math.abs(v - q.bones[i]) : (Math.abs(v - q.bones[i]) / Math.max(1, Math.abs(v))) * 100; if (d > worst) { worst = d; at = i; } });
      expect(worst, `${label} ${anim} t=${t.toFixed(3)} bone ${a.bones[Math.floor(at / 6)]?.name}`).toBeLessThan(tol);
      expect(q.att, `${label} ${anim} t=${t} attachments`).toEqual(p.att);
      p.color.forEach((v, i) => expect(Math.abs(v - q.color[i]), `${label} ${anim} color`).toBeLessThan(0.02));
      expect(q.order, `${label} ${anim} draw order`).toEqual(p.order);
    }
  }
}

