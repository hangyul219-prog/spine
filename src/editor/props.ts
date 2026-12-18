// Properties panel: edits whatever is selected. In animate mode, pose values write keys at the current time.

import { josa } from '../model/korean';
import { PROPS as PROPS43, PROP_LABEL as PROP_LABEL43, rows as map43Rows, editRow as editMap43Row, addRow as addMap43Row, removeRow as removeMap43Row, enableMap as enableMap43, disableMap as disableMap43 } from '../model/map43';
import { colorHex, defaultSkin, findSkin, imagePath, isMesh, isRegion, isWeighted, uniqueName, type Inherit, type MeshAttachment, type RegionAttachment, type SpineDoc } from '../model/doc';
import { autoWeights, gridMesh, outlineMesh, readWeights, unweight, type BoneLike } from '../model/mesh';
import { weightTable } from '../model/weights';
import { placeholderSkins, skinGaps } from '../model/skins';
import { setKey } from '../model/keys';
import { findFrames, seqPath, seqFrame, SEQ_MODES, type SequenceData } from '../model/sequence';
import { addImageSlot, renameAttachment, renameEvent, renameBone, renameSlot, setSkinBone, setSkinConstraint, slotTaken, splitBone } from '../model/ops';
import { animationDuration, meshWorld } from '../pose/skeleton';
import { boneProperty } from '../pose/slider';
import { alphaReader } from './images';
import { round, type Editor } from './state';
import { button, checkField, clear, colorField, dialog, h, numField, selectField, textField, toast } from './ui';
import type { Viewport } from './viewport';
import { moveSlotToBone } from './tree';
import { slotGeometry } from './geometry';
import { fillVertices, retriangulateSelected, weightTools } from './meshtools';
import { compensator } from './compensate';
import { splitPicture } from './splitpicture';
import { playEvent, soundNames } from './audio';
import { principalAxis } from '../model/parts';
import { addShape, pathSlots, refreshPathLengths, vertexCountOf, type ShapeKind } from '../model/shapes';
import { cancelSetParent, startSetParent } from './setparent';
import { duplicateDialog } from './duplicate';
import { addPhysicsTo, applyPreset, chainPhysics, guessPreset, presetOf, PHYSICS_PRESETS, PRESET_KEYS } from '../model/physicsrig';

const INHERITS: [Inherit, string][] = [['normal', '전부 물려받기'], ['onlyTranslation', '위치만'], ['noRotationOrReflection', '회전·반전 빼고'], ['noScale', '크기 빼고'], ['noScaleOrReflection', '크기·반전 빼고']];
const BLENDS: [string, string][] = [['normal', '보통'], ['additive', '더하기(빛)'], ['multiply', '곱하기(그림자)'], ['screen', '스크린']];

export class PropsPanel {
  el = h('div', { class: 'panel props' });
  private body = h('div', { class: 'props-body' });
  private lastKey = '';
  /** The bones each mesh will be bound to by 자동 가중치, and how softly they blend, kept while the panel redraws. */
  private binds = new Map<string, { bones: string[]; falloff: number }>();

  constructor(private ed: Editor, private vp: Viewport) {
    this.el.append(h('div', { class: 'panel-head' }, '속성'), this.body);
    ed.on((why) => {
      // While playing, only refresh pose numbers a few times a second.
      if (why === 'time' && ed.playing) return;
      if (ed.dragging && why === 'pose') return;
      this.render();
    });
    this.render();
  }

  render() {
    const ed = this.ed;
    // Keep focus while typing: skip rebuilds that would wipe the field being edited.
    const active = document.activeElement;
    if (active && this.body.contains(active) && (active as HTMLElement).tagName === 'INPUT' && (active as HTMLInputElement).type !== 'checkbox') return;
    clear(this.body);
    const s = ed.sel;
    if (!s) { this.body.append(this.hintBox()); if (this.ed.doc.bones.length) this.body.append(this.skinsSection(), this.eventsSection()); return; }
    if (s.kind === 'skeleton') this.skeleton();
    else if (s.kind === 'bone') this.bone(s.name);
    else if (s.kind === 'slot') this.slot(s.name);
    else if (s.kind === 'attachment') this.attachment(s.slot, s.name);
    else if (s.kind === 'ik') this.ik(s.name);
    else if (s.kind === 'physics') this.physics(s.name);
    else if (s.kind === 'slider') this.sliderC(s.name);
    else if (s.kind === 'transform') this.transformC(s.name);
    else if (s.kind === 'path') this.pathC(s.name);
    this.lastKey = JSON.stringify(s);
  }

  private hintBox() {
    return h('div', { class: 'hint' },
      h('p', {}, '왼쪽 목록이나 화면에서 뼈·슬롯·이미지를 고르면 여기서 바꿀 수 있어요.'),
      h('p', {}, '시작하기: 파일 > 가져오기로 PSD·PNG·스파인 파일(모든 버전)·다키스트 던전 .skel을 넣거나, 이미지 패널의 이미지를 화면으로 끌어다 놓으세요.'),
      h('p', {}, '단축키: R 회전, T 이동, S 크기, B 뼈 만들기, P 포즈(IK 끌기), M 메시, W 가중치, F 화면 맞춤, Tab 셋업/애니메이션, Space 재생, K 키 넣기, 방향키 조금 옮기기, 빈 곳 끌기로 여러 뼈 고르기, ? 도움말, Ctrl+Z 되돌리기.'));
  }

  private section(title: string, ...kids: (Node | null | false | undefined)[]) {
    return h('div', { class: 'sect' }, h('div', { class: 'sect-title' }, title), ...kids);
  }

  // ---------- skeleton ----------
  private skeleton() {
    const ed = this.ed, doc = ed.doc;
    this.body.append(this.section('캐릭터',
      textField('이름', ed.projectName, (v) => { ed.projectName = v || '새 캐릭터'; ed.emit('rename'); }),
      numField('초당 프레임', ed.fps, (v) => ed.edit('fps', () => { doc.skeleton.fps = Math.max(1, Math.round(v)); }), { min: 1, max: 240, digits: 0 }),
      textField('이미지 폴더', (doc.skeleton.images as string) ?? './images/', (v) => ed.edit('images', () => { doc.skeleton.images = v; })),
      h('div', { class: 'info' }, `뼈 ${doc.bones.length} · 슬롯 ${doc.slots?.length ?? 0} · 애니메이션 ${Object.keys(doc.animations ?? {}).length} · 이미지 ${ed.images.size}`)));
    this.body.append(this.skinsSection(), this.eventsSection());
  }

  private skinsSection() {
    const ed = this.ed, doc = ed.doc;
    const list = h('div', { class: 'list' });
    const gaps = skinGaps(doc);
    for (const sk of doc.skins ?? []) {
      const active = (ed.skin ?? 'default') === sk.name;
      const gap = gaps.get(sk.name) ?? [];
      list.append(h('div', { class: 'list-row' + (active ? ' sel' : '') },
        h('span', { class: 'grow', onclick: () => { ed.skin = sk.name === 'default' ? null : sk.name; ed.rebuild(); ed.emit('skin'); } }, (active ? '● ' : '○ ') + sk.name),
        gap.length ? button(`빈칸 ${gap.length}`, () => {
          ed.skin = sk.name; ed.rebuild();
          ed.select({ kind: 'slot', name: gap[0].slot });
          const names = gap.slice(0, 6).map((g) => g.slot === g.key ? g.slot : `${g.slot}/${g.key}`);
          toast(`스킨 ${sk.name}에 빠진 자리: ${names.join(', ')}${gap.length > 6 ? ` 외 ${gap.length - 6}개` : ''}. 다른 스킨에는 있어서 이 스킨일 때 비어 보여요.`);
          ed.emit('skin');
        }, { class: 'warn', title: '다른 스킨에는 이미지가 있는데 이 스킨에는 없는 자리예요. 눌러서 첫 자리로 가요' }) : null,
        sk.name === 'default' ? null : button('이름', async () => {
          const n = await ask('스킨 이름 바꾸기', sk.name); if (!n || n === sk.name || findSkin(doc, n)) return;
          ed.edit('스킨 이름', () => { renameSkin(doc, sk.name, n); }); if (ed.skin === sk.name) ed.skin = n; ed.rebuild(); ed.emit('skin');
        }),
        button('복제', async () => {
          const n = await ask('복제한 스킨 이름', uniqueName(sk.name + '-copy', (x) => !!findSkin(doc, x)));
          if (!n || findSkin(doc, n)) return;
          ed.edit('스킨 복제', () => {
            const copy = { ...structuredClone(sk), name: n };
            doc.skins!.splice(doc.skins!.indexOf(sk) + 1, 0, copy);
            for (const a of Object.values(doc.animations ?? {})) if (a.attachments?.[sk.name]) a.attachments[n] = structuredClone(a.attachments[sk.name]);
          });
          ed.skin = n; ed.rebuild(); ed.emit('skin');
        }, { title: '이미지와 스킨 뼈·제약까지 그대로 복사해 새 스킨을 만들어요. 그다음 그림만 바꾸면 돼요.' }),
        sk.name === 'default' ? null : button('삭제', () => { ed.edit('스킨 삭제', () => { doc.skins = doc.skins!.filter((x) => x !== sk); for (const a of Object.values(doc.animations ?? {})) delete a.attachments?.[sk.name]; }); if (ed.skin === sk.name) ed.skin = null; ed.rebuild(); ed.emit('skin'); })));
    }
    return this.section('스킨',
      h('div', { class: 'info' }, '스킨은 같은 뼈대에 다른 옷·무기 이미지를 바꿔 끼우는 세트예요. 고른 스킨에 이미지를 넣으면 그 스킨에만 들어가요.'),
      list,
      h('div', { class: 'row' }, button('새 스킨', async () => {
        const n = await ask('새 스킨 이름', uniqueName('skin', (x) => !!findSkin(doc, x)));
        if (!n || findSkin(doc, n)) return;
        ed.edit('스킨 추가', () => { (doc.skins ??= []).push({ name: n, attachments: {} }); });
        ed.skin = n; ed.rebuild(); ed.emit('skin');
      })));
  }

