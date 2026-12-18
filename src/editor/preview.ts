// Preview: plays animations the way a game does, with the official runtime's track player. Tracks layer
// (an attack on track 1 over a walk on track 0), switching crossfades, and a mix table sets how long each
// pair takes to blend. Nothing here changes the document; it only shows how the animations work together.

import type { TrackEntry } from '../pose/state';
import type { Editor, PreviewTrack } from './state';
import { button, clear, h, nameOptions } from './ui';

const MAX_TRACKS = 6;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export class PreviewPanel {
  el = h('div', { class: 'timeline preview' });
  private bar = h('div', { class: 'tl-bar' });
  private body = h('div', { class: 'pv-body' });
  private tracksBox = h('div', { class: 'pv-tracks' });
  private side = h('div', { class: 'pv-side' });
  private statusEls: HTMLElement[] = [];
  private lastStatus = 0;

  constructor(private ed: Editor) {
    this.body.append(this.tracksBox, this.side);
    this.el.append(this.bar, this.body);
    ed.on((why) => {
      if (ed.mode !== 'preview') return;
      if (why === 'time' || why === 'pose') { this.status(); return; }
      this.render();
    });
    this.render();
  }

  private get names() { return Object.keys(this.ed.doc.animations ?? {}); }

  render() {
    const ed = this.ed;
    clear(this.bar);
    this.bar.append(
      h('span', { class: 'tl-title' }, '미리보기'),
      h('span', { class: 'muted' }, '게임 런타임과 같은 방식으로 섞어서 재생해요. 문서는 바뀌지 않아요.'),
      h('span', { class: 'sep' }),
      button(ed.playing ? '⏸' : '▶', () => { ed.playing = !ed.playing; this.render(); }, { title: '재생 / 멈춤 (Space)', class: 'play' }),
      button('처음부터', () => ed.previewRestart(), { title: '모든 트랙을 처음 상태로 돌려 다시 재생' }),
      speedSelect(ed),
      h('span', { class: 'sep' }),
      h('label', { class: 'pv-inline', title: '섞기 표에 없는 두 동작 사이를 섞는 시간' }, '기본 섞기',
        numInput(ed.previewMixDefault, 0.05, (v) => { ed.previewMixDefault = Math.max(0, v); ed.previewMixChanged(); }), '초'),
      ed.doc.physics?.length ? h('span', { class: 'sep' }) : '',
      ed.doc.physics?.length ? h('label', { class: 'pv-inline', title: '모든 물리에 더하는 바람 (오른쪽 +). 문서는 바뀌지 않아요. 캐릭터를 마우스로 끌면 물리가 따라 흔들려요' }, '바람',
        signedInput(ed.previewWind, 10, (v) => { ed.previewWind = v; })) : '',
      ed.doc.physics?.length ? h('label', { class: 'pv-inline', title: '모든 물리에 더하는 중력 (아래로 +). 문서는 바뀌지 않아요' }, '중력',
        signedInput(ed.previewGravity, 10, (v) => { ed.previewGravity = v; })) : '',
      h('span', { class: 'grow' }),
      skinPicker(ed) ?? '',
      button('트랙 추가', () => { if (ed.previewTracks.length < MAX_TRACKS) { ed.previewTracks.push(null); this.render(); } }, { disabled: ed.previewTracks.length >= MAX_TRACKS, title: '위 트랙일수록 아래 트랙 위에 덮여요' }));

    clear(this.tracksBox);
    this.statusEls = [];
    if (!this.names.length) { this.tracksBox.append(h('div', { class: 'muted pad' }, '애니메이션이 없어요. 애니메이션 모드에서 먼저 만들어 주세요.')); }
    else ed.previewTracks.forEach((_, i) => this.tracksBox.append(this.trackRow(i)));
    this.renderSide();
    this.status();
  }

  private trackRow(i: number) {
    const ed = this.ed, names = this.names;
    const t: PreviewTrack = { ...(ed.previewTracks[i] ?? { anim: names[0], loop: i === 0, alpha: 1, additive: false, mix: null, fadeOut: i > 0 }) };
    if (!names.includes(t.anim)) t.anim = names[0];
    const keep = () => { if (ed.previewTracks[i]) ed.previewTracks[i] = { ...t }; };
    const sel = h('select', { title: '재생할 애니메이션' }, ...nameOptions(names, t.anim)) as HTMLSelectElement;
    sel.addEventListener('change', () => { t.anim = sel.value; });
    const loop = h('input', { type: 'checkbox', checked: t.loop }) as HTMLInputElement;
    loop.addEventListener('change', () => { t.loop = loop.checked; keep(); });
    const alpha = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(t.alpha), title: '이 트랙이 얼마나 세게 덮을지' }) as HTMLInputElement;
    const alphaText = h('span', { class: 'pv-num' }, pct(t.alpha));
    alpha.addEventListener('input', () => {
      t.alpha = parseFloat(alpha.value); alphaText.textContent = pct(t.alpha); keep();
      const cur = ed.previewState?.getCurrent(i);
      if (cur) cur.alpha = t.alpha; // live, like dragging the alpha in Spine's preview
    });
    const mix = numInput(t.mix ?? NaN, 0.05, (v) => { t.mix = Number.isFinite(v) ? Math.max(0, v) : null; keep(); }, '자동');
    const add = h('input', { type: 'checkbox', checked: t.additive, disabled: i === 0 }) as HTMLInputElement;
    add.addEventListener('change', () => { t.additive = add.checked; keep(); });
    const fade = h('input', { type: 'checkbox', checked: !!t.fadeOut }) as HTMLInputElement;
    fade.addEventListener('change', () => { t.fadeOut = fade.checked; keep(); });
    const speed = h('select', { title: '이 트랙만 빠르게 또는 느리게 (게임 코드의 timeScale)' },
      [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => h('option', { value: String(v), selected: v === (t.speed ?? 1) }, `${v}배`))) as HTMLSelectElement;
    speed.addEventListener('change', () => {
      t.speed = parseFloat(speed.value); keep();
      const cur = ed.previewState?.getCurrent(i);
      if (cur) cur.timeScale = t.speed;
    });
    const flag = (key: 'reverse' | 'hold' | 'shortest', label: string, title: string) => {
      const box = h('input', { type: 'checkbox', checked: !!t[key] }) as HTMLInputElement;
      box.addEventListener('change', () => { t[key] = box.checked; keep(); });
      return h('label', { class: 'pv-inline', title }, box, label);
    };
    const status = h('div', { class: 'pv-status' });
    this.statusEls[i] = status;
    return h('div', { class: 'pv-track' },
      h('div', { class: 'pv-row' },
        h('span', { class: 'pv-idx', title: i === 0 ? '맨 아래 트랙' : `${i}번 트랙은 아래 트랙들 위에 덮여요` }, `트랙 ${i}`),
        sel,
        h('label', { class: 'pv-inline' }, loop, '반복'),
        h('label', { class: 'pv-inline', title: '이 동작으로 바꿀 때 섞는 시간. 비우면 섞기 표나 기본값을 써요' }, '섞기', mix, '초'),
        h('label', { class: 'pv-inline' }, '세기', alpha, alphaText),
        h('label', { class: 'pv-inline', title: '아래 트랙의 포즈에 값을 더해요 (2번째 트랙부터)' }, add, '더하기'),
        h('label', { class: 'pv-inline', title: '반복하지 않는 동작이 끝나면 섞기 시간 동안 빼서 아래 트랙으로 돌아가요' }, fade, '끝나면 빼기'),
        h('span', { class: 'grow' }),
        button('지금 재생', () => ed.previewSet(i, t, false), { class: 'primary', title: '지금 동작에서 섞으며 바로 바꿔요' }),
        button('뒤에 잇기', () => ed.previewSet(i, t, true), { title: '지금 동작이 끝나면 이어서 재생해요' }),
        button('비우기', () => ed.previewEmpty(i), { title: '섞기 시간 동안 서서히 빼요' }),
        i > 0 && i === ed.previewTracks.length - 1 ? button('✕', () => { ed.previewEmpty(i); ed.previewTracks.pop(); this.render(); }, { title: '트랙 지우기' }) : null),
      h('div', { class: 'pv-row pv-opts' },
        h('label', { class: 'pv-inline' }, '속도', speed),
        flag('reverse', '거꾸로', '끝에서 처음으로 재생해요'),
        flag('hold', '앞 동작 붙잡기', '섞는 동안 앞 동작을 줄이지 않고 그대로 둬요. 위 트랙과 아래 트랙이 같은 뼈를 움직일 때 끊김이 줄어요'),
        flag('shortest', '짧은 쪽으로 돌기', '섞을 때 회전이 가까운 쪽으로 돌게 해요'),
        h('span', { class: 'muted' }, '바꾼 설정은 지금 재생이나 뒤에 잇기를 누르면 들어가요 (속도와 세기는 바로)')),
      status);
  }

  private renderSide() {
    const ed = this.ed, names = this.names;
    clear(this.side);
    const rows = ed.previewMixes.map((m, k) => {
      const from = pick(names, m.from, (v) => { m.from = v; ed.previewMixChanged(); });
      const to = pick(names, m.to, (v) => { m.to = v; ed.previewMixChanged(); });
      return h('div', { class: 'pv-mix' }, from, h('span', { class: 'muted' }, '→'), to,
        numInput(m.duration, 0.05, (v) => { m.duration = Math.max(0, v); ed.previewMixChanged(); }), h('span', { class: 'muted' }, '초'),
        button('✕', () => { ed.previewMixes.splice(k, 1); ed.previewMixChanged(); this.renderSide(); }));
    });
    this.side.append(
      h('div', { class: 'pv-head' }, '섞기 표', h('span', { class: 'grow' }),
        button('쌍 추가', () => { if (names.length) { ed.previewMixes.push({ from: names[0], to: names[Math.min(1, names.length - 1)], duration: ed.previewMixDefault }); ed.previewMixChanged(); this.renderSide(); } }, { disabled: !names.length })),
      ...(rows.length ? rows : [h('div', { class: 'muted pad' }, '두 동작 사이만 따로 섞는 시간을 정할 수 있어요. 예: 걷기 → 달리기 0.2초. 게임 코드의 setMix와 같아요.')]),
      h('div', { class: 'pv-head' }, '일어난 일'),
      h('div', { class: 'pv-log' }, ed.previewEvents.length ? ed.previewEvents.map((e) => h('div', {}, h('span', { class: 'muted' }, `${e.time.toFixed(2)}초 `), e.text)) : h('div', { class: 'muted' }, '이벤트 키와 반복 끝이 여기에 떠요.')));
  }

  /** Live line under each track: what plays, how far along, what it is blending from, and what is queued. */
  private status() {
    const ed = this.ed, st = ed.previewState;
    const now = performance.now();
    if (now - this.lastStatus < 90) return;
    this.lastStatus = now;
    this.statusEls.forEach((el, i) => {
      const e = st?.getCurrent(i);
      const dur = e ? e.animationEnd - e.animationStart : 0;
      const at = e && dur > 0 && e.delay <= 0 ? Math.min(1, Math.max(0, (e.getAnimationTime() - e.animationStart) / dur)) : 0;
      const fill = h('span', { class: 'pv-fill' });
      fill.style.width = `${(e?.reverse ? 1 - at : at) * 100}%`;
      clear(el);
      el.append(h('span', { class: 'pv-prog' }, fill), h('span', {}, e ? describe(e) : '비어 있음'));
    });
    const log = this.side.querySelector('.pv-log');
    if (log && ed.previewEvents.length && log.childElementCount !== Math.min(ed.previewEvents.length, 30)) this.renderSide();
    else if (log && ed.previewEvents.length && log.firstElementChild?.textContent !== `${ed.previewEvents[0].time.toFixed(2)}초 ${ed.previewEvents[0].text}`) this.renderSide();
  }
}

