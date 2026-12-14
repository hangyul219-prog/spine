// Animated GIF writer: one shared 255-colour palette picked by median cut over every frame, a light ordered dither that
// stays still from frame to frame (no crawling noise), see-through pixels for a transparent background, and LZW packing.

export interface GifFrame { rgba: Uint8ClampedArray | Uint8Array; delayMs: number }
export interface GifOptions { width: number; height: number; loop?: number; dither?: boolean }

/** Encodes RGBA frames (all width × height) into GIF bytes. Pixels with alpha below 128 become see-through. */
export function encodeGif(frames: GifFrame[], o: GifOptions): Uint8Array {
  const { width: w, height: h } = o;
  const transparent = frames.some((f) => hasClear(f.rgba));
  const palette = buildPalette(frames, transparent ? 255 : 256);
  const tIndex = transparent ? palette.length / 3 : -1;
  const colours = transparent ? palette.length / 3 + 1 : palette.length / 3;
  let bits = 1; while (1 << bits < colours) bits++;
  const size = 1 << bits;

  const out = new ByteOut();
  out.str('GIF89a');
  out.u16(w); out.u16(h);
  out.byte(0x80 | 0x70 | (bits - 1)); // global table, 8-bit colour resolution
  out.byte(0); out.byte(0);
  for (let i = 0; i < size; i++) { out.byte(palette[i * 3] ?? 0); out.byte(palette[i * 3 + 1] ?? 0); out.byte(palette[i * 3 + 2] ?? 0); }
  // Netscape loop extension: 0 = forever.
  out.bytes([0x21, 0xff, 11]); out.str('NETSCAPE2.0'); out.bytes([3, 1]); out.u16(o.loop ?? 0); out.byte(0);

  const map = new Nearest(palette);
  const idx = new Uint8Array(w * h);
  // GIF delays are in hundredths of a second: carry the rounding so 30 fps keeps its real speed (3,3,4,3,3,4…).
  let carry = 0;
  for (const f of frames) {
    const px = f.rgba;
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
      const a = px[p * 4 + 3];
      if (transparent && a < 128) { idx[p] = tIndex; continue; }
      const d = o.dither === false ? 0 : BAYER[(y & 3) * 4 + (x & 3)];
      idx[p] = map.find(clamp(px[p * 4] + d), clamp(px[p * 4 + 1] + d), clamp(px[p * 4 + 2] + d));
    }
    const exact = f.delayMs / 10 + carry, cs = Math.max(2, Math.round(exact));
    carry = exact - cs;
    // Graphic control: dispose to background when see-through, so old frames don't show through new ones.
    out.bytes([0x21, 0xf9, 4, (transparent ? 2 << 2 : 1 << 2) | (transparent ? 1 : 0)]);
    out.u16(cs); out.byte(transparent ? tIndex : 0); out.byte(0);
    out.byte(0x2c); out.u16(0); out.u16(0); out.u16(w); out.u16(h); out.byte(0);
    lzw(idx, Math.max(2, bits), out);
  }
  out.byte(0x3b);
  return out.done();
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v - 7.5) * 1.2);
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
function hasClear(px: Uint8ClampedArray | Uint8Array) { for (let i = 3; i < px.length; i += 4) if (px[i] < 128) return true; return false; }

