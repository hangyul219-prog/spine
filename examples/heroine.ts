// A second, fuller example character: an adult shieldmaiden in a leather bodice and steel, drawn in code
// with the painter in examples/paint.ts. She shows what a game rig carries: a weighted torso that bends at
// the waist, long hair and a scarf as weighted meshes driven by physics chains, a bust and a tasset skirt
// with their own springy physics, leg IK with level feet, swappable eyes, brows and mouth for expressions,
// two skins (copper and raven hair) sharing one mesh through linked meshes, and the Darkest Dungeon hero
// animations plus an attack. tests/heroine.test.ts exports her to every version and checks the results.

import { defaultSkin, type AnimationData, type Key, type MeshAttachment, type RegionAttachment, type SpineDoc } from '../src/model/doc';
import { Skeleton } from '../src/pose/skeleton';
import { addImageSlot } from '../src/model/ops';
import { autoWeights, gridMesh } from '../src/model/mesh';
import { PRESETS, setCurve, setKey, type Norm } from '../src/model/keys';
import { blob, circle, ellipse, limb, paintLayers, poly, rect, soft, spline, union, type Picture, type Stroke } from './paint';

export type { Picture };

// ---------------------------------------------------------------- pictures

const SKIN = 'e8b896', LEATHER = '4b2c24', LEATHER2 = '6a4030', BRASS = 'c79a46', STEEL = '7f8794', CLOTH = '3c3442', BOOT = '3a2621';
const strands = (paths: number[][], color: string, width = 1.1, opacity = 0.55): Stroke[] => paths.map((p) => ({ pts: spline(p, 6), width, color, opacity }));

function hairBack(c: string, dark: string): Picture {
  const f = blob([38, 3, 54, 8, 62, 26, 58, 52, 60, 84, 56, 118, 50, 146, 42, 168, 34, 152, 24, 128, 14, 98, 9, 64, 11, 34, 20, 10]);
  return paintLayers(70, 172, [{ f, color: c, round: 10, gloss: 0.5 }], {
    strokes: strands([[30, 10, 22, 50, 20, 100, 30, 150], [44, 12, 40, 60, 40, 110, 40, 160], [52, 20, 52, 70, 50, 120], [22, 30, 16, 80, 24, 130]], dark, 1.2),
  });
}
function hairFront(c: string, dark: string): Picture {
  // Drawn on the head's own canvas (offset by 4, 3): a cap over the crown and the back of the skull, passing
  // behind the ear down to the nape, with a fringe that sweeps forward over the brow.
  const f = blob([30, 1, 44, 5, 51, 14, 53, 24, 48, 21, 45, 16, 38, 14, 30, 17, 23, 23, 18, 32, 17, 44, 14, 55, 6, 50, 2, 36, 3, 18, 12, 6]);
  return paintLayers(60, 64, [{ f, color: c, round: 9, gloss: 0.6 }], {
    strokes: strands([[14, 8, 26, 6, 40, 8, 50, 18], [8, 16, 18, 10, 32, 10, 44, 16], [6, 30, 10, 18, 22, 12], [10, 48, 10, 34, 14, 24]], dark, 1),
  });
}
function scarf(c: string, dark: string): Picture {
  const f = blob([8, 2, 26, 3, 28, 22, 24, 50, 26, 76, 20, 96, 12, 88, 6, 62, 4, 34]);
  return paintLayers(32, 98, [{ f, color: c, round: 6 }], { strokes: strands([[14, 8, 12, 40, 16, 80], [22, 10, 20, 46, 20, 70]], dark, 1.1, 0.6) });
}

