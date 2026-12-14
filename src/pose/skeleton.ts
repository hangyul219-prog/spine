import {
  getAttachment, resolveLinked, isMesh, isRegion, isWeighted, parseColor,
  type AnimationData, type Attachment, type BoneData, type IkData, type Inherit, type Key,
  type MeshAttachment, type PhysicsData, type RegionAttachment, type SlotData, type SpineDoc,
} from '../model/doc';
import { bezierAt, sample } from './curve';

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
  constructor(public data: BoneData, public parent: Bone | null, public index: number) {}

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

  /** World transform from the applied pose; follows Spine's inherit modes. */
  updateWorld(rootX = 0, rootY = 0) {
    const { ax: x, ay: y, arotation: r, ascaleX: sx, ascaleY: sy, ashearX: hx, ashearY: hy } = this;
    const p = this.parent;
    const la = cosd(r + hx) * sx, lb = cosd(r + 90 + hy) * sy, lc = sind(r + hx) * sx, ld = sind(r + 90 + hy) * sy;
    if (!p) {
      this.a = la; this.b = lb; this.c = lc; this.d = ld;
      this.worldX = x + rootX; this.worldY = y + rootY;
      return;
    }
    let pa = p.a, pb = p.b, pc = p.c, pd = p.d;
    this.worldX = pa * x + pb * y + p.worldX;
    this.worldY = pc * x + pd * y + p.worldY;
    switch (this.inherit) {
      case 'normal':
        this.a = pa * la + pb * lc; this.b = pa * lb + pb * ld;
        this.c = pc * la + pd * lc; this.d = pc * lb + pd * ld;
        return;
      case 'onlyTranslation':
        this.a = la; this.b = lb; this.c = lc; this.d = ld;
        return;
      case 'noRotationOrReflection': {
        let s = pa * pa + pc * pc, prx: number;
        if (s > 1e-4) {
          s = Math.abs(pa * pd - pb * pc) / s;
          pb = pc * s; pd = pa * s;
          prx = Math.atan2(pc, pa) / RAD;
        } else {
          pa = 0; pc = 0;
          prx = 90 - Math.atan2(pd, pb) / RAD;
        }
        const rx = r + hx - prx, ry = r + hy - prx + 90;
        const a = cosd(rx) * sx, b = cosd(ry) * sy, c = sind(rx) * sx, d = sind(ry) * sy;
        this.a = pa * a - pb * c; this.b = pa * b - pb * d;
        this.c = pc * a + pd * c; this.d = pc * b + pd * d;
        return;
      }
      case 'noScale':
      case 'noScaleOrReflection': {
        const cos = cosd(r), sin = sind(r);
        let za = pa * cos + pb * sin, zc = pc * cos + pd * sin;
        let s = Math.hypot(za, zc);
        if (s > 1e-5) s = 1 / s;
        za *= s; zc *= s;
        s = Math.hypot(za, zc);
        if (this.inherit === 'noScale' && pa * pd - pb * pc < 0) s = -s;
        const rr = Math.PI / 2 + Math.atan2(zc, za);
        const zb = Math.cos(rr) * s, zd = Math.sin(rr) * s;
        const a = cosd(hx) * sx, b = cosd(90 + hy) * sy, c = sind(hx) * sx, d = sind(90 + hy) * sy;
        this.a = za * a + zb * c; this.b = za * b + zb * d;
        this.c = zc * a + zd * c; this.d = zc * b + zd * d;
        return;
      }
    }
  }

  updateSubtree(rootX: number, rootY: number) {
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
  constructor(public data: SlotData, public bone: Bone, public index: number) {}
  setToSetup() {
    parseColor(this.data.color, this.color);
    this.attachmentName = this.data.attachment ?? null;
    this.deform = null;
  }
}

export class IkConstraint {
  mix = 1; softness = 0; bendDir = 1; compress = false; stretch = false;
  constructor(public data: IkData, public bones: Bone[], public target: Bone) {}
  setToSetup() {
    const d = this.data;
    this.mix = d.mix ?? 1; this.softness = d.softness ?? 0; this.bendDir = d.bendPositive === false ? -1 : 1;
    this.compress = !!d.compress; this.stretch = !!d.stretch;
  }
}

/** A light spring per physics constraint: a preview that follows the bone's world motion. */
export class PhysicsConstraint {
  ox = 0; oy = 0; vx = 0; vy = 0; lastX = NaN; lastY = NaN;
  mix = 1; inertia = 1; strength = 100; damping = 1; mass = 1; wind = 0; gravity = 0;
  constructor(public data: PhysicsData, public bone: Bone) {}
  setToSetup() {
    const d = this.data;
    this.mix = d.mix ?? 1; this.inertia = d.inertia ?? 1; this.strength = d.strength ?? 100; this.damping = d.damping ?? 1;
    this.mass = d.mass ?? 1; this.wind = d.wind ?? 0; this.gravity = d.gravity ?? 0;
  }
  reset() { this.ox = this.oy = this.vx = this.vy = 0; this.lastX = this.lastY = NaN; }
}

