import { evalNumber } from '../model/expr';
import { folderGroups } from '../model/folders';
// Tiny DOM helpers.

type Attrs = Record<string, unknown> & { class?: string; style?: string };
type Child = Node | string | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, children);
  return el;
}
function add(el: HTMLElement, c: Child) {
  if (c === null || c === undefined || c === false) return;
  if (Array.isArray(c)) { for (const x of c) add(el, x); return; }
  el.append(typeof c === 'string' ? document.createTextNode(c) : c);
}


export function clear(el: HTMLElement) { while (el.firstChild) el.removeChild(el.firstChild); }

/** Number input that commits on Enter/blur and drags on its label. */
export function numField(label: string, value: number, onSet: (v: number) => void, opts: { step?: number; min?: number; max?: number; digits?: number; title?: string } = {}) {
  const digits = opts.digits ?? 2;
  const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'num', value: fmt(value, digits), title: '계산식도 돼요: 10+5, 앞에 +10·*2·/2를 쓰면 지금 값에서 더하고 곱해요' }) as HTMLInputElement;
  const commit = () => { let v = evalNumber(inp.value, value) ?? NaN; if (!isFinite(v)) { inp.value = fmt(value, digits); return; } if (opts.min !== undefined) v = Math.max(opts.min, v); if (opts.max !== undefined) v = Math.min(opts.max, v); if (v !== value) onSet(v); };
  inp.addEventListener('change', commit);
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') inp.blur();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const cur = evalNumber(inp.value, value) ?? value, d = (opts.step ?? 1) * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
      inp.value = fmt(cur + d, digits); commit(); value = cur + d;
    }
  });
  const lab = h('span', { class: 'lab', title: opts.title ?? '라벨을 좌우로 끌어서 값을 바꿀 수 있어요' }, label);
  lab.addEventListener('pointerdown', (e) => {
    const x0 = e.clientX, v0 = value;
    lab.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { const v = v0 + (ev.clientX - x0) * (opts.step ?? 1) * (ev.shiftKey ? 0.1 : 1); inp.value = fmt(v, digits); };
    const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); commit(); };
    lab.addEventListener('pointermove', mv); lab.addEventListener('pointerup', up);
  });
  return h('label', { class: 'field' }, lab, inp);
}

export function textField(label: string, value: string, onSet: (v: string) => void) {
  const inp = h('input', { type: 'text', value }) as HTMLInputElement;
  inp.addEventListener('change', () => { if (inp.value !== value) onSet(inp.value); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
  return h('label', { class: 'field' }, h('span', { class: 'lab' }, label), inp);
}

export function selectField(label: string, value: string, options: [string, string][], onSet: (v: string) => void) {
  const sel = h('select', {}, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))) as HTMLSelectElement;
  sel.addEventListener('change', () => onSet(sel.value));
  return h('label', { class: 'field' }, h('span', { class: 'lab' }, label), sel);
}

export function checkField(label: string, value: boolean, onSet: (v: boolean) => void) {
  const inp = h('input', { type: 'checkbox', checked: value }) as HTMLInputElement;
  inp.addEventListener('change', () => onSet(inp.checked));
  return h('label', { class: 'field check' }, inp, h('span', {}, label));
}

export function colorField(label: string, hex: string | undefined, onSet: (hex: string) => void) {
  const h8 = (hex ?? 'ffffffff').padEnd(8, 'f');
  const c = h('input', { type: 'color', value: '#' + h8.slice(0, 6) }) as HTMLInputElement;
  const a = h('input', { type: 'number', min: '0', max: '100', step: '1', value: String(Math.round((parseInt(h8.slice(6, 8), 16) / 255) * 100)), title: '불투명도 %' }) as HTMLInputElement;
  const set = () => onSet(c.value.slice(1) + Math.round((Math.max(0, Math.min(100, +a.value)) / 100) * 255).toString(16).padStart(2, '0'));
  c.addEventListener('change', set); a.addEventListener('change', set);
  a.addEventListener('keydown', (e) => e.stopPropagation());
  return h('label', { class: 'field color' }, h('span', { class: 'lab' }, label), c, a, h('span', { class: 'unit' }, '%'));
}

export function button(text: string, onClick: () => void, opts: { title?: string; class?: string; disabled?: boolean } = {}) {
  return h('button', { class: opts.class, title: opts.title, disabled: opts.disabled, onclick: onClick }, text);
}

export const fmt = (v: number, d = 2) => String(Math.round(v * 10 ** d) / 10 ** d);

/** A modal dialog; resolves when closed. */
export function dialog(title: string, body: HTMLElement, actions: [string, () => boolean | void | Promise<boolean | void>][]): Promise<void> {
  return new Promise((res) => {
    const back = h('div', { class: 'modal-back' });
    const close = () => { back.remove(); res(); };
    const box = h('div', { class: 'modal' },
      h('div', { class: 'modal-title' }, title),
      body,
      h('div', { class: 'modal-actions' }, actions.map(([t, f], i) => button(t, async () => { const r = await f(); if (r !== false) close(); }, { class: i === 0 ? 'primary' : '' }))),
    );
    back.append(box);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
    // Esc closes from anywhere inside, even a field that keeps its own keys (caught before the field sees it).
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }, true);
    document.body.append(back);
    (box.querySelector('input,select,button') as HTMLElement | null)?.focus();
  });
}

let toastTimer = 0;
export function toast(msg: string, ms = 3500) {
  let t = document.querySelector('.toast') as HTMLElement | null;
  if (!t) { t = h('div', { class: 'toast' }); document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.remove('show'), ms);
}

export function download(name: string, data: Uint8Array | string, type = 'application/octet-stream') {
  const blob = new Blob([data as BlobPart], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function pickFiles(accept: string, multiple = true, dir = false): Promise<File[]> {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept, multiple }) as HTMLInputElement;
    if (dir) inp.setAttribute('webkitdirectory', '');
    inp.addEventListener('change', () => res([...(inp.files ?? [])]));
    inp.click();
  });
}

export async function readFiles(files: File[]): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  for (const f of files) out[(f as any).webkitRelativePath || f.name] = new Uint8Array(await f.arrayBuffer());
  return out;
}

/** Options for a list of names, grouped into folders the way Spine names them ("combat/attack"). */
export function nameOptions(names: string[], selected: string | null | undefined): HTMLElement[] {
  return folderGroups(names).flatMap(({ folder, items }) => {
    const opts = items.map(({ name, leaf }) => h('option', { value: name, selected: name === selected, title: name }, folder ? leaf : name));
    return folder ? [h('optgroup', { label: `📁 ${folder}` }, ...opts)] : opts;
  });
}
