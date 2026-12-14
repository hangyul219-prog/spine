// Hierarchy panel: bones with their slots and attachments, constraints, skins.

import { isMesh, isRegion, isWeighted, type MeshAttachment, type RegionAttachment } from '../model/doc';
import { deleteAttachment, deleteBone, deleteConstraint, deleteSlot, reparentBone, uniqueBone, uniqueConstraint } from '../model/ops';
import type { Editor, Sel } from './state';
import { button, clear, h, toast } from './ui';

const ICON: Record<string, string> = { skeleton: '◆', bone: '🦴', slot: '▭', region: '🖼', mesh: '◈', point: '•', boundingbox: '⬚', ik: '⤳', physics: '〰', clipping: '✂', path: '∿' };

export class TreePanel {
  el = h('div', { class: 'panel tree' });
  private body = h('div', { class: 'tree-body' });
  private collapsed = new Set<string>();
  private filter = '';

  constructor(private ed: Editor) {
    const search = h('input', { type: 'search', placeholder: '이름으로 찾기', class: 'tree-search' }) as HTMLInputElement;
    search.addEventListener('input', () => { this.filter = search.value.trim().toLowerCase(); this.render(); });
    search.addEventListener('keydown', (e) => e.stopPropagation());
    this.el.append(
      h('div', { class: 'panel-head' }, '구조',
        h('span', { class: 'grow' }),
        button('+뼈', () => this.addBone(), { title: '선택한 뼈 아래에 새 뼈 (B 도구로 끌어서 만들 수도 있어요)' }),
        button('+IK', () => this.addIk(), { title: '뼈 1~2개를 Shift로 고른 다음, 마지막에 목표 뼈를 고르세요' }),
        button('+물리', () => this.addPhysics(), { title: '선택한 뼈에 흔들림(물리) 추가' }),
        button('삭제', () => this.deleteSel(), { title: 'Delete' })),
      search, this.body);
    ed.on((why) => { if (why !== 'time' && why !== 'pose') this.render(); });
    this.render();
  }

  private isSel(s: Sel) {
    const c = this.ed.sel;
    if (!c || !s || c.kind !== s.kind) return false;
    if (c.kind === 'skeleton') return true;
    if (c.kind === 'attachment' && s.kind === 'attachment') return c.slot === s.slot && c.name === s.name;
    return (c as any).name === (s as any).name;
  }

  private row(depth: number, icon: string, label: string, sel: Sel, opts: { extra?: string; key?: string; kids?: boolean; drag?: string; drop?: (data: string) => void; dim?: boolean } = {}) {
    const r = h('div', { class: 'tree-row' + (this.isSel(sel) ? ' sel' : '') + (sel?.kind === 'bone' && this.ed.multi.includes(sel.name) && !this.isSel(sel) ? ' multi' : '') + (opts.dim ? ' dim' : ''), style: `padding-left:${6 + depth * 14}px` });
    if (opts.kids && opts.key) {
      const k = opts.key;
      r.append(h('span', { class: 'twisty', onclick: (e: Event) => { e.stopPropagation(); this.collapsed.has(k) ? this.collapsed.delete(k) : this.collapsed.add(k); this.render(); } }, this.collapsed.has(k) ? '▸' : '▾'));
    } else r.append(h('span', { class: 'twisty' }));
    r.append(h('span', { class: 'icon' }, icon), h('span', { class: 'name' }, label));
    if (opts.extra) r.append(h('span', { class: 'extra' }, opts.extra));
    r.addEventListener('click', (e) => this.ed.select(sel, (e as MouseEvent).shiftKey));
    if (opts.drag) {
      r.draggable = true;
      r.addEventListener('dragstart', (e) => { e.dataTransfer!.setData('text/x-spine', opts.drag!); e.dataTransfer!.effectAllowed = 'move'; });
    }
    if (opts.drop) {
      r.addEventListener('dragover', (e) => { if (e.dataTransfer!.types.includes('text/x-spine')) { e.preventDefault(); r.classList.add('drop'); } });
      r.addEventListener('dragleave', () => r.classList.remove('drop'));
      r.addEventListener('drop', (e) => { e.preventDefault(); r.classList.remove('drop'); opts.drop!(e.dataTransfer!.getData('text/x-spine')); });
    }
    return r;
  }

