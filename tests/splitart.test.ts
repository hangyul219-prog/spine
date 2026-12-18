import { describe, expect, it } from 'vitest';
import { pieceOrder, splitByBones, type Piece } from '../src/model/splitart';

// A 100x100 picture: a torso bar (x 40..60, y 10..90) and an arm bar to the right (x 60..95, y 30..40).
function stick() {
  const w = 100, h = 100, d = new Uint8ClampedArray(w * h * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number, c: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(c, (y * w + x) * 4); };
  fill(40, 10, 60, 90, [200, 50, 50, 255]);
  fill(60, 30, 95, 40, [50, 50, 200, 255]);
  return { d, w, h };
}
// World = pixels with y up: pixel (0,0) at world (0, 100).
const place = { origin: [0, 100] as [number, number], u: [1, 0] as [number, number], v: [0, -1] as [number, number] };

describe('split one picture by bones', () => {
  it('gives each bone the pixels nearest to it, with a band of overlap at the joint', () => {
    const { d, w, h } = stick();
    const pieces = splitByBones(d, w, h, [
      { name: 'torso', x0: 50, y0: 10, x1: 50, y1: 90 },
      { name: 'arm', x0: 60, y0: 65, x1: 95, y1: 65 },
    ], { ...place, overlap: 4 });
    const torso = pieces.find((p) => p.bone === 'torso')!, arm = pieces.find((p) => p.bone === 'arm')!;
    // Torso keeps its bar (the shoulder corner goes to the arm, which starts there).
    expect(torso.x).toBeLessThanOrEqual(40); expect(torso.y).toBeLessThanOrEqual(10); expect(torso.y + torso.h).toBeGreaterThanOrEqual(90);
    expect(torso.x + torso.w).toBeGreaterThanOrEqual(60); expect(torso.x + torso.w).toBeLessThan(66);
    // Some pixels belong to both pieces: the overlap that hides a gap when the arm turns.
    const has = (p: typeof torso, x: number, y: number) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h && p.data[((y - p.y) * p.w + x - p.x) * 4 + 3] > 0;
    let both = 0;
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) if (has(torso, x, y) && has(arm, x, y)) both++;
    expect(both).toBeGreaterThan(20);
    // The arm piece is the arm bar, starting a little inside the torso.
    expect(arm.x).toBeLessThan(60); expect(arm.x).toBeGreaterThan(50);
    expect(arm.x + arm.w).toBeGreaterThanOrEqual(95); expect(arm.y).toBeLessThanOrEqual(30); expect(arm.y + arm.h).toBeLessThanOrEqual(52);
    // Pixels copy straight across, and outside the piece stays clear.
    const px = (p: typeof arm, x: number, y: number) => Array.from(p.data.slice(((y - p.y) * p.w + x - p.x) * 4, ((y - p.y) * p.w + x - p.x) * 4 + 4));
    expect(px(arm, 80, 35)).toEqual([50, 50, 200, 255]);
    expect(px(torso, 50, 50)).toEqual([200, 50, 50, 255]);
    expect(px(arm, arm.x + 1, arm.y + arm.h - 1)[3]).toBe(0);
  });

  it('drops a bone that owns almost nothing and gives its pixels to the others', () => {
    const { d, w, h } = stick();
    const pieces = splitByBones(d, w, h, [
      { name: 'torso', x0: 50, y0: 10, x1: 50, y1: 90 },
      { name: 'arm', x0: 60, y0: 65, x1: 95, y1: 65 },
      { name: 'far', x0: 500, y0: 500, x1: 510, y1: 500 },
    ], { ...place, minShare: 0.01 });
    expect(pieces.map((p) => p.bone).sort()).toEqual(['arm', 'torso']);
  });

  it('keeps a limb painted over the body apart from the body, and fills what it hides', () => {
    // Torso bar x 20..70, y 10..90 (red); an arm hanging over its front, x 55..65, y 20..80 (blue), from a shoulder at the top.
    const w = 100, h = 100, d = new Uint8ClampedArray(w * h * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number, c: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(c, (y * w + x) * 4); };
    fill(20, 10, 70, 90, [200, 50, 50, 255]);
    fill(55, 20, 65, 80, [50, 50, 200, 255]);
    const segs = [{ name: 'torso', x0: 45, y0: 10, x1: 45, y1: 90 }, { name: 'arm', x0: 60, y0: 80, x1: 60, y1: 20 }];
    const pieces = splitByBones(d, w, h, segs, { ...place, overlap: 4, order: ['torso', 'arm'] });
    const torso = pieces.find((p) => p.bone === 'torso')!, arm = pieces.find((p) => p.bone === 'arm')!;
    const px = (p: typeof arm, x: number, y: number) => x < p.x || y < p.y || x >= p.x + p.w || y >= p.y + p.h ? [0, 0, 0, 0] : Array.from(p.data.slice(((y - p.y) * p.w + x - p.x) * 4, ((y - p.y) * p.w + x - p.x) * 4 + 4));
    // The arm is the blue bar: no red stripe beside it in the middle, only near the shoulder joint.
    expect(px(arm, 60, 50)).toEqual([50, 50, 200, 255]);
    expect(px(arm, 52, 50)[3]).toBe(0);
    expect(px(arm, 67, 50)[3]).toBe(0);
    // The torso is whole and red where the arm lay, so it shows no hole once the arm swings away.
    expect(px(torso, 60, 50)).toEqual([200, 50, 50, 255]);
    expect(px(torso, 67, 50)).toEqual([200, 50, 50, 255]);
    // Without colour regions the arm takes the middle of the torso as plain nearest-bone cutting would.
    const plain = splitByBones(d, w, h, segs, { ...place, overlap: 4, regionTol: 0 }).find((p) => p.bone === 'arm')!;
    expect(px(plain, 67, 50)[3]).toBe(255);
  });

  it('gives a bare hand its skin though the face has the same skin, and leaves a far arm behind the body', () => {
    const w = 100, h = 100, d = new Uint8ClampedArray(w * h * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number, c: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(c, (y * w + x) * 4); };
    const skin = [235, 200, 160, 255];
    fill(30, 5, 70, 35, skin); // face
    fill(35, 35, 65, 95, [200, 50, 50, 255]); // body
    fill(62, 40, 69, 70, [50, 50, 200, 255]); // near sleeve over the body's edge
    fill(62, 70, 69, 80, skin); // bare near hand
    const segs = [
      { name: 'head', x0: 50, y0: 65, x1: 50, y1: 95, group: 'body' },
      { name: 'torso', x0: 50, y0: 5, x1: 50, y1: 65, group: 'body' },
      { name: 'back-arm', x0: 52, y0: 60, x1: 52, y1: 30, group: 'back-arm' }, // behind the body, all hidden
      { name: 'front-arm', x0: 65.5, y0: 60, x1: 65.5, y1: 30, group: 'front-arm' },
      { name: 'front-hand', x0: 65.5, y0: 30, x1: 65.5, y1: 20, group: 'front-arm' },
    ];
    const pieces = splitByBones(d, w, h, segs, { ...place, overlap: 4, order: ['back-arm', 'torso', 'head', 'front-arm', 'front-hand'] });
    const get = (b: string) => pieces.find((p) => p.bone === b);
    const px = (p: Piece | undefined, x: number, y: number) => !p || x < p.x || y < p.y || x >= p.x + p.w || y >= p.y + p.h ? [0, 0, 0, 0] : Array.from(p.data.slice(((y - p.y) * p.w + x - p.x) * 4, ((y - p.y) * p.w + x - p.x) * 4 + 4));
    expect(px(get('front-hand'), 65, 76)).toEqual(skin);
    expect(px(get('head'), 65, 76)[3]).toBe(0);
    expect(px(get('head'), 50, 20)).toEqual(skin);
    // The far arm lies over the body's colours, which the body in front shows: it gets nothing.
    expect(get('back-arm')).toBeUndefined();
    expect(px(get('front-arm'), 65, 50)).toEqual([50, 50, 200, 255]);
  });

  it('orders far limbs, then the body with hair behind the head, then near limbs with the arm over the leg', () => {
    const bones = ['hip', 'torso', 'head', 'hair1', 'back-upper-arm', 'front-upper-arm', 'back-thigh', 'front-thigh'];
    expect(pieceOrder(bones, bones)).toEqual(['back-upper-arm', 'back-thigh', 'hair1', 'hip', 'torso', 'head', 'front-thigh', 'front-upper-arm']);
  });
});
