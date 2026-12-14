// Animations as the Spine 4.2 runtime builds and applies them: timelines with alpha, MixBlend and MixDirection,
// so that AnimationState (state.ts) can mix and layer them. Ported from spine-ts (Animation.ts and the
// animation reader of SkeletonJson.ts) to work on our Skeleton. Frame data is single precision, as there.
//
// One difference in storage, not in result: our slots keep mesh deform as offsets from the setup vertices,
// where the runtime keeps absolute vertices for unweighted meshes. Every blend below is written for offsets.

import { seqIndexAt } from '../model/sequence';
import { parseColor, isMesh, type AnimationData, type Inherit, type Key } from '../model/doc';
import { deformLength, pathDeformLength, shapeDeformLength, type Bone, type Skeleton, type Slot } from './skeleton';

export const MixBlend = { setup: 0, first: 1, replace: 2, add: 3 } as const;
export type MixBlend = (typeof MixBlend)[keyof typeof MixBlend];
export const MixDirection = { mixIn: 0, mixOut: 1 } as const;
export type MixDirection = (typeof MixDirection)[keyof typeof MixDirection];

export interface SpineEvent {
  time: number; name: string;
  intValue: number; floatValue: number; stringValue: string; volume: number; balance: number;
}

const P = {
  rotate: 0, x: 1, y: 2, scaleX: 3, scaleY: 4, shearX: 5, shearY: 6, inherit: 7, rgb: 8, alpha: 9, rgb2: 10,
  attachment: 11, deform: 12, event: 13, drawOrder: 14, ik: 15, transform: 16, pathPosition: 17, pathSpacing: 18, pathMix: 19,
  physicsInertia: 20, physicsStrength: 21, physicsDamping: 22, physicsMass: 23, physicsWind: 24, physicsGravity: 25, physicsMix: 26,
  physicsReset: 27, sequence: 28, sliderTime: 29, sliderMix: 30,
};
const BEZIER_SIZE = 18;
const LINEAR = 0, STEPPED = 1, BEZIER = 2;
const INHERITS: Inherit[] = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'];
const signum = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const get = <T>(m: any, k: string, d: T): T => (m[k] !== undefined ? m[k] : d);

// ------------------------------------------------------------------ setup values of our data (which omits defaults)

const bx = (b: Bone) => b.data.x ?? 0, by = (b: Bone) => b.data.y ?? 0, brot = (b: Bone) => b.data.rotation ?? 0;
const bsx = (b: Bone) => b.data.scaleX ?? 1, bsy = (b: Bone) => b.data.scaleY ?? 1;
const bshx = (b: Bone) => b.data.shearX ?? 0, bshy = (b: Bone) => b.data.shearY ?? 0;
const binh = (b: Bone): Inherit => b.data.inherit ?? 'normal';
const colorCache = new Map<string, number[]>();
const hexColor = (hex: string | undefined) => {
  const k = hex ?? '';
  let c = colorCache.get(k);
  if (!c) { c = parseColor(hex); colorCache.set(k, c); }
  return c;
};
const setupLight = (s: Slot) => hexColor(s.data.color);
const setupDark = (s: Slot) => hexColor(s.data.dark ?? '000000');

// ------------------------------------------------------------------ timelines

export abstract class Timeline {
  frames: Float32Array;
  constructor(frameCount: number, public propertyIds: string[]) { this.frames = new Float32Array(frameCount * this.entries()); }
  entries() { return 1; }
  frameCount() { return this.frames.length / this.entries(); }
  duration() { return this.frames[this.frames.length - this.entries()]; }
  abstract apply(sk: Skeleton, lastTime: number, time: number, events: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection): void;
  static search1(frames: Float32Array, time: number) {
    const n = frames.length;
    for (let i = 1; i < n; i++) if (frames[i] > time) return i - 1;
    return n - 1;
  }
  static search(frames: Float32Array, time: number, step: number) {
    const n = frames.length;
    for (let i = step; i < n; i += step) if (frames[i] > time) return i - step;
    return n - step;
  }
}

export abstract class CurveTimeline extends Timeline {
  curves: Float32Array;
  constructor(frameCount: number, bezierCount: number, ids: string[]) {
    super(frameCount, ids);
    this.curves = new Float32Array(frameCount + bezierCount * BEZIER_SIZE);
    this.curves[frameCount - 1] = STEPPED;
  }
  setStepped(frame: number) { this.curves[frame] = STEPPED; }
  shrink(bezierCount: number) {
    const size = this.frameCount() + bezierCount * BEZIER_SIZE;
    if (this.curves.length > size) this.curves = this.curves.slice(0, size);
  }
  setBezier(bezier: number, frame: number, value: number, time1: number, value1: number, cx1: number, cy1: number, cx2: number, cy2: number, time2: number, value2: number) {
    const curves = this.curves;
    let i = this.frameCount() + bezier * BEZIER_SIZE;
    if (value === 0) curves[frame] = BEZIER + i;
    const tmpx = (time1 - cx1 * 2 + cx2) * 0.03, tmpy = (value1 - cy1 * 2 + cy2) * 0.03;
    const dddx = ((cx1 - cx2) * 3 - time1 + time2) * 0.006, dddy = ((cy1 - cy2) * 3 - value1 + value2) * 0.006;
    let ddx = tmpx * 2 + dddx, ddy = tmpy * 2 + dddy;
    let dx = (cx1 - time1) * 0.3 + tmpx + dddx * 0.16666667, dy = (cy1 - value1) * 0.3 + tmpy + dddy * 0.16666667;
    let x = time1 + dx, y = value1 + dy;
    for (const n = i + BEZIER_SIZE; i < n; i += 2) {
      curves[i] = x; curves[i + 1] = y;
      dx += ddx; dy += ddy; ddx += dddx; ddy += dddy; x += dx; y += dy;
    }
  }
  bezierValue(time: number, frameIndex: number, valueOffset: number, i: number) {
    const curves = this.curves;
    if (curves[i] > time) {
      const x = this.frames[frameIndex], y = this.frames[frameIndex + valueOffset];
      return y + ((time - x) / (curves[i] - x)) * (curves[i + 1] - y);
    }
    const n = i + BEZIER_SIZE;
    for (i += 2; i < n; i += 2) {
      if (curves[i] >= time) {
        const x = curves[i - 2], y = curves[i - 1];
        return y + ((time - x) / (curves[i] - x)) * (curves[i + 1] - y);
      }
    }
    frameIndex += this.entries();
    const x = curves[n - 2], y = curves[n - 1];
    return y + ((time - x) / (this.frames[frameIndex] - x)) * (this.frames[frameIndex + valueOffset] - y);
  }
  /** Values of every channel at `time` (between frames i and i+1), interpolated as the curve type says. */
  protected values(time: number, out: number[]): number {
    const e = this.entries(), frames = this.frames;
    const i = Timeline.search(frames, time, e);
    const curveType = this.curves[i / e];
    if (curveType === LINEAR) {
      const before = frames[i], t = (time - before) / (frames[i + e] - before);
      for (let c = 1; c < e; c++) { const v = frames[i + c]; out[c - 1] = v + (frames[i + e + c] - v) * t; }
    } else if (curveType === STEPPED) {
      for (let c = 1; c < e; c++) out[c - 1] = frames[i + c];
    } else {
      for (let c = 1; c < e; c++) out[c - 1] = this.bezierValue(time, i, c, curveType + BEZIER_SIZE * (c - 1) - BEZIER);
    }
    return i;
  }
}

