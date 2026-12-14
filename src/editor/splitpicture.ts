// Editor glue for cutting one whole-character picture into per-bone pieces (model/splitart.ts): reads the
// picture's pixels and where it sits, makes a picture and a slot for each piece, places each piece exactly
// over the original on its bone, and stacks the pieces far side to near side where the original slot was.

import { defaultSkin, uniqueName, type RegionAttachment } from '../model/doc';
import { slotTaken } from '../model/ops';
import { autoWeights, denseOutlineMesh, type BoneLike } from '../model/mesh';
import type { Piece } from '../model/splitart';
import { pieceOrder, sideOf, splitByBones, type Segment } from '../model/splitart';
import { regionWorld } from '../pose/skeleton';
import { entryFromCanvas } from './images';
import type { Editor } from './state';

const NOT_BODY = /target|(^|[-_])ik([-_]|$)|ctrl|control/i;
const EXTRA = /hair|tail|cape|cloak|skirt|scarf|ribbon|(^|[-_ ])ears?([-_ \d]|$)|wing|머리카락|꼬리|망토|치마|목도리|리본|날개/i;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function splitPicture(ed: Editor, slot: string, key: string, r: RegionAttachment, img: string, overlap: number, mesh = false): { pieces: number; error?: string; missing?: string[] } {
  const e = ed.images.get(img);
  if (!e) return { pieces: 0, error: '그림 파일이 없어서 나눌 수 없어요.' };
  const so = ed.sk.slotByName.get(slot);
  if (!so) return { pieces: 0, error: '슬롯을 찾을 수 없어요.' };
  // Bones with a length are the limbs and body; the root, IK targets and zero-length helpers cut nothing.
  const segs: Segment[] = ed.sk.bones.filter((b) => b.parent && (b.data.length ?? 0) > 0 && !NOT_BODY.test(b.data.name)).map((b) => {
    const len = b.data.length!;
    // A limb is the chain of same-side bones from where it leaves the body; the middle bones are the body.
    // Hair, a tail, a cape and the like hang off the body as their own chains too.
    let top = b;
    const sd = sideOf(b.data.name), extra = EXTRA.test(b.data.name);
    const same = (n: string) => extra ? EXTRA.test(n) : sideOf(n) === sd;
    while ((sd !== 1 || extra) && top.parent && top.parent.parent && same(top.parent.data.name)) top = top.parent;
    return { name: b.data.name, x0: b.worldX, y0: b.worldY, x1: b.worldX + b.a * len, y1: b.worldY + b.c * len, group: sd === 1 && !extra ? 'body' : top.data.name };
  });
  if (segs.length < 2) return { pieces: 0, error: '먼저 그림 위에 뼈를 두 개 이상 그려 주세요(편집 > 사람 뼈대 틀 넣기로 틀을 넣고 맞춰도 돼요).' };
  const wv = regionWorld(so.bone, r);
  const tl: [number, number] = [wv[2], wv[3]];
  const u: [number, number] = [(wv[4] - wv[2]) / e.w, (wv[5] - wv[3]) / e.w];
  const v: [number, number] = [(wv[0] - wv[2]) / e.h, (wv[1] - wv[3]) / e.h];
  const rgba = e.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, e.w, e.h).data;
  const back = pieceOrder(segs.map((g) => g.name), ed.doc.bones.map((b) => b.name));
  const pieces = splitByBones(rgba, e.w, e.h, segs, { origin: tl, u, v, overlap, order: back });
  if (pieces.length < 2) return { pieces: 0, error: '뼈가 그림과 겹치지 않아서 나눌 조각이 없어요. 뼈를 그림 위로 옮겨 주세요.' };
  const order = pieceOrder(pieces.map((p) => p.bone), ed.doc.bones.map((b) => b.name));
  const base = img.split('/').pop()!;

  ed.edit('그림을 뼈대로 나누기', () => {
    const doc = ed.doc, skin = defaultSkin(doc);
    const src = doc.slots!.find((s) => s.name === slot)!;
    let at = doc.slots!.indexOf(src) + 1;
    for (const bone of order) {
      const p = pieces.find((q) => q.bone === bone)!;
      const c = document.createElement('canvas'); c.width = p.w; c.height = p.h;
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.w, p.h), 0, 0);
      const name = uniqueName(`${base}-${bone}`, (n) => ed.images.has(n));
      ed.images.set(name, entryFromCanvas(name, c));
      const b = ed.sk.boneByName.get(bone)!;
      // Where the piece's centre and its pixel axes land, in the bone's own space.
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      const [lx, ly] = b.worldToLocal(tl[0] + u[0] * cx + v[0] * cy, tl[1] + u[1] * cx + v[1] * cy);
      const det = b.a * b.d - b.b * b.c || 1;
      const inv = (x: number, y: number) => [(b.d * x - b.b * y) / det, (-b.c * x + b.a * y) / det];
      const [ax, ay] = inv(u[0], u[1]), [bx, by] = inv(-v[0], -v[1]);
      const sx = Math.hypot(ax, ay), sy = Math.hypot(bx, by) * Math.sign(ax * by - ay * bx || 1);
      const region: any = { x: r3(lx), y: r3(ly), width: p.w, height: p.h };
      const rot = r3(Math.atan2(ay, ax) * 180 / Math.PI);
      if (rot) region.rotation = rot;
      if (Math.abs(sx - 1) > 1e-4) region.scaleX = r3(sx);
      if (Math.abs(sy - 1) > 1e-4) region.scaleY = r3(sy);
      if (r.color) region.color = r.color;
      const slotName = uniqueName(bone, (n) => slotTaken(doc, n));
      const ns: any = { name: slotName, bone, attachment: name };
      if (src.color) ns.color = src.color;
      if (src.blend) ns.blend = src.blend;
      doc.slots!.splice(at++, 0, ns);
      (skin.attachments![slotName] ??= {})[name] = mesh ? bendingMesh(ed, p, region, bone, segs) : region;
    }
    // The whole picture stays in its slot, switched off, for comparing or going back.
    delete src.attachment;
  });
  ed.emit('images');
  return { pieces: pieces.length, missing: segs.map((g) => g.name).filter((nm) => !pieces.some((p) => p.bone === nm)) };
}

