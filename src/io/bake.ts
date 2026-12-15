// Bakes constraints into plain bone keys, for Spine versions that lack them.
// Physics exists only in 4.2, transform constraints from 3.0 and path constraints from 3.4, and Darkest Dungeon
// runs 2.1. Rather than dropping them and losing the motion, each animation is played frame by frame
// (physics running), and the constrained bones' resulting local transforms are written as keys.
import type { AnimationData, Key, SpineDoc } from '../model/doc';
import { Skeleton, applyAnimation, animationDuration } from '../pose/skeleton';

export interface BakeOptions {
  physics?: boolean;
  transform?: boolean;
  path?: boolean;
  /** 4.3 sliders: their animations' bone, slot colour and attachment motion. */
  slider?: boolean;
  /** Frames per second to sample at. */
  fps?: number;
  /** How many times to play a looping animation first, so physics has settled when the loop starts. */
  settle?: number;
  /** Largest error, in degrees or pixels, a dropped in-between key may leave. */
  tolerance?: number;
  /** Whether the target can key shear (2.1 cannot). Without it the bake keeps to rotation, position and scale. */
  shear?: boolean;
  /** Bake only the transform constraints that keep a 4.3 property mapping (`map43`), which no older version has. */
  mapped43?: boolean;
}

export interface BakeResult { doc: SpineDoc; baked: { kind: string; name: string; bones: string[] }[]; /** What a bake could not keep, as notes for the person. */ lost?: string[] }

type Frame = [number, number, number, number, number, number, number]; // x y rot sx sy shx shy

