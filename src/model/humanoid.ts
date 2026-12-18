// A human rig template and procedural motions for human-shaped skeletons.
//
// addHumanRig builds a side-view body (pelvis, spine, chest, neck, head, hair chain, two arms, two legs with IK and
// level feet, hair physics) sized to a height. findHuman reads any skeleton's bone names and hierarchy to learn which
// bone is which, and makeMotion writes looping idle (breathing), blink, walk and run animations for it. Legs follow a
// real gait: the planted foot slides back at a steady ground speed, the swinging foot lifts and reaches forward, the
// pelvis dips on each contact, arms swing against the legs with the forearms trailing. With foot IK targets the
// targets get the keys; without them the leg rotations are solved per frame so the feet still land where they should.

import type { AnimationData, BoneData, IkData, Key, PhysicsData, SpineDoc } from './doc';
import { applyAnimation, Skeleton } from '../pose/skeleton';
import { PRESETS, setCurve, setKey, type Norm } from './keys';

const RAD = Math.PI / 180;

export interface Limb { side: 'front' | 'back'; upper: string; lower: string; end?: string; target?: string; ik?: string; level?: string }
export interface HumanRoles {
  root: string; hip?: string; spine?: string; chest?: string; neck?: string; head?: string;
  legs: Limb[]; arms: Limb[];
  /** Slots with an open and a closed eye picture. */
  eyes: { slot: string; open: string; closed: string }[];
  /** +1 when the character faces +x, -1 when it faces -x. */
  facing: 1 | -1;
  /** Hip-to-ankle length in the setup pose, world units. */
  legLength: number;
}

// ---------------------------------------------------------------- template

export interface RigOptions { height?: number; prefix?: string; hairBones?: number }

/** Adds a side-view human skeleton (facing +x, feet on y = 0) and returns the names used. */
export function addHumanRig(doc: SpineDoc, o: RigOptions = {}): { bones: string[]; prefix: string } {
  const H = o.height ?? 360, u = H / 7.9;
  let prefix = o.prefix ?? '';
  const have = new Set(doc.bones.map((b) => b.name));
  if (!o.prefix && ['hip', 'torso', 'head', 'front-thigh'].some((n) => have.has(n))) { let i = 2; while (have.has(`human${i}-hip`)) i++; prefix = `human${i}-`; }
  const P = (n: string) => prefix + n;
  const rootName = doc.bones[0]?.name ?? 'root';
  if (!doc.bones.length) doc.bones.push({ name: 'root' });
  const thigh = 1.95 * u, shin = 1.85 * u, ankle = 0.2 * u, hipY = ankle + thigh + shin;
  const red = 'ff3f00ff', blue = '3fa9ffff', green = '4fd36bff';
  const bones: BoneData[] = [
    { name: P('hip'), parent: rootName, y: r(hipY), color: red, length: r(0.5 * u) },
    { name: P('torso'), parent: P('hip'), rotation: 90, length: r(1.3 * u) },
    { name: P('chest'), parent: P('torso'), x: r(1.3 * u), rotation: -2, length: r(1.2 * u) },
    { name: P('neck'), parent: P('chest'), x: r(1.2 * u), rotation: 6, length: r(0.4 * u) },
    { name: P('head'), parent: P('neck'), x: r(0.4 * u), rotation: -4, length: r(1.05 * u) },
  ];
  const hairN = o.hairBones ?? 3;
  for (let i = 1; i <= hairN; i++) bones.push({ name: P('hair' + i), parent: i === 1 ? P('head') : P('hair' + (i - 1)), x: r(i === 1 ? 0.78 * u : 0.45 * u), y: i === 1 ? r(0.38 * u) : 0, rotation: i === 1 ? 178 : 4, length: r(0.45 * u), color: green });
  for (const side of ['back', 'front'] as const) {
    const s = side === 'front' ? 1 : -1;
    bones.push(
      { name: P(`${side}-upper-arm`), parent: P('chest'), x: r(0.95 * u), y: r(-0.08 * u * s), rotation: 182 - 4 * s, length: r(1.4 * u), color: blue },
      { name: P(`${side}-forearm`), parent: P(`${side}-upper-arm`), x: r(1.4 * u), rotation: 12, length: r(1.25 * u), color: blue },
      { name: P(`${side}-hand`), parent: P(`${side}-forearm`), x: r(1.25 * u), rotation: 4, length: r(0.45 * u), color: blue },
    );
  }
  for (const side of ['back', 'front'] as const) {
    const s = side === 'front' ? 1 : -1;
    // Thigh angled a little forward, shin a little back: the knee points the way the body faces, so IK bends it right.
    const tr = -88, sr = -4, fx = s * 0.12 * u;
    const kx = fx + Math.cos(tr * RAD) * thigh, ky = hipY + Math.sin(tr * RAD) * thigh;
    const ax = kx + Math.cos((tr + sr) * RAD) * shin, ay = ky + Math.sin((tr + sr) * RAD) * shin;
    bones.push(
      { name: P(`${side}-foot-target`), parent: rootName, x: r(ax), y: r(ay), color: red },
      { name: P(`${side}-thigh`), parent: P('hip'), x: r(fx), rotation: tr, length: r(thigh), color: blue },
      { name: P(`${side}-shin`), parent: P(`${side}-thigh`), x: r(thigh), rotation: sr, length: r(shin), color: blue },
      { name: P(`${side}-foot`), parent: P(`${side}-shin`), x: r(shin), rotation: -(tr + sr), length: r(0.75 * u), color: blue },
    );
  }
  doc.bones.push(...bones);
  const order = () => Math.max(-1, ...[...(doc.ik ?? []), ...((doc.transform ?? []) as { order?: number }[]), ...((doc.path ?? []) as { order?: number }[]), ...(doc.physics ?? [])].map((c) => c.order ?? 0)) + 1;
  for (const side of ['back', 'front']) {
    (doc.ik ??= []).push({ name: P(`${side}-leg-ik`), order: order(), bones: [P(`${side}-thigh`), P(`${side}-shin`)], target: P(`${side}-foot-target`), bendPositive: false } as IkData);
    (doc.transform ??= []).push({ name: P(`${side}-foot-level`), order: order(), bones: [P(`${side}-foot`)], target: P(`${side}-foot-target`), rotation: 0, mixRotate: 1, mixX: 0, mixScaleX: 0, mixShearY: 0 });
  }
  for (let i = 1; i <= hairN; i++) (doc.physics ??= []).push({ name: P('hair' + i), order: order(), bone: P('hair' + i), rotate: 1, inertia: 0.5 + i * 0.1, strength: 80 - i * 8, damping: 0.85, gravity: 30 } as PhysicsData);
  return { bones: bones.map((b) => b.name), prefix };
}

// ---------------------------------------------------------------- finding the body parts

const lower = (s: string) => s.toLowerCase();
const has = (n: string, re: RegExp) => re.test(lower(n));
const SIDE_FRONT = /(^|[-_ .])(front|fr|f|right|r|near)([-_ .]|$)|^(front|right)|(front|right)$|앞|오른/;
const SIDE_BACK = /(^|[-_ .])(back|bk|b|left|l|far|rear)([-_ .]|$)|^(back|left|rear)|(back|left|rear)$|뒤|왼/;
const RE = {
  hip: /hip|pelvi|골반|엉덩/, spine: /torso|spine|body|waist|belly|abdom|허리|몸통|배/, chest: /chest|ribs|upper[-_ ]?body|가슴/,
  neck: /neck|목/, head: /head|skull|머리/,
  thigh: /thigh|upper[-_ ]?leg|up[-_]?leg|femur|허벅/, shin: /shin|calf|lower[-_ ]?leg|low[-_]?leg|정강|종아리/, foot: /foot|feet|ankle|발/,
  upperArm: /upper[-_ ]?arm|up[-_]?arm|bicep|shoulder|윗팔|위팔|어깨/, forearm: /fore[-_ ]?arm|lower[-_ ]?arm|low[-_]?arm|아래팔/, hand: /hand|wrist|fist|손/,
  target: /target|ik|ctrl|control/,
};

