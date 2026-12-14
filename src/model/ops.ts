// Document operations that keep every reference consistent (names, bone indices in weighted meshes,
// keys in animations, constraints and skins).

import { defaultSkin, isMesh, isRegion, isWeighted, uniqueName, type BoneData, type MeshAttachment, type SlotData, type SpineDoc } from './doc';
import { readWeights, writeWeights } from './mesh';
import { offsetsFromDrawOrder, drawOrderFromOffsets, type Skeleton } from '../pose/skeleton';

const constraintLists = (doc: SpineDoc) => [doc.ik ?? [], (doc.transform ?? []) as any[], (doc.path ?? []) as any[], doc.physics ?? [], doc.slider ?? []] as any[][];

export function boneTaken(doc: SpineDoc, n: string) { return doc.bones.some((b) => b.name === n); }
export function slotTaken(doc: SpineDoc, n: string) { return (doc.slots ?? []).some((b) => b.name === n); }
export function constraintTaken(doc: SpineDoc, n: string) { return constraintLists(doc).some((l) => l.some((c) => c.name === n)); }

export function renameBone(doc: SpineDoc, from: string, to: string) {
  if (from === to || boneTaken(doc, to) || !to) return false;
  for (const b of doc.bones) { if (b.name === from) b.name = to; if (b.parent === from) b.parent = to; }
  for (const s of doc.slots ?? []) if (s.bone === from) s.bone = to;
  for (const l of constraintLists(doc)) for (const c of l) {
    if (Array.isArray(c.bones)) c.bones = c.bones.map((n: string) => (n === from ? to : n));
    if (c.target === from) c.target = to;
    if (c.bone === from) c.bone = to;
  }
  for (const s of doc.skins ?? []) if (Array.isArray(s.bones)) s.bones = (s.bones as string[]).map((n) => (n === from ? to : n));
  for (const a of Object.values(doc.animations ?? {})) if (a.bones?.[from]) { a.bones[to] = a.bones[from]; delete a.bones[from]; }
  return true;
}

export function renameSlot(doc: SpineDoc, from: string, to: string) {
  if (from === to || slotTaken(doc, to) || !to) return false;
  for (const s of doc.slots ?? []) if (s.name === from) s.name = to;
  for (const c of (doc.path ?? []) as any[]) if (c.target === from) c.target = to;
  for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const a of Object.values(atts) as any[]) if (a?.type === 'clipping' && a.end === from) a.end = to;
  for (const sk of doc.skins ?? []) if (sk.attachments?.[from]) { sk.attachments[to] = sk.attachments[from]; delete sk.attachments[from]; }
  for (const a of Object.values(doc.animations ?? {})) {
    if (a.slots?.[from]) { a.slots[to] = a.slots[from]; delete a.slots[from]; }
    for (const sl of Object.values(a.attachments ?? {})) if (sl[from]) { sl[to] = sl[from]; delete sl[from]; }
    for (const k of a.drawOrder ?? []) for (const o of k.offsets ?? []) if (o.slot === from) o.slot = to;
  }
  return true;
}

export function renameAttachment(doc: SpineDoc, slot: string, from: string, to: string) {
  if (from === to || !to) return false;
  for (const sk of doc.skins ?? []) {
    const atts = sk.attachments?.[slot];
    if (!atts?.[from] || atts[to]) continue;
    const a = atts[from];
    // Keep the image link when the key was also the image name.
    if ((isRegion(a) || isMesh(a)) && !a.path && !a.name) a.path = from;
    atts[to] = a; delete atts[from];
  }
  for (const s of doc.slots ?? []) if (s.name === slot && s.attachment === from) s.attachment = to;
  for (const a of Object.values(doc.animations ?? {})) {
    for (const k of a.slots?.[slot]?.attachment ?? []) if (k.name === from) k.name = to;
    for (const sl of Object.values(a.attachments ?? {})) if (sl[slot]?.[from]) { sl[slot][to] = sl[slot][from]; delete sl[slot][from]; }
  }
  return true;
}

