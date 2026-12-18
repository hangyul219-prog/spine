// Track playback with mixing, as the Spine 4.2 runtime does it (spine-ts AnimationState.ts), so the editor's
// preview shows exactly what a game will: crossfades between animations, layered tracks (an attack on track 1
// over a walk on track 0), queued animations, alpha, additive blending and events.

import {
  Animation, AttachmentTimeline, DrawOrderTimeline, EventTimeline, MixBlend, MixDirection, RotateTimeline, Timeline,
  setSlotAttachment, type SpineEvent,
} from './animation';
import type { Skeleton, Slot } from './skeleton';

const SUBSEQUENT = 0, FIRST = 1, HOLD_SUBSEQUENT = 2, HOLD_FIRST = 3, HOLD_MIX = 4;
const SETUP = 1, CURRENT = 2;
const signum = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** Default and per-pair crossfade durations, in seconds. */
export class AnimationStateData {
  defaultMix = 0;
  mixes = new Map<string, number>();
  constructor(public animations: Map<string, Animation>) {}
  setMix(from: string, to: string, duration: number) { this.mixes.set(from + '\n' + to, duration); }
  getMix(from: Animation, to: Animation) { return this.mixes.get(from.name + '\n' + to.name) ?? this.defaultMix; }
}

export interface AnimationStateListener {
  start?(e: TrackEntry): void; interrupt?(e: TrackEntry): void; end?(e: TrackEntry): void;
  dispose?(e: TrackEntry): void; complete?(e: TrackEntry): void; event?(e: TrackEntry, ev: SpineEvent): void;
}

export class TrackEntry {
  animation!: Animation;
  previous: TrackEntry | null = null;
  next: TrackEntry | null = null;
  mixingFrom: TrackEntry | null = null;
  mixingTo: TrackEntry | null = null;
  listener: AnimationStateListener | null = null;
  trackIndex = 0;
  loop = false;
  holdPrevious = false;
  reverse = false;
  shortestRotation = false;
  eventThreshold = 0;
  mixAttachmentThreshold = 0;
  alphaAttachmentThreshold = 0;
  mixDrawOrderThreshold = 0;
  animationStart = 0;
  animationEnd = 0;
  animationLast = -1;
  nextAnimationLast = -1;
  delay = 0;
  trackTime = 0;
  trackLast = -1;
  nextTrackLast = -1;
  trackEnd = Number.MAX_VALUE;
  timeScale = 1;
  alpha = 1;
  mixTime = 0;
  mixDuration = 0;
  interruptAlpha = 1;
  totalAlpha = 0;
  mixBlend: MixBlend = MixBlend.replace;
  timelineMode: number[] = [];
  timelineHoldMix: TrackEntry[] = [];
  timelinesRotation: number[] = [];

  setMixDurationWithDelay(mixDuration: number, delay: number) {
    this.mixDuration = mixDuration;
    if (delay <= 0) delay = this.previous ? Math.max(delay + this.previous.getTrackComplete() - mixDuration, 0) : 0;
    this.delay = delay;
  }
  getAnimationTime() {
    if (this.loop) {
      const duration = this.animationEnd - this.animationStart;
      if (duration === 0) return this.animationStart;
      return (this.trackTime % duration) + this.animationStart;
    }
    return Math.min(this.trackTime + this.animationStart, this.animationEnd);
  }
  setAnimationLast(t: number) { this.animationLast = t; this.nextAnimationLast = t; }
  isComplete() { return this.trackTime >= this.animationEnd - this.animationStart; }
  resetRotationDirections() { this.timelinesRotation.length = 0; }
  getTrackComplete() {
    const duration = this.animationEnd - this.animationStart;
    if (duration !== 0) {
      if (this.loop) return duration * (1 + ((this.trackTime / duration) | 0));
      if (this.trackTime < duration) return duration;
    }
    return this.trackTime;
  }
  wasApplied() { return this.nextTrackLast !== -1; }
  isNextReady() { return this.next !== null && this.nextTrackLast - this.next.delay >= 0; }
}

type Queued = ['start' | 'interrupt' | 'end' | 'dispose' | 'complete', TrackEntry] | ['event', TrackEntry, SpineEvent];

