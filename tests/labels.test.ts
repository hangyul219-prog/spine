import { describe, expect, it } from 'vitest';
import { placeLabels } from '../src/model/labels';

describe('viewport names', () => {
  it('drops a name that would cover one already placed, never a picked one', () => {
    const L = [
      { x: 0, y: 0, w: 40, h: 12 },
      { x: 10, y: 4, w: 40, h: 12 },          // covers the first
      { x: 100, y: 0, w: 30, h: 12 },
      { x: 12, y: 2, w: 20, h: 12, must: true }, // picked: always drawn, and goes first
    ];
    expect(placeLabels(L)).toEqual([2, 3]);
    expect(placeLabels(L.slice(0, 3))).toEqual([0, 2]);
    expect(placeLabels([])).toEqual([]);
  });
  it('keeps earlier ones by order', () => {
    const L = [{ x: 0, y: 0, w: 10, h: 10, order: 5 }, { x: 5, y: 5, w: 10, h: 10, order: 1 }];
    expect(placeLabels(L)).toEqual([1]);
  });
});
