import { describe, expect, it } from 'vitest';
import { newDoc, type MeshAttachment, type RegionAttachment, type SpineDoc } from '../src/model/doc';
import { addHumanRig, findHuman, makeMotion } from '../src/model/humanoid';
import { mirrorSkeleton } from '../src/model/mirror';
import { fitHumanToArt, josa, partKind } from '../src/model/fitrig';
import { applyAnimation, meshWorld, Skeleton } from '../src/pose/skeleton';

type P = [number, number];
const PIECES: [string, string][] = [
  ['back-upper-arm', 'arm_upper_back'], ['back-forearm', 'arm_lower_back'], ['back-hand', 'hand_back'],
  ['back-thigh', '뒤 허벅지'], ['back-shin', '뒤 정강이'], ['back-foot', '뒤 발'],
  ['hip', 'pelvis'], ['torso', 'body'], ['chest', 'chest'], ['neck', 'neck'], ['head', 'head'],
  ['front-thigh', 'thigh_front'], ['front-shin', 'shin_front'], ['front-foot', 'foot_front'],
  ['front-upper-arm', 'upperarm_front'], ['front-forearm', 'forearm_front'], ['front-hand', 'hand_front'],
];
const world = (doc: SpineDoc, bone: string) => { const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld(); return sk.findBone(bone); };

/** A cut-out picture of the template: one capsule per bone, all on the root, mirrored and moved as asked. */
function cutOut(height: number, mirror: boolean, shift: P) {
  const rig = newDoc(); addHumanRig(rig, { height });
  const sk = new Skeleton(rig); sk.setToSetup(); sk.updateWorld();
  const joints = new Map<string, P>();
  const art = newDoc(); const skin = (art.skins = [{ name: 'default', attachments: {} as Record<string, Record<string, RegionAttachment>> }])[0];
  const X = (p: P): P => [(mirror ? -p[0] : p[0]) + shift[0], p[1] + shift[1]];
  for (const [b, slot] of PIECES) {
    const bone = sk.findBone(b), len = Math.max(bone.data.length ?? 0, 10);
    const a = X([bone.worldX, bone.worldY]), t = X(bone.localToWorld(len, 0));
    joints.set(b, a); joints.set(b + ':tip', t);
    const thick = b === 'head' ? len * 0.8 : b === 'torso' || b === 'chest' || b === 'hip' ? len * 0.9 : len * 0.3;
    (art.slots ??= []).push({ name: slot, bone: 'root', attachment: slot });
    skin.attachments![slot] = { [slot]: { x: (a[0] + t[0]) / 2, y: (a[1] + t[1]) / 2, rotation: Math.atan2(t[1] - a[1], t[0] - a[0]) * 180 / Math.PI, width: len * 1.1, height: thick } };
  }
  return { art, joints };
}
const corners = (doc: SpineDoc) => {
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  return doc.slots!.map((s) => {
    const a = doc.skins![0].attachments![s.name][s.attachment!] as RegionAttachment, b = sk.findBone(s.bone);
    const c = Math.cos((a.rotation ?? 0) * Math.PI / 180), n = Math.sin((a.rotation ?? 0) * Math.PI / 180), sx = a.scaleX ?? 1, sy = a.scaleY ?? 1;
    return ([[-1, -1], [1, -1], [1, 1]] as P[]).map(([u, v]) => { const lx = u * a.width / 2 * sx, ly = v * a.height / 2 * sy; return b.localToWorld((a.x ?? 0) + lx * c - ly * n, (a.y ?? 0) + lx * n + ly * c); });
  });
};

