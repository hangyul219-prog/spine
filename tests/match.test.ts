import { describe, expect, it } from 'vitest';
import { matchAll, matchPiece, type Raster } from '../src/model/match';

/** A picture with a few coloured, patterned blobs on transparency, and pieces cut from it (some turned or scaled). */
function blob(w: number, h: number, seed: number): Raster {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x - w / 2) / (w / 2), v = (y - h / 2) / (h / 2);
    if (u * u + v * v > 1) continue;
    const i = (y * w + x) * 4;
    rgba[i] = (seed * 70 + x * 3) & 255; rgba[i + 1] = (seed * 40 + y * 5) & 255; rgba[i + 2] = ((x ^ y) * 7 + seed * 30) & 255; rgba[i + 3] = 255;
  }
  return { w, h, rgba };
}
function paste(dst: Raster, src: Raster, cx: number, cy: number, deg = 0, s = 1) {
  const c = Math.cos(deg * Math.PI / 180), sn = Math.sin(deg * Math.PI / 180);
  for (let y = 0; y < dst.h; y++) for (let x = 0; x < dst.w; x++) {
    // screen y is down, a positive turn is counter-clockwise on screen
    const dx = (x - cx) / s, dy = (y - cy) / s, u = dx * c - dy * sn + src.w / 2, v = dx * sn + dy * c + src.h / 2;
    const ui = Math.floor(u), vi = Math.floor(v);
    if (ui < 0 || vi < 0 || ui >= src.w || vi >= src.h) continue;
    const j = (vi * src.w + ui) * 4; if (!src.rgba[j + 3]) continue;
    const i = (y * dst.w + x) * 4; for (let k = 0; k < 4; k++) dst.rgba[i + k] = src.rgba[j + k];
  }
}

describe('placing sheet pieces on the full picture', () => {
  const A = blob(60, 90, 1), B = blob(80, 50, 2), C = blob(40, 40, 3);
  const pic: Raster = { w: 320, h: 260, rgba: new Uint8Array(320 * 260 * 4) };
  paste(pic, A, 80, 120, 20);
  paste(pic, B, 210, 80, 0, 1.2);
  paste(pic, C, 230, 190);
  it('finds a turned piece', () => {
    const [best] = matchPiece(pic, A, { maxTurn: 40, scales: [0.9, 1.1] });
    expect(Math.hypot(best.x - 80, best.y - 120)).toBeLessThan(5);
    expect(Math.abs(best.rotation - 20)).toBeLessThan(8);
    expect(best.covered).toBeGreaterThan(0.9);
  });
  it('places several pieces at once, each on its own spot, with their sizes', () => {
    const got = matchAll(pic, [A, B, C], { maxTurn: 30, scales: [0.8, 1.3] });
    expect(Math.hypot(got[0].x - 80, got[0].y - 120)).toBeLessThan(6);
    expect(Math.hypot(got[1].x - 210, got[1].y - 80)).toBeLessThan(6);
    expect(got[1].scale).toBeGreaterThan(1.1);
    expect(Math.hypot(got[2].x - 230, got[2].y - 190)).toBeLessThan(6);
  });
  it('refines a piece dragged roughly into place without jumping elsewhere', () => {
    const [best] = matchPiece(pic, C, { near: { x: 215, y: 175, radius: 30 }, maxTurn: 10, scales: [0.9, 1.1] });
    expect(Math.hypot(best.x - 230, best.y - 190)).toBeLessThan(4);
  });
});
