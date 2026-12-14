// Images panel (drag onto the stage to make a slot) and the draw order panel.

import { josa } from '../model/korean';
import { addImageSlot, moveSlot } from '../model/ops';
import { offsetsFromDrawOrder } from '../pose/skeleton';
import type { Editor } from './state';
import { button, clear, h, toast } from './ui';
import { cleanPins, referenceDialog, sheetDialog } from './sheet';
import type { Viewport } from './viewport';

export class ImagesPanel {
  el = h('div', { class: 'panel images' });
  private body = h('div', { class: 'img-grid' });
  constructor(private ed: Editor, private vp: Viewport, onImport: () => void) {
    this.el.append(h('div', { class: 'panel-head' }, '이미지', h('span', { class: 'grow' }), button('넣기…', onImport, { title: 'PNG·PSD·아틀라스·스파인 파일' })), this.body);
    ed.on((why) => { if (why === 'images' || why === 'load' || why.startsWith('doc:psd') || why === 'doc:undo' || why === 'doc:redo') this.render(); });
    this.render();
    // Dropping an image card on the stage.
    vp.el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('text/x-image')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    vp.el.addEventListener('drop', (e) => {
      const name = e.dataTransfer?.getData('text/x-image');
      if (!name) return;
      e.preventDefault(); e.stopPropagation();
      const r = vp.el.getBoundingClientRect();
      this.place(name, vp.toWorld(e.clientX - r.left, e.clientY - r.top));
    });
  }

  place(name: string, world?: [number, number]) {
    const ed = this.ed, img = ed.images.get(name);
    if (!img) return;
    if (ed.mode !== 'setup') { ed.setMode('setup'); }
    const bone = ed.sel?.kind === 'bone' ? ed.sel.name : ed.doc.bones[0].name;
    let slot = '';
    ed.edit('이미지 배치', () => { slot = addImageSlot(ed.doc, ed.sk, bone, name, img.w, img.h, world); });
    ed.select({ kind: 'slot', name: slot });
    toast(`"${bone}" 뼈에 슬롯 "${slot}"${josa(slot, '을', '를')} 만들었어요.`);
  }

  render() {
    const ed = this.ed;
    clear(this.body);
    if (!ed.images.size) { this.body.append(h('div', { class: 'muted pad' }, 'PNG나 PSD를 이 창에 끌어다 놓거나 "넣기…"를 누르세요.')); return; }
    const used = new Set<string>();
    for (const sk of ed.doc.skins ?? []) for (const atts of Object.values(sk.attachments ?? {})) for (const [k, a] of Object.entries(atts)) used.add(((a as any).path ?? (a as any).name ?? k) as string);
    for (const [n, e] of ed.images) {
      const c = h('canvas', { width: 56, height: 56 }) as HTMLCanvasElement;
      const s = Math.min(56 / e.w, 56 / e.h, 1);
      c.getContext('2d')!.drawImage(e.canvas, (56 - e.w * s) / 2, (56 - e.h * s) / 2, e.w * s, e.h * s);
      const card = h('div', { class: 'img-card' + (used.has(n) ? ' used' : ''), title: `${n} (${e.w}×${e.h})\n화면으로 끌어다 놓거나 더블클릭하면 선택한 뼈에 붙어요. 오른쪽 클릭: 부품 시트 자르기, 핀 지우기, 밑그림`, draggable: true }, c, h('span', {}, n.split('/').pop()!));
      card.addEventListener('dragstart', (ev) => { ev.dataTransfer!.setData('text/x-image', n); ev.dataTransfer!.effectAllowed = 'copy'; });
      card.addEventListener('dblclick', () => this.place(n));
      card.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.menu(n, ev.clientX, ev.clientY); });
      this.body.append(card);
    }
    void this.vp;
  }

  private menu(name: string, x: number, y: number) {
    document.querySelector('.ctx-menu')?.remove();
    const close = () => m.remove();
    const item = (label: string, fn: () => void) => button(label, () => { close(); fn(); });
    const m = h('div', { class: 'ctx-menu' },
      item('부품 시트 자르기…', () => sheetDialog(this.ed, name)),
      item('핀·점 지우기', () => { const n = cleanPins(this.ed, name); toast(n ? `작은 조각 ${n}픽셀을 지웠어요.` : '지울 작은 조각이 없어요.'); }),
      item('밑그림으로 깔기…', () => referenceDialog(this.ed, name)),
      item('선택한 뼈에 붙이기', () => this.place(name)));
    m.style.left = x + 'px'; m.style.top = y + 'px';
    document.body.append(m);
    setTimeout(() => window.addEventListener('pointerdown', (e) => { if (!m.contains(e.target as Node)) close(); }, { once: true }));
  }
}

