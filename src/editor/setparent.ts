// Set Parent, as in Spine: press the button, then click the new parent bone in the viewport or the tree.
// Every picked bone moves under it and stays where it was.
import { reparentBones, reparentCheck } from '../model/reparent';
import type { Editor } from './state';
import { toast } from './ui';

/** The bones a Set Parent would move: all picked bones when several are picked, else the selected one. */
export function setParentGroup(ed: Editor): string[] {
  const one = ed.sel?.kind === 'bone' ? ed.sel.name : null;
  const names = ed.multi.length > 1 && (!one || ed.multi.includes(one)) ? ed.multi : one ? [one] : [];
  return names.filter((n) => ed.doc.bones.some((b) => b.name === n) && ed.doc.bones[0]?.name !== n);
}

export function startSetParent(ed: Editor) {
  if (ed.mode !== 'setup') { toast('부모 바꾸기는 셋업 모드에서 해요.'); return; }
  const names = setParentGroup(ed);
  if (!names.length) { toast('옮길 뼈를 먼저 고르세요. 맨 위 뼈는 부모를 바꿀 수 없어요.'); return; }
  ed.parentPick = names;
  ed.emit('ui');
}

export function cancelSetParent(ed: Editor) {
  if (!ed.parentPick) return false;
  ed.parentPick = null; ed.emit('ui');
  return true;
}

/** Called with the bone clicked while picking a parent. Returns true when the bones moved. */
export function finishSetParent(ed: Editor, target: string): boolean {
  const names = ed.parentPick;
  if (!names) return false;
  const check = reparentCheck(ed.doc, names, target);
  if (!check.ok) { toast(check.why); return false; }
  ed.parentPick = null;
  ed.edit('부모 바꾸기', () => { reparentBones(ed.doc, names, target); });
  toast(check.moved.length > 1 ? `뼈 ${check.moved.length}개를 ${target} 아래로 옮겼어요. 자리는 그대로예요.` : `${check.moved[0]} → ${target} 아래로 옮겼어요. 자리는 그대로예요.`);
  return true;
}