/** Median cut over a 5-bit-per-channel histogram of all frames' opaque pixels. Returns r,g,b triplets. */
export function buildPalette(frames: { rgba: Uint8ClampedArray | Uint8Array }[], max: number): number[] {
  // Few colours: keep them exactly.
  const exact = new Set<number>();
  scan: for (const f of frames) { const px = f.rgba; for (let i = 0; i < px.length; i += 4) if (px[i + 3] >= 128) { exact.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]); if (exact.size > max) break scan; } }
  if (exact.size && exact.size <= max) return [...exact].flatMap((c) => [c >> 16, (c >> 8) & 255, c & 255]);
  const hist = new Uint32Array(32768);
  for (const f of frames) { const px = f.rgba; for (let i = 0; i < px.length; i += 4) if (px[i + 3] >= 128) hist[((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3)]++; }
  const cells: number[] = [];
  for (let i = 0; i < 32768; i++) if (hist[i]) cells.push(i);
  if (!cells.length) return [0, 0, 0];
  if (cells.length <= max) return cells.flatMap((c) => [up(c >> 10), up((c >> 5) & 31), up(c & 31)]);
  type Box = { cells: number[]; count: number };
  const ch = (c: number, k: number) => (k === 0 ? c >> 10 : k === 1 ? (c >> 5) & 31 : c & 31);
  const boxes: Box[] = [{ cells, count: cells.reduce((s, c) => s + hist[c], 0) }];
  while (boxes.length < max) {
    // Split the box with the most weight times spread, along its widest channel, at the weighted median.
    let best = -1, score = 0, axis = 0;
    boxes.forEach((b, i) => {
      if (b.cells.length < 2) return;
      for (let k = 0; k < 3; k++) {
        let lo = 31, hi = 0; for (const c of b.cells) { const v = ch(c, k); if (v < lo) lo = v; if (v > hi) hi = v; }
        const s = (hi - lo) * Math.sqrt(b.count);
        if (s > score) { score = s; best = i; axis = k; }
      }
    });
    if (best < 0) break;
    const b = boxes[best];
    b.cells.sort((p, q) => ch(p, axis) - ch(q, axis));
    let acc = 0, cut = 1;
    for (let i = 0; i < b.cells.length - 1; i++) { acc += hist[b.cells[i]]; if (acc >= b.count / 2) { cut = i + 1; break; } }
    const a = b.cells.slice(0, cut), c = b.cells.slice(cut);
    const ca = a.reduce((s, x) => s + hist[x], 0);
    boxes.splice(best, 1, { cells: a, count: ca }, { cells: c, count: b.count - ca });
  }
  const out: number[] = [];
  for (const b of boxes) {
    let r = 0, g = 0, bl = 0;
    for (const c of b.cells) { const n = hist[c]; r += up(c >> 10) * n; g += up((c >> 5) & 31) * n; bl += up(c & 31) * n; }
    out.push(Math.round(r / b.count), Math.round(g / b.count), Math.round(bl / b.count));
  }
  return out;
}
const up = (v: number) => (v << 3) | (v >> 2);

/** Nearest palette colour, remembered per 6-bit-per-channel cell. */
class Nearest {
  private cache = new Int16Array(1 << 18).fill(-1);
  constructor(private pal: number[]) {}
  find(r: number, g: number, b: number): number {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const hit = this.cache[key];
    if (hit >= 0) return hit;
    const p = this.pal;
    let best = 0, bd = Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const dr = p[i] - r, dg = p[i + 1] - g, db = p[i + 2] - b;
      const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
      if (d < bd) { bd = d; best = i / 3; }
    }
    this.cache[key] = best;
    return best;
  }
}

/** GIF's variable-width LZW, written as 255-byte sub-blocks. */
function lzw(idx: Uint8Array, minBits: number, out: ByteOut) {
  out.byte(minBits);
  const clear = 1 << minBits, eoi = clear + 1;
  let size = minBits + 1, next = eoi + 1;
  const dict = new Map<number, number>();
  let buf = 0, nbits = 0;
  const block: number[] = [];
  const emit = (code: number) => {
    buf |= code << nbits; nbits += size;
    while (nbits >= 8) { block.push(buf & 255); buf >>>= 8; nbits -= 8; if (block.length === 255) { out.byte(255); out.bytes(block); block.length = 0; } }
  };
  emit(clear);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], key = prefix * 4096 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next < 4096) { dict.set(key, next++); if (next > 1 << size && size < 12) size++; }
    else { emit(clear); dict.clear(); size = minBits + 1; next = eoi + 1; }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (nbits > 0) block.push(buf & 255);
  for (let i = 0; i < block.length; i += 255) { const part = block.slice(i, i + 255); out.byte(part.length); out.bytes(part); }
  out.byte(0);
}

