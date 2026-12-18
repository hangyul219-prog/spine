import { isolateSets } from '../model/isolate';
// Editor state: the document, images, selection, mode, time, and undo history.

import { eventsBetween, playEvent } from './audio';
import { activeRange, advance, type PlayRange } from '../model/playrange';
import { newDoc, defaultSkin, type AnimationData, type SpineDoc } from '../model/doc';
import { prune, setKey, steppedAnimation } from '../model/keys';
import { parseSnap, type Snap, type SnapKind } from '../model/snap';
import { Skeleton, animationDuration, applyAnimation } from '../pose/skeleton';
import { buildAnimations, type SpineEvent } from '../pose/animation';
import { AnimationState, AnimationStateData, type TrackEntry } from '../pose/state';

export interface ImageEntry { name: string; canvas: HTMLCanvasElement; w: number; h: number; version: number }

export type Sel =
  | { kind: 'bone'; name: string }
  | { kind: 'slot'; name: string }
  | { kind: 'attachment'; slot: string; name: string }
  | { kind: 'ik'; name: string }
  | { kind: 'transform'; name: string }
  | { kind: 'path'; name: string }
  | { kind: 'physics'; name: string }
  | { kind: 'slider'; name: string }
  | { kind: 'skeleton' }
  | null;

export type Tool = 'rotate' | 'translate' | 'scale' | 'shear' | 'length' | 'create' | 'pose' | 'mesh' | 'weights';
export type Mode = 'setup' | 'animate' | 'preview';

/** What a preview track should play, kept so the preview can be rebuilt after the document changes. */
export interface PreviewTrack {
  anim: string; loop: boolean; alpha: number; additive: boolean; mix: number | null; fadeOut?: boolean;
  /** Track speed (the entry's timeScale), played backwards, hold the previous track while mixing in, shortest way round for rotations. */
  speed?: number; reverse?: boolean; hold?: boolean; shortest?: boolean;
}

type Listener = (why: string) => void;

