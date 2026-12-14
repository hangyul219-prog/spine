// Node-side helpers for the example: PNG encoding and a small software renderer that draws a posed
// skeleton the way a runtime would (regions and meshes, slot colours, draw order), so poses can be looked at.
import { deflateSync } from 'node:zlib';
import type { SpineDoc } from '../src/model/doc';
import { isMesh, isRegion } from '../src/model/doc';
import { Skeleton, applyAnimation, meshWorld, regionWorld, REGION_UVS, REGION_TRIS } from '../src/pose/skeleton';
import type { Picture } from '../examples/mercenary';

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(b: Uint8Array) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function encodePng(p: Picture): Uint8Array {
  const raw = new Uint8Array((p.w * 4 + 1) * p.h);
  for (let y = 0; y < p.h; y++) raw.set(p.rgba.subarray(y * p.w * 4, (y + 1) * p.w * 4), y * (p.w * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const b = new Uint8Array(12 + data.length), dv = new DataView(b.buffer);
    dv.setUint32(0, data.length); b.set(new TextEncoder().encode(type), 4); b.set(data, 8);
    dv.setUint32(8 + data.length, crc(b.subarray(4, 8 + data.length)));
    return b;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, p.w); dv.setUint32(4, p.h); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Copies pictures into atlas pages at the packed spots. */
export function blit(dst: Picture, src: Picture, x: number, y: number) {
  for (let j = 0; j < src.h; j++) dst.rgba.set(src.rgba.subarray(j * src.w * 4, (j + 1) * src.w * 4), ((y + j) * dst.w + x) * 4);
}

/** Draws the skeleton posed at `anim`, time t, into a w×h picture (y up, origin at `ox`,`oy`). */
export function render(doc: SpineDoc, pics: Map<string, Picture>, anim: string | null, t: number, w = 260, h = 300, ox = 110, oy = 20, skin?: string): Picture {
  const out = blank(w, h, [214, 205, 186, 255]);
  const sk = new Skeleton(doc);
  if (skin) sk.skin = skin;
  sk.setToSetup();
  if (anim) applyAnimation(sk, doc.animations![anim], t);
  sk.updateWorld();
  drawSkeleton(sk, pics, out, ox, oy);
  return out;
}

export function blank(w: number, h: number, fill: number[]): Picture {
  const out: Picture = { w, h, rgba: new Uint8Array(w * h * 4) };
  for (let i = 0; i < w * h; i++) out.rgba.set(fill, i * 4);
  return out;
}

/** Draws an already posed skeleton into `out`: world point (x, y) lands at (ox + x*scale, h - (oy + y*scale)).
 *  `smooth` samples textures bilinearly (use with supersampling for clean edges). */
export function drawSkeleton(sk: Skeleton, pics: Map<string, Picture>, out: Picture, ox: number, oy: number, scale = 1, smooth = false) {
  const { w, h } = out;
  for (const slot of sk.drawOrder) {
    const a = sk.attachment(slot);
    if (!a || !slot.attachmentName) continue;
    const key = slot.attachmentName;
    const img = pics.get(String((a as any).path ?? key).split('/').pop()!) ?? pics.get(key);
    if (!img) continue;
    let pos: ArrayLike<number>, uvs: ArrayLike<number>, tris: ArrayLike<number>;
    if (isRegion(a)) { pos = regionWorld(slot.bone, a); uvs = REGION_UVS; tris = REGION_TRIS; }
    else if (isMesh(a)) { pos = meshWorld(sk, slot, a); uvs = a.uvs; tris = a.triangles; }
    else continue;
    const tint = slot.color;
    const add = slot.data.blend === 'additive';
    const px4 = new Float32Array(4);
    for (let k = 0; k < tris.length; k += 3) {
      const ids = [tris[k], tris[k + 1], tris[k + 2]];
      const P = ids.map((i) => [pos[i * 2] * scale + ox, h - (pos[i * 2 + 1] * scale + oy)]);
      const U = ids.map((i) => [uvs[i * 2] * img.w, uvs[i * 2 + 1] * img.h]);
      const minX = Math.max(0, Math.floor(Math.min(...P.map((p) => p[0])))), maxX = Math.min(w - 1, Math.ceil(Math.max(...P.map((p) => p[0]))));
      const minY = Math.max(0, Math.floor(Math.min(...P.map((p) => p[1])))), maxY = Math.min(h - 1, Math.ceil(Math.max(...P.map((p) => p[1]))));
      const det = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
      if (Math.abs(det) < 1e-9) continue;
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const l1 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / det;
        const l2 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const fu = l1 * U[0][0] + l2 * U[1][0] + l3 * U[2][0], fv = l1 * U[0][1] + l2 * U[1][1] + l3 * U[2][1];
        if (smooth) sampleBilinear(img, fu - 0.5, fv - 0.5, px4);
        else {
          const s = (Math.min(img.h - 1, Math.max(0, Math.floor(fv))) * img.w + Math.min(img.w - 1, Math.max(0, Math.floor(fu)))) * 4;
          px4[0] = img.rgba[s]; px4[1] = img.rgba[s + 1]; px4[2] = img.rgba[s + 2]; px4[3] = img.rgba[s + 3];
        }
        const d = (y * w + x) * 4;
        const al = (px4[3] / 255) * tint[3];
        if (al <= 0) continue;
        for (let c = 0; c < 3; c++) {
          const src = px4[c] * tint[c];
          out.rgba[d + c] = add ? Math.min(255, out.rgba[d + c] + src * al) : out.rgba[d + c] * (1 - al) + src * al;
        }
      }
    }
  }
}

/** Bilinear sample with colours weighted by alpha, so transparent edges don't darken. */
function sampleBilinear(img: Picture, u: number, v: number, out: Float32Array) {
  const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
  let r = 0, g = 0, b = 0, a = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const x = Math.min(img.w - 1, Math.max(0, x0 + i)), y = Math.min(img.h - 1, Math.max(0, y0 + j));
    const wgt = (i ? fx : 1 - fx) * (j ? fy : 1 - fy), s = (y * img.w + x) * 4, al = img.rgba[s + 3] * wgt;
    r += img.rgba[s] * al; g += img.rgba[s + 1] * al; b += img.rgba[s + 2] * al; a += al;
  }
  if (a > 0) { out[0] = r / a; out[1] = g / a; out[2] = b / a; } else out[0] = out[1] = out[2] = 0;
  out[3] = a;
}

/** Averages each f×f block: draw at f times the size, then shrink for anti-aliased edges. */
export function shrink(p: Picture, f: number): Picture {
  const w = Math.floor(p.w / f), h = Math.floor(p.h / f), out: Picture = { w, h, rgba: new Uint8Array(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += p.rgba[((y * f + j) * p.w + x * f + i) * 4 + c];
    out.rgba[(y * w + x) * 4 + c] = Math.round(s / (f * f));
  }
  return out;
}

/** Lays several pictures side by side. */
export function strip(list: Picture[]): Picture {
  const w = list.reduce((s, p) => s + p.w, 0), h = Math.max(...list.map((p) => p.h));
  const out: Picture = { w, h, rgba: new Uint8Array(w * h * 4) };
  let x = 0; for (const p of list) { blit(out, p, x, 0); x += p.w; }
  return out;
}
