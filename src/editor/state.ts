// Editor state: the document, images, selection, mode, time, and undo history.

import { newDoc, defaultSkin, type AnimationData, type SpineDoc } from '../model/doc';
import { prune, setKey } from '../model/keys';
import { Skeleton, animationDuration, applyAnimation } from '../pose/skeleton';

export interface ImageEntry { name: string; canvas: HTMLCanvasElement; w: number; h: number; version: number }

export type Sel =
  | { kind: 'bone'; name: string }
  | { kind: 'slot'; name: string }
  | { kind: 'attachment'; slot: string; name: string }
  | { kind: 'ik'; name: string }
  | { kind: 'physics'; name: string }
  | { kind: 'skeleton' }
  | null;

export type Tool = 'rotate' | 'translate' | 'scale' | 'create' | 'pose' | 'mesh' | 'weights';
export type Mode = 'setup' | 'animate';

type Listener = (why: string) => void;

export class Editor {
  doc: SpineDoc = newDoc();
  images = new Map<string, ImageEntry>();
  sk!: Skeleton;
  sel: Sel = null;
  /** Extra selected bones (shift-click), used for IK creation and weights. */
  multi: string[] = [];
  mode: Mode = 'setup';
  tool: Tool = 'rotate';
  anim: string | null = null;
  time = 0;
  playing = false;
  loop = true;
  speed = 1;
  onion = false;
  showImages = true;
  showBones = true;
  showMesh = true;
  skin: string | null = null;
  /** Selected keys in the dopesheet: "group|owner|name|skin|att@time". */
  selKeys = new Set<string>();
  projectName = '새 캐릭터';
  dirty = false;
  private undo: string[] = [];
  private redo: string[] = [];
  private listeners = new Set<Listener>();
  private pending: string | null = null;

  constructor() { this.rebuild(); }

  on(f: Listener) { this.listeners.add(f); return () => this.listeners.delete(f); }
  emit(why: string) { for (const f of this.listeners) f(why); }

  get fps() { return (this.doc.skeleton.fps as number | undefined) ?? 30; }
  get current(): AnimationData | undefined { return this.anim ? this.doc.animations?.[this.anim] : undefined; }
  get duration() { return Math.max(animationDuration(this.current), 0); }

  rebuild() {
    this.sk = new Skeleton(this.doc);
    this.sk.skin = this.skin;
    this.pose();
  }

  /** Poses the skeleton for the current mode and time. */
  pose(physicsDt = 0) {
    const sk = this.sk;
    if (this.mode === 'animate' && this.current) applyAnimation(sk, this.current, this.time);
    else sk.setToSetup();
    sk.physicsDelta = physicsDt;
    sk.updateWorld();
  }

  /** Records an undo step, runs the change, then refreshes. */
  edit(label: string, fn: () => void) {
    this.begin();
    fn();
    this.commit(label);
  }
  /** Starts a change that ends with commit() (used by drags). */
  begin() { if (this.pending === null) this.pending = JSON.stringify(this.doc); }
  commit(label: string) {
    if (this.pending === null) return;
    const before = this.pending;
    this.pending = null;
    if (this.current) prune(this.current);
    if (JSON.stringify(this.doc) === before) { this.rebuild(); this.emit('pose'); return; }
    this.undo.push(before);
    if (this.undo.length > 200) this.undo.shift();
    this.redo.length = 0;
    this.dirty = true;
    this.rebuild();
    this.emit('doc:' + label);
  }
  cancel() {
    if (this.pending === null) return;
    this.doc = JSON.parse(this.pending);
    this.pending = null;
    this.rebuild();
    this.emit('doc:cancel');
  }
  get dragging() { return this.pending !== null; }
  canUndo() { return this.undo.length > 0; }
  canRedo() { return this.redo.length > 0; }
  doUndo() {
    const s = this.undo.pop();
    if (!s) return;
    this.redo.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    this.fixRefs();
    this.rebuild();
    this.emit('doc:undo');
  }
  doRedo() {
    const s = this.redo.pop();
    if (!s) return;
    this.undo.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    this.fixRefs();
    this.rebuild();
    this.emit('doc:redo');
  }

  /** Replaces the whole project. */
  load(doc: SpineDoc, images: Map<string, ImageEntry>, name?: string) {
    this.doc = doc;
    defaultSkin(doc);
    doc.animations ??= {};
    doc.slots ??= [];
    this.images = images;
    this.undo.length = 0; this.redo.length = 0;
    this.sel = null; this.multi = []; this.selKeys.clear();
    this.anim = Object.keys(doc.animations)[0] ?? null;
    this.time = 0; this.playing = false;
    this.skin = null;
    if (name) this.projectName = name;
    this.dirty = false;
    this.rebuild();
    this.emit('load');
  }

