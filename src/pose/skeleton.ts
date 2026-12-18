import { seqIndexAt, type SequenceData } from '../model/sequence';
import {
  findSkin, getAttachment, resolveLinked, isMesh, isRegion, isWeighted, parseColor,
  type AnimationData, type Attachment, type BoneData, type IkData, type Inherit, type Key,
  type MeshAttachment, type PhysicsData, type RegionAttachment, type SlotData, type SpineDoc,
} from '../model/doc';
import { runtimeBezier, sample } from './curve';
import { MathUtils, Inherit as INH, Physics, ikData, transformData, pathData, physicsData, pathAttachment, type RtPath } from './rt';
import { IkConstraint, TransformConstraint, PathConstraint, PhysicsConstraint } from './rt-constraints';
import { SliderConstraint } from './slider';
export { IkConstraint, TransformConstraint, PathConstraint, PhysicsConstraint, Physics, SliderConstraint };

const RAD = Math.PI / 180;
const cosd = (d: number) => Math.cos(d * RAD);
const sind = (d: number) => Math.sin(d * RAD);
export const wrap180 = (d: number) => { d %= 360; if (d > 180) d -= 360; else if (d <= -180) d += 360; return d; };

export class Bone {
  /** Local pose: setup plus animation. Editing reads and writes these. */
  x = 0; y = 0; rotation = 0; scaleX = 1; scaleY = 1; shearX = 0; shearY = 0;
  /** Applied pose: local pose after constraints. The world transform is built from these. */
  ax = 0; ay = 0; arotation = 0; ascaleX = 1; ascaleY = 1; ashearX = 0; ashearY = 0;
  a = 1; b = 0; c = 0; d = 1; worldX = 0; worldY = 0;
  inherit: Inherit = 'normal';
  children: Bone[] = [];
  /** Update-order bookkeeping, as in the runtime. */
  sorted = false; active = true;
  constructor(public data: BoneData, public parent: Bone | null, public index: number, public skeleton: Skeleton) {}

  setToSetup() {
    const d = this.data;
    this.x = d.x ?? 0; this.y = d.y ?? 0; this.rotation = d.rotation ?? 0;
    this.scaleX = d.scaleX ?? 1; this.scaleY = d.scaleY ?? 1;
    this.shearX = d.shearX ?? 0; this.shearY = d.shearY ?? 0;
    this.inherit = d.inherit ?? 'normal';
  }

  resetApplied() {
    this.ax = this.x; this.ay = this.y; this.arotation = this.rotation;
    this.ascaleX = this.scaleX; this.ascaleY = this.scaleY; this.ashearX = this.shearX; this.ashearY = this.shearY;
  }

  isActive() { return this.active; }
  /** Runtime update step: world transform from the applied pose. */
  update(_physics?: Physics) { this.updateWorldTransformWith(this.ax, this.ay, this.arotation, this.ascaleX, this.ascaleY, this.ashearX, this.ashearY); }
  /** World transform from the applied pose (kept for callers that place the skeleton at a root offset). */
  updateWorld(rootX = this.skeleton.x, rootY = this.skeleton.y) {
    const sx = this.skeleton.x, sy = this.skeleton.y;
    this.skeleton.x = rootX; this.skeleton.y = rootY;
    this.update();
    this.skeleton.x = sx; this.skeleton.y = sy;
  }