/** Learns which bone plays which part, from names and the hierarchy. */
export function findHuman(doc: SpineDoc): HumanRoles {
  const bones = doc.bones, kids = new Map<string, BoneData[]>();
  for (const b of bones) if (b.parent) (kids.get(b.parent) ?? kids.set(b.parent, []).get(b.parent)!).push(b);
  const named = (re: RegExp, not?: RegExp) => bones.filter((b) => has(b.name, re) && !has(b.name, RE.target) && !(not && has(b.name, not)));
  const first = (re: RegExp, not?: RegExp) => named(re, not)[0]?.name;
  const roles: HumanRoles = { root: bones[0]?.name ?? 'root', legs: [], arms: [], eyes: [], facing: 1, legLength: 100 };
  roles.hip = first(RE.hip, /thigh|leg/);
  roles.spine = first(RE.spine, /upper|chest/);
  roles.chest = first(RE.chest, /bust|breast/);
  roles.neck = first(RE.neck);
  roles.head = first(RE.head, /hair|band|hat/);
  const chain = (top: BoneData, midRe: RegExp, endRe: RegExp): Limb | null => {
    const mid = (kids.get(top.name) ?? []).find((b) => has(b.name, midRe)) ?? (kids.get(top.name) ?? []).find((b) => !has(b.name, RE.target));
    if (!mid) return null;
    const end = (kids.get(mid.name) ?? []).find((b) => has(b.name, endRe)) ?? (kids.get(mid.name) ?? [])[0];
    return { side: 'front', upper: top.name, lower: mid.name, end: end?.name };
  };
  const limbs = (topRe: RegExp, midRe: RegExp, endRe: RegExp, not?: RegExp) => {
    const out: Limb[] = [];
    for (const top of named(topRe, not)) {
      if (out.some((l) => l.lower === top.name || l.end === top.name)) continue;
      const c = chain(top, midRe, endRe); if (c) out.push(c);
    }
    return assignSides(doc, out.slice(0, 2));
  };
  roles.legs = limbs(RE.thigh, RE.shin, RE.foot);
  roles.arms = limbs(RE.upperArm, RE.forearm, RE.hand, /fore|lower/);
  for (const l of [...roles.legs, ...roles.arms]) {
    const ik = (doc.ik ?? []).find((c) => c.bones.length === 2 && c.bones[0] === l.upper && c.bones[1] === l.lower);
    if (ik) { l.ik = ik.name; l.target = ik.target; }
    const lv = ((doc.transform ?? []) as { name: string; bones: string[]; target: string; mixRotate?: number }[]).find((c) => l.end && c.bones.includes(l.end) && c.target === l.target && (c.mixRotate ?? 1) > 0);
    if (lv) l.level = lv.name;
  }
  // Eyes: a slot named like an eye that has a closed picture in some skin.
  for (const s of doc.slots ?? []) {
    if (!/eye|눈/.test(lower(s.name)) || /brow|lash|눈썹/.test(lower(s.name))) continue;
    const names = new Set<string>();
    for (const sk of doc.skins ?? []) for (const a of Object.keys(sk.attachments?.[s.name] ?? {})) names.add(a);
    const closed = [...names].find((n) => /clos|blink|shut|감/.test(lower(n)));
    const open = s.attachment ?? [...names].find((n) => n !== closed);
    if (closed && open) roles.eyes.push({ slot: s.name, open, closed });
  }
  // Facing and leg length from the setup pose.
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  const leg = roles.legs[0];
  // Facing: feet that clearly point one way (a foot drawn toward the viewer points down and says nothing),
  // else a level pelvis bone (the rig template and fitted rigs point it forward), else the knee's lean, else the head.
  let vote = 0;
  for (const l of roles.legs) {
    if (!l.end) continue;
    const e = sk.findBone(l.end), len = e.data.length ?? 0;
    if (len <= 0) continue;
    const dx = e.tip()[0] - e.worldX;
    if (Math.abs(dx) > 0.35 * len) vote += Math.sign(dx);
  }
  if (!vote && roles.hip) {
    const hb = sk.findBone(roles.hip), len = hb.data.length ?? 0, dx = hb.tip()[0] - hb.worldX;
    if (len > 0 && Math.abs(dx) > 0.7 * len) vote = Math.sign(dx);
  }
  if (leg) {
    const top = sk.findBone(leg.upper), end = sk.findBone(leg.end ?? leg.lower), mid = sk.findBone(leg.lower);
    const ankle: [number, number] = leg.end ? [end.worldX, end.worldY] : mid.tip();
    roles.legLength = Math.hypot(ankle[0] - top.worldX, ankle[1] - top.worldY) || 100;
    if (!vote) { const lean = mid.worldX - (top.worldX + ankle[0]) / 2; if (Math.abs(lean) > 1e-3) vote = Math.sign(lean); }
  }
  if (!vote && roles.head) {
    const h = sk.findBone(roles.head); const t = h.tip(); if (Math.abs(t[0] - h.worldX) > 1e-3 && Math.abs(t[1] - h.worldY) < Math.abs(t[0] - h.worldX)) vote = Math.sign(t[0] - h.worldX);
  }
  if (vote) roles.facing = vote > 0 ? 1 : -1;
  return roles;
}

/** Front is the limb named front/right, else the one drawn later. */
function assignSides(doc: SpineDoc, limbs: Limb[]): Limb[] {
  if (!limbs.length) return limbs;
  const named = (l: Limb) => (has(l.upper, SIDE_FRONT) && !has(l.upper, SIDE_BACK) ? 'front' : has(l.upper, SIDE_BACK) && !has(l.upper, SIDE_FRONT) ? 'back' : null);
  const draw = (l: Limb) => { const slots = doc.slots ?? []; let best = -1; slots.forEach((s, i) => { if (s.bone === l.upper || s.bone === l.lower || s.bone === l.end) best = Math.max(best, i); }); return best; };
  if (limbs.length === 1) { limbs[0].side = named(limbs[0]) ?? 'front'; return limbs; }
  const [a, b] = limbs, na = named(a), nb = named(b);
  if (na && nb && na !== nb) { a.side = na; b.side = nb; }
  else if (na) { a.side = na; b.side = na === 'front' ? 'back' : 'front'; }
  else if (nb) { b.side = nb; a.side = nb === 'front' ? 'back' : 'front'; }
  else { const fa = draw(a) >= draw(b); a.side = fa ? 'front' : 'back'; b.side = fa ? 'back' : 'front'; }
  return limbs.sort((p, q) => (p.side === 'front' ? 1 : 0) - (q.side === 'front' ? 1 : 0)).reverse();
}

// ---------------------------------------------------------------- motions

export type MotionKind = 'idle' | 'blink' | 'look' | 'walk' | 'run' | 'combat' | 'attack' | 'hit' | 'jump' | 'defend' | 'sit' | 'death';
type ActKind = 'combat' | 'attack' | 'hit' | 'jump' | 'defend' | 'sit' | 'death';
/** Names of held weapons (and tools held like one). */
export const WEAPON_RE = /axe|sword|blade|shaft|haft|handle|spear|lance|(?<!s)pike|trident|javelin|halberd|glaive|polearm|scepter|sceptre|mace|hammer|staff|wand|shield|dagger|knife|bow(?!l)|gun|pistol|rifle|musket|club|flail|whip|scythe|torch|lantern|weapon|도끼|검|칼|창(?!문)|방패|지팡이|망치|활|총|무기|횃불|등불/;

/** Bows: drawn and loosed instead of swung. */
export const BOW_RE = /(^|[-_ ])(long|short|cross)?bow(?!l)|활(?!동)/;
/** Weapons held in both hands. */
export const TWO_HAND_RE = /great|two-?hand|zwei|claymore|halberd|glaive|poleaxe|polearm|maul|양손|대검|할버드/;
/** Two hands on one weapon: a weapon named as two-handed, with nothing in the other hand. */
const twoHanded = (front: string[], back: string[]) => !back.length && front.some((n) => TWO_HAND_RE.test(n));

/** Spears and other long weapons that are thrust point first. */
export const SPEAR_RE = /spear|lance|(?<!s)pike|trident|javelin|창(?!문)/;
/** Staffs and wands: a caster raises them to gather power and points them to loose a spell. */
export const STAFF_RE = /staff|wand|scepter|sceptre|지팡이|마법봉/;

/** Shields, held out in front to block. */
export const SHIELD_RE = /shield|buckler|방패/;

/** Heavy weapons that are brought down from overhead. */
export const HEAVY_RE = /axe|hammer|mace|maul|club|flail|scythe|pick|도끼|망치|철퇴|곤봉|낫/;

export interface MotionOptions {
  name?: string; duration?: number; stride?: number; energy?: number;
  /** Walk and run only: 0 = flat side view, 1 = turned three-quarters toward the viewer (far foot plants higher, hips and shoulders counter-twist). */
  view?: number;
  /** Attack only: 'chop' raises the weapon overhead and brings it down (axes, hammers), 'swing' is the quick forward cut,
   * 'thrust' drives the point straight ahead (spears), 'cast' raises a staff high and points it to loose a spell. Left out, the weapon's name decides. */
  swing?: 'chop' | 'swing' | 'thrust' | 'cast';
  /** Look only: false leaves out the quick look behind (a mirrored head), for runtimes where a negative scale is risky. */
  turn?: boolean;
  /** Sit only: start already seated and only breathe, so the animation loops (a camp pose) instead of sitting down each time. */
  seated?: boolean;
}
export const MOTION_NAMES: Record<MotionKind, string> = { idle: 'idle', blink: 'blink', look: 'look', walk: 'walk', run: 'run', combat: 'combat', attack: 'attack', hit: 'hit', jump: 'jump', defend: 'defend', sit: 'sit', death: 'death' };

/** Writes (replacing) a looping animation for a human-shaped skeleton. Returns the animation name and notes on what it could not do. */
export function makeMotion(doc: SpineDoc, kind: MotionKind, o: MotionOptions = {}): { name: string; notes: string[] } {
  const roles = findHuman(doc), notes: string[] = [];
  const name = o.name ?? MOTION_NAMES[kind];
  const a: AnimationData = {};
  const e = o.energy ?? 1;
  if (kind === 'blink') {
    const d = o.duration ?? 0.4;
    if (!blink(a, roles, 0, d)) notes.push('눈 슬롯에 감은 눈 그림(이름에 closed, blink, 감은 등)이 없어서 깜빡임을 넣지 못했어요.');
  } else if (kind === 'idle') {
    const d = o.duration ?? 3.2;
    idle(a, roles, d, e, notes);
    if (!blink(a, roles, d * 0.62, d)) notes.push('감은 눈 그림이 있는 눈 슬롯이 없어 깜빡임은 빠졌어요.');
  } else if (kind === 'look') {
    const d = o.duration ?? 4.4;
    idle(a, roles, d, e, notes);
    if (!lookAround(doc, a, roles, d, e, o.turn !== false)) notes.push('머리 뼈를 찾지 못해 둘러보기는 숨쉬기만 들어갔어요.');
  } else if (kind === 'walk' || kind === 'run') {
    gait(doc, a, roles, kind, o, notes);
  } else {
    acting(doc, a, roles, kind, o, notes);
    if (kind === 'sit') restWeapons(doc, a, roles);
  }
  (doc.animations ??= {})[name] = a;
  return { name, notes };
}

/**
 * Sitting: a weapon held in a hand would point wherever the bent arm leaves it, often across the face. Turn each
 * weapon-holding hand so the blade lies forward and down, its point resting on the ground in front.
 */