export abstract class CurveTimeline1 extends CurveTimeline {
  constructor(frameCount: number, bezierCount: number, id: string) { super(frameCount, bezierCount, [id]); }
  entries() { return 2; }
  setFrame(frame: number, time: number, value: number) { frame <<= 1; this.frames[frame] = time; this.frames[frame + 1] = value; }
  curveValue(time: number) {
    const frames = this.frames;
    let i = frames.length - 2;
    for (let ii = 2; ii <= i; ii += 2) if (frames[ii] > time) { i = ii - 2; break; }
    const curveType = this.curves[i >> 1];
    if (curveType === LINEAR) {
      const before = frames[i], value = frames[i + 1];
      return value + ((time - before) / (frames[i + 2] - before)) * (frames[i + 3] - value);
    }
    if (curveType === STEPPED) return frames[i + 1];
    return this.bezierValue(time, i, 1, curveType - BEZIER);
  }
  relativeValue(time: number, alpha: number, blend: MixBlend, current: number, setup: number) {
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) return setup;
      if (blend === MixBlend.first) return current + (setup - current) * alpha;
      return current;
    }
    let value = this.curveValue(time);
    if (blend === MixBlend.setup) return setup + value * alpha;
    if (blend === MixBlend.first || blend === MixBlend.replace) value += setup - current;
    return current + value * alpha;
  }
  absoluteValue(time: number, alpha: number, blend: MixBlend, current: number, setup: number, value?: number) {
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) return setup;
      if (blend === MixBlend.first) return current + (setup - current) * alpha;
      return current;
    }
    if (value === undefined) value = this.curveValue(time);
    if (blend === MixBlend.setup) return setup + (value - setup) * alpha;
    return current + (value - current) * alpha;
  }
  scaleValue(time: number, alpha: number, blend: MixBlend, direction: MixDirection, current: number, setup: number) {
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) return setup;
      if (blend === MixBlend.first) return current + (setup - current) * alpha;
      return current;
    }
    const value = this.curveValue(time) * setup;
    if (alpha === 1) return blend === MixBlend.add ? current + value - setup : value;
    if (direction === MixDirection.mixOut) {
      if (blend === MixBlend.setup) return setup + (Math.abs(value) * signum(setup) - setup) * alpha;
      if (blend === MixBlend.first || blend === MixBlend.replace) return current + (Math.abs(value) * signum(current) - current) * alpha;
    } else {
      if (blend === MixBlend.setup) { const s = Math.abs(setup) * signum(value); return s + (value - s) * alpha; }
      if (blend === MixBlend.first || blend === MixBlend.replace) { const s = Math.abs(current) * signum(value); return s + (value - s) * alpha; }
    }
    return current + (value - setup) * alpha;
  }
}

export abstract class CurveTimeline2 extends CurveTimeline {
  constructor(frameCount: number, bezierCount: number, id1: string, id2: string) { super(frameCount, bezierCount, [id1, id2]); }
  entries() { return 3; }
  setFrame(frame: number, time: number, v1: number, v2: number) { frame *= 3; this.frames[frame] = time; this.frames[frame + 1] = v1; this.frames[frame + 2] = v2; }
}

const tmp: number[] = [0, 0, 0, 0, 0, 0, 0];

export class RotateTimeline extends CurveTimeline1 {
  constructor(n: number, b: number, public boneIndex: number) { super(n, b, P.rotate + '|' + boneIndex); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend, _d?: MixDirection) {
    const bone = sk.bones[this.boneIndex];
    if (bone.active) bone.rotation = this.relativeValue(time, alpha, blend, bone.rotation, brot(bone));
  }
}

abstract class Bone2Timeline extends CurveTimeline2 {
  constructor(n: number, b: number, public boneIndex: number, ids: [number, number]) { super(n, b, ids[0] + '|' + boneIndex, ids[1] + '|' + boneIndex); }
}

export class TranslateTimeline extends Bone2Timeline {
  constructor(n: number, b: number, boneIndex: number) { super(n, b, boneIndex, [P.x, P.y]); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const bone = sk.bones[this.boneIndex];
    if (!bone.active) return;
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) { bone.x = bx(bone); bone.y = by(bone); }
      else if (blend === MixBlend.first) { bone.x += (bx(bone) - bone.x) * alpha; bone.y += (by(bone) - bone.y) * alpha; }
      return;
    }
    this.values(time, tmp);
    const x = tmp[0], y = tmp[1];
    switch (blend) {
      case MixBlend.setup: bone.x = bx(bone) + x * alpha; bone.y = by(bone) + y * alpha; break;
      case MixBlend.first: case MixBlend.replace: bone.x += (bx(bone) + x - bone.x) * alpha; bone.y += (by(bone) + y - bone.y) * alpha; break;
      case MixBlend.add: bone.x += x * alpha; bone.y += y * alpha;
    }
  }
}

class Bone1Timeline extends CurveTimeline1 {
  constructor(n: number, b: number, public boneIndex: number, prop: number, private kind: 'x' | 'y' | 'scaleX' | 'scaleY' | 'shearX' | 'shearY') { super(n, b, prop + '|' + boneIndex); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    const bone = sk.bones[this.boneIndex];
    if (!bone.active) return;
    switch (this.kind) {
      case 'x': bone.x = this.relativeValue(time, alpha, blend, bone.x, bx(bone)); break;
      case 'y': bone.y = this.relativeValue(time, alpha, blend, bone.y, by(bone)); break;
      case 'shearX': bone.shearX = this.relativeValue(time, alpha, blend, bone.shearX, bshx(bone)); break;
      case 'shearY': bone.shearY = this.relativeValue(time, alpha, blend, bone.shearY, bshy(bone)); break;
      case 'scaleX': bone.scaleX = this.scaleValue(time, alpha, blend, direction, bone.scaleX, bsx(bone)); break;
      case 'scaleY': bone.scaleY = this.scaleValue(time, alpha, blend, direction, bone.scaleY, bsy(bone)); break;
    }
  }
}

