// Project files (.spinestudio zip), autosave in the browser, and importing any Spine file set.

import { josa } from '../model/korean';
import { AUDIO_RE, addSound, soundBytes, soundNames } from './audio';
import { importJson } from '../io/versions';
import { isSkel21 } from '../io/binary21';
import { readSkel, skelVersion } from '../io/binary';
import { parseAtlas } from '../io/atlas';
import { readDD } from '../io/dd';
import { unzip, zip } from '../io/zip';
import { defaultSkin, newDoc, type SpineDoc } from '../model/doc';
import { matchImageFiles } from '../model/imagematch';
import { canvasToPng, cutAtlas, decodeImage, entryFromCanvas, importPsd, stripExt } from './images';
import type { ImageEntry } from './state';

export async function saveProject(doc: SpineDoc, images: Map<string, ImageEntry>, name: string): Promise<Uint8Array> {
  const files: Record<string, Uint8Array | string> = {
    'project.json': JSON.stringify({ app: 'spine-studio', version: 1, name }),
    'skeleton.json': JSON.stringify(doc, null, 1),
  };
  for (const [n, img] of images) files[`images/${n}.png`] = await canvasToPng(img.canvas);
  for (const n of soundNames()) files[`audio/${n}`] = soundBytes(n)!;
  return zip(files);
}

export interface Loaded { doc: SpineDoc; images: Map<string, ImageEntry>; name: string; notes: string[] }

/**
 * Takes any set of dropped files and works out what they are:
 * a project zip, Spine JSON or .skel (any version) with .atlas and pngs, Darkest Dungeon sprite files,
 * loose images or a PSD. Returns null when nothing in it describes a skeleton (images only).
 */