  private eventsSection() {
    const ed = this.ed, doc = ed.doc;
    const list = h('div', { class: 'list' });
    for (const [n, e] of Object.entries(doc.events ?? {})) {
      list.append(h('div', { class: 'list-row' },
        h('span', { class: 'grow' }, n + (e.audio ? ` (소리 ${e.audio})` : '')),
        ed.mode === 'animate' ? button('여기에 넣기', () => ed.edit('이벤트 키', () => {
          const a = ed.current!; a.events ??= [];
          a.events = a.events.filter((k) => !(Math.abs((k.time ?? 0) - ed.time) < 1e-4 && k.name === n));
          a.events.push({ time: ed.time || undefined, name: n } as any); a.events.sort((p, q) => (p.time ?? 0) - (q.time ?? 0));
        }), { title: '지금 시간에 이 이벤트를 넣어요' }) : null,
        button('이름', async () => {
          const to = await ask('이벤트 이름 바꾸기', n);
          if (!to || to === n) return;
          if (doc.events?.[to]) { toast(`이벤트 ${to}${josa(to, '이', '가')} 벌써 있어요.`); return; }
          ed.edit('이벤트 이름', () => { renameEvent(doc, n, to); });
          toast(`이벤트 이름을 ${to}${josa(to, '으로', '로')} 바꿨어요. 애니메이션의 키도 같이 바뀌었어요.`);
        }, { title: '이름을 바꾸면 모든 애니메이션의 이 이벤트 키도 같이 바뀌어요' }),
        button('설정…', () => this.eventDialog(n)),
        e.audio ? button('▶', () => playEvent(e, {}), { title: '소리 들어보기' }) : null,
        button('삭제', () => ed.edit('이벤트 삭제', () => { delete doc.events![n]; for (const a of Object.values(doc.animations ?? {})) if (a.events) a.events = a.events.filter((k) => k.name !== n); }))));
    }
    return this.section('이벤트', h('div', { class: 'info' }, '발소리·타격 같은 신호를 애니메이션 특정 시점에 넣어 게임 코드가 받게 해요.'), list,
      h('div', { class: 'row' }, button('새 이벤트', async () => {
        const n = await ask('이벤트 이름', 'hit'); if (!n || doc.events?.[n]) return;
        ed.edit('이벤트 추가', () => { (doc.events ??= {})[n] = {}; });
      })));
  }

  private eventDialog(name: string) {
    const ed = this.ed, e = ed.doc.events![name], v = { int: e.int ?? 0, float: e.float ?? 0, string: e.string ?? '', audio: e.audio ?? '', volume: e.volume ?? 1, balance: e.balance ?? 0 };
    const opts: [string, string][] = [['', '(없음)'], ...soundNames().map((n) => [n, n] as [string, string])];
    if (v.audio && !opts.some(([k]) => k === v.audio)) opts.push([v.audio, v.audio + ' (파일 없음)']);
    const body = h('div', { class: 'form' },
      h('div', { class: 'info' }, '게임 코드가 받을 값과, 이벤트가 울릴 때 낼 소리예요. 소리 파일(wav, ogg, mp3)은 파일 열기나 끌어다 놓기로 넣어요.'),
      h('div', { class: 'pair' }, numField('정수', v.int, (x) => { v.int = Math.round(x); }, { digits: 0 }), numField('실수', v.float, (x) => { v.float = x; }, { digits: 3 })),
      textField('문자열', v.string, (x) => { v.string = x; }),
      selectField('소리', v.audio, opts, (x) => { v.audio = x; }),
      h('div', { class: 'pair' },
        numField('음량', v.volume, (x) => { v.volume = x; }, { step: 0.05, min: 0, max: 2, digits: 2 }),
        numField('좌우', v.balance, (x) => { v.balance = x; }, { step: 0.05, min: -1, max: 1, digits: 2, title: '-1 왼쪽, 0 가운데, 1 오른쪽' })),
      h('div', { class: 'row' }, button('들어보기', () => playEvent({ audio: v.audio, volume: v.volume, balance: v.balance }, {}))));
    return dialog(`이벤트: ${name}`, body, [['저장', () => ed.edit('이벤트 설정', () => {
      const out: any = {};
      if (v.int) out.int = v.int; if (v.float) out.float = v.float; if (v.string) out.string = v.string;
      if (v.audio) { out.audio = v.audio; if (v.volume !== 1) out.volume = v.volume; if (v.balance) out.balance = v.balance; }
      ed.doc.events![name] = out;
      if (v.audio && !ed.doc.skeleton.audio) ed.doc.skeleton.audio = './audio/';
    })], ['취소', () => {}]]);
  }

  // ---------- bone ----------
  private bone(name: string) {
    const ed = this.ed, doc = ed.doc;
    const d = doc.bones.find((b) => b.name === name);
    const b = ed.sk.boneByName.get(name);
    if (!d || !b) return;
    const anim = ed.mode === 'animate';
    this.body.append(this.section('뼈',
      textField('이름', name, (v) => { let ok = false; ed.edit('뼈 이름', () => { ok = renameBone(doc, name, v); }); if (ok) ed.select({ kind: 'bone', name: v }); else toast('같은 이름이 있어요.'); }),
      d.parent ? h('div', { class: 'info' }, `부모: ${d.parent} (목록에서 끌어다 놓아 바꿔요)`) : h('div', { class: 'info' }, '루트 뼈예요.'),
      anim ? null : numField('길이', d.length ?? 0, (v) => ed.edit('길이', () => { for (const n of ed.multi.length > 1 && ed.multi.includes(name) ? ed.multi : [name]) { const x = doc.bones.find((q) => q.name === n); if (x) x.length = Math.max(0, v); } })),
      anim ? null : colorField('색', d.color ?? '989898ff', (v) => ed.edit('뼈 색', () => { for (const n of ed.multi.length > 1 ? ed.multi : [name]) { const x = doc.bones.find((q) => q.name === n); if (x) x.color = v; } })),
      checkField('화면에서 고를 수 있음', !ed.lockedBones.has(name), (v) => { v ? ed.lockedBones.delete(name) : ed.lockedBones.add(name); ed.emit('ui'); }),
      anim || !d.parent ? null : checkField(`스킨에 넣기${ed.skin ? ` (${ed.skin})` : ''}`, !!ed.skin && ((findSkin(doc, ed.skin)?.bones as string[] | undefined) ?? []).includes(name),
        (v) => { if (!ed.skin) { toast('먼저 오른쪽 스킨 목록에서 스킨을 고르세요. 스킨에 넣은 뼈는 그 스킨일 때만 움직여요.'); ed.emit('ui'); return; } ed.edit('스킨 뼈', () => setSkinBone(doc, name, ed.skin!, v)); }),
      h('div', { class: 'info' }, `월드: x ${b.worldX.toFixed(1)}, y ${b.worldY.toFixed(1)}, 회전 ${b.worldRotationX.toFixed(1)}°`),
      anim ? null : h('div', { class: 'row' },
        d.length ? button('나누기…', () => this.splitDialog(name), { title: '뼈를 길이 방향으로 여러 개로 나눠요 (꼬리, 머리카락, 천)' }) : null,
        d.parent ? button('복제…', () => duplicateDialog(ed, name), { title: '이 뼈와 아래 뼈·슬롯·그림·제약을 같은 자리에 하나 더 만들어요 (Ctrl+D)' }) : null,
        d.parent ? button(ed.parentPick ? '부모 고르는 중… (Esc 취소)' : '부모 바꾸기', () => (ed.parentPick ? cancelSetParent(ed) : startSetParent(ed)), { title: '누른 다음 화면이나 트리에서 새 부모 뼈를 누르세요. 여러 뼈를 골랐으면 모두 옮기고, 자리는 그대로예요 (Ctrl+P)' }) : null)));

    // With several bones picked, a value typed here goes into every one of them, as in Spine.
    const group = ed.multi.length > 1 && ed.multi.includes(name) ? ed.multi.filter((n) => doc.bones.some((q) => q.name === n)) : [name];
    const set = (label: string, which: 'rotate' | 'translate' | 'scale' | 'shear', apply: (t: any, v: number) => void) => (v: number) => {
      if (anim) ed.edit(label, () => { for (const n of group) { const pb = ed.sk.boneByName.get(n); if (pb) { apply(pb, v); ed.keyBone(n, [which]); } } });
      else ed.edit(label, () => {
        for (const n of group) {
          const q = doc.bones.find((x) => x.name === n);
          if (!q) continue;
          apply(q, v);
          for (const [f, def] of [['x', 0], ['y', 0], ['rotation', 0], ['scaleX', 1], ['scaleY', 1], ['shearX', 0], ['shearY', 0]] as const) {
            const val = q[f] as number | undefined;
            if (val === undefined) continue;
            if (Math.abs(val - def) < 1e-9) delete q[f]; else q[f] = round(val);
          }
        }
      });
    };
    const src = anim ? b : { x: d.x ?? 0, y: d.y ?? 0, rotation: d.rotation ?? 0, scaleX: d.scaleX ?? 1, scaleY: d.scaleY ?? 1, shearX: d.shearX ?? 0, shearY: d.shearY ?? 0 };
    this.body.append(this.section(anim ? `포즈 (${fmtTime(ed)}에 키가 들어가요)` : '셋업 위치',
      group.length > 1 ? h('div', { class: 'info' }, `고른 뼈 ${group.length}개에 같은 값이 들어가요. 화면 각도는 모두 같은 만큼 돌아요.`) : null,
      h('div', { class: 'pair' },
        numField('X', src.x, set('이동', 'translate', (t, v) => { t.x = v; })),
        numField('Y', src.y, set('이동', 'translate', (t, v) => { t.y = v; }))),
      numField('회전', src.rotation, set('회전', 'rotate', (t, v) => { t.rotation = v; })),
      numField('화면 각도', round(b.worldRotationX), (v) => {
        // Screen-space angle: turns the bone so it points this way on screen, whatever its parents do.
        // Other picked bones turn by the same amount on screen.
        let delta = v - b.worldRotationX;
        delta = ((delta + 540) % 360) - 180;
        const flip = (n: string) => { const p = ed.sk.boneByName.get(n)?.parent; return (p ? Math.sign(p.a * p.d - p.b * p.c) : 1) || 1; };
        const byName = new Map(group.map((n) => [n, delta * flip(n)]));
        set('화면 각도', 'rotate', (t) => { t.rotation = (t.rotation ?? 0) + (byName.get(t.name ?? t.data?.name) ?? 0); })(0);
      }, { title: '화면에서 오른쪽이 0°, 위쪽이 90°예요. 부모가 어떻게 돌아 있어도 그 방향을 보게 돌려요.' }),
      h('div', { class: 'pair' },
        numField('크기 X', src.scaleX, set('크기', 'scale', (t, v) => { t.scaleX = v; }), { step: 0.01, digits: 3 }),
        numField('크기 Y', src.scaleY, set('크기', 'scale', (t, v) => { t.scaleY = v; }), { step: 0.01, digits: 3 })),
      h('div', { class: 'pair' },
        numField('기울기 X', src.shearX, set('기울기', 'shear', (t, v) => { t.shearX = v; })),
        numField('기울기 Y', src.shearY, set('기울기', 'shear', (t, v) => { t.shearY = v; }))),
      anim ? h('div', { class: 'row' },
        button('키 넣기 (K)', () => ed.keyNow(name), { class: 'primary' }),
        button('회전만', () => ed.edit('키', () => ed.keyBone(name, ['rotate'], true))),
        button('이동만', () => ed.edit('키', () => ed.keyBone(name, ['translate'], true)))) : null,
      anim ? null : selectField('물려받기', d.inherit ?? 'normal', INHERITS, (v) => ed.edit('물려받기', () => { if (v === 'normal') delete d.inherit; else d.inherit = v as Inherit; }))));
    if (!anim) this.body.append(this.section('이 뼈에 이미지 넣기', this.imagePicker((img) => {
      const e = ed.images.get(img)!;
      let slot = '';
      ed.edit('이미지 넣기', () => { slot = addImageSlot(doc, ed.sk, name, img, e.w, e.h, [b.worldX, b.worldY]); });
      ed.select({ kind: 'slot', name: slot });
    })));
  }