  /** Drops selections that no longer exist after undo or delete. */
  fixRefs() {
    const s = this.sel;
    if (s?.kind === 'bone' && !this.doc.bones.some((b) => b.name === s.name)) this.sel = null;
    if (s?.kind === 'slot' && !this.doc.slots?.some((b) => b.name === s.name)) this.sel = null;
    if (s?.kind === 'ik' && !this.doc.ik?.some((b) => b.name === s.name)) this.sel = null;
    if (s?.kind === 'physics' && !this.doc.physics?.some((b) => b.name === s.name)) this.sel = null;
    if (this.anim && !this.doc.animations?.[this.anim]) this.anim = Object.keys(this.doc.animations ?? {})[0] ?? null;
    if (this.skin && !this.doc.skins?.some((k) => k.name === this.skin)) this.skin = null;
    this.multi = this.multi.filter((n) => this.doc.bones.some((b) => b.name === n));
  }

  select(s: Sel, add = false) {
    if (add && s?.kind === 'bone') {
      if (this.multi.includes(s.name)) this.multi = this.multi.filter((n) => n !== s.name);
      else this.multi.push(s.name);
    } else {
      this.multi = s?.kind === 'bone' ? [s.name] : [];
    }
    this.sel = s;
    this.emit('select');
  }

  setMode(m: Mode) {
    if (this.mode === m) return;
    this.mode = m;
    if (m === 'animate' && !this.anim) this.ensureAnimation();
    if (m === 'setup') this.playing = false;
    this.pose();
    this.emit('mode');
  }

  ensureAnimation(): string {
    this.doc.animations ??= {};
    if (!this.anim || !this.doc.animations[this.anim]) {
      const names = Object.keys(this.doc.animations);
      if (names.length) this.anim = names[0];
      else { this.doc.animations.idle = {}; this.anim = 'idle'; }
    }
    return this.anim!;
  }

  setTime(t: number) {
    const fps = this.fps;
    this.time = Math.max(0, this.playing ? t : Math.round(t * fps) / fps);
    this.pose();
    this.emit('time');
  }

  // ----- keying helpers (animate mode) -----

  boneKeys(bone: string) {
    const a = this.current!;
    a.bones ??= {};
    return (a.bones[bone] ??= {});
  }
  slotKeys(slot: string) {
    const a = this.current!;
    a.slots ??= {};
    return (a.slots[slot] ??= {});
  }

  /** Writes keys for a bone's current local pose at the current time. */
  keyBone(name: string, which: ('rotate' | 'translate' | 'scale' | 'shear')[]) {
    const b = this.sk.boneByName.get(name);
    if (!b || !this.current) return;
    const d = b.data, tls = this.boneKeys(name), t = this.time;
    for (const w of which) {
      const keys = (tls[w] ??= []);
      if (w === 'rotate') setKey(keys, w, t, { value: round(b.rotation - (d.rotation ?? 0)) });
      if (w === 'translate') setKey(keys, w, t, { x: round(b.x - (d.x ?? 0)), y: round(b.y - (d.y ?? 0)) });
      if (w === 'scale') setKey(keys, w, t, { x: round(b.scaleX / ((d.scaleX ?? 1) || 1)), y: round(b.scaleY / ((d.scaleY ?? 1) || 1)) });
      if (w === 'shear') setKey(keys, w, t, { x: round(b.shearX - (d.shearX ?? 0)), y: round(b.shearY - (d.shearY ?? 0)) });
    }
    // Split timelines (translatex etc.) would add on top; fold them in so the new key shows what you see.
    for (const s of ['translatex', 'translatey', 'scalex', 'scaley', 'shearx', 'sheary']) if (tls[s] && which.some((w) => s.startsWith(w))) delete tls[s];
  }

  /** Physics springs need a stepped pose each frame while playing. */
  tick(dt: number) {
    if (!this.playing || !this.current) { this.pose(dt); return; }
    let t = this.time + dt * this.speed;
    const dur = this.duration;
    if (dur <= 0) t = 0;
    else if (t > dur) { if (this.loop) { t %= dur; this.sk.resetPhysics(); } else { t = dur; this.playing = false; } }
    this.time = t;
    this.pose(dt * this.speed);
    this.emit('time');
  }
}

export const round = (v: number) => Math.round(v * 1000) / 1000;