export class ScaleTimeline extends Bone2Timeline {
  constructor(n: number, b: number, boneIndex: number) { super(n, b, boneIndex, [P.scaleX, P.scaleY]); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    const bone = sk.bones[this.boneIndex];
    if (!bone.active) return;
    const sx = bsx(bone), sy = bsy(bone);
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) { bone.scaleX = sx; bone.scaleY = sy; }
      else if (blend === MixBlend.first) { bone.scaleX += (sx - bone.scaleX) * alpha; bone.scaleY += (sy - bone.scaleY) * alpha; }
      return;
    }
    this.values(time, tmp);
    const x = tmp[0] * sx, y = tmp[1] * sy;
    if (alpha === 1) {
      if (blend === MixBlend.add) { bone.scaleX += x - sx; bone.scaleY += y - sy; }
      else { bone.scaleX = x; bone.scaleY = y; }
      return;
    }
    let ox = 0, oy = 0;
    if (direction === MixDirection.mixOut) {
      switch (blend) {
        case MixBlend.setup:
          ox = sx; oy = sy;
          bone.scaleX = ox + (Math.abs(x) * signum(ox) - ox) * alpha; bone.scaleY = oy + (Math.abs(y) * signum(oy) - oy) * alpha; break;
        case MixBlend.first: case MixBlend.replace:
          ox = bone.scaleX; oy = bone.scaleY;
          bone.scaleX = ox + (Math.abs(x) * signum(ox) - ox) * alpha; bone.scaleY = oy + (Math.abs(y) * signum(oy) - oy) * alpha; break;
        case MixBlend.add:
          bone.scaleX += (x - sx) * alpha; bone.scaleY += (y - sy) * alpha;
      }
    } else {
      switch (blend) {
        case MixBlend.setup:
          ox = Math.abs(sx) * signum(x); oy = Math.abs(sy) * signum(y);
          bone.scaleX = ox + (x - ox) * alpha; bone.scaleY = oy + (y - oy) * alpha; break;
        case MixBlend.first: case MixBlend.replace:
          ox = Math.abs(bone.scaleX) * signum(x); oy = Math.abs(bone.scaleY) * signum(y);
          bone.scaleX = ox + (x - ox) * alpha; bone.scaleY = oy + (y - oy) * alpha; break;
        case MixBlend.add:
          bone.scaleX += (x - sx) * alpha; bone.scaleY += (y - sy) * alpha;
      }
    }
  }
}

export class ShearTimeline extends Bone2Timeline {
  constructor(n: number, b: number, boneIndex: number) { super(n, b, boneIndex, [P.shearX, P.shearY]); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const bone = sk.bones[this.boneIndex];
    if (!bone.active) return;
    const sx = bshx(bone), sy = bshy(bone);
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) { bone.shearX = sx; bone.shearY = sy; }
      else if (blend === MixBlend.first) { bone.shearX += (sx - bone.shearX) * alpha; bone.shearY += (sy - bone.shearY) * alpha; }
      return;
    }
    this.values(time, tmp);
    const x = tmp[0], y = tmp[1];
    switch (blend) {
      case MixBlend.setup: bone.shearX = sx + x * alpha; bone.shearY = sy + y * alpha; break;
      case MixBlend.first: case MixBlend.replace: bone.shearX += (sx + x - bone.shearX) * alpha; bone.shearY += (sy + y - bone.shearY) * alpha; break;
      case MixBlend.add: bone.shearX += x * alpha; bone.shearY += y * alpha;
    }
  }
}

export class InheritTimeline extends Timeline {
  constructor(n: number, public boneIndex: number) { super(n, [P.inherit + '|' + boneIndex]); }
  entries() { return 2; }
  setFrame(frame: number, time: number, inherit: Inherit) { frame *= 2; this.frames[frame] = time; this.frames[frame + 1] = Math.max(0, INHERITS.indexOf(inherit)); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, _a: number, blend: MixBlend, direction: MixDirection) {
    const bone = sk.bones[this.boneIndex];
    if (!bone.active) return;
    if (direction === MixDirection.mixOut) { if (blend === MixBlend.setup) bone.inherit = binh(bone); return; }
    if (time < this.frames[0]) { if (blend === MixBlend.setup || blend === MixBlend.first) bone.inherit = binh(bone); return; }
    bone.inherit = INHERITS[this.frames[Timeline.search(this.frames, time, 2) + 1]];
  }
}

/** Slot colour: rgba, rgb, rgba2 and rgb2 share one body; `light` channels then `dark` channels. */
export class ColorTimeline extends CurveTimeline {
  constructor(n: number, b: number, public slotIndex: number, public alphaToo: boolean, public twoColor: boolean) {
    super(n, b, [P.rgb + '|' + slotIndex, ...(alphaToo ? [P.alpha + '|' + slotIndex] : []), ...(twoColor ? [P.rgb2 + '|' + slotIndex] : [])]);
    this.frames = new Float32Array(n * this.entries()); // the base sized it before these fields were set
  }
  entries() { return 1 + (this.alphaToo ? 4 : 3) + (this.twoColor ? 3 : 0); }
  setFrame(frame: number, time: number, values: number[]) {
    const e = this.entries();
    frame *= e; this.frames[frame] = time;
    for (let i = 0; i < values.length; i++) this.frames[frame + 1 + i] = values[i];
  }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const slot = sk.slots[this.slotIndex];
    if (!slot.bone.active) return;
    const light = slot.color, nl = this.alphaToo ? 4 : 3;
    const dark = this.twoColor ? (slot.darkColor ??= [...setupDark(slot)]) : null;
    if (time < this.frames[0]) {
      const sl = setupLight(slot), sd = setupDark(slot);
      if (blend === MixBlend.setup) {
        for (let c = 0; c < nl; c++) light[c] = sl[c];
        if (dark) for (let c = 0; c < 3; c++) dark[c] = sd[c];
      } else if (blend === MixBlend.first) {
        for (let c = 0; c < nl; c++) light[c] += (sl[c] - light[c]) * alpha;
        if (dark) for (let c = 0; c < 3; c++) dark[c] += (sd[c] - dark[c]) * alpha;
      }
      return;
    }
    const v = tmp;
    this.values(time, v);
    if (alpha === 1) {
      for (let c = 0; c < nl; c++) light[c] = v[c];
      if (dark) for (let c = 0; c < 3; c++) dark[c] = v[nl + c];
      return;
    }
    if (blend === MixBlend.setup) {
      const sl = setupLight(slot), sd = setupDark(slot);
      for (let c = 0; c < nl; c++) light[c] = sl[c];
      if (dark) for (let c = 0; c < 3; c++) dark[c] = sd[c];
    }
    for (let c = 0; c < nl; c++) light[c] += (v[c] - light[c]) * alpha;
    if (dark) for (let c = 0; c < 3; c++) dark[c] += (v[nl + c] - dark[c]) * alpha;
  }
}

