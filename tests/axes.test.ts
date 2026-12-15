import { describe, expect, it } from 'vitest';
import { alongAxis, axisDirs, axisScale } from '../src/model/axes';

const rot = (deg: number, sx = 1, sy = 1, parent: any = null) => {
  const r = (deg * Math.PI) / 180;
  return { a: Math.cos(r) * sx, b: -Math.sin(r) * sy, c: Math.sin(r) * sx, d: Math.cos(r) * sy, parent };
};

describe('transform axes', () => {
  it('points the arrows along the stage, the parent or the bone', () => {
    const parent = rot(90), bone = rot(135, 2, 1, parent);
    expect(axisDirs(bone, 'world')).toEqual([[1, 0], [0, 1]]);
    const [px, py] = axisDirs(bone, 'parent');
    expect(px[0]).toBeCloseTo(0); expect(px[1]).toBeCloseTo(1);
    expect(py[0]).toBeCloseTo(-1); expect(py[1]).toBeCloseTo(0);
    const [lx] = axisDirs(bone, 'local');
    expect(lx[0]).toBeCloseTo(-Math.SQRT1_2); expect(lx[1]).toBeCloseTo(Math.SQRT1_2);
    // A root bone's parent axes are the stage's; a mirrored bone's X arrow points the way its X grows.
    expect(axisDirs(rot(30), 'parent')).toEqual([[1, 0], [0, 1]]);
    { const [m] = axisDirs(rot(0, -1, 1), 'local'); expect(m[0]).toBeCloseTo(-1); expect(m[1]).toBeCloseTo(0); }
  });

  it('keeps only the part of a drag along the arrow', () => {
    expect(alongAxis(10, 7, [1, 0])).toEqual([10, 0]);
    const [x, y] = alongAxis(3, 1, [Math.SQRT1_2, Math.SQRT1_2]);
    expect(x).toBeCloseTo(2); expect(y).toBeCloseTo(2);
  });

  it('scales by how far the handle moved along its axis', () => {
    expect(axisScale(50, 25, 40, [1, 0])).toBeCloseTo(1.5);
    expect(axisScale(50, -25, 0, [1, 0])).toBeCloseTo(0.5);
    expect(axisScale(50, 25, 0, [1, 0], 0.2)).toBeCloseTo(1.1);
  });
});
