// A complete example character built only with Spine Studio's own editing code: bones, images, a weighted
// cape mesh, leg IK, foot transform constraints, physics, skins and the nine Darkest Dungeon hero animations
// plus an attack. tests/example.test.ts exports it to every Spine version and checks the results;
// scripts/build-example.ts writes the files to examples/mercenary/.

import { defaultSkin, type AnimationData, type Key, type MeshAttachment, type RegionAttachment, type SpineDoc } from '../src/model/doc';
import { Skeleton, offsetsFromDrawOrder } from '../src/pose/skeleton';
import { addImageSlot } from '../src/model/ops';
import { autoWeights, gridMesh } from '../src/model/mesh';
import { PRESETS, setCurve, setKey, type Norm } from '../src/model/keys';

export interface Picture { w: number; h: number; rgba: Uint8Array }

// ---------------------------------------------------------------- pictures

type RGB = [number, number, number];
const hex = (s: string): RGB => [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];

/** Paints a shape with a dark ink outline and top-lit shading, in the flat-ink look of the game. */
function paint(w: number, h: number, inside: (x: number, y: number) => number, base: string, opts: { light?: number; stripes?: string; rim?: number } = {}): Picture {
  const rgba = new Uint8Array(w * h * 4);
  const c = hex(base), ink: RGB = [22, 16, 14], rim = opts.rim ?? 2.2;
  const stripe = opts.stripes ? hex(opts.stripes) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = inside(x + 0.5, y + 0.5); // signed distance in pixels, positive inside
    if (d <= -0.5) continue;
    const a = Math.min(1, d + 0.5);
    const shade = 1 + (opts.light ?? 0.35) * (0.5 - y / h) - 0.12 * Math.max(0, 1 - d / 6);
    let col: RGB = c.map((v) => Math.max(0, Math.min(255, v * shade))) as RGB;
    if (stripe && Math.floor(y / 7) % 2 === 0) col = stripe.map((v, i) => (v + col[i]) / 2) as RGB;
    if (d < rim) { const t = Math.max(0, d / rim); col = col.map((v, i) => ink[i] + (v - ink[i]) * t * t) as RGB; }
    const o = (y * w + x) * 4;
    rgba[o] = col[0]; rgba[o + 1] = col[1]; rgba[o + 2] = col[2]; rgba[o + 3] = Math.round(a * 255);
  }
  return { w, h, rgba };
}
const ellipse = (w: number, h: number) => (x: number, y: number) => {
  const rx = w / 2 - 1, ry = h / 2 - 1, dx = (x - w / 2) / rx, dy = (y - h / 2) / ry;
  return (1 - Math.hypot(dx, dy)) * Math.min(rx, ry);
};
const capsule = (w: number, h: number) => (x: number, y: number) => {
  const r = Math.min(w, h) / 2 - 1;
  if (w >= h) { const cx = Math.max(r + 1, Math.min(w - r - 1, x)); return r - Math.hypot(x - cx, y - h / 2); }
  const cy = Math.max(r + 1, Math.min(h - r - 1, y)); return r - Math.hypot(x - w / 2, y - cy);
};
const box = (w: number, h: number, round = 4) => (x: number, y: number) => {
  const qx = Math.abs(x - w / 2) - (w / 2 - 1 - round), qy = Math.abs(y - h / 2) - (h / 2 - 1 - round);
  return round - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
};
const polygon = (pts: number[]) => (x: number, y: number) => {
  let inside = false, best = Infinity;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [pts[j], pts[j + 1], pts[i], pts[i + 1]];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return inside ? best : -best;
};
const union = (...fs: ((x: number, y: number) => number)[]) => (x: number, y: number) => Math.max(...fs.map((f) => f(x, y)));

