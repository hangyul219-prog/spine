import { describe, expect, it } from 'vitest';
import { newDoc, type MeshAttachment, type RegionAttachment, type SpineDoc } from '../src/model/doc';
import { addHumanRig } from '../src/model/humanoid';
import { fitHumanToArt } from '../src/model/fitrig';
import { meshWorld, Skeleton } from '../src/pose/skeleton';

type P = [number, number];
const PIECES: [string, string][] = [
  ['back-upper-arm', 'arm_upper_back'], ['back-forearm', 'arm_lower_back'], ['back-hand', 'hand_back'],
  ['back-thigh', 'back thigh'], ['back-shin', 'back shin'], ['back-foot', 'back foot'],
  ['hip', 'skirt'], ['torso', 'body'], ['chest', 'chest'], ['neck', 'neck'], ['head', 'head'],
  ['front-thigh', 'thigh_front'], ['front-shin', 'shin_front'], ['front-foot', 'foot_front'],
];
/** The template drawn as capsules on the root, with the front arm as one whole piece. */
function art() {
  const rig = newDoc(); addHumanRig(rig, { height: 400 });
  const sk = new Skeleton(rig); sk.setToSetup(); sk.updateWorld();
  const doc = newDoc(); const skin = (doc.skins = [{ name: 'default', attachments: {} as Record<string, Record<string, any>> }])[0];
  const J = new Map<string, P>();
  const put = (slot: string, a: P, t: P, thick: number) => {
    (doc.slots ??= []).push({ name: slot, bone: 'root', attachment: slot });
    skin.attachments![slot] = { [slot]: { x: (a[0] + t[0]) / 2, y: (a[1] + t[1]) / 2, rotation: Math.atan2(t[1] - a[1], t[0] - a[0]) * 180 / Math.PI, width: Math.hypot(t[0] - a[0], t[1] - a[1]) * 1.1, height: thick } };
  };
  for (const [b, slot] of PIECES) {
    const bone = sk.findBone(b), len = Math.max(bone.data.length ?? 0, 10);
    const a: P = [bone.worldX, bone.worldY], t = bone.localToWorld(len, 0) as P;
    J.set(b, a); J.set(b + ':tip', t);
    put(slot, a, t, b === 'head' ? len * 0.8 : /torso|chest|hip/.test(b) ? len * 0.9 : len * 0.3);
  }
  const up = sk.findBone('front-upper-arm'), hand = sk.findBone('front-hand');
  J.set('front-shoulder', [up.worldX, up.worldY]); J.set('front-tip', hand.localToWorld(hand.data.length ?? 10, 0) as P);
  put('front-arm', J.get('front-shoulder')!, J.get('front-tip')!, 20);
  const head = J.get('head:tip')!, hip = J.get('hip')!;
  put('ponytail', [head[0] - 20, head[1] - 10], [head[0] - 60, head[1] - 120], 24);
  put('tail', [hip[0] - 10, hip[1]], [hip[0] - 90, hip[1] - 60], 30);
  put('front-ear', [head[0] + 5, head[1] - 5], [head[0] + 15, head[1] + 30], 12);
  return { doc, J };
}
const boxOf = (doc: SpineDoc, slot: string) => {
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  const s = sk.slotByName.get(slot)!, a = doc.skins![0].attachments![slot][slot] as MeshAttachment;
  const w = meshWorld(sk, s, a, null), xs = [...w].filter((_, i) => i % 2 === 0), ys = [...w].filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const regionBox = (a: RegionAttachment) => {
  const c = Math.cos((a.rotation ?? 0) * Math.PI / 180), s = Math.sin((a.rotation ?? 0) * Math.PI / 180);
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [(a.x ?? 0) + u * a.width / 2 * c - v * a.height / 2 * s, (a.y ?? 0) + u * a.width / 2 * s + v * a.height / 2 * c]);
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
};