  /** Ported from the runtime's Bone.updateWorldTransformWith. */
  updateWorldTransformWith (x: number, y: number, rotation: number, scaleX: number, scaleY: number, shearX: number, shearY: number) {
    this.ax = x;
    this.ay = y;
    this.arotation = rotation;
    this.ascaleX = scaleX;
    this.ascaleY = scaleY;
    this.ashearX = shearX;
    this.ashearY = shearY;

    let parent = this.parent;
    if (!parent) { // Root bone.
      const skeleton = this.skeleton;
      const sx = skeleton.scaleX, sy = skeleton.scaleY;
      const rx = (rotation + shearX) * MathUtils.degRad;
      const ry = (rotation + 90 + shearY) * MathUtils.degRad;
      this.a = Math.cos(rx) * scaleX * sx;
      this.b = Math.cos(ry) * scaleY * sx;
      this.c = Math.sin(rx) * scaleX * sy;
      this.d = Math.sin(ry) * scaleY * sy;
      this.worldX = x * sx + skeleton.x;
      this.worldY = y * sy + skeleton.y;
      return;
    }

    let pa = parent.a, pb = parent.b, pc = parent.c, pd = parent.d;
    this.worldX = pa * x + pb * y + parent.worldX;
    this.worldY = pc * x + pd * y + parent.worldY;

    switch (this.inherit) {
      case INH.Normal: {
        const rx = (rotation + shearX) * MathUtils.degRad;
        const ry = (rotation + 90 + shearY) * MathUtils.degRad;
        const la = Math.cos(rx) * scaleX;
        const lb = Math.cos(ry) * scaleY;
        const lc = Math.sin(rx) * scaleX;
        const ld = Math.sin(ry) * scaleY;
        this.a = pa * la + pb * lc;
        this.b = pa * lb + pb * ld;
        this.c = pc * la + pd * lc;
        this.d = pc * lb + pd * ld;
        return;
      }
      case INH.OnlyTranslation: {
        const rx = (rotation + shearX) * MathUtils.degRad;
        const ry = (rotation + 90 + shearY) * MathUtils.degRad;
        this.a = Math.cos(rx) * scaleX;
        this.b = Math.cos(ry) * scaleY;
        this.c = Math.sin(rx) * scaleX;
        this.d = Math.sin(ry) * scaleY;
        break;
      }
      case INH.NoRotationOrReflection: {
        let sx = 1 / this.skeleton.scaleX, sy = 1 / this.skeleton.scaleY;
        pa *= sx;
        pc *= sy;
        let s = pa * pa + pc * pc;
        let prx = 0;
        if (s > 0.0001) {
          s = Math.abs(pa * pd * sy - pb * sx * pc) / s;
          pb = pc * s;
          pd = pa * s;
          prx = Math.atan2(pc, pa) * MathUtils.radDeg;
        } else {
          pa = 0;
          pc = 0;
          prx = 90 - Math.atan2(pd, pb) * MathUtils.radDeg;
        }
        const rx = (rotation + shearX - prx) * MathUtils.degRad;
        const ry = (rotation + shearY - prx + 90) * MathUtils.degRad;
        const la = Math.cos(rx) * scaleX;
        const lb = Math.cos(ry) * scaleY;
        const lc = Math.sin(rx) * scaleX;
        const ld = Math.sin(ry) * scaleY;
        this.a = pa * la - pb * lc;
        this.b = pa * lb - pb * ld;
        this.c = pc * la + pd * lc;
        this.d = pc * lb + pd * ld;
        break;
      }
      case INH.NoScale:
      case INH.NoScaleOrReflection: {
        rotation *= MathUtils.degRad;
        const cos = Math.cos(rotation), sin = Math.sin(rotation);
        let za = (pa * cos + pb * sin) / this.skeleton.scaleX;
        let zc = (pc * cos + pd * sin) / this.skeleton.scaleY;
        let s = Math.sqrt(za * za + zc * zc);
        if (s > 0.00001) s = 1 / s;
        za *= s;
        zc *= s;
        s = Math.sqrt(za * za + zc * zc);
        if (this.inherit == INH.NoScale
          && (pa * pd - pb * pc < 0) != (this.skeleton.scaleX < 0 != this.skeleton.scaleY < 0)) s = -s;
        rotation = Math.PI / 2 + Math.atan2(zc, za);
        const zb = Math.cos(rotation) * s;
        const zd = Math.sin(rotation) * s;
        shearX *= MathUtils.degRad;
        shearY = (90 + shearY) * MathUtils.degRad;
        const la = Math.cos(shearX) * scaleX;
        const lb = Math.cos(shearY) * scaleY;
        const lc = Math.sin(shearX) * scaleX;
        const ld = Math.sin(shearY) * scaleY;
        this.a = za * la + zb * lc;
        this.b = za * lb + zb * ld;
        this.c = zc * la + zd * lc;
        this.d = zc * lb + zd * ld;
        break;
      }
    }
    this.a *= this.skeleton.scaleX;
    this.b *= this.skeleton.scaleX;
    this.c *= this.skeleton.scaleY;
    this.d *= this.skeleton.scaleY;
  }
  /** Ported from the runtime's Bone.updateAppliedTransform. */
  updateAppliedTransform () {
    let parent = this.parent;
    if (!parent) {
      this.ax = this.worldX - this.skeleton.x;
      this.ay = this.worldY - this.skeleton.y;
      this.arotation = Math.atan2(this.c, this.a) * MathUtils.radDeg;
      this.ascaleX = Math.sqrt(this.a * this.a + this.c * this.c);
      this.ascaleY = Math.sqrt(this.b * this.b + this.d * this.d);
      this.ashearX = 0;
      this.ashearY = Math.atan2(this.a * this.b + this.c * this.d, this.a * this.d - this.b * this.c) * MathUtils.radDeg;
      return;
    }
    let pa = parent.a, pb = parent.b, pc = parent.c, pd = parent.d;
    let pid = 1 / (pa * pd - pb * pc);
    let ia = pd * pid, ib = pb * pid, ic = pc * pid, id = pa * pid;
    let dx = this.worldX - parent.worldX, dy = this.worldY - parent.worldY;
    this.ax = (dx * ia - dy * ib);
    this.ay = (dy * id - dx * ic);

    let ra, rb, rc, rd;
    if (this.inherit == INH.OnlyTranslation) {
      ra = this.a;
      rb = this.b;
      rc = this.c;
      rd = this.d;
    } else {
      switch (this.inherit) {
        case INH.NoRotationOrReflection: {
          let s = Math.abs(pa * pd - pb * pc) / (pa * pa + pc * pc);
          pb = -pc * this.skeleton.scaleX * s / this.skeleton.scaleY;
          pd = pa * this.skeleton.scaleY * s / this.skeleton.scaleX;
          pid = 1 / (pa * pd - pb * pc);
          ia = pd * pid;
          ib = pb * pid;
          break;
        }
        case INH.NoScale:
        case INH.NoScaleOrReflection:
          let cos = MathUtils.cosDeg(this.rotation), sin = MathUtils.sinDeg(this.rotation);
          pa = (pa * cos + pb * sin) / this.skeleton.scaleX;
          pc = (pc * cos + pd * sin) / this.skeleton.scaleY;
          let s = Math.sqrt(pa * pa + pc * pc);
          if (s > 0.00001) s = 1 / s;
          pa *= s;
          pc *= s;
          s = Math.sqrt(pa * pa + pc * pc);
          if (this.inherit == INH.NoScale && pid < 0 != (this.skeleton.scaleX < 0 != this.skeleton.scaleY < 0)) s = -s;
          let r = MathUtils.PI / 2 + Math.atan2(pc, pa);
          pb = Math.cos(r) * s;
          pd = Math.sin(r) * s;
          pid = 1 / (pa * pd - pb * pc);
          ia = pd * pid;
          ib = pb * pid;
          ic = pc * pid;
          id = pa * pid;
      }
      ra = ia * this.a - ib * this.c;
      rb = ia * this.b - ib * this.d;
      rc = id * this.c - ic * this.a;
      rd = id * this.d - ic * this.b;
    }

    this.ashearX = 0;
    this.ascaleX = Math.sqrt(ra * ra + rc * rc);
    if (this.ascaleX > 0.0001) {
      let det = ra * rd - rb * rc;
      this.ascaleY = det / this.ascaleX;
      this.ashearY = -Math.atan2(ra * rb + rc * rd, det) * MathUtils.radDeg;
      this.arotation = Math.atan2(rc, ra) * MathUtils.radDeg;
    } else {
      this.ascaleX = 0;
      this.ascaleY = Math.sqrt(rb * rb + rd * rd);
      this.ashearY = 0;
      this.arotation = 90 - Math.atan2(rd, rb) * MathUtils.radDeg;
    }
  }
  updateSubtree(rootX?: number, rootY?: number) {
    this.updateWorld(rootX, rootY);
    for (const c of this.children) c.updateSubtree(rootX, rootY);
  }

