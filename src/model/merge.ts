// Spine's "Import Data" into an existing skeleton, for animations: copies another file's animations onto the
// open character, keeping only the parts that have something to move here (bones, slots, constraints and
// meshes with the same names), and adds the events they fire. Useful for reusing a walk from another file of
// the same rig.

import { getAttachment, isMesh, uniqueName, type AnimationData, type SpineDoc } from './doc';

export interface MergeResult { added: { from: string; to: string }[]; skipped: string[] }

/** Copies every animation of `src` into `dst`. Returns what was added (renamed on a clash) and what had no target. */
export function mergeAnimations(dst: SpineDoc, src: SpineDoc): MergeResult {
  const bones = new Set(dst.bones.map((b) => b.name));
  const slots = new Set((dst.slots ?? []).map((s) => s.name));
  const named = (list?: { name?: unknown }[]) => new Set((list ?? []).map((c) => String(c.name)));
  const ik = named(dst.ik), tf = named(dst.transform), path = named(dst.path), phys = named(dst.physics), slider = named(dst.slider);
  const skipped = new Set<string>();
  const added: MergeResult['added'] = [];

  const keep = <T>(rec: Record<string, T> | undefined, ok: (n: string) => boolean, what: string) => {
    if (!rec) return undefined;
    const out: Record<string, T> = {};
    for (const [n, v] of Object.entries(rec)) { if (ok(n)) out[n] = v; else skipped.add(`${what} ${n}`); }
    return Object.keys(out).length ? out : undefined;
  };

  for (const [name, a] of Object.entries(src.animations ?? {})) {
    const b = structuredClone(a) as AnimationData;
    const out: AnimationData = {};
    const set = (k: string, v: unknown) => { if (v !== undefined) (out as any)[k] = v; };
    set('bones', keep(b.bones, (n) => bones.has(n), '뼈'));
    set('slots', keep(b.slots, (n) => slots.has(n), '슬롯'));
    set('ik', keep(b.ik, (n) => ik.has(n), 'IK'));
    set('transform', keep(b.transform, (n) => tf.has(n), '변환 제약'));
    set('path', keep(b.path, (n) => path.has(n), '경로 제약'));
    set('physics', keep(b.physics, (n) => n === '' || phys.has(n), '물리'));
    set('slider', keep(b.slider, (n) => slider.has(n), '슬라이더'));
    // Mesh keys only where the same mesh (same point count) is here.
    if (b.attachments) {
      const atts: NonNullable<AnimationData['attachments']> = {};
      for (const [skin, bySlot] of Object.entries(b.attachments)) for (const [slot, byAtt] of Object.entries(bySlot)) for (const [att, tls] of Object.entries(byAtt)) {
        const here = getAttachment(dst, skin, slot, att), there = getAttachment(src, skin, slot, att);
        const count = (m: unknown) => (isMesh(m as any) ? ((m as any).uvs?.length ?? 0) : -1);
        if (!here || (tls.deform && count(here) !== count(there))) { skipped.add(`메시 ${slot}/${att}`); continue; }
        ((atts[skin] ??= {})[slot] ??= {})[att] = tls;
      }
      if (Object.keys(atts).length) out.attachments = atts;
    }
    if (b.drawOrder?.length) {
      if (b.drawOrder.every((k) => ((k as any).offsets ?? []).every((o: { slot: string }) => slots.has(o.slot)))) out.drawOrder = b.drawOrder;
      else skipped.add('그리는 순서');
    }
    if (b.events?.length) {
      out.events = b.events;
      for (const k of b.events as { name: string }[]) if (!dst.events?.[k.name] && src.events?.[k.name]) (dst.events ??= {})[k.name] = structuredClone(src.events[k.name]);
    }
    const to = uniqueName(name, (n) => !!dst.animations?.[n]);
    (dst.animations ??= {})[to] = out;
    added.push({ from: name, to });
  }
  return { added, skipped: [...skipped] };
}
