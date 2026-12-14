// Renaming an event carries its keys along and keeps its place in the list.
import { describe, expect, it } from 'vitest';
import { renameEvent } from '../src/model/ops';
import type { SpineDoc } from '../src/model/doc';

describe('renameEvent', () => {
  it('renames the event and every key that fires it', () => {
    const doc = {
      skeleton: {}, bones: [{ name: 'root' }],
      events: { step: { int: 1 }, hit: { audio: 'hit.wav' }, end: {} },
      animations: { walk: { events: [{ time: 0.1, name: 'step' }, { time: 0.5, name: 'hit', int: 3 }] }, idle: {} },
    } as unknown as SpineDoc;
    expect(renameEvent(doc, 'hit', 'strike')).toBe(true);
    expect(Object.keys(doc.events!)).toEqual(['step', 'strike', 'end']);
    expect(doc.events!.strike).toEqual({ audio: 'hit.wav' });
    expect(doc.animations!.walk.events!.map((k: any) => k.name)).toEqual(['step', 'strike']);
    expect((doc.animations!.walk.events![1] as any).int).toBe(3);
    expect(renameEvent(doc, 'step', 'end')).toBe(false);
    expect(renameEvent(doc, 'nope', 'x')).toBe(false);
  });
});
