// Set Parent keeps every bone where it was in the setup pose, whatever the parents' scale, shear or inherit mode.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson } from '../src/io/versions';
import { Skeleton, meshWorld } from '../src/pose/skeleton';
import { reparentBones, reparentCheck } from '../src/model/reparent';
import { isMesh } from '../src/model/doc';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const have = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);

function world(doc: any) {
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  return { sk, m: new Map(sk.bones.map((b) => [b.data.name, [b.a, b.b, b.c, b.d, b.worldX, b.worldY]])) };
}
const same = (a: Map<string, number[]>, b: Map<string, number[]>, tol: number) => {
  let worst = 0;
  for (const [n, v] of a) { const w = b.get(n)!; for (let i = 0; i < 6; i++) worst = Math.max(worst, Math.abs(v[i] - w[i]) * (i < 4 ? 100 : 1)); }
  expect(worst).toBeLessThan(tol);
};

const doc0 = () => ({
  skeleton: { spine: '4.2' },
  bones: [
    { name: 'root' },
    { name: 'a', parent: 'root', x: 40, y: 10, rotation: 30, scaleX: 1.6, scaleY: 0.7, shearX: 12, shearY: -9 },
    { name: 'a1', parent: 'a', x: 50, rotation: -20, scaleX: 0.8, shearY: 15, length: 40 },
    { name: 'b', parent: 'root', x: -60, y: 30, rotation: -110, scaleX: -1.3, scaleY: 1.1, shearY: 25 },
    { name: 'b1', parent: 'b', x: 30, y: 5, rotation: 70, inherit: 'noScale', length: 30 },
    { name: 'b2', parent: 'b1', x: 20, rotation: 10, inherit: 'onlyTranslation' },
  ],
  slots: [], skins: [{ name: 'default', attachments: {} }], animations: {},
} as any);

describe('set parent', () => {
  it('keeps a bone in place under a scaled, sheared and flipped parent', () => {
    for (const [names, parent] of [[['a1'], 'b'], [['b1'], 'a1'], [['b2'], 'a'], [['a1', 'b2'], 'b'], [['a'], 'b2']] as [string[], string][]) {
      const doc = doc0(), before = world(doc).m;
      const r = reparentBones(doc, names, parent);
      expect(r.ok).toBe(true);
      for (const n of names) expect(doc.bones.find((b: any) => b.name === n).parent).toBe(parent);
      // Parents always come before their children.
      const idx = (n: string) => doc.bones.findIndex((b: any) => b.name === n);
      for (const b of doc.bones) if (b.parent) expect(idx(b.parent)).toBeLessThan(idx(b.name));
      same(before, world(doc).m, 0.01);
    }
  });

  it('refuses the root, a bone under itself, and a move that changes nothing', () => {
    const doc = doc0();
    expect(reparentCheck(doc, ['a'], 'a1').ok).toBe(false);
    expect(reparentCheck(doc, ['root'], 'a').ok).toBe(false);
    expect(reparentCheck(doc, ['a1'], 'a').ok).toBe(false);
    expect(reparentCheck(doc, ['a1', 'b'], 'a')).toEqual({ ok: true, moved: ['b'] });
    const before = JSON.stringify(doc);
    reparentBones(doc, ['a'], 'a1');
    expect(JSON.stringify(doc)).toBe(before);
  });

  it.skipIf(!have)('spineboy: moving bones that hold weighted meshes changes nothing on screen', () => {
    const doc = importJson(JSON.parse(readFileSync(`${DIR}/spineboy-pro.json`, 'utf8'))).doc;
    const verts = (d: any) => { const { sk } = world(d), out: number[] = [];
      for (const s of sk.slots) { const a = sk.attachment(s) as any; if (a && isMesh(a)) out.push(...meshWorld(sk, s, a)); } return out; };
    const v0 = verts(doc), w0 = world(doc).m;
    const r = reparentBones(doc, ['gun', 'head', 'front-thigh'], 'hip');
    expect(r.ok).toBe(true);
    same(w0, world(doc).m, 0.01);
    const v1 = verts(doc);
    expect(v1.length).toBe(v0.length);
    let worst = 0; for (let i = 0; i < v0.length; i++) worst = Math.max(worst, Math.abs(v0[i] - v1[i]));
    expect(worst).toBeLessThan(0.01);
  });
});
