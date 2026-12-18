import { describe, expect, it } from 'vitest';
import { decodeGif, encodeGif } from '../src/io/gif';

const frame = (w: number, h: number, f: (x: number, y: number) => [number, number, number, number]) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(f(x, y), (y * w + x) * 4);
  return a;
};

describe('GIF writer', () => {
  it('keeps few colours exactly, see-through pixels and timing', () => {
    const w = 37, h = 23;
    const frames = [0, 1, 2].map((k) => ({ rgba: frame(w, h, (x, y) => ((x + y + k) % 5 === 0 ? [0, 0, 0, 0] : x < 18 ? [255, 40, 0, 255] : [10, 200, 90, 255])), delayMs: 1000 / 30 }));
    const g = decodeGif(encodeGif(frames, { width: w, height: h, dither: false }));
    expect([g.width, g.height, g.frames.length, g.loop]).toEqual([w, h, 3, 0]);
    g.frames.forEach((f, k) => expect(Array.from(f.rgba)).toEqual(Array.from(frames[k].rgba)));
    // 30 fps: three frames still last 0.1 s so the speed stays right.
    expect(g.frames.map((f) => f.delayMs).reduce((a, b) => a + b)).toBe(100);
  });

  it('packs a big many-colour picture (dictionary resets) and stays close', () => {
    const w = 300, h = 200;
    const rgba = frame(w, h, (x, y) => [x % 256, y % 256, (x * y) % 256, 255]);
    const g = decodeGif(encodeGif([{ rgba, delayMs: 100 }], { width: w, height: h }));
    let err = 0;
    for (let i = 0; i < rgba.length; i += 4) err += Math.abs(rgba[i] - g.frames[0].rgba[i]) + Math.abs(rgba[i + 1] - g.frames[0].rgba[i + 1]) + Math.abs(rgba[i + 2] - g.frames[0].rgba[i + 2]);
    expect(err / (w * h * 3)).toBeLessThan(12);
  });
});
