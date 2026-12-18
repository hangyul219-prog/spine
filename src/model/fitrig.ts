// Fitting the human rig template to a picture that is already cut into parts.
//
// The parts are the skeleton's slots (from a PSD, from cut-out images, or placed by hand), named like body parts in
// English or Korean: head, hair, torso, chest, pelvis, upper arm, forearm, hand, thigh, shin, foot, or whole "arm" and
// "leg". fitHumanToArt measures where each picture sits in the setup pose, works out the joints (hip, knees, ankles,
// toes, shoulders, elbows, wrists, neck), builds the human rig with its bones on those joints, then moves every part
// onto its bone without moving it on screen. After that the automatic motions drive the drawn character.

import { josa } from './korean';
export { josa } from './korean';
import type { Attachment, MeshAttachment, PhysicsData, RegionAttachment, SpineDoc } from './doc';
import { meshWorld, Skeleton } from '../pose/skeleton';
import { autoWeights, gridMesh, unweight, type BoneLike } from './mesh';
import { addHumanRig, WEAPON_RE } from './humanoid';

type P = [number, number];
type PartKind = 'eye' | 'hair' | 'head' | 'neck' | 'chest' | 'hip' | 'torso' | 'hand' | 'forearm' | 'upperArm' | 'arm' | 'foot' | 'shin' | 'thigh' | 'leg';
const RAD = Math.PI / 180;

// Checked in this order: the first match wins, so "forearm" never falls through to "arm", or 손목 (wrist) to 목 (neck).
const KINDS: [PartKind, RegExp][] = [
  ['eye', /eye|pupil|iris|(^|[^가-힣])눈($|[^썹])/],
  ['hair', /hair|bang|ponytail|braid|머리카락|앞머리|뒷머리|옆머리|땋/],
  ['hand', /hand(?!le)|fist|palm|finger|glove|wrist|(^|[^손])손(?!잡)|주먹/],
  ['forearm', /fore[-_ ]?arm|lower[-_ ]?arm|arm[-_ ]?(lower|low|2|b)(?![a-z])|bracer|아래팔|팔뚝|전완/],
  ['upperArm', /upper[-_ ]?arm|arm[-_ ]?(upper|up|1|a)(?![a-z])|bicep|윗팔|위팔|상완/],
  ['arm', /arm(?!o)|sleeve|팔|소매/],
  ['foot', /foot|feet|shoe|boot|toe|sabaton|발|신발|구두/],
  ['shin', /shin|calf|lower[-_ ]?leg|leg[-_ ]?(lower|low|2|b)(?![a-z])|greave|정강|종아리/],
  ['thigh', /thigh|upper[-_ ]?leg|leg[-_ ]?(upper|up|1|a)(?![a-z])|femur|cuisse|허벅/],
  ['leg', /leg|다리/],
  ['neck', /neck|(^|[^손발])목/],
  ['head', /head|face|skull|helm|hood|hat|ear|nose|mouth|brow|jaw|머리|얼굴|투구|모자|귀|코|입|눈썹/],
  ['chest', /chest|breast|bust|ribs|cuirass|upper[-_ ]?body|가슴|흉갑|상체/],
  ['hip', /hip|pelvi|waist|belt|skirt|hakama|kilt|loin|tasset|하카마|골반|엉덩|허리띠|치마|벨트/],
  ['torso', /torso|body|spine|belly|abdom|trunk|tunic|coat|armou?r|몸|허리|배|갑옷|옷/],
];
/**
 * Worn and held things, by name: each follows the bone it is worn on rather than whatever bone its picture
 * happens to sit nearest (a hanging cape is nearest the hand, an axe head nearest a foot).
 * 'hand', 'upper-arm' and 'shin' pick the nearer side.
 */
const GEAR: [RegExp, 'hand' | 'upper-arm' | 'shin' | 'chest' | 'neck' | 'hip' | 'head'][] = [
  [WEAPON_RE, 'hand'],
  [/pauldron|spaulder|shoulder|어깨/, 'upper-arm'],
  [/knee|poleyn|무릎/, 'shin'],
  [/cape|cloak|mantle|망토|케이프/, 'chest'],
  [/backpack|pack|quiver|tank|satchel|배낭|화살통|등짐/, 'chest'],
  [/scarf|collar|cowl|gorget|stole|목도리|스카프|옷깃/, 'neck'],
  [/tabard|loin|apron|sash|faul|허리천|앞치마|천자락/, 'hip'],
  [/crown|horn|plume|뿔|왕관|깃털/, 'head'],
  [/(?<!pony|pig)tail|(?<!머리)꼬리/, 'hip'],
];

/** Long hanging pieces that get a swinging chain of their own from the end they are fastened at: ponytails, braids, tails. */
const STRAND = /ponytail|pigtail|braid|tail|땋|꼬리|포니테일/;
/** Ears get a small bone of their own that bobs a little after the head moves. */
const EAR = /(^|[^a-z])ears?([^a-z]|$)|(^|[-_ ])ear|^ear|귀(?!걸)/;
/** A skirt or wide trousers drawn as one piece over both thighs: it bends with the legs. */
const SKIRT = /skirt|hakama|kilt|치마|하카마|바지/;

/** Gear that hangs loose and swings: capes, tabards, scarves, sashes. */
const CLOTH = /cape|cloak|mantle|tabard|loin|apron|sash|scarf|stole|faul|망토|케이프|앞치마|허리천|천자락|목도리|스카프/;

const SKIP = /shadow|ground|floor|\bbg\b|background|그림자|바닥|배경/;
const FRONT = /(^|[-_ .])(front|fr|f|near|right|r)([-_ .]|$)|^(front|near)|(front|near)$|앞|오른/;
const BACK = /(^|[-_ .])(back|bk|b|far|rear|left|l)([-_ .]|$)|^(back|far|rear)|(back|far|rear)$|뒤|왼/;

