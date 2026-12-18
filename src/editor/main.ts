// App shell: menus, toolbar, panels, shortcuts, file drop and autosave.

import { duplicateDialog } from './duplicate';
import { linkImageFolder, linkedFolder, syncImageFolder, unlinkImageFolder } from './imagewatch';
import { cancelSetParent, startSetParent } from './setparent';
import './style.css';
import { Editor, type Tool } from './state';
import { Viewport, isTyping } from './viewport';
import { TreePanel } from './tree';
import { PropsPanel } from './props';
import { TimelinePanel } from './timeline';
import { applyTrail, fitArtDialog, humanRigDialog, motionDialog, trailDialog } from './human';
import { fastestBone, swingBones, type TrailOptions } from '../model/trail';
import { DrawOrderPanel, ImagesPanel } from './panels';
import { PreviewPanel } from './preview';
import { ddDialog, mediaDialog, exportDialog, importFromFiles, buildAtlas, looseImages, unpackDialog, newProject, openDialog, saveProjectFile } from './files';
import { autosave, loadAutosave } from './project';
import { button, dialog, h, nameOptions, readFiles, toast } from './ui';
import { AXES, type Axes } from '../model/axes';
import { SNAP_OPTIONS, type SnapKind } from '../model/snap';
import { searchCommands, type Command } from '../model/commandsearch';
import { copyPose, pastePose, resetPose } from './posecopy';
import { deleteVertices } from './meshtools';
import { mirrorSkeleton } from '../model/mirror';
import { webPlayerDialog, webPlayerPage } from './webplayer';
import { findReplaceDialog, renameInEditor, swapSides } from './findreplace';
import { planRename } from '../model/findreplace';
import { metricsDialog, setupMetrics, poseMetrics, animationMetrics } from './metrics';
import { gifAnimation, pngSequence, renderFrame, type FrameView } from './render';
import { addImageData, cleanPins, cutSheet, imagePngBase64, placeOnReference, referenceDialog, setReference } from './sheet';

const ed = new Editor();
const vp = new Viewport(ed);
const tree = new TreePanel(ed);
const props = new PropsPanel(ed, vp);
const timeline = new TimelinePanel(ed);
const preview = new PreviewPanel(ed);
const fit = () => vp.fit();
const images = new ImagesPanel(ed, vp, () => openDialog(ed, fit));
const order = new DrawOrderPanel(ed);

// ---------- toolbar ----------
const TOOLS: [Tool, string, string, string][] = [
  ['rotate', '회전', 'R', '뼈를 돌려요 (스파인처럼 C도 돼요)'],
  ['translate', '이동', 'T', '뼈나 이미지를 옮겨요 (V도 돼요)'],
  ['scale', '크기', 'S', '크기를 바꿔요 (Alt: 한 축만, X도 돼요)'],
  ['shear', '기울기', 'H', '좌우로 끌면 X 기울기, Alt를 누르고 끌면 Y 기울기'],
  ['length', '뼈 길이', 'L', '셋업에서 뼈 끝을 끌어 길이를 바꿔요'],
  ['pose', '포즈', 'P', '뼈 끝을 마우스로 끌어요. IK 목표는 옮겨져요'],
  ['create', '뼈 만들기', 'B', '부모 뼈를 고르고 끌어서 새 뼈를 만들어요. 이미지를 고르고 만들면 이미지가 새 뼈에 붙어요 (N도 돼요)'],
  ['mesh', '메시', 'M', '메시 점을 고르고 끌어요 (애니메이션에서는 변형 키)'],
  ['weights', '가중치', 'W', '고른 뼈의 가중치를 붓으로 칠해요 (Alt는 빼기)'],
];