class EventQueue {
  objects: Queued[] = [];
  drainDisabled = false;
  constructor(private state: AnimationState) {}
  start(e: TrackEntry) { this.objects.push(['start', e]); this.state.animationsChanged = true; }
  interrupt(e: TrackEntry) { this.objects.push(['interrupt', e]); }
  end(e: TrackEntry) { this.objects.push(['end', e]); this.state.animationsChanged = true; }
  dispose(e: TrackEntry) { this.objects.push(['dispose', e]); }
  complete(e: TrackEntry) { this.objects.push(['complete', e]); }
  event(e: TrackEntry, ev: SpineEvent) { this.objects.push(['event', e, ev]); }
  drain() {
    if (this.drainDisabled) return;
    this.drainDisabled = true;
    const objects = this.objects;
    for (let i = 0; i < objects.length; i++) {
      const [type, entry, ev] = objects[i] as [string, TrackEntry, SpineEvent?];
      const all = [entry.listener, ...this.state.listeners];
      const call = (k: keyof AnimationStateListener) => { for (const l of all) (l?.[k] as any)?.call(l, entry, ev); };
      if (type === 'end') { call('end'); call('dispose'); }
      else call(type as keyof AnimationStateListener);
    }
    objects.length = 0;
    this.drainDisabled = false;
  }
}

export class AnimationState {
  static readonly empty = new Animation('<empty>', [], 0);
  tracks: (TrackEntry | null)[] = [];
  timeScale = 1;
  unkeyedState = 0;
  events: SpineEvent[] = [];
  listeners: AnimationStateListener[] = [];
  queue = new EventQueue(this);
  propertyIds = new Set<string>();
  animationsChanged = false;

  constructor(public data: AnimationStateData) {}

  update(delta: number) {
    delta *= this.timeScale;
    const tracks = this.tracks;
    for (let i = 0; i < tracks.length; i++) {
      const current = tracks[i];
      if (!current) continue;
      current.animationLast = current.nextAnimationLast;
      current.trackLast = current.nextTrackLast;
      let currentDelta = delta * current.timeScale;
      if (current.delay > 0) {
        current.delay -= currentDelta;
        if (current.delay > 0) continue;
        currentDelta = -current.delay;
        current.delay = 0;
      }
      let next = current.next;
      if (next) {
        const nextTime = current.trackLast - next.delay;
        if (nextTime >= 0) {
          next.delay = 0;
          next.trackTime += current.timeScale === 0 ? 0 : (nextTime / current.timeScale + delta) * next.timeScale;
          current.trackTime += currentDelta;
          this.setCurrent(i, next, true);
          while (next.mixingFrom) { next.mixTime += delta; next = next.mixingFrom; }
          continue;
        }
      } else if (current.trackLast >= current.trackEnd && !current.mixingFrom) {
        tracks[i] = null;
        this.queue.end(current);
        this.clearNext(current);
        continue;
      }
      if (current.mixingFrom && this.updateMixingFrom(current, delta)) {
        let from: TrackEntry | null = current.mixingFrom;
        current.mixingFrom = null;
        if (from) from.mixingTo = null;
        while (from) { this.queue.end(from); from = from.mixingFrom; }
      }
      current.trackTime += currentDelta;
    }
    this.queue.drain();
  }

  private updateMixingFrom(to: TrackEntry, delta: number): boolean {
    const from = to.mixingFrom;
    if (!from) return true;
    const finished = this.updateMixingFrom(from, delta);
    from.animationLast = from.nextAnimationLast;
    from.trackLast = from.nextTrackLast;
    if (to.nextTrackLast !== -1 && to.mixTime >= to.mixDuration) {
      if (from.totalAlpha === 0 || to.mixDuration === 0) {
        to.mixingFrom = from.mixingFrom;
        if (from.mixingFrom) from.mixingFrom.mixingTo = to;
        to.interruptAlpha = from.interruptAlpha;
        this.queue.end(from);
      }
      return finished;
    }
    from.trackTime += delta * from.timeScale;
    to.mixTime += delta;
    return false;
  }

