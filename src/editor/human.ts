// Menu dialogs for the human rig template and the automatic motions.

import { addHumanRig, findHuman, makeMotion, type MotionKind } from '../model/humanoid';
import type { Editor } from './state';
import { checkField, colorField, dialog, h, numField, selectField, toast } from './ui';
import { addSwingTrail, fastestBone, swingBones, trailPixels, TRAIL_IMAGE, type TrailOptions, type TrailResult } from '../model/trail';
import { entryFromCanvas } from './images';
import type { RegionAttachment } from '../model/doc';
import { fitHumanToArt, gearKind, josa, partKind } from '../model/fitrig';

export async function humanRigDialog(ed: Editor) {
  const st = { height: 360, dress: true };
  const body = h('div', { class: 'form' },
    numField('키 (월드 단위)', st.height, (v) => { st.height = v; }, { min: 40, max: 4000, digits: 0 }),
    checkField('나무 인형 그림 붙이기 (눈 깜빡임 그림 포함)', st.dress, (v) => { st.dress = v; }),
    h('div', { class: 'info' }, '옆을 보는 사람 뼈대를 넣어요: 골반, 허리, 가슴, 목, 머리, 머리카락 3마디(흔들림 물리), 양팔, 양다리(발 IK와 발 수평 유지). 발은 바닥(y=0)에 서요. 그림은 뼈 이름에 맞춰 붙이면 되고, 자동 동작으로 바로 걷게 할 수 있어요.'));
  await dialog('사람 뼈대 틀 넣기', body, [['넣기', () => {
    let made = { bones: [] as string[], prefix: '' };
    ed.edit('사람 뼈대 틀', () => { made = addHumanRig(ed.doc, { height: st.height }); if (st.dress) dressMannequin(ed, made.prefix, st.height / 7.9); });
    if (st.dress) ed.emit('images');
    ed.select({ kind: 'bone', name: made.prefix + 'hip' });
    toast(`뼈 ${made.bones.length}개를 넣었어요${made.prefix ? ` (이름 앞에 ${made.prefix})` : ''}. 자동 동작으로 걷기를 만들어 보세요.`, 5000);
  }], ['취소', () => {}]]);
}

const KINDS: [MotionKind, string][] = [['idle', '대기 (숨쉬기 + 눈 깜빡임)'], ['look', '둘러보기 (위·아래·뒤를 돌아보기)'], ['walk', '걷기'], ['run', '뛰기'], ['combat', '전투 대기 (자세 잡고 숨쉬기)'], ['attack', '공격 (뒤로 당겼다 내지르기)'], ['hit', '맞기 (뒤로 밀렸다 돌아오기)'], ['jump', '점프'], ['defend', '막기 (웅크리고 버티기)'], ['sit', '앉기 (땅에 앉아 쉬기)'], ['death', '쓰러지기 (뒤로 넘어져 눕기)'], ['blink', '눈 깜빡임만']];
const DEFAULT_LEN: Record<MotionKind, number> = { idle: 3.2, look: 4.4, walk: 1.05, run: 0.66, blink: 0.4, combat: 1.2, attack: 0.9, hit: 0.6, jump: 1.1, defend: 1, sit: 2.4, death: 1.4 };