export function pictures(): Map<string, Picture> {
  const m = new Map<string, Picture>();
  // Head in profile, facing right: skull, brow, nose, lips, chin, jaw, with an ear.
  const face = blob([22, 4, 38, 8, 45, 18, 46, 24, 50, 30, 46, 33, 47, 37, 45, 41, 44, 47, 39, 52, 28, 50, 18, 43, 10, 36, 5, 22, 10, 9]);
  m.set('head', paintLayers(52, 58, [
    { f: face, color: SKIN, round: 9 },
    { f: ellipse(39, 40, 5, 3.5), color: 'e59a86', flat: true, clip: true, opacity: 0.35 },
    { f: ellipse(21, 31, 3, 4.5), color: SKIN, round: 3, line: true },
  ], { strokes: [{ pts: [46, 33, 42, 34], width: 0.9, color: '8a5040', opacity: 0.7 }] }));
  m.set('eye', paintLayers(11, 8, [
    { f: ellipse(5.5, 4, 4.8, 3), color: 'f4efe8', flat: true },
    { f: circle(7, 4.2, 2.5), color: '3c6a5c', flat: true, clip: true },
    { f: circle(7.4, 4.2, 1.1), color: '101010', flat: true, clip: true },
  ], { ink: 0.8, strokes: [{ pts: spline([0.5, 3.5, 4, 0.8, 9, 1.2, 11, 3], 4), width: 1.6, color: '1a1214', clip: false }] }));
  m.set('eye-closed', paintLayers(11, 8, [{ f: rect(0, 3, 11, 5.5, 1), color: SKIN, flat: true }], { ink: 0, strokes: [{ pts: spline([0.5, 3.5, 5, 5.5, 10.5, 4], 4), width: 1.6, color: '1a1214', clip: false }] }));
  m.set('brow', paintLayers(13, 6, [{ f: limb(1.5, 4, 11.5, 2.5, 1.1, 0.7), color: '5a2a1c', flat: true }], { ink: 0 }));
  m.set('brow-angry', paintLayers(13, 6, [{ f: limb(1.5, 1.5, 11.5, 4.5, 1.1, 0.8), color: '5a2a1c', flat: true }], { ink: 0 }));
  m.set('brow-worried', paintLayers(13, 6, [{ f: limb(1.5, 4.5, 11.5, 1, 1.1, 0.8), color: '5a2a1c', flat: true }], { ink: 0 }));
  m.set('mouth', paintLayers(9, 6, [{ f: ellipse(4.5, 3.2, 3.2, 1.2), color: '9a4a44', flat: true }], { ink: 0 }));
  m.set('mouth-grit', paintLayers(9, 7, [{ f: ellipse(4.5, 3.5, 4, 2.6), color: '3a1414', flat: true }, { f: rect(1, 2, 8, 4, 0.5), color: 'eeeae0', flat: true, clip: true }], { ink: 0.8 }));
  m.set('hair-back', hairBack('b5482c', '6e2416'));
  m.set('hair-front', hairFront('c25233', '6e2416'));
  m.set('hair-back-raven', hairBack('2c2a34', '0e0d14'));
  m.set('hair-front-raven', hairFront('34323e', '0e0d14'));
  m.set('scarf', scarf('8a2226', '4a0e12'));
  m.set('scarf-raven', scarf('2a3a5a', '101828'));
  m.set('neck', paintLayers(18, 26, [{ f: limb(9, 2, 9, 24, 7, 8), color: SKIN, round: 5 }]));

  // Upper body, top = shoulders, right = front: a laced leather bodice under a steel gorget.
  const chestShape = blob([32, 2, 50, 7, 57, 20, 54, 40, 48, 58, 46, 66, 16, 66, 10, 46, 6, 24, 12, 7]);
  m.set('chest', paintLayers(64, 68, [
    { f: chestShape, color: LEATHER, round: 12, gloss: 0.25 },
    { f: ellipse(32, 4, 22, 11), color: STEEL, round: 5, gloss: 0.8, clip: true, line: true },
    { f: rect(0, 60, 64, 68), color: BRASS, round: 2, gloss: 0.6, clip: true, line: true },
  ], { strokes: [
    { pts: [47, 18, 41, 24, 47, 30, 41, 36, 47, 42, 41, 48, 46, 54], width: 1, color: 'd8c4a0', opacity: 0.8 },
    { pts: spline([12, 20, 20, 30, 22, 50], 6), width: 1, color: '2a1612', opacity: 0.5 },
  ] }));
  // The bust in profile, in the same bodice, with a brass trim under it. Its left edge runs on under the chest.
  m.set('bust', paintLayers(34, 34, [
    { f: blob([-6, 1, 12, 3, 24, 10, 31, 20, 27, 29, 15, 33, -6, 31]), color: LEATHER, round: 11, gloss: 0.35 },
  ], { open: { left: true }, strokes: [{ pts: spline([2, 31, 16, 31, 26, 27, 30, 21], 6), width: 1.6, color: BRASS, opacity: 0.9 }] }));
  // Waist and hips, top = waist, right = front: corset with brass boning over a dark skirt.
  const hips = blob([18, 0, 44, 0, 48, 18, 54, 40, 56, 62, 30, 66, 4, 62, 3, 40, 10, 20]);
  m.set('torso', paintLayers(60, 66, [
    { f: hips, color: LEATHER2, round: 12, gloss: 0.2 },
    { f: rect(0, 40, 60, 66), color: CLOTH, round: 4, clip: true, line: true },
  ], { open: { top: true }, strokes: [
    { pts: [24, 2, 23, 38], width: 1.2, color: BRASS, opacity: 0.8 },
    { pts: [36, 2, 38, 38], width: 1.2, color: BRASS, opacity: 0.8 },
    { pts: spline([8, 48, 20, 60, 30, 64], 5), width: 1, color: '1a1214', opacity: 0.4 },
  ] }));
  m.set('belt', paintLayers(66, 16, [
    { f: rect(1, 3, 65, 13, 3), color: '3a2018', round: 4, gloss: 0.4 },
    { f: rect(48, 1, 60, 15, 2), color: BRASS, round: 3, gloss: 0.9, line: true },
    { f: rect(51, 4, 57, 12, 1), color: '3a2018', flat: true, clip: true },
  ]));
  const flap = poly([10, 54, 20, 54, 29, 6, 26, 1, 4, 1, 1, 6]);
  m.set('skirt', paintLayers(30, 56, [
    { f: flap, color: '5b3a2a', round: 6, gloss: 0.3 },
    { f: rect(0, 0, 30, 7), color: BRASS, round: 2, gloss: 0.6, clip: true, line: true },
  ], { strokes: [{ pts: [15, 48, 15, 12], width: 0.9, color: '2a1612', opacity: 0.5 }] }));

  // Legs: thigh-high boots over dark leggings. Limb images point from the far joint (top) to the near one.
  m.set('thigh', paintLayers(32, 80, [
    { f: limb(16, 6, 16, 66, 9.5, 14), color: CLOTH, round: 9 },
  ], { strokes: [{ pts: spline([10, 60, 14, 40, 13, 20], 5), width: 1, color: '15121a', opacity: 0.4 }] }));
  m.set('shin', paintLayers(30, 78, [
    { f: soft(6, limb(15, 6, 14, 62, 8.5, 11), ellipse(18.5, 46, 9, 18), rect(3, 62, 27, 77, 4)), color: BOOT, round: 9, gloss: 0.45 },
    { f: rect(0, 64, 30, 78), color: '5a3a2a', round: 4, clip: true, line: true },
  ], { strokes: [{ pts: [6, 34, 24, 30], width: 1.6, color: BRASS, opacity: 0.8 }, { pts: [6, 22, 23, 19], width: 1.6, color: BRASS, opacity: 0.8 }] }));
  m.set('foot', paintLayers(46, 22, [
    { f: blob([4, 4, 16, 2, 26, 8, 40, 10, 45, 15, 43, 20, 6, 20, 2, 14]), color: BOOT, round: 6, gloss: 0.45 },
    { f: rect(0, 17, 46, 22), color: '1e1412', flat: true, clip: true },
  ]));
  // Arms: linen sleeve, steel bracer, leather glove; a steel pauldron over the front shoulder.
  m.set('upper-arm', paintLayers(22, 50, [{ f: limb(11, 7, 11, 42, 7.5, 9.5), color: '6c5a52', round: 7 }], { strokes: [{ pts: spline([5, 20, 11, 24, 17, 20], 4), width: 0.9, color: '2a1a18', opacity: 0.4 }] }));
  m.set('forearm', paintLayers(22, 46, [
    { f: limb(11, 6, 11, 40, 6.5, 8.5), color: SKIN, round: 6 },
    { f: rect(0, 9, 22, 36, 2), color: STEEL, round: 6, gloss: 0.9, clip: true, line: true },
    { f: rect(0, 9, 22, 12), color: BRASS, round: 2, clip: true, line: true },
  ]));
  m.set('hand', paintLayers(18, 18, [{ f: union(ellipse(9, 10, 7, 7.5), ellipse(14, 6, 3, 4)), color: '5a3a2a', round: 5, gloss: 0.4 }]));
  m.set('pauldron', paintLayers(42, 36, [
    { f: blob([4, 26, 6, 10, 16, 3, 30, 3, 38, 10, 40, 24, 34, 32, 20, 30, 10, 32]), color: STEEL, round: 10, gloss: 1 },
    { f: rect(0, 25, 42, 36), color: BRASS, round: 3, gloss: 0.7, clip: true, line: true },
  ], { strokes: [{ pts: spline([8, 18, 20, 14, 34, 18], 5), width: 1, color: '3a3e48', opacity: 0.6 }] }));
  m.set('sword', paintLayers(18, 134, [
    { f: poly([9, 1, 13, 14, 12.5, 96, 5.5, 96, 5, 14]), color: 'c6ccd6', round: 3, gloss: 1 },
    { f: rect(0, 95, 18, 101, 2), color: BRASS, round: 3, gloss: 0.8 },
    { f: rect(6, 100, 12, 122, 2), color: '3a2018', round: 3 },
    { f: circle(9, 126, 5), color: BRASS, round: 4, gloss: 0.9 },
  ], { strokes: [{ pts: [9, 16, 9, 90], width: 1.4, color: '8d96a4', opacity: 0.8 }] }));
  m.set('slash', paintLayers(110, 40, [
    { f: (x, y) => Math.min(ellipse(55, 20, 54, 19)(x, y), -ellipse(62, 16, 46, 13)(x, y)), color: 'fff4d8', flat: true },
  ], { ink: 0 }));
  return m;
}

