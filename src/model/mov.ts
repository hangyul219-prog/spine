// A QuickTime .mov with the PNG codec: every frame is a PNG, so the video keeps its transparent background
// and loses nothing. Spine Pro offers the same kind of export for video editors (After Effects, Premiere,
// DaVinci Resolve, Final Cut). Frames repeated for loops point at the same PNG data, so loops cost no space.

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(png: Uint8Array): [number, number] {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (png.length < 24 || v.getUint32(12) !== 0x49484452) throw new Error('PNG가 아니에요');
  return [v.getUint32(16), v.getUint32(20)];
}

class Out {
  parts: Uint8Array[] = [];
  size = 0;
  push(b: Uint8Array) { this.parts.push(b); this.size += b.length; }
}

const u32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0); return b; };
const u16 = (v: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v & 0xffff); return b; };
const fourcc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const zeros = (n: number) => new Uint8Array(n);
const cat = (parts: Uint8Array[]) => { const n = parts.reduce((s, p) => s + p.length, 0), o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const box = (type: string, ...body: Uint8Array[]) => { const b = cat(body); return cat([u32(b.length + 8), fourcc(type), b]); };
const full = (type: string, version: number, flags: number, ...body: Uint8Array[]) => box(type, u32((version << 24) | flags), ...body);
// Identity matrix in 16.16 / 2.30 fixed point.
const MATRIX = cat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** Sound for the video: interleaved stereo signed 16-bit little-endian samples at `rate`. */
export interface MovAudio { rate: number; pcm: Uint8Array }

/** Builds the .mov. `fps` may be fractional; time is kept in 1/1000 s steps when it is. With `audio`, a second
 *  track carries the sound uncompressed, which every video editor reads. */
export function movFromPngs(frames: Uint8Array[], fps: number, loops = 1, audio?: MovAudio): Uint8Array {
  if (!frames.length) throw new Error('프레임이 없어요');
  const [w, h] = pngSize(frames[0]);
  for (const f of frames) { const [fw, fh] = pngSize(f); if (fw !== w || fh !== h) throw new Error('프레임 크기가 서로 달라요'); }
  const whole = Math.abs(fps - Math.round(fps)) < 1e-6;
  const scale = whole ? Math.round(fps) : 1000, delta = whole ? 1 : Math.round(1000 / fps);
  const count = frames.length * Math.max(1, Math.round(loops));
  const duration = count * delta;
  const movieScale = 1000, movieDur = Math.round(duration * movieScale / scale);

  const ftyp = box('ftyp', fourcc('qt  '), u32(0x200), fourcc('qt  '));
  const head = ftyp.length + 8;
  const offsets: number[] = [];
  let at = head;
  for (const f of frames) { offsets.push(at); at += f.length; }
  const audioAt = at;
  if (audio) at += audio.pcm.length;
  if (at > 0xffffffff) throw new Error('영상이 너무 커요 (4GB 넘음). 배율이나 프레임 수를 줄여 주세요.');
  const mdat = cat([u32(at - ftyp.length), fourcc('mdat'), ...frames, ...(audio ? [audio.pcm] : [])]);

  const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(movieScale), u32(movieDur), u32(0x10000), u16(0x100), zeros(10), MATRIX,
    u32(0), u32(0), u32(0), u32(0), u32(0), u32(0), u32(audio ? 3 : 2));
  const tkhd = full('tkhd', 0, 0xf, u32(0), u32(0), u32(1), zeros(4), u32(movieDur), zeros(8), u16(0), u16(0), u16(0), zeros(2), MATRIX,
    u32(w * 0x10000), u32(h * 0x10000));
  const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(scale), u32(duration), u16(0), u16(0));
  const hdlr = (kind: string, sub: string) => full('hdlr', 0, 0, fourcc(kind), fourcc(sub), u32(0), u32(0), u32(0), Uint8Array.of(0));
  // Graphics mode 0x100: straight alpha, so players and editors keep the transparency.
  const vmhd = full('vmhd', 0, 1, u16(0x100), u16(0), u16(0), u16(0));
  const dinf = box('dinf', full('dref', 0, 0, u32(1), full('alis', 0, 1)));
  const name = new Uint8Array(32); name[0] = 3; name.set(fourcc('PNG'), 1);
  const entry = box('png ', zeros(6), u16(1), u16(0), u16(0), u32(0), u32(0), u32(0x200), u16(w), u16(h),
    u32(72 * 0x10000), u32(72 * 0x10000), u32(0), u16(1), name, u16(32), u16(0xffff));
  const stsd = full('stsd', 0, 0, u32(1), entry);
  const stts = full('stts', 0, 0, u32(1), u32(count), u32(delta));
  // One sample per chunk, so a looped frame can point back at the same data.
  const stsc = full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
  const sizes: Uint8Array[] = [], chunks: Uint8Array[] = [];
  for (let i = 0; i < count; i++) { const k = i % frames.length; sizes.push(u32(frames[k].length)); chunks.push(u32(offsets[k])); }
  const stsz = full('stsz', 0, 0, u32(0), u32(count), ...sizes);
  const stco = full('stco', 0, 0, u32(count), ...chunks);
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
  const minf = box('minf', vmhd, hdlr('dhlr', 'alis'), dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr('mhlr', 'vide'), minf);
  const trak = box('trak', tkhd, mdia);
  const tracks = [trak];
  if (audio) {
    const n = Math.floor(audio.pcm.length / 4), aDur = Math.round(n * movieScale / audio.rate);
    const atkhd = full('tkhd', 0, 0xf, u32(0), u32(0), u32(2), zeros(4), u32(aDur), zeros(8), u16(0), u16(0), u16(0x100), zeros(2), MATRIX, u32(0), u32(0));
    const amdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(audio.rate), u32(n), u16(0), u16(0));
    // 'sowt': uncompressed 16-bit little-endian, 2 channels; one sample is one stereo frame of 4 bytes.
    const sowt = box('sowt', zeros(6), u16(1), u16(0), u16(0), u32(0), u16(2), u16(16), u16(0), u16(0), u32(audio.rate * 0x10000));
    const astbl = box('stbl', full('stsd', 0, 0, u32(1), sowt), full('stts', 0, 0, u32(1), u32(n), u32(1)),
      full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1)), full('stsz', 0, 0, u32(1), u32(n)), full('stco', 0, 0, u32(1), u32(audioAt)));
    const aminf = box('minf', full('smhd', 0, 0, u16(0), u16(0)), hdlr('dhlr', 'alis'), dinf, astbl);
    tracks.push(box('trak', atkhd, box('mdia', amdhd, hdlr('mhlr', 'soun'), aminf)));
  }
  const moov = box('moov', mvhd, ...tracks);
  const out = new Out();
  out.push(ftyp); out.push(mdat); out.push(moov);
  return cat(out.parts);
}
