// A PNG writer for straight RGBA data. A browser canvas keeps premultiplied pixels, so it forgets the colour of a
// fully clear pixel and rounds faint ones; atlas bleed needs those colours kept, so pages are written from raw RGBA.
import { concat, crc32 } from './zip';

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(await out);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encodes w × h straight-alpha RGBA as a PNG (8-bit RGBA, rows after the first use the "up" filter). */
export async function encodePng(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Promise<Uint8Array> {
  const stride = w * 4, raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1), row = y * stride;
    if (y === 0) { raw[o] = 0; raw.set(rgba.subarray(row, row + stride), o + 1); continue; }
    raw[o] = 2; // "Up": the difference from the row above, which packs flat colour and gradients well.
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (rgba[row + i] - rgba[row - stride + i]) & 255;
  }
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return concat([sig, chunk('IHDR', ihdr), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array())]);
}