  render() {
    const ed = this.ed, doc = ed.doc, f = this.filter;
    clear(this.body);
    const match = (n: string) => !f || n.toLowerCase().includes(f);
    this.body.append(this.row(0, ICON.skeleton, ed.projectName, { kind: 'skeleton' }));

    const kids = new Map<string, string[]>();
    for (const b of doc.bones) if (b.parent) (kids.get(b.parent) ?? kids.set(b.parent, []).get(b.parent)!).push(b.name);
    const slotsOf = new Map<string, string[]>();
    for (const s of doc.slots ?? []) (slotsOf.get(s.bone) ?? slotsOf.set(s.bone, []).get(s.bone)!).push(s.name);
    const skin = ed.skin;
    const attsOf = (slot: string) => {
      const out: [string, any, string][] = [];
      for (const sk of doc.skins ?? []) if (sk.name === 'default' || sk.name === skin) for (const [k, a] of Object.entries(sk.attachments?.[slot] ?? {})) out.push([k, a, sk.name]);
      return out;
    };
    // With a filter, show a flat list of hits.
    const subtreeHit = (bone: string): boolean => match(bone) || (slotsOf.get(bone) ?? []).some((s) => match(s) || attsOf(s).some(([k]) => match(k))) || (kids.get(bone) ?? []).some(subtreeHit);

    const visit = (bone: string, depth: number) => {
      if (f && !subtreeHit(bone)) return;
      const ks = kids.get(bone) ?? [], ss = slotsOf.get(bone) ?? [];
      const key = 'b:' + bone;
      this.body.append(this.row(depth, ICON.bone, bone, { kind: 'bone', name: bone }, {
        key, kids: ks.length + ss.length > 0, drag: 'bone:' + bone,
        drop: (d) => this.dropOnBone(d, bone),
      }));
      if (this.collapsed.has(key) && !f) return;
      for (const s of ss) {
        const sd = doc.slots!.find((x) => x.name === s)!;
        const atts = attsOf(s);
        const skey = 's:' + s;
        if (f && !match(s) && !atts.some(([k]) => match(k))) continue;
        this.body.append(this.row(depth + 1, ICON.slot, s, { kind: 'slot', name: s }, { key: skey, kids: atts.length > 0, drag: 'slot:' + s, extra: sd.blend && sd.blend !== 'normal' ? sd.blend : undefined }));
        if (this.collapsed.has(skey) && !f) continue;
        const shown = ed.sk.slotByName.get(s)?.attachmentName;
        for (const [k, a, skName] of atts) {
          const type = isRegion(a) ? 'region' : a.type;
          const extra = (skName !== 'default' ? `[${skName}] ` : '') + (isMesh(a) && isWeighted(a as MeshAttachment) ? '가중치' : '');
          this.body.append(this.row(depth + 2, ICON[type] ?? '?', k, { kind: 'attachment', slot: s, name: k }, { extra: extra || undefined, dim: shown !== k }));
        }
      }
      for (const c of ks) visit(c, depth + 1);
    };
    if (doc.bones[0]) visit(doc.bones[0].name, 0);

    const cons = [...(doc.ik ?? []).map((c) => ['ik', c.name] as const), ...(doc.physics ?? []).map((c) => ['physics', c.name] as const)];
    if (cons.length) {
      this.body.append(h('div', { class: 'tree-sep' }, '제약'));
      for (const [k, n] of cons) if (match(n)) this.body.append(this.row(0, ICON[k], n, { kind: k, name: n } as Sel));
    }
  }

  private dropOnBone(data: string, target: string) {
    const ed = this.ed;
    const [kind, name] = [data.slice(0, data.indexOf(':')), data.slice(data.indexOf(':') + 1)];
    if (kind === 'bone') {
      if (name === target) return;
      let ok = true;
      ed.edit('부모 바꾸기', () => { ok = reparentBone(ed.doc, ed.sk, name, target); });
      if (!ok) toast('자기 자신이나 자식 뼈 밑으로는 옮길 수 없어요.');
    } else if (kind === 'slot') ed.edit('슬롯 옮기기', () => moveSlotToBone(ed, name, target));
  }

  addBone() {
    const ed = this.ed;
    const parent = ed.sel?.kind === 'bone' ? ed.sel.name : ed.doc.bones[0].name;
    const name = uniqueBone(ed.doc, 'bone');
    ed.edit('뼈 추가', () => {
      const pi = ed.doc.bones.findIndex((b) => b.name === parent);
      ed.doc.bones.splice(pi + 1, 0, { name, parent, length: 50 });
    });
    ed.select({ kind: 'bone', name });
  }