/** Bone indices in weighted meshes follow the bones array; call after reordering or removing bones. */
function remapWeights(doc: SpineDoc, oldNames: string[]) {
  const idx = new Map(doc.bones.map((b, i) => [b.name, i]));
  for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const a of Object.values(atts)) {
    if (!isMesh(a) || !isWeighted(a)) continue;
    const ws = readWeights(a).map((inf) => {
      const kept = inf.map((q) => ({ ...q, bone: idx.get(oldNames[q.bone]) ?? -1 })).filter((q) => q.bone >= 0);
      const s = kept.reduce((t, q) => t + q.w, 0) || 1;
      return kept.map((q) => ({ ...q, w: q.w / s }));
    });
    (a as MeshAttachment).vertices = writeWeights(ws.map((inf) => (inf.length ? inf : [{ bone: 0, x: 0, y: 0, w: 1 }])));
  }
}

/** Keeps parents before children (Spine requires it). */
export function sortBones(doc: SpineDoc) {
  const old = doc.bones.map((b) => b.name);
  const byParent = new Map<string, BoneData[]>();
  for (const b of doc.bones) if (b.parent) (byParent.get(b.parent) ?? byParent.set(b.parent, []).get(b.parent)!).push(b);
  const out: BoneData[] = [];
  const visit = (b: BoneData) => { out.push(b); for (const c of byParent.get(b.name) ?? []) visit(c); };
  for (const b of doc.bones) if (!b.parent) visit(b);
  if (out.map((b) => b.name).join('\u0000') === old.join('\u0000')) return;
  doc.bones = out;
  remapWeights(doc, old);
}

export function descendants(doc: SpineDoc, name: string): Set<string> {
  const out = new Set([name]);
  let grew = true;
  while (grew) { grew = false; for (const b of doc.bones) if (b.parent && out.has(b.parent) && !out.has(b.name)) { out.add(b.name); grew = true; } }
  return out;
}

export function deleteBone(doc: SpineDoc, name: string) {
  if (doc.bones[0]?.name === name) return false;
  const gone = descendants(doc, name);
  const old = doc.bones.map((b) => b.name);
  doc.bones = doc.bones.filter((b) => !gone.has(b.name));
  for (const s of [...(doc.slots ?? [])]) if (gone.has(s.bone)) deleteSlot(doc, s.name);
  for (const key of ['ik', 'transform', 'path'] as const) {
    const list = (doc[key] ?? []) as any[];
    for (const c of [...list]) if (c.bones?.some((n: string) => gone.has(n)) || gone.has(c.target)) deleteConstraint(doc, c.name);
  }
  for (const c of [...(doc.physics ?? [])]) if (gone.has(c.bone)) deleteConstraint(doc, c.name);
  // A slider whose bone goes keeps working from its own time.
  for (const c of doc.slider ?? []) if (c.bone && gone.has(c.bone)) for (const k of ['bone', 'property', 'from', 'to', 'scale', 'max', 'local']) delete c[k];
  for (const s of doc.skins ?? []) if (Array.isArray(s.bones)) s.bones = (s.bones as string[]).filter((n) => !gone.has(n));
  for (const a of Object.values(doc.animations ?? {})) for (const n of gone) delete a.bones?.[n];
  remapWeights(doc, old);
  return true;
}

export function deleteSlot(doc: SpineDoc, name: string) {
  doc.slots = (doc.slots ?? []).filter((s) => s.name !== name);
  for (const sk of doc.skins ?? []) delete sk.attachments?.[name];
  for (const c of [...((doc.path ?? []) as any[])]) if (c.target === name) deleteConstraint(doc, c.name);
  // A clip that ended here now runs to the end of the draw order, as the runtime does with no end slot.
  for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const a of Object.values(atts) as any[]) if (a?.type === 'clipping' && a.end === name) delete a.end;
  for (const a of Object.values(doc.animations ?? {})) {
    delete a.slots?.[name];
    for (const sl of Object.values(a.attachments ?? {})) delete sl[name];
    for (const k of a.drawOrder ?? []) if (k.offsets) k.offsets = k.offsets.filter((o) => o.slot !== name);
  }
  // Draw order keys hold offsets from setup order, which just changed; rebuild them from the names.
  fixDrawOrderKeys(doc);
}

