// Editor glue for mesh vertex editing and the weight tools: finds the mesh being edited in the document, gives the
// model functions the setup-pose world positions they need, and keeps undo and deform keys right.

import { isWeighted, type MeshAttachment } from '../model/doc';
import { readWeights, writeWeights } from '../model/mesh';
import { addMeshVertex, deformSizes, deleteMeshVertices, fillMesh, remapDeforms, retriangulate, type MeshCtx } from '../model/meshedit';
import { copyWeights, featherVertex, neighbours, pasteWeights, pruneWeights, setBoneWeight, smoothWeights, swapBones, type Inf, type Local } from '../model/weights';
import { meshWorld } from '../pose/skeleton';
import type { Editor } from './state';

export interface MeshRef { skin: string; slot: string; key: string; mesh: MeshAttachment }

/** The mesh selected in the tree (an attachment, or a slot showing a mesh), found in the document. */
export function selectedMesh(ed: Editor): MeshRef | null {
  const s = ed.sel;
  const slot = s?.kind === 'attachment' ? s.slot : s?.kind === 'slot' ? s.name : null;
  if (!slot) return null;
  const live = ed.sk.slotByName.get(slot);
  const obj = live ? ed.sk.attachment(live) : null;
  const key = s?.kind === 'attachment' ? s.name : null;
  for (const skin of ed.doc.skins ?? []) for (const [k, a] of Object.entries(skin.attachments?.[slot] ?? {})) {
    if ((a as any).type !== 'mesh') continue;
    if (a === obj || (key && k === key && !obj)) return { skin: skin.name, slot, key: k, mesh: a as MeshAttachment };
  }
  return null;
}

function ctxFor(ed: Editor, ref: MeshRef): MeshCtx {
  const sk = ed.sk;
  sk.setToSetup(); sk.updateWorld();
  const slot = sk.slotByName.get(ref.slot)!;
  return { world: Array.from(meshWorld(sk, slot, ref.mesh, null)), bones: sk.bones, slotBone: slot.bone };
}

const localFn = (ed: Editor, world: number[]): Local => (bone, v) => ed.sk.bones[bone].worldToLocal(world[v * 2], world[v * 2 + 1]);

/** Changes the vertices in setup space and fixes deform keys; `op` returns the old index of each new vertex. */
function vertexEdit(ed: Editor, label: string, op: (ref: MeshRef, ctx: MeshCtx) => number[] | null): boolean {
  const ref = selectedMesh(ed);
  if (!ref) return false;
  let ok = false;
  ed.edit(label, () => {
    const ctx = ctxFor(ed, ref);
    const before = deformSizes(ref.mesh);
    const from = op(ref, ctx);
    if (!from) return;
    remapDeforms(ed.doc, ref.skin, ref.slot, ref.key, before, deformSizes(ref.mesh), from);
    ok = true;
  });
  ed.pose();
  return ok;
}

export function addVertexAt(ed: Editor, wx: number, wy: number): number {
  if (ed.mode !== 'setup') return -1;
  let at = -1;
  vertexEdit(ed, '메시 점 추가', (ref, ctx) => { const r = addMeshVertex(ref.mesh, ctx, wx, wy); if (!r) return null; at = r.index; return r.from; });
  return at;
}

export function deleteVertices(ed: Editor, sel: Set<number>): boolean {
  if (ed.mode !== 'setup' || !sel.size) return false;
  return vertexEdit(ed, '메시 점 삭제', (ref, ctx) => deleteMeshVertices(ref.mesh, ctx, sel));
}

export function fillVertices(ed: Editor, spacing: number): number {
  let added = 0;
  vertexEdit(ed, '메시 채우기', (ref, ctx) => {
    const n = ref.mesh.uvs.length / 2;
    const idx = fillMesh(ref.mesh, ctx, spacing);
    added = idx.length;
    // fillMesh only appends inner vertices, so old vertices keep their index.
    return Array.from({ length: n + added }, (_, i) => (i < n ? i : -1));
  });
  return added;
}

export function retriangulateSelected(ed: Editor): boolean {
  return vertexEdit(ed, '삼각형 다시 나누기', (ref, ctx) => { retriangulate(ref.mesh, ctx); return Array.from({ length: ref.mesh.uvs.length / 2 }, (_, i) => i); });
}

/** Runs a weight tool on the selected mesh. Vertex count does not change, so deform keys only need their sizes fixed. */
export function weightEdit(ed: Editor, label: string, fn: (ws: Inf[][], local: Local, m: MeshAttachment) => Inf[][] | void): boolean {
  const ref = selectedMesh(ed);
  if (!ref || !isWeighted(ref.mesh)) return false;
  ed.edit(label, () => {
    const ctx = ctxFor(ed, ref), m = ref.mesh, n = m.uvs.length / 2;
    const before = deformSizes(m);
    let ws = readWeights(m, n);
    const out = fn(ws, localFn(ed, ctx.world), m);
    if (out) ws = out;
    m.vertices = writeWeights(ws);
    remapDeforms(ed.doc, ref.skin, ref.slot, ref.key, before, deformSizes(m), Array.from({ length: n }, (_, i) => i));
  });
  ed.pose();
  return true;
}

let clipboard: Map<number, number> | null = null;
export const weightTools = {
  smooth: (ed: Editor, sel: Set<number>, strength: number) => weightEdit(ed, '가중치 부드럽게', (ws, local, m) => smoothWeights(ws, m.triangles, sel.size ? sel : null, strength, local, 2)),
  prune: (ed: Editor, sel: Set<number>, threshold: number, max: number) => { let n = 0; weightEdit(ed, '가중치 정리', (ws) => { n = pruneWeights(ws, threshold, max, sel.size ? sel : null); }); return n; },
  set: (ed: Editor, sel: Set<number>, bone: number, value: number) => weightEdit(ed, '가중치 직접 넣기', (ws, local) => setBoneWeight(ws, sel, bone, value, local)),
  swap: (ed: Editor, sel: Set<number>, from: number, to: number) => { let n = 0; weightEdit(ed, '가중치 뼈 바꾸기', (ws, local) => { n = swapBones(ws, from, to, local, sel.size ? sel : null); }); return n; },
  copy: (ed: Editor, sel: Set<number>) => { const ref = selectedMesh(ed); if (!ref || !isWeighted(ref.mesh) || !sel.size) return false; clipboard = copyWeights(readWeights(ref.mesh), sel); return true; },
  paste: (ed: Editor, sel: Set<number>) => (clipboard && sel.size ? weightEdit(ed, '가중치 붙이기', (ws, local) => pasteWeights(ws, sel, clipboard!, local)) : false),
};

/** One step of the feather (smooth) brush on the vertices under it, inside an open undo step. */
export function featherAt(ed: Editor, m: MeshAttachment, hits: { i: number; amount: number }[], world: number[]) {
  const ws = readWeights(m), nb = neighbours(m.triangles, ws.length), local = localFn(ed, world);
  for (const { i, amount } of hits) featherVertex(ws, nb, i, amount, local);
  m.vertices = writeWeights(ws);
}