  apply(sk: Skeleton): boolean {
    if (this.animationsChanged) this.animationsChangedNow();
    const events = this.events;
    let applied = false;
    for (let i = 0; i < this.tracks.length; i++) {
      const current = this.tracks[i];
      if (!current || current.delay > 0) continue;
      applied = true;
      const blend: MixBlend = i === 0 ? MixBlend.first : current.mixBlend;
      let alpha = current.alpha;
      if (current.mixingFrom) alpha *= this.applyMixingFrom(current, sk, blend);
      else if (current.trackTime >= current.trackEnd && !current.next) alpha = 0;
      let attachments = alpha >= current.alphaAttachmentThreshold;

      const animationLast = current.animationLast, animationTime = current.getAnimationTime();
      let applyTime = animationTime;
      let applyEvents: SpineEvent[] | null = events;
      if (current.reverse) { applyTime = current.animation.duration - applyTime; applyEvents = null; }
      const timelines = current.animation.timelines, count = timelines.length;
      if ((i === 0 && alpha === 1) || blend === MixBlend.add) {
        if (i === 0) attachments = true;
        for (const t of timelines) {
          if (t instanceof AttachmentTimeline) this.applyAttachmentTimeline(t, sk, applyTime, blend, attachments);
          else t.apply(sk, animationLast, applyTime, applyEvents, alpha, blend, MixDirection.mixIn);
        }
      } else {
        const mode = current.timelineMode, shortest = current.shortestRotation;
        const firstFrame = !shortest && current.timelinesRotation.length !== count << 1;
        if (firstFrame) current.timelinesRotation.length = count << 1;
        for (let ii = 0; ii < count; ii++) {
          const t = timelines[ii];
          const tb = mode[ii] === SUBSEQUENT ? blend : MixBlend.setup;
          if (!shortest && t instanceof RotateTimeline) this.applyRotateTimeline(t, sk, applyTime, alpha, tb, current.timelinesRotation, ii << 1, firstFrame);
          else if (t instanceof AttachmentTimeline) this.applyAttachmentTimeline(t, sk, applyTime, blend, attachments);
          else t.apply(sk, animationLast, applyTime, applyEvents, alpha, tb, MixDirection.mixIn);
        }
      }
      this.queueEvents(current, animationTime);
      events.length = 0;
      current.nextAnimationLast = animationTime;
      current.nextTrackLast = current.trackTime;
    }
    const setupState = this.unkeyedState + SETUP;
    for (const slot of sk.slots) if (slot.attachmentState === setupState) setSlotAttachment(sk, slot, slot.data.attachment ?? null);
    this.unkeyedState += 2;
    this.queue.drain();
    return applied;
  }

