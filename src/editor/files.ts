// File menu: new, open/import, save project, export (any Spine version, JSON or binary, atlas) and Darkest Dungeon.

import { ro } from '../model/korean';
import { EXPORT_VERSIONS, exportJson, type ExportVersion } from '../io/versions';
import { writeSkel, SKEL_VERSIONS } from '../io/binary';
import { atlasText, bleed, pack, placeTransform, trimBox, withAliases } from '../io/atlas';
import { encodePng } from '../io/png';
import { DD_HERO_ANIMS, ddChecks, planDD, usedImages, skeletonBounds } from '../io/dd';
import { zip } from '../io/zip';
import { hasImage, imagePath, isRegion, newDoc } from '../model/doc';
import { seqImages } from '../model/sequence';
import { mirrorSkeleton } from '../model/mirror';
import { scaleSkeleton } from '../model/scaledoc';
import { mergeAnimations, type MergeResult } from '../model/merge';
import { fillDDMotions } from '../model/humanoid';
import { canvasToPng, drawPages, entryFromCanvas, sameImages } from './images';
import { importFiles, saveProject } from './project';
import type { Editor } from './state';
import { parseScales, scaleSuffix } from '../model/scales';
import { button, checkField, dialog, download, h, numField, pickFiles, readFiles, selectField, textField, toast } from './ui';

export async function importFromFiles(ed: Editor, files: Record<string, Uint8Array>, onFit: () => void) {
  if (!Object.keys(files).length) return;
  try {
    const r = await importFiles(files, { doc: ed.doc, images: ed.images });
    if ('imagesOnly' in r) {
      for (const [n, e] of r.imagesOnly) ed.images.set(n, e);
      ed.rebuild(); ed.emit('images');
      toast((r.imagesOnly.size ? `이미지 ${r.imagesOnly.size}개를 넣었어요. 이미지 패널에서 화면으로 끌어다 놓으세요. ` : '') + r.notes.join(' '));
      return;
    }
    // PSD into the current project adds to it (undoable); a skeleton file replaces the project, or, when a
    // character is open, can bring just its animations over (Spine's Import Data into an existing skeleton).
    if (r.doc === ed.doc) { ed.images = r.images; ed.dirty = true; ed.rebuild(); ed.emit('doc:psd'); }
    else {
      const anims = Object.keys(r.doc.animations ?? {});
      if (ed.doc.bones.length > 1 && anims.length) {
        let pick: 'open' | 'merge' | null = null;
        await dialog('불러오기', h('div', { class: 'form' },
          h('div', {}, `${r.name}에 애니메이션 ${anims.length}개가 있어요. 새로 열까요, 아니면 지금 캐릭터에 애니메이션만 합칠까요?`),
          h('div', { class: 'info' }, '합치면 이름이 같은 뼈·슬롯·제약·메시를 움직이는 키만 가져와요. 같은 뼈대로 만든 다른 파일의 동작을 옮길 때 써요. 되돌리기로 취소할 수 있어요.')),
          [['애니메이션만 합치기', () => { pick = 'merge'; }], ['새로 열기', () => { pick = 'open'; }], ['취소', () => {}]]);
        if (!pick) return;
        if (pick === 'merge') {
          let res: MergeResult | null = null;
          ed.edit('애니메이션 합치기', () => { res = mergeAnimations(ed.doc, r.doc); });
          const m = res as MergeResult | null;
          if (!m) return;
          if (m.added.length) { ed.anim = m.added[0].to; ed.emit('anim'); }
          const lines = [`애니메이션 ${m.added.length}개를 합쳤어요: ${m.added.map((a) => a.from === a.to ? a.to : `${a.from} → ${a.to}`).join(', ')}.`];
          if (m.skipped.length) lines.push(`여기 없어서 빼고 가져온 것: ${m.skipped.slice(0, 12).join(', ')}${m.skipped.length > 12 ? ` 외 ${m.skipped.length - 12}개` : ''}.`);
          if (lines.length === 1) toast(lines[0], 5000); else showNotes('애니메이션 합치기', lines);
          return;
        }
      }
      ed.load(r.doc, r.images, r.name);
    }
    onFit();
    // One line is just what was loaded; warnings come as more lines and get a dialog so they aren't missed.
    if (r.notes.length === 1) toast(r.notes[0], 5000);
    else if (r.notes.length) showNotes('불러오기', r.notes);
  } catch (e) {
    console.error(e);
    toast('불러오지 못했어요: ' + (e as Error).message, 6000);
  }
}