// ---------------------------------------------------------------- skeleton

const ease: Norm = PRESETS['부드럽게'];
const out: Norm = PRESETS['천천히 끝'];
const into: Norm = PRESETS['천천히 시작'];
const snap: Norm = PRESETS['스냅'];

function bone(a: AnimationData, name: string, tl: 'rotate' | 'translate' | 'scale' | 'shear', keys: [number, Record<string, number>, Norm?][]) {
  const list: Key[] = (((a.bones ??= {})[name] ??= {}) as any)[tl] ??= [];
  for (const [t, f] of keys) setKey(list, tl, t, f);
  for (const [t, , c] of keys) if (c !== undefined) setCurve(list, tl, t, c);
}
const rot = (a: AnimationData, n: string, keys: [number, number, Norm?][]) => bone(a, n, 'rotate', keys.map(([t, v, c]) => [t, { value: v }, c]));
const move = (a: AnimationData, n: string, keys: [number, number, number, Norm?][]) => bone(a, n, 'translate', keys.map(([t, x, y, c]) => [t, { x, y }, c]));
const size = (a: AnimationData, n: string, keys: [number, number, number, Norm?][]) => bone(a, n, 'scale', keys.map(([t, x, y, c]) => [t, { x, y }, c]));
const loop = <T extends unknown[]>(keys: T[], dur: number): T[] => [...keys, [dur, ...keys[0].slice(1)] as unknown as T];
const swap = (a: AnimationData, slot: string, keys: [number, string | null][]) => { (((a.slots ??= {})[slot] ??= {}) as any).attachment = keys.map(([time, name]) => ({ time, name })); };

