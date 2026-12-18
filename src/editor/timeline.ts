// Timeline: animation list, playback, dopesheet (select / move / delete keys) and the curve editor.

import { mirrorClipboard } from '../model/mirrorpaste';
import { josa } from '../model/korean';
import { GraphView } from './graph';
import { uniqueName, type Key } from '../model/doc';
import { cleanUpAnimation, curveAt, deleteKeys, EPS, moveKeys, PRESETS, reverseKeys, scaleKeys, setCurve, staggerKeys, timelines, type Norm, type TimelineRef } from '../model/keys';
import type { Editor } from './state';
import { button, checkField, clear, colorField, dialog, h, nameOptions, numField, toast } from './ui';
import { ask } from './props';
import { soundPeaks } from './audio';
import { onset, peakBetween } from '../model/waveform';
import { deleteAnimation, renameAnimation } from '../model/ops';
import { inFolder, splitFolder } from '../model/folders';
import { parseCurves, removeCurve, saveCurve, type SavedCurve } from '../model/curvelib';
import { shiftTime } from '../model/timeshift';
import { loopGaps, sealLoop } from '../model/loopseal';
import { keyTimesFor, stepKey } from '../model/keynav';
import { makeRange, type PlayRange } from '../model/playrange';
import { filterOn, filterTimelines, KEY_KINDS, type KeyKind } from '../model/keyfilter';

const NAMES: Record<string, string> = {
  rotate: '회전', translate: '이동', translatex: '이동 X', translatey: '이동 Y', scale: '크기', scalex: '크기 X', scaley: '크기 Y', shear: '기울기', shearx: '기울기 X', sheary: '기울기 Y',
  attachment: '이미지', rgba: '색', rgb: '색', alpha: '투명도', rgba2: '색(두 색)', rgb2: '색(두 색)', ik: 'IK', transform: '변환 섞기', position: '위치', spacing: '간격', pathmix: '섞기', deform: '변형', drawOrder: '그리는 순서', events: '이벤트', inherit: '물려받기', sequence: '시퀀스', slidertime: '슬라이더 시간', slidermix: '슬라이더 섞기',
};
const ROW = 20, LABEL = 190, RULER = 22;

export const pathOf = (t: TimelineRef) => [t.group, t.owner, t.name, t.skin ?? '', t.att ?? ''].join('|');

export class TimelinePanel {
  el = h('div', { class: 'timeline' });
  private bar = h('div', { class: 'tl-bar' });
  private wrap = h('div', { class: 'tl-wrap' });
  private labels = h('div', { class: 'tl-labels' });
  private canvas = h('canvas', { class: 'tl-canvas' }) as HTMLCanvasElement;
  private curveBox = h('div', { class: 'tl-curve' });
  private rows: { label: string; path?: string; owner?: string; ref?: TimelineRef; head?: boolean }[] = [];
  private zoom = 8; // pixels per frame
  private scroll = 0; // frames
  private drag: null | { kind: 'scrub' | 'move' | 'box' | 'scaleL' | 'scaleR' | 'range' | 'rangeA' | 'rangeB'; x0: number; y0: number; frames0: number; moved: boolean; x1?: number; y1?: number } = null;
  private collapsed = new Set<string>();
  private area: HTMLElement;
  graph: GraphView;
  showGraph = false;

