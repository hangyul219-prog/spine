// Setup-mode compensation, like Spine's "Compensate: Bones / Images": while a bone is moved, rotated or scaled,
// its child bones and/or its attachments stay where they are on screen.

import { isMesh, isRegion, isWeighted, type SpineDoc } from '../model/doc';
import { readWeights, writeWeights } from '../model/mesh';
import { vertexCountOf, refreshPathLengths } from '../model/shapes';
import type { Skeleton } from '../pose/skeleton';

type M = { a: number; b: number; c: number; d: number; x: number; y: number };
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Remembers the world placement of what hangs off `bone`; the returned function puts it back after the bone changed. */
export function compensator(doc: SpineDoc, sk: Skeleton, bone: string, bones: boolean, images: boolean): ((sk: Skeleton) => void) | null {
  const b = sk.boneByName.get(bone);
  if (!b || (!bones && !images)) return null;
  const kids = bones ? b.children.map((c) => ({ name: c.data.name, m: { a: c.a, b: c.b, c: c.c, d: c.d, x: c.worldX, y: c.worldY } })) : [];
  const atts: { slot: string; a: any; world: any }[] = [];
  if (images) {
    const bi = b.index;
    for (const s of doc.slots ?? []) for (const skin of doc.skins ?? []) for (const a of Object.values(skin.attachments?.[s.name] ?? {}) as any[]) {
      if (isRegion(a) || a.type === 'point') {
        if (s.bone !== bone) continue;
        const r = ((a.rotation ?? 0) * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r), sx = a.scaleX ?? 1, sy = a.scaleY ?? 1;
        const l = { a: cs * sx, b: -sn * sy, c: sn * sx, d: cs * sy, x: a.x ?? 0, y: a.y ?? 0 };
        atts.push({ slot: s.name, a, world: mul({ a: b.a, b: b.b, c: b.c, d: b.d, x: b.worldX, y: b.worldY }, l) });
      } else if (Array.isArray(a.vertices) && (isMesh(a) || a.type === 'boundingbox' || a.type === 'clipping' || a.type === 'path')) {
        const n = vertexCountOf(a);
        if (isWeighted(a, n)) {
          const ws = readWeights(a, n);
          if (!ws.some((l) => l.some((q) => q.bone === bi))) continue;
          atts.push({ slot: s.name, a, world: ws.map((l) => l.map((q) => (q.bone === bi ? b.localToWorld(q.x, q.y) : null))) });
        } else if (s.bone === bone) {
          const w: number[] = [];
          for (let i = 0; i < n; i++) w.push(...b.localToWorld(a.vertices[i * 2], a.vertices[i * 2 + 1]));
          atts.push({ slot: s.name, a, world: w });
        }
      }
    }
  }
  return (now: Skeleton) => {
    const nb = now.boneByName.get(bone)!;
    for (const k of kids) {
      const c = now.boneByName.get(k.name);
      const d = doc.bones.find((x) => x.name === k.name);
      if (!c || !d) continue;
      c.a = k.m.a; c.b = k.m.b; c.c = k.m.c; c.d = k.m.d; c.worldX = k.m.x; c.worldY = k.m.y;
      c.updateAppliedTransform();
      const v: Record<string, [number, number]> = { x: [c.ax, 0], y: [c.ay, 0], rotation: [c.arotation, 0], scaleX: [c.ascaleX, 1], scaleY: [c.ascaleY, 1], shearX: [c.ashearX, 0], shearY: [c.ashearY, 0] };
      for (const [f, [val, def]] of Object.entries(v)) { const r = round(val); if (Math.abs(r - def) < 1e-6) delete d[f]; else d[f] = r; }
    }
    const bm = { a: nb.a, b: nb.b, c: nb.c, d: nb.d, x: nb.worldX, y: nb.worldY };
    for (const { a, world } of atts) {
      if (isRegion(a) || a.type === 'point') {
        const l = mul(inv(bm), world);
        a.x = round(l.x); a.y = round(l.y);
        a.rotation = round((Math.atan2(l.c, l.a) * 180) / Math.PI);
        for (const f of ['x', 'y', 'rotation'] as const) if (!a[f]) delete a[f];
        if (isRegion(a)) { a.scaleX = round(Math.hypot(l.a, l.c)); a.scaleY = round(Math.hypot(l.b, l.d) * Math.sign(l.a * l.d - l.b * l.c || 1)); if (a.scaleX === 1) delete a.scaleX; if (a.scaleY === 1) delete a.scaleY; }
      } else if (Array.isArray(world[0])) {
        const n = vertexCountOf(a), ws = readWeights(a, n);
        ws.forEach((l, i) => l.forEach((q, j) => { const p = world[i][j]; if (p) { const [x, y] = nb.worldToLocal(p[0], p[1]); q.x = x; q.y = y; } }));
        a.vertices = writeWeights(ws);
        refreshPathLengths(a);
      } else {
        for (let i = 0; i < world.length / 2; i++) { const [x, y] = nb.worldToLocal(world[i * 2], world[i * 2 + 1]); a.vertices[i * 2] = round(x); a.vertices[i * 2 + 1] = round(y); }
        refreshPathLengths(a);
      }
    }
  };
}

function mul(p: M, l: M): M {
  return { a: p.a * l.a + p.b * l.c, b: p.a * l.b + p.b * l.d, c: p.c * l.a + p.d * l.c, d: p.c * l.b + p.d * l.d, x: p.a * l.x + p.b * l.y + p.x, y: p.c * l.x + p.d * l.y + p.y };
}
function inv(m: M): M {
  const det = m.a * m.d - m.b * m.c || 1e-9;
  const a = m.d / det, b = -m.b / det, c = -m.c / det, d = m.a / det;
  return { a, b, c, d, x: -(a * m.x + b * m.y), y: -(c * m.x + d * m.y) };
}