export class AlphaTimeline extends CurveTimeline1 {
  constructor(n: number, b: number, public slotIndex: number) { super(n, b, P.alpha + '|' + slotIndex); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const slot = sk.slots[this.slotIndex];
    if (!slot.bone.active) return;
    const color = slot.color;
    if (time < this.frames[0]) {
      const a = setupLight(slot)[3];
      if (blend === MixBlend.setup) color[3] = a;
      else if (blend === MixBlend.first) color[3] += (a - color[3]) * alpha;
      return;
    }
    const a = this.curveValue(time);
    if (alpha === 1) color[3] = a;
    else {
      if (blend === MixBlend.setup) color[3] = setupLight(slot)[3];
      color[3] += (a - color[3]) * alpha;
    }
  }
}

/** Sets a slot's attachment as the runtime's Slot.setAttachment does: deform is kept only across meshes that share deform keys. */
export function setSlotAttachment(sk: Skeleton, slot: Slot, name: string | null) {
  if (slot.attachmentName === name) return;
  const before = deformOwner(sk, slot);
  slot.attachmentName = name;
  const after = deformOwner(sk, slot);
  if (!before || before !== after) slot.deform = null;
  slot.sequenceIndex = -1;
}

/** Which deform keys drive the slot's current attachment, as "skin/key", or null for an attachment without vertices. */
export function deformOwner(sk: Skeleton, slot: Slot): string | null {
  const name = slot.attachmentName;
  if (!name) return null;
  const doc = sk.doc, sn = slot.data.name;
  const own = sk.skin && doc.skins?.find((k) => k.name === sk.skin)?.attachments?.[sn]?.[name] ? sk.skin : 'default';
  const raw: any = doc.skins?.find((k) => k.name === own)?.attachments?.[sn]?.[name];
  if (!raw) return null;
  if (raw.type === 'linkedmesh') {
    if (raw.timelines === false) return own + '/' + name;
    return ((raw.skin as string | undefined) ?? 'default') + '/' + raw.parent;
  }
  if (!isMesh(raw) && raw.type !== 'path' && raw.type !== 'boundingbox' && raw.type !== 'clipping') return null;
  return own + '/' + name;
}

/** Which sequence keys drive the slot's current attachment, as "skin/key" (a linked mesh that inherits timelines uses its parent's). */
export function seqOwner(sk: Skeleton, slot: Slot): string | null {
  const name = slot.attachmentName;
  if (!name) return null;
  const doc = sk.doc, sn = slot.data.name;
  const own = sk.skin && doc.skins?.find((k) => k.name === sk.skin)?.attachments?.[sn]?.[name] ? sk.skin : 'default';
  const raw: any = doc.skins?.find((k) => k.name === own)?.attachments?.[sn]?.[name];
  if (!raw) return null;
  if (raw.type === 'linkedmesh' && raw.timelines !== false) return ((raw.skin as string | undefined) ?? 'default') + '/' + raw.parent;
  return own + '/' + name;
}

/** SequenceTimeline: sets the slot's flip-book frame (mode, start index, delay per frame). */
export class SequenceTimeline extends Timeline {
  constructor(public keys: Key[], public slotIndex: number, public owner: string, public count: number) {
    super(keys.length, [P.sequence + '|' + slotIndex + '|' + owner]);
    keys.forEach((k, i) => { this.frames[i] = get(k, 'time', 0); });
  }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, _a: number, blend: MixBlend, direction: MixDirection) {
    const slot = sk.slots[this.slotIndex];
    if (!slot.bone.active || seqOwner(sk, slot) !== this.owner) return;
    if (direction === MixDirection.mixOut) { if (blend === MixBlend.setup) slot.sequenceIndex = -1; return; }
    if (time < this.frames[0]) { if (blend === MixBlend.setup || blend === MixBlend.first) slot.sequenceIndex = -1; return; }
    slot.sequenceIndex = seqIndexAt(this.keys, time, this.count);
  }
}

export class AttachmentTimeline extends Timeline {
  names: (string | null)[];
  constructor(n: number, public slotIndex: number) { super(n, [P.attachment + '|' + slotIndex]); this.names = new Array(n); }
  setFrame(frame: number, time: number, name: string | null) { this.frames[frame] = time; this.names[frame] = name; }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, _a: number, blend: MixBlend, direction: MixDirection) {
    const slot = sk.slots[this.slotIndex];
    if (!slot.bone.active) return;
    if (direction === MixDirection.mixOut) { if (blend === MixBlend.setup) setSlotAttachment(sk, slot, slot.data.attachment ?? null); return; }
    if (time < this.frames[0]) { if (blend === MixBlend.setup || blend === MixBlend.first) setSlotAttachment(sk, slot, slot.data.attachment ?? null); return; }
    setSlotAttachment(sk, slot, this.names[Timeline.search1(this.frames, time)]);
  }
}