/** Returns a copy of `doc` with the chosen constraints removed and their effect written into bone keys. */
export function bakeConstraints(doc: SpineDoc, opts: BakeOptions = {}): BakeResult {
  const fps = opts.fps ?? 30, settle = opts.settle ?? 2, tol = opts.tolerance ?? 0.05;
  // With only `mapped43`, transform means just the constraints with a 4.3 mapping.
  const pick = (kind: string, c: any) => kind !== 'transform' || !!opts.transform || !!c.map43;
  const kinds = (['physics', 'transform', 'path', 'slider'] as const).filter((k) =>
    (opts[k] || (k === 'transform' && opts.mapped43)) && ((doc as any)[k] ?? []).some((c: any) => pick(k, c)));
  const out: any = structuredClone(doc);
  if (!kinds.length) return { doc: out, baked: [], lost: [] };

  const ikBones = new Set((doc.ik ?? []).flatMap((c) => c.bones));
  const baked: BakeResult['baked'] = [];
  const bones = new Set<string>();
  // A slider moves whatever its animation keys: its bones, and the colour and attachment of its slots.
  const sliderSlots = new Set<string>(), lost = new Set<string>();
  for (const c of kinds.includes('slider') ? doc.slider ?? [] : []) {
    const sa: any = doc.animations?.[c.animation];
    Object.keys(sa?.slots ?? {}).forEach((n) => sliderSlots.add(n));
    if (sa && (sa.attachments || sa.deform || sa.ik || sa.transform || sa.path || sa.physics || sa.drawOrder || sa.draworder || sa.events))
      lost.add(`슬라이더 "${c.name}"의 애니메이션에 있는 변형·제약·순서·이벤트 키는 굽지 못했어요(뼈와 슬롯 색·이미지만 구웠어요).`);
  }
  for (const kind of kinds) for (const c of ((doc as any)[kind] as any[]).filter((c) => pick(kind, c))) {
    // IK re-solves its own bones on playback, so those keep their keys and IK does the work.
    const own = kind === 'physics' ? [c.bone] : kind === 'slider' ? Object.keys((doc.animations?.[c.animation] as any)?.bones ?? {}) : c.bones as string[];
    const list = own.filter((b: string) => !ikBones.has(b));
    list.forEach((b: string) => bones.add(b));
    baked.push({ kind, name: c.name, bones: list });
  }
  const names = doc.bones.map((b) => b.name).filter((n) => bones.has(n));

  const sk = new Skeleton(doc);
  const skinWithCons = (doc.skins ?? []).find((s: any) => s.physics?.length || s.transform?.length || s.path?.length || s.slider?.length);
  if (skinWithCons) sk.skin = skinWithCons.name;
  const idx = names.map((n) => sk.bones.findIndex((b) => b.data.name === n));
  const slotNames = sk.slots.map((x) => x.data.name).filter((n) => sliderSlots.has(n));
  const slotIdx = slotNames.map((n) => sk.slots.findIndex((x) => x.data.name === n));

  const frameAt = (anim: AnimationData, t: number, dt: number): Frame[] => {
    sk.setToSetup();
    applyAnimation(sk, anim, t);
    sk.physicsDelta = dt;
    sk.updateWorld();
    // What the constraints did to each bone, measured in world space against the same bone posed from its
    // keys alone, then added to those keys. A rotation stays a rotation, so nothing turns into shear that
    // older versions could not hold.
    return idx.map((i) => {
      const b = sk.bones[i];
      if (opts.shear !== false) { b.updateAppliedTransform(); return [b.ax, b.ay, b.arotation, b.ascaleX, b.ascaleY, b.ashearX, b.ashearY]; }
      const saved = [b.a, b.b, b.c, b.d, b.worldX, b.worldY] as const;
      b.updateWorldTransformWith(b.x, b.y, b.rotation, b.scaleX, b.scaleY, b.shearX, b.shearY);
      const plain = [b.a, b.b, b.c, b.d, b.worldX, b.worldY] as const;
      [b.a, b.b, b.c, b.d, b.worldX, b.worldY] = saved;
      const ang = (x: number, y: number) => Math.atan2(y, x) * DEG;
      const dRot = wrap(ang(saved[0], saved[2]) - ang(plain[0], plain[2]));
      const dShear = wrap(ang(saved[1], saved[3]) - ang(saved[0], saved[2]) - (ang(plain[1], plain[3]) - ang(plain[0], plain[2])));
      const sx = Math.hypot(saved[0], saved[2]) / (Math.hypot(plain[0], plain[2]) || 1);
      const sy = Math.hypot(saved[1], saved[3]) / (Math.hypot(plain[1], plain[3]) || 1);
      let x = b.x, y = b.y;
      if (b.parent) {
        const p = b.parent, det = p.a * p.d - p.b * p.c || 1;
        const dx = saved[4] - plain[4], dy = saved[5] - plain[5];
        x += (dx * p.d - dy * p.b) / det; y += (dy * p.a - dx * p.c) / det;
      } else { x += saved[4] - plain[4]; y += saved[5] - plain[5]; }
      let r = b.rotation + dRot;
      const scx = b.scaleX * sx, scy = b.scaleY * sy;
      // A squashed parent bends rotations a little, so close the remaining gap with a few corrections.
      for (let k = 0; k < 4; k++) {
        b.updateWorldTransformWith(x, y, r, scx, scy, b.shearX, b.shearY);
        const e = wrap(ang(saved[0], saved[2]) - ang(b.a, b.c));
        if (Math.abs(e) < 1e-4) break;
        r += e;
      }
      [b.a, b.b, b.c, b.d, b.worldX, b.worldY] = saved;
      void dShear;
      return [x, y, r, scx, scy, b.shearX, b.shearY];
    });
  };

  // Whether an animation ends in the pose it starts with, so it is meant to repeat.
  const loops = (anim: AnimationData, dur: number) => {
    const at = (t: number) => { sk.setToSetup(); applyAnimation(sk, anim, t); sk.physicsDelta = 0; sk.updateWorld(); return sk.bones.map((b) => [b.worldX, b.worldY, Math.atan2(b.c, b.a) * DEG]); };
    const a = at(0), b = at(dur);
    return a.every((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < 1 && Math.abs(wrap(p[2] - b[i][2])) < 2);
  };

  out.animations ??= {};
  // A document with physics but no animations still sways in its setup pose; nothing to bake then.
  for (const [animName, anim] of Object.entries(doc.animations ?? {})) {
    const dur = animationDuration(anim);
    const count = Math.max(1, Math.ceil(dur * fps - 1e-6));
    const dt = 1 / fps;
    sk.resetPhysics();
    frameAt(anim, 0, 0);
    // A loop is played a few times first, so its first frame already carries the sway of the last. A one-shot
    // motion (an attack, a hit) starts from rest instead: its first frame is held until physics settles, because
    // replaying it would start the cloth mid-swing from where the motion ended.
    if (kinds.includes('physics') && dur > 0) {
      if (loops(anim, dur)) for (let s = 0; s < settle; s++) for (let f = 0; f < count; f++) frameAt(anim, (f / fps) % dur, dt);
      else for (let f = 0; f < Math.max(settle * count, 2 * fps); f++) frameAt(anim, 0, dt);
    }
    const frames: Frame[][] = [];
    const times: number[] = [];
    const slotFrames: [number[], string | null][][] = [];
    for (let f = 0; f <= count; f++) {
      const t = Math.min(dur, f / fps);
      times.push(+t.toFixed(4));
      frames.push(frameAt(anim, t, f === 0 && !kinds.includes('physics') ? 0 : dt));
      slotFrames.push(slotIdx.map((i) => [sk.slots[i].color.slice(), sk.slots[i].attachmentName]));
      if (dur === 0) break;
    }
    const a: any = out.animations[animName];
    a.bones ??= {};
    names.forEach((name, j) => {
      const setup = doc.bones.find((b) => b.name === name)!;
      const sx = setup.scaleX ?? 1, sy = setup.scaleY ?? 1;
      let prevRot = setup.rotation ?? 0;
      const rows = frames.map((fr) => {
        const [x, y, r0, scx, scy, shx, shy] = fr[j];
        let r = r0;
        while (r - prevRot > 180) r -= 360;
        while (r - prevRot < -180) r += 360;
        prevRot = r;
        return {
          rotate: [r - (setup.rotation ?? 0)],
          translate: [x - (setup.x ?? 0), y - (setup.y ?? 0)],
          scale: [sx ? scx / sx : scx, sy ? scy / sy : scy],
          shear: [shx - (setup.shearX ?? 0), shy - (setup.shearY ?? 0)],
        };
      });
      const tls: any = (a.bones[name] = { ...(a.bones[name] ?? {}) });
      const still = { rotate: [0], translate: [0, 0], scale: [1, 1], shear: [0, 0] } as const;
      for (const ch of ['rotate', 'translate', 'scale', 'shear'] as const) {
        const series = rows.map((r) => r[ch]);
        const moves = series.some((v) => v.some((x, i) => Math.abs(x - still[ch][i]) > 1e-4));
        if (!moves && !tls[ch]) continue;
        const keep = simplify(times, series, ch === 'scale' ? tol / 100 : tol);
        tls[ch] = keep.map((i) => {
          const k: Key = { time: times[i] } as any;
          const v = series[i];
          if (ch === 'rotate') (k as any).value = round(v[0]);
          else { (k as any).x = round(v[0], ch === 'scale' ? 5 : 3); (k as any).y = round(v[1], ch === 'scale' ? 5 : 3); }
          return k;
        });
      }
    });
    // Slot colour and attachment a slider set, sampled like the bones: colour as straight segments, attachments
    // as a key wherever the image changes.
    a.slots ??= {};
    slotNames.forEach((name, j) => {
      const setup = sk.slots[slotIdx[j]].data;
      const setupColor = parseHex(setup.color), setupAtt = setup.attachment ?? null;
      const cols = slotFrames.map((fr) => fr[j][0]), atts = slotFrames.map((fr) => fr[j][1]);
      const tls: any = (a.slots[name] = { ...(a.slots[name] ?? {}) });
      if (cols.some((c) => c.some((v, i) => Math.abs(v - setupColor[i]) > 1 / 512)) || tls.rgba || tls.color) {
        delete tls.color; delete tls.rgb; delete tls.alpha;
        tls.rgba = simplify(times, cols, 1 / 255).map((i) => ({ time: times[i], color: hex(cols[i]) }));
      }
      if (atts.some((x) => x !== setupAtt) || tls.attachment) {
        const keys: Key[] = [];
        atts.forEach((x, i) => { if (i === 0 || x !== atts[i - 1]) keys.push({ time: times[i], name: x } as any); });
        tls.attachment = keys;
      }
      if (!Object.keys(tls).length) delete a.slots[name];
    });
    if (!Object.keys(a.slots).length) delete a.slots;
    // The constraints' own keys go with them.
    for (const kind of kinds) if (a[kind]) {
      for (const c of baked.filter((x) => x.kind === kind)) delete a[kind][c.name];
      if (kind === 'physics') delete a.physics?.[''];
      if (!Object.keys(a[kind]).length) delete a[kind];
    }
  }

  for (const kind of kinds) {
    const gone = new Set(baked.filter((x) => x.kind === kind).map((x) => x.name));
    out[kind] = (out[kind] ?? []).filter((c: any) => !gone.has(c.name));
    if (!out[kind].length) delete out[kind];
    for (const s of out.skins ?? []) {
      if (Array.isArray(s[kind])) s[kind] = s[kind].filter((n: string) => !gone.has(n));
      if (!s[kind]?.length) delete s[kind];
    }
  }
  return { doc: out, baked, lost: [...lost] };
}

const parseHex = (h?: string) => { const s = (h ?? 'ffffffff').padEnd(8, 'f'); return [0, 2, 4, 6].map((i) => parseInt(s.slice(i, i + 2), 16) / 255); };
const hex = (c: number[]) => c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');

const DEG = 180 / Math.PI;
const wrap = (d: number) => { while (d > 180) d -= 360; while (d < -180) d += 360; return d; };
const round = (v: number, d = 3) => { const p = 10 ** d; const r = Math.round(v * p) / p; return Object.is(r, -0) ? 0 : r; };

/** Indices of the frames to keep: drops each frame that straight lines between its neighbours rebuild within `tol`. */
function simplify(times: number[], series: number[][], tol: number): number[] {
  const n = times.length;
  if (n <= 2) return [...Array(n).keys()];
  const keep = [0];
  let start = 0;
  for (let end = 2; end < n; end++) {
    // Can the run start..end be one straight segment?
    let ok = true;
    for (let i = start + 1; i < end && ok; i++) {
      const u = (times[i] - times[start]) / (times[end] - times[start] || 1);
      for (let c = 0; c < series[i].length; c++) {
        const lerp = series[start][c] + (series[end][c] - series[start][c]) * u;
        if (Math.abs(lerp - series[i][c]) > tol) { ok = false; break; }
      }
    }
    if (!ok) { keep.push(end - 1); start = end - 1; }
  }
  keep.push(n - 1);
  return keep;
}
