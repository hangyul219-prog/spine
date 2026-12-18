import { describe, expect, it } from 'vitest';
import { isolateSets } from '../src/model/isolate';
import type { SpineDoc } from '../src/model/doc';

const doc = {
  bones: [{ name: 'root' }, { name: 'hip', parent: 'root' }, { name: 'arm', parent: 'hip' }, { name: 'hand', parent: 'arm' }, { name: 'leg', parent: 'hip' }, { name: 'gun', parent: 'root' }],
  slots: [{ name: 'body', bone: 'hip' }, { name: 'arm', bone: 'arm' }, { name: 'hand', bone: 'hand' }, { name: 'leg', bone: 'leg' }, { name: 'gun', bone: 'gun' }],
} as unknown as SpineDoc;

describe('isolate', () => {
  it('keeps a bone, what is under it, its parent chain and the slots on its branch', () => {
    const r = isolateSets(doc, ['arm'], []);
    expect([...r.hideBones].sort()).toEqual(['gun', 'leg']);
    expect([...r.hideSlots].sort()).toEqual(['body', 'gun', 'leg']);
  });
  it('keeps a picked slot alone, with its bone chain', () => {
    const r = isolateSets(doc, [], ['gun']);
    expect([...r.hideBones].sort()).toEqual(['arm', 'hand', 'hip', 'leg']);
    expect([...r.hideSlots].sort()).toEqual(['arm', 'body', 'hand', 'leg']);
  });
  it('joins several picks and ignores names that are gone', () => {
    const r = isolateSets(doc, ['leg', 'gun', 'nope'], []);
    expect([...r.hideBones].sort()).toEqual(['arm', 'hand']);
    expect([...r.hideSlots].sort()).toEqual(['arm', 'body', 'hand']);
  });
});