export class DeformTimeline extends CurveTimeline {
  vertices: Float32Array[];
  constructor(n: number, b: number, public slotIndex: number, public owner: string, public vertexCount: number) {
    super(n, b, [P.deform + '|' + slotIndex + '|' + owner]);
    this.vertices = new Array(n);
  }
  frameCount() { return this.frames.length; }
  setFrame(frame: number, time: number, v: Float32Array) { this.frames[frame] = time; this.vertices[frame] = v; }
  setBezier(bezier: number, frame: number, value: number, time1: number, _v1: number, cx1: number, cy1: number, cx2: number, cy2: number, time2: number) {
    const curves = this.curves;
    let i = this.frameCount() + bezier * BEZIER_SIZE;
    if (value === 0) curves[frame] = BEZIER + i;
    const tmpx = (time1 - cx1 * 2 + cx2) * 0.03, tmpy = cy2 * 0.03 - cy1 * 0.06;
    const dddx = ((cx1 - cx2) * 3 - time1 + time2) * 0.006, dddy = (cy1 - cy2 + 0.33333333) * 0.018;
    let ddx = tmpx * 2 + dddx, ddy = tmpy * 2 + dddy;
    let dx = (cx1 - time1) * 0.3 + tmpx + dddx * 0.16666667, dy = cy1 * 0.3 + tmpy + dddy * 0.16666667;
    let x = time1 + dx, y = dy;
    for (const n = i + BEZIER_SIZE; i < n; i += 2) {
      curves[i] = x; curves[i + 1] = y;
      dx += ddx; dy += ddy; ddx += dddx; ddy += dddy; x += dx; y += dy;
    }
  }
  curvePercent(time: number, frame: number) {
    const curves = this.curves;
    let i = curves[frame];
    if (i === LINEAR) { const x = this.frames[frame]; return (time - x) / (this.frames[frame + 1] - x); }
    if (i === STEPPED) return 0;
    i -= BEZIER;
    if (curves[i] > time) { const x = this.frames[frame]; return (curves[i + 1] * (time - x)) / (curves[i] - x); }
    const n = i + BEZIER_SIZE;
    for (i += 2; i < n; i += 2) {
      if (curves[i] >= time) { const x = curves[i - 2], y = curves[i - 1]; return y + ((time - x) / (curves[i] - x)) * (curves[i + 1] - y); }
    }
    const x = curves[n - 2], y = curves[n - 1];
    return y + ((1 - y) * (time - x)) / (this.frames[frame + 1] - x);
  }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const slot = sk.slots[this.slotIndex];
    if (!slot.bone.active || deformOwner(sk, slot) !== this.owner) return;
    const count = this.vertexCount;
    let deform = slot.deform;
    if (!deform || deform.length === 0) blend = MixBlend.setup;
    const frames = this.frames, vertices = this.vertices;
    if (time < frames[0]) {
      if (blend === MixBlend.setup) { slot.deform = null; return; }
      if (blend === MixBlend.first) {
        if (alpha === 1 || !deform) { slot.deform = null; return; }
        for (let i = 0; i < count; i++) deform[i] *= 1 - alpha;
      }
      return;
    }
    if (!deform || deform.length !== count) {
      const old = deform;
      deform = slot.deform = new Array(count).fill(0);
      if (old) for (let i = 0; i < Math.min(count, old.length); i++) deform[i] = old[i];
    }
    if (time >= frames[frames.length - 1]) {
      const last = vertices[frames.length - 1];
      if (alpha === 1) {
        if (blend === MixBlend.add) for (let i = 0; i < count; i++) deform[i] += last[i];
        else for (let i = 0; i < count; i++) deform[i] = last[i];
      } else if (blend === MixBlend.setup) for (let i = 0; i < count; i++) deform[i] = last[i] * alpha;
      else if (blend === MixBlend.add) for (let i = 0; i < count; i++) deform[i] += last[i] * alpha;
      else for (let i = 0; i < count; i++) deform[i] += (last[i] - deform[i]) * alpha;
      return;
    }
    const frame = Timeline.search1(frames, time), percent = this.curvePercent(time, frame);
    const prev = vertices[frame], next = vertices[frame + 1];
    const at = (i: number) => prev[i] + (next[i] - prev[i]) * percent;
    if (alpha === 1) {
      if (blend === MixBlend.add) for (let i = 0; i < count; i++) deform[i] += at(i);
      else for (let i = 0; i < count; i++) deform[i] = at(i);
    } else if (blend === MixBlend.setup) for (let i = 0; i < count; i++) deform[i] = at(i) * alpha;
    else if (blend === MixBlend.add) for (let i = 0; i < count; i++) deform[i] += at(i) * alpha;
    else for (let i = 0; i < count; i++) deform[i] += (at(i) - deform[i]) * alpha;
  }
}

export class EventTimeline extends Timeline {
  events: SpineEvent[];
  constructor(n: number) { super(n, ['' + P.event]); this.events = new Array(n); }
  setFrame(frame: number, e: SpineEvent) { this.frames[frame] = e.time; this.events[frame] = e; }
  apply(sk: Skeleton, lastTime: number, time: number, fired: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    if (!fired) return;
    const frames = this.frames, n = frames.length;
    if (lastTime > time) { this.apply(sk, lastTime, Number.MAX_VALUE, fired, alpha, blend, direction); lastTime = -1; }
    else if (lastTime >= frames[n - 1]) return;
    if (time < frames[0]) return;
    let i = 0;
    if (lastTime >= frames[0]) {
      i = Timeline.search1(frames, lastTime) + 1;
      const frameTime = frames[i];
      while (i > 0) { if (frames[i - 1] !== frameTime) break; i--; }
    }
    for (; i < n && time >= frames[i]; i++) fired.push(this.events[i]);
  }
}

export class DrawOrderTimeline extends Timeline {
  orders: (number[] | null)[];
  constructor(n: number) { super(n, ['' + P.drawOrder]); this.orders = new Array(n); }
  setFrame(frame: number, time: number, order: number[] | null) { this.frames[frame] = time; this.orders[frame] = order; }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, _a: number, blend: MixBlend, direction: MixDirection) {
    const setup = () => { sk.drawOrder = sk.slots.slice(); };
    if (direction === MixDirection.mixOut) { if (blend === MixBlend.setup) setup(); return; }
    if (time < this.frames[0]) { if (blend === MixBlend.setup || blend === MixBlend.first) setup(); return; }
    const order = this.orders[Timeline.search1(this.frames, time)];
    if (!order) setup();
    else sk.drawOrder = order.map((i) => sk.slots[i]);
  }
}