function restWeapons(doc: SpineDoc, a: AnimationData, R: HumanRoles) {
  const times = Object.values(a.bones ?? {}).flatMap((t) => Object.values(t).flatMap((ks) => (ks as Key[]).map((k) => k.time ?? 0)));
  const at = Math.max(0, ...times) * 0.7;
  const skin = doc.skins?.find((x) => x.name === 'default');
  for (const arm of R.arms) {
    const hand = arm.end;
    if (!hand) continue;
    const slots = (doc.slots ?? []).filter((x) => x.bone === hand && x.attachment && WEAPON_RE.test(x.name.toLowerCase()) && !SHIELD_RE.test(x.name.toLowerCase()));
    const sl = slots[0];
    const att = sl && (skin?.attachments?.[sl.name]?.[sl.attachment!] as any);
    if (!att || (att.type && att.type !== 'region') || !att.width || !att.height) continue;
    const sk = new Skeleton(doc); sk.setToSetup(); applyAnimation(sk, a, at); sk.updateWorld();
    const hb = sk.findBone(hand);
    if (!hb) continue;
    // The far end of the picture's long side is the point.
    const rr = ((att.rotation ?? 0) + (att.height > att.width ? 90 : 0)) * RAD, half = Math.max(att.width * (att.scaleX ?? 1), att.height * (att.scaleY ?? 1)) / 2;
    const cx = att.x ?? 0, cy = att.y ?? 0;
    const ends = [1, -1].map((sg) => hb.localToWorld(cx + sg * Math.cos(rr) * half, cy + sg * Math.sin(rr) * half));
    const [tx, ty] = ends.sort((p, q) => Math.hypot(q[0] - hb.worldX, q[1] - hb.worldY) - Math.hypot(p[0] - hb.worldX, p[1] - hb.worldY))[0];
    const now = Math.atan2(ty - hb.worldY, tx - hb.worldX) / RAD;
    const want = R.facing > 0 ? -35 : -145;
    let delta = ((want - now + 540) % 360) - 180;
    if (Math.abs(delta) < 15) continue;
    const pdet = hb.parent ? hb.parent.a * hb.parent.d - hb.parent.b * hb.parent.c : 1;
    if (pdet < 0) delta = -delta;
    const tl = ((a.bones ??= {})[hand] ??= {});
    tl.rotate = tl.rotate?.length ? tl.rotate.map((k) => ({ ...k, value: r(((k.value as number) ?? 0) + delta) })) : [{ time: 0, value: r(delta) }];
  }
}

type Fn = (p: number) => number;
/** Periodic channel sampled at n keys over one loop, joined by Catmull-Rom beziers so it stays smooth across the loop. */
function cyc(a: AnimationData, bone: string, tl: 'rotate' | 'translate' | 'scale', d: number, n: number, fx: Fn, fy?: Fn, base?: [number, number], loop = true) {
  const ks: Key[] = [];
  const vals = (p: number) => (tl === 'rotate' ? [fx(p)] : [fx(p) + (base?.[0] ?? 0), fy!(p) + (base?.[1] ?? 0)]);
  const samples = Array.from({ length: n + 1 }, (_, i) => vals(i / n));
  for (let i = 0; i <= n; i++) {
    const t = r(d * i / n), v = samples[i];
    const k: Key = tl === 'rotate' ? { time: t, value: r(v[0]) } : { time: t, x: r(v[0]), y: r(v[1]) };
    if (t === 0) delete k.time;
    if (i < n) {
      const dt = d / n, c: number[] = [];
      v.forEach((_, j) => {
        const s0 = slope(samples, i, j, n, dt, loop), s1 = slope(samples, i + 1, j, n, dt, loop);
        c.push(r(t + dt / 3), r(v[j] + s0 * dt / 3), r(t + dt * 2 / 3), r(samples[i + 1][j] - s1 * dt / 3));
      });
      // A straight, steady stretch stays linear; anything else gets the bezier.
      const straight = v.every((x, j) => Math.abs(c[j * 4 + 1] - (x + (samples[i + 1][j] - x) / 3)) < 1e-4 && Math.abs(c[j * 4 + 3] - (x + (2 * (samples[i + 1][j] - x)) / 3)) < 1e-4);
      if (!straight) k.curve = c;
    }
    ks.push(k);
  }
  ((a.bones ??= {})[bone] ??= {})[tl] = ks;
}
function slope(s: number[][], i: number, j: number, n: number, dt: number, loop = true) {
  // samples[n] repeats samples[0]: neighbours wrap around the loop (Catmull-Rom). An open (one-shot) curve uses one-sided ends.
  if (!loop && i === 0) return (s[1][j] - s[0][j]) / dt;
  if (!loop && i === n) return (s[n][j] - s[n - 1][j]) / dt;
  const prev = i === 0 ? s[n - 1][j] : s[i - 1][j], here = s[i][j], next = i === n ? s[1][j] : s[i + 1][j];
  void here;
  return (next - prev) / (2 * dt);
}

const wave = (amp: number, phase = 0, freq = 1): Fn => (p) => amp * Math.sin(2 * Math.PI * (p * freq + phase));

function idle(a: AnimationData, R: HumanRoles, d: number, e: number, notes: string[]) {
  const L = R.legLength, f = R.facing;
  // Breathing: chest fills and lifts, shoulders rise a touch, the head settles against it; the pelvis sinks slightly on the out-breath.
  if (R.chest ?? R.spine) cyc(a, (R.chest ?? R.spine)!, 'scale', d, 4, (p) => 1 + 0.022 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * p)), (p) => 1 + 0.012 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * p)));
  else notes.push('가슴이나 몸통 뼈를 찾지 못해 숨쉬기가 약해요.');
  if (R.spine) cyc(a, R.spine, 'rotate', d, 4, (p) => f * 1.2 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * p)));
  if (R.head) cyc(a, R.head, 'rotate', d, 4, (p) => -f * 1.6 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * (p - 0.08))));
  if (R.hip) cyc(a, R.hip, 'translate', d, 4, () => 0, (p) => -0.006 * L * e * (0.5 + 0.5 * Math.cos(2 * Math.PI * p)));
  for (const arm of R.arms) {
    const s = arm.side === 'front' ? 1 : -1;
    cyc(a, arm.upper, 'rotate', d, 4, (p) => f * s * 1.5 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * (p - 0.05))));
    cyc(a, arm.lower, 'rotate', d, 4, (p) => f * 2 * e * (0.5 - 0.5 * Math.cos(2 * Math.PI * (p - 0.12))));
  }
}

/**
 * Looking around while standing: the head glances up, settles, dips to look ahead and down, then turns to look
 * behind (the head is mirrored across its bone, the usual 2D trick for a quick turn) and comes back. The neck
 * carries part of each move and the chest a little, so the turn starts in the body.
 */
function lookAround(doc: SpineDoc, a: AnimationData, R: HumanRoles, d: number, e: number, withTurn = true): boolean {
  if (!R.head) return false;
  const f = R.facing, m = (v: number) => v * e;
  const t = (u: number) => d * u;
  // These channels replace the breathing pass's gentle sway on the same bones.
  for (const b of [R.head, R.neck, R.chest]) if (b && a.bones?.[b]) delete a.bones[b].rotate;
  const head: Spec = [[0, 0, EASE], [t(0.12), f * m(16), EASE], [t(0.3), f * m(13), EASE], [t(0.42), -f * m(7), EASE], [t(0.56), -f * m(5), EASE], [t(0.66), f * m(4), EASE], [t(0.86), f * m(4), EASE], [d, 0]];
  keyed(a, R.head, 'rotate', head);
  if (!withTurn) { if (R.neck) keyed(a, R.neck, 'rotate', head.map(([tt, v, c]) => [tt, (v as number) * 0.4, c] as Spec[number])); return true; }
  if (R.neck) keyed(a, R.neck, 'rotate', head.map(([tt, v, c]) => [tt, (v as number) * 0.4, c] as Spec[number]));
  if (R.chest) keyed(a, R.chest, 'rotate', [[0, 0, EASE], [t(0.14), f * m(2), EASE], [t(0.44), -f * m(1.5), EASE], [t(0.7), f * m(2.5), EASE], [d, 0]]);
  // The turn: mirror the head across the bone that carries it (scaleY when the bone points up or down).
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  const hb = sk.findBone(R.head), [tx, ty] = hb.tip();
  const upright = Math.abs(ty - hb.worldY) >= Math.abs(tx - hb.worldX);
  const flip = (v: number): Key => (upright ? { x: 1, y: v } : { x: v, y: 1 });
  const turn = t(0.66), back = t(0.86);
  const ks: Key[] = [{ ...flip(1), curve: 'stepped' }, { time: r(turn), ...flip(-1), curve: 'stepped' }, { time: r(back), ...flip(1) }];
  const bk = ((a.bones ??= {})[R.head] ??= {});
  // The breathing pass may have scaled the head already; the turn replaces it.
  bk.scale = ks;
  return true;
}

function blink(a: AnimationData, R: HumanRoles, at: number, d: number): boolean {
  if (!R.eyes.length) return false;
  for (const eye of R.eyes) {
    const keys: Key[] = [{ name: eye.open }, { time: r(at), name: eye.closed }, { time: r(Math.min(d, at + 0.1)), name: eye.open }];
    ((a.slots ??= {})[eye.slot] ??= {}).attachment = keys;
  }
  return true;
}

/** Hermite blend between two values with the given end slopes (per unit s). */
const herm = (s: number, p0: number, p1: number, m0: number, m1: number) => {
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
};

