import { frontFacing } from '../model/mirrorpaste';
import { offsetOf, placePose, poseFrom, type PoseOffset } from '../model/posecopy';
import { round, type Editor } from './state';
import { toast } from './ui';

let poseClip: Record<string, PoseOffset> | null = null;
export const hasPose = () => !!poseClip;

/** The picked bones: the selected one and the shift-picked ones. */
function picked(ed: Editor): string[] {
  const out = new Set<string>(ed.multi);
  if (ed.sel?.kind === 'bone') out.add(ed.sel.name);
  return [...out].filter((n) => ed.sk.boneByName.has(n));
}

/** Copies the picked bones' pose as it shows now (Ctrl+C with no keys picked). */
export function copyPose(ed: Editor): boolean {
  const names = picked(ed);
  if (!names.length) { toast('자세를 복사할 뼈를 고르세요 (Shift로 여러 개).'); return false; }
  poseClip = {};
  for (const n of names) {
    const b = ed.sk.boneByName.get(n)!;
    poseClip[n] = offsetOf(b.data as any, b);
  }
  toast(`뼈 ${names.length}개의 자세를 복사했어요. 다른 시간에서 Ctrl+V, 반대쪽에는 Ctrl+Shift+V로 붙여요.`);
  return true;
}

type Ch = 'rotate' | 'translate' | 'scale' | 'shear';

/** Pastes the copied pose: in animation mode as keys at the current time, in setup mode as the new setup pose. */
export function pastePose(ed: Editor, otherSide = false): boolean {
  if (!poseClip) { toast('먼저 뼈를 고르고 Ctrl+C로 자세를 복사하세요.'); return false; }
  if (ed.mode === 'animate' && !ed.current) { toast('애니메이션을 먼저 고르세요.'); return false; }
  const front = otherSide && frontFacing(ed.doc);
  const place = placePose(ed.doc, poseClip, otherSide, front);
  if (!place.length) { toast('붙일 뼈가 없어요.'); return false; }
  setPose(ed, place, otherSide ? '반대쪽에 자세 붙이기' : '자세 붙이기');
  toast(`뼈 ${place.length}개에 자세를 붙였어요${otherSide ? (front ? ' (정면 캐릭터라 거울처럼 뒤집어서)' : ' (반대쪽 뼈에)') : ''}.`);
  return true;
}

/** Puts the picked bones (or every bone, when none is picked) back to the setup pose, keyed at the current time. */
export function resetPose(ed: Editor): boolean {
  if (ed.mode !== 'animate' || !ed.current) { toast('셋업 자세로 돌리기는 애니메이션 모드에서 키로 넣어요.'); return false; }
  const names = picked(ed);
  const list = names.length ? names : ed.doc.bones.map((b) => b.name);
  const rest: PoseOffset = { rotate: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 };
  setPose(ed, list.map((bone) => ({ bone, offset: rest })), '셋업 자세로', true);
  toast(names.length ? `뼈 ${names.length}개를 셋업 자세로 돌려 키를 넣었어요.` : '고른 뼈가 없어서 모든 뼈를 셋업 자세로 돌려 키를 넣었어요.');
  return true;
}

function setPose(ed: Editor, place: { bone: string; offset: PoseOffset }[], label: string, keyedOnly = false) {
  const setup = ed.mode !== 'animate';
  ed.edit(label, () => {
    for (const { bone, offset } of place) {
      const b = ed.sk.boneByName.get(bone);
      if (!b) continue;
      const bd = b.data as any, p = poseFrom(bd, offset);
      if (setup) {
        bd.rotation = round(p.rotation) || undefined; bd.x = round(p.x) || undefined; bd.y = round(p.y) || undefined;
        bd.scaleX = round(p.scaleX); bd.scaleY = round(p.scaleY); if (bd.scaleX === 1) delete bd.scaleX; if (bd.scaleY === 1) delete bd.scaleY;
        bd.shearX = round(p.shearX) || undefined; bd.shearY = round(p.shearY) || undefined;
        continue;
      }
      Object.assign(b, p);
      // Key what the pose changes, plus every channel the bone already animates, so the pose holds exactly here.
      const tls = ed.current!.bones?.[bone] ?? {};
      const has = (c: string) => Object.keys(tls).some((k) => k.startsWith(c));
      const ch: Ch[] = [];
      if (Math.abs(offset.rotate) > 1e-4 || has('rotate')) ch.push('rotate');
      if (Math.abs(offset.x) > 1e-4 || Math.abs(offset.y) > 1e-4 || has('translate')) ch.push('translate');
      if (Math.abs(offset.scaleX - 1) > 1e-4 || Math.abs(offset.scaleY - 1) > 1e-4 || has('scale')) ch.push('scale');
      if (Math.abs(offset.shearX) > 1e-4 || Math.abs(offset.shearY) > 1e-4 || has('shear')) ch.push('shear');
      if (!ch.length) { if (keyedOnly) continue; ch.push('rotate', 'translate', 'scale'); }
      if (ch.length) ed.keyBone(bone, ch, true);
    }
  });
  if (setup) ed.rebuild(); else ed.pose();
  ed.emit('pose');
}