export class IkTimeline extends CurveTimeline {
  constructor(n: number, b: number, public index: number) { super(n, b, [P.ik + '|' + index]); }
  entries() { return 6; }
  setFrame(frame: number, time: number, mix: number, softness: number, bend: number, compress: boolean, stretch: boolean) {
    frame *= 6; const f = this.frames;
    f[frame] = time; f[frame + 1] = mix; f[frame + 2] = softness; f[frame + 3] = bend; f[frame + 4] = compress ? 1 : 0; f[frame + 5] = stretch ? 1 : 0;
  }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    const c = sk.ik[this.index];
    if (!c.active) return;
    const d = c.data, frames = this.frames;
    if (time < frames[0]) {
      if (blend === MixBlend.setup) { c.mix = d.mix; c.softness = d.softness; }
      else if (blend === MixBlend.first) { c.mix += (d.mix - c.mix) * alpha; c.softness += (d.softness - c.softness) * alpha; }
      else return;
      c.bendDirection = d.bendDirection; c.compress = d.compress; c.stretch = d.stretch;
      return;
    }
    const i = this.values(time, tmp), mix = tmp[0], softness = tmp[1];
    const keyed = () => { c.bendDirection = frames[i + 3]; c.compress = frames[i + 4] !== 0; c.stretch = frames[i + 5] !== 0; };
    if (blend === MixBlend.setup) {
      c.mix = d.mix + (mix - d.mix) * alpha;
      c.softness = d.softness + (softness - d.softness) * alpha;
      if (direction === MixDirection.mixOut) { c.bendDirection = d.bendDirection; c.compress = d.compress; c.stretch = d.stretch; } else keyed();
    } else {
      c.mix += (mix - c.mix) * alpha;
      c.softness += (softness - c.softness) * alpha;
      if (direction === MixDirection.mixIn) keyed();
    }
  }
}

const TF = ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY'] as const;
export class TransformTimeline extends CurveTimeline {
  constructor(n: number, b: number, public index: number) { super(n, b, [P.transform + '|' + index]); }
  entries() { return 7; }
  setFrame(frame: number, time: number, v: number[]) { frame *= 7; this.frames[frame] = time; for (let i = 0; i < 6; i++) this.frames[frame + 1 + i] = v[i]; }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const c: any = sk.transform[this.index];
    if (!c.active) return;
    const d = c.data;
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) for (const k of TF) c[k] = d[k];
      else if (blend === MixBlend.first) for (const k of TF) c[k] += (d[k] - c[k]) * alpha;
      return;
    }
    this.values(time, tmp);
    if (blend === MixBlend.setup) TF.forEach((k, j) => { c[k] = d[k] + (tmp[j] - d[k]) * alpha; });
    else TF.forEach((k, j) => { c[k] += (tmp[j] - c[k]) * alpha; });
  }
}

export class PathValueTimeline extends CurveTimeline1 {
  constructor(n: number, b: number, public index: number, private kind: 'position' | 'spacing') { super(n, b, (kind === 'position' ? P.pathPosition : P.pathSpacing) + '|' + index); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const c: any = sk.path[this.index];
    if (c.active) c[this.kind] = this.absoluteValue(time, alpha, blend, c[this.kind], c.data[this.kind]);
  }
}

const PM = ['mixRotate', 'mixX', 'mixY'] as const;
export class PathMixTimeline extends CurveTimeline {
  constructor(n: number, b: number, public index: number) { super(n, b, [P.pathMix + '|' + index]); }
  entries() { return 4; }
  setFrame(frame: number, time: number, v: number[]) { frame <<= 2; this.frames[frame] = time; for (let i = 0; i < 3; i++) this.frames[frame + 1 + i] = v[i]; }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const c: any = sk.path[this.index];
    if (!c.active) return;
    const d = c.data;
    if (time < this.frames[0]) {
      if (blend === MixBlend.setup) for (const k of PM) c[k] = d[k];
      else if (blend === MixBlend.first) for (const k of PM) c[k] += (d[k] - c[k]) * alpha;
      return;
    }
    this.values(time, tmp);
    if (blend === MixBlend.setup) PM.forEach((k, j) => { c[k] = d[k] + (tmp[j] - d[k]) * alpha; });
    else PM.forEach((k, j) => { c[k] += (tmp[j] - c[k]) * alpha; });
  }
}

const PHYS: Record<string, number> = { inertia: P.physicsInertia, strength: P.physicsStrength, damping: P.physicsDamping, mass: P.physicsMass, wind: P.physicsWind, gravity: P.physicsGravity, mix: P.physicsMix };
export class PhysicsTimeline extends CurveTimeline1 {
  constructor(n: number, b: number, public index: number, private prop: string) { super(n, b, PHYS[prop] + '|' + index); }
  private getv(c: any) { return this.prop === 'mass' ? 1 / c.massInverse : c[this.prop]; }
  private setupv(c: any) { return this.prop === 'mass' ? 1 / c.data.massInverse : c.data[this.prop]; }
  private setv(c: any, v: number) { if (this.prop === 'mass') c.massInverse = 1 / v; else c[this.prop] = v; }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    if (this.index === -1) {
      const value = time >= this.frames[0] ? this.curveValue(time) : 0;
      for (const c of sk.physics as any[]) if (c.active && c.data.global[this.prop]) this.setv(c, this.absoluteValue(time, alpha, blend, this.getv(c), this.setupv(c), value));
    } else {
      const c: any = sk.physics[this.index];
      if (c.active) this.setv(c, this.absoluteValue(time, alpha, blend, this.getv(c), this.setupv(c)));
    }
  }
}

/** 4.3 slider time or mix. */
export class SliderTimeline extends CurveTimeline1 {
  constructor(n: number, b: number, public index: number, private prop: 'time' | 'mix') { super(n, b, (prop === 'time' ? P.sliderTime : P.sliderMix) + '|' + index); }
  apply(sk: Skeleton, _l: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend) {
    const c = sk.slider[this.index];
    if (!c?.active) return;
    const setup = Number(this.prop === 'time' ? c.d.time ?? 0 : c.d.mix ?? 1);
    c[this.prop] = this.absoluteValue(time, alpha, blend, c[this.prop], setup);
  }
}

export class PhysicsResetTimeline extends Timeline {
  constructor(n: number, public index: number) { super(n, ['' + P.physicsReset]); }
  apply(sk: Skeleton, lastTime: number, time: number, _e: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    let c: any;
    if (this.index !== -1) { c = sk.physics[this.index]; if (!c.active) return; }
    const frames = this.frames;
    if (lastTime > time) { this.apply(sk, lastTime, Number.MAX_VALUE, [], alpha, blend, direction); lastTime = -1; }
    else if (lastTime >= frames[frames.length - 1]) return;
    if (time < frames[0]) return;
    if (lastTime < frames[0] || time >= frames[Timeline.search1(frames, lastTime) + 1]) {
      if (c) c.reset();
      else for (const p of sk.physics as any[]) if (p.active) p.reset();
    }
  }
}

// ------------------------------------------------------------------ animation