// Every menu item, tool and mode, rebuilt with the toolbar, for the command finder (Ctrl+K).
let commands: Command[] = [];
const menu = (label: string, items: ([string, () => void, string?] | null)[]) => {
  for (const it of items) if (it) commands.push({ label: it[0].replace(/^[✓　]\s*/, (m) => (m.startsWith('✓') ? '✓ ' : '')), group: label, key: it[2], run: it[1] });
  const list = h('div', { class: 'menu-list' }, items.map((it) => it ? h('button', { class: 'menu-item', onclick: () => { close(); it[1](); } }, h('span', {}, it[0]), it[2] ? h('span', { class: 'kbd' }, it[2]) : null) : h('div', { class: 'menu-sep' })));
  const root = h('div', { class: 'menu' }, h('button', { class: 'menu-btn', onclick: (e: Event) => { e.stopPropagation(); const open = root.classList.contains('open'); document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); if (!open) root.classList.add('open'); } }, label), list);
  const close = () => root.classList.remove('open');
  return root;
};
document.addEventListener('click', () => document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')));

const toolbar = h('div', { class: 'toolbar' });
function renderToolbar() {
  commands = [];
  toolbar.replaceChildren(
    h('div', { class: 'brand' }, '스파인 스튜디오'),
    menu('파일', [
      ['새로 만들기', () => newProject(ed), 'Ctrl+N'],
      ['열기 / 가져오기…', () => openDialog(ed, fit), 'Ctrl+O'],
      ['폴더째 가져오기…', () => openDialog(ed, fit, true)],
      [linkedFolder() ? `그림 폴더 연결 끊기 (${linkedFolder()})` : '그림 폴더 연결 (고쳐 저장하면 바로 바뀜)…', () => (linkedFolder() ? unlinkImageFolder(ed) : linkImageFolder(ed))],
      null,
      ['프로젝트 저장 (.spinestudio)', () => saveProjectFile(ed), 'Ctrl+S'],
      null,
      ['내보내기 (스파인 2.1~4.3)…', () => exportDialog(ed), 'Ctrl+E'],
      ['다키스트 던전으로 내보내기…', () => ddDialog(ed)],
      ['그림·영상으로 내보내기 (PNG, GIF, MOV, WebM)…', () => mediaDialog(ed)],
      ['웹 페이지로 내보내기 (HTML 한 파일 플레이어)…', () => webPlayerDialog(ed)],
      ['그림 낱장으로 저장 (아틀라스 풀기)…', () => unpackDialog(ed)],
    ]),
    menu('편집', [
      ['되돌리기', () => ed.doUndo(), 'Ctrl+Z'],
      ['다시 하기', () => ed.doRedo(), 'Ctrl+Y'],
      null,
      ['새 뼈', () => tree.addBone()],
      ['IK 만들기 (Shift로 뼈 고른 뒤)', () => tree.addIk()],
      ['물리(흔들림) 추가', () => tree.addPhysics()],
      ['슬라이더 추가 (4.3, 고른 뼈로 애니메이션 움직이기)', () => tree.addSlider()],
      null,
      ['사람 뼈대 틀 넣기…', () => humanRigDialog(ed)],
      ['그림에 사람 뼈대 맞추기…', () => fitArtDialog(ed)],
      ['자동 동작 만들기 (대기, 둘러보기, 걷기, 뛰기, 전투, 공격, 막기, 점프, 앉기, 쓰러지기)…', () => motionDialog(ed)],
      ['공격 궤적 넣기 (무기·주먹이 지나간 빛)…', () => trailDialog(ed)],
      ['자세 복사 (고른 뼈, 키를 안 골랐을 때 Ctrl+C)', () => { if (copyPose(ed)) lastCopy = 'pose'; }],
      ['자세 붙여넣기 (Ctrl+V)', () => pastePose(ed)],
      ['반대쪽에 자세 붙여넣기 (Ctrl+Shift+V)', () => pastePose(ed, true)],
      ['고른 뼈를 셋업 자세로 (키)', () => resetPose(ed)],
      ['부모 바꾸기 (화면이나 트리에서 새 부모 뼈 누르기)', () => startSetParent(ed), 'Ctrl+P'],
      ['뼈 복제 (아래 뼈·슬롯·그림·제약까지)…', () => { if (ed.sel?.kind === 'bone') duplicateDialog(ed, ed.sel.name); else toast('복제할 뼈를 먼저 고르세요.'); }, 'Ctrl+D'],
      null,
      ['캐릭터 좌우 뒤집기 (모든 동작 포함)', () => {
        let notes: string[] = [];
        ed.edit('좌우 뒤집기', () => { notes = mirrorSkeleton(ed.doc).notes; });
        toast(['캐릭터를 좌우로 뒤집었어요. 모든 동작이 같이 뒤집혔어요.', ...notes].join(' '), 5000);
      }],
      ['이름 찾아 바꾸기…', () => findReplaceDialog(ed), 'Ctrl+F'],
      ['이름의 왼쪽 ↔ 오른쪽 맞바꾸기', () => { const n = swapSides(ed, ['bone', 'slot', 'attachment', 'constraint']); toast(n ? `뼈·슬롯·부착물·제약 이름 ${n}개의 왼쪽과 오른쪽을 맞바꿨어요.` : '왼쪽·오른쪽 이름이 없어요.'); }],
      ['선택한 것 삭제', () => del(), 'Delete'],
    ]),
    menu('보기', [
      ['화면 맞추기', fit, 'F'],
      ['고른 것에 맞추기', () => { if (!vp.focusSelection()) toast('먼저 뼈나 그림을 고르세요.'); }, 'Shift+F'],
      ['성능 보기 (뼈·정점·그리기 횟수·클리핑)…', () => metricsDialog(ed)],
      [(ed.showImages ? '✓ ' : '　') + '이미지', () => { ed.showImages = !ed.showImages; ed.emit('ui'); }],
      [(ed.showBones ? '✓ ' : '　') + '뼈', () => { ed.showBones = !ed.showBones; ed.emit('ui'); }],
      [(ed.showMesh ? '✓ ' : '　') + '메시 선', () => { ed.showMesh = !ed.showMesh; ed.emit('ui'); }],
      [(ed.showBoneNames ? '✓ ' : '　') + '뼈 이름', () => { ed.showBoneNames = !ed.showBoneNames; ed.emit('ui'); }],
      [(ed.showSlotNames ? '✓ ' : '　') + '슬롯 이름', () => { ed.showSlotNames = !ed.showSlotNames; ed.emit('ui'); }],
      [(ed.onion ? '✓ ' : '　') + '잔상', () => { ed.onion = !ed.onion; ed.emit('ui'); }],
      [(ed.isolated ? '✓ ' : '　') + '고른 것만 보기 (나머지 숨기기)', () => isolateToggle(), 'Shift+H'],
      [(ed.showMotionPath ? '✓ ' : '　') + '움직임 경로 (고른 뼈 끝이 지나는 길)', () => { ed.showMotionPath = !ed.showMotionPath; if (ed.showMotionPath && ed.mode !== 'animate') toast('애니메이션 모드에서 뼈를 고르면 그 뼈 끝이 지나는 길이 보여요.'); ed.emit('ui'); }, 'Shift+M'],
      [(ed.reference?.show ? '✓ ' : '　') + '밑그림', () => { if (ed.reference) referenceDialog(ed, ed.reference.image); else toast('이미지 창에서 그림을 오른쪽 클릭해 밑그림으로 까세요.'); }],
    ]),
    menu('도움말', [['명령 찾기 (이름 일부나 초성으로)…', () => commandFinder(), 'Ctrl+K'], ['단축키와 사용법', help], ['스파인 버전 지원 안내', versions]]),
    h('div', { class: 'modes' },
      button('셋업', () => ed.setMode('setup'), { class: ed.mode === 'setup' ? 'on' : '', title: '뼈대와 이미지 배치 (Tab)' }),
      button('애니메이션', () => ed.setMode('animate'), { class: ed.mode === 'animate' ? 'on anim' : '', title: '키를 넣어 움직임 만들기 (Tab)' }),
      button('미리보기', () => ed.setMode('preview'), { class: ed.mode === 'preview' ? 'on preview' : '', title: '게임처럼 트랙을 겹치고 동작 사이를 섞어서 재생 (Shift+Tab)' })),
    h('div', { class: 'tools' }, TOOLS.map(([t, label, key, tip]) => button(`${label}`, () => { ed.tool = t; ed.emit('tool'); }, { class: ed.tool === t ? 'on' : '', title: `${tip} (${key})` }))),
    ed.mode === 'setup' && ['rotate', 'translate', 'scale', 'shear'].includes(ed.tool) ? h('div', { class: 'tools comp', title: '보정: 뼈를 움직여도 자식 뼈나 이미지가 제자리에 있어요' },
      h('span', { class: 'muted' }, '보정'),
      button('뼈', () => { ed.compBones = !ed.compBones; ed.emit('ui'); }, { class: ed.compBones ? 'on' : '', title: '자식 뼈를 제자리에 둬요' }),
      button('이미지', () => { ed.compImages = !ed.compImages; ed.emit('ui'); }, { class: ed.compImages ? 'on' : '', title: '이 뼈의 이미지와 메시 점을 제자리에 둬요' }),
      ed.tool === 'rotate' ? snapSelect() : '') : '',
    // Spine's axes: which way the move arrows point (drag an arrow to move along it, or a scale handle to size one way).
    ed.mode !== 'preview' && (ed.tool === 'translate' || ed.tool === 'scale') ? h('div', { class: 'tools comp' },
      toolSelect('축', ed.axes, AXES, (v) => { ed.axes = v as Axes; ed.emit('ui'); },
        '이동 화살표가 가리키는 방향: 월드는 화면, 부모는 부모 뼈(속성 칸의 숫자 하나만 바뀌어요), 로컬은 뼈 자신. 고른 뼈의 빨간(X)·초록(Y) 화살표를 끌면 그 방향으로만 움직이고, 크기 도구의 네모를 끌면 그쪽으로만 커져요'),
      snapSelect()) : ed.mode === 'animate' && ed.tool === 'rotate' ? h('div', { class: 'tools comp' }, snapSelect()) : '',
    // Mesh options as two small menus, so the toolbar stays one line.
    ed.tool === 'mesh' ? h('div', { class: 'tools comp' },
      toolSelect('부드럽게', String(ed.softRadius), [['0', '끔'], ['40', '좁게'], ['90', '중간'], ['180', '넓게']],
        (v) => { ed.softRadius = +v; ed.emit('ui'); }, '부드럽게 끌기: 점을 끌면 주변 점도 거리에 따라 조금씩 따라와요 (셋업 메시 다듬기와 애니메이션 변형 키 모두)'),
      toolSelect('붓', ed.sculpt, [['', '끔'], ['push', '밀기'], ['inflate', '부풀리기'], ['smooth', '고르게']],
        (v) => { ed.sculpt = v as typeof ed.sculpt; ed.emit('ui'); }, '메시 붓: 켜면 점을 고르지 않고 붓 안의 점을 한꺼번에 다듬어요. 밀기는 끄는 쪽으로, 부풀리기는 바깥으로(Alt는 오므리기), 고르게는 울퉁불퉁한 점을 펴요. 크기·세기는 속성의 붓 크기·세기')) : '',
    h('span', { class: 'grow' }),
    // Quick skin switch, as in Spine's tree: the viewport, tree and new images follow the chosen skin.
    (ed.doc.skins?.length ?? 0) > 1 ? toolSelect('스킨', ed.skin ?? 'default', ed.doc.skins!.map((k) => [k.name, k.name] as [string, string]),
      (v) => { ed.skin = v === 'default' ? null : v; ed.rebuild(); ed.emit('skin'); }, '보이는 스킨을 바꿔요. 고른 스킨에 넣는 이미지는 그 스킨에만 들어가요.', true) : '',
    button('↶', () => ed.doUndo(), { disabled: !ed.canUndo(), title: '되돌리기 (Ctrl+Z)' }),
    button('↷', () => ed.doRedo(), { disabled: !ed.canRedo(), title: '다시 하기 (Ctrl+Y)' }),
    h('span', { class: 'proj' + (ed.dirty ? ' dirty' : '') }, ed.projectName + (ed.dirty ? ' •' : '')));
}
/** Keeps the toolbar on one row in narrower windows: tighter spacing first, then smaller text without the title and file name. */
function fitToolbar() {
  toolbar.classList.remove('tight', 'tighter');
  // One row when every shown item's middle sits at the same height (items are centred, so their tops differ a little).
  const oneRow = () => { const mids = ([...toolbar.children] as HTMLElement[]).filter((k) => k.offsetWidth > 0).map((k) => k.offsetTop + k.offsetHeight / 2); return Math.max(...mids) - Math.min(...mids) < 10; };
  if (oneRow()) return;
  toolbar.classList.add('tight');
  if (oneRow()) return;
  toolbar.classList.add('tighter');
}
ed.on((why) => { if (why !== 'time' && why !== 'pose') { renderToolbar(); fitToolbar(); } });
renderToolbar();
new ResizeObserver(() => fitToolbar()).observe(toolbar);
const showBottom = () => { timeline.el.style.display = ed.mode === 'preview' ? 'none' : ''; preview.el.style.display = ed.mode === 'preview' ? '' : 'none'; if (ed.mode === 'preview') preview.render(); };
ed.on((why) => { if (why === 'mode' || why === 'load') showBottom(); });
showBottom();

// ---------- layout ----------
const app = document.getElementById('app')!;
app.append(
  toolbar,
  h('div', { class: 'main' },
    h('div', { class: 'left' }, tree.el, images.el),
    h('div', { class: 'center' }, vp.el, timeline.el, preview.el),
    h('div', { class: 'right' }, props.el, order.el)));

// ---------- shortcuts ----------
function del() {
  if (ed.mode === 'animate' && ed.selKeys.size) timeline.deleteSelected();
  else if (ed.tool === 'mesh' && ed.mode === 'setup' && vp.selVerts.size) {
    if (deleteVertices(ed, vp.selVerts)) vp.selVerts.clear();
    else toast('외곽에 점이 3개는 남아야 해요.');
  }
  else tree.deleteSel();
}
let lastCopy: 'keys' | 'pose' = 'keys';
window.addEventListener('keydown', (e) => {
  // An open dialog takes the keyboard: Esc closes it, and no editor shortcut runs underneath it.
  const modal = document.querySelector('.modal-back');
  if (modal) { if (e.key === 'Escape') modal.dispatchEvent(new PointerEvent('pointerdown')); return; }
  if (isTyping()) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? ed.doRedo() : ed.doUndo(); return; }
  if (mod && k === 'y') { e.preventDefault(); ed.doRedo(); return; }
  if (mod && k === 's') { e.preventDefault(); saveProjectFile(ed); return; }
  if (mod && k === 'o') { e.preventDefault(); openDialog(ed, fit); return; }
  if (mod && k === 'e') { e.preventDefault(); exportDialog(ed); return; }
  if (mod && k === 'f') { e.preventDefault(); findReplaceDialog(ed); return; }
  if (mod && k === 'k') { e.preventDefault(); commandFinder(); return; }
  if (mod && k === 'n') { e.preventDefault(); newProject(ed); return; }
  // Ctrl+C copies the picked keys, or with no keys picked the picked bones' pose (as in Spine); Ctrl+V pastes what was copied last.
  if (mod && k === 'c') { e.preventDefault(); if (ed.selKeys.size) { timeline.copyKeys(); lastCopy = 'keys'; } else if (ed.mode !== 'preview' && copyPose(ed)) lastCopy = 'pose'; return; }
  if (mod && k === 'v') { e.preventDefault(); if (lastCopy === 'pose' && ed.mode !== 'preview') pastePose(ed, e.shiftKey); else timeline.pasteKeys(e.shiftKey); return; }
  if (mod && k === 'a' && ed.mode === 'animate') { e.preventDefault(); timeline.selectAll(); return; }
  if (mod && k === 'h') { e.preventDefault(); ed.showAll(); return; }
  if (mod && k === 'p') { e.preventDefault(); startSetParent(ed); return; }
  if (mod && k === 'd') { e.preventDefault(); if (ed.sel?.kind === 'bone') duplicateDialog(ed, ed.sel.name); else toast('복제할 뼈를 먼저 고르세요.'); return; }
  if (mod) return;
  const tool: Record<string, Tool> = { r: 'rotate', t: 'translate', s: 'scale', h: 'shear', l: 'length', p: 'pose', b: 'create', m: 'mesh', w: 'weights', c: 'rotate', v: 'translate', x: 'scale', n: 'create' };
  if (k === 'h' && e.shiftKey) { isolateToggle(); return; }
  if (k === 'm' && e.shiftKey) { ed.showMotionPath = !ed.showMotionPath; toast(ed.showMotionPath ? '움직임 경로를 켰어요. 애니메이션 모드에서 고른 뼈 끝이 지나는 길이 점으로 보여요 (점 하나가 한 프레임).' : '움직임 경로를 껐어요.'); ed.emit('ui'); return; }
  if (tool[k]) { ed.tool = tool[k]; ed.emit('tool'); return; }
  if (k === 'f') { if (e.shiftKey) { if (!vp.focusSelection()) toast('먼저 뼈나 그림을 고르세요. F는 전체를 맞춰요.'); } else fit(); return; }
  if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); ed.setMode(ed.mode === 'preview' ? 'animate' : 'preview'); return; }
  if (e.key === 'Tab') { e.preventDefault(); ed.setMode(ed.mode === 'setup' ? 'animate' : 'setup'); return; }
  if (e.code === 'Space' && ed.mode === 'preview') { e.preventDefault(); ed.playing = !ed.playing; preview.render(); return; }
  if (e.code === 'Space' && ed.mode === 'animate') { e.preventDefault(); timeline.togglePlay(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); return; }
  if (k === 'g' && !e.ctrlKey && !e.metaKey && ed.mode === 'animate') { timeline.toggleGraph(); return; }
  if (k === 'k' && ed.mode === 'animate') { if (!ed.keyNow(ed.sel?.kind === 'bone' ? ed.sel.name : undefined)) toast('키를 넣을 뼈를 고르세요.'); return; }
  if (e.key === '<' && ed.mode === 'animate') { timeline.jumpKey(-1); return; }
  if (e.key === '>' && ed.mode === 'animate') { timeline.jumpKey(1); return; }
  if (e.key === ',' ) { ed.setTime(Math.max(0, ed.time - 1 / ed.fps)); return; }
  if (e.key === '.') { ed.setTime(ed.time + 1 / ed.fps); return; }
  if (e.key === 'Home') { ed.setTime(0); return; }
  if (e.key === 'End') { ed.setTime(ed.duration); return; }
  // [ and ] size the brush (weights, mesh sculpt), like in paint programs.
  if ((e.key === '[' || e.key === ']') && (ed.tool === 'weights' || (ed.tool === 'mesh' && ed.sculpt))) {
    vp.brush.size = Math.max(2, Math.min(400, Math.round(vp.brush.size * (e.key === ']' ? 1.2 : 1 / 1.2))));
    toast(`붓 크기 ${vp.brush.size}`, 1200); ed.emit('ui'); return;
  }
  if (e.key === '?') { help(); return; }
  if (e.key.startsWith('Arrow') && ed.mode !== 'preview' && ed.sel?.kind === 'bone') { e.preventDefault(); nudge(e.key, e.shiftKey ? 10 : 1); return; }
  if (e.key === 'Escape') { if (cancelSetParent(ed)) return; if (vp.pendingBone) { vp.pendingBone = null; return; } ed.select(null); vp.selVerts.clear(); return; }
});

