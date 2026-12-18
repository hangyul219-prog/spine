import type { SpineDoc } from './doc';
import { descendants } from './ops';

/**
 * "Show only what's picked", for working on one part of a busy rig: keeps the picked bones with everything under them
 * (and their parent chain, so the arm still hangs from something), the slots on those bones, and any picked slots.
 * Returns what to hide; the editor's visibility sets do the rest, so hidden bones also can't be picked.
 */
export function isolateSets(doc: SpineDoc, bones: string[], slots: string[]): { hideBones: Set<string>; hideSlots: Set<string> } {
  const parent = new Map(doc.bones.map((b) => [b.name, b.parent]));
  const keepBones = new Set<string>(), keepSlots = new Set<string>(slots);
  const up = (n: string | undefined) => { for (let p = n; p && !keepBones.has(p); p = parent.get(p)) keepBones.add(p); };
  const under = new Set<string>();
  for (const b of bones) if (parent.has(b)) for (const d of descendants(doc, b)) under.add(d);
  for (const s of doc.slots ?? []) if (under.has(s.bone)) keepSlots.add(s.name);
  for (const d of under) keepBones.add(d);
  for (const b of bones) up(parent.get(b));
  for (const s of doc.slots ?? []) if (keepSlots.has(s.name)) up(s.bone);
  return {
    hideBones: new Set(doc.bones.map((b) => b.name).filter((n) => !keepBones.has(n))),
    hideSlots: new Set((doc.slots ?? []).map((s) => s.name).filter((n) => !keepSlots.has(n))),
  };
}