export async function openDialog(ed: Editor, onFit: () => void, folder = false) {
  const picked = await pickFiles('.json,.skel,.bytes,.atlas,.txt,.png,.jpg,.jpeg,.webp,.psd,.zip,.spinestudio,.wav,.ogg,.mp3,.m4a', true, folder);
  if (!picked.length) return;
  await importFromFiles(ed, await readFiles(picked), onFit);
}

export async function newProject(ed: Editor) {
  if (ed.dirty) {
    let ok = false;
    await dialog('새로 만들기', h('div', {}, '저장하지 않은 작업이 있어요. 그래도 새로 만들까요? (브라우저 자동 저장본은 덮어써져요)'), [['새로 만들기', () => { ok = true; }], ['취소', () => {}]]);
    if (!ok) return;
  }
  ed.load(newDoc(), new Map(), '새 캐릭터');
}

export async function saveProjectFile(ed: Editor) {
  const bytes = await saveProject(ed.doc, ed.images, ed.projectName);
  download(`${safe(ed.projectName)}.spinestudio`, bytes, 'application/zip');
  ed.dirty = false; ed.emit('saved');
}

function safe(s: string) { return s.replace(/[\\/:*?"<>|]/g, '_').trim() || 'character'; }

function showNotes(title: string, notes: string[]) {
  return dialog(title, h('ul', { class: 'notes' }, notes.map((n) => h('li', {}, n))), [['확인', () => {}]]);
}

export interface AtlasOptions { max: number; padding: number; pot: boolean; scale: number; trim: boolean; pma: boolean; filter: 'Linear' | 'Nearest' | 'MipMapLinearLinear'; rotate?: boolean; alias?: boolean; bleed?: boolean }

/**
 * Builds atlas pages for the images the skeleton uses: scaled, with transparent edges stripped from
 * images that only region attachments use (meshes keep theirs so every runtime version maps UVs the same),
 * optionally premultiplied, split over as many pages as the max size needs.
 */
/** A page as PNG, written from raw pixels so bleed colours under clear pixels survive. PMA multiplies colour by alpha first. */
export async function pagePng(c: HTMLCanvasElement, o: { pma?: boolean; bleed?: boolean }): Promise<Uint8Array> {
  if (!o.pma && !o.bleed) return canvasToPng(c);
  const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  if (o.bleed) bleed(px, c.width, c.height);
  if (o.pma) for (let q = 0; q < px.length; q += 4) { const a = px[q + 3] / 255; px[q] = Math.round(px[q] * a); px[q + 1] = Math.round(px[q + 1] * a); px[q + 2] = Math.round(px[q + 2] * a); }
  return encodePng(px, c.width, c.height);
}

/** Pixels followed by the trim offsets, so two pictures only match when they also sit the same in their frames. */
function concatPixels(a: Uint8ClampedArray, extra: (number | undefined)[]) {
  const out = new Uint8ClampedArray(a.length + extra.length * 2);
  out.set(a);
  extra.forEach((v, i) => { out[a.length + i * 2] = (v ?? 0) & 255; out[a.length + i * 2 + 1] = ((v ?? 0) >> 8) & 255; });
  return out;
}

export async function buildAtlas(ed: Editor, base: string, style: '4' | '2', o: AtlasOptions) {
  const names = usedImages(ed.doc).filter((n) => ed.images.has(n));
  const missing = usedImages(ed.doc).filter((n) => !ed.images.has(n));
  const meshImages = new Set<string>();
  for (const skin of ed.doc.skins ?? []) for (const atts of Object.values(skin.attachments ?? {})) for (const [key, a] of Object.entries(atts))
    if (hasImage(a) && !isRegion(a)) { const sq = (a as any).sequence; for (const n of sq ? seqImages(imagePath(a, key), sq) : [imagePath(a, key)]) meshImages.add(n); }
  const scale = Math.min(1, Math.max(0.05, o.scale || 1));
  const src = new Map<string, { canvas: HTMLCanvasElement; sx: number; sy: number }>();
  let trimmedCount = 0;
  const items = names.map((n) => {
    const img = ed.images.get(n)!;
    const w = Math.max(1, Math.round(img.w * scale)), hh = Math.max(1, Math.round(img.h * scale));
    let canvas = img.canvas;
    if (w !== img.w || hh !== img.h) {
      canvas = document.createElement('canvas'); canvas.width = w; canvas.height = hh;
      const g = canvas.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(img.canvas, 0, 0, w, hh);
    }
    if (o.trim && !meshImages.has(n)) {
      const box = trimBox(canvas.getContext('2d')!.getImageData(0, 0, w, hh).data, w, hh);
      if (box.w !== w || box.h !== hh) trimmedCount++;
      src.set(n, { canvas, sx: box.x, sy: box.y });
      return { name: n, w: box.w, h: box.h, ox: box.ox, oy: box.oy, ow: w, oh: hh };
    }
    src.set(n, { canvas, sx: 0, sy: 0 });
    return { name: n, w, h: hh };
  });
  // Pictures that are the same pixels (after trimming, at the same offsets) are packed once and listed under every name.
  const byName = new Map(items.map((it) => [it.name, it]));
  const aliases = o.alias ? sameImages(names, (n) => {
    const it: any = byName.get(n)!, s0 = src.get(n)!;
    const data = s0.canvas.getContext('2d')!.getImageData(s0.sx, s0.sy, it.w, it.h).data;
    return { w: it.w, h: it.h, data: concatPixels(data, [it.ox, it.oy, it.ow, it.oh]) };
  }) : new Map<string, string>();
  const packed = pack(items.filter((it) => !aliases.has(it.name)), o);
  const res = withAliases(packed, aliases);
  const pageNames = res.pages.map((_, i) => (res.pages.length > 1 ? `${base}_${i + 1}.png` : `${base}.png`));
  const canvases = res.pages.map((p, i) => {
    const c = document.createElement('canvas');
    c.width = p.w; c.height = p.h;
    const g = c.getContext('2d')!;
    for (const r of packed.rects) if (r.page === i) { const s = src.get(r.name)!; g.setTransform(...placeTransform(r)); g.drawImage(s.canvas, s.sx, s.sy, r.w, r.h, 0, 0, r.w, r.h); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    return c;
  });
  const files: Record<string, Uint8Array | string> = {};
  files[`${base}.atlas`] = atlasText(pageNames, res, style, { pma: o.pma && style === '4', filter: o.filter });
  for (let i = 0; i < canvases.length; i++) files[pageNames[i]] = await pagePng(canvases[i], { pma: o.pma, bleed: !!o.bleed && !o.pma });
  return { files, missing, pages: res.pages.length, trimmed: trimmedCount, aliased: aliases.size, rotated: packed.rects.filter((r) => r.rotated).length, sizes: res.pages.map((p) => `${p.w}×${p.h}`) };
}

/** Every picture as its own PNG at its full size (trimmed atlas regions get their clear border back), under its own
 *  name and folders: Spine's Texture Unpacker, and the "images folder" way of exporting without an atlas. */
export async function looseImages(ed: Editor, o: { scale?: number; all?: boolean; folder?: string } = {}) {
  const used = usedImages(ed.doc);
  const names = o.all ? [...ed.images.keys()] : used.filter((n) => ed.images.has(n));
  const missing = o.all ? [] : used.filter((n) => !ed.images.has(n));
  const k = Math.min(1, Math.max(0.05, o.scale || 1)), files: Record<string, Uint8Array> = {};
  for (const n of names) {
    const e = ed.images.get(n)!;
    let c = e.canvas;
    if (k !== 1) {
      c = document.createElement('canvas'); c.width = Math.max(1, Math.round(e.w * k)); c.height = Math.max(1, Math.round(e.h * k));
      const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(e.canvas, 0, 0, c.width, c.height);
    }
    files[`${o.folder ?? ''}${n}.png`] = await canvasToPng(c);
  }
  return { files, count: names.length, missing };
}

export async function unpackDialog(ed: Editor) {
  if (!ed.images.size) { toast('풀어낼 그림이 없어요. 아틀라스나 스파인 파일을 먼저 여세요.'); return; }
  const st = { all: false };
  const used = usedImages(ed.doc).filter((n) => ed.images.has(n)).length;
  await dialog('그림 낱장으로 저장 (아틀라스 풀기)', h('div', { class: 'form' },
    checkField(`캐릭터가 쓰지 않는 그림도 넣기 (모두 ${ed.images.size}개, 쓰는 그림 ${used}개)`, st.all, (v) => { st.all = v; }),
    h('div', { class: 'info' }, '그림마다 PNG 한 장으로, 원래 크기 그대로(아틀라스에서 잘려 있던 투명한 테두리까지) 폴더 이름을 살려 zip에 담아요. 포토샵에서 고친 뒤 같은 이름으로 다시 넣으면 뼈와 메시는 그대로 두고 그림만 바뀌어요.')),
  [['저장', async () => {
    const r = await looseImages(ed, { all: st.all });
    download(`${safe(ed.projectName)}-images.zip`, zip(r.files), 'application/zip');
    toast(`그림 ${r.count}장을 낱장 PNG로 저장했어요.`);
  }], ['닫기', () => {}]]);
}

export async function exportDialog(ed: Editor) {
  const st = { version: '4.2' as ExportVersion, format: 'json', pretty: true, atlas: true, max: 2048, padding: 2, pot: false, bake: true, name: safe(ed.projectName),
    scale: 1, trim: true, pma: false, filter: 'Linear' as AtlasOptions['filter'], rotate: true, alias: true, bleed: true, loose: false, more: '' };
  const binaryOk = (v: string) => (SKEL_VERSIONS as readonly string[]).includes(v);
  const fmtRow = h('div');
  const renderFmt = () => {
    fmtRow.replaceChildren(selectField('형식', st.format, binaryOk(st.version) ? [['json', 'JSON (.json)'], ['binary', '바이너리 (.skel)']] : [['json', 'JSON (.json)']], (v) => { st.format = v; }));
    if (!binaryOk(st.version)) st.format = 'json';
  };
  renderFmt();
  const body = h('div', { class: 'form' },
    textField('파일 이름', st.name, (v) => { st.name = safe(v); }),
    selectField('스파인 버전', st.version, EXPORT_VERSIONS.map((v) => [v, v === '4.3' ? '4.3 (최신 베타)' : v === '4.2' ? '4.2 (물리 포함)' : v === '2.1' ? '2.1 (다키스트 던전 등 옛 게임)' : v]), (v) => { st.version = v as ExportVersion; renderFmt(); }),
    fmtRow,
    checkField('JSON 보기 좋게 줄바꿈', st.pretty, (v) => { st.pretty = v; }),
    checkField('물리·제약·슬라이더를 키로 구워 움직임 남기기 (낮은 버전)', st.bake, (v) => { st.bake = v; }),
    selectField('그림', 'atlas', [['atlas', '아틀라스로 묶기 (.atlas + .png)'], ['loose', '낱장 PNG로 (images 폴더, 스파인의 팩 없음)'], ['none', '그림은 빼기']], (v) => { st.atlas = v === 'atlas'; st.loose = v === 'loose'; }),
    h('div', { class: 'pair' },
      selectField('아틀라스 최대 크기', String(st.max), [['1024', '1024'], ['2048', '2048'], ['4096', '4096'], ['8192', '8192']], (v) => { st.max = +v; }),
      numField('간격', st.padding, (v) => { st.padding = v; }, { min: 0, max: 16, digits: 0 })),
    h('div', { class: 'pair' },
      selectField('이미지 배율', String(st.scale), [['1', '100%'], ['0.75', '75%'], ['0.5', '50%'], ['0.25', '25%']], (v) => { st.scale = +v; }),
      selectField('필터', st.filter, [['Linear', '부드럽게 (Linear)'], ['MipMapLinearLinear', '밉맵 (멀리서도 깔끔)'], ['Nearest', '픽셀 그대로 (Nearest)']], (v) => { st.filter = v as AtlasOptions['filter']; })),
    textField('더 작은 아틀라스도 함께 (배율을 쉼표로, 예: 0.5, 0.25)', st.more, (v) => { st.more = v; }),
    checkField('투명한 테두리 잘라내기 (메시가 쓰는 이미지는 그대로)', st.trim, (v) => { st.trim = v; }),
    checkField('미리 곱한 알파 (PMA, 4.x)', st.pma, (v) => { st.pma = v; }),
    checkField('2의 거듭제곱 크기', st.pot, (v) => { st.pot = v; }),
    checkField('돌려 넣기 (빈자리가 줄면 90도 돌려서)', st.rotate, (v) => { st.rotate = v; }),
    checkField('똑같은 그림은 한 번만', st.alias, (v) => { st.alias = v; }),
    checkField('가장자리 색 채우기 (확대할 때 테두리가 검거나 희게 번지지 않게, PMA가 아닐 때)', st.bleed, (v) => { st.bleed = v; }),
    h('div', { class: 'info' }, '낮은 버전으로 내보내면 그 버전에 없는 물리와 제약은 프레임마다 뼈 키로 구워서 움직임을 그대로 남기고, 그 밖에 빠진 것은 내보낸 다음 알려 드려요. 바이너리(.skel)는 2.1, 3.7, 3.8, 4.0, 4.1, 4.2, 4.3으로 쓸 수 있고, 3.0~3.6은 JSON으로 내보내요.'));
  await dialog('내보내기', body, [['내보내기', async () => {
    try {
      // Like Spine's own export, the header carries the setup pose's bounds, which some engines use to size the character.
      const b = skeletonBounds(ed.doc, 0, false), r2 = (v: number) => Math.round(v * 100) / 100;
      const doc = { ...ed.doc, skeleton: { ...ed.doc.skeleton, x: r2(b.x), y: r2(b.y), width: r2(b.width), height: r2(b.height), ...(st.loose ? { images: './images/' } : {}) } };
      const { json, warnings } = exportJson(doc, st.version, { bake: st.bake });
      const files: Record<string, Uint8Array | string> = {};
      let atlasInfo = '';
      if (st.format === 'binary') {
        files[`${st.name}.skel`] = writeSkel(json, st.version);
      } else files[`${st.name}.json`] = JSON.stringify(json, null, st.pretty ? 2 : undefined);
      if (st.atlas) {
        const style = st.version.startsWith('4') ? '4' : '2';
        const opts = { max: st.max, padding: st.padding, pot: st.pot, scale: st.scale, trim: st.trim, pma: st.pma && style === '4', filter: st.filter, rotate: st.rotate, alias: st.alias, bleed: st.bleed };
        const a = await buildAtlas(ed, st.name, style, opts);
        Object.assign(files, a.files);
        // Spine's packer scales: the same skeleton with a smaller atlas beside it (name@0.5x.atlas), for smaller screens.
        const more = parseScales(st.more, st.scale), extra: string[] = [];
        for (const k of more.scales) {
          const b = await buildAtlas(ed, st.name + scaleSuffix(k), style, { ...opts, scale: k });
          Object.assign(files, b.files);
          extra.push(`${st.name}${scaleSuffix(k)}.atlas (${b.sizes.join(', ')})`);
        }
        if (more.bad.length) warnings.push(`배율로 읽지 못한 값은 뺐어요 (0.05~1 사이 숫자나 %만 돼요): ${more.bad.join(', ')}`);
        atlasInfo = ` 아틀라스 ${a.pages}장 (${a.sizes.join(', ')})${a.trimmed ? `, 테두리 잘라낸 이미지 ${a.trimmed}개` : ''}${a.rotated ? `, 돌려 넣은 이미지 ${a.rotated}개` : ''}${a.aliased ? `, 한 번만 넣은 같은 그림 ${a.aliased}개` : ''}${st.scale !== 1 ? `, 배율 ${st.scale * 100}%` : ''}.`;
        if (extra.length) atlasInfo += ` 작은 아틀라스도 함께 넣었어요: ${extra.join(', ')}.`;
        if (st.pma && style !== '4') warnings.push('PMA 표시는 4.x 아틀라스에만 들어가요. 이 버전에서는 PMA를 쓰지 않았어요.');
        if (a.missing.length) warnings.push(`그림이 없는 이미지 ${a.missing.length}개는 아틀라스에서 뺐어요: ${a.missing.slice(0, 5).join(', ')}${a.missing.length > 5 ? ' …' : ''}`);
      }
      if (st.loose) {
        const l = await looseImages(ed, { scale: st.scale, folder: 'images/' });
        Object.assign(files, l.files);
        atlasInfo = ` 그림 ${l.count}장을 images 폴더에 낱장으로 넣었어요.`;
        if (l.missing.length) warnings.push(`그림이 없는 이미지 ${l.missing.length}개는 뺐어요: ${l.missing.slice(0, 5).join(', ')}${l.missing.length > 5 ? ' …' : ''}`);
      }
      const names = Object.keys(files);
      if (names.length === 1) download(names[0], files[names[0]]);
      else download(`${st.name}-spine${st.version}.zip`, zip(files), 'application/zip');
      if (warnings.length) showNotes(`스파인 ${st.version}${ro(st.version)} 내보내며 바뀐 점`, atlasInfo ? [...warnings, atlasInfo.trim()] : warnings);
      else toast(`스파인 ${st.version}${ro(st.version)} 내보냈어요.${atlasInfo}`, 6000);
    } catch (e) { console.error(e); toast('내보내지 못했어요: ' + (e as Error).message, 6000); return false; }
  }], ['취소', () => {}]]);
}

/** Rough height of a Darkest Dungeon hero in skeleton units, for the default export size. */
const DD_TALL = 450;

/** Copies of the project's images resized by k, smoothly, for an export drawn at another size. */
function resizedImages(ed: Editor, k: number) {
  const out = new Map<string, ReturnType<typeof entryFromCanvas>>();
  for (const [n, e] of ed.images) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(e.w * k)); c.height = Math.max(1, Math.round(e.h * k));
    const x = c.getContext('2d')!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(e.canvas, 0, 0, c.width, c.height);
    out.set(n, entryFromCanvas(n, c));
  }
  return out;
}

export async function ddDialog(ed: Editor, keep?: object) {
  const tall = Math.round(skeletonBounds(ed.doc, 1, false).height);
  const st = { ...{ cls: safe(ed.projectName).toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'hero', folder: 'heroes' as 'heroes' | 'monsters', flip: false, A: true, B: false, C: false, D: false, height: tall > DD_TALL * 1.5 ? DD_TALL : tall }, ...keep };
  const have = Object.keys(ed.doc.animations ?? {});
  const missing = DD_HERO_ANIMS.filter((a) => !have.includes(a));
  const checks = ddChecks(ed.doc);
  const body = h('div', { class: 'form' },
    h('div', { class: 'info' }, '다키스트 던전(1편)은 스파인 2.1.27 바이너리를 애니메이션마다 따로 읽어요. 파일 이름과 폴더를 게임 규칙대로 만들어 zip으로 드려요. 압축을 모드 폴더에 풀면 돼요.'),
    textField('직업 이름(영문)', st.cls, (v) => { st.cls = v; }),
    selectField('종류', st.folder, [['heroes', '영웅 (heroes)'], ['monsters', '몬스터 (monsters)']], (v) => { st.folder = v as any; }),
    checkField('좌우 뒤집어서 내보내기 (영웅은 오른쪽, 몬스터는 왼쪽을 봐요)', st.flip, (v) => { st.flip = v; }),
    numField('게임 안 키(단위)', st.height, (v) => { st.height = v; }, { min: 50, max: 4000, digits: 0, title: `지금 셋업 자세 키는 ${tall}이에요. 다르게 넣으면 뼈대, 동작, 그림을 모두 같은 비율로 줄이거나 늘려 내보내요 (프로젝트는 그대로).` }),
    tall > DD_TALL * 1.5 ? h('div', { class: 'info' }, `지금 키(${tall})는 게임 영웅보다 훨씬 커요. 게임 안 키에 맞춰 뼈대와 그림을 함께 줄여 내보내요. 게임에서 크기가 다르면 이 값을 바꿔 다시 만드세요.`) : null,
    h('div', { class: 'row' }, h('span', { class: 'lab' }, '팔레트'), ...(['A', 'B', 'C', 'D'] as const).map((p) => checkField(p, st[p], (v) => { st[p] = v; }))),
    h('div', { class: 'info' }, `가진 애니메이션: ${have.join(', ') || '(없음)'}`),
    missing.length ? h('div', { class: 'warn' }, `영웅에게 보통 있는 애니메이션 중 없는 것: ${missing.join(', ')}`) : null,
    missing.length ? h('div', { class: 'row' }, button('없는 동작 자동으로 만들기', () => {
      let r = { made: [] as string[], notes: [] as string[] };
      ed.edit('다키스트 던전 동작 채우기', () => { r = fillDDMotions(ed.doc, missing); });
      if (!r.made.length) { toast(r.notes[0] ?? '만들 동작이 없어요.', 5000); return; }
      toast([`${r.made.join(', ')} 애니메이션을 만들었어요. 애니메이션 모드에서 다듬을 수 있어요.`, ...r.notes].join(' '), 6000);
      // Show the dialog again with the new list.
      document.querySelector('.modal-back')?.dispatchEvent(new PointerEvent('pointerdown'));
      setTimeout(() => ddDialog(ed, st), 0);
    }, { title: '대기·전투·막기·둘러보기·반격·야영 같은 동작을 사람 뼈대 자동 동작으로 채워요 (되돌리기 됨)' })) : null,
    checks.length ? h('ul', { class: 'notes warn' }, checks.map((c) => h('li', {}, c))) : null);
  await dialog('다키스트 던전으로 내보내기', body, [['만들기', async () => {
    try {
      const k = tall > 0 && st.height > 0 && Math.abs(st.height - tall) > 0.5 ? st.height / tall : 1;
      // Pictures keep twice the drawn density (up to their own size) so they stay sharp when the game zooms in.
      const images = k === 1 ? ed.images : resizedImages(ed, Math.min(1, 2 * k));
      const sizes = new Map([...images].map(([n, e]) => [n, { w: e.w, h: e.h }]));
      const palettes = (['A', 'B', 'C', 'D'] as const).filter((p) => st[p]);
      const doc = st.flip || k !== 1 ? structuredClone(ed.doc) : ed.doc;
      if (k !== 1) scaleSkeleton(doc, k);
      if (st.flip) mirrorSkeleton(doc);
      const pixelsOf = (n: string) => { const e = images.get(n); if (!e) return null; try { return { w: e.w, h: e.h, data: e.canvas.getContext('2d')!.getImageData(0, 0, e.w, e.h).data }; } catch { return null; } };
      const aliases = sameImages(usedImages(doc).filter((n) => images.has(n)), pixelsOf);
      const plan = planDD(doc, st.cls, sizes, { palettes: palettes.length ? palettes : ['A'], folder: st.folder, aliases });
      // Draw each place once (aliases share it), then fill clear pixels with edge colour: the game filters without PMA.
      const [page] = drawPages({ pages: plan.packed.pages, rects: plan.packed.rects.filter((r) => !aliases.has(r.name)) }, images);
      const png = page ? await pagePng(page, { bleed: true }) : new Uint8Array();
      const files = { ...plan.files };
      for (const p of plan.pngPaths) files[p] = png;
      download(`${plan.className}-darkest-dungeon.zip`, zip(files), 'application/zip');
      const n = Object.keys(plan.files).filter((p) => p.endsWith('.skel')).length;
      showNotes('다키스트 던전 파일을 만들었어요', [`.skel ${n}개, .atlas ${n}개, .png ${plan.pngPaths.length}개`, ...plan.warnings]);
    } catch (e) { console.error(e); toast('만들지 못했어요: ' + (e as Error).message, 6000); return false; }
  }], ['취소', () => {}]]);
}

/** A note for sounds the events name but the project does not have. */
function soundNote(track: { missing: string[] } | null) {
  return track?.missing.length ? ` 소리 파일 ${track.missing.slice(0, 3).join(', ')}${track.missing.length > 3 ? ' 등' : ''}이 없어서 그 소리는 빠졌어요. 파일을 가져오면 들어가요.` : '';
}

/** Exports an animation as pictures or video: a PNG sequence in a zip, or a WebM, like Spine's image and video export. */
export async function mediaDialog(ed: Editor) {
  const anims = Object.keys(ed.doc.animations ?? {});
  if (!anims.length) { toast('애니메이션이 없어요. 먼저 애니메이션을 만드세요.'); return; }
  const { pngSequence, webmVideo, gifAnimation, soundtrack } = await import('./render');
  const { wav, pcm16 } = await import('../model/soundtrack');
  const st = { anim: ed.anim && anims.includes(ed.anim) ? ed.anim : anims[0], kind: 'png' as 'png' | 'gif' | 'webm' | 'mov', fps: 30, scale: 1, bg: false, color: '#202020', physics: true, loops: 1,
    sound: Object.values(ed.doc.animations ?? {}).some((a: any) => (a.events ?? []).some((k: any) => (ed.doc.events as any)?.[k.name]?.audio)) };
  const body = h('div', { class: 'form' },
    selectField('애니메이션', st.anim, anims.map((a) => [a, a]), (v) => { st.anim = v; }),
    selectField('형식', st.kind, [['png', 'PNG 그림 묶음 (.zip, 투명 배경)'], ['gif', '움직이는 GIF (계속 반복)'], ['mov', 'MOV 영상 (PNG 코덱, 투명 배경, 영상 편집기용)'], ['webm', 'WebM 영상']], (v) => { st.kind = v as 'png' | 'gif' | 'webm' | 'mov'; }),
    h('div', { class: 'pair' },
      numField('초당 프레임', st.fps, (v) => { st.fps = v; }, { min: 1, max: 120, digits: 0 }),
      selectField('배율', String(st.scale), [['0.5', '50%'], ['1', '100%'], ['2', '200%']], (v) => { st.scale = +v; })),
    checkField('배경색 깔기 (PNG, GIF, MOV)', st.bg, (v) => { st.bg = v; }),
    textField('배경색', st.color, (v) => { st.color = v; }),
    checkField('물리를 프레임마다 움직이기', st.physics, (v) => { st.physics = v; }),
    numField('영상 반복 횟수', st.loops, (v) => { st.loops = v; }, { min: 1, max: 10, digits: 0 }),
    checkField('이벤트 소리 넣기 (MOV·WebM에 넣고, PNG 묶음에는 .wav로)', st.sound, (v) => { st.sound = v; }),
    h('div', { class: 'info' }, '움직임 전체가 들어가게 크기를 맞춰요. 뼈와 손잡이는 빼고 그림만 그려요. GIF는 256색이라 배경색을 깔면 가장자리가 더 매끄러워요. WebM은 실제 시간만큼 걸리고, MOV는 프레임을 그대로 담아 바로 만들어져요.'));
  await dialog('그림·영상으로 내보내기', body, [['내보내기', async () => {
    try {
      if (st.kind === 'png') {
        const files = await pngSequence(ed, st.anim, { fps: st.fps, scale: st.scale, background: st.bg ? st.color : undefined, physics: st.physics });
        const n = Object.keys(files).length;
        const track = st.sound ? await soundtrack(ed, st.anim, n / st.fps, n / st.fps) : null;
        if (track) files[`${st.anim}_sound.wav`] = wav(track.left, track.right, track.rate);
        download(`${safe(st.anim)}-png.zip`, zip(files), 'application/zip');
        toast(`PNG ${n}장을 묶었어요.${track ? ` 이벤트 소리 ${track.cues}번을 .wav 하나로 넣었어요.` : ''}${soundNote(track)}`, 5000);
      } else if (st.kind === 'gif') {
        const g = await gifAnimation(ed, st.anim, { fps: Math.min(st.fps, 50), scale: st.scale, background: st.bg ? st.color : undefined, physics: st.physics });
        if (!g) return false;
        download(`${safe(st.anim)}.gif`, g, 'image/gif');
        toast(`GIF를 만들었어요 (${Math.round(g.length / 1024)}KB).`);
      } else if (st.kind === 'mov') {
        const files = await pngSequence(ed, st.anim, { fps: st.fps, scale: st.scale, background: st.bg ? st.color : undefined, physics: st.physics });
        const names = Object.keys(files).sort();
        const { movFromPngs } = await import('../model/mov');
        const period = names.length / st.fps;
        const track = st.sound ? await soundtrack(ed, st.anim, period, period * st.loops) : null;
        const mov = movFromPngs(names.map((n) => files[n]), st.fps, st.loops, track ? { rate: track.rate, pcm: pcm16(track.left, track.right) } : undefined);
        download(`${safe(st.anim)}.mov`, mov, 'video/quicktime');
        toast(`MOV 영상을 만들었어요 (${names.length * st.loops}프레임, ${(mov.length / 1048576).toFixed(1)}MB${track ? `, 이벤트 소리 ${track.cues}번` : ''}). 투명 배경 그대로 영상 편집기에 넣을 수 있어요.${soundNote(track)}`, 6000);
      } else {
        toast('영상을 녹화하고 있어요…', 3000);
        const v = await webmVideo(ed, st.anim, { fps: st.fps, scale: st.scale, background: st.color, loops: st.loops, sound: st.sound });
        if (!v) { toast('이 브라우저는 영상 녹화를 못 해요. PNG 묶음을 써 주세요.', 6000); return false; }
        download(`${safe(st.anim)}.webm`, v, 'video/webm');
      }
    } catch (e) { console.error(e); toast('내보내지 못했어요: ' + (e as Error).message, 6000); return false; }
  }], ['취소', () => {}]]);
}
