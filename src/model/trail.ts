// Swing trails: the bright arc a blade or a fist leaves behind in an attack, as plain Spine data.
// The swinging bone is played frame by frame; the trail is one strip mesh on the root bone whose deform keys put its
// head on the bone as it is now and each later column where the bone was a frame earlier, so the arc stays put in
// the world while the bone moves on and shrinks to nothing once the swing slows. It shows only for the fast part of
// the motion, fades out, and uses nothing older Spine versions (2.1, Darkest Dungeon) lack: a mesh, deform keys,
// attachment and colour keys, additive blending.
import { defaultSkin, type AnimationData, type Key, type MeshAttachment, type SpineDoc } from './doc';
import { hullEdges } from './mesh';
import { Skeleton, animationDuration, applyAnimation } from '../pose/skeleton';

export const TRAIL_IMAGE = 'fx/trail';
const WEAPON = /axe|sword|blade|spear|lance|mace|hammer|staff|dagger|knife|scythe|club|weapon|도끼|검|칼|창|망치|지팡이|무기|낫/;

export interface TrailOptions {
  animation: string;
  /** The bone that swings: a weapon, or the hand for a punch or a claw. */
  bone: string;
  /** Where the trail's two edges sit along the bone, as fractions of its length (0 = its start, 1 = its tip). */
  inner?: number;
  outer?: number;
  /** How many frames of the bone's path the trail holds. */
  length?: number;
  fps?: number;
  /** The share of the fastest speed the bone must reach for the trail to show. */
  threshold?: number;
  /** Shows the trail only between these times, instead of finding the fast part. */
  from?: number;
  to?: number;
  /** Samples of the bone's path per frame, so the arc curves smoothly. */
  substeps?: number;
  /** Whether the inner edge leans toward the bone two up the chain (the shoulder, for a hand). Default: unless it is a weapon. */
  pivot?: boolean;
  /** Tint, rrggbb or rrggbbaa. */
  color?: string;
  additive?: boolean;
}

export interface TrailResult { slot: string; attachment: string; image: string; from: number; to: number; notes: string[] }