export function pictures(): Map<string, Picture> {
  const m = new Map<string, Picture>();
  m.set('torso', paint(56, 72, box(56, 72, 10), '6b6f78', { stripes: '8a6a3a' }));
  m.set('belt', paint(60, 14, box(60, 14, 3), '4a2f1c'));
  m.set('head', paint(44, 46, union(ellipse(44, 46), box(44, 30, 6)), '8b8f98'));
  m.set('head-veteran', paint(44, 46, union(ellipse(44, 46), box(44, 30, 6)), '8a6a4a'));
  m.set('cape-veteran', paint(48, 96, polygon([6, 1, 42, 1, 47, 95, 1, 95]), '4a3a2a', { light: 0.2 }));
  m.set('head-afflicted', paint(44, 46, union(ellipse(44, 46), box(44, 30, 6)), '6f5a6e'));
  m.set('visor', paint(30, 8, box(30, 8, 2), '1c1a1a'));
  m.set('plume', paint(16, 44, ellipse(16, 44), 'a02a24'));
  m.set('upper-arm', paint(18, 40, capsule(18, 40), '5f636b'));
  m.set('forearm', paint(16, 36, capsule(16, 36), '6b6f78'));
  m.set('hand', paint(16, 16, ellipse(16, 16), 'c49a74'));
  m.set('thigh', paint(22, 54, capsule(22, 54), '3f3a35'));
  m.set('shin', paint(20, 54, capsule(20, 54), '57524a'));
  m.set('foot', paint(32, 14, box(32, 14, 5), '2e2620'));
  m.set('sword', paint(14, 104, union(polygon([7, 1, 12, 14, 11, 80, 3, 80, 2, 14]), box(14, 4, 1), (x, y) => box(6, 22, 2)(x - 4, y - 82)), 'c8ccd4', { light: 0.6 }));
  m.set('shield', paint(46, 60, polygon([2, 2, 44, 2, 44, 30, 23, 58, 2, 30]), '7a2420', { stripes: 'c9a048' }));
  m.set('cape', paint(48, 96, polygon([6, 1, 42, 1, 47, 95, 1, 95]), '2f3e5c', { light: 0.2 }));
  m.set('slash', paint(90, 30, (x, y) => ellipse(90, 30)(x, y) - Math.max(0, ellipse(70, 18)(x - 10, y - 2)), 'f2f0e0', { rim: 0.8, light: 0 }));
  return m;
}

// ---------------------------------------------------------------- skeleton

const ease: Norm = PRESETS['부드럽게'];
const out: Norm = PRESETS['천천히 끝'];
const into: Norm = PRESETS['천천히 시작'];

/** Keys a bone timeline: [time, fields, curve out of this key]. */
function bone(a: AnimationData, name: string, tl: 'rotate' | 'translate' | 'scale' | 'shear', keys: [number, Record<string, number>, Norm?][]) {
  const list: Key[] = (((a.bones ??= {})[name] ??= {}) as any)[tl] ??= [];
  for (const [t, f] of keys) setKey(list, tl, t, f);
  for (const [t, , c] of keys) if (c !== undefined) setCurve(list, tl, t, c);
}
const rot = (a: AnimationData, n: string, keys: [number, number, Norm?][]) => bone(a, n, 'rotate', keys.map(([t, v, c]) => [t, { value: v }, c]));
const move = (a: AnimationData, n: string, keys: [number, number, number, Norm?][]) => bone(a, n, 'translate', keys.map(([t, x, y, c]) => [t, { x, y }, c]));
const loop = <T extends unknown[]>(keys: T[], dur: number): T[] => [...keys, [dur, ...keys[0].slice(1)] as unknown as T];