export class Skeleton {
  bones: Bone[] = [];
  slots: Slot[] = [];
  drawOrder: Slot[] = [];
  ik: IkConstraint[] = [];
  physics: PhysicsConstraint[] = [];
  boneByName = new Map<string, Bone>();
  slotByName = new Map<string, Slot>();
  skin: string | null = null;
  x = 0; y = 0;
  /** Seconds to advance physics on the next updateWorld; 0 holds the springs still. */
  physicsDelta = 0;

  constructor(public doc: SpineDoc) {
    for (const bd of doc.bones) {
      const parent = bd.parent ? this.boneByName.get(bd.parent) ?? null : null;
      const b = new Bone(bd, parent, this.bones.length);
      parent?.children.push(b);
      this.bones.push(b);
      this.boneByName.set(bd.name, b);
    }
    for (const sd of doc.slots ?? []) {
      const bone = this.boneByName.get(sd.bone) ?? this.bones[0];
      const s = new Slot(sd, bone, this.slots.length);
      this.slots.push(s);
      this.slotByName.set(sd.name, s);
    }
    for (const d of doc.ik ?? []) {
      const bones = d.bones.map((n) => this.boneByName.get(n)).filter((b): b is Bone => !!b);
      const target = this.boneByName.get(d.target);
      if (bones.length && target) this.ik.push(new IkConstraint(d, bones, target));
    }
    for (const d of doc.physics ?? []) {
      const b = this.boneByName.get(d.bone);
      if (b) this.physics.push(new PhysicsConstraint(d, b));
    }
    this.setToSetup();
  }

  setToSetup() {
    for (const b of this.bones) b.setToSetup();
    for (const s of this.slots) s.setToSetup();
    for (const c of this.ik) c.setToSetup();
    for (const c of this.physics) c.setToSetup();
    this.drawOrder = this.slots.slice();
  }

  /** Builds world transforms, then applies constraints in their order. */
  updateWorld() {
    for (const b of this.bones) b.resetApplied();
    for (const b of this.bones) b.updateWorld(this.x, this.y);
    const cons: { order: number; run: () => void }[] = [];
    for (const c of this.ik) cons.push({ order: c.data.order ?? 0, run: () => this.solveIk(c) });
    for (const c of this.physics) cons.push({ order: c.data.order ?? 0, run: () => this.stepPhysics(c) });
    cons.sort((p, q) => p.order - q.order);
    for (const c of cons) c.run();
    this.physicsDelta = 0;
  }

  private solveIk(c: IkConstraint) {
    if (c.mix === 0) return;
    const tx = c.target.worldX, ty = c.target.worldY;
    if (c.bones.length === 1) {
      aimBone(c.bones[0], tx, ty, c.mix, c.compress, c.stretch, !!c.data.uniform);
      c.bones[0].updateSubtree(this.x, this.y);
      return;
    }
    const [p, ch] = c.bones;
    if (Math.hypot(ch.worldX - p.worldX, ch.worldY - p.worldY) < 1e-4 || (ch.data.length ?? 0) * ch.worldScaleX < 1e-4) {
      aimBone(p, tx, ty, c.mix, false, false, false);
      p.updateSubtree(this.x, this.y);
      return;
    }
    const dx = tx - p.worldX, dy = ty - p.worldY, d = Math.hypot(dx, dy);
    let L1 = Math.hypot(ch.worldX - p.worldX, ch.worldY - p.worldY), L2 = (ch.data.length ?? 0) * ch.worldScaleX;
    if (c.stretch && d > L1 + L2) {
      const s = (d / (L1 + L2) - 1) * c.mix + 1;
      p.ascaleX *= s; p.updateSubtree(this.x, this.y);
      L1 = Math.hypot(ch.worldX - p.worldX, ch.worldY - p.worldY); L2 = (ch.data.length ?? 0) * ch.worldScaleX;
    }
    const dc = Math.min(Math.max(d, Math.abs(L1 - L2) + 1e-4), L1 + L2 - 1e-4);
    const cos = Math.max(-1, Math.min(1, (L1 * L1 + dc * dc - L2 * L2) / (2 * L1 * dc)));
    const reflect = p.det < 0 ? -1 : 1;
    const desired = Math.atan2(dy, dx) / RAD - c.bendDir * reflect * Math.acos(cos) / RAD;
    const current = Math.atan2(ch.worldY - p.worldY, ch.worldX - p.worldX) / RAD;
    const pSign = p.parent && p.parent.det < 0 ? -1 : 1;
    p.arotation += wrap180(desired - current) * c.mix * pSign;
    p.updateSubtree(this.x, this.y);
    aimBone(ch, tx, ty, c.mix, false, false, false);
    ch.updateSubtree(this.x, this.y);
  }