/** Adds (or remakes) the swing trail of `o.bone` in `o.animation`. Returns null, with no change, when the bone barely moves. */
export function addSwingTrail(doc: SpineDoc, o: TrailOptions): TrailResult | null {
  const anim = doc.animations?.[o.animation];
  if (!anim) throw new Error(`애니메이션 "${o.animation}"이 없어요.`);
  const boneData = doc.bones.find((b) => b.name === o.bone);
  if (!boneData) throw new Error(`뼈 "${o.bone}"가 없어요.`);
  const fps = o.fps ?? 30, S = Math.max(2, Math.round(o.length ?? 7)), threshold = o.threshold ?? 0.35;
  const len = (boneData.length ?? 0) > 1 ? boneData.length! : 40;
  // A weapon bone (a blade) carries both edges along itself. A short one (a hand) would leave a thread, so the inner
  // edge is pulled toward the shoulder (the bone two up) instead: the band then spans the outer part of the arm's arc.
  const up = (n: string | undefined) => doc.bones.find((b) => b.name === n)?.parent;
  const gp = up(up(o.bone)), pivot = (o.pivot ?? !WEAPON.test(o.bone.toLowerCase())) && gp ? gp : null;
  const fi = o.inner ?? (pivot ? 0.4 : 0.35), fo = o.outer ?? 1;
  const dur = animationDuration(anim);
  const count = Math.max(1, Math.ceil(dur * fps - 1e-6));
  const timeOf = (f: number) => +Math.min(dur, f / fps).toFixed(4);

  // The bone's two edge points in the world, and the root bone's world transform, SUB times a frame: a fast swing
  // crosses a lot of ground in one frame, and the trail's arc should curve through it, not cut a corner.
  const SUB = Math.max(1, Math.round(o.substeps ?? 4)), C = S * SUB;
  const sk = new Skeleton(doc);
  const rootName = doc.bones[0].name;
  const outerS: [number, number][] = [], innerS: [number, number][] = [], roots: number[][] = [];
  for (let q = 0; q <= count * SUB; q++) {
    sk.setToSetup();
    applyAnimation(sk, anim, Math.min(dur, q / (fps * SUB)));
    sk.physicsDelta = 0;
    sk.updateWorld();
    const b = sk.findBone(o.bone), r = sk.findBone(rootName);
    const tip: [number, number] = [b.worldX + b.a * len * fo, b.worldY + b.c * len * fo];
    outerS.push(tip);
    if (pivot) { const p = sk.findBone(pivot); innerS.push([tip[0] + (p.worldX - tip[0]) * fi, tip[1] + (p.worldY - tip[1]) * fi]); }
    else innerS.push([b.worldX + b.a * len * fi, b.worldY + b.c * len * fi]);
    roots.push([r.a, r.b, r.c, r.d, r.worldX, r.worldY]);
  }

  const outerW = outerS.filter((_, q) => q % SUB === 0);

  // The fast part: the longest run of frames whose tip speed is near the fastest (small dips bridged).
  const speed = outerW.map((p, f) => (f ? Math.hypot(p[0] - outerW[f - 1][0], p[1] - outerW[f - 1][1]) : 0));
  const top = Math.max(...speed);
  if (o.from == null && top < 2) return null;
  let start: number, end: number;
  if (o.from != null) {
    start = Math.max(0, Math.round(o.from * fps));
    end = Math.min(count, Math.max(start + 1, Math.round((o.to ?? dur) * fps)));
  } else {
    let best: [number, number] = [0, 0], run: [number, number] | null = null, gap = 0;
    for (let f = 1; f <= count; f++) {
      if (speed[f] >= threshold * top) { if (!run) run = [f - 1, f]; else run[1] = f; gap = 0; }
      else if (run && ++gap > 2) { if (run[1] - run[0] > best[1] - best[0]) best = run; run = null; gap = 0; }
    }
    if (run && run[1] - run[0] > best[1] - best[0]) best = run;
    [start, end] = best;
  }
  // The trail lives on until its tail has caught up with its head.
  const last = Math.min(count, end + S);

  // The slot: on the root, drawn just above the swinging bone's own pictures.
  const slot = `trail-${o.bone}`;
  doc.slots ??= [];
  let slotData = doc.slots.find((s) => s.name === slot);
  if (!slotData) {
    const under = new Set<string>([o.bone]);
    for (const b of doc.bones) if (b.parent && under.has(b.parent)) under.add(b.name);
    let at = -1;
    doc.slots.forEach((s, i) => { if (under.has(s.bone)) at = i; });
    slotData = { name: slot, bone: rootName };
    doc.slots.splice(at < 0 ? doc.slots.length : at + 1, 0, slotData);
  }
  slotData.bone = rootName;
  if (o.additive !== false) slotData.blend = 'additive'; else delete slotData.blend;
  delete slotData.attachment;
  const tint = (o.color ?? 'ffffff').slice(0, 6).toLowerCase();

  // The mesh: C+1 columns from head (newest) to tail, outer edge then inner edge back, all on the hull.
  const n = 2 * (C + 1);
  const outerIdx = (c: number) => c, innerIdx = (c: number) => n - 1 - c;
  const uvs = new Array<number>(n * 2), triangles: number[] = [];
  for (let c = 0; c <= C; c++) {
    const u = 1 - c / C;
    uvs[outerIdx(c) * 2] = u; uvs[outerIdx(c) * 2 + 1] = 0;
    uvs[innerIdx(c) * 2] = u; uvs[innerIdx(c) * 2 + 1] = 1;
    if (c < C) {
      const o0 = outerIdx(c), i0 = innerIdx(c), o1 = outerIdx(c + 1), i1 = innerIdx(c + 1);
      triangles.push(o0, i0, o1, o1, i0, i1);
    }
  }
  const local = (f: number, p: [number, number]) => {
    const [a, b, c, d, x, y] = roots[f * SUB], det = a * d - b * c || 1, dx = p[0] - x, dy = p[1] - y;
    return [(d * dx - b * dy) / det, (a * dy - c * dx) / det];
  };
  const shape = (f: number) => {
    const v = new Array<number>(n * 2);
    for (let c = 0; c <= C; c++) {
      const g = Math.max(start * SUB, f * SUB - c);
      const po = local(f, outerS[g]), pi = local(f, innerS[g]);
      v[outerIdx(c) * 2] = po[0]; v[outerIdx(c) * 2 + 1] = po[1];
      v[innerIdx(c) * 2] = pi[0]; v[innerIdx(c) * 2 + 1] = pi[1];
    }
    return v.map((x) => +x.toFixed(2));
  };
  const setup = shape(start);
  const att = `trail-${o.animation}`;
  const mesh: MeshAttachment = { type: 'mesh', path: TRAIL_IMAGE, uvs, triangles, vertices: setup, hull: n, edges: hullEdges(n), width: 256, height: 64 };
  const skin = defaultSkin(doc);
  (skin.attachments![slot] ??= {})[att] = mesh;

  // Keys: show, follow the bone, fade, hide.
  const a: AnimationData = anim;
  const st = ((a.slots ??= {})[slot] = {} as Record<string, Key[]>);
  st.attachment = [
    ...(start > 0 ? [{ time: 0, name: null } as Key] : []),
    { time: timeOf(start), name: att },
    ...(last < count || timeOf(last) < dur ? [{ time: timeOf(last), name: null } as Key] : []),
  ];
  const fadeFrom = Math.min(last, Math.max(start + 1, end));
  st.rgba = [
    { time: timeOf(start), color: `${tint}ff` },
    ...(fadeFrom > start ? [{ time: timeOf(fadeFrom), color: `${tint}ff` }] : []),
    { time: timeOf(last), color: `${tint}00` },
  ];
  const deform: Key[] = [];
  for (let f = start; f <= last; f++) {
    const v = shape(f), off = v.map((x, i) => +(x - setup[i]).toFixed(2));
    let first = 0; while (first < off.length && off[first] === 0) first++;
    let stop = off.length; while (stop > first && off[stop - 1] === 0) stop--;
    deform.push(first >= stop ? { time: timeOf(f) } : { time: timeOf(f), offset: first, vertices: off.slice(first, stop) });
  }
  ((((a.attachments ??= {})[skin.name] ??= {})[slot] ??= {})[att] = {} as { deform?: Key[] }).deform = deform;

  const notes: string[] = [];
  if (o.from == null) notes.push(`가장 빠른 ${timeOf(start)}~${timeOf(end)}초에 나타나 ${timeOf(last)}초에 사라져요.`);
  return { slot, attachment: att, image: TRAIL_IMAGE, from: timeOf(start), to: timeOf(last), notes };
}

