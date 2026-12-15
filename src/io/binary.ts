// Spine binary skeletons (.skel), 2.1 and 3.7 through 4.2.
// Each version is read into that version's own JSON shape and written from it, so importJson and
// exportJson do every upgrade and downgrade, exactly as they do for .json files.

import { readSkel21, writeSkel21 } from './binary21';
import { importJson, parseVersion } from './versions';

const INHERIT = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'];
const BLEND = ['normal', 'additive', 'multiply', 'screen'];
const POSITION = ['fixed', 'percent'];
const SPACING = ['length', 'fixed', 'percent', 'proportional'];
const ROTATE = ['tangent', 'chain', 'chainScale'];
const SEQ_MODE = ['hold', 'once', 'loop', 'pingpong', 'onceReverse', 'loopReverse', 'pingpongReverse'];
const ATT_TYPES = ['region', 'boundingbox', 'mesh', 'linkedmesh', 'path', 'point', 'clipping'];
const BONE_TL4 = ['rotate', 'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley', 'shear', 'shearx', 'sheary', 'inherit'];
const BONE_TL3 = ['rotate', 'translate', 'scale', 'shear'];
const SLOT_TL4 = ['attachment', 'rgba', 'rgb', 'rgba2', 'rgb2', 'alpha'];
const SLOT_TL3 = ['attachment', 'color', 'twoColor'];
const PATH_TL = ['position', 'spacing', 'mix'];
const PHYS_TL: [number, string][] = [[0, 'inertia'], [1, 'strength'], [2, 'damping'], [4, 'mass'], [5, 'wind'], [6, 'gravity'], [7, 'mix'], [8, 'reset']];
const PHYS_GLOBAL = ['inertia', 'strength', 'damping', 'mass', 'wind', 'gravity', 'mix'];

/** Shortest decimal that reads back as the same 32-bit float, so files round-trip exactly. */
export const round = (v: number) => {
  const f = Math.fround(v);
  if (!isFinite(f)) return f;
  for (let p = 1; p < 10; p++) { const d = +f.toPrecision(p); if (Math.fround(d) === f) return d; }
  return f;
};
const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
const hex6 = (v: number) => (v & 0xffffff).toString(16).padStart(6, '0');
const fromHex = (s: unknown, def: number) => {
  if (typeof s !== 'string' || !s) return def;
  const h = s.length === 6 ? s + 'ff' : s.padEnd(8, 'f');
  return parseInt(h.slice(0, 8), 16) | 0;
};
const rgbHex = (s: unknown, def: number) => (typeof s === 'string' && s ? parseInt(s.slice(0, 6).padEnd(6, '0'), 16) & 0xffffff : def);
const size = (o: object) => Object.keys(o).length;
const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const ent = <T>(o: Record<string, T> | undefined | null) => Object.entries(o ?? {}) as [string, T][];
const countWeighted = (v: number[]) => { let n = 0; for (let i = 0; i < v.length; i += 1 + v[i] * 4) n++; return n; };

/** Version code: 307, 308, 400, 401, 402. */
type Code = number;
const code = (v: string): Code => { const p = parseVersion(v); return p ? p[0] * 100 + p[1] : 0; };
const FULL: Record<number, string> = { 307: '3.7.94', 308: '3.8.99', 400: '4.0.64', 401: '4.1.24', 402: '4.2.43', 403: '4.3.00' };
/** Versions this module reads and writes as binary. */
export const SKEL_VERSIONS = ['4.3', '4.2', '4.1', '4.0', '3.8', '3.7', '2.1'] as const;

// ---------------------------------------------------------------- reading

class In {
  i = 0;
  strings: string[] = [];
  private dv: DataView;
  constructor(private b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  private need(n: number) { if (this.i + n > this.b.length) throw new Error('파일이 중간에 끊겼어요.'); }
  ubyte() { this.need(1); return this.b[this.i++]; }
  sbyte() { this.need(1); return this.dv.getInt8(this.i++); }
  bool() { return this.ubyte() !== 0; }
  i16() { this.need(2); const v = this.dv.getInt16(this.i); this.i += 2; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.i); this.i += 4; return v; }
  f32() { this.need(4); const v = this.dv.getFloat32(this.i); this.i += 4; return round(v); }
  varint(positive = true) {
    let b = this.ubyte(), r = b & 0x7f;
    if (b & 0x80) { b = this.ubyte(); r |= (b & 0x7f) << 7;
      if (b & 0x80) { b = this.ubyte(); r |= (b & 0x7f) << 14;
        if (b & 0x80) { b = this.ubyte(); r |= (b & 0x7f) << 21;
          if (b & 0x80) { b = this.ubyte(); r |= (b & 0x7f) << 28; } } } }
    return positive ? r : ((r >>> 1) ^ -(r & 1));
  }
  str(): string | null {
    const n = this.varint();
    if (n === 0) return null;
    if (n === 1) return '';
    this.need(n - 1);
    const s = new TextDecoder().decode(this.b.subarray(this.i, this.i + n - 1));
    this.i += n - 1;
    return s;
  }
  ref(): string | null { const k = this.varint(); return k === 0 ? null : this.strings[k - 1] ?? null; }
}

/** Version string stored in a .skel header, or null when the bytes are not a Spine skeleton. */
export function skelVersion(bytes: Uint8Array): string | null {
  const ok = (s: string | null): s is string => !!s && /^[234]\.\d+/.test(s);
  try { // 4.x: two int32 hash words, then the version.
    const r = new In(bytes); r.i = 8; const v = r.str();
    if (ok(v) && v.startsWith('4.')) return v;
  } catch { /* not 4.x */ }
  try { // 2.x and 3.x: hash string, then the version.
    const r = new In(bytes); r.str(); const v = r.str();
    if (ok(v)) return v;
  } catch { /* not 3.x */ }
  return null;
}

/** Any supported .skel → JSON shaped for the version it was saved in (pass it to importJson). */
export function readSkel(bytes: Uint8Array): any {
  const v = skelVersion(bytes);
  if (!v) throw new Error('스파인 .skel 파일이 아니에요.');
  const c = code(v);
  if (c < 300) return readSkel21(bytes);
  if (c < 307) throw new Error(`스파인 ${v} 바이너리는 못 읽어요. 그 버전은 JSON으로 내보내 주세요.`);
  if (c > 403) throw new Error(`스파인 ${v} 바이너리는 아직 몰라요. 4.3 이하로 내보내 주세요.`);
  return new SkelReader(bytes, c).read();
}

class SkelReader {
  r: In;
  json: any = {};
  bones: string[] = [];
  slots: string[] = [];
  ik: string[] = [];
  transform: string[] = [];
  path: string[] = [];
  physics: string[] = [];
  /** 4.3: every constraint in one list, in order. */
  cons: { name: string; type: string }[] = [];
  sliders = 0; folders = 0;
  skins: any[] = [];
  events: { name: string; audio: boolean; int: number; float: number }[] = [];
  linked: { att: any; skinIndex: number }[] = [];
  ne = false;

  constructor(bytes: Uint8Array, private c: Code) { this.r = new In(bytes); }

  private ref() { return this.c >= 308 ? this.r.ref() : this.r.str(); }
  private set(o: any, key: string, v: number, def = 0) { if (v !== def) o[key] = v; }
  private color(o: any, key: string, v: number) { if (v !== -1) o[key] = hex8(v); }

  read(): any {
    const { r, c } = this;
    const sk: any = {};
    if (c >= 400) {
      const lo = r.i32(), hi = r.i32();
      if (lo || hi) sk.hash = (hi >>> 0).toString(16) + (lo >>> 0).toString(16);
    } else { const h = r.str(); if (h) sk.hash = h; }
    sk.spine = r.str();
    if (c >= 308) { sk.x = r.f32(); sk.y = r.f32(); }
    sk.width = r.f32(); sk.height = r.f32();
    if (c >= 402) this.set(sk, 'referenceScale', r.f32(), 100);
    this.ne = r.bool();
    if (this.ne) {
      sk.fps = r.f32();
      const images = r.str(); if (images) sk.images = images;
      const audio = r.str(); if (audio) sk.audio = audio;
    }
    this.json.skeleton = sk;
    if (c >= 308) for (let n = r.varint(), i = 0; i < n; i++) r.strings.push(r.str() ?? '');

    this.readBones(); this.readSlots();
    if (c >= 403) this.readConstraints43();
    else { this.readIk(); this.readTransform(); this.readPath(); if (c >= 402) this.readPhysics(); }
    this.readSkins();
    this.readEvents();
    const anims: any = {}, animNames: string[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) { const name = r.str() ?? ''; animNames.push(name); anims[name] = this.readAnimation(); }
    if (size(anims)) this.json.animations = anims;
    if (c >= 403) {
      this.cons.forEach((k, i) => { if (k.type === 'slider') { const a = animNames[r.varint()]; const sl = this.json.constraints?.[i]; if (sl && a !== undefined) sl.animation = a; } });
    }
    if (this.folders) this.json['x-notes'] = [`4.3 그리기 순서 폴더 타임라인 ${this.folders}개는 4.2 모델에 없어서 뺐어요.`];
    return this.json;
  }

  private list(names: string[]) { const a: string[] = []; for (let n = this.r.varint(), i = 0; i < n; i++) a.push(names[this.r.varint()]); return a; }