  private applyMixingFrom(to: TrackEntry, sk: Skeleton, blend: MixBlend): number {
    const from = to.mixingFrom!;
    if (from.mixingFrom) this.applyMixingFrom(from, sk, blend);
    let mix: number;
    if (to.mixDuration === 0) { mix = 1; if (blend === MixBlend.first) blend = MixBlend.setup; }
    else { mix = Math.min(1, to.mixTime / to.mixDuration); if (blend !== MixBlend.first) blend = from.mixBlend; }

    const attachments = mix < from.mixAttachmentThreshold, drawOrder = mix < from.mixDrawOrderThreshold;
    const timelines = from.animation.timelines, count = timelines.length;
    const alphaHold = from.alpha * to.interruptAlpha, alphaMix = alphaHold * (1 - mix);
    const animationLast = from.animationLast, animationTime = from.getAnimationTime();
    let applyTime = animationTime;
    let events: SpineEvent[] | null = null;
    if (from.reverse) applyTime = from.animation.duration - applyTime;
    else if (mix < from.eventThreshold) events = this.events;

    if (blend === MixBlend.add) {
      for (const t of timelines) t.apply(sk, animationLast, applyTime, events, alphaMix, blend, MixDirection.mixOut);
    } else {
      const mode = from.timelineMode, holdMix = from.timelineHoldMix, shortest = from.shortestRotation;
      const firstFrame = !shortest && from.timelinesRotation.length !== count << 1;
      if (firstFrame) from.timelinesRotation.length = count << 1;
      from.totalAlpha = 0;
      for (let i = 0; i < count; i++) {
        const t = timelines[i];
        let direction: MixDirection = MixDirection.mixOut;
        let tb: MixBlend, alpha: number;
        switch (mode[i]) {
          case SUBSEQUENT:
            if (!drawOrder && t instanceof DrawOrderTimeline) continue;
            tb = blend; alpha = alphaMix; break;
          case FIRST: tb = MixBlend.setup; alpha = alphaMix; break;
          case HOLD_SUBSEQUENT: tb = blend; alpha = alphaHold; break;
          case HOLD_FIRST: tb = MixBlend.setup; alpha = alphaHold; break;
          default: {
            tb = MixBlend.setup;
            const h = holdMix[i];
            alpha = alphaHold * Math.max(0, 1 - h.mixTime / h.mixDuration);
          }
        }
        from.totalAlpha += alpha;
        if (!shortest && t instanceof RotateTimeline) this.applyRotateTimeline(t, sk, applyTime, alpha, tb, from.timelinesRotation, i << 1, firstFrame);
        else if (t instanceof AttachmentTimeline) this.applyAttachmentTimeline(t, sk, applyTime, tb, attachments && alpha >= from.alphaAttachmentThreshold);
        else {
          if (drawOrder && t instanceof DrawOrderTimeline && tb === MixBlend.setup) direction = MixDirection.mixIn;
          t.apply(sk, animationLast, applyTime, events, alpha, tb, direction);
        }
      }
    }
    if (to.mixDuration > 0) this.queueEvents(from, animationTime);
    this.events.length = 0;
    from.nextAnimationLast = animationTime;
    from.nextTrackLast = from.trackTime;
    return mix;
  }

  private applyAttachmentTimeline(t: AttachmentTimeline, sk: Skeleton, time: number, blend: MixBlend, attachments: boolean) {
    const slot = sk.slots[t.slotIndex];
    if (!slot.bone.active) return;
    if (time < t.frames[0]) {
      if (blend === MixBlend.setup || blend === MixBlend.first) this.setAttachment(sk, slot, slot.data.attachment ?? null, attachments);
    } else this.setAttachment(sk, slot, t.names[Timeline.search1(t.frames, time)], attachments);
    if (slot.attachmentState <= this.unkeyedState) slot.attachmentState = this.unkeyedState + SETUP;
  }

  private setAttachment(sk: Skeleton, slot: Slot, name: string | null, attachments: boolean) {
    setSlotAttachment(sk, slot, name);
    if (attachments) slot.attachmentState = this.unkeyedState + CURRENT;
  }

  private applyRotateTimeline(t: RotateTimeline, sk: Skeleton, time: number, alpha: number, blend: MixBlend, rot: number[], i: number, firstFrame: boolean) {
    if (firstFrame) rot[i] = 0;
    if (alpha === 1) { t.apply(sk, 0, time, null, 1, blend, MixDirection.mixIn); return; }
    const bone = sk.bones[t.boneIndex];
    if (!bone.active) return;
    const setup = bone.data.rotation ?? 0;
    let r1 = 0, r2 = 0;
    if (time < t.frames[0]) {
      if (blend === MixBlend.setup) { bone.rotation = setup; return; }
      if (blend !== MixBlend.first) return;
      r1 = bone.rotation; r2 = setup;
    } else {
      r1 = blend === MixBlend.setup ? setup : bone.rotation;
      r2 = setup + t.curveValue(time);
    }
    let total = 0, diff = r2 - r1;
    diff -= Math.ceil(diff / 360 - 0.5) * 360;
    if (diff === 0) total = rot[i];
    else {
      let lastTotal = 0, lastDiff = 0;
      if (firstFrame) { lastTotal = 0; lastDiff = diff; }
      else { lastTotal = rot[i]; lastDiff = rot[i + 1]; }
      const loops = lastTotal - (lastTotal % 360);
      total = diff + loops;
      const current = diff >= 0;
      let dir = lastTotal >= 0;
      if (Math.abs(lastDiff) <= 90 && signum(lastDiff) !== signum(diff)) {
        if (Math.abs(lastTotal - loops) > 180) { total += 360 * signum(lastTotal); dir = current; }
        else if (loops !== 0) total -= 360 * signum(lastTotal);
        else dir = current;
      }
      if (dir !== current) total += 360 * signum(lastTotal);
      rot[i] = total;
    }
    rot[i + 1] = diff;
    bone.rotation = r1 + total * alpha;
  }

