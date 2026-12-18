// Parts sheets and the reference underlay: cuts a sheet of pieces into separate images, and puts a finished
// illustration under the stage so pieces can be lined up on it.

import { getAttachment, type RegionAttachment } from '../model/doc';
import { matchAll, matchPiece, type Placement, type Raster } from '../model/match';
import { borderColor, crop, defringe, findPartsMasked, keyOut, removeSpecks, type CutOptions } from '../model/parts';
import { canvasToPng, decodeImage, entryFromCanvas, stripExt } from './images';
import type { Editor } from './state';
import { checkField, dialog, h, numField, toast } from './ui';

export interface SheetOptions extends CutOptions { keyBackground?: boolean; removePins?: boolean; pad?: number; prefix?: string }

/** Cuts one image into its pieces and adds them as new images. Returns the new image names. */
export function cutSheet(ed: Editor, name: string, o: SheetOptions = {}): string[] {
  const img = ed.images.get(name);
  if (!img) return [];
  const ctx = img.canvas.getContext('2d', { willReadFrequently: true })!;
  const data = ctx.getImageData(0, 0, img.w, img.h).data;
  if (o.keyBackground !== false) {
    const bg = borderColor(data, img.w, img.h);
    if (bg) { keyOut(data, bg, o.tolerance ?? 60); defringe(data, img.w, img.h, bg, 2); }
  }
  const { boxes, labels } = findPartsMasked(data, img.w, img.h, o);
  const prefix = o.prefix ?? stripExt(name) + '_';
  const out: string[] = [];
  boxes.forEach((b, i) => {
    const piece = crop(data, img.w, b, o.pad ?? 2, labels);
    if (o.removePins !== false) removeSpecks(piece.data, piece.w, piece.h, o.keepRatio ?? 0.02);
    const c = document.createElement('canvas');
    c.width = piece.w; c.height = piece.h;
    c.getContext('2d')!.putImageData(new ImageData(piece.data as Uint8ClampedArray<ArrayBuffer>, piece.w, piece.h), 0, 0);
    let n = `${prefix}${String(i + 1).padStart(2, '0')}`;
    while (ed.images.has(n)) n += '_';
    ed.images.set(n, entryFromCanvas(n, c));
    out.push(n);
  });
  ed.emit('images');
  return out;
}

/** Erases stray marks (joint pins, dots) from an image already in the project. Returns the pixels cleared. */
export function cleanPins(ed: Editor, name: string, keepRatio = 0.02): number {
  const img = ed.images.get(name);
  if (!img) return 0;
  const ctx = img.canvas.getContext('2d', { willReadFrequently: true })!;
  const id = ctx.getImageData(0, 0, img.w, img.h);
  const n = removeSpecks(id.data, img.w, img.h, keepRatio);
  if (n) { ctx.putImageData(id, 0, 0); ed.images.set(name, entryFromCanvas(name, img.canvas)); ed.emit('images'); }
  return n;
}

export function setReference(ed: Editor, image: string | null, o: Partial<NonNullable<Editor['reference']>> = {}) {
  if (!image) ed.reference = null;
  else {
    const old = ed.reference?.image === image ? ed.reference : null;
    ed.reference = { image, x: 0, y: 0, scale: 1, rotation: 0, opacity: 0.5, show: true, ...old, ...o };
  }
  ed.emit('ui');
}