/** Arrow keys move the picked bones a pixel (Shift: ten), or turn them a degree with the rotate tool, as in Spine. */
function nudge(key: string, step: number) {
  if (ed.sel?.kind !== 'bone') return;
  const primary = ed.sel.name;
  const names = ed.multi.includes(primary) ? ed.multi : [primary];
  const turn = ed.tool === 'rotate';
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0, dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
  const deg = turn ? (dx < 0 || dy > 0 ? step : -step) : 0;
  const picked = new Set(names), setup = ed.mode === 'setup';
  const r2 = (v: number) => Math.round(v * 100) / 100;
  ed.edit(turn ? '뼈 조금 돌리기' : '뼈 조금 옮기기', () => {
    for (const n of names) {
      const b = ed.sk.boneByName.get(n);
      if (!b) continue;
      const bd = b.data as any;
      if (turn) {
        const rot = r2(b.rotation + deg * ((b.parent?.det ?? 1) < 0 ? -1 : 1));
        if (setup) bd.rotation = rot || undefined; else { b.rotation = rot; ed.keyBone(n, ['rotate']); }
        continue;
      }
      let up = b.parent, under = false;
      while (up) { if (picked.has(up.data.name)) { under = true; break; } up = up.parent; }
      if (under) continue;
      const p = b.parent;
      const [ax, ay] = p ? p.worldToLocal(p.worldX + dx, p.worldY + dy) : [dx, dy];
      const lx = r2(b.x + ax), ly = r2(b.y + ay);
      if (setup) { bd.x = lx || undefined; bd.y = ly || undefined; } else { b.x = lx; b.y = ly; ed.keyBone(n, ['translate']); }
    }
  });
}

