import { describe, expect, it } from 'vitest';
import { activeRange, advance, makeRange } from '../src/model/playrange';

describe('play range', () => {
  it('makes a frame-snapped range in order and refuses an empty one', () => {
    expect(makeRange('walk', 0.51, 0.18, 30)).toEqual({ anim: 'walk', a: 5 / 30, b: 15 / 30 });
    expect(makeRange('walk', 0.2, 0.21, 30)).toBeNull();
  });
  it('applies only to its own animation and is cut to the length', () => {
    const r = { anim: 'walk', a: 0.2, b: 3 };
    expect(activeRange(r, 'run', 1)).toBeNull();
    expect(activeRange(r, 'walk', 1)).toEqual({ a: 0.2, b: 1 });
    expect(activeRange({ anim: 'walk', a: 2, b: 3 }, 'walk', 1)).toBeNull();
  });
  it('plays inside the range and wraps back to its start', () => {
    const r = { a: 0.5, b: 1 };
    let s = advance(0.9, 0.05, 2, true, r);
    expect(s.t).toBeCloseTo(0.95); expect(s.wrapped).toBe(false);
    s = advance(0.95, 0.15, 2, true, r);
    expect(s.t).toBeCloseTo(0.6); expect(s.wrapped).toBe(true);
    expect(s.spans[0]).toEqual([0.95, 1]);
    // From outside the range playback jumps to its start.
    s = advance(1.7, 0.1, 2, true, r);
    expect(s.t).toBeCloseTo(0.6); expect(s.wrapped).toBe(true);
    // Not looping stops at the range's end.
    s = advance(0.95, 0.2, 2, false, r);
    expect(s.t).toBe(1); expect(s.stopped).toBe(true);
  });
  it('without a range wraps at the animation end as before', () => {
    const s = advance(1.9, 0.2, 2, true, null);
    expect(s.t).toBeCloseTo(0.1); expect(s.wrapped).toBe(true);
    expect(advance(1.9, 0.2, 2, false, null)).toMatchObject({ t: 2, stopped: true });
  });
});