function describe(e: TrackEntry): string {
  const name = e.animation.name === '<empty>' ? '(빼는 중)' : e.animation.name;
  const dur = e.animationEnd - e.animationStart;
  let s = e.delay > 0 ? `${name} ${e.delay.toFixed(2)}초 뒤 시작` : `${name} ${e.getAnimationTime().toFixed(2)} / ${dur.toFixed(2)}초`;
  if (e.loop && dur > 0) s += ` · ${Math.floor(e.trackTime / dur) + 1}바퀴`;
  if (e.mixingFrom && e.mixDuration > 0) s += ` · ${e.mixingFrom.animation.name}에서 섞는 중 ${pct(Math.min(1, e.mixTime / e.mixDuration))}`;
  if (e.alpha !== 1) s += ` · 세기 ${pct(e.alpha)}`;
  if (e.timeScale !== 1) s += ` · ${e.timeScale}배`;
  if (e.reverse) s += ' · 거꾸로';
  if (e.holdPrevious) s += ' · 앞 동작 붙잡기';
  if (e.mixBlend === 3) s += ' · 더하기';
  const queued: string[] = [];
  for (let n = e.next; n; n = n.next) queued.push(n.animation.name === '<empty>' ? '빼기' : n.animation.name);
  if (queued.length) s += ` · 다음: ${queued.join(' → ')}`;
  return s;
}

