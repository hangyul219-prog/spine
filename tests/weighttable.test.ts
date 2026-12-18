import { describe, expect, it } from 'vitest';
import { keepLocked, removeBone, setBoneWeight, smoothWeights, weightTable, type Inf } from '../src/model/weights';

const local = (b: number, v: number): [number, number] => [b * 100 + v, 0];
const sum = (l: Inf[]) => l.reduce((s, q) => s + q.w, 0);
const mesh = (): Inf[][] => [
  [{ bone: 0, x: 0, y: 0, w: 1 }],
  [{ bone: 0, x: 0, y: 0, w: 0.5 }, { bone: 1, x: 0, y: 0, w: 0.5 }],
  [{ bone: 1, x: 0, y: 0, w: 0.75 }, { bone: 2, x: 0, y: 0, w: 0.25 }],
  [{ bone: 2, x: 0, y: 0, w: 1 }],
];

describe("Spine's Weights table", () => {
  it('lists the bones with their average share, largest value and vertex count, heaviest first', () => {
    const rows = weightTable(mesh());
    expect(rows.map((r) => r.bone)).toEqual([0, 1, 2]);
    expect(rows[0].avg).toBeCloseTo(1.5 / 4);
    expect(rows[1]).toMatchObject({ count: 2, max: 0.75 });
    expect(rows.reduce((s, r) => s + r.avg, 0)).toBeCloseTo(1);
    // Only the picked points.
    expect(weightTable(mesh(), [2]).map((r) => [r.bone, r.avg])).toEqual([[1, 0.75], [2, 0.25]]);
  });

  it('takes a bone off and gives its share to the others, or wholly to the fallback', () => {
    const ws = mesh();
    expect(removeBone(ws, 0, 1, local)).toBe(2);
    expect(ws[0]).toEqual([{ bone: 1, x: 100, y: 0, w: 1 }]);
    expect(ws[1]).toEqual([{ bone: 1, x: 0, y: 0, w: 1 }]);
    expect(weightTable(ws).some((r) => r.bone === 0)).toBe(false);
    for (const l of ws) expect(sum(l)).toBeCloseTo(1);
  });

  it('keeps locked bones exactly as they were through any tool', () => {
    const before = mesh(), after = mesh();
    // Direct set pushes bone 2 to 0.9 on vertex 1 and 2, which would squeeze bone 1.
    setBoneWeight(after, [1, 2], 2, 0.9, local);
    const kept = keepLocked(before, after, new Set([1]));
    expect(kept[2].find((q) => q.bone === 1)!.w).toBeCloseTo(0.75);
    expect(kept[2].find((q) => q.bone === 2)!.w).toBeCloseTo(0.25);
    expect(kept[1].find((q) => q.bone === 1)!.w).toBeCloseTo(0.5);
    for (const l of kept) expect(sum(l)).toBeCloseTo(1);
    // Smooth across all of it with bone 0 locked: bone 0 stays where it was.
    const tri = [0, 1, 2, 1, 2, 3];
    const sm = keepLocked(mesh(), smoothWeights(mesh(), tri, null, 1, local, 2), new Set([0]));
    for (let i = 0; i < 4; i++) expect(sm[i].find((q) => q.bone === 0)?.w ?? 0).toBeCloseTo(mesh()[i].find((q) => q.bone === 0)?.w ?? 0);
    for (const l of sm) expect(sum(l)).toBeCloseTo(1);
  });
});