/**
 * The piece as a mesh weighted to its own bone and to the bones it meets at its joints (its parent, and its
 * children in the same limb), so the overlap at an elbow or knee bends with both bones instead of folding.
 * A limb does not pull the body: the body piece only blends along its own chain.
 */
function bendingMesh(ed: Editor, p: Piece, region: RegionAttachment, bone: string, segs: Segment[]) {
  const sk = ed.sk, b = sk.boneByName.get(bone)!;
  const alpha = (x: number, y: number) => p.data[(y * p.w + x) * 4 + 3];
  const spacing = Math.max(8, Math.min(32, Math.min(p.w, p.h) / 3));
  const m = denseOutlineMesh(region, p.w, p.h, alpha, spacing);
  const group = segs.find((g) => g.name === bone)?.group;
  const names = [bone];
  const parent = b.parent;
  // Only joints inside one limb or along the body blend; a limb's root (shoulder, hip) stays on its own bone,
  // where blending into the body would pinch the limb when it swings.
  if (parent?.parent && segs.some((g) => g.name === parent.data.name && g.group === group)) names.push(parent.data.name);
  for (const g of segs) if (g.group === group && sk.boneByName.get(g.name)?.parent === b) names.push(g.name);
  const like = (n: string): BoneLike => { const o = sk.boneByName.get(n)!; return { index: o.index, a: o.a, b: o.b, c: o.c, d: o.d, worldX: o.worldX, worldY: o.worldY, length: o.data.length ?? 0 }; };
  const world = (i: number) => b.localToWorld(m.vertices[i * 2], m.vertices[i * 2 + 1]) as [number, number];
  if (names.length > 1) m.vertices = autoWeights(m, world, names.map(like), 1.5);
  return m;
}
