// Renders a short fight between the shieldmaiden and a skeleton warrior that wears her rig with other pictures.
// Animations crossfade into each other, physics runs every frame, and the scene adds what a game adds on top:
// sparks and bone chips on impact, a hit flash, screen shake, a slow-motion finishing blow, torchlight and a
// dungeon backdrop. Writes numbered PNG frames for ffmpeg.
// Run: npx vite-node scripts/battle.ts /tmp/battle
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildHeroine, pictures } from '../examples/heroine';
import { skeletonPictures } from '../examples/skeleton-warrior';
import { Skeleton, applyAnimation, animationDuration } from '../src/pose/skeleton';
import type { Picture } from '../examples/paint';
import { blank, drawSkeleton, encodePng, shrink } from './raster';

const outDir = process.argv[2] ?? '/tmp/battle';
const from = Number(process.argv[3] ?? 0), to = Number(process.argv[4] ?? (process.argv[3] ? from + 1 : 1e9)); // frames to render
mkdirSync(outDir, { recursive: true });
const W = 960, H = 540, F = 2, FPS = 30, S = 1.12, GROUND = 70;

const doc = buildHeroine();
const heroPics = pictures(), foePics = skeletonPictures();

// ------------------------------------------------------------ choreography (scene seconds)
interface Clip { anim: string; start: number; loop?: boolean }
const heroClips: Clip[] = [
  { anim: 'walk', start: 0, loop: true }, { anim: 'combat', start: 1.0, loop: true },
  { anim: 'attack', start: 1.3 }, { anim: 'combat', start: 2.3, loop: true },
  { anim: 'defend', start: 2.95 }, { anim: 'riposte', start: 3.55 }, { anim: 'combat', start: 4.25, loop: true },
  { anim: 'hit', start: 5.2 }, { anim: 'combat', start: 5.75, loop: true },
  { anim: 'heroic', start: 6.0 }, { anim: 'combat', start: 7.0, loop: true },
  { anim: 'attack', start: 7.3 }, { anim: 'combat', start: 8.3, loop: true },
  { anim: 'heroic', start: 9.3 },
];
const foeClips: Clip[] = [
  { anim: 'combat', start: 0, loop: true },
  { anim: 'hit', start: 1.6 }, { anim: 'combat', start: 2.15, loop: true },
  { anim: 'attack', start: 2.8 }, { anim: 'hit', start: 3.69 }, { anim: 'combat', start: 4.24, loop: true },
  { anim: 'attack', start: 4.9 }, { anim: 'combat', start: 5.9, loop: true },
  { anim: 'death', start: 7.6 },
];
// Impacts: who is struck and how. Positions are offsets from the struck character's hip, in world units.
interface Impact { t: number; on: 'hero' | 'foe'; kind: 'hit' | 'block' | 'kill'; dx: number; dy: number }
const impacts: Impact[] = [
  { t: 1.6, on: 'foe', kind: 'hit', dx: 18, dy: 115 },
  { t: 3.1, on: 'hero', kind: 'block', dx: 62, dy: 125 },
  { t: 3.69, on: 'foe', kind: 'hit', dx: 20, dy: 80 },
  { t: 5.2, on: 'hero', kind: 'hit', dx: 16, dy: 100 },
  { t: 7.6, on: 'foe', kind: 'kill', dx: 18, dy: 115 },
];
const END = 11.0;
const timeScale = (t: number) => (t > 7.45 && t < 8.05 ? 0.3 : 1);
const heroX = (t: number) => t < 1 ? 220 + 100 * Math.min(1, t) : 320;
const FOE_X = 610;