class ByteOut {
  private a = new Uint8Array(1 << 16); private n = 0;
  private grow(k: number) { if (this.n + k <= this.a.length) return; const b = new Uint8Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; }
  byte(v: number) { this.grow(1); this.a[this.n++] = v & 255; }
  bytes(v: ArrayLike<number>) { this.grow(v.length); for (let i = 0; i < v.length; i++) this.a[this.n++] = v[i] & 255; }
  u16(v: number) { this.byte(v); this.byte(v >> 8); }
  str(s: string) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  done() { return this.a.slice(0, this.n); }
}

/** Decodes a GIF back to RGBA frames (for tests and checks). Handles global/local tables, transparency and disposal 2. */
export function decodeGif(bytes: Uint8Array): { width: number; height: number; frames: { rgba: Uint8ClampedArray; delayMs: number }[]; loop: number | null } {
  let p = 6;
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const w = u16(), h = u16(), flags = bytes[p++]; p += 2;
  let gct: Uint8Array | null = null;
  if (flags & 0x80) { const n = 3 << ((flags & 7) + 1); gct = bytes.slice(p, p + n); p += n; }
  const frames: { rgba: Uint8ClampedArray; delayMs: number }[] = [];
  const canvas = new Uint8ClampedArray(w * h * 4);
  let delay = 0, trans = -1, dispose = 0, loop: number | null = null;
  while (p < bytes.length) {
    const b = bytes[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = bytes[p++];
      if (label === 0xf9) { const pf = bytes[p + 1]; dispose = (pf >> 2) & 7; delay = (bytes[p + 2] | (bytes[p + 3] << 8)) * 10; trans = pf & 1 ? bytes[p + 4] : -1; }
      if (label === 0xff && String.fromCharCode(...bytes.slice(p + 1, p + 12)) === 'NETSCAPE2.0') loop = bytes[p + 14] | (bytes[p + 15] << 8);
      while (bytes[p]) p += bytes[p] + 1;
      p++;
      continue;
    }
    if (b !== 0x2c) throw new Error('bad GIF block ' + b);
    const fx = u16(), fy = u16(), fw = u16(), fh = u16(), lf = bytes[p++];
    let table = gct!;
    if (lf & 0x80) { const n = 3 << ((lf & 7) + 1); table = bytes.slice(p, p + n); p += n; }
    const min = bytes[p++];
    const data: number[] = [];
    while (bytes[p]) { const n = bytes[p++]; for (let i = 0; i < n; i++) data.push(bytes[p++]); }
    p++;
    const pix = unlzw(data, min, fw * fh);
    for (let i = 0; i < fw * fh; i++) {
      const c = pix[i]; if (c === trans) continue;
      const q = ((fy + Math.floor(i / fw)) * w + fx + (i % fw)) * 4;
      canvas[q] = table[c * 3]; canvas[q + 1] = table[c * 3 + 1]; canvas[q + 2] = table[c * 3 + 2]; canvas[q + 3] = 255;
    }
    frames.push({ rgba: canvas.slice(), delayMs: delay });
    if (dispose === 2) for (let y = fy; y < fy + fh; y++) canvas.fill(0, (y * w + fx) * 4, (y * w + fx + fw) * 4);
  }
  return { width: w, height: h, frames, loop };
}

function unlzw(data: number[], min: number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  const clear = 1 << min, eoi = clear + 1;
  let size = min + 1, pos = 0, bit = 0;
  let dict: number[][] = [];
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict.push([i]); dict.push([], []); size = min + 1; };
  reset();
  let prev: number[] | null = null;
  while (pos < n) {
    let code = 0;
    for (let i = 0; i < size; i++) { const byte = data[bit >> 3] ?? 0; code |= ((byte >> (bit & 7)) & 1) << i; bit++; }
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    let entry: number[];
    if (code < dict.length) entry = dict[code];
    else entry = [...prev!, prev![0]];
    for (const v of entry) if (pos < n) out[pos++] = v;
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    prev = entry;
    if (dict.length === 1 << size && size < 12) size++;
  }
  return out;
}