  constructor(private ed: Editor) {
    this.area = h('div', { class: 'tl-area' }, this.labels, h('div', { class: 'tl-canvas-wrap' }, this.canvas));
    this.graph = new GraphView(ed);
    this.graph.el.style.display = 'none';
    this.wrap.append(this.area, this.graph.el, this.curveBox);
    this.el.append(this.bar, this.wrap);
    ed.on((why) => {
      if (why === 'time' || why === 'pose') { this.draw(); if (this.showGraph) this.graph.draw(); return; }
      this.renderBar(); this.buildRows(); this.draw(); this.renderCurve();
      if (this.showGraph) this.graph.refresh();
    });
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement!);
    this.bindCanvas();
    this.labels.addEventListener('scroll', () => { this.canvas.parentElement!.scrollTop = this.labels.scrollTop; this.draw(); });
    this.renderBar(); this.buildRows(); this.renderCurve();
  }

  // ---------- top bar ----------
  private renderBar() {
    const ed = this.ed, doc = ed.doc;
    clear(this.bar);
    const anims = Object.keys(doc.animations ?? {});
    const sel = h('select', { title: '애니메이션' }, ...nameOptions(anims, ed.anim)) as HTMLSelectElement;
    sel.addEventListener('change', () => { ed.anim = sel.value; ed.time = 0; ed.selKeys.clear(); ed.sk.resetPhysics(); ed.pose(); ed.emit('anim'); });
    const frame = Math.round(ed.time * ed.fps), total = Math.round(ed.duration * ed.fps);
    const loopGapCount = loopGaps(ed.current, ed.duration).length;
    this.bar.append(
      h('span', { class: 'tl-title' }, '애니메이션'),
      anims.length ? sel : h('span', { class: 'muted' }, '(없음)'),
      button('+', () => this.newAnim(), { title: '새 애니메이션' }),
      button('복제', () => this.dupAnim(), { disabled: !ed.anim }),
      button('이름', () => this.renameAnim(), { disabled: !ed.anim }),
      button('폴더', () => this.folderAnim(), { disabled: !ed.anim, title: '이 애니메이션을 폴더에 넣어요 (스파인처럼 이름이 "폴더/이름"이 돼요). 비우면 맨 위로 나와요.' }),
      button('삭제', () => this.deleteAnim(), { disabled: !ed.anim }),
      h('span', { class: 'sep' }),
      button('⏮', () => ed.setTime(0), { title: '처음으로 (Home)' }),
      button('◆◀', () => this.jumpKey(-1), { disabled: !ed.current, title: '이전 키로 (Shift+,). 뼈나 슬롯을 골랐으면 그 키만, 아니면 보이는 모든 키' }),
      button('◀', () => ed.setTime(Math.max(0, ed.time - 1 / ed.fps)), { title: '이전 프레임 (,)' }),
      button(ed.playing ? '⏸' : '▶', () => this.togglePlay(), { title: '재생 (Space)', class: 'play' }),
      button('▶|', () => ed.setTime(ed.time + 1 / ed.fps), { title: '다음 프레임 (.)' }),
      button('▶◆', () => this.jumpKey(1), { disabled: !ed.current, title: '다음 키로 (Shift+.). 뼈나 슬롯을 골랐으면 그 키만, 아니면 보이는 모든 키' }),
      h('span', { class: 'tl-frame' }, `${frame} / ${total}`),
      button(ed.loop ? '반복 켬' : '반복 끔', () => { ed.loop = !ed.loop; ed.emit('ui'); }),
      this.rangeButton(),
      selectSpeed(ed),
      button(ed.onion ? '잔상 켬' : '잔상 끔', () => { ed.onion = !ed.onion; ed.emit('ui'); }, { title: '앞뒤 프레임을 흐리게 겹쳐 보여요' }),
      button('⚙', () => this.ghostDialog(), { title: '잔상 설정: 앞뒤 개수, 간격, 키에서만, 색' }),
      button(ed.stepped ? '계단 켬' : '계단', () => { ed.stepped = !ed.stepped; ed.pose(); ed.emit('ui'); }, { class: ed.stepped ? 'on' : '', title: '사이 동작 없이 키 포즈만 보여요 (포즈 잡기 단계에서 타이밍 볼 때)' }),
      button(ed.interpolated ? '보간' : '프레임', () => { ed.interpolated = !ed.interpolated; ed.pose(); ed.emit('ui'); }, { title: '끄면 재생이 프레임 단위로 딱딱 끊겨요 (게임 프레임 확인)' }),
      h('span', { class: 'sep' }),
      button('키 삭제', () => this.deleteSelected(), { disabled: !ed.selKeys.size, title: 'Delete' }),
      button('키 복사', () => this.copyKeys(), { disabled: !ed.selKeys.size, title: 'Ctrl+C' }),
      button('붙여넣기', () => this.pasteKeys(), { disabled: !clipboard.length, title: 'Ctrl+V (지금 시간에)' }),
      button('반대쪽에', () => this.pasteKeys(true), { disabled: !clipboard.length, title: 'Ctrl+Shift+V: 앞다리 키는 뒷다리에, 왼팔 키는 오른팔에 붙여요. 걷기 반 박자 뒤 자세를 만들 때 써요.' }),
      button('간격', () => this.askScale(), { disabled: ed.selKeys.size < 2, title: '고른 키들 사이 시간을 늘리거나 줄여요 (맨 앞 키는 그대로)' }),
      button('시간차', () => this.askStagger(), { disabled: ed.selKeys.size < 2, title: '고른 키를 뼈마다 조금씩 늦춰요. 꼬리, 머리카락, 망토가 뿌리부터 끝까지 따라오게 할 때 써요' }),
      button('뒤집기', () => this.reverseSelected(), { disabled: ed.selKeys.size < 2, title: '고른 키들을 거꾸로 재생되게 뒤집어요' }),
      button(filterOn(ed.keyFilter) ? '거르기 ✓' : '거르기', () => this.filterDialog(), { class: filterOn(ed.keyFilter) ? 'on' : '', title: '스파인 도프시트 거르기처럼: 고른 뼈·슬롯·제약의 키만 보거나, 회전·이동·색 같은 종류만 골라 봐요. 숨긴 키는 지우기·복사에도 안 들어가요' }),
      button('시간…', () => this.timeDialog(), { disabled: !ed.current, title: '지금 프레임 뒤에 빈 프레임을 넣거나 빼요. 뒤의 키와 이벤트가 모두 함께 밀리거나 당겨져요 (모든 뼈·슬롯·제약)' }),
      button(loopGapCount ? `반복 맞추기 ${loopGapCount}` : '반복 맞추기', () => this.sealLoop(), { disabled: !ed.current, class: loopGapCount && ed.loop ? 'warn' : '', title: loopGapCount ? `끝이 처음과 다른 줄이 ${loopGapCount}개 있어요. 누르면 끝 프레임을 첫 프레임과 같게 맞춰서, 반복할 때 튀지 않아요` : '모든 줄의 끝이 처음과 같아요. 반복해도 튀지 않아요' }),
      button('정리', () => this.cleanUp(), { disabled: !ed.current, title: '아무것도 바꾸지 않는 키를 지워요 (앞뒤와 같은 키, 셋업 그대로인 줄)' }),
      h('span', { class: 'sep' }),
      button(this.showGraph ? '그래프 ✓' : '그래프', () => this.toggleGraph(), { title: '키 값을 시간에 따른 곡선으로 보고 직접 끌어 고쳐요 (G)', class: this.showGraph ? 'on' : '' }),
      button(ed.autoKey ? '자동 키 켬' : '자동 키 끔', () => { ed.autoKey = !ed.autoKey; if (ed.autoKey) ed.unkeyed.clear(); ed.pose(); ed.emit('ui'); },
        { title: '켜면 뼈를 움직이는 즉시 키가 들어가요. 끄면 K를 누를 때만 들어가요.', class: ed.autoKey ? '' : 'warn' }),
      h('span', { class: 'tl-unkeyed' }),
      h('span', { class: 'grow' }),
      button('－', () => { this.zoom = Math.max(1, this.zoom / 1.5); this.draw(); }, { title: '타임라인 줄이기' }),
      button('＋', () => { this.zoom = Math.min(60, this.zoom * 1.5); this.draw(); }, { title: '타임라인 늘리기' }));
  }

  private async ghostDialog() {
    const ed = this.ed, o = ed.ghost;
    const body = h('div', { class: 'form' },
      numField('앞 잔상 수', o.before, (v) => { o.before = Math.round(v); }, { min: 0, max: 10 }),
      numField('뒤 잔상 수', o.after, (v) => { o.after = Math.round(v); }, { min: 0, max: 10 }),
      numField('간격 (프레임)', o.step, (v) => { o.step = Math.round(v); }, { min: 1, max: 30 }),
      checkField('키가 있는 곳에만', o.keysOnly, (v) => { o.keysOnly = v; }),
      checkField('고른 뼈의 키만 (키에만 켰을 때)', o.selectedOnly, (v) => { o.selectedOnly = v; }),
      numField('진하기', o.opacity, (v) => { o.opacity = v; }, { min: 0.05, max: 1, step: 0.05 }),
      colorField('앞 색', o.beforeColor + 'ff', (v) => { o.beforeColor = v.slice(0, 6); }),
      colorField('뒤 색', o.afterColor + 'ff', (v) => { o.afterColor = v.slice(0, 6); }));
    ed.onion = true;
    await dialog('잔상 설정', body, [['닫기', () => { ed.emit('ui'); }]]);
  }

  private async cleanUp() {
    const ed = this.ed, anim = ed.anim!;
    let keep = this.keepSetupOnCleanUp(anim), go = false;
    await dialog('키 정리', h('div', { class: 'form' },
      h('div', { class: 'info' }, '앞뒤 키와 값이 같은 키, 셋업 포즈 그대로인 줄을 지워요. 움직임은 바뀌지 않아요.'),
      checkField('셋업과 같은 키도 남기기 (다른 동작 위에 겹쳐 트는 애니메이션)', keep, (v) => { keep = v; })),
      [['정리', () => { go = true; }], ['취소', () => {}]]);
    if (!go) return;
    let n = 0;
    ed.edit('키 정리', () => {
      n = cleanUpAnimation(ed.doc.animations![anim], {
        slotColor: (s) => ed.doc.slots?.find((x) => x.name === s)?.color,
        slotAttachment: (s) => ed.doc.slots?.find((x) => x.name === s)?.attachment ?? null,
      }, keep);
    });
    ed.selKeys.clear();
    toast(n ? `필요 없는 키 ${n}개를 지웠어요. 움직임은 그대로예요.` : '지울 키가 없어요.');
  }

  /** An animation meant to be layered (played on a higher track) keeps its setup-pose keys: they override what's below. */
  private keepSetupOnCleanUp(anim: string) { return /^(layer|add|overlay|face|blink|aim)|[-_](layer|add)$/i.test(anim); }

  toggleGraph() {
    this.showGraph = !this.showGraph;
    this.area.style.display = this.showGraph ? 'none' : '';
    this.graph.el.style.display = this.showGraph ? '' : 'none';
    if (this.showGraph) this.graph.refresh(); else this.draw();
    this.renderBar();
  }

  /** Play range button: shows the range and clears it, or makes one from the picked keys. */
  private rangeButton() {
    const ed = this.ed, r = ed.range, fps = ed.fps;
    if (r) return button(`구간 ${Math.round(r.a * fps)}–${Math.round(r.b * fps)} ✕`, () => this.setRange(null), { class: 'on', title: '재생 구간을 지워요. 눈금자에서 Shift+끌기로 다시 정하고, 구간 양 끝은 눈금자에서 끌어 옮겨요.' });
    return button('구간', () => {
      const span = this.selSpan();
      if (span && span.hi > span.lo) this.setRange(makeRange(ed.anim!, span.lo, span.hi, fps));
      else toast('눈금자에서 Shift를 누른 채 끌면 그 구간만 되풀이해 재생해요. 키를 여러 개 고르고 누르면 그 키들 사이가 구간이 돼요.', 5000);
    }, { disabled: !ed.current, title: '재생 구간: 이 구간만 되풀이해 재생해요 (스파인의 반복 구간). 눈금자에서 Shift+끌기로도 정해요.' });
  }

  private setRange(r: PlayRange | null) {
    const ed = this.ed;
    ed.playRange = r;
    if (r && ed.playing && (ed.time < r.a || ed.time > r.b)) ed.time = r.a;
    ed.emit('ui'); this.draw();
  }

  /** Previous or next key: of the picked bones, slot or constraint when they have keys, else of every shown key. */
  jumpKey(dir: 1 | -1) {
    const ed = this.ed;
    if (!ed.current) return;
    const s = ed.sel as any, bones = new Set<string>(ed.multi), slots = new Set<string>(), constraints = new Set<string>();
    if (s?.kind === 'bone') bones.add(s.name);
    else if (s?.kind === 'slot') slots.add(s.name);
    else if (s?.kind === 'attachment') slots.add(s.slot);
    else if (s?.name) constraints.add(s.name);
    const any = bones.size + slots.size + constraints.size > 0;
    const { times, picked } = keyTimesFor(this.shown(), any ? { bones, slots, constraints } : null);
    const t = stepKey(times, ed.time, dir);
    if (t === null) { toast(dir > 0 ? (picked ? '고른 것의 마지막 키예요.' : '마지막 키예요.') : (picked ? '고른 것의 첫 키예요.' : '첫 키예요.')); return; }
    ed.playing = false;
    ed.setTime(t);
    const f = t * ed.fps, w = this.canvas.parentElement!.clientWidth;
    const x = (f - this.scroll) * this.zoom + 8;
    if (x < 8 || x > w - 20) { this.scroll = Math.max(0, f - (w / 2) / this.zoom); this.draw(); }
    ed.emit('ui');
  }

  togglePlay() {
    const ed = this.ed;
    if (ed.mode !== 'animate') ed.setMode('animate');
    if (!ed.current) return;
    const r = ed.range;
    if (!ed.playing && r && (ed.time < r.a - 1e-6 || ed.time >= r.b - 1e-6)) ed.time = r.a;
    else if (!ed.playing && ed.duration > 0 && ed.time >= ed.duration - 1e-6) ed.time = 0;
    ed.playing = !ed.playing;
    if (!ed.playing) ed.setTime(ed.time);
    ed.sk.resetPhysics();
    ed.emit('ui');
  }

  private async newAnim() {
    const ed = this.ed;
    const n = await ask('새 애니메이션 이름', uniqueName('animation', (x) => !!ed.doc.animations?.[x]));
    if (!n) return;
    if (ed.doc.animations?.[n]) { toast('같은 이름이 있어요.'); return; }
    ed.edit('애니메이션 추가', () => { (ed.doc.animations ??= {})[n] = {}; });
    ed.anim = n; ed.time = 0; ed.setMode('animate'); ed.emit('anim');
  }
  private async dupAnim() {
    const ed = this.ed, a = ed.anim!;
    const n = uniqueName(a + '-복사', (x) => !!ed.doc.animations?.[x]);
    ed.edit('애니메이션 복제', () => { ed.doc.animations![n] = structuredClone(ed.doc.animations![a]); });
    ed.anim = n; ed.emit('anim');
  }
  private async renameAnim() {
    const ed = this.ed, a = ed.anim!;
    const n = await ask('애니메이션 이름 바꾸기', a);
    if (!n || n === a || ed.doc.animations?.[n]) return;
    ed.edit('애니메이션 이름', () => { renameAnimation(ed.doc, a, n); });
    ed.anim = n; ed.emit('anim');
  }
  private async folderAnim() {
    const ed = this.ed, a = ed.anim!;
    const f = await ask('폴더 (비우면 맨 위로, 폴더 안 폴더는 combat/melee처럼)', splitFolder(a).folder);
    if (f === null || f === undefined) return;
    const n = inFolder(a, f);
    if (n === a) return;
    if (ed.doc.animations?.[n]) { toast(`"${n}" 애니메이션이 이미 있어요.`); return; }
    ed.edit('애니메이션 폴더', () => { renameAnimation(ed.doc, a, n); });
    ed.anim = n; ed.emit('anim');
  }
  private async deleteAnim() {
    const ed = this.ed, a = ed.anim!;
    const users = (ed.doc.slider ?? []).filter((c) => c.animation === a).map((c) => c.name);
    const also = users.length ? ` 이 애니메이션을 트는 슬라이더 ${users.join(', ')}도 같이 지워져요.` : '';
    await dialog('애니메이션 삭제', h('div', {}, `"${a}"${josa(a, '을', '를')} 지울까요?${also} Ctrl+Z로 되돌릴 수 있어요.`), [['삭제', () => {
      ed.edit('애니메이션 삭제', () => { deleteAnimation(ed.doc, a); });
      ed.anim = Object.keys(ed.doc.animations ?? {})[0] ?? null; ed.emit('anim');
    }], ['취소', () => {}]]);
  }

  // ---------- rows ----------
  private buildRows() {
    const ed = this.ed, anim = ed.current;
    this.rows = [];
    clear(this.labels);
    if (!anim) { this.labels.append(h('div', { class: 'muted pad' }, '애니메이션 모드(Tab)에서 키를 넣으면 여기 보여요.')); return; }
    this.rows.push({ label: '전체', head: true });
    const tls = this.shown();
    const byOwner = new Map<string, TimelineRef[]>();
    for (const t of tls) {
      const o = t.group === 'deform' ? `${t.owner} › ${t.att}` : t.group === 'drawOrder' || t.group === 'events' ? '' : t.owner;
      const key = t.group + ':' + o;
      (byOwner.get(key) ?? byOwner.set(key, []).get(key)!).push(t);
    }
    const icon: Record<string, string> = { bones: '🦴', slots: '▭', ik: '⤳', transform: '⇄', path: '∿', physics: '〰', slider: '⊶', deform: '◈', drawOrder: '☰', events: '⚑' };
    // Selected thing first.
    const sl = ed.sel as any;
    const selOwner: string = !sl ? '' : sl.kind === 'attachment' ? sl.slot : sl.name ?? '';
    const keys = [...byOwner.keys()].sort((a, b) => (b.endsWith(':' + selOwner) ? 1 : 0) - (a.endsWith(':' + selOwner) ? 1 : 0));
    for (const key of keys) {
      const list = byOwner.get(key)!;
      const [group, owner] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      if (owner) this.rows.push({ label: `${icon[group]} ${owner}`, head: true, owner: key });
      if (owner && this.collapsed.has(key)) continue;
      for (const t of list) this.rows.push({ label: (owner ? '   ' : `${icon[group]} `) + (NAMES[t.name] ?? t.name), path: pathOf(t), ref: t });
    }
    for (const r of this.rows) {
      const el = h('div', { class: 'tl-label' + (r.head ? ' head' : '') }, r.label);
      if (r.owner) el.addEventListener('click', () => {
        this.collapsed.has(r.owner!) ? this.collapsed.delete(r.owner!) : this.collapsed.add(r.owner!);
        this.buildRows(); this.draw();
      });
      this.labels.append(el);
    }
    if (filterOn(ed.keyFilter) && !tls.length && timelines(anim).length) this.labels.append(h('div', { class: 'muted pad' }, ed.keyFilter.selectedOnly ? '고른 것에 키가 없어요. 뼈나 슬롯을 고르거나 거르기를 바꿔 보세요.' : '거르기에 맞는 키가 없어요.'));
  }

  /** The current animation's timelines that the dopesheet filter lets through. */
  shown(): TimelineRef[] {
    const ed = this.ed, a = ed.current;
    if (!a) return [];
    const all = timelines(a), f = ed.keyFilter;
    if (!filterOn(f)) return all;
    const s = ed.sel as any, bones = new Set<string>(ed.multi), slots = new Set<string>(), constraints = new Set<string>();
    if (s?.kind === 'bone') bones.add(s.name);
    else if (s?.kind === 'slot') slots.add(s.name);
    else if (s?.kind === 'attachment') slots.add(s.slot);
    else if (s?.name) constraints.add(s.name);
    const slotBone = new Map((ed.doc.slots ?? []).map((sl) => [sl.name, sl.bone] as [string, string]));
    return filterTimelines(all, f, { bones, slots, constraints, slotBone });
  }

  private async filterDialog() {
    const ed = this.ed, f = { selectedOnly: ed.keyFilter.selectedOnly, hidden: new Set<KeyKind>(ed.keyFilter.hidden) };
    const body = h('div', { class: 'form' },
      checkField('고른 것만 보기 (뼈를 고르면 그 뼈의 슬롯 키도)', f.selectedOnly, (v) => { f.selectedOnly = v; }),
      h('div', { class: 'muted' }, '보여 줄 키'),
      ...KEY_KINDS.map(([k, label]) => checkField(label, !f.hidden.has(k), (v) => { v ? f.hidden.delete(k) : f.hidden.add(k); })));
    let pick: 'apply' | 'all' | null = null;
    await dialog('키 거르기', body, [['적용', () => { pick = 'apply'; }], ['모두 보기', () => { pick = 'all'; }], ['취소', () => {}]]);
    if (!pick) return;
    ed.keyFilter = pick === 'all' ? { selectedOnly: false, hidden: [] } : { selectedOnly: f.selectedOnly, hidden: [...f.hidden] };
    // Keys that the filter now hides stay out of the pick, so Delete or Copy never touches what isn't on screen.
    const seen = new Set(this.shown().map((t) => pathOf(t)));
    for (const k of [...ed.selKeys]) if (!seen.has(k.slice(0, k.lastIndexOf('@')))) ed.selKeys.delete(k);
    ed.emit('ui');
  }

  private refByPath(path: string) { const a = this.ed.current; return a ? timelines(a).find((t) => pathOf(t) === path) : undefined; }

  // ---------- drawing ----------
  draw() {
    const c = this.canvas, wrap = c.parentElement!;
    const w = wrap.clientWidth, hgt = Math.max(wrap.clientHeight, RULER + this.rows.length * ROW + 4);
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); c.style.width = w + 'px'; c.style.height = hgt + 'px'; }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const ed = this.ed, fps = ed.fps, z = this.zoom;
    const fx = (frame: number) => (frame - this.scroll) * z + 8;
    const dur = Math.round(ed.duration * fps);
    // Ruler.
    g.fillStyle = '#20232b'; g.fillRect(0, 0, w, RULER);
    const step = z >= 12 ? 1 : z >= 6 ? 2 : z >= 3 ? 5 : z >= 1.5 ? 10 : 30;
    g.font = '10px sans-serif'; g.textBaseline = 'middle';
    for (let f = Math.max(0, Math.floor(this.scroll / step) * step); fx(f) < w; f += step) {
      const x = fx(f);
      const major = f % (step * 5) === 0;
      g.fillStyle = major ? '#8a90a0' : '#4a4f5c';
      g.fillRect(Math.round(x), major ? 6 : 14, 1, RULER - (major ? 6 : 14));
      if (major) { g.fillStyle = '#b8bdc9'; g.fillText(String(f), x + 3, 9); }
      g.fillStyle = 'rgba(255,255,255,0.03)'; g.fillRect(Math.round(x), RULER, 1, hgt);
    }
    // Play range: a band on the ruler with handles, and the rest of the rows dimmed.
    const pr = ed.range;
    if (pr) {
      const xa = fx(pr.a * fps), xb = fx(pr.b * fps);
      g.fillStyle = 'rgba(95,179,255,0.28)'; g.fillRect(xa, 0, xb - xa, RULER);
      g.fillStyle = '#5fb3ff'; g.fillRect(xa - 1, 0, 3, RULER); g.fillRect(xb - 1, 0, 3, RULER);
    }
    // End of animation.
    if (dur > 0) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(fx(dur), RULER, w, hgt); }
    // Rows.
    this.rows.forEach((r, i) => {
      const y = RULER + i * ROW;
      g.fillStyle = r.head ? '#272a33' : i % 2 ? '#1d1f26' : '#1a1c22';
      g.fillRect(0, y, w, ROW - 1);
      if (r.ref?.group === 'events') this.drawWaves(g, r.ref.keys, y, w, fx);
      const keyTimes = r.ref ? r.ref.keys.map((k) => ({ t: k.time ?? 0, k })) : this.headTimes(r);
      for (const { t, k } of keyTimes) {
        const x = fx(t * fps), cy = y + ROW / 2;
        if (x < -6 || x > w + 6) continue;
        const sel = r.path ? ed.selKeys.has(r.path + '@' + round4(t)) : false;
        g.fillStyle = sel ? '#ffd24a' : r.head ? '#8d93a3' : colorFor(r.ref!.name, k);
        g.beginPath(); g.moveTo(x, cy - 5); g.lineTo(x + 5, cy); g.lineTo(x, cy + 5); g.lineTo(x - 5, cy); g.closePath(); g.fill();
        if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke(); }
        // Curve hint: a short line to the next key for eased spans.
        if (k && k.curve === 'stepped') { g.fillStyle = '#888'; g.fillRect(x + 6, cy - 1, 6, 2); }
      }
    });
    // Box select.
    if (this.drag?.kind === 'box' && this.drag.x1 !== undefined) {
      const d = this.drag;
      g.strokeStyle = '#ffd24a'; g.setLineDash([4, 3]); g.strokeRect(Math.min(d.x0, d.x1!), Math.min(d.y0, d.y1!), Math.abs(d.x1! - d.x0), Math.abs(d.y1! - d.y0)); g.setLineDash([]);
    }
    // Scale handles around the chosen keys: drag an edge to stretch or squeeze them in time.
    const span = this.selSpan();
    if (span && !(this.drag && this.drag.kind !== 'scaleL' && this.drag.kind !== 'scaleR' && this.drag.moved)) {
      let lo = span.lo, hi = span.hi;
      if (this.drag?.kind === 'scaleR') hi = Math.max(lo + 1 / fps, hi + this.drag.frames0 / fps);
      if (this.drag?.kind === 'scaleL') lo = Math.min(hi - 1 / fps, lo + this.drag.frames0 / fps);
      const x0 = fx(lo * fps) - 9, x1 = fx(hi * fps) + 9, y0 = RULER + span.r0 * ROW + 1, y1 = RULER + (span.r1 + 1) * ROW - 2;
      g.strokeStyle = 'rgba(255,210,74,0.55)'; g.setLineDash([3, 3]); g.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0); g.setLineDash([]);
      g.fillStyle = '#ffd24a'; g.fillRect(x0 - 1, y0, 3, y1 - y0); g.fillRect(x1 - 1, y0, 3, y1 - y0);
      if (this.drag?.kind === 'scaleL' || this.drag?.kind === 'scaleR') {
        const pct = Math.round(((hi - lo) / (span.hi - span.lo)) * 100);
        g.fillStyle = '#ffd24a'; g.font = '11px sans-serif'; g.fillText(`${pct}%`, x1 + 6, y0 + 9);
        g.fillStyle = 'rgba(255,210,74,0.5)';
        for (const id of ed.selKeys) {
          const [path, t] = splitId(id);
          const row = this.rows.findIndex((r) => r.path === path);
          if (row < 0) continue;
          const nt = this.drag.kind === 'scaleR' ? span.lo + (t - span.lo) * (hi - lo) / (span.hi - span.lo) : span.hi - (span.hi - t) * (hi - lo) / (span.hi - span.lo);
          const x = fx(nt * fps), cy = RULER + row * ROW + ROW / 2;
          g.beginPath(); g.moveTo(x, cy - 5); g.lineTo(x + 5, cy); g.lineTo(x, cy + 5); g.lineTo(x - 5, cy); g.fill();
        }
      }
    }
    if (pr) { const xa = fx(pr.a * fps), xb = fx(pr.b * fps); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, RULER, Math.max(0, xa), hgt); g.fillRect(xb, RULER, w, hgt); }
    // Playhead.
    const px = fx(ed.time * fps);
    g.fillStyle = '#ff5a5a'; g.fillRect(Math.round(px), 0, 1.5, hgt);
    g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 5, 0); g.lineTo(px, 7); g.fill();
    // Frame label in the bar.
    const fl = this.bar.querySelector('.tl-frame');
    if (fl) fl.textContent = `${Math.round(ed.time * fps)} / ${dur}`;
    const uk = this.bar.querySelector('.tl-unkeyed'), n = ed.mode === 'animate' ? ed.unkeyedBones.length : 0;
    if (uk) uk.textContent = n ? `키 안 넣은 변경 ${n}개 (K로 넣기)` : '';
    const pb = this.bar.querySelector('.play');
    if (pb) pb.textContent = ed.playing ? '⏸' : '▶';
  }

  /** Time span and rows of the chosen keys, when there is something to stretch. */
  private selSpan(): { lo: number; hi: number; r0: number; r1: number } | null {
    if (this.ed.selKeys.size < 2) return null;
    let lo = Infinity, hi = -Infinity, r0 = Infinity, r1 = -Infinity;
    for (const id of this.ed.selKeys) {
      const [path, t] = splitId(id);
      const row = this.rows.findIndex((r) => r.path === path);
      if (row < 0) continue;
      lo = Math.min(lo, t); hi = Math.max(hi, t); r0 = Math.min(r0, row); r1 = Math.max(r1, row);
    }
    return hi > lo ? { lo, hi, r0, r1 } : null;
  }

  private headTimes(r: { owner?: string }) {
    const a = this.ed.current;
    if (!a) return [];
    const set = new Set<number>();
    for (const t of this.shown()) {
      if (r.owner) {
        const o = t.group === 'deform' ? `${t.owner} › ${t.att}` : t.owner;
        if (t.group + ':' + o !== r.owner) continue;
      }
      for (const k of t.keys) set.add(round4(k.time ?? 0));
    }
    return [...set].map((t) => ({ t, k: undefined as Key | undefined }));
  }

  // ---------- mouse ----------
  private frameAt(x: number) { return (x - 8) / this.zoom + this.scroll; }
  private hit(x: number, y: number): { row: number; time?: number } {
    const row = Math.floor((y - RULER) / ROW);
    const r = this.rows[row];
    if (!r) return { row: -1 };
    const fps = this.ed.fps;
    const times = r.ref ? r.ref.keys.map((k) => k.time ?? 0) : this.headTimes(r).map((q) => q.t);
    let best: number | undefined, bd = 7;
    for (const t of times) { const d = Math.abs((t * fps - this.scroll) * this.zoom + 8 - x); if (d < bd) { bd = d; best = t; } }
    return { row, time: best };
  }

  private keysOfRow(row: number, time: number): string[] {
    const r = this.rows[row];
    if (r.path) return [r.path + '@' + round4(time)];
    const a = this.ed.current!;
    return this.shown().filter((t) => {
      if (!r.owner) return true;
      const o = t.group === 'deform' ? `${t.owner} › ${t.att}` : t.owner;
      return t.group + ':' + o === r.owner;
    }).filter((t) => t.keys.some((k) => Math.abs((k.time ?? 0) - time) < EPS)).map((t) => pathOf(t) + '@' + round4(time));
  }

  private bindCanvas() {
    const c = this.canvas, ed = this.ed;
    c.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); const f = this.frameAt(e.offsetX); this.zoom = Math.max(1, Math.min(60, this.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2))); this.scroll = Math.max(0, f - (e.offsetX - 8) / this.zoom); this.draw(); }
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); this.scroll = Math.max(0, this.scroll + (e.deltaX || e.deltaY) / this.zoom); this.draw(); }
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      if (!ed.current) return;
      c.setPointerCapture(e.pointerId);
      const x = e.offsetX, y = e.offsetY;
      if (y < RULER) {
        const r = ed.range, fps = ed.fps;
        if (r && !e.shiftKey) {
          const xa = (r.a * fps - this.scroll) * this.zoom + 8, xb = (r.b * fps - this.scroll) * this.zoom + 8;
          if (Math.abs(x - xb) <= 5) { this.drag = { kind: 'rangeB', x0: x, y0: y, frames0: 0, moved: false }; return; }
          if (Math.abs(x - xa) <= 5) { this.drag = { kind: 'rangeA', x0: x, y0: y, frames0: 0, moved: false }; return; }
        }
        if (e.shiftKey) { this.drag = { kind: 'range', x0: x, y0: y, frames0: 0, moved: false }; return; }
      }
      if (y < RULER) { this.drag = { kind: 'scrub', x0: x, y0: y, frames0: 0, moved: false }; ed.playing = false; ed.setTime(Math.max(0, Math.round(this.frameAt(x))) / ed.fps); return; }
      const span = this.selSpan();
      if (span) {
        const fps = ed.fps, x0 = (span.lo * fps - this.scroll) * this.zoom + 8 - 9, x1 = (span.hi * fps - this.scroll) * this.zoom + 8 + 9;
        const inRows = y >= RULER + span.r0 * ROW && y <= RULER + (span.r1 + 1) * ROW;
        if (inRows && Math.abs(x - x1) <= 4) { this.drag = { kind: 'scaleR', x0: x, y0: y, frames0: 0, moved: false }; return; }
        if (inRows && Math.abs(x - x0) <= 4) { this.drag = { kind: 'scaleL', x0: x, y0: y, frames0: 0, moved: false }; return; }
      }
      const hit = this.hit(x, y);
      if (hit.row >= 0 && hit.time !== undefined) {
        const ids = this.keysOfRow(hit.row, hit.time);
        const already = ids.every((id) => ed.selKeys.has(id));
        if (e.shiftKey || e.ctrlKey || e.metaKey) { for (const id of ids) already ? ed.selKeys.delete(id) : ed.selKeys.add(id); }
        else if (!already) { ed.selKeys.clear(); ids.forEach((id) => ed.selKeys.add(id)); }
        this.drag = { kind: 'move', x0: x, y0: y, frames0: 0, moved: false };
        ed.setTime(hit.time);
        ed.emit('keys');
        return;
      }
      if (!e.shiftKey) ed.selKeys.clear();
      this.drag = { kind: 'box', x0: x, y0: y, frames0: 0, moved: false };
      ed.setTime(Math.max(0, Math.round(this.frameAt(x))) / ed.fps);
      ed.emit('keys');
    });
    c.addEventListener('pointermove', (e) => {
      const d = this.drag; if (!d) return;
      const x = e.offsetX, y = e.offsetY;
      if (d.kind === 'range' || d.kind === 'rangeA' || d.kind === 'rangeB') {
        const t = Math.max(0, Math.min(ed.duration, Math.round(this.frameAt(x)) / ed.fps));
        const r = ed.range;
        const from = d.kind === 'range' ? Math.max(0, Math.round(this.frameAt(d.x0)) / ed.fps) : d.kind === 'rangeA' ? r!.b : r!.a;
        const next = makeRange(ed.anim!, from, t, ed.fps);
        if (next) { ed.playRange = next; d.moved = true; this.draw(); }
        return;
      }
      if (d.kind === 'scrub') { ed.setTime(Math.max(0, Math.round(this.frameAt(x))) / ed.fps); return; }
      if (d.kind === 'box') { d.x1 = x; d.y1 = y; d.moved = true; this.draw(); return; }
      if (d.kind === 'scaleL' || d.kind === 'scaleR') { const df = Math.round((x - d.x0) / this.zoom); if (df !== d.frames0) { d.frames0 = df; d.moved = true; this.draw(); } return; }
      const df = Math.round((x - d.x0) / this.zoom);
      if (df !== d.frames0) { d.frames0 = df; d.moved = true; this.drawGhost(df); }
    });
    c.addEventListener('pointerup', () => {
      const d = this.drag; this.drag = null;
      if (!d) return;
      if (d.kind === 'box' && d.moved && d.x1 !== undefined) {
        const f0 = this.frameAt(Math.min(d.x0, d.x1)), f1 = this.frameAt(Math.max(d.x0, d.x1));
        const r0 = Math.floor((Math.min(d.y0, d.y1!) - RULER) / ROW), r1 = Math.floor((Math.max(d.y0, d.y1!) - RULER) / ROW);
        for (let r = Math.max(0, r0); r <= Math.min(this.rows.length - 1, r1); r++) {
          const row = this.rows[r];
          const times = row.ref ? row.ref.keys.map((k) => k.time ?? 0) : this.headTimes(row).map((q) => q.t);
          for (const t of times) if (t * ed.fps >= f0 - 0.5 && t * ed.fps <= f1 + 0.5) this.keysOfRow(r, t).forEach((id) => ed.selKeys.add(id));
        }
        ed.emit('keys');
      }
      if ((d.kind === 'range' || d.kind === 'rangeA' || d.kind === 'rangeB') && d.moved) { this.setRange(ed.playRange); return; }
      if (d.kind === 'move' && d.moved && d.frames0) this.moveSelected(d.frames0 / ed.fps);
      if ((d.kind === 'scaleL' || d.kind === 'scaleR') && d.moved && d.frames0) {
        const span = this.selSpan();
        if (span) {
          const len = span.hi - span.lo, next = Math.max(1 / ed.fps, len + (d.kind === 'scaleR' ? d.frames0 : -d.frames0) / ed.fps);
          this.scaleSelected(next / len, d.kind === 'scaleR' ? span.lo : span.hi);
        }
      }
      this.draw();
    });
  }

  /** Spine's audio waveforms in the dopesheet: each event key that plays a sound shows that sound from the key on, as loud as the key plays it. */
  private drawWaves(g: CanvasRenderingContext2D, keys: Key[], y: number, w: number, fx: (frame: number) => number) {
    const doc = this.ed.doc, fps = this.ed.fps, cy = y + ROW / 2, half = ROW / 2 - 2;
    g.fillStyle = 'rgba(90,200,190,0.55)';
    for (const k of keys as (Key & { name?: string; volume?: number })[]) {
      const ev = doc.events?.[k.name ?? ''];
      if (!ev?.audio) continue;
      const p = soundPeaks(ev.audio, () => this.draw());
      if (!p) continue;
      const t0 = k.time ?? 0, vol = Math.max(0, Math.min(1, k.volume ?? ev.volume ?? 1));
      const xa = Math.max(0, Math.floor(fx(t0 * fps))), xb = Math.min(w, Math.ceil(fx((t0 + p.duration) * fps)));
      const secPerPx = 1 / (fps * this.zoom);
      // A faint line shows how long the sound runs even where it is quiet.
      g.fillStyle = 'rgba(90,200,190,0.25)'; g.fillRect(xa, cy, Math.max(0, xb - xa), 1);
      g.fillStyle = 'rgba(90,200,190,0.55)';
      for (let x = xa; x < xb; x++) {
        const s0 = (x - fx(t0 * fps)) * secPerPx;
        const a = peakBetween(p, s0, s0 + secPerPx) * vol * half;
        if (a > 0.3) g.fillRect(x, cy - a, 1, a * 2);
      }
    }
  }

  private drawGhost(df: number) {
    this.draw();
    const g = this.canvas.getContext('2d')!;
    g.fillStyle = 'rgba(255,210,74,0.5)';
    const fps = this.ed.fps;
    for (const id of this.ed.selKeys) {
      const [path, t] = splitId(id);
      const row = this.rows.findIndex((r) => r.path === path);
      if (row < 0) continue;
      const x = (t * fps + df - this.scroll) * this.zoom + 8, cy = RULER + row * ROW + ROW / 2;
      g.beginPath(); g.moveTo(x, cy - 5); g.lineTo(x + 5, cy); g.lineTo(x, cy + 5); g.lineTo(x - 5, cy); g.fill();
    }
  }

  private grouped(): Map<string, number[]> {
    const m = new Map<string, number[]>();
    for (const id of this.ed.selKeys) { const [p, t] = splitId(id); (m.get(p) ?? m.set(p, []).get(p)!).push(t); }
    return m;
  }

  /** Insert or remove frames after the playhead across the whole animation (ripple). */
  /** Sets the end of every row that differs from its start back to the start, so the cycle loops without a jump. */
  sealLoop() {
    const ed = this.ed, a = ed.current, dur = ed.duration;
    if (!a) return;
    const gaps = loopGaps(a, dur).length;
    if (!gaps) { toast('모든 줄의 끝이 처음과 같아요. 반복해도 튀지 않아요.'); return; }
    let res = { changed: 0, added: 0 };
    ed.edit('반복 맞추기', () => { res = sealLoop(a, dur); });
    ed.pose(); ed.emit('keys'); ed.emit('ui');
    toast(`${gaps}줄의 끝을 처음과 맞췄어요 (끝 키 ${res.changed}개를 고치고 ${res.added}개를 새로 넣었어요). 되돌리기로 돌릴 수 있어요.`, 5000);
  }

  private async timeDialog() {
    const ed = this.ed, fps = ed.fps;
    if (!ed.current) return;
    let frames = 5;
    const at = Math.round(ed.time * fps) / fps, f0 = Math.round(at * fps);
    const run = (sign: 1 | -1) => {
      const n = Math.max(1, Math.round(frames));
      let res = { moved: 0, removed: 0 };
      ed.edit(sign > 0 ? '시간 넣기' : '시간 빼기', () => { res = shiftTime(ed.current!, at, (sign * n) / fps); });
      ed.selKeys.clear(); ed.pose(); ed.emit('keys'); ed.emit('ui');
      toast(sign > 0
        ? `${f0} 프레임 뒤에 ${n} 프레임을 넣었어요. 키 ${res.moved}개가 뒤로 밀렸어요.`
        : `${f0}~${f0 + n} 프레임을 뺐어요.${res.removed ? ` 그 사이 키 ${res.removed}개는 지웠고,` : ''} 키 ${res.moved}개가 앞으로 당겨졌어요.`, 5000);
    };
    await dialog('시간 넣기 · 빼기', h('div', { class: 'form' },
      h('div', { class: 'info' }, `지금 프레임(${f0}) 뒤에 프레임을 넣거나 빼요. 지금 프레임까지의 키는 그대로이고, 뒤에 있는 모든 키와 이벤트가 함께 움직여요. 지금 프레임을 사이에 둔 두 키 사이의 움직임은 그만큼 길어지거나 짧아져요.`),
      numField('프레임 수', frames, (v) => { frames = v; }, { min: 1, max: 600, step: 1 })),
      [['넣기', () => run(1)], ['빼기', () => run(-1)], ['취소', () => {}]]);
  }

  private async askScale() {
    const v = await ask('키 간격 (%)', '200');
    if (v === null) return;
    const pct = parseFloat(v);
    if (!(pct > 0)) { toast('0보다 큰 숫자를 넣어 주세요. 200은 두 배로 느리게, 50은 두 배로 빠르게예요.'); return; }
    this.scaleSelected(pct / 100);
  }

  /** Stretches or squeezes every chosen key's time around the earliest chosen key. */
  scaleSelected(factor: number, around?: number) {
    const ed = this.ed, groups = this.grouped();
    let pivot = Infinity;
    for (const times of groups.values()) for (const t of times) pivot = Math.min(pivot, t);
    if (around !== undefined) pivot = around;
    if (!isFinite(pivot) || factor === 1) return;
    ed.edit('키 간격', () => { for (const [p, times] of groups) { const ref = this.refByPath(p); if (ref) scaleKeys(ref.keys, ref.name, times, pivot, factor); } });
    const next = new Set<string>();
    for (const [p, times] of groups) for (const t of times) next.add(p + '@' + round4(Math.max(0, pivot + (t - pivot) * factor)));
    ed.selKeys = next;
    ed.pose(); ed.emit('keys');
  }

  /** Picks every key of the current animation (Ctrl+A). */
  selectAll() {
    const ed = this.ed, a = ed.current;
    if (!a) return;
    ed.selKeys = new Set(this.shown().flatMap((t) => t.keys.map((k) => pathOf(t) + '@' + round4(k.time ?? 0))));
    ed.emit('keys');
  }

  private async askStagger() {
    const v = await ask('뼈마다 늦출 프레임 (음수면 끝 뼈부터)', '2');
    if (v === null) return;
    const f = parseFloat(v);
    if (!isFinite(f) || !f) { toast('0이 아닌 숫자를 넣어 주세요. 2면 뼈 하나 내려갈 때마다 2프레임씩 늦어져요.'); return; }
    this.staggerSelected(f / this.ed.fps);
  }

  /** Offsets the chosen keys owner by owner (bones from the root out, then slots in draw order). */
  staggerSelected(dt: number) {
    const ed = this.ed, groups = this.grouped();
    const boneAt = new Map(ed.doc.bones.map((b, i) => [b.name, i]));
    const slotAt = new Map((ed.doc.slots ?? []).map((s, i) => [s.name, i]));
    const list = [...groups].map(([p, times]) => ({ p, times, ref: this.refByPath(p) })).filter((g) => g.ref);
    const key = (r: TimelineRef) => (r.group === 'bones' ? 'b:' : 's:') + r.owner;
    if (new Set(list.map((g) => key(g.ref!))).size < 2) { toast('시간차는 두 개 이상의 뼈(또는 슬롯)에 걸친 키를 골라야 해요.'); return; }
    const rank = (k: string) => k.startsWith('b:') ? boneAt.get(k.slice(2)) ?? 9999 : 10000 + (slotAt.get(k.slice(2)) ?? 0);
    let shifts: number[] = [];
    ed.edit('키 시간차', () => { shifts = staggerKeys(list.map((g) => ({ keys: g.ref!.keys, name: g.ref!.name, owner: key(g.ref!), times: g.times })), rank, dt); });
    const next = new Set<string>();
    list.forEach((g, i) => { for (const t of g.times) next.add(g.p + '@' + round4(Math.max(0, t + shifts[i]))); });
    ed.selKeys = next;
    ed.pose(); ed.emit('keys');
  }

  /** Mirrors the chosen keys in time across their combined span, so the motion plays backwards. */
  reverseSelected() {
    const ed = this.ed, groups = this.grouped();
    let lo = Infinity, hi = -Infinity;
    for (const times of groups.values()) for (const t of times) { lo = Math.min(lo, t); hi = Math.max(hi, t); }
    if (!(hi > lo)) return;
    ed.edit('키 뒤집기', () => {
      for (const [p, times] of groups) {
        const ref = this.refByPath(p); if (!ref) continue;
        // Shift so each timeline mirrors across the shared span, not only its own keys.
        const own0 = Math.min(...times), own1 = Math.max(...times);
        reverseKeys(ref.keys, ref.name, times);
        const shift = (lo + hi) - (own0 + own1);
        if (Math.abs(shift) > EPS) moveKeys(ref.keys, ref.name, times.map((t) => round4(own0 + own1 - t)), shift);
      }
    });
    const next = new Set<string>();
    for (const [p, times] of groups) for (const t of times) next.add(p + '@' + round4(lo + hi - t));
    ed.selKeys = next;
    ed.pose(); ed.emit('keys');
  }

  moveSelected(dt: number) {
    const ed = this.ed;
    const groups = this.grouped();
    ed.edit('키 옮기기', () => {
      for (const [p, times] of groups) {
        const ref = this.refByPath(p); if (!ref) continue;
        const real = times.filter((t) => t + dt >= -EPS);
        if (real.length !== times.length) continue;
        moveKeys(ref.keys, ref.name, times, dt);
      }
    });
    const next = new Set<string>();
    for (const [p, times] of groups) for (const t of times) next.add(p + '@' + round4(Math.max(0, t + dt)));
    ed.selKeys = next;
    ed.setTime(Math.max(0, ed.time + dt));
    ed.emit('keys');
  }

  deleteSelected() {
    const ed = this.ed;
    if (!ed.selKeys.size) return;
    const groups = this.grouped();
    ed.edit('키 삭제', () => { for (const [p, times] of groups) { const ref = this.refByPath(p); if (ref) deleteKeys(ref.keys, ref.name, times); } });
    ed.selKeys.clear(); ed.emit('keys');
  }

  copyKeys() {
    const groups = this.grouped();
    let t0 = Infinity;
    for (const ts of groups.values()) for (const t of ts) t0 = Math.min(t0, t);
    clipboard = [];
    for (const [p, times] of groups) {
      const ref = this.refByPath(p); if (!ref) continue;
      for (const t of times) { const k = ref.keys.find((q) => Math.abs((q.time ?? 0) - t) < EPS); if (k) clipboard.push({ path: p, dt: t - t0, key: structuredClone(k) }); }
    }
    toast(`키 ${clipboard.length}개를 복사했어요. 다른 시간이나 애니메이션에서 Ctrl+V로 붙여요.`);
    this.renderBar();
  }

  pasteKeys(otherSide = false) {
    const ed = this.ed;
    if (!clipboard.length) return;
    if (ed.mode !== 'animate') ed.setMode('animate');
    const a = ed.current!;
    let list0 = clipboard;
    if (otherSide) {
      const m = mirrorClipboard(ed.doc, clipboard);
      if (!m.swapped && !m.front) { toast('복사한 키에 반대쪽 짝(앞·뒤, 왼·오른, L·R)이 있는 뼈가 없어요. 그냥 붙였어요.'); }
      else toast(m.front ? `정면 캐릭터라 좌우를 거울처럼 바꿔 붙였어요 (짝 바꾼 키 ${m.swapped}개).` : `짝이 있는 뼈끼리 바꿔 붙였어요 (키 ${m.swapped}개). 가운데 뼈는 그대로예요.`);
      list0 = m.keys;
    }
    ed.edit(otherSide ? '반대쪽에 붙여넣기' : '키 붙여넣기', () => {
      for (const c of list0) {
        const [group, owner, name, skin, att] = c.path.split('|');
        const t = round4(ed.time + c.dt);
        const key = { ...c.key, time: t || undefined };
        delete key.curve;
        let list: Key[];
        if (group === 'bones') list = (((a.bones ??= {})[owner] ??= {}) as any)[name] ??= [];
        else if (group === 'slots') list = (((a.slots ??= {})[owner] ??= {}) as any)[name] ??= [];
        else if (group === 'ik') list = (a.ik ??= {})[owner] ??= [];
        else if (group === 'transform') list = (a.transform ??= {})[owner] ??= [];
        else if (group === 'path') list = ((a.path ??= {})[owner] ??= {})[name === 'pathmix' ? 'mix' : name] ??= [];
        else if (group === 'physics') list = ((a.physics ??= {})[owner] ??= {})[name] ??= [];
        else if (group === 'slider') list = ((a.slider ??= {})[owner] ??= {})[name === 'slidermix' ? 'mix' : 'time'] ??= [];
        else if (group === 'deform') { const h = ((((a.attachments ??= {})[skin] ??= {})[owner] ??= {})[att] ??= {}); list = name === 'sequence' ? (h.sequence ??= []) : (h.deform ??= []); }
        else if (group === 'drawOrder') list = (a.drawOrder ??= []) as Key[];
        else list = (a.events ??= []) as unknown as Key[];
        const i = list.findIndex((k) => Math.abs((k.time ?? 0) - t) < EPS);
        if (i >= 0) list[i] = key; else { list.push(key); list.sort((p, q) => (p.time ?? 0) - (q.time ?? 0)); }
      }
    });
  }

  // ---------- event keys ----------
  /** Spine's event key properties: which event fires, and values that override the event's own for this key. */
  private renderEventKeys(groups: Map<string, number[]>) {
    const ed = this.ed, doc = ed.doc;
    const keys: (Key & { name?: string; int?: number; float?: number; string?: string; volume?: number; balance?: number })[] = [];
    for (const [p, ts] of groups) { const ref = this.refByPath(p); if (ref) for (const t of ts) keys.push(...ref.keys.filter((k) => Math.abs((k.time ?? 0) - t) < EPS) as any[]); }
    this.curveBox.append(h('div', { class: 'tl-curve-title' }, keys.length > 1 ? `이벤트 키 ${keys.length}개` : '이벤트 키'));
    if (!keys.length) return;
    const k0 = keys[0], ev = doc.events?.[k0.name ?? ''] ?? {};
    const names = Object.keys(doc.events ?? {});
    const sel = h('select', {}, ...nameOptions(names, k0.name)) as HTMLSelectElement;
    sel.addEventListener('change', () => ed.edit('이벤트 키', () => { for (const k of keys) k.name = sel.value; }));
    // A blank box means "use the event's own value"; the event's value shows greyed as the hint.
    const over = (label: string, field: 'int' | 'float' | 'string' | 'volume' | 'balance', kind: 'int' | 'num' | 'text', def: unknown) => {
      const cur = k0[field];
      const inp = h('input', { type: 'text', value: cur === undefined ? '' : String(cur), placeholder: def === undefined || def === '' ? '이벤트 값' : String(def) }) as HTMLInputElement;
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
      inp.addEventListener('change', () => {
        const raw = inp.value.trim();
        const v = raw === '' ? undefined : kind === 'text' ? inp.value : kind === 'int' ? Math.round(Number(raw)) : Number(raw);
        if (typeof v === 'number' && !Number.isFinite(v)) { inp.value = cur === undefined ? '' : String(cur); return; }
        ed.edit('이벤트 키 값', () => { for (const k of keys) { if (v === undefined) delete k[field]; else (k as any)[field] = v; } });
      });
      return h('label', { class: 'field' }, h('span', { class: 'lab' }, label), inp);
    };
    const audio = !!ev.audio;
    this.curveBox.append(
      h('label', { class: 'field' }, h('span', { class: 'lab' }, '이벤트'), sel),
      over('정수', 'int', 'int', ev.int ?? 0),
      over('실수', 'float', 'num', ev.float ?? 0),
      over('문자열', 'string', 'text', ev.string ?? ''),
      ...(audio ? [over('음량', 'volume', 'num', ev.volume ?? 1), over('좌우', 'balance', 'num', ev.balance ?? 0)] : []),
      ...(audio ? [this.onsetButton(keys)] : []),
      h('div', { class: 'muted' }, '비워 두면 이벤트에 정한 값을 써요. 값을 넣으면 이 키에서만 그 값으로 울려요.'));
  }

  /** Moves each chosen event key earlier by the quiet start of its sound, so the loud part (a footstep, a hit) lands on the key's frame. */
  private onsetButton(keys: (Key & { name?: string })[]) {
    const ed = this.ed;
    return button('큰 소리가 이 프레임에 나게 당기기', () => {
      let moved = 0;
      ed.edit('소리 맞추기', () => {
        for (const k of keys) {
          const ev = ed.doc.events?.[k.name ?? ''], p = ev?.audio ? soundPeaks(ev.audio, () => {}) : undefined;
          const lead = p ? onset(p) : 0;
          if (lead > 0.0005) { k.time = Math.max(0, Math.round(((k.time ?? 0) - lead) * 10000) / 10000); moved++; }
        }
        for (const l of Object.values(ed.doc.animations ?? {})) (l.events as Key[] | undefined)?.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
      });
      ed.selKeys.clear();
      toast(moved ? `소리 앞의 조용한 부분만큼 키 ${moved}개를 앞으로 당겼어요.` : '소리가 처음부터 커서 옮길 게 없어요.');
    }, { title: '소리 파일 앞쪽의 조용한 부분 길이만큼 키를 앞으로 옮겨요. 발소리나 타격음이 정확히 그 프레임에 들려요.' });
  }

  // ---------- curve editor ----------
  private renderCurve() {
    const ed = this.ed;
    clear(this.curveBox);
    const groups = this.grouped();
    if (groups.size && [...groups.keys()].every((p) => this.refByPath(p)?.group === 'events')) { this.renderEventKeys(groups); return; }
    this.curveBox.append(h('div', { class: 'tl-curve-title' }, '곡선 (부드러움)'));
    const targets: { ref: TimelineRef; t: number }[] = [];
    for (const [p, ts] of groups) { const ref = this.refByPath(p); if (ref) for (const t of ts) if (ref.keys.some((k, i) => Math.abs((k.time ?? 0) - t) < EPS && i < ref.keys.length - 1)) targets.push({ ref, t }); }
    if (!targets.length) { this.curveBox.append(h('div', { class: 'muted pad' }, '키를 고르면 다음 키까지 움직이는 방식을 고를 수 있어요.')); return; }
    const first = targets[0];
    const norm = curveAt(first.ref.keys, first.ref.name, first.t);
    const apply = (c: Norm) => ed.edit('곡선', () => { for (const { ref, t } of targets) setCurve(ref.keys, ref.name, t, c); });
    const presets = h('div', { class: 'presets' }, Object.entries(PRESETS).map(([n, c]) => button(n, () => apply(c), { class: sameCurve(norm, c) ? 'on' : '' })));
    // Copy, paste and the user's own saved curves (kept in this browser).
    const mine = loadCurves();
    const tools = h('div', { class: 'presets' },
      button('곡선 복사', () => { curveClip = norm; toast('곡선을 복사했어요. 다른 키를 고르고 붙이면 같은 움직임이 돼요.'); this.renderCurve(); }, { title: '이 키의 곡선을 복사해요' }),
      button('곡선 붙이기', () => { if (curveClip !== undefined) apply(curveClip); }, { disabled: curveClip === undefined, title: targets.length > 1 ? `복사한 곡선을 고른 키 ${targets.length}개에 붙여요` : '복사한 곡선을 이 키에 붙여요' }),
      button('내 곡선으로 저장', async () => {
        const n = await ask('저장할 곡선 이름', uniqueName('내 곡선', (x) => mine.some((c) => c.name === x)));
        if (!n) return;
        storeCurves(saveCurve(loadCurves(), n, norm));
        toast(`'${n.trim()}' 곡선을 저장했어요. 다음에 열어도 남아 있어요.`); this.renderCurve();
      }, { title: '지금 곡선을 이름 붙여 저장해요. 이 브라우저에 남아서 다른 작업에서도 써요.' }));
    const saved = mine.length ? h('div', { class: 'presets' }, mine.map((c) => h('span', { class: 'saved-curve' },
      button(c.name, () => apply(c.curve), { class: sameCurve(norm, c.curve) ? 'on' : '', title: '저장한 곡선' }),
      button('×', () => { storeCurves(removeCurve(loadCurves(), c.name)); this.renderCurve(); }, { title: `'${c.name}' 지우기`, class: 'mini' })))) : null;
    const S = 150, P = 14;
    const cv = h('canvas', { width: S + P * 2, height: S + P * 2 + 40, class: 'curve-canvas' }) as HTMLCanvasElement;
    const cur: [number, number, number, number] = norm === 'stepped' ? [0, 0, 1, 0] : norm ?? [1 / 3, 1 / 3, 2 / 3, 2 / 3];
    const tx = (u: number) => P + u * S, ty = (v: number) => P + 20 + (1 - v) * S;
    const paint = () => {
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, cv.width, cv.height);
      g.strokeStyle = '#3a3e49'; g.strokeRect(tx(0), ty(1), S, S);
      g.strokeStyle = '#555'; g.beginPath(); g.moveTo(tx(0), ty(0)); g.lineTo(tx(cur[0]), ty(cur[1])); g.moveTo(tx(1), ty(1)); g.lineTo(tx(cur[2]), ty(cur[3])); g.stroke();
      g.strokeStyle = '#6cb6ff'; g.lineWidth = 2; g.beginPath();
      if (norm === 'stepped') { g.moveTo(tx(0), ty(0)); g.lineTo(tx(1), ty(0)); g.lineTo(tx(1), ty(1)); }
      else { g.moveTo(tx(0), ty(0)); g.bezierCurveTo(tx(cur[0]), ty(cur[1]), tx(cur[2]), ty(cur[3]), tx(1), ty(1)); }
      g.stroke(); g.lineWidth = 1;
      if (norm !== 'stepped') for (const [u, v] of [[cur[0], cur[1]], [cur[2], cur[3]]]) { g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(tx(u), ty(v), 5, 0, Math.PI * 2); g.fill(); }
    };
    paint();
    let dragging = -1;
    cv.addEventListener('pointerdown', (e) => {
      if (norm === 'stepped') return;
      const d0 = Math.hypot(e.offsetX - tx(cur[0]), e.offsetY - ty(cur[1])), d1 = Math.hypot(e.offsetX - tx(cur[2]), e.offsetY - ty(cur[3]));
      dragging = d0 < d1 ? 0 : 2; cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (dragging < 0) return;
      cur[dragging] = Math.max(0, Math.min(1, (e.offsetX - P) / S));
      cur[dragging + 1] = Math.max(-1, Math.min(2, 1 - (e.offsetY - P - 20) / S));
      paint();
    });
    cv.addEventListener('pointerup', () => { if (dragging >= 0) { dragging = -1; apply([round4(cur[0]), round4(cur[1]), round4(cur[2]), round4(cur[3])]); } });
    this.curveBox.append(presets, tools, ...(saved ? [saved] : []), cv, h('div', { class: 'muted' }, targets.length > 1 ? `고른 키 ${targets.length}개에 같이 적용돼요.` : '노란 점을 끌어 모양을 바꿔요.'));
  }
}

