import { describe, expect, it } from 'vitest';
import { importJson, exportJson } from '../src/io/versions';
import { readSkel, writeSkel } from '../src/io/binary';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';

// A small rig whose transform constraint uses Spine 4.3 property mappings: one property driving others,
// with offsets, scale and clamp. 4.2 has no such thing, so the editor keeps the mapping and poses it as 4.3 does.
const rig = (c: any, extra: any = {}) => ({
  skeleton: { spine: '4.3.13' },
  bones: [
    { name: 'root' }, { name: 'base', parent: 'root', rotation: 20, x: 5, scaleX: 1.1 },
    { name: 'dial', parent: 'base', x: 40, y: 12, rotation: 33, scaleX: 1.3, shearY: 6 },
    { name: 'arm', parent: 'base', length: 50, rotation: 10, scaleX: 1.2, y: -20 },
    { name: 'hand', parent: 'arm', x: 50, rotation: -15 },
    { name: 'leg', parent: 'root', x: -30, rotation: -80, scaleY: 0.9 },
  ],
  constraints: [{ type: 'transform', name: 'map', bones: ['arm', 'leg'], source: 'dial', ...c }],
  animations: {
    turn: {
      bones: { dial: { rotate: [{ value: 0 }, { time: 1, value: 150 }], translate: [{ x: 0 }, { time: 1, x: 30, y: -12 }], scale: [{ x: 1 }, { time: 1, x: 1.6, y: 0.7 }] } },
      transform: { map: [{ mixRotate: 1, mixX: 1 }, { time: 1, mixRotate: 0.4, mixX: 0.7, mixY: 0.2, mixScaleX: 0.5, mixScaleY: 1, mixShearY: 0.3 }] },
    },
    ...extra,
  },
});

const cases: [string, any][] = [
  ['rotate drives x', { properties: { rotate: { to: { x: { scale: 0.5, offset: 4 } } } }, mixX: 1 }],
  ['x drives rotate and scaleY', { properties: { x: { offset: 10, to: { rotate: { scale: 2 }, scaleY: { scale: 0.01, offset: 1 } } } }, mixRotate: 0.8, mixScaleY: 1 }],
  ['clamped rotate to y', { clamp: true, properties: { rotate: { to: { y: { offset: -5, max: 25, scale: 0.4 } } } }, mixY: 1 }],
  ['local source, world target', { localSource: true, properties: { rotate: { to: { rotate: {} } }, scaleX: { to: { scaleY: { scale: 1.5 } } } }, mixRotate: 0.6, mixScaleY: 1 }],
  ['local both, scale', { localSource: true, localTarget: true, properties: { scaleX: { to: { scaleX: {}, x: { scale: 20 } } }, shearY: { to: { rotate: {} } } }, mixScaleX: 0.7, mixX: 1, mixRotate: 1 }],
  ['additive world', { additive: true, properties: { y: { to: { rotate: { scale: 0.3 } } }, shearY: { to: { shearY: {} } } }, mixRotate: 1, mixShearY: 0.5 }],
  ['additive local', { additive: true, localSource: true, localTarget: true, properties: { rotate: { to: { y: { scale: 0.2 }, scaleX: { scale: 0.002, offset: 1 } } } }, mixY: 1, mixScaleX: 1 }],
  ['world target with offsets', { rotation: 15, x: 8, y: -3, properties: { x: { to: { y: {} } }, y: { to: { x: { scale: -1 } } }, rotate: { to: { shearY: { scale: 0.1 } } } }, mixX: 1, mixY: 0.9, mixShearY: 1 }],
];

const posed = (doc: any, anim?: string, t = 0) => {
  const sk = new Skeleton(doc);
  sk.setToSetup();
  if (anim) applyAnimation(sk, doc.animations[anim], t);
  sk.updateWorld();
  return sk;
};

describe('4.3 transform property mappings', () => {
  it('keeps a mapping 4.2 cannot express, and leaves plain ones as 4.2 lists', () => {
    const mapped = importJson(rig(cases[0][1]));
    expect((mapped.doc as any).transform[0].map43).toMatchObject({ properties: { rotate: { to: { x: { scale: 0.5, offset: 4 } } } } });
    expect(mapped.warnings.join()).not.toContain('뺐어요');
    const plain = importJson(rig({ properties: { rotate: { to: { rotate: {} } }, x: { to: { x: {} } } }, mixRotate: 1, mixX: 1 }));
    expect((plain.doc as any).transform[0].map43).toBeUndefined();
  });

  it('writes the mapping back to 4.3 JSON and binary unchanged', () => {
    const src = rig(cases[2][1]);
    const { doc } = importJson(src);
    const j = exportJson(doc, '4.3').json;
    const c = j.constraints.find((x: any) => x.type === 'transform');
    expect(c).toMatchObject({ source: 'dial', clamp: true, properties: src.constraints[0].properties });
    expect(c.map43).toBeUndefined();
    const back = readSkel(writeSkel(j, '4.3')).constraints.find((x: any) => x.type === 'transform');
    expect(back).toMatchObject({ clamp: true, properties: { rotate: { to: { y: { offset: -5, max: 25, scale: 0.4 } } } } });
  });

  it('bakes the mapping into keys for 4.2, so it moves the same without the 4.3 runtime', () => {
    const { doc } = importJson(rig(cases[1][1]));
    const out = exportJson(doc, '4.2');
    expect(out.json.transform ?? []).toHaveLength(0);
    expect(out.warnings.join()).toContain('4.3식 속성 연결');
    const again = importJson(out.json).doc;
    for (const t of [0.2, 0.55, 0.9]) {
      const a = posed(doc, 'turn', t), b = posed(again, 'turn', t);
      for (const n of ['arm', 'hand', 'leg']) {
        const p = a.boneByName.get(n)!, q = b.boneByName.get(n)!;
        expect(Math.hypot(p.worldX - q.worldX, p.worldY - q.worldY), `${n} at ${t}`).toBeLessThan(0.6);
      }
    }
    // Without baking, the mapping becomes the nearest 4.2 behaviour and says so.
    const plain = exportJson(doc, '4.2', { bake: false });
    expect(plain.json.transform[0].map43).toBeUndefined();
    expect(plain.warnings.join()).toContain('같은 속성끼리');
  });
});

