// The find and replace window (편집 > 이름 찾아 바꾸기, Ctrl+F): type what to find and what to put instead, pick
// which kinds of names, and see every old → new name with its clashes before anything changes.
import type { Editor } from './state';
import { h, button, dialog, toast } from './ui';
import { NAME_KINDS, applyRename, planRename, planSwap, type FindOptions, type NameKind, type RenameItem } from '../model/findreplace';

const LABEL = Object.fromEntries(NAME_KINDS) as Record<NameKind, string>;
/** Remembered between openings, like Spine's own dialog. */
const last: FindOptions = { find: '', replace: '', kinds: ['bone', 'slot', 'attachment', 'image', 'skin', 'constraint', 'animation', 'event'], regex: false, caseSensitive: false, wholeName: false };

/** Applies a plan to the editor: the document as one undo step, the pictures under their new names, and the editor's own name lists. */
export function renameInEditor(ed: Editor, items: RenameItem[]) {
  let r = { renamed: 0, images: new Map<string, string>() };
  ed.edit('이름 찾아 바꾸기', () => { r = applyRename(ed.doc, items); });
  // Pictures are copied, not moved, so Undo still finds them under the old names.
  for (const [from, to] of r.images) { const e = ed.images.get(from); if (e && !ed.images.has(to)) ed.images.set(to, { ...e, name: to }); }
  const map = (kind: NameKind) => { const m = new Map<string, string>(); for (const i of items) if (i.kind === kind && !i.clash) m.set(i.from, i.to); return m; };
  const bones = map('bone'), slots = map('slot'), anims = map('animation'), skins = map('skin');
  const remap = (set: Set<string>, m: Map<string, string>) => { const v = [...set].map((n) => m.get(n) ?? n); set.clear(); v.forEach((n) => set.add(n)); };
  remap(ed.hiddenBones, bones); remap(ed.lockedBones, bones); remap(ed.weightLocks, bones); remap(ed.hiddenSlots, slots);
  ed.multi = ed.multi.map((n) => bones.get(n) ?? n);
  if (ed.anim) ed.anim = anims.get(ed.anim) ?? ed.anim;
  if (ed.skin) ed.skin = skins.get(ed.skin) ?? ed.skin;
  for (const t of ed.previewTracks) if (t) t.anim = anims.get(t.anim) ?? t.anim;
  ed.selKeys.clear();
  const s = ed.sel as any;
  if (s?.kind === 'bone') s.name = bones.get(s.name) ?? s.name;
  else if (s?.kind === 'slot') s.name = slots.get(s.name) ?? s.name;
  else if (s) ed.sel = null;
  if (r.images.size) ed.emit('images');
  ed.rebuild(); ed.emit('doc'); ed.emit('ui');
  return r;
}

export async function findReplaceDialog(ed: Editor) {
  const o: FindOptions = { ...last, kinds: [...last.kinds] };
  const text = (v: string, set: (s: string) => void, place: string) => {
    const inp = h('input', { type: 'text', value: v, placeholder: place, class: 'fr-text' }) as HTMLInputElement;
    inp.addEventListener('input', () => { set(inp.value); show(); });
    inp.addEventListener('keydown', (e) => e.stopPropagation());
    return inp;
  };
  const check = (label: string, on: boolean, set: (b: boolean) => void, title?: string) => {
    const inp = h('input', { type: 'checkbox', checked: on }) as HTMLInputElement;
    inp.addEventListener('change', () => { set(inp.checked); show(); });
    return h('label', { class: 'field check', title: title ?? '' }, inp, h('span', {}, label));
  };
  const list = h('div', { class: 'fr-list' }), count = h('div', { class: 'info' });
  let plan: RenameItem[] = [];
  const show = () => {
    plan = planRename(ed.doc, o);
    list.replaceChildren(...plan.slice(0, 300).map((i) => h('div', { class: 'fr-row' + (i.clash ? ' clash' : '') },
      h('span', { class: 'fr-kind' }, LABEL[i.kind] + (i.slot ? ` · ${i.slot}` : '')),
      h('span', { class: 'fr-from' }, i.from), h('span', { class: 'fr-arrow' }, '→'), h('span', { class: 'fr-to' }, i.to || '(빈 이름)'),
      ...(i.clash ? [h('span', { class: 'fr-why' }, i.clash)] : []))));
    const bad = plan.filter((i) => i.clash).length, more = plan.length > 300 ? ` 앞의 300개만 보여요.` : '';
    count.textContent = !o.find ? '찾을 글자를 적으면 바뀔 이름이 여기 나와요.'
      : !plan.length ? '맞는 이름이 없어요.'
      : `${plan.length - bad}개를 바꿔요.${bad ? ` ${bad}개는 이름이 겹치거나 비어서 그대로 둬요.` : ''}${more}`;
  };
  const body = h('div', { class: 'form findreplace' },
    h('div', { class: 'fr-grid' },
      h('span', {}, '찾기'), text(o.find, (v) => { o.find = v; }, '예: left'),
      h('span', {}, '바꾸기'), text(o.replace, (v) => { o.replace = v; }, '예: right')),
    h('div', { class: 'fr-opts' },
      check('대소문자 구분', !!o.caseSensitive, (b) => { o.caseSensitive = b; }),
      check('이름 전체가 같을 때만', !!o.wholeName, (b) => { o.wholeName = b; }),
      check('정규식', !!o.regex, (b) => { o.regex = b; }, '정규식으로 찾고, 바꾸기에 $1처럼 묶은 부분을 넣을 수 있어요')),
    h('div', { class: 'fr-opts' }, ...NAME_KINDS.map(([k, label]) => check(label, o.kinds.includes(k), (b) => {
      o.kinds = b ? [...o.kinds, k] : o.kinds.filter((x) => x !== k);
    }))),
    count, list,
    h('div', { class: 'info' }, '키, 제약, 스킨, 가중치, 연결 메시, 클리핑 끝, 슬라이더까지 같이 바뀌어요. 왼쪽과 오른쪽처럼 서로 이름을 맞바꿔도 돼요. 한 번에 되돌리기 할 수 있어요.'),
    button('왼쪽 ↔ 오른쪽 맞바꾸기 (left·right, l·r)', () => {
      const r = swapSides(ed, o.kinds);
      toast(r ? `왼쪽과 오른쪽 이름 ${r}개를 맞바꿨어요.` : '왼쪽·오른쪽 이름이 없어요.');
      show();
    }, { title: '이름의 left와 right, L과 R을 서로 바꿔요 (그림과 동작은 안 뒤집어요)' }));
  show();
  await dialog('이름 찾아 바꾸기', body, [
    ['바꾸기', () => {
      Object.assign(last, o);
      const n = plan.filter((i) => !i.clash).length;
      if (!n) { toast('바꿀 이름이 없어요.'); return false; }
      renameInEditor(ed, plan);
      toast(`이름 ${n}개를 바꿨어요. Ctrl+Z로 되돌릴 수 있어요.`);
    }],
    ['닫기', () => { Object.assign(last, o); }],
  ]);
}

/** Left ↔ right in names in one step: left/right, Left/Right, and L/R or l/r as a whole word part (arm_L, L-hand, l.leg). */
export function swapSides(ed: Editor, kinds: NameKind[]) {
  const items = planSwap(ed.doc, kinds);
  if (!items.length) return 0;
  renameInEditor(ed, items);
  return items.filter((i) => !i.clash).length;
}