export async function motionDialog(ed: Editor) {
  const R = findHuman(ed.doc);
  const st = { kind: 'walk' as MotionKind, name: '', duration: 0, stride: 100, energy: 100, view: 0, swing: 'auto', seated: false, turn: true };
  const parts = [
    R.hip ? '골반' : '', R.spine ? '허리' : '', R.chest ? '가슴' : '', R.head ? '머리' : '',
    R.legs.length ? `다리 ${R.legs.length}개${R.legs.some((l) => l.target) ? '(IK)' : ''}` : '', R.arms.length ? `팔 ${R.arms.length}개` : '', R.eyes.length ? '눈 깜빡임 그림' : '',
  ].filter(Boolean);
  const body = h('div', { class: 'form' },
    selectField('동작', st.kind, KINDS, (v) => { st.kind = v as MotionKind; }),
    h('div', { class: 'pair' },
      numField('길이 (초, 0은 기본)', st.duration, (v) => { st.duration = v; }, { min: 0, max: 20, step: 0.05, digits: 2 }),
      numField('보폭 %', st.stride, (v) => { st.stride = v; }, { min: 30, max: 200, digits: 0 })),
    h('div', { class: 'pair' },
      numField('움직임 크기 %', st.energy, (v) => { st.energy = v; }, { min: 0, max: 300, digits: 0 }),
      numField('비스듬한 시점 % (걷기, 뛰기)', st.view, (v) => { st.view = v; }, { min: 0, max: 100, digits: 0 })),
    h('div', { class: 'pair' },
      checkField('앉은 채로 반복 (앉기, 야영용)', st.seated, (v) => { st.seated = v; }),
      checkField('뒤돌아보기 넣기 (둘러보기)', st.turn, (v) => { st.turn = v; })),
    selectField('공격 방식', st.swing, [['auto', '무기 이름으로 정하기'], ['chop', '머리 위에서 내려찍기 (도끼, 망치)'], ['swing', '앞으로 베기 (검)'], ['thrust', '앞으로 찌르기 (창)'], ['cast', '주문 쏘기 (지팡이)']], (v) => { st.swing = v; }),
    h('div', { class: 'info' }, `찾은 부위: ${parts.join(', ') || '없음'}. ${R.facing > 0 ? '오른쪽' : '왼쪽'}을 보는 캐릭터로 만들어요. 같은 이름의 애니메이션이 있으면 바꿔요. 발이 바닥에서 미끄러지지 않게 골반 높이를 맞추고, 팔은 다리와 반대로, 아래팔과 손은 조금 늦게 따라와요.`));
  await dialog('자동 동작 만들기', body, [['만들기', () => {
    if (!R.legs.length && !R.arms.length && !R.spine && !R.chest && !R.eyes.length) { toast('사람 부위로 보이는 뼈가 없어요. 먼저 사람 뼈대 틀을 넣거나 뼈 이름을 thigh, shin, arm처럼 지어 주세요.', 6000); return false; }
    let res = { name: '', notes: [] as string[] };
    const stride = DEFAULT_STRIDE[st.kind] * st.stride / 100;
    ed.edit('자동 동작', () => { res = makeMotion(ed.doc, st.kind, { duration: st.duration || DEFAULT_LEN[st.kind], stride: stride || undefined, energy: st.energy / 100, view: st.view / 100, seated: st.seated, turn: st.turn, ...(st.swing !== 'auto' ? { swing: st.swing as 'chop' | 'swing' | 'thrust' | 'cast' } : {}), ...(st.name ? { name: st.name } : {}) }); });
    ed.setMode('animate');
    ed.anim = res.name; ed.time = 0; ed.selKeys.clear(); ed.sk.resetPhysics(); ed.pose(); ed.emit('anim');
    toast(`"${res.name}" 애니메이션을 만들었어요.` + (res.notes.length ? ' ' + res.notes.join(' ') : ''), res.notes.length ? 8000 : 3500);
  }], ['취소', () => {}]]);
}
const DEFAULT_STRIDE: Record<MotionKind, number> = { idle: 0, look: 0, walk: 0.72, run: 1.1, blink: 0, combat: 0, attack: 0, hit: 0, jump: 0, defend: 0, sit: 0, death: 0 };