// ---------- drop files anywhere ----------
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('dropping'); } });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
window.addEventListener('drop', async (e) => {
  document.body.classList.remove('dropping');
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  const files = await collect(e.dataTransfer);
  await importFromFiles(ed, files, fit);
});

/** Reads dropped files, including whole folders. */
async function collect(dt: DataTransfer): Promise<Record<string, Uint8Array>> {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!entries.length) return readFiles([...dt.files]);
  const out: Record<string, Uint8Array> = {};
  const walk = async (en: FileSystemEntry, path: string): Promise<void> => {
    if (en.isFile) {
      const f = await new Promise<File>((res, rej) => (en as FileSystemFileEntry).file(res, rej));
      out[path + f.name] = new Uint8Array(await f.arrayBuffer());
    } else if (en.isDirectory) {
      const reader = (en as FileSystemDirectoryEntry).createReader();
      let batch: FileSystemEntry[];
      do { batch = await new Promise((res, rej) => reader.readEntries(res, rej)); for (const c of batch) await walk(c, path + en.name + '/'); } while (batch.length);
    }
  };
  for (const en of entries) await walk(en, '');
  return out;
}

// ---------- autosave ----------
const pngCache = new WeakMap();
let saveTimer = 0;
ed.on((why) => {
  if (!why.startsWith('doc:') && why !== 'images' && why !== 'rename') return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => autosave(ed.doc, ed.images, ed.projectName, pngCache).catch((e) => console.warn('autosave', e)), 1500);
});
window.addEventListener('beforeunload', (e) => { if (ed.dirty) { e.preventDefault(); } });