  private async splitDialog(name: string) {
    const ed = this.ed;
    const o = { parts: 3, nested: true, fib: false };
    let go = false;
    await dialog('뼈 나누기', h('div', { class: 'form' },
      numField('몇 개로', o.parts, (v) => { o.parts = Math.round(v); }, { min: 2, max: 20 }),
      checkField('이어 붙이기 (앞 뼈의 자식으로)', o.nested, (v) => { o.nested = v; }),
      checkField('점점 짧게 (피보나치)', o.fib, (v) => { o.fib = v; })),
      [['나누기', () => { go = true; }], ['취소', () => {}]]);
    if (!go) return;
    let made: string[] = [];
    ed.edit('뼈 나누기', () => { made = splitBone(ed.doc, name, o.parts, o.nested, o.fib); });
    if (made.length) { ed.multi = [name, ...made]; ed.emit('select'); }
  }

  // ---------- slot ----------
  private slot(name: string) {
    const ed = this.ed, doc = ed.doc;
    const d = doc.slots?.find((s) => s.name === name);
    const s = ed.sk.slotByName.get(name);
    if (!d || !s) return;
    const anim = ed.mode === 'animate';
    const atts = new Set<string>();
    for (const sk of doc.skins ?? []) for (const k of Object.keys(sk.attachments?.[name] ?? {})) atts.add(k);
    const attOpts: [string, string][] = [['', '(없음)'], ...[...atts].map((k) => [k, k] as [string, string])];
    const cur = anim ? s.attachmentName ?? '' : d.attachment ?? '';
    this.body.append(this.section('슬롯',
      textField('이름', name, (v) => { let ok = false; ed.edit('슬롯 이름', () => { ok = renameSlot(doc, name, v); }); if (ok) ed.select({ kind: 'slot', name: v }); else toast('같은 이름이 있어요.'); }),
      selectField('뼈', d.bone, doc.bones.map((b) => [b.name, b.name]), (v) => ed.edit('슬롯 뼈', () => moveSlotToBone(ed, name, v))),
      selectField(anim ? '보이는 이미지 (키)' : '보이는 이미지', cur, attOpts, (v) => {
        if (anim) ed.edit('이미지 키', () => { const k = (ed.slotKeys(name).attachment ??= []); setKey(k, 'attachment', ed.time, { name: v || null }); });
        else ed.edit('보이는 이미지', () => { if (v) d.attachment = v; else delete d.attachment; });
      }),
      colorField(anim ? '색 (키)' : '색', anim ? colorHex(s.color) : d.color, (v) => {
        if (anim) ed.edit('색 키', () => { const k = (ed.slotKeys(name).rgba ??= []); setKey(k, 'rgba', ed.time, { color: v }); });
        else ed.edit('슬롯 색', () => { if (v === 'ffffffff') delete d.color; else d.color = v; });
      }),
      anim ? null : selectField('섞기', d.blend ?? 'normal', BLENDS, (v) => ed.edit('섞기', () => { if (v === 'normal') delete d.blend; else d.blend = v as any; })),
      anim ? null : checkField('어두운 색(틴트 블랙) 쓰기', !!d.dark, (v) => ed.edit('어두운 색', () => { if (v) d.dark = '000000'; else delete d.dark; })),
      !anim && d.dark ? colorField('어두운 색', d.dark + 'ff', (v) => ed.edit('어두운 색', () => { d.dark = v.slice(0, 6); })) : null,
      h('div', { class: 'info' }, '그리는 순서는 아래 "그리는 순서" 패널에서 바꿔요.')));
    if (!anim) {
      const add = (kind: ShapeKind, label: string) => () => {
        let made = { slot: '', key: '' };
        // The art's outline in the slot bone's space, measured in the setup pose (works for weighted meshes too).
        const outline = this.setupWorld(() => {
          const sl = ed.sk.slotByName.get(name), g = sl && slotGeometry(ed.sk, sl);
          if (!sl || !g) return null;
          const out: number[] = [];
          for (let i = 0; i < (g.mesh ? g.hull : 4); i++) out.push(...sl.bone.worldToLocal(g.verts[i * 2], g.verts[i * 2 + 1]).map(round));
          return out;
        });
        ed.edit(label + ' 추가', () => { made = addShape(doc, name, kind, ed.skin, outline); });
        ed.select({ kind: 'attachment', slot: made.slot, name: made.key });
        if (kind !== 'point') { ed.tool = 'mesh'; ed.emit('tool'); }
      };
      this.body.append(this.section('모양 추가',
        h('div', { class: 'info' }, '같은 뼈에 새 슬롯으로 만들어요. 지금 보이는 그림의 외곽에 맞춰지고, M 도구로 점을 옮길 수 있어요.'),
        h('div', { class: 'row wrap' },
          button('충돌 상자', add('boundingbox', '충돌 상자'), { title: '맞았는지 판정하는 영역 (게임 코드에서 읽어요)' }),
          button('클리핑', add('clipping', '클리핑'), { title: '이 슬롯을 모양 밖으로 안 보이게 잘라요 (창문, 주머니, 마법진)' }),
          button('점', add('point', '점'), { title: '총구, 손에 든 무기 끝처럼 게임이 위치를 읽는 점' }),
          button('경로', add('path', '경로'), { title: '뼈들이 따라갈 곡선 (+경로 제약과 함께 써요)' }))));
    }
    if (!anim) this.body.append(this.section('이 슬롯에 이미지 추가', this.imagePicker((img) => {
      const e = ed.images.get(img)!;
      const key = uniqueName(img.split('/').pop()!, (k) => atts.has(k));
      const skin = ed.skin ? findSkin(doc, ed.skin)! : defaultSkin(doc);
      ed.edit('이미지 추가', () => {
        const r: RegionAttachment = { width: e.w, height: e.h };
        if (key !== img) r.path = img;
        // Same place and size as what the slot shows now, so swaps line up.
        const shown = d.attachment && ed.sk.attachment(s);
        if (shown && isRegion(shown)) { for (const f of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) if (shown[f] !== undefined) r[f] = shown[f]; }
        ((skin.attachments ??= {})[name] ??= {})[key] = r;
        if (!d.attachment) d.attachment = key;
      });
      ed.select({ kind: 'attachment', slot: name, name: key });
    })));
  }

  // ---------- sequence (flip-book frames) ----------
  private sequence(a: (RegionAttachment | MeshAttachment) & { sequence?: SequenceData }, skin: string, slot: string, key: string) {
    const ed = this.ed, seq = a.sequence;
    if (ed.mode !== 'animate') {
      if (!seq) {
        this.body.append(this.section('시퀀스',
          h('div', { class: 'info' }, '번호가 붙은 그림(불꽃_01, 불꽃_02…)을 넘겨 가며 보여 주는 프레임 애니메이션이에요. 불꽃, 연기, 피 튀김에 써요.'),
          h('div', { class: 'row' }, button('시퀀스로 만들기', () => {
            const f = findFrames(imagePath(a, key), ed.images.keys());
            if (!f || f.count < 2) { toast('이 그림과 이름이 이어지는 번호 그림(예: 이름_01, 이름_02)을 2장 이상 불러오세요.'); return; }
            ed.edit('시퀀스 만들기', () => {
              a.path = f.base;
              a.sequence = { count: f.count, ...(f.start !== 1 ? { start: f.start } : {}), ...(f.digits ? { digits: f.digits } : {}), ...(f.setup ? { setup: f.setup } : {}) } as SequenceData;
              if (f.start === 1) delete (a.sequence as any).start;
            });
            toast(`그림 ${f.count}장으로 시퀀스를 만들었어요.`);
          }, { class: 'primary', title: '지금 그림과 번호만 다른 그림들을 찾아 묶어요' }))));
        return;
      }
      const set = (f: keyof SequenceData, def: number, min: number) => (v: number) => ed.edit('시퀀스', () => { v = Math.max(min, Math.round(v)); if (v === def && f !== 'count') delete a.sequence![f]; else (a.sequence as any)[f] = v; });
      const frames = Array.from({ length: Math.min(seq.count, 6) }, (_, i) => seqPath(a.path ?? key, seq, i));
      const missing = Array.from({ length: seq.count }, (_, i) => seqPath(a.path ?? key, seq, i)).filter((n) => !ed.images.has(n)).length;
      this.body.append(this.section('시퀀스',
        h('div', { class: 'info' }, `그림 ${frames.join(', ')}${seq.count > 6 ? ' …' : ''}${missing ? ` · 없는 그림 ${missing}장` : ''}`),
        textField('이름 앞부분', a.path ?? key, (v) => ed.edit('시퀀스', () => { a.path = v; })),
        h('div', { class: 'pair' }, numField('장 수', seq.count, set('count', 0, 1), { min: 1, digits: 0 }), numField('시작 번호', seq.start ?? 1, set('start', 1, 0), { min: 0, digits: 0 })),
        h('div', { class: 'pair' }, numField('자릿수', seq.digits ?? 0, set('digits', 0, 0), { min: 0, max: 8, digits: 0, title: '01처럼 0을 채우는 자릿수' }), numField('셋업 장', (seq.setup ?? 0) + 1, (v) => set('setup', 0, 0)(v - 1), { min: 1, max: seq.count, digits: 0, title: '애니메이션 키가 없을 때 보이는 장' })),
        h('div', { class: 'row' }, button('시퀀스 풀기', () => ed.edit('시퀀스 풀기', () => {
          const p = seqPath(a.path ?? key, seq, seqFrame(seq, -1));
          delete a.sequence; if (p === key) delete a.path; else a.path = p;
          const anims = Object.values(ed.doc.animations ?? {});
          for (const an of anims) { const h0 = an.attachments?.[skin]?.[slot]?.[key]; if (h0) delete h0.sequence; }
        }), { title: '지금 셋업 장 한 장짜리 그림으로 돌려요. 애니메이션의 시퀀스 키도 지워요.' }))));
      return;
    }
    if (!seq) return;
    const anim = ed.current;
    if (!anim) return;
    const keys = (anim.attachments?.[skin]?.[slot]?.[key]?.sequence ?? []) as any[];
    const at = keys.filter((k) => (k.time ?? 0) <= ed.time + 1e-4).pop();
    const st = { mode: (at?.mode ?? 'loop') as string, index: at?.index ?? 0, frames: Math.max(1, Math.round((at?.delay ?? 1 / ed.fps) * ed.fps)) };
    const labels: Record<string, string> = { hold: '멈춤', once: '한 번', loop: '반복', pingpong: '왕복', onceReverse: '거꾸로 한 번', loopReverse: '거꾸로 반복', pingpongReverse: '거꾸로 왕복' };
    this.body.append(this.section(`시퀀스 키 (${fmtTime(ed)})`,
      h('div', { class: 'info' }, at ? `지금 키: ${labels[at.mode ?? 'hold']} · ${(at.index ?? 0) + 1}장부터 · 장마다 ${Math.round((at.delay ?? 0) * ed.fps)}프레임` : '키가 없으면 셋업 장에 멈춰 있어요.'),
      selectField('재생', st.mode, SEQ_MODES.map((m) => [m, labels[m]] as [string, string]), (v) => { st.mode = v; }),
      h('div', { class: 'pair' },
        numField('시작 장', st.index + 1, (v) => { st.index = Math.max(0, Math.round(v) - 1); }, { min: 1, max: seq.count, digits: 0 }),
        numField('장마다 프레임', st.frames, (v) => { st.frames = Math.max(1, Math.round(v)); }, { min: 1, max: 120, digits: 0 })),
      h('div', { class: 'row' }, button('키 넣기', () => ed.edit('시퀀스 키', () => {
        const holder = (((anim.attachments ??= {})[skin] ??= {})[slot] ??= {})[key] ??= {};
        const list = (holder.sequence ??= []) as any[];
        setKey(list, 'sequence', ed.time, { mode: st.mode, index: st.index || undefined, delay: Math.round(st.frames / ed.fps * 1e6) / 1e6 });
      }), { class: 'primary' }))));
  }