  /** World point → this bone's local space. */
  worldToLocal(wx: number, wy: number): [number, number] {
    const det = this.a * this.d - this.b * this.c || 1e-9;
    const x = wx - this.worldX, y = wy - this.worldY;
    return [(x * this.d - y * this.b) / det, (y * this.a - x * this.c) / det];
  }
  localToWorld(lx: number, ly: number): [number, number] {
    return [this.a * lx + this.b * ly + this.worldX, this.c * lx + this.d * ly + this.worldY];
  }
  localToWorldV(v: { x: number; y: number }) {
    const x = v.x, y = v.y;
    v.x = this.a * x + this.b * y + this.worldX; v.y = this.c * x + this.d * y + this.worldY;
    return v;
  }
  getWorldScaleX() { return Math.sqrt(this.a * this.a + this.c * this.c); }
  getWorldScaleY() { return Math.sqrt(this.b * this.b + this.d * this.d); }
  /** World rotation of the bone's x axis, degrees. */
  get worldRotationX() { return Math.atan2(this.c, this.a) / RAD; }
  get worldScaleX() { return Math.hypot(this.a, this.c); }
  get det() { return this.a * this.d - this.b * this.c; }
  /** World position of the bone's tip. */
  tip(): [number, number] { return this.localToWorld(this.data.length ?? 0, 0); }
}

export class Slot {
  color = [1, 1, 1, 1];
  attachmentName: string | null = null;
  /** Deform deltas for the current mesh attachment, or null. */
  deform: number[] | null = null;
  /** Tint black colour for slots set up with one (rgb), else null. */
  darkColor: number[] | null = null;
  /** Bookkeeping for AnimationState: which track last keyed this slot's attachment. */
  attachmentState = 0;
  sequenceIndex = -1;
  constructor(public data: SlotData, public bone: Bone, public index: number, public skeleton: Skeleton) {}
  /** The current attachment; a path comes wrapped for the path solver. */
  getAttachment(): any {
    const a = this.skeleton.attachment(this);
    return a && (a as any).type === 'path' ? this.skeleton.pathOf(a) : a;
  }
  setToSetup() {
    parseColor(this.data.color, this.color);
    this.attachmentName = this.data.attachment ?? null;
    this.deform = null;
    this.darkColor = this.data.dark ? parseColor(this.data.dark, this.darkColor ?? [0, 0, 0, 1]) : null;
    this.sequenceIndex = -1;
  }
}

type Updatable = { update(physics: Physics): void };

export class Skeleton {
  bones: Bone[] = [];
  slots: Slot[] = [];
  drawOrder: Slot[] = [];
  ik: IkConstraint[] = [];
  transform: TransformConstraint[] = [];
  path: PathConstraint[] = [];
  physics: PhysicsConstraint[] = [];
  slider: SliderConstraint[] = [];
  boneByName = new Map<string, Bone>();
  slotByName = new Map<string, Slot>();
  skin: string | null = null;
  /** Skins laid over `skin` (Spine's combined skins, used by the preview). A later skin's attachment wins. */
  extraSkins: string[] = [];
  x = 0; y = 0; scaleX = 1; scaleY = 1;
  /** Seconds physics has run; advanced by physicsDelta on each updateWorld. */
  time = 0;
  /** Seconds to advance physics on the next updateWorld; 0 poses the springs where they are. */
  physicsDelta = 0;
  data: { referenceScale: number };
  private cache: Updatable[] = [];
  private cacheSkin: string | undefined = undefined;
  private resetNext = false;
  private paths = new WeakMap<object, RtPath>();

  constructor(public doc: SpineDoc) {
    this.data = { referenceScale: Number(doc.skeleton?.referenceScale ?? 100) };
    for (const bd of doc.bones) {
      const parent = bd.parent ? this.boneByName.get(bd.parent) ?? null : null;
      const b = new Bone(bd, parent, this.bones.length, this);
      parent?.children.push(b);
      this.bones.push(b);
      this.boneByName.set(bd.name, b);
    }
    for (const sd of doc.slots ?? []) {
      const bone = this.boneByName.get(sd.bone) ?? this.bones[0];
      const s = new Slot(sd, bone, this.slots.length, this);
      this.slots.push(s);
      this.slotByName.set(sd.name, s);
    }
    // A half-made constraint (missing bone or target) is skipped rather than breaking the whole pose.
    const add = <T>(list: T[], make: () => T) => { try { list.push(make()); } catch { /* incomplete */ } };
    for (const d of doc.ik ?? []) if (d.bones?.length) add(this.ik, () => new IkConstraint(ikData(d), this));
    for (const d of doc.transform ?? []) add(this.transform, () => new TransformConstraint(transformData(d), this));
    for (const d of doc.path ?? []) add(this.path, () => new PathConstraint(pathData(d), this));
    for (const d of doc.physics ?? []) {
      const b = this.boneByName.get(d.bone);
      if (b) add(this.physics, () => new PhysicsConstraint(physicsData(d, b.index), this as any));
    }
    for (const d of doc.slider ?? []) add(this.slider, () => new SliderConstraint(d, this));
    this.setToSetup();
  }