// Against the official 4.3 runtime: set SPINE43_CORE to an unpacked @esotericsoftware/spine-core 4.3 package.
const CORE = process.env.SPINE43_CORE;
describe.skipIf(!CORE)('4.3 transform mappings against the official runtime', () => {
  for (const [label, c] of cases) it(label, async () => {
    const spine: any = await import(/* @vite-ignore */ CORE + '/dist/index.js');
    const json = rig(c);
    const loader = { newRegionAttachment: () => null, newMeshAttachment: () => null, newBoundingBoxAttachment: () => null, newPathAttachment: () => null, newPointAttachment: () => null, newClippingAttachment: () => null };
    const check = (data: any, from: string) => {
      for (const t of [-1, 0.3, 0.8]) {
        const rs = new spine.Skeleton(data);
        rs.setupPose();
        if (t >= 0) { const st = new spine.AnimationState(new spine.AnimationStateData(data)); st.setAnimation(0, 'turn', false); st.update(t); st.apply(rs); }
        rs.updateWorldTransform(spine.Physics.update);
        const { doc } = importJson(json);
        const sk = posed(doc, t >= 0 ? 'turn' : undefined, t);
        for (const name of ['arm', 'hand', 'leg', 'dial']) {
          const r = rs.findBone(name).appliedPose, o = sk.boneByName.get(name)!;
          for (const k of ['a', 'b', 'c', 'd', 'worldX', 'worldY'] as const) expect(o[k], `${from} ${name}.${k} at ${t}`).toBeCloseTo(r[k], 3);
        }
      }
    };
    check(new spine.SkeletonJson(loader).readSkeletonData(JSON.stringify(json)), 'json');
    // Our 4.3 JSON and binary exports, read by the runtime, pose the same.
    const j = exportJson(importJson(json).doc, '4.3').json;
    check(new spine.SkeletonJson(loader).readSkeletonData(JSON.stringify(j)), 'export json');
    check(new spine.SkeletonBinary(loader).readSkeletonData(writeSkel(j, '4.3')), 'export skel');
  });
});

describe('editing a 4.3 property mapping', () => {
  it('turns a 4.2 constraint into the same mapping, edits rows, and goes back', async () => {
    const { enableMap, disableMap, rows, editRow, addRow, removeRow } = await import('../src/model/map43');
    const doc: any = importJson(rig({ properties: { rotate: { to: { rotate: {} } }, x: { to: { x: {} } } }, mixRotate: 0.7, mixX: 1 })).doc;
    const c = doc.transform[0];
    const before = posed(doc, 'turn', 0.4).boneByName.get('hand')!;
    const m = enableMap(c);
    expect(rows(m)).toHaveLength(6);
    // Each property driving itself poses as before.
    const same = posed(doc, 'turn', 0.4).boneByName.get('hand')!;
    expect(same.worldX).toBeCloseTo(before.worldX, 4); expect(same.a).toBeCloseTo(before.a, 4);
    // Rotation now drives x as well, by half.
    const i = addRow(m);
    expect(rows(m)[i]).toMatchObject({ from: 'rotate', to: 'x' }); // the first free pair
    expect(editRow(m, i, { scale: 0.5 })).toBe(true);
    expect(rows(m).find((r) => r.from === 'rotate' && r.to === 'x')?.scale).toBe(0.5);
    expect(editRow(m, i, { to: 'rotate' })).toBe(false); // would repeat rotate → rotate
    const moved = posed(doc, 'turn', 0.4).boneByName.get('arm')!;
    expect(Math.abs(moved.worldX - posed(importJson(rig({ properties: { rotate: { to: { rotate: {} } }, x: { to: { x: {} } } }, mixRotate: 0.7, mixX: 1 })).doc, 'turn', 0.4).boneByName.get('arm')!.worldX)).toBeGreaterThan(1);
    // It goes out as 4.3 and comes back the same.
    const back = importJson(exportJson(doc, '4.3').json).doc as any;
    expect(rows(back.transform[0].map43)).toEqual(rows(m));
    removeRow(m, i);
    expect(rows(m)).toHaveLength(6);
    disableMap(c);
    expect(c.map43).toBeUndefined();
  });
});
