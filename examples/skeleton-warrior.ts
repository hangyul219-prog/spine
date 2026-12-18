// A risen skeleton warrior that wears the shieldmaiden's rig: the same bones, slots and animations, with its own
// pictures painted on the same canvases. Swapping the picture set is all it takes, which is how one rig can serve
// a whole family of enemies. Slots it has no picture for (hair, bust, scarf, brows, mouth) are simply left empty.

import { blob, circle, ellipse, limb, paintLayers, poly, rect, soft, spline, union, type Layer, type Picture, type Stroke } from './paint';

const BONE = 'ddd2b8', BONE_SH = '4a3a40', RUST = '7a4a2e', RUST_SH = '2a1410', IRON = '6a6a72', IRON_SH = '1e1e28', RAG = '3e3a2e', RAG_SH = '141210';
const cracks = (paths: number[][]): Stroke[] => paths.map((p) => ({ pts: p, width: 0.5, color: '3a2a2a', opacity: 0.7 }));
const bone = (ax: number, ay: number, bx: number, by: number, r: number, knob: number): Layer => ({
  f: soft(3, limb(ax, ay, bx, by, r), circle(ax, ay, knob), circle(bx, by, knob)), color: BONE, round: knob, shade: BONE_SH, grain: 0.1,
});

export function skeletonPictures(): Map<string, Picture> {
  const m = new Map<string, Picture>();
  // Skull in profile, facing right: dome, brow ridge, a deep eye socket, nasal hole, upper teeth; the jaw hangs open.
  const skull = blob([22, 4, 36, 6, 44, 14, 46, 22, 45, 26, 48, 30, 45, 33, 46, 36, 40, 37, 32, 40, 24, 42, 14, 38, 6, 26, 9, 11], 10);
  const jaw = blob([26, 40, 40, 38, 46, 40, 46, 46, 40, 50, 30, 50, 24, 46]);
  m.set('head', paintLayers(52, 58, [
    { f: union(skull, jaw), color: BONE, round: 12, shade: BONE_SH, grain: 0.12 },
    { f: ellipse(36, 23, 6, 5.2), color: '120a0e', round: 3, clip: true, line: true },
    { f: poly([44, 28, 47, 31, 43, 32]), color: '120a0e', flat: true, clip: true },
    { f: rect(30, 37, 46, 41, 0.5), color: 'efe6cc', round: 1, clip: true, line: true },
    { f: rect(31, 45, 45, 48, 0.5), color: 'e4dabe', round: 1, clip: true, line: true },
    { f: rect(28, 40.6, 47, 45, 0), color: '120a0e', flat: true, clip: true },
  ], { strokes: [
    ...[33, 36, 39, 42, 45].map((x) => ({ pts: [x, 37, x, 41], width: 0.4, color: '5a4a40', opacity: 0.8 })),
    ...cracks([[20, 8, 24, 14, 22, 20], [12, 20, 16, 24], [30, 6, 31, 10]]),
  ] }));
  // A cold ember glowing deep in the socket.
  m.set('eye', paintLayers(12, 10, [
    { f: circle(7.5, 5, 3.4), color: '40ff9a', flat: true, opacity: 0.35 },
    { f: circle(7.5, 5, 1.8), color: 'b8ffd8', flat: true },
  ], { ink: 0 }));
  m.set('eye-closed', paintLayers(12, 10, [{ f: circle(7.5, 5, 1), color: '40ff9a', flat: true, opacity: 0.5 }], { ink: 0 }));
  m.set('neck', paintLayers(18, 26, [
    ...[4, 10, 16, 22].map((y): Layer => ({ f: rect(4, y - 2.4, 14, y + 2.4, 2), color: BONE, round: 2, shade: BONE_SH, grain: 0.1 })),
  ], { ink: 0.8 }));
  // Ribcage, top = shoulders, right = front, under the rusted remains of a mail shirt.
  const cage = blob([32, 2, 48, 8, 56, 22, 54, 42, 46, 58, 34, 64, 18, 62, 12, 46, 8, 24, 14, 8]);
  const ribs: Layer[] = [12, 22, 32, 42, 52].map((y) => ({ f: limb(12, y, 52, y + 6, 3, 2.4), color: BONE, round: 3, shade: BONE_SH, grain: 0.1, clip: true, line: true }));
  m.set('chest', paintLayers(64, 68, [
    { f: cage, color: '1a1014', flat: true },
    { f: limb(16, 4, 18, 62, 4.5, 4), color: BONE, round: 4, shade: BONE_SH, grain: 0.1, clip: true, line: true },
    ...ribs,
    { f: limb(52, 10, 46, 56, 3, 3), color: BONE, round: 3, shade: BONE_SH, clip: true, line: true },
    { f: blob([6, 2, 58, 2, 56, 18, 46, 14, 40, 24, 30, 16, 20, 26, 10, 18]), color: IRON, round: 5, gloss: 0.5, clip: true, line: true, shade: IRON_SH, grain: 0.3 },
  ]));
  m.set('torso', paintLayers(60, 66, [
    { f: union(limb(30, 0, 28, 34, 4, 4.5), blob([8, 34, 30, 30, 52, 36, 50, 54, 38, 60, 30, 50, 22, 60, 10, 54])), color: BONE, round: 6, shade: BONE_SH, grain: 0.1 },
    { f: ellipse(22, 46, 4, 5), color: '120a0e', round: 2, clip: true, line: true },
    { f: ellipse(40, 46, 4, 5), color: '120a0e', round: 2, clip: true, line: true },
  ], { strokes: [...[6, 12, 18, 24].map((y) => ({ pts: [25, y, 34, y], width: 0.6, color: '4a3a3a', opacity: 0.8 }))] }));
  m.set('belt', paintLayers(66, 16, [
    { f: poly([1, 4, 65, 3, 64, 12, 40, 14, 30, 11, 18, 14, 2, 12]), color: '3a2418', round: 4, shade: RAG_SH, grain: 0.2 },
    { f: rect(48, 2, 58, 14, 2), color: RUST, round: 3, gloss: 0.2, line: true, shade: RUST_SH, grain: 0.3 },
  ]));
  m.set('skirt', paintLayers(30, 56, [
    { f: poly([4, 1, 26, 1, 28, 30, 24, 52, 20, 40, 16, 55, 12, 42, 8, 50, 2, 30]), color: RAG, round: 6, shade: RAG_SH, grain: 0.25 },
  ], { strokes: [{ pts: spline([10, 4, 12, 24, 10, 44], 5), width: 0.5, color: RAG_SH, opacity: 0.7 }, { pts: spline([20, 4, 19, 26, 21, 46], 5), width: 0.5, color: RAG_SH, opacity: 0.7 }] }));
  m.set('thigh', paintLayers(32, 80, [bone(16, 8, 16, 68, 4, 7)], { strokes: cracks([[14, 30, 18, 36, 16, 42]]) }));
  // Shin bones inside a rusted iron greave.
  m.set('shin', paintLayers(30, 78, [
    bone(13, 6, 13, 70, 3, 5.5), bone(19, 10, 18, 66, 2, 3.5),
    { f: rect(5, 24, 25, 56, 5), color: RUST, round: 6, gloss: 0.3, shade: RUST_SH, grain: 0.35, line: true },
    { f: rect(5, 24, 25, 28), color: IRON, round: 2, gloss: 0.5, clip: true, line: true, shade: IRON_SH },
  ]));
  m.set('foot', paintLayers(46, 22, [
    bone(10, 10, 24, 14, 3.5, 6),
    ...[0, 1, 2].map((i): Layer => ({ ...bone(24, 13 + i, 42, 16 + i * 1.6, 1.4, 2), })),
  ]));
  m.set('upper-arm', paintLayers(22, 50, [bone(11, 6, 11, 44, 3.2, 5.5)]));
  m.set('forearm', paintLayers(22, 46, [
    bone(8, 6, 9, 40, 2, 3.6), bone(14, 6, 13, 40, 2, 3.6),
    { f: rect(2, 10, 20, 26, 4), color: RUST, round: 5, gloss: 0.3, shade: RUST_SH, grain: 0.35, line: true },
  ]));
  m.set('hand', paintLayers(18, 18, [
    { f: union(ellipse(8, 10, 5, 5), limb(10, 8, 16, 4, 1.5), limb(10, 11, 17, 9, 1.4), limb(9, 13, 15, 15, 1.3)), color: BONE, round: 3, shade: BONE_SH, grain: 0.1 },
  ]));
  m.set('pauldron', paintLayers(42, 38, [
    { f: blob([4, 26, 6, 10, 16, 3, 30, 3, 38, 10, 40, 24, 34, 32, 26, 28, 20, 33, 12, 28]), color: IRON, round: 11, gloss: 0.4, shade: IRON_SH, grain: 0.3 },
    { f: blob([14, 6, 30, 4, 36, 14, 26, 18, 16, 14]), color: RUST, flat: true, clip: true, opacity: 0.55 },
  ], { strokes: cracks([[22, 4, 24, 12, 21, 18]]) }));
  // A notched, rusty blade.
  m.set('sword', paintLayers(18, 134, [
    { f: poly([9, 3, 13, 16, 12, 40, 10.5, 44, 12.5, 48, 12, 96, 5.5, 96, 6, 60, 4.5, 56, 5.5, 52, 5, 16]), color: '8c8a86', round: 2.5, gloss: 0.5, shade: '2a2a30', grain: 0.25 },
    { f: blob([20, 0, 30, 0, 24, 50, 10, 44]), color: RUST, flat: true, clip: true, opacity: 0.6 },
    { f: rect(1, 95, 17, 100, 1.5), color: IRON, round: 2, gloss: 0.4, shade: IRON_SH },
    { f: rect(6, 100, 12, 122, 2), color: '2a1c14', round: 3, shade: '0c0604', grain: 0.2 },
    { f: circle(9, 125, 4), color: IRON, round: 4, gloss: 0.4, shade: IRON_SH },
  ], { ink: 1 }));
  const crescent = (x: number, y: number) => Math.min(ellipse(55, 20, 54, 19)(x, y), -ellipse(62, 15, 47, 13)(x, y));
  m.set('slash', paintLayers(110, 40, [
    { f: crescent, color: '30e080', flat: true, opacity: 0.6 },
    { f: (x, y) => Math.min(crescent(x, y) - 1.4, x - 40), color: 'c8ffe0', flat: true },
  ], { ink: 0 }));
  return m;
}