function gait(doc: SpineDoc, a: AnimationData, R: HumanRoles, kind: 'walk' | 'run', o: MotionOptions, notes: string[]) {
  const run = kind === 'run', L = R.legLength, f = R.facing, e = o.energy ?? 1;
  const d = o.duration ?? (run ? 0.66 : 1.05);
  const S = L * (o.stride ?? (run ? 1.1 : 0.72));
  const beta = run ? 0.36 : 0.6; // share of the cycle each foot is on the ground
  const lift = L * (run ? 0.32 : 0.13);
  const N = 16;
  // Foot path relative to its setup spot: x forward along facing, y up; q is the leg's own phase, 0 = heel contact.
  const footX = (q: number) => {
    q = ((q % 1) + 1) % 1;
    if (q < beta) return S / 2 - (S * q) / beta;
    const s = (q - beta) / (1 - beta), m = (-S * (1 - beta)) / beta;
    return herm(s, -S / 2, S / 2, m, m);
  };
  const footY = (q: number) => {
    q = ((q % 1) + 1) % 1;
    if (q < beta) return 0;
    const s = (q - beta) / (1 - beta);
    // A run kicks the heel up behind early in the swing; a walk peaks nearer the middle.
    return lift * Math.pow(Math.sin(Math.PI * Math.pow(s, run ? 0.6 : 0.85)), 1.2);
  };
  // Toe angle: heel strike toe-up, flat, heel peels off, toe points down leaving the ground, swings back level.
  const footRot = (q: number) => {
    q = ((q % 1) + 1) % 1;
    const up = run ? 6 : 14, off = run ? -38 : -28;
    const pts: [number, number][] = [[0, up], [0.12 * beta / 0.6, 0], [beta - 0.18 * beta / 0.6, 0], [beta, off], [beta + (1 - beta) * 0.45, off * 0.25], [1, up]];
    for (let i = 0; i < pts.length - 1; i++) if (q <= pts[i + 1][0]) { const [t0, v0] = pts[i], [t1, v1] = pts[i + 1], s = (q - t0) / (t1 - t0 || 1); return v0 + (v1 - v0) * (0.5 - 0.5 * Math.cos(Math.PI * s)); }
    return up;
  };
  const phaseOf = (l: Limb) => (l.side === 'front' ? 0 : 0.5);
  // Three-quarter view: the far foot lands a little up the screen (farther away), and the far limbs swing a little less.
  const view = Math.max(0, Math.min(1, o.view ?? 0));
  const depthOf = (l: Limb) => (l.side === 'back' ? 0.07 * L * view : 0);
  const twist = 0.05 * L * view * e * (run ? 1.3 : 1);
  const hipSlide = (l: Limb, p: number) => f * (l.side === 'front' ? twist : -twist) * Math.cos(2 * Math.PI * p);

  // Body: pelvis dips just after each contact and rises at passing (in a run, it rises in the flight). It never rises so high
  // that a planted foot can't be reached with a slightly bent knee: that's what keeps the feet glued to the ground.
  const bob = L * (run ? 0.05 : 0.03), sink = L * (run ? 0.07 : 0.025);
  const hipX = (p: number) => f * L * 0.01 * Math.sin(4 * Math.PI * p);
  const reach = legGeometry(doc, R);
  const hipY = (p: number) => {
    let y = -sink - bob * Math.cos(4 * Math.PI * (p - (run ? 0.1 : 0.05)));
    for (const g of reach) {
      const q = ((p - phaseOf(g.leg)) % 1 + 1) % 1;
      const dx = g.dx + f * footX(q) - hipX(p) - hipSlide(g.leg, p), lift = footY(q) + depthOf(g.leg);
      const room = g.reach * (run ? 0.97 : 0.985);
      const most = dx * dx < room * room ? Math.sqrt(room * room - dx * dx) - g.down + lift : -g.down + lift;
      y = Math.min(y, most);
    }
    return y;
  };
  if (R.hip) {
    cyc(a, R.hip, 'translate', d, N, hipX, hipY);
    cyc(a, R.hip, 'rotate', d, 8, wave(f * (run ? 3 : 2.5) * e, 0.25));
  } else notes.push('골반 뼈를 찾지 못해 몸이 위아래로 움직이지 않아요.');
  const lean = run ? 14 : 3;
  if (R.spine) cyc(a, R.spine, 'rotate', d, 8, (p) => -f * lean * e - f * (run ? 2 : 1.5) * e * Math.sin(2 * Math.PI * (p + 0.25)) + f * 0.8 * Math.cos(4 * Math.PI * p));
  if (R.chest) cyc(a, R.chest, 'rotate', d, 8, (p) => f * (run ? 2.5 : 2) * e * Math.sin(2 * Math.PI * (p + 0.25)));
  // The neck carries the lean on a little; the head tips back up to look ahead and soaks up each step.
  if (R.neck) cyc(a, R.neck, 'rotate', d, 8, () => -f * lean * 0.2 * e);
  if (R.head) cyc(a, R.head, 'rotate', d, 8, (p) => f * lean * 0.55 * e - f * 1.2 * Math.cos(4 * Math.PI * (p - 0.12)));
  // Arms swing against the legs: the front arm is back when the front foot lands. Forearms and hands trail behind.
  const swing = (run ? 34 : 18) * e;
  for (const arm of R.arms) {
    const s = arm.side === 'front' ? 1 : -1, far = arm.side === 'back' ? 1 - 0.2 * view : 1;
    const g = (p: number) => -s * Math.cos(2 * Math.PI * p); // +1 = arm forward
    cyc(a, arm.upper, 'rotate', d, 8, (p) => f * swing * far * g(p - 0.03));
    const bend0 = run ? 70 : 6, bend = run ? 22 : 16;
    cyc(a, arm.lower, 'rotate', d, 8, (p) => f * (bend0 + bend * (0.5 + 0.5 * g(p - 0.1))));
    if (arm.end) cyc(a, arm.end, 'rotate', d, 8, (p) => f * 4 * g(p - 0.18));
  }
  if (!R.arms.length) notes.push('팔 뼈를 찾지 못해 팔 흔들기는 빠졌어요.');
  if (view > 0) {
    // Seen three-quarters, the pelvis turns with the forward leg and the shoulders turn against it: the hip joints and
    // shoulder joints slide forward and back along the facing. Offsets are world units turned into each parent's space.
    const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
    const slide = (bone: string, amp: number, phase: number) => {
      const b = doc.bones.find((x) => x.name === bone)!, par = b.parent ? sk.findBone(b.parent) : null;
      const loc = (dx: number): [number, number] => { if (!par) return [dx, 0]; const [x0, y0] = par.worldToLocal(0, 0), [x1, y1] = par.worldToLocal(dx, 0); return [x1 - x0, y1 - y0]; };
      const w = (p: number) => f * amp * Math.cos(2 * Math.PI * (p - phase));
      cyc(a, bone, 'translate', d, 8, (p) => loc(w(p))[0], (p) => loc(w(p))[1]);
    };
    for (const leg of R.legs) slide(leg.upper, leg.side === 'front' ? twist : -twist, 0);
    for (const arm of R.arms) slide(arm.upper, arm.side === 'front' ? -twist * 0.8 : twist * 0.8, 0.03);
  }

  // Legs.
  if (!R.legs.length) { notes.push('다리 뼈(허벅지, 정강이)를 찾지 못해 다리는 움직이지 않아요.'); return; }
  const legsWithTarget = R.legs.filter((l) => l.target);
  for (const leg of legsWithTarget) {
    const q0 = phaseOf(leg);
    const t = doc.bones.find((b) => b.name === leg.target)!;
    // Target keys are offsets in its parent's space: turn the world offsets through the parent's setup rotation.
    const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
    const parent = t.parent ? sk.findBone(t.parent) : null;
    const toLocal = (dx: number, dy: number): [number, number] => { if (!parent) return [dx, dy]; const [x0, y0] = parent.worldToLocal(0, 0), [x1, y1] = parent.worldToLocal(dx, dy); return [x1 - x0, y1 - y0]; };
    const dz = depthOf(leg);
    cyc(a, leg.target!, 'translate', d, N, (p) => toLocal(f * footX(p - q0), footY(p - q0) + dz)[0], (p) => toLocal(f * footX(p - q0), footY(p - q0) + dz)[1]);
    if (leg.level) cyc(a, leg.target!, 'rotate', d, N, (p) => f * footRot(p - q0));
    else if (leg.end) cyc(a, leg.end, 'rotate', d, N, (p) => f * footRot(p - q0));
  }
  const fkLegs = R.legs.filter((l) => !l.target);
  if (fkLegs.length) bakeFkLegs(doc, a, R, fkLegs, d, N, (l, p) => [f * footX(p - phaseOf(l)), footY(p - phaseOf(l)) + depthOf(l)], (l, p) => f * footRot(p - phaseOf(l)));
  a.events = [{ name: 'footstep' }, { time: r(d / 2), name: 'footstep' }];
  ensureEvent(doc, 'footstep');
}

// ---------------------------------------------------------------- posed actions

/** One channel's keys: [time, value or [x, y], ease out of this key]. */
type Spec = [number, number | [number, number], Norm?][];
const EASE = PRESETS['부드럽게'], IN = PRESETS['천천히 시작'], OUT = PRESETS['천천히 끝'], SNAP = PRESETS['스냅'];

/** Value of a spec at time t, following its eases (for solving FK legs along the same path). */
function evalSpec(spec: Spec, t: number): [number, number] {
  const v = (k: Spec[number]): [number, number] => (Array.isArray(k[1]) ? k[1] : [k[1], 0]);
  if (t <= spec[0][0]) return v(spec[0]);
  for (let i = 0; i < spec.length - 1; i++) {
    const [t0, , c] = spec[i], t1 = spec[i + 1][0];
    if (t > t1) continue;
    const u = (t - t0) / (t1 - t0 || 1), e = easeAt(c ?? null, u), a = v(spec[i]), b = v(spec[i + 1]);
    return [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e];
  }
  return v(spec[spec.length - 1]);
}
/** A normalized bezier ease at x = u. */
function easeAt(c: Norm, u: number): number {
  if (c === 'stepped') return 0;
  if (!c) return u;
  const [x1, y1, x2, y2] = c;
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 30; i++) { s = (lo + hi) / 2; const x = 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s; if (x < u) lo = s; else hi = s; }
  return 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
}
function keyed(a: AnimationData, bone: string, tl: 'rotate' | 'translate', spec: Spec) {
  const ks: Key[] = (((a.bones ??= {})[bone] ??= {})[tl] ??= []);
  for (const [t, v] of spec) setKey(ks, tl, t, tl === 'rotate' ? { value: r(v as number) } : { x: r((v as number[])[0]), y: r((v as number[])[1]) });
  for (const [t, , c] of spec) if (c !== undefined) setCurve(ks, tl, t, c);
}

