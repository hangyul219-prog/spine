import { describe, expect, it } from 'vitest';
import { keyTimesFor, stepKey } from '../src/model/keynav';
import type { TimelineRef } from '../src/model/keys';

const tls: TimelineRef[] = [
  { group: 'bones', owner: 'arm', name: 'rotate', keys: [{ time: 0 }, { time: 0.5 }] as any },
  { group: 'bones', owner: 'arm', name: 'translate', keys: [{ time: 0.5 }, { time: 0.8 }] as any },
  { group: 'bones', owner: 'leg', name: 'rotate', keys: [{}, { time: 0.3 }] as any },
  { group: 'slots', owner: 'eye', name: 'rgba', keys: [{ time: 0.6 }] as any },
  { group: 'ik', owner: 'aim', name: 'ik', keys: [{ time: 0.9 }] as any },
];
const none = { bones: new Set<string>(), slots: new Set<string>(), constraints: new Set<string>() };

describe('key navigation', () => {
  it('uses the picked item\'s own keys, merged and sorted', () => {
    expect(keyTimesFor(tls, { ...none, bones: new Set(['arm']) })).toEqual({ times: [0, 0.5, 0.8], picked: true });
    expect(keyTimesFor(tls, { ...none, slots: new Set(['eye']) }).times).toEqual([0.6]);
    expect(keyTimesFor(tls, { ...none, constraints: new Set(['aim']) }).times).toEqual([0.9]);
  });
  it('falls back to every key when the pick has none', () => {
    expect(keyTimesFor(tls, { ...none, bones: new Set(['head']) })).toEqual({ times: [0, 0.3, 0.5, 0.6, 0.8, 0.9], picked: false });
    expect(keyTimesFor(tls, null).times.length).toBe(6);
  });
  it('steps forward and back and stops at the ends', () => {
    const t = [0, 0.3, 0.5];
    expect(stepKey(t, 0.3, 1)).toBe(0.5);
    expect(stepKey(t, 0.31, -1)).toBe(0.3);
    expect(stepKey(t, 0.3, -1)).toBe(0);
    expect(stepKey(t, 0.5, 1)).toBeNull();
    expect(stepKey(t, 0, -1)).toBeNull();
  });
});