/** Wooden-mannequin pictures on every body bone, so the rig can be seen moving before real art goes on. */
export function dressMannequin(ed: Editor, prefix: string, u: number) {
  const doc = ed.doc, P = (n: string) => prefix + n;
  const bone = (n: string) => doc.bones.find((b) => b.name === P(n))!;
  const skin = (doc.skins ??= [{ name: 'default', attachments: {} }])[0];
  const put = (slot: string, boneName: string, att: Record<string, RegionAttachment>, show: string) => {
    (doc.slots ??= []).push({ name: P(slot), bone: P(boneName), attachment: P(show) });
    (skin.attachments ??= {})[P(slot)] = Object.fromEntries(Object.entries(att).map(([k, v]) => [P(k), v]));
  };
  const S = Math.max(1, Math.min(4, 120 / u)); // picture pixels per world unit, enough for a crisp outline
  const img = (name: string, w: number, hgt: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void) => {
    const c = document.createElement('canvas'); c.width = Math.max(2, Math.ceil(w * S)); c.height = Math.max(2, Math.ceil(hgt * S));
    draw(c.getContext('2d')!, c.width, c.height);
    ed.images.set(P(name), entryFromCanvas(P(name), c));
  };
  const tone = (back: boolean) => back ? ['#7b8291', '#5d6372'] : ['#d3d8e2', '#a3aab9'];
  const capsule = (back: boolean) => (g: CanvasRenderingContext2D, W: number, H: number) => {
    const r = H / 2 - 1.5;
    const grad = g.createLinearGradient(0, 0, 0, H); const [a, b] = tone(back);
    grad.addColorStop(0, a); grad.addColorStop(0.55, a); grad.addColorStop(1, b);
    g.fillStyle = grad; g.strokeStyle = '#2f3440'; g.lineWidth = 2;
    g.beginPath(); g.roundRect(1.5, 1.5, W - 3, H - 3, r); g.fill(); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.roundRect(r * 0.6, H * 0.18, W - r * 1.2, H * 0.16, H * 0.08); g.fill();
  };
  const oval = (back: boolean) => (g: CanvasRenderingContext2D, W: number, H: number) => {
    const grad = g.createRadialGradient(W * 0.45, H * 0.35, 1, W / 2, H / 2, Math.max(W, H) / 2); const [a, b] = tone(back);
    grad.addColorStop(0, a); grad.addColorStop(1, b);
    g.fillStyle = grad; g.strokeStyle = '#2f3440'; g.lineWidth = 2;
    g.beginPath(); g.ellipse(W / 2, H / 2, W / 2 - 1.5, H / 2 - 1.5, 0, 0, Math.PI * 2); g.fill(); g.stroke();
  };
  // A limb piece runs along its bone, overlapping the next joint by its own thickness.
  const limb = (slot: string, n: string, thick: number, back: boolean, extra = 0) => {
    const len = bone(n).length ?? u;
    img(slot, len + thick + extra, thick, capsule(back));
    put(slot, n, { [slot]: { x: r2((len + extra) / 2), y: 0, rotation: 0, width: r2(len + thick + extra), height: r2(thick) } }, slot);
  };
  const order: (() => void)[] = [];
  for (const side of ['back', 'front'] as const) {
    const back = side === 'back';
    const arm = () => { limb(`${side}-upper-arm`, `${side}-upper-arm`, 0.42 * u, back); limb(`${side}-forearm`, `${side}-forearm`, 0.36 * u, back); limb(`${side}-hand`, `${side}-hand`, 0.34 * u, back, 0.1 * u); };
    const leg = () => { limb(`${side}-thigh`, `${side}-thigh`, 0.62 * u, back); limb(`${side}-shin`, `${side}-shin`, 0.48 * u, back); limb(`${side}-foot`, `${side}-foot`, 0.32 * u, back, 0.1 * u); };
    if (back) { order.push(arm, leg); } else { order.push(() => {}, leg, arm); }
  }
  // Back limbs, hair, body, head, front leg, front arm.
  order[0](); order[1]();
  for (let i = 1; doc.bones.some((b) => b.name === P('hair' + i)); i++) limb('hair' + i, 'hair' + i, (0.34 - i * 0.06) * u, true);
  img('pelvis', 1.15 * u, 0.85 * u, oval(false));
  put('pelvis', 'hip', { pelvis: { x: r2(0.05 * u), y: r2(-0.05 * u), rotation: 0, width: r2(1.15 * u), height: r2(0.85 * u) } }, 'pelvis');
  limb('torso', 'torso', 0.92 * u, false);
  limb('chest', 'chest', 1.08 * u, false, 0.1 * u);
  limb('neck', 'neck', 0.36 * u, false, 0.1 * u);
  const hl = bone('head').length ?? u;
  img('head', hl * 1.18, 0.95 * u, oval(false));
  put('head', 'head', { head: { x: r2(hl * 0.5), y: r2(-0.04 * u), rotation: 0, width: r2(hl * 1.18), height: r2(0.95 * u) } }, 'head');
  // Eye on the face side (local -y faces forward): open and closed pictures for blinking.
  const eye = (closed: boolean) => (g: CanvasRenderingContext2D, W: number, H: number) => {
    g.fillStyle = '#20242c'; g.strokeStyle = '#20242c'; g.lineWidth = Math.max(1.5, H * 0.18); g.lineCap = 'round';
    if (closed) { g.beginPath(); g.moveTo(W * 0.2, H * 0.5); g.quadraticCurveTo(W / 2, H * 0.75, W * 0.8, H * 0.5); g.stroke(); }
    else { g.beginPath(); g.ellipse(W / 2, H / 2, W * 0.22, H * 0.38, 0, 0, Math.PI * 2); g.fill(); }
  };
  img('eye', 0.26 * u, 0.2 * u, eye(false)); img('eye-closed', 0.26 * u, 0.2 * u, eye(true));
  const eyeAt = { x: r2(hl * 0.55), y: r2(-0.3 * u), rotation: -90, width: r2(0.26 * u), height: r2(0.2 * u) };
  put('eye', 'head', { eye: { ...eyeAt }, 'eye-closed': { ...eyeAt } }, 'eye');
  order[3](); order[4]();
}
const r2 = (v: number) => Math.round(v * 100) / 100;