/** Battle stance, attack, hit reaction and jump: posed keys with eases, feet planted through IK targets or solved FK. */
function acting(doc: SpineDoc, a: AnimationData, R: HumanRoles, kind: ActKind, o: MotionOptions, notes: string[]) {
  const L = R.legLength, f = R.facing, e = o.energy ?? 1;
  const m = (v: number) => v * e; // motion size
  let front = R.arms.find((x) => x.side === 'front'), back = R.arms.find((x) => x.side === 'back');
  const legF = R.legs.find((x) => x.side === 'front'), legB = R.legs.find((x) => x.side === 'back');
  // The arm that holds the weapon leads the guard and the strike, even when it is the far arm.
  const held = (l?: Limb) => (l ? (doc.slots ?? []).filter((s) => WEAPON_RE.test(s.name.toLowerCase()) && (s.bone === l.end || s.bone === l.lower)).map((s) => s.name.toLowerCase()) : []);
  const holds = (l?: Limb) => held(l).length > 0;
  if (holds(back) && !holds(front)) { [front, back] = [back, front]; notes.push('무기를 든 뒤쪽 팔을 앞세웠어요.'); }
  // How the weapon strikes: the chosen style, or the held weapon's kind.
  const style = o.swing ?? (held(front).some((n) => HEAVY_RE.test(n)) ? 'chop' : held(front).some((n) => STAFF_RE.test(n)) ? 'cast' : held(front).some((n) => SPEAR_RE.test(n)) ? 'thrust' : 'swing');
  // The battle stance everything else starts from: feet apart, knees bent, leaning in, guard up.
  const stance = {
    hip: [f * -0.04 * L, -0.09 * L] as [number, number], hipR: f * 3, spine: -f * 8, chest: -f * 2, head: f * 8,
    fUp: f * 55, fLo: f * 55, bUp: f * 25, bLo: f * 80, footF: [0.28 * L, 0] as [number, number], footB: [-0.3 * L, 0] as [number, number],
  };
  const tracks: { bone?: string; tl: 'rotate' | 'translate'; spec: Spec; leg?: Limb; foot?: boolean }[] = [];
  const T = (bone: string | undefined, tl: 'rotate' | 'translate', spec: Spec) => { if (bone) tracks.push({ bone, tl, spec }); };
  const F = (leg: Limb | undefined, spec: Spec, rot?: Spec) => { if (leg) { tracks.push({ leg, tl: 'translate', spec }); if (rot) tracks.push({ leg, tl: 'rotate', spec: rot, foot: true }); } };
  const S = stance;
  const hipXY = (x: number, y: number): [number, number] => [f * x * L, y * L];
  let d = 1, cutAt = 0;
  if (kind === 'combat') {
    d = o.duration ?? 1.2;
    const h2 = d / 2;
    T(R.hip, 'translate', [[0, S.hip, EASE], [h2, [S.hip[0], S.hip[1] - m(0.015) * L], EASE], [d, S.hip]]);
    T(R.hip, 'rotate', [[0, S.hipR]]);
    T(R.spine, 'rotate', [[0, S.spine, EASE], [h2, S.spine - f * m(1.5), EASE], [d, S.spine]]);
    T(R.chest, 'rotate', [[0, S.chest, EASE], [h2 * 1.1, S.chest + f * m(1.5), EASE], [d, S.chest]]);
    T(R.head, 'rotate', [[0, S.head, EASE], [h2 * 1.2, S.head + f * m(1.5), EASE], [d, S.head]]);
    if (front) { T(front.upper, 'rotate', [[0, S.fUp, EASE], [h2, S.fUp - f * m(4), EASE], [d, S.fUp]]); T(front.lower, 'rotate', [[0, S.fLo, EASE], [h2 * 1.15, S.fLo + f * m(5), EASE], [d, S.fLo]]); }
    if (back) { T(back.upper, 'rotate', [[0, S.bUp, EASE], [h2, S.bUp + f * m(4), EASE], [d, S.bUp]]); T(back.lower, 'rotate', [[0, S.bLo]]); }
    F(legF, [[0, S.footF]], [[0, 0]]); F(legB, [[0, S.footB]], [[0, f * -4]]);
  } else if (kind === 'attack' && style === 'cast') {
    // A spell: the staff goes up high while the body leans back to gather, then everything drives forward and the
    // staff points at the target with the free hand thrust out beside it. The feet stay planted.
    d = o.duration ?? 1;
    const w = d * 0.3, k = d * 0.45, ft = d * 0.62;
    T(R.hip, 'translate', [[0, S.hip, IN], [w, hipXY(-0.08, -0.06), SNAP], [k, hipXY(0.06 * e, -0.13), OUT], [ft, hipXY(0.05 * e, -0.13), EASE], [d, S.hip]]);
    T(R.hip, 'rotate', [[0, S.hipR, IN], [w, f * m(6), SNAP], [k, -f * m(4), OUT], [d, S.hipR]]);
    T(R.spine, 'rotate', [[0, S.spine, IN], [w, f * m(14), SNAP], [k, -f * m(14), OUT], [ft, -f * m(12), EASE], [d, S.spine]]);
    T(R.chest, 'rotate', [[0, S.chest, IN], [w, f * m(8), SNAP], [k, -f * m(6), OUT], [d, S.chest]]);
    T(R.head, 'rotate', [[0, S.head, IN], [w, -f * m(10), SNAP], [k, f * m(10), OUT], [ft, f * m(8), EASE], [d, S.head]]);
    if (front) {
      T(front.upper, 'rotate', [[0, S.fUp, IN], [w, f * m(160), SNAP], [k, f * m(100), OUT], [ft, f * m(95), EASE], [d, S.fUp]]);
      T(front.lower, 'rotate', [[0, S.fLo, IN], [w, f * 10, SNAP], [k, f * 4, OUT], [d, S.fLo]]);
      if (front.end) T(front.end, 'rotate', [[0, 0, IN], [w, f * 10, SNAP], [k, -f * m(10), OUT], [d, 0]]);
    }
    if (back) {
      T(back.upper, 'rotate', [[0, S.bUp, IN], [w, f * m(30), SNAP], [k, f * m(85), OUT], [ft, f * m(80), EASE], [d, S.bUp]]);
      T(back.lower, 'rotate', [[0, S.bLo, IN], [w, f * 95, SNAP], [k, f * 6, OUT], [ft, f * 10, EASE], [d, S.bLo]]);
      if (back.end) T(back.end, 'rotate', [[0, 0, IN], [w, f * 10, SNAP], [k, -f * m(35), OUT], [ft, -f * m(30), EASE], [d, 0]]);
    }
    F(legF, [[0, S.footF]], [[0, 0]]);
    F(legB, [[0, S.footB]], [[0, f * -4, IN], [k, f * -12, OUT], [ft, f * -12, EASE], [d, f * -4]]);
    a.events = [{ time: r(k), name: 'hit' }];
    (doc.events ??= {}).hit ??= {};
    notes.push('지팡이라서 높이 들어 힘을 모았다가 앞으로 겨눠 주문을 쏘게 했어요.');
  } else if (kind === 'attack') {
    // Wind-up, a fast strike with a step in, follow-through, recover to the stance.
    d = o.duration ?? 0.9;
    const w = d * 0.24, k = d * 0.38, ft = d * 0.56;
    T(R.hip, 'translate', [[0, S.hip, IN], [w, hipXY(-0.12, -0.11 * e - 0.02), SNAP], [k, hipXY(0.16 * e, -0.15), OUT], [ft, hipXY(0.18 * e, -0.15), EASE], [d, S.hip]]);
    T(R.hip, 'rotate', [[0, S.hipR, IN], [w, f * m(8), SNAP], [k, -f * m(6), OUT], [d, S.hipR]]);
    T(R.spine, 'rotate', [[0, S.spine, IN], [w, f * m(10), SNAP], [k, -f * m(20), OUT], [ft, -f * m(16), EASE], [d, S.spine]]);
    T(R.chest, 'rotate', [[0, S.chest, IN], [w, f * m(8), SNAP], [k, -f * m(8), OUT], [d, S.chest]]);
    T(R.head, 'rotate', [[0, S.head, IN], [w, f * 2, SNAP], [k, f * m(16), OUT], [ft, f * m(14), EASE], [d, S.head]]);
    if (front && style === 'thrust') {
      // Point first: the hands draw back to the hip, then drive straight out at shoulder height with the step in.
      T(front.upper, 'rotate', [[0, S.fUp, IN], [w, f * m(15), SNAP], [k, f * m(124), OUT], [ft, f * m(116), EASE], [d, S.fUp]]);
      T(front.lower, 'rotate', [[0, S.fLo, IN], [w, f * m(115), SNAP], [k + d * 0.03, f * 2, OUT], [ft, f * 8, EASE], [d, S.fLo]]);
      if (front.end) T(front.end, 'rotate', [[0, 0, IN], [w, -f * 10, SNAP], [k, 0, OUT], [d, 0]]);
      notes.push('창이라서 앞으로 곧게 찌르게 했어요.');
    } else if (front && style === 'chop') {
      // Overhead chop: the weapon goes up behind the head, then comes down hard in front and sinks low.
      T(front.upper, 'rotate', [[0, S.fUp, IN], [w, -f * m(165), SNAP], [k, f * m(70), OUT], [ft, f * m(60), EASE], [d, S.fUp]]);
      T(front.lower, 'rotate', [[0, S.fLo, IN], [w, f * m(45), SNAP], [k + d * 0.03, f * 5, OUT], [ft, f * 12, EASE], [d, S.fLo]]);
      if (front.end) T(front.end, 'rotate', [[0, 0, IN], [w, -f * m(35), SNAP], [k + d * 0.04, f * m(20), OUT], [d, 0]]);
      notes.push('무거운 무기라서 머리 위에서 내려찍게 했어요.');
    } else if (front) {
      T(front.upper, 'rotate', [[0, S.fUp, IN], [w, -f * m(40), SNAP], [k, f * m(95), OUT], [ft, f * m(72), EASE], [d, S.fUp]]);
      T(front.lower, 'rotate', [[0, S.fLo, IN], [w, f * m(105), SNAP], [k + d * 0.03, f * 4, OUT], [ft, f * 22, EASE], [d, S.fLo]]);
      if (front.end) T(front.end, 'rotate', [[0, 0, IN], [w, f * m(25), SNAP], [k + d * 0.05, -f * m(15), OUT], [d, 0]]);
    }
    if (back) { T(back.upper, 'rotate', [[0, S.bUp, IN], [w, f * m(50), SNAP], [k, -f * m(15), OUT], [ft, -f * m(8), EASE], [d, S.bUp]]); T(back.lower, 'rotate', [[0, S.bLo, IN], [w, f * 60, SNAP], [k, f * 30, OUT], [d, S.bLo]]); }
    F(legF, [[0, S.footF, IN], [w, S.footF, EASE], [(w + k) / 2, [0.42 * L, 0.08 * L * e], OUT], [k, [0.28 * L + 0.24 * L * e, 0]], [ft + d * 0.1, [0.28 * L + 0.24 * L * e, 0], EASE], [d * 0.8, [0.4 * L, 0.05 * L], OUT], [d, S.footF]],
      [[0, 0, IN], [w, 0, EASE], [(w + k) / 2, f * 15, OUT], [k, 0], [d, 0]]);
    F(legB, [[0, S.footB]], [[0, f * -4, IN], [k, f * -18, OUT], [ft + d * 0.1, f * -18, EASE], [d, f * -4]]);
    a.events = [{ time: r(k), name: 'hit' }];
    (doc.events ??= {}).hit ??= {};
  } else if (kind === 'hit') {
    // Knocked back hard, then pulled back into the stance.
    d = o.duration ?? 0.6;
    const h = d * 0.12, h2 = d * 0.38;
    T(R.hip, 'translate', [[0, S.hip, SNAP], [h, hipXY(-0.04 - 0.1 * e, -0.06), OUT], [h2, hipXY(-0.04 - 0.08 * e, -0.1), EASE], [d, S.hip]]);
    T(R.spine, 'rotate', [[0, S.spine, SNAP], [h, f * m(16), OUT], [h2, f * m(10), EASE], [d, S.spine]]);
    T(R.chest, 'rotate', [[0, S.chest, SNAP], [h, f * m(8), OUT], [d, S.chest]]);
    T(R.head, 'rotate', [[0, S.head, SNAP], [h * 1.3, f * m(26), OUT], [h2, f * m(14), EASE], [d, S.head]]);
    if (front) { T(front.upper, 'rotate', [[0, S.fUp, SNAP], [h * 1.4, f * m(15), OUT], [d, S.fUp]]); T(front.lower, 'rotate', [[0, S.fLo, SNAP], [h * 1.6, f * m(95), OUT], [d, S.fLo]]); }
    if (back) { T(back.upper, 'rotate', [[0, S.bUp, SNAP], [h * 1.4, -f * m(25), OUT], [d, S.bUp]]); T(back.lower, 'rotate', [[0, S.bLo, SNAP], [h * 1.6, f * 40, OUT], [d, S.bLo]]); }
    F(legF, [[0, S.footF]], [[0, 0, SNAP], [h, f * m(12), OUT], [d, 0]]);
    F(legB, [[0, S.footB]], [[0, f * -4]]);
  } else if (kind === 'defend') {
    // Brace behind the guard: drop low, turn the shoulder in, arms up in front of the face; a small shudder, then back.
    d = o.duration ?? 1;
    const b = d * 0.16, j = d * 0.3, hold = d * 0.62;
    T(R.hip, 'translate', [[0, S.hip, SNAP], [b, hipXY(-0.07, -0.17 * e - 0.02), OUT], [j, hipXY(-0.09, -0.18 * e - 0.02), EASE], [hold, hipXY(-0.07, -0.17 * e - 0.02), EASE], [d, S.hip]]);
    T(R.hip, 'rotate', [[0, S.hipR, SNAP], [b, f * m(6), OUT], [d, S.hipR]]);
    T(R.spine, 'rotate', [[0, S.spine, SNAP], [b, -f * m(16), OUT], [j, -f * m(13), EASE], [hold, -f * m(16), EASE], [d, S.spine]]);
    T(R.chest, 'rotate', [[0, S.chest, SNAP], [b, -f * m(6), OUT], [d, S.chest]]);
    T(R.head, 'rotate', [[0, S.head, SNAP], [b, f * m(22), OUT], [j, f * m(18), EASE], [hold, f * m(22), EASE], [d, S.head]]);
    const shield = [front, back].find((l) => held(l).some((n) => SHIELD_RE.test(n)));
    if (shield) {
      // With a shield: thrust it out in front at chest height, arm nearly straight, and keep the other arm cocked
      // behind it ready to strike back. The impact jolts the shield arm back a little.
      const other = shield === front ? back : front, up0 = shield === front ? S.fUp : S.bUp, lo0 = shield === front ? S.fLo : S.bLo;
      T(shield.upper, 'rotate', [[0, up0, SNAP], [b, f * m(78), OUT], [j, f * m(70), EASE], [hold, f * m(78), EASE], [d, up0]]);
      T(shield.lower, 'rotate', [[0, lo0, SNAP], [b, f * 18, OUT], [j, f * 30, EASE], [hold, f * 18, EASE], [d, lo0]]);
      if (shield.end) T(shield.end, 'rotate', [[0, 0, SNAP], [b, -f * 10, OUT], [d, 0]]);
      if (other) {
        const ou = other === front ? S.fUp : S.bUp, ol = other === front ? S.fLo : S.bLo;
        T(other.upper, 'rotate', [[0, ou, SNAP], [b, -f * m(20), OUT], [hold, -f * m(15), EASE], [d, ou]]);
        T(other.lower, 'rotate', [[0, ol, SNAP], [b, f * 110, OUT], [d, ol]]);
      }
      notes.push('방패를 든 팔을 앞으로 내밀어 막게 했어요.');
    } else {
      if (front) { T(front.upper, 'rotate', [[0, S.fUp, SNAP], [b, f * m(80), OUT], [j, f * m(74), EASE], [hold, f * m(80), EASE], [d, S.fUp]]); T(front.lower, 'rotate', [[0, S.fLo, SNAP], [b, f * 105, OUT], [d, S.fLo]]); }
      if (back) { T(back.upper, 'rotate', [[0, S.bUp, SNAP], [b, f * m(60), OUT], [j, f * m(54), EASE], [hold, f * m(60), EASE], [d, S.bUp]]); T(back.lower, 'rotate', [[0, S.bLo, SNAP], [b, f * 115, OUT], [d, S.bLo]]); }
    }
    F(legF, [[0, S.footF]], [[0, 0]]);
    F(legB, [[0, S.footB]], [[0, f * -4, SNAP], [b, f * -12, OUT], [hold, f * -12, EASE], [d, f * -4]]);
  } else if (kind === 'sit') {
    // Sit down on the ground (a camp pose): hips go back and down, knees come up, forearms rest on the knees, then breathe.
    d = o.duration ?? 2.4;
    const dn = d * 0.3, st = d * 0.4, br = (d - st) / 2;
    if (o.seated) cutAt = st;
    const seat = hipXY(-0.18, -0.8), breath = hipXY(-0.18, -0.8 + 0.008 * e);
    T(R.hip, 'translate', [[0, [0, 0], IN], [dn * 0.55, hipXY(-0.1, -0.35), EASE], [dn, hipXY(-0.18, -0.82), OUT], [st, seat, EASE], [st + br, breath, EASE], [d, seat]]);
    T(R.hip, 'rotate', [[0, 0, IN], [dn, f * 10, OUT], [d, f * 10]]);
    T(R.spine, 'rotate', [[0, 0, IN], [dn * 0.55, -f * 30, EASE], [dn, -f * 12, OUT], [st, -f * 16, EASE], [st + br, -f * (16 - m(2)), EASE], [d, -f * 16]]);
    T(R.chest, 'rotate', [[0, 0, IN], [dn, -f * 4, OUT], [st + br, -f * (4 - m(1.5)), EASE], [d, -f * 4]]);
    T(R.head, 'rotate', [[0, 0, IN], [dn * 0.55, f * 12, EASE], [st, f * 8, EASE], [st + br, f * 6, EASE], [d, f * 8]]);
    for (const arm of R.arms) {
      const k = arm.side === 'front' ? 1 : 0.8;
      T(arm.upper, 'rotate', [[0, 0, IN], [dn * 0.55, -f * 30 * k, EASE], [dn, f * 35 * k, OUT], [st, f * 40 * k, EASE], [d, f * 40 * k]]);
      T(arm.lower, 'rotate', [[0, 0, IN], [dn, f * 50, OUT], [st, f * 45, EASE], [d, f * 45]]);
    }
    const seated = (x: number): Spec => [[0, [0, 0], IN], [dn * 0.55, [0, 0], EASE], [dn, [x * L, 0], OUT], [d, [x * L, 0]]];
    F(legF, seated(0.38), [[0, 0, IN], [dn, f * 20, OUT], [d, f * 20]]);
    F(legB, seated(0.3), [[0, 0, IN], [dn, f * 16, OUT], [d, f * 16]]);
  } else if (kind === 'death') {
    // Knees give, the body folds back and hits the ground, a small bounce, then still. Ends lying down: does not loop.
    d = o.duration ?? 1.4;
    const g = d * 0.22, fl = d * 0.48, hit = d * 0.62, bo = d * 0.7, rest = d * 0.82;
    T(R.hip, 'translate', [[0, S.hip, OUT], [g, hipXY(-0.06, -0.3), IN], [fl, hipXY(-0.24, -0.62), IN], [hit, hipXY(-0.34, -0.86), SNAP], [bo, hipXY(-0.35, -0.82), IN], [rest, hipXY(-0.36, -0.86), EASE], [d, hipXY(-0.36, -0.86)]]);
    T(R.hip, 'rotate', [[0, S.hipR, OUT], [g, f * 6, IN], [hit, f * 20, SNAP], [d, f * 20]]);
    T(R.spine, 'rotate', [[0, S.spine, OUT], [g, -f * m(24), IN], [fl, f * 26, IN], [hit, f * 66, SNAP], [bo, f * 58, IN], [rest, f * 66, EASE], [d, f * 66]]);
    T(R.chest, 'rotate', [[0, S.chest, OUT], [g, -f * 6, IN], [hit, f * 4, SNAP], [bo, f * 10, IN], [rest, f * 2, EASE], [d, f * 2]]);
    T(R.head, 'rotate', [[0, S.head, OUT], [g, f * 28, IN], [fl, -f * 10, IN], [hit, -f * 2, SNAP], [bo, -f * 16, IN], [rest, -f * 2, EASE], [d, -f * 2]]);
    for (const arm of R.arms) {
      const k = arm.side === 'front' ? 1 : 0.7;
      T(arm.upper, 'rotate', [[0, arm.side === 'front' ? S.fUp : S.bUp, OUT], [g, f * 20 * k, IN], [fl, f * 110 * k, IN], [hit, f * 150 * k, SNAP], [bo, f * 135 * k, IN], [rest, f * 150 * k, EASE], [d, f * 150 * k]]);
      T(arm.lower, 'rotate', [[0, arm.side === 'front' ? S.fLo : S.bLo, OUT], [g, f * 30, IN], [hit, f * 10, SNAP], [bo, f * 30, IN], [rest, f * 8, EASE], [d, f * 8]]);
    }
    const slide = (x: number): Spec => [[0, [x, 0] as [number, number], OUT], [g, [x, 0], IN], [hit, [x + 0.42 * L, 0], SNAP], [bo, [x + 0.42 * L, 0.06 * L], IN], [rest, [x + 0.42 * L, 0], EASE], [d, [x + 0.42 * L, 0]]];
    F(legF, slide(S.footF[0]), [[0, 0, OUT], [g, 0, IN], [hit, f * 40, SNAP], [d, f * 40]]);
    F(legB, slide(S.footB[0] + 0.25 * L), [[0, f * -4, OUT], [g, 0, IN], [hit, f * 36, SNAP], [d, f * 36]]);
  } else {
    // Jump: crouch, push off with the arms thrown up, tuck in the air, land soft, stand.
    d = o.duration ?? 1.1;
    const c = d * 0.22, to = d * 0.33, ap = d * 0.52, ld = d * 0.74, sq = d * 0.84;
    const up = 0.55 * L * e;
    T(R.hip, 'translate', [[0, [0, 0], IN], [c, [0, -0.22 * L], SNAP], [to, [f * 0.02 * L, 0.06 * L], OUT], [ap, [f * 0.04 * L, up], IN], [ld, [0, 0.02 * L], SNAP], [sq, [0, -0.2 * L], EASE], [d, [0, 0]]]);
    T(R.spine, 'rotate', [[0, 0, IN], [c, -f * m(18), SNAP], [to, f * 4, OUT], [ap, -f * m(8), IN], [ld, -f * 4, SNAP], [sq, -f * m(16), EASE], [d, 0]]);
    T(R.head, 'rotate', [[0, 0, IN], [c, f * m(12), SNAP], [to, -f * 4, OUT], [ap, f * 6, IN], [sq, f * m(10), EASE], [d, 0]]);
    for (const arm of R.arms) {
      const s = arm.side === 'front' ? 1 : 0.85;
      T(arm.upper, 'rotate', [[0, 0, IN], [c, -f * m(45) * s, SNAP], [to, f * m(150) * s, OUT], [ap, f * m(110) * s, IN], [ld, f * m(40) * s, SNAP], [sq, f * m(25) * s, EASE], [d, 0]]);
      T(arm.lower, 'rotate', [[0, 0, IN], [c, f * 10, SNAP], [to, f * 15, OUT], [ap, f * 40, IN], [sq, f * 35, EASE], [d, 0]]);
    }
    const tuck = (dx: number): Spec => [[0, [0, 0]], [to, [0, 0], OUT], [ap, [dx * L, up - 0.05 * L], IN], [ld, [0, 0]]];
    F(legF, tuck(0.12), [[0, 0], [to - 0.01, 0, SNAP], [to, f * -30, OUT], [ap, f * -10, IN], [ld, f * 5, SNAP], [sq, 0]]);
    F(legB, tuck(-0.05), [[0, 0], [to - 0.01, 0, SNAP], [to, f * -35, OUT], [ap, f * -15, IN], [ld, f * 5, SNAP], [sq, 0]]);
    a.events = [{ time: r(to), name: 'jump' }, { time: r(ld), name: 'land' }];
    (doc.events ??= {}).jump ??= {}; doc.events.land ??= {};
  }
  // A bow: the bow arm reaches out straight toward the target and the other hand draws the string to the face.
  // In an attack the string is drawn, held, and loosed with a snap; the drawing hand flies back past the ear.
  const bow = [front, back].find((l) => held(l).some((n) => BOW_RE.test(n)));
  const archer = bow && (kind === 'combat' || kind === 'attack');
  const drawer = bow === front ? back : front;
  const replace = (l: Limb | undefined, up: Spec, lo: Spec) => {
    if (!l) return;
    for (let i = tracks.length - 1; i >= 0; i--) if (!tracks[i].leg && (tracks[i].bone === l.upper || tracks[i].bone === l.lower || tracks[i].bone === l.end)) tracks.splice(i, 1);
    T(l.upper, 'rotate', up); T(l.lower, 'rotate', lo);
  };
  if (archer && bow) {
    if (kind === 'combat') {
      replace(bow, [[0, f * 84, EASE], [d / 2, f * m(82), EASE], [d, f * 84]], [[0, f * 4]]);
      replace(drawer, [[0, f * 68, EASE], [d / 2, f * m(66), EASE], [d, f * 68]], [[0, f * 122]]);
    } else {
      const dr = d * 0.45, rl = d * 0.62, fl = d * 0.7;
      // An archer stays planted: no lunge or step, only a lean into the draw and a small kick at the release.
      tracks.length = 0;
      T(R.hip, 'translate', [[0, S.hip]]);
      T(R.hip, 'rotate', [[0, S.hipR]]);
      T(R.spine, 'rotate', [[0, S.spine, IN], [dr, S.spine + f * m(4), EASE], [rl, S.spine + f * m(4), SNAP], [fl, S.spine + f * m(7), OUT], [d, S.spine]]);
      T(R.chest, 'rotate', [[0, S.chest, IN], [dr, S.chest + f * m(3), EASE], [rl, S.chest + f * m(3), SNAP], [fl, S.chest + f * m(5), OUT], [d, S.chest]]);
      T(R.head, 'rotate', [[0, S.head - f * 6]]);
      F(legF, [[0, S.footF]], [[0, 0]]); F(legB, [[0, S.footB]], [[0, f * -4]]);
      replace(bow, [[0, f * 84, IN], [dr, f * 88, EASE], [rl, f * 88, SNAP], [fl, f * m(92), OUT], [d, f * 84]], [[0, f * 4, IN], [dr, 0, EASE], [rl, 0, SNAP], [fl, -f * 4, OUT], [d, f * 4]]);
      replace(drawer, [[0, f * 68, IN], [dr, f * 58, EASE], [rl, f * 58, SNAP], [fl, f * m(25), OUT], [d, f * 68]], [[0, f * 122, IN], [dr, f * 152, EASE], [rl, f * 152, SNAP], [fl, f * m(110), OUT], [d, f * 122]]);
      a.events = [{ time: r(rl), name: 'hit' }];
    }
    notes.push(kind === 'combat' ? '활을 든 팔을 앞으로 뻗고 다른 손은 시위를 잡게 했어요.' : '활이라서 시위를 당겼다 놓게 했어요.');
  } else if (front && back && (kind === 'combat' || kind === 'attack' || kind === 'defend') && !(kind === 'attack' && style === 'cast') && (twoHanded(held(front), held(back)) || (!held(back).length && held(front).some((n) => SPEAR_RE.test(n))))) {
    // Two hands on one weapon: the far arm follows the near arm onto the haft, a little behind and more bent.
    const copy = (bone: string, add: number): Spec => (tracks.find((t) => !t.leg && t.bone === bone && t.tl === 'rotate')?.spec ?? [[0, 0]]).map(([t, v, c]) => [t, (v as number) + add, c] as Spec[number]);
    const up = copy(front.upper, -f * 10), lo = copy(front.lower, f * 14);
    replace(back, up, lo);
    notes.push(held(front).some((n) => SPEAR_RE.test(n)) && !held(front).some((n) => TWO_HAND_RE.test(n)) ? '창은 두 손으로 자루를 잡게 했어요.' : '양손 무기라서 뒤쪽 손도 자루를 함께 잡게 했어요.');
  }
  // Already seated: drop the sitting down and keep the loop that follows it.
  if (cutAt > 0) {
    const cut = (spec: Spec): Spec => {
      let i = 0;
      while (i + 1 < spec.length && spec[i + 1][0] <= cutAt) i++;
      return [[0, spec[i][1], spec[i][2]], ...spec.slice(i + 1).map(([t, v, c]) => [r(t - cutAt), v, c] as Spec[number])];
    };
    for (const tr of tracks) tr.spec = cut(tr.spec);
    d -= cutAt;
  }
  // Foot specs are world offsets (x along facing for stance points): IK targets get them, FK legs get solved to them.
  const fkLegs: Limb[] = [];
  const worldFoot = (spec: Spec): Spec => spec.map(([t, v, c]) => [t, [f * (v as number[])[0], (v as number[])[1]], c]);
  for (const tr of tracks) {
    if (!tr.leg) { keyed(a, tr.bone!, tr.tl, tr.spec); continue; }
    const leg = tr.leg;
    if (leg.target) {
      if (tr.foot) { if (leg.level) keyed(a, leg.target, 'rotate', tr.spec); else if (leg.end) keyed(a, leg.end, 'rotate', tr.spec); continue; }
      const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
      const tb = doc.bones.find((b) => b.name === leg.target)!, parent = tb.parent ? sk.findBone(tb.parent) : null;
      const toLocal = (dx: number, dy: number): [number, number] => { if (!parent) return [dx, dy]; const [x0, y0] = parent.worldToLocal(0, 0), [x1, y1] = parent.worldToLocal(dx, dy); return [x1 - x0, y1 - y0]; };
      keyed(a, leg.target, 'translate', worldFoot(tr.spec).map(([t, v, c]) => [t, toLocal(...(v as [number, number])), c]));
    } else if (!fkLegs.includes(leg)) fkLegs.push(leg);
  }
  if (fkLegs.length) {
    // Fast moves (a landing squash) need dense keys so the solved feet stay on the floor between them.
    const n = Math.max(24, Math.round(d * 90));
    const pathOf = new Map(fkLegs.map((l) => [l, worldFoot(tracks.find((t) => t.leg === l && !t.foot)!.spec)]));
    const rotOf = new Map(fkLegs.map((l) => [l, tracks.find((t) => t.leg === l && t.foot)?.spec]));
    bakeFkLegs(doc, a, R, fkLegs, d, n, (l, p) => evalSpec(pathOf.get(l)!, p * d), (l, p) => { const sp = rotOf.get(l); return sp ? evalSpec(sp, p * d)[0] : 0; }, kind !== 'sit' && kind !== 'death');
  }
  if (!R.legs.length) notes.push('다리 뼈를 찾지 못해 다리는 움직이지 않아요.');
  if (!R.arms.length) notes.push('팔 뼈를 찾지 못해 팔 동작은 빠졌어요.');
}

