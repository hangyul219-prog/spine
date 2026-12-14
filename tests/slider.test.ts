import { describe, expect, it } from 'vitest';
import { importJson, exportJson } from '../src/io/versions';
import { readSkel, writeSkel } from '../src/io/binary';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import { AnimationState, AnimationStateData } from '../src/pose/state';
import { buildAnimations } from '../src/pose/animation';

const src43 = (slider: any, extra: any = {}) => ({
  skeleton: { spine: '4.3.00' },
  bones: [{ name: 'root' }, { name: 'arm', parent: 'root', length: 50, rotation: 10 }, { name: 'knob', parent: 'root', x: 100 }],
  constraints: [{ type: 'slider', name: 'wave-slider', animation: 'wave', ...slider }],
  animations: {
    wave: { bones: { arm: { rotate: [{ value: 0 }, { time: 1, value: 90 }] } } },
    drive: { slider: { 'wave-slider': { time: [{ value: 0 }, { time: 1, value: 1 }] } } },
    ...extra,
  },
});

const armRot = (sk: Skeleton) => { const b = sk.boneByName.get('arm')!; return Math.atan2(b.c, b.a) * 180 / Math.PI; };
const posed = (doc: any, anim?: string, t = 0) => {
  const sk = new Skeleton(doc);
  sk.setToSetup();
  if (anim) applyAnimation(sk, doc.animations[anim], t);
  sk.updateWorld();
  return sk;
};