export function sheetDialog(ed: Editor, name: string) {
  const o: Required<Pick<SheetOptions, 'gap' | 'minArea' | 'tolerance' | 'keepRatio' | 'pad'>> & { keyBackground: boolean; removePins: boolean } =
    { gap: 6, minArea: 200, tolerance: 60, keepRatio: 0.02, pad: 2, keyBackground: true, removePins: true };
  const body = h('div', { class: 'form' },
    h('div', { class: 'info' }, '한 장에 여러 부품이 그려진 그림을 부품마다 따로 잘라 새 이미지로 넣어요. 배경이 한 가지 색(마젠타, 흰색)이면 투명하게 바꿔요.'),
    checkField('단색 배경 빼기', o.keyBackground, (v) => { o.keyBackground = v; }),
    numField('배경 색 허용치', o.tolerance, (v) => { o.tolerance = v; }, { min: 5, max: 200, digits: 0 }),
    numField('붙여 볼 간격(px)', o.gap, (v) => { o.gap = v; }, { min: 0, max: 60, digits: 0, title: '이보다 가까운 조각은 한 부품으로 봐요' }),
    numField('버릴 크기(px²)', o.minArea, (v) => { o.minArea = v; }, { min: 1, max: 100000, digits: 0, title: '이보다 작은 조각(관절 핀, 점)은 버려요' }),
    checkField('부품 안의 핀·점 지우기', o.removePins, (v) => { o.removePins = v; }),
    numField('여백(px)', o.pad, (v) => { o.pad = v; }, { min: 0, max: 16, digits: 0 }));
  return dialog(`부품 시트 자르기: ${name}`, body, [['자르기', () => {
    const made = cutSheet(ed, name, o);
    toast(made.length ? `부품 ${made.length}개를 잘라 이미지로 넣었어요.` : '부품을 못 찾았어요. 버릴 크기를 줄여 보세요.');
  }], ['취소', () => {}]]);
}

export function referenceDialog(ed: Editor, name: string) {
  setReference(ed, name);
  const r = ed.reference!;
  const upd = (f: keyof typeof r) => (v: number) => { (r as any)[f] = v; ed.emit('ui'); };
  const body = h('div', { class: 'form' },
    h('div', { class: 'info' }, '완성 그림을 무대 밑에 깔아 부품을 그 위에 맞춰 놓을 수 있어요. "조각 전부 밑그림에 맞춰 놓기"는 슬롯마다 보이는 조각이 완성 그림 어디에 그려졌는지 찾아 자리, 회전, 크기를 맞춰요. 내보내기에는 들어가지 않아요.'),
    checkField('보이기', r.show, (v) => { r.show = v; ed.emit('ui'); }),
    numField('투명도', r.opacity, upd('opacity'), { step: 0.05, min: 0.05, max: 1, digits: 2 }),
    h('div', { class: 'pair' }, numField('X', r.x, upd('x')), numField('Y', r.y, upd('y'))),
    h('div', { class: 'pair' }, numField('크기', r.scale, upd('scale'), { step: 0.01, min: 0.01, max: 20, digits: 3 }), numField('회전', r.rotation, upd('rotation'))));
  const place = (near: boolean) => {
    const sel = ed.sel, slot = sel?.kind === 'slot' ? sel.name : sel?.kind === 'attachment' ? sel.slot : null;
    if (near && !slot) { toast('다듬을 슬롯을 먼저 고르세요.'); return false; }
    toast(near ? '고른 조각을 밑그림에 다듬어 맞추는 중이에요…' : '조각마다 밑그림에서 자리를 찾는 중이에요…', 2500);
    setTimeout(() => {
      const res = placeOnReference(ed, near ? { slots: [slot!], near: true } : {});
      toast(res.placed.length ? `조각 ${res.placed.length}개를 밑그림 자리에 놓았어요.` + (res.missed.length ? ` 못 찾은 조각: ${res.missed.slice(0, 6).join(', ')}.` : '')
        : '밑그림에서 맞는 자리를 못 찾았어요. 조각을 대강 옮긴 뒤 "고른 조각 다듬기"를 써 보세요.', 6000);
    }, 30);
  };
  return dialog(`밑그림: ${name}`, body, [['조각 전부 밑그림에 맞춰 놓기', () => place(false)], ['고른 조각 다듬기', () => place(true)], ['닫기', () => {}], ['밑그림 빼기', () => setReference(ed, null)]]);
}

/** For scripts and automation: add PNG bytes (Uint8Array, base64 or a data URL) as an image. */
export async function addImageData(ed: Editor, name: string, data: Uint8Array | string): Promise<string> {
  let bytes: Uint8Array;
  if (typeof data === 'string') {
    const b64 = data.startsWith('data:') ? data.slice(data.indexOf(',') + 1) : data;
    bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } else bytes = data;
  const c = await decodeImage(bytes);
  const n = stripExt(name);
  ed.images.set(n, entryFromCanvas(n, c));
  ed.emit('images');
  return n;
}