describe('fitting the human rig to a cut-out picture', () => {
  it('names parts in English and Korean', () => {
    expect(partKind('L_forearm')).toBe('forearm');
    expect(partKind('arm_upper_back')).toBe('upperArm');
    expect(partKind('손목')).toBe('hand');
    expect(partKind('뒤 허벅지')).toBe('thigh');
    expect(partKind('머리카락')).toBe('hair');
    expect(partKind('armor_chest')).toBe('chest');
    expect(partKind('shadow')).toBeNull();
    // Gear is not a body part, whatever else its name holds.
    expect(partKind('axe_head')).toBeNull();
    expect(partKind('sword_handle')).toBeNull();
    expect(partKind('kneecap_front')).toBeNull();
    expect(partKind('손잡이')).toBeNull();
    expect(josa('허벅지', '은', '는')).toBe('는');
    expect(josa('발', '은', '는')).toBe('은');
  });
  it('worn and held gear follows the bone it is worn on, not the nearest one', () => {
    const { art, joints } = cutOut(400, false, [0, 0]);
    const skin = art.skins![0].attachments!;
    const add = (name: string, at: P, w = 30, h = 30) => { art.slots!.push({ name, bone: 'root', attachment: name }); skin[name] = { [name]: { x: at[0], y: at[1], width: w, height: h } }; };
    const hb = joints.get('back-hand:tip')!, hf = joints.get('front-hand:tip')!, ft = joints.get('back-foot')!;
    add('axe_head', [hb[0] + 4, ft[1] + 20]);        // hangs lowest, by the feet
    add('cape', [hf[0], hf[1] - 10], 60, 140);       // hangs by the front hand
    add('backpack', [joints.get('chest')![0] - 40, joints.get('chest:tip')![1]]);
    add('spaulder_front', joints.get('front-upper-arm')!);
    add('kneecap_back', joints.get('back-shin')!);
    add('trinket', joints.get('head:tip')!, 10, 10);
    const res = fitHumanToArt(art);
    expect(res.ok).toBe(true);
    const boneOf = (n: string) => art.slots!.find((s) => s.name === n)!.bone;
    expect(boneOf('axe_head')).toMatch(/-hand$/);
    // Cloth swings on its own bone under the chest, driven by physics.
    expect(boneOf('cape')).toBe('cape-cloth');
    expect(art.bones.find((b) => b.name === 'cape-cloth')!.parent).toBe('chest');
    expect(art.physics!.some((p) => p.bone === 'cape-cloth')).toBe(true);
    expect(boneOf('backpack')).toBe('chest');
    // A shoulder plate rides the chest and turns only partly with the arm.
    const pad = boneOf('spaulder_front');
    expect(pad).toMatch(/-upper-arm-pad$/);
    expect(art.bones.find((b) => b.name === pad)!.parent).toBe('chest');
    const tc = (art.transform as { bones: string[]; target: string; mixRotate: number }[]).find((c) => c.bones.includes(pad))!;
    expect(tc.target).toMatch(/-upper-arm$/);
    expect(tc.mixRotate).toBeLessThan(1);
    expect(boneOf('kneecap_back')).toMatch(/-shin$/);
    expect(boneOf('trinket')).not.toMatch(/^hair/);
    expect(res.notes.join(' ')).toContain('trinket는');
    expect(art.bones.some((b) => b.name.startsWith('hair'))).toBe(false);
    // Pictures did not move on screen.
    const sk = new Skeleton(art); sk.setToSetup(); sk.updateWorld();
    // The cape is now a mesh weighted along a chain of three cloth bones, still covering the same box on screen.
    const capeAtt = art.skins![0].attachments!.cape.cape as MeshAttachment;
    expect(capeAtt.type).toBe('mesh');
    expect(art.bones.filter((b) => b.name.startsWith('cape-cloth')).map((b) => b.name)).toEqual(['cape-cloth', 'cape-cloth2', 'cape-cloth3']);
    expect(art.physics!.filter((p) => p.bone.startsWith('cape-cloth')).length).toBe(3);
    const cw = meshWorld(sk, sk.slotByName.get('cape')!, capeAtt, null);
    const xs = [...cw].filter((_, i) => i % 2 === 0), ys = [...cw].filter((_, i) => i % 2 === 1);
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - hf[0])).toBeLessThan(0.05);
    expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - (hf[1] - 10))).toBeLessThan(0.05);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 1);
    // Bending the lowest link moves only the bottom of the cape.
    sk.findBone('cape-cloth3').data.rotation = (sk.findBone('cape-cloth3').data.rotation ?? 0) + 40;
    sk.setToSetup(); sk.updateWorld();
    const bent = meshWorld(sk, sk.slotByName.get('cape')!, capeAtt, null);
    const moved = (i: number) => Math.hypot(bent[i * 2] - cw[i * 2], bent[i * 2 + 1] - cw[i * 2 + 1]);
    const topI = ys.indexOf(Math.max(...ys)), lowI = ys.indexOf(Math.min(...ys));
    expect(moved(topI)).toBeLessThan(1);
    expect(moved(lowI)).toBeGreaterThan(10);
    sk.findBone('cape-cloth3').data.rotation = (sk.findBone('cape-cloth3').data.rotation ?? 0) - 40;
    expect(res.notes.join(' ')).toContain('천처럼');
    // The arm with the axe leads the attack, and an axe chops from overhead.
    const r = makeMotion(art, 'attack');
    expect(r.notes.join(' ')).toContain('내려찍');
    const keys = art.animations!.attack.bones![findHuman(art).arms.find((l) => l.end === boneOf('axe_head'))!.upper].rotate!;
    expect(Math.max(...keys.map((k) => Math.abs(Number(k.value ?? 0))))).toBeGreaterThan(120);
  });
  it('faces away from a pack worn on the back, even when the feet are drawn pointing the other way', () => {
    // A right-facing figure whose feet point left (a three-quarter view) with a pack behind the chest.
    const make = () => {
      const { art } = cutOut(400, false, [0, 0]);
      const sk0 = new Skeleton(art); sk0.setToSetup(); sk0.updateWorld();
      for (const n of ['foot_front', '뒤 발']) { const a = art.skins![0].attachments![n][n] as RegionAttachment; a.rotation = 180 - (a.rotation ?? 0); a.x = (a.x ?? 0) - 30; }
      const chest = art.skins![0].attachments!['chest']['chest'] as RegionAttachment;
      art.slots!.unshift({ name: 'backpack', bone: 'root', attachment: 'backpack' });
      art.skins![0].attachments!['backpack'] = { backpack: { x: (chest.x ?? 0) - 60, y: chest.y ?? 0, width: 50, height: 90 } };
      return art;
    };
    const a = make();
    const res = fitHumanToArt(a);
    expect(res.ok).toBe(true);
    expect(res.notes.join(' ')).toContain('backpack');
    expect(findHuman(a).facing).toBe(1);
    const b = make();
    fitHumanToArt(b, { facing: -1 });
    expect(findHuman(b).facing).toBe(-1);
  });
  it('feet drawn pointing down say nothing about facing: the level pelvis decides', () => {
    const doc = newDoc(); addHumanRig(doc, { height: 400 });
    for (const b of doc.bones) if (/-foot$/.test(b.name)) b.rotation = -90 - 2; // toes straight down, a hair back
    expect(findHuman(doc).facing).toBe(1);
    mirrorSkeleton(doc);
    expect(findHuman(doc).facing).toBe(-1);
  });
  for (const [label, height, mirror, shift] of [['right-facing', 360, false, [0, 0]], ['left-facing, larger, moved', 520, true, [240, 35]]] as const) {
    it(`${label}: joints land on the drawn joints, pictures stay put, and the motions run`, () => {
      const { art, joints } = cutOut(height, mirror, shift as unknown as P);
      const before = corners(art);
      const res = fitHumanToArt(art);
      expect(res.ok).toBe(true);
      expect(res.guessed).toEqual([]);
      expect(res.bound.length).toBe(PIECES.length);
      // Nothing moved on screen.
      const after = corners(art);
      for (let i = 0; i < before.length; i++) for (let j = 0; j < 3; j++) expect(Math.hypot(before[i][j][0] - after[i][j][0], before[i][j][1] - after[i][j][1])).toBeLessThan(1e-2);
      // Joints within 3% of the height.
      const tol = height * 0.03;
      for (const b of ['front-thigh', 'front-shin', 'front-foot', 'back-shin', 'front-upper-arm', 'front-forearm', 'front-hand', 'back-forearm', 'head']) {
        const w = world(art, b), want = joints.get(b)!;
        expect(Math.hypot(w.worldX - want[0], w.worldY - want[1]), b).toBeLessThan(tol);
      }
      const R = findHuman(art);
      expect(R.facing).toBe(mirror ? -1 : 1);
      expect(R.legs.every((l) => l.target)).toBe(true);
      // The fitted IK legs hold the drawn pose: solving the legs in setup leaves the ankles where they were drawn.
      for (const side of ['front', 'back']) {
        const sk = new Skeleton(art); sk.setToSetup(); sk.updateWorld();
        const ankle = sk.findBone(`${side}-foot`), want = joints.get(`${side}-foot`)!;
        expect(Math.hypot(ankle.worldX - want[0], ankle.worldY - want[1])).toBeLessThan(tol);
      }
      const walk = makeMotion(art, 'walk');
      expect(walk.notes).toEqual([]);
      // While planted, the front foot stays on the ground it was drawn on.
      const sk = new Skeleton(art);
      let lowest = Infinity, highest = -Infinity;
      for (let i = 0; i <= 10; i++) { sk.setToSetup(); applyAnimation(sk, art.animations!.walk, 1.05 * 0.6 * i / 10 * 0.9); sk.updateWorld(); const y = sk.findBone('front-foot').worldY; lowest = Math.min(lowest, y); highest = Math.max(highest, y); }
      expect(highest - lowest).toBeLessThan(height * 0.01);
      expect(Math.abs(lowest - joints.get('front-foot')![1])).toBeLessThan(tol);
    });
  }
  it('refuses a picture without a head, body or legs, changing nothing', () => {
    const doc = newDoc(); doc.slots = [{ name: 'sword', bone: 'root', attachment: 'sword' }]; doc.skins = [{ name: 'default', attachments: { sword: { sword: { width: 10, height: 100 } } } }];
    const n = doc.bones.length;
    const res = fitHumanToArt(doc);
    expect(res.ok).toBe(false);
    expect(doc.bones.length).toBe(n);
    expect(res.notes[0]).toContain('머리');
  });
});

