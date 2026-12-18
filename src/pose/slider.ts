// Spine 4.3 slider constraint, ported from the 4.3 runtime's Slider: it plays another animation at a time that
// comes from its own pose (keyed like a constraint) or from a bone's property, mixed onto the applied pose.

import type { SliderData } from '../model/doc';
import { Animation, MixBlend, MixDirection, buildAnimation } from './animation';
import type { Bone, Skeleton } from './skeleton';

const DEG = 180 / Math.PI;
type Prop = NonNullable<SliderData['property']>;

/** The value a 4.3 FromProperty reads from a bone (offsets 0), world unless local. */
export function boneProperty(sk: Skeleton, b: Bone, prop: Prop, local: boolean): number {
  if (local) {
    switch (prop) {
      case 'rotate': return b.arotation;
      case 'x': return b.ax;
      case 'y': return b.ay;
      case 'scaleX': return b.ascaleX;
      case 'scaleY': return b.ascaleY;
      case 'shearY': return b.ashearY;
    }
  }
  const sx = sk.scaleX, sy = sk.scaleY;
  switch (prop) {
    case 'rotate': { let v = Math.atan2(b.c / sy, b.a / sx) * DEG; if (v < 0) v += 360; return v; }
    case 'x': return b.worldX / sx;
    case 'y': return b.worldY / sy;
    case 'scaleX': return Math.hypot(b.a / sx, b.c / sy);
    case 'scaleY': return Math.hypot(b.b / sx, b.d / sy);
    case 'shearY': {
      const ix = 1 / sx, iy = 1 / sy;
      return (Math.atan2(b.d * iy, b.b * ix) - Math.atan2(b.c * iy, b.a * ix)) * DEG - 90;
    }
  }
  return 0;
}

export class SliderConstraint {
  /** Pose: set from setup, then by slider keys. */
  time = 0; mix = 1;
  active = true;
  bone: Bone | null = null;
  data: { name: string; order: number; skinRequired: boolean };
  private built: Animation | null | undefined;
  private boneList: Bone[] | undefined;

  constructor(public d: SliderData, private sk: Skeleton) {
    this.data = { name: d.name, order: Number(d.order ?? 0), skinRequired: !!d.skin };
    if (d.bone) {
      this.bone = sk.boneByName.get(d.bone) ?? null;
      if (!this.bone) throw new Error(`slider bone ${d.bone} missing`);
    }
    this.setToSetupPose();
  }

  setToSetupPose() { this.time = Number(this.d.time ?? 0); this.mix = Number(this.d.mix ?? 1); }

  /** The animation it plays, built for this skeleton the first time it is needed. */
  animation(): Animation | null {
    if (this.built === undefined) {
      const a = this.sk.doc.animations?.[this.d.animation];
      this.built = a ? buildAnimation(this.sk, this.d.animation, a) : null;
    }
    return this.built;
  }

  /** Bones the animation keys. */
  animBones(): Bone[] {
    if (!this.boneList) {
      const a = this.sk.doc.animations?.[this.d.animation];
      this.boneList = Object.keys(a?.bones ?? {}).map((n) => this.sk.boneByName.get(n)).filter((b): b is Bone => !!b);
    }
    return this.boneList;
  }

  /** The time it plays at now: from the bone when it has one. */
  currentTime(): number {
    const d = this.d, anim = this.animation();
    let time = this.time;
    if (this.bone) {
      const v = boneProperty(this.sk, this.bone, d.property ?? 'rotate', !!d.local);
      time = Number(d.to ?? 0) + (v - Number(d.from ?? 0)) * Number(d.scale ?? 1);
      const dur = anim?.duration ?? 0;
      if (d.loop && dur !== 0) time = dur + (time % dur);
      else time = Math.max(0, time);
    }
    return time;
  }

  update() {
    if (this.mix === 0) return;
    const anim = this.animation();
    if (!anim) return;
    if (this.bone && !this.bone.active) return;
    const time = this.currentTime();
    // The runtime mixes onto the applied pose; our timelines write the local pose, so swap the two around the apply.
    const bones = this.animBones();
    const saved = bones.map((b) => [b.x, b.y, b.rotation, b.scaleX, b.scaleY, b.shearX, b.shearY] as const);
    for (const b of bones) { b.x = b.ax; b.y = b.ay; b.rotation = b.arotation; b.scaleX = b.ascaleX; b.scaleY = b.ascaleY; b.shearX = b.ashearX; b.shearY = b.ashearY; }
    anim.apply(this.sk, time, time, !!this.d.loop, null, this.mix, this.d.additive ? MixBlend.add : MixBlend.replace, MixDirection.mixIn);
    bones.forEach((b, i) => {
      b.ax = b.x; b.ay = b.y; b.arotation = b.rotation; b.ascaleX = b.scaleX; b.ascaleY = b.scaleY; b.ashearX = b.shearX; b.ashearY = b.shearY;
      const s = saved[i];
      b.x = s[0]; b.y = s[1]; b.rotation = s[2]; b.scaleX = s[3]; b.scaleY = s[4]; b.shearX = s[5]; b.shearY = s[6];
    });
  }
}
