// Spine 2.1.27 binary skeleton (.skel), the format Darkest Dungeon reads.
// Reads into Spine 2.1 JSON and writes from Spine 2.1 JSON, so the version converter does the rest.

import { colorHex, parseColor } from '../model/doc';

const ATT = ['region', 'boundingbox', 'mesh', 'skinnedmesh'] as const;
const TL_SCALE = 0, TL_ROTATE = 1, TL_TRANSLATE = 2, TL_ATTACHMENT = 3, TL_COLOR = 4, TL_FLIPX = 5, TL_FLIPY = 6;

class Reader {
  i = 0;
  private dv: DataView;
  constructor(private b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  byte() { if (this.i >= this.b.length) throw new Error('파일이 중간에 끊겼어요.'); return this.b[this.i++]; }
  bool() { return this.byte() !== 0; }
  f32() { const v = this.dv.getFloat32(this.i); this.i += 4; return Math.fround(v); }
  i16() { const v = this.dv.getInt16(this.i); this.i += 2; return v; }
  varint() {
    let r = 0, shift = 0, b: number;
    do { b = this.byte(); r |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80 && shift < 35);
    return r >>> 0;
  }
  str(): string | null {
    const n = this.varint();
    if (n === 0) return null;
    let s = '';
    for (let c = 0; c < n - 1; c++) {
      const b = this.byte();
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b >> 5 === 6) s += String.fromCharCode(((b & 0x1f) << 6) | (this.byte() & 0x3f));
      else s += String.fromCharCode(((b & 0x0f) << 12) | ((this.byte() & 0x3f) << 6) | (this.byte() & 0x3f));
    }
    return s;
  }
  floats() { const n = this.varint(), a: number[] = []; for (let k = 0; k < n; k++) a.push(round(this.f32())); return a; }
  shorts() { const n = this.varint(), a: number[] = []; for (let k = 0; k < n; k++) a.push(this.i16()); return a; }
  color() { return colorHex([this.byte() / 255, this.byte() / 255, this.byte() / 255, this.byte() / 255]); }
  curve(k: any) {
    const t = this.byte();
    if (t === 1) k.curve = 'stepped';
    else if (t === 2) k.curve = [round(this.f32()), round(this.f32()), round(this.f32()), round(this.f32())];
  }
}

/** Shortest decimal that reads back as the same 32-bit float, so files round-trip byte for byte. */
const round = (v: number) => {
  const f = Math.fround(v);
  for (let p = 1; p < 10; p++) { const d = +f.toPrecision(p); if (Math.fround(d) === f) return d; }
  return f;
};

export function isSkel21(bytes: Uint8Array): boolean {
  try { const r = new Reader(bytes); r.str(); const v = r.str(); return !!v && v.startsWith('2.'); } catch { return false; }
}