export function deleteConstraint(doc: SpineDoc, name: string) {
  for (const key of ['ik', 'transform', 'path', 'physics', 'slider'] as const) {
    const list = doc[key] as any[] | undefined;
    if (!list) continue;
    const i = list.findIndex((c) => c.name === name);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) delete doc[key];
  }
  for (const s of doc.skins ?? []) for (const key of ['ik', 'transform', 'path', 'physics', 'slider']) {
    const l = (s as any)[key] as string[] | undefined;
    if (l?.includes(name)) { const r = l.filter((n) => n !== name); if (r.length) (s as any)[key] = r; else delete (s as any)[key]; }
  }
  for (const a of Object.values(doc.animations ?? {})) {
    delete a.ik?.[name]; delete a.physics?.[name]; delete a.slider?.[name];
    if (a.slider && !Object.keys(a.slider).length) delete a.slider;
    delete (a as any).transform?.[name]; delete (a as any).path?.[name];
  }
}

export function deleteAttachment(doc: SpineDoc, skin: string, slot: string, key: string) {
  const sk = doc.skins?.find((s) => s.name === skin);
  if (sk?.attachments?.[slot]) { delete sk.attachments[slot][key]; if (!Object.keys(sk.attachments[slot]).length) delete sk.attachments[slot]; }
  const stillThere = doc.skins?.some((s) => s.attachments?.[slot]?.[key]);
  if (!stillThere) for (const s of doc.slots ?? []) if (s.name === slot && s.attachment === key) delete s.attachment;
}

/** Moves a bone under a new parent without moving it on screen. */
export function reparentBone(doc: SpineDoc, sk: Skeleton, name: string, parent: string) {
  if (descendants(doc, name).has(parent)) return false;
  const b = sk.boneByName.get(name), p = sk.boneByName.get(parent);
  const bd = doc.bones.find((x) => x.name === name);
  if (!b || !p || !bd || bd.parent === undefined) return false;
  const [lx, ly] = p.worldToLocal(b.worldX, b.worldY);
  const worldRot = b.worldRotationX, pRot = p.worldRotationX;
  const sx = b.worldScaleX / (p.worldScaleX || 1);
  const sy = Math.hypot(b.b, b.d) / (Math.hypot(p.b, p.d) || 1);
  bd.parent = parent;
  bd.x = r2(lx); bd.y = r2(ly);
  bd.rotation = r2(((worldRot - pRot + 540) % 360) - 180);
  if (Math.abs(sx - 1) > 1e-3) bd.scaleX = r3(sx); else delete bd.scaleX;
  if (Math.abs(sy - 1) > 1e-3) bd.scaleY = r3(sy); else delete bd.scaleY;
  sortBones(doc);
  return true;
}

/** Changes a slot's setup draw order position, keeping animated draw orders the same. */
export function moveSlot(doc: SpineDoc, name: string, to: number) {
  const slots = doc.slots ?? [];
  const i = slots.findIndex((s) => s.name === name);
  if (i < 0) return;
  const before = slots.map((s) => s.name);
  const finals = keyedOrders(doc, before);
  const [s] = slots.splice(i, 1);
  slots.splice(Math.max(0, Math.min(slots.length, to)), 0, s);
  restoreOrders(doc, finals);
}