  // ---------- attachment ----------
  private attachment(slot: string, key: string) {
    const ed = this.ed, doc = ed.doc;
    const skin = (doc.skins ?? []).find((k) => k.attachments?.[slot]?.[key] && (k.name === (ed.skin ?? 'default'))) ?? (doc.skins ?? []).find((k) => k.attachments?.[slot]?.[key]);
    const a = skin?.attachments?.[slot]?.[key];
    if (!a || !skin) return;
    const anim = ed.mode === 'animate';
    const imgOpts: [string, string][] = [...ed.images.keys()].map((n) => [n, n]);
    const img = imagePath(a, key);
    if (!ed.images.has(img)) imgOpts.unshift([img, img + ' (없음)']);
    this.body.append(this.section(isMesh(a) ? '메시' : isRegion(a) ? '이미지' : a.type,
      textField('이름', key, (v) => { let ok = false; ed.edit('이름', () => { ok = renameAttachment(doc, slot, key, v); }); if (ok) ed.select({ kind: 'attachment', slot, name: v }); }),
      h('div', { class: 'info' }, `슬롯 ${slot} · 스킨 ${skin.name}`),
      skinCoverage(doc, slot, key),
      // Spine's skin workflow: the same slot and name in the chosen skin replaces this one while that skin is on.
      !anim && ed.skin && ed.skin !== skin.name ? h('div', { class: 'row' }, button(`스킨 ${ed.skin}에 복사해 바꿔 끼우기`, () => {
        const target = findSkin(doc, ed.skin!); if (!target) return;
        ed.edit('스킨에 복사', () => { ((target.attachments ??= {})[slot] ??= {})[key] = structuredClone(a); });
        ed.select({ kind: 'attachment', slot, name: key });
        toast(`스킨 ${ed.skin}에 복사했어요. 이제 그림을 바꾸면 이 스킨일 때만 바뀌어요.`);
      }, { title: '이 이미지를 같은 슬롯·이름으로 지금 스킨에 복사해요. 스킨을 켜면 원래 것 대신 복사본이 보여요.' })) : null,
      (isRegion(a) || isMesh(a)) && !anim && !(a as any).sequence ? selectField('그림', img, imgOpts, (v) => ed.edit('그림', () => {
        if (v === key) { delete a.path; delete a.name; } else a.path = v;
        const e = ed.images.get(v); if (e && isRegion(a)) { a.width = e.w; a.height = e.h; } else if (e && isMesh(a)) { a.width = e.w; a.height = e.h; }
      })) : null));
    if (isRegion(a) || isMesh(a)) this.sequence(a as RegionAttachment | MeshAttachment, skin.name, slot, key);
    if (anim) {
      this.body.append(this.section('애니메이션', h('div', { class: 'info' }, isMesh(a) ? 'M 도구로 점을 끌면 이 시간에 변형(deform) 키가 들어가요.' : '이미지는 셋업에서 배치하고, 애니메이션에서는 뼈를 움직이세요.')));
      return;
    }
    if (isRegion(a)) {
      const r = a as RegionAttachment;
      const setR = (f: keyof RegionAttachment, def: number) => (v: number) => ed.edit('이미지', () => { if (v === def) delete r[f]; else (r as any)[f] = v; });
      this.body.append(this.section('배치',
        h('div', { class: 'pair' }, numField('X', r.x ?? 0, setR('x', 0)), numField('Y', r.y ?? 0, setR('y', 0))),
        numField('회전', r.rotation ?? 0, setR('rotation', 0)),
        h('div', { class: 'pair' }, numField('크기 X', r.scaleX ?? 1, setR('scaleX', 1), { step: 0.01, digits: 3 }), numField('크기 Y', r.scaleY ?? 1, setR('scaleY', 1), { step: 0.01, digits: 3 })),
        h('div', { class: 'pair' }, numField('폭', r.width, (v) => ed.edit('폭', () => { r.width = v; })), numField('높이', r.height, (v) => ed.edit('높이', () => { r.height = v; }))),
        colorField('색', r.color, (v) => ed.edit('색', () => { if (v === 'ffffffff') delete r.color; else r.color = v; }))));
      this.body.append(this.section('그림 기울기',
        h('div', { class: 'info' }, '비스듬히 그려진 부품(칼, 팔)의 긴 축을 찾아요. 뼈를 그림 방향으로 돌리면 그림은 제자리에 있고 뼈가 그림을 따라가요.'),
        h('div', { class: 'row' },
          button('뼈를 그림 축에 맞추기', () => this.alignBoneToArt(slot, r, img), { class: 'primary' }),
          button('그림 똑바로 세우기', () => {
            const ax = this.artAxis(img); if (ax === null) return;
            ed.edit('그림 세우기', () => { r.rotation = round(-ax); if (!r.rotation) delete r.rotation; });
          }, { title: '그림의 긴 축이 뼈 방향(오른쪽)과 같아지게 이미지를 돌려요' }))));
      const cut = { overlap: 12, mesh: true };
      this.body.append(this.section('뼈대로 나누기',
        h('div', { class: 'info' }, '캐릭터가 한 장으로 그려진 그림이면, 위에 뼈를 그려 두고 누르세요. 뼈마다 가까운 부분을 잘라 따로 슬롯을 만들어요. 관절은 조금씩 겹치게 잘라서 굽혀도 틈이 안 보여요.'),
        numField('겹치는 폭 (픽셀)', cut.overlap, (v) => { cut.overlap = v; }, { min: 0, max: 80, digits: 0 }),
        checkField('조각을 메시로 만들어 관절에서 휘게', cut.mesh, (v) => { cut.mesh = v; }),
        h('div', { class: 'row' }, button('뼈대로 나누기', () => {
          const res = splitPicture(ed, slot, key, r, img, cut.overlap, cut.mesh);
          if (res.error) toast(res.error, 6000);
          else {
            const miss = res.missing ?? [];
            const more = miss.length ? ` 뼈 ${miss.length > 4 ? miss.slice(0, 4).join(', ') + ` 외 ${miss.length - 4}개` : miss.join(', ')}는 그림에서 보이는 부분이 거의 없어 조각을 만들지 않았어요. 가려진 뒤쪽 팔다리라면 따로 그려 넣으면 돼요.` : '';
            toast(`그림을 ${res.pieces}조각으로 나눴어요${cut.mesh ? '. 조각은 메시라서 팔꿈치·무릎을 굽히면 이웃 뼈와 같이 휘어요' : ''}. 원래 그림은 슬롯 "${slot}"에 꺼 둔 채로 남아 있어요.` + more, miss.length ? 10000 : 6000);
          }
        }, { class: 'primary' }))));
      const cols = { c: 4, r: 4, detail: 10, inner: 3 };
      this.body.append(this.section('메시로 바꾸기',
        h('div', { class: 'info' }, '메시로 바꾸면 그림을 휘고 늘릴 수 있고, 여러 뼈에 가중치를 줄 수 있어요(옷자락, 머리카락, 얼굴).'),
        h('div', { class: 'pair' }, numField('가로 칸', cols.c, (v) => { cols.c = v; }, { min: 1, max: 30, digits: 0 }), numField('세로 칸', cols.r, (v) => { cols.r = v; }, { min: 1, max: 30, digits: 0 })),
        h('div', { class: 'row' },
          button('격자 메시', () => this.toMesh(skin.name, slot, key, () => gridMesh(r, Math.round(cols.c), Math.round(cols.r)))),
          button('외곽선 메시', () => {
            const e = ed.images.get(img); if (!e) { toast('그림이 없어서 외곽선을 못 따요.'); return; }
            this.toMesh(skin.name, slot, key, () => outlineMesh(r, e.w, e.h, alphaReader(e), cols.detail, cols.inner));
          }, { class: 'primary', title: '그림의 불투명한 부분을 따라 메시를 만들어요' }))));
      return;
    }
    if (isMesh(a)) {
      const m = a as MeshAttachment;
      const weighted = isWeighted(m);
      const n = m.uvs.length / 2;
      this.body.append(this.section('메시',
        h('div', { class: 'info' }, `점 ${n}개 · 삼각형 ${m.triangles.length / 3}개 · 외곽 ${m.hull}개 · ${weighted ? '가중치 있음' : '가중치 없음'}`),
        colorField('색', m.color, (v) => ed.edit('색', () => { if (v === 'ffffffff') delete m.color; else m.color = v; })),
        h('div', { class: 'info' }, 'M 도구: 점을 끌어 모양을 고쳐요(드래그로 여러 개 선택). 위 막대의 붓(밀기·부풀리기·고르게)을 켜면 붓 안의 점을 한꺼번에 다듬어요. W 도구: 가중치 붓(Alt는 빼기).'),
        this.bindPicker(skin.name, slot, key, m),
        h('div', { class: 'row' },
          button(weighted ? '자동 가중치 다시' : '자동 가중치', () => this.bindWeights(skin.name, slot, key), { class: 'primary', title: '위에서 고른 뼈들에 거리로 가중치를 줘요' }),
          weighted ? button('가중치 없애기', () => this.unbind(skin.name, slot, key)) : null),
        h('div', { class: 'pair' },
          numField('붓 크기', this.vp.brush.size, (v) => { this.vp.brush.size = v; }, { min: 2, max: 400, digits: 0 }),
          numField('붓 세기', this.vp.brush.strength, (v) => { this.vp.brush.strength = v; }, { step: 0.01, min: 0.01, max: 1, digits: 2 })),
        weighted ? selectField('붓 종류', this.vp.brush.mode, [['paint', '칠하기 (Alt는 빼기)'], ['feather', '부드럽게 (경계 풀기)']], (v) => { this.vp.brush.mode = v as 'paint' | 'feather'; }) : null,
        h('div', { class: 'info' }, weighted ? `칠할 뼈: ${ed.sk.bones[this.vp.weightBoneIndex()]?.data.name ?? '-'} (뼈를 Shift+클릭해서 바꿔요)` : '')));
      if (!anim) this.meshEditSection(m, weighted);
      return;
    }
    if (a.type === 'boundingbox' || a.type === 'clipping' || a.type === 'path') {
      const v = a as any, n = vertexCountOf(v), weighted = isWeighted(v, n);
      const kids: (Node | null)[] = [h('div', { class: 'info' }, `점 ${n}개 · ${weighted ? '가중치 있음' : '가중치 없음'} · M 도구로 점을 끌어 모양을 고쳐요${anim ? ' (애니메이션에서는 변형 키)' : ''}`)];
      if (a.type === 'clipping') {
        const order = ed.sk.drawOrder.map((x) => x.data.name), from = order.indexOf(slot);
        const opts: [string, string][] = [['', '(끝까지)'], ...order.slice(from).map((x) => [x, x] as [string, string])];
        kids.push(selectField('어디까지 자를까', v.end ?? '', opts, (val) => ed.edit('클리핑 끝', () => { if (val) v.end = val; else delete v.end; })),
          h('div', { class: 'info' }, '그리는 순서에서 이 슬롯부터 고른 슬롯까지 모양 안쪽만 보여요. 클리핑은 무거우니 꼭 필요한 곳에만 쓰세요.'));
      }
      if (a.type === 'path' && !anim) {
        kids.push(checkField('닫힌 곡선', !!v.closed, (val) => ed.edit('경로', () => { v.closed = val || undefined; if (!val) delete v.closed; refreshPathLengths(v); })),
          checkField('일정한 속도', v.constantSpeed !== false, (val) => ed.edit('경로', () => { if (val) delete v.constantSpeed; else v.constantSpeed = false; })),
          weighted ? null : h('div', { class: 'row' }, button('점 하나 더', () => ed.edit('경로 점', () => {
            const vs: number[] = v.vertices, k = vs.length;
            // Continue past the last point by the same step as the last segment.
            const px = vs[k - 4], py = vs[k - 3], qx = vs[k - 10] ?? px - 50, qy = vs[k - 9] ?? py, dx = px - qx, dy = py - qy;
            for (let i = 0; i < 3; i++) vs.push(round(vs[k - 6 + i * 2] + dx), round(vs[k - 5 + i * 2] + dy));
            v.vertexCount = vs.length / 2;
            refreshPathLengths(v);
          }))));
      }
      if (!anim) kids.push(colorField('표시 색', v.color, (val) => ed.edit('색', () => { v.color = val; })));
      this.body.append(this.section({ boundingbox: '충돌 상자', clipping: '클리핑', path: '경로' }[a.type as string]!, ...kids));
      return;
    }
    if (a.type === 'point') {
      const p = a as any;
      const setP = (f: string) => (v: number) => ed.edit('점', () => { p[f] = v; });
      this.body.append(this.section('점', h('div', { class: 'pair' }, numField('X', p.x ?? 0, setP('x')), numField('Y', p.y ?? 0, setP('y'))), numField('회전', p.rotation ?? 0, setP('rotation'))));
    }
  }