export interface FitResult {
  /** False when the picture doesn't have enough body parts to fit a person; nothing was changed. */
  ok: boolean;
  prefix: string;
  /** Slot → the rig bone it now follows. */
  bound: { slot: string; bone: string }[];
  /** Part kinds that were not found and were guessed from body proportions. */
  guessed: string[];
  notes: string[];
}

interface Part { slot: string; kind: PartKind; order: number; side?: 'front' | 'back'; pts: P[] }

/** Classifies a slot (by its name, then its setup attachment's name). */
export function partKind(name: string): PartKind | null {
  const n = name.toLowerCase();
  if (SKIP.test(n)) return null;
  // Worn or held gear is not a body part, whatever else its name says ('axe_head', 'kneecap').
  if (GEAR.some(([re]) => re.test(n))) return null;
  for (const [k, re] of KINDS) if (re.test(n)) return k;
  return null;
}

/** How the fit will treat a slot that is not a body part: worn or held gear (and on what), hanging cloth, or left out. */
export function gearKind(name: string): { on: string; cloth: boolean } | 'skip' | null {
  const n = name.toLowerCase();
  if (SKIP.test(n)) return 'skip';
  const g = GEAR.find(([re]) => re.test(n));
  return g ? { on: g[1], cloth: CLOTH.test(n) } : null;
}

/** Gear that sits on the back, so the body faces away from it. */
const BACK_GEAR = /backpack|pack|quiver|tank|satchel|배낭|화살통|등짐/;

export interface FitOptions {
  prefix?: string;
  facing?: 1 | -1;
  /**
   * The pixels of a picture by its image name, so each part is measured by what is drawn rather than by its
   * rectangle (a ponytail lying across its picture, an arm inside a wide sleeve).
   */
  alpha?: (image: string) => { w: number; h: number; data: Uint8Array | Uint8ClampedArray } | null | undefined;
  /**
   * Joints placed by hand, in world space, which win over the measured ones: front-/back- with shoulder, elbow, wrist,
   * hand (the hand's tip), hip, knee, ankle, toe; and neck, pelvis. Point attachments with these names do the same.
   */
  joints?: Record<string, [number, number]>;
}

/** Joint names of a sleeve that hangs from the arm: where it starts to hang, and its lowest end. */
const SLEEVE_KEYS: Record<string, string> = { sleeve: 'sleeve', 'sleeve-end': 'sleeve-end', 소매: 'sleeve', 소매끝: 'sleeve-end' };

/** Joint names a point attachment (or `joints`) can give, in English or Korean. */
const JOINT_NAMES: Record<string, string> = { shoulder: 'shoulder', elbow: 'elbow', wrist: 'wrist', hand: 'hand', hip: 'hip', knee: 'knee', ankle: 'ankle', toe: 'toe',
  어깨: 'shoulder', 팔꿈치: 'elbow', 손목: 'wrist', 손끝: 'hand', 엉덩이: 'hip', 무릎: 'knee', 발목: 'ankle', 발끝: 'toe' };
function jointKey(name: string): string | null {
  const n = name.toLowerCase().trim();
  if (/^(neck|목)$/.test(n)) return 'neck';
  if (/^(pelvis|골반)$/.test(n)) return 'pelvis';
  const m = /^(front|back|앞|뒤)[-_ ]?(.+)$/.exec(n);
  if (!m) return null;
  const j = JOINT_NAMES[m[2]] ?? SLEEVE_KEYS[m[2].replace(/[_ ]/g, '-')];
  return j ? `${/front|앞/.test(m[1]) ? 'front' : 'back'}-${j}` : null;
}

