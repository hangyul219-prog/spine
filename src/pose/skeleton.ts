import { defaultSkin, isRegion, parseColor, type AnimationData, type Attachment, type BoneData, type Inherit, type Key, type RegionAttachment, type SlotData, type SpineDoc } from '../model/doc';
import { sample } from './curve';

const RAD = Math.PI / 180;
const cosd = (d: number) => Math.cos(d * RAD);
const sind = (d: number) => Math.sin(d * RAD);

export class Bone {
  x = 0; y = 0; rotation = 0; scaleX = 1; scaleY = 1; shearX = 0; shearY = 0;
  a = 1; b = 0; c = 0; d = 1; worldX = 0; worldY = 0;
  children: Bone[] = [];
  constructor(public data: BoneData, public parent: Bone | null, public index: number) {}

  setToSetup() {
    const d = this.data;
    this.x = d.x ?? 0; this.y = d.y ?? 0; this.rotation = d.rotation ?? 0;
    this.scaleX = d.scaleX ?? 1; this.scaleY = d.scaleY ?? 1;
    this.shearX = d.shearX ?? 0; this.shearY = d.shearY ?? 0;
  }

  /** World transform from the local pose; follows Spine's inherit modes. */
  updateWorld(rootX = 0, rootY = 0) {
    const { x, y, rotation: r, scaleX: sx, scaleY: sy, shearX: hx, shearY: hy } = this;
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
    const inherit: Inherit = this.data.inherit ?? 'normal';
    switch (inherit) {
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
        if (inherit === 'noScale' && pa * pd - pb * pc < 0) s = -s;
        const rr = Math.PI / 2 + Math.atan2(zc, za);
        const zb = Math.cos(rr) * s, zd = Math.sin(rr) * s;
        const a = cosd(hx) * sx, b = cosd(90 + hy) * sy, c = sind(hx) * sx, d = sind(90 + hy) * sy;
        this.a = za * a + zb * c; this.b = za * b + zb * d;
        this.c = zc * a + zd * c; this.d = zc * b + zd * d;
        return;
      }
    }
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
}

export class Slot {
  color = [1, 1, 1, 1];
  attachmentName: string | null = null;
  constructor(public data: SlotData, public bone: Bone, public index: number) {}
  setToSetup() {
    parseColor(this.data.color, this.color);
    this.attachmentName = this.data.attachment ?? null;
  }
}

export class Skeleton {
  bones: Bone[] = [];
  slots: Slot[] = [];
  drawOrder: Slot[] = [];
  boneByName = new Map<string, Bone>();
  slotByName = new Map<string, Slot>();
  x = 0; y = 0;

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
    this.setToSetup();
  }

  setToSetup() {
    for (const b of this.bones) b.setToSetup();
    for (const s of this.slots) s.setToSetup();
    this.drawOrder = this.slots.slice();
  }

  updateWorld() { for (const b of this.bones) b.updateWorld(this.x, this.y); }

  attachment(slot: Slot): Attachment | undefined {
    if (!slot.attachmentName) return undefined;
    return defaultSkin(this.doc).attachments![slot.data.name]?.[slot.attachmentName];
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

const num = (k: Key, f: string, d: number) => (typeof k[f] === 'number' ? (k[f] as number) : d);

export function animationDuration(anim: AnimationData | undefined): number {
  let end = 0;
  const scan = (group?: Record<string, Record<string, Key[] | undefined>>) => {
    for (const tl of Object.values(group ?? {})) for (const keys of Object.values(tl)) if (Array.isArray(keys)) for (const k of keys) end = Math.max(end, k.time ?? 0);
  };
  scan(anim?.bones as any); scan(anim?.slots as any);
  return end;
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
    if (scale?.length) {
      b.scaleX *= sample(scale, t, 0, (k) => num(k, 'x', 1));
      b.scaleY *= sample(scale, t, 1, (k) => num(k, 'y', 1));
    }
    if (shear?.length) {
      b.shearX += sample(shear, t, 0, (k) => num(k, 'x', 0));
      b.shearY += sample(shear, t, 1, (k) => num(k, 'y', 0));
    }
  }
  for (const [name, tls] of Object.entries(anim.slots ?? {})) {
    const s = sk.slotByName.get(name);
    if (!s) continue;
    const att = tls.attachment;
    if (att?.length) {
      let i = -1;
      for (let j = 0; j < att.length; j++) if ((att[j].time ?? 0) <= t) i = j;
      if (i >= 0) s.attachmentName = (att[i].name as string | null) ?? null;
    }
    const rgba = tls.rgba;
    if (rgba?.length) {
      const cols = rgba.map((k) => parseColor(k.color as string));
      for (let ch = 0; ch < 4; ch++) s.color[ch] = sample(rgba, t, ch, (k) => cols[rgba.indexOf(k)][ch]);
    }
  }
}

export { isRegion };