(async () => {
  const last = await loadAutosave();
  if (last && last.doc.bones?.length) {
    ed.load(last.doc, last.images, last.name);
    ed.dirty = false;
    setTimeout(fit, 50);
    toast('지난번 작업을 이어서 열었어요. 새로 시작하려면 파일 > 새로 만들기.');
  } else setTimeout(fit, 50);
})();

// ---------- help ----------
function help() {
  dialog('사용법', h('div', { class: 'help' },
    h('h4', {}, '기본 흐름'),
    h('ol', {},
      h('li', {}, 'PSD나 PNG를 창에 끌어다 놓아요. PSD는 레이어가 그대로 슬롯이 되고, 그룹 이름에 [bone]을 붙이면 뼈가 돼요.'),
      h('li', {}, '셋업 모드에서 B로 뼈를 끌어 만들고, 이미지를 뼈 위로 끌거나 슬롯을 구조 목록에서 뼈로 끌어 붙여요.'),
      h('li', {}, '휘어야 하는 그림은 속성 > 외곽선 메시 > 자동 가중치. W로 가중치를 다듬어요.'),
      h('li', {}, 'Tab으로 애니메이션 모드로 가서 시간을 옮기고 뼈를 돌리면 키가 자동으로 들어가요. 키를 고르고 곡선을 바꿔 부드럽게 만들어요.'),
      h('li', {}, '파일 > 내보내기에서 게임에 맞는 스파인 버전을 골라요. 다키스트 던전은 전용 메뉴를 써요.')),
    h('h4', {}, '단축키'),
    h('div', { class: 'kbd-list' },
      ...[['R T S P', '회전 · 이동 · 크기 · 포즈'], ['B M W', '뼈 만들기 · 메시 · 가중치'], ['Tab', '셋업 ↔ 애니메이션'], ['Shift+Tab', '미리보기 (트랙 겹치기·섞기)'], ['Space', '재생 / 멈춤 (화면 끌기는 Space+드래그)'], ['눈금자 Shift+끌기', '그 구간만 되풀이해 재생 (양 끝을 끌어 옮기기)'], [', .', '이전 / 다음 프레임'], ['Shift+, / Shift+.', '이전 / 다음 키 (고른 것의 키, 없으면 모든 키)'], ['K', '선택한 뼈 키 넣기'], ['F / 빈 곳 더블클릭', '화면 맞추기'], ['Shift+F / 트리 더블클릭', '고른 것에 맞춰 확대'], ['끌면서 Ctrl', '스냅 잠깐 반대로 (도구 줄의 스냅: 각도·격자·크기 간격에 맞추기)'], ['Shift+H', '고른 뼈(아래 뼈까지)와 슬롯만 보기, 다시 누르면 모두 보기'], ['Shift+M', '움직임 경로: 고른 뼈 끝이 애니메이션 동안 지나는 길 (점 하나가 한 프레임, 고리는 키)'], ['경로 점 끌기', '그 프레임으로 가서 뼈 끝을 끈 곳으로 돌려 키 넣기 (IK 목표는 옮기기)'], ['Shift+클릭', '여러 개 고르기'], ['마우스 올리기', '누르면 고를 것을 흰 윤곽과 이름으로 미리 보기'], ['같은 자리 다시 클릭', '겹친 것 가운데 그 아래 것 고르기'], ['Ctrl+D', '고른 뼈 복제 (아래 뼈·슬롯·그림까지)'], ['Ctrl+P', '부모 바꾸기: 새 부모 뼈를 누르면 자리는 그대로 옮김 (여러 뼈도)'], ['빈 곳 끌기', '뼈를 상자로 고르기 (Shift: 더하기)'], ['방향키', '고른 뼈 1px 옮기기, 회전 도구면 1° 돌리기 (Shift: 10배)'], ['Ctrl+K', '명령 찾기: 이름 일부나 초성(ㅂㅈ → 복제)을 치고 Enter'], ['?', '이 도움말'], ['Ctrl+Z / Y', '되돌리기 / 다시'], ['Ctrl+C / V', '키 복사 / 붙여넣기'], ['Ctrl+Shift+V', '반대쪽 뼈에 붙여넣기 (앞↔뒤, 왼↔오른)'], ['[ ]', '붓 크기 (가중치·메시 붓)'], ['휠 · 가운데 버튼', '확대 · 화면 이동']].map(([a, b]) => h('div', {}, h('span', { class: 'kbd' }, a), b)))),
    [['닫기', () => {}]]);
}
function versions() {
  dialog('스파인 버전 지원', h('div', { class: 'help' },
    h('p', {}, '읽기: JSON은 2.x, 3.0~3.8, 4.0~4.3을 모두 읽어 4.2 형식으로 바꿔요. 바이너리 .skel은 2.1(다키스트 던전), 3.7, 3.8, 4.0, 4.1, 4.2, 4.3을 읽어요. 4.3의 슬라이더처럼 4.2에 없는 것은 열 때 알려 드려요.'),
    h('p', {}, '쓰기: JSON은 4.3, 4.2, 4.1, 4.0, 3.8, 3.7, 3.6, 3.5, 3.4, 3.0, 2.1로 내보내요. 바이너리는 2.1, 3.7, 3.8, 4.0, 4.1, 4.2, 4.3으로 써요.'),
    h('p', {}, '낮은 버전에 없는 기능은 내보낼 때 빼거나 비슷하게 바꾸고, 무엇을 바꿨는지 알려 드려요. 예: 4.2 물리는 4.1 이하에서 빠지고, 3.x에서는 180도 넘게 도는 회전 키를 나눠서 저장해요.')),
  [['닫기', () => {}]]);
}