export function fitHumanToArt(doc: SpineDoc, o: FitOptions = {}): FitResult {
  const res: FitResult = { ok: false, prefix: '', bound: [], guessed: [], notes: [] };
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  const skins = doc.skins ?? [];
  const slots = doc.slots ?? [];

  // 1. Where each part is: the world outline of its setup picture.
  const parts: Part[] = [];
  const loose: { slot: string; pts: P[] }[] = [];
  slots.forEach((s, order) => {
    if (!s.attachment) return;
    const att = findAttachment(doc, s.name, s.attachment);
    if (!att) return;
    const bone = sk.findBone(s.bone);
    const sl = sk.slotByName.get(s.name);
    const pts = (o.alpha && drawn(att, s.attachment, bone, o.alpha)) || outline(att, bone, sl ? () => meshWorld(sk, sl, att as MeshAttachment, null) : undefined);
    if (!pts) return;
    const kind = partKind(s.name) ?? partKind(s.attachment);
    if (kind) parts.push({ slot: s.name, kind, order, pts, side: sideOf(s.name) ?? sideOf(s.attachment) });
    else if (!SKIP.test(s.name.toLowerCase())) loose.push({ slot: s.name, pts });
  });
  void skins;
  // Joints placed by hand: point attachments named for a joint, then the ones passed in.
  const J: Record<string, P> = {};
  for (const s of slots) for (const skin of doc.skins ?? []) for (const [an, a] of Object.entries(skin.attachments?.[s.name] ?? {})) {
    if ((a as { type?: string }).type !== 'point') continue;
    const k = jointKey(an);
    if (k) { const pa = a as { x?: number; y?: number }; J[k] = sk.findBone(s.bone).localToWorld(pa.x ?? 0, pa.y ?? 0) as P; }
  }
  Object.assign(J, o.joints ?? {});
  const of = (k: PartKind) => parts.filter((p) => p.kind === k);
  const hasLeg = of('thigh').length + of('shin').length + of('leg').length > 0;
  const hasBody = of('torso').length + of('chest').length + of('hip').length > 0;
  if (!of('head').length || !hasLeg || !hasBody) {
    const miss = [!of('head').length && '머리', !hasLeg && '다리', !hasBody && '몸통'].filter(Boolean).join(', ');
    res.notes.push(`그림에서 ${miss} 조각을 찾지 못했어요. 슬롯 이름을 head, body, thigh처럼 (또는 머리, 몸, 허벅지) 지어 주세요.`);
    return res;
  }
  // Two of a part: the one drawn first is the far (back) one, whatever the names say. One alone takes its name's side.
  const sides = (k: PartKind) => {
    const list = of(k).sort((a, b) => a.order - b.order);
    if (list.length >= 2) {
      const named = list.every((p) => p.side);
      const front = named ? list.filter((p) => p.side === 'front') : list.slice(Math.ceil(list.length / 2));
      const back = named ? list.filter((p) => p.side === 'back') : list.slice(0, Math.ceil(list.length / 2));
      if (front.length && back.length) return { front, back };
      return { front: list.slice(Math.ceil(list.length / 2)), back: list.slice(0, Math.ceil(list.length / 2)) };
    }
    return list[0]?.side === 'back' ? { front: [], back: list } : { front: list, back: [] };
  };
  const all = (ps: Part[]) => ps.flatMap((p) => p.pts);

  // 2. The overall frame: ground, height, facing.
  const every = all(parts);
  const ground = Math.min(...every.map((p) => p[1]));
  const top = Math.max(...every.map((p) => p[1]));
  const H = top - ground;
  const headBox = box(all(of('head')));

  // 3. Legs: hip joint, knee, ankle, toe for each side.
  type Leg = { hip: P; knee: P; ankle: P; toe?: P };
  const legs: Partial<Record<'front' | 'back', Leg>> = {};
  for (const side of ['front', 'back'] as const) {
    const thigh = sides('thigh')[side], shin = sides('shin')[side], whole = sides('leg')[side], foot = sides('foot')[side];
    let hip: P | undefined, knee: P | undefined, ankle: P | undefined;
    if (thigh.length) { const [a, b] = ends(all(thigh)); [hip, knee] = a[1] > b[1] ? [a, b] : [b, a]; }
    if (shin.length) {
      const [a, b] = ends(all(shin)); const [hi, lo] = a[1] > b[1] ? [a, b] : [b, a];
      knee = knee ? mid(knee, hi) : hi; ankle = lo;
    }
    if (!hip && !knee && whole.length) {
      const [a, b] = ends(all(whole)); const [hi, lo] = a[1] > b[1] ? [a, b] : [b, a];
      hip = hi; ankle = lo; knee = lerp(hi, lo, 0.5);
    }
    hip = J[`${side}-hip`] ?? hip; knee = J[`${side}-knee`] ?? knee; ankle = J[`${side}-ankle`] ?? ankle;
    if (!hip && !knee) continue;
    let toe: P | undefined = J[`${side}-toe`];
    if (foot.length && !toe) {
      const fp = all(foot), [a, b] = ends(fp);
      if (!ankle) { const fb = box(fp); ankle = [(fb.x0 + fb.x1) / 2, fb.y0 + (fb.y1 - fb.y0) * 0.6]; }
      // The toe is the end of the foot farther from the ankle; the ankle sits above the heel.
      toe = dist(a, ankle) > dist(b, ankle) ? a : b;
      toe = [toe[0], Math.min(toe[1], ankle[1])];
    }
    if (!ankle) { ankle = [knee![0], ground + 0.03 * H]; res.guessed.push('정강이'); }
    if (!knee) knee = lerp(hip!, ankle, 0.5);
    if (!hip) { hip = [knee[0], knee[1] + dist(knee, ankle)]; res.guessed.push('허벅지'); }
    legs[side] = { hip, knee, ankle, toe };
  }
  if (!legs.front && legs.back) legs.front = legs.back;
  if (!legs.back && legs.front) { legs.back = legs.front; res.guessed.push('뒤쪽 다리'); }
  const LF = legs.front!, LB = legs.back!;
  // Facing: as asked; else away from a pack worn on the back (a sure sign in a three-quarter view, where
  // feet point at the viewer); else where the toes point, else where the eyes sit on the head, else right.
  let facing = 0;
  const pack = loose.filter((l) => BACK_GEAR.test(l.slot.toLowerCase()));
  const chestBox = box(all([...of('chest'), ...of('torso')]));
  if (o.facing) facing = o.facing;
  else if (pack.length && Number.isFinite(chestBox.cx)) {
    const d = box(pack.flatMap((l) => l.pts)).cx - chestBox.cx;
    if (Math.abs(d) > 0.02 * H) { facing = d > 0 ? -1 : 1; res.notes.push(`등에 멘 ${pack[0].slot}의 반대쪽을 앞으로 봤어요.`); }
  }
  // A toe counts only when the foot clearly points sideways: one drawn toward the viewer points down.
  if (!facing) for (const l of [LF, LB]) if (l.toe && Math.abs(l.toe[0] - l.ankle[0]) > 0.35 * dist(l.toe, l.ankle)) facing += Math.sign(l.toe[0] - l.ankle[0]);
  if (!facing && of('eye').length) facing = Math.sign(box(all(of('eye'))).cx - headBox.cx);
  const f: 1 | -1 = facing < 0 ? -1 : 1;
  for (const l of [LF, LB]) {
    if (!l.toe) { l.toe = [l.ankle[0] + f * 0.12 * H, ground + 0.01 * H]; if (!res.guessed.includes('발')) res.guessed.push('발'); }
    // A foot drawn toward the viewer can read as pointing backward: keep its length, turn it to the facing.
    else if (Math.sign(l.toe[0] - l.ankle[0]) === -f) { const len = Math.max(dist(l.toe, l.ankle), 0.06 * H); l.toe = [l.ankle[0] + f * len * 0.9, Math.min(l.toe[1], ground + 0.02 * H)]; }
    // A dead-straight leg gives IK no side to bend to: nudge the knee forward a hair.
    const side = cross(sub(l.knee, l.hip), sub(l.ankle, l.knee));
    if (Math.abs(side) < 1e-6 * H * H) l.knee = [l.knee[0] + f * 0.005 * H, l.knee[1]];
  }

  // 4. Body: pelvis, torso, chest, neck, head, hair.
  const pelvis: P = J.pelvis ?? mid(LF.hip, LB.hip);
  const bodyPts = all([...of('torso'), ...of('chest')]);
  const bodyBox = box(bodyPts.length ? bodyPts : all(of('hip')));
  const headBase: P = [headBox.cx, headBox.y0 + 0.12 * (headBox.y1 - headBox.y0)];
  const neckPart = of('neck');
  let neckBase: P;
  if (neckPart.length) { const [a, b] = ends(all(neckPart)); neckBase = a[1] < b[1] ? a : b; }
  else neckBase = lerp([bodyBox.cx, bodyBox.y1], headBase, 0.35);
  if (J.neck) neckBase = J.neck;
  if (neckBase[1] >= headBase[1]) neckBase = [headBase[0], headBase[1] - 0.04 * H];
  let chestBase: P;
  const chestPart = of('chest');
  if (chestPart.length && of('torso').length) { const [a, b] = ends(all(chestPart)); chestBase = a[1] < b[1] ? a : b; }
  else chestBase = lerp(pelvis, neckBase, 0.52);
  const headTop: P = [headBox.cx, headBox.y1];

  // Arms: shoulder, elbow, wrist, hand tip.
  type Arm = { sh: P; el: P; wr: P; tip: P };
  const arms: Partial<Record<'front' | 'back', Arm>> = {};
  const shoulderGuess: P = lerp(chestBase, neckBase, 0.8);
  for (const side of ['front', 'back'] as const) {
    const up = sides('upperArm')[side], lo = sides('forearm')[side], hand = sides('hand')[side], whole = sides('arm')[side];
    let sh: P | undefined, el: P | undefined, wr: P | undefined, tip: P | undefined;
    if (up.length) { const [a, b] = ends(all(up)); [sh, el] = dist(a, shoulderGuess) < dist(b, shoulderGuess) ? [a, b] : [b, a]; }
    if (lo.length) {
      const [a, b] = ends(all(lo)), ref = el ?? shoulderGuess;
      const [n, x] = dist(a, ref) < dist(b, ref) ? [a, b] : [b, a];
      el = el ? mid(el, n) : n; wr = x;
    }
    if (!sh && !el && whole.length) {
      const [a, b] = ends(all(whole)); const [n, x] = dist(a, shoulderGuess) < dist(b, shoulderGuess) ? [a, b] : [b, a];
      sh = n; el = lerp(n, x, 0.47); wr = lerp(n, x, 0.88); tip = x;
    }
    if (hand.length) {
      const hp = all(hand), [a, b] = ends(hp), ref = wr ?? el ?? shoulderGuess;
      const [n, x] = dist(a, ref) < dist(b, ref) ? [a, b] : [b, a];
      wr = wr ? mid(wr, n) : n; tip = x;
    }
    sh = J[`${side}-shoulder`] ?? sh; el = J[`${side}-elbow`] ?? el; wr = J[`${side}-wrist`] ?? wr; tip = J[`${side}-hand`] ?? tip;
    if (!sh && !el && !wr) continue;
    sh ??= shoulderGuess;
    el ??= lerp(sh, wr!, 0.5);
    wr ??= add(el, sub(el, sh));
    tip ??= add(wr, mul(sub(wr, el), 0.35));
    arms[side] = { sh, el, wr, tip };
  }
  const armLen = 0.38 * H;
  if (!arms.front && !arms.back) {
    res.guessed.push('팔');
    const hang = (dx: number): Arm => ({ sh: shoulderGuess, el: [shoulderGuess[0] + dx, shoulderGuess[1] - armLen * 0.47], wr: [shoulderGuess[0] + dx * 1.6, shoulderGuess[1] - armLen * 0.88], tip: [shoulderGuess[0] + dx * 1.7, shoulderGuess[1] - armLen] });
    arms.front = hang(f * 0.01 * H); arms.back = hang(-f * 0.01 * H);
  }
  if (!arms.front) arms.front = arms.back;
  if (!arms.back) { arms.back = arms.front; res.guessed.push('뒤쪽 팔'); }

  // 5. Build the template, then move every bone onto the measured joints.
  const strandHair = (p: Part) => STRAND.test(p.slot.toLowerCase());
  const sharedHair = of('hair').filter((p) => !strandHair(p));
  const made = addHumanRig(doc, { height: Math.max(1, H), prefix: o.prefix, hairBones: sharedHair.length ? 3 : 0 });
  const N = (n: string) => made.prefix + n;
  res.prefix = made.prefix;
  const bone = (n: string) => doc.bones.find((b) => b.name === N(n))!;
  const rootB = sk.findBone(doc.bones[0].name);
  const world = new Map<string, { at: P; rot: number }>();
  world.set(doc.bones[0].name, { at: [rootB.worldX, rootB.worldY], rot: rootB.worldRotationX });
  const place = (n: string, from: P, to: P | null, rot?: number) => {
    const b = bone(n), par = world.get(b.parent!)!;
    const d = sub(from, par.at), c = Math.cos(-par.rot * RAD), s = Math.sin(-par.rot * RAD);
    b.x = r(d[0] * c - d[1] * s); b.y = r(d[0] * s + d[1] * c);
    const wr = to ? Math.atan2(to[1] - from[1], to[0] - from[0]) / RAD : rot ?? par.rot;
    b.rotation = r(wrap(wr - par.rot));
    if (to) b.length = r(Math.max(1e-3, dist(from, to)));
    world.set(N(n), { at: from, rot: wr });
  };
  // The pelvis bone points forward along the facing.
  place('hip', pelvis, null, f > 0 ? 0 : 180);
  place('torso', pelvis, chestBase);
  place('chest', chestBase, neckBase);
  place('neck', neckBase, headBase);
  place('head', headBase, headTop);
  // Hair: from the back of the crown down along the hair picture, or straight down behind the head.
  const hairN = doc.bones.filter((b) => b.name.startsWith(N('hair'))).length;
  if (hairN) {
    const crown: P = [headBox.cx - f * 0.3 * (headBox.x1 - headBox.x0), headBox.y0 + 0.8 * (headBox.y1 - headBox.y0)];
    let end: P = [crown[0] - f * 0.04 * H, crown[1] - 0.16 * H];
    if (sharedHair.length) { const hb = box(all(sharedHair)); end = [f > 0 ? hb.x0 : hb.x1, hb.y0]; if (dist(end, crown) < 0.03 * H) end = [crown[0], crown[1] - 0.1 * H]; }
    for (let i = 1; i <= hairN; i++) place('hair' + i, lerp(crown, end, (i - 1) / hairN), lerp(crown, end, i / hairN));
  }
  for (const side of ['back', 'front'] as const) {
    const A = arms[side]!;
    place(`${side}-upper-arm`, A.sh, A.el); place(`${side}-forearm`, A.el, A.wr); place(`${side}-hand`, A.wr, A.tip);
    const L = side === 'front' ? LF : LB;
    place(`${side}-thigh`, L.hip, L.knee); place(`${side}-shin`, L.knee, L.ankle); place(`${side}-foot`, L.ankle, L.toe!);
    place(`${side}-foot-target`, L.ankle, null, world.get(doc.bones[0].name)!.rot);
    const ik = doc.ik!.find((c) => c.name === N(`${side}-leg-ik`))!;
    ik.bendPositive = cross(sub(L.knee, L.hip), sub(L.ankle, L.knee)) > 0;
    const level = doc.transform!.find((c) => c.name === N(`${side}-foot-level`))!;
    level.rotation = r(wrap(world.get(N(`${side}-foot`))!.rot - world.get(N(`${side}-foot-target`))!.rot));
  }

  // 6. Move each part onto its bone, keeping it where it is on screen.
  const target: Record<PartKind, (s: 'front' | 'back') => string> = {
    eye: () => 'head', hair: () => 'hair1', head: () => 'head', neck: () => 'neck', chest: () => 'chest', hip: () => 'hip', torso: () => 'torso',
    hand: (s) => `${s}-hand`, forearm: (s) => `${s}-forearm`, upperArm: (s) => `${s}-upper-arm`, arm: (s) => `${s}-upper-arm`,
    foot: (s) => `${s}-foot`, shin: (s) => `${s}-shin`, thigh: (s) => `${s}-thigh`, leg: (s) => `${s}-thigh`,
  };
  if (!hairN) target.hair = () => 'head';
  const sideOfPart = new Map<string, 'front' | 'back'>();
  for (const k of ['hand', 'forearm', 'upperArm', 'arm', 'foot', 'shin', 'thigh', 'leg'] as PartKind[]) { const s = sides(k); for (const p of s.front) sideOfPart.set(p.slot, 'front'); for (const p of s.back) sideOfPart.set(p.slot, 'back'); }
  let after = new Skeleton(doc); after.setToSetup(); after.updateWorld();
  const move = (slotName: string, to: string) => {
    const slot = slots.find((s) => s.name === slotName)!;
    // A slot already moved once (a strand or an ear goes onto the head first) is found on the new skeleton.
    const from = sk.findBone(slot.bone) ?? after.findBone(slot.bone), into = after.findBone(to);
    for (const skin of doc.skins ?? []) {
      const atts = skin.attachments?.[slotName];
      if (!atts) continue;
      for (const k of Object.keys(atts)) {
        if (rebind(atts[k], from, into)) continue;
        // A mesh weighted to the old bones: keep every point where it is on screen, held by the new bone alone.
        const m = atts[k] as MeshAttachment, old = sk.slotByName.get(slotName);
        if ((m as { type?: string }).type !== 'mesh' || !old) { res.notes.push(`${slotName}의 ${k}는 그대로 두었어요.`); continue; }
        const w = meshWorld(sk, old, m, null);
        m.vertices = unweight(m, (i) => [w[i * 2], w[i * 2 + 1]], { index: into.index, a: into.a, b: into.b, c: into.c, d: into.d, worldX: into.worldX, worldY: into.worldY, length: 0 });
        res.notes.push(`${slotName}의 ${k}는 여러 뼈에 묶인 메시라서 화면 자리는 그대로 두고 새 뼈 하나에 붙였어요. 휘게 하려면 자동 가중치를 다시 눌러 주세요.`);
      }
    }
    slot.bone = to;
    res.bound.push({ slot: slotName, bone: to });
  };
  for (const p of parts) move(p.slot, N((p.kind === 'hair' && strandHair(p) ? () => 'head' : target[p.kind])(sideOfPart.get(p.slot) ?? 'front')));
  // Unnamed pictures that sit on the root (a weapon, a cape) follow the nearest bone.
  const segs = [...world.entries()].filter(([n]) => n.startsWith(made.prefix) && !n.endsWith('-target')).map(([n, w]) => {
    const b = doc.bones.find((x) => x.name === n)!; return { n, a: w.at, b: add(w.at, [Math.cos(w.rot * RAD) * (b.length ?? 0), Math.sin(w.rot * RAD) * (b.length ?? 0)]) as P };
  });
  const nextOrder = () => 1 + Math.max(-1, ...[...(doc.ik ?? []), ...(doc.transform ?? []), ...(doc.path ?? []), ...(doc.physics ?? [])].map((c) => (c as { order?: number }).order ?? 0));
  const newBone = (base: string, parent: string, at: P, wr: number, length: number) => {
    let name = N(base); for (let i = 2; doc.bones.some((b) => b.name === name); i++) name = N(`${base}${i}`);
    const par = world.get(parent)!, d = sub(at, par.at), c = Math.cos(-par.rot * RAD), s = Math.sin(-par.rot * RAD);
    doc.bones.push({ name, parent, x: r(d[0] * c - d[1] * s), y: r(d[0] * s + d[1] * c), rotation: r(wrap(wr - par.rot)), length: r(length), color: 'e0a040ff' });
    world.set(name, { at, rot: wr });
    after = new Skeleton(doc); after.setToSetup(); after.updateWorld();
    return name;
  };
  const usable = segs.filter((s) => !s.n.startsWith(N('hair')) || sharedHair.length);
  // A strand (ponytail, braid, tail) hangs from the end nearer the bone it is fastened to and swings on its own chain.
  const strand = (slot: string, pts: P[], on: string, preset: Partial<PhysicsData>, n = 3) => {
    const seg = segs.find((s) => s.n === on);
    let [a, b] = ends(pts);
    if (seg && segDist(b, seg.a, seg.b) < segDist(a, seg.a, seg.b)) [a, b] = [b, a];
    const wr = Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD, chain: string[] = [];
    for (let i = 0, par = on; i < n; i++) {
      const p0 = lerp(a, b, i / n), p1 = lerp(a, b, (i + 1) / n);
      par = newBone(slot.replace(/[^\w가-힣-]+/g, '-'), par, p0, wr, Math.max(1, dist(p0, p1)));
      chain.push(par);
      // Links farther out swing a little more freely.
      (doc.physics ??= []).push({ name: par, order: nextOrder(), bone: par, ...preset, strength: (preset.strength ?? 100) * (1 - 0.15 * i), inertia: Math.min(1, (preset.inertia ?? 0.5) + 0.08 * i) } as PhysicsData);
    }
    move(slot, chain[0]);
    chainMesh(doc, after, slot, chain, n);
    res.notes.push(`${slot}${josa(slot, '은', '는')} 묶인 쪽부터 뼈 ${n}개 사슬과 메시로 만들어 따로 흔들리게 했어요.`);
  };
  for (const p of parts) if (p.kind === 'hair' && strandHair(p)) strand(p.slot, p.pts, N('head'), { rotate: 1, inertia: 0.5, strength: 90, damping: 0.85, mass: 1 });
  // Ears: a short bone from the base, which bobs after the head.
  const headCore = parts.filter((p) => p.kind === 'head' && !EAR.test(p.slot.toLowerCase()));
  const headC = centroid(all(headCore.length ? headCore : of('head')));
  for (const p of parts) if (p.kind === 'head' && EAR.test(p.slot.toLowerCase())) {
    let [a, b] = ends(p.pts);
    if (dist(b, headC) < dist(a, headC)) [a, b] = [b, a];
    const base = lerp(a, b, 0.1), wr = Math.atan2(b[1] - base[1], b[0] - base[0]) / RAD;
    const bn = newBone(p.slot.replace(/[^\w가-힣-]+/g, '-'), N('head'), base, wr, Math.max(1, dist(base, b)));
    (doc.physics ??= []).push({ name: bn, order: nextOrder(), bone: bn, rotate: 1, inertia: 0.6, strength: 140, damping: 0.8, mass: 1 } as PhysicsData);
    move(p.slot, bn);
  }
  // A whole arm drawn in one piece bends at the elbow and wrist: it becomes a mesh over the arm's three bones.
  for (const p of parts) if (p.kind === 'arm') {
    const side = sideOfPart.get(p.slot) ?? 'front';
    if (sides('forearm')[side].length || sides('hand')[side].length) continue;
    const bones = [N(`${side}-upper-arm`), N(`${side}-forearm`), N(`${side}-hand`)];
    // A wide sleeve that hangs from the arm (its start and end given as joints) swings on a chain of its own.
    const s0 = J[`${side}-sleeve`], s1 = J[`${side}-sleeve-end`];
    if (s0 && s1) {
      const wr = Math.atan2(s1[1] - s0[1], s1[0] - s0[0]) / RAD;
      for (let i = 0, par = N(`${side}-forearm`); i < 2; i++) {
        const a = lerp(s0, s1, i / 2), b = lerp(s0, s1, (i + 1) / 2);
        par = newBone(`${side}-sleeve`, par, a, wr, Math.max(1, dist(a, b)));
        // The sleeve hangs from the arm instead of turning with it: raise the arm and the cloth still falls.
        if (i === 0) { const sb = doc.bones.find((x) => x.name === par)!; sb.inherit = 'noRotationOrReflection'; sb.rotation = r(wrap(wr - world.get(doc.bones[0].name)!.rot)); }
        bones.push(par);
        (doc.physics ??= []).push({ name: par, order: nextOrder(), bone: par, rotate: 1, inertia: 0.7, strength: 70 - i * 15, damping: 0.8, mass: 1.5, gravity: 12 } as PhysicsData);
      }
    }
    chainMesh(doc, after, p.slot, bones, 4 + (s0 && s1 ? 2 : 0), 4 + (s0 && s1 ? 2 : 0));
    res.notes.push(`한 장으로 그린 ${p.slot}${josa(p.slot, '은', '는')} 메시로 만들어 팔꿈치와 손목에서 휘게 했어요${s0 && s1 ? '. 늘어진 소매는 따로 흔들려요' : ''}.`);
  }
  // A skirt or hakama over both thighs follows the legs.
  for (const p of parts) if (p.kind === 'hip' && SKIRT.test(p.slot.toLowerCase())) {
    chainMesh(doc, after, p.slot, [N('hip'), N('front-thigh'), N('back-thigh'), N('front-shin'), N('back-shin')], 3, 6);
    res.notes.push(`${p.slot}${josa(p.slot, '은', '는')} 메시로 만들어 두 다리를 따라 움직이게 했어요.`);
  }
  const nearest = (c: P, among = usable) => among.reduce((m, s) => { const dd = segDist(c, s.a, s.b); return dd < m.d ? { d: dd, n: s.n } : m; }, { d: Infinity, n: '' });
  for (const l of loose) {
    const slot = slots.find((s) => s.name === l.slot)!;
    if (slot.bone !== doc.bones[0].name) continue;
    const c = centroid(l.pts);
    const nm = l.slot.toLowerCase(), gear = GEAR.find(([re]) => re.test(nm))?.[1];
    if (gear && STRAND.test(nm)) { strand(l.slot, l.pts, N(gear), { rotate: 1, inertia: 0.45, strength: 120, damping: 0.88, mass: 1, gravity: 10 }, 4); continue; }
    if (gear) {
      const two = gear === 'hand' || gear === 'upper-arm' || gear === 'shin';
      const n = two ? nearest(c, usable.filter((s) => s.n === N(`front-${gear}`) || s.n === N(`back-${gear}`))).n : N(gear);
      if (n && gear === 'upper-arm') {
        // A shoulder plate sits on the shoulder and only partly turns with the arm, so a raised arm
        // does not lift it off the body like a wing.
        const arm = world.get(n)!, b = newBone(`${n.slice(made.prefix.length)}-pad`, N('chest'), arm.at, arm.rot, 0.06 * H);
        (doc.transform ??= []).push({ name: b, order: nextOrder(), bones: [b], target: n, rotation: 0, mixRotate: 0.35, mixX: 0, mixScaleX: 0, mixShearY: 0 });
        move(l.slot, b); continue;
      }
      if (n && CLOTH.test(nm)) {
        // Hanging cloth swings on a chain of bones from where it is fastened, each driven by physics, and the
        // picture becomes a mesh weighted along the chain so it bends and ripples instead of swinging stiffly.
        const bx = box(l.pts), top: P = [bx.cx, bx.y1], low: P = [bx.cx, bx.y0];
        const wr = Math.atan2(low[1] - top[1], low[0] - top[0]) / RAD, chain: string[] = [];
        for (let i = 0, par = n; i < CLOTH_BONES; i++) {
          const a = lerp(top, low, i / CLOTH_BONES), b = lerp(top, low, (i + 1) / CLOTH_BONES);
          par = newBone(`${l.slot}-cloth`, par, a, wr, Math.max(1, dist(a, b)));
          chain.push(par);
          // Lower links swing a little more freely.
          (doc.physics ??= []).push({ name: par, order: nextOrder(), bone: par, rotate: 1, inertia: 0.6, strength: 60 - i * 10, damping: 0.8, gravity: 20 } as PhysicsData);
        }
        move(l.slot, chain[0]);
        chainMesh(doc, after, l.slot, chain, CLOTH_BONES);
        res.notes.push(`${l.slot}${josa(l.slot, '은', '는')} 뼈 ${chain.length}개 사슬과 메시로 만들어 천처럼 휘며 흔들리게 했어요.`);
        continue;
      }
      if (n) { move(l.slot, n); continue; }
    }
    const best = nearest(c);
    if (best.n) { move(l.slot, best.n); res.notes.push(`이름으로 부위를 알 수 없는 ${l.slot}${josa(l.slot, '은', '는')} 가장 가까운 ${best.n}에 붙였어요.`); }
  }
  if (Object.keys(doc.animations ?? {}).length) res.notes.push('이미 있던 애니메이션의 메시 변형 키는 옮기지 않았어요.');
  res.ok = true;
  return res;
}

