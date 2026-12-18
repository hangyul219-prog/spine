import { describe, expect, it } from 'vitest';
import { denseOutlineMesh, outlineMesh, pointInPolygon } from '../src/model/mesh';

describe('a dense outline mesh for pieces that bend', () => {
  it('fills a long limb with inside points along its length, away from the outline', () => {
    const w = 40, h = 160;
    const alpha = (x: number, y: number) => (x >= 4 && x < 36 && y >= 4 && y < 156 ? 255 : 0);
    const r = { x: 0, y: 0, width: w, height: h } as any;
    const plain = outlineMesh(r, w, h, alpha, 14, 3);
    const dense = denseOutlineMesh(r, w, h, alpha, 12);
    const hull = dense.hull!;
    const inside = dense.uvs.length / 2 - hull;
    expect(inside).toBeGreaterThan(plain.uvs.length / 2 - plain.hull!);
    expect(inside).toBeGreaterThanOrEqual(10);
    const poly = dense.uvs.slice(0, hull * 2);
    const ys = new Set<number>();
    for (let i = hull; i < dense.uvs.length / 2; i++) {
      expect(pointInPolygon(dense.uvs[i * 2], dense.uvs[i * 2 + 1], poly)).toBe(true);
      ys.add(Math.round(dense.uvs[i * 2 + 1] * h / 12));
    }
    // Rows of points down the whole length, so any joint along it has vertices to bend.
    expect(ys.size).toBeGreaterThanOrEqual(10);
    expect(dense.triangles.length / 3).toBeGreaterThan(inside);
  });
});