  findBone(name: string) { const b = this.boneByName.get(name); return b ?? (null as unknown as Bone); }
  findSlot(name: string) { const s = this.slotByName.get(name); return s ?? (null as unknown as Slot); }
  pathOf(a: object): RtPath {
    let p = this.paths.get(a);
    if (!p) { p = pathAttachment(a); this.paths.set(a, p); }
    return p;
  }

  setToSetup() {
    for (const b of this.bones) b.setToSetup();
    for (const s of this.slots) s.setToSetup();
    for (const c of this.ik) c.setToSetupPose();
    for (const c of this.transform) c.setToSetupPose();
    for (const c of this.path) c.setToSetupPose();
    for (const c of this.physics) c.setToSetupPose();
    for (const c of this.slider) c.setToSetupPose();
    this.drawOrder = this.slots.slice();
  }

  /** Builds world transforms and applies every constraint in the runtime's update order. */
  updateWorld() {
    if (this.cacheSkin !== this.skinKey) this.updateCache();
    for (const b of this.bones) b.resetApplied();
    let mode = Physics.pose;
    if (this.resetNext) mode = Physics.reset;
    else if (this.physicsDelta > 0) mode = Physics.update;
    this.time += Math.max(0, this.physicsDelta);
    for (const u of this.cache) u.update(mode);
    this.physicsDelta = 0;
    this.resetNext = false;
  }

  /** Starts physics over on the next update, from wherever the bones are then. */
  resetPhysics() { this.resetNext = true; }

  /** The skin and any skins combined over it, first to last. */
  get activeSkins(): string[] {
    const list = this.skin ? [this.skin] : [];
    for (const s of this.extraSkins) if (!list.includes(s)) list.push(s);
    return list;
  }
  private get skinKey() { return (this.skin ?? '') + '|' + this.extraSkins.join('|'); }

  /** Which skin supplies the slot's attachment of this name: the last active skin that has it, else default. */
  ownSkin(slot: string, key: string): string {
    const list = this.activeSkins;
    for (let i = list.length - 1; i >= 0; i--) if (findSkin(this.doc, list[i])?.attachments?.[slot]?.[key]) return list[i];
    return 'default';
  }

  attachment(slot: Slot): Attachment | undefined {
    if (!slot.attachmentName) return undefined;
    const own = this.extraSkins.length ? this.ownSkin(slot.data.name, slot.attachmentName) : this.skin;
    const a = getAttachment(this.doc, own, slot.data.name, slot.attachmentName);
    return resolveLinked(this.doc, own, slot.data.name, slot.attachmentName, a);
  }

  // ---- Update order, ported from the runtime's Skeleton.updateCache. ----
  updateCache() {
    this.cacheSkin = this.skinKey;
    const cache = this.cache;
    cache.length = 0;
    const skins = this.activeSkins.map((n) => this.doc.skins?.find((s) => s.name === n)).filter(Boolean) as any[];
    const skinCons = new Set<string>(skins.flatMap((skin) => [...(skin.ik ?? []), ...(skin.transform ?? []), ...(skin.path ?? []), ...(skin.physics ?? []), ...(skin.slider ?? [])]));
    for (const bone of this.bones) { bone.sorted = !!bone.data.skin; bone.active = !bone.sorted; }
    for (const name of skins.flatMap((skin) => (skin.bones ?? []) as string[])) {
      let bone: Bone | null = this.boneByName.get(name) ?? null;
      while (bone) { bone.sorted = false; bone.active = true; bone = bone.parent; }
    }
    const ok = (c: { data: { skinRequired: boolean; name: string } }) => !c.data.skinRequired || skinCons.has(c.data.name);
    // By order, as the runtime does. Documents where orders repeat or skip (older versions had none) still run
    // every constraint: ties keep the list order IK, transform, path, physics.
    const all = [...this.ik, ...this.transform, ...this.path, ...this.physics, ...this.slider] as any[];
    const sorted = all.map((c, i) => ({ c, i })).sort((p, q) => (p.c.data.order - q.c.data.order) || (p.i - q.i)).map((x) => x.c);
    for (const c of sorted) {
      if (c instanceof IkConstraint) this.sortIk(c, ok(c));
      else if (c instanceof TransformConstraint) this.sortTransform(c, ok(c));
      else if (c instanceof PathConstraint) this.sortPath(c, ok(c));
      else if (c instanceof SliderConstraint) this.sortSlider(c, ok(c));
      else this.sortPhysics(c, ok(c));
    }
    for (const b of this.bones) this.sortBone(b);
  }

  private sortIk(c: IkConstraint, skinOk: boolean) {
    c.active = c.target.isActive() && skinOk;
    if (!c.active) return;
    this.sortBone(c.target);
    const cons = c.bones, parent = cons[0];
    this.sortBone(parent);
    if (cons.length === 1) { this.cache.push(c); this.sortReset(parent.children); }
    else {
      const child = cons[cons.length - 1];
      this.sortBone(child);
      this.cache.push(c);
      this.sortReset(parent.children);
      child.sorted = true;
    }
  }