function keyedOrders(doc: SpineDoc, setup: string[]) {
  const fake = setup.map((n, i) => ({ data: { name: n }, index: i }) as any);
  const out: { keys: any; order: string[] }[] = [];
  for (const a of Object.values(doc.animations ?? {})) for (const k of a.drawOrder ?? []) out.push({ keys: k, order: drawOrderFromOffsets(fake, k.offsets).map((s: any) => s.data.name) });
  return out;
}
function restoreOrders(doc: SpineDoc, finals: { keys: any; order: string[] }[]) {
  const setup = (doc.slots ?? []).map((s) => s.name);
  for (const f of finals) {
    const order = f.order.filter((n) => setup.includes(n));
    for (const n of setup) if (!order.includes(n)) order.push(n);
    const offs = offsetsFromDrawOrder(setup, order);
    if (offs.length) f.keys.offsets = offs; else delete f.keys.offsets;
  }
}
/** Inserts a slot into the setup order at `index`; draw order keys keep their look, with the new slot beside `anchor`. */
export function insertSlot(doc: SpineDoc, index: number, slot: SlotData, anchor: string, after: boolean) {
  const old = (doc.slots ?? []).map((s) => s.name);
  const fake = old.map((n, i) => ({ data: { name: n }, index: i }) as any);
  const orders = Object.values(doc.animations ?? {}).flatMap((a) => (a.drawOrder ?? []).map((k) => ({ k, order: drawOrderFromOffsets(fake, (k.offsets ?? []).filter((o) => old.includes(o.slot))).map((s: any) => s.data.name as string) })));
  (doc.slots ??= []).splice(index, 0, slot);
  const setup = doc.slots.map((s) => s.name);
  for (const { k, order } of orders) {
    const at = order.indexOf(anchor);
    order.splice(at < 0 ? order.length : at + (after ? 1 : 0), 0, slot.name);
    const offs = offsetsFromDrawOrder(setup, order);
    if (offs.length) k.offsets = offs; else delete k.offsets;
  }
}

function fixDrawOrderKeys(doc: SpineDoc) {
  const setup = (doc.slots ?? []).map((s) => s.name);
  for (const a of Object.values(doc.animations ?? {})) for (const k of a.drawOrder ?? []) {
    const fake = setup.map((n, i) => ({ data: { name: n }, index: i }) as any);
    const order = drawOrderFromOffsets(fake, (k.offsets ?? []).filter((o) => setup.includes(o.slot))).map((s: any) => s.data.name);
    const offs = offsetsFromDrawOrder(setup, order);
    if (offs.length) k.offsets = offs; else delete k.offsets;
  }
}

/** Adds a slot with a region showing an image, placed at a world point (default: on the bone). */
export function addImageSlot(doc: SpineDoc, sk: Skeleton, bone: string, image: string, w: number, h: number, world?: [number, number]): string {
  const b = sk.boneByName.get(bone) ?? sk.bones[0];
  const base = image.split('/').pop()!;
  const name = uniqueName(base, (n) => slotTaken(doc, n));
  doc.slots ??= [];
  doc.slots.push({ name, bone: b.data.name, attachment: base });
  const skin = defaultSkin(doc);
  const region: any = { width: w, height: h };
  if (base !== image) region.path = image;
  if (world) { const [lx, ly] = b.worldToLocal(...world); region.x = r2(lx); region.y = r2(ly); }
  // Undo the bone's world rotation so the image shows upright.
  const rot = -b.worldRotationX;
  if (Math.abs(rot) > 0.01) region.rotation = r2(rot);
  const sx = b.worldScaleX, sy = Math.hypot(b.b, b.d);
  if (Math.abs(sx - 1) > 1e-3) region.scaleX = r3(1 / sx);
  if (Math.abs(sy - 1) > 1e-3) region.scaleY = r3(1 / sy);
  (skin.attachments![name] ??= {})[base] = region;
  return name;
}

export function uniqueBone(doc: SpineDoc, base: string) { return uniqueName(base, (n) => boneTaken(doc, n)); }
export function uniqueConstraint(doc: SpineDoc, base: string) { return uniqueName(base, (n) => constraintTaken(doc, n)); }

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Spine's "Split": cuts a bone into `parts` pieces along its length. The bone keeps the first piece and its children.
 * Nested: each piece is a child of the one before. Fibonacci: pieces shrink like 5, 3, 2, 1, 1 instead of being equal.
 * Returns the new bones' names.
 */
