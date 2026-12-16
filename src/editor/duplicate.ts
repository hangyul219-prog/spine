// The bone Duplicate dialog (Spine's Duplicate in the tree).
import { descendants } from '../model/ops';
import { duplicateBone } from '../model/duplicate';
import type { Editor } from './state';
import { checkField, dialog, h, toast } from './ui';

export async function duplicateDialog(ed: Editor, bone: string) {
  if (ed.mode !== 'setup') { toast('뼈 복제는 셋업 모드에서 해요.'); return; }
  if (!ed.doc.bones.some((b) => b.name === bone) || ed.doc.bones[0]?.name === bone) { toast('루트 뼈는 복제할 수 없어요.'); return; }
  const under = descendants(ed.doc, bone);
  const slots = (ed.doc.slots ?? []).filter((s) => under.has(s.bone)).length;
  const st = { keys: false, targets: true };
  await dialog(`뼈 복제: ${bone}`, h('div', { class: 'form' },
    h('div', { class: 'info' }, `이 뼈와 그 아래 뼈 ${under.size}개, 슬롯 ${slots}개와 모든 스킨의 그림, 이 뼈들만 움직이는 제약(IK·변형·경로·물리)을 같은 자리에 하나 더 만들어요. 이름에 왼쪽·오른쪽, 앞·뒤가 있으면 반대쪽 이름을, 아니면 숫자를 붙여요. IK 목표 뼈도 함께 복제하면 복사본을 따로 움직일 수 있어요.`),
    checkField('IK·변형 제약의 목표 뼈도 함께 복제', st.targets, (v) => { st.targets = v; }),
    checkField('동작 키도 복사 (복사본이 원래 뼈와 똑같이 움직여요)', st.keys, (v) => { st.keys = v; })),
  [['복제', () => {
    let r: ReturnType<typeof duplicateBone> = null;
    ed.edit('뼈 복제', () => { r = duplicateBone(ed.doc, bone, { keys: st.keys, targets: st.targets }); });
    const res = r as ReturnType<typeof duplicateBone>;
    if (!res) { toast('복제하지 못했어요.'); return; }
    ed.select({ kind: 'bone', name: res.root });
    toast(`${res.root}: 뼈 ${res.bones.size}개, 슬롯 ${res.slots.size}개${res.constraints ? `, 제약 ${res.constraints}개` : ''}${st.keys ? `, 키 묶음 ${res.keys}개` : ''}를 복제했어요. 같은 자리에 겹쳐 있으니 옮겨 쓰세요.`, 6000);
  }], ['취소', () => {}]]);
}
