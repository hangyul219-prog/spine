import { describe, expect, it } from 'vitest';
import { parseCurves, removeCurve, saveCurve, validCurve } from '../src/model/curvelib';

describe('curve library', () => {
  it('accepts linear, stepped and bezier curves and rejects broken ones', () => {
    expect(validCurve(null)).toBe(true);
    expect(validCurve('stepped')).toBe(true);
    expect(validCurve([0.2, 1.5, 0.6, 1])).toBe(true);
    expect(validCurve([1.2, 0, 0.5, 1])).toBe(false);
    expect(validCurve([0, 0, NaN, 1])).toBe(false);
    expect(validCurve([0, 0, 1])).toBe(false);
  });
  it('reads a saved list, skipping junk and duplicate names', () => {
    const text = JSON.stringify([{ name: ' 튕김 ', curve: [0.3, 1.4, 0.6, 1] }, { name: '튕김', curve: null }, { name: '', curve: null }, { name: 'x', curve: [5, 0, 0, 1] }, 7]);
    expect(parseCurves(text)).toEqual([{ name: '튕김', curve: [0.3, 1.4, 0.6, 1] }]);
    expect(parseCurves('not json')).toEqual([]);
    expect(parseCurves(null)).toEqual([]);
  });
  it('saves by name (replacing) and removes', () => {
    let l = saveCurve([], 'a', [0.1, 0, 0.9, 1]);
    l = saveCurve(l, 'b', 'stepped');
    l = saveCurve(l, 'a', null);
    expect(l).toEqual([{ name: 'b', curve: 'stepped' }, { name: 'a', curve: null }]);
    expect(saveCurve(l, '  ', null)).toBe(l);
    expect(removeCurve(l, 'b')).toEqual([{ name: 'a', curve: null }]);
  });
});