  private queueEvents(entry: TrackEntry, animationTime: number) {
    const start = entry.animationStart, end = entry.animationEnd, duration = end - start;
    const trackLastWrapped = entry.trackLast % duration;
    const events = this.events;
    let i = 0;
    const n = events.length;
    for (; i < n; i++) {
      const e = events[i];
      if (e.time < trackLastWrapped) break;
      if (e.time > end) continue;
      this.queue.event(entry, e);
    }
    let complete: boolean;
    if (entry.loop) {
      if (duration === 0) complete = true;
      else {
        const cycles = Math.floor(entry.trackTime / duration);
        complete = cycles > 0 && cycles > Math.floor(entry.trackLast / duration);
      }
    } else complete = animationTime >= end && entry.animationLast < end;
    if (complete) this.queue.complete(entry);
    for (; i < n; i++) {
      const e = events[i];
      if (e.time < start) continue;
      this.queue.event(entry, e);
    }
  }

  clearTracks() {
    const old = this.queue.drainDisabled;
    this.queue.drainDisabled = true;
    for (let i = 0; i < this.tracks.length; i++) this.clearTrack(i);
    this.tracks.length = 0;
    this.queue.drainDisabled = old;
    this.queue.drain();
  }

  clearTrack(trackIndex: number) {
    if (trackIndex >= this.tracks.length) return;
    const current = this.tracks[trackIndex];
    if (!current) return;
    this.queue.end(current);
    this.clearNext(current);
    let entry = current;
    for (;;) {
      const from = entry.mixingFrom;
      if (!from) break;
      this.queue.end(from);
      entry.mixingFrom = null;
      entry.mixingTo = null;
      entry = from;
    }
    this.tracks[current.trackIndex] = null;
    this.queue.drain();
  }

  private setCurrent(index: number, current: TrackEntry, interrupt: boolean) {
    const from = this.expandToIndex(index);
    this.tracks[index] = current;
    current.previous = null;
    if (from) {
      if (interrupt) this.queue.interrupt(from);
      current.mixingFrom = from;
      from.mixingTo = current;
      current.mixTime = 0;
      if (from.mixingFrom && from.mixDuration > 0) current.interruptAlpha *= Math.min(1, from.mixTime / from.mixDuration);
      from.timelinesRotation.length = 0;
    }
    this.queue.start(current);
  }

  private find(name: string) {
    const a = this.data.animations.get(name);
    if (!a) throw new Error('Animation not found: ' + name);
    return a;
  }

  setAnimation(trackIndex: number, name: string, loop = false) { return this.setAnimationWith(trackIndex, this.find(name), loop); }

  setAnimationWith(trackIndex: number, animation: Animation, loop = false) {
    let interrupt = true;
    let current = this.expandToIndex(trackIndex);
    if (current) {
      if (current.nextTrackLast === -1) {
        this.tracks[trackIndex] = current.mixingFrom;
        this.queue.interrupt(current);
        this.queue.end(current);
        this.clearNext(current);
        current = current.mixingFrom;
        interrupt = false;
      } else this.clearNext(current);
    }
    const entry = this.trackEntry(trackIndex, animation, loop, current);
    this.setCurrent(trackIndex, entry, interrupt);
    this.queue.drain();
    return entry;
  }

  addAnimation(trackIndex: number, name: string, loop = false, delay = 0) { return this.addAnimationWith(trackIndex, this.find(name), loop, delay); }