let clipboard: { path: string; dt: number; key: Key }[] = [];
/** The copied curve; undefined until something is copied (null is the linear curve). */
let curveClip: import('../model/keys').Norm | undefined;
const CURVES_KEY = 'spine-studio-curves';
function loadCurves(): SavedCurve[] { try { return parseCurves(localStorage.getItem(CURVES_KEY)); } catch { return []; } }
function storeCurves(list: SavedCurve[]) { try { localStorage.setItem(CURVES_KEY, JSON.stringify(list)); } catch { toast('이 브라우저는 곡선을 저장할 수 없어요.'); } }

function selectSpeed(ed: Editor) {
  const s = h('select', { title: '재생 속도' }, [0.1, 0.25, 0.5, 1, 1.5, 2].map((v) => h('option', { value: String(v), selected: v === ed.speed }, `×${v}`))) as HTMLSelectElement;
  s.addEventListener('change', () => { ed.speed = +s.value; });
  return s;
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const splitId = (id: string): [string, number] => { const i = id.lastIndexOf('@'); return [id.slice(0, i), parseFloat(id.slice(i + 1))]; };
/** Same curve, ignoring the float noise that storing a curve in Spine's value units leaves behind. */
const sameCurve = (a: Norm, b: Norm) => Array.isArray(a) && Array.isArray(b) ? a.every((v, i) => Math.abs(v - b[i]) < 1e-3) : a === b;
function colorFor(name: string, _k?: Key) {
  if (name.startsWith('rotate')) return '#6fcf6f';
  if (name.startsWith('translate')) return '#6cb6ff';
  if (name.startsWith('scale')) return '#ff9b5a';
  if (name.startsWith('shear')) return '#c78bff';
  if (name === 'deform') return '#ff6fae';
  if (name === 'sequence') return '#ffb347';
  if (name === 'attachment') return '#e0e0e0';
  return '#d6c36a';
}
