// File menu: new, open/import, save project, export (any Spine version, JSON or binary, atlas) and Darkest Dungeon.

import { EXPORT_VERSIONS, exportJson, type ExportVersion } from '../io/versions';
import { writeSkel, SKEL_VERSIONS } from '../io/binary';
import { atlasText, pack } from '../io/atlas';
import { DD_HERO_ANIMS, ddChecks, planDD, usedImages } from '../io/dd';
import { zip } from '../io/zip';
import { newDoc } from '../model/doc';
import { canvasToPng, drawPages } from './images';
import { importFiles, saveProject } from './project';
import type { Editor } from './state';
import { checkField, dialog, download, h, numField, pickFiles, readFiles, selectField, textField, toast } from './ui';

export async function importFromFiles(ed: Editor, files: Record<string, Uint8Array>, onFit: () => void) {
  if (!Object.keys(files).length) return;
  try {
    const r = await importFiles(files, { doc: ed.doc, images: ed.images });
    if ('imagesOnly' in r) {
      for (const [n, e] of r.imagesOnly) ed.images.set(n, e);
      ed.rebuild(); ed.emit('images');
      toast(`이미지 ${r.imagesOnly.size}개를 넣었어요. 이미지 패널에서 화면으로 끌어다 놓으세요.` + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
      return;
    }
    // PSD into the current project adds to it (undoable); anything else replaces the project.
    if (r.doc === ed.doc) { ed.images = r.images; ed.dirty = true; ed.rebuild(); ed.emit('doc:psd'); }
    else ed.load(r.doc, r.images, r.name);
    onFit();
    if (r.notes.length) showNotes('불러오기', r.notes);
  } catch (e) {
    console.error(e);
    toast('불러오지 못했어요: ' + (e as Error).message, 6000);
  }
}

export async function openDialog(ed: Editor, onFit: () => void, folder = false) {
  const picked = await pickFiles('.json,.skel,.bytes,.atlas,.txt,.png,.jpg,.jpeg,.webp,.psd,.zip,.spinestudio', true, folder);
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

/** Builds atlas pages for the images the skeleton uses. */
async function buildAtlas(ed: Editor, base: string, style: '4' | '2', opts: { max: number; padding: number; pot: boolean }) {
  const names = usedImages(ed.doc).filter((n) => ed.images.has(n));
  const missing = usedImages(ed.doc).filter((n) => !ed.images.has(n));
  const res = pack(names.map((n) => ({ name: n, w: ed.images.get(n)!.w, h: ed.images.get(n)!.h })), opts);
  const pageNames = res.pages.map((_, i) => (res.pages.length > 1 ? `${base}_${i + 1}.png` : `${base}.png`));
  const canvases = drawPages(res, ed.images);
  const files: Record<string, Uint8Array | string> = {};
  files[`${base}.atlas`] = atlasText(pageNames, res, style);
  for (let i = 0; i < canvases.length; i++) files[pageNames[i]] = await canvasToPng(canvases[i]);
  return { files, missing, pages: res.pages.length };
}

export async function exportDialog(ed: Editor) {
  const st = { version: '4.2' as ExportVersion, format: 'json', pretty: true, atlas: true, max: 2048, padding: 2, pot: false, bake: true, name: safe(ed.projectName) };
  const binaryOk = (v: string) => (SKEL_VERSIONS as readonly string[]).includes(v);
  const fmtRow = h('div');
  const renderFmt = () => {
    fmtRow.replaceChildren(selectField('형식', st.format, binaryOk(st.version) ? [['json', 'JSON (.json)'], ['binary', '바이너리 (.skel)']] : [['json', 'JSON (.json)']], (v) => { st.format = v; }));
    if (!binaryOk(st.version)) st.format = 'json';
  };
  renderFmt();
  const body = h('div', { class: 'form' },
    textField('파일 이름', st.name, (v) => { st.name = safe(v); }),
    selectField('스파인 버전', st.version, EXPORT_VERSIONS.map((v) => [v, v === '4.2' ? '4.2 (최신, 물리 포함)' : v === '2.1' ? '2.1 (다키스트 던전 등 옛 게임)' : v]), (v) => { st.version = v as ExportVersion; renderFmt(); }),
    fmtRow,
    checkField('JSON 보기 좋게 줄바꿈', st.pretty, (v) => { st.pretty = v; }),
    checkField('물리·제약을 키로 구워 움직임 남기기 (낮은 버전)', st.bake, (v) => { st.bake = v; }),
    checkField('아틀라스(.atlas + .png)도 만들기', st.atlas, (v) => { st.atlas = v; }),
    h('div', { class: 'pair' },
      selectField('아틀라스 최대 크기', String(st.max), [['1024', '1024'], ['2048', '2048'], ['4096', '4096'], ['8192', '8192']], (v) => { st.max = +v; }),
      numField('간격', st.padding, (v) => { st.padding = v; }, { min: 0, max: 16, digits: 0 })),
    checkField('2의 거듭제곱 크기', st.pot, (v) => { st.pot = v; }),
    h('div', { class: 'info' }, '낮은 버전으로 내보내면 그 버전에 없는 물리와 제약은 프레임마다 뼈 키로 구워서 움직임을 그대로 남기고, 그 밖에 빠진 것은 내보낸 다음 알려 드려요. 바이너리(.skel)는 2.1, 3.7, 3.8, 4.0, 4.1, 4.2로 쓸 수 있고, 3.0~3.6은 JSON으로 내보내요.'));
  await dialog('내보내기', body, [['내보내기', async () => {
    try {
      const { json, warnings } = exportJson(ed.doc, st.version, { bake: st.bake });
      const files: Record<string, Uint8Array | string> = {};
      if (st.format === 'binary') {
        files[`${st.name}.skel`] = writeSkel(json, st.version);
      } else files[`${st.name}.json`] = JSON.stringify(json, null, st.pretty ? 2 : undefined);
      if (st.atlas) {
        const a = await buildAtlas(ed, st.name, st.version.startsWith('4') ? '4' : '2', { max: st.max, padding: st.padding, pot: st.pot });
        Object.assign(files, a.files);
        if (a.missing.length) warnings.push(`그림이 없는 이미지 ${a.missing.length}개는 아틀라스에서 뺐어요: ${a.missing.slice(0, 5).join(', ')}${a.missing.length > 5 ? ' …' : ''}`);
      }
      const names = Object.keys(files);
      if (names.length === 1) download(names[0], files[names[0]]);
      else download(`${st.name}-spine${st.version}.zip`, zip(files), 'application/zip');
      if (warnings.length) showNotes(`스파인 ${st.version}로 내보내며 바뀐 점`, warnings);
      else toast(`스파인 ${st.version}로 내보냈어요.`);
    } catch (e) { console.error(e); toast('내보내지 못했어요: ' + (e as Error).message, 6000); return false; }
  }], ['취소', () => {}]]);
}

export async function ddDialog(ed: Editor) {
  const st = { cls: safe(ed.projectName).toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'hero', folder: 'heroes' as 'heroes' | 'monsters', A: true, B: false, C: false, D: false };
  const have = Object.keys(ed.doc.animations ?? {});
  const missing = DD_HERO_ANIMS.filter((a) => !have.includes(a));
  const checks = ddChecks(ed.doc);
  const body = h('div', { class: 'form' },
    h('div', { class: 'info' }, '다키스트 던전(1편)은 스파인 2.1.27 바이너리를 애니메이션마다 따로 읽어요. 파일 이름과 폴더를 게임 규칙대로 만들어 zip으로 드려요. 압축을 모드 폴더에 풀면 돼요.'),
    textField('직업 이름(영문)', st.cls, (v) => { st.cls = v; }),
    selectField('종류', st.folder, [['heroes', '영웅 (heroes)'], ['monsters', '몬스터 (monsters)']], (v) => { st.folder = v as any; }),
    h('div', { class: 'row' }, h('span', { class: 'lab' }, '팔레트'), ...(['A', 'B', 'C', 'D'] as const).map((p) => checkField(p, st[p], (v) => { st[p] = v; }))),
    h('div', { class: 'info' }, `가진 애니메이션: ${have.join(', ') || '(없음)'}`),
    missing.length ? h('div', { class: 'warn' }, `영웅에게 보통 있는 애니메이션 중 없는 것: ${missing.join(', ')}`) : null,
    checks.length ? h('ul', { class: 'notes warn' }, checks.map((c) => h('li', {}, c))) : null);
  await dialog('다키스트 던전으로 내보내기', body, [['만들기', async () => {
    try {
      const sizes = new Map([...ed.images].map(([n, e]) => [n, { w: e.w, h: e.h }]));
      const palettes = (['A', 'B', 'C', 'D'] as const).filter((p) => st[p]);
      const plan = planDD(ed.doc, st.cls, sizes, { palettes: palettes.length ? palettes : ['A'], folder: st.folder });
      const [page] = drawPages(plan.packed, ed.images);
      const png = page ? await canvasToPng(page) : new Uint8Array();
      const files = { ...plan.files };
      for (const p of plan.pngPaths) files[p] = png;
      download(`${plan.className}-darkest-dungeon.zip`, zip(files), 'application/zip');
      const n = Object.keys(plan.files).filter((p) => p.endsWith('.skel')).length;
      showNotes('다키스트 던전 파일을 만들었어요', [`.skel ${n}개, .atlas ${n}개, .png ${plan.pngPaths.length}개`, ...plan.warnings]);
    } catch (e) { console.error(e); toast('만들지 못했어요: ' + (e as Error).message, 6000); return false; }
  }], ['취소', () => {}]]);
}