/** A number box that takes negatives; empty means 0. */
function signedInput(value: number, step: number, onSet: (v: number) => void) {
  const inp = numInput(value, step, (v) => onSet(Number.isFinite(v) ? v : 0), '0');
  inp.removeAttribute('min');
  return inp;
}

function numInput(value: number, step: number, onSet: (v: number) => void, placeholder = '') {
  const inp = h('input', { type: 'number', step: String(step), min: '0', value: Number.isFinite(value) ? String(value) : '', placeholder, class: 'pv-numin' }) as HTMLInputElement;
  inp.addEventListener('change', () => onSet(inp.value === '' ? NaN : parseFloat(inp.value)));
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
  return inp;
}

function pick(names: string[], value: string, onSet: (v: string) => void) {
  const sel = h('select', {}, ...nameOptions(names, value)) as HTMLSelectElement;
  sel.addEventListener('change', () => onSet(sel.value));
  return sel;
}

function speedSelect(ed: Editor) {
  const sel = h('select', { title: '재생 속도' }, [0.1, 0.25, 0.5, 1, 1.5, 2].map((v) => h('option', { value: String(v), selected: v === ed.speed }, `${v}배`))) as HTMLSelectElement;
  sel.addEventListener('change', () => { ed.speed = parseFloat(sel.value); });
  return sel;
}

