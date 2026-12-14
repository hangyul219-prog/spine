import { describe, expect, it } from 'vitest';
import { borderColor, crop, defringe, findParts, findPartsMasked, keyOut, principalAxis, removeSpecks } from '../src/model/parts';

function sheet(w: number, h: number, bg: [number, number, number, number]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(bg, i * 4);
  return d;
}
const rect = (d: Uint8ClampedArray, w: number, x0: number, y0: number, rw: number, rh: number, c: number[]) => {
  for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) d.set(c, (y * w + x) * 4);
};

describe('parts sheets', () => {
  it('keys out a magenta background and finds pieces in reading order, ignoring pins', () => {
    const w = 200, h = 120, d = sheet(w, h, [255, 0, 255, 255]);
    rect(d, w, 10, 10, 40, 30, [120, 120, 130, 255]); // piece A
    rect(d, w, 120, 12, 50, 20, [90, 60, 40, 255]); // piece B
    rect(d, w, 20, 70, 30, 40, [200, 180, 60, 255]); // piece C
    rect(d, w, 100, 90, 3, 3, [0, 0, 0, 255]); // a pin
    const bg = borderColor(d, w, h)!;
    expect(bg[0]).toBeGreaterThan(240);
    keyOut(d, bg, 60);
    const parts = findParts(d, w, h, { minArea: 30 });
    expect(parts.map((p) => [p.x, p.y, p.w, p.h])).toEqual([[10, 10, 40, 30], [120, 12, 50, 20], [20, 70, 30, 40]]);
    const c = crop(d, w, parts[0], 2);
    expect([c.w, c.h]).toEqual([44, 34]);
  });
  it('takes the background tint out of the outline but leaves the piece\'s own reds and the inside alone', () => {
    const w = 40, h = 20, d = sheet(w, h, [0, 0, 0, 0]);
    rect(d, w, 5, 5, 30, 10, [200, 30, 30, 255]); // a red piece
    rect(d, w, 5, 5, 30, 1, [150, 40, 160, 255]); // its top edge tinted by magenta
    rect(d, w, 18, 9, 3, 2, [160, 40, 170, 255]); // a purple spot deep inside: the artist's own
    defringe(d, w, h, [255, 0, 255], 2);
    const at = (x: number, y: number) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
    const [r, g, b] = at(10, 5);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(25); // grey now, not magenta
    expect(at(10, 7)).toEqual([200, 30, 30]); // red stays red
    expect(at(19, 9)).toEqual([160, 40, 170]); // inside stays
  });
  it('merges pieces closer than the gap', () => {
    const w = 100, h = 50, d = sheet(w, h, [0, 0, 0, 0]);
    rect(d, w, 10, 10, 20, 20, [255, 255, 255, 255]);
    rect(d, w, 33, 10, 20, 20, [255, 255, 255, 255]);
    expect(findParts(d, w, h, { gap: 4, minArea: 10 }).length).toBe(1);
    expect(findParts(d, w, h, { gap: 1, minArea: 10 }).length).toBe(2);
  });
  it('removes joint pins left on a piece', () => {
    const w = 60, h = 60, d = sheet(w, h, [0, 0, 0, 0]);
    rect(d, w, 5, 5, 40, 40, [255, 255, 255, 255]);
    rect(d, w, 52, 52, 4, 4, [255, 0, 0, 255]);
    expect(removeSpecks(d, w, h, 0.05)).toBe(16);
    expect(d[(53 * w + 53) * 4 + 3]).toBe(0);
  });
  it('measures the long axis of tilted art', () => {
    const w = 100, h = 100, d = sheet(w, h, [0, 0, 0, 0]);
    for (let t = -40; t <= 40; t++) for (let k = -3; k <= 3; k++) { const x = 50 + t * 0.7071 - k * 0.7071, y = 50 - t * 0.7071 - k * 0.7071; d[(Math.round(y) * w + Math.round(x)) * 4 + 3] = 255; }
    const a = principalAxis(d, w, h);
    expect(a.angle).toBeCloseTo(45, 0);
    expect(a.elongation).toBeGreaterThan(0.8);
  });
});

describe('pieces whose boxes overlap', () => {
  it('keeps a boot and a long handle apart and cuts each without the other', () => {
    const w = 60, h = 60, d = new Uint8ClampedArray(w * h * 4);
    const dot = (x: number, y: number, c: number) => { const i = (y * w + x) * 4; d[i] = c; d[i + 1] = c; d[i + 2] = c; d[i + 3] = 255; };
    for (let y = 30; y < 40; y++) for (let x = 2; x < 22; x++) dot(x, y, 100); // boot
    for (let k = 0; k < 50; k++) for (let t = 0; t < 3; t++) dot(8 + k, 58 - k + t > 59 ? 59 : 58 - k + t, 200); // handle crossing the boot's box diagonally
    // The handle passes the boot's corner box but keeps a few pixels away from the boot itself.
    const { boxes, labels } = findPartsMasked(d, w, h, { gap: 2, minArea: 20 });
    expect(boxes.length).toBe(2);
    const boot = boxes.find((b) => b.w === 20)!;
    const piece = crop(d, w, boot, 0, labels);
    let other = 0; for (let i = 0; i < piece.data.length; i += 4) if (piece.data[i + 3] && piece.data[i] === 200) other++;
    expect(other).toBe(0);
  });
});