/** For scripts: an image of the project as base64 PNG. */
export async function imagePngBase64(ed: Editor, name: string): Promise<string | null> {
  const img = ed.images.get(name);
  if (!img) return null;
  const bytes = await canvasToPng(img.canvas);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Lays the pictures shown in the slots onto the reference underlay: finds where each piece is drawn in the
 * finished picture and moves its region attachment there (position, turn and size). With `near`, only the given
 * slots move, and only within a short reach of where they already are, for pieces dragged roughly into place.
 */
export function placeOnReference(ed: Editor, o: { slots?: string[]; near?: boolean; maxTurn?: number } = {}): { placed: string[]; missed: string[] } {
  const r = ed.reference, ref = r && ed.images.get(r.image);
  if (!r || !ref) return { placed: [], missed: [] };
  const pixels = (n: string) => { const e = ed.images.get(n); return e ? { w: e.w, h: e.h, rgba: e.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, e.w, e.h).data } : null; };
  const picture = pixels(r.image)!;
  const rad = (r.rotation * Math.PI) / 180, cr = Math.cos(rad), sr = Math.sin(rad);
  const toWorld = (px: number, py: number): [number, number] => {
    const dx = (px - ref.w / 2) * r.scale, dy = -(py - ref.h / 2) * r.scale;
    return [r.x + dx * cr - dy * sr, r.y + dx * sr + dy * cr];
  };
  const toPicture = (wx: number, wy: number): [number, number] => {
    const dx = wx - r.x, dy = wy - r.y, u = dx * cr + dy * sr, v = -dx * sr + dy * cr;
    return [u / r.scale + ref.w / 2, -v / r.scale + ref.h / 2];
  };
  const sk = ed.sk, want = o.slots && new Set(o.slots);
  const jobs: { slot: string; att: RegionAttachment; img: string; piece: Raster }[] = [];
  const missed: string[] = [];
  for (const s of ed.doc.slots ?? []) {
    if (!s.attachment || (want && !want.has(s.name))) continue;
    const att = getAttachment(ed.doc, ed.skin ?? null, s.name, s.attachment) as (RegionAttachment & { type?: string; path?: string }) | undefined;
    if (!att || (att.type ?? 'region') !== 'region') continue;
    const img = att.path ?? s.attachment, piece = img === r.image ? null : pixels(img);
    if (piece) jobs.push({ slot: s.name, att, img, piece }); else missed.push(s.name);
  }
  if (!jobs.length) return { placed: [], missed };
  let found: (Placement | undefined)[];
  if (o.near) {
    found = jobs.map((j) => {
      const b = sk.findBone(ed.doc.slots!.find((s) => s.name === j.slot)!.bone);
      const [wx, wy] = b.localToWorld(j.att.x ?? 0, j.att.y ?? 0);
      const [px, py] = toPicture(wx, wy);
      const turn = b.worldRotationX + (j.att.rotation ?? 0) - r.rotation;
      return matchPiece(picture, j.piece, { near: { x: px, y: py, radius: Math.max(j.piece.w, j.piece.h) * 0.5, rotation: turn }, maxTurn: o.maxTurn ?? 15 })[0];
    });
  } else found = matchAll(picture, jobs.map((j) => j.piece), { maxTurn: o.maxTurn ?? 30 });
  const placed: string[] = [];
  ed.edit('밑그림에 맞춰 놓기', () => {
    jobs.forEach((j, i) => {
      const p = found[i];
      if (!p || p.covered < 0.3) { missed.push(j.slot); return; }
      const b = sk.findBone(ed.doc.slots!.find((s) => s.name === j.slot)!.bone);
      const [wx, wy] = toWorld(p.x, p.y);
      const [lx, ly] = b.worldToLocal(wx, wy);
      const k = p.scale * r.scale;
      j.att.x = lx; j.att.y = ly;
      j.att.rotation = p.rotation + r.rotation - b.worldRotationX;
      j.att.width = j.piece.w; j.att.height = j.piece.h;
      j.att.scaleX = k / (b.worldScaleX || 1); j.att.scaleY = k / (b.getWorldScaleY() || 1);
      placed.push(j.slot);
    });
  });
  return { placed, missed };
}