/** Reads a 2.1 .skel into 2.1 JSON. */
export function readSkel21(bytes: Uint8Array): any {
  const r = new Reader(bytes);
  const hash = r.str(), spine = r.str() ?? '2.1.27';
  const width = r.f32(), height = r.f32();
  const nonessential = r.bool();
  const skeleton: any = { hash, spine, width: round(width), height: round(height) };
  if (nonessential) { const images = r.str(); if (images) skeleton.images = images; }

  const bones: any[] = [];
  for (let n = r.varint(), k = 0; k < n; k++) {
    const b: any = { name: r.str() };
    const parent = r.varint() - 1;
    if (parent >= 0) b.parent = bones[parent].name;
    const x = r.f32(), y = r.f32(), sx = r.f32(), sy = r.f32(), rot = r.f32(), len = r.f32();
    if (x) b.x = round(x); if (y) b.y = round(y);
    if (sx !== 1) b.scaleX = round(sx); if (sy !== 1) b.scaleY = round(sy);
    if (rot) b.rotation = round(rot); if (len) b.length = round(len);
    if (r.bool()) b.flipX = true; if (r.bool()) b.flipY = true;
    if (!r.bool()) b.inheritScale = false; if (!r.bool()) b.inheritRotation = false;
    if (nonessential) b.color = r.color();
    bones.push(b);
  }
  const ik: any[] = [];
  for (let n = r.varint(), k = 0; k < n; k++) {
    const c: any = { name: r.str(), bones: [] as string[] };
    for (let m = r.varint(), j = 0; j < m; j++) c.bones.push(bones[r.varint()].name);
    c.target = bones[r.varint()].name;
    c.mix = round(r.f32());
    c.bendPositive = r.byte() === 1;
    ik.push(c);
  }
  const slots: any[] = [];
  for (let n = r.varint(), k = 0; k < n; k++) {
    const s: any = { name: r.str(), bone: bones[r.varint()].name };
    const color = r.color(); if (color !== 'ffffffff') s.color = color;
    const att = r.str(); if (att) s.attachment = att;
    if (r.byte()) s.additive = true;
    slots.push(s);
  }
  const skins: any = {};
  const skinNames: string[] = [];
  const readSkin = (name: string) => {
    const out: any = {};
    for (let n = r.varint(), k = 0; k < n; k++) {
      const slot = slots[r.varint()].name, atts: any = (out[slot] = {});
      for (let m = r.varint(), j = 0; j < m; j++) {
        const key = r.str()!;
        atts[key] = readAttachment(r, key, nonessential);
      }
    }
    skins[name] = out;
    skinNames.push(name);
  };
  readSkin('default');
  for (let n = r.varint(), k = 0; k < n; k++) readSkin(r.str()!);
  const events: any = {}, eventNames: string[] = [];
  for (let n = r.varint(), k = 0; k < n; k++) {
    const name = r.str()!, e: any = {};
    const i = r.varint(), f = r.f32(), s = r.str();
    if (i) e.int = i; if (f) e.float = round(f); if (s) e.string = s;
    events[name] = e; eventNames.push(name);
  }
  const animations: any = {};
  for (let n = r.varint(), k = 0; k < n; k++) {
    const name = r.str()!;
    animations[name] = readAnimation(r, bones, slots, ik, skinNames, eventNames, events);
  }
  const json: any = { skeleton, bones, slots, skins, animations };
  if (ik.length) json.ik = ik;
  if (eventNames.length) json.events = events;
  return json;
}

function readAttachment(r: Reader, key: string, nonessential: boolean): any {
  const name = r.str();
  const type = ATT[r.byte()];
  if (!type) throw new Error(`모르는 첨부물 종류예요: ${key}`);
  const a: any = {};
  if (name && name !== key) a.name = name;
  if (type !== 'region') a.type = type;
  if (type === 'region') {
    const path = r.str(); if (path) a.path = path;
    a.x = round(r.f32()); a.y = round(r.f32()); a.scaleX = round(r.f32()); a.scaleY = round(r.f32());
    a.rotation = round(r.f32()); a.width = round(r.f32()); a.height = round(r.f32());
    const c = r.color(); if (c !== 'ffffffff') a.color = c;
  } else if (type === 'boundingbox') {
    a.vertices = r.floats();
  } else {
    const path = r.str(); if (path) a.path = path;
    a.uvs = r.floats();
    a.triangles = r.shorts();
    if (type === 'mesh') a.vertices = r.floats();
    else {
      const n = r.varint(), v: number[] = [];
      for (let k = 0; k < n; k++) v.push(round(r.f32()));
      a.vertices = v;
    }
    const c = r.color(); if (c !== 'ffffffff') a.color = c;
    a.hull = r.varint();
    if (nonessential) {
      const edges: number[] = [];
      for (let n = r.varint(), k = 0; k < n; k++) edges.push(r.varint());
      a.edges = edges; a.width = round(r.f32()); a.height = round(r.f32());
    }
  }
  return a;
}

