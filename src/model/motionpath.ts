// Motion paths: where a bone's tip travels over an animation, one point per frame, so arcs can be judged and polished
// (smooth arcs read as natural motion; kinks and zig-zags show a spacing or ease problem).
import type { AnimationData } from './doc';
import { applyAnimation, type Skeleton } from '../pose/skeleton';

export interface PathPoint { t: number; x: number; y: number }

/** Frame times over [0, dur], at most `max` samples (frames are skipped evenly on very long animations). */
export function pathTimes(dur: number, fps: number, max = 600): number[] {
  const frames = Math.max(1, Math.round(dur * fps));
  const step = Math.max(1, Math.ceil(frames / max));
  const out: number[] = [];
  for (let f = 0; f <= frames; f += step) out.push(Math.min(dur, f / fps));
  if (out[out.length - 1] < dur - 1e-6) out.push(dur);
  return out;
}

/** World positions of each bone's tip (or origin for a zero-length bone) at each time, posed on a scratch skeleton. */
export function motionPaths(sk: Skeleton, anim: AnimationData, bones: string[], times: number[]): Map<string, PathPoint[]> {
  const out = new Map<string, PathPoint[]>(bones.map((b) => [b, []]));
  for (const t of times) {
    applyAnimation(sk, anim, t);
    sk.updateWorld();
    for (const name of bones) {
      const b = sk.boneByName.get(name);
      if (!b) continue;
      const len = b.data.length ?? 0;
      out.get(name)!.push({ t, x: b.worldX + b.a * len, y: b.worldY + b.c * len });
    }
  }
  return out;
}

/** How bumpy a path is: the largest turn in degrees between neighbouring steps (ignoring steps shorter than minStep). */
export function sharpestTurn(pts: PathPoint[], minStep = 0.5): { deg: number; t: number } {
  let deg = 0, t = 0;
  const steps = pts.slice(1).map((p, i) => ({ dx: p.x - pts[i].x, dy: p.y - pts[i].y, t: pts[i].t })).filter((s) => Math.hypot(s.dx, s.dy) >= minStep);
  for (let i = 1; i < steps.length; i++) {
    const a = Math.atan2(steps[i - 1].dy, steps[i - 1].dx), b = Math.atan2(steps[i].dy, steps[i].dx);
    let d = Math.abs(((b - a) * 180) / Math.PI) % 360;
    if (d > 180) d = 360 - d;
    if (d > deg) { deg = d; t = steps[i].t; }
  }
  return { deg, t };
}