describe('fitting pictures that are already weighted meshes', () => {
  it('finds a weighted mesh part where its bones put it and moves it onto the new bone without it moving on screen', async () => {
    const { gridMesh, autoWeights } = await import('../src/model/mesh');
    const { art } = cutOut(400, false, [0, 0]);
    // The front forearm is a mesh weighted to the root bone and to an extra bone.
    art.bones.push({ name: 'old', parent: 'root', x: 30, y: 200, rotation: -90, length: 80 });
    const r = art.skins![0].attachments!.forearm_front.forearm_front as RegionAttachment;
    const m = gridMesh(r, 2, 2);
    let sk = new Skeleton(art); sk.setToSetup(); sk.updateWorld();
    const like = (n: string) => { const o = sk.findBone(n); return { index: o.index, a: o.a, b: o.b, c: o.c, d: o.d, worldX: o.worldX, worldY: o.worldY, length: o.data.length ?? 0 }; };
    const root = sk.findBone('root');
    m.vertices = autoWeights(m, (i) => root.localToWorld(m.vertices[i * 2], m.vertices[i * 2 + 1]) as [number, number], [like('root'), like('old')], 2);
    art.skins![0].attachments!.forearm_front.forearm_front = m as any;
    sk = new Skeleton(art); sk.setToSetup(); sk.updateWorld();
    const before = [...meshWorld(sk, sk.slotByName.get('forearm_front')!, m, null)];
    const res = fitHumanToArt(art);
    expect(res.ok).toBe(true);
    const slot = art.slots!.find((s) => s.name === 'forearm_front')!;
    expect(slot.bone).toMatch(/front-forearm$/);
    const after = new Skeleton(art); after.setToSetup(); after.updateWorld();
    const now = meshWorld(after, after.slotByName.get('forearm_front')!, m, null);
    for (let i = 0; i < before.length; i++) expect(Math.abs(now[i] - before[i])).toBeLessThan(0.02);
    // Now it follows its new bone.
    expect(m.vertices.length).toBe(m.uvs.length);
    expect(res.notes.join(' ')).toContain('자동 가중치를 다시');
  });
});