  private sortPath(c: PathConstraint, skinOk: boolean) {
    c.active = c.target.bone.isActive() && skinOk;
    if (!c.active) return;
    const slot = c.target, slotBone = slot.bone;
    // Bones of every path attachment the slot could show, in any skin.
    for (const s of this.doc.skins ?? []) for (const a of Object.values(s.attachments?.[slot.data.name] ?? {})) this.sortPathAttachment(a, slotBone);
    const cons = c.bones;
    for (const b of cons) this.sortBone(b);
    this.cache.push(c);
    for (const b of cons) this.sortReset(b.children);
    for (const b of cons) b.sorted = true;
  }
  private sortPathAttachment(a: any, slotBone: Bone) {
    if (a?.type !== 'path') return;
    const p = this.pathOf(a);
    if (!p.bones) { this.sortBone(slotBone); return; }
    for (let i = 0, n = p.bones.length; i < n;) {
      let nn = p.bones[i++];
      nn += i;
      while (i < nn) this.sortBone(this.bones[p.bones[i++]]);
    }
  }

  private sortTransform(c: TransformConstraint, skinOk: boolean) {
    c.active = c.target.isActive() && skinOk;
    if (!c.active) return;
    this.sortBone(c.target);
    const cons = c.bones;
    if (c.data.local) for (const child of cons) { if (child.parent) this.sortBone(child.parent); this.sortBone(child); }
    else for (const b of cons) this.sortBone(b);
    this.cache.push(c);
    for (const b of cons) this.sortReset(b.children);
    for (const b of cons) b.sorted = true;
  }

  /** As the 4.3 runtime's Slider.sort: after its bone, and the bones its animation keys are posed again after it. */
  private sortSlider(c: SliderConstraint, skinOk: boolean) {
    c.active = (!c.bone || c.bone.isActive()) && skinOk && !!c.animation();
    if (!c.active) return;
    if (c.bone && !c.d.local) this.sortBone(c.bone);
    this.cache.push(c as unknown as Updatable);
    for (const b of c.animBones()) { b.sorted = false; this.sortReset(b.children); }
  }

  private sortPhysics(c: PhysicsConstraint, skinOk: boolean) {
    const bone = c.bone;
    c.active = bone.active && skinOk;
    if (!c.active) return;
    this.sortBone(bone);
    this.cache.push(c as unknown as Updatable);
    this.sortReset(bone.children);
    bone.sorted = true;
  }

  private sortBone(bone: Bone | null | undefined) {
    if (!bone || bone.sorted) return;
    if (bone.parent) this.sortBone(bone.parent);
    bone.sorted = true;
    this.cache.push(bone);
  }

  private sortReset(bones: Bone[]) {
    for (const bone of bones) {
      if (!bone.active) continue;
      if (bone.sorted) this.sortReset(bone.children);
      bone.sorted = false;
    }
  }
}

/** 8 floats: world x,y of the region's 4 corners (BL, TL, TR, BR in attachment space). */
export function regionWorld(bone: Bone, r: RegionAttachment, out: Float32Array | number[] = new Float32Array(8)) {
  const sx = r.scaleX ?? 1, sy = r.scaleY ?? 1, rot = r.rotation ?? 0, ox = r.x ?? 0, oy = r.y ?? 0;
  const hw = (r.width / 2) * sx, hh = (r.height / 2) * sy;
  const cos = cosd(rot), sin = sind(rot);
  const corners = [-hw, -hh, -hw, hh, hw, hh, hw, -hh];
  for (let i = 0; i < 8; i += 2) {
    const lx = corners[i] * cos - corners[i + 1] * sin + ox;
    const ly = corners[i] * sin + corners[i + 1] * cos + oy;
    out[i] = bone.a * lx + bone.b * ly + bone.worldX;
    out[i + 1] = bone.c * lx + bone.d * ly + bone.worldY;
  }
  return out;
}

/** UVs for regionWorld's corner order (v grows downward in the image). */
export const REGION_UVS = [0, 1, 0, 0, 1, 0, 1, 1];
export const REGION_TRIS = [0, 1, 2, 2, 3, 0];

/** World positions of a mesh's vertices, with deform deltas when given. */
export function meshWorld(sk: Skeleton, slot: Slot, m: MeshAttachment, deform: number[] | null = slot.deform): Float32Array {
  const n = m.uvs.length / 2, out = new Float32Array(n * 2), v = m.vertices;
  if (!isWeighted(m)) {
    const bone = slot.bone;
    for (let i = 0; i < n; i++) {
      const x = v[i * 2] + (deform?.[i * 2] ?? 0), y = v[i * 2 + 1] + (deform?.[i * 2 + 1] ?? 0);
      out[i * 2] = bone.a * x + bone.b * y + bone.worldX;
      out[i * 2 + 1] = bone.c * x + bone.d * y + bone.worldY;
    }
    return out;
  }
  let p = 0, f = 0;
  for (let i = 0; i < n; i++) {
    const count = v[p++];
    let wx = 0, wy = 0;
    for (let j = 0; j < count; j++, p += 4, f += 2) {
      const bone = sk.bones[v[p]];
      if (!bone) continue;
      const bx = v[p + 1] + (deform?.[f] ?? 0), by = v[p + 2] + (deform?.[f + 1] ?? 0), w = v[p + 3];
      wx += (bone.a * bx + bone.b * by + bone.worldX) * w;
      wy += (bone.c * bx + bone.d * by + bone.worldY) * w;
    }
    out[i * 2] = wx; out[i * 2 + 1] = wy;
  }
  return out;
}

