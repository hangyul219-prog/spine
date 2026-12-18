// Mirror a whole skeleton left to right, setup pose and every animation, with no negative bone scale.
//
// The true mirror of a bone's world frame W is M·W with M = diag(-1, 1). That frame has a reflection in
// it, which Spine can only store as a negative scale. So each bone stores a proper frame instead:
//   frame 'M' (top-level bones):  stored = M·W·M, the bone's own x axis is reversed
//   frame 'N' (all other bones):  stored = M·W·N with N = diag(1, -1), the bone's own y axis is reversed
// Bones keep pointing the right way (their x axis is mirrored), so lengths, IK and physics still work.
// Anything placed in a bone's local space (pictures, mesh vertices, offsets) gets the same reversal of
// that bone's frame: x negated in an 'M' frame, y negated in an 'N' frame. Region pictures get a negative
// scale on that axis, which flips the picture itself. Every Spine version reads that.

import type { AnimationData, Attachment, IkData, Key, SpineDoc } from './doc';

type Frame = 'M' | 'N';
const isNum = (v: unknown): v is number => typeof v === 'number';
const neg = (o: Record<string, unknown>, f: string) => { if (isNum(o[f]) && o[f] !== 0) o[f] = -(o[f] as number); };
const wrap = (a: number) => { let r = ((a + 180) % 360 + 360) % 360 - 180; if (r === -180) r = 180; return Math.abs(r) < 1e-9 ? 0 : r; };

/** Negate the value handles of channel `c` in a 4.x absolute bezier curve. */
function negCurve(k: Key, c: number) {
  const cv = k.curve;
  if (!Array.isArray(cv) || cv.length < c * 4 + 4) return;
  cv[c * 4 + 1] = -cv[c * 4 + 1]; cv[c * 4 + 3] = -cv[c * 4 + 3];
}

function negKeys(keys: Key[] | undefined, field: string, channel = 0) {
  for (const k of keys ?? []) { neg(k, field); negCurve(k, channel); }
}

export interface MirrorResult { notes: string[] }