export function buildHeroine(): SpineDoc {
  const doc: SpineDoc = {
    skeleton: { spine: '4.2.43', width: 240, height: 360, fps: 30, images: './images/' },
    bones: [
      { name: 'root' },
      { name: 'hip', parent: 'root', y: 150, color: 'ff3f00ff' },
      { name: 'torso', parent: 'hip', rotation: 92, length: 48 },
      { name: 'chest', parent: 'torso', x: 48, rotation: -4, length: 52 },
      { name: 'bust', parent: 'chest', x: 30, y: -20, rotation: -88, length: 14 },
      { name: 'neck', parent: 'chest', x: 52, rotation: 8, length: 14 },
      { name: 'head', parent: 'neck', x: 14, rotation: -8, length: 46, scaleX: 1.15, scaleY: 1.15 },
      { name: 'hair1', parent: 'head', x: 38, y: 16, rotation: 176, length: 34 },
      { name: 'hair2', parent: 'hair1', x: 34, rotation: 2, length: 34 },
      { name: 'hair3', parent: 'hair2', x: 34, rotation: 2, length: 34 },
      { name: 'hair4', parent: 'hair3', x: 34, rotation: 2, length: 30 },
      { name: 'scarf1', parent: 'neck', x: 4, y: 9, rotation: 160, length: 30 },
      { name: 'scarf2', parent: 'scarf1', x: 30, rotation: 8, length: 30 },
      { name: 'back-upper-arm', parent: 'chest', x: 44, y: 6, rotation: 174, length: 42 },
      { name: 'back-forearm', parent: 'back-upper-arm', x: 42, rotation: 18, length: 38 },
      { name: 'back-hand', parent: 'back-forearm', x: 38, length: 12 },
      { name: 'skirt-back', parent: 'hip', x: -12, y: 2, rotation: -100, length: 46 },
      { name: 'back-foot-target', parent: 'root', x: -16, y: 13, color: 'ff3f00ff' },
      { name: 'back-thigh', parent: 'hip', x: -6, y: -6, rotation: -86, length: 70 },
      { name: 'back-shin', parent: 'back-thigh', x: 70, rotation: -6, length: 66 },
      { name: 'back-foot', parent: 'back-shin', x: 66, rotation: 92, length: 24 },
      { name: 'front-foot-target', parent: 'root', x: 20, y: 13, color: 'ff3f00ff' },
      { name: 'front-thigh', parent: 'hip', x: 8, y: -6, rotation: -94, length: 70 },
      { name: 'front-shin', parent: 'front-thigh', x: 70, rotation: 6, length: 66 },
      { name: 'front-foot', parent: 'front-shin', x: 66, rotation: 88, length: 24 },
      { name: 'skirt-front', parent: 'hip', x: 10, y: 2, rotation: -78, length: 46 },
      { name: 'front-upper-arm', parent: 'chest', x: 44, y: -8, rotation: 186, length: 42 },
      { name: 'front-forearm', parent: 'front-upper-arm', x: 42, rotation: 36, length: 38 },
      { name: 'front-hand', parent: 'front-forearm', x: 38, length: 12 },
      { name: 'sword', parent: 'front-hand', x: 6, rotation: 90, length: 120 },
      { name: 'slash', parent: 'root', x: 118, y: 176, scaleX: 1.3, scaleY: 1.3 },
    ],
    slots: [],
    ik: [
      { name: 'back-leg-ik', order: 0, bones: ['back-thigh', 'back-shin'], target: 'back-foot-target', bendPositive: false },
      { name: 'front-leg-ik', order: 1, bones: ['front-thigh', 'front-shin'], target: 'front-foot-target', bendPositive: false },
    ],
    transform: [
      { name: 'back-foot-level', order: 2, bones: ['back-foot'], target: 'back-foot-target', rotation: 0, mixRotate: 1, mixX: 0, mixScaleX: 0, mixShearY: 0 },
      { name: 'front-foot-level', order: 3, bones: ['front-foot'], target: 'front-foot-target', rotation: 0, mixRotate: 1, mixX: 0, mixScaleX: 0, mixShearY: 0 },
    ],
    physics: [
      { name: 'bust', order: 4, bone: 'bust', x: 0.35, y: 1, inertia: 0.8, strength: 160, damping: 0.6, mass: 1, limit: 400 },
      { name: 'hair1', order: 5, bone: 'hair1', rotate: 1, inertia: 0.5, strength: 70, damping: 0.85, gravity: 30 },
      { name: 'hair2', order: 6, bone: 'hair2', rotate: 1, inertia: 0.6, strength: 60, damping: 0.85, gravity: 30 },
      { name: 'hair3', order: 7, bone: 'hair3', rotate: 1, inertia: 0.7, strength: 55, damping: 0.85, gravity: 30 },
      { name: 'hair4', order: 8, bone: 'hair4', rotate: 1, inertia: 0.8, strength: 50, damping: 0.85, gravity: 30 },
      { name: 'scarf1', order: 9, bone: 'scarf1', rotate: 1, inertia: 0.6, strength: 60, damping: 0.85, gravity: 30 },
      { name: 'scarf2', order: 10, bone: 'scarf2', rotate: 1, inertia: 0.7, strength: 50, damping: 0.85, gravity: 30 },
      { name: 'skirt-front', order: 11, bone: 'skirt-front', rotate: 1, inertia: 0.5, strength: 110, damping: 0.8 },
      { name: 'skirt-back', order: 12, bone: 'skirt-back', rotate: 1, inertia: 0.5, strength: 110, damping: 0.8 },
    ],
    skins: [{ name: 'default', attachments: {} }],
    events: { footstep: { string: 'step' }, hit: { int: 1, float: 1.5, string: 'sword' }, block: { string: 'parry' } },
    animations: {},
  };

  const pics = pictures();
  const sk = new Skeleton(doc);
  sk.setToSetup(); sk.updateWorld();
  const at = (b: string, along = 0.5, side = 0): [number, number] => {
    const bn = sk.boneByName.get(b)!;
    return bn.localToWorld((bn.data.length ?? 0) * along, side);
  };
  const skin = defaultSkin(doc);
  /** Adds an image slot: 'along' lays the image down the bone, top toward the tip; 'flat' keeps the bone's own axis; 'upright' faces the camera. */
  const put = (bn: string, img: string, slot: string, mode: 'along' | 'flat' | 'upright' = 'along', along = 0.5, side = 0, world?: [number, number]) => {
    const p = pics.get(img)!;
    const name = addImageSlot(doc, sk, bn, img, p.w, p.h, world ?? at(bn, along, side));
    const s = doc.slots!.find((x) => x.name === name)!;
    const region = skin.attachments![name][img] as RegionAttachment;
    delete skin.attachments![name];
    s.name = slot;
    if (mode !== 'upright') {
      const len = sk.boneByName.get(bn)!.data.length ?? 0;
      region.x = Math.round(len * along * 100) / 100; region.y = side;
      region.rotation = mode === 'along' ? -90 : 0;
      delete region.scaleX; delete region.scaleY;
    }
    (skin.attachments![slot] ??= {})[img] = region;
    s.attachment = img;
    return s;
  };
  const crown = at('head', 1, 4);
  put('head', 'hair-back', 'hair-back', 'upright', 0, 0, [crown[0] - 12, crown[1] - 78]);
  put('scarf1', 'scarf', 'scarf', 'upright', 0, 0, [at('neck', 0.3, 9)[0] - 12, at('neck', 0.3, 9)[1] - 40]);
  const dim = (s: { color?: string }) => { s.color = 'b4aab8ff'; };
  dim(put('back-upper-arm', 'upper-arm', 'back-upper-arm'));
  dim(put('back-forearm', 'forearm', 'back-forearm'));
  dim(put('back-hand', 'hand', 'back-hand'));
  dim(put('skirt-back', 'skirt', 'skirt-back'));
  dim(put('back-thigh', 'thigh', 'back-thigh'));
  dim(put('back-shin', 'shin', 'back-shin'));
  dim(put('back-foot', 'foot', 'back-foot', 'flat', 0.45));
  put('neck', 'neck', 'neck', 'along', 0.4);
  put('torso', 'torso', 'torso', 'along', 0.5, 0);
  put('hip', 'belt', 'belt', 'upright', 0, 0, at('torso', 0.12, -2));
  put('chest', 'chest', 'chest', 'along', 0.5, 0);
  put('bust', 'bust', 'bust', 'flat', 0.93, 0);
  put('front-thigh', 'thigh', 'front-thigh');
  put('front-shin', 'shin', 'front-shin');
  put('front-foot', 'foot', 'front-foot', 'flat', 0.45);
  put('skirt-front', 'skirt', 'skirt-front');
  put('head', 'head', 'head', 'along', 0.5, 0);
  put('head', 'eye', 'eye', 'along', 0.6, -14);
  put('head', 'brow', 'brow', 'along', 0.7, -15);
  put('head', 'mouth', 'mouth', 'along', 0.27, -15.5);
  put('head', 'hair-front', 'hair-front', 'along', 0.5, 0);
  put('front-upper-arm', 'upper-arm', 'front-upper-arm');
  put('front-upper-arm', 'pauldron', 'pauldron', 'upright', 0.08);
  put('sword', 'sword', 'sword', 'along', 0.42);
  put('front-forearm', 'forearm', 'front-forearm');
  put('front-hand', 'hand', 'front-hand');
  put('slash', 'slash', 'slash', 'upright', 0);

  // Expression and effect variants live in the same slots.
  const same = (slot: string, from: string, ...names: string[]) => { for (const n of names) skin.attachments![slot][n] = { ...(skin.attachments![slot][from] as RegionAttachment) }; };
  same('eye', 'eye', 'eye-closed');
  same('brow', 'brow', 'brow-angry', 'brow-worried');
  same('mouth', 'mouth', 'mouth-grit');
  const slashSlot = doc.slots!.find((s) => s.name === 'slash')!;
  slashSlot.attachment = undefined; slashSlot.blend = 'additive';

  // Weighted meshes: the torso bends between hip and chest; hair and scarf follow their physics chains.
  const weigh = (slot: string, img: string, cols: number, rows: number, bones: string[]) => {
    const s = doc.slots!.find((x) => x.name === slot)!;
    const mesh = gridMesh(skin.attachments![slot][img] as RegionAttachment, cols, rows) as MeshAttachment;
    const holder = sk.boneByName.get(s.bone)!;
    const plain = [...mesh.vertices];
    mesh.vertices = autoWeights(mesh, (i) => holder.localToWorld(plain[i * 2], plain[i * 2 + 1]),
      bones.map((n) => { const b = sk.boneByName.get(n)!; return { index: b.index, a: b.a, b: b.b, c: b.c, d: b.d, worldX: b.worldX, worldY: b.worldY, length: b.data.length ?? 0 }; }));
    skin.attachments![slot][img] = mesh;
    return mesh;
  };
  weigh('hair-back', 'hair-back', 3, 8, ['head', 'hair1', 'hair2', 'hair3', 'hair4']);
  weigh('scarf', 'scarf', 2, 6, ['neck', 'scarf1', 'scarf2']);
  weigh('torso', 'torso', 3, 4, ['hip', 'torso', 'chest']);

  // Raven skin: black hair and a blue scarf on the same meshes and weights, through linked meshes.
  doc.skins!.push({ name: 'ember', attachments: {} }, { name: 'raven', attachments: {} });
  const link = (slot: string, img: string, path: string) => {
    const m = skin.attachments![slot][img] as MeshAttachment;
    return { type: 'linkedmesh', path, parent: img, skin: 'default', timelines: true, width: m.width, height: m.height } as any;
  };
  const raven = doc.skins!.find((k) => k.name === 'raven')!;
  raven.attachments = {
    'hair-back': { 'hair-back': link('hair-back', 'hair-back', 'hair-back-raven') },
    scarf: { scarf: link('scarf', 'scarf', 'scarf-raven') },
    'hair-front': { 'hair-front': { ...(skin.attachments!['hair-front']['hair-front'] as RegionAttachment), path: 'hair-front-raven' } as RegionAttachment },
  };

  animate(doc);
  return doc;
}