/** For each leg: setup horizontal offset hip→ankle, drop hip→ankle, and straight-leg reach (world units). */
function legGeometry(doc: SpineDoc, R: HumanRoles) {
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  return R.legs.map((leg) => {
    const top = sk.findBone(leg.upper), mid = sk.findBone(leg.lower), end = leg.end ? sk.findBone(leg.end) : null;
    const ankle = end ? [end.worldX, end.worldY] : mid.tip();
    const l1 = Math.hypot(mid.worldX - top.worldX, mid.worldY - top.worldY), l2 = Math.hypot(ankle[0] - mid.worldX, ankle[1] - mid.worldY);
    return { leg, dx: ankle[0] - top.worldX, down: top.worldY - ankle[1], reach: l1 + l2 };
  });
}

function ensureEvent(doc: SpineDoc, name: string) { (doc.events ??= {})[name] ??= {}; }

/** Legs without IK: solve thigh and shin angles at each sample so the ankle follows the path, then key them. */
function bakeFkLegs(doc: SpineDoc, a: AnimationData, R: HumanRoles, legs: Limb[], d: number, n: number, path: (l: Limb, p: number) => [number, number], rot: (l: Limb, p: number) => number, loop = true) {
  const draft: AnimationData = { ...a, bones: { ...(a.bones ?? {}) } };
  for (const l of legs) for (const b of [l.upper, l.lower, l.end]) { if (!b || !draft.bones![b]) continue; const { rotate: _r, ...rest } = draft.bones![b]!; void _r; draft.bones![b] = rest; }
  const sk = new Skeleton(doc);
  sk.setToSetup(); sk.updateWorld();
  const setup = new Map(legs.map((l) => {
    const top = sk.findBone(l.upper), mid = sk.findBone(l.lower), end = l.end ? sk.findBone(l.end) : null;
    const ankle: [number, number] = end ? [end.worldX, end.worldY] : mid.tip();
    const footW = end ? end.worldRotationX : 0;
    // Where the child joints sit in each bone's own frame, and the bone lengths in world units.
    const midLocal = top.worldToLocal(mid.worldX, mid.worldY), endLocal = mid.worldToLocal(ankle[0], ankle[1]);
    return [l, { ankle, footW, l1: Math.hypot(mid.worldX - top.worldX, mid.worldY - top.worldY), l2: Math.hypot(ankle[0] - mid.worldX, ankle[1] - mid.worldY), midLocal, endLocal }];
  }));
  const out = new Map<string, number[]>();
  for (let i = 0; i <= n; i++) {
    const p = i / n, t = (d * i) / n;
    applyAnimation(sk, draft, t);
    sk.updateWorld();
    for (const l of legs) {
      const S = setup.get(l)!, top = sk.findBone(l.upper), mid = sk.findBone(l.lower);
      const [dx, dy] = path(l, p);
      let tx = S.ankle[0] + dx, ty = S.ankle[1] + dy;
      const px = top.worldX, py = top.worldY;
      let dist = Math.hypot(tx - px, ty - py);
      const reach = (S.l1 + S.l2) * 0.999;
      if (dist > reach) { tx = px + ((tx - px) * reach) / dist; ty = py + ((ty - py) * reach) / dist; dist = reach; }
      dist = Math.max(dist, Math.abs(S.l1 - S.l2) + 1e-3);
      const base = Math.atan2(ty - py, tx - px);
      const cosA = (S.l1 * S.l1 + dist * dist - S.l2 * S.l2) / (2 * S.l1 * dist);
      const alpha = Math.acos(Math.max(-1, Math.min(1, cosA)));
      // Knee forward of the hip-ankle line, the way the body faces.
      const k1 = [px + S.l1 * Math.cos(base + alpha), py + S.l1 * Math.sin(base + alpha)], k2 = [px + S.l1 * Math.cos(base - alpha), py + S.l1 * Math.sin(base - alpha)];
      const knee = R.facing * (k1[0] - k2[0]) >= 0 ? k1 : k2;
      // Thigh: rotate so its child joint lands on the knee. Work in the parent's frame so scale and flips carry over.
      const par = top.parent!;
      const angLocal = (b: typeof top, wx: number, wy: number, ox: number, oy: number) => { const [ax, ay] = b.worldToLocal(ox, oy), [bx, by] = b.worldToLocal(wx, wy); return Math.atan2(by - ay, bx - ax) / RAD; };
      const wantThigh = angLocal(par, knee[0], knee[1], px, py);
      const haveThigh = angLocal(par, mid.worldX, mid.worldY, px, py);
      top.rotation += wrap(wantThigh - haveThigh);
      sk.updateWorld();
      const midNow = sk.findBone(l.lower);
      const ankleNow = l.end ? [sk.findBone(l.end).worldX, sk.findBone(l.end).worldY] : midNow.tip();
      const wantShin = angLocal(top, tx, ty, midNow.worldX, midNow.worldY);
      const haveShin = angLocal(top, ankleNow[0], ankleNow[1], midNow.worldX, midNow.worldY);
      midNow.rotation += wrap(wantShin - haveShin);
      sk.updateWorld();
      push(out, l.upper, top.rotation - (top.data.rotation ?? 0));
      push(out, l.lower, midNow.rotation - (midNow.data.rotation ?? 0));
      if (l.end) {
        const foot = sk.findBone(l.end);
        const want = S.footW + rot(l, p);
        foot.rotation += wrap(want - foot.worldRotationX) * (midNow.det < 0 ? -1 : 1);
        sk.updateWorld();
        push(out, l.end, foot.rotation - (foot.data.rotation ?? 0));
      }
    }
  }
  for (const [bone, vals] of out) {
    // Unwrap so the keys never jump a full turn, then sample-key with smooth tangents.
    for (let i = 1; i < vals.length; i++) vals[i] = vals[i - 1] + wrap(vals[i] - vals[i - 1]);
    if (loop) vals[n] = vals[0];
    cyc(a, bone, 'rotate', d, n, (p) => vals[Math.round(p * n)], undefined, undefined, loop);
  }
}
const push = (m: Map<string, number[]>, k: string, v: number) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
const wrap = (x: number) => { x = ((x + 180) % 360 + 360) % 360 - 180; return x; };
const r = (v: number) => Math.round(v * 1e4) / 1e4;

