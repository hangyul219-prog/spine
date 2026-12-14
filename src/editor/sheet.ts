// Parts sheets and the reference underlay: cuts a sheet of pieces into separate images, and puts a finished
// illustration under the stage so pieces can be lined up on it.

import { borderColor, crop, findPartsMasked, keyOut, removeSpecks, type CutOptions } from '../model/parts';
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
    if (bg) keyOut(data, bg, o.tolerance ?? 60);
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
    h('div', { class: 'info' }, '완성 그림을 무대 밑에 깔아 부품을 그 위에 맞춰 놓을 수 있어요. 내보내기에는 들어가지 않아요.'),
    checkField('보이기', r.show, (v) => { r.show = v; ed.emit('ui'); }),
    numField('투명도', r.opacity, upd('opacity'), { step: 0.05, min: 0.05, max: 1, digits: 2 }),
    h('div', { class: 'pair' }, numField('X', r.x, upd('x')), numField('Y', r.y, upd('y'))),
    h('div', { class: 'pair' }, numField('크기', r.scale, upd('scale'), { step: 0.01, min: 0.01, max: 20, digits: 3 }), numField('회전', r.rotation, upd('rotation'))));
  return dialog(`밑그림: ${name}`, body, [['닫기', () => {}], ['밑그림 빼기', () => setReference(ed, null)]]);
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
