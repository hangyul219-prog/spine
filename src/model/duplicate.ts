// Spine's Duplicate for a bone: the bone and everything under it (child bones, their slots and pictures in every skin,
// and the constraints that work only on those bones) copied once more, in the same place. Names take the other side
// where they say a side (left-arm becomes right-arm), and otherwise a number (tail becomes tail2).

import { isMesh, isWeighted, type MeshAttachment, type SpineDoc } from './doc';
import { readWeights, writeWeights } from './mesh';
import { boneTaken, constraintTaken, descendants, insertSlot, slotTaken } from './ops';
import { counterpart } from './mirrorpaste';
import { uniqueName } from './doc';

export interface DuplicateResult { root: string; bones: Map<string, string>; slots: Map<string, string>; constraints: number; keys: number }

/** A new name for a copy: the other side's name when that is free, else the name with a number. */
export function copyName(name: string, taken: (n: string) => boolean): string {
  const side = counterpart(name, { has: (n: string) => !taken(n) } as unknown as Set<string>);
  return side ?? uniqueName(name, taken);
}

/** Copies `bone` and everything under it. With `keys`, the copy's animation keys are copied too. */
export function duplicateBone(doc: SpineDoc, bone: string, o: { keys?: boolean; targets?: boolean } = {}): DuplicateResult | null {
  if (!doc.bones.some((b) => b.name === bone) || doc.bones[0]?.name === bone) return null;
  const under = descendants(doc, bone);
  // A copied leg with its own IK target can be posed apart from the original: bring along the target bones (and what
  // hangs under them) of the constraints that move only copied bones, unless a target holds up the copied bone itself.
  const tops = new Set([bone]);
  if (o.targets !== false) {
    const ancestors = new Set<string>();
    for (let p = doc.bones.find((b) => b.name === bone)?.parent; p; p = doc.bones.find((b) => b.name === p)?.parent) ancestors.add(p);
    for (let grew = true; grew;) {
      grew = false;
      for (const c of [...(doc.ik ?? []), ...((doc.transform ?? []) as any[])] as any[]) {
        if (!c.bones?.length || !c.bones.every((n: string) => under.has(n)) || !c.target || under.has(c.target) || ancestors.has(c.target)) continue;
        if (doc.bones[0]?.name === c.target) continue;
        tops.add(c.target);
        for (const n of descendants(doc, c.target)) under.add(n);
        grew = true;
      }
    }
  }
  const bones = new Map<string, string>(), slots = new Map<string, string>();
  const claimed = new Set<string>();
  const freeBone = (n: string) => boneTaken(doc, n) || claimed.has(n);
  // New bones go after all others, so no weighted mesh's bone numbers move; parents stay ahead of children.
  const originals = doc.bones.filter((b) => under.has(b.name));
  for (const b of originals) { const n = copyName(b.name, freeBone); claimed.add(n); bones.set(b.name, n); }
  for (const b of originals) doc.bones.push({ ...structuredClone(b), name: bones.get(b.name)!, parent: tops.has(b.name) ? b.parent : bones.get(b.parent!) });
  const index = new Map(doc.bones.map((b, i) => [b.name, i]));
  const mapBone = (n: string) => bones.get(n) ?? n;

  // Slots sit just above their originals in the draw order, in every skin with the same pictures.
  const claimedSlots = new Set<string>();
  for (const s of [...(doc.slots ?? [])]) {
    if (!under.has(s.bone)) continue;
    const n = copyName(s.name, (x) => slotTaken(doc, x) || claimedSlots.has(x));
    claimedSlots.add(n); slots.set(s.name, n);
    const at = doc.slots!.findIndex((q) => q.name === s.name);
    insertSlot(doc, at + 1, { ...structuredClone(s), name: n, bone: mapBone(s.bone) }, s.name, true);
  }
  const mapSlot = (n: string) => slots.get(n) ?? n;
  for (const skin of doc.skins ?? []) {
    const atts = skin.attachments ?? {};
    for (const [from, to] of slots) {
      if (!atts[from]) continue;
      const copy = structuredClone(atts[from]);
      for (const a of Object.values(copy) as any[]) {
        if (isMesh(a) && isWeighted(a)) (a as MeshAttachment).vertices = writeWeights(readWeights(a).map((inf) => inf.map((q) => ({ ...q, bone: index.get(mapBone(doc.bones[q.bone]?.name ?? '')) ?? q.bone }))));
        if (a?.type === 'clipping' && a.end) a.end = mapSlot(a.end);
      }
      atts[to] = copy;
    }
    if (Array.isArray(skin.bones)) for (const [from, to] of bones) if ((skin.bones as string[]).includes(from)) (skin.bones as string[]).push(to);
  }

  // Constraints that move only copied bones are copied too; a target outside the copy stays shared.
  let constraints = 0;
  // Every constraint needs its own place in the update order: copies go after all others, in their originals' order.
  const allC = (['ik', 'transform', 'path', 'physics', 'slider'] as const).flatMap((k) => (doc[k] ?? []) as any[]);
  let nextOrder = allC.reduce((m, c) => Math.max(m, Number(c.order ?? 0)), -1) + 1;
  const copies: { orig: any; copy: any }[] = [];
  const cnames = new Map<string, string>(), claimedC = new Set<string>();
  const freeC = (n: string) => constraintTaken(doc, n) || claimedC.has(n);
  for (const key of ['ik', 'transform', 'path', 'physics'] as const) {
    const list = (doc[key] ?? []) as any[];
    for (const c of [...list]) {
      const moved: string[] = key === 'physics' ? [c.bone] : c.bones ?? [];
      if (!moved.length || !moved.every((n) => under.has(n))) continue;
      const n = copyName(c.name, freeC); claimedC.add(n); cnames.set(c.name, n);
      const copy = { ...structuredClone(c), name: n };
      if (key === 'physics') copy.bone = mapBone(c.bone); else copy.bones = c.bones.map(mapBone);
      if (key === 'path') copy.target = mapSlot(c.target); else if (c.target) copy.target = mapBone(c.target);
      list.push(copy); constraints++; copies.push({ orig: c, copy });
      for (const skin of doc.skins ?? []) {
        const l = (skin as any)[key] as string[] | undefined;
        if (Array.isArray(l) && l.includes(c.name)) l.push(n);
      }
    }
  }

  for (const { copy } of copies.sort((a, b) => Number(a.orig.order ?? 0) - Number(b.orig.order ?? 0))) copy.order = nextOrder++;

  let keys = 0;
  if (o.keys) for (const a of Object.values(doc.animations ?? {})) {
    const copyGroup = (g: Record<string, any> | undefined, map: Map<string, string>) => {
      if (!g) return;
      for (const [from, to] of map) if (g[from] && !g[to]) { g[to] = structuredClone(g[from]); keys++; }
    };
    copyGroup(a.bones as any, bones);
    copyGroup(a.slots as any, slots);
    for (const key of ['ik', 'transform', 'path', 'physics'] as const) copyGroup((a as any)[key], cnames);
    for (const sk of Object.values((a as any).attachments ?? {}) as Record<string, any>[]) copyGroup(sk, slots);
  }
  return { root: bones.get(bone)!, bones, slots, constraints, keys };
}
