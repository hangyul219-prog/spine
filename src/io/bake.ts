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
  /** Frames per second to sample at. */
  fps?: number;
  /** How many times to play a looping animation first, so physics has settled when the loop starts. */
  settle?: number;
  /** Largest error, in degrees or pixels, a dropped in-between key may leave. */
  tolerance?: number;
  /** Whether the target can key shear (2.1 cannot). Without it the bake keeps to rotation, position and scale. */
  shear?: boolean;
}

export interface BakeResult { doc: SpineDoc; baked: { kind: string; name: string; bones: string[] }[] }

type Frame = [number, number, number, number, number, number, number]; // x y rot sx sy shx shy

/** Returns a copy of `doc` with the chosen constraints removed and their effect written into bone keys. */
export function bakeConstraints(doc: SpineDoc, opts: BakeOptions = {}): BakeResult {
  const fps = opts.fps ?? 30, settle = opts.settle ?? 2, tol = opts.tolerance ?? 0.05;
  const kinds = (['physics', 'transform', 'path'] as const).filter((k) => opts[k] && (doc as any)[k]?.length);
  const out: any = structuredClone(doc);
  if (!kinds.length) return { doc: out, baked: [] };

  const ikBones = new Set((doc.ik ?? []).flatMap((c) => c.bones));
  const baked: BakeResult['baked'] = [];
  const bones = new Set<string>();
  for (const kind of kinds) for (const c of (doc as any)[kind] as any[]) {
    // IK re-solves its own bones on playback, so those keep their keys and IK does the work.
    const list = (kind === 'physics' ? [c.bone] : c.bones as string[]).filter((b: string) => !ikBones.has(b));
    list.forEach((b: string) => bones.add(b));
    baked.push({ kind, name: c.name, bones: list });
  }
  const names = doc.bones.map((b) => b.name).filter((n) => bones.has(n));

  const sk = new Skeleton(doc);
  const skinWithCons = (doc.skins ?? []).find((s: any) => s.physics?.length || s.transform?.length || s.path?.length);
  if (skinWithCons) sk.skin = skinWithCons.name;
  const idx = names.map((n) => sk.bones.findIndex((b) => b.data.name === n));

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

  out.animations ??= {};
  // A document with physics but no animations still sways in its setup pose; nothing to bake then.
  for (const [animName, anim] of Object.entries(doc.animations ?? {})) {
    const dur = animationDuration(anim);
    const count = Math.max(1, Math.ceil(dur * fps - 1e-6));
    const dt = 1 / fps;
    sk.resetPhysics();
    frameAt(anim, 0, 0);
    if (kinds.includes('physics') && dur > 0) for (let s = 0; s < settle; s++) for (let f = 0; f < count; f++) frameAt(anim, (f / fps) % dur, dt);
    const frames: Frame[][] = [];
    const times: number[] = [];
    for (let f = 0; f <= count; f++) {
      const t = Math.min(dur, f / fps);
      times.push(+t.toFixed(4));
      frames.push(frameAt(anim, t, f === 0 && !kinds.includes('physics') ? 0 : dt));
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
    // The constraints' own keys go with them.
    for (const kind of kinds) if (a[kind]) {
      for (const c of baked.filter((x) => x.kind === kind)) delete a[kind][c.name];
      if (kind === 'physics') delete a.physics?.[''];
      if (!Object.keys(a[kind]).length) delete a[kind];
    }
  }

  for (const kind of kinds) {
    delete out[kind];
    for (const s of out.skins ?? []) delete s[kind];
  }
  return { doc: out, baked };
}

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
