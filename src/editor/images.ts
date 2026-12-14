// Image files: loading, PNG encoding, atlas pages, cutting regions out of atlases, and PSD import.

import { readPsd, type Layer } from 'ag-psd';
import { defaultSkin, findSkin, uniqueName, type SpineDoc } from '../model/doc';
import { planPsd, type PsdLayer } from '../model/psdtags';
import { outlineMesh } from '../model/mesh';
import { regionDraw, type AtlasData, type PackResult } from '../io/atlas';
import type { ImageEntry } from './state';

let versionCounter = 1;

export function entryFromCanvas(name: string, canvas: HTMLCanvasElement): ImageEntry {
  return { name, canvas, w: canvas.width, h: canvas.height, version: versionCounter++ };
}

export function stripExt(path: string) { return path.replace(/\.(png|jpe?g|webp|gif|bmp)$/i, ''); }

export async function decodeImage(bytes: Uint8Array | Blob): Promise<HTMLCanvasElement> {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart]);
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

export async function canvasToPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG로 바꾸지 못했어요.'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Draws packed images into atlas page canvases. */
export function drawPages(res: PackResult, images: Map<string, ImageEntry>): HTMLCanvasElement[] {
  return res.pages.map((p, i) => {
    const c = document.createElement('canvas');
    c.width = p.w; c.height = p.h;
    const x = c.getContext('2d')!;
    for (const r of res.rects) if (r.page === i) { const img = images.get(r.name); if (img) x.drawImage(img.canvas, r.x, r.y); }
    return c;
  });
}

/** Cuts every region of an atlas into its own image (restoring trimmed whitespace and rotation). */
export function cutAtlas(atlas: AtlasData, pages: (HTMLCanvasElement | undefined)[]): Map<string, ImageEntry> {
  const out = new Map<string, ImageEntry>();
  for (const r of atlas.regions) {
    const page = pages[r.page];
    if (!page) continue;
    const c = document.createElement('canvas');
    c.width = Math.max(1, r.origW); c.height = Math.max(1, r.origH);
    const x = c.getContext('2d')!;
    const d = regionDraw(r);
    x.setTransform(...(d.m as unknown as [number, number, number, number, number, number]));
    x.drawImage(page, d.sx, d.sy, d.sw, d.sh, 0, 0, d.sw, d.sh);
    if (atlas.pages[r.page]?.pma) {
      // Premultiplied page: back to straight alpha for editing.
      x.setTransform(1, 0, 0, 1, 0, 0);
      const id = x.getImageData(0, 0, c.width, c.height), px = id.data;
      for (let q = 0; q < px.length; q += 4) { const a = px[q + 3]; if (a && a < 255) { px[q] = Math.min(255, Math.round((px[q] * 255) / a)); px[q + 1] = Math.min(255, Math.round((px[q + 1] * 255) / a)); px[q + 2] = Math.min(255, Math.round((px[q + 2] * 255) / a)); } }
      x.putImageData(id, 0, 0);
    }
    const name = r.index >= 0 ? `${r.name}_${r.index}` : r.name;
    out.set(name, entryFromCanvas(name, c));
  }
  return out;
}

export function alphaReader(img: ImageEntry) {
  const data = img.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, img.w, img.h).data;
  return (x: number, y: number) => data[(y * img.w + x) * 4 + 3];
}

/**
 * Builds a rig from a PSD with Spine's layer tags ([bone], [slot], [skin], [folder], [merge], [ignore], [mesh],
 * [path:], [name:], [scale:], [origin], blend modes). See model/psdtags.ts. Without tags each visible layer
 * becomes a slot with an image; the origin is the bottom centre of the canvas.
 */
export async function importPsd(buf: ArrayBuffer, doc: SpineDoc, images: Map<string, ImageEntry>, prefix = ''): Promise<{ slots: number; bones: number; skins: number }> {
  const psd = readPsd(buf, { skipThumbnail: true, skipCompositeImageData: true });
  const plan = planPsd((psd.children ?? []) as PsdLayer[], psd.width, psd.height, prefix);
  // Pictures: a layer's own canvas, a merged group drawn into one, scaled by [scale:].
  const picture = (l: Layer, merge: boolean): HTMLCanvasElement | null => {
    if (!merge) return (l.canvas as HTMLCanvasElement) ?? null;
    let b: number[] | null = null;
    const leaves: Layer[] = [];
    const collect = (x: Layer) => { if (x.hidden) return; if (x.children) x.children.forEach(collect); else if (x.canvas) { leaves.push(x); const r = [x.left ?? 0, x.top ?? 0, x.right ?? 0, x.bottom ?? 0]; b = b ? [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])] : r; } };
    collect(l);
    const bb = b as number[] | null;
    if (!bb) return null;
    const c = document.createElement('canvas');
    c.width = bb[2] - bb[0]; c.height = bb[3] - bb[1];
    const g = c.getContext('2d')!;
    for (const x of leaves) { g.globalAlpha = x.opacity ?? 1; g.drawImage(x.canvas as HTMLCanvasElement, (x.left ?? 0) - bb[0], (x.top ?? 0) - bb[1]); }
    return c;
  };
  const made = new Map<string, { w: number; h: number; name: string }>();
  for (const im of plan.images) {
    let c = picture(im.layer as Layer, im.merge);
    if (!c || !c.width || !c.height) continue;
    if (im.scale !== 1) {
      const s = document.createElement('canvas');
      s.width = Math.max(1, Math.round(c.width * im.scale)); s.height = Math.max(1, Math.round(c.height * im.scale));
      s.getContext('2d')!.drawImage(c, 0, 0, s.width, s.height);
      c = s;
    }
    const name = uniqueName(im.name, (n) => images.has(n));
    images.set(name, entryFromCanvas(name, c));
    made.set(im.name, { w: c.width, h: c.height, name });
  }
  for (const b of plan.bones) doc.bones.push({ name: uniqueName(b.name, (n) => doc.bones.some((x) => x.name === n)), parent: b.parent, ...(b.x ? { x: b.x } : {}), ...(b.y ? { y: b.y } : {}) });
  let slots = 0;
  for (const s of plan.slots) {
    const atts = s.attachments.filter((a) => made.has(a.image));
    if (!atts.length) continue;
    const name = uniqueName(s.name, (n) => doc.slots!.some((x) => x.name === n));
    doc.slots!.push({ name, bone: s.bone, ...(s.setup ? { attachment: s.setup } : {}), ...(s.blend ? { blend: s.blend as any } : {}) });
    for (const a of atts) {
      const size = made.get(a.image)!;
      const region: any = { x: a.cx, y: a.cy, width: size.w, height: size.h };
      if (a.scale !== 1) { region.scaleX = round(1 / a.scale); region.scaleY = round(1 / a.scale); }
      if (size.name !== a.key) region.path = size.name;
      if (a.color) region.color = a.color;
      let att = region;
      if (a.mesh) att = outlineMesh(region, size.w, size.h, alphaReader(images.get(size.name)!), 12, 3);
      const skin = a.skin === 'default' ? defaultSkin(doc) : (findSkin(doc, a.skin) ?? (doc.skins!.push({ name: a.skin, attachments: {} }), findSkin(doc, a.skin)!));
      ((skin.attachments ??= {})[name] ??= {})[a.key] = att;
    }
    slots++;
  }
  return { slots, bones: plan.bones.length, skins: plan.skins.length };
}

const round = (v: number) => Math.round(v * 100) / 100;
