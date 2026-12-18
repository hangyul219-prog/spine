// Scale a whole skeleton by one factor, like Spine's "scale" on import: every length in skeleton units (bone
// positions and lengths, pictures, mesh vertices, offsets, translate and deform keys, physics limit)
// is multiplied by k, and so is the reference scale physics measures gravity and wind by. Rotations, scales, mixes and times stay. Pictures keep their pixels; draw them smaller
// with the same k (or resize the images by k) so they keep their density.

import type { Attachment, Key, SpineDoc } from './doc';

const isNum = (v: unknown): v is number => typeof v === 'number';
const mul = (o: Record<string, unknown>, k: number, ...fields: string[]) => { for (const f of fields) if (isNum(o[f])) o[f] = (o[f] as number) * k; };

/** Scale the value handles of every channel of a 4.x bezier curve. */
function mulCurve(key: Key, k: number, channels: number[]) {
  const cv = key.curve;
  if (!Array.isArray(cv)) return;
  for (const c of channels) if (cv.length >= c * 4 + 4) { cv[c * 4 + 1] *= k; cv[c * 4 + 3] *= k; }
}
function mulKeys(keys: Key[] | undefined, k: number, fields: string[]) {
  for (const key of keys ?? []) { mul(key, k, ...fields); mulCurve(key, k, fields.map((_, i) => i)); }
}

function scaleVertices(v: number[], k: number, weighted: boolean) {
  if (!weighted) { for (let i = 0; i < v.length; i++) v[i] *= k; return; }
  for (let i = 0; i < v.length;) { const n = v[i++]; for (let j = 0; j < n; j++, i += 4) { v[i + 1] *= k; v[i + 2] *= k; } }
}
const isWeighted = (a: { vertices?: number[]; vertexCount?: number; uvs?: number[] }) => {
  const n = a.vertexCount ?? (a.uvs ? a.uvs.length / 2 : (a.vertices?.length ?? 0) / 2);
  return (a.vertices?.length ?? 0) !== n * 2;
};

function scaleAttachment(a: Attachment, k: number) {
  const o = a as Record<string, unknown>, t = (o.type as string | undefined) ?? 'region';
  if (t === 'region') mul(o, k, 'x', 'y', 'width', 'height');
  else if (t === 'point') mul(o, k, 'x', 'y');
  else if (t === 'mesh' || t === 'linkedmesh' || t === 'boundingbox' || t === 'clipping' || t === 'path') {
    mul(o, k, 'width', 'height');
    if (Array.isArray(o.vertices)) scaleVertices(o.vertices as number[], k, isWeighted(o as never));
    if (Array.isArray(o.lengths)) o.lengths = (o.lengths as number[]).map((l) => l * k);
  }
}

/** Scale the document in place by k (k > 0). */
export function scaleSkeleton(doc: SpineDoc, k: number): void {
  if (!(k > 0) || k === 1) return;
  for (const b of doc.bones) mul(b as never, k, 'x', 'y', 'length');
  for (const skin of doc.skins ?? []) for (const atts of Object.values(skin.attachments ?? {})) for (const a of Object.values(atts)) scaleAttachment(a, k);
  for (const ik of doc.ik ?? []) mul(ik as never, k, 'softness');
  for (const tc of doc.transform ?? []) mul(tc as never, k, 'x', 'y');
  for (const pc of doc.path ?? []) {
    const o = pc as Record<string, unknown>;
    if (o.positionMode === 'fixed') mul(o, k, 'position');
    if ((o.spacingMode ?? 'length') === 'length' || o.spacingMode === 'fixed') mul(o, k, 'spacing');
  }
  // Physics reads gravity and wind per reference unit (skeleton referenceScale), as Spine's import scale does.
  for (const ph of doc.physics ?? []) mul(ph as never, k, 'limit');
  const s = doc.skeleton as Record<string, unknown>;
  mul(s, k, 'x', 'y', 'width', 'height');
  s.referenceScale = (isNum(s.referenceScale) ? s.referenceScale : 100) * k;

  // Which weighted/unweighted shape each deform key belongs to, read from the attachments.
  const att = (skin: string, slot: string, name: string) => (doc.skins ?? []).find((x) => x.name === skin)?.attachments?.[slot]?.[name] as Record<string, unknown> | undefined;
  const pathModes = new Map((doc.path ?? []).map((p) => [p.name, p as Record<string, unknown>]));
  for (const anim of Object.values(doc.animations ?? {})) {
    for (const tl of Object.values(anim.bones ?? {})) {
      mulKeys(tl.translate, k, ['x', 'y']); mulKeys(tl.translatex, k, ['value']); mulKeys(tl.translatey, k, ['value']);
    }
    for (const keys of Object.values(anim.ik ?? {})) for (const key of keys) { mul(key, k, 'softness'); mulCurve(key, k, [1]); }
    for (const [name, tls] of Object.entries(anim.path ?? {})) {
      const p = pathModes.get(name);
      if (p?.positionMode === 'fixed') mulKeys((tls as Record<string, Key[]>).position, k, ['value']);
      if ((p?.spacingMode ?? 'length') === 'length' || p?.spacingMode === 'fixed') mulKeys((tls as Record<string, Key[]>).spacing, k, ['value']);
    }
    for (const [skin, slots] of Object.entries(anim.attachments ?? {}))
      for (const [slot, atts] of Object.entries(slots))
        for (const [name, tls] of Object.entries(atts)) {
          if (!att(skin, slot, name)) continue;
          for (const key of tls.deform ?? []) if (Array.isArray(key.vertices)) key.vertices = (key.vertices as number[]).map((x) => x * k);
        }
  }
}
