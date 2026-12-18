// Copy and paste a pose (Spine: copy the picked bones' transforms, paste at another time or onto the other side).
// A pose is kept as each bone's change from its setup pose, so it can land on another bone (the other arm)
// or another time, and pasting in setup mode makes the copied pose the new setup pose.
import type { SpineDoc } from './doc';
import { counterpart } from './mirrorpaste';

export interface PoseOffset { rotate: number; x: number; y: number; scaleX: number; scaleY: number; shearX: number; shearY: number }
export interface LocalPose { rotation: number; x: number; y: number; scaleX: number; scaleY: number; shearX: number; shearY: number }
type SetupBone = SpineDoc['bones'][number];

const setupOf = (b: SetupBone): LocalPose => ({ rotation: b.rotation ?? 0, x: b.x ?? 0, y: b.y ?? 0, scaleX: b.scaleX ?? 1, scaleY: b.scaleY ?? 1, shearX: b.shearX ?? 0, shearY: b.shearY ?? 0 });
const ratio = (a: number, b: number) => (b ? a / b : a);

/** A bone's pose as its change from setup. */
export function offsetOf(setup: SetupBone, now: LocalPose): PoseOffset {
  const s = setupOf(setup);
  return { rotate: now.rotation - s.rotation, x: now.x - s.x, y: now.y - s.y, scaleX: ratio(now.scaleX, s.scaleX), scaleY: ratio(now.scaleY, s.scaleY), shearX: now.shearX - s.shearX, shearY: now.shearY - s.shearY };
}

/** The local pose a bone gets from an offset. */
export function poseFrom(setup: SetupBone, o: PoseOffset): LocalPose {
  const s = setupOf(setup);
  return { rotation: s.rotation + o.rotate, x: s.x + o.x, y: s.y + o.y, scaleX: s.scaleX * o.scaleX, scaleY: s.scaleY * o.scaleY, shearX: s.shearX + o.shearX, shearY: s.shearY + o.shearY };
}

export const isRest = (o: PoseOffset) => {
  const z = (v: number) => Math.abs(v) < 1e-4;
  return z(o.rotate) && z(o.x) && z(o.y) && z(o.scaleX - 1) && z(o.scaleY - 1) && z(o.shearX) && z(o.shearY);
};

/** Where each copied bone's pose goes. On the other side, each bone goes to its partner (bones without one keep
 * theirs); on a front-view rig the pose is mirrored, so turns and sideways moves go the other way. */
export function placePose(doc: SpineDoc, clip: Record<string, PoseOffset>, otherSide: boolean, front: boolean): { bone: string; offset: PoseOffset }[] {
  const names = new Set(doc.bones.map((b) => b.name));
  const out = new Map<string, PoseOffset>();
  for (const [name, o] of Object.entries(clip)) {
    if (!otherSide) { if (names.has(name)) out.set(name, { ...o }); continue; }
    const to = counterpart(name, names) ?? name;
    if (!names.has(to)) continue;
    out.set(to, front ? { ...o, rotate: -o.rotate, x: -o.x, shearX: -o.shearX, shearY: -o.shearY } : { ...o });
  }
  return [...out].map(([bone, offset]) => ({ bone, offset }));
}
