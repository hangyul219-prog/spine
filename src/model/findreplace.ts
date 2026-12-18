// Find and replace in names, like Spine's Find and Replace: bones, slots, attachments, image paths, skins,
// constraints, animations and events, with every reference kept (keys, constraints, skins, weights, linked meshes,
// clipping ends, sliders). Plans first, so the dialog can show old → new and the clashes before anything changes.
// Names can trade places (left ↔ right): everything is renamed through temporary names.

import { hasImage, imagePath, type SpineDoc } from './doc';
import { seqImages, type SequenceData } from './sequence';
import { renameAnimation, renameAttachment, renameBone, renameEvent, renameSlot } from './ops';

export type NameKind = 'bone' | 'slot' | 'attachment' | 'image' | 'skin' | 'constraint' | 'animation' | 'event';
export const NAME_KINDS: [NameKind, string][] = [
  ['bone', '뼈'], ['slot', '슬롯'], ['attachment', '부착물'], ['image', '그림 경로'],
  ['skin', '스킨'], ['constraint', '제약'], ['animation', '애니메이션'], ['event', '이벤트'],
];

export interface FindOptions { find: string; replace: string; kinds: NameKind[]; regex?: boolean; caseSensitive?: boolean; wholeName?: boolean;
  /** A rule of its own in place of find → replace (used for left ↔ right). */
  map?: (name: string) => string }
export interface RenameItem { kind: NameKind; from: string; to: string; slot?: string; clash?: string }

const CONSTRAINT_GROUPS = ['ik', 'transform', 'path', 'physics', 'slider'] as const;

function matcher(o: FindOptions): ((s: string) => string) | null {
  if (o.map) return o.map;
  if (!o.find) return null;
  const flags = 'g' + (o.caseSensitive ? '' : 'i');
  let src = o.regex ? o.find : o.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (o.wholeName) src = `^(?:${src})$`;
  let re: RegExp;
  try { re = new RegExp(src, flags); } catch { return null; }
  // In plain mode the replacement is literal, so a $ in it stays a $.
  return (s) => (o.regex ? s.replace(re, o.replace) : s.replace(re, () => o.replace));
}

/** Every name of each kind, with the slot for attachments. */
function names(doc: SpineDoc, kind: NameKind): { name: string; slot?: string }[] {
  switch (kind) {
    case 'bone': return doc.bones.map((b) => ({ name: b.name }));
    case 'slot': return (doc.slots ?? []).map((s) => ({ name: s.name }));
    case 'skin': return (doc.skins ?? []).map((s) => ({ name: s.name }));
    case 'animation': return Object.keys(doc.animations ?? {}).map((name) => ({ name }));
    case 'event': return Object.keys(doc.events ?? {}).map((name) => ({ name }));
    case 'constraint': return CONSTRAINT_GROUPS.flatMap((g) => ((doc as any)[g] ?? []).map((c: any) => ({ name: c.name as string })));
    case 'attachment': {
      const seen = new Set<string>(), out: { name: string; slot: string }[] = [];
      for (const sk of doc.skins ?? []) for (const [slot, atts] of Object.entries(sk.attachments ?? {})) for (const name of Object.keys(atts))
        if (!seen.has(slot + '\u0000' + name)) { seen.add(slot + '\u0000' + name); out.push({ name, slot }); }
      return out;
    }
    case 'image': {
      const seen = new Set<string>();
      for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const [key, a] of Object.entries(atts)) if (hasImage(a)) seen.add(imagePath(a, key));
      return [...seen].map((name) => ({ name }));
    }
  }
}

/** What would be renamed, with a clash noted where the new name is empty or already taken. */
export function planRename(doc: SpineDoc, o: FindOptions): RenameItem[] {
  const f = matcher(o);
  if (!f) return [];
  const out: RenameItem[] = [];
  for (const kind of o.kinds) {
    const all = names(doc, kind);
    const items = all.map((n) => ({ kind, from: n.name, to: f(n.name), slot: n.slot } as RenameItem)).filter((i) => i.to !== i.from);
    // A new name may be one that is itself being renamed away; it clashes only with names that stay, or with another new name.
    const scope = (i: { slot?: string }) => (kind === 'attachment' ? i.slot + '\u0000' : '');
    const leaving = new Set(items.map((i) => scope(i) + i.from));
    const staying = new Set(all.map((n) => scope(n) + n.name).filter((k) => !leaving.has(k)));
    const taken = new Map<string, number>();
    for (const i of items) taken.set(scope(i) + i.to, (taken.get(scope(i) + i.to) ?? 0) + 1);
    for (const i of items) {
      if (!i.to.trim()) i.clash = '이름이 비어요';
      else if (kind === 'skin' && i.from === 'default') i.clash = '기본 스킨은 이름이 default여야 해요';
      else if (staying.has(scope(i) + i.to)) i.clash = '이미 있는 이름';
      else if (taken.get(scope(i) + i.to)! > 1) i.clash = '다른 것과 같은 이름이 돼요';
    }
    out.push(...items);
  }
  return out;
}

