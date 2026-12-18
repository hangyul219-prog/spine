import { describe, expect, it } from 'vitest';
import { sculptPoints } from '../src/editor/meshtools';
import { neighbours } from '../src/model/weights';

// A 5x5 grid, 10 apart, centred on the origin, with two triangles per cell.
function grid() {
  const p: number[] = [], tris: number[] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) p.push((x - 2) * 10, (y - 2) * 10);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const i = y * 5 + x; tris.push(i, i + 1, i + 5, i + 1, i + 6, i + 5); }
  return { p: Float32Array.from(p), nb: neighbours(tris, 25).map((s) => [...s]) };
}
const at = (p: Float32Array, i: number) => [p[i * 2], p[i * 2 + 1]];

describe('mesh sculpt brush', () => {
  it('push moves the centre with the mouse and leaves points outside the brush', () => {
    const { p, nb } = grid();
    sculptPoints(p, 'push', 0, 0, 4, 0, 15, 0.08, false, nb);
    expect(at(p, 12)).toEqual([4, 0]);
    expect(at(p, 13)[0]).toBeGreaterThan(10); expect(at(p, 13)[0]).toBeLessThan(14);
    expect(at(p, 0)).toEqual([-20, -20]);
  });
  it('inflate pushes out, alt pulls in without crossing the centre, and the centre point stays', () => {
    const { p, nb } = grid();
    sculptPoints(p, 'inflate', 0, 0, 0, 0, 25, 0.5, false, nb);
    expect(at(p, 13)[0]).toBeGreaterThan(10); expect(at(p, 13)[1]).toBeCloseTo(0);
    expect(at(p, 12)).toEqual([0, 0]);
    const q = grid().p;
    for (let k = 0; k < 40; k++) sculptPoints(q, 'inflate', 0, 0, 0, 0, 25, 1, true, nb);
    expect(at(q, 13)[0]).toBeGreaterThan(0); expect(at(q, 13)[0]).toBeLessThan(10);
  });
  it('smooth pulls a spike back toward its neighbours', () => {
    const { p, nb } = grid();
    p[12 * 2 + 1] = 12; // a bump in the middle
    for (let k = 0; k < 10; k++) sculptPoints(p, 'smooth', 0, 0, 0, 0, 30, 0.25, false, nb);
    expect(Math.abs(p[12 * 2 + 1])).toBeLessThan(3);
  });
});