export function buildMercenary(): SpineDoc {
  const doc: SpineDoc = {
    skeleton: { spine: '4.2.43', width: 200, height: 300, fps: 30, images: './images/' },
    bones: [
      { name: 'root' },
      { name: 'hip', parent: 'root', y: 118, color: 'ff3f00ff' },
      { name: 'torso', parent: 'hip', rotation: 92, length: 58 },
      { name: 'neck', parent: 'torso', x: 58, rotation: -4, length: 12 },
      { name: 'head', parent: 'neck', x: 12, rotation: -2, length: 40 },
      { name: 'plume1', parent: 'head', x: 40, y: 6, rotation: 150, length: 20 },
      { name: 'plume2', parent: 'plume1', x: 20, rotation: 20, length: 20 },
      { name: 'cape1', parent: 'torso', x: 54, y: 14, rotation: 174, length: 30 },
      { name: 'cape2', parent: 'cape1', x: 30, length: 30 },
      { name: 'cape3', parent: 'cape2', x: 30, length: 30 },
      { name: 'back-upper-arm', parent: 'torso', x: 50, y: 10, rotation: 172, length: 34 },
      { name: 'back-forearm', parent: 'back-upper-arm', x: 34, rotation: -40, length: 30 },
      { name: 'back-hand', parent: 'back-forearm', x: 30, length: 10 },
      { name: 'shield', parent: 'back-forearm', x: 22, y: 4, rotation: 130, length: 20 },
      { name: 'back-foot-target', parent: 'root', x: -14, y: 6, color: 'ff3f00ff' },
      { name: 'back-thigh', parent: 'hip', x: -6, rotation: -88, length: 50 },
      { name: 'back-shin', parent: 'back-thigh', x: 50, rotation: -4, length: 52 },
      { name: 'back-foot', parent: 'back-shin', x: 52, rotation: 92, length: 18 },
      { name: 'front-foot-target', parent: 'root', x: 16, y: 6, color: 'ff3f00ff' },
      { name: 'front-thigh', parent: 'hip', x: 8, rotation: -92, length: 50 },
      { name: 'front-shin', parent: 'front-thigh', x: 50, rotation: 4, length: 52 },
      { name: 'front-foot', parent: 'front-shin', x: 52, rotation: 88, length: 18 },
      { name: 'front-upper-arm', parent: 'torso', x: 50, y: -10, rotation: 186, length: 34 },
      { name: 'front-forearm', parent: 'front-upper-arm', x: 34, rotation: 60, length: 30 },
      { name: 'front-hand', parent: 'front-forearm', x: 30, length: 10 },
      { name: 'sword', parent: 'front-hand', x: 4, rotation: 92, length: 90 },
      { name: 'slash', parent: 'root', x: 90, y: 150 },
    ],
    slots: [],
    ik: [
      { name: 'back-leg-ik', order: 0, bones: ['back-thigh', 'back-shin'], target: 'back-foot-target', bendPositive: false },
      { name: 'front-leg-ik', order: 1, bones: ['front-thigh', 'front-shin'], target: 'front-foot-target', bendPositive: false },
    ],
    // Feet stay level with their targets wherever the legs go.
    transform: [
      { name: 'back-foot-level', order: 2, bones: ['back-foot'], target: 'back-foot-target', rotation: 0, mixRotate: 1, mixX: 0, mixScaleX: 0, mixShearY: 0 },
      { name: 'front-foot-level', order: 3, bones: ['front-foot'], target: 'front-foot-target', rotation: 0, mixRotate: 1, mixX: 0, mixScaleX: 0, mixShearY: 0 },
    ],
    physics: [
      { name: 'cape1', order: 4, bone: 'cape1', rotate: 1, inertia: 0.6, strength: 80, damping: 0.85, mass: 1.2, gravity: 40 },
      { name: 'cape2', order: 5, bone: 'cape2', rotate: 1, inertia: 0.7, strength: 70, damping: 0.85, mass: 1.2, gravity: 40 },
      { name: 'cape3', order: 6, bone: 'cape3', rotate: 1, inertia: 0.8, strength: 60, damping: 0.8, mass: 1.2, gravity: 40 },
      { name: 'plume', order: 7, bone: 'plume2', rotate: 1, inertia: 0.5, strength: 120, damping: 0.8 },
    ],
    skins: [{ name: 'default', attachments: {} }],
    events: {
      footstep: { string: 'step' },
      hit: { int: 1, float: 1.5, string: 'sword' },
      block: { string: 'shield' },
    },
    animations: {},
  };

  // Images go on in draw order, back to front, each placed at its bone's middle.
  const pics = pictures();
  const sk = new Skeleton(doc);
  sk.setToSetup(); sk.updateWorld();
  const at = (b: string, along = 0.5, side = 0): [number, number] => {
    const bn = sk.boneByName.get(b)!;
    return bn.localToWorld((bn.data.length ?? 0) * along, side);
  };
  /** Adds an image slot. 'along' lays the image down the bone (limbs); 'flat' keeps the bone's own axis; 'upright' faces the camera. */
  const put = (bn: string, img: string, slot: string, mode: 'along' | 'flat' | 'upright' = 'along', along = 0.5, side = 0, skinName?: string) => {
    const p = pics.get(img)!;
    const name = addImageSlot(doc, sk, bn, img, p.w, p.h, at(bn, along, side));
    const s = doc.slots!.find((x) => x.name === name)!;
    const skin = defaultSkin(doc);
    const region = skin.attachments![name][img] as RegionAttachment;
    delete skin.attachments![name];
    s.name = slot;
    if (mode !== 'upright') {
      const len = sk.boneByName.get(bn)!.data.length ?? 0;
      region.x = Math.round(len * along * 100) / 100; region.y = side;
      region.rotation = mode === 'along' ? -90 : 0;
      delete region.scaleX; delete region.scaleY;
    }
    const target = skinName ? doc.skins!.find((k) => k.name === skinName)! : skin;
    (target.attachments![slot] ??= {})[slot === img ? img : img] = region;
    s.attachment = img;
    return slot;
  };
  doc.skins!.push({ name: 'knight', attachments: {} }, { name: 'veteran', attachments: {} });
  put('cape2', 'cape', 'cape', 'upright', 0.3);
  put('back-upper-arm', 'upper-arm', 'back-upper-arm');
  put('back-forearm', 'forearm', 'back-forearm');
  put('back-hand', 'hand', 'back-hand');
  put('shield', 'shield', 'shield', 'upright', 0.1);
  put('back-thigh', 'thigh', 'back-thigh');
  put('back-shin', 'shin', 'back-shin');
  put('back-foot', 'foot', 'back-foot', 'flat', 0.4);
  put('front-thigh', 'thigh', 'front-thigh');
  put('front-shin', 'shin', 'front-shin');
  put('front-foot', 'foot', 'front-foot', 'flat', 0.4);
  put('torso', 'torso', 'torso', 'along', 0.5);
  put('hip', 'belt', 'belt', 'upright', 0);
  put('plume1', 'plume', 'plume', 'along', 0.8, 0, 'knight');
  put('head', 'head', 'head', 'along', 0.45);
  put('head', 'visor', 'visor', 'along', 0.5, -8);
  put('front-upper-arm', 'upper-arm', 'front-upper-arm');
  put('sword', 'sword', 'sword', 'along', 0.45);
  put('front-forearm', 'forearm', 'front-forearm');
  put('front-hand', 'hand', 'front-hand');
  put('slash', 'slash', 'slash', 'upright', 0);

  const skin = defaultSkin(doc);
  // A second head for the afflicted state, and a slash effect that is hidden until the attack.
  const head = skin.attachments!.head.head as RegionAttachment;
  skin.attachments!.head['head-afflicted'] = { ...head, path: undefined } as RegionAttachment;
  delete (skin.attachments!.head['head-afflicted'] as any).path;
  doc.slots!.find((s) => s.name === 'slash')!.attachment = undefined;
  doc.slots!.find((s) => s.name === 'slash')!.blend = 'additive';

  // The cape becomes a 3×6 mesh bound to the three cape bones and the torso.
  const capeSlot = doc.slots!.find((s) => s.name === 'cape')!;
  const capeRegion = skin.attachments!.cape.cape as RegionAttachment;
  const mesh = gridMesh(capeRegion, 3, 6) as MeshAttachment;
  const holder = sk.boneByName.get(capeSlot.bone)!;
  const plain = [...mesh.vertices];
  mesh.vertices = autoWeights(mesh, (i) => holder.localToWorld(plain[i * 2], plain[i * 2 + 1]),
    ['torso', 'cape1', 'cape2', 'cape3'].map((n) => { const b = sk.boneByName.get(n)!; return { index: b.index, a: b.a, b: b.b, c: b.c, d: b.d, worldX: b.worldX, worldY: b.worldY, length: b.data.length ?? 0 }; }));
  skin.attachments!.cape.cape = mesh;

  // The veteran skin: no plume, a battered helm and a cape that reuses the knight's mesh and weights
  // through a linked mesh with its own image.
  const vet = doc.skins!.find((k) => k.name === 'veteran')!;
  vet.attachments!.head = { head: { ...(skin.attachments!.head.head as RegionAttachment), path: 'head-veteran' } as RegionAttachment };
  vet.attachments!.cape = { cape: { type: 'linkedmesh', path: 'cape-veteran', parent: 'cape', skin: 'default', timelines: true, width: mesh.width, height: mesh.height } as any };
  // Slots that only some skins fill still name their setup attachment.
  doc.slots!.find((s) => s.name === 'plume')!.attachment = 'plume';

  animate(doc);
  return doc;
}