/** How many bones a hanging cloth gets. */
const CLOTH_BONES = 3;

/**
 * Turns a slot's pictures into grid meshes weighted to the given bones, keeping them where they are on screen.
 * The grid is denser along the chain: 3 cells per bone across `links`, and `across` cells the other way.
 */
function chainMesh(doc: SpineDoc, sk: Skeleton, slot: string, chain: string[], links: number, across = 3) {
  const s = doc.slots?.find((x) => x.name === slot);
  const b0 = sk.findBone(s?.bone ?? chain[0]);
  const first = sk.findBone(chain[0]), last = sk.findBone(chain[chain.length - 1]);
  const like = (name: string): BoneLike => { const o = sk.findBone(name); return { index: o.index, a: o.a, b: o.b, c: o.c, d: o.d, worldX: o.worldX, worldY: o.worldY, length: o.data.length ?? 0 }; };
  // The chain's direction on screen.
  const tip: P = [last.worldX + last.a * (last.data.length ?? 0), last.worldY + last.c * (last.data.length ?? 0)];
  const dir = Math.atan2(tip[1] - first.worldY, tip[0] - first.worldX);
  for (const skin of doc.skins ?? []) {
    const atts = skin.attachments?.[slot];
    if (!atts) continue;
    for (const k of Object.keys(atts)) {
      const a = atts[k] as RegionAttachment & { type?: string };
      if ((a.type ?? 'region') !== 'region' || a.sequence) continue;
      // The picture's own x axis on screen, against the chain's direction.
      const ax = Math.atan2(b0.c, b0.a) + (a.rotation ?? 0) * RAD;
      const along = Math.abs(Math.cos(ax - dir)) > Math.abs(Math.sin(ax - dir));
      const n = Math.max(3, 3 * links);
      const m = gridMesh(a, along ? n : across, along ? across : n);
      const world = (i: number) => b0.localToWorld(m.vertices[i * 2], m.vertices[i * 2 + 1]) as [number, number];
      m.vertices = autoWeights(m, world, chain.map(like), 2);
      atts[k] = m;
    }
  }
}