export function splitBone(doc: SpineDoc, name: string, parts: number, nested: boolean, fibonacci: boolean): string[] {
  const d = doc.bones.find((b) => b.name === name);
  const len = d?.length ?? 0;
  if (!d || parts < 2 || len <= 0) return [];
  let w = Array.from({ length: parts }, () => 1);
  if (fibonacci) { const f = [1, 1]; while (f.length < parts) f.push(f[f.length - 1] + f[f.length - 2]); w = f.slice(0, parts).reverse(); }
  const sum = w.reduce((a, b) => a + b, 0), lens = w.map((v) => Math.round((len * v * 1000) / sum) / 1000);
  d.length = lens[0];
  const out: string[] = [];
  let at = doc.bones.indexOf(d) + 1;
  const desc = descendants(doc, name);
  if (!nested) while (at < doc.bones.length && desc.has(doc.bones[at].name)) at++;
  let prev = d, offset = lens[0];
  const rad = ((d.rotation ?? 0) * Math.PI) / 180, sx = d.scaleX ?? 1;
  for (let i = 1; i < parts; i++) {
    const n = uniqueBone(doc, `${name}${i + 1}`);
    const nb: BoneData = nested
      ? { name: n, parent: prev.name, x: prev.length, length: lens[i] }
      : { ...structuredClone(d), name: n, length: lens[i], x: round3((d.x ?? 0) + Math.cos(rad) * offset * sx), y: round3((d.y ?? 0) + Math.sin(rad) * offset * sx) };
    for (const k of ['x', 'y'] as const) if (!nb[k]) delete nb[k];
    doc.bones.splice(at++, 0, nb);
    out.push(n);
    prev = nb; offset += lens[i];
  }
  return out;
}
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Spine's "Add to Skin": the bone (and the bones under it that hold nothing else) only works while a skin that lists it is shown. */
export function setSkinBone(doc: SpineDoc, bone: string, skin: string, on: boolean) {
  const d = doc.bones.find((b) => b.name === bone);
  const s = (doc.skins ?? []).find((k) => k.name === skin);
  if (!d || !s) return;
  const list = ((s.bones as string[] | undefined) ?? []).filter((b) => b !== bone);
  if (on) list.push(bone);
  if (list.length) s.bones = list; else delete s.bones;
  const anywhere = (doc.skins ?? []).some((k) => ((k.bones as string[] | undefined) ?? []).includes(bone));
  if (anywhere) d.skin = true; else delete d.skin;
}

/** Puts a constraint in or out of a skin's list; a constraint in any skin runs only while such a skin is active. */
export function setSkinConstraint(doc: SpineDoc, kind: 'ik' | 'transform' | 'path' | 'physics' | 'slider', name: string, skin: string, on: boolean) {
  const list0 = (doc as any)[kind] as { name: string; skin?: boolean }[] | undefined;
  const d = list0?.find((c) => c.name === name);
  const s = (doc.skins ?? []).find((k) => k.name === skin) as any;
  if (!d || !s) return;
  const list = ((s[kind] as string[] | undefined) ?? []).filter((c) => c !== name);
  if (on) list.push(name);
  if (list.length) s[kind] = list; else delete s[kind];
  const anywhere = (doc.skins ?? []).some((k: any) => ((k[kind] as string[] | undefined) ?? []).includes(name));
  if (anywhere) d.skin = true; else delete d.skin;
}

/** Renames an animation, keeping its place in the list and the sliders that play it. */
export function renameAnimation(doc: SpineDoc, from: string, to: string) {
  if (!to || from === to || doc.animations?.[to] || !doc.animations?.[from]) return false;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(doc.animations)) out[k === from ? to : k] = v;
  doc.animations = out;
  for (const c of doc.slider ?? []) if (c.animation === from) c.animation = to;
  return true;
}

/** Renames an event, keeping its place in the list, and every key that fires it. */
export function renameEvent(doc: SpineDoc, from: string, to: string) {
  if (!to || from === to || doc.events?.[to] || !doc.events?.[from]) return false;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(doc.events)) out[k === from ? to : k] = v;
  doc.events = out;
  for (const a of Object.values(doc.animations ?? {})) for (const k of (a.events ?? []) as { name?: string }[]) if (k.name === from) k.name = to;
  return true;
}

/** Deletes an animation and the sliders that played it. Returns those sliders' names. */
export function deleteAnimation(doc: SpineDoc, name: string): string[] {
  delete doc.animations?.[name];
  const gone = (doc.slider ?? []).filter((c) => c.animation === name).map((c) => c.name);
  for (const n of gone) deleteConstraint(doc, n);
  return gone;
}
