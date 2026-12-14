// Ready-made physics settings and adding physics to a whole chain at once, the way riggers set up hair,
// capes, tails, soft parts and dangling accessories in Spine 4.2+.

import type { PhysicsData, SpineDoc } from './doc';
import { uniqueConstraint } from './ops';

export interface PhysicsPreset { label: string; values: Partial<PhysicsData> }

/** Only the settings a preset decides; the rest keep Spine's defaults. */
export const PRESET_KEYS = ['x', 'y', 'rotate', 'scaleX', 'shearX', 'inertia', 'strength', 'damping', 'mass', 'wind', 'gravity'] as const;

export const PHYSICS_PRESETS: Record<string, PhysicsPreset> = {
  hair: { label: '머리카락', values: { x: 0, y: 0, rotate: 1, scaleX: 0, shearX: 0, inertia: 0.5, strength: 100, damping: 0.85, mass: 1, wind: 0, gravity: 0 } },
  cloth: { label: '천·망토', values: { x: 0, y: 0, rotate: 1, scaleX: 0, shearX: 0, inertia: 0.7, strength: 60, damping: 0.8, mass: 1.5, wind: 0, gravity: 0 } },
  tail: { label: '꼬리', values: { x: 0, y: 0, rotate: 1, scaleX: 0, shearX: 0, inertia: 0.4, strength: 150, damping: 0.9, mass: 1, wind: 0, gravity: 0 } },
  soft: { label: '말랑한 살 (배·볼)', values: { x: 1, y: 1, rotate: 0, scaleX: 0.3, shearX: 0, inertia: 0.6, strength: 180, damping: 0.75, mass: 1, wind: 0, gravity: 0 } },
  dangle: { label: '매달린 장신구 (귀걸이·끈)', values: { x: 0, y: 0, rotate: 1, scaleX: 0, shearX: 0, inertia: 1, strength: 40, damping: 0.9, mass: 2, wind: 0, gravity: 0 } },
};

/** The preset whose values this constraint has, if any. */
export function presetOf(c: PhysicsData): string | null {
  for (const [id, p] of Object.entries(PHYSICS_PRESETS)) {
    if (PRESET_KEYS.every((k) => Math.abs(Number(c[k] ?? defaults[k]) - Number(p.values[k])) < 1e-6)) return id;
  }
  return null;
}

const defaults: Record<string, number> = { x: 0, y: 0, rotate: 0, scaleX: 0, shearX: 0, inertia: 1, strength: 100, damping: 1, mass: 1, wind: 0, gravity: 0 };

export function applyPreset(c: PhysicsData, id: string) {
  const p = PHYSICS_PRESETS[id];
  if (!p) return;
  for (const k of PRESET_KEYS) {
    const v = p.values[k] as number;
    if (v === defaults[k]) delete (c as any)[k]; else (c as any)[k] = v;
  }
}

/** A guess from the bone's name, so hair gets hair settings and so on. */
export function guessPreset(bone: string): string {
  const n = bone.toLowerCase();
  if (/hair|bang|braid|ponytail|머리카락|앞머리|땋/.test(n)) return 'hair';
  if (/cape|cloak|skirt|cloth|scarf|ribbon|coat|망토|치마|천|목도리|리본/.test(n)) return 'cloth';
  if (/tail|꼬리/.test(n)) return 'tail';
  if (/belly|cheek|chest|breast|butt|fat|배|볼|가슴|엉덩/.test(n)) return 'soft';
  if (/ear-?ring|earring|chain|strap|rope|tassel|charm|귀걸이|끈|사슬|술/.test(n)) return 'dangle';
  return 'hair';
}

/** Adds one physics constraint per bone (skipping bones that already have one) and returns their names. */
export function addPhysicsTo(doc: SpineDoc, bones: string[], preset = guessPreset(bones[0] ?? '')): string[] {
  const all = [...(doc.ik ?? []), ...(doc.transform ?? []), ...(doc.path ?? []), ...(doc.physics ?? []), ...(doc.slider ?? [])] as { order?: number }[];
  let order = all.reduce((m, c) => Math.max(m, Number(c.order ?? 0) + 1), 0);
  const made: string[] = [];
  for (const bone of bones) {
    if (!doc.bones.some((b) => b.name === bone) || doc.physics?.some((p) => p.bone === bone)) continue;
    const c: PhysicsData = { name: uniqueConstraint(doc, bone + '-물리'), order: order++, bone };
    applyPreset(c, preset);
    (doc.physics ??= []).push(c);
    made.push(c.name);
  }
  return made;
}

/** Physics constraints on the same unbranched chain as `name`'s bone (itself included), root end first. */
export function chainPhysics(doc: SpineDoc, name: string): PhysicsData[] {
  const c = doc.physics?.find((p) => p.name === name);
  if (!c) return [];
  const parent = new Map(doc.bones.map((b) => [b.name, b.parent]));
  const kids = (n: string) => doc.bones.filter((b) => b.parent === n);
  const chain = [c.bone];
  for (let p = parent.get(c.bone); p && kids(p).length === 1; p = parent.get(p)) chain.unshift(p);
  for (let k = kids(c.bone); k.length === 1; k = kids(k[0].name)) chain.push(k[0].name);
  return chain.flatMap((b) => (doc.physics ?? []).filter((p) => p.bone === b));
}
