import { describe, expect, it } from 'vitest';
import { autoWeights, delaunay, gridMesh, outlineMesh, readWeights, triangulate } from '../src/model/mesh';
import { curveAt, deleteKeys, moveKeys, setCurve, setKey } from '../src/model/keys';
import { sample } from '../src/pose/curve';
import type { Key } from '../src/model/doc';

describe('mesh', () => {
  it('triangulates a square grid into 2 triangles per cell', () => {
    const pts: number[] = [];
    for (let y = 0; y <= 3; y++) for (let x = 0; x <= 3; x++) pts.push(x, y);
    expect(delaunay(pts).length / 3).toBe(18);
  });

  it('builds a grid mesh with the outline first', () => {
    const m = gridMesh({ width: 100, height: 50 }, 4, 2);
    expect(m.hull).toBe(12);
    expect(m.uvs.length / 2).toBe(15);
    expect(m.triangles.length / 3).toBe(16);
    // First vertex is the top-left corner: uv (0,0) → local (-50, 25)
    expect(m.vertices.slice(0, 2)).toEqual([-50, 25]);
  });

  it('keeps triangles inside a concave outline', () => {
    // L shape
    const uvs = [0, 0, 1, 0, 1, 0.5, 0.5, 0.5, 0.5, 1, 0, 1];
    const tris = triangulate(uvs, 6);
    expect(tris.length / 3).toBe(4);
  });

  it('traces an outline around opaque pixels', () => {
    const w = 64, h = 64;
    const alpha = (x: number, y: number) => ((x - 32) ** 2 + (y - 32) ** 2 < 20 ** 2 ? 255 : 0);
    const m = outlineMesh({ width: w, height: h }, w, h, alpha, 10, 3);
    expect(m.hull).toBeGreaterThanOrEqual(6);
    expect(m.triangles.length).toBeGreaterThan(0);
    for (let i = 0; i < m.hull; i++) {
      const u = m.uvs[i * 2] * w - 32, v = m.uvs[i * 2 + 1] * h - 32;
      expect(Math.hypot(u, v)).toBeGreaterThan(16);
      expect(Math.hypot(u, v)).toBeLessThan(32);
    }
  });

  it('weights sum to one and pick the near bone', () => {
    const m = gridMesh({ width: 100, height: 20 }, 4, 1);
    const bones = [
      { index: 1, a: 1, b: 0, c: 0, d: 1, worldX: -50, worldY: 0, length: 50 },
      { index: 2, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0, length: 50 },
    ];
    m.vertices = autoWeights(m, (i) => [m.vertices[i * 2], m.vertices[i * 2 + 1]], bones);
    const ws = readWeights(m);
    for (const inf of ws) expect(inf.reduce((s, q) => s + q.w, 0)).toBeCloseTo(1, 3);
    const left = ws[0]; // uv (0,0) is x = -50
    expect(left.sort((p, q) => q.w - p.w)[0].bone).toBe(1);
  });
});

describe('keys', () => {
  const val = (k: Key) => (k.value as number) ?? 0;
  it('keeps an ease when a key value changes', () => {
    const keys: Key[] = [];
    setKey(keys, 'rotate', 0, { value: 0 });
    setKey(keys, 'rotate', 1, { value: 90 });
    setCurve(keys, 'rotate', 0, [0.25, 0, 0.75, 1]);
    const mid = sample(keys, 0.5, 0, val);
    expect(mid).toBeCloseTo(45, 3);
    setKey(keys, 'rotate', 1, { value: 180 });
    expect(sample(keys, 0.5, 0, val)).toBeCloseTo(90, 3);
    expect(curveAt(keys, 'rotate', 0)).toEqual([0.25, 0, 0.75, 1]);
    expect(sample(keys, 0.25, 0, val)).toBeLessThan(45);
  });

  it('moves and deletes keys, keeping curves valid', () => {
    const keys: Key[] = [];
    setKey(keys, 'translate', 0, { x: 0, y: 0 });
    setKey(keys, 'translate', 1, { x: 10, y: 0 });
    setCurve(keys, 'translate', 0, [0.5, 0, 0.5, 1]);
    moveKeys(keys, 'translate', [1], 1);
    expect(keys[1].time).toBe(2);
    const c = keys[0].curve as number[];
    expect(c[0]).toBeCloseTo(1); expect(c[2]).toBeCloseTo(1);
    setKey(keys, 'translate', 0.5, { x: 3, y: 0 });
    expect(keys.map((k) => k.time ?? 0)).toEqual([0, 0.5, 2]);
    deleteKeys(keys, 'translate', [0.5]);
    expect(keys).toHaveLength(2);
  });
});