export class Animation {
  timelineIds = new Set<string>();
  constructor(public name: string, public timelines: Timeline[], public duration: number) {
    for (const t of timelines) for (const id of t.propertyIds) this.timelineIds.add(id);
  }
  hasTimeline(ids: string[]) { return ids.some((id) => this.timelineIds.has(id)); }
  apply(sk: Skeleton, lastTime: number, time: number, loop: boolean, events: SpineEvent[] | null, alpha: number, blend: MixBlend, direction: MixDirection) {
    if (loop && this.duration !== 0) {
      time %= this.duration;
      if (lastTime > 0) lastTime %= this.duration;
    }
    for (const t of this.timelines) t.apply(sk, lastTime, time, events, alpha, blend, direction);
  }
}

// ------------------------------------------------------------------ reading our animation data into timelines

function readCurve(curve: any, tl: CurveTimeline, bezier: number, frame: number, value: number, time1: number, time2: number, value1: number, value2: number) {
  if (curve === 'stepped') { tl.setStepped(frame); return bezier; }
  if (!Array.isArray(curve)) return bezier;
  const i = value << 2;
  tl.setBezier(bezier, frame, value, time1, value1, curve[i], curve[i + 1], curve[i + 2], curve[i + 3], time2, value2);
  return bezier + 1;
}

/** Reads keys whose values come from `channels(key)`, one channel per entry after time, as SkeletonJson does. */
function readKeys<T extends CurveTimeline>(keys: Key[], tl: T, channels: (k: Key) => number[], set: (frame: number, time: number, v: number[]) => void): T {
  let key = keys[0], time = get(key, 'time', 0), values = channels(key), bezier = 0;
  for (let frame = 0; ; frame++) {
    set(frame, time, values);
    const next = keys[frame + 1];
    if (!next) { tl.shrink(bezier); return tl; }
    const time2 = get(next, 'time', 0), values2 = channels(next);
    if (key.curve) for (let c = 0; c < values.length; c++) bezier = readCurve(key.curve, tl, bezier, frame, c, time, time2, values[c], values2[c]);
    time = time2; values = values2; key = next;
  }
}
const read1 = (keys: Key[], tl: CurveTimeline1, def: number) => readKeys(keys, tl, (k) => [get(k, 'value', def)], (f, t, v) => tl.setFrame(f, t, v[0]));
const read2 = (keys: Key[], tl: CurveTimeline2, def: number) => readKeys(keys, tl, (k) => [get(k, 'x', def), get(k, 'y', def)], (f, t, v) => tl.setFrame(f, t, v[0], v[1]));