function readAnimation(r: Reader, bones: any[], slots: any[], ik: any[], skinNames: string[], eventNames: string[], events: any): any {
  const a: any = {};
  const keysCurve = (count: number, read: (k: any) => void) => {
    const out: any[] = [];
    for (let i = 0; i < count; i++) { const k: any = { time: round(r.f32()) }; read(k); if (i < count - 1) r.curve(k); out.push(k); }
    return out;
  };
  for (let n = r.varint(), k = 0; k < n; k++) {
    const slot = slots[r.varint()].name, tls: any = ((a.slots ??= {})[slot] = {});
    for (let m = r.varint(), j = 0; j < m; j++) {
      const type = r.byte(), count = r.varint();
      if (type === TL_COLOR) tls.color = keysCurve(count, (key) => { key.color = r.color(); });
      else if (type === TL_ATTACHMENT) {
        tls.attachment = [];
        for (let i = 0; i < count; i++) tls.attachment.push({ time: round(r.f32()), name: r.str() });
      } else throw new Error('모르는 슬롯 타임라인이에요.');
    }
  }
  for (let n = r.varint(), k = 0; k < n; k++) {
    const bone = bones[r.varint()].name, tls: any = ((a.bones ??= {})[bone] = {});
    for (let m = r.varint(), j = 0; j < m; j++) {
      const type = r.byte(), count = r.varint();
      if (type === TL_ROTATE) tls.rotate = keysCurve(count, (key) => { key.angle = round(r.f32()); });
      else if (type === TL_TRANSLATE || type === TL_SCALE) {
        tls[type === TL_TRANSLATE ? 'translate' : 'scale'] = keysCurve(count, (key) => { key.x = round(r.f32()); key.y = round(r.f32()); });
      } else if (type === TL_FLIPX || type === TL_FLIPY) {
        const list: any[] = (tls[type === TL_FLIPX ? 'flipX' : 'flipY'] = []);
        for (let i = 0; i < count; i++) list.push({ time: round(r.f32()), [type === TL_FLIPX ? 'x' : 'y']: r.bool() });
      } else throw new Error('모르는 뼈 타임라인이에요.');
    }
  }
  for (let n = r.varint(), k = 0; k < n; k++) {
    const c = ik[r.varint()].name;
    (a.ik ??= {})[c] = keysCurve(r.varint(), (key) => { key.mix = round(r.f32()); key.bendPositive = r.byte() === 1; });
  }
  for (let n = r.varint(), k = 0; k < n; k++) {
    const skin = skinNames[r.varint()];
    for (let m = r.varint(), j = 0; j < m; j++) {
      const slot = slots[r.varint()].name;
      for (let q = r.varint(), p = 0; p < q; p++) {
        const att = r.str()!;
        const keys = keysCurve(r.varint(), (key) => {
          const end = r.varint();
          if (end === 0) return;
          const start = r.varint();
          const v: number[] = [];
          for (let i = 0; i < end; i++) v.push(round(r.f32()));
          if (start) key.offset = start;
          key.vertices = v;
        });
        (((a.ffd ??= {})[skin] ??= {})[slot] ??= {})[att] = keys;
      }
    }
  }
  const dn = r.varint();
  if (dn) {
    a.drawOrder = [];
    for (let k = 0; k < dn; k++) {
      const offsets: any[] = [];
      for (let m = r.varint(), j = 0; j < m; j++) offsets.push({ slot: slots[r.varint()].name, offset: r.varint() | 0 });
      const key: any = { time: round(r.f32()) };
      if (offsets.length) key.offsets = offsets;
      a.drawOrder.push(key);
    }
  }
  const en = r.varint();
  if (en) {
    a.events = [];
    for (let k = 0; k < en; k++) {
      const time = round(r.f32()), name = eventNames[r.varint()];
      const e: any = { time, name };
      const i = r.varint(), f = r.f32();
      if (i !== (events[name].int ?? 0)) e.int = i;
      if (round(f) !== (events[name].float ?? 0)) e.float = round(f);
      if (r.bool()) { const s = r.str(); if (s !== null) e.string = s; }
      a.events.push(e);
    }
  }
  return a;
}