// ---------------------------------------------------------------- geometry

function findAttachment(doc: SpineDoc, slot: string, name: string): Attachment | undefined {
  const skins = doc.skins ?? [];
  return (skins.find((s) => s.name === 'default') ?? skins[0])?.attachments?.[slot]?.[name] ?? skins.map((s) => s.attachments?.[slot]?.[name]).find(Boolean);
}

type B = ReturnType<Skeleton['findBone']>;
/** World points where a region's picture is actually drawn (opaque pixels on a grid), or null when the pixels are unknown. */
function drawn(att: Attachment, name: string, bone: B, alpha: NonNullable<FitOptions['alpha']>): P[] | null {
  const type = (att as { type?: string }).type ?? 'region';
  if (type !== 'region') return null;
  const a = att as RegionAttachment & { path?: string }, img = alpha(a.path ?? name);
  if (!img || !img.w || !img.h) return null;
  const m = regionMatrix(a), step = Math.max(1, Math.round(Math.sqrt((img.w * img.h) / 1500)));
  const sx = a.width / img.w, sy = a.height / img.h, pts: P[] = [];
  for (let y = 0; y < img.h; y += step) for (let x = 0; x < img.w; x += step) {
    if (img.data[(y * img.w + x) * 4 + 3] < 128) continue;
    pts.push(bone.localToWorld(...apply(m, [(x + 0.5 - img.w / 2) * sx, (img.h / 2 - y - 0.5) * sy])));
  }
  return pts.length >= 3 ? pts : null;
}
/** World points outlining a region or a mesh, or null for anything else. */
function outline(att: Attachment, bone: B, weightedWorld?: () => Float32Array): P[] | null {
  const type = (att as { type?: string }).type ?? 'region';
  if (type === 'region') {
    const a = att as RegionAttachment, m = regionMatrix(a);
    const w = a.width / 2, h = a.height / 2;
    return ([[-w, -h], [w, -h], [w, h], [-w, h]] as P[]).map((p) => bone.localToWorld(...apply(m, p)));
  }
  if (type === 'mesh') {
    const m = att as MeshAttachment;
    if (m.vertices.length !== (m.uvs?.length ?? 0)) {
      // Weighted: where its bones put it in the setup pose.
      if (!weightedWorld) return null;
      const w = weightedWorld(), pts: P[] = [];
      for (let i = 0; i < w.length; i += 2) pts.push([w[i], w[i + 1]]);
      return pts;
    }
    const pts: P[] = [];
    for (let i = 0; i < m.vertices.length; i += 2) pts.push(bone.localToWorld(m.vertices[i], m.vertices[i + 1]));
    return pts;
  }
  return null;
}