describe('4.3 slider', () => {
  it('keeps the slider when reading 4.3 JSON and plays its animation at the set time', () => {
    const { doc } = importJson(src43({ time: 0.5 }));
    expect((doc as any).slider[0]).toMatchObject({ name: 'wave-slider', animation: 'wave', time: 0.5 });
    // Setup 10, the animation adds 45 at half time.
    expect(armRot(posed(doc))).toBeCloseTo(55, 4);
  });

  it('mixes by its mix and adds when additive', () => {
    expect(armRot(posed(importJson(src43({ time: 0.5, mix: 0.5 })).doc))).toBeCloseTo(32.5, 4);
    expect(armRot(posed(importJson(src43({ time: 0.5, mix: 0 })).doc))).toBeCloseTo(10, 4);
    expect(armRot(posed(importJson(src43({ time: 0.5, additive: true })).doc))).toBeCloseTo(55, 4);
  });

  it('takes its time from a bone property', () => {
    // knob x 100 → (100 - 0) * 0.005 + 0.25 = 0.75 → 67.5 + 10.
    const { doc } = importJson(src43({ bone: 'knob', property: 'x', scale: 0.005, to: 0.25 }));
    expect(armRot(posed(doc))).toBeCloseTo(77.5, 3);
    // Local rotate past one loop wraps when loop is on.
    const d2 = importJson(src43({ bone: 'knob', property: 'rotate', local: true, scale: 1 / 90, loop: true })).doc as any;
    d2.bones[2].rotation = 135; // 1.5 → loops to 0.5
    expect(armRot(posed(d2))).toBeCloseTo(55, 3);
  });

  it('follows slider keys in an animation, in the editor pose and the runtime state', () => {
    const { doc } = importJson(src43({}));
    expect(armRot(posed(doc, 'drive', 0.25))).toBeCloseTo(32.5, 4);
    const sk = new Skeleton(doc);
    const st = new AnimationState(new AnimationStateData(buildAnimations(sk)));
    st.setAnimation(0, 'drive', false);
    st.update(0.25); sk.setToSetup(); st.apply(sk); sk.updateWorld();
    expect(armRot(sk)).toBeCloseTo(32.5, 3);
  });

  it('writes 4.3 JSON and binary back with the slider, and drops it for older versions', () => {
    const { doc } = importJson(src43({ bone: 'knob', property: 'y', from: 2, to: 0.1, scale: 0.5, max: 3, loop: true, mix: 0.75 }));
    const j = exportJson(doc, '4.3').json;
    expect(j.constraints.find((c: any) => c.type === 'slider')).toMatchObject({ name: 'wave-slider', animation: 'wave', bone: 'knob', property: 'y', from: 2, to: 0.1, scale: 0.5, loop: true, mix: 0.75 });
    expect(j.animations.drive.slider['wave-slider'].time).toHaveLength(2);
    const back = readSkel(writeSkel(j, '4.3'));
    const s = back.constraints.find((c: any) => c.type === 'slider');
    expect(s).toMatchObject({ name: 'wave-slider', animation: 'wave', bone: 'knob', property: 'y', from: 2, scale: 0.5, loop: true, max: 3 });
    expect(s.to).toBeCloseTo(0.1, 6); expect(s.mix).toBeCloseTo(0.75, 6);
    expect(back.animations.drive.slider['wave-slider'].time.map((k: any) => k.value)).toEqual([0, 1]);
    // Read back, the slider poses the same.
    const again = importJson(back).doc;
    expect(armRot(posed(again))).toBeCloseTo(armRot(posed(doc)), 3);
    const old = exportJson(doc, '4.2');
    expect(old.json.slider).toBeUndefined();
    expect(old.json.animations.drive.slider).toBeUndefined();
    expect(old.warnings.join()).toContain('슬라이더 1개');
    // Without baking, the slider is simply dropped.
    expect(exportJson(doc, '4.2', { bake: false }).warnings.join()).toContain('뺐어요');
  });

  it('bakes slider motion into keys for 4.2 and older, so the pose stays the same', () => {
    // Keyed time ("drive"), a bone-driven slider moved by an animation ("turn"), and a slot colour and image.
    const base: any = src43({ bone: 'knob', property: 'rotate', local: true, scale: 1 / 90 }, {
      turn: { bones: { knob: { rotate: [{ value: 0 }, { time: 1, value: 90 }] } } },
    });
    base.slots = [{ name: 'hand', bone: 'arm', attachment: 'a' }];
    base.skins = [{ name: 'default', attachments: { hand: { a: { width: 10, height: 10 }, b: { width: 10, height: 10 } } } }];
    base.animations.wave.slots = { hand: { rgba: [{ color: 'ffffffff' }, { time: 1, color: 'ff000080' }], attachment: [{ name: 'a' }, { time: 0.5, name: 'b' }] } };
    const { doc } = importJson(base);
    for (const target of ['4.2', '3.8', '2.1'] as const) {
      const out = exportJson(doc, target);
      expect(out.json.slider).toBeUndefined();
      expect(out.warnings.join()).toContain('구워');
      expect(out.warnings.join()).not.toContain('뺐어요');
      const back = importJson(out.json).doc as any;
      expect(back.slider).toBeUndefined();
      for (const t of [0, 0.25, 0.6, 1]) {
        const a = posed(doc, 'turn', t), b = posed(back, 'turn', t);
        expect(armRot(b)).toBeCloseTo(armRot(a), 1);
        const ca = a.slotByName.get('hand')!, cb = b.slotByName.get('hand')!;
        expect(cb.attachmentName).toBe(ca.attachmentName);
        ca.color.forEach((v, i) => expect(cb.color[i]).toBeCloseTo(v, 2));
      }
    }
  });

  it('writes a keyed-time slider to binary with mix 0 and its skin', () => {
    const src: any = src43({ time: 0.25, mix: 0, skin: true });
    src.skins = [{ name: 'default', attachments: {} }, { name: 'extra', slider: ['wave-slider'], attachments: {} }];
    const j = exportJson(importJson(src).doc, '4.3').json;
    const back = readSkel(writeSkel(j, '4.3'));
    const s = back.constraints.find((c: any) => c.type === 'slider');
    expect(s).toMatchObject({ time: 0.25, mix: 0, skin: true });
    expect(back.skins.find((k: any) => k.name === 'extra').slider).toEqual(['wave-slider']);
  });
});

