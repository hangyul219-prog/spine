// Set Parent, as in Spine: give bones a new parent without moving them. Each bone keeps its setup world
// transform exactly (rotation, scale and shear included, whatever the parents' scale or the bone's inherit mode),
// solved against the runtime's own world transform so the answer is exact (the runtime's updateAppliedTransform
// drops scale under shear and turns reflections into 180° shears).

import type { SpineDoc } from './doc';
import { descendants, sortBones } from './ops';
import { Skeleton } from '../pose/skeleton';

const r4 = (v: number) => { const r = Math.round(v * 1e4) / 1e4; return Object.is(r, -0) ? 0 : r; };

export type ReparentResult = { ok: true; moved: string[] } | { ok: false; why: string };

/** Which of `names` can move under `parent`: not the root, not the parent itself, not already its child. */
export function reparentCheck(doc: SpineDoc, names: string[], parent: string): ReparentResult {
  if (!doc.bones.some((b) => b.name === parent)) return { ok: false, why: '그 뼈를 찾지 못했어요.' };
  const root = doc.bones[0]?.name;
  const moved = names.filter((n, i) => names.indexOf(n) === i && n !== root && n !== parent && doc.bones.some((b) => b.name === n));
  for (const n of moved) if (descendants(doc, n).has(parent)) return { ok: false, why: `${n} 아래에 있는 뼈를 ${n}의 부모로 삼을 수는 없어요.` };
  const todo = moved.filter((n) => doc.bones.find((b) => b.name === n)?.parent !== parent);
  return todo.length ? { ok: true, moved: todo } : { ok: false, why: names.includes(root) && moved.length === 0 ? '맨 위 뼈는 부모를 바꿀 수 없어요.' : '이미 그 뼈 아래에 있어요.' };
}

/** Moves `names` under `parent`, keeping where each one sits in the setup pose. */
export function reparentBones(doc: SpineDoc, names: string[], parent: string): ReparentResult {
  const check = reparentCheck(doc, names, parent);
  if (!check.ok) return check;
  // Setup world transforms from the bones alone (constraints don't move the setup pose's data).
  const sk = new Skeleton(doc);
  for (const b of sk.bones) { b.setToSetup(); b.resetApplied(); b.update(); }
  const target = sk.boneByName.get(parent)!;
  for (const n of check.moved) {
    const b = sk.boneByName.get(n)!, d = doc.bones.find((x) => x.name === n)!;
    b.parent = target;
    // Position goes through the parent's whole matrix, whatever the inherit mode.
    const pid = 1 / (target.a * target.d - target.b * target.c), dx = b.worldX - target.worldX, dy = b.worldY - target.worldY;
    const x = (dx * target.d - dy * target.b) * pid, y = (dy * target.a - dx * target.c) * pid;
    const [rot, sx, sy, shy] = solveLocal(b, [b.a, b.b, b.c, b.d]);
    d.parent = parent;
    const set = (k: 'x' | 'y' | 'rotation' | 'shearY', v: number) => { const r = r4(v); if (r) d[k] = r; else delete d[k]; };
    const one = (k: 'scaleX' | 'scaleY', v: number) => { const r = r4(v); if (r !== 1) d[k] = r; else delete d[k]; };
    set('x', x); set('y', y); set('rotation', rot); set('shearY', shy); delete d.shearX;
    one('scaleX', sx); one('scaleY', sy);
  }
  sortBones(doc);
  return check;
}

type Solvable = { a: number; b: number; c: number; d: number; parent: { a: number; b: number; c: number; d: number } | null;
  updateWorldTransformWith(x: number, y: number, r: number, sx: number, sy: number, shx: number, shy: number): void };

/** Rotation, scale X, scale Y and shear Y that give `want` as the bone's world matrix under its (new) parent. */
export function solveLocal(b: Solvable, want: number[]): number[] {
  const P = b.parent!, det = P.a * P.d - P.b * P.c;
  // Start from the exact answer for a normal bone: the local matrix is the parent's inverse times the world one.
  const la = (P.d * want[0] - P.b * want[2]) / det, lb = (P.d * want[1] - P.b * want[3]) / det;
  const lc = (P.a * want[2] - P.c * want[0]) / det, ld = (P.a * want[3] - P.c * want[1]) / det;
  let p = decompose(la, lb, lc, ld);
  const world = (q: number[]) => { b.updateWorldTransformWith(0, 0, q[0], q[1], q[2], 0, q[3]); return [b.a - want[0], b.b - want[1], b.c - want[2], b.d - want[3]]; };
  // Other inherit modes bend that map, so polish with Newton steps on the runtime's own world transform.
  for (let it = 0; it < 40; it++) {
    const f = world(p);
    if (Math.max(...f.map(Math.abs)) < 1e-10) break;
    const J: number[][] = [[], [], [], []];
    for (let k = 0; k < 4; k++) {
      const h = k === 0 || k === 3 ? 1e-5 : 1e-7, q = p.slice(); q[k] += h;
      const g = world(q);
      for (let r = 0; r < 4; r++) J[r][k] = (g[r] - f[r]) / h;
    }
    const step = solve4(J, f.map((v) => -v));
    if (!step) break;
    const next = p.map((v, i) => v + step[i]);
    // Take the step only if it helps; otherwise half of it.
    const err = (q: number[]) => Math.max(...world(q).map(Math.abs));
    let t = 1, cand = next;
    while (t > 1 / 64 && err(cand) > Math.max(...f.map(Math.abs))) { t /= 2; cand = p.map((v, i) => v + step[i] * t); }
    p = cand;
  }
  world(p);
  p[0] = ((p[0] % 360) + 540) % 360 - 180;
  p[3] = ((p[3] % 360) + 540) % 360 - 180;
  return p;
}

/** Exact local values for a matrix whose X column is the bone's direction: rotation, scales and Y shear. */
function decompose(a: number, b: number, c: number, d: number): number[] {
  const sx = Math.hypot(a, c), det = a * d - b * c, sign = det < 0 ? -1 : 1;
  if (sx < 1e-9) return [90 - Math.atan2(d, b) * 180 / Math.PI, 0, Math.hypot(b, d), 0];
  const rot = Math.atan2(c, a) * 180 / Math.PI;
  const sy = sign * Math.hypot(b, d);
  const shy = Math.atan2(d * sign, b * sign) * 180 / Math.PI - rot - 90;
  return [rot, sx, sy, shy];
}

function solve4(A: number[][], y: number[]): number[] | null {
  const n = 4, M = A.map((r, i) => [...r, y[i]]);
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[m][i])) m = r;
    if (Math.abs(M[m][i]) < 1e-14) return null;
    [M[i], M[m]] = [M[m], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const k = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
