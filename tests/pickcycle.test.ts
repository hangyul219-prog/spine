// Clicking again in the same spot walks down through what overlaps there.
import { describe, expect, it } from 'vitest';
import { nextPick, uniqueKeys } from '../src/model/pickcycle';

describe('click-through picking', () => {
  const list = ['bone:arm', 'att:hand/hand', 'att:body/body'];
  it('takes the top one in a new place, then the next one down each time, then round again', () => {
    expect(nextPick(list, null, false)).toBe(0);
    expect(nextPick(list, 'bone:arm', false)).toBe(0);
    expect(nextPick(list, 'bone:arm', true)).toBe(1);
    expect(nextPick(list, 'att:hand/hand', true)).toBe(2);
    expect(nextPick(list, 'att:body/body', true)).toBe(0);
    expect(nextPick(list, 'bone:leg', true)).toBe(0);
    expect(nextPick([], null, true)).toBe(-1);
  });
  it('counts a bone once when its picture also points to it', () => {
    expect(uniqueKeys(['bone:arm', 'bone:hand', 'bone:arm'])).toEqual(['bone:arm', 'bone:hand']);
  });
});
