// Clicking again in the same spot walks down through what overlaps there.
import { describe, expect, it } from 'vitest';
import { hoverPick, nextPick, uniqueKeys } from '../src/model/pickcycle';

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

describe('hoverPick', () => {
  const L = ['bone:a', 'att:s/x', 'att:t/y'].map((key) => ({ key }));
  it('lights the top thing in a new place, or nothing when it is already picked', () => {
    expect(hoverPick(L, null)?.key).toBe('bone:a');
    expect(hoverPick(L, 'att:t/y')?.key).toBe('bone:a');
    expect(hoverPick(L, 'bone:a')).toBeNull();
    expect(hoverPick([], null)).toBeNull();
  });
  it('in the place just clicked, lights what the next click would pick', () => {
    expect(hoverPick(L, 'bone:a', true)?.key).toBe('att:s/x');
    expect(hoverPick(L, 'att:t/y', true)?.key).toBe('bone:a');
    expect(hoverPick([L[0]], 'bone:a', true)).toBeNull();
  });
});