/** The trail picture: white, brightest at the head and the outer edge, fading to the tail and inward. RGBA, straight alpha. */
export function trailPixels(w = 256, h = 64): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    // A sharp bright rim on the outer edge, a soft glow behind it, nothing at the inner edge.
    const rim = Math.exp(-(((v - 0.1) / 0.09) ** 2)), glow = Math.max(0, 1 - v) ** 1.2;
    const edge = Math.min(1, v / 0.04) * Math.min(1, (1 - v) / 0.1);
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const along = u ** 1.1 * Math.min(1, (1 - u) / 0.04);
      const alpha = Math.min(1, (rim + 0.85 * glow) * edge * along);
      const i = (y * w + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.round(alpha * 255);
    }
  }
  return px;
}

/** Of `bones`, the one whose tip travels fastest in the animation. */
export function fastestBone(doc: SpineDoc, animation: string, bones: string[], fps = 30): string | undefined {
  const anim = doc.animations?.[animation];
  if (!anim || !bones.length) return bones[0];
  const sk = new Skeleton(doc), dur = animationDuration(anim), count = Math.max(1, Math.ceil(dur * fps));
  const top = new Map<string, number>(), prev = new Map<string, [number, number]>();
  for (let f = 0; f <= count; f++) {
    sk.setToSetup(); applyAnimation(sk, anim, Math.min(dur, f / fps)); sk.physicsDelta = 0; sk.updateWorld();
    for (const n of bones) {
      const b = sk.findBone(n); if (!b) continue;
      const L = (b.data.length ?? 0) > 1 ? b.data.length! : 40, p: [number, number] = [b.worldX + b.a * L, b.worldY + b.c * L];
      const q = prev.get(n); if (q) top.set(n, Math.max(top.get(n) ?? 0, Math.hypot(p[0] - q[0], p[1] - q[1])));
      prev.set(n, p);
    }
  }
  return [...bones].sort((x, y) => (top.get(y) ?? 0) - (top.get(x) ?? 0))[0];
}

/** Bones that swing in an attack: a held weapon first, else the hands. */
export function swingBones(doc: SpineDoc): string[] {
  const kids = new Map<string, string[]>();
  for (const b of doc.bones) if (b.parent) (kids.get(b.parent) ?? kids.set(b.parent, []).get(b.parent)!).push(b.name);
  const low = (s: string) => s.toLowerCase();
  const weapons = doc.bones.filter((b) => WEAPON.test(low(b.name)) && !/target|ik/.test(low(b.name)));
  const hands = doc.bones.filter((b) => /hand|fist|손|주먹/.test(low(b.name)) && !/target|ik/.test(low(b.name)) && !(kids.get(b.name) ?? []).some((k) => weapons.some((w) => w.name === k)));
  return [...weapons, ...hands].map((b) => b.name);
}
