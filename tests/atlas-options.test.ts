// Atlas options: whitespace stripping writes offsets every runtime reads back, pma is flagged, pages split at the max size.
import { describe, expect, it } from 'vitest';
import { atlasText, pack, parseAtlas, regionDraw, trimBox } from '../src/io/atlas';

function rgba(w: number, h: number, on: (x: number, y: number) => boolean) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) a[(y * w + x) * 4 + 3] = 255;
  return a;
}

describe('atlas options', () => {
  it('finds the opaque box with offsets from the bottom left', () => {
    // 10x8 image, opaque from x 2..5 and y 1..3 (top-down rows).
    const b = trimBox(rgba(10, 8, (x, y) => x >= 2 && x <= 5 && y >= 1 && y <= 3), 10, 8);
    expect(b).toEqual({ x: 2, y: 1, w: 4, h: 3, ox: 2, oy: 4 });
    expect(trimBox(new Uint8ClampedArray(16), 2, 2)).toMatchObject({ w: 1, h: 1 });
  });

  it('writes trimmed regions that read back to the same place, in both layouts', () => {
    const res = pack([{ name: 'a', w: 4, h: 3, ox: 2, oy: 4, ow: 10, oh: 8 }, { name: 'b', w: 5, h: 5 }], { padding: 1 });
    for (const style of ['4', '2'] as const) {
      const at = parseAtlas(atlasText(['p.png'], res, style, { pma: true }));
      const a = at.regions.find((r) => r.name === 'a')!, b = at.regions.find((r) => r.name === 'b')!;
      expect([a.w, a.h, a.offX, a.offY, a.origW, a.origH]).toEqual([4, 3, 2, 4, 10, 8]);
      expect([b.origW, b.origH, b.offX, b.offY]).toEqual([5, 5, 0, 0]);
      // Drawn back at the original size, the trimmed box lands at its old top-left (2, 1).
      const d = regionDraw(a);
      expect([d.m[4], d.m[5]]).toEqual([2, 1]);
      expect(at.pages[0].pma).toBe(style === '4' ? true : undefined);
    }
  });

  it('splits over pages at the max size', () => {
    const res = pack(Array.from({ length: 6 }, (_, i) => ({ name: 'r' + i, w: 60, h: 60 })), { max: 128, padding: 2 });
    expect(res.pages.length).toBe(2);
    const text = atlasText(['x_1.png', 'x_2.png'], res, '4', { filter: 'MipMapLinearLinear' });
    expect(text).toContain('filter:MipMapLinearLinear,Linear');
    expect(parseAtlas(text).regions.length).toBe(6);
  });
});

import { existsSync } from 'node:fs';
const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
describe.skipIf(!existsSync(REF))('official runtime reads our trimmed 4.x atlas', () => {
  it('has the same offsets, original size and pma', async () => {
    const spine: any = await import(/* @vite-ignore */ REF);
    const res = pack([{ name: 'a', w: 4, h: 3, ox: 2, oy: 4, ow: 10, oh: 8 }], { padding: 1 });
    const at = new spine.TextureAtlas(atlasText(['p.png'], res, '4', { pma: true }));
    const r = at.findRegion('a');
    expect([r.width, r.height, r.offsetX, r.offsetY, r.originalWidth, r.originalHeight]).toEqual([4, 3, 2, 4, 10, 8]);
    expect(at.pages[0].pma).toBe(true);
  });
});

describe('page size', () => {
  it('never goes past the max with padding', () => {
    const res = pack(Array.from({ length: 40 }, (_, i) => ({ name: 'r' + i, w: 50 + (i % 7) * 9, h: 40 + (i % 5) * 11 })), { max: 256, padding: 2 });
    for (const p of res.pages) { expect(p.w).toBeLessThanOrEqual(256); expect(p.h).toBeLessThanOrEqual(256); }
    for (const r of res.rects) { expect(r.x + r.w).toBeLessThanOrEqual(res.pages[r.page].w); expect(r.y + r.h).toBeLessThanOrEqual(res.pages[r.page].h); }
  });
});