// For automation and debugging from the browser console.
const b64 = (v: Uint8Array) => { let s = ''; for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode(...v.subarray(i, i + 0x8000)); return btoa(s); };
window.addEventListener('studio-focus', () => { vp.focusSelection(); });
(window as any).studio = {
  focusSelection: () => vp.focusSelection(),
  syncImageFolder: () => syncImageFolder(ed),
  ed, vp, tree, props, timeline, preview, images, order,
  importFiles: (files: Record<string, Uint8Array>) => importFromFiles(ed, files, fit),
  // For scripts: images in and out as PNG, cutting parts sheets, the reference underlay.
  addImage: (name: string, png: Uint8Array | string) => addImageData(ed, name, png),
  imagePng: (name: string) => imagePngBase64(ed, name),
  imageNames: () => [...ed.images.keys()],
  cutSheet: (name: string, opts?: object) => cutSheet(ed, name, opts),
  cleanPins: (name: string, keepRatio?: number) => cleanPins(ed, name, keepRatio),
  setReference: (name: string | null, opts?: object) => setReference(ed, name, opts),
  placeOnReference: (opts?: { slots?: string[]; near?: boolean; maxTurn?: number }) => placeOnReference(ed, opts),
  addTrail: (o: TrailOptions) => applyTrail(ed, o),
  findReplace: (o: any) => { const items = planRename(ed.doc, o); const r = renameInEditor(ed, items); return { items, renamed: r.renamed, images: [...r.images] }; },
  swapSides: (kinds: any) => swapSides(ed, kinds),
  webPlayer: (o?: any) => webPlayerPage(ed, o),
  looseImages: async (o?: any) => { const r = await looseImages(ed, o); return { ...r, files: Object.fromEntries(Object.entries(r.files).map(([k, v]) => [k, b64(v)])) }; },
  metrics: (anim?: string) => ({ setup: setupMetrics(ed.doc), anim: anim ? animationMetrics(ed.doc, ed.skin, anim) : null }),
  poseMetrics: () => poseMetrics(ed.sk),
  /** The atlas export as files (name → bytes or text), with the same options as the export dialog. */
  exportAtlas: (base: string, style: '4' | '2' = '4', o: object = {}) => buildAtlas(ed, base, style, { max: 2048, padding: 2, pot: false, scale: 1, trim: true, pma: false, filter: 'Linear', rotate: true, alias: true, bleed: true, ...o } as any),
  swingBones: () => swingBones(ed.doc),
  fastestBone: (anim: string, bones?: string[]) => fastestBone(ed.doc, anim, bones ?? swingBones(ed.doc)),
  /** A clean frame (no grid or bones) as a PNG data URL. */
  frame: (anim: string | null, time: number, view: FrameView, background?: string) => renderFrame(ed, anim ? ed.doc.animations?.[anim] ?? null : null, time, view, background).toDataURL('image/png'),
  /** Every frame as PNG, physics stepped; pass a view to keep the camera still across animations. */
  pngSequence: (anim: string, fps = 30, scale = 1, background?: string, physics = true, view?: FrameView) => pngSequence(ed, anim, { fps, scale, background, physics, view }),
  gif: (anim: string, fps = 30, scale = 1, background?: string) => gifAnimation(ed, anim, { fps, scale, background, physics: true }),
};

