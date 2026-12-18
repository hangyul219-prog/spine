import type { TimelineRef } from './keys';

/** Spine's dopesheet filter: which kinds of keys show, and whether only the picked things' keys show. */
export type KeyKind = 'rotate' | 'translate' | 'scale' | 'shear' | 'attachment' | 'color' | 'deform' | 'constraint' | 'drawOrder' | 'events' | 'other';
export const KEY_KINDS: [KeyKind, string][] = [
  ['rotate', '회전'], ['translate', '이동'], ['scale', '크기'], ['shear', '기울기'], ['attachment', '이미지 바꾸기'], ['color', '색'],
  ['deform', '메시 변형'], ['constraint', '제약·물리·슬라이더'], ['drawOrder', '그리기 순서'], ['events', '이벤트'], ['other', '기타 (물려받기)'],
];

export interface KeyFilter {
  /** Show only the keys of the picked bones (and the slots on them), slots and constraints. */
  selectedOnly: boolean;
  /** Kinds to hide; empty shows every kind. */
  hidden: KeyKind[];
}
export const NO_FILTER: KeyFilter = { selectedOnly: false, hidden: [] };
export const filterOn = (f: KeyFilter) => f.selectedOnly || f.hidden.length > 0;

export function kindOf(t: Pick<TimelineRef, 'group' | 'name'>): KeyKind {
  switch (t.group) {
    case 'bones':
      if (t.name.startsWith('rotate')) return 'rotate';
      if (t.name.startsWith('translate')) return 'translate';
      if (t.name.startsWith('scale')) return 'scale';
      if (t.name.startsWith('shear')) return 'shear';
      return 'other';
    case 'slots': return t.name === 'attachment' ? 'attachment' : 'color';
    case 'deform': return t.name === 'sequence' ? 'attachment' : 'deform';
    case 'drawOrder': return 'drawOrder';
    case 'events': return 'events';
    default: return 'constraint';
  }
}

/** What is picked, for "selected only": names of bones, slots and constraints, and which slot sits on which bone. */
export interface Picked { bones: Set<string>; slots: Set<string>; constraints: Set<string>; slotBone: Map<string, string> }

/** The timelines the dopesheet shows under a filter. Draw order and events belong to no one, so "selected only" keeps them. */
export function filterTimelines(tls: TimelineRef[], f: KeyFilter, picked: Picked): TimelineRef[] {
  const hidden = new Set(f.hidden);
  return tls.filter((t) => {
    if (hidden.has(kindOf(t))) return false;
    if (!f.selectedOnly) return true;
    switch (t.group) {
      case 'bones': return picked.bones.has(t.owner);
      case 'slots': case 'deform': return picked.slots.has(t.owner) || picked.bones.has(picked.slotBone.get(t.owner) ?? '');
      case 'drawOrder': case 'events': return true;
      default: return picked.constraints.has(t.owner);
    }
  });
}