class Writer {
  private buf = new Uint8Array(1 << 16);
  n = 0;
  private dv = new DataView(this.buf.buffer);
  private grow(k: number) {
    if (this.n + k <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    b.set(this.buf); this.buf = b; this.dv = new DataView(b.buffer);
  }
  byte(v: number) { this.grow(1); this.buf[this.n++] = v & 0xff; }
  bool(v: unknown) { this.byte(v ? 1 : 0); }
  f32(v: number) { this.grow(4); this.dv.setFloat32(this.n, v || 0); this.n += 4; }
  i16(v: number) { this.grow(2); this.dv.setInt16(this.n, v); this.n += 2; }
  varint(v: number) {
    v >>>= 0;
    do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; this.byte(b); } while (v);
  }
  str(s: string | null | undefined) {
    if (s === null || s === undefined) { this.varint(0); return; }
    this.varint(s.length + 1);
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      if (c < 0x80) this.byte(c);
      else if (c < 0x800) { this.byte(0xc0 | (c >> 6)); this.byte(0x80 | (c & 0x3f)); }
      else { this.byte(0xe0 | (c >> 12)); this.byte(0x80 | ((c >> 6) & 0x3f)); this.byte(0x80 | (c & 0x3f)); }
    }
  }
  floats(a: number[]) { this.varint(a.length); for (const v of a) this.f32(v); }
  shorts(a: number[]) { this.varint(a.length); for (const v of a) this.i16(v); }
  color(hex: string | undefined) { for (const c of parseColor(hex)) this.byte(Math.round(Math.min(1, Math.max(0, c)) * 255)); }
  curve(k: any) {
    const c = k.curve;
    if (c === 'stepped') this.byte(1);
    else if (Array.isArray(c) && c.length >= 4 && !(c[0] === 0 && c[1] === 0 && c[2] === 1 && c[3] === 1)) { this.byte(2); for (let i = 0; i < 4; i++) this.f32(c[i]); }
    else this.byte(0);
  }
  bytes() { return this.buf.slice(0, this.n); }
}

