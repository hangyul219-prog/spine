import { describe, expect, it } from 'vitest';
import { easeCam, frameBox } from '../src/model/frame';

describe('zoom to selection', () => {
  it('centres the box and fits it with a margin', () => {
    const c = frameBox({ x0: 0, y0: 0, x1: 400, y1: 200 }, 880, 680);
    expect(c.x).toBe(200); expect(c.y).toBe(100);
    expect(c.zoom).toBeCloseTo(2, 6);
  });
  it('frames at least the minimum span, and stays within the zoom limits', () => {
    expect(frameBox({ x0: 5, y0: 5, x1: 5, y1: 5 }, 680, 680).zoom).toBeCloseTo(5, 6);
    expect(frameBox({ x0: 0, y0: 0, x1: 1, y1: 1 }, 5000, 5000).zoom).toBe(8);
    expect(frameBox({ x0: 0, y0: 0, x1: 1e7, y1: 1 }, 600, 600).zoom).toBe(0.05);
  });
  it('eases from start to end, zooming evenly', () => {
    const a = { x: 0, y: 0, zoom: 1 }, b = { x: 100, y: -50, zoom: 4 };
    expect(easeCam(a, b, 0)).toEqual(a);
    expect(easeCam(a, b, 1)).toEqual(b);
    const m = easeCam(a, b, 0.5);
    expect(m.x).toBeCloseTo(87.5, 6);
    expect(m.zoom).toBeCloseTo(Math.pow(4, 0.875), 6);
  });
});
