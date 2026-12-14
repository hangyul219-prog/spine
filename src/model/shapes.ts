// Shapes and constraints made in the editor: bounding boxes, clipping, points, paths,
// transform constraints and path constraints. Each shape gets its own slot on the same bone,
// the way rigs made in Spine keep hit boxes and clip masks apart from the art.

import { defaultSkin, findSkin, isMesh, isRegion, isWeighted, uniqueName, type MeshAttachment, type RegionAttachment, type SpineDoc } from './doc';
import { constraintTaken, insertSlot, slotTaken } from './ops';

export type ShapeKind = 'boundingbox' | 'clipping' | 'point' | 'path';

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Vertex count of an attachment with vertices: meshes count uv pairs, the rest store vertexCount. */
export function vertexCountOf(a: any): number {
  if (isMesh(a)) return a.uvs.length / 2;
  return Number(a?.vertexCount ?? 0);
}

/** Corners of a region in its bone's space, counter-clockwise from bottom left. */
export function regionCorners(r: RegionAttachment): number[] {
  const sx = r.scaleX ?? 1, sy = r.scaleY ?? 1, w = r.width * sx / 2, h = r.height * sy / 2;
  const rad = ((r.rotation ?? 0) * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
  const x = r.x ?? 0, y = r.y ?? 0, out: number[] = [];
  for (const [px, py] of [[-w, -h], [w, -h], [w, h], [-w, h]]) out.push(x + px * c - py * s, y + px * s + py * c);
  return out;
}

/** Outline of what a slot shows, in its bone's space: a region's corners or an unweighted mesh's hull. */
export function shownOutline(a: any): number[] | null {
  if (!a) return null;
  if (isRegion(a)) return regionCorners(a);
  if (isMesh(a) && !isWeighted(a)) return (a as MeshAttachment).vertices.slice(0, (a.hull || a.uvs.length / 2) * 2);
  return null;
}

function bounds(v: number[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < v.length; i += 2) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); }
  return [x0, y0, x1, y1];
}

/** Arc lengths of each bezier of a path, in its own (setup) space, as Spine stores them. */
export function pathLengths(v: number[], closed: boolean): number[] {
  const n = v.length / 2, curves = closed ? n / 3 : n / 3 - 1, out: number[] = [];
  let total = 0;
  for (let i = 0; i < curves; i++) {
    // Curve i runs from point i (vertex 3i+1) through its out handle, the next point's in handle, to the next point.
    const at = (k: number) => [v[((k + n) % n) * 2], v[((k + n) % n) * 2 + 1]];
    const [x1, y1] = at(3 * i + 1), [cx1, cy1] = at(3 * i + 2), [cx2, cy2] = at(3 * i + 3), [x2, y2] = at(3 * i + 4);
    let px = x1, py = y1;
    for (let s = 1; s <= 32; s++) {
      const t = s / 32, u = 1 - t;
      const x = u * u * u * x1 + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * x2;
      const y = u * u * u * y1 + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * y2;
      total += Math.hypot(x - px, y - py); px = x; py = y;
    }
    out.push(r2(total));
  }
  return out;
}

/** Recomputes a path's stored lengths after its vertices change (unweighted only). */
export function refreshPathLengths(a: any) {
  if (a?.type !== 'path' || isWeighted(a, a.vertexCount)) return;
  a.lengths = pathLengths(a.vertices, !!a.closed);
}

/**
 * Adds a shape in a new slot on the same bone as `slot`, sized from what `slot` shows (or 100×100).
 * Clipping goes just below the slot in draw order and ends at it; the others go just above it.
 * Returns the new slot and attachment names.
 */