export class Editor {
  doc: SpineDoc = newDoc();
  images = new Map<string, ImageEntry>();
  sk!: Skeleton;
  sel: Sel = null;
  /** Extra selected bones (shift-click), used for IK creation and weights. */
  multi: string[] = [];
  /** Set Parent waiting for a click on the new parent: the bones that will move. */
  parentPick: string[] | null = null;
  /** Bones whose mesh weights the weight tools leave alone (Spine's lock column). */
  weightLocks = new Set<string>();
  /** Soft vertex dragging: points within this many screen pixels of the dragged ones follow with a smooth falloff (0 = off). */
  softRadius = 0;
  /** Snapping steps while dragging (0 = off), kept between visits. */
  snap: Snap = parseSnap(typeof localStorage !== 'undefined' ? localStorage.getItem('spine-studio-snap') : null);
  setSnap(kind: SnapKind, step: number) {
    this.snap = { ...this.snap, [kind]: step };
    try { localStorage.setItem('spine-studio-snap', JSON.stringify(this.snap)); } catch { /* private mode */ }
    this.emit('ui');
  }
  /** Mesh sculpt brush: drag over a mesh to push its points along, puff them out from the brush (Alt pulls in) or even them out. */
  sculpt: '' | 'push' | 'inflate' | 'smooth' = '';
  mode: Mode = 'setup';
  tool: Tool = 'rotate';
  anim: string | null = null;
  time = 0;
  playing = false;
  loop = true;
  /** Play range on the ruler (Spine's loop range): playback stays inside it. Kept per animation, not saved. */
  playRange: PlayRange | null = null;
  get range() { return activeRange(this.playRange, this.anim, this.duration); }
  speed = 1;
  onion = false;
  /** Ghosting (onion skin): how many ghosts before/after, frames apart, at keys only, colors and opacity. */
  ghost = { before: 2, after: 2, step: 3, keysOnly: false, beforeColor: 'ff6666', afterColor: '66aaff', opacity: 0.3, selectedOnly: false };
  /** Playback view: show only the key poses (no tweening), or snap to whole frames. */
  stepped = false;
  interpolated = true;
  /** Editor-only visibility, like Spine's tree dots: hidden bones aren't drawn or picked; hidden slots aren't drawn. */
  hiddenBones = new Set<string>();
  hiddenSlots = new Set<string>();
  /** Bones that can't be picked in the viewport (still selectable in the tree). */
  lockedBones = new Set<string>();
  /** Setup mode: keep child bones / attachments in place while their bone is transformed. */
  /** Spine's axes for the move tool's arrows: the stage, the parent bone or the bone itself. */
  axes: import('../model/axes').Axes = 'world';
  compBones = false;
  compImages = false;
  /** A picture under the stage to line parts up on (a finished illustration). Only for the editor, never exported. */
  reference: { image: string; x: number; y: number; scale: number; rotation: number; opacity: number; show: boolean } | null = null;
  boneLocked(name: string) { return this.lockedBones.has(name); }
  /** Ctrl+H: show everything again. */
  showAll() { this.hiddenBones.clear(); this.hiddenSlots.clear(); this.isolated = false; this.emit('ui'); }
  /** Shift+H: show only the picked bones (with what's under them) and slots; again shows everything. False when nothing is picked. */
  isolated = false;
  toggleIsolate(): 'on' | 'off' | 'none' {
    if (this.isolated) { this.showAll(); return 'off'; }
    const sel = this.sel, bones = [...this.multi], slots: string[] = [];
    if (sel?.kind === 'bone' && !bones.includes(sel.name)) bones.push(sel.name);
    if (sel?.kind === 'slot') slots.push(sel.name);
    if (sel?.kind === 'attachment') slots.push(sel.slot);
    if (!bones.length && !slots.length) return 'none';
    const { hideBones, hideSlots } = isolateSets(this.doc, bones, slots);
    this.hiddenBones = hideBones; this.hiddenSlots = hideSlots; this.isolated = true;
    this.emit('ui');
    return 'on';
  }
  showImages = true;
  showBones = true;
  showMesh = true;
  /** Names in the viewport, as Spine's Names option: bones, and the slots that show something. */
  showBoneNames = false;
  /** Draw the selected bones' motion paths (one dot per frame) in animate mode. */
  showMotionPath = false;
  showSlotNames = false;
  skin: string | null = null;
  /** Selected keys in the dopesheet: "group|owner|name|skin|att@time". */
  selKeys = new Set<string>();
  projectName = '새 캐릭터';
  dirty = false;
  private undo: string[] = [];
  private redo: string[] = [];
  private listeners = new Set<Listener>();
  private pending: string | null = null;

  /** Preview mode: the runtime's track player, its crossfade settings and what each track was last told. */
  previewState: AnimationState | null = null;
  previewMixDefault = 0.2;
  previewMixes: { from: string; to: string; duration: number }[] = [];
  previewTracks: (PreviewTrack | null)[] = [{ anim: '', loop: true, alpha: 1, additive: false, mix: null }];
  previewEvents: { time: number; text: string }[] = [];
  previewClock = 0;
  /** Skins combined over the current one while previewing, like checking several skins in Spine's preview. */
  previewSkins: string[] = [];

  constructor() { this.rebuild(); }

  on(f: Listener) { this.listeners.add(f); return () => this.listeners.delete(f); }
  /** Counts every change but a time step, so views can cache what they work out from the document. */
  changes = 0;
  emit(why: string) { if (why !== 'time') this.changes++; for (const f of this.listeners) f(why); }

  get fps() { return (this.doc.skeleton.fps as number | undefined) ?? 30; }
  get current(): AnimationData | undefined { return this.anim ? this.doc.animations?.[this.anim] : undefined; }
  get duration() { return Math.max(animationDuration(this.current), 0); }

  rebuild() {
    this.sk = new Skeleton(this.doc);
    this.sk.skin = this.skin;
    if (this.mode === 'preview') this.startPreview();
    this.pose();
  }

