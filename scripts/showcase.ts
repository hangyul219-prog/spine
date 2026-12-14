// Renders an example character (CHAR=heroine for the shieldmaiden) as a showcase: animations played in a row at 30 fps with physics running,
// drawn 3× larger and shrunk for smooth edges. Writes numbered PNG frames for ffmpeg.
import { mkdirSync, writeFileSync } from 'node:fs';
import * as mercenary from '../examples/mercenary';
import * as heroine from '../examples/heroine';
import { Skeleton, applyAnimation, animationDuration } from '../src/pose/skeleton';
import { blank, drawSkeleton, encodePng, shrink } from './raster';

const outDir = process.argv[2] ?? '/tmp/showcase';
const who = process.env.CHAR === 'heroine' ? 'heroine' : 'mercenary';
const skin = process.argv[3] ?? (who === 'heroine' ? 'ember' : 'knight');
const list = (process.argv[4] ?? 'idle:1,walk:2,combat:1,attack:1,defend:1,riposte:1,heroic:1,afflicted:1').split(',');
mkdirSync(outDir, { recursive: true });
const doc = who === 'heroine' ? heroine.buildHeroine() : mercenary.buildMercenary();
const pics = who === 'heroine' ? heroine.pictures() : mercenary.pictures();
const W = 400, H = 360, F = 3, SCALE = who === 'heroine' ? 0.82 : 1.15, FPS = 30;
const sk = new Skeleton(doc);
sk.skin = skin;
let n = 0;
const bg = blank(W * F, H * F, [0, 0, 0, 255]);
for (let y = 0; y < H * F; y++) {   // dusk gradient and a stone floor
  const t = y / (H * F), floor = t > 0.86;
  const c = floor ? [58, 50, 44] : [Math.round(34 + 30 * t), Math.round(30 + 22 * t), Math.round(36 + 14 * t)];
  for (let x = 0; x < W * F; x++) bg.rgba.set([...c, 255], (y * W * F + x) * 4);
}
for (const item of list) {
  const [name, loops] = item.split(':');
  const anim = doc.animations![name];
  const d = animationDuration(anim) || 1;
  const frames = Math.round(d * FPS) * Number(loops ?? 1);
  for (let f = 0; f < frames; f++) {
    sk.setToSetup();
    applyAnimation(sk, anim, (f / FPS) % d);
    sk.physicsDelta = 1 / FPS;
    sk.updateWorld();
    const pic = { w: bg.w, h: bg.h, rgba: bg.rgba.slice() };
    drawSkeleton(sk, pics, pic, (W * 0.42) * F, H * 0.14 * F - 6 * F, SCALE * F, true);
    writeFileSync(`${outDir}/f${String(n++).padStart(4, '0')}.png`, encodePng(shrink(pic, F)));
  }
}
console.log('frames', n);