  addAnimationWith(trackIndex: number, animation: Animation, loop = false, delay = 0) {
    let last = this.expandToIndex(trackIndex);
    if (last) while (last.next) last = last.next;
    const entry = this.trackEntry(trackIndex, animation, loop, last);
    if (!last) {
      this.setCurrent(trackIndex, entry, true);
      this.queue.drain();
      if (delay < 0) delay = 0;
    } else {
      last.next = entry;
      entry.previous = last;
      if (delay <= 0) delay = Math.max(delay + last.getTrackComplete() - entry.mixDuration, 0);
    }
    entry.delay = delay;
    return entry;
  }

  setEmptyAnimation(trackIndex: number, mixDuration = 0) {
    const entry = this.setAnimationWith(trackIndex, AnimationState.empty, false);
    entry.mixDuration = mixDuration;
    entry.trackEnd = mixDuration;
    return entry;
  }

  addEmptyAnimation(trackIndex: number, mixDuration = 0, delay = 0) {
    const entry = this.addAnimationWith(trackIndex, AnimationState.empty, false, delay);
    if (delay <= 0) entry.delay = Math.max(entry.delay + entry.mixDuration - mixDuration, 0);
    entry.mixDuration = mixDuration;
    entry.trackEnd = mixDuration;
    return entry;
  }

  setEmptyAnimations(mixDuration = 0) {
    const old = this.queue.drainDisabled;
    this.queue.drainDisabled = true;
    for (const current of this.tracks) if (current) this.setEmptyAnimation(current.trackIndex, mixDuration);
    this.queue.drainDisabled = old;
    this.queue.drain();
  }

  private expandToIndex(index: number) {
    if (index < this.tracks.length) return this.tracks[index];
    while (this.tracks.length <= index) this.tracks.push(null);
    return null;
  }

  private trackEntry(trackIndex: number, animation: Animation, loop: boolean, last: TrackEntry | null) {
    const e = new TrackEntry();
    e.trackIndex = trackIndex;
    e.animation = animation;
    e.loop = loop;
    e.animationEnd = animation.duration;
    e.mixDuration = last ? this.data.getMix(last.animation, animation) : 0;
    return e;
  }

  private clearNext(entry: TrackEntry) {
    for (let next = entry.next; next; next = next.next) this.queue.dispose(next);
    entry.next = null;
  }

  private animationsChangedNow() {
    this.animationsChanged = false;
    this.propertyIds.clear();
    for (let entry of this.tracks) {
      if (!entry) continue;
      while (entry.mixingFrom) entry = entry.mixingFrom;
      let e: TrackEntry | null = entry;
      do {
        if (!e.mixingTo || e.mixBlend !== MixBlend.add) this.computeHold(e);
        e = e.mixingTo;
      } while (e);
    }
  }

  private addAll(ids: string[]) {
    const before = this.propertyIds.size;
    for (const id of ids) this.propertyIds.add(id);
    return this.propertyIds.size !== before;
  }

  private computeHold(entry: TrackEntry) {
    const to = entry.mixingTo, timelines = entry.animation.timelines, count = timelines.length;
    const mode = entry.timelineMode, holdMix = entry.timelineHoldMix;
    mode.length = count;
    holdMix.length = 0;
    if (to && to.holdPrevious) {
      for (let i = 0; i < count; i++) mode[i] = this.addAll(timelines[i].propertyIds) ? HOLD_FIRST : HOLD_SUBSEQUENT;
      return;
    }
    outer: for (let i = 0; i < count; i++) {
      const t = timelines[i], ids = t.propertyIds;
      if (!this.addAll(ids)) mode[i] = SUBSEQUENT;
      else if (!to || t instanceof AttachmentTimeline || t instanceof DrawOrderTimeline || t instanceof EventTimeline || !to.animation.hasTimeline(ids)) mode[i] = FIRST;
      else {
        for (let next = to.mixingTo; next; next = next.mixingTo) {
          if (next.animation.hasTimeline(ids)) continue;
          if (entry.mixDuration > 0) { mode[i] = HOLD_MIX; holdMix[i] = next; continue outer; }
          break;
        }
        mode[i] = HOLD_FIRST;
      }
    }
  }

  getCurrent(trackIndex: number) { return trackIndex < this.tracks.length ? this.tracks[trackIndex] : null; }
}