type M = [number, number, number, number, number, number]; // a b c d tx ty
const apply = (m: M, p: P): P => [m[0] * p[0] + m[1] * p[1] + m[4], m[2] * p[0] + m[3] * p[1] + m[5]];
function regionMatrix(a: RegionAttachment): M {
  const c = Math.cos((a.rotation ?? 0) * RAD), s = Math.sin((a.rotation ?? 0) * RAD), sx = a.scaleX ?? 1, sy = a.scaleY ?? 1;
  return [c * sx, -s * sy, s * sx, c * sy, a.x ?? 0, a.y ?? 0];
}
const boneMatrix = (b: B): M => [b.a, b.b, b.c, b.d, b.worldX, b.worldY];
const mulM = (p: M, q: M): M => [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3], p[0] * q[4] + p[1] * q[5] + p[4], p[2] * q[4] + p[3] * q[5] + p[5]];
function inv(m: M): M {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + b * m[5]), -(c * m[4] + d * m[5])];
}

/** Re-expresses an attachment in another bone's space so it doesn't move on screen. False for a weighted mesh. */
function rebind(att: Attachment, from: B, into: B): boolean {
  const type = (att as { type?: string }).type ?? 'region';
  const T = mulM(inv(boneMatrix(into)), boneMatrix(from));
  if (type === 'region' || type === 'point') {
    const a = att as RegionAttachment;
    const m = mulM(T, type === 'region' ? regionMatrix(a) : [Math.cos((a.rotation ?? 0) * RAD), -Math.sin((a.rotation ?? 0) * RAD), Math.sin((a.rotation ?? 0) * RAD), Math.cos((a.rotation ?? 0) * RAD), a.x ?? 0, a.y ?? 0]);
    const sx = Math.hypot(m[0], m[2]), rot = Math.atan2(m[2], m[0]) / RAD, det = m[0] * m[3] - m[1] * m[2];
    a.x = r(m[4]); a.y = r(m[5]); a.rotation = r(rot);
    if (type === 'region') { a.scaleX = r(sx); a.scaleY = r(det / sx || 1); if (a.scaleX === 1) delete a.scaleX; if (a.scaleY === 1) delete a.scaleY; }
    return true;
  }
  if (type === 'mesh' || type === 'boundingbox' || type === 'clipping' || type === 'path') {
    const v = (att as { vertices: number[] }).vertices, uvs = (att as { uvs?: number[] }).uvs;
    const weighted = type === 'mesh' ? v.length !== (uvs?.length ?? 0) : v.length !== 2 * ((att as { vertexCount?: number }).vertexCount ?? v.length / 2);
    if (weighted) return false;
    for (let i = 0; i < v.length; i += 2) { const [x, y] = apply(T, [v[i], v[i + 1]]); v[i] = r(x); v[i + 1] = r(y); }
    return true;
  }
  return true;
}