  private stepPhysics(c: PhysicsConstraint) {
    const b = c.bone, d = c.data, dt = this.physicsDelta;
    if (Number.isNaN(c.lastX)) { c.lastX = b.worldX; c.lastY = b.worldY; }
    if (dt > 0) {
      const steps = Math.min(8, Math.max(1, Math.ceil(dt * (d.fps ?? 60))));
      const h = dt / steps;
      c.ox -= (b.worldX - c.lastX) * c.inertia; c.oy -= (b.worldY - c.lastY) * c.inertia;
      const k = c.strength, damp = Math.max(0, 1 - c.damping * 6 * h), inv = 1 / (c.mass || 1);
      for (let i = 0; i < steps; i++) {
        c.vx += (-k * c.ox + c.wind * 100) * inv * h;
        c.vy += (-k * c.oy - c.gravity * 100) * inv * h;
        c.vx *= damp; c.vy *= damp;
        c.ox += c.vx * h; c.oy += c.vy * h;
      }
      const lim = d.limit ?? 5000;
      c.ox = Math.max(-lim, Math.min(lim, c.ox)); c.oy = Math.max(-lim, Math.min(lim, c.oy));
    }
    c.lastX = b.worldX; c.lastY = b.worldY;
    const mx = (d.x ?? 0) * c.mix, my = (d.y ?? 0) * c.mix, mr = (d.rotate ?? 0) * c.mix;
    if (mx || my) {
      const p = b.parent, wx = b.worldX + c.ox * mx, wy = b.worldY + c.oy * my;
      const [lx, ly] = p ? p.worldToLocal(wx, wy) : [wx - this.x, wy - this.y];
      b.ax = lx; b.ay = ly;
    }
    if (mr) {
      const [tx, ty] = b.tip();
      const ang = Math.atan2(ty - b.worldY + c.oy, tx - b.worldX + c.ox) - Math.atan2(ty - b.worldY, tx - b.worldX);
      b.arotation += wrap180(ang / RAD) * mr;
    }
    if (mx || my || mr) b.updateSubtree(this.x, this.y);
  }

  attachment(slot: Slot): Attachment | undefined {
    if (!slot.attachmentName) return undefined;
    const a = getAttachment(this.doc, this.skin, slot.data.name, slot.attachmentName);
    return resolveLinked(this.doc, this.skin, slot.data.name, slot.attachmentName, a);
  }

  resetPhysics() { for (const c of this.physics) c.reset(); }
}

