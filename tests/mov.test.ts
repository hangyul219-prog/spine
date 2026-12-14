import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { movFromPngs, pngSize } from '../src/model/mov';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (t: string, d: Uint8Array) => { const td = new Uint8Array([...Buffer.from(t), ...d]); const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); Buffer.from(td).copy(o, 4); o.writeUInt32BE(crc(td), 8 + d.length); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]));
}

const ff = existsSync('/usr/bin/ffprobe') && existsSync('/usr/bin/ffmpeg');

describe('QuickTime .mov with PNG frames', () => {
  const frames = [0, 1, 2].map((k) => png(16, 8, (x, y) => (x < 4 + k * 4 ? [255, 0, 0, 255] : [0, 0, 255, y < 4 ? 0 : 128])));
  it('reads the frame size and refuses frames of different sizes', () => {
    expect(pngSize(frames[0])).toEqual([16, 8]);
    expect(() => movFromPngs([frames[0], png(8, 8, () => [0, 0, 0, 0])], 30)).toThrow();
  });

  it.skipIf(!ff)('plays back in ffmpeg with the right frame count, rate and transparency', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mov-'));
    const file = join(dir, 'a.mov');
    const mov = movFromPngs(frames, 24, 2);
    writeFileSync(file, mov);
    const info = JSON.parse(execFileSync('/usr/bin/ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', file]).toString()).streams[0];
    expect(info.codec_name).toBe('png');
    expect(info.width).toBe(16); expect(info.height).toBe(8);
    expect(info.r_frame_rate).toBe('24/1');
    expect(Number(info.nb_read_frames)).toBe(6);
    // Frame 4 is the second loop's first frame: four red columns, transparent blue top, half-clear blue bottom.
    const raw = execFileSync('/usr/bin/ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
    expect(raw.length).toBe(6 * 16 * 8 * 4);
    const f3 = raw.subarray(3 * 512, 4 * 512);
    const at = (x: number, y: number) => [...f3.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
    expect(at(2, 2)).toEqual([255, 0, 0, 255]);
    expect(at(6, 1)[3]).toBe(0);
    expect(at(6, 6)).toEqual([0, 0, 255, 128]);
    // Loops point at the same data: the file is not much bigger than one pass.
    expect(mov.length).toBeLessThan(frames.reduce((s, f) => s + f.length, 0) + 1200);
  });
});