// The mesh tool works on meshes; when a plain image is selected, point to where it can become one.
ed.on((why) => {
  if (why !== 'tool' || ed.tool !== 'mesh' || ed.mode !== 'setup') return;
  const s = ed.sel;
  if (s?.kind !== 'attachment') return;
  const a = ed.doc.skins?.map((k) => k.attachments?.[s.slot]?.[s.name]).find(Boolean) as { type?: string } | undefined;
  if (a && (!a.type || a.type === 'region')) {
    toast('이 이미지는 아직 메시가 아니에요. 오른쪽의 "메시로 바꾸기"에서 바꾸면 점을 다듬을 수 있어요.', 5000);
    const sect = [...document.querySelectorAll('.sect-title')].find((t) => t.textContent === '메시로 바꾸기');
    sect?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
});

/** Ctrl+K: type part of a command's name (or its initial consonants, like ㅂㅈ for 복제) and press Enter to run it. */
function isolateToggle() {
  const r = ed.toggleIsolate();
  toast(r === 'on' ? '고른 것만 보여요. 나머지는 고를 수도 없어요. Shift+H나 Ctrl+H로 모두 보이게 해요.' : r === 'off' ? '모두 다시 보여요.' : '먼저 뼈나 슬롯을 고르세요.');
}

function commandFinder() {
  if (document.querySelector('.modal-back')) return;
  const all: Command[] = [
    ...commands,
    ...TOOLS.map(([t, label, key, tip]) => ({ label: `${label} 도구`, group: '도구', key, run: () => { ed.tool = t; ed.emit('tool'); }, tip })),
    { label: '셋업 모드', group: '모드', key: 'Tab', run: () => ed.setMode('setup') },
    { label: '애니메이션 모드', group: '모드', key: 'Tab', run: () => ed.setMode('animate') },
    { label: '미리보기 모드', group: '모드', key: 'Shift+Tab', run: () => ed.setMode('preview') },
  ];
  let hits: Command[] = [], at = 0;
  const input = h('input', { type: 'text', placeholder: '명령 이름 일부나 초성 (예: 복제, ㅂㅈ, 내보내기)', class: 'cmd-input' }) as HTMLInputElement;
  const list = h('div', { class: 'cmd-list' });
  const back = h('div', { class: 'modal-back cmd-back' });
  const close = () => back.remove();
  const run = (c?: Command) => { if (!c) return; close(); c.run(); };
  const draw = () => {
    hits = searchCommands(input.value, all, 14);
    at = Math.min(at, Math.max(0, hits.length - 1));
    list.replaceChildren(...(hits.length ? hits.map((c, i) => h('div', { class: 'cmd-row' + (i === at ? ' on' : ''), onpointerdown: (e: Event) => { e.preventDefault(); run(c); } },
      h('span', { class: 'muted' }, c.group), h('span', { class: 'cmd-label' }, c.label), c.key ? h('span', { class: 'kbd' }, c.key) : null))
      : [h('div', { class: 'muted cmd-empty' }, '맞는 명령이 없어요')]));
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(hits.length - 1, at + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(hits[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  back.append(h('div', { class: 'modal cmd-box' }, input, list));
  document.body.append(back);
  draw();
  input.focus();
}

/** Spine's snapping: the step for the current tool's drags (Ctrl while dragging flips it). */
function snapSelect() {
  return toolSelect('스냅', String(ed.snap[ed.tool as SnapKind]), [['0', '끔'], ...SNAP_OPTIONS[ed.tool as SnapKind].map((v) => [String(v), ed.tool === 'rotate' ? `${v}°` : String(v)] as [string, string])],
        (v) => ed.setSnap(ed.tool as SnapKind, +v),
        ed.tool === 'rotate' ? '스냅: 끌 때 각도가 이 간격(예: 15°)에 딱 맞춰져요. 끄는 동안 Ctrl을 누르면 잠깐 반대로 (켜져 있으면 끄고, 꺼져 있으면 15°)'
          : ed.tool === 'translate' ? '스냅: 끌 때 위치가 이 간격의 격자에 맞춰져요 (부모 뼈 기준 숫자). 끄는 동안 Ctrl을 누르면 잠깐 반대로'
            : '스냅: 끌 때 크기가 이 간격(예: 1.1, 1.2)에 맞춰져요. 끄는 동안 Ctrl을 누르면 잠깐 반대로');
}

function toolSelect(label: string, value: string, options: [string, string][], onSet: (v: string) => void, title: string, folders = false) {
  const sel = (folders ? h('select', { title }, ...nameOptions(options.map(([v]) => v), value))
    : h('select', { title }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)))) as HTMLSelectElement;
  sel.addEventListener('change', () => { onSet(sel.value); sel.blur(); });
  return h('label', { class: 'tool-select', title }, h('span', { class: 'muted' }, label), sel);
}