function animate(doc: SpineDoc) {
  const A = (n: string): AnimationData => (doc.animations![n] = {});

  // idle: slow breath that lifts the chest, weight easing between the feet, a blink.
  {
    const a = A('idle'), d = 1.6;
    move(a, 'hip', loop([[0, 0, 0, ease], [0.8, 1, -3, ease]], d));
    rot(a, 'hip', loop([[0, 0, ease], [0.8, -1.5, ease]], d));
    rot(a, 'torso', loop([[0, 0, ease], [0.8, 2, ease]], d));
    rot(a, 'chest', loop([[0, 0, ease], [0.8, -1.5, ease]], d));
    size(a, 'chest', loop([[0, 1, 1, ease], [0.8, 1.03, 1.015, ease]], d));
    rot(a, 'head', loop([[0, 0, ease], [0.9, -2.5, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, 0, ease], [0.8, -3, ease]], d));
    rot(a, 'front-forearm', loop([[0, 0, ease], [0.9, 5, ease]], d));
    rot(a, 'back-upper-arm', loop([[0, 0, ease], [0.8, 3, ease]], d));
    swap(a, 'eye', [[0, 'eye'], [1.1, 'eye-closed'], [1.2, 'eye']]);
  }

  // walk: one stride a second, hips swaying against the shoulders, arms swinging with the legs.
  {
    const a = A('walk'), d = 1;
    move(a, 'front-foot-target', loop([[0, 26, 0], [0.5, -32, 0, ease], [0.75, -4, 16, ease]], d));
    move(a, 'back-foot-target', loop([[0, -32, 0, ease], [0.25, -4, 16, ease], [0.5, 26, 0]], d));
    move(a, 'hip', loop([[0, 0, -7, out], [0.25, 0, 2, into], [0.5, 0, -7, out], [0.75, 0, 2, into]], d));
    rot(a, 'hip', loop([[0, 4, ease], [0.5, -4, ease]], d));
    rot(a, 'torso', loop([[0, -6, ease], [0.5, 2, ease]], d));
    rot(a, 'chest', loop([[0, 3, ease], [0.5, -3, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, -18, ease], [0.5, 16, ease]], d));
    rot(a, 'front-forearm', loop([[0, 4, ease], [0.5, 14, ease]], d));
    rot(a, 'back-upper-arm', loop([[0, 18, ease], [0.5, -16, ease]], d));
    rot(a, 'head', loop([[0, 2, ease], [0.25, -1, ease], [0.5, 2, ease], [0.75, -1, ease]], d));
    a.events = [{ time: 0, name: 'footstep' }, { time: 0.5, name: 'footstep' }];
  }

  // combat: a low guard, sword angled forward, the free hand up.
  {
    const a = A('combat'), d = 1.2;
    move(a, 'hip', loop([[0, -6, -14, ease], [0.6, -6, -17, ease]], d));
    move(a, 'front-foot-target', [[0, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0]]);
    rot(a, 'torso', loop([[0, -10, ease], [0.6, -8, ease]], d));
    rot(a, 'chest', loop([[0, 4, ease], [0.6, 5, ease]], d));
    rot(a, 'head', loop([[0, 6, ease], [0.6, 4, ease]], d));
    rot(a, 'front-upper-arm', loop([[0, 64, ease], [0.6, 60, ease]], d));
    rot(a, 'front-forearm', loop([[0, 36, ease], [0.6, 40, ease]], d));
    rot(a, 'sword', [[0, -24]]);
    rot(a, 'back-upper-arm', loop([[0, -44, ease], [0.6, -40, ease]], d));
    rot(a, 'back-forearm', [[0, 70]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
  }

  // attack: wind up over the shoulder, a lunging cut with a flash, then back to guard.
  {
    const a = A('attack'), d = 1;
    move(a, 'hip', [[0, -6, -14, ease], [0.28, -18, -12, PRESETS['빠르게 튕김']], [0.42, 30, -22, out], [1, -6, -14]]);
    rot(a, 'torso', [[0, -10, ease], [0.28, 12, into], [0.42, -24, out], [1, -10]]);
    rot(a, 'chest', [[0, 4, ease], [0.28, 10, into], [0.42, -10, out], [1, 4]]);
    // Over the shoulder (arm up and back, blade behind the head), then a cut down through the front.
    rot(a, 'front-upper-arm', [[0, 64, ease], [0.28, 196, into], [0.4, 46, out], [1, 64]]);
    rot(a, 'front-forearm', [[0, 36, ease], [0.28, 4, into], [0.4, -26, out], [1, 36]]);
    rot(a, 'sword', [[0, -24, ease], [0.28, -50, snap], [0.4, -80, out], [1, -24]]);
    rot(a, 'back-upper-arm', [[0, -44, ease], [0.28, -70, into], [0.42, 40, out], [1, -44]]);
    move(a, 'front-foot-target', [[0, 34, 0], [0.32, 34, 0, out], [0.44, 60, 0], [1, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
    swap(a, 'mouth', [[0.3, 'mouth-grit'], [0.7, 'mouth']]);
    a.slots!.slash = {
      attachment: [{ time: 0.36, name: 'slash' }, { time: 0.55, name: null }],
      rgba: [{ time: 0.36, color: 'ffffffff', curve: [0.4, 1, 0.5, 1, 0.4, 1, 0.5, 1, 0.4, 1, 0.5, 1, 0.4, 1, 0.5, 0.1] }, { time: 0.55, color: 'ffffff00' }],
    };
    size(a, 'slash', [[0.36, 0.6, 0.8, out], [0.55, 1.4, 1]]);
    rot(a, 'slash', [[0.36, 20], [0.55, -10]]);
    a.events = [{ time: 0.4, name: 'hit' }];
  }

  // defend: the blade raised flat to parry, weight thrown back.
  {
    const a = A('defend'), d = 0.8;
    move(a, 'hip', [[0, -6, -14, out], [0.15, -16, -18, ease], [d, -12, -16]]);
    rot(a, 'torso', [[0, -10, out], [0.15, 8, ease], [d, 6]]);
    rot(a, 'head', [[0, 6, out], [0.15, 12, ease], [d, 10]]);
    rot(a, 'front-upper-arm', [[0, 64, out], [0.15, 120, ease], [d, 116]]);
    rot(a, 'front-forearm', [[0, 36, out], [0.15, 60, ease], [d, 58]]);
    rot(a, 'sword', [[0, -24, out], [0.15, -60, ease], [d, -56]]);
    move(a, 'front-foot-target', [[0, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
    swap(a, 'mouth', [[0, 'mouth-grit']]);
    a.events = [{ time: 0.15, name: 'block' }];
  }

  // riposte: a fast straight thrust.
  {
    const a = A('riposte');
    move(a, 'hip', [[0, -6, -14, into], [0.14, 34, -20, out], [0.7, -6, -14]]);
    rot(a, 'torso', [[0, -10, into], [0.14, -22, out], [0.7, -10]]);
    rot(a, 'front-upper-arm', [[0, 64, into], [0.14, 92, out], [0.7, 64]]);
    rot(a, 'front-forearm', [[0, 36, into], [0.14, -4, out], [0.7, 36]]);
    rot(a, 'sword', [[0, -24, into], [0.14, -88, out], [0.7, -24]]);
    move(a, 'front-foot-target', [[0, 34, 0], [0.14, 56, 0], [0.7, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
    a.events = [{ time: 0.14, name: 'hit', int: 2 }];
  }

  // afflicted: hunched and shaking, worried brows, gritted teeth, colours drained.
  {
    const a = A('afflicted'), d = 1.6;
    move(a, 'hip', [[0, -4, -10]]);
    const shake: [number, number, Norm?][] = [];
    for (let i = 0; i <= 16; i++) shake.push([(i / 16) * d, -24 + (i % 2 ? 2 : -2)]);
    rot(a, 'torso', shake);
    rot(a, 'chest', [[0, -10]]);
    rot(a, 'head', loop([[0, 24, ease], [0.8, 30, ease]], d));
    rot(a, 'front-upper-arm', [[0, 14]]);
    rot(a, 'front-forearm', [[0, 10]]);
    rot(a, 'sword', [[0, 50]]);
    rot(a, 'back-upper-arm', [[0, 30]]);
    rot(a, 'back-forearm', [[0, 80]]);
    swap(a, 'brow', [[0, 'brow-worried']]);
    swap(a, 'mouth', [[0, 'mouth-grit']]);
    const cold = (slot: string) => { (a.slots![slot] ??= {} as any).rgba = [{ time: 0, color: 'ffffffff', curve: [0.3, 1, 0.6, 1, 0.3, 1, 0.6, 1, 0.3, 1, 0.6, 1, 0.3, 1, 0.6, 1] }, { time: 0.6, color: 'c4bcd8ff' }]; };
    for (const s of ['head', 'chest', 'torso', 'bust', 'neck', 'front-upper-arm', 'front-forearm']) cold(s);
  }

  // heroic: sword raised high, chest out, wind through the hair and scarf.
  {
    const a = A('heroic'), d = 1.5;
    move(a, 'hip', [[0, 0, 0, ease], [0.5, 0, 6, ease], [d, 0, 6]]);
    rot(a, 'torso', [[0, 0, ease], [0.5, 6, ease], [d, 6]]);
    rot(a, 'chest', [[0, 0, ease], [0.5, 6, ease], [d, 6]]);
    rot(a, 'head', [[0, 0, ease], [0.5, 10, ease], [d, 10]]);
    rot(a, 'front-upper-arm', [[0, 0, ease], [0.5, 160, ease], [d, 160]]);
    rot(a, 'front-forearm', [[0, 0, ease], [0.5, -24, ease], [d, -24]]);
    rot(a, 'sword', [[0, 0, ease], [0.5, -84, ease], [d, -84]]);
    rot(a, 'back-upper-arm', [[0, 0, ease], [0.5, -20, ease], [d, -20]]);
    rot(a, 'back-forearm', [[0, 0, ease], [0.5, 70, ease], [d, 70]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
    a.physics = {};
    for (const p of ['hair1', 'hair2', 'hair3', 'hair4', 'scarf1', 'scarf2']) a.physics[p] = { wind: [{ time: 0, value: 0, curve: [0.5, 0, 0.5, -40] }, { time: 1, value: -40 }] };
  }

  // investigate: leaning in, head down, the free hand raised to look closer.
  {
    const a = A('investigate'), d = 2;
    move(a, 'hip', [[0, 0, 0, ease], [0.5, -2, -8, ease], [1.4, -2, -8, ease], [d, 0, 0]]);
    rot(a, 'torso', [[0, 0, ease], [0.5, -16, ease], [1.4, -16, ease], [d, 0]]);
    rot(a, 'head', [[0, 0, ease], [0.5, -22, ease], [1.4, -22, ease], [d, 0]]);
    rot(a, 'back-upper-arm', [[0, 0, ease], [0.6, 70, ease], [1.4, 70, ease], [d, 0]]);
    rot(a, 'back-forearm', [[0, 18, ease], [0.6, 60, ease], [1.4, 60, ease], [d, 18]]);
  }

  // camp: sitting on the ground, legs out in front, sword laid across the lap.
  {
    const a = A('camp'), d = 2.4;
    move(a, 'hip', [[0, -10, -116]]);
    move(a, 'front-foot-target', [[0, 70, 0]]);
    move(a, 'back-foot-target', [[0, 56, 0]]);
    rot(a, 'torso', loop([[0, -12, ease], [1.2, -10, ease]], d));
    size(a, 'chest', loop([[0, 1, 1, ease], [1.2, 1.03, 1.015, ease]], d));
    rot(a, 'head', loop([[0, 10, ease], [1.2, 6, ease]], d));
    rot(a, 'front-upper-arm', [[0, 40]]);
    rot(a, 'front-forearm', [[0, 30]]);
    rot(a, 'sword', [[0, 60]]);
    rot(a, 'back-upper-arm', [[0, 30]]);
    swap(a, 'eye', [[0, 'eye'], [1.6, 'eye-closed'], [1.7, 'eye']]);
  }
}
