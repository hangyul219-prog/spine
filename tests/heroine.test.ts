import { describe, expect, it } from 'vitest';
import { setDensity } from '../examples/paint';
setDensity(1);
import { buildHeroine, pictures } from '../examples/heroine';
import { skeletonPictures } from '../examples/skeleton-warrior';
import { EXPORT_VERSIONS, exportJson, importJson } from '../src/io/versions';
import { readSkel, writeSkel, SKEL_VERSIONS } from '../src/io/binary';
import { planDD, readDD, DD_HERO_ANIMS } from '../src/io/dd';
import { Skeleton, applyAnimation, animationDuration, meshWorld } from '../src/pose/skeleton';
import { isMesh, type SpineDoc } from '../src/model/doc';
import { expectSameDoc } from './helpers';
import { bakeConstraints } from '../src/io/bake';

const refFor = (doc: SpineDoc, v: string) => v === '4.2' || v === '4.3' ? structuredClone(doc)
  : bakeConstraints(doc, { physics: true, transform: v === '2.1', path: v === '2.1' || v === '3.0', shear: v !== '2.1' }).doc;

function meshes(doc: SpineDoc, skin: string, anim: string, t: number) {
  const sk = new Skeleton(doc);
  sk.skin = skin; sk.setToSetup();
  applyAnimation(sk, doc.animations![anim], t);
  sk.updateWorld();
  const out: Record<string, number[]> = {};
  for (const s of sk.slots) { const a = sk.attachment(s); if (isMesh(a)) out[s.data.name] = [...meshWorld(sk, s, a)]; }
  return out;
}
function expectSameMeshes(a: SpineDoc, b: SpineDoc, tol: number, label: string) {
  for (const skin of ['ember', 'raven']) for (const anim of ['walk', 'attack']) for (const f of [0.1, 0.45, 0.8]) {
    const t = animationDuration(a.animations![anim]) * f, p = meshes(a, skin, anim, t), q = meshes(b, skin, anim, t);
    expect(Object.keys(q), `${label} ${skin}`).toEqual(Object.keys(p));
    for (const k of Object.keys(p)) p[k].forEach((v, i) => expect(Math.abs(v - q[k][i]), `${label} ${skin} ${anim} ${k}[${i}]`).toBeLessThan(tol));
  }
}

describe('example character: the shieldmaiden', () => {
  const doc = buildHeroine();

  it('is a complete rig', () => {
    expect(doc.bones.length).toBeGreaterThan(30);
    expect(doc.ik).toHaveLength(2);
    expect(doc.transform).toHaveLength(2);
    expect(doc.physics!.map((p) => p.name)).toContain('bust');
    expect(doc.physics).toHaveLength(9);
    expect(doc.skins!.map((s) => s.name)).toEqual(['default', 'ember', 'raven']);
    for (const m of ['hair-back', 'scarf', 'torso']) {
      const a = doc.skins![0].attachments![m][m];
      expect(isMesh(a) && a.vertices.length > a.uvs.length, m).toBe(true); // weighted
    }
    for (const a of [...DD_HERO_ANIMS, 'attack']) expect(doc.animations![a], a).toBeDefined();
    // the raven hair is a linked mesh: same shape as the copper hair, other picture
    expect(meshes(doc, 'raven', 'walk', 0.3)['hair-back']).toEqual(meshes(doc, 'ember', 'walk', 0.3)['hair-back']);
    const pics = pictures();
    for (const s of doc.skins!) for (const slot of Object.values(s.attachments ?? {})) for (const [n, a] of Object.entries(slot))
      expect(pics.has(String((a as any).path ?? n)), n).toBe(true);
  });

  it('round-trips through every JSON and binary version', () => {
    for (const v of EXPORT_VERSIONS) {
      const { json } = exportJson(doc, v);
      const back = importJson(JSON.parse(JSON.stringify(json))).doc;
      const tol = v.startsWith('4') ? 0.05 : 1;
      expectSameDoc(refFor(doc, v), back, tol, `json ${v}`);
      expectSameMeshes(refFor(doc, v), back, tol, `json ${v}`);
      if ((SKEL_VERSIONS as readonly string[]).includes(v)) {
        const bin = importJson(readSkel(writeSkel(json, v))).doc;
        expectSameDoc(refFor(doc, v), bin, v.startsWith('3') ? 3 : tol, `skel ${v}`);
      }
    }
  }, 30000);

  it('builds a Darkest Dungeon hero folder that reads back with the motion baked in', () => {
    const pics = pictures();
    const plan = planDD(doc, 'shieldmaiden', new Map([...pics].map(([n, p]) => [n, { w: p.w, h: p.h }])), { palettes: ['A'] });
    const skels = Object.keys(plan.files).filter((p) => p.endsWith('.skel'));
    expect(skels).toContain('heroes/shieldmaiden/anim/shieldmaiden.sprite.afflicted.skel');
    expect(skels).toHaveLength(Object.keys(doc.animations!).length);
    const bytes = Object.fromEntries(Object.entries(plan.files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]));
    const back = readDD(bytes).doc;
    expect(back.physics ?? []).toHaveLength(0);
    expect(back.animations!.walk.bones!.hair4.rotate!.length).toBeGreaterThan(3); // hair sway survives as keys
    expectSameDoc(refFor(doc, '2.1'), back, 1, 'darkest dungeon');
  });

  it('lends her rig to the skeleton warrior, whose pictures fit the same canvases', () => {
    const hers = pictures(), its = skeletonPictures();
    for (const [n, p] of its) {
      expect(hers.has(n), n).toBe(true);
      expect([p.w, p.h], n).toEqual([hers.get(n)!.w, hers.get(n)!.h]);
    }
    for (const a of ['attack', 'hit', 'death', 'defend']) expect(doc.animations![a], a).toBeDefined();
  });
});