// ------------------------------------------------------------ crossfading animations
const MIX = 0.12;
type Pose = { bones: number[][]; slots: { att: string | null; col: number[] }[] };
const snap = (sk: Skeleton): Pose => ({
  bones: sk.bones.map((b) => [b.x, b.y, b.rotation, b.scaleX, b.scaleY, b.shearX, b.shearY]),
  slots: sk.slots.map((s) => ({ att: s.attachmentName, col: [...s.color] })),
});
function clipAt(c: Clip, T: number): [string, number] {
  const a = doc.animations![c.anim], d = animationDuration(a) || 1;
  const t = T - c.start;
  return [c.anim, c.loop ? t % d : Math.min(t, d)];
}
function poseAt(sk: Skeleton, clips: Clip[], T: number) {
  let i = 0;
  while (i + 1 < clips.length && clips[i + 1].start <= T) i++;
  const [an, at] = clipAt(clips[i], T);
  applyAnimation(sk, doc.animations![an], at);
  if (i === 0 || T - clips[i].start >= MIX) return;
  const cur = snap(sk);
  const [pn, pt] = clipAt(clips[i - 1], T);
  applyAnimation(sk, doc.animations![pn], pt);
  const prev = snap(sk);
  const k = (T - clips[i].start) / MIX, w = k * k * (3 - 2 * k);
  sk.bones.forEach((b, j) => {
    const p = prev.bones[j], c = cur.bones[j];
    let dr = c[2] - p[2]; dr -= Math.round(dr / 360) * 360;
    b.x = p[0] + (c[0] - p[0]) * w; b.y = p[1] + (c[1] - p[1]) * w; b.rotation = p[2] + dr * w;
    b.scaleX = p[3] + (c[3] - p[3]) * w; b.scaleY = p[4] + (c[4] - p[4]) * w; b.shearX = p[5] + (c[5] - p[5]) * w; b.shearY = p[6] + (c[6] - p[6]) * w;
  });
  sk.slots.forEach((s, j) => { s.attachmentName = cur.slots[j].att; s.color = prev.slots[j].col.map((v, q) => v + (cur.slots[j].col[q] - v) * w); });
}

// ------------------------------------------------------------ backdrop
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const BW = W * F, BH = H * F;
const TORCHES = [[130, 300], [830, 300]];
function backdrop(): Float32Array {
  const bg = new Float32Array(BW * BH * 3);
  const floorY = H - GROUND;
  for (let py = 0; py < BH; py++) for (let px = 0; px < BW; px++) {
    const x = px / F, y = py / F;
    let c: number[];
    const n = noise(x * 0.08, y * 0.08) * 0.6 + noise(x * 0.35, y * 0.35) * 0.4;
    if (y < floorY) {
      // Stone blocks with mortar, offset every other row.
      const row = Math.floor(y / 36), bx = x + (row % 2) * 40, col = Math.floor(bx / 80);
      const mx = Math.min(bx - col * 80, (col + 1) * 80 - bx), my = Math.min(y - row * 36, (row + 1) * 36 - y);
      const mortar = Math.min(mx, my) < 2.2 ? 0.45 : 1;
      const tone = 0.75 + hash(col, row) * 0.35;
      const lit = Math.min(mx, my) < 5 ? 1 + 0.08 * (my < 5 && y - row * 36 < 5 ? 1 : -0.6) : 1;
      const base = [58, 52, 62].map((v) => v * tone * mortar * lit * (0.82 + 0.3 * n));
      // Pillars.
      for (const [tx] of TORCHES) {
        const d = Math.abs(x - tx);
        if (d < 34) { const sh = 0.7 + 0.5 * Math.cos((x - tx + 12) / 34 * Math.PI / 2); for (let k = 0; k < 3; k++) base[k] = [92, 84, 90][k] * sh * (0.85 + 0.25 * n); }
      }
      c = base;
    } else {
      // Floor slabs, lit along their front edges, darker toward the viewer.
      const depth = (y - floorY) / GROUND;
      const slab = Math.floor((x + depth * 30) / 110), edge = (x + depth * 30) - slab * 110;
      const seam = edge < 2 || Math.abs(y - floorY - 26) < 1.4 ? 0.5 : 1;
      const tone = 0.8 + hash(slab, 7) * 0.3;
      c = [66, 58, 60].map((v) => v * tone * seam * (1 - depth * 0.45) * (0.85 + 0.3 * n));
      if (y - floorY < 2) c = c.map((v) => v * 1.4);
    }
    // Vignette and a faint cool fog low over the floor.
    const vx = (x / W - 0.5) * 1.5, vy = (y / H - 0.45) * 1.7, vig = Math.max(0.25, 1 - 0.55 * (vx * vx + vy * vy));
    const fog = Math.max(0, 1 - Math.abs(y - floorY + 10) / 50) * 0.18;
    const i = (py * BW + px) * 3;
    for (let k = 0; k < 3; k++) bg[i + k] = (c[k] * vig) * (1 - fog) + [90, 100, 130][k] * fog;
  }
  return bg;
}