/** Mirror the document in place, left to right about x = 0. */
export function mirrorSkeleton(doc: SpineDoc): MirrorResult {
  const notes: string[] = [];
  const index = new Map(doc.bones.map((b, i) => [b.name, i]));
  const frame: Frame[] = doc.bones.map((b) => (b.parent ? 'N' : 'M'));
  const frameOf = (name: string): Frame => frame[index.get(name) ?? 0] ?? 'N';
  const parentFrame = (i: number): Frame => { const p = doc.bones[i].parent; return p ? frameOf(p) : 'M'; };
  const inheritsRotation = (i: number) => { const h = doc.bones[i].inherit ?? 'normal'; return h !== 'onlyTranslation' && h !== 'noRotationOrReflection'; };
  /** True when the bone's stored rotation becomes 180 - θ rather than -θ. */
  const turned = (i: number) => (inheritsRotation(i) ? parentFrame(i) : 'M') !== frame[i];
  const bySlot = new Map((doc.slots ?? []).map((s) => [s.name, s.bone]));

  // Bones: translation by the parent's frame, rotation and shear by both.
  doc.bones.forEach((b, i) => {
    if (parentFrame(i) === 'M') neg(b, 'x'); else neg(b, 'y');
    const r = isNum(b.rotation) ? b.rotation : 0;
    const nr = wrap(turned(i) ? 180 - r : -r);
    if (nr !== 0 || b.rotation !== undefined) b.rotation = nr;
    neg(b, 'shearX'); neg(b, 'shearY');
  });

  // Local points in a bone's frame.
  const flipXY = (f: Frame, v: number[], at: number) => { if (f === 'M') v[at] = -v[at]; else v[at + 1] = -v[at + 1]; };

  /** For each x,y pair of an attachment's vertices (or deform deltas), the frame it lives in. */
  const vertexFrames = (a: { vertices?: number[]; vertexCount?: number; uvs?: number[] }, slotBone: string): Frame[] => {
    const v = a.vertices ?? [];
    const count = a.vertexCount ?? (a.uvs ? a.uvs.length / 2 : v.length / 2);
    if (v.length === count * 2) return new Array(count).fill(frameOf(slotBone));
    const out: Frame[] = [];
    for (let i = 0; i < v.length;) {
      const n = v[i++];
      for (let j = 0; j < n; j++, i += 4) out.push(frame[v[i]] ?? 'N');
    }
    return out;
  };

  const mirrorAttachment = (a: Attachment, slotBone: string) => {
    const t = (a as { type?: string }).type ?? 'region';
    const f = frameOf(slotBone);
    const o = a as Record<string, unknown>;
    if (t === 'region') {
      if (f === 'M') { neg(o, 'x'); o.scaleX = -(isNum(o.scaleX) ? o.scaleX : 1); } else { neg(o, 'y'); o.scaleY = -(isNum(o.scaleY) ? o.scaleY : 1); }
      neg(o, 'rotation');
    } else if (t === 'point') {
      if (f === 'M') neg(o, 'x'); else neg(o, 'y');
      const r = isNum(o.rotation) ? o.rotation : 0;
      o.rotation = wrap(f === 'M' ? 180 - r : -r);
    } else if (t === 'mesh' || t === 'boundingbox' || t === 'clipping' || t === 'path') {
      const v = o.vertices as number[] | undefined;
      if (!Array.isArray(v)) return; // linked mesh: takes its parent's vertices
      const frames = vertexFrames(o as never, slotBone);
      if (v.length === frames.length * 2) frames.forEach((fr, i) => flipXY(fr, v, i * 2));
      else for (let i = 0, e = 0; i < v.length;) { const n = v[i++]; for (let j = 0; j < n; j++, i += 4, e++) flipXY(frames[e], v, i + 1); }
    }
  };

  const attachmentAt = (skin: string, slot: string, name: string) =>
    (doc.skins ?? []).find((s) => s.name === skin)?.attachments?.[slot]?.[name];

  // Deform keys must read the attachments before their vertices change.
  const deformFrames = new Map<string, Frame[]>();
  for (const anim of Object.values(doc.animations ?? {}))
    for (const [skin, slots] of Object.entries(anim.attachments ?? {}))
      for (const [slot, atts] of Object.entries(slots))
        for (const name of Object.keys(atts)) {
          const id = `${skin}\u0000${slot}\u0000${name}`;
          if (deformFrames.has(id)) continue;
          const a = attachmentAt(skin, slot, name) as Record<string, unknown> | undefined;
          const src = a && !Array.isArray(a.vertices) && typeof a.parent === 'string' ? attachmentAt(String(a.skin ?? 'default'), slot, a.parent) as Record<string, unknown> : a;
          if (src && Array.isArray(src.vertices)) deformFrames.set(id, vertexFrames(src as never, bySlot.get(slot) ?? 'root'));
        }

  for (const skin of doc.skins ?? [])
    for (const [slot, atts] of Object.entries(skin.attachments ?? {}))
      for (const a of Object.values(atts)) mirrorAttachment(a, bySlot.get(slot) ?? 'root');

  // Constraints.
  for (const ik of (doc.ik ?? []) as IkData[]) ik.bendPositive = !(ik.bendPositive ?? true);
  for (const tc of doc.transform ?? []) {
    const bones = (tc.bones as string[] | undefined) ?? [], target = String(tc.target ?? '');
    const ft = frameOf(target);
    if (tc.local) notes.push(`'${tc.name}' 변환 제약은 로컬 방식이라 뒤집은 뒤 확인이 필요해요.`);
    const mixed = bones.some((b) => frameOf(b) !== ft);
    const r = isNum(tc.rotation) ? tc.rotation : 0;
    const nr = wrap(mixed ? 180 - r : -r);
    if (nr !== 0 || tc.rotation !== undefined) tc.rotation = nr;
    if (ft === 'M') neg(tc, 'x'); else neg(tc, 'y');
    neg(tc, 'shearY');
  }
  for (const pc of doc.path ?? []) neg(pc, 'rotation');
  for (const ph of doc.physics ?? []) neg(ph as Record<string, unknown>, 'wind');

  // Animations.
  for (const anim of Object.values(doc.animations ?? {}) as AnimationData[]) {
    for (const [bone, tl] of Object.entries(anim.bones ?? {})) {
      const i = index.get(bone);
      if (i === undefined) continue;
      const pf = parentFrame(i);
      negKeys(tl.rotate, 'value');
      if (pf === 'M') { negKeys(tl.translate, 'x', 0); negKeys(tl.translatex, 'value'); }
      else { negKeys(tl.translate, 'y', 1); negKeys(tl.translatey, 'value'); }
      negKeys(tl.shear, 'x', 0); negKeys(tl.shear, 'y', 1);
      negKeys(tl.shearx, 'value'); negKeys(tl.sheary, 'value');
    }
    for (const keys of Object.values(anim.ik ?? {}))
      for (const k of keys) k.bendPositive = !((k.bendPositive as boolean | undefined) ?? true);
    for (const tls of Object.values(anim.physics ?? {})) negKeys(tls.wind, 'value');
    for (const [skin, slots] of Object.entries(anim.attachments ?? {}))
      for (const [slot, atts] of Object.entries(slots))
        for (const [name, tls] of Object.entries(atts)) {
          const frames = deformFrames.get(`${skin}\u0000${slot}\u0000${name}`);
          if (!frames) continue;
          for (const k of tls.deform ?? []) {
            const v = k.vertices as number[] | undefined;
            if (!Array.isArray(v)) continue;
            const off = isNum(k.offset) ? k.offset : 0;
            for (let j = 0; j < v.length; j++) {
              const at = off + j, fr = frames[at >> 1];
              if ((fr === 'M') === (at % 2 === 0)) v[j] = -v[j];
            }
          }
        }
  }

  // Bounds.
  const s = doc.skeleton;
  if (isNum(s.x) && isNum(s.width)) s.x = -(s.x + s.width);
  return { notes };
}
