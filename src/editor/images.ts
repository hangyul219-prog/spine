// Image files: loading, PNG encoding, atlas pages, cutting regions out of atlases, and PSD import.

import { readPsd, type Layer } from 'ag-psd';
import { defaultSkin, uniqueName, type SpineDoc } from '../model/doc';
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
 * Builds a rig from a PSD: each visible layer becomes a slot with an image.
 * Group names tagged [bone] become bones; [ignore] skips; [mesh] on a layer makes an outline mesh.
 * The origin is the bottom center of the canvas.
 */
export async function importPsd(buf: ArrayBuffer, doc: SpineDoc, images: Map<string, ImageEntry>, prefix = ''): Promise<{ slots: number; bones: number }> {
  const psd = readPsd(buf, { skipThumbnail: true, skipCompositeImageData: true });
  const W = psd.width, H = psd.height;
  const skin = defaultSkin(doc);
  const toWorld = (px: number, py: number): [number, number] => [px - W / 2, H - py];
  let slotCount = 0, boneCount = 0;
  const bonePos = new Map<string, [number, number]>([['root', [0, 0]]]);
  const slotsInOrder: { name: string; bone: string; att: any; img: string }[] = [];

  const bounds = (l: Layer): [number, number, number, number] | null => {
    if (l.children?.length) {
      let b: [number, number, number, number] | null = null;
      for (const c of l.children) { if (c.hidden) continue; const cb = bounds(c); if (cb) b = b ? [Math.min(b[0], cb[0]), Math.min(b[1], cb[1]), Math.max(b[2], cb[2]), Math.max(b[3], cb[3])] : cb; }
      return b;
    }
    if (!l.canvas || l.right === undefined) return null;
    return [l.left ?? 0, l.top ?? 0, l.right ?? 0, l.bottom ?? 0];
  };
  const clean = (n: string) => n.replace(/\[[^\]]*\]/g, '').trim().replace(/[\\/:*?"<>|]/g, '_') || 'layer';

  const walk = (layers: Layer[], bone: string, path: string) => {
    for (const l of layers) {
      const raw = l.name ?? 'layer';
      if (l.hidden || /\[ignore\]/i.test(raw)) continue;
      const name = clean(raw);
      if (l.children) {
        let b = bone;
        if (/\[bone\]/i.test(raw)) {
          const bb = bounds(l);
          const [wx, wy] = bb ? toWorld((bb[0] + bb[2]) / 2, bb[3]) : [0, 0];
          const bn = uniqueName(name, (n) => doc.bones.some((x) => x.name === n));
          const [px, py] = bonePos.get(bone) ?? [0, 0];
          doc.bones.push({ name: bn, parent: bone, x: round(wx - px), y: round(wy - py) });
          bonePos.set(bn, [wx, wy]);
          b = bn; boneCount++;
        }
        walk(l.children, b, path + name + '/');
        continue;
      }
      if (!l.canvas || !l.canvas.width || !l.canvas.height) continue;
      const imgName = uniqueName(prefix + path + name, (n) => images.has(n));
      images.set(imgName, entryFromCanvas(imgName, l.canvas as HTMLCanvasElement));
      const [cx, cy] = toWorld(((l.left ?? 0) + (l.right ?? 0)) / 2, ((l.top ?? 0) + (l.bottom ?? 0)) / 2);
      const [bx, by] = bonePos.get(bone) ?? [0, 0];
      const region: any = { x: round(cx - bx), y: round(cy - by), width: l.canvas.width, height: l.canvas.height };
      const slotName = uniqueName(name, (n) => doc.slots!.some((s) => s.name === n) || slotsInOrder.some((s) => s.name === n));
      if (imgName !== slotName) region.path = imgName;
      let att = region;
      if (/\[mesh\]/i.test(raw)) att = outlineMesh(region, l.canvas.width, l.canvas.height, alphaReader(images.get(imgName)!), 12, 3);
      if (l.opacity !== undefined && l.opacity < 1) att.color = 'ffffff' + Math.round(l.opacity * 255).toString(16).padStart(2, '0');
      slotsInOrder.push({ name: slotName, bone, att, img: imgName });
      slotCount++;
    }
  };
  walk(psd.children ?? [], 'root', '');
  // PSD lists bottom layers first, which is also Spine's draw order (first is drawn first).
  for (const s of slotsInOrder) {
    const blend = undefined;
    doc.slots!.push({ name: s.name, bone: s.bone, attachment: s.name, ...(blend ? { blend } : {}) });
    (skin.attachments![s.name] ??= {})[s.name] = s.att;
  }
  return { slots: slotCount, bones: boneCount };
}

const round = (v: number) => Math.round(v * 100) / 100;