/** Builds one animation's timelines for this skeleton's bones, slots and constraints. Unknown names are skipped. */
export function buildAnimation(sk: Skeleton, name: string, map: AnimationData): Animation {
  const tls: Timeline[] = [];
  const doc = sk.doc;
  for (const [slotName, slotMap] of Object.entries(map.slots ?? {})) {
    const slot = sk.slotByName.get(slotName);
    if (!slot) continue;
    const si = slot.index;
    for (const [tn, keys] of Object.entries(slotMap as Record<string, Key[]>)) {
      if (!keys?.length) continue;
      const n = keys.length;
      if (tn === 'attachment') {
        const tl = new AttachmentTimeline(n, si);
        keys.forEach((k, f) => tl.setFrame(f, get(k, 'time', 0), get<string | null>(k, 'name', null)));
        tls.push(tl);
      } else if (tn === 'rgba' || tn === 'rgb') {
        const a = tn === 'rgba', tl = new ColorTimeline(n, n * (a ? 4 : 3), si, a, false);
        tls.push(readKeys(keys, tl, (k) => parseColor(k.color as string).slice(0, a ? 4 : 3), (f, t, v) => tl.setFrame(f, t, v)));
      } else if (tn === 'rgba2' || tn === 'rgb2') {
        const a = tn === 'rgba2', tl = new ColorTimeline(n, n * (a ? 7 : 6), si, a, true);
        tls.push(readKeys(keys, tl, (k) => [...parseColor(k.light as string).slice(0, a ? 4 : 3), ...parseColor(k.dark as string).slice(0, 3)], (f, t, v) => tl.setFrame(f, t, v)));
      } else if (tn === 'alpha') tls.push(read1(keys, new AlphaTimeline(n, n, si), 0));
    }
  }
  for (const [boneName, boneMap] of Object.entries(map.bones ?? {})) {
    const bone = sk.boneByName.get(boneName);
    if (!bone) continue;
    const bi = bone.index;
    for (const [tn, keys] of Object.entries(boneMap as Record<string, Key[]>)) {
      const n = keys?.length ?? 0;
      if (!n) continue;
      if (tn === 'rotate') tls.push(read1(keys, new RotateTimeline(n, n, bi), 0));
      else if (tn === 'translate') tls.push(read2(keys, new TranslateTimeline(n, n << 1, bi), 0));
      else if (tn === 'translatex') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.x, 'x'), 0));
      else if (tn === 'translatey') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.y, 'y'), 0));
      else if (tn === 'scale') tls.push(read2(keys, new ScaleTimeline(n, n << 1, bi), 1));
      else if (tn === 'scalex') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.scaleX, 'scaleX'), 1));
      else if (tn === 'scaley') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.scaleY, 'scaleY'), 1));
      else if (tn === 'shear') tls.push(read2(keys, new ShearTimeline(n, n << 1, bi), 0));
      else if (tn === 'shearx') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.shearX, 'shearX'), 0));
      else if (tn === 'sheary') tls.push(read1(keys, new Bone1Timeline(n, n, bi, P.shearY, 'shearY'), 0));
      else if (tn === 'inherit') {
        const tl = new InheritTimeline(n, bi);
        keys.forEach((k, f) => tl.setFrame(f, get(k, 'time', 0), get(k, 'inherit', 'normal') as Inherit));
        tls.push(tl);
      }
    }
  }
  for (const [cn, keys] of Object.entries(map.ik ?? {})) {
    const idx = sk.ik.findIndex((c) => c.data.name === cn);
    if (idx < 0 || !keys?.length) continue;
    const tl = new IkTimeline(keys.length, keys.length << 1, idx);
    tls.push(readKeys(keys, tl, (k) => [get(k, 'mix', 1), get(k, 'softness', 0)],
      (f, t, v) => { const k = keys[f]; tl.setFrame(f, t, v[0], v[1], get(k, 'bendPositive', true) ? 1 : -1, get(k, 'compress', false), get(k, 'stretch', false)); }));
  }
  for (const [cn, keys] of Object.entries(((map as any).transform ?? {}) as Record<string, Key[]>)) {
    const idx = sk.transform.findIndex((c) => c.data.name === cn);
    if (idx < 0 || !keys?.length) continue;
    const tl = new TransformTimeline(keys.length, keys.length * 6, idx);
    tls.push(readKeys(keys, tl, (k) => {
      const x = get(k, 'mixX', 1), sx = get(k, 'mixScaleX', 1);
      return [get(k, 'mixRotate', 1), x, get(k, 'mixY', x), sx, get(k, 'mixScaleY', sx), get(k, 'mixShearY', 1)];
    }, (f, t, v) => tl.setFrame(f, t, v)));
  }
  for (const [cn, cmap] of Object.entries(((map as any).path ?? {}) as Record<string, Record<string, Key[]>>)) {
    const idx = sk.path.findIndex((c) => c.data.name === cn);
    if (idx < 0) continue;
    for (const [tn, keys] of Object.entries(cmap)) {
      const n = keys?.length ?? 0;
      if (!n) continue;
      if (tn === 'position' || tn === 'spacing') tls.push(read1(keys, new PathValueTimeline(n, n, idx, tn), 0));
      else if (tn === 'mix') {
        const tl = new PathMixTimeline(n, n * 3, idx);
        tls.push(readKeys(keys, tl, (k) => { const x = get(k, 'mixX', 1); return [get(k, 'mixRotate', 1), x, get(k, 'mixY', x)]; }, (f, t, v) => tl.setFrame(f, t, v)));
      }
    }
  }
  for (const [cn, cmap] of Object.entries((map.physics ?? {}) as Record<string, Record<string, Key[]>>)) {
    const idx = cn === '' ? -1 : sk.physics.findIndex((c) => c.data.name === cn);
    if (cn !== '' && idx < 0) continue;
    for (const [tn, keys] of Object.entries(cmap)) {
      const n = keys?.length ?? 0;
      if (!n) continue;
      if (tn === 'reset') {
        const tl = new PhysicsResetTimeline(n, idx);
        keys.forEach((k, f) => { tl.frames[f] = get(k, 'time', 0); });
        tls.push(tl);
      } else if (tn in PHYS) tls.push(read1(keys, new PhysicsTimeline(n, n, idx, tn), 0));
    }
  }
  for (const [skinName, slots] of Object.entries(map.attachments ?? {})) {
    const skin = doc.skins?.find((k) => k.name === skinName);
    if (!skin) continue;
    for (const [slotName, atts] of Object.entries(slots)) {
      const slot = sk.slotByName.get(slotName);
      if (!slot) continue;
      for (const [attName, tmap] of Object.entries(atts as Record<string, Record<string, Key[]>>)) {
        const keys = tmap.deform;
        const att: any = skin.attachments?.[slotName]?.[attName];
        if (tmap.sequence?.length && att?.sequence) tls.push(new SequenceTimeline(tmap.sequence, slot.index, skinName + '/' + attName, Math.max(1, att.sequence.count)));
        if (!keys?.length || !att) continue;
        const count = isMesh(att) ? deformLength(att) : att.type === 'path' ? pathDeformLength(sk.pathOf(att)) : att.type === 'boundingbox' || att.type === 'clipping' ? shapeDeformLength(att) : 0;
        if (!count) continue;
        const tl = new DeformTimeline(keys.length, keys.length, slot.index, skinName + '/' + attName, count);
        let key = keys[0], time = get(key, 'time', 0), bezier = 0;
        const frameVerts = (k: Key) => {
          const out = new Float32Array(count), vs = (k.vertices as number[] | undefined) ?? [], off = (k.offset as number | undefined) ?? 0;
          for (let i = 0; i < vs.length && off + i < count; i++) out[off + i] = vs[i];
          return out;
        };
        for (let frame = 0; ; frame++) {
          tl.setFrame(frame, time, frameVerts(key));
          const next = keys[frame + 1];
          if (!next) { tl.shrink(bezier); break; }
          const time2 = get(next, 'time', 0);
          if (key.curve) bezier = readCurve(key.curve, tl, bezier, frame, 0, time, time2, 0, 1);
          time = time2; key = next;
        }
        tls.push(tl);
      }
    }
  }
  if (map.drawOrder?.length) {
    const tl = new DrawOrderTimeline(map.drawOrder.length), count = sk.slots.length;
    map.drawOrder.forEach((dm, frame) => {
      let order: number[] | null = null;
      const offsets = dm.offsets as { slot: string; offset: number }[] | undefined;
      if (offsets) {
        order = new Array(count).fill(-1);
        const unchanged = new Array(count - offsets.length).fill(0);
        let original = 0, u = 0;
        for (const o of offsets) {
          const s = sk.slotByName.get(o.slot);
          if (!s) continue;
          while (original !== s.index) unchanged[u++] = original++;
          order[original + o.offset] = original++;
        }
        while (original < count) unchanged[u++] = original++;
        for (let i = count - 1; i >= 0; i--) if (order[i] === -1) order[i] = unchanged[--u];
      }
      tl.setFrame(frame, get(dm, 'time', 0), order);
    });
    tls.push(tl);
  }
  for (const [cn, cmap] of Object.entries((map.slider ?? {}) as Record<string, Record<string, Key[]>>)) {
    const idx = sk.slider.findIndex((c) => c.data.name === cn);
    if (idx < 0) continue;
    for (const tn of ['time', 'mix'] as const) {
      const keys = cmap[tn], n = keys?.length ?? 0;
      if (n) tls.push(read1(keys, new SliderTimeline(n, n, idx, tn), 1));
    }
  }
  if (map.events?.length) {
    const tl = new EventTimeline(map.events.length);
    map.events.forEach((em: any, frame) => {
      const d: any = doc.events?.[em.name] ?? {};
      tl.setFrame(frame, {
        time: Math.fround(get(em, 'time', 0)), name: em.name,
        intValue: get(em, 'int', d.int ?? 0), floatValue: get(em, 'float', d.float ?? 0), stringValue: get(em, 'string', d.string ?? ''),
        volume: get(em, 'volume', 1), balance: get(em, 'balance', 0),
      });
    });
    tls.push(tl);
  }
  let duration = 0;
  for (const t of tls) duration = Math.max(duration, t.duration());
  return new Animation(name, tls, duration);
}

/** Every animation of the skeleton's document, by name. */
export function buildAnimations(sk: Skeleton): Map<string, Animation> {
  const out = new Map<string, Animation>();
  for (const [n, a] of Object.entries(sk.doc.animations ?? {})) out.set(n, buildAnimation(sk, n, a));
  return out;
}