/** World positions of a bounding box, clipping or path attachment (weighted or not), with deform deltas. */
export function shapeWorld(sk: Skeleton, slot: Slot, a: { vertices: number[]; vertexCount?: number }, deform: number[] | null = slot.deform): Float32Array {
  const n = Number(a.vertexCount ?? 0), out = new Float32Array(n * 2), v = a.vertices;
  const d = deform?.length ? deform : null;
  if (v.length === n * 2) {
    const bone = slot.bone;
    for (let i = 0; i < n; i++) {
      const x = v[i * 2] + (d?.[i * 2] ?? 0), y = v[i * 2 + 1] + (d?.[i * 2 + 1] ?? 0);
      out[i * 2] = bone.a * x + bone.b * y + bone.worldX;
      out[i * 2 + 1] = bone.c * x + bone.d * y + bone.worldY;
    }
    return out;
  }
  let p = 0, f = 0;
  for (let i = 0; i < n; i++) {
    const count = v[p++];
    let wx = 0, wy = 0;
    for (let j = 0; j < count; j++, p += 4, f += 2) {
      const bone = sk.bones[v[p]];
      if (!bone) continue;
      const bx = v[p + 1] + (d?.[f] ?? 0), by = v[p + 2] + (d?.[f + 1] ?? 0), w = v[p + 3];
      wx += (bone.a * bx + bone.b * by + bone.worldX) * w;
      wy += (bone.c * bx + bone.d * by + bone.worldY) * w;
    }
    out[i * 2] = wx; out[i * 2 + 1] = wy;
  }
  return out;
}

export function pathDeformLength(p: RtPath): number {
  if (!p.bones) return p.worldVerticesLength;
  let n = 0;
  for (let i = 0; i < p.bones.length; i += p.bones[i] + 1) n += p.bones[i] * 2;
  return n;
}

/** Number of deform values a mesh takes: 2 per vertex, or 2 per bone influence when weighted. */
/** Deform values a bounding box or clipping takes: 2 per vertex, or 2 per bone influence when weighted. */
export function shapeDeformLength(a: { vertices: number[]; vertexCount?: number }): number {
  const n = Number(a.vertexCount ?? 0), v = a.vertices;
  if (v.length === n * 2) return v.length;
  let p = 0, out = 0;
  while (p < v.length) { const c = v[p]; out += c * 2; p += 1 + c * 4; }
  return out;
}

export function deformLength(m: MeshAttachment): number {
  if (!isWeighted(m)) return m.vertices.length;
  let p = 0, n = 0;
  const v = m.vertices;
  while (p < v.length) { const c = v[p]; n += c * 2; p += 1 + c * 4; }
  return n;
}

const num = (k: Key, f: string, d: number) => (typeof k[f] === 'number' ? (k[f] as number) : d);

export function animationDuration(anim: AnimationData | undefined): number {
  let end = 0;
  const scan = (group?: Record<string, unknown>) => {
    for (const tl of Object.values(group ?? {})) {
      if (Array.isArray(tl)) { for (const k of tl) end = Math.max(end, (k as Key).time ?? 0); continue; }
      for (const keys of Object.values((tl as Record<string, unknown>) ?? {})) if (Array.isArray(keys)) for (const k of keys) end = Math.max(end, (k as Key).time ?? 0);
    }
  };
  scan(anim?.bones); scan(anim?.slots); scan(anim?.ik); scan(anim?.physics); scan(anim?.slider);
  for (const skin of Object.values(anim?.attachments ?? {})) for (const slot of Object.values(skin)) scan(slot);
  for (const k of anim?.drawOrder ?? []) end = Math.max(end, k.time ?? 0);
  for (const k of anim?.events ?? []) end = Math.max(end, k.time ?? 0);
  return end;
}

/** Index of the last key at or before t, or -1. */
export function keyBefore(keys: { time?: number }[], t: number): number {
  let i = -1;
  for (let j = 0; j < keys.length; j++) if (Math.fround(keys[j].time ?? 0) <= t) i = j;
  return i;
}

/** Poses the skeleton from setup + animation at time t (full replace, alpha 1), as the runtime does with
 *  MixBlend.setup: before a timeline's first key, its property stays at the setup pose. */