/** Rotates (and optionally stretches) one bone so its x axis points at a world point. */
function aimBone(bone: Bone, tx: number, ty: number, mix: number, compress: boolean, stretch: boolean, uniform: boolean) {
  const p = bone.parent;
  let lx: number, ly: number;
  if (p) [lx, ly] = p.worldToLocal(tx, ty);
  else { lx = tx - (bone.worldX - bone.ax); ly = ty - (bone.worldY - bone.ay); }
  lx -= bone.ax; ly -= bone.ay;
  let rot = Math.atan2(ly, lx) / RAD - bone.ashearX - bone.arotation;
  if (bone.ascaleX < 0) rot += 180;
  bone.arotation += wrap180(rot) * mix;
  if (compress || stretch) {
    const b = (bone.data.length ?? 0) * bone.ascaleX, dd = Math.hypot(lx, ly);
    if (b > 1e-4 && ((compress && dd < b) || (stretch && dd > b))) {
      const s = (dd / b - 1) * mix + 1;
      bone.ascaleX *= s;
      if (uniform) bone.ascaleY *= s;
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

/** Number of deform values a mesh takes: 2 per vertex, or 2 per bone influence when weighted. */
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
  scan(anim?.bones); scan(anim?.slots); scan(anim?.ik); scan(anim?.physics);
  for (const skin of Object.values(anim?.attachments ?? {})) for (const slot of Object.values(skin)) scan(slot);
  for (const k of anim?.drawOrder ?? []) end = Math.max(end, k.time ?? 0);
  for (const k of anim?.events ?? []) end = Math.max(end, k.time ?? 0);
  return end;
}

/** Index of the last key at or before t, or -1. */
export function keyBefore(keys: { time?: number }[], t: number): number {
  let i = -1;
  for (let j = 0; j < keys.length; j++) if ((keys[j].time ?? 0) <= t + 1e-9) i = j;
  return i;
}

/** Poses the skeleton from setup + animation at time t (full replace, alpha 1). */
export function applyAnimation(sk: Skeleton, anim: AnimationData | undefined, t: number) {
  sk.setToSetup();
  if (!anim) return;
  for (const [name, tls] of Object.entries(anim.bones ?? {})) {
    const b = sk.boneByName.get(name);
    if (!b) continue;
    const { rotate, translate, scale, shear } = tls;
    if (rotate?.length) b.rotation += sample(rotate, t, 0, (k) => num(k, 'value', 0));
    if (translate?.length) {
      b.x += sample(translate, t, 0, (k) => num(k, 'x', 0));
      b.y += sample(translate, t, 1, (k) => num(k, 'y', 0));
    }
    const one = (keys: Key[] | undefined, d: number) => (keys?.length ? sample(keys, t, 0, (k) => num(k, 'value', d)) : d);
    b.x += one(tls.translatex, 0); b.y += one(tls.translatey, 0);
    if (scale?.length) {
      b.scaleX *= sample(scale, t, 0, (k) => num(k, 'x', 1));
      b.scaleY *= sample(scale, t, 1, (k) => num(k, 'y', 1));
    }
    b.scaleX *= one(tls.scalex, 1); b.scaleY *= one(tls.scaley, 1);
    if (shear?.length) {
      b.shearX += sample(shear, t, 0, (k) => num(k, 'x', 0));
      b.shearY += sample(shear, t, 1, (k) => num(k, 'y', 0));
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
    const rgba = tls.rgba ?? tls.rgb;
    if (rgba?.length) {
      const cols = rgba.map((k) => parseColor(k.color as string));
      const n = tls.rgba ? 4 : 3;
      for (let ch = 0; ch < n; ch++) s.color[ch] = sample(rgba, t, ch, (k) => cols[rgba.indexOf(k)][ch]);
    }
    const alpha = tls.alpha;
    if (alpha?.length) s.color[3] = sample(alpha, t, 0, (k) => num(k, 'value', 1));
  }
  for (const [name, keys] of Object.entries(anim.ik ?? {})) {
    const c = sk.ik.find((k) => k.data.name === name);
    if (!c || !keys.length) continue;
    c.mix = sample(keys, t, 0, (k) => num(k, 'mix', 1));
    c.softness = sample(keys, t, 1, (k) => num(k, 'softness', 0));
    const i = Math.max(0, keyBefore(keys, t));
    c.bendDir = keys[i].bendPositive === false ? -1 : 1;
    c.compress = !!keys[i].compress; c.stretch = !!keys[i].stretch;
  }
  for (const [name, tls] of Object.entries(anim.physics ?? {})) {
    const c = sk.physics.find((k) => k.data.name === name);
    if (!c) continue;
    for (const prop of ['inertia', 'strength', 'damping', 'mass', 'wind', 'gravity', 'mix'] as const) {
      const keys = tls[prop];
      if (keys?.length) c[prop] = sample(keys, t, 0, (k) => num(k, 'value', c[prop]));
    }
  }
  const skinName = sk.skin ?? 'default';
  for (const [skin, slots] of Object.entries(anim.attachments ?? {})) {
    if (skin !== skinName && skin !== 'default') continue;
    for (const [slotName, atts] of Object.entries(slots)) {
      const s = sk.slotByName.get(slotName);
      if (!s || !s.attachmentName) continue;
      const m = sk.attachment(s);
      if (!isMesh(m)) continue;
      // A linked mesh that inherits timelines takes its parent's deform keys.
      const keys = atts[(m as { timelineKey?: string }).timelineKey ?? s.attachmentName]?.deform;
      if (!keys?.length) continue;
      s.deform = sampleDeform(keys, t, deformLength(m));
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
  const time = (k: Key) => k.time ?? 0;
  if (t <= time(keys[0])) return full(keys[0]);
  if (t >= time(keys[keys.length - 1])) return full(keys[keys.length - 1]);
  let i = 0;
  while (i < keys.length - 2 && time(keys[i + 1]) <= t) i++;
  const a = keys[i], b = keys[i + 1], va = full(a);
  if (a.curve === 'stepped') return va;
  const t0 = time(a), t1 = time(b), vb = full(b);
  let pct = (t - t0) / (t1 - t0 || 1);
  if (Array.isArray(a.curve) && a.curve.length >= 4) pct = bezierAt(t0, 0, a.curve[0], a.curve[1], a.curve[2], a.curve[3], t1, 1, t);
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
  const fake = setup.map((n, i) => ({ data: { name: n }, index: i }) as unknown as Slot);
  if (drawOrderFromOffsets(fake, out).map((s) => s.data.name).join('\u0000') === order.join('\u0000')) return out;
  return order.flatMap((n, i) => (setup.indexOf(n) === i ? [] : [{ slot: n, offset: i - setup.indexOf(n) }]));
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