/** The two ends of a shape's long axis (principal axis through its centre). */
function ends(pts: P[]): [P, P] {
  const c = centroid(pts);
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of pts) { xx += (x - c[0]) ** 2; xy += (x - c[0]) * (y - c[1]); yy += (y - c[1]) ** 2; }
  const ang = 0.5 * Math.atan2(2 * xy, xx - yy), u: P = [Math.cos(ang), Math.sin(ang)];
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const t = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1]; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  // A picture's ends lie a little inside its edge: joints sit where the rounded ends overlap the next part.
  const inset = 0.06 * (hi - lo);
  return [add(c, mul(u, lo + inset)), add(c, mul(u, hi - inset))];
}
const centroid = (pts: P[]): P => { let x = 0, y = 0; for (const p of pts) { x += p[0]; y += p[1]; } return [x / pts.length, y / pts.length]; };
function box(pts: P[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
function segDist(p: P, a: P, b: P) {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2 || 1)));
  return dist(p, add(a, mul(ab, t)));
}
/** Korean particle after a word: 은/는, 이/가, 을/를 by whether its last syllable ends in a consonant. */

function sideOf(name: string): 'front' | 'back' | undefined {
  const n = name.toLowerCase();
  const fr = FRONT.test(n), bk = BACK.test(n);
  return fr && !bk ? 'front' : bk && !fr ? 'back' : undefined;
}
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180;
const r = (v: number) => Math.round(v * 1e4) / 1e4;
