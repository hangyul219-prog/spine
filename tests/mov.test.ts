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
  }, 30000);
});

import { mixSoundtrack, pan, pcm16, soundCues, wav } from '../src/model/soundtrack';

describe('event sound in the video', () => {
  const doc: any = { events: { step: { audio: 'sfx/Step.wav', volume: 0.5 }, hit: { audio: 'hit.ogg', balance: -1 }, quiet: {} } };
  const anim: any = { events: [{ time: 0.5, name: 'step' }, { time: 0.1, name: 'hit', volume: 0.25 }, { time: 0.2, name: 'quiet' }, { time: 0.9, name: 'step', balance: 1 }] };

  it('lists the sounding events of each loop with the key value over the event value', () => {
    expect(soundCues(doc, anim, 1, 2)).toEqual([
      { time: 0.1, audio: 'hit.ogg', volume: 0.25, balance: -1 },
      { time: 0.5, audio: 'sfx/Step.wav', volume: 0.5, balance: 0 },
      { time: 0.9, audio: 'sfx/Step.wav', volume: 0.5, balance: 1 },
      { time: 1.1, audio: 'hit.ogg', volume: 0.25, balance: -1 },
      { time: 1.5, audio: 'sfx/Step.wav', volume: 0.5, balance: 0 },
      { time: 1.9, audio: 'sfx/Step.wav', volume: 0.5, balance: 1 },
    ]);
  });

  it('pans like the editor plays it and mixes at the right sample', () => {
    // Centre is equal power, hard left and right are one side only.
    expect(pan(1, null, 0).map((v) => +v.toFixed(4))).toEqual([0.7071, 0.7071]);
    expect(pan(1, null, -1).map((v) => +v.toFixed(4))).toEqual([1, 0]);
    expect(pan(0.5, 0.25, 1).map((v) => +v.toFixed(4))).toEqual([0, 0.75]);
    const one = { sampleRate: 100, channels: [Float32Array.from([1, 1, 1, 1])] };
    const mix = mixSoundtrack(soundCues(doc, anim, 1, 1), new Map([['step.wav', one]]), 100, 1);
    expect(mix.missing).toEqual(['hit.ogg']);
    expect(mix.left[49]).toBe(0);
    expect(mix.left[50]).toBeCloseTo(0.5 * Math.SQRT1_2, 5);
    expect(mix.right[53]).toBeCloseTo(0.5 * Math.SQRT1_2, 5);
    expect(mix.left[54]).toBe(0);
    // The step at 0.9 is panned hard right, and cut at the end of the second.
    expect(mix.left[90]).toBeCloseTo(0, 6); expect(mix.right[90]).toBeCloseTo(0.5, 5);
    expect(mix.left.length).toBe(100);
    // A sound at half the rate is stretched to match.
    const slow = mixSoundtrack([{ time: 0, audio: 'a', volume: 1, balance: -1 }], new Map([['a', { sampleRate: 50, channels: [Float32Array.from([0, 1])] }]]), 100, 0.1);
    expect([...slow.left.slice(0, 3)]).toEqual([0, 0.5, 1]);
  });

  it('writes a WAV header for 16-bit stereo', () => {
    const w = wav(Float32Array.from([0.5, -1]), Float32Array.from([2, 0]), 48000);
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([2, 48000, 16, 8]);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([16384, 32767, -32767, 0]);
  });

  it.skipIf(!ff)('puts the soundtrack in the .mov so ffmpeg reads it back sample for sample', () => {
    const frames = [0, 1].map((k) => png(8, 8, () => [k * 200, 0, 0, 255]));
    const rate = 48000, left = new Float32Array(rate * 2 / 24), right = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) { left[i] = Math.sin(i / 10) * 0.5; right[i] = (i % 100) / 100 - 0.5; }
    const pcm = pcm16(left, right);
    const dir = mkdtempSync(join(tmpdir(), 'mova-')), file = join(dir, 'a.mov');
    writeFileSync(file, movFromPngs(frames, 24, 1, { rate, pcm }));
    const streams = JSON.parse(execFileSync('/usr/bin/ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString()).streams;
    const a = streams.find((s: any) => s.codec_type === 'audio'), v = streams.find((s: any) => s.codec_type === 'video');
    expect(a.codec_name).toBe('pcm_s16le');
    expect([a.channels, Number(a.sample_rate)]).toEqual([2, rate]);
    expect(v.codec_name).toBe('png');
    const back = execFileSync('/usr/bin/ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-f', 's16le', '-']);
    expect(Buffer.compare(back, Buffer.from(pcm))).toBe(0);
  });
});
