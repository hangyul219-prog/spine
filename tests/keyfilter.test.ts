import { describe, expect, it } from 'vitest';
import { filterTimelines, kindOf } from '../src/model/keyfilter';
import { timelines } from '../src/model/keys';

const anim: any = {
  bones: { arm: { rotate: [{ time: 0 }], translate: [{ time: 0 }] }, leg: { scale: [{ time: 0 }], shear: [{ time: 1 }] } },
  slots: { sword: { attachment: [{ time: 0, name: 'a' }], rgba: [{ time: 0 }] }, boot: { attachment: [{ time: 0, name: 'b' }] } },
  ik: { 'leg-ik': [{ time: 0 }] },
  attachments: { default: { sword: { sword: { deform: [{ time: 0 }] } } } },
  drawOrder: [{ time: 0 }], events: [{ time: 0, name: 'hit' }],
};
const picked = (bones: string[], slots: string[] = [], constraints: string[] = []) => ({ bones: new Set(bones), slots: new Set(slots), constraints: new Set(constraints), slotBone: new Map([['sword', 'arm'], ['boot', 'leg']]) });
const names = (ts: any[]) => ts.map((t) => `${t.group}:${t.owner}:${t.name}`).sort();

describe('dopesheet filter', () => {
  it('sorts keys into kinds', () => {
    expect(timelines(anim).map(kindOf).sort()).toEqual(['attachment', 'attachment', 'color', 'constraint', 'deform', 'drawOrder', 'events', 'rotate', 'scale', 'shear', 'translate']);
  });
  it('shows only the picked bone, the slots on it and their mesh keys, plus draw order and events', () => {
    expect(names(filterTimelines(timelines(anim), { selectedOnly: true, hidden: [] }, picked(['arm'])))).toEqual([
      'bones:arm:rotate', 'bones:arm:translate', 'deform:sword:deform', 'drawOrder::drawOrder', 'events::events', 'slots:sword:attachment', 'slots:sword:rgba']);
    expect(names(filterTimelines(timelines(anim), { selectedOnly: true, hidden: ['drawOrder', 'events'] }, picked([], ['boot'], ['leg-ik'])))).toEqual([
      'ik:leg-ik:ik', 'slots:boot:attachment']);
  });
  it('hides kinds', () => {
    expect(names(filterTimelines(timelines(anim), { selectedOnly: false, hidden: ['rotate', 'translate', 'attachment', 'color', 'deform', 'constraint', 'drawOrder', 'events'] }, picked([])))).toEqual(['bones:leg:scale', 'bones:leg:shear']);
    expect(filterTimelines(timelines(anim), { selectedOnly: false, hidden: [] }, picked([])).length).toBe(11);
  });
});