/** Writes Spine 2.1 JSON (from exportJson(doc, '2.1')) as a 2.1.27 .skel. */
export function writeSkel21(json: any, opts: { nonessential?: boolean } = {}): Uint8Array {
  const w = new Writer();
  const ne = !!opts.nonessential;
  const sk = json.skeleton ?? {};
  w.str(sk.hash ?? hashOf(json));
  w.str('2.1.27');
  w.f32(sk.width ?? 0); w.f32(sk.height ?? 0);
  w.bool(ne);
  if (ne) w.str(sk.images ?? null);

  const bones: any[] = json.bones ?? [];
  const boneIdx = new Map(bones.map((b, i) => [b.name, i]));
  const bi = (name: string) => { const i = boneIdx.get(name); if (i === undefined) throw new Error(`없는 뼈를 가리켜요: ${name}`); return i; };
  w.varint(bones.length);
  for (const b of bones) {
    w.str(b.name);
    w.varint(b.parent ? bi(b.parent) + 1 : 0);
    w.f32(b.x ?? 0); w.f32(b.y ?? 0); w.f32(b.scaleX ?? 1); w.f32(b.scaleY ?? 1); w.f32(b.rotation ?? 0); w.f32(b.length ?? 0);
    w.bool(b.flipX); w.bool(b.flipY); w.bool(b.inheritScale !== false); w.bool(b.inheritRotation !== false);
    if (ne) w.color(b.color ?? '989898ff');
  }
  const ik: any[] = json.ik ?? [];
  const ikIdx = new Map(ik.map((c, i) => [c.name, i]));
  w.varint(ik.length);
  for (const c of ik) {
    w.str(c.name);
    w.varint(c.bones.length); for (const b of c.bones) w.varint(bi(b));
    w.varint(bi(c.target)); w.f32(c.mix ?? 1); w.byte(c.bendPositive === false ? 255 : 1);
  }
  const slots: any[] = json.slots ?? [];
  const slotIdx = new Map(slots.map((s, i) => [s.name, i]));
  const si = (name: string) => { const i = slotIdx.get(name); if (i === undefined) throw new Error(`없는 슬롯을 가리켜요: ${name}`); return i; };
  w.varint(slots.length);
  for (const s of slots) { w.str(s.name); w.varint(bi(s.bone)); w.color(s.color); w.str(s.attachment ?? null); w.bool(s.additive); }

  const skins: Record<string, any> = json.skins ?? {};
  const skinNames = ['default', ...Object.keys(skins).filter((n) => n !== 'default')];
  const writeSkin = (skin: any) => {
    const entries = Object.entries(skin ?? {}).filter(([slot]) => slotIdx.has(slot));
    w.varint(entries.length);
    for (const [slot, atts] of entries as [string, any][]) {
      w.varint(si(slot));
      const list = Object.entries(atts);
      w.varint(list.length);
      for (const [key, a] of list as [string, any][]) { w.str(key); writeAttachment(w, key, a, ne); }
    }
  };
  writeSkin(skins.default);
  w.varint(skinNames.length - 1);
  for (const n of skinNames.slice(1)) { w.str(n); writeSkin(skins[n]); }

  const events: Record<string, any> = json.events ?? {};
  const eventNames = Object.keys(events);
  w.varint(eventNames.length);
  for (const n of eventNames) { const e = events[n]; w.str(n); w.varint(e.int ?? 0); w.f32(e.float ?? 0); w.str(e.string ?? null); }

  const anims = Object.entries(json.animations ?? {});
  w.varint(anims.length);
  for (const [name, a] of anims as [string, any][]) {
    w.str(name);
    const curveKeys = (keys: any[], write: (k: any) => void) => {
      w.varint(keys.length);
      keys.forEach((k, i) => { w.f32(k.time ?? 0); write(k); if (i < keys.length - 1) w.curve(k); });
    };
    const slotTls = Object.entries(a.slots ?? {}).filter(([, t]: any) => t.color?.length || t.attachment?.length);
    w.varint(slotTls.length);
    for (const [slot, t] of slotTls as [string, any][]) {
      w.varint(si(slot));
      const kinds = ['attachment', 'color'].filter((k) => t[k]?.length);
      w.varint(kinds.length);
      for (const kind of kinds) {
        if (kind === 'color') { w.byte(TL_COLOR); curveKeys(t.color, (k) => w.color(k.color)); }
        else { w.byte(TL_ATTACHMENT); w.varint(t.attachment.length); for (const k of t.attachment) { w.f32(k.time ?? 0); w.str(k.name ?? null); } }
      }
    }
    const boneTls = Object.entries(a.bones ?? {}).filter(([, t]: any) => ['rotate', 'translate', 'scale', 'flipX', 'flipY'].some((k) => t[k]?.length));
    w.varint(boneTls.length);
    for (const [bone, t] of boneTls as [string, any][]) {
      w.varint(bi(bone));
      const kinds = ['scale', 'rotate', 'translate', 'flipX', 'flipY'].filter((k) => t[k]?.length);
      w.varint(kinds.length);
      for (const kind of kinds) {
        if (kind === 'rotate') { w.byte(TL_ROTATE); curveKeys(t.rotate, (k) => w.f32(k.angle ?? 0)); }
        else if (kind === 'translate' || kind === 'scale') {
          const d = kind === 'scale' ? 1 : 0;
          w.byte(kind === 'translate' ? TL_TRANSLATE : TL_SCALE); curveKeys(t[kind], (k) => { w.f32(k.x ?? d); w.f32(k.y ?? d); });
        } else {
          w.byte(kind === 'flipX' ? TL_FLIPX : TL_FLIPY); w.varint(t[kind].length);
          for (const k of t[kind]) { w.f32(k.time ?? 0); w.bool(kind === 'flipX' ? k.x : k.y); }
        }
      }
    }
    const ikTls = Object.entries(a.ik ?? {}).filter(([n]) => ikIdx.has(n));
    w.varint(ikTls.length);
    for (const [n, keys] of ikTls as [string, any[]][]) {
      w.varint(ikIdx.get(n)!);
      curveKeys(keys, (k) => { w.f32(k.mix ?? 1); w.byte(k.bendPositive === false ? 255 : 1); });
    }
    const ffd = Object.entries(a.ffd ?? {});
    w.varint(ffd.length);
    for (const [skin, slotsMap] of ffd as [string, any][]) {
      const idx = skinNames.indexOf(skin);
      w.varint(idx < 0 ? 0 : idx);
      const ss = Object.entries(slotsMap);
      w.varint(ss.length);
      for (const [slot, atts] of ss as [string, any][]) {
        w.varint(si(slot));
        const list = Object.entries(atts);
        w.varint(list.length);
        for (const [att, keys] of list as [string, any[]][]) {
          w.str(att);
          curveKeys(keys, (k) => {
            const v: number[] = k.vertices ?? [];
            w.varint(v.length);
            if (v.length) { w.varint(k.offset ?? 0); for (const x of v) w.f32(x); }
          });
        }
      }
    }
    const dor: any[] = a.drawOrder ?? a.draworder ?? [];
    w.varint(dor.length);
    for (const k of dor) {
      const offs: any[] = k.offsets ?? [];
      w.varint(offs.length);
      for (const o of offs) { w.varint(si(o.slot)); w.varint(o.offset); }
      w.f32(k.time ?? 0);
    }
    const ev: any[] = a.events ?? [];
    w.varint(ev.length);
    for (const e of ev) {
      const d = events[e.name] ?? {};
      w.f32(e.time ?? 0); w.varint(Math.max(0, eventNames.indexOf(e.name)));
      w.varint(e.int ?? d.int ?? 0); w.f32(e.float ?? d.float ?? 0);
      const s = e.string ?? null;
      w.bool(s !== null && s !== (d.string ?? null));
      if (s !== null && s !== (d.string ?? null)) w.str(s);
    }
  }
  return w.bytes();
}