/** Setup draw order, or the keyed draw order at the current time in animate mode. */
export class DrawOrderPanel {
  el = h('div', { class: 'panel draworder' });
  private body = h('div', { class: 'list' });
  constructor(private ed: Editor) {
    this.el.append(h('div', { class: 'panel-head' }, '그리는 순서', h('span', { class: 'grow muted' }, '위가 앞')), this.body);
    ed.on((why) => { if (why !== 'pose' && !(why === 'time' && ed.playing)) this.render(); });
    this.render();
  }

  render() {
    const ed = this.ed;
    clear(this.body);
    const anim = ed.mode === 'animate' && ed.current;
    const order = (anim ? ed.sk.drawOrder : ed.sk.slots).map((s) => s.data.name);
    const top = [...order].reverse();
    // In animate mode, slots that sit somewhere other than their setup place at this time are marked.
    const moved = new Set(anim ? offsetsFromDrawOrder(ed.sk.slots.map((s) => s.data.name), order).map((o) => o.slot) : []);
    top.forEach((n, i) => {
      const sel = ed.sel?.kind === 'slot' && ed.sel.name === n;
      const row = h('div', { class: 'list-row' + (sel ? ' sel' : '') + (moved.has(n) ? ' moved' : ''), draggable: true, title: moved.has(n) ? '이 슬롯을 셋업 자리에서 옮겼어요' : '' },
        h('span', { class: 'grow', onclick: () => ed.select({ kind: 'slot', name: n }) }, n),
        button('▲', () => this.move(n, +1), { title: '앞으로' }),
        button('▼', () => this.move(n, -1), { title: '뒤로' }));
      row.addEventListener('dragstart', (e) => e.dataTransfer!.setData('text/x-order', n));
      row.addEventListener('dragover', (e) => { if (e.dataTransfer!.types.includes('text/x-order')) e.preventDefault(); });
      row.addEventListener('drop', (e) => { const m = e.dataTransfer!.getData('text/x-order'); if (m && m !== n) this.moveTo(m, order.length - 1 - i); });
      this.body.append(row);
    });
    if (anim) {
      const a = ed.current!, t = Math.round(ed.time * 1e4) / 1e4;
      const here = a.drawOrder?.findIndex((q) => Math.abs((q.time ?? 0) - t) < 1e-4) ?? -1;
      const tools = h('div', { class: 'row' },
        button('셋업 순서로', () => this.keySetup(), { title: '지금 시간에 셋업 순서 키를 넣어요 (앞에서 바꾼 순서를 여기서 되돌릴 때)' }),
        here >= 0 ? button('이 시간 키 지우기', () => ed.edit('순서 키 지우기', () => { a.drawOrder!.splice(here, 1); if (!a.drawOrder!.length) delete a.drawOrder; })) : null);
      this.body.prepend(h('div', { class: 'info' }, '애니메이션 모드: 바꾸면 지금 시간에 순서 키가 들어가요. 옮긴 슬롯은 색으로 보여요.'), tools);
    }
  }

  private keySetup() {
    const ed = this.ed, a = ed.current!;
    const t = Math.round(ed.time * 1e4) / 1e4;
    ed.edit('순서 키', () => {
      a.drawOrder ??= [];
      const k = a.drawOrder.find((q) => Math.abs((q.time ?? 0) - t) < 1e-4);
      if (k) delete k.offsets;
      else { a.drawOrder.push(t ? { time: t } : {}); a.drawOrder.sort((p, q) => (p.time ?? 0) - (q.time ?? 0)); }
    });
  }

  private move(name: string, dir: number) {
    const ed = this.ed;
    const order = (ed.mode === 'animate' && ed.current ? ed.sk.drawOrder : ed.sk.slots).map((s) => s.data.name);
    const i = order.indexOf(name), j = i + dir;
    if (j < 0 || j >= order.length) return;
    this.moveTo(name, j);
  }

  private moveTo(name: string, index: number) {
    const ed = this.ed;
    if (ed.mode === 'animate' && ed.current) {
      const order = ed.sk.drawOrder.map((s) => s.data.name).filter((n) => n !== name);
      order.splice(index, 0, name);
      const setup = ed.sk.slots.map((s) => s.data.name);
      const offsets = offsetsFromDrawOrder(setup, order);
      ed.edit('순서 키', () => {
        const a = ed.current!; a.drawOrder ??= [];
        const t = Math.round(ed.time * 1e4) / 1e4;
        const k = a.drawOrder.find((q) => Math.abs((q.time ?? 0) - t) < 1e-4);
        if (k) { if (offsets.length) k.offsets = offsets; else delete k.offsets; }
        else { a.drawOrder.push({ ...(t ? { time: t } : {}), ...(offsets.length ? { offsets } : {}) }); a.drawOrder.sort((p, q) => (p.time ?? 0) - (q.time ?? 0)); }
      });
    } else ed.edit('그리는 순서', () => moveSlot(ed.doc, name, index));
  }
}
