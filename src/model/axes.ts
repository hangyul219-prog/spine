/** Spine's transform axes: which way the move tool's X and Y arrows point. World is the stage, Parent is the
 * bone's parent bone (so a move changes only one of the numbers in the properties), Local is the bone itself. */
export type Axes = 'world' | 'parent' | 'local';
export const AXES: [Axes, string][] = [['world', '월드'], ['parent', '부모'], ['local', '로컬']];

/** The world transform part a bone exposes (a, b, c, d as in spine-core). */
export interface AxisBone { a: number; b: number; c: number; d: number; parent?: AxisBone | null }

const unit = (x: number, y: number, fx: number, fy: number): [number, number] => {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? [x / l, y / l] : [fx, fy];
};

/** The world directions (unit vectors, y up) of the X and Y arrows for a bone. A root bone's parent axes are the stage's. */
export function axisDirs(bone: AxisBone, axes: Axes): [[number, number], [number, number]] {
  const f = axes === 'local' ? bone : axes === 'parent' ? bone.parent ?? null : null;
  if (!f) return [[1, 0], [0, 1]];
  return [unit(f.a, f.c, 1, 0), unit(f.b, f.d, 0, 1)];
}

/** The part of a drag (dx, dy) that runs along the unit direction u, as a world offset. */
export function alongAxis(dx: number, dy: number, u: [number, number]): [number, number] {
  const t = dx * u[0] + dy * u[1];
  return [u[0] * t, u[1] * t];
}

/** The scale factor for dragging a scale handle that sat `len` from the bone along u by (dx, dy); `fine` slows it down. */
export function axisScale(len: number, dx: number, dy: number, u: [number, number], fine = 1): number {
  const t = dx * u[0] + dy * u[1];
  return 1 + (t / (len || 1)) * fine;
}
