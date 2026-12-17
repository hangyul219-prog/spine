import { describe, expect, it } from 'vitest';
import { parseSnap, snapStep, snapTo, SNAP_DEFAULT } from '../src/model/snap';

describe('snapping', () => {
  it('rounds to steps and never flattens scale to zero', () => {
    expect(snapTo(37.4, 15)).toBe(30);
    expect(snapTo(-52, 15)).toBe(-45);
    expect(snapTo(13.7, 0)).toBe(13.7);
    expect(snapTo(1.26, 0.25)).toBe(1.25);
    expect(snapTo(0.04, 0.1, true)).toBe(0.1);
    expect(snapTo(-0.04, 0.1, true)).toBe(-0.1);
    expect(snapTo(0.3, 0.1)).toBe(0.3);
  });
  it('lets Ctrl flip snapping for one drag', () => {
    const on = { rotate: 45, translate: 0, scale: 0 };
    expect(snapStep(on, 'rotate', false)).toBe(45);
    expect(snapStep(on, 'rotate', true)).toBe(0);
    expect(snapStep(on, 'translate', false)).toBe(0);
    expect(snapStep(on, 'translate', true)).toBe(SNAP_DEFAULT.translate);
  });
  it('reads saved settings safely', () => {
    expect(parseSnap('{"rotate":15,"translate":"x","scale":-1}')).toEqual({ rotate: 15, translate: 0, scale: 0 });
    expect(parseSnap('nope')).toEqual({ rotate: 0, translate: 0, scale: 0 });
    expect(parseSnap(null)).toEqual({ rotate: 0, translate: 0, scale: 0 });
  });
});