  /** A fresh track player on the current skeleton, replaying what each track was set to. */
  startPreview() {
    const data = new AnimationStateData(buildAnimations(this.sk));
    data.defaultMix = this.previewMixDefault;
    for (const m of this.previewMixes) data.setMix(m.from, m.to, m.duration);
    const st = new AnimationState(data);
    st.listeners.push({
      event: (e: TrackEntry, ev: SpineEvent) => (playEvent(this.doc.events?.[ev.name], { volume: (ev as any).volume, balance: (ev as any).balance }), this.logPreview(`${e.trackIndex}번 트랙 ${e.animation.name}: 이벤트 "${ev.name}"` + (ev.stringValue ? ` (${ev.stringValue})` : ''))),
      complete: (e: TrackEntry) => this.logPreview(`${e.trackIndex}번 트랙 ${e.animation.name} 한 바퀴 끝`),
    });
    this.previewState = st;
    this.sk.setToSetup();
    this.sk.resetPhysics();
    this.previewTracks.forEach((t, i) => { if (t?.anim && data.animations.has(t.anim)) this.previewSet(i, t, false); });
  }

  private logPreview(text: string) {
    this.previewEvents.unshift({ time: this.previewClock, text });
    this.previewEvents.length = Math.min(this.previewEvents.length, 30);
  }

  /** Mix settings changed: carry them into the running player without restarting it. */
  previewMixChanged() {
    const d = this.previewState?.data;
    if (!d) return;
    d.defaultMix = this.previewMixDefault;
    d.mixes.clear();
    for (const m of this.previewMixes) d.setMix(m.from, m.to, m.duration);
    this.emit('preview');
  }

  /** Plays an animation on a track now (crossfading from what was there), or queues it after the current one. */
  previewSet(track: number, t: PreviewTrack, queue: boolean) {
    const st = this.previewState;
    if (!st || !st.data.animations.has(t.anim)) return;
    this.previewTracks[track] = { ...t };
    const e = queue ? st.addAnimation(track, t.anim, t.loop, 0) : st.setAnimation(track, t.anim, t.loop);
    e.alpha = t.alpha;
    e.timeScale = t.speed ?? 1;
    e.reverse = !!t.reverse;
    e.holdPrevious = !!t.hold;
    e.shortestRotation = !!t.shortest;
    if (t.additive && track > 0) e.mixBlend = 3;
    if (t.mix !== null) { if (queue) e.setMixDurationWithDelay(t.mix, 0); else e.mixDuration = t.mix; }
    // The usual game pattern for a one-shot on an upper track: play it, then mix back to whatever is below.
    if (t.fadeOut && !t.loop) st.addEmptyAnimation(track, t.mix ?? st.data.defaultMix, 0);
    this.emit('preview');
  }

  /** Fades a track out to nothing over its mix time. */
  previewEmpty(track: number) {
    const st = this.previewState;
    if (!st) return;
    st.setEmptyAnimation(track, this.previewTracks[track]?.mix ?? this.previewMixDefault);
    this.emit('preview');
  }

  previewRestart() {
    this.previewEvents = [];
    this.previewClock = 0;
    this.startPreview();
    this.pose();
    this.emit('preview');
  }

  /** Preview physics, as in Spine 4.2's preview: the character dragged by the mouse (springs back when let go),
   * and wind and gravity added to every physics constraint. Only for looking; nothing is saved. */
  previewOffset = { x: 0, y: 0 };
  previewDrag = false;
  previewWind = 0;
  previewGravity = 0;
  private physAdded = { wind: 0, gravity: 0 };
  /** Whether preview physics has motion to show while playback is paused. */
  get previewMoving() { return this.previewDrag || Math.abs(this.previewOffset.x) > 0.05 || Math.abs(this.previewOffset.y) > 0.05; }

