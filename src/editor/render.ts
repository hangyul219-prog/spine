// Clean frames of an animation, without the editor's grid, bones or handles: for PNG sequences, video and for
// comparing against the official runtime frame by frame.

import type { AnimationData } from '../model/doc';
import { applyAnimation, Skeleton } from '../pose/skeleton';
import { GLRenderer } from './gl';
import { canvasToPng } from './images';
import { encodeGif, type GifFrame } from '../io/gif';
import type { Editor } from './state';
import { decodeSounds } from './audio';
import { mixSoundtrack, soundCues } from '../model/soundtrack';

export interface FrameView { x: number; y: number; zoom: number; w: number; h: number }

let renderer: GLRenderer | null = null;
function gl(): GLRenderer {
  renderer ??= new GLRenderer(document.createElement('canvas'));
  return renderer;
}

/** Poses a fresh skeleton at `time` (setup pose when anim is null) without touching the editor's own skeleton. */
export function poseAt(ed: Editor, anim: AnimationData | null, time: number, physicsDt = 0): Skeleton {
  const sk = new Skeleton(ed.doc);
  sk.skin = ed.skin;
  sk.setToSetup();
  if (anim) applyAnimation(sk, anim, time);
  sk.physicsDelta = physicsDt;
  sk.updateWorld();
  return sk;
}

/** World bounds of the drawn pictures over the given times. */
export function animBounds(ed: Editor, anim: AnimationData | null, times: number[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const r = gl();
  for (const t of times) {
    const sk = poseAt(ed, anim, t);
    for (const [x, y] of r.points(sk)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : [-100, 0, 100, 200];
}

/** Draws one frame into a canvas of view.w × view.h pixels (device pixel ratio 1), on a transparent or solid background. */
export function renderFrame(ed: Editor, anim: AnimationData | null, time: number, view: FrameView, background?: string, sk?: Skeleton): HTMLCanvasElement {
  const r = gl();
  const skel = sk ?? poseAt(ed, anim, time);
  r.begin(view, 1);
  r.drawSkeleton(skel, ed.images);
  r.end();
  const out = document.createElement('canvas');
  out.width = view.w; out.height = view.h;
  const c = out.getContext('2d')!;
  if (background) { c.fillStyle = background; c.fillRect(0, 0, view.w, view.h); }
  c.drawImage(r.canvas, 0, 0);
  return out;
}

/** A view that fits the bounds into w × h with a margin. */
export function fitView(b: [number, number, number, number], w: number, h: number, margin = 0.05): FrameView {
  const bw = b[2] - b[0], bh = b[3] - b[1];
  const zoom = Math.min(w / (bw * (1 + margin * 2) || 1), h / (bh * (1 + margin * 2) || 1));
  return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, zoom, w, h };
}

/** Every frame of an animation drawn in order (physics stepped one frame at a time), sized to fit the whole motion. */
async function eachFrame(ed: Editor, animName: string, o: { fps: number; scale: number; background?: string; physics?: boolean; view?: FrameView }, use: (c: HTMLCanvasElement, i: number, n: number) => Promise<void> | void) {
  const anim = ed.doc.animations?.[animName];
  if (!anim) return 0;
  const dur = Math.max(0, ...durationsOf(anim)), n = Math.max(1, Math.round(dur * o.fps) + 1);
  const times = Array.from({ length: n }, (_, i) => Math.min(dur, i / o.fps));
  const b = animBounds(ed, anim, times);
  const w = Math.max(2, Math.ceil((b[2] - b[0]) * o.scale) + 4), h = Math.max(2, Math.ceil((b[3] - b[1]) * o.scale) + 4);
  const view: FrameView = o.view ?? { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, zoom: o.scale, w, h };
  const sk = new Skeleton(ed.doc);
  sk.skin = ed.skin;
  // Physics settles before the first frame, as in the bake for the game: a loop is played twice first so its first
  // frame carries the sway of its last, and a one-shot motion holds its first pose until the hair and cloth hang still.
  if (o.physics && dur > 0) {
    const at = (t: number, dt: number) => { sk.setToSetup(); applyAnimation(sk, anim, t); sk.physicsDelta = dt; sk.updateWorld(); };
    const pose = (t: number) => { at(t, 0); return sk.bones.map((b) => [b.worldX, b.worldY, Math.atan2(b.c, b.a)]); };
    const a = pose(0), z = pose(dur);
    const loop = a.every((p, i) => Math.hypot(p[0] - z[i][0], p[1] - z[i][1]) < 1 && Math.abs(Math.atan2(Math.sin(p[2] - z[i][2]), Math.cos(p[2] - z[i][2]))) < 0.035);
    sk.resetPhysics?.();
    at(0, 0);
    if (loop) for (let s = 0; s < 2; s++) for (let i = 0; i < n - 1; i++) at(times[i], 1 / o.fps);
    else for (let i = 0; i < Math.max(2 * (n - 1), 2 * o.fps); i++) at(0, 1 / o.fps);
  }
  for (let i = 0; i < n; i++) {
    sk.setToSetup();
    applyAnimation(sk, anim, times[i]);
    sk.physicsDelta = o.physics && (i || dur > 0) ? 1 / o.fps : 0;
    sk.updateWorld();
    await use(renderFrame(ed, anim, times[i], view, o.background, sk), i, n);
  }
  return n;
}

/** Every frame of an animation as PNG files (name_0000.png …), sized to fit the whole motion. */
export async function pngSequence(ed: Editor, animName: string, o: { fps: number; scale: number; background?: string; physics?: boolean; view?: FrameView }): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  await eachFrame(ed, animName, o, async (c, i) => { out[`${animName}_${String(i).padStart(4, '0')}.png`] = await canvasToPng(c); });
  return out;
}

/** An animated GIF of an animation that loops forever. The last frame is left out when it matches the first, so the loop has no stutter. */
export async function gifAnimation(ed: Editor, animName: string, o: { fps: number; scale: number; background?: string; physics?: boolean }): Promise<Uint8Array | null> {
  const frames: GifFrame[] = [];
  let w = 0, h = 0;
  await eachFrame(ed, animName, o, (c) => { w = c.width; h = c.height; frames.push({ rgba: c.getContext('2d')!.getImageData(0, 0, w, h).data, delayMs: 1000 / o.fps }); });
  if (!frames.length) return null;
  if (frames.length > 2 && same(frames[0].rgba, frames[frames.length - 1].rgba)) frames.pop();
  return encodeGif(frames, { width: w, height: h });
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 2) return false; return true; };

