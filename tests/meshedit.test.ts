import { describe, expect, it } from 'vitest';
import { addMeshVertex, deformSizes, deleteMeshVertices, fillMesh, remapDeforms } from '../src/model/meshedit';
import { pruneWeights, setBoneWeight, smoothWeights, swapBones, type Inf } from '../src/model/weights';
import { readWeights, writeWeights } from '../src/model/mesh';

const ident = (index: number) => ({ index, worldToLocal: (x: number, y: number) => [x, y] as [number, number] });
// A 100x100 square, four outline vertices, unweighted, the slot bone at the origin.
const square = () => ({ type: 'mesh', uvs: [0, 1, 1, 1, 1, 0, 0, 0], vertices: [0, 0, 100, 0, 100, 100, 0, 100], triangles: [0, 1, 2, 0, 2, 3], hull: 4 } as any);
const ctx = (m: any) => ({ world: m.vertices.slice(), bones: [ident(0), ident(1)], slotBone: ident(0) });

describe('mesh editing', () => {
  it('adds an inner vertex with interpolated uv', () => {
    const m = square();
    const r = addMeshVertex(m, ctx(m), 50, 50)!;
    expect(r.index).toBe(4);
    expect(m.hull).toBe(4);
    expect(m.uvs.slice(8)).toEqual([0.5, 0.5]);
    expect(m.vertices.slice(8)).toEqual([50, 50]);
    expect(m.triangles.length).toBe(12);
  });
  it('adds an outside vertex into the outline', () => {
    const m = square();
    const r = addMeshVertex(m, ctx(m), 50, -20)!;
    expect(m.hull).toBe(5);
    expect(r.index).toBe(1); // between vertex 0 (0,0) and 1 (100,0)
    expect(m.vertices.slice(2, 4)).toEqual([50, -20]);
  });
  it('deletes vertices but keeps at least 3 on the outline', () => {
    const m = square();
    addMeshVertex(m, ctx(m), 50, 50);
    const keep = deleteMeshVertices(m, ctx(m), new Set([4]))!;
    expect(keep).toEqual([0, 1, 2, 3]);
    expect(deleteMeshVertices(m, ctx(m), new Set([0, 1]))).toBeNull();
  });
  it('fills the inside and keeps outline vertices first', () => {
    const m = square();
    const added = fillMesh(m, ctx(m), 25);
    expect(added.length).toBeGreaterThan(4);
    expect(m.hull).toBe(4);
    expect(m.vertices.slice(0, 8)).toEqual([0, 0, 100, 0, 100, 100, 0, 100]);
  });
  it('moves deform keys with the vertices', () => {
    const m = square();
    const doc: any = { animations: { a: { attachments: { default: { s: { m: { deform: [{ time: 0, vertices: [1, 1, 2, 2, 3, 3, 4, 4] }] } } } } } } };
    const before = deformSizes(m);
    const r = addMeshVertex(m, ctx(m), 50, -20)!;
    remapDeforms(doc, 'default', 's', 'm', before, deformSizes(m), r.from);
    expect(doc.animations.a.attachments.default.s.m.deform[0].vertices).toEqual([1, 1, 0, 0, 2, 2, 3, 3, 4, 4]);
  });
  it('weighted mesh: new vertex mixes neighbours weights', () => {
    const m = square();
    const ws: Inf[][] = [0, 1, 2, 3].map((i) => [{ bone: i < 2 ? 0 : 1, x: m.vertices[i * 2], y: m.vertices[i * 2 + 1], w: 1 }]);
    m.vertices = writeWeights(ws);
    addMeshVertex(m, { world: [0, 0, 100, 0, 100, 100, 0, 100], bones: [ident(0), ident(1)], slotBone: ident(0) }, 50, 50);
    const w = readWeights(m)[4];
    expect(w.length).toBe(2);
    expect(w.reduce((s, q) => s + q.w, 0)).toBeCloseTo(1, 4);
  });
});

describe('weight tools', () => {
  const local = () => [0, 0] as [number, number];
  const mk = (): Inf[][] => [[{ bone: 0, x: 0, y: 0, w: 1 }], [{ bone: 0, x: 0, y: 0, w: 0.97 }, { bone: 1, x: 0, y: 0, w: 0.02 }, { bone: 2, x: 0, y: 0, w: 0.01 }], [{ bone: 1, x: 0, y: 0, w: 1 }]];
  it('prune drops small weights and normalizes', () => {
    const ws = mk();
    expect(pruneWeights(ws, 0.05, 4)).toBe(2);
    expect(ws[1]).toEqual([{ bone: 0, x: 0, y: 0, w: 1 }]);
  });
  it('smooth blends toward neighbours', () => {
    const out = smoothWeights([[{ bone: 0, x: 0, y: 0, w: 1 }], [{ bone: 0, x: 0, y: 0, w: 1 }], [{ bone: 1, x: 0, y: 0, w: 1 }]], [0, 1, 2], [0], 1, local);
    expect(out[0].find((q) => q.bone === 1)!.w).toBeCloseTo(0.5, 4);
  });
  it('set and swap', () => {
    const ws = mk();
    setBoneWeight(ws, [0], 1, 0.25, local);
    expect(ws[0].find((q) => q.bone === 1)!.w).toBeCloseTo(0.25, 4);
    expect(swapBones(ws, 1, 2, local)).toBe(3);
    expect(ws[2]).toEqual([{ bone: 2, x: 0, y: 0, w: 1 }]);
  });
});