function animate(doc: SpineDoc) {
  const A = (n: string): AnimationData => (doc.animations![n] = {});

  // idle: breathing, weight shifting, a little sword bob. Loops at 1.2 s.
  {
    const a = A('idle'), d = 1.2;
    move(a, 'hip', loop([[0, 0, 0, ease], [0.6, 0, -3, ease]], d));
    rot(a, 'torso', loop([[0, 0, ease], [0.6, 2.5, ease]], d));
    rot(a, 'head', loop([[0, 0, ease], [0.65, -3, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, 0, ease], [0.6, -4, ease]], d));
    rot(a, 'front-forearm', loop([[0, 0, ease], [0.7, 6, ease]], d));
    rot(a, 'back-upper-arm', loop([[0, 0, ease], [0.6, 3, ease]], d));
  }

  // walk: one stride a second, feet planted by IK, arms swing against the legs.
  {
    const a = A('walk'), d = 1;
    move(a, 'front-foot-target', loop([[0, 22, 0], [0.5, -30, 0, ease], [0.75, -4, 14, ease]], d));
    move(a, 'back-foot-target', loop([[0, -30, 0, ease], [0.25, -4, 14, ease], [0.5, 22, 0]], d));
    move(a, 'hip', loop([[0, 0, -6, out], [0.25, 0, 2, into], [0.5, 0, -6, out], [0.75, 0, 2, into]], d));
    rot(a, 'torso', loop([[0, -3, ease], [0.25, -1, ease], [0.5, -3, ease], [0.75, -1, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, -14, ease], [0.5, 16, ease]], d));
    rot(a, 'back-upper-arm', loop([[0, 16, ease], [0.5, -14, ease]], d));
    rot(a, 'head', loop([[0, 2, ease], [0.25, -1, ease], [0.5, 2, ease], [0.75, -1, ease]], d));
    a.events = [{ time: 0, name: 'footstep' }, { time: 0.5, name: 'footstep' }];
    // Without physics (older runtimes) the cape still sways from these mesh keys.
    const cape = (doc.skins![0].attachments!.cape.cape as MeshAttachment);
    const n = cape.uvs.length / 2, wave = (s: number) => {
      const v: number[] = [];
      for (let i = 0; i < n; i++) { const low = cape.uvs[i * 2 + 1]; v.push(s * 6 * low * low, 0); }
      // weighted meshes key one x,y offset per bone influence
      const per: number[] = []; let o = 0;
      for (let i = 0; i < n; i++) { const c = cape.vertices[o]; o += 1 + c * 4; for (let k = 0; k < c; k++) per.push(v[i * 2], v[i * 2 + 1]); }
      return per;
    };
    (a.attachments ??= {}).default = { cape: { cape: { deform: [{ time: 0, vertices: wave(1), curve: [0.25, 0, 0.75, 1] }, { time: 0.5, vertices: wave(-1), curve: [0.75, 0, 1.25, 1] }, { time: 1, vertices: wave(1) }] } } };
  }

  // combat: ready stance, sword up, knees bent.
  {
    const a = A('combat'), d = 1;
    move(a, 'hip', loop([[0, -4, -10, ease], [0.5, -4, -13, ease]], d));
    move(a, 'front-foot-target', [[0, 26, 0]]);
    move(a, 'back-foot-target', [[0, -26, 0]]);
    rot(a, 'torso', loop([[0, -8, ease], [0.5, -6, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, 60, ease], [0.5, 56, ease]], d));
    rot(a, 'front-forearm', loop([[0, 40, ease], [0.5, 44, ease]], d));
    rot(a, 'back-upper-arm', loop([[0, -30, ease], [0.5, -28, ease]], d));
    rot(a, 'back-forearm', [[0, 30]]);
  }

  // attack: wind up, a fast cut with a flash and a slash, the sword drawn over everything, then recover.
  {
    const a = A('attack'), d = 0.9;
    move(a, 'hip', [[0, -4, -10, ease], [0.25, -14, -14, PRESETS['빠르게 튕김']], [0.4, 24, -16, out], [0.9, -4, -10]]);
    rot(a, 'torso', [[0, -8, ease], [0.25, 14, into], [0.4, -22, out], [0.9, -8]]);
    bone(a, 'torso', 'scale', [[0, { x: 1, y: 1 }, ease], [0.25, { x: 0.94, y: 1.05 }, into], [0.4, { x: 1.08, y: 0.95 }, out], [0.9, { x: 1, y: 1 }]]);
    rot(a, 'front-upper-arm', [[0, 60, ease], [0.25, 120, into], [0.38, -40, out], [0.9, 60]]);
    rot(a, 'front-forearm', [[0, 40, ease], [0.25, 60, into], [0.38, -10, out], [0.9, 40]]);
    rot(a, 'sword', [[0, 0], [0.3, 0, 'stepped'], [0.38, 10, out], [0.9, 0]]);
    move(a, 'front-foot-target', [[0, 26, 0], [0.3, 26, 0, out], [0.4, 46, 0], [0.9, 26, 0]]);
    move(a, 'back-foot-target', [[0, -26, 0]]);
    a.slots = {
      slash: { attachment: [{ time: 0.33, name: 'slash' }, { time: 0.5, name: null }], rgba: [{ time: 0.33, color: 'ffffffff', curve: [0.36, 1, 0.45, 1, 0.36, 1, 0.45, 1, 0.36, 1, 0.45, 1, 0.36, 1, 0.45, 0.2] }, { time: 0.5, color: 'ffffff00' }] },
      sword: { rgba: [{ time: 0.3, color: 'ffffffff' }, { time: 0.36, color: 'fff2a0ff' }, { time: 0.5, color: 'ffffffff' }] },
    };
    bone(a, 'slash', 'scale', [[0.33, { x: 0.6, y: 0.8 }, out], [0.5, { x: 1.4, y: 1 }]]);
    // The sword arm crosses in front of the head and torso during the cut.
    const order = doc.slots!.map((s) => s.name);
    const moved = ['front-upper-arm', 'sword', 'front-forearm', 'front-hand'];
    a.drawOrder = [{ time: 0.3, offsets: offsetsFromDrawOrder(order, [...order.filter((s) => !moved.includes(s)), ...moved]) }, { time: 0.6 }];
    a.events = [{ time: 0.36, name: 'hit' }];
    (a.physics ??= {})[''] = { reset: [{ time: 0 }] };
  }

  // defend: shield raised, weight back.
  {
    const a = A('defend'), d = 0.8;
    move(a, 'hip', [[0, -4, -10, out], [0.15, -12, -16, ease], [0.8, -8, -13]]);
    rot(a, 'torso', [[0, -8, out], [0.15, 6, ease], [0.8, 4]]);
    rot(a, 'back-upper-arm', [[0, -30, out], [0.15, -95, ease], [0.8, -90]]);
    rot(a, 'back-forearm', [[0, 30, out], [0.15, 80, ease], [0.8, 76]]);
    rot(a, 'head', [[0, 0, out], [0.15, 8, ease], [0.8, 6]]);
    move(a, 'front-foot-target', [[0, 26, 0]]);
    move(a, 'back-foot-target', [[0, -26, 0]]);
    a.events = [{ time: 0.15, name: 'block' }];
  }

  // afflicted: hunched and trembling, the helmet swaps and the colours go cold.
  {
    const a = A('afflicted'), d = 1.6;
    move(a, 'hip', [[0, 0, -8]]);
    const shake: [number, number, Norm?][] = [];
    for (let i = 0; i <= 16; i++) shake.push([(i / 16) * d, -18 + (i % 2 ? 2.5 : -2.5)]);
    rot(a, 'torso', shake);
    rot(a, 'head', loop([[0, 12, ease], [0.8, 18, ease]], d));
    rot(a, 'front-upper-arm', [[0, 20]]);
    rot(a, 'sword', [[0, 40]]);
    a.slots = {
      head: { attachment: [{ time: 0, name: 'head-afflicted' }] },
      torso: { rgba2: [{ time: 0, light: 'ffffffff', dark: '000000' }, { time: 0.6, light: 'b8b0d0ff', dark: '200a30' }] },
    };
  }

  // investigate, riposte, heroic, camp: the rest of what the game asks a hero to have.
  {
    const a = A('investigate');
    rot(a, 'torso', [[0, 0, ease], [0.5, -20, ease], [1.4, -20, ease], [2, 0]]);
    rot(a, 'head', [[0, 0, ease], [0.5, -25, ease], [1.4, -25, ease], [2, 0]]);
    rot(a, 'back-upper-arm', [[0, 0, ease], [0.6, 70, ease], [1.4, 70, ease], [2, 0]]);
  }
  {
    const a = A('riposte');
    move(a, 'hip', [[0, -4, -10, into], [0.15, 30, -14, out], [0.6, -4, -10]]);
    rot(a, 'front-upper-arm', [[0, 60, into], [0.15, -60, out], [0.6, 60]]);
    rot(a, 'front-forearm', [[0, 40, into], [0.15, -5, out], [0.6, 40]]);
    a.events = [{ time: 0.15, name: 'hit', int: 2 }];
  }
  {
    const a = A('heroic');
    move(a, 'hip', [[0, 0, 0, ease], [0.5, 0, 6, ease], [1.5, 0, 6]]);
    rot(a, 'torso', [[0, 0, ease], [0.5, 8, ease], [1.5, 8]]);
    rot(a, 'front-upper-arm', [[0, 0, ease], [0.5, 160, ease], [1.5, 160]]);
    rot(a, 'front-forearm', [[0, 60, ease], [0.5, 10, ease], [1.5, 10]]);
    (a.physics ??= {}).cape1 = { wind: [{ time: 0, value: 0, curve: [0.5, 0, 0.5, 30] }, { time: 1, value: 30 }] };
  }
  {
    const a = A('camp'), d = 2.4;
    move(a, 'hip', [[0, 0, -48]]);
    move(a, 'front-foot-target', [[0, 40, 0]]);
    move(a, 'back-foot-target', [[0, 30, 0]]);
    rot(a, 'torso', loop([[0, -10, ease], [1.2, -8, ease]], d));
    rot(a, 'head', loop([[0, 14, ease], [1.2, 10, ease]], d));
    rot(a, 'front-upper-arm', [[0, 40]]);
    rot(a, 'sword', [[0, 120]]);
  }
}
