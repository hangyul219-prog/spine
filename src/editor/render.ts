// Clean frames of an animation, without the editor's grid, bones or handles: for PNG sequences, video and for
// comparing against the official runtime frame by frame.

import type { AnimationData } from '../model/doc';
import { applyAnimation, Skeleton } from '../pose/skeleton';
import { GLRenderer } from './gl';
import { canvasToPng } from './images';
import type { Editor } from './state';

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

/** Every frame of an animation as PNG files (name_0000.png …), sized to fit the whole motion. */
export async function pngSequence(ed: Editor, animName: string, o: { fps: number; scale: number; background?: string; physics?: boolean }): Promise<Record<string, Uint8Array>> {
  const anim = ed.doc.animations?.[animName];
  if (!anim) return {};
  const dur = Math.max(0, ...durationsOf(anim)), n = Math.max(1, Math.round(dur * o.fps) + 1);
  const times = Array.from({ length: n }, (_, i) => Math.min(dur, i / o.fps));
  const b = animBounds(ed, anim, times);
  const w = Math.max(2, Math.ceil((b[2] - b[0]) * o.scale) + 4), h = Math.max(2, Math.ceil((b[3] - b[1]) * o.scale) + 4);
  const view: FrameView = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, zoom: o.scale, w, h };
  const out: Record<string, Uint8Array> = {};
  // Physics needs the frames in order, stepped by one frame each.
  const sk = new Skeleton(ed.doc);
  sk.skin = ed.skin;
  for (let i = 0; i < n; i++) {
    sk.setToSetup();
    applyAnimation(sk, anim, times[i]);
    sk.physicsDelta = o.physics && i ? 1 / o.fps : 0;
    sk.updateWorld();
    out[`${animName}_${String(i).padStart(4, '0')}.png`] = await canvasToPng(renderFrame(ed, anim, times[i], view, o.background, sk));
  }
  return out;
}

/** A WebM video of an animation, recorded from a canvas in real time. */
export async function webmVideo(ed: Editor, animName: string, o: { fps: number; scale: number; background: string; loops: number }): Promise<Uint8Array | null> {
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
  const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res) => { rec.onstop = () => res(); });
  rec.start();
  const sk = new Skeleton(ed.doc);
  sk.skin = ed.skin;
  for (let loop = 0; loop < o.loops; loop++) for (let i = 0; i < n; i++) {
    sk.setToSetup(); applyAnimation(sk, anim, times[i]); sk.physicsDelta = 1 / o.fps; sk.updateWorld();
    c.drawImage(renderFrame(ed, anim, times[i], view, o.background, sk), 0, 0);
    await new Promise((r) => setTimeout(r, 1000 / o.fps));
  }
  rec.stop();
  await done;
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