  private meshEditSection(m: MeshAttachment, weighted: boolean) {
    const ed = this.ed, vp = this.vp, sel = vp.selVerts;
    const opt = { spacing: 40, strength: 0.5, threshold: 0.05, max: 4, value: 1 };
    const bones: [string, string][] = ed.sk.bones.map((b) => [String(b.index), b.data.name]);
    const sw = { from: '0', to: String(Math.max(0, vp.weightBoneIndex())) };
    const need = (fn: () => boolean | number, msg: string) => () => { const r = fn(); if (!r) toast(msg); };
    this.body.append(this.section('메시 점 편집',
      h('div', { class: 'info' }, `M 도구에서 Alt+클릭으로 점을 더하고(외곽 밖이면 외곽에 끼워요), 고른 점은 Delete로 지워요. 고른 점 ${sel.size}개.`),
      numField('채울 간격', opt.spacing, (v) => { opt.spacing = v; }, { min: 4, max: 500, digits: 0 }),
      h('div', { class: 'row' },
        button('안쪽 채우기', () => { const n = fillVertices(ed, opt.spacing); toast(n ? `안쪽에 점 ${n}개를 더했어요.` : '더할 자리가 없어요. 간격을 줄여 보세요.'); }, { title: '외곽선 안을 고른 간격으로 점으로 채워요 (Spine의 Generate)' }),
        button('삼각형 다시', need(() => retriangulateSelected(ed), '메시를 먼저 고르세요.'), { title: '지금 점 위치로 삼각형을 다시 나눠요' }))));
    if (!weighted) return;
    this.body.append(this.weightTableSection(m, sel));
    this.body.append(this.section('가중치 도구',
      h('div', { class: 'info' }, sel.size ? `고른 점 ${sel.size}개에 적용해요.` : '점을 고르지 않으면 메시 전체에 적용해요 (직접 넣기·복사는 고른 점만).'),
      h('div', { class: 'pair' },
        numField('부드럽게 세기', opt.strength, (v) => { opt.strength = v; }, { step: 0.05, min: 0.05, max: 1, digits: 2 }),
        button('부드럽게', need(() => weightTools.smooth(ed, sel, opt.strength), '가중치가 있는 메시를 고르세요.'))),
      h('div', { class: 'pair' },
        numField('버릴 기준', opt.threshold, (v) => { opt.threshold = v; }, { step: 0.01, min: 0, max: 0.5, digits: 2 }),
        numField('뼈 최대', opt.max, (v) => { opt.max = v; }, { min: 1, max: 8, digits: 0 })),
      h('div', { class: 'row' }, button('가지치기', () => { const n = weightTools.prune(ed, sel, opt.threshold, opt.max); toast(`작은 영향 ${n}개를 지웠어요.`); }, { title: '기준보다 작은 영향을 지우고 점마다 뼈 수를 줄여요 (게임에서 가벼워져요)' })),
      h('div', { class: 'pair' },
        numField('칠할 뼈 값', opt.value, (v) => { opt.value = v; }, { step: 0.05, min: 0, max: 1, digits: 2 }),
        button('직접 넣기', need(() => (vp.weightBoneIndex() >= 0 && sel.size ? weightTools.set(ed, sel, vp.weightBoneIndex(), opt.value) : false), '점을 고르고 칠할 뼈를 Shift+클릭으로 고르세요.'))),
      h('div', { class: 'pair' },
        selectField('이 뼈를', sw.from, bones, (v) => { sw.from = v; }),
        selectField('이 뼈로', sw.to, bones, (v) => { sw.to = v; })),
      h('div', { class: 'row' },
        button('뼈 바꾸기', () => { const n = weightTools.swap(ed, sel, +sw.from, +sw.to); toast(`점 ${n}개의 가중치를 옮겼어요.`); }),
        button('복사', need(() => weightTools.copy(ed, sel), '복사할 점을 고르세요.')),
        button('붙이기', need(() => weightTools.paste(ed, sel), '먼저 복사하고 붙일 점을 고르세요.')))));
  }

  /**
   * Spine's Weights table: every bone that weighs the mesh (or the picked points), with its share. Clicking a name
   * picks it for the weight brush, the lock keeps a bone's weights out of every brush and tool, and the minus takes
   * the bone off the mesh, giving its share to the other bones.
   */
  private weightTableSection(m: MeshAttachment, sel: Set<number>) {
    const ed = this.ed, vp = this.vp;
    const rows = weightTable(readWeights(m), sel.size ? sel : null);
    const paint = vp.weightBoneIndex();
    const list = rows.map((r) => {
      const name = ed.sk.bones[r.bone]?.data.name ?? `#${r.bone}`, locked = ed.weightLocks.has(name);
      const lock = h('input', { type: 'checkbox', checked: locked, title: '잠그면 붓과 가중치 도구가 이 뼈의 값을 바꾸지 않아요' }) as HTMLInputElement;
      lock.addEventListener('change', () => { if (lock.checked) ed.weightLocks.add(name); else ed.weightLocks.delete(name); ed.emit('pose'); });
      const pct = Math.round(r.avg * 100);
      return h('div', { class: 'wrow' + (r.bone === paint ? ' on' : '') + (locked ? ' locked' : '') },
        lock,
        h('button', { class: 'wname', title: '이 뼈로 가중치를 칠해요', onclick: () => { ed.multi = [name]; ed.tool = 'weights'; ed.emit('tool'); } }, name),
        h('span', { class: 'wbar', title: `평균 ${pct}% · 가장 큰 값 ${Math.round(r.max * 100)}%` }, h('span', { style: `width:${Math.max(2, pct)}%` })),
        h('span', { class: 'wnum' }, `${pct}%`),
        h('span', { class: 'wcount', title: '영향을 받는 점 수' }, String(r.count)),
        h('button', { class: 'wdel', title: `${name} 뼈를 이 메시${sel.size ? '의 고른 점' : ''}에서 빼요. 그 몫은 다른 뼈가 나눠 가져요.`, disabled: rows.length < 2 && !sel.size,
          onclick: () => { const n = weightTools.remove(ed, sel, r.bone); toast(n ? `점 ${n}개에서 ${name} 뼈를 뺐어요.` : '뺄 점이 없어요.'); } }, '−'));
    });
    const add = vp.weightBoneIndex() >= 0 && !rows.some((r) => r.bone === vp.weightBoneIndex()) ? ed.sk.bones[vp.weightBoneIndex()].data.name : null;
    return this.section('가중치 표',
      h('div', { class: 'info' }, sel.size ? `고른 점 ${sel.size}개의 가중치예요. 이름을 누르면 그 뼈로 칠하고, 앞의 칸을 켜면 그 뼈는 잠겨요.` : `메시 전체의 평균 가중치예요. 점을 고르면 그 점들만 보여요. 이름을 누르면 그 뼈로 칠하고, 앞의 칸을 켜면 그 뼈는 잠겨요.`),
      h('div', { class: 'wtable' }, h('div', { class: 'whead' }, h('span', { title: '잠금' }, ''), h('span', {}, '뼈'), h('span', {}, '몫'), h('span', {}, ''), h('span', {}, '점'), h('span', {}, '')), ...list),
      add ? h('div', { class: 'info' }, `칠할 뼈 ${add}는 아직 이 메시에 없어요. W 붓으로 칠하면 더해져요.`) : null);
  }