export function addShape(doc: SpineDoc, slot: string, kind: ShapeKind, skinName: string | null = null, outlineIn?: number[] | null): { slot: string; key: string } {
  const slots = doc.slots ?? (doc.slots = []);
  const si = slots.findIndex((s) => s.name === slot);
  const sd = slots[si];
  if (!sd) throw new Error('no slot ' + slot);
  const skin = (skinName && findSkin(doc, skinName)) || defaultSkin(doc);
  const shownKey = sd.attachment;
  const shown = shownKey ? (findSkin(doc, skinName ?? 'default')?.attachments?.[slot]?.[shownKey] ?? defaultSkin(doc).attachments?.[slot]?.[shownKey]) : undefined;
  const outline = outlineIn?.length ? outlineIn : shownOutline(shown);
  const [x0, y0, x1, y1] = outline ? bounds(outline) : [-50, -50, 50, 50];
  const label = { boundingbox: '충돌', clipping: '클리핑', point: '점', path: '경로' }[kind];
  const name = uniqueName(`${slot}-${label}`, (n) => slotTaken(doc, n));
  const key = name;
  let att: any;
  if (kind === 'boundingbox' || kind === 'clipping') {
    // A clip follows the art's outline when it has one, so it masks exactly the shape you see.
    const v = outline && outline.length >= 6 ? outline.map(r2) : [x0, y0, x1, y0, x1, y1, x0, y1].map(r2);
    att = { type: kind, vertexCount: v.length / 2, vertices: v };
    if (kind === 'clipping') { att.end = slot; att.color = 'ce3a3aff'; } else att.color = '60f000ff';
  } else if (kind === 'point') {
    att = { type: 'point', x: r2((x0 + x1) / 2), y: r2((y0 + y1) / 2), rotation: 0, color: 'f1f100ff' };
  } else {
    // An open path with two curves along the art's long side: [in, point, out] per point.
    // Tall art (hair, a tail hanging down) gets a path from top to bottom.
    const v: number[] = [];
    if (y1 - y0 > x1 - x0) {
      const cx = (x0 + x1) / 2, hgt = y1 - y0, k = hgt / 6;
      [y1, (y0 + y1) / 2, y0].forEach((py, i) => { const dx = i === 1 ? (x1 - x0) / 4 : 0; v.push(cx + dx, py + k, cx + dx, py, cx + dx, py - k); });
    } else {
      const cy = (y0 + y1) / 2, w = x1 - x0 || 100, k = w / 6;
      [x0, (x0 + x1) / 2, x1].forEach((px, i) => { const dy = i === 1 ? (y1 - y0) / 4 : 0; v.push(px - k, cy + dy, px, cy + dy, px + k, cy + dy); });
    }
    att = { type: 'path', vertexCount: v.length / 2, vertices: v.map(r2), closed: false, constantSpeed: true, color: 'ff7f00ff' };
    att.lengths = pathLengths(att.vertices, false);
  }
  ((skin.attachments ??= {})[name] ??= {})[key] = att;
  insertSlot(doc, kind === 'clipping' ? si : si + 1, { name, bone: sd.bone, attachment: key }, slot, kind !== 'clipping');
  return { slot: name, key };
}

/** A transform constraint making `bones` follow `target`, keeping where they are now (offsets from the current pose). */
export function addTransform(doc: SpineDoc, bones: string[], target: string, offsets?: { rotation: number; x: number; y: number }): string {
  const name = uniqueName(bones[bones.length - 1] + '-변환', (n) => constraintTaken(doc, n));
  const order = (doc.ik?.length ?? 0) + (doc.transform?.length ?? 0) + (doc.path?.length ?? 0) + (doc.physics?.length ?? 0);
  const c: Record<string, unknown> = { name, order, bones, target, mixRotate: 1, mixX: 1, mixY: 1, mixScaleX: 0, mixScaleY: 0, mixShearY: 0 };
  if (offsets) { if (offsets.rotation) c.rotation = r2(offsets.rotation); if (offsets.x) c.x = r2(offsets.x); if (offsets.y) c.y = r2(offsets.y); }
  (doc.transform ??= []).push(c);
  return name;
}

/** A path constraint laying `bones` along the path in `targetSlot`. */
export function addPathConstraint(doc: SpineDoc, bones: string[], targetSlot: string): string {
  const name = uniqueName(targetSlot + '-따라가기', (n) => constraintTaken(doc, n));
  const order = (doc.ik?.length ?? 0) + (doc.transform?.length ?? 0) + (doc.path?.length ?? 0) + (doc.physics?.length ?? 0);
  (doc.path ??= []).push({ name, order, bones, target: targetSlot, positionMode: 'percent', spacingMode: 'length', rotateMode: 'tangent', position: 0, spacing: 0, mixRotate: 1, mixX: 1, mixY: 1 });
  return name;
}

/** Slots that show a path attachment in some skin. */
export function pathSlots(doc: SpineDoc): string[] {
  const out = new Set<string>();
  for (const sk of doc.skins ?? []) for (const [slot, atts] of Object.entries(sk.attachments ?? {})) if (Object.values(atts).some((a: any) => a?.type === 'path')) out.add(slot);
  return [...out];
}