// ------------------------------------------------------------ particles
interface P { x: number; y: number; vx: number; vy: number; life: number; age: number; r: number; col: number[]; streak: boolean; grav: number }
const parts: P[] = [];
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function burst(x: number, y: number, kind: Impact['kind'], on: Impact['on'], dir: number) {
  const n = kind === 'kill' ? 70 : kind === 'block' ? 34 : 40;
  for (let i = 0; i < n; i++) {
    const a = (rnd() - 0.5) * (kind === 'block' ? 2.6 : 1.8) + (dir > 0 ? 0 : Math.PI), sp = 200 + rnd() * (kind === 'kill' ? 700 : 450);
    const spark = kind === 'block' || rnd() < 0.55;
    parts.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 120, life: 0.25 + rnd() * 0.35, age: 0, r: spark ? 1.4 : 2.6, streak: spark, grav: spark ? -600 : -900,
      col: spark ? [255, 210 + rnd() * 40, 120] : on === 'foe' ? [226, 218, 196] : [200, 40, 40],
    });
  }
  if (on === 'foe') for (let i = 0; i < (kind === 'kill' ? 26 : 10); i++) {
    const a = rnd() * Math.PI * 2, sp = 40 + rnd() * 90;
    parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 50, life: 0.6 + rnd() * 0.6, age: 0, r: 5 + rnd() * 6, streak: false, grav: 40, col: [70, 255, 150] });
  }
}
const flashes: { x: number; y: number; t: number; r: number; col: number[] }[] = [];

// ------------------------------------------------------------ drawing helpers
function addGlow(img: Float32Array, cx: number, cy: number, r: number, col: number[], k: number) {
  const x0 = Math.max(0, Math.floor((cx - r) * F)), x1 = Math.min(BW - 1, Math.ceil((cx + r) * F));
  const y0 = Math.max(0, Math.floor((cy - r) * F)), y1 = Math.min(BH - 1, Math.ceil((cy + r) * F));
  for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
    const d = Math.hypot(px / F - cx, py / F - cy) / r;
    if (d >= 1) continue;
    const f = (1 - d) * (1 - d) * k, i = (py * BW + px) * 3;
    img[i] += col[0] * f; img[i + 1] += col[1] * f; img[i + 2] += col[2] * f;
  }
}
function disc(img: Float32Array, cx: number, cy: number, r: number, col: number[], a: number) {
  const x0 = Math.max(0, Math.floor((cx - r - 1) * F)), x1 = Math.min(BW - 1, Math.ceil((cx + r + 1) * F));
  const y0 = Math.max(0, Math.floor((cy - r - 1) * F)), y1 = Math.min(BH - 1, Math.ceil((cy + r + 1) * F));
  for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
    const cover = Math.max(0, Math.min(1, (r - Math.hypot(px / F - cx, py / F - cy)) * F + 0.5)) * a;
    if (cover <= 0) continue;
    const i = (py * BW + px) * 3;
    for (let k = 0; k < 3; k++) img[i + k] += (col[k] - img[i + k]) * cover;
  }
}
function line(img: Float32Array, x0: number, y0: number, x1: number, y1: number, w: number, col: number[], a: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * F / 1.5));
  for (let s = 0; s <= steps; s++) { const t = s / steps; addGlow(img, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w, col, a / Math.max(1, steps / 4)); }
}
function shadowUnder(img: Float32Array, cx: number, w: number) {
  const cy = H - GROUND + 4;
  const x0 = Math.max(0, Math.floor((cx - w) * F)), x1 = Math.min(BW - 1, Math.ceil((cx + w) * F));
  for (let py = Math.floor((cy - 10) * F); py <= Math.ceil((cy + 10) * F); py++) for (let px = x0; px <= x1; px++) {
    const d = Math.hypot((px / F - cx) / w, (py / F - cy) / 9);
    if (d >= 1) continue;
    const i = (py * BW + px) * 3, k = 1 - 0.6 * (1 - d * d);
    img[i] *= k; img[i + 1] *= k; img[i + 2] *= k;
  }
}

