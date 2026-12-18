// Atlas packing like Spine's texture packer: turning regions 90° to fit, packing identical pictures once, and bleed.
// Pages are drawn here pixel by pixel with the same transform the editor gives the canvas, then read back both by our
// own atlas reader and by the official runtime's, corner pixel by corner pixel.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { atlasText, bleed, footprint, pack, parseAtlas, placeTransform, regionDraw, withAliases, type PackResult } from '../src/io/atlas';
import { encodePng } from '../src/io/png';

/** A picture whose every pixel is different: id, x, y in the colour channels. */
const pic = (id: number, w: number, h: number) => ({ id, w, h, at: (x: number, y: number) => [id, x, y, 255] });

function drawPage(res: PackResult, pics: Map<string, ReturnType<typeof pic>>, page = 0) {
  const W = res.pages[page].w, H = res.pages[page].h, px = new Uint8ClampedArray(W * H * 4);
  for (const r of res.rects) {
    if (r.page !== page) continue;
    const p = pics.get(r.name)!, [a, b, c, d, e, f] = placeTransform(r);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      // The pixel's centre, through the canvas transform, lands in the centre of a page pixel.
      const X = a * (x + 0.5) + c * (y + 0.5) + e, Y = b * (x + 0.5) + d * (y + 0.5) + f;
      const i = (Math.floor(Y) * W + Math.floor(X)) * 4;
      px.set(p.at(x, y), i);
    }
  }
  return { W, H, px };
}
const get = (pg: { W: number; px: Uint8ClampedArray }, x: number, y: number) => Array.from(pg.px.subarray((y * pg.W + x) * 4, (y * pg.W + x) * 4 + 4));

function shapes() {
  const pics = new Map<string, ReturnType<typeof pic>>();
  // Long thin pieces (sleeves, strands, a spear) beside squarish ones: the case where turning pays.
  [[30, 200], [24, 180], [200, 28], [60, 60], [40, 150], [150, 40], [70, 90], [18, 220]].forEach(([w, h], i) => pics.set('p' + i, pic(i + 1, w, h)));
  return pics;
}

describe('turning regions on the page', () => {
  it('packs long pieces into less space, with nothing overlapping', () => {
    const pics = shapes(), items = [...pics].map(([name, p]) => ({ name, w: p.w, h: p.h }));
    const area = (res: PackResult) => res.pages.reduce((s, p) => s + p.w * p.h, 0);
    const flat = pack(items, { max: 256, padding: 2 }), turned = pack(items, { max: 256, padding: 2, rotate: true });
    expect(turned.rects.some((r) => r.rotated)).toBe(true);
    expect(area(turned)).toBeLessThan(area(flat));
    for (const a of turned.rects) {
      const [aw, ah] = footprint(a);
      expect(a.x + aw).toBeLessThanOrEqual(turned.pages[a.page].w);
      expect(a.y + ah).toBeLessThanOrEqual(turned.pages[a.page].h);
      for (const b of turned.rects) {
        if (a === b || a.page !== b.page) continue;
        const [bw, bh] = footprint(b);
        expect(a.x + aw <= b.x || b.x + bw <= a.x || a.y + ah <= b.y || b.y + bh <= a.y).toBe(true);
      }
    }
  });

  it('draws turned regions so our reader gets every picture back exactly, in both atlas layouts', () => {
    const pics = shapes();
    const res = pack([...pics].map(([name, p]) => ({ name, w: p.w, h: p.h })), { max: 256, padding: 2, rotate: true });
    const pg = drawPage(res, pics);
    for (const style of ['4', '2'] as const) {
      const at = parseAtlas(atlasText(['p.png'], res, style));
      for (const r of at.regions) {
        const p = pics.get(r.name)!;
        expect([r.origW, r.origH]).toEqual([p.w, p.h]);
        expect(r.degrees).toBe(res.rects.find((q) => q.name === r.name)!.rotated ? 90 : 0);
        // regionDraw's transform takes page pixels back to the picture: invert it for each picture pixel.
        const d = regionDraw(r), [a, b, c, dd, e, f] = d.m, det = a * dd - b * c;
        for (const [x, y] of [[0, 0], [p.w - 1, 0], [0, p.h - 1], [p.w - 1, p.h - 1], [p.w >> 1, p.h >> 1]]) {
          const X = x + 0.5 - e, Y = y + 0.5 - f, u = (dd * X - c * Y) / det, v = (a * Y - b * X) / det;
          expect(get(pg, Math.floor(d.sx + u), Math.floor(d.sy + v))).toEqual(p.at(x, y));
        }
      }
    }
  });
});