function renameSkin(doc: SpineDoc, from: string, to: string) {
  const s = (doc.skins ?? []).find((k) => k.name === from);
  if (!s) return;
  s.name = to;
  for (const a of Object.values(doc.animations ?? {})) if (a.attachments?.[from]) { a.attachments[to] = a.attachments[from]; delete a.attachments[from]; }
  for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const a of Object.values(atts) as any[])
    if (a?.type === 'linkedmesh' && (a.skin ?? 'default') === from) { if (to === 'default') delete a.skin; else a.skin = to; }
}

function renameConstraint(doc: SpineDoc, from: string, to: string) {
  for (const g of CONSTRAINT_GROUPS) {
    for (const c of ((doc as any)[g] ?? []) as any[]) if (c.name === from) c.name = to;
    for (const sk of doc.skins ?? []) { const l = (sk as any)[g] as string[] | undefined; if (l) (sk as any)[g] = l.map((n) => (n === from ? to : n)); }
    for (const a of Object.values(doc.animations ?? {})) { const tl = (a as any)[g]; if (tl?.[from] !== undefined) { tl[to] = tl[from]; delete tl[from]; } }
  }
}

function renameAttachmentFully(doc: SpineDoc, slot: string, from: string, to: string) {
  // A linked mesh whose key was its image name keeps that image.
  for (const sk of doc.skins ?? []) { const a = sk.attachments?.[slot]?.[from] as any; if (a?.type === 'linkedmesh' && a.path === undefined && a.name === undefined) a.path = from; }
  renameAttachment(doc, slot, from, to);
  // Linked meshes point at their parent by its key in the same slot.
  for (const sk of doc.skins ?? []) for (const a of Object.values(sk.attachments?.[slot] ?? {}) as any[]) if (a?.type === 'linkedmesh' && a.parent === from) a.parent = to;
}

/** Changes the image path of every attachment that shows `from`. Returns old → new image names (sequence frames too). */
function renameImage(doc: SpineDoc, from: string, to: string, moved: Map<string, string>) {
  for (const sk of doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const [key, a] of Object.entries(atts) as [string, any][]) {
    if (!hasImage(a) || imagePath(a, key) !== from) continue;
    if (to === key && a.name === undefined) delete a.path; else a.path = to;
    const seq = a.sequence as SequenceData | undefined;
    if (seq) { const o = seqImages(from, seq), n = seqImages(to, seq); o.forEach((p, i) => moved.set(p, n[i])); }
    else moved.set(from, to);
  }
}

function renameOne(doc: SpineDoc, i: RenameItem, from: string, to: string, moved: Map<string, string>) {
  switch (i.kind) {
    case 'bone': renameBone(doc, from, to); break;
    case 'slot': renameSlot(doc, from, to); break;
    case 'attachment': renameAttachmentFully(doc, i.slot!, from, to); break;
    case 'image': renameImage(doc, from, to, moved); break;
    case 'skin': renameSkin(doc, from, to); break;
    case 'constraint': renameConstraint(doc, from, to); break;
    case 'animation': renameAnimation(doc, from, to); break;
    case 'event': renameEvent(doc, from, to); break;
  }
}

/** Renames the planned items that have no clash. Returns how many, and old → new image names so the caller can move the pictures. */
export function applyRename(doc: SpineDoc, items: RenameItem[]): { renamed: number; images: Map<string, string> } {
  const ok = items.filter((i) => !i.clash);
  const tmp = new Map<RenameItem, string>(), first = new Map<string, string>();
  ok.forEach((i, n) => {
    const t = `\u0001rename${n}\u0001`;
    tmp.set(i, t);
    renameOne(doc, i, i.from, t, first);
  });
  const second = new Map<string, string>();
  for (const i of ok) renameOne(doc, i, tmp.get(i)!, i.to, second);
  // Chain the two steps of each image: old → temporary → new.
  const images = new Map<string, string>();
  for (const [a, t] of first) images.set(a, second.get(t) ?? t);
  return { renamed: ok.length, images };
}

const SIDE = /(left|right|Left|Right|LEFT|RIGHT)|(?<=^|[_\-. ])([lLrR])(?=$|[_\-. ])/g;
const SWAP: Record<string, string> = { left: 'right', right: 'left', Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT', l: 'r', r: 'l', L: 'R', R: 'L' };
/** Left ↔ right in names: left/right in any common case, and L/R or l/r as a whole word part (arm_L, L-hand, l.leg). */
export function planSwap(doc: SpineDoc, kinds: NameKind[]): RenameItem[] {
  // Every name is planned with the same rule, so a pair (arm_L, arm_R) trades places through the temporary names.
  return planRename(doc, { find: SIDE.source, replace: '', regex: true, caseSensitive: true, kinds, map: (s) => s.replace(SIDE, (m) => SWAP[m] ?? m) });
}