function writeAttachment(w: Writer, key: string, a: any, ne: boolean) {
  let type = a.type ?? 'region';
  if (type === 'mesh' && a.vertices.length > a.uvs.length) type = 'skinnedmesh';
  const t = ATT.indexOf(type);
  if (t < 0) throw new Error(`2.1 바이너리에 못 넣는 첨부물이에요: ${key} (${type})`);
  w.str(a.name && a.name !== key ? a.name : null);
  w.byte(t);
  if (type === 'region') {
    w.str(a.path ?? null);
    w.f32(a.x ?? 0); w.f32(a.y ?? 0); w.f32(a.scaleX ?? 1); w.f32(a.scaleY ?? 1); w.f32(a.rotation ?? 0); w.f32(a.width ?? 32); w.f32(a.height ?? 32);
    w.color(a.color);
  } else if (type === 'boundingbox') {
    w.floats(a.vertices);
  } else {
    w.str(a.path ?? null);
    w.floats(a.uvs); w.shorts(a.triangles);
    if (type === 'mesh') w.floats(a.vertices);
    else { w.varint(a.vertices.length); for (const v of a.vertices) w.f32(v); }
    w.color(a.color);
    w.varint(a.hull ?? 0);
    if (ne) { const e: number[] = a.edges ?? []; w.varint(e.length); for (const v of e) w.varint(v); w.f32(a.width ?? 0); w.f32(a.height ?? 0); }
  }
}

function hashOf(json: any): string {
  const s = JSON.stringify(json);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return btoa(String.fromCharCode(...[h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255, s.length & 255, (s.length >> 8) & 255])).replace(/=+$/, '');
}
