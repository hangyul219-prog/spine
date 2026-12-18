import { describe, expect, it } from 'vitest';
import { buildMercenary, pictures } from '../examples/mercenary';
import { EXPORT_VERSIONS, exportJson, importJson } from '../src/io/versions';
import { readSkel, writeSkel, SKEL_VERSIONS } from '../src/io/binary';
import { planDD, readDD, DD_HERO_ANIMS } from '../src/io/dd';
import { Skeleton, applyAnimation, animationDuration, meshWorld } from '../src/pose/skeleton';
import { isMesh, type SpineDoc } from '../src/model/doc';
import { expectSameDoc } from './helpers';
import { bakeConstraints } from '../src/io/bake';

/** What an export to `v` should play like: the constraints that version lacks, baked into keys. */
const refFor = (doc: SpineDoc, v: string) => v === '4.2' || v === '4.3' ? structuredClone(doc)
  : bakeConstraints(doc, { physics: true, transform: v === '2.1', path: v === '2.1' || v === '3.0', shear: v !== '2.1' }).doc;

/** World positions of every drawn vertex (regions and meshes) for one skin at one moment. */
function drawn(doc: SpineDoc, skin: string, anim: string, t: number) {
  const sk = new Skeleton(doc);
  sk.skin = skin;
  sk.setToSetup();
  applyAnimation(sk, doc.animations![anim], t);
  sk.updateWorld();
  const out: Record<string, number[]> = {};
  for (const s of sk.slots) {
    const a = sk.attachment(s);
    if (isMesh(a)) out[s.data.name] = [...meshWorld(sk, s, a)];
  }
  return out;
}

function expectSameMeshes(a: SpineDoc, b: SpineDoc, tol: number, label: string) {
  for (const skin of ['knight', 'veteran'])
    for (const anim of ['walk', 'attack']) for (const f of [0.1, 0.45, 0.8]) {
      const t = animationDuration(a.animations![anim]) * f, p = drawn(a, skin, anim, t), q = drawn(b, skin, anim, t);
      expect(Object.keys(q), `${label} ${skin} meshes`).toEqual(Object.keys(p));
      for (const k of Object.keys(p)) p[k].forEach((v, i) => expect(Math.abs(v - q[k][i]), `${label} ${skin} ${anim} ${k}[${i}]`).toBeLessThan(tol));
    }
}

describe('example character: the mercenary', () => {
  const doc = buildMercenary();

  it('is a complete rig', () => {
    expect(doc.bones.length).toBeGreaterThan(25);
    expect(doc.ik).toHaveLength(2);
    expect(doc.transform).toHaveLength(2);
    expect(doc.physics).toHaveLength(4);
    expect(doc.skins!.map((s) => s.name)).toEqual(['default', 'knight', 'veteran']);
    const cape = doc.skins![0].attachments!.cape.cape;
    expect(isMesh(cape) && cape.vertices.length > cape.uvs.length).toBe(true); // weighted
    for (const a of DD_HERO_ANIMS) expect(doc.animations![a], a).toBeDefined();
    expect(doc.animations!.attack.drawOrder?.length).toBe(2);
    // the linked cape in the veteran skin follows the knight cape's deform keys
    const walkVet = drawn(doc, 'veteran', 'walk', 0.25).cape, walkKnight = drawn(doc, 'knight', 'walk', 0.25).cape;
    expect(walkVet).toEqual(walkKnight);
  });

  it('round-trips through every JSON version', () => {
    for (const v of EXPORT_VERSIONS) {
      const { json } = exportJson(doc, v);
      const back = importJson(JSON.parse(JSON.stringify(json))).doc;
      const ref = refFor(doc, v);
      expectSameDoc(ref, back, v.startsWith('4') ? 0.05 : 1, `json ${v}`);
      expectSameMeshes(ref, back, v.startsWith('4') ? 0.05 : 1, `json ${v}`);
    }
  });

  it('round-trips through every binary version', () => {
    for (const v of SKEL_VERSIONS) {
      const { json } = exportJson(doc, v);
      const back = importJson(readSkel(writeSkel(json, v))).doc;
      const ref = refFor(doc, v);
      expectSameDoc(ref, back, v.startsWith('4') ? 0.05 : 1, `skel ${v}`);
      expectSameMeshes(ref, back, v.startsWith('4') ? 0.05 : 1, `skel ${v}`);
    }
  });

  it('builds a Darkest Dungeon hero folder that reads back', () => {
    const pics = pictures();
    const plan = planDD(doc, 'mercenary', new Map([...pics].map(([n, p]) => [n, { w: p.w, h: p.h }])), { palettes: ['A', 'B'] });
    const skels = Object.keys(plan.files).filter((p) => p.endsWith('.skel'));
    expect(skels).toContain('heroes/mercenary/anim/mercenary.sprite.combat.skel');
    expect(skels).toHaveLength(Object.keys(doc.animations!).length);
    expect(plan.pngPaths).toContain('heroes/mercenary/mercenary_B/anim/mercenary.sprite.idle.png');
    const bytes = Object.fromEntries(Object.entries(plan.files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]));
    const back = readDD(bytes).doc;
    expectSameDoc(refFor(doc, '2.1'), back, 1, 'darkest dungeon');
  });

  it('bakes physics and constraints into keys that play like the real thing', () => {
    for (const shear of [true, false]) {
    const { doc: baked, baked: list } = bakeConstraints(doc, { physics: true, transform: true, path: true, shear });
    expect(list.map((b) => b.kind).sort()).toEqual(['physics', 'physics', 'physics', 'physics', 'transform', 'transform']);
    expect(baked.physics).toBeUndefined();
    expect(baked.transform).toBeUndefined();
    // Play the original with physics running, the way the game would, and compare with the baked keys.
    for (const anim of ['idle', 'walk', 'attack']) {
      const a = doc.animations![anim], dur = animationDuration(a), fps = 30, count = Math.ceil(dur * fps - 1e-6);
      const live = new Skeleton(doc), cooked = new Skeleton(baked);
      live.skin = 'knight'; cooked.skin = 'knight';
      live.resetPhysics();
      const step = (t: number, dt: number) => { live.setToSetup(); applyAnimation(live, a, t); live.physicsDelta = dt; live.updateWorld(); };
      step(0, 0);
      for (let s = 0; s < 2; s++) for (let f = 0; f < count; f++) step((f / fps) % dur, 1 / fps);
      let worst = 0;
      for (let f = 0; f <= count; f++) {
        const t = Math.min(dur, f / fps);
        step(t, 1 / fps);
        cooked.setToSetup(); applyAnimation(cooked, baked.animations![anim], t); cooked.updateWorld();
        live.bones.forEach((b, i) => { worst = Math.max(worst, Math.hypot(b.worldX - cooked.bones[i].worldX, b.worldY - cooked.bones[i].worldY)); });
      }
      // With shear the keys rebuild the pose exactly; 2.1 has no shear, so a squashed parent leaves a pixel or two.
      expect(worst, `${anim} shear ${shear}`).toBeLessThan(shear ? 0.5 : 3);
    }
    }
  });
});
