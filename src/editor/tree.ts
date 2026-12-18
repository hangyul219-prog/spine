// Hierarchy panel: bones with their slots and attachments, constraints, skins.

import { isMesh, isRegion, isWeighted, type MeshAttachment, type RegionAttachment } from '../model/doc';
import { addPathConstraint, addTransform, pathSlots } from '../model/shapes';
import { addChainPath } from '../model/chainpath';
import { addPhysicsTo, guessPreset, PHYSICS_PRESETS } from '../model/physicsrig';
import { reparentBones, reparentCheck } from '../model/reparent';
import { finishSetParent } from './setparent';
import { deleteAttachment, deleteBone, deleteConstraint, deleteSlot, descendants, uniqueBone, uniqueConstraint } from '../model/ops';
import type { Editor, Sel } from './state';
import { button, clear, h, toast } from './ui';
import { animationDuration } from '../pose/skeleton';
import { josa } from '../model/korean';

const ICON: Record<string, string> = { transform: '⇄', skeleton: '◆', bone: '🦴', slot: '▭', region: '🖼', mesh: '◈', point: '•', boundingbox: '⬚', ik: '⤳', physics: '〰', slider: '⊶', clipping: '✂', path: '∿' };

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
        button('+변환', () => this.addTransform(), { title: '따라갈 뼈들을 Shift로 고른 다음, 마지막에 기준 뼈를 고르세요 (회전·위치·크기를 따라가요)' }),
        button('+경로', () => this.addPath(), { title: '꼬리·밧줄: 이어진 뼈를 Shift로 고르거나 첫 뼈를 고르고 누르면 경로와 조절 뼈를 만들어요. 만든 경로를 쓰려면 뼈들과 경로 슬롯을 함께 고르세요.' }),
        button('+물리', () => this.addPhysics(), { title: '고른 뼈에 흔들림(물리) 추가. 머리카락·꼬리는 이어진 뼈를 Shift로 함께 고르세요.' }),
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
    if (sel?.kind === 'bone' || sel?.kind === 'slot') r.append(this.eye(sel));
    if (opts.kids && opts.key) {
      const k = opts.key;
      r.append(h('span', { class: 'twisty', onclick: (e: Event) => { e.stopPropagation(); this.collapsed.has(k) ? this.collapsed.delete(k) : this.collapsed.add(k); this.render(); } }, this.collapsed.has(k) ? '▸' : '▾'));
    } else r.append(h('span', { class: 'twisty' }));
    r.append(h('span', { class: 'icon' }, icon), h('span', { class: 'name' }, label));
    if (opts.extra) r.append(h('span', { class: 'extra' }, opts.extra));
    r.addEventListener('dblclick', (e) => { if (this.ed.parentPick || (e.target as HTMLElement).closest('.twisty,input')) return; this.ed.select(sel); window.dispatchEvent(new CustomEvent('studio-focus')); });
    r.addEventListener('click', (e) => { if (this.ed.parentPick && sel?.kind === 'bone') { finishSetParent(this.ed, sel.name); return; } this.ed.select(sel, (e as MouseEvent).shiftKey); });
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

  /** The visibility dot: click hides this bone or slot; right-click on a bone hides it with everything under it. */
  private eye(sel: { kind: 'bone' | 'slot'; name: string }) {
    const ed = this.ed, set = sel.kind === 'bone' ? ed.hiddenBones : ed.hiddenSlots;
    const hidden = set.has(sel.name);
    const dot = h('span', { class: 'eye' + (hidden ? ' off' : ''), title: '보이기/숨기기 (오른쪽 클릭: 아래 뼈와 슬롯까지, Ctrl+H: 모두 보이기)' }, hidden ? '○' : '●');
    dot.addEventListener('click', (e) => { e.stopPropagation(); hidden ? set.delete(sel.name) : set.add(sel.name); ed.emit('ui'); });
    dot.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (sel.kind !== 'bone') return;
      const bones = descendants(ed.doc, sel.name);
      for (const b of bones) hidden ? ed.hiddenBones.delete(b) : ed.hiddenBones.add(b);
      for (const s of ed.doc.slots ?? []) if (bones.has(s.bone)) hidden ? ed.hiddenSlots.delete(s.name) : ed.hiddenSlots.add(s.name);
      ed.emit('ui');
    });
    return dot;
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

    const cons = [...(doc.ik ?? []).map((c) => ['ik', c.name] as const), ...(doc.transform ?? []).map((c) => ['transform', c.name as string] as const),
      ...(doc.path ?? []).map((c) => ['path', c.name as string] as const), ...(doc.physics ?? []).map((c) => ['physics', c.name] as const),
      ...(doc.slider ?? []).map((c) => ['slider', c.name] as const)];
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
      const check = reparentCheck(ed.doc, [name], target);
      if (!check.ok) { toast(check.why); return; }
      ed.edit('부모 바꾸기', () => { reparentBones(ed.doc, [name], target); });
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
    const m = [...ed.multi];
    const parentOf = (n: string) => ed.doc.bones.find((b) => b.name === n)?.parent;
    const under = (n: string, anc: string) => { for (let p = parentOf(n); p; p = parentOf(p)) if (p === anc) return true; return false; };
    if (m.length < 1 || m.length > 3) { toast('IK는 Shift로 뼈를 고르세요: 움직일 뼈 1~2개(위에서 아래 순서), 마지막에 목표 뼈. 목표가 없으면 뼈 끝에 새로 만들어 드려요.'); return; }
    let bones: string[], target: string | null;
    if (m.length === 3) { bones = m.slice(0, 2); target = m[2]; }
    else if (m.length === 2 && (parentOf(m[1]) === m[0] || parentOf(m[0]) === m[1])) { bones = parentOf(m[1]) === m[0] ? m : [m[1], m[0]]; target = null; }
    else if (m.length === 2) { bones = [m[0]]; target = m[1]; }
    else { bones = [m[0]]; target = null; }
    // Picked bottom to top: put the parent first.
    if (bones.length === 2 && parentOf(bones[0]) === bones[1]) bones = [bones[1], bones[0]];
    if (bones.length === 2 && parentOf(bones[1]) !== bones[0]) { toast('IK 뼈 2개는 부모와 바로 아래 자식이어야 해요.'); return; }
    if (target && bones.some((b) => b === target || under(target!, b))) { toast('목표 뼈가 IK로 움직일 뼈의 자식이면 안 돼요. 다른 곳에 있는 뼈를 목표로 고르세요.'); return; }
    const name = uniqueConstraint(ed.doc, bones[bones.length - 1] + '-ik');
    let made = '';
    ed.edit('IK 추가', () => {
      if (!target) {
        // Like a rigger would: a target bone at the chain's tip, beside the chain so it doesn't move with it.
        const end = ed.sk.boneByName.get(bones[bones.length - 1])!;
        const len = end.data.length ?? 0;
        const tipX = end.worldX + end.a * len, tipY = end.worldY + end.c * len;
        const home = parentOf(bones[0]) ?? ed.doc.bones[0].name;
        const hb = ed.sk.boneByName.get(home)!;
        const [lx, ly] = hb.worldToLocal(tipX, tipY);
        made = uniqueBone(ed.doc, bones[bones.length - 1] + '-target');
        const at = ed.doc.bones.findIndex((b) => b.name === bones[bones.length - 1]) + 1;
        ed.doc.bones.splice(at, 0, { name: made, parent: home, x: Math.round(lx * 100) / 100, y: Math.round(ly * 100) / 100, color: 'ff3f00ff' } as any);
        target = made;
      }
      (ed.doc.ik ??= []).push({ name, order: ed.doc.ik?.length ?? 0, bones, target: target!, bendPositive: true });
    });
    ed.select({ kind: 'ik', name });
    if (made) toast(`뼈 끝에 목표 뼈 "${made}"를 만들고 IK를 걸었어요. 포즈 도구(P)로 목표를 끌어 보세요.`, 6000);
  }

  addTransform() {
    const ed = this.ed, m = ed.multi;
    if (m.length < 2) { toast('변환 제약은 Shift로 뼈를 고르세요: 따라갈 뼈들, 마지막에 기준이 될 뼈.'); return; }
    const target = m[m.length - 1], bones = m.slice(0, -1);
    const tb = ed.sk.boneByName.get(target)!, first = ed.sk.boneByName.get(bones[0])!;
    // Keep the first bone where it is now: the offset is its world pose relative to the target.
    const [lx, ly] = tb.worldToLocal(first.worldX, first.worldY);
    const rot = ((first.worldRotationX - tb.worldRotationX + 540) % 360) - 180;
    let name = '';
    ed.edit('변환 제약 추가', () => { name = addTransform(ed.doc, bones, target, { rotation: rot, x: lx, y: ly }); });
    ed.select({ kind: 'transform', name });
    toast('지금 자리 그대로 기준 뼈를 따라가요. 오른쪽에서 회전·위치·크기를 얼마나 따라갈지 정하세요.');
  }

  addPath() {
    const ed = this.ed;
    const slot = ed.sel?.kind === 'slot' ? ed.sel.name : ed.sel?.kind === 'attachment' ? ed.sel.slot : null;
    const bones = ed.multi.filter((n) => ed.doc.bones.some((b) => b.name === n));
    const paths = pathSlots(ed.doc);
    if (!slot || !paths.includes(slot)) {
      // No path picked: build one through the chosen bone chain (a tail, rope or strand) with control bones.
      const chain = bones.length >= 2 ? bones : ed.sel?.kind === 'bone' ? this.chainBelow(ed.sel.name) : [];
      if (chain.length >= 2) { this.chainPath(chain); return; }
      toast('꼬리·밧줄처럼 이어진 뼈를 Shift로 고르거나 사슬의 첫 뼈를 고르고 누르면 경로와 조절 뼈를 만들어요. 이미 만든 경로를 쓰려면 뼈들과 경로 슬롯을 Shift로 고르고 누르세요.', 7000);
      return;
    }
    if (!bones.length) { toast('경로를 따라갈 뼈를 Shift로 먼저 고르세요.'); return; }
    let name = '';
    ed.edit('경로 제약 추가', () => { name = addPathConstraint(ed.doc, bones, slot); });
    ed.select({ kind: 'path', name });
  }

  /** The bone and its descendants while each has exactly one child bone. */
  chainBelow(name: string): string[] {
    const out = [name];
    for (;;) {
      const kids = this.ed.doc.bones.filter((b) => b.parent === out[out.length - 1]);
      if (kids.length !== 1) return out;
      out.push(kids[0].name);
    }
  }

  chainPath(chain: string[]) {
    const ed = this.ed;
    let res = { error: '' } as ReturnType<typeof addChainPath>;
    ed.edit('뼈 사슬 경로', () => { res = addChainPath(ed.doc, chain); });
    if ('error' in res) { ed.doUndo(); toast(res.error, 6000); return; }
    ed.select({ kind: 'bone', name: res.controls[res.controls.length - 1] });
    toast(`뼈 ${chain.length}개를 따라가는 경로와 조절 뼈 ${res.controls.length}개를 만들었어요. 주황색 조절 뼈를 옮기면 사슬 전체가 부드럽게 휘어요.`, 7000);
  }

  addPhysics() {
    const ed = this.ed;
    const picked = ed.multi.filter((n) => ed.doc.bones.some((b) => b.name === n));
    const bones = picked.length >= 2 ? picked : ed.sel?.kind === 'bone' ? [ed.sel.name] : [];
    if (!bones.length) { toast('흔들리게 할 뼈를 먼저 고르세요. 머리카락·꼬리처럼 이어진 뼈는 Shift로 함께 고르면 한 번에 들어가요.', 6000); return; }
    let made: string[] = [];
    ed.edit('물리 추가', () => { made = addPhysicsTo(ed.doc, bones); });
    if (!made.length) { ed.doUndo(); toast('고른 뼈에는 이미 물리가 있어요.'); return; }
    ed.select({ kind: 'physics', name: made[0] });
    const preset = PHYSICS_PRESETS[guessPreset(bones[0])].label;
    toast(`${made.length > 1 ? `뼈 ${made.length}개에` : ''} "${preset}" 설정으로 물리를 넣었어요. 오른쪽에서 다른 설정을 고르거나 "흔들어 보기"로 확인하세요. 4.2보다 낮은 버전으로 내보내면 빠져요.`.trim(), 7000);
  }

  /** A 4.3 slider: plays an animation at a time set by a key, or by the selected bone's rotation. */
  addSlider() {
    const ed = this.ed;
    const anims = Object.keys(ed.doc.animations ?? {});
    if (!anims.length) { toast('슬라이더는 다른 애니메이션을 틀어 줘요. 먼저 틀 애니메이션(예: 표정, 몸 돌리기)을 만드세요.'); return; }
    const animation = ed.anim && anims.includes(ed.anim) ? ed.anim : anims[0];
    const bone = ed.sel?.kind === 'bone' && ed.sel.name !== ed.doc.bones[0].name ? ed.sel.name : null;
    const name = uniqueConstraint(ed.doc, (bone ?? animation) + '-슬라이더');
    const all = [...(ed.doc.ik ?? []), ...(ed.doc.transform ?? []), ...(ed.doc.path ?? []), ...(ed.doc.physics ?? []), ...(ed.doc.slider ?? [])] as { order?: number }[];
    const order = all.reduce((m, c) => Math.max(m, Number(c.order ?? 0) + 1), 0);
    ed.edit('슬라이더 추가', () => {
      const dur = Math.max(animationDuration(ed.doc.animations![animation]), 1 / 30);
      const c: any = { name, order, animation };
      // A bone's local rotation from 0 to 90 degrees runs the whole animation.
      if (bone) Object.assign(c, { bone, property: 'rotate', local: true, scale: Math.round((dur / 90) * 1e6) / 1e6 });
      (ed.doc.slider ??= []).push(c);
    });
    ed.select({ kind: 'slider', name });
    toast(bone ? `"${bone}" 뼈를 0도에서 90도로 돌리면 "${animation}"${josa(animation, '이', '가')} 처음부터 끝까지 재생돼요. 4.3으로 내보낼 때 들어가요.` : `시간 값이나 키로 "${animation}"의 어느 순간을 보여 줄지 정해요. 4.3으로 내보낼 때 들어가요.`, 5000);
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
