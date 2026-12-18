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
import { blob, circle, ellipse, limb, paintLayers, poly, rect, soft, spline, union, type Layer, type Picture, type Stroke } from './paint';

export type { Picture };

// ---------------------------------------------------------------- pictures

const SKIN = 'efc3a0', SKIN_SH = 'b06a5c', LEATHER = '5a3324', LEATHER_SH = '24121a', LEATHER2 = '74452f', BRASS = 'd2a24c', BRASS_SH = '6a3e1c';
const STEEL = '9aa3b2', STEEL_SH = '2e3442', CLOTH = '3a3550', CLOTH_SH = '15122a', BOOT = '41281f', BOOT_SH = '170b10', CRIMSON = '9c2430';
const strands = (paths: number[][], color: string, width = 0.7, opacity = 0.5): Stroke[] => paths.map((p) => ({ pts: spline(p, 8), width, color, opacity }));
const rivets = (pts: number[], r = 1.2): Layer[] => { const out: Layer[] = []; for (let i = 0; i < pts.length; i += 2) out.push({ f: circle(pts[i], pts[i + 1], r), color: 'e8dcc0', round: r, gloss: 1, clip: true, shade: BRASS_SH }); return out; };
const lace = (x0: number, x1: number, y0: number, y1: number, n: number): number[] => { const out: number[] = []; for (let i = 0; i <= n; i++) out.push(i % 2 ? x1 : x0, y0 + ((y1 - y0) * i) / n); return out; };

interface Hair { c: string; hi: string; sh: string }
const COPPER: Hair = { c: 'c4502c', hi: 'ffb27a', sh: '5c1414' };
const RAVEN: Hair = { c: '2e2c3c', hi: '8c94c8', sh: '0a0814' };

function hairBack(h: Hair): Picture {
  // A long mane from the back of the head, ending in loose, uneven locks.
  const mane = blob([38, 3, 54, 8, 62, 26, 60, 52, 63, 84, 60, 116, 54, 146, 50, 166, 44, 158, 40, 170, 34, 156, 28, 166, 24, 146, 16, 120, 10, 92, 8, 62, 10, 34, 20, 10]);
  const lock = limb(52, 40, 46, 150, 6, 3);
  return paintLayers(70, 172, [
    { f: mane, color: h.c, round: 14, gloss: 0.45, shade: h.sh, grain: 0.05 },
    { f: lock, color: h.c, round: 6, gloss: 0.6, clip: true, line: true, shade: h.sh },
  ], {
    strokes: [
      ...strands([[30, 10, 22, 50, 20, 100, 30, 158], [44, 12, 40, 60, 40, 110, 40, 166], [52, 20, 54, 70, 50, 120, 46, 150], [22, 30, 14, 80, 22, 130, 26, 160], [36, 14, 32, 70, 34, 120]], h.sh, 0.9, 0.55),
      ...strands([[24, 26, 20, 60, 22, 92], [40, 22, 38, 54, 40, 82]], h.hi, 1.6, 0.35),
    ],
  });
}
function hairFront(h: Hair): Picture {
  // Drawn on the head's own canvas (offset by 4, 3): a cap over the crown and the back of the skull, passing
  // behind the ear down to the nape, with locks of fringe sweeping forward over the brow.
  const cap = blob([30, 0, 45, 3, 52, 13, 54, 24, 49, 22, 47, 26, 44, 18, 40, 22, 37, 16, 31, 18, 29, 30, 30, 44, 27, 52, 25, 40, 22, 30, 18, 36, 17, 46, 14, 57, 5, 52, 0, 36, 1, 17, 11, 4]);
  const sweep = blob([18, 6, 34, 4, 48, 10, 54, 22, 50, 20, 42, 14, 30, 12, 20, 14]);
  return paintLayers(60, 64, [
    { f: cap, color: h.c, round: 10, gloss: 0.5, shade: h.sh, grain: 0.04 },
    { f: sweep, color: h.c, round: 5, gloss: 0.8, clip: true, line: true, shade: h.sh },
    { f: limb(30, 20, 28, 48, 3, 1.2), color: h.c, round: 3, gloss: 0.6, clip: true, line: true, shade: h.sh },
  ], {
    strokes: [
      ...strands([[14, 8, 26, 6, 40, 8, 50, 18], [8, 16, 18, 10, 32, 10, 44, 16], [6, 30, 10, 18, 22, 12], [10, 48, 10, 34, 14, 24], [4, 40, 6, 28, 12, 16]], h.sh, 0.8, 0.6),
      // the shine band across the crown
      { pts: spline([10, 14, 18, 8, 28, 6, 38, 8], 8), width: 2.2, color: h.hi, opacity: 0.45 },
    ],
  });
}
function scarf(c: string, sh: string): Picture {
  const f = blob([8, 2, 26, 3, 28, 22, 24, 50, 26, 76, 22, 92, 18, 98, 14, 90, 8, 96, 6, 62, 4, 34]);
  return paintLayers(32, 100, [{ f, color: c, round: 7, shade: sh, grain: 0.1 }], { strokes: strands([[14, 8, 12, 40, 16, 84], [22, 10, 20, 46, 20, 80], [8, 20, 8, 60, 10, 90]], sh, 0.9, 0.6) });
}

