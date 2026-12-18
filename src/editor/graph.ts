// Graph editor: every numeric channel of the shown timelines as a value-over-time curve, the way
// Spine 4 stores them (absolute bezier handles per channel). Drag keys in time and value, drag
// tangent handles, or let the editor smooth them.

import type { Key } from '../model/doc';
import { EPS, moveKeys, timelines, type TimelineRef } from '../model/keys';
import { pivots, scaleValues, type ValueRef } from '../model/keyscale';
import type { Editor } from './state';
import { button, clear, h, toast } from './ui';
const pathOf = (t: TimelineRef) => [t.group, t.owner, t.name, t.skin ?? '', t.att ?? ''].join('|');

/** Field names and defaults of each timeline's channels, in curve order. */
const FIELDS: Record<string, [string, number][]> = {
  rotate: [['value', 0]], translate: [['x', 0], ['y', 0]], scale: [['x', 1], ['y', 1]], shear: [['x', 0], ['y', 0]],
  translatex: [['value', 0]], translatey: [['value', 0]], scalex: [['value', 1]], scaley: [['value', 1]], shearx: [['value', 0]], sheary: [['value', 0]],
  alpha: [['value', 1]], ik: [['mix', 1], ['softness', 0]],
  transform: [['mixRotate', 1], ['mixX', 1], ['mixY', 1], ['mixScaleX', 1], ['mixScaleY', 1], ['mixShearY', 1]],
  position: [['value', 0]], spacing: [['value', 0]], pathmix: [['mixRotate', 1], ['mixX', 1], ['mixY', 1]],
  inertia: [['value', 0]], strength: [['value', 0]], damping: [['value', 0]], mass: [['value', 1]], wind: [['value', 0]], gravity: [['value', 0]], mix: [['value', 1]],
};
const NAMES: Record<string, string> = {
  rotate: '회전', translate: '이동', scale: '크기', shear: '기울기', translatex: '이동 X', translatey: '이동 Y', scalex: '크기 X', scaley: '크기 Y',
  shearx: '기울기 X', sheary: '기울기 Y', alpha: '투명도', ik: 'IK', transform: '변환', position: '위치', spacing: '간격', pathmix: '섞기',
};
const PALETTE = ['#ff6b6b', '#4dd47a', '#5fa8ff', '#ffc14d', '#c88bff', '#4de0d4', '#ff8fd0', '#b5e35a'];

interface Chan { ref: TimelineRef; j: number; field: string; def: number; label: string; color: string; path: string }
type Pick = { chan: Chan; i: number; part: 'key' | 'in' | 'out' };