  /** Angle of the long axis of an image, in the image's own space (y up), or null with a message. */
  private artAxis(img: string): number | null {
    const e = this.ed.images.get(img);
    if (!e) { toast('그림이 없어서 축을 못 재요.'); return null; }
    const d = e.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, e.w, e.h).data;
    const ax = principalAxis(d, e.w, e.h);
    if (ax.elongation < 0.15) { toast('그림이 거의 동그래서 긴 축이 없어요.'); return null; }
    return ax.angle;
  }

  private alignBoneToArt(slot: string, r: RegionAttachment, img: string) {
    const ed = this.ed, ax = this.artAxis(img);
    if (ax === null) return;
    const sl = ed.sk.slotByName.get(slot);
    if (!sl) return;
    const bone = sl.bone, name = bone.data.name;
    // The art's long axis on screen, then the nearest way (either end) for the bone to point along it.
    const artWorld = bone.worldRotationX + (r.rotation ?? 0) + ax;
    let delta = ((artWorld - bone.worldRotationX + 540) % 360) - 180;
    if (delta > 90) delta -= 180; else if (delta < -90) delta += 180;
    if (Math.abs(delta) < 0.05) { toast('이미 뼈가 그림 축과 같은 방향이에요.'); return; }
    const flip = (bone.parent ? Math.sign(bone.parent.a * bone.parent.d - bone.parent.b * bone.parent.c) : 1) || 1;
    ed.edit('뼈를 그림 축에', () => {
      ed.sk.setToSetup(); ed.sk.updateWorld();
      const comp = compensator(ed.doc, ed.sk, name, true, true);
      const d = ed.doc.bones.find((q) => q.name === name)!;
      d.rotation = round((d.rotation ?? 0) + delta * flip);
      if (!d.rotation) delete d.rotation;
      ed.rebuild();
      if (comp) { comp(ed.sk); ed.rebuild(); }
    });
    toast(`뼈 "${name}"${josa(name, '을', '를')} 그림 축으로 ${delta.toFixed(1)}° 돌렸어요. 그림과 자식 뼈는 제자리예요.`);
  }

  private toMesh(skin: string, slot: string, key: string, make: () => MeshAttachment) {
    const ed = this.ed;
    ed.edit('메시로 바꾸기', () => {
      const sk = findSkin(ed.doc, skin)!;
      const r = sk.attachments![slot][key] as RegionAttachment;
      const m = make();
      if (r.path) m.path = r.path;
      if (r.color) m.color = r.color;
      m.width = r.width; m.height = r.height;
      sk.attachments![slot][key] = m;
      // Region deform keys don't exist; nothing in animations to fix.
    });
    this.vp.selVerts.clear();
    ed.tool = 'mesh'; ed.emit('tool');
    toast('메시로 바꿨어요. 이제 "자동 가중치"로 뼈에 붙이거나 M 도구로 점을 다듬으세요.');
  }

  private setupWorld<T>(fn: () => T): T {
    const ed = this.ed, sk = ed.sk;
    sk.setToSetup(); sk.updateWorld();
    try { return fn(); } finally { ed.pose(); }
  }

  /** Bones a mesh would bind to by default: the slot's bone, its children, and any bone running over the picture. */
  private guessBones(skin: string, slot: string, key: string): string[] {
    const ed = this.ed;
    const sd = ed.doc.slots!.find((s) => s.name === slot)!;
    const chosen = [sd.bone, ...ed.doc.bones.filter((b) => b.parent === sd.bone).map((b) => b.name)];
    this.setupWorld(() => {
      const sk = ed.sk, slotObj = sk.slotByName.get(slot)!;
      const w = meshWorld(sk, slotObj, findSkin(ed.doc, skin)!.attachments![slot][key] as MeshAttachment, null);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < w.length; i += 2) { x0 = Math.min(x0, w[i]); x1 = Math.max(x1, w[i]); y0 = Math.min(y0, w[i + 1]); y1 = Math.max(y1, w[i + 1]); }
      const pad = 0.05 * Math.hypot(x1 - x0, y1 - y0);
      const inside = (x: number, y: number) => x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad;
      for (const b of sk.bones) {
        if (chosen.includes(b.data.name) || !b.parent) continue;
        const len = b.data.length ?? 0;
        // Sample along the bone; a bone counts when a good part of it lies over the image.
        let hits = 0; for (let t = 0; t <= 1; t += 0.25) if (inside(b.worldX + b.a * len * t, b.worldY + b.c * len * t)) hits++;
        if (hits >= 2 || (len === 0 && hits)) chosen.push(b.data.name);
      }
    });
    // IK targets only steer other bones; a root with no length would pull the points nearest it.
    const targets = new Set((ed.doc.ik ?? []).map((c) => c.target));
    const root = ed.doc.bones[0]?.name;
    const out = chosen.filter((n) => !targets.has(n) && !(n === root && chosen.length > 1));
    return out.length ? out : [sd.bone];
  }

  /** The bones 자동 가중치 will use for this mesh: the ones it already has, else the guess; Shift-picked bones join. */
  private bindOf(skin: string, slot: string, key: string, m: MeshAttachment) {
    const id = `${skin}/${slot}/${key}`;
    let b = this.binds.get(id);
    if (!b) {
      const ed = this.ed;
      const has = isWeighted(m) ? weightTable(readWeights(m)).map((r) => ed.sk.bones[r.bone]?.data.name).filter((n): n is string => !!n) : [];
      b = { bones: has.length ? has : this.guessBones(skin, slot, key), falloff: 2 };
      this.binds.set(id, b);
    }
    for (const n of this.ed.multi) if (!b.bones.includes(n) && this.ed.doc.bones.some((x) => x.name === n)) b.bones.push(n);
    b.bones = b.bones.filter((n) => this.ed.doc.bones.some((x) => x.name === n));
    return b;
  }

  /** Spine's Bind: the list of bones the mesh is weighted to, to tick on and off or add to, and how softly they blend. */
  private bindPicker(skin: string, slot: string, key: string, m: MeshAttachment) {
    const ed = this.ed, b = this.bindOf(skin, slot, key, m);
    const rows = b.bones.map((n) => checkField(n, true, (on) => { if (!on) { b.bones = b.bones.filter((x) => x !== n); ed.multi = ed.multi.filter((x) => x !== n); ed.emit('pose'); } }));
    const others: [string, string][] = [['', '뼈 고르기…'], ...ed.doc.bones.filter((x) => !b.bones.includes(x.name)).map((x) => [x.name, x.name] as [string, string])];
    return h('div', { class: 'bindpick' },
      h('div', { class: 'info' }, `묶을 뼈 ${b.bones.length}개 (체크를 풀면 빠지고, 화면에서 뼈를 Shift+클릭하거나 아래에서 고르면 더해져요)`),
      ...rows,
      selectField('더하기', '', others, (v) => { if (v) { b.bones.push(v); ed.emit('pose'); } }),
      selectField('섞임', String(b.falloff), [['3', '좁게 (관절이 또렷)'], ['2', '보통'], ['1.2', '넓게 (부드럽게)']], (v) => { b.falloff = +v; }));
  }

  private bindWeights(skin: string, slot: string, key: string) {
    const ed = this.ed;
    const m0 = findSkin(ed.doc, skin)!.attachments![slot][key] as MeshAttachment;
    const bind = this.bindOf(skin, slot, key, m0), chosen = bind.bones.slice();
    if (!chosen.length) { toast('묶을 뼈를 하나 이상 골라 주세요.'); return; }
    ed.edit('자동 가중치', () => this.setupWorld(() => {
      const sk = ed.sk, slotObj = sk.slotByName.get(slot)!;
      const m = findSkin(ed.doc, skin)!.attachments![slot][key] as MeshAttachment;
      const world = meshWorld(sk, slotObj, m, null);
      const bones: BoneLike[] = chosen.map((n) => { const b = sk.boneByName.get(n)!; return { index: b.index, a: b.a, b: b.b, c: b.c, d: b.d, worldX: b.worldX, worldY: b.worldY, length: b.data.length ?? 0 }; });
      m.vertices = autoWeights(m, (i) => [world[i * 2], world[i * 2 + 1]], bones, bind.falloff);
      dropDeforms(ed.doc, skin, slot, key);
    }));
    // Straight to the weight brush on the first bone, so the result shows as a heat map at once.
    ed.multi = [chosen[0]];
    ed.tool = 'weights'; ed.emit('tool');
    toast(`뼈 ${chosen.length}개(${chosen.length > 6 ? chosen.slice(0, 5).join(', ') + ` 외 ${chosen.length - 5}개` : chosen.join(', ')})에 가중치를 줬어요. 가중치 붓(W)으로 다듬고, 가중치 표에서 칠할 뼈를 바꿔요. 변형 키가 있었다면 지웠어요.`, 6000);
  }

  private unbind(skin: string, slot: string, key: string) {
    const ed = this.ed;
    ed.edit('가중치 없애기', () => this.setupWorld(() => {
      const sk = ed.sk, slotObj = sk.slotByName.get(slot)!;
      const m = findSkin(ed.doc, skin)!.attachments![slot][key] as MeshAttachment;
      const world = meshWorld(sk, slotObj, m, null);
      const b = slotObj.bone;
      m.vertices = unweight(m, (i) => [world[i * 2], world[i * 2 + 1]], { index: b.index, a: b.a, b: b.b, c: b.c, d: b.d, worldX: b.worldX, worldY: b.worldY, length: 0 });
      dropDeforms(ed.doc, skin, slot, key);
    }));
  }

  // ---------- constraints ----------
  /** "In skin" checkbox for a constraint, like Spine's: it then runs only while that skin is active. */
  private skinCon(kind: 'ik' | 'transform' | 'path' | 'physics' | 'slider', name: string) {
    const ed = this.ed, doc = ed.doc;
    if (ed.mode === 'animate') return null;
    const inSkin = !!ed.skin && (((findSkin(doc, ed.skin) as any)?.[kind] as string[] | undefined) ?? []).includes(name);
    return checkField(`스킨에 넣기${ed.skin ? ` (${ed.skin})` : ''}`, inSkin, (v) => {
      if (!ed.skin) { toast('먼저 오른쪽 스킨 목록에서 스킨을 고르세요. 스킨에 넣은 제약은 그 스킨일 때만 움직여요.'); ed.emit('ui'); return; }
      ed.edit('스킨 제약', () => setSkinConstraint(doc, kind, name, ed.skin!, v));
    });
  }

  private ik(name: string) {
    const ed = this.ed, doc = ed.doc;
    const c = doc.ik?.find((x) => x.name === name);
    if (!c) return;
    const anim = ed.mode === 'animate';
    const ik = ed.sk.ik.find((x) => x.data.name === c.name);
    const bones: [string, string][] = doc.bones.map((b) => [b.name, b.name]);
    const keyIk = (fields: Record<string, unknown>) => ed.edit('IK 키', () => {
      const a = ed.current!; a.ik ??= {}; const k = (a.ik[name] ??= []);
      setKey(k, 'ik', ed.time, { mix: ik?.mix ?? 1, bendPositive: (ik?.bendDirection ?? 1) > 0, softness: ik?.softness || undefined, ...fields });
    });
    this.body.append(this.section('IK (역운동학)',
      h('div', { class: 'info' }, `움직일 뼈: ${c.bones.join(' → ')}`),
      anim ? null : selectField('목표 뼈', c.target, bones, (v) => ed.edit('IK 목표', () => { c.target = v; })),
      numField(anim ? '섞기 (키)' : '섞기', anim ? ik?.mix ?? 1 : c.mix ?? 1, (v) => anim ? keyIk({ mix: v }) : ed.edit('IK', () => { c.mix = v; }), { step: 0.01, min: 0, max: 1, digits: 2 }),
      numField('부드러움', anim ? ik?.softness ?? 0 : c.softness ?? 0, (v) => anim ? keyIk({ softness: v }) : ed.edit('IK', () => { if (v) c.softness = v; else delete c.softness; }), { min: 0 }),
      checkField(anim ? '굽힘 방향 + (키)' : '굽힘 방향 +', anim ? (ik?.bendDirection ?? 1) > 0 : c.bendPositive !== false, (v) => anim ? keyIk({ bendPositive: v }) : ed.edit('IK', () => { c.bendPositive = v; })),
      anim ? null : checkField('늘어나기', !!c.stretch, (v) => ed.edit('IK', () => { c.stretch = v || undefined; })),
      anim ? null : checkField('줄어들기', !!c.compress, (v) => ed.edit('IK', () => { c.compress = v || undefined; })),
      this.skinCon('ik', name),
      h('div', { class: 'info' }, 'P 도구로 목표 뼈를 끌면 팔다리가 따라와요.')));
  }

  /** Bones hanging in a single line below `bone` that have no physics yet. */
  private chainBelowFree(bone: string): string[] {
    const doc = this.ed.doc, out: string[] = [];
    for (let k = doc.bones.filter((b) => b.parent === bone); k.length === 1; k = doc.bones.filter((b) => b.parent === k[0].name)) {
      if (doc.physics?.some((p) => p.bone === k[0].name)) break;
      out.push(k[0].name);
    }
    return out;
  }

  private physics(name: string) {
    const ed = this.ed, doc = ed.doc;
    const c = doc.physics?.find((x) => x.name === name);
    if (!c) return;
    const f = (label: string, k: keyof typeof c, def: number, opts: any = {}) => numField(label, (c[k] as number) ?? def, (v) => ed.edit('물리', () => { (c as any)[k] = v; }), { step: 0.01, digits: 2, ...opts });
    const chain = chainPhysics(doc, name);
    const cur = presetOf(c);
    const presets: [string, string][] = [...(cur ? [] : [['', '직접 맞춤'] as [string, string]]), ...Object.entries(PHYSICS_PRESETS).map(([id, p]): [string, string] => [id, p.label])];
    const below = this.chainBelowFree(c.bone);
    this.body.append(this.section('물리 (흔들림)',
      h('div', { class: 'row' },
        button('흔들어 보기', () => ed.shake(), { title: '몸 전체를 좌우로 잠깐 흔들어 물리가 어떻게 움직이는지 봐요' }),
        chain.length > 1 ? button(`이어진 ${chain.length}개에 같은 값`, () => ed.edit('물리 값 맞추기', () => {
          for (const o of chain) if (o !== c) for (const k of [...PRESET_KEYS, 'limit', 'fps', 'mix'] as const) { if (c[k] === undefined) delete (o as any)[k]; else (o as any)[k] = c[k]; }
        }), { title: '같은 사슬(머리카락 한 가닥, 꼬리)에 걸린 물리에 이 값을 모두 넣어요' }) : null,
        below.length ? button(`아래 뼈 ${below.length}개에도 넣기`, () => {
          let made: string[] = [];
          ed.edit('물리 추가', () => { made = addPhysicsTo(doc, below, cur ?? guessPreset(c.bone)); for (const n of made) { const o = doc.physics!.find((x) => x.name === n)!; for (const k of [...PRESET_KEYS, 'limit', 'fps', 'mix'] as const) { if (c[k] === undefined) delete (o as any)[k]; else (o as any)[k] = c[k]; } } });
          toast(`아래로 이어진 뼈 ${made.length}개에 같은 물리를 넣었어요.`);
        }, { title: '이 뼈 아래로 한 줄로 이어진 뼈들에 같은 물리를 넣어요' }) : null),
      selectField('미리 맞춘 설정', cur ?? '', presets, (v) => { if (v) ed.edit('물리 설정', () => applyPreset(c, v)); }),
      selectField('뼈', c.bone, doc.bones.map((b) => [b.name, b.name]), (v) => ed.edit('물리 뼈', () => { c.bone = v; })),
      h('div', { class: 'pair' }, f('X 따라가기', 'x', 0), f('Y 따라가기', 'y', 0)),
      h('div', { class: 'pair' }, f('회전 따라가기', 'rotate', 0), f('늘어남', 'scaleX', 0)),
      h('div', { class: 'pair' }, f('관성', 'inertia', 1), f('세기', 'strength', 100, { step: 1, digits: 0 })),
      h('div', { class: 'pair' }, f('감쇠', 'damping', 1), f('질량', 'mass', 1)),
      h('div', { class: 'pair' }, f('바람', 'wind', 0, { step: 1 }), f('중력', 'gravity', 0, { step: 1 })),
      f('섞기', 'mix', 1, { min: 0, max: 1 }),
      this.skinCon('physics', name),
      h('div', { class: 'info' }, '편집기는 공식 4.2 런타임과 같은 계산으로 흔들어요. 애니메이션을 재생하거나 "흔들어 보기"를 누르면 보여요.')));
  }

  private sliderC(name: string) {
    const ed = this.ed, doc = ed.doc;
    const c = doc.slider?.find((x) => x.name === name);
    if (!c) return;
    const anim = ed.mode === 'animate';
    const rt = ed.sk.slider.find((x) => x.data.name === name);
    const anims: [string, string][] = Object.keys(doc.animations ?? {}).map((n) => [n, n]);
    if (!anims.some(([n]) => n === c.animation)) anims.unshift([c.animation, `${c.animation} (없음)`]);
    const dur = animationDuration(doc.animations?.[c.animation]);
    const key = (f: 'time' | 'mix', v: number) => ed.edit('슬라이더 키', () => {
      const a = ed.current!; const k = (((a.slider ??= {})[name] ??= {})[f] ??= []);
      setKey(k, f === 'mix' ? 'slidermix' : 'slidertime', ed.time, { value: v });
    });
    const set = (f: string, v: unknown, def?: unknown) => ed.edit('슬라이더', () => { if (v === def || v === undefined || v === false) delete (c as any)[f]; else (c as any)[f] = v; });
    const now = rt ? rt.currentTime() : c.time ?? 0;
    this.body.append(this.section('슬라이더 (4.3)',
      h('div', { class: 'info' }, '다른 애니메이션의 한 순간을 보여 줘요. 표정, 몸 돌리기, 주먹 쥐기처럼 값 하나로 여러 뼈를 한꺼번에 움직일 때 써요.'),
      anim ? null : selectField('틀 애니메이션', c.animation, anims, (v) => set('animation', v)),
      h('div', { class: 'info' }, `"${c.animation}" 길이 ${dur.toFixed(2)}초, 지금 ${now.toFixed(2)}초를 보여 줘요.`),
      c.bone ? null : numField(anim ? '시간 (키)' : '시간 (초)', anim ? rt?.time ?? 0 : c.time ?? 0, (v) => anim ? key('time', v) : set('time', v, 0), { step: 0.01, min: 0, digits: 2 }),
      numField(anim ? '섞기 (키)' : '섞기', anim ? rt?.mix ?? 1 : c.mix ?? 1, (v) => anim ? key('mix', v) : set('mix', v, 1), { step: 0.01, min: 0, max: 1, digits: 2 }),
      anim ? null : checkField('되풀이 (끝을 넘으면 처음부터)', !!c.loop, (v) => set('loop', v)),
      anim ? null : checkField('더하기 (지금 자세에 얹기)', !!c.additive, (v) => set('additive', v)),
      this.skinCon('slider', name),
      anim && !c.bone ? h('div', { class: 'info' }, '시간에 키를 넣으면, 이 애니메이션이 재생되는 동안 슬라이더 애니메이션이 그 시간대로 따라가요.') : null));
    if (anim) return;
    const PROPS: [string, string][] = [['rotate', '회전'], ['x', '위치 X'], ['y', '위치 Y'], ['scaleX', '크기 X'], ['scaleY', '크기 Y'], ['shearY', '기울기 Y']];
    const bones: [string, string][] = [['', '없음 (시간 값이나 키로)'], ...doc.bones.map((b): [string, string] => [b.name, b.name])];
    const fit = () => {
      const b = c.bone ? ed.sk.boneByName.get(c.bone) : null;
      if (!b) return;
      const v = boneProperty(ed.sk, b, c.property ?? 'rotate', !!c.local), d = v - (c.from ?? 0);
      if (Math.abs(d) < 1e-6) { toast('뼈를 시작 값에서 조금 움직인 다음 누르세요. 지금 값이 시작 값과 같아요.'); return; }
      set('scale', Math.round(((dur - (c.to ?? 0)) / d) * 1e6) / 1e6, 1);
      toast('지금 뼈 값에서 애니메이션 끝에 닿게 맞췄어요.');
    };
    this.body.append(this.section('뼈로 움직이기',
      selectField('뼈', c.bone ?? '', bones, (v) => ed.edit('슬라이더 뼈', () => {
        if (v) { c.bone = v; c.property ??= 'rotate'; c.local ??= true; if (c.scale === undefined) c.scale = Math.round((Math.max(dur, 1 / 30) / 90) * 1e6) / 1e6; delete c.time; }
        else for (const k of ['bone', 'property', 'from', 'to', 'scale', 'max', 'local']) delete (c as any)[k];
      })),
      c.bone ? selectField('뼈의 값', c.property ?? 'rotate', PROPS, (v) => set('property', v)) : null,
      c.bone ? checkField('부모 기준 값 (로컬)', !!c.local, (v) => set('local', v)) : null,
      c.bone ? h('div', { class: 'pair' },
        numField('시작 값', c.from ?? 0, (v) => set('from', v, 0)),
        numField('시작 초', c.to ?? 0, (v) => set('to', v, 0), { step: 0.01, digits: 2 })) : null,
      c.bone ? numField('값 1당 초', c.scale ?? 1, (v) => set('scale', v, 1), { step: 0.001, digits: 4 }) : null,
      c.bone ? button('지금 뼈 값을 애니메이션 끝으로', fit, { title: '뼈를 끝 자세까지 돌리거나 옮긴 다음 누르면, 그 값에서 애니메이션이 끝나게 맞춰요' }) : null,
      h('div', { class: 'info' }, c.bone
        ? '뼈 값이 시작 값이면 시작 초를 보여 주고, 값이 1 늘 때마다 "값 1당 초"만큼 앞으로 가요. 포즈 도구로 뼈를 움직여 보세요.'
        : '뼈를 고르면 그 뼈를 돌리거나 옮기는 것만으로 애니메이션을 앞뒤로 움직여요.')));
  }

  private transformC(name: string) {
    const ed = this.ed, doc = ed.doc;
    const c = doc.transform?.find((x) => x.name === name) as any;
    if (!c) return;
    const anim = ed.mode === 'animate';
    const rt = ed.sk.transform.find((x) => x.data.name === name);
    const MIX = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY'] as const;
    const key = (f: string, v: number) => ed.edit('변환 키', () => {
      const a = ed.current!; const k = ((a.transform ??= {})[name] ??= []);
      const cur: Record<string, unknown> = {};
      for (const m of MIX) cur[m] = rt ? (rt as any)[m] : (c[m] ?? 1);
      cur[f] = v;
      for (const m of MIX) if (cur[m] === 1) delete cur[m];
      setKey(k, 'transform', ed.time, cur);
    });
    const mix = (label: string, f: string, def: number) => numField(anim ? label + ' (키)' : label, anim ? (rt as any)?.[f] ?? def : c[f] ?? def,
      (v) => anim ? key(f, v) : ed.edit('변환', () => { c[f] = v; }), { step: 0.01, min: -2, max: 2, digits: 2 });
    const off = (label: string, f: string, def = 0) => numField(label, c[f] ?? def, (v) => ed.edit('변환', () => { if (v === def) delete c[f]; else c[f] = v; }));
    const bones: [string, string][] = doc.bones.map((b) => [b.name, b.name]);
    this.body.append(this.section('변환 제약',
      h('div', { class: 'info' }, `따라가는 뼈: ${c.bones.join(', ')}`),
      anim ? null : selectField('기준 뼈', c.target, bones, (v) => ed.edit('변환 기준', () => { c.target = v; })),
      h('div', { class: 'info' }, '1이면 기준 뼈를 그대로 따라가고, 0이면 안 따라가요.'),
      h('div', { class: 'pair' }, mix('회전', 'mixRotate', 1), mix('크기 X', 'mixScaleX', 1)),
      h('div', { class: 'pair' }, mix('위치 X', 'mixX', 1), mix('크기 Y', 'mixScaleY', 1)),
      h('div', { class: 'pair' }, mix('위치 Y', 'mixY', 1), mix('기울기', 'mixShearY', 1)),
      this.skinCon('transform', name)));
    if (anim) return;
    this.body.append(this.section('차이 (기준에서 얼마나 떨어져서)',
      h('div', { class: 'pair' }, off('X', 'x'), off('Y', 'y')),
      h('div', { class: 'pair' }, off('회전', 'rotation'), off('기울기 Y', 'shearY')),
      h('div', { class: 'pair' }, off('크기 X', 'scaleX'), off('크기 Y', 'scaleY')),
      c.map43 ? null : checkField('부모 기준으로 (로컬)', !!c.local, (v) => ed.edit('변환', () => { c.local = v || undefined; if (!v) delete c.local; })),
      c.map43 ? null : checkField('더하기 (상대)', !!c.relative, (v) => ed.edit('변환', () => { c.relative = v || undefined; if (!v) delete c.relative; })),
      h('div', { class: 'info' }, '눈동자가 머리를 따라가거나, 망토 뼈가 몸통 회전을 절반만 따라가게 할 때 써요.')));
    this.body.append(this.map43Section(c));
  }

  /** Spine 4.3 property mapping: one property of the target bone drives others, with offset, scale and a limit. */
  private map43Section(c: any) {
    const ed = this.ed;
    const opts: [string, string][] = PROPS43.map((p) => [p, PROP_LABEL43[p]]);
    if (!c.map43) return this.section('속성 연결 (스파인 4.3)',
      h('div', { class: 'info' }, '기준 뼈의 한 속성으로 다른 속성을 움직여요. 예: 바퀴가 옆으로 간 만큼 굴러가게, 손잡이를 돌린 만큼 문이 열리게.'),
      button('속성 연결 쓰기', () => ed.edit('속성 연결 쓰기', () => { enableMap43(c); })));
    const m = c.map43;
    const list = map43Rows(m);
    const flag = (label: string, f: 'localSource' | 'localTarget' | 'additive' | 'clamp') =>
      checkField(label, !!m[f], (v) => ed.edit('속성 연결', () => { if (v) m[f] = true; else delete m[f]; }));
    const rowEls = list.map((r, i) => {
      const set = (patch: any) => ed.edit('속성 연결', () => { if (!editMap43Row(m, i, patch)) toast('이미 같은 연결이 있어요.'); });
      return h('div', { class: 'm43-row' },
        h('div', { class: 'pair' },
          selectField('기준', r.from, opts, (v) => set({ from: v })),
          selectField('→', r.to, opts, (v) => set({ to: v }))),
        h('div', { class: 'pair' },
          numField('기준 빼기', r.fromOffset, (v) => set({ fromOffset: v })),
          numField('배율', r.scale, (v) => set({ scale: v }), { step: 0.01, digits: 3 })),
        h('div', { class: 'pair' },
          numField('더하기', r.offset, (v) => set({ offset: v })),
          m.clamp ? numField('최대', r.max, (v) => set({ max: v })) : null),
        button('이 연결 빼기', () => ed.edit('속성 연결 빼기', () => { removeMap43Row(m, i); }), { class: 'm43-del' }));
    });
    return this.section('속성 연결 (스파인 4.3)',
      h('div', { class: 'info' }, '바꿀 속성 = 더하기 + (기준 값 − 기준 빼기) × 배율. 섞기 값은 위의 같은 속성 칸을 써요.'),
      ...rowEls,
      h('div', { class: 'pair' },
        button('연결 더하기', () => ed.edit('속성 연결 더하기', () => { if (addMap43Row(m) < 0) toast('더 이을 수 있는 조합이 없어요.'); })),
        button('4.2 방식으로', () => ed.edit('속성 연결 끄기', () => { disableMap43(c); }), { title: '4.2처럼 각 속성이 같은 속성만 따라가게 돌아가요' })),
      flag('기준 뼈를 부모 기준 값으로 읽기', 'localSource'),
      flag('따라가는 뼈를 부모 기준으로 바꾸기', 'localTarget'),
      flag('더하기 (상대)', 'additive'),
      flag('더하기와 최대 사이로 묶기', 'clamp'),
      h('div', { class: 'info' }, '4.3으로 내보내면 그대로 들어가고, 더 낮은 버전으로 내보내면 움직임을 키로 구워 넣어요.'));
  }

  private pathC(name: string) {
    const ed = this.ed, doc = ed.doc;
    const c = doc.path?.find((x) => x.name === name) as any;
    if (!c) return;
    const anim = ed.mode === 'animate';
    const rt = ed.sk.path.find((x) => x.data.name === name);
    const keyMix = (f: string, v: number) => ed.edit('경로 키', () => {
      const a = ed.current!; const k = (((a.path ??= {})[name] ??= {}).mix ??= []);
      const cur: Record<string, unknown> = { mixRotate: rt?.mixRotate ?? 1, mixX: rt?.mixX ?? 1, mixY: rt?.mixY ?? 1, [f]: v };
      for (const m of ['mixRotate', 'mixX', 'mixY']) if (cur[m] === 1) delete cur[m];
      setKey(k, 'pathmix', ed.time, cur);
    });
    const keyVal = (tl: 'position' | 'spacing', v: number) => ed.edit('경로 키', () => {
      const a = ed.current!; const k = (((a.path ??= {})[name] ??= {})[tl] ??= []);
      setKey(k, tl, ed.time, { value: v || undefined });
    });
    const percent = (c.positionMode ?? 'percent') === 'percent';
    const val = (label: string, f: 'position' | 'spacing') => numField(anim ? label + ' (키)' : label, anim ? (rt as any)?.[f] ?? 0 : c[f] ?? 0,
      (v) => anim ? keyVal(f, v) : ed.edit('경로', () => { if (v) c[f] = v; else delete c[f]; }), f === 'position' && percent ? { step: 0.01, digits: 3 } : {});
    const mix = (label: string, f: string) => numField(anim ? label + ' (키)' : label, anim ? (rt as any)?.[f] ?? 1 : c[f] ?? 1,
      (v) => anim ? keyMix(f, v) : ed.edit('경로', () => { c[f] = v; }), { step: 0.01, min: 0, max: 1, digits: 2 });
    const paths: [string, string][] = pathSlots(doc).map((n) => [n, n]);
    this.body.append(this.section('경로 제약',
      h('div', { class: 'info' }, `따라가는 뼈: ${c.bones.join(', ')}`),
      anim ? null : selectField('경로 슬롯', c.target, paths, (v) => ed.edit('경로 대상', () => { c.target = v; })),
      this.skinCon('path', name),
      h('div', { class: 'pair' }, val('위치', 'position'), val('간격', 'spacing')),
      h('div', { class: 'info' }, percent ? '위치 0은 시작, 1은 끝이에요. 위치에 키를 넣으면 뼈들이 곡선을 타고 움직여요.' : '위치는 길이 단위예요.'),
      h('div', { class: 'pair' }, mix('회전 섞기', 'mixRotate'), mix('X 섞기', 'mixX')),
      mix('Y 섞기', 'mixY')));
    if (anim) return;
    this.body.append(this.section('방식',
      selectField('위치 단위', c.positionMode ?? 'percent', [['percent', '비율 (0~1)'], ['fixed', '길이']], (v) => ed.edit('경로', () => { c.positionMode = v; })),
      selectField('간격 단위', c.spacingMode ?? 'length', [['length', '길이'], ['fixed', '고정 길이'], ['percent', '비율'], ['proportional', '뼈 길이에 비례']], (v) => ed.edit('경로', () => { c.spacingMode = v; })),
      selectField('회전', c.rotateMode ?? 'tangent', [['tangent', '곡선 방향'], ['chain', '사슬'], ['chainScale', '사슬 + 늘이기']], (v) => ed.edit('경로', () => { c.rotateMode = v; })),
      numField('회전 더하기', c.rotation ?? 0, (v) => ed.edit('경로', () => { if (v) c.rotation = v; else delete c.rotation; })),
      h('div', { class: 'info' }, '꼬리, 촉수, 채찍, 사슬, 날아가는 화살 궤적에 써요. 경로 점은 M 도구로 고쳐요.')));
  }

  /** A strip of image thumbnails; click one to use it. */
  imagePicker(onPick: (name: string) => void) {
    const ed = this.ed;
    if (!ed.images.size) return h('div', { class: 'info' }, '이미지가 없어요. 이미지 패널에서 PNG나 PSD를 넣으세요.');
    const strip = h('div', { class: 'thumbs' });
    for (const [n, e] of ed.images) {
      const c = h('canvas', { width: 48, height: 48, title: n }) as HTMLCanvasElement;
      const s = Math.min(48 / e.w, 48 / e.h, 1);
      c.getContext('2d')!.drawImage(e.canvas, (48 - e.w * s) / 2, (48 - e.h * s) / 2, e.w * s, e.h * s);
      strip.append(h('div', { class: 'thumb', onclick: () => onPick(n) }, c, h('span', {}, n.split('/').pop()!)));
    }
    return strip;
  }
}