  /** Poses the skeleton for the current mode and time. `advance` false holds the animations still while physics steps. */
  pose(physicsDt = 0, advance = true) {
    const sk = this.sk;
    // Take back the preview's wind and gravity before the animations set the constraints again.
    for (const c of sk.physics) { c.wind -= this.physAdded.wind; c.gravity -= this.physAdded.gravity; }
    this.physAdded = { wind: 0, gravity: 0 };
    if (this.mode !== 'preview' && (this.previewOffset.x || this.previewOffset.y)) { this.previewOffset = { x: 0, y: 0 }; this.previewDrag = false; sk.x = 0; sk.y = 0; }
    sk.extraSkins = this.mode === 'preview' ? this.previewSkins.filter((n) => n !== this.skin && this.doc.skins?.some((k) => k.name === n)) : [];
    if (this.mode === 'preview' && this.previewState) {
      const animDt = advance ? physicsDt : 0;
      this.previewClock += animDt;
      this.previewState.update(animDt);
      this.previewState.apply(sk);
      for (const c of sk.physics) { c.wind += this.previewWind; c.gravity += this.previewGravity; }
      this.physAdded = { wind: this.previewWind, gravity: this.previewGravity };
      // Let go of the character: it slides back to its place, and the springs swing from the stop.
      if (!this.previewDrag && physicsDt > 0) { const k = Math.min(1, physicsDt * 7); this.previewOffset.x -= this.previewOffset.x * k; this.previewOffset.y -= this.previewOffset.y * k; }
      if (!this.previewMoving) this.previewOffset = { x: 0, y: 0 };
      sk.x = this.previewOffset.x; sk.y = this.previewOffset.y;
    } else if (this.mode === 'animate' && this.current) {
      const t = this.interpolated ? this.time : Math.round(this.time * this.fps) / this.fps;
      applyAnimation(sk, this.stepped ? this.steppedCopy(this.current) : this.current, t);
      // With auto key off, posed-but-not-keyed bones hold their pose until the time moves or K keys them.
      if (this.unkeyed.size) {
        if (this.unkeyedAt !== this.anim + '@' + this.time) this.unkeyed.clear();
        else for (const [name, f] of this.unkeyed) { const b = sk.boneByName.get(name); if (b) Object.assign(b, f); }
      }
    } else sk.setToSetup();
    if (this.shakeLeft > 0) {
      // A quick side-to-side jolt of the whole skeleton that fades out, so the springs show how they swing.
      const t = SHAKE - this.shakeLeft;
      sk.x = Math.sin(t * Math.PI * 2 * 2.5) * 30 * Math.max(0, 1 - t / 0.8);
      this.shakeLeft -= physicsDt;
      if (this.shakeLeft <= 0) { sk.x = 0; if (this.mode === 'setup') sk.resetPhysics(); }
    }
    sk.physicsDelta = physicsDt;
    sk.updateWorld();
  }

  /** Seconds of the "흔들어 보기" jolt still to run. */
  shakeLeft = 0;
  shake() { this.shakeLeft = SHAKE; this.sk.resetPhysics(); }

  private stepCache = new WeakMap<AnimationData, { json: string; copy: AnimationData }>();
  /** The animation with every curve stepped, cached until the animation changes. */
  steppedCopy(a: AnimationData): AnimationData {
    const json = JSON.stringify(a), hit = this.stepCache.get(a);
    if (hit && hit.json === json) return hit.copy;
    const copy = steppedAnimation(a);
    this.stepCache.set(a, { json, copy });
    return copy;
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
    this.unkeyed.clear();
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
    if (s?.kind === 'slider' && !this.doc.slider?.some((b) => b.name === s.name)) this.sel = null;
    if (s?.kind === 'transform' && !this.doc.transform?.some((b) => b.name === s.name)) this.sel = null;
    if (s?.kind === 'path' && !this.doc.path?.some((b) => b.name === s.name)) this.sel = null;
    if (this.anim && !this.doc.animations?.[this.anim]) this.anim = Object.keys(this.doc.animations ?? {})[0] ?? null;
    if (this.skin && !this.doc.skins?.some((k) => k.name === this.skin)) this.skin = null;
    this.multi = this.multi.filter((n) => this.doc.bones.some((b) => b.name === n));
  }

  select(s: Sel, add = false) {
    if (add && s?.kind === 'bone') {
      if (this.multi.includes(s.name)) this.multi = this.multi.filter((n) => n !== s.name);
      else this.multi.push(s.name);
    } else if (!add) {
      // Shift on anything else keeps the bones already picked, so a path slot can end a pick.
      this.multi = s?.kind === 'bone' ? [s.name] : [];
    }
    this.sel = s;
    this.emit('select');
  }

