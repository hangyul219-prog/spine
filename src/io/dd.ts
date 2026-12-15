// Darkest Dungeon (DD1) packaging: one Spine 2.1.27 .skel + .atlas + .png per animation.
// Image pixels are drawn by the editor; this module decides names, layout, atlas and skeleton bytes.

import { josa } from '../model/korean';
import { seqImages, type SequenceData } from '../model/sequence';
import { hasImage, imagePath, isMesh, isRegion, type SpineDoc } from '../model/doc';
import { Skeleton, applyAnimation, animationDuration, meshWorld, regionWorld } from '../pose/skeleton';
import { atlasText, pack, withAliases, type PackResult } from './atlas';
import { readSkel21, writeSkel21 } from './binary21';
import { exportJson, importJson } from './versions';

/** Animation names the game's hero files use. Other names are fine for monsters and mods. */
export const DD_HERO_ANIMS = ['idle', 'walk', 'combat', 'afflicted', 'defend', 'investigate', 'riposte', 'heroic', 'camp'];

/** Bounds of every visible attachment over the setup pose and each animation (sampled). */
export function skeletonBounds(doc: SpineDoc, samples = 12, animations = true) {
  const sk = new Skeleton(doc);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (v: ArrayLike<number>) => { for (let i = 0; i < v.length; i += 2) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); } };
  const measure = () => {
    sk.updateWorld();
    for (const s of sk.slots) {
      const a = sk.attachment(s);
      if (isRegion(a)) grow(regionWorld(s.bone, a));
      else if (isMesh(a)) grow(meshWorld(sk, s, a));
    }
  };
  sk.setToSetup(); measure();
  for (const anim of animations ? Object.values(doc.animations ?? {}) : []) {
    const dur = animationDuration(anim);
    for (let i = 0; i <= samples; i++) { sk.setToSetup(); applyAnimation(sk, anim, (dur * i) / samples); measure(); }
  }
  if (!isFinite(x0)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Images the skeleton's attachments need, by atlas region name. */
export function usedImages(doc: SpineDoc): string[] {
  const set = new Set<string>();
  for (const skin of doc.skins ?? []) for (const atts of Object.values(skin.attachments ?? {})) for (const [key, a] of Object.entries(atts))
    if (hasImage(a)) { const s = (a as any).sequence as SequenceData | undefined; if (s) for (const n of seqImages(imagePath(a, key), s)) set.add(n); else set.add(imagePath(a, key)); }
  return [...set];
}

/** Checks the rules Darkest Dungeon's own engine needs. */
export function ddChecks(doc: SpineDoc): string[] {
  const out: string[] = [];
  for (const b of doc.bones) if ((b.scaleX ?? 1) < 0 || (b.scaleY ?? 1) < 0) out.push(`뼈 ${b.name}의 스케일이 음수예요. 게임에서 뒤집혀 보일 수 있어요.`);
  for (const [n, a] of Object.entries(doc.animations ?? {})) {
    for (const [bn, tls] of Object.entries(a.bones ?? {})) for (const k of [...(tls.scale ?? []), ...(tls.scalex ?? [])])
      if (((k.x as number) ?? (k.value as number) ?? 1) < 0 || ((k.y as number) ?? 1) < 0) { out.push(`${n}: 뼈 ${bn}에 음수 스케일 키가 있어요.`); break; }
    if (/[^a-z0-9_]/.test(n)) out.push(`애니메이션 이름 "${n}"${josa(n, '은', '는')} 영어 소문자, 숫자, 밑줄만 쓰는 게 안전해요.`);
  }
  if (!Object.keys(doc.animations ?? {}).length) out.push('애니메이션이 하나도 없어요. 다키스트 던전은 애니메이션마다 파일을 하나씩 만들어요.');
  return out;
}

export interface DDPlan {
  className: string;
  /** Packed layout of every used image, shared by all animations. */
  packed: PackResult;
  /** Path inside the zip → bytes or text. The png entries are listed in `pngPaths` for the editor to fill in. */
  files: Record<string, Uint8Array | string>;
  pngPaths: string[];
  warnings: string[];
}

/**
 * Builds the files for a Darkest Dungeon hero (or monster) folder.
 * `sizes` gives each image's pixel size. Palettes copy the same png into <class>_A.._D.
 */
export function planDD(doc: SpineDoc, className: string, sizes: Map<string, { w: number; h: number }>, opts: { palettes?: string[]; folder?: 'heroes' | 'monsters'; aliases?: Map<string, string> } = {}): DDPlan {
  const cls = className.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'hero';
  const warnings = ddChecks(doc);
  const names = usedImages(doc).filter((n) => { if (!sizes.has(n)) { warnings.push(`이미지 ${n}${josa(n, '이', '가')} 없어서 아틀라스에서 뺐어요.`); return false; } return true; });
  // A picture identical to another takes its place on the page; the rest are packed upright, and turned only when
  // that is what makes them fit the one 4096 page the game loads.
  const aliases = new Map([...(opts.aliases ?? [])].filter(([a, of]) => names.includes(a) && names.includes(of) && a !== of));
  const items = names.filter((n) => !aliases.has(n)).map((n) => ({ name: n, w: sizes.get(n)!.w, h: sizes.get(n)!.h }));
  let packed = pack(items, { max: 4096, padding: 2 });
  if (packed.pages.length > 1) {
    packed = pack(items, { max: 4096, padding: 2, rotate: true });
    if (packed.pages.length > 1) throw new Error('이미지가 4096×4096 한 장에 다 안 들어가요. 이미지 크기를 줄여 주세요.');
    warnings.push('그림을 한 장에 담으려고 몇 개를 90도 돌려 넣었어요.');
  }
  packed = withAliases(packed, aliases);
  if (aliases.size) warnings.push(`똑같은 그림 ${aliases.size}개는 한 번만 넣었어요.`);

  const b = skeletonBounds(doc);
  const full = structuredClone(doc);
  full.skeleton = { ...full.skeleton, width: Math.max(1, Math.round(b.width)), height: Math.max(1, Math.round(b.height)) };
  const { json, warnings: w2 } = exportJson(full, '2.1');
  warnings.push(...w2);
  if (!Object.keys(json.skins ?? {}).length) json.skins = { default: {} };

  const root = opts.folder ?? 'heroes';
  const palettes = opts.palettes ?? ['A'];
  const files: Record<string, Uint8Array | string> = {};
  const pngPaths: string[] = [];
  for (const anim of Object.keys(json.animations ?? {})) {
    const base = `${cls}.sprite.${anim}`;
    const one = { ...json, animations: { [anim]: json.animations[anim] } };
    files[`${root}/${cls}/anim/${base}.skel`] = writeSkel21(one);
    files[`${root}/${cls}/anim/${base}.atlas`] = atlasText([`${base}.png`], packed, '2');
    for (const p of palettes) {
      const path = root === 'heroes' ? `${root}/${cls}/${cls}_${p}/anim/${base}.png` : `${root}/${cls}/anim/${base}.png`;
      if (!pngPaths.includes(path)) pngPaths.push(path);
    }
  }
  return { className: cls, packed, files, pngPaths, warnings: [...new Set(warnings)] };
}

/**
 * Reads a set of Darkest Dungeon sprite files (any number of `<name>.sprite.<anim>.skel` + `.atlas`)
 * and merges them into one editor document. Returns the atlases so the editor can cut images out of the pngs.
 */
export function readDD(files: Record<string, Uint8Array>): { doc: SpineDoc; atlases: { atlas: string; dir: string }[]; warnings: string[] } {
  const dec = new TextDecoder();
  const skels = Object.keys(files).filter((p) => p.toLowerCase().endsWith('.skel')).sort();
  if (!skels.length) throw new Error('.skel 파일이 없어요.');
  let doc: SpineDoc | null = null;
  const warnings: string[] = [];
  for (const p of skels) {
    const { doc: d, warnings: w } = importJson(readSkel21(files[p]));
    warnings.push(...w);
    if (!doc) { doc = d; continue; }
    for (const [name, a] of Object.entries(d.animations ?? {})) {
      const key = doc.animations![name] ? `${name}_${p.split('/').pop()!.replace(/\.skel$/i, '')}` : name;
      doc.animations![key] = a;
    }
    // Later files may add bones, slots or attachments the first one lacks.
    for (const bone of d.bones) if (!doc.bones.some((x) => x.name === bone.name)) doc.bones.push(bone);
    for (const slot of d.slots ?? []) if (!doc.slots!.some((x) => x.name === slot.name)) doc.slots!.push(slot);
    for (const skin of d.skins ?? []) {
      let target = doc.skins!.find((s) => s.name === skin.name);
      if (!target) { doc.skins!.push(skin); continue; }
      target.attachments ??= {};
      for (const [slot, atts] of Object.entries(skin.attachments ?? {})) target.attachments[slot] = { ...atts, ...(target.attachments[slot] ?? {}) };
    }
    for (const c of d.ik ?? []) if (!(doc.ik ??= []).some((x) => x.name === c.name)) doc.ik.push(c);
    for (const [n, e] of Object.entries(d.events ?? {})) (doc.events ??= {})[n] ??= e;
  }
  const atlases = Object.keys(files).filter((p) => p.toLowerCase().endsWith('.atlas')).map((p) => ({ atlas: dec.decode(files[p]), dir: p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '' }));
  return { doc: doc!, atlases, warnings: [...new Set(warnings)] };
}