const fmtTime = (ed: Editor) => `${Math.round(ed.time * ed.fps)}프레임`;

function renameSkin(doc: SpineDoc, from: string, to: string) {
  const s = findSkin(doc, from); if (!s) return;
  s.name = to;
  for (const a of Object.values(doc.animations ?? {})) if (a.attachments?.[from]) { a.attachments[to] = a.attachments[from]; delete a.attachments[from]; }
}

function dropDeforms(doc: SpineDoc, skin: string, slot: string, key: string) {
  for (const a of Object.values(doc.animations ?? {})) delete a.attachments?.[skin]?.[slot]?.[key];
}

async function ask(title: string, value: string): Promise<string | null> {
  const inp = h('input', { type: 'text', value }) as HTMLInputElement;
  // Enter confirms and Esc cancels, like any name box; the default name starts selected so typing replaces it.
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const box = inp.closest('.modal');
    if (e.key === 'Enter') { e.preventDefault(); (box?.querySelector('.modal-actions button.primary') as HTMLElement | null)?.click(); }
    else if (e.key === 'Escape') { e.preventDefault(); (box?.querySelectorAll('.modal-actions button')[1] as HTMLElement | null)?.click(); }
  });
  setTimeout(() => inp.select());
  let out: string | null = null;
  await dialog(title, h('div', {}, inp), [['확인', () => { out = inp.value.trim() || null; }], ['취소', () => {}]]);
  return out;
}
export { ask, slotTaken };

/** Which skins fill this placeholder and which leave it empty, once the document has skins of its own. */
function skinCoverage(doc: SpineDoc, slot: string, key: string) {
  if (!(doc.skins ?? []).some((k) => k.name !== 'default')) return null;
  const { filled, empty } = placeholderSkins(doc, slot, key);
  if (filled.length === 1 && filled[0] === 'default') return null;
  return h('div', { class: 'info skincov' }, `이 자리를 채운 스킨: ${filled.join(', ') || '없음'}`,
    empty.length ? h('span', { class: 'warn-text' }, ` · 비어 있는 스킨: ${empty.join(', ')}`) : null);
}