  private readBones() {
    const { r, c } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const b: any = { name: r.str() };
      if (i > 0) b.parent = this.bones[r.varint()];
      this.set(b, 'rotation', r.f32()); this.set(b, 'x', r.f32()); this.set(b, 'y', r.f32());
      this.set(b, 'scaleX', r.f32(), 1); this.set(b, 'scaleY', r.f32(), 1);
      this.set(b, 'shearX', r.f32()); this.set(b, 'shearY', r.f32());
      if (c < 403) this.set(b, 'length', r.f32());
      const mode = c >= 402 ? r.ubyte() : r.varint();
      if (c >= 403) this.set(b, 'length', r.f32()); // 4.3 moved length after inherit
      if (mode) b[c >= 402 ? 'inherit' : 'transform'] = INHERIT[mode];
      if (c >= 308 && r.bool()) b.skin = true;
      if (this.ne) {
        b.color = hex8(r.i32());
        if (c >= 402) {
          const icon = r.str(); if (icon) b.icon = icon;
          if (c >= 403) { r.f32(); r.f32(); } // icon size and rotation
          if (!r.bool()) b.visible = false;
        }
      }
      this.bones.push(b.name); out.push(b);
    }
    this.json.bones = out;
  }

  private readSlots() {
    const { r, c } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const s: any = { name: r.str(), bone: this.bones[r.varint()] };
      this.color(s, 'color', r.i32());
      const dark = r.i32(); if (dark !== -1) s.dark = hex6(dark);
      const att = this.ref(); if (att !== null) s.attachment = att;
      const blend = r.varint(); if (blend) s.blend = BLEND[blend];
      if (c >= 402 && this.ne && !r.bool()) s.visible = false;
      this.slots.push(s.name); out.push(s);
    }
    if (out.length) this.json.slots = out;
  }

  private readIk() {
    const { r, c } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const k: any = { name: r.str(), order: r.varint() };
      if (c >= 402) {
        k.bones = this.list(this.bones); k.target = this.bones[r.varint()];
        const f = r.ubyte();
        if (f & 1) k.skin = true;
        k.bendPositive = !!(f & 2);
        if (f & 4) k.compress = true; if (f & 8) k.stretch = true; if (f & 16) k.uniform = true;
        k.mix = f & 32 ? (f & 64 ? r.f32() : 1) : 0;
        if (f & 128) k.softness = r.f32();
      } else {
        if (c >= 308 && r.bool()) k.skin = true;
        k.bones = this.list(this.bones); k.target = this.bones[r.varint()];
        k.mix = r.f32();
        if (c >= 308) this.set(k, 'softness', r.f32());
        k.bendPositive = r.sbyte() !== -1;
        if (r.bool()) k.compress = true; if (r.bool()) k.stretch = true; if (r.bool()) k.uniform = true;
      }
      this.ik.push(k.name); out.push(k);
    }
    if (out.length) this.json.ik = out;
  }

  private readTransform() {
    const { r, c } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const t: any = { name: r.str(), order: r.varint() };
      if (c >= 402) {
        t.bones = this.list(this.bones); t.target = this.bones[r.varint()];
        let f = r.ubyte();
        if (f & 1) t.skin = true; if (f & 2) t.local = true; if (f & 4) t.relative = true;
        if (f & 8) t.rotation = r.f32(); if (f & 16) t.x = r.f32(); if (f & 32) t.y = r.f32();
        if (f & 64) t.scaleX = r.f32(); if (f & 128) t.scaleY = r.f32();
        f = r.ubyte();
        if (f & 1) t.shearY = r.f32();
        t.mixRotate = f & 2 ? r.f32() : 0; t.mixX = f & 4 ? r.f32() : 0; t.mixY = f & 8 ? r.f32() : 0;
        t.mixScaleX = f & 16 ? r.f32() : 0; t.mixScaleY = f & 32 ? r.f32() : 0; t.mixShearY = f & 64 ? r.f32() : 0;
      } else {
        if (c >= 308 && r.bool()) t.skin = true;
        t.bones = this.list(this.bones); t.target = this.bones[r.varint()];
        if (r.bool()) t.local = true; if (r.bool()) t.relative = true;
        for (const k of ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearY']) this.set(t, k, r.f32());
        if (c >= 400) { for (const k of ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']) t[k] = r.f32(); }
        else { for (const k of ['rotateMix', 'translateMix', 'scaleMix', 'shearMix']) t[k] = r.f32(); }
      }
      this.transform.push(t.name); out.push(t);
    }
    if (out.length) this.json.transform = out;
  }

  private readPath() {
    const { r, c } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const p: any = { name: r.str(), order: r.varint() };
      if (c >= 308 && r.bool()) p.skin = true;
      p.bones = this.list(this.bones); p.target = this.slots[r.varint()];
      if (c >= 402) {
        const f = r.ubyte();
        p.positionMode = POSITION[f & 1]; p.spacingMode = SPACING[(f >> 1) & 3]; p.rotateMode = ROTATE[(f >> 3) & 3];
        if (f & 128) p.rotation = r.f32();
      } else {
        p.positionMode = POSITION[r.varint()]; p.spacingMode = SPACING[r.varint()]; p.rotateMode = ROTATE[r.varint()];
        this.set(p, 'rotation', r.f32());
      }
      p.position = r.f32(); p.spacing = r.f32();
      if (c >= 400) { p.mixRotate = r.f32(); p.mixX = r.f32(); p.mixY = r.f32(); } else { p.rotateMix = r.f32(); p.translateMix = r.f32(); }
      this.path.push(p.name); out.push(p);
    }
    if (out.length) this.json.path = out;
  }

  private readPhysics() {
    const { r } = this;
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const p: any = { name: r.str(), order: r.varint(), bone: this.bones[r.varint()] };
      let f = r.ubyte();
      if (f & 1) p.skin = true;
      if (f & 2) p.x = r.f32(); if (f & 4) p.y = r.f32(); if (f & 8) p.rotate = r.f32();
      if (f & 16) p.scaleX = r.f32(); if (f & 32) p.shearX = r.f32();
      p.limit = f & 64 ? r.f32() : 5000;
      p.fps = r.ubyte();
      p.inertia = r.f32(); p.strength = r.f32(); p.damping = r.f32();
      if (f & 128) p.mass = round(1 / r.f32());
      p.wind = r.f32(); p.gravity = r.f32();
      f = r.ubyte();
      PHYS_GLOBAL.forEach((k, j) => { if (f & (1 << j)) p[k + 'Global'] = true; });
      p.mix = f & 128 ? r.f32() : 1;
      this.physics.push(p.name); out.push(p);
    }
    if (out.length) this.json.physics = out;
  }

  private conName(i: number, kind: 'ik' | 'transform' | 'path' | 'physics') { return this.c >= 403 ? this.cons[i]?.name ?? '' : this[kind][i]; }

  /** Spine 4.3: one ordered constraint list, written the way 4.3 JSON keeps it (importJson turns it into 4.2 lists). */
  private readConstraints43() {
    const { r, ne } = this;
    const PROP = ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'];
    const out: any[] = [];
    for (let n = r.varint(), i = 0; i < n; i++) {
      const name = r.str() ?? '', kind = r.ubyte();
      const c: any = { name };
      if (kind === 0) { // ik
        c.type = 'ik';
        c.bones = this.list(this.bones); c.target = this.bones[r.varint()];
        const f = r.ubyte();
        if (f & 1) c.skin = true;
        if (f & 2) c.scaleY = ['none', 'uniform', 'volume'][r.ubyte()] ?? 'none';
        if (f & 4) c.bendPositive = false;
        if (f & 8) c.compress = true;
        if (f & 16) c.stretch = true;
        c.mix = f & 32 ? (f & 64 ? r.f32() : 1) : 0;
        if (f & 128) c.softness = r.f32();
      } else if (kind === 2) { // transform
        c.type = 'transform';
        c.bones = this.list(this.bones); c.source = this.bones[r.varint()];
        let f = r.ubyte();
        if (f & 1) c.skin = true;
        if (f & 2) c.localSource = true;
        if (f & 4) c.localTarget = true;
        if (f & 8) c.additive = true;
        if (f & 16) c.clamp = true;
        const props: any = {};
        for (let pn = f >> 5, j = 0; j < pn; j++) {
          const from = PROP[r.ubyte()];
          const entry: any = { to: {} };
          const off = r.f32(); if (off) entry.offset = off;
          for (let tn = r.ubyte(), t = 0; t < tn; t++) {
            const to = PROP[r.ubyte()];
            const e: any = {}; const o = r.f32(), max = r.f32(), sc = r.f32();
            if (o) e.offset = o; e.max = max; if (sc !== 1) e.scale = sc;
            if (to) entry.to[to] = e;
          }
          if (from) props[from] = entry;
        }
        c.properties = props;
        f = r.ubyte();
        ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearY'].forEach((k, j) => { if (f & (1 << j)) c[k] = r.f32(); });
        f = r.ubyte();
        ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY'].forEach((k, j) => { c[k] = f & (1 << j) ? r.f32() : 0; });
      } else if (kind === 1) { // path
        c.type = 'path';
        c.bones = this.list(this.bones); c.slot = this.slots[r.varint()];
        const f = r.ubyte();
        if (f & 1) c.skin = true;
        c.positionMode = POSITION[(f >> 1) & 1]; c.spacingMode = SPACING[(f >> 2) & 3]; c.rotateMode = ROTATE[(f >> 4) & 3];
        if (f & 128) c.rotation = r.f32();
        c.position = r.f32(); c.spacing = r.f32(); c.mixRotate = r.f32(); c.mixX = r.f32(); c.mixY = r.f32();
      } else if (kind === 3) { // physics
        c.type = 'physics';
        c.bone = this.bones[r.varint()];
        let f = r.ubyte();
        if (f & 1) c.skin = true;
        if (f & 2) c.x = r.f32(); if (f & 4) c.y = r.f32(); if (f & 8) c.rotate = r.f32();
        if (f & 16) { let sx = r.f32(); if (sx < -2) { sx = -2 - sx; c.scaleY = 'volume'; } else if (sx < 0) { sx = -1 - sx; c.scaleY = 'uniform'; } c.scaleX = sx; }
        if (f & 32) c.shearX = r.f32();
        c.limit = f & 64 ? r.f32() : 5000;
        c.fps = r.ubyte();
        c.inertia = r.f32(); c.strength = r.f32(); c.damping = r.f32();
        if (f & 128) c.mass = round(1 / r.f32());
        c.wind = r.f32(); c.gravity = r.f32();
        f = r.ubyte();
        PHYS_GLOBAL.forEach((k, j) => { if (j < 7 && f & (1 << j)) c[k + 'Global'] = true; });
        c.mix = f & 128 ? r.f32() : 1;
      } else if (kind === 4) { // slider, kept in 4.3 JSON form
        c.type = 'slider';
        const f = r.ubyte();
        if (f & 1) c.skin = true;
        if (f & 2) c.loop = true;
        if (f & 4) c.additive = true;
        if (f & 8) { const v = r.f32(); if (ne && f & 64) c.max = v; else if (v) c.time = v; }
        if (f & 16) c.mix = f & 32 ? r.f32() : 1; else c.mix = 0;
        if (c.mix === 1) delete c.mix;
        if (f & 64) {
          if (f & 128) c.local = true;
          c.bone = this.bones[r.varint()];
          const from = r.f32(); const prop = PROP[r.ubyte()] ?? 'rotate';
          const to = r.f32(), sc = r.f32();
          c.property = prop; if (from) c.from = from; if (to) c.to = to; if (sc !== 1) c.scale = sc;
        }
      } else throw new Error(`알 수 없는 4.3 제약 종류(${kind})예요.`);
      this.cons.push({ name, type: c.type });
      out.push(c);
    }
    void ne;
    if (out.length) this.json.constraints = out;
  }

  private readSkins() {
    const { r, c } = this;
    const slotCount = r.varint();
    if (slotCount) this.skins.push({ name: 'default', attachments: this.readSkinSlots(slotCount) });
    for (let n = r.varint(), i = 0; i < n; i++) {
      const skin: any = { name: c >= 402 || c < 308 ? r.str() : r.ref() };
      if (c >= 308) {
        if (c >= 402 && this.ne) skin.color = hex8(r.i32());
        let bones: string[], ik: string[], tr: string[], pa: string[], ph: string[] = [];
        const sl: string[] = [];
        if (c >= 403) {
          bones = this.list(this.bones); ik = []; tr = []; pa = [];
          for (let m = r.varint(), j = 0; j < m; j++) {
            const k = this.cons[r.varint()];
            if (k) ({ ik, transform: tr, path: pa, physics: ph, slider: sl } as Record<string, string[]>)[k.type]?.push(k.name);
          }
        } else {
          bones = this.list(this.bones); ik = this.list(this.ik); tr = this.list(this.transform); pa = this.list(this.path);
          ph = c >= 402 ? this.list(this.physics) : [];
        }
        if (bones.length) skin.bones = bones; if (ik.length) skin.ik = ik; if (tr.length) skin.transform = tr;
        if (pa.length) skin.path = pa; if (ph.length) skin.physics = ph; if (sl.length) skin.slider = sl;
      }
      skin.attachments = this.readSkinSlots(r.varint());
      this.skins.push(skin);
    }
    for (const l of this.linked) { const s = this.skins[l.skinIndex]; if (s && s.name !== 'default') l.att.skin = s.name; }
    if (!this.skins.length) return;
    if (c >= 308) this.json.skins = this.skins;
    else { const m: any = {}; for (const s of this.skins) m[s.name] = s.attachments; this.json.skins = m; }
  }

  private readSkinSlots(slotCount: number) {
    const { r } = this;
    const out: any = {};
    for (let i = 0; i < slotCount; i++) {
      const atts: any = (out[this.slots[r.varint()]] ??= {});
      for (let n = r.varint(), j = 0; j < n; j++) { const key = this.ref() ?? ''; atts[key] = this.readAttachment(key); }
    }
    return out;
  }

  private readSequence(a: any) {
    const { r } = this;
    const s: any = { count: r.varint() };
    this.set(s, 'start', r.varint(), 1); this.set(s, 'digits', r.varint()); this.set(s, 'setup', r.varint());
    a.sequence = s;
  }

  /** Vertex list in JSON form. `count` null reads it first (4.2); `weighted` undefined reads a bool (before 4.2). */
  private readVertices(count: number | null, weighted?: boolean): number[] {
    const { r } = this;
    const n = count ?? r.varint();
    const w = weighted ?? r.bool();
    const out: number[] = [];
    if (!w) { for (let i = 0; i < n * 2; i++) out.push(r.f32()); return out; }
    if (this.c >= 403) r.varint(); // length of the bone list that follows
    for (let i = 0; i < n; i++) {
      const bc = r.varint(); out.push(bc);
      for (let j = 0; j < bc; j++) out.push(r.varint(), r.f32(), r.f32(), r.f32());
    }
    return out;
  }
  private shorts(count?: number) {
    const { r, c } = this;
    const n = count ?? r.varint(), a: number[] = [];
    for (let i = 0; i < n; i++) a.push(c >= 402 ? r.varint() : r.i16());
    return a;
  }

  private readAttachment(key: string): any {
    const { r, c, ne } = this;
    const a: any = {};
    let type: number, f = 0;
    if (c >= 402) {
      f = r.ubyte();
      if (f & 8) { const name = r.ref(); if (name !== null && name !== key) a.name = name; }
      type = f & 7;
    } else {
      const name = this.ref(); if (name !== null && name !== key) a.name = name;
      type = r.ubyte();
    }
    const t = ATT_TYPES[type];
    if (!t) throw new Error(`알 수 없는 첨부물 종류(${type})예요.`);
    if (t !== 'region') a.type = t;
    const path = () => { const p = this.ref(); if (p) a.path = p; };
    switch (t) {
      case 'region':
        if (c >= 402) {
          if (f & 16) path(); if (f & 32) this.color(a, 'color', r.i32()); if (f & 64) this.readSequence(a);
          if (f & 128) a.rotation = r.f32();
          this.set(a, 'x', r.f32()); this.set(a, 'y', r.f32()); this.set(a, 'scaleX', r.f32(), 1); this.set(a, 'scaleY', r.f32(), 1);
          a.width = r.f32(); a.height = r.f32();
        } else {
          path();
          this.set(a, 'rotation', r.f32()); this.set(a, 'x', r.f32()); this.set(a, 'y', r.f32());
          this.set(a, 'scaleX', r.f32(), 1); this.set(a, 'scaleY', r.f32(), 1);
          a.width = r.f32(); a.height = r.f32();
          this.color(a, 'color', r.i32());
          if (c >= 401 && r.bool()) this.readSequence(a);
        }
        break;
      case 'boundingbox': case 'clipping': {
        if (t === 'clipping') a.end = this.slots[r.varint()];
        const n0 = c >= 402 ? null : r.varint();
        a.vertices = this.readVertices(n0, c >= 402 ? !!(f & 16) : undefined);
        a.vertexCount = n0 ?? (f & 16 ? countWeighted(a.vertices) : a.vertices.length / 2);
        if (ne) a.color = hex8(r.i32());
        break;
      }
      case 'mesh':
        if (c >= 402) {
          if (f & 16) path(); if (f & 32) this.color(a, 'color', r.i32()); if (f & 64) this.readSequence(a);
          a.hull = r.varint();
          const vn = r.varint();
          a.vertices = this.readVertices(vn, !!(f & 128));
          a.uvs = []; for (let i = 0; i < vn * 2; i++) a.uvs.push(r.f32());
          a.triangles = this.shorts((vn * 2 - a.hull - 2) * 3);
          if (c >= 403) for (let m = r.varint(), j = 0; j < m; j++) r.varint(); // slots whose timelines it follows
        } else {
          path(); this.color(a, 'color', r.i32());
          const vn = r.varint();
          a.uvs = []; for (let i = 0; i < vn * 2; i++) a.uvs.push(r.f32());
          a.triangles = this.shorts();
          a.vertices = this.readVertices(vn);
          a.hull = r.varint();
          if (c >= 401 && r.bool()) this.readSequence(a);
        }
        if (ne) { const e = this.shorts(); if (e.length) a.edges = e; a.width = r.f32(); a.height = r.f32(); }
        break;
      case 'linkedmesh': {
        const inheritKey = c >= 401 ? 'timelines' : 'deform';
        if (c >= 402) {
          if (f & 16) path(); if (f & 32) this.color(a, 'color', r.i32()); if (f & 64) this.readSequence(a);
          if (!(f & 128)) a[inheritKey] = false;
          if (c >= 403) r.varint(); // source slot
          this.linked.push({ att: a, skinIndex: r.varint() });
          a.parent = r.ref();
        } else {
          path(); this.color(a, 'color', r.i32());
          const skin = this.ref(); if (skin && skin !== 'default') a.skin = skin;
          a.parent = this.ref();
          if (!r.bool()) a[inheritKey] = false;
          if (c >= 401 && r.bool()) this.readSequence(a);
        }
        if (ne) { a.width = r.f32(); a.height = r.f32(); }
        break;
      }
      case 'path': {
        if (c >= 402) { if (f & 16) a.closed = true; if (!(f & 32)) a.constantSpeed = false; }
        else { if (r.bool()) a.closed = true; if (!r.bool()) a.constantSpeed = false; }
        const n0 = c >= 402 ? null : r.varint();
        a.vertices = this.readVertices(n0, c >= 402 ? !!(f & 64) : undefined);
        a.vertexCount = n0 ?? (f & 64 ? countWeighted(a.vertices) : a.vertices.length / 2);
        a.lengths = []; for (let i = 0; i < a.vertexCount / 3; i++) a.lengths.push(r.f32());
        if (ne) a.color = hex8(r.i32());
        break;
      }
      case 'point':
        this.set(a, 'rotation', r.f32()); this.set(a, 'x', r.f32()); this.set(a, 'y', r.f32());
        if (ne) a.color = hex8(r.i32());
        break;
    }
    return a;
  }

  private readEvents() {
    const { r, c } = this;
    const out: any = {};
    for (let n = r.varint(), i = 0; i < n; i++) {
      const name = (c >= 402 || c < 308 ? r.str() : r.ref()) ?? '';
      const e: any = {};
      const int = r.varint(false), float = r.f32();
      this.set(e, 'int', int); this.set(e, 'float', float);
      const s = r.str(); if (s) e.string = s;
      const audio = r.str();
      if (audio) { e.audio = audio; this.set(e, 'volume', r.f32(), 1); this.set(e, 'balance', r.f32()); }
      out[name] = e;
      this.events.push({ name, audio: !!audio, int, float });
    }
    if (size(out)) this.json.events = out;
  }

  // ------------------------------------------------------------ animations

  /** 3.x curve after a key: normalized; 3.7 as an array, 3.8 as curve + c2..c4. */
  private curve3(k: any) {
    const { r, c } = this;
    const t = r.ubyte();
    if (t === 1) k.curve = 'stepped';
    else if (t === 2) {
      const cv = [r.f32(), r.f32(), r.f32(), r.f32()];
      if (c >= 308) { k.curve = cv[0]; k.c2 = cv[1]; k.c3 = cv[2]; k.c4 = cv[3]; } else k.curve = cv;
    }
  }
  /** 4.x curve: absolute [cx1, cy1, cx2, cy2] per channel. */
  private curve4(k: any, channels: number, type = this.r.ubyte()) {
    if (type === 1) k.curve = 'stepped';
    else if (type === 2) { const cv: number[] = []; for (let i = 0; i < channels * 4; i++) cv.push(this.r.f32()); k.curve = cv; }
  }
  private tl3(frames: number, readKey: () => any): any[] {
    const keys: any[] = [];
    for (let i = 0; i < frames; i++) { const k = readKey(); if (i < frames - 1) this.curve3(k); keys.push(k); }
    return keys;
  }
  /** 4.x curve timeline after its frame count: bezier count, then keys of float fields. */
  private tl4(frames: number, fields: string[]) {
    const { r } = this;
    r.varint();
    const keys: any[] = [];
    for (let i = 0; i < frames; i++) {
      const k: any = { time: r.f32() };
      for (const f of fields) k[f] = r.f32();
      if (i > 0) this.curve4(keys[i - 1], fields.length);
      keys.push(k);
    }
    return keys;
  }

  private readAnimation(): any {
    const { r, c } = this;
    const a: any = {};
    if (c >= 400) r.varint(); // timeline count
    const b2h = (v: number) => v.toString(16).padStart(2, '0');

    for (let n = r.varint(), i = 0; i < n; i++) {
      const tls: any = ((a.slots ??= {})[this.slots[r.varint()]] ??= {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const type = r.ubyte(), frames = r.varint();
        const name = (c >= 400 ? SLOT_TL4 : SLOT_TL3)[type];
        if (name === 'attachment') {
          const keys: any[] = [];
          for (let q = 0; q < frames; q++) keys.push({ time: r.f32(), name: this.ref() });
          tls.attachment = keys;
        } else if (c < 400) {
          tls[name] = this.tl3(frames, () => name === 'color'
            ? { time: r.f32(), color: hex8(r.i32()) }
            : { time: r.f32(), light: hex8(r.i32()), dark: hex6(r.i32()) });
        } else {
          r.varint();
          const chans = ({ rgba: 4, rgb: 3, rgba2: 7, rgb2: 6, alpha: 1 } as Record<string, number>)[name];
          const keys: any[] = [];
          for (let q = 0; q < frames; q++) {
            const k: any = { time: r.f32() };
            const v: number[] = []; for (let x = 0; x < chans; x++) v.push(r.ubyte());
            const hx = (s: number, e: number) => v.slice(s, e).map(b2h).join('');
            if (name === 'rgba' || name === 'rgb') k.color = hx(0, chans);
            else if (name === 'rgba2') { k.light = hx(0, 4); k.dark = hx(4, 7); }
            else if (name === 'rgb2') { k.light = hx(0, 3); k.dark = hx(3, 6); }
            else k.value = round(v[0] / 255);
            if (q > 0) this.curve4(keys[q - 1], chans);
            keys.push(k);
          }
          tls[name] = keys;
        }
      }
    }

    for (let n = r.varint(), i = 0; i < n; i++) {
      const tls: any = ((a.bones ??= {})[this.bones[r.varint()]] ??= {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const type = r.ubyte(), frames = r.varint();
        if (c < 400) {
          const name = BONE_TL3[type];
          tls[name] = this.tl3(frames, () => name === 'rotate' ? { time: r.f32(), angle: r.f32() } : { time: r.f32(), x: r.f32(), y: r.f32() });
          continue;
        }
        const name = BONE_TL4[type];
        if (name === 'inherit') {
          const keys: any[] = [];
          for (let q = 0; q < frames; q++) keys.push({ time: r.f32(), inherit: INHERIT[r.ubyte()] });
          tls.inherit = keys;
          continue;
        }
        tls[name] = this.tl4(frames, name === 'translate' || name === 'scale' || name === 'shear' ? ['x', 'y'] : ['value']);
      }
    }

    for (let n = r.varint(), i = 0; i < n; i++) {
      const name = this.conName(r.varint(), 'ik'), frames = r.varint();
      let keys: any[] = [];
      if (c < 400) {
        keys = this.tl3(frames, () => {
          const k: any = { time: r.f32(), mix: r.f32() };
          if (c >= 308) k.softness = r.f32();
          k.bendPositive = r.sbyte() !== -1; k.compress = r.bool(); k.stretch = r.bool();
          return k;
        });
      } else if (c < 402) {
        r.varint();
        for (let q = 0; q < frames; q++) {
          const k: any = { time: r.f32(), mix: r.f32(), softness: r.f32() };
          if (q > 0) this.curve4(keys[q - 1], 2);
          k.bendPositive = r.sbyte() !== -1; k.compress = r.bool(); k.stretch = r.bool();
          keys.push(k);
        }
      } else {
        r.varint();
        for (let q = 0; q < frames; q++) {
          const fl = r.ubyte();
          const k: any = { time: r.f32() };
          k.mix = fl & 1 ? (fl & 2 ? r.f32() : 1) : 0;
          k.softness = fl & 4 ? r.f32() : 0;
          k.bendPositive = !!(fl & 8); k.compress = !!(fl & 16); k.stretch = !!(fl & 32);
          if (q > 0) this.curve4(keys[q - 1], 2, fl & 64 ? 1 : fl & 128 ? 2 : 0);
          keys.push(k);
        }
      }
      (a.ik ??= {})[name] = keys;
    }

    for (let n = r.varint(), i = 0; i < n; i++) {
      const name = this.conName(r.varint(), 'transform'), frames = r.varint();
      (a.transform ??= {})[name] = c < 400
        ? this.tl3(frames, () => ({ time: r.f32(), rotateMix: r.f32(), translateMix: r.f32(), scaleMix: r.f32(), shearMix: r.f32() }))
        : this.tl4(frames, ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']);
    }

    for (let n = r.varint(), i = 0; i < n; i++) {
      const tls: any = ((a.path ??= {})[this.conName(r.varint(), 'path')] ??= {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const name = PATH_TL[r.ubyte()], frames = r.varint();
        if (c < 400) tls[name] = this.tl3(frames, () => name === 'mix' ? { time: r.f32(), rotateMix: r.f32(), translateMix: r.f32() } : { time: r.f32(), [name]: r.f32() });
        else tls[name] = this.tl4(frames, name === 'mix' ? ['mixRotate', 'mixX', 'mixY'] : ['value']);
      }
    }

    if (c >= 402) for (let n = r.varint(), i = 0; i < n; i++) {
      const idx = r.varint() - 1;
      const tls: any = ((a.physics ??= {})[idx < 0 ? '' : this.conName(idx, 'physics')] ??= {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const type = r.ubyte(), frames = r.varint();
        const name = PHYS_TL.find(([id]) => id === type)?.[1];
        if (!name) throw new Error(`알 수 없는 물리 타임라인(${type})이에요.`);
        if (name === 'reset') { const keys: any[] = []; for (let q = 0; q < frames; q++) keys.push({ time: r.f32() }); tls.reset = keys; }
        else tls[name] = this.tl4(frames, ['value']);
      }
    }

    if (c >= 403) for (let n = r.varint(), i = 0; i < n; i++) {
      const tls: any = ((a.slider ??= {})[this.cons[r.varint()]?.name ?? ''] ??= {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const type = r.ubyte(), frames = r.varint();
        tls[type === 1 ? 'mix' : 'time'] = this.tl4(frames, ['value']);
      }
    }

    for (let n = r.varint(), i = 0; i < n; i++) {
      const skin = this.skins[r.varint()]?.name ?? 'default';
      for (let m = r.varint(), j = 0; j < m; j++) {
        const slot = this.slots[r.varint()];
        for (let q = r.varint(), u = 0; u < q; u++) {
          const att = this.ref() ?? '';
          const type = c >= 401 ? r.ubyte() : 0, frames = r.varint();
          let keys: any[] = [];
          if (type === 1) {
            for (let x = 0; x < frames; x++) {
              const k: any = { time: r.f32() };
              const mi = r.i32();
              k.mode = SEQ_MODE[mi & 0xf]; k.index = mi >> 4; k.delay = r.f32();
              keys.push(k);
            }
          } else {
            const deform = (k: any) => {
              const end = r.varint();
              if (!end) return k;
              const off = r.varint(); if (off) k.offset = off;
              k.vertices = []; for (let v = 0; v < end; v++) k.vertices.push(r.f32());
              return k;
            };
            if (c < 400) keys = this.tl3(frames, () => deform({ time: r.f32() }));
            else {
              r.varint();
              let t = r.f32();
              for (let x = 0; ; x++) {
                const k = deform({ time: t });
                keys.push(k);
                if (x === frames - 1) break;
                t = r.f32();
                this.curve4(k, 1);
              }
            }
          }
          if (c >= 401) ((((a.attachments ??= {})[skin] ??= {})[slot] ??= {})[att] ??= {})[type === 1 ? 'sequence' : 'deform'] = keys;
          else (((a.deform ??= {})[skin] ??= {})[slot] ??= {})[att] = keys;
        }
      }
    }

    const dc = r.varint();
    if (dc) {
      const keys: any[] = [];
      for (let i = 0; i < dc; i++) {
        const k: any = { time: r.f32() };
        const offs: any[] = [];
        for (let m = r.varint(), j = 0; j < m; j++) offs.push({ slot: this.slots[r.varint()], offset: r.varint() });
        if (offs.length) k.offsets = offs;
        keys.push(k);
      }
      a.drawOrder = keys;
    }
    if (c >= 403) for (let n = r.varint(), i = 0; i < n; i++) {
      this.folders++;
      const fs = r.varint(); for (let j = 0; j < fs; j++) r.varint();
      for (let kc = r.varint(), j = 0; j < kc; j++) { r.f32(); for (let m = r.varint(), q = 0; q < m; q++) { r.varint(); r.varint(); } }
    }

    const ec = r.varint();
    if (ec) {
      const keys: any[] = [];
      for (let i = 0; i < ec; i++) {
        const time = r.f32(), ev = this.events[r.varint()];
        const k: any = { time, name: ev.name };
        const int = r.varint(false), float = r.f32();
        if (int !== ev.int) k.int = int;
        if (float !== ev.float) k.float = float;
        if (c >= 402) { const s = r.str(); if (s !== null) k.string = s; }
        else if (r.bool()) { const s = r.str(); if (s !== null) k.string = s; }
        if (ev.audio) { this.set(k, 'volume', r.f32(), 1); this.set(k, 'balance', r.f32()); }
        keys.push(k);
      }
      a.events = keys;
    }
    if (c >= 403 && this.ne) r.i32(); // colour in the editor
    return a;
  }
}

// ---------------------------------------------------------------- writing

class Out {
  private buf = new Uint8Array(1 << 16);
  private dv = new DataView(this.buf.buffer);
  len = 0;
  strings: string[];
  private index: Map<string, number>;
  /** `shared` gives this buffer the same string table as another (animations are written aside). */
  constructor(shared?: Out) { this.strings = shared?.strings ?? []; this.index = shared?.index ?? new Map(); }
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2; while (cap < this.len + n) cap *= 2;
    const b = new Uint8Array(cap); b.set(this.buf.subarray(0, this.len)); this.buf = b; this.dv = new DataView(b.buffer);
  }
  byte(v: number) { this.grow(1); this.buf[this.len++] = v & 0xff; }
  bool(v: unknown) { this.byte(v ? 1 : 0); }
  i16(v: number) { this.grow(2); this.dv.setInt16(this.len, v); this.len += 2; }
  i32(v: number) { this.grow(4); this.dv.setInt32(this.len, v | 0); this.len += 4; }
  f32(v: unknown) { this.grow(4); this.dv.setFloat32(this.len, num(v)); this.len += 4; }
  varint(v: number, positive = true) {
    let x = positive ? v >>> 0 : ((v << 1) ^ (v >> 31)) >>> 0;
    while (x > 0x7f) { this.byte((x & 0x7f) | 0x80); x >>>= 7; }
    this.byte(x);
  }
  str(s: string | null | undefined) {
    if (s === null || s === undefined) { this.varint(0); return; }
    const b = new TextEncoder().encode(s);
    this.varint(b.length + 1); this.grow(b.length); this.buf.set(b, this.len); this.len += b.length;
  }
  ref(s: string | null | undefined) {
    if (s === null || s === undefined) { this.varint(0); return; }
    let k = this.index.get(s);
    if (k === undefined) { this.strings.push(s); k = this.strings.length; this.index.set(s, k); }
    this.varint(k);
  }
  append(o: Out) { const b = o.bytes(); this.grow(b.length); this.buf.set(b, this.len); this.len += b.length; }
  bytes() { return this.buf.slice(0, this.len); }
}

/**
 * Writes JSON shaped for `version` (exportJson(doc, version).json) as a .skel of that version:
 * 2.1, 3.7, 3.8, 4.0, 4.1 or 4.2.
 */
export function writeSkel(json: any, version: string, opts: { nonessential?: boolean } = {}): Uint8Array {
  const c = code(version);
  if (c >= 200 && c < 300) return writeSkel21(json, { nonessential: opts.nonessential ?? true });
  if (!FULL[c]) throw new Error(`스파인 ${version} 바이너리는 쓸 수 없어요. ${SKEL_VERSIONS.join(', ')} 중에서 골라 주세요.`);
  // 4.3 JSON keeps one constraint list; the writer works from the 4.2 shape and lays it out the 4.3 way.
  if (c >= 403 && Array.isArray(json.constraints)) json = { ...importJson(json).doc, skeleton: { ...json.skeleton } };
  return new SkelWriter(json, c, opts.nonessential ?? true).write();
}

class SkelWriter {
  o = new Out();
  bones = new Map<string, number>();
  slots = new Map<string, number>();
  ik = new Map<string, number>();
  transform = new Map<string, number>();
  path = new Map<string, number>();
  physics = new Map<string, number>();
  slider = new Map<string, number>();
  skinIndex = new Map<string, number>();
  events = new Map<string, { i: number; audio: boolean; data: any }>();
  curSlot = 0;

  constructor(private j: any, private c: Code, private ne: boolean) {}

  private ref(s: string | null | undefined) { if (this.c >= 308) this.o.ref(s); else this.o.str(s); }
  private idx(m: Map<string, number>, name: string, what: string) {
    const i = m.get(name);
    if (i === undefined) throw new Error(`${what} "${name}"을(를) 찾을 수 없어요.`);
    return i;
  }

  write(): Uint8Array {
    const { j, c } = this;
    // The body goes first because it fills the string table, which the header carries.
    this.writeBones(); this.writeSlots();
    if (c >= 403) this.writeConstraints43();
    else { this.writeIk(); this.writeTransform(); this.writePath(); if (c >= 402) this.writePhysics(); }
    this.writeSkins(); this.writeEvents();
    const anims = ent<any>(j.animations);
    this.o.varint(anims.length);
    for (const [name, a] of anims) { this.o.str(name); this.writeAnimation(a); }
    if (c >= 403) {
      const order = new Map(anims.map(([n], i) => [n, i] as const));
      const sl = [...this.slider.entries()].sort((p, q) => p[1] - q[1]);
      for (const [n] of sl) {
        const k = (j.slider ?? []).find((x: any) => x.name === n);
        const i = order.get(k?.animation);
        if (i === undefined) throw new Error(`슬라이더 "${n}"의 애니메이션 "${k?.animation ?? ''}"을(를) 찾을 수 없어요.`);
        this.o.varint(i);
      }
    }

    const h = new Out();
    const sk = j.skeleton ?? {};
    if (c >= 400) {
      const hs = typeof sk.hash === 'string' && /^[0-9a-f]{1,16}$/i.test(sk.hash) ? sk.hash.padStart(16, '0') : hashOf(JSON.stringify(j));
      h.i32(parseInt(hs.slice(8), 16) | 0); h.i32(parseInt(hs.slice(0, 8), 16) | 0);
    } else h.str(sk.hash ?? hashOf(JSON.stringify(j)));
    h.str(sk.spine ?? FULL[c]);
    if (c >= 308) { h.f32(sk.x); h.f32(sk.y); }
    h.f32(sk.width); h.f32(sk.height);
    if (c >= 402) h.f32(num(sk.referenceScale, 100));
    h.bool(this.ne);
    if (this.ne) { h.f32(num(sk.fps, 30)); h.str(sk.images ?? null); h.str(sk.audio ?? null); }
    if (c >= 308) { h.varint(this.o.strings.length); for (const s of this.o.strings) h.str(s); }
    h.append(this.o);
    return h.bytes();
  }

  private boneList(names: string[] | undefined) {
    this.o.varint(names?.length ?? 0);
    for (const b of names ?? []) this.o.varint(this.idx(this.bones, b, '뼈'));
  }

  private writeBones() {
    const { j, c, o } = this;
    const bones: any[] = j.bones ?? [];
    o.varint(bones.length);
    bones.forEach((b, i) => {
      this.bones.set(b.name, i);
      o.str(b.name);
      if (i > 0) o.varint(this.idx(this.bones, b.parent, '부모 뼈'));
      o.f32(b.rotation); o.f32(b.x); o.f32(b.y); o.f32(num(b.scaleX, 1)); o.f32(num(b.scaleY, 1));
      o.f32(b.shearX); o.f32(b.shearY);
      if (c < 403) o.f32(b.length);
      const mode = Math.max(0, INHERIT.indexOf(b.inherit ?? b.transform ?? 'normal'));
      if (c >= 402) o.byte(mode); else o.varint(mode);
      if (c >= 403) o.f32(b.length);
      if (c >= 308) o.bool(b.skin);
      if (this.ne) {
        o.i32(fromHex(b.color, 0x989898ff | 0));
        if (c >= 402) { o.str(b.icon ?? null); if (c >= 403) { o.f32(1); o.f32(0); } o.bool(b.visible !== false); }
      }
    });
  }

  private writeSlots() {
    const { j, c, o } = this;
    const slots: any[] = j.slots ?? [];
    o.varint(slots.length);
    slots.forEach((s, i) => {
      this.slots.set(s.name, i);
      o.str(s.name); o.varint(this.idx(this.bones, s.bone, '뼈'));
      o.i32(fromHex(s.color, -1));
      o.i32(s.dark ? rgbHex(s.dark, 0) : -1);
      this.ref(s.attachment ?? null);
      o.varint(Math.max(0, BLEND.indexOf(s.blend ?? 'normal')));
      if (c >= 402 && this.ne) o.bool(s.visible !== false);
    });
  }

  private writeIk() {
    const { j, c, o } = this;
    const list: any[] = j.ik ?? [];
    o.varint(list.length);
    list.forEach((k, i) => {
      this.ik.set(k.name, i);
      o.str(k.name); o.varint(num(k.order, i));
      const mix = num(k.mix, 1), soft = num(k.softness);
      if (c >= 402) {
        this.boneList(k.bones); o.varint(this.idx(this.bones, k.target, 'IK 대상 뼈'));
        let f = (k.skin ? 1 : 0) | (k.bendPositive !== false ? 2 : 0) | (k.compress ? 4 : 0) | (k.stretch ? 8 : 0) | (k.uniform ? 16 : 0);
        if (mix !== 0) f |= mix !== 1 ? 96 : 32;
        if (soft) f |= 128;
        o.byte(f);
        if (f & 64) o.f32(mix);
        if (f & 128) o.f32(soft);
      } else {
        if (c >= 308) o.bool(k.skin);
        this.boneList(k.bones); o.varint(this.idx(this.bones, k.target, 'IK 대상 뼈'));
        o.f32(mix); if (c >= 308) o.f32(soft);
        o.byte(k.bendPositive === false ? -1 : 1); o.bool(k.compress); o.bool(k.stretch); o.bool(k.uniform);
      }
    });
  }

  private writeTransform() {
    const { j, c, o } = this;
    const list: any[] = j.transform ?? [];
    o.varint(list.length);
    list.forEach((t, i) => {
      this.transform.set(t.name, i);
      o.str(t.name); o.varint(num(t.order, i));
      const mixX = num(t.mixX, 1), mixScaleX = num(t.mixScaleX, 1);
      const mixes = [num(t.mixRotate, 1), mixX, num(t.mixY, mixX), mixScaleX, num(t.mixScaleY, mixScaleX), num(t.mixShearY, 1)];
      if (c >= 402) {
        this.boneList(t.bones); o.varint(this.idx(this.bones, t.target, '변형 대상 뼈'));
        const offs = [num(t.rotation), num(t.x), num(t.y), num(t.scaleX), num(t.scaleY)];
        let f = (t.skin ? 1 : 0) | (t.local ? 2 : 0) | (t.relative ? 4 : 0);
        offs.forEach((v, q) => { if (v) f |= 8 << q; });
        o.byte(f); for (const v of offs) if (v) o.f32(v);
        const shear = num(t.shearY);
        let g = shear ? 1 : 0;
        mixes.forEach((v, q) => { if (v) g |= 2 << q; });
        o.byte(g); if (shear) o.f32(shear); for (const v of mixes) if (v) o.f32(v);
      } else {
        if (c >= 308) o.bool(t.skin);
        this.boneList(t.bones); o.varint(this.idx(this.bones, t.target, '변형 대상 뼈'));
        o.bool(t.local); o.bool(t.relative);
        for (const k of ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearY']) o.f32(t[k]);
        if (c >= 400) for (const v of mixes) o.f32(v);
        else { o.f32(num(t.rotateMix, 1)); o.f32(num(t.translateMix, 1)); o.f32(num(t.scaleMix, 1)); o.f32(num(t.shearMix, 1)); }
      }
    });
  }

  private writePath() {
    const { j, c, o } = this;
    const list: any[] = j.path ?? [];
    o.varint(list.length);
    list.forEach((p, i) => {
      this.path.set(p.name, i);
      o.str(p.name); o.varint(num(p.order, i));
      if (c >= 308) o.bool(p.skin);
      this.boneList(p.bones); o.varint(this.idx(this.slots, p.target, '패스 대상 슬롯'));
      const pm = Math.max(0, POSITION.indexOf(p.positionMode ?? 'percent'));
      const sm = Math.max(0, SPACING.indexOf(p.spacingMode ?? 'length'));
      const rm = Math.max(0, ROTATE.indexOf(p.rotateMode ?? 'tangent'));
      const rot = num(p.rotation);
      if (c >= 402) { o.byte(pm | (sm << 1) | (rm << 3) | (rot ? 128 : 0)); if (rot) o.f32(rot); }
      else { o.varint(pm); o.varint(sm); o.varint(rm); o.f32(rot); }
      o.f32(p.position); o.f32(p.spacing);
      if (c >= 400) { const mx = num(p.mixX, 1); o.f32(num(p.mixRotate, 1)); o.f32(mx); o.f32(num(p.mixY, mx)); }
      else { o.f32(num(p.rotateMix, 1)); o.f32(num(p.translateMix, 1)); }
    });
  }

  private writePhysics() {
    const { j, o } = this;
    const list: any[] = j.physics ?? [];
    o.varint(list.length);
    list.forEach((p, i) => {
      this.physics.set(p.name, i);
      o.str(p.name); o.varint(num(p.order, i)); o.varint(this.idx(this.bones, p.bone, '물리 뼈'));
      const opt = [num(p.x), num(p.y), num(p.rotate), num(p.scaleX), num(p.shearX)];
      const limit = num(p.limit, 5000), mass = num(p.mass, 1);
      let f = p.skin ? 1 : 0;
      opt.forEach((v, q) => { if (v) f |= 2 << q; });
      if (limit !== 5000) f |= 64;
      if (mass !== 1) f |= 128;
      o.byte(f); for (const v of opt) if (v) o.f32(v);
      if (f & 64) o.f32(limit);
      o.byte(Math.max(1, Math.min(255, Math.round(num(p.fps, 60)))));
      o.f32(num(p.inertia, 1)); o.f32(num(p.strength, 100)); o.f32(num(p.damping, 1));
      if (f & 128) o.f32(1 / (mass || 1));
      o.f32(p.wind); o.f32(p.gravity);
      let g = 0;
      PHYS_GLOBAL.forEach((k, q) => { if (p[k + 'Global']) g |= 1 << q; });
      const mix = num(p.mix, 1);
      if (mix !== 1) g |= 128;
      o.byte(g); if (g & 128) o.f32(mix);
    });
  }

  /** Spine 4.3: every constraint in one list, in the order they run. Indices in skins and timelines count in it. */
  private writeConstraints43() {
    const { j, o } = this;
    const all: { type: 'ik' | 'transform' | 'path' | 'physics' | 'slider'; c: any; i: number }[] = [];
    for (const type of ['ik', 'transform', 'path', 'physics', 'slider'] as const) for (const c of j[type] ?? []) all.push({ type, c, i: all.length });
    all.sort((a, b) => num(a.c.order) - num(b.c.order) || a.i - b.i);
    o.varint(all.length);
    all.forEach(({ type, c: k }, index) => {
      this[type].set(k.name, index);
      o.str(k.name);
      if (type === 'ik') {
        o.byte(0);
        this.boneList(k.bones); o.varint(this.idx(this.bones, k.target, 'IK 대상 뼈'));
        const mix = num(k.mix, 1), soft = num(k.softness);
        let f = (k.skin ? 1 : 0) | (k.uniform ? 2 : 0) | (k.bendPositive === false ? 4 : 0) | (k.compress ? 8 : 0) | (k.stretch ? 16 : 0);
        if (mix !== 0) f |= mix !== 1 ? 96 : 32;
        if (soft) f |= 128;
        o.byte(f);
        if (f & 2) o.byte(1); // uniform scaleY
        if (f & 64) o.f32(mix);
        if (f & 128) o.f32(soft);
      } else if (type === 'transform') {
        o.byte(2);
        this.boneList(k.bones); o.varint(this.idx(this.bones, k.target, '변형 대상 뼈'));
        const PROPS = ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'];
        const m = k.map43;
        if (m) {
          // A mapping kept from a 4.3 file goes back as it came: each property and the ones it drives.
          const from = Object.entries(m.properties ?? {}).filter(([n, e]: [string, any]) => PROPS.includes(n) && Object.keys(e?.to ?? {}).some((t) => PROPS.includes(t))) as [string, any][];
          o.byte((k.skin ? 1 : 0) | (m.localSource ? 2 : 0) | (m.localTarget ? 4 : 0) | (m.additive ? 8 : 0) | (m.clamp ? 16 : 0) | (from.length << 5));
          for (const [n, e] of from) {
            const to = Object.entries(e.to).filter(([t]) => PROPS.includes(t)) as [string, any][];
            o.byte(PROPS.indexOf(n)); o.f32(num(e.offset)); o.byte(to.length);
            for (const [t, te] of to) { o.byte(PROPS.indexOf(t)); o.f32(num(te?.offset)); o.f32(num(te?.max, 1)); o.f32(num(te?.scale, 1)); }
          }
        } else {
          // Each of the six properties drives itself, which is what a 4.2 transform constraint does.
          o.byte((k.skin ? 1 : 0) | (k.local ? 6 : 0) | (k.relative ? 8 : 0) | (6 << 5));
          for (let p = 0; p < 6; p++) { o.byte(p); o.f32(0); o.byte(1); o.byte(p); o.f32(0); o.f32(1); o.f32(1); }
        }
        const offs = ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearY'].map((n) => num(k[n]));
        let g = 0; offs.forEach((v, q) => { if (v) g |= 1 << q; });
        o.byte(g); for (const v of offs) if (v) o.f32(v);
        const mixX = num(k.mixX, 1), mixScaleX = num(k.mixScaleX, 1);
        o.byte(63);
        for (const v of [num(k.mixRotate, 1), mixX, num(k.mixY, mixX), mixScaleX, num(k.mixScaleY, mixScaleX), num(k.mixShearY, 1)]) o.f32(v);
      } else if (type === 'path') {
        o.byte(1);
        this.boneList(k.bones); o.varint(this.idx(this.slots, k.target, '패스 대상 슬롯'));
        const pm = Math.max(0, POSITION.indexOf(k.positionMode ?? 'percent'));
        const sm = Math.max(0, SPACING.indexOf(k.spacingMode ?? 'length'));
        const rm = Math.max(0, ROTATE.indexOf(k.rotateMode ?? 'tangent'));
        const rot = num(k.rotation);
        o.byte((k.skin ? 1 : 0) | (pm << 1) | (sm << 2) | (rm << 4) | (rot ? 128 : 0)); if (rot) o.f32(rot);
        const mx = num(k.mixX, 1);
        o.f32(k.position); o.f32(k.spacing); o.f32(num(k.mixRotate, 1)); o.f32(mx); o.f32(num(k.mixY, mx));
      } else if (type === 'slider') {
        o.byte(4);
        const time = num(k.time), mix = num(k.mix, 1), max = num(k.max), bone = !!k.bone;
        let f = (k.skin ? 1 : 0) | (k.loop ? 2 : 0) | (k.additive ? 4 : 0);
        if (bone) { f |= 64; if (k.local) f |= 128; if (this.ne && max) f |= 8; } else if (time) f |= 8;
        if (mix === 1) f |= 16; else if (mix) f |= 48;
        o.byte(f);
        if (f & 8) o.f32(bone ? max : time);
        if (f & 32) o.f32(mix);
        if (bone) {
          o.varint(this.idx(this.bones, k.bone, '슬라이더 뼈'));
          o.f32(num(k.from));
          o.byte(Math.max(0, ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'].indexOf(k.property ?? 'rotate')));
          o.f32(num(k.to)); o.f32(num(k.scale, 1));
        }
      } else {
        o.byte(3);
        o.varint(this.idx(this.bones, k.bone, '물리 뼈'));
        const opt = [num(k.x), num(k.y), num(k.rotate), num(k.scaleX), num(k.shearX)];
        const limit = num(k.limit, 5000), mass = num(k.mass, 1);
        let f = k.skin ? 1 : 0;
        opt.forEach((v, q) => { if (v) f |= 2 << q; });
        if (limit !== 5000) f |= 64;
        if (mass !== 1) f |= 128;
        o.byte(f); for (const v of opt) if (v) o.f32(v);
        if (f & 64) o.f32(limit);
        o.byte(Math.max(1, Math.min(255, Math.round(num(k.fps, 60)))));
        o.f32(num(k.inertia, 1)); o.f32(num(k.strength, 100)); o.f32(num(k.damping, 1));
        if (f & 128) o.f32(1 / (mass || 1));
        o.f32(k.wind); o.f32(k.gravity);
        let g = 0;
        PHYS_GLOBAL.forEach((n, q) => { if (k[n + 'Global']) g |= 1 << q; });
        const mix = num(k.mix, 1);
        if (mix !== 1) g |= 128;
        o.byte(g); if (g & 128) o.f32(mix);
      }
    });
  }

  private writeSkins() {
    const { j, c, o } = this;
    const skins: any[] = Array.isArray(j.skins) ? j.skins : ent<any>(j.skins).map(([name, attachments]) => ({ name, attachments }));
    const def = skins.find((s) => s.name === 'default');
    const rest = skins.filter((s) => s !== def);
    const usable = (s: any) => ent<any>(s.attachments).filter(([slot, atts]) => this.slots.has(slot) && size(atts ?? {}));
    // A default skin with no attachments is not stored, and the other skins move up one.
    const defSlots = def ? usable(def) : [];
    let k = 0;
    if (defSlots.length) this.skinIndex.set('default', k++);
    for (const s of rest) this.skinIndex.set(s.name, k++);
    o.varint(defSlots.length);
    if (defSlots.length) this.writeSkinSlots(defSlots);
    o.varint(rest.length);
    for (const s of rest) {
      if (c >= 402 || c < 308) o.str(s.name); else o.ref(s.name);
      if (c >= 308) {
        if (c >= 402 && this.ne) o.i32(fromHex(s.color, -1));
        const list = (names: string[] | undefined, m: Map<string, number>, what: string) => {
          o.varint(names?.length ?? 0); for (const nm of names ?? []) o.varint(this.idx(m, nm, what));
        };
        list(s.bones, this.bones, '뼈');
        if (c >= 403) {
          const cons = [...(s.ik ?? []).map((n: string) => this.idx(this.ik, n, 'IK')), ...(s.transform ?? []).map((n: string) => this.idx(this.transform, n, '변형 제약')),
            ...(s.path ?? []).map((n: string) => this.idx(this.path, n, '패스 제약')), ...(s.physics ?? []).map((n: string) => this.idx(this.physics, n, '물리 제약')),
            ...(s.slider ?? []).map((n: string) => this.idx(this.slider, n, '슬라이더'))].sort((p, q) => p - q);
          o.varint(cons.length); for (const x of cons) o.varint(x);
        } else {
          list(s.ik, this.ik, 'IK'); list(s.transform, this.transform, '변형 제약'); list(s.path, this.path, '패스 제약');
          if (c >= 402) list(s.physics, this.physics, '물리 제약');
        }
      }
      const slots = usable(s);
      o.varint(slots.length);
      this.writeSkinSlots(slots);
    }
  }

  private writeSkinSlots(slots: [string, any][]) {
    const { o } = this;
    for (const [slot, atts] of slots) {
      o.varint(this.curSlot = this.slots.get(slot)!);
      const list = ent<any>(atts);
      o.varint(list.length);
      for (const [key, a] of list) { this.ref(key); this.writeAttachment(key, a); }
    }
  }

  private sequence(s: any) { const { o } = this; o.varint(num(s.count, 1)); o.varint(num(s.start, 1)); o.varint(num(s.digits)); o.varint(num(s.setup)); }

  /** Writes a vertex list. Before 4.2 a weighted flag comes first; `count` is written when asked. */
  private vertices(v: number[], vertexCount: number, writeCount: boolean, flagged: boolean) {
    const { o } = this;
    const weighted = v.length > vertexCount * 2;
    if (writeCount) o.varint(vertexCount);
    if (!flagged) o.bool(weighted);
    if (!weighted) { for (let i = 0; i < vertexCount * 2; i++) o.f32(v[i]); return; }
    if (this.c >= 403) { let n = 0; for (let i = 0; i < v.length; i += 1 + v[i] * 4) n += 1 + v[i]; o.varint(n); }
    for (let i = 0; i < v.length;) {
      const bc = v[i++]; o.varint(bc);
      for (let k = 0; k < bc; k++) { o.varint(v[i++]); o.f32(v[i++]); o.f32(v[i++]); o.f32(v[i++]); }
    }
  }
  private shorts(a: number[], withCount: boolean) {
    if (withCount) this.o.varint(a.length);
    for (const x of a) { if (this.c >= 402) this.o.varint(x); else this.o.i16(x); }
  }

  private writeAttachment(key: string, a: any) {
    const { c, o, ne } = this;
    const type: string = a.type === 'skinnedmesh' || a.type === 'weightedmesh' ? 'mesh' : a.type ?? 'region';
    const t = ATT_TYPES.indexOf(type);
    if (t < 0) throw new Error(`첨부물 종류 "${type}"은(는) 바이너리로 쓸 수 없어요.`);
    const name: string | undefined = a.name && a.name !== key ? a.name : undefined;
    const color = fromHex(a.color, -1);
    const path: string | undefined = a.path && a.path !== (name ?? key) ? a.path : undefined;
    const v: number[] = a.vertices ?? [];
    const vcount = type === 'mesh' ? (a.uvs?.length ?? 0) / 2 : num(a.vertexCount, v.length / 2);
    const weighted = v.length > vcount * 2;
    const inherit = (a.timelines ?? a.deform) !== false;
    const nonessentialColor = (def: number) => { if (ne) o.i32(fromHex(a.color, def)); };

    if (c >= 402) {
      let f = t | (name ? 8 : 0);
      const head = (bits: number) => { o.byte(f | bits); if (name) o.ref(name); };
      switch (type) {
        case 'region': {
          const rot = num(a.rotation);
          head((path ? 16 : 0) | (color !== -1 ? 32 : 0) | (a.sequence ? 64 : 0) | (rot ? 128 : 0));
          if (path) o.ref(path); if (color !== -1) o.i32(color); if (a.sequence) this.sequence(a.sequence); if (rot) o.f32(rot);
          o.f32(a.x); o.f32(a.y); o.f32(num(a.scaleX, 1)); o.f32(num(a.scaleY, 1)); o.f32(num(a.width, 32)); o.f32(num(a.height, 32));
          return;
        }
        case 'boundingbox': case 'clipping':
          head(weighted ? 16 : 0);
          if (type === 'clipping') o.varint(this.idx(this.slots, a.end, '클리핑 끝 슬롯'));
          this.vertices(v, vcount, true, true);
          nonessentialColor(type === 'clipping' ? 0xce3a3aff | 0 : 0x60f000ff);
          return;
        case 'mesh': {
          const hull = num(a.hull), tris: number[] = a.triangles ?? [];
          if (tris.length !== (vcount * 2 - hull - 2) * 3) {
            throw new Error(`메시 "${key}"는 4.2 바이너리에 맞지 않아요(정점 ${vcount}개, 외곽 ${hull}개, 삼각형 ${tris.length / 3}개). 외곽선을 다시 잡거나 JSON으로 내보내 주세요.`);
          }
          head((path ? 16 : 0) | (color !== -1 ? 32 : 0) | (a.sequence ? 64 : 0) | (weighted ? 128 : 0));
          if (path) o.ref(path); if (color !== -1) o.i32(color); if (a.sequence) this.sequence(a.sequence);
          o.varint(hull);
          this.vertices(v, vcount, true, true);
          for (const u of a.uvs ?? []) o.f32(u);
          this.shorts(tris, false);
          if (c >= 403) o.varint(0); // no other slots' deform timelines
          if (ne) { this.shorts(a.edges ?? [], true); o.f32(a.width); o.f32(a.height); }
          return;
        }
        case 'linkedmesh':
          head((path ? 16 : 0) | (color !== -1 ? 32 : 0) | (a.sequence ? 64 : 0) | (inherit ? 128 : 0));
          if (path) o.ref(path); if (color !== -1) o.i32(color); if (a.sequence) this.sequence(a.sequence);
          if (c >= 403) o.varint(this.curSlot); // source mesh is in the same slot
          o.varint(this.skinIndex.get(a.skin ?? 'default') ?? 0);
          o.ref(a.parent);
          if (ne) { o.f32(a.width); o.f32(a.height); }
          return;
        case 'path':
          head((a.closed ? 16 : 0) | (a.constantSpeed !== false ? 32 : 0) | (weighted ? 64 : 0));
          this.vertices(v, vcount, true, true);
          for (let i = 0; i < vcount / 3; i++) o.f32(a.lengths?.[i]);
          nonessentialColor(0xff7f00ff | 0);
          return;
        case 'point':
          head(0);
          o.f32(a.rotation); o.f32(a.x); o.f32(a.y);
          nonessentialColor(0xf1f100ff | 0);
          return;
      }
      return;
    }

    this.ref(name ?? null);
    o.byte(t);
    const seq = () => { if (c >= 401) { o.bool(a.sequence); if (a.sequence) this.sequence(a.sequence); } };
    switch (type) {
      case 'region':
        this.ref(path ?? null);
        o.f32(a.rotation); o.f32(a.x); o.f32(a.y); o.f32(num(a.scaleX, 1)); o.f32(num(a.scaleY, 1));
        o.f32(num(a.width, 32)); o.f32(num(a.height, 32)); o.i32(color);
        seq();
        return;
      case 'boundingbox': case 'clipping':
        if (type === 'clipping') o.varint(this.idx(this.slots, a.end, '클리핑 끝 슬롯'));
        this.vertices(v, vcount, true, false);
        nonessentialColor(type === 'clipping' ? 0xce3a3aff | 0 : 0x60f000ff);
        return;
      case 'mesh':
        this.ref(path ?? null); o.i32(color);
        o.varint(vcount); for (const u of a.uvs ?? []) o.f32(u);
        this.shorts(a.triangles ?? [], true);
        this.vertices(v, vcount, false, false);
        o.varint(num(a.hull));
        seq();
        if (ne) { this.shorts(a.edges ?? [], true); o.f32(a.width); o.f32(a.height); }
        return;
      case 'linkedmesh':
        this.ref(path ?? null); o.i32(color);
        this.ref(a.skin ?? null); this.ref(a.parent);
        o.bool(inherit);
        seq();
        if (ne) { o.f32(a.width); o.f32(a.height); }
        return;
      case 'path':
        o.bool(a.closed); o.bool(a.constantSpeed !== false);
        this.vertices(v, vcount, true, false);
        for (let i = 0; i < vcount / 3; i++) o.f32(a.lengths?.[i]);
        nonessentialColor(0xff7f00ff | 0);
        return;
      case 'point':
        o.f32(a.rotation); o.f32(a.x); o.f32(a.y);
        nonessentialColor(0xf1f100ff | 0);
        return;
    }
  }

  private writeEvents() {
    const { j, c, o } = this;
    const list = ent<any>(j.events);
    o.varint(list.length);
    list.forEach(([name, e], i) => {
      this.events.set(name, { i, audio: !!e.audio, data: e });
      if (c >= 402 || c < 308) o.str(name); else o.ref(name);
      o.varint(num(e.int), false); o.f32(e.float); o.str(e.string ?? null);
      o.str(e.audio ?? null);
      if (e.audio) { o.f32(num(e.volume, 1)); o.f32(e.balance); }
    });
  }

  // ------------------------------------------------------------ animations

  private curve3(k: any) {
    const { o } = this;
    const cv = k.curve;
    if (cv === 'stepped') { o.byte(1); return; }
    const arr = Array.isArray(cv) ? cv : typeof cv === 'number' ? [cv, num(k.c2), num(k.c3, 1), num(k.c4, 1)] : null;
    if (!arr) { o.byte(0); return; }
    o.byte(2); for (let i = 0; i < 4; i++) o.f32(arr[i]);
  }
  private bezierCount(keys: any[], channels: number) {
    let b = 0; for (let i = 0; i < keys.length - 1; i++) if (Array.isArray(keys[i].curve)) b += channels; return b;
  }
  /** 4.x curve of key k toward the next key. */
  private curve4(k: any, channels: number, withType = true) {
    const { o } = this;
    const cv = k.curve;
    if (cv === 'stepped') { if (withType) o.byte(1); return; }
    if (!Array.isArray(cv)) { if (withType) o.byte(0); return; }
    if (withType) o.byte(2);
    for (let i = 0; i < channels * 4; i++) o.f32(cv[i] ?? cv[i % 4]);
  }
  private tl4(keys: any[], fields: [string, number][]) {
    const { o } = this;
    o.varint(keys.length); o.varint(this.bezierCount(keys, fields.length));
    keys.forEach((k, i) => {
      o.f32(k.time); for (const [f, d] of fields) o.f32(num(k[f], d));
      if (i > 0) this.curve4(keys[i - 1], fields.length);
    });
  }
  private tl3(keys: any[], write: (k: any) => void) {
    this.o.varint(keys.length);
    keys.forEach((k, i) => { write(k); if (i < keys.length - 1) this.curve3(k); });
  }

  private writeAnimation(a: any) {
    const { c } = this;
    const saved = this.o;
    const o = (this.o = new Out(saved)); // timelines go aside so 4.x can put their count first
    let count = 0;
    const has = (keys: unknown): keys is any[] => Array.isArray(keys) && keys.length > 0;

    const slotNames = c >= 400 ? SLOT_TL4 : SLOT_TL3;
    const slots = ent<any>(a.slots).filter(([s]) => this.slots.has(s)).map(([s, tls]) => [s, ent<any>(tls).filter(([nm, keys]) => slotNames.includes(nm) && has(keys))] as const).filter(([, l]) => l.length);
    o.varint(slots.length);
    for (const [slot, list] of slots) {
      o.varint(this.slots.get(slot)!); o.varint(list.length); count += list.length;
      for (const [name, keys] of list as [string, any[]][]) {
        o.byte(slotNames.indexOf(name));
        if (name === 'attachment') { o.varint(keys.length); for (const k of keys) { o.f32(k.time); this.ref(k.name ?? null); } continue; }
        if (c < 400) {
          this.tl3(keys, (k) => {
            o.f32(k.time);
            if (name === 'color') o.i32(fromHex(k.color, -1));
            else { o.i32(fromHex(k.light, -1)); o.i32(rgbHex(k.dark, 0)); }
          });
          continue;
        }
        const chans = ({ rgba: 4, rgb: 3, rgba2: 7, rgb2: 6, alpha: 1 } as Record<string, number>)[name];
        o.varint(keys.length); o.varint(this.bezierCount(keys, chans));
        const bytes = (s: unknown, n: number, def: string) => {
          const h = (typeof s === 'string' && s ? s : def).padEnd(n * 2, 'f');
          for (let q = 0; q < n; q++) o.byte(parseInt(h.slice(q * 2, q * 2 + 2), 16));
        };
        keys.forEach((k, i) => {
          o.f32(k.time);
          if (name === 'rgba') bytes(k.color, 4, 'ffffffff');
          else if (name === 'rgb') bytes(k.color, 3, 'ffffff');
          else if (name === 'rgba2') { bytes(k.light, 4, 'ffffffff'); bytes(k.dark, 3, '000000'); }
          else if (name === 'rgb2') { bytes(k.light, 3, 'ffffff'); bytes(k.dark, 3, '000000'); }
          else o.byte(Math.round(Math.max(0, Math.min(1, num(k.value, 1))) * 255));
          if (i > 0) this.curve4(keys[i - 1], chans);
        });
      }
    }

    const boneNames = c >= 400 ? BONE_TL4 : BONE_TL3;
    const bones = ent<any>(a.bones).filter(([b]) => this.bones.has(b)).map(([b, tls]) => [b, ent<any>(tls).filter(([nm, keys]) => boneNames.includes(nm) && has(keys))] as const).filter(([, l]) => l.length);
    o.varint(bones.length);
    for (const [bone, list] of bones) {
      o.varint(this.bones.get(bone)!); o.varint(list.length); count += list.length;
      for (const [name, keys] of list as [string, any[]][]) {
        o.byte(boneNames.indexOf(name));
        const d = name.startsWith('scale') ? 1 : 0;
        if (c < 400) {
          if (name === 'rotate') this.tl3(keys, (k) => { o.f32(k.time); o.f32(k.angle); });
          else this.tl3(keys, (k) => { o.f32(k.time); o.f32(num(k.x, d)); o.f32(num(k.y, d)); });
          continue;
        }
        if (name === 'inherit') { o.varint(keys.length); for (const k of keys) { o.f32(k.time); o.byte(Math.max(0, INHERIT.indexOf(k.inherit ?? 'normal'))); } continue; }
        this.tl4(keys, name === 'translate' || name === 'scale' || name === 'shear' ? [['x', d], ['y', d]] : [['value', d]]);
      }
    }

    const ik = ent<any>(a.ik).filter(([nm, keys]) => this.ik.has(nm) && has(keys)) as [string, any[]][];
    o.varint(ik.length); count += ik.length;
    for (const [name, keys] of ik) {
      o.varint(this.ik.get(name)!);
      if (c < 400) {
        this.tl3(keys, (k) => {
          o.f32(k.time); o.f32(num(k.mix, 1)); if (c >= 308) o.f32(k.softness);
          o.byte(k.bendPositive === false ? -1 : 1); o.bool(k.compress); o.bool(k.stretch);
        });
        continue;
      }
      o.varint(keys.length); o.varint(this.bezierCount(keys, 2));
      keys.forEach((k, i) => {
        const mix = num(k.mix, 1), soft = num(k.softness);
        if (c < 402) {
          o.f32(k.time); o.f32(mix); o.f32(soft);
          if (i > 0) this.curve4(keys[i - 1], 2);
          o.byte(k.bendPositive === false ? -1 : 1); o.bool(k.compress); o.bool(k.stretch);
          return;
        }
        const prev = i > 0 ? keys[i - 1].curve : undefined;
        const f = (mix !== 0 ? 1 : 0) | (mix !== 0 && mix !== 1 ? 2 : 0) | (soft ? 4 : 0) | (k.bendPositive !== false ? 8 : 0)
          | (k.compress ? 16 : 0) | (k.stretch ? 32 : 0) | (prev === 'stepped' ? 64 : Array.isArray(prev) ? 128 : 0);
        o.byte(f); o.f32(k.time);
        if (f & 2) o.f32(mix);
        if (f & 4) o.f32(soft);
        if (f & 128) this.curve4(keys[i - 1], 2, false);
      });
    }

    const tr = ent<any>(a.transform).filter(([nm, keys]) => this.transform.has(nm) && has(keys)) as [string, any[]][];
    o.varint(tr.length); count += tr.length;
    for (const [name, keys] of tr) {
      o.varint(this.transform.get(name)!);
      if (c < 400) this.tl3(keys, (k) => { o.f32(k.time); for (const f of ['rotateMix', 'translateMix', 'scaleMix', 'shearMix']) o.f32(num(k[f], 1)); });
      else {
        const filled = keys.map((k) => { const mx = num(k.mixX, 1), ms = num(k.mixScaleX, 1); return { ...k, mixX: mx, mixY: num(k.mixY, mx), mixScaleX: ms, mixScaleY: num(k.mixScaleY, ms) }; });
        this.tl4(filled, [['mixRotate', 1], ['mixX', 1], ['mixY', 1], ['mixScaleX', 1], ['mixScaleY', 1], ['mixShearY', 1]]);
      }
    }

    const pa = ent<any>(a.path ?? a.paths).filter(([nm]) => this.path.has(nm)).map(([nm, tls]) => [nm, ent<any>(tls).filter(([t, keys]) => PATH_TL.includes(t) && has(keys))] as const).filter(([, l]) => l.length);
    o.varint(pa.length);
    for (const [name, list] of pa) {
      o.varint(this.path.get(name)!); o.varint(list.length); count += list.length;
      for (const [t, keys] of list as [string, any[]][]) {
        o.byte(PATH_TL.indexOf(t));
        if (c < 400) {
          if (t === 'mix') this.tl3(keys, (k) => { o.f32(k.time); o.f32(num(k.rotateMix, 1)); o.f32(num(k.translateMix, 1)); });
          else this.tl3(keys, (k) => { o.f32(k.time); o.f32(k[t]); });
        } else if (t === 'mix') {
          this.tl4(keys.map((k) => { const mx = num(k.mixX, 1); return { ...k, mixX: mx, mixY: num(k.mixY, mx) }; }), [['mixRotate', 1], ['mixX', 1], ['mixY', 1]]);
        } else this.tl4(keys, [['value', 0]]);
      }
    }

    if (c >= 402) {
      const ph = ent<any>(a.physics).filter(([nm]) => nm === '' || this.physics.has(nm)).map(([nm, tls]) => [nm, ent<any>(tls).filter(([t, keys]) => PHYS_TL.some(([, v]) => v === t) && has(keys))] as const).filter(([, l]) => l.length);
      o.varint(ph.length);
      for (const [name, list] of ph) {
        o.varint(name === '' ? 0 : this.physics.get(name)! + 1); o.varint(list.length); count += list.length;
        for (const [t, keys] of list as [string, any[]][]) {
          o.byte(PHYS_TL.find(([, v]) => v === t)![0]);
          if (t === 'reset') { o.varint(keys.length); for (const k of keys) o.f32(k.time); }
          else this.tl4(keys, [['value', ['mix', 'mass', 'inertia', 'damping'].includes(t) ? 1 : 0]]);
        }
      }
    }

    if (c >= 403) {
      const sl = ent<any>(a.slider).filter(([n]) => this.slider.has(n));
      o.varint(sl.length);
      for (const [n, tls] of sl) {
        const parts = (['time', 'mix'] as const).filter((t) => tls?.[t]?.length);
        o.varint(this.slider.get(n)!); o.varint(parts.length);
        for (const t of parts) { o.byte(t === 'mix' ? 1 : 0); this.tl4(tls[t], [['value', 1]]); }
      }
    }

    type Entry = { att: string; type: number; keys: any[] };
    const bySkin = new Map<string, Map<string, Entry[]>>();
    const src = c >= 401 ? a.attachments : a.deform;
    for (const [skin, slots2] of ent<any>(src)) for (const [slot, atts] of ent<any>(slots2)) for (const [att, node] of ent<any>(atts)) {
      if (!this.skinIndex.has(skin) || !this.slots.has(slot)) continue;
      const add = (type: number, keys: any[]) => {
        const m = bySkin.get(skin) ?? new Map<string, Entry[]>(); bySkin.set(skin, m);
        const l = m.get(slot) ?? []; m.set(slot, l); l.push({ att, type, keys });
      };
      if (c >= 401) { if (has(node?.deform)) add(0, node.deform); if (has(node?.sequence)) add(1, node.sequence); }
      else if (has(node)) add(0, node);
    }
    o.varint(bySkin.size);
    for (const [skin, m] of bySkin) {
      o.varint(this.skinIndex.get(skin)!); o.varint(m.size);
      for (const [slot, list] of m) {
        o.varint(this.slots.get(slot)!); o.varint(list.length); count += list.length;
        for (const e of list) {
          this.ref(e.att);
          if (c >= 401) o.byte(e.type);
          if (e.type === 1) {
            o.varint(e.keys.length);
            for (const k of e.keys) { o.f32(k.time); o.i32((Math.max(0, SEQ_MODE.indexOf(k.mode ?? 'hold')) & 0xf) | (num(k.index) << 4)); o.f32(k.delay); }
            continue;
          }
          const deform = (k: any) => {
            const vs: number[] = k.vertices ?? [];
            o.varint(vs.length);
            if (vs.length) { o.varint(num(k.offset)); for (const x of vs) o.f32(x); }
          };
          if (c < 400) { this.tl3(e.keys, (k) => { o.f32(k.time); deform(k); }); continue; }
          o.varint(e.keys.length); o.varint(this.bezierCount(e.keys, 1));
          o.f32(e.keys[0].time);
          e.keys.forEach((k, i) => {
            deform(k);
            if (i < e.keys.length - 1) { o.f32(e.keys[i + 1].time); this.curve4(k, 1); }
          });
        }
      }
    }

    const dor: any[] = a.drawOrder ?? a.draworder ?? [];
    o.varint(dor.length); if (dor.length) count++;
    for (const k of dor) {
      o.f32(k.time);
      const offs = (k.offsets ?? []).filter((x: any) => this.slots.has(x.slot)).sort((p: any, q: any) => this.slots.get(p.slot)! - this.slots.get(q.slot)!);
      o.varint(offs.length);
      for (const x of offs) { o.varint(this.slots.get(x.slot)!); o.varint(num(x.offset)); }
    }

    if (c >= 403) o.varint(0); // draw order folder timelines

    const evs: any[] = (a.events ?? []).filter((k: any) => this.events.has(k.name));
    o.varint(evs.length); if (evs.length) count++;
    for (const k of evs) {
      const e = this.events.get(k.name)!;
      o.f32(k.time); o.varint(e.i);
      o.varint(num(k.int, num(e.data.int)), false); o.f32(num(k.float, num(e.data.float)));
      const s: unknown = k.string;
      if (c >= 402) o.str(typeof s === 'string' ? s : null);
      else { o.bool(typeof s === 'string'); if (typeof s === 'string') o.str(s); }
      if (e.audio) { o.f32(num(k.volume, num(e.data.volume, 1))); o.f32(num(k.balance, num(e.data.balance))); }
    }

    if (c >= 403 && this.ne) o.i32(-1); // colour in the editor
    this.o = saved;
    if (c >= 400) saved.varint(count);
    saved.append(o);
  }
}

function hashOf(s: string) {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 16777619); h2 = Math.imul(h2 + ch, 2246822519) ^ (h2 >>> 13); }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