const PART_KO: Record<string, string> = {
  eye: '눈', hair: '머리카락', head: '머리', neck: '목', chest: '가슴', hip: '골반', torso: '몸통', hand: '손', forearm: '아래팔',
  upperArm: '윗팔', arm: '팔', foot: '발', shin: '정강이', thigh: '허벅지', leg: '다리',
};

/** The picture's pixels, so a part is measured by what is drawn rather than by its box. */
function pixelsOf(ed: Editor, name: string) {
  const img = ed.images.get(name);
  if (!img || img.w * img.h > 4096 * 4096) return null;
  try { return { w: img.w, h: img.h, data: img.canvas.getContext('2d')!.getImageData(0, 0, img.w, img.h).data }; } catch { return null; }
}

/** Fits the human rig to pictures already cut into named body parts, then hands over to the automatic motions. */
export async function fitArtDialog(ed: Editor) {
  const counts = new Map<string, number>(), unknown: string[] = [], gear: string[] = [], skipped: string[] = [];
  const ON: Record<string, string> = { hand: '손', 'upper-arm': '윗팔', shin: '정강이', chest: '가슴', neck: '목', hip: '골반', head: '머리' };
  for (const s of ed.doc.slots ?? []) {
    if (!s.attachment) continue;
    const k = partKind(s.name) ?? partKind(s.attachment);
    if (k) { counts.set(k, (counts.get(k) ?? 0) + 1); continue; }
    const g = gearKind(s.name) ?? gearKind(s.attachment);
    if (g === 'skip') skipped.push(s.name);
    else if (g) gear.push(`${s.name}(${g.cloth ? '흔들리는 천' : ON[g.on] ?? g.on})`);
    else unknown.push(s.name);
  }
  const few = (a: string[]) => a.slice(0, 6).join(', ') + (a.length > 6 ? ` 외 ${a.length - 6}개` : '');
  const found = [...counts].map(([k, n]) => `${PART_KO[k]}${n > 1 ? ` ${n}` : ''}`).join(', ');
  const ready = counts.has('head') && ['thigh', 'shin', 'leg'].some((k) => counts.has(k)) && ['torso', 'chest', 'hip'].some((k) => counts.has(k));
  let facing = 'auto';
  const body = h('div', { class: 'form' },
    selectField('바라보는 쪽', facing, [['auto', '자동 (등짐, 발끝, 눈으로 판단)'], ['1', '오른쪽'], ['-1', '왼쪽']], (v) => { facing = v; }),
    h('div', { class: 'info' }, `찾은 조각: ${found || '없음'}.` + (gear.length ? ` 장비: ${few(gear)}.` : '') +
      (unknown.length ? ` 이름으로 알 수 없는 조각(${few(unknown)})은 가장 가까운 뼈에 붙여요.` : '') + (skipped.length ? ` ${few(skipped)}${josa(few(skipped), "은", "는")} 그림자나 배경이라 그대로 둬요.` : '')),
    h('div', { class: 'info' }, '조각 그림이 지금 놓인 자리를 재서 엉덩이, 무릎, 발목, 발끝, 어깨, 팔꿈치, 손목, 목을 찾고, 그 자리에 사람 뼈대를 세운 뒤 조각을 화면에서 움직이지 않게 뼈에 붙여요. 양쪽에 같은 조각이 있으면 먼저 그려지는 쪽을 뒤쪽 팔다리로 봐요.'),
    ready ? '' : h('div', { class: 'info warn' }, '머리, 몸통, 다리 조각이 있어야 해요. 슬롯 이름을 head, body, thigh, shin처럼 (또는 머리, 몸, 허벅지, 정강이) 지어 주세요.'));
  await dialog('그림에 사람 뼈대 맞추기', body, [['맞추기', () => {
    if (!ready) return false;
    let res: ReturnType<typeof fitHumanToArt> = { ok: false, prefix: '', bound: [], guessed: [], notes: [] };
    ed.edit('그림에 사람 뼈대 맞추기', () => { res = fitHumanToArt(ed.doc, { ...(facing === 'auto' ? {} : { facing: Number(facing) as 1 | -1 }), alpha: (n) => pixelsOf(ed, n) }); });
    if (!res.ok) { toast(res.notes.join(' '), 7000); return; }
    ed.select({ kind: 'bone', name: res.prefix + 'hip' });
    const extra = [res.guessed.length ? `${res.guessed.join(', ')}${josa(res.guessed[res.guessed.length - 1], '은', '는')} 그림이 없어 몸 비율로 짐작했어요.` : '', ...res.notes].filter(Boolean).join(' ');
    toast(`조각 ${res.bound.length}개를 사람 뼈대에 붙였어요. 이제 자동 동작으로 움직여 보세요.` + (extra ? ' ' + extra : ''), extra ? 9000 : 4500);
  }], ['취소', () => {}]]);
}