/** Which automatic motion stands in for each of a Darkest Dungeon hero's usual animations. */
const DD_STAND_INS: Record<string, [MotionKind, MotionOptions]> = {
  idle: ['idle', {}], walk: ['walk', {}], combat: ['combat', {}],
  // Afflicted: a smaller, hunched guard. Heroic: a bigger, prouder combat stance.
  afflicted: ['defend', { energy: 0.6 }], defend: ['defend', {}], investigate: ['look', { turn: false }],
  riposte: ['attack', {}], heroic: ['combat', { energy: 1.35 }], camp: ['sit', { seated: true }],
};

/**
 * Makes the named Darkest Dungeon animations that a human rig lacks from the automatic motions.
 * Returns what it made and notes; makes nothing when no legs and body are found.
 */
export function fillDDMotions(doc: SpineDoc, names: string[]): { made: string[]; notes: string[] } {
  const roles = findHuman(doc);
  if (!roles.legs.length || !(roles.hip || roles.spine || roles.chest)) return { made: [], notes: ['사람 뼈대(다리와 몸통)를 찾지 못해 자동 동작을 만들지 못했어요.'] };
  const made: string[] = [], notes = new Set<string>();
  for (const n of names) {
    const plan = DD_STAND_INS[n];
    if (!plan || doc.animations?.[n]) continue;
    const r = makeMotion(doc, plan[0], { ...plan[1], name: n });
    made.push(n);
    for (const x of r.notes) notes.add(x);
  }
  return { made, notes: [...notes] };
}