// Characters are drawn into a scratch picture over the frame, then copied back.
function drawChar(frame: Float32Array, sk: Skeleton, pics: Map<string, Picture>, wx: number, cam: { x: number; y: number; z: number }, flash: number[] | null, alpha = 1) {
  const pic: Picture = { w: BW, h: BH, rgba: new Uint8Array(BW * BH * 4) };
  for (let i = 0, j = 0; i < BW * BH; i++, j += 3) { pic.rgba[i * 4] = Math.min(255, frame[j]); pic.rgba[i * 4 + 1] = Math.min(255, frame[j + 1]); pic.rgba[i * 4 + 2] = Math.min(255, frame[j + 2]); pic.rgba[i * 4 + 3] = 255; }
  const ox = (W / 2 + (wx - cam.x) * cam.z) * F, oy = (GROUND + cam.y) * F;
  const sc = S * cam.z * F;
  const saved = sk.slots.map((s) => [...s.color]);
  if (alpha < 1) sk.slots.forEach((s) => { s.color[3] *= alpha; });
  drawSkeleton(sk, pics, pic, ox, oy, sc, true);
  if (flash) {
    sk.slots.forEach((s) => { s.color = [flash[0], flash[1], flash[2], s.color[3]]; });
    const blends = sk.slots.map((s) => s.data.blend);
    sk.slots.forEach((s) => { (s.data as any).blend = 'additive'; });
    drawSkeleton(sk, pics, pic, ox, oy, sc, true);
    sk.slots.forEach((s, i) => { (s.data as any).blend = blends[i]; });
  }
  sk.slots.forEach((s, i) => { s.color = saved[i]; });
  for (let i = 0, j = 0; i < BW * BH; i++, j += 3) { frame[j] = pic.rgba[i * 4]; frame[j + 1] = pic.rgba[i * 4 + 1]; frame[j + 2] = pic.rgba[i * 4 + 2]; }
}

const tone = (v: number) => v < 200 ? Math.max(0, v) : Math.min(255, 200 + 55 * (1 - Math.exp(-(v - 200) / 90)));