export function pictures(): Map<string, Picture> {
  const m = new Map<string, Picture>();
  // Head in profile, facing right: skull, brow, a straight nose, full lips, a firm chin and jaw, a small ear.
  const face = blob([22, 4, 36, 7, 43, 15, 45, 21, 45.5, 25, 49.5, 31, 47, 33.5, 47.5, 36.5, 46, 38.2, 47, 40.5, 44.5, 43.5, 45.5, 47, 41, 51.5, 30, 51, 20, 44, 11, 36, 5, 22, 10, 9], 10);
  m.set('head', paintLayers(52, 58, [
    { f: face, color: SKIN, round: 11, shade: SKIN_SH, rim: 0.8 },
    { f: ellipse(38, 37, 6, 3.8), color: 'f0907c', flat: true, clip: true, opacity: 0.28 },
    { f: blob([28, 40, 36, 42, 42, 47, 38, 50, 30, 48]), color: SKIN_SH, flat: true, clip: true, opacity: 0.22 },
    { f: ellipse(44, 28, 2.4, 4), color: SKIN_SH, flat: true, clip: true, opacity: 0.18 },
    { f: ellipse(21, 31, 3, 4.5), color: SKIN, round: 3, line: true, shade: SKIN_SH },
    { f: ellipse(46.6, 37, 1.6, 0.9), color: 'b8545a', flat: true, clip: true, opacity: 0.7 },
    { f: ellipse(46.4, 40, 1.4, 1.1), color: 'c86a6a', flat: true, clip: true, opacity: 0.6 },
  ], { ink: 1.1, strokes: [
    { pts: [47.6, 33.4, 45.6, 33.8], width: 0.6, color: '7a3a34', opacity: 0.8 },
    { pts: spline([44.5, 38.4, 46, 38.6, 47.2, 38.2], 4), width: 0.5, color: '6a2a2a', opacity: 0.9 },
    { pts: spline([38, 51, 34, 47, 33, 42], 5), width: 0.5, color: SKIN_SH, opacity: 0.5 },
  ] }));
  // The eye in profile: a lidded almond with a lash line that flicks back, a green iris and two catch lights.
  m.set('eye', paintLayers(12, 10, [
    { f: poly([1.5, 5, 6, 2.6, 11, 4.4, 10, 7.2, 5, 7.6]), color: 'f6f2ec', flat: true },
    { f: ellipse(8.2, 5.2, 2.6, 2.9), color: '3f8a6c', round: 2, clip: true, shade: '0e2a22', gloss: 0.3 },
    { f: ellipse(8.6, 5.2, 1.2, 1.5), color: '0c0c10', flat: true, clip: true },
    { f: circle(7.4, 4.2, 0.6), color: 'ffffff', flat: true, clip: true },
    { f: circle(9.2, 6.4, 0.35), color: 'ffffff', flat: true, clip: true, opacity: 0.8 },
    { f: rect(0, 0, 12, 4.2, 0), color: '9a6a62', flat: true, clip: true, opacity: 0.35 },
  ], { ink: 0, strokes: [
    { pts: spline([0.4, 4.4, 4, 2.2, 8, 2.2, 11.4, 4.2], 6), width: 1.1, color: '1a0e10', clip: false },
    { pts: [1, 4, -0.2, 2.8], width: 0.7, color: '1a0e10', clip: false },
    { pts: spline([4, 7.8, 8, 7.8, 10.6, 7], 4), width: 0.4, color: '6a3a3a', opacity: 0.7, clip: false },
  ] }));
  m.set('eye-closed', paintLayers(12, 10, [{ f: rect(0, 3, 12, 6.5, 1), color: SKIN, flat: true, opacity: 0 }], { ink: 0, strokes: [
    { pts: spline([0.4, 4.6, 5, 6.6, 11, 5.2], 6), width: 1.1, color: '1a0e10', clip: false },
    { pts: [2, 5.4, 1.2, 7], width: 0.5, color: '1a0e10', clip: false }, { pts: [5, 6.4, 4.6, 8], width: 0.5, color: '1a0e10', clip: false },
  ] }));
  const browShape = (a: number, b: number) => blob([1, a + 1, 6, (a + b) / 2 - 0.6, 12, b, 11.5, b + 1.2, 6, (a + b) / 2 + 0.9, 1.5, a + 2.2]);
  m.set('brow', paintLayers(13, 7, [{ f: browShape(3, 2.4), color: '6a2a1c', round: 1, shade: '2a0a08' }], { ink: 0 }));
  m.set('brow-angry', paintLayers(13, 7, [{ f: browShape(1, 4.6), color: '6a2a1c', round: 1, shade: '2a0a08' }], { ink: 0 }));
  m.set('brow-worried', paintLayers(13, 7, [{ f: browShape(4.6, 1), color: '6a2a1c', round: 1, shade: '2a0a08' }], { ink: 0 }));
  m.set('mouth', paintLayers(9, 6, [{ f: ellipse(4.5, 3.2, 2.6, 0.9), color: '8e3e40', flat: true, opacity: 0.85 }], { ink: 0 }));
  m.set('mouth-grit', paintLayers(9, 7, [
    { f: blob([1, 2.4, 4.5, 1.6, 8, 2.6, 7.6, 5, 4.5, 5.6, 1.4, 4.8]), color: '3a1418', flat: true },
    { f: rect(1.6, 2.4, 7.6, 4, 0.6), color: 'f0ece4', round: 1, clip: true },
  ], { ink: 0.6 }));
  m.set('hair-back', hairBack(COPPER));
  m.set('hair-front', hairFront(COPPER));
  m.set('hair-back-raven', hairBack(RAVEN));
  m.set('hair-front-raven', hairFront(RAVEN));
  m.set('scarf', scarf(CRIMSON, '3a0610'));
  m.set('scarf-raven', scarf('2c4670', '0a1430'));
  m.set('neck', paintLayers(18, 26, [{ f: limb(9, 2, 9, 24, 6.5, 8), color: SKIN, round: 6, shade: SKIN_SH }]));

  // Upper body, top = shoulders, right = front: a laced leather bodice under a steel gorget with rivets.
  const chestShape = blob([32, 2, 50, 7, 57, 20, 55, 40, 49, 56, 46, 66, 16, 66, 10, 46, 6, 24, 12, 7]);
  m.set('chest', paintLayers(64, 68, [
    { f: chestShape, color: LEATHER, round: 14, gloss: 0.25, shade: LEATHER_SH, grain: 0.08 },
    { f: blob([36, 10, 54, 16, 56, 34, 48, 52, 40, 30]), color: LEATHER2, round: 8, gloss: 0.3, clip: true, line: true, shade: LEATHER_SH, grain: 0.08 },
    { f: ellipse(32, 3, 23, 12), color: STEEL, round: 6, gloss: 1, clip: true, line: true, shade: STEEL_SH },
    { f: ellipse(32, 0, 22, 7), color: STEEL, round: 4, gloss: 1, clip: true, line: true, shade: STEEL_SH },
    ...rivets([14, 10, 24, 13, 34, 14, 44, 13, 52, 10]),
    { f: rect(0, 60, 64, 68), color: BRASS, round: 2, gloss: 0.8, clip: true, line: true, shade: BRASS_SH },
  ], { strokes: [
    { pts: lace(42, 48, 20, 54, 8), width: 0.8, color: 'e6d2a8', opacity: 0.9 },
    { pts: spline([12, 20, 20, 32, 22, 52], 6), width: 0.6, color: '1a0c0c', opacity: 0.35 },
  ] }));
  // The bust in profile, in the same bodice, with a brass trim under it. Its left edge runs on under the chest.
  m.set('bust', paintLayers(34, 34, [
    { f: blob([-6, 1, 12, 3, 24, 10, 31, 20, 27, 29, 15, 33, -6, 31]), color: LEATHER, round: 13, gloss: 0.4, shade: LEATHER_SH, grain: 0.08 },
    { f: blob([2, 4, 14, 6, 24, 13, 26, 20, 16, 14, 4, 12]), color: LEATHER2, round: 6, gloss: 0.5, clip: true, shade: LEATHER_SH },
  ], { open: { left: true }, strokes: [
    { pts: spline([2, 31, 16, 31, 26, 27, 30, 21], 6), width: 1.6, color: BRASS, opacity: 0.95 },
    { pts: spline([4, 29.4, 16, 29.4, 25, 26], 6), width: 0.5, color: 'fff0c0', opacity: 0.6 },
  ] }));
  // Waist and hips, top = waist, right = front: a corset with brass boning over a dark split skirt.
  const hips = blob([18, 0, 44, 0, 47, 18, 54, 40, 56, 62, 30, 66, 4, 62, 3, 40, 10, 20]);
  m.set('torso', paintLayers(60, 66, [
    { f: hips, color: LEATHER2, round: 14, gloss: 0.25, shade: LEATHER_SH, grain: 0.08 },
    { f: rect(0, 38, 60, 66), color: CLOTH, round: 6, clip: true, line: true, shade: CLOTH_SH, grain: 0.12 },
    { f: rect(0, 35, 60, 39), color: BRASS, round: 2, gloss: 0.8, clip: true, line: true, shade: BRASS_SH },
  ], { open: { top: true }, strokes: [
    { pts: [24, 2, 23, 34], width: 1.2, color: BRASS, opacity: 0.85 },
    { pts: [36, 2, 38, 34], width: 1.2, color: BRASS, opacity: 0.85 },
    { pts: lace(41, 46, 3, 32, 6), width: 0.7, color: 'e6d2a8', opacity: 0.8 },
    { pts: spline([8, 46, 20, 58, 30, 64], 5), width: 0.7, color: '0c0816', opacity: 0.5 },
    { pts: spline([40, 44, 44, 56, 50, 62], 5), width: 0.7, color: '0c0816', opacity: 0.5 },
  ] }));
  m.set('belt', paintLayers(66, 16, [
    { f: rect(1, 3, 65, 13, 3), color: '3a2018', round: 5, gloss: 0.4, shade: LEATHER_SH, grain: 0.1 },
    { f: rect(8, 5, 22, 15.5, 3), color: '5a3424', round: 4, gloss: 0.3, shade: LEATHER_SH, grain: 0.1 },
    { f: rect(48, 1, 60, 15, 2), color: BRASS, round: 3, gloss: 1, line: true, shade: BRASS_SH },
    { f: rect(51, 4, 57, 12, 1), color: '2a1610', flat: true, clip: true },
    ...rivets([15, 8, 30, 8, 40, 8], 1),
  ], { strokes: [{ pts: [54, 8, 62, 8], width: 1.4, color: 'd8cfc0', opacity: 1, clip: false }] }));
  const flap = poly([10, 54, 20, 54, 29, 6, 26, 1, 4, 1, 1, 6]);
  m.set('skirt', paintLayers(30, 56, [
    { f: flap, color: '6a3e2a', round: 7, gloss: 0.3, shade: LEATHER_SH, grain: 0.1 },
    { f: rect(0, 0, 30, 7), color: BRASS, round: 2, gloss: 0.8, clip: true, line: true, shade: BRASS_SH },
    { f: rect(0, 47, 30, 56), color: CRIMSON, round: 3, clip: true, line: true, shade: '3a0610', grain: 0.1 },
    ...rivets([8, 14, 22, 14], 1.1),
  ], { strokes: [{ pts: [15, 46, 15, 12], width: 0.6, color: 'd8b890', opacity: 0.4 }] }));

  // Legs: dark leggings and tall buckled boots. Limb images point from the far joint (top) to the near one.
  m.set('thigh', paintLayers(32, 80, [
    { f: limb(16, 6, 16, 66, 9.5, 14), color: CLOTH, round: 10, shade: CLOTH_SH, grain: 0.12 },
  ], { strokes: [{ pts: spline([10, 60, 14, 40, 13, 20], 5), width: 0.6, color: '8a86a8', opacity: 0.35 }] }));
  m.set('shin', paintLayers(30, 78, [
    { f: soft(6, limb(15, 6, 14, 62, 8.5, 11), ellipse(18.5, 46, 9, 18), rect(4, 64, 26, 77, 5)), color: BOOT, round: 10, gloss: 0.5, shade: BOOT_SH, grain: 0.08 },
    { f: rect(0, 66, 30, 78), color: '6a4430', round: 5, gloss: 0.3, clip: true, line: true, shade: BOOT_SH, grain: 0.1 },
    { f: rect(0, 18, 30, 22), color: '2a1812', round: 1, clip: true, line: true },
    { f: rect(0, 32, 30, 36), color: '2a1812', round: 1, clip: true, line: true },
    { f: rect(20, 17, 25, 23, 1), color: BRASS, round: 2, gloss: 1, clip: true, shade: BRASS_SH },
    { f: rect(21, 31, 26, 37, 1), color: BRASS, round: 2, gloss: 1, clip: true, shade: BRASS_SH },
  ]));
  m.set('foot', paintLayers(46, 22, [
    { f: blob([4, 4, 16, 2, 26, 8, 40, 10, 45, 15, 43, 20, 6, 20, 2, 14]), color: BOOT, round: 7, gloss: 0.5, shade: BOOT_SH, grain: 0.08 },
    { f: rect(0, 17.5, 46, 22), color: '1e1210', flat: true, clip: true },
  ], { strokes: [{ pts: spline([18, 6, 26, 9, 36, 11], 4), width: 0.5, color: 'a07860', opacity: 0.4 }] }));
  // Arms: linen sleeve, steel bracer with a brass edge, a leather glove; layered steel pauldron.
  m.set('upper-arm', paintLayers(22, 50, [{ f: limb(11, 7, 11, 42, 7.5, 9.5), color: 'c9b498', round: 8, shade: '5a3a44', grain: 0.04 }], { strokes: [
    { pts: spline([5, 20, 11, 24, 17, 20], 4), width: 0.6, color: '4a3440', opacity: 0.5 },
    { pts: spline([5, 32, 11, 35, 17, 31], 4), width: 0.6, color: '4a3440', opacity: 0.5 },
  ] }));
  m.set('forearm', paintLayers(22, 46, [
    { f: limb(11, 6, 11, 40, 6.5, 8.5), color: SKIN, round: 7, shade: SKIN_SH },
    { f: rect(0, 9, 22, 36, 2), color: STEEL, round: 7, gloss: 1, clip: true, line: true, shade: STEEL_SH },
    { f: rect(0, 9, 22, 12.5), color: BRASS, round: 2, gloss: 0.9, clip: true, line: true, shade: BRASS_SH },
    { f: rect(0, 33, 22, 36), color: BRASS, round: 2, gloss: 0.9, clip: true, line: true, shade: BRASS_SH },
    ...rivets([6, 22, 16, 22], 1),
  ], { strokes: [{ pts: spline([4, 16, 11, 19, 18, 16], 4), width: 0.5, color: '3a4050', opacity: 0.6 }] }));
  m.set('hand', paintLayers(18, 18, [
    { f: union(ellipse(9, 10, 7, 7.5), ellipse(14, 6, 3, 4)), color: '5a3a2a', round: 6, gloss: 0.4, shade: LEATHER_SH, grain: 0.08 },
  ], { strokes: [{ pts: [5, 12, 13, 13], width: 0.5, color: '1a0c08', opacity: 0.6 }, { pts: [5, 15, 12, 16], width: 0.5, color: '1a0c08', opacity: 0.6 }] }));
  m.set('pauldron', paintLayers(42, 38, [
    { f: blob([4, 26, 6, 10, 16, 3, 30, 3, 38, 10, 40, 24, 34, 32, 20, 30, 10, 32]), color: STEEL, round: 12, gloss: 1, shade: STEEL_SH },
    { f: blob([3, 30, 8, 22, 20, 20, 36, 22, 41, 30, 34, 37, 20, 35, 8, 37]), color: STEEL, round: 7, gloss: 1, line: true, shade: STEEL_SH },
    { f: rect(0, 31, 42, 38), color: BRASS, round: 3, gloss: 0.9, clip: true, line: true, shade: BRASS_SH },
    ...rivets([10, 12, 32, 12, 8, 27, 34, 27]),
  ], { strokes: [
    { pts: spline([8, 18, 20, 13, 34, 18], 5), width: 0.7, color: '2e3442', opacity: 0.6 },
    { pts: spline([10, 16, 20, 11.5, 32, 16], 5), width: 0.5, color: 'ffffff', opacity: 0.35 },
  ] }));
  m.set('sword', paintLayers(18, 134, [
    { f: poly([9, 0.5, 13, 14, 12.5, 96, 5.5, 96, 5, 14]), color: 'c9d0dc', round: 2.5, gloss: 1, shade: '3a4252', rim: 1.4 },
    { f: poly([9, 8, 10, 16, 9.8, 92, 8.2, 92, 8, 16]), color: '8e98aa', round: 1, gloss: 0.6, clip: true, shade: '2a3040' },
    { f: blob([0, 97, 4, 94.5, 9, 96, 14, 94.5, 18, 97, 14, 100.5, 9, 99, 4, 100.5]), color: BRASS, round: 3, gloss: 1, shade: BRASS_SH },
    { f: rect(6, 100, 12, 122, 2), color: '3a1c14', round: 3, shade: '120608', grain: 0.12 },
    { f: circle(9, 126, 5), color: BRASS, round: 5, gloss: 1, shade: BRASS_SH },
    { f: circle(9, 126, 2.4), color: 'c0202c', round: 2.4, gloss: 1, clip: true, shade: '3a0006' },
  ], { ink: 1, strokes: [
    ...[103, 107, 111, 115, 119].map((y) => ({ pts: [6, y, 12, y + 2], width: 0.6, color: '120608', opacity: 0.8 })),
    { pts: [11.6, 16, 11.2, 94], width: 0.5, color: 'ffffff', opacity: 0.6 },
  ] }));
  // The sword trail: a bright crescent that fades toward its tail.
  const crescent = (x: number, y: number) => Math.min(ellipse(55, 20, 54, 19)(x, y), -ellipse(62, 15, 47, 13)(x, y));
  m.set('slash', paintLayers(110, 40, [
    { f: crescent, color: 'ffb060', flat: true, opacity: 0.7 },
    { f: (x, y) => Math.min(crescent(x, y) - 1.2, x - 30), color: 'fff2d0', flat: true },
    { f: (x, y) => Math.min(crescent(x, y) - 2, x - 70), color: 'ffffff', flat: true },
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
      { name: 'head', parent: 'neck', x: 12, rotation: -8, length: 46, scaleX: 1.22, scaleY: 1.22 },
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
      { name: 'slash', parent: 'root', x: 176, y: 166, scaleX: 1.4, scaleY: 1.4 },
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
    const k = p.scale ?? 1;
    const name = addImageSlot(doc, sk, bn, img, p.w / k, p.h / k, world ?? at(bn, along, side));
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
  put('head', 'eye', 'eye', 'along', 0.6, -14.5);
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

  // attack: a crouch and wind-up over the shoulder, an explosive lunge that cuts through, follow-through and recovery.
  {
    const a = A('attack');
    move(a, 'hip', [[0, -6, -14, into], [0.18, -24, -20, snap], [0.3, 42, -28, out], [0.42, 46, -30, ease], [0.72, 30, -24, ease], [1, -6, -14]]);
    rot(a, 'torso', [[0, -10, into], [0.18, 16, snap], [0.3, -30, out], [0.42, -36, ease], [0.72, -26, ease], [1, -10]]);
    rot(a, 'chest', [[0, 4, into], [0.18, 10, snap], [0.3, -12, out], [0.42, -14, ease], [1, 4]]);
    rot(a, 'head', [[0, 6, into], [0.18, -6, snap], [0.3, 14, out], [1, 6]]);
    rot(a, 'front-upper-arm', [[0, 64, into], [0.18, 196, snap], [0.3, 98, out], [0.42, 76, ease], [0.72, 80, ease], [1, 64]]);
    rot(a, 'front-forearm', [[0, 36, into], [0.18, 4, snap], [0.3, -16, out], [0.42, -36, ease], [1, 36]]);
    rot(a, 'sword', [[0, -24, into], [0.18, -110, snap], [0.3, -80, out], [0.42, -90, ease], [0.72, -90, ease], [1, -24]]);
    rot(a, 'back-upper-arm', [[0, -44, into], [0.18, 30, snap], [0.3, -86, out], [0.42, -96, ease], [1, -44]]);
    rot(a, 'back-forearm', [[0, 0, into], [0.18, -20, snap], [0.3, 10, out], [1, 0]]);
    move(a, 'front-foot-target', [[0, 34, 0], [0.16, 30, 0, out], [0.22, 48, 10, out], [0.3, 70, 0], [0.75, 70, 0, ease], [1, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0], [0.3, -26, 0, ease], [1, -34, 0]]);
    swap(a, 'brow', [[0, 'brow-angry']]);
    swap(a, 'mouth', [[0.16, 'mouth-grit'], [0.6, 'mouth']]);
    a.slots!.slash = {
      attachment: [{ time: 0.24, name: 'slash' }, { time: 0.44, name: null }],
      rgba: [{ time: 0.24, color: 'ffffffff', curve: [0.6, 1, 0.8, 1, 0.6, 1, 0.8, 1, 0.6, 1, 0.8, 1, 0.6, 1, 0.8, 0] }, { time: 0.44, color: 'ffffff00' }],
    };
    size(a, 'slash', [[0.24, 0.5, 0.7, out], [0.44, 1.5, 1.1]]);
    rot(a, 'slash', [[0.24, 30, out], [0.44, -16]]);
    a.events = [{ time: 0.3, name: 'hit' }];
  }

  // hit: knocked back by a blow, eyes shut for a moment, then back to guard.
  {
    const a = A('hit');
    move(a, 'hip', [[0, -6, -14, out], [0.07, -30, -10, ease], [0.55, -6, -14]]);
    rot(a, 'torso', [[0, -10, out], [0.07, 22, ease], [0.55, -10]]);
    rot(a, 'chest', [[0, 4, out], [0.07, 12, ease], [0.55, 4]]);
    rot(a, 'head', [[0, 6, out], [0.07, 30, ease], [0.55, 6]]);
    rot(a, 'front-upper-arm', [[0, 64, out], [0.07, 96, ease], [0.55, 64]]);
    rot(a, 'front-forearm', [[0, 36, out], [0.07, 70, ease], [0.55, 36]]);
    rot(a, 'sword', [[0, -24, out], [0.07, 10, ease], [0.55, -24]]);
    rot(a, 'back-upper-arm', [[0, -44, out], [0.07, 20, ease], [0.55, -44]]);
    rot(a, 'back-forearm', [[0, 0, out], [0.07, 30, ease], [0.55, 0]]);
    move(a, 'front-foot-target', [[0, 34, 0], [0.1, 26, 0], [0.55, 34, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0], [0.1, -46, 0], [0.55, -34, 0]]);
    swap(a, 'eye', [[0, 'eye-closed'], [0.24, 'eye']]);
    swap(a, 'brow', [[0, 'brow-worried'], [0.4, 'brow-angry']]);
    swap(a, 'mouth', [[0, 'mouth-grit']]);
  }

  // death: thrown back, the knees give, she drops to the ground and falls back.
  {
    const a = A('death');
    move(a, 'hip', [[0, -6, -14, out], [0.1, -34, -10, ease], [0.5, -30, -60, into], [0.95, -50, -122, out], [1.6, -54, -126]]);
    rot(a, 'torso', [[0, -10, out], [0.1, 30, ease], [0.5, 8, into], [0.95, 64, out], [1.15, 90, PRESETS['빠르게 튕김']], [1.6, 86]]);
    rot(a, 'chest', [[0, 4, out], [0.1, 14, ease], [1.6, 10]]);
    rot(a, 'head', [[0, 6, out], [0.1, 34, ease], [0.6, -10, ease], [1.15, 30, ease], [1.6, 24]]);
    rot(a, 'front-upper-arm', [[0, 64, out], [0.1, 110, ease], [0.6, 20, ease], [1.15, 150, ease], [1.6, 140]]);
    rot(a, 'front-forearm', [[0, 36, out], [0.1, 60, ease], [1.6, 20]]);
    rot(a, 'sword', [[0, -24, out], [0.5, 40, ease], [1.6, 80]]);
    rot(a, 'back-upper-arm', [[0, -44, out], [0.1, 30, ease], [1.15, 150, ease], [1.6, 140]]);
    rot(a, 'back-forearm', [[0, 0, out], [1.6, 40]]);
    move(a, 'front-foot-target', [[0, 34, 0], [0.5, 30, 0, ease], [0.95, 70, 0, ease], [1.6, 74, 0]]);
    move(a, 'back-foot-target', [[0, -34, 0], [0.5, -20, 0, ease], [0.95, 40, 0, ease], [1.6, 44, 0]]);
    swap(a, 'eye', [[0, 'eye-closed']]);
    swap(a, 'brow', [[0, 'brow-worried']]);
    swap(a, 'mouth', [[0, 'mouth-grit'], [0.9, 'mouth']]);
  }

  // defend: the blade raised flat to parry, weight thrown back.
  {
    const a = A('defend'), d = 0.8;
    move(a, 'hip', [[0, -6, -14, out], [0.15, -16, -18, ease], [d, -12, -16]]);
    rot(a, 'torso', [[0, -10, out], [0.15, 8, ease], [d, 6]]);
    rot(a, 'head', [[0, 6, out], [0.15, 12, ease], [d, 10]]);
    rot(a, 'front-upper-arm', [[0, 64, out], [0.15, 50, ease], [d, 52]]);
    rot(a, 'front-forearm', [[0, 36, out], [0.15, 54, ease], [d, 52]]);
    rot(a, 'sword', [[0, -24, out], [0.15, -55, ease], [d, -52]]);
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