/** Skins to combine over the current one while previewing, as in Spine's preview: a later skin's attachment wins. */
function skinPicker(ed: Editor) {
  const skins = (ed.doc.skins ?? []).map((k) => k.name).filter((n) => n !== 'default' && n !== ed.skin);
  if (!skins.length) return null;
  const on = ed.previewSkins.filter((n) => skins.includes(n));
  const box = h('details', { class: 'pv-skins' }, h('summary', { title: '지금 스킨 위에 다른 스킨을 겹쳐 봐요 (예: 몸 + 옷 + 무기). 문서는 바뀌지 않아요' }, on.length ? `스킨 섞기 (${on.length})` : '스킨 섞기'),
    h('div', { class: 'pv-skinlist' }, skins.map((n) => {
      const c = h('input', { type: 'checkbox', checked: on.includes(n) }) as HTMLInputElement;
      c.addEventListener('change', () => {
        ed.previewSkins = ed.previewSkins.filter((x) => x !== n);
        if (c.checked) ed.previewSkins.push(n);
        const sum = box.querySelector('summary');
        if (sum) sum.textContent = ed.previewSkins.length ? `스킨 섞기 (${ed.previewSkins.length})` : '스킨 섞기';
        ed.pose(); ed.emit('pose');
      });
      return h('label', { class: 'pv-inline' }, c, n);
    })));
  return box;
}