// Against the official 4.3 runtime: set SPINE43_CORE to an unpacked @esotericsoftware/spine-core 4.3 package.
const CORE = process.env.SPINE43_CORE;
describe.skipIf(!CORE)('4.3 slider against the official runtime', () => {
  const rich = (slider: any) => ({
    skeleton: { spine: '4.3.13' },
    bones: [
      { name: 'root' }, { name: 'base', parent: 'root', rotation: 20, x: 5 },
      { name: 'arm', parent: 'base', length: 50, rotation: 10, scaleX: 1.2 }, { name: 'hand', parent: 'arm', x: 50, rotation: -15 },
      { name: 'knob', parent: 'base', x: 40, y: 12, rotation: 33 },
    ],
    constraints: [{ type: 'slider', name: 's', animation: 'wave', ...slider }],
    animations: {
      wave: { bones: {
        arm: { rotate: [{ value: 0 }, { time: 0.4, value: 40, curve: [0.2, 0, 0.3, 40] }, { time: 1, value: 90 }], scale: [{ x: 1, y: 1 }, { time: 1, x: 1.5, y: 0.8 }] },
        hand: { translate: [{ x: 0 }, { time: 1, x: 10, y: -6 }], shear: [{ time: 0.5, y: 12 }] },
      } },
      drive: { slider: { s: { time: [{ value: 0 }, { time: 1, value: 1 }], mix: [{ value: 1 }, { time: 1, value: 0.3 }] } } },
    },
  });
  const cases: [string, any, string?, number?][] = [
    ['time', { time: 0.65 }],
    ['mix', { time: 0.3, mix: 0.4 }],
    ['additive', { time: 0.7, mix: 0.6, additive: true }],
    ['world rotate', { bone: 'knob', property: 'rotate', from: 30, scale: 0.02, to: 0.1 }],
    ['world x loop', { bone: 'knob', property: 'x', scale: 0.013, loop: true }],
    ['local scaleX', { bone: 'knob', property: 'scaleX', local: true, scale: 0.5 }],
    ['world shearY', { bone: 'knob', property: 'shearY', scale: 0.1 }],
    ['keys', {}, 'drive', 0.35],
  ];
  for (const [label, slider, anim, t] of cases) it(label, async () => {
    const spine: any = await import(/* @vite-ignore */ CORE + '/dist/index.js');
    const json = rich(slider);
    const loader = { newRegionAttachment: () => null, newMeshAttachment: () => null, newBoundingBoxAttachment: () => null, newPathAttachment: () => null, newPointAttachment: () => null, newClippingAttachment: () => null };
    const check = (data: any) => {
      const rs = new spine.Skeleton(data);
      rs.setupPose();
      if (anim) { const st = new spine.AnimationState(new spine.AnimationStateData(data)); st.setAnimation(0, anim, false); st.update(t!); st.apply(rs); }
      rs.updateWorldTransform(spine.Physics.update);
      const { doc } = importJson(json);
      const sk = posed(doc, anim, t);
      for (const name of ['arm', 'hand', 'knob']) {
        const r = rs.findBone(name).appliedPose, o = sk.boneByName.get(name)!;
        for (const k of ['a', 'b', 'c', 'd', 'worldX', 'worldY'] as const) expect(o[k], `${name}.${k}`).toBeCloseTo(r[k], 3);
      }
    };
    check(new spine.SkeletonJson(loader).readSkeletonData(JSON.stringify(json)));
    // Our 4.3 binary, read by the runtime.
    const bytes = writeSkel(exportJson(importJson(json).doc, '4.3').json, '4.3');
    check(new spine.SkeletonBinary(loader).readSkeletonData(bytes));
  });
});

describe('slider editing', () => {
  it('follows animation renames, goes with its animation, and keeps working when its bone goes', async () => {
    const { renameAnimation, deleteAnimation, deleteBone, renameBone } = await import('../src/model/ops');
    const doc: any = importJson(src43({ bone: 'knob', property: 'x', scale: 0.005 })).doc;
    doc.skins = [{ name: 'default', attachments: {} }, { name: 'x', slider: ['wave-slider'], attachments: {} }];
    expect(renameAnimation(doc, 'wave', 'wave2')).toBe(true);
    expect(doc.slider[0].animation).toBe('wave2');
    expect(Object.keys(doc.animations)).toEqual(['wave2', 'drive']);
    renameBone(doc, 'knob', 'dial');
    expect(doc.slider[0].bone).toBe('dial');
    deleteBone(doc, 'dial');
    expect(doc.slider[0].bone).toBeUndefined();
    expect(doc.slider[0].property).toBeUndefined();
    expect(deleteAnimation(doc, 'wave2')).toEqual(['wave-slider']);
    expect(doc.slider).toBeUndefined();
    expect(doc.animations.drive.slider).toBeUndefined();
    expect(doc.skins[1].slider).toBeUndefined();
  });
});