describe('fitting strands, ears, whole arms and skirts', () => {
  it('gives each ponytail and tail its own swinging chain from the fastened end, and bends a whole arm and a skirt', () => {
    const { doc } = art();
    const before = Object.fromEntries(['ponytail', 'tail', 'front-arm', 'skirt'].map((n) => [n, regionBox(doc.skins![0].attachments![n][n] as RegionAttachment)]));
    const res = fitHumanToArt(doc, { facing: 1 });
    expect(res.ok).toBe(true);
    const bone = (n: string) => doc.bones.find((b) => b.name === n)!;
    // Ponytail: three links hanging from the head, starting at the end nearer the head.
    expect(['ponytail', 'ponytail2', 'ponytail3'].map((n) => bone(n).parent)).toEqual(['head', 'ponytail', 'ponytail2']);
    expect(doc.slots!.find((s) => s.name === 'ponytail')!.bone).toBe('ponytail');
    const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
    const head = sk.findBone('head'), p0 = sk.findBone('ponytail');
    expect(p0.worldY).toBeGreaterThan(sk.findBone('ponytail3').worldY);
    expect(Math.hypot(p0.worldX - head.worldX, p0.worldY - head.worldY)).toBeLessThan(Math.hypot(sk.findBone('ponytail3').worldX - head.worldX, sk.findBone('ponytail3').worldY - head.worldY));
    // Tail: four links on the hip, each with physics; no shared hair chain since the only hair is a strand.
    expect(bone('tail').parent).toBe('hip');
    expect(doc.bones.filter((b) => /^tail\d?$/.test(b.name)).length).toBe(4);
    expect(doc.physics!.filter((p) => /^(tail|ponytail)/.test(p.bone)).length).toBe(7);
    expect(doc.bones.some((b) => /^hair\d/.test(b.name))).toBe(false);
    // The ear bobs on a short bone of its own under the head.
    expect(bone('front-ear').parent).toBe('head');
    expect(doc.physics!.some((p) => p.bone === 'front-ear')).toBe(true);
    // A whole arm is a mesh over the arm's three bones; the skirt is a mesh over hip and both legs.
    const arm = doc.skins![0].attachments!['front-arm']['front-arm'] as MeshAttachment;
    expect(arm.type).toBe('mesh');
    expect(new Set(meshBones(arm, doc))).toEqual(new Set(['front-upper-arm', 'front-forearm', 'front-hand']));
    const skirt = doc.skins![0].attachments!.skirt.skirt as MeshAttachment;
    expect(meshBones(skirt, doc)).toEqual(expect.arrayContaining(['hip', 'front-thigh', 'back-thigh']));
    // Nothing moved on screen.
    for (const n of Object.keys(before)) boxOf(doc, n).forEach((v, i) => expect(v).toBeCloseTo(before[n][i], 0));
  });
  it('measures a picture by its pixels when they are given, and takes joints and a hanging sleeve placed by hand', () => {
    const { doc, J } = art();
    // The ponytail picture: a square whose drawn pixels run along its diagonal, from the top right (by the head) to the bottom left.
    const head = J.get('head:tip')!;
    doc.skins![0].attachments!.ponytail.ponytail = { x: head[0] - 60, y: head[1] - 60, width: 100, height: 100 };
    const W = 50, data = new Uint8Array(W * W * 4);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (Math.abs(x - (W - 1 - y)) < 4) data[(y * W + x) * 4 + 3] = 255;
    const elbow: P = [J.get('front-shoulder')![0] + 30, J.get('front-shoulder')![1] - 40];
    const res = fitHumanToArt(doc, {
      facing: 1, alpha: (n) => (n === 'ponytail' ? { w: W, h: W, data } : null),
      joints: { 'front-elbow': elbow, 'front-sleeve': [elbow[0], elbow[1] - 5], 'front-sleeve-end': [elbow[0] - 10, elbow[1] - 80] },
    });
    expect(res.ok).toBe(true);
    const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
    const p0 = sk.findBone('ponytail'), p3 = sk.findBone('ponytail3');
    // Down and to the left along the drawn diagonal, not down the square's side.
    const ang = Math.atan2(p3.worldY - p0.worldY, p3.worldX - p0.worldX) * 180 / Math.PI;
    expect(ang).toBeGreaterThan(-150); expect(ang).toBeLessThan(-120);
    const fe = sk.findBone('front-forearm');
    expect(fe.worldX).toBeCloseTo(elbow[0], 1); expect(fe.worldY).toBeCloseTo(elbow[1], 1);
    // The sleeve hangs from the forearm without turning with it, and swings.
    const sl = doc.bones.find((b) => b.name === 'front-sleeve')!;
    expect(sl.parent).toBe('front-forearm');
    expect(sl.inherit).toBe('noRotationOrReflection');
    expect(doc.physics!.some((p) => p.bone === 'front-sleeve')).toBe(true);
    const arm = doc.skins![0].attachments!['front-arm']['front-arm'] as MeshAttachment;
    expect(meshBones(arm, doc)).toContain('front-sleeve');
    // Turning the forearm does not turn the hanging sleeve.
    const before = sk.findBone('front-sleeve').worldRotationX;
    doc.bones.find((b) => b.name === 'front-forearm')!.rotation = (doc.bones.find((b) => b.name === 'front-forearm')!.rotation ?? 0) + 60;
    const sk2 = new Skeleton(doc); sk2.setToSetup(); sk2.updateWorld();
    expect(sk2.findBone('front-sleeve').worldRotationX).toBeCloseTo(before, 3);
  });
});

/** Bone names a weighted mesh uses. */
function meshBones(m: MeshAttachment, doc: SpineDoc): string[] {
  const v = m.vertices, out = new Set<string>();
  for (let i = 0; i < v.length;) { const n = v[i++]; for (let j = 0; j < n; j++, i += 4) out.add(doc.bones[v[i]].name); }
  return [...out];
}
