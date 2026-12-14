// World-space geometry of what a slot shows, shared by drawing and picking.

import { seqFrame, seqPath, type SequenceData } from '../model/sequence';
import { imagePath, isMesh, isRegion, parseColor } from '../model/doc';
import { REGION_TRIS, REGION_UVS, Skeleton, meshWorld, regionWorld, shapeWorld, type Slot } from '../pose/skeleton';

export interface Geo {
  slot: Slot;
  key: string;
  image: string;
  verts: Float32Array;
  uvs: ArrayLike<number>;
  tris: ArrayLike<number>;
  color: number[];
  /** Two-colour tint: the slot's dark colour, when it has one. */
  dark?: number[];
  blend: string;
  mesh: boolean;
  hull: number;
  edges?: number[];
  /** Set for bounding boxes, clipping and paths: outlines with vertices and no picture. */
  shape?: 'boundingbox' | 'clipping' | 'path';
}

/** World outline of a bounding box, clipping or path the slot shows. */
export function shapeGeometry(sk: Skeleton, slot: Slot): Geo | null {
  const a = sk.attachment(slot) as any;
  if (!a || !slot.attachmentName || (a.type !== 'boundingbox' && a.type !== 'clipping' && a.type !== 'path')) return null;
  const n = Number(a.vertexCount ?? 0);
  const def = a.type === 'clipping' ? [0.81, 0.23, 0.23, 1] : a.type === 'path' ? [1, 0.5, 0, 1] : [0.38, 0.94, 0, 1];
  return { slot, key: slot.attachmentName, image: '', verts: shapeWorld(sk, slot, a), uvs: [], tris: [], color: parseColor(a.color as string | undefined, def), blend: 'normal', mesh: true, hull: n, shape: a.type };
}

export function slotGeometry(sk: Skeleton, slot: Slot): Geo | null {
  const a = sk.attachment(slot);
  if (!a || !slot.attachmentName) return null;
  const key = slot.attachmentName;
  const ac = parseColor(a.color as string | undefined, [1, 1, 1, 1]);
  const color = slot.color.map((c, i) => c * ac[i]);
  const blend = (slot.data.blend as string) ?? 'normal';
  const seq = (a as any).sequence as SequenceData | undefined;
  const image = seq ? seqPath(imagePath(a, key), seq, seqFrame(seq, slot.sequenceIndex)) : imagePath(a, key);
  if (isRegion(a)) {
    return { slot, key, image, verts: regionWorld(slot.bone, a) as Float32Array, uvs: REGION_UVS, tris: REGION_TRIS, color, dark: slot.darkColor ?? undefined, blend, mesh: false, hull: 4 };
  }
  if (isMesh(a)) {
    return { slot, key, image, verts: meshWorld(sk, slot, a), uvs: a.uvs, tris: a.triangles, color, dark: slot.darkColor ?? undefined, blend, mesh: true, hull: a.hull ?? 0, edges: a.edges };
  }
  return null;
}

export function pointInTri(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): [number, number, number] | null {
  const v0x = cx - ax, v0y = cy - ay, v1x = bx - ax, v1y = by - ay, v2x = px - ax, v2y = py - ay;
  const d00 = v0x * v0x + v0y * v0y, d01 = v0x * v1x + v0y * v1y, d11 = v1x * v1x + v1y * v1y;
  const d20 = v2x * v0x + v2y * v0y, d21 = v2x * v1x + v2y * v1y;
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-12) return null;
  const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
  if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) return null;
  return [1 - v - w, w, v]; // weights for a, b, c
}

/** UV under a world point, or null when the point is outside the geometry. */
export function uvAt(g: Geo, x: number, y: number): [number, number] | null {
  const t = g.tris, v = g.verts, uv = g.uvs;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i], b = t[i + 1], c = t[i + 2];
    const w = pointInTri(x, y, v[a * 2], v[a * 2 + 1], v[b * 2], v[b * 2 + 1], v[c * 2], v[c * 2 + 1]);
    if (w) return [uv[a * 2] * w[0] + uv[b * 2] * w[1] + uv[c * 2] * w[2], uv[a * 2 + 1] * w[0] + uv[b * 2 + 1] * w[1] + uv[c * 2 + 1] * w[2]];
  }
  return null;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