/** Makes sure the shared trail picture exists. */
export function ensureTrailImage(ed: Editor) {
  if (ed.images.has(TRAIL_IMAGE)) return;
  const w = 256, hh = 64, c = document.createElement('canvas');
  c.width = w; c.height = hh;
  c.getContext('2d')!.putImageData(new ImageData(trailPixels(w, hh) as unknown as Uint8ClampedArray<ArrayBuffer>, w, hh), 0, 0);
  ed.images.set(TRAIL_IMAGE, entryFromCanvas(TRAIL_IMAGE, c));
}

/** Adds a swing trail and its picture, as one undoable step. */
export function applyTrail(ed: Editor, o: TrailOptions): TrailResult | null {
  let res: TrailResult | null = null;
  ensureTrailImage(ed);
  ed.edit('공격 궤적', () => { res = addSwingTrail(ed.doc, o); });
  return res;
}

export async function trailDialog(ed: Editor) {
  const anims = Object.keys(ed.doc.animations ?? {});
  if (!anims.length) { toast('먼저 공격 애니메이션을 만들어 주세요.', 4000); return; }
  const found = swingBones(ed.doc);
  const pick = (ed.anim && anims.includes(ed.anim)) ? ed.anim : anims.find((n) => /attack|공격|riposte|반격|slash|베기/i.test(n)) ?? anims[0];
  const st = { animation: pick, bone: fastestBone(ed.doc, pick, found) ?? ed.doc.bones[ed.doc.bones.length - 1].name, length: 7, inner: 35, outer: 100, color: 'ffe7b0', additive: true, from: 0, to: 0 };
  const boneOpts: [string, string][] = [...found.map((n) => [n, `${n} (찾은 무기·손)`] as [string, string]), ...ed.doc.bones.filter((b) => !found.includes(b.name)).map((b) => [b.name, b.name] as [string, string])];
  const boneField = selectField('휘두르는 뼈', st.bone, boneOpts, (v) => { st.bone = v; });
  const boneSel = boneField.querySelector('select')!;
  const body = h('div', { class: 'form' },
    selectField('애니메이션', st.animation, anims.map((n) => [n, n]), (v) => {
      st.animation = v;
      // The bone that moves fastest in the newly picked motion.
      const b = fastestBone(ed.doc, v, found); if (b) { st.bone = b; boneSel.value = b; }
    }),
    boneField,
    h('div', { class: 'pair' },
      numField('꼬리 길이 (프레임)', st.length, (v) => { st.length = v; }, { min: 2, max: 30, digits: 0 }),
      colorField('색', st.color, (v) => { st.color = v; })),
    h('div', { class: 'pair' },
      numField('안쪽 가장자리 (뼈 길이 %)', st.inner, (v) => { st.inner = v; }, { min: -100, max: 200, digits: 0 }),
      numField('바깥 가장자리 (뼈 길이 %)', st.outer, (v) => { st.outer = v; }, { min: -100, max: 300, digits: 0 })),
    h('div', { class: 'pair' },
      numField('보일 때부터 (초, 0이면 자동)', st.from, (v) => { st.from = v; }, { min: 0, max: 30, step: 0.05, digits: 2 }),
      numField('까지 (초)', st.to, (v) => { st.to = v; }, { min: 0, max: 30, step: 0.05, digits: 2 })),
    checkField('빛나게 (더하기 섞기)', st.additive, (v) => { st.additive = v; }),
    h('div', { class: 'info' }, '휘두르는 뼈가 가장 빠르게 움직이는 부분을 찾아, 지나간 자리에 남는 빛 궤적을 메시로 넣어요. 궤적은 땅에 그려진 듯 제자리에 남았다가 꼬리가 따라잡으며 사라져요. 메시, 변형 키, 더하기 섞기만 써서 스파인 2.1과 다키스트 던전에서도 그대로 보여요. 다시 만들면 바꿔요.'));
  await dialog('공격 궤적 넣기', body, [['넣기', () => {
    const res = applyTrail(ed, { animation: st.animation, bone: st.bone, length: st.length, inner: st.inner / 100, outer: st.outer / 100, color: st.color, additive: st.additive, ...(st.from > 0 || st.to > 0 ? { from: st.from, to: st.to || undefined } : {}) });
    if (!res) { toast('그 뼈가 이 애니메이션에서 거의 움직이지 않아요. 다른 뼈를 고르거나 시간을 직접 넣어 주세요.', 6000); return false; }
    ed.setMode('animate');
    ed.anim = st.animation; ed.time = res.from; ed.selKeys.clear(); ed.sk.resetPhysics(); ed.pose(); ed.emit('anim');
    toast(`"${st.animation}"의 ${st.bone}에 궤적을 넣었어요. ${res.notes.join(' ')}`, 5000);
  }], ['취소', () => {}]]);
}