export function applyAnimation(sk: Skeleton, anim: AnimationData | undefined, t: number) {
  sk.setToSetup();
  if (!anim) return;
  for (const [name, tls] of Object.entries(anim.bones ?? {})) {
    const b = sk.boneByName.get(name);
    if (!b) continue;
    const { rotate, translate, scale, shear } = tls;
    if (rotate?.length) b.rotation += sample(rotate, t, 0, (k) => num(k, 'value', 0), 0);
    if (translate?.length) {
      b.x += sample(translate, t, 0, (k) => num(k, 'x', 0), 0);
      b.y += sample(translate, t, 1, (k) => num(k, 'y', 0), 0);
    }
    const one = (keys: Key[] | undefined, d: number) => (keys?.length ? sample(keys, t, 0, (k) => num(k, 'value', d), d) : d);
    b.x += one(tls.translatex, 0); b.y += one(tls.translatey, 0);
    if (scale?.length) {
      b.scaleX *= sample(scale, t, 0, (k) => num(k, 'x', 1), 1);
      b.scaleY *= sample(scale, t, 1, (k) => num(k, 'y', 1), 1);
    }
    b.scaleX *= one(tls.scalex, 1); b.scaleY *= one(tls.scaley, 1);
    if (shear?.length) {
      b.shearX += sample(shear, t, 0, (k) => num(k, 'x', 0), 0);
      b.shearY += sample(shear, t, 1, (k) => num(k, 'y', 0), 0);
    }
    b.shearX += one(tls.shearx, 0); b.shearY += one(tls.sheary, 0);
    const inh = tls.inherit;
    if (inh?.length) { const i = keyBefore(inh, t); if (i >= 0) b.inherit = (inh[i].inherit as Inherit) ?? 'normal'; }
  }
  for (const [name, tls] of Object.entries(anim.slots ?? {})) {
    const s = sk.slotByName.get(name);
    if (!s) continue;
    const att = tls.attachment;
    if (att?.length) {
      const i = keyBefore(att, t);
      if (i >= 0) s.attachmentName = (att[i].name as string | null) ?? null;
    }
    const rgba = tls.rgba ?? tls.rgb ?? tls.rgba2 ?? tls.rgb2;
    if (rgba?.length) {
      const cols = rgba.map((k) => parseColor((k.light ?? k.color) as string));
      const n = tls.rgba || tls.rgba2 ? 4 : 3, setup = [...s.color];
      for (let ch = 0; ch < n; ch++) s.color[ch] = sample(rgba, t, ch, (k) => cols[rgba.indexOf(k)][ch], setup[ch]);
      if (tls.rgba2 || tls.rgb2) {
        // Two-colour keys: the dark colour's curves follow the light ones in the key's curve list.
        const darks = rgba.map((k) => parseColor((k.dark as string | undefined) ?? '000000'));
        const d = (s.darkColor ??= [0, 0, 0, 1]), ds = [...d];
        for (let ch = 0; ch < 3; ch++) d[ch] = sample(rgba, t, n + ch, (k) => darks[rgba.indexOf(k)][ch], ds[ch]);
      }
    }
    const alpha = tls.alpha;
    if (alpha?.length) s.color[3] = sample(alpha, t, 0, (k) => num(k, 'value', 1), s.color[3]);
  }
  for (const [name, keys] of Object.entries(anim.ik ?? {})) {
    const c = sk.ik.find((k) => k.data.name === name);
    if (!c || !keys.length || t < Math.fround(keys[0].time ?? 0)) continue;
    c.mix = sample(keys, t, 0, (k) => num(k, 'mix', 1));
    c.softness = sample(keys, t, 1, (k) => num(k, 'softness', 0));
    const k = keys[Math.max(0, keyBefore(keys, t))];
    c.bendDirection = k.bendPositive === false ? -1 : 1;
    c.compress = !!k.compress; c.stretch = !!k.stretch;
  }
  for (const [name, keys] of Object.entries((anim as any).transform ?? {}) as [string, Key[]][]) {
    const c = sk.transform.find((k) => k.data.name === name);
    if (!c || !keys.length || t < Math.fround(keys[0].time ?? 0)) continue;
    c.mixRotate = sample(keys, t, 0, (k) => num(k, 'mixRotate', 1));
    c.mixX = sample(keys, t, 1, (k) => num(k, 'mixX', 1));
    c.mixY = sample(keys, t, 2, (k) => num(k, 'mixY', num(k, 'mixX', 1)));
    c.mixScaleX = sample(keys, t, 3, (k) => num(k, 'mixScaleX', 1));
    c.mixScaleY = sample(keys, t, 4, (k) => num(k, 'mixScaleY', num(k, 'mixScaleX', 1)));
    c.mixShearY = sample(keys, t, 5, (k) => num(k, 'mixShearY', 1));
  }
  for (const [name, tls] of Object.entries((anim as any).path ?? {}) as [string, Record<string, Key[]>][]) {
    const c = sk.path.find((k) => k.data.name === name);
    if (!c) continue;
    const first = (keys?: Key[]) => !!keys?.length && t >= Math.fround(keys[0].time ?? 0);
    if (first(tls.position)) c.position = sample(tls.position, t, 0, (k) => num(k, 'value', 0));
    if (first(tls.spacing)) c.spacing = sample(tls.spacing, t, 0, (k) => num(k, 'value', 0));
    if (first(tls.mix)) {
      c.mixRotate = sample(tls.mix, t, 0, (k) => num(k, 'mixRotate', 1));
      c.mixX = sample(tls.mix, t, 1, (k) => num(k, 'mixX', 1));
      c.mixY = sample(tls.mix, t, 2, (k) => num(k, 'mixY', num(k, 'mixX', 1)));
    }
  }
  for (const [name, tls] of Object.entries(anim.physics ?? {})) {
    // An empty name keys every physics constraint at once.
    const targets = name === '' ? sk.physics : sk.physics.filter((k) => k.data.name === name);
    for (const c of targets) for (const prop of ['inertia', 'strength', 'damping', 'mass', 'wind', 'gravity', 'mix'] as const) {
      // The all-constraints timeline only drives properties a constraint marks as global.
      if (name === '' && !c.data.global[prop]) continue;
      const keys = (tls as Record<string, Key[]>)[prop];
      if (!keys?.length || t < Math.fround(keys[0].time ?? 0)) continue;
      if (prop === 'mass') c.massInverse = 1 / sample(keys, t, 0, (k) => num(k, 'value', 1));
      else c[prop] = sample(keys, t, 0, (k) => num(k, 'value', 0));
    }
  }
  for (const [name, tls] of Object.entries(anim.slider ?? {})) {
    const c = sk.slider.find((k) => k.data.name === name);
    if (!c) continue;
    const first = (keys?: Key[]) => !!keys?.length && t >= Math.fround(keys[0].time ?? 0);
    // The 4.3 reader's default for a key without a value is 1.
    if (first(tls.time)) c.time = sample(tls.time, t, 0, (k) => num(k, 'value', 1));
    if (first(tls.mix)) c.mix = sample(tls.mix, t, 0, (k) => num(k, 'value', 1));
  }
  const skinNames = new Set(['default', ...sk.activeSkins]);
  for (const [skin, slots] of Object.entries(anim.attachments ?? {})) {
    if (!skinNames.has(skin)) continue;
    for (const [slotName, atts] of Object.entries(slots)) {
      const s = sk.slotByName.get(slotName);
      if (!s || !s.attachmentName) continue;
      const m = sk.attachment(s);
      const mt = (m as any)?.type;
      // Flip-book frame for a sequence attachment.
      const seq = (m as any)?.sequence as SequenceData | undefined;
      const seqKeys = seq && atts[(m as { timelineKey?: string }).timelineKey ?? s.attachmentName]?.sequence as Key[] | undefined;
      if (seq && seqKeys?.length) s.sequenceIndex = seqIndexAt(seqKeys, t, seq.count);
      if (!isMesh(m) && mt !== 'path' && mt !== 'boundingbox' && mt !== 'clipping') continue;
      // A linked mesh that inherits timelines takes its parent's deform keys.
      const keys = atts[(m as { timelineKey?: string }).timelineKey ?? s.attachmentName]?.deform;
      if (!keys?.length) continue;
      if (t < Math.fround(keys[0].time ?? 0)) continue;
      s.deform = sampleDeform(keys, t, isMesh(m) ? deformLength(m) : mt === 'path' ? pathDeformLength(sk.pathOf(m as object)) : shapeDeformLength(m as any));
    }
  }
  if (anim.drawOrder?.length) {
    const i = keyBefore(anim.drawOrder, t);
    if (i >= 0) sk.drawOrder = drawOrderFromOffsets(sk.slots, anim.drawOrder[i].offsets);
  }
}