const val = (k: Key, c: Chan) => (typeof k[c.field] === 'number' ? (k[c.field] as number) : c.def);
const tm = (k: Key) => k.time ?? 0;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export class GraphView {
  el = h('div', { class: 'graph' });
  private list = h('div', { class: 'graph-list' });
  private canvas = h('canvas', { class: 'graph-canvas' }) as HTMLCanvasElement;
  private chans: Chan[] = [];
  private hidden = new Set<string>();
  private view = { t0: 0, t1: 1, v0: -10, v1: 10 };
  private fitted = '';
  private sel: { path: string; j: number; i: number } | null = null;
  /** Extra picked keys (Shift+click, Shift+drag a box): drag one of them and all their values move together. */
  private multi: { path: string; j: number; i: number }[] = [];
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Frame and value boxes for the picked key, as in Spine's graph: type an exact number instead of dragging. */
  private keyRow = h('div', { class: 'graph-key' });
  private frameIn = h('input', { type: 'number', step: '1', title: '키의 프레임' }) as HTMLInputElement;
  private valueIn = h('input', { type: 'number', step: 'any', title: '키의 값' }) as HTMLInputElement;
  private drag: null | { pick: Pick | null; kind: 'move' | 'pan' | 'scrub' | 'box' | 'multi' | 'mscale'; mid?: Map<string, number>; picks?: { path: string; j: number; t: number }[]; at?: { path: string; j: number; i: number }[]; dt?: number; origs?: Map<string, Key[]>; x0: number; y0: number; orig?: Key[]; view?: GraphView['view']; moved: boolean } = null;

  constructor(private ed: Editor) {
    this.el.append(this.list, h('div', { class: 'graph-wrap' }, this.canvas));
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement!);
    this.bind();
    this.keyRow.append(h('label', {}, '프레임', this.frameIn), h('label', {}, '값', this.valueIn));
    this.frameIn.addEventListener('change', () => this.typeKey('frame'));
    this.valueIn.addEventListener('change', () => this.typeKey('value'));
  }

  private selPick(): Pick | null {
    const s = this.sel;
    const chan = s && this.chans.find((c) => c.path === s.path && c.j === s.j);
    return chan && chan.ref.keys[s!.i] ? { chan, i: s!.i, part: 'key' } : null;
  }

  /** Puts the typed frame or value on the picked key, through the same path as a drag so its handles ride along. */
  private typeKey(which: 'frame' | 'value') {
    const ed = this.ed, p = this.selPick();
    if (!p) return;
    const k = p.chan.ref.keys[p.i], n = Number(which === 'frame' ? this.frameIn.value : this.valueIn.value);
    if (!isFinite(n)) { this.syncKeyRow(); return; }
    const t = which === 'frame' ? Math.max(0, Math.round(n)) / ed.fps : tm(k), v = which === 'value' ? n : val(k, p.chan);
    if (which === 'value' && this.pickedKeys().length > 1) {
      // A typed value goes on every picked key, each keeping its handles' shape.
      ed.edit('키 여러 개 값', () => {
        for (const { chan, i } of this.pickedKeys()) {
          const ks = chan.ref.keys, kk = ks[i], o = chan.j * 4, prev = ks[i - 1], dv = n - val(kk, chan);
          kk[chan.field] = r4(n);
          if (Array.isArray(kk.curve) && kk.curve.length >= o + 4) kk.curve[o + 1] = r4(kk.curve[o + 1] + dv);
          if (prev && Array.isArray(prev.curve) && prev.curve.length >= o + 4) prev.curve[o + 3] = r4(prev.curve[o + 3] + dv);
        }
      });
      this.draw(); return;
    }
    if (which === 'frame' && this.pickedKeys().length > 1) { toast('프레임은 키 하나씩 바꿔요. 여러 키를 옮기려면 도프시트에서 끌어요.'); this.syncKeyRow(); return; }
    ed.begin();
    this.apply(p, t, v, structuredClone(p.chan.ref.keys), true);
    const nk = p.chan.ref.keys[p.i];
    if (which === 'frame' && Math.abs(tm(nk) - t) > EPS) toast('이웃 키 사이까지만 옮길 수 있어요.');
    ed.commit(which === 'frame' ? '키 프레임' : '키 값');
    ed.selKeys.clear(); ed.selKeys.add(p.chan.path + '@' + r4(tm(nk)));
    ed.setTime(tm(nk));
    this.draw();
  }

  private syncKeyRow() {
    const p = this.selPick();
    this.keyRow.style.display = p ? '' : 'none';
    if (!p) return;
    const k = p.chan.ref.keys[p.i];
    if (document.activeElement !== this.frameIn) this.frameIn.value = String(Math.round(tm(k) * this.ed.fps));
    if (document.activeElement !== this.valueIn) this.valueIn.value = String(r4(val(k, p.chan)));
  }

  /** Rebuilds the channel list from the selection: the selected bone or slot, else picked keys, else everything. */
  refresh() {
    const ed = this.ed, anim = ed.current;
    this.chans = [];
    clear(this.list);
    if (!anim) { this.list.append(h('div', { class: 'muted pad' }, '애니메이션을 고르세요.')); this.draw(); return; }
    let tls = timelines(anim).filter((t) => FIELDS[t.name]);
    const picked = new Set([...ed.selKeys].map((k) => k.slice(0, k.lastIndexOf('@'))));
    const s = ed.sel as any;
    const owner: string | null = !s ? null : s.kind === 'attachment' ? s.slot : s.name ?? null;
    if (owner && tls.some((t) => t.owner === owner)) tls = tls.filter((t) => t.owner === owner);
    else if (picked.size && tls.some((t) => picked.has(pathOf(t)))) tls = tls.filter((t) => picked.has(pathOf(t)));
    let n = 0;
    for (const ref of tls.slice(0, 24)) FIELDS[ref.name].forEach(([field, def], j) => {
      const axis = FIELDS[ref.name].length > 1 ? ' ' + (field === 'value' ? '' : field.replace(/^mix/, '')) : '';
      this.chans.push({ ref, j, field, def, label: `${ref.owner} ${NAMES[ref.name] ?? ref.name}${axis}`, color: PALETTE[n++ % PALETTE.length], path: pathOf(ref) });
    });
    for (const c of this.chans) {
      const id = c.path + '#' + c.j;
      const box = h('input', { type: 'checkbox', checked: !this.hidden.has(id) }) as HTMLInputElement;
      box.addEventListener('change', () => { box.checked ? this.hidden.delete(id) : this.hidden.add(id); this.draw(); });
      this.list.append(h('label', { class: 'graph-chan' }, box, h('span', { class: 'swatch', style: `background:${c.color}` }), c.label));
    }
    if (!this.chans.length) this.list.append(h('div', { class: 'muted pad' }, '숫자 키가 있는 타임라인이 여기 곡선으로 보여요. 뼈나 키를 고르세요.'));
    this.list.append(h('div', { class: 'row graph-tools' },
      button('맞춤', () => { this.fit(); this.draw(); }, { title: '보이는 곡선이 다 들어오게 (Shift+클릭이나 빈 곳 Shift+끌기로 키 여러 개 고르기)' }),
      button('부드럽게', () => this.smooth(false), { title: '고른 키(없으면 보이는 모든 키)의 기울기를 앞뒤 키에 맞춰 매끈하게' }),
      button('평평하게', () => this.smooth(false, true), { title: '고른 키(없으면 보이는 모든 키)의 기울기를 수평으로: 그 키에서 잠깐 멈췄다 가는 느낌' }),
      button('직선', () => this.smooth(true), { title: '고른 키에서 나가는 구간을 직선으로' }),
      button('크게', () => this.scaleBy(1.25), { title: '고른 키(없으면 보이는 모든 키)의 움직임을 가운데 값에서 1.25배로 키워요. 키 여러 개를 고르고 Alt+위아래로 끌어도 돼요' }),
      button('작게', () => this.scaleBy(0.8), { title: '고른 키(없으면 보이는 모든 키)의 움직임을 가운데 값 쪽으로 0.8배로 줄여요' })), this.keyRow);
    const sig = ed.anim + '|' + this.chans.map((c) => c.path).join(',');
    if (sig !== this.fitted) { this.fitted = sig; this.multi = []; this.fit(); }
    this.draw();
  }

  private visible() { return this.chans.filter((c) => !this.hidden.has(c.path + '#' + c.j)); }

  private fit() {
    const ed = this.ed, cs = this.visible();
    let v0 = Infinity, v1 = -Infinity;
    for (const c of cs) for (let i = 0; i < c.ref.keys.length; i++) {
      const k = c.ref.keys[i];
      v0 = Math.min(v0, val(k, c)); v1 = Math.max(v1, val(k, c));
      const cv = k.curve;
      if (Array.isArray(cv) && cv.length >= c.j * 4 + 4) { v0 = Math.min(v0, cv[c.j * 4 + 1], cv[c.j * 4 + 3]); v1 = Math.max(v1, cv[c.j * 4 + 1], cv[c.j * 4 + 3]); }
    }
    if (!isFinite(v0)) { v0 = -1; v1 = 1; }
    const pad = Math.max((v1 - v0) * 0.12, 0.05);
    this.view = { t0: -0.02 * Math.max(ed.duration, 0.5), t1: Math.max(ed.duration, 0.5) * 1.04, v0: v0 - pad, v1: v1 + pad };
  }

  // ---------- coordinates ----------
  private size() { const p = this.canvas.parentElement!; return { w: p.clientWidth, hgt: p.clientHeight }; }
  private X(t: number) { const { w } = this.size(), v = this.view; return ((t - v.t0) / (v.t1 - v.t0)) * w; }
  private Y(val: number) { const { hgt } = this.size(), v = this.view; return hgt - ((val - v.v0) / (v.v1 - v.v0)) * hgt; }
  private T(x: number) { const { w } = this.size(), v = this.view; return v.t0 + (x / w) * (v.t1 - v.t0); }
  private V(y: number) { const { hgt } = this.size(), v = this.view; return v.v0 + ((hgt - y) / hgt) * (v.v1 - v.v0); }

  /** Handle positions of segment i (key i → i+1) for a channel; linear segments get their implied thirds. */
  private handles(c: Chan, i: number): [number, number, number, number] | null {
    const ks = c.ref.keys, a = ks[i], b = ks[i + 1];
    if (!b || a.curve === 'stepped') return null;
    const cv = a.curve, o = c.j * 4;
    if (Array.isArray(cv) && cv.length >= o + 4) return [cv[o], cv[o + 1], cv[o + 2], cv[o + 3]];
    const t0 = tm(a), t1 = tm(b), v0 = val(a, c), v1 = val(b, c);
    return [t0 + (t1 - t0) / 3, v0 + (v1 - v0) / 3, t0 + ((t1 - t0) * 2) / 3, v0 + ((v1 - v0) * 2) / 3];
  }

  // ---------- drawing ----------
  draw() {
    const c = this.canvas, { w, hgt } = this.size();
    if (!w || !hgt) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); c.style.width = w + 'px'; c.style.height = hgt + 'px'; }
    const g = c.getContext('2d')!, ed = this.ed, fps = ed.fps, v = this.view;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#1a1c22'; g.fillRect(0, 0, w, hgt);
    // Grid: frames across, values up.
    g.font = '10px sans-serif'; g.textBaseline = 'top';
    const fpx = (this.X(1 / fps) - this.X(0));
    let fstep = 1; while (fstep * fpx < 40) fstep *= fstep % 3 === 0 ? 2 : fstep === 1 ? 5 : 2;
    for (let f = Math.ceil((v.t0 * fps) / fstep) * fstep; f / fps < v.t1; f += fstep) {
      const x = Math.round(this.X(f / fps)) + 0.5;
      g.fillStyle = '#262932'; g.fillRect(x, 0, 1, hgt); g.fillStyle = '#6d7383'; g.fillText(String(f), x + 2, 2);
    }
    const span = v.v1 - v.v0, raw = span / 6, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const vstep = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    g.textBaseline = 'bottom';
    for (let y = Math.ceil(v.v0 / vstep) * vstep; y <= v.v1; y += vstep) {
      const py = Math.round(this.Y(y)) + 0.5;
      g.fillStyle = Math.abs(y) < vstep / 1000 ? '#3d4250' : '#23262e'; g.fillRect(0, py, w, 1);
      g.fillStyle = '#6d7383'; g.fillText(String(Math.round(y * 1000) / 1000), 2, py - 1);
    }
    if (ed.duration > 0) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(this.X(ed.duration), 0, w, hgt); }
    // Curves.
    for (const ch of this.visible()) {
      const ks = ch.ref.keys;
      if (!ks.length) continue;
      g.strokeStyle = ch.color; g.lineWidth = 1.6;
      g.setLineDash([3, 4]); g.beginPath();
      g.moveTo(0, this.Y(val(ks[0], ch))); g.lineTo(this.X(tm(ks[0])), this.Y(val(ks[0], ch)));
      g.moveTo(this.X(tm(ks[ks.length - 1])), this.Y(val(ks[ks.length - 1], ch))); g.lineTo(w, this.Y(val(ks[ks.length - 1], ch)));
      g.stroke(); g.setLineDash([]);
      g.beginPath(); g.moveTo(this.X(tm(ks[0])), this.Y(val(ks[0], ch)));
      for (let i = 0; i + 1 < ks.length; i++) {
        const a = ks[i], b = ks[i + 1];
        if (a.curve === 'stepped') { g.lineTo(this.X(tm(b)), this.Y(val(a, ch))); g.lineTo(this.X(tm(b)), this.Y(val(b, ch))); continue; }
        const cv = a.curve, o = ch.j * 4;
        if (Array.isArray(cv) && cv.length >= o + 4) g.bezierCurveTo(this.X(cv[o]), this.Y(cv[o + 1]), this.X(cv[o + 2]), this.Y(cv[o + 3]), this.X(tm(b)), this.Y(val(b, ch)));
        else g.lineTo(this.X(tm(b)), this.Y(val(b, ch)));
      }
      g.stroke();
      ks.forEach((k, i) => {
        const x = this.X(tm(k)), y = this.Y(val(k, ch));
        const isSel = this.sel?.path === ch.path && this.sel.j === ch.j && this.sel.i === i;
        const picked = ed.selKeys.has(ch.path + '@' + r4(tm(k)));
        const inMulti = this.inMulti(ch, i);
        g.fillStyle = isSel ? '#ffffff' : inMulti || picked ? '#ffd24a' : ch.color;
        g.fillRect(x - 3.5, y - 3.5, 7, 7);
        if (inMulti) { g.strokeStyle = '#ffffff'; g.lineWidth = 1; g.strokeRect(x - 5, y - 5, 10, 10); }
        if (isSel) {
          // Tangent handles of the segments on each side.
          const out = this.handles(ch, i), inn = i > 0 ? this.handles(ch, i - 1) : null;
          g.strokeStyle = '#ffffffaa'; g.lineWidth = 1;
          for (const [hx, hy] of [inn && [inn[2], inn[3]], out && [out[0], out[1]]].filter(Boolean) as [number, number][]) {
            g.beginPath(); g.moveTo(x, y); g.lineTo(this.X(hx), this.Y(hy)); g.stroke();
            g.beginPath(); g.arc(this.X(hx), this.Y(hy), 4, 0, 7); g.fillStyle = '#ffffff'; g.fill();
          }
        }
      });
    }
    this.syncKeyRow();
    if (this.box) { const b = this.box; g.strokeStyle = 'rgba(140,200,255,0.9)'; g.fillStyle = 'rgba(140,200,255,0.08)'; g.setLineDash([4, 3]); g.fillRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); g.strokeRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); g.setLineDash([]); }
    // Playhead.
    const px = this.X(ed.time);
    g.fillStyle = '#ff5a5a'; g.fillRect(Math.round(px), 0, 1.5, hgt);
  }

  // ---------- picking and editing ----------
  private pick(x: number, y: number): Pick | null {
    let best: Pick | null = null, bd = 7;
    const near = (px: number, py: number) => Math.hypot(this.X(px) - x, this.Y(py) - y);
    const s = this.sel;
    if (s) {
      const ch = this.chans.find((c) => c.path === s.path && c.j === s.j);
      if (ch) {
        const out = this.handles(ch, s.i), inn = s.i > 0 ? this.handles(ch, s.i - 1) : null;
        if (out && near(out[0], out[1]) < bd) { bd = near(out[0], out[1]); best = { chan: ch, i: s.i, part: 'out' }; }
        if (inn && near(inn[2], inn[3]) < bd) { bd = near(inn[2], inn[3]); best = { chan: ch, i: s.i, part: 'in' }; }
      }
    }
    for (const ch of this.visible()) ch.ref.keys.forEach((k, i) => {
      const d = near(tm(k), val(k, ch));
      if (d < bd) { bd = d; best = { chan: ch, i, part: 'key' }; }
    });
    return best;
  }

  /** Turns a linear segment into a bezier with the same shape on every channel, so one handle can move. */
  private ensureCurve(ref: TimelineRef, i: number) {
    const ks = ref.keys, a = ks[i], b = ks[i + 1];
    if (!b || a.curve === 'stepped' || Array.isArray(a.curve)) return;
    const out: number[] = [], t0 = tm(a), t1 = tm(b);
    FIELDS[ref.name].forEach(([f, d]) => {
      const c = { field: f, def: d } as Chan, v0 = val(a, c), v1 = val(b, c);
      out.push(t0 + (t1 - t0) / 3, v0 + (v1 - v0) / 3, t0 + ((t1 - t0) * 2) / 3, v0 + ((v1 - v0) * 2) / 3);
    });
    a.curve = out.map(r4);
  }

  private apply(p: Pick, t: number, v: number, orig: Key[], snap: boolean) {
    const ed = this.ed, ref = p.chan.ref, ks = ref.keys, o = p.chan.j * 4;
    ks.splice(0, ks.length, ...structuredClone(orig));
    const k = ks[p.i];
    if (p.part === 'key') {
      // Value: move the key and both handles touching it so the shape rides along.
      const dv = v - val(k, p.chan);
      k[p.chan.field] = r4(v);
      if (Array.isArray(k.curve) && k.curve.length >= o + 4) k.curve[o + 1] = r4(k.curve[o + 1] + dv);
      const prev = ks[p.i - 1];
      if (prev && Array.isArray(prev.curve) && prev.curve.length >= o + 4) prev.curve[o + 3] = r4(prev.curve[o + 3] + dv);
      // Time: snapped to frames, kept between its neighbours; handle times scale with their spans.
      const fps = ed.fps, t0 = tm(k);
      let nt = snap ? Math.round(t * fps) / fps : t;
      const lo = prev ? tm(prev) + 1 / fps : 0, next = ks[p.i + 1], hi = next ? tm(next) - 1 / fps : Infinity;
      nt = Math.max(lo, Math.min(hi, nt));
      if (Math.abs(nt - t0) > EPS && (!prev || lo <= hi)) {
        if (prev && Array.isArray(prev.curve)) { const tp = tm(prev), f = (nt - tp) / (t0 - tp || 1); for (let q = 0; q < prev.curve.length; q += 2) prev.curve[q] = r4(tp + (prev.curve[q] - tp) * f); }
        if (next && Array.isArray(k.curve)) { const tn = tm(next), f = (tn - nt) / (tn - t0 || 1); for (let q = 0; q < k.curve.length; q += 2) k.curve[q] = r4(nt + (k.curve[q] - t0) * f); }
        k.time = r4(nt);
        if (!k.time) delete k.time;
      }
    } else {
      // A handle stays inside its segment in time.
      const i = p.part === 'out' ? p.i : p.i - 1;
      this.ensureCurve(ref, i);
      const a = ks[i], b = ks[i + 1], cv = a.curve as number[];
      const ct = Math.max(tm(a), Math.min(tm(b), t));
      if (p.part === 'out') { cv[o] = r4(ct); cv[o + 1] = r4(v); } else { cv[o + 2] = r4(ct); cv[o + 3] = r4(v); }
    }
    ed.pose(); ed.emit('pose');
  }

  /** Smooth (or straighten) tangents of the selected key, else of every key on the shown channels. */
  private smooth(straight: boolean, flat = false) {
    const ed = this.ed;
    const s = this.sel;
    const targets = s ? this.chans.filter((c) => c.path === s.path && c.j === s.j).map((c) => ({ c, only: s.i })) : this.visible().map((c) => ({ c, only: -1 }));
    if (!targets.length) { toast('곡선이 없어요.'); return; }
    ed.edit(straight ? '직선' : flat ? '평평하게' : '부드럽게', () => {
      for (const { c, only } of targets) {
        const ks = c.ref.keys, o = c.j * 4;
        for (let i = 0; i < ks.length; i++) {
          if (only >= 0 && i !== only) continue;
          if (straight) { if (ks[i + 1]) { if (only >= 0 && FIELDS[c.ref.name].length > 1) { this.ensureCurve(c.ref, i); const a = ks[i], b = ks[i + 1], cv = a.curve as number[], v0 = val(a, c), v1 = val(b, c), t0 = tm(a), t1 = tm(b); cv[o] = r4(t0 + (t1 - t0) / 3); cv[o + 1] = r4(v0 + (v1 - v0) / 3); cv[o + 2] = r4(t0 + ((t1 - t0) * 2) / 3); cv[o + 3] = r4(v0 + ((v1 - v0) * 2) / 3); } else delete ks[i].curve; } continue; }
          const prev = ks[i - 1], next = ks[i + 1], k = ks[i];
          // Flat at the ends and at peaks, otherwise the slope through the neighbours (Catmull-Rom).
          let slope = 0;
          if (prev && next && !flat) {
            const a = val(prev, c), b = val(k, c), d = val(next, c);
            if ((b - a) * (d - b) > 0) slope = (d - a) / (tm(next) - tm(prev) || 1);
          }
          if (next) { this.ensureCurve(c.ref, i); const cv = k.curve as number[], dt = (tm(next) - tm(k)) / 3; cv[o] = r4(tm(k) + dt); cv[o + 1] = r4(val(k, c) + slope * dt); }
          if (prev) { this.ensureCurve(c.ref, i - 1); const cv = prev.curve as number[], dt = (tm(k) - tm(prev)) / 3; cv[o + 2] = r4(tm(k) - dt); cv[o + 3] = r4(val(k, c) - slope * dt); }
        }
      }
    });
  }

  private inMulti(ch: Chan, i: number) { return this.multi.some((m) => m.path === ch.path && m.j === ch.j && m.i === i); }

  /** All picked keys as channel and index, the primary one included, skipping any whose channel is gone. */
  private pickedKeys(): { chan: Chan; i: number }[] {
    const all = [...this.multi]; const s = this.sel;
    if (s && !all.some((m) => m.path === s.path && m.j === s.j && m.i === s.i)) all.push(s);
    const out: { chan: Chan; i: number }[] = [];
    for (const m of all) { const chan = this.chans.find((c) => c.path === m.path && c.j === m.j); if (chan && chan.ref.keys[m.i]) out.push({ chan, i: m.i }); }
    return out;
  }

  private syncSelKeys() {
    const ed = this.ed;
    ed.selKeys.clear();
    for (const { chan, i } of this.pickedKeys()) ed.selKeys.add(chan.path + '@' + r4(tm(chan.ref.keys[i])));
  }

  /** Moves the value of every picked key by dv, carrying the handles that touch each key, from the keys as they were. */
  private applyMulti(dv: number, origs: Map<string, Key[]>, dt = 0) {
    for (const [path, orig] of origs) { const ch = this.chans.find((c) => c.path === path)!; ch.ref.keys.splice(0, ch.ref.keys.length, ...structuredClone(orig)); }
    const picked = this.pickedKeys();
    for (const { chan, i } of picked) {
      const ks = chan.ref.keys, k = ks[i], o = chan.j * 4, prev = ks[i - 1];
      k[chan.field] = r4(val(k, chan) + dv);
      if (Array.isArray(k.curve) && k.curve.length >= o + 4) k.curve[o + 1] = r4(k.curve[o + 1] + dv);
      if (prev && Array.isArray(prev.curve) && prev.curve.length >= o + 4) prev.curve[o + 3] = r4(prev.curve[o + 3] + dv);
    }
    if (Math.abs(dt) > EPS) {
      // Time: whole keys move, curves and all, the way the dopesheet moves them (a key they land on is replaced).
      const byPath = new Map<string, { ref: TimelineRef; times: Set<number> }>();
      for (const { chan, i } of picked) { const e = byPath.get(chan.path) ?? { ref: chan.ref, times: new Set<number>() }; e.times.add(tm(chan.ref.keys[i])); byPath.set(chan.path, e); }
      for (const { ref, times } of byPath.values()) moveKeys(ref.keys, ref.name, [...times], dt);
    }
    this.ed.pose(); this.ed.emit('pose');
  }

  /** After keys moved in time, points the picked set at the same keys by their new times. */
  private repick(picks: { path: string; j: number; t: number }[], dt: number) {
    this.multi = [];
    for (const m of picks) {
      const ch = this.chans.find((c) => c.path === m.path && c.j === m.j);
      const i = ch ? ch.ref.keys.findIndex((k) => Math.abs(tm(k) - Math.max(0, m.t + dt)) < EPS) : -1;
      if (i >= 0) this.multi.push({ path: m.path, j: m.j, i });
    }
    const last = this.multi[this.multi.length - 1];
    this.sel = last ? { ...last } : null;
    this.syncSelKeys();
  }

  /** The picked keys as values to scale, or every key on the shown channels when none or one is picked. */
  private valueRefs(): ValueRef[] {
    const picked = this.pickedKeys();
    const src = picked.length > 1 ? picked : this.visible().flatMap((chan) => chan.ref.keys.map((_, i) => ({ chan, i })));
    return src.map(({ chan, i }) => ({ keys: chan.ref.keys, i, j: chan.j, field: chan.field, def: chan.def }));
  }

  private scaleBy(f: number) {
    const refs = this.valueRefs();
    if (!refs.length) { toast('곡선이 없어요.'); return; }
    this.ed.edit(f > 1 ? '움직임 키우기' : '움직임 줄이기', () => scaleValues(refs, f));
    this.draw();
  }

  private bind() {
    const c = this.canvas, ed = this.ed;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const f = e.deltaY < 0 ? 1 / 1.2 : 1.2, v = this.view;
      if (e.ctrlKey || e.metaKey || e.shiftKey) { const t = this.T(e.offsetX); v.t0 = t + (v.t0 - t) * f; v.t1 = t + (v.t1 - t) * f; }
      else { const y = this.V(e.offsetY); v.v0 = y + (v.v0 - y) * f; v.v1 = y + (v.v1 - y) * f; }
      this.draw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      if (e.button === 1 || e.button === 2) { this.drag = { pick: null, kind: 'pan', x0: e.offsetX, y0: e.offsetY, view: { ...this.view }, moved: false }; return; }
      const p = this.pick(e.offsetX, e.offsetY);
      if (!p && e.shiftKey) { this.box = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY }; this.drag = { pick: null, kind: 'box', x0: e.offsetX, y0: e.offsetY, moved: false }; return; }
      if (p?.part === 'key' && e.shiftKey) {
        // Shift+click adds or drops a key from the picked set.
        const cur = this.sel;
        if (cur && !this.multi.some((m) => m.path === cur.path && m.j === cur.j && m.i === cur.i)) this.multi.push(cur);
        const at = this.multi.findIndex((m) => m.path === p.chan.path && m.j === p.chan.j && m.i === p.i);
        if (at >= 0) { this.multi.splice(at, 1); this.sel = this.multi[this.multi.length - 1] ?? null; }
        else { this.multi.push({ path: p.chan.path, j: p.chan.j, i: p.i }); this.sel = { path: p.chan.path, j: p.chan.j, i: p.i }; }
        this.syncSelKeys(); this.draw(); return;
      }
      if (p?.part === 'key' && this.multi.length > 1 && this.inMulti(p.chan, p.i)) {
        const origs = new Map<string, Key[]>();
        for (const { chan } of this.pickedKeys()) if (!origs.has(chan.path)) origs.set(chan.path, structuredClone(chan.ref.keys));
        this.sel = { path: p.chan.path, j: p.chan.j, i: p.i };
        ed.begin();
        const picks = this.pickedKeys().map(({ chan, i }) => ({ path: chan.path, j: chan.j, t: tm(chan.ref.keys[i]) }));
        const at = this.pickedKeys().map(({ chan, i }) => ({ path: chan.path, j: chan.j, i }));
        this.drag = { pick: p, kind: e.altKey ? 'mscale' : 'multi', x0: e.offsetX, y0: e.offsetY, origs, moved: false, mid: e.altKey ? pivots(this.valueRefs()) : undefined, picks, at, dt: 0 };
        this.draw(); return;
      }
      this.multi = [];
      if (!p) { this.sel = null; this.drag = { pick: null, kind: 'scrub', x0: e.offsetX, y0: e.offsetY, moved: false }; ed.setTime(Math.max(0, this.T(e.offsetX))); return; }
      if (p.part === 'key') {
        this.sel = { path: p.chan.path, j: p.chan.j, i: p.i };
        ed.selKeys.clear(); ed.selKeys.add(p.chan.path + '@' + r4(tm(p.chan.ref.keys[p.i])));
        ed.setTime(tm(p.chan.ref.keys[p.i]));
      }
      ed.begin();
      this.drag = { pick: p, kind: 'move', x0: e.offsetX, y0: e.offsetY, orig: structuredClone(p.chan.ref.keys), moved: false };
      this.draw();
    });
    c.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      d.moved = true;
      if (d.kind === 'pan') {
        const v = d.view!, dt = ((e.offsetX - d.x0) / this.size().w) * (v.t1 - v.t0), dv = ((e.offsetY - d.y0) / this.size().hgt) * (v.v1 - v.v0);
        this.view = { t0: v.t0 - dt, t1: v.t1 - dt, v0: v.v0 + dv, v1: v.v1 + dv }; this.draw(); return;
      }
      if (d.kind === 'scrub') { ed.setTime(Math.max(0, this.T(e.offsetX))); return; }
      if (d.kind === 'box') { this.box!.x1 = e.offsetX; this.box!.y1 = e.offsetY; this.draw(); return; }
      if (d.kind === 'multi') {
        // Across moves them in time by whole frames (never before frame 0), Shift keeps them where they are in time.
        const fps = ed.fps, minT = Math.min(...d.picks!.map((m) => m.t));
        let dt = e.shiftKey ? 0 : Math.round((this.T(e.offsetX) - this.T(d.x0)) * fps) / fps;
        dt = Math.max(dt, -minT);
        this.multi = d.at!.map((m) => ({ ...m })); this.sel = null;
        this.applyMulti(this.V(e.offsetY) - this.V(d.y0), d.origs!, dt); d.dt = dt;
        this.repick(d.picks!, dt);
        this.draw(); return;
      }
      if (d.kind === 'mscale') {
        // Up makes the motion bigger, down smaller: 100 px doubles or halves it.
        this.applyMulti(0, d.origs!);
        scaleValues(this.valueRefs(), Math.pow(2, (d.y0 - e.offsetY) / 100), d.mid);
        ed.pose(); ed.emit('pose'); this.draw(); return;
      }
      const p = d.pick!;
      // Shift locks to value only, so a key can't slide in time by accident.
      const k0 = d.orig![p.i];
      const t = e.shiftKey && p.part === 'key' ? tm(k0) : this.T(e.offsetX);
      this.apply(p, t, this.V(e.offsetY), d.orig!, true);
      if (p.part === 'key') { const k = p.chan.ref.keys[p.i]; ed.selKeys.clear(); ed.selKeys.add(p.chan.path + '@' + r4(tm(k))); }
      this.draw();
    });
    c.addEventListener('pointerup', () => {
      const d = this.drag;
      this.drag = null;
      if (d?.kind === 'box') {
        const b = this.box!; this.box = null;
        const [xa, xb, ya, yb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
        for (const ch of this.visible()) ch.ref.keys.forEach((k, i) => {
          const x = this.X(tm(k)), y = this.Y(val(k, ch));
          if (x >= xa && x <= xb && y >= ya && y <= yb && !this.inMulti(ch, i)) this.multi.push({ path: ch.path, j: ch.j, i });
        });
        if (this.multi.length) { const last = this.multi[this.multi.length - 1]; this.sel = { ...last }; }
        this.syncSelKeys(); this.draw();
        if (this.multi.length) toast(`키 ${this.multi.length}개를 골랐어요. 하나를 위아래로 끌면 모두 같이 움직여요.`);
        return;
      }
      if (d?.kind === 'multi' || d?.kind === 'mscale') { ed.commit(d.kind === 'multi' ? '키 여러 개 값' : '움직임 크기'); return; }
      if (d?.kind === 'move') {
        // Refs point into the document, so the edit is already there: just record it.
        ed.commit(d.pick!.part === 'key' ? '키 옮기기' : '곡선 손잡이');
        if (d.pick!.part === 'key') ed.setTime(tm(d.pick!.chan.ref.keys[d.pick!.i] ?? {}));
      }
    });
  }
}