/** The animation's event sounds mixed to stereo, `seconds` long, with the animation repeating every `period` seconds.
 *  Null when no event in it has a sound; `missing` names sound files the project does not have. */
export async function soundtrack(ed: Editor, animName: string, period: number, seconds: number, rate = 48000) {
  const anim = ed.doc.animations?.[animName];
  const cues = soundCues(ed.doc, anim, period, Math.ceil(seconds / Math.max(period, 1e-6)) || 1).filter((c) => c.time < seconds);
  if (!cues.length) return null;
  const mix = mixSoundtrack(cues, await decodeSounds(rate), rate, seconds);
  return { ...mix, rate, cues: cues.length };
}

/** A WebM video of an animation, recorded from a canvas in real time, with the event sounds when `sound` is set. */
export async function webmVideo(ed: Editor, animName: string, o: { fps: number; scale: number; background: string; loops: number; sound?: boolean }): Promise<Uint8Array | null> {
  const anim = ed.doc.animations?.[animName];
  if (!anim || typeof MediaRecorder === 'undefined') return null;
  const dur = Math.max(1 / o.fps, ...durationsOf(anim)), n = Math.round(dur * o.fps);
  const times = Array.from({ length: n + 1 }, (_, i) => Math.min(dur, i / o.fps));
  const b = animBounds(ed, anim, times);
  const w = Math.ceil(((b[2] - b[0]) * o.scale + 4) / 2) * 2, h = Math.ceil(((b[3] - b[1]) * o.scale + 4) / 2) * 2;
  const view: FrameView = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, zoom: o.scale, w, h };
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d')!;
  const stream = cv.captureStream(o.fps);
  // The sound plays into the recording from the moment it starts, at the same pace as the frames.
  const track = o.sound ? await soundtrack(ed, animName, n / o.fps, (n * o.loops) / o.fps) : null;
  let actx: AudioContext | null = null, src: AudioBufferSourceNode | null = null;
  if (track) {
    actx = new AudioContext({ sampleRate: track.rate });
    const buf = actx.createBuffer(2, track.left.length, track.rate);
    buf.copyToChannel(track.left as Float32Array<ArrayBuffer>, 0); buf.copyToChannel(track.right as Float32Array<ArrayBuffer>, 1);
    const dest = actx.createMediaStreamDestination();
    src = actx.createBufferSource(); src.buffer = buf; src.connect(dest);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
  }
  const types = track ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/webm;codecs=vp9', 'video/webm'];
  const rec = new MediaRecorder(stream, { mimeType: types.find((t) => MediaRecorder.isTypeSupported(t)) ?? 'video/webm' });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res) => { rec.onstop = () => res(); });
  rec.start();
  src?.start();
  const sk = new Skeleton(ed.doc);
  sk.skin = ed.skin;
  for (let loop = 0; loop < o.loops; loop++) for (let i = 0; i < n; i++) {
    sk.setToSetup(); applyAnimation(sk, anim, times[i]); sk.physicsDelta = 1 / o.fps; sk.updateWorld();
    c.drawImage(renderFrame(ed, anim, times[i], view, o.background, sk), 0, 0);
    await new Promise((r) => setTimeout(r, 1000 / o.fps));
  }
  rec.stop();
  await done;
  void actx?.close();
  return new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
}

function durationsOf(a: AnimationData): number[] {
  const out: number[] = [0];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { for (const k of v) if (k && typeof k === 'object' && typeof (k as any).time === 'number') out.push((k as any).time); else walk(k); }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(a);
  return out;
}