/** Interpolated deform deltas. Deform curves are 0..1 percentages (one channel). */
export function sampleDeform(keys: Key[], t: number, len: number): number[] {
  const full = (k: Key) => {
    const out = new Array(len).fill(0), vs = (k.vertices as number[] | undefined) ?? [], off = (k.offset as number | undefined) ?? 0;
    for (let i = 0; i < vs.length && off + i < len; i++) out[off + i] = vs[i];
    return out;
  };
  const time = (k: Key) => Math.fround(k.time ?? 0);
  if (t <= time(keys[0])) return full(keys[0]);
  if (t >= time(keys[keys.length - 1])) return full(keys[keys.length - 1]);
  let i = 0;
  while (i < keys.length - 2 && time(keys[i + 1]) <= t) i++;
  const a = keys[i], b = keys[i + 1], va = full(a);
  if (a.curve === 'stepped') return va;
  const t0 = time(a), t1 = time(b), vb = full(b);
  let pct = (t - t0) / (t1 - t0 || 1);
  if (Array.isArray(a.curve) && a.curve.length >= 4) pct = runtimeBezier(t0, 0, a.curve[0], a.curve[1], a.curve[2], a.curve[3], t1, 1, t);
  return va.map((v, j) => v + (vb[j] - v) * pct);
}

export function drawOrderFromOffsets(slots: Slot[], offsets?: { slot: string; offset: number }[]): Slot[] {
  if (!offsets?.length) return slots.slice();
  const n = slots.length, out: (Slot | null)[] = new Array(n).fill(null), unchanged: Slot[] = [];
  const moved = new Map(offsets.map((o) => [o.slot, o.offset]));
  for (const s of slots) {
    const off = moved.get(s.data.name);
    if (off === undefined) unchanged.push(s);
    else { const idx = Math.max(0, Math.min(n - 1, s.index + off)); if (!out[idx]) out[idx] = s; else unchanged.push(s); }
  }
  let u = 0;
  for (let i = 0; i < n; i++) if (!out[i]) out[i] = unchanged[u++] ?? null;
  return out.filter((s): s is Slot => !!s);
}

/** Inverse of drawOrderFromOffsets: offsets that turn setup order into the given order. */
export function offsetsFromDrawOrder(setup: string[], order: string[]): { slot: string; offset: number }[] {
  // Slots on a longest increasing run of setup indices stay "unchanged"; the rest get explicit offsets.
  const seq = order.map((n) => setup.indexOf(n));
  const keep = lisMask(seq);
  const out: { slot: string; offset: number }[] = [];
  order.forEach((n, i) => { if (!keep[i]) out.push({ slot: n, offset: i - setup.indexOf(n) }); });
  // Spine's runtimes read offsets in setup order and fail on any other order.
  out.sort((a, b) => setup.indexOf(a.slot) - setup.indexOf(b.slot));
  const fake = setup.map((n, i) => ({ data: { name: n }, index: i }) as unknown as Slot);
  if (drawOrderFromOffsets(fake, out).map((s) => s.data.name).join('\u0000') === order.join('\u0000')) return out;
  return order.flatMap((n, i) => (setup.indexOf(n) === i ? [] : [{ slot: n, offset: i - setup.indexOf(n) }])).sort((a, b) => setup.indexOf(a.slot) - setup.indexOf(b.slot));
}

function lisMask(seq: number[]): boolean[] {
  const n = seq.length, prev = new Array(n).fill(-1), tails: number[] = [];
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[tails[m]] < seq[i]) lo = m + 1; else hi = m; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const mask = new Array(n).fill(false);
  let k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) { mask[k] = true; k = prev[k]; }
  return mask;
}

export { isRegion, isMesh };