const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
describe.skipIf(!existsSync(REF))('the official runtime reads turned regions where we drew them', () => {
  it('maps every corner of every picture to the right page pixel, 4.x and 2.x layouts', async () => {
    const spine: any = await import(/* @vite-ignore */ REF);
    const pics = shapes();
    const res = pack([...pics].map(([name, p]) => ({ name, w: p.w, h: p.h })), { max: 256, padding: 2, rotate: true });
    const pg = drawPage(res, pics);
    for (const style of ['4', '2'] as const) {
      const atlas = new spine.TextureAtlas(atlasText(['p.png'], res, style));
      for (const [name, p] of pics) {
        const r = atlas.findRegion(name);
        // The official RegionAttachment's corner order is BL, UL, UR, BR; for a region turned 90° it gives
        // BL (u2, v2), UL (u, v2), UR (u, v), BR (u2, v); upright BL (u, v2), UL (u, v), UR (u2, v), BR (u2, v2).
        const corners: [number, number, number, number][] = r.degrees === 90
          ? [[r.u2, r.v2, 0, p.h - 1], [r.u, r.v2, 0, 0], [r.u, r.v, p.w - 1, 0], [r.u2, r.v, p.w - 1, p.h - 1]]
          : [[r.u, r.v2, 0, p.h - 1], [r.u, r.v, 0, 0], [r.u2, r.v, p.w - 1, 0], [r.u2, r.v2, p.w - 1, p.h - 1]];
        for (const [u, v, x, y] of corners) {
          // Half a pixel inside the corner.
          const px = u * pg.W + (u === r.u ? 0.5 : -0.5), py = v * pg.H + (v === r.v ? 0.5 : -0.5);
          expect(get(pg, Math.floor(px), Math.floor(py))).toEqual(p.at(x, y));
        }
        expect(r.degrees).toBe(res.rects.find((q) => q.name === name)!.rotated ? 90 : 0);
      }
    }
  });
});

describe('identical pictures and bleed', () => {
  it('lists an alias at the same place as the picture it copies', () => {
    const res = withAliases(pack([{ name: 'eye', w: 10, h: 6 }, { name: 'brow', w: 12, h: 3 }], { padding: 1 }), new Map([['eye-2', 'eye']]));
    const at = parseAtlas(atlasText(['p.png'], res, '2'));
    const a = at.regions.find((r) => r.name === 'eye')!, b = at.regions.find((r) => r.name === 'eye-2')!;
    expect([b.x, b.y, b.w, b.h]).toEqual([a.x, a.y, a.w, a.h]);
  });

  it('gives clear pixels the colour of the nearest picture pixel and keeps them clear', () => {
    // A red square in the middle of a 9x9 clear page, a blue one in the corner.
    const w = 9, h = 9, px = new Uint8ClampedArray(w * h * 4);
    const set = (x: number, y: number, c: number[]) => px.set(c, (y * w + x) * 4);
    for (let y = 3; y <= 5; y++) for (let x = 3; x <= 5; x++) set(x, y, [255, 0, 0, 255]);
    set(0, 0, [0, 0, 255, 255]);
    bleed(px, w, h);
    const at = (x: number, y: number) => Array.from(px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
    expect(at(4, 2)).toEqual([255, 0, 0, 0]);
    expect(at(6, 4)).toEqual([255, 0, 0, 0]);
    expect(at(1, 0)).toEqual([0, 0, 255, 0]);
    expect(at(4, 4)).toEqual([255, 0, 0, 255]);
    expect(at(8, 8)[3]).toBe(0);
    expect(at(8, 8)[0]).toBeGreaterThan(200);
  });

  it('writes a PNG that keeps the colour under clear pixels', async () => {
    const w = 5, h = 3, px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) px.set([i * 10, 255 - i * 10, (i * 37) & 255, i % 2 ? 0 : 200], i * 4);
    const png = await encodePng(px, w, h);
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // Unpack the IDAT and undo the filters.
    const v = new DataView(png.buffer, png.byteOffset);
    let o = 8, idat: Uint8Array | null = null;
    while (o < png.length) { const n = v.getUint32(o), t = String.fromCharCode(...png.subarray(o + 4, o + 8)); if (t === 'IDAT') idat = png.slice(o + 8, o + 8 + n); o += 12 + n; }
    const raw = new Uint8Array(await new Response(new Blob([idat! as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let i = 0; i < w * 4; i++) {
      const f = raw[y * (w * 4 + 1)], b = raw[y * (w * 4 + 1) + 1 + i];
      out[y * w * 4 + i] = f === 2 && y > 0 ? (b + out[(y - 1) * w * 4 + i]) & 255 : b;
    }
    expect(Array.from(out)).toEqual(Array.from(px));
  });
});
