// Skin placeholders, as Spine's tree shows them: a slot and attachment name that skins fill with their own
// version. A skin that leaves one empty shows nothing there (unless the default skin has it), which is easy to
// miss until the game shows a bare arm. These helpers find those gaps.

import type { SpineDoc } from './doc';

export interface SkinGap { slot: string; key: string }

const pairs = (attachments: Record<string, Record<string, unknown>> | undefined) =>
  Object.entries(attachments ?? {}).flatMap(([slot, atts]) => Object.keys(atts ?? {}).map((key) => ({ slot, key })));

/** For each skin other than default, the placeholders another skin fills, this one doesn't and default doesn't cover. */
export function skinGaps(doc: SpineDoc): Map<string, SkinGap[]> {
  const skins = (doc.skins ?? []).filter((s) => s.name !== 'default');
  const def = (doc.skins ?? []).find((s) => s.name === 'default');
  const has = (skin: { attachments?: Record<string, Record<string, unknown>> } | undefined, g: SkinGap) => !!skin?.attachments?.[g.slot]?.[g.key];
  const all = new Map<string, SkinGap>();
  for (const s of skins) for (const g of pairs(s.attachments as any)) all.set(g.slot + '\u0000' + g.key, g);
  const out = new Map<string, SkinGap[]>();
  for (const s of skins) out.set(s.name, [...all.values()].filter((g) => !has(s as any, g) && !has(def as any, g)));
  return out;
}

/** Which skins have their own attachment at this slot and name, and which show nothing there (none when default has one). */
export function placeholderSkins(doc: SpineDoc, slot: string, key: string): { filled: string[]; empty: string[] } {
  const filled: string[] = [], empty: string[] = [];
  for (const s of doc.skins ?? []) {
    if ((s.attachments as any)?.[slot]?.[key]) filled.push(s.name);
    else if (s.name !== 'default') empty.push(s.name);
  }
  return { filled, empty: filled.includes('default') ? [] : empty };
}