  addIk() {
    const ed = this.ed;
    const m = ed.multi;
    if (m.length < 2 || m.length > 3) { toast('IK는 Shift로 뼈를 고르세요: 움직일 뼈 1~2개(위에서 아래 순서), 마지막에 목표 뼈.'); return; }
    const target = m[m.length - 1], bones = m.slice(0, -1);
    if (bones.length === 2) {
      const child = ed.doc.bones.find((b) => b.name === bones[1]);
      if (child?.parent !== bones[0]) { toast('IK 뼈 2개는 부모와 바로 아래 자식이어야 해요.'); return; }
    }
    const name = uniqueConstraint(ed.doc, bones[bones.length - 1] + '-ik');
    ed.edit('IK 추가', () => { (ed.doc.ik ??= []).push({ name, order: ed.doc.ik?.length ?? 0, bones, target, bendPositive: true }); });
    ed.select({ kind: 'ik', name });
  }

  addPhysics() {
    const ed = this.ed;
    if (ed.sel?.kind !== 'bone') { toast('흔들리게 할 뼈를 먼저 고르세요.'); return; }
    const bone = ed.sel.name;
    const name = uniqueConstraint(ed.doc, bone + '-물리');
    ed.edit('물리 추가', () => { (ed.doc.physics ??= []).push({ name, order: (ed.doc.ik?.length ?? 0) + (ed.doc.physics?.length ?? 0), bone, rotate: 1, inertia: 0.5, strength: 120, damping: 0.85, mass: 1, gravity: 0 } as any); });
    ed.select({ kind: 'physics', name });
    toast('물리는 애니메이션 모드에서 재생할 때 흔들려요. 4.2보다 낮은 버전으로 내보내면 빠져요.');
  }

  deleteSel() {
    const ed = this.ed, s = ed.sel;
    if (!s || s.kind === 'skeleton') return;
    if (s.kind === 'bone') {
      if (ed.doc.bones[0].name === s.name) { toast('루트 뼈는 지울 수 없어요.'); return; }
      ed.edit('뼈 삭제', () => deleteBone(ed.doc, s.name));
    } else if (s.kind === 'slot') ed.edit('슬롯 삭제', () => deleteSlot(ed.doc, s.name));
    else if (s.kind === 'attachment') {
      const skin = (ed.doc.skins ?? []).find((k) => k.attachments?.[s.slot]?.[s.name] && (k.name === ed.skin || k.name === 'default'))?.name ?? 'default';
      ed.edit('첨부 삭제', () => deleteAttachment(ed.doc, skin, s.slot, s.name));
    } else ed.edit('제약 삭제', () => deleteConstraint(ed.doc, s.name));
    ed.sel = null; ed.fixRefs(); ed.emit('select');
  }
}

/** Moves a slot to another bone and keeps its attachments where they are on screen. */
export function moveSlotToBone(ed: Editor, slot: string, bone: string) {
  const sd = ed.doc.slots?.find((s) => s.name === slot);
  const from = sd && ed.sk.boneByName.get(sd.bone), to = ed.sk.boneByName.get(bone);
  if (!sd || !from || !to || from === to) return;
  const dRot = from.worldRotationX - to.worldRotationX;
  for (const sk of ed.doc.skins ?? []) for (const a of Object.values(sk.attachments?.[slot] ?? {})) {
    if (isRegion(a)) {
      const r = a as RegionAttachment;
      const [wx, wy] = from.localToWorld(r.x ?? 0, r.y ?? 0);
      const [lx, ly] = to.worldToLocal(wx, wy);
      r.x = rnd(lx); r.y = rnd(ly); r.rotation = rnd(((r.rotation ?? 0) + dRot + 540) % 360 - 180);
    } else if (isMesh(a) && !isWeighted(a as MeshAttachment)) {
      const v = (a as MeshAttachment).vertices;
      for (let i = 0; i < v.length; i += 2) { const [wx, wy] = from.localToWorld(v[i], v[i + 1]); const [lx, ly] = to.worldToLocal(wx, wy); v[i] = rnd(lx); v[i + 1] = rnd(ly); }
    } else if (a.type === 'point') {
      const p = a as any; const [wx, wy] = from.localToWorld(p.x ?? 0, p.y ?? 0); const [lx, ly] = to.worldToLocal(wx, wy); p.x = rnd(lx); p.y = rnd(ly);
      p.rotation = rnd(((p.rotation ?? 0) + dRot + 540) % 360 - 180);
    }
  }
  sd.bone = bone;
}
const rnd = (v: number) => Math.round(v * 100) / 100;