// ------------------------------------------------------------ run
const bg = backdrop();
const hero = new Skeleton(doc), foe = new Skeleton(doc);
hero.skin = 'ember'; foe.skin = 'ember'; foe.scaleX = -1;
const total = Math.round(END * FPS);
let T = 0, n = 0, prevT = 0;
const fired = new Set<number>();
for (let f = 0; f < total + 40 && T < END; f++) {
  const dt = (1 / FPS) * timeScale(T);
  prevT = T; T += dt;
  const hx = heroX(T);
  for (const [sk, clips] of [[hero, heroClips], [foe, foeClips]] as const) {
    poseAt(sk, clips as Clip[], T);
    sk.physicsDelta = dt;
    sk.updateWorld();
  }
  // Impacts that happen during this frame.
  impacts.forEach((im, i) => {
    if (fired.has(i) || im.t > T) return;
    fired.add(i);
    const x = im.on === 'foe' ? FOE_X - im.dx * S : hx + im.dx * S, y = H - GROUND - im.dy * S; // dx is toward the struck one's front
    burst(x, y, im.kind, im.on, im.on === 'foe' ? 1 : -1);
    flashes.push({ x, y, t: im.t, r: im.kind === 'kill' ? 120 : 70, col: im.kind === 'block' ? [255, 220, 150] : im.on === 'foe' ? [255, 240, 200] : [255, 120, 100] });
  });
  if (f < from || f >= to) { for (const p of parts) { p.age += dt; p.x += p.vx * dt; p.y -= p.vy * dt; p.vy += p.grav * dt; } continue; }

  // Camera: a slow push in, a punch on the finishing blow, and shake on every hit.
  let shake = 0;
  for (const im of impacts) if (T >= im.t) shake += (im.kind === 'kill' ? 14 : im.kind === 'hit' ? 8 : 5) * Math.exp(-(T - im.t) * 10);
  const killT = impacts[impacts.length - 1].t;
  const punch = T > killT - 0.2 ? 0.1 * Math.exp(-Math.max(0, T - killT - 0.4) * 1.2) * Math.min(1, (T - killT + 0.2) / 0.2) : 0;
  const cam = { x: 465 + (T > killT - 0.2 ? 40 * Math.min(1, (T - killT + 0.2) / 0.3) : 0) + Math.sin(T * 61) * shake, y: Math.cos(T * 47) * shake * 0.6, z: 1 + 0.03 * Math.min(1, T / 10) + punch };

  const frame = new Float32Array(bg);
  // Flickering torchlight on the wall and floor.
  TORCHES.forEach(([tx, ty], i) => {
    const flick = 0.85 + 0.1 * Math.sin(T * 13 + i * 2) + 0.08 * noise(T * 9, i * 10);
    addGlow(frame, tx, ty, 260, [255, 150, 70], 0.42 * flick);
    disc(frame, tx, ty + 14, 5, [40, 28, 22], 1); for (let k = 0; k < 8; k++) disc(frame, tx, ty + 18 + k * 2, 3 - k * 0.2, [34, 24, 20], 1);
    for (let k = 0; k < 5; k++) {
      const fy = ty - k * 6 - 4, fx = tx + Math.sin(T * 17 + k * 1.7 + i) * (1.5 + k * 0.8);
      addGlow(frame, fx, fy, 22 - k * 3, [255, 170 - k * 20, 60], 1.5 - k * 0.2);
    }
  });
  // Contact shadows, then the characters; whoever was struck flashes for a moment.
  const foeDead = T > 7.6 + 1.6;
  shadowUnder(frame, (hx - cam.x) * cam.z + W / 2, 70 * cam.z);
  shadowUnder(frame, (FOE_X - cam.x) * cam.z + W / 2, (foeDead ? 95 : 70) * cam.z);
  const flashFor = (who: 'hero' | 'foe') => {
    const im = impacts.find((x) => x.on === who && T >= x.t && T < x.t + 0.09);
    return im ? (im.kind === 'block' ? [0.35, 0.3, 0.2] : who === 'hero' ? [0.7, 0.12, 0.1] : [0.75, 0.75, 0.75]) : null;
  };
  const foeAlpha = T > 9.4 ? Math.max(0, 1 - (T - 9.4) / 1.2) : 1;
  if (foeAlpha > 0) drawChar(frame, foe, foePics, FOE_X, cam, flashFor('foe'), foeAlpha);
  drawChar(frame, hero, heroPics, hx, cam, flashFor('hero'));

  // Impact flashes and particles, in screen space.
  const toScreen = (x: number, y: number): [number, number] => [(x - cam.x) * cam.z + W / 2, H - GROUND - (H - GROUND - y) * cam.z - cam.y];
  for (const fl of flashes) {
    const age = T - fl.t;
    if (age > 0.18) continue;
    const [sx, sy] = toScreen(fl.x, fl.y);
    addGlow(frame, sx, sy, fl.r * (0.6 + age * 3), fl.col, 1.4 * (1 - age / 0.18));
  }
  for (const p of parts) {
    p.age += dt; p.x += p.vx * dt; p.y -= p.vy * dt; p.vy += p.grav * dt; p.vx *= 1 - 2.5 * dt;
    if (p.age > p.life) continue;
    const k = 1 - p.age / p.life, [sx, sy] = toScreen(p.x, p.y);
    if (p.streak) { const [ex, ey] = toScreen(p.x - p.vx * 0.025, p.y + p.vy * 0.025); line(frame, sx, sy, ex, ey, p.r * 1.6, p.col, 1.3 * k); }
    else if (p.col[1] > 250) addGlow(frame, sx, sy, p.r * (1.5 - k * 0.5), p.col, 0.5 * k);
    else disc(frame, sx, sy, p.r * 0.8, p.col.map((v) => v * (0.6 + 0.4 * k)), Math.min(1, k * 2));
  }
  // Slow motion reads as a slight desaturation and darkening around the edges.
  const slow = timeScale(T) < 1 ? 1 : 0;
  const out: Picture = { w: BW, h: BH, rgba: new Uint8Array(BW * BH * 4) };
  for (let i = 0, j = 0; i < BW * BH; i++, j += 3) {
    let r = frame[j], g = frame[j + 1], b = frame[j + 2];
    if (slow) { const l = 0.3 * r + 0.59 * g + 0.11 * b; r = r + (l - r) * 0.35; g = g + (l - g) * 0.35; b = b + (l - b) * 0.2; }
    // Gentle filmic roll-off so bright sparks bloom instead of clipping hard.
    out.rgba[i * 4] = tone(r); out.rgba[i * 4 + 1] = tone(g); out.rgba[i * 4 + 2] = tone(b);
    out.rgba[i * 4 + 3] = 255;
  }
  writeFileSync(`${outDir}/f${String(f).padStart(4, '0')}.png`, encodePng(shrink(out, F)));
  n++;
  if (f + 1 >= to) break;
}
console.log('frames', n, 'scene seconds', T.toFixed(2));
void prevT;