export async function importFiles(input: Record<string, Uint8Array>, current?: { doc: SpineDoc; images: Map<string, ImageEntry> }): Promise<Loaded | { imagesOnly: Map<string, ImageEntry>; notes: string[] }> {
  let files = { ...input };
  // Expand zips.
  for (const [p, b] of Object.entries(input)) if (/\.zip$|\.spinestudio$/i.test(p)) {
    delete files[p];
    const inner = await unzip(b);
    for (const [q, v] of Object.entries(inner)) files[q] = v;
  }
  const dec = new TextDecoder();
  const notes: string[] = [];
  // Sounds for events: kept by file name, played when an event with that audio fires.
  const sounds = Object.keys(files).filter((p) => AUDIO_RE.test(p));
  for (const p of sounds) { addSound(p, files[p]); delete files[p]; }
  if (sounds.length) notes.push(`소리 파일 ${sounds.length}개를 넣었어요. 이벤트 설정에서 고를 수 있어요.`);
  if (sounds.length && !Object.keys(files).length) return { imagesOnly: new Map(), notes };
  const names = Object.keys(files);
  const base = (p: string) => p.split('/').pop()!;

  // Own project.
  if (files['project.json'] && files['skeleton.json']) {
    const meta = JSON.parse(dec.decode(files['project.json']));
    const doc = importJson(JSON.parse(dec.decode(files['skeleton.json']))).doc;
    const images = new Map<string, ImageEntry>();
    for (const p of names) if (p.startsWith('images/') && p.endsWith('.png')) {
      const n = stripExt(p.slice(7));
      images.set(n, entryFromCanvas(n, await decodeImage(files[p])));
    }
    return { doc, images, name: meta.name ?? '프로젝트', notes };
  }

  // PSD.
  const psd = names.find((p) => /\.psd$/i.test(p));
  if (psd) {
    const doc = current?.doc ?? newDoc();
    const images = current?.images ?? new Map();
    const r = await importPsd(files[psd].slice().buffer, doc, images);
    notes.push(`PSD에서 슬롯 ${r.slots}개, 뼈 ${r.bones}개${r.skins ? `, 스킨 ${r.skins}개` : ''}를 만들었어요.`, ...r.notes);
    return { doc, images, name: stripExt(base(psd)).replace(/\.psd$/i, ''), notes };
  }

  const skels = names.filter((p) => /\.skel(\.bytes)?$/i.test(p));
  const jsons = names.filter((p) => /\.json$/i.test(p)).filter((p) => { try { const j = JSON.parse(dec.decode(files[p])); return !!(j.bones && (j.skeleton || j.slots)); } catch { return false; } });

  let doc: SpineDoc | null = null;
  let name = '불러온 캐릭터';
  // Darkest Dungeon: several 2.1 .skel files, one per animation.
  if (skels.length > 1 && skels.every((p) => isSkel21(files[p]))) {
    const r = readDD(Object.fromEntries(names.filter((p) => /\.(skel|atlas)$/i.test(p)).map((p) => [p, files[p]])));
    doc = r.doc; notes.push(...r.warnings);
    name = base(skels[0]).split('.')[0];
    notes.push(`다키스트 던전 파일 ${skels.length}개를 애니메이션 ${Object.keys(doc.animations ?? {}).length}개로 합쳤어요.`);
  } else if (jsons.length) {
    const r = importJson(JSON.parse(dec.decode(files[jsons[0]])));
    doc = r.doc; notes.push(...r.warnings);
    notes.push(`스파인 ${r.from} JSON을 불러왔어요.`);
    name = stripExt(base(jsons[0])).replace(/\.json$/i, '');
  } else if (skels.length) {
    const bytes = files[skels[0]];
    const r = importJson(readSkel(bytes));
    doc = r.doc; notes.push(...r.warnings);
    notes.push(`스파인 ${skelVersion(bytes) ?? r.from} 바이너리를 불러왔어요.`);
    name = base(skels[0]).replace(/\.skel(\.bytes)?$/i, '');
  }

  // Images: atlas pages cut into regions, plus any loose pngs.
  const images = new Map<string, ImageEntry>();
  const pngs = names.filter((p) => /\.(png|jpe?g|webp)$/i.test(p));
  const used = new Set<string>();
  for (const ap of names.filter((p) => /\.atlas(\.txt)?$/i.test(p))) {
    const atlas = parseAtlas(dec.decode(files[ap]));
    const pages: (HTMLCanvasElement | undefined)[] = [];
    for (const pg of atlas.pages) {
      // Page files may sit in another folder (Darkest Dungeon keeps pngs per palette).
      const hit = pngs.find((p) => p === pg.name) ?? pngs.find((p) => base(p) === base(pg.name));
      if (hit) { used.add(hit); pages.push(await decodeImage(files[hit])); }
      else { pages.push(undefined); notes.push(`아틀라스 그림 ${pg.name}${josa(pg.name, '이', '가')} 없어요.`); }
    }
    for (const [n, e] of cutAtlas(atlas, pages)) if (!images.has(n)) images.set(n, e);
  }
  // Loose pictures dropped on an open character replace the ones they stand for, matched by path or name.
  const loose = !doc && current ? matchImageFiles(pngs.filter((p) => !used.has(p)), [...current.images.keys()]) : null;
  for (const p of pngs) if (!used.has(p)) {
    const n = loose ? (loose.matched.get(p) ?? stripExt(base(p))) : stripExt(doc ? p.replace(/^.*?images\//, '') : base(p));
    images.set(n, entryFromCanvas(n, await decodeImage(files[p])));
  }
  if (!doc) return { imagesOnly: images, notes };
  defaultSkin(doc);
  return { doc, images, name, notes };
}

// ----- autosave (IndexedDB) -----

const DB = 'spine-studio', STORE = 'autosave';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function autosave(doc: SpineDoc, images: Map<string, ImageEntry>, name: string, pngCache: WeakMap<ImageEntry, Blob>) {
  const imgs: Record<string, Blob> = {};
  for (const [n, img] of images) {
    let b = pngCache.get(img);
    if (!b) { b = new Blob([(await canvasToPng(img.canvas)) as BlobPart], { type: 'image/png' }); pngCache.set(img, b); }
    imgs[n] = b;
  }
  const d = await db();
  await new Promise<void>((res, rej) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ doc: JSON.stringify(doc), images: imgs, name, at: Date.now() }, 'last');
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
  d.close();
}

export async function loadAutosave(): Promise<Loaded | null> {
  try {
    const d = await db();
    const v: any = await new Promise((res, rej) => {
      const r = d.transaction(STORE).objectStore(STORE).get('last');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    d.close();
    if (!v) return null;
    const images = new Map<string, ImageEntry>();
    for (const [n, b] of Object.entries(v.images as Record<string, Blob>)) images.set(n, entryFromCanvas(n, await decodeImage(b)));
    return { doc: JSON.parse(v.doc), images, name: v.name, notes: [] };
  } catch { return null; }
}