  setMode(m: Mode) {
    if (this.mode === m) return;
    this.mode = m;
    if (m === 'animate' && !this.anim) this.ensureAnimation();
    // Bones and meshes are drawn in setup; in animate those tools would do nothing, so switch to rotating.
    if (m !== 'setup' && (this.tool === 'create' || this.tool === 'length')) this.tool = 'rotate';
    if (m === 'setup') this.playing = false;
    if (m === 'preview') {
      const first = this.previewTracks[0];
      if (first && !first.anim) first.anim = this.anim ?? Object.keys(this.doc.animations ?? {})[0] ?? '';
      this.previewEvents = [];
      this.previewClock = 0;
      this.startPreview();
      this.playing = true;
    } else {
      this.previewState = null;
      if (m === 'animate') this.playing = false;
    }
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

  /** When off, posing a bone in animate mode only previews until K (or 키 넣기) writes the key. */
  autoKey = true;
  /** Dopesheet filter (Spine's): only the picked things' keys, and kinds of keys to hide. */
  keyFilter: import('../model/keyfilter').KeyFilter = { selectedOnly: false, hidden: [] };
  /** Bones posed without a key, with the local values to hold, valid only at unkeyedAt (anim@time). */
  unkeyed = new Map<string, Partial<Record<'rotation' | 'x' | 'y' | 'scaleX' | 'scaleY' | 'shearX' | 'shearY', number>>>();
  private unkeyedAt = '';

  /** Writes keys for a bone's current local pose at the current time (or just holds the pose when auto key is off). */
  keyBone(name: string, which: ('rotate' | 'translate' | 'scale' | 'shear')[], force = false) {
    const b = this.sk.boneByName.get(name);
    if (!b || !this.current) return;
    if (!this.autoKey && !force) {
      const at = this.anim + '@' + this.time;
      if (this.unkeyedAt !== at) { this.unkeyed.clear(); this.unkeyedAt = at; }
      const f = this.unkeyed.get(name) ?? {};
      for (const w of which) {
        if (w === 'rotate') f.rotation = b.rotation;
        if (w === 'translate') { f.x = b.x; f.y = b.y; }
        if (w === 'scale') { f.scaleX = b.scaleX; f.scaleY = b.scaleY; }
        if (w === 'shear') { f.shearX = b.shearX; f.shearY = b.shearY; }
      }
      this.unkeyed.set(name, f);
      return;
    }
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

  /** Bones that have an unkeyed pose at this moment. */
  get unkeyedBones() { return this.unkeyedAt === this.anim + '@' + this.time ? [...this.unkeyed.keys()] : []; }

  /** K: keys every unkeyed pose, plus the selected bone's rotate/translate/scale (or just the given bone). */
  keyNow(bone?: string, which: ('rotate' | 'translate' | 'scale' | 'shear')[] = ['rotate', 'translate', 'scale']) {
    const pending = this.unkeyedBones.map((n) => [n, this.unkeyed.get(n)!] as const);
    if (!bone && !pending.length) return false;
    this.edit('키', () => {
      for (const [n, f] of pending) {
        const w: ('rotate' | 'translate' | 'scale' | 'shear')[] = [];
        if ('rotation' in f) w.push('rotate');
        if ('x' in f) w.push('translate');
        if ('scaleX' in f) w.push('scale');
        if ('shearX' in f) w.push('shear');
        this.keyBone(n, w, true);
      }
      if (bone) this.keyBone(bone, which, true);
      this.unkeyed.clear();
    });
    return true;
  }

  /** Physics springs need a stepped pose each frame while playing. */
  tick(dt: number) {
    if (this.mode === 'preview') { if (this.playing) this.pose(dt * this.speed); else this.pose(this.previewMoving ? dt : 0, false); if (this.playing) this.emit('time'); return; }
    if (!this.playing || !this.current) { this.pose(dt); return; }
    const dur = this.duration;
    const step = advance(this.time, dt * this.speed, dur, this.loop, this.range);
    if (step.wrapped) this.sk.resetPhysics();
    if (step.stopped) this.playing = false;
    this.time = step.t;
    for (const [a, b] of step.spans) for (const k of eventsBetween(this.current.events, a, b, dur)) playEvent(this.doc.events?.[k.name], k);
    this.pose(dt * this.speed);
    this.emit('time');
  }
}

const SHAKE = 2.5;
export const round = (v: number) => Math.round(v * 1000) / 1000;
