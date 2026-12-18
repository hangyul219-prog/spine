// Find and replace in names keeps every reference, so the skeleton plays the same, and the official runtime reads it.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { importJson, exportJson } from '../src/io/versions';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import { applyRename, planRename } from '../src/model/findreplace';
import { slotGeometry } from '../src/editor/geometry';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
const ready = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.json`);
const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;
const load = (name: string) => importJson(JSON.parse(readFileSync(`${DIR}/${name}-pro.json`, 'utf8'))).doc;

/** Every drawn vertex and image of every animation at 10 fps, so a renamed skeleton can be compared with the original. */
function frames(doc: any, skin: string | null, rename: (n: string) => string = (n) => n) {
  const out: string[] = [];
  for (const [name, anim] of Object.entries(doc.animations ?? {}) as [string, any][]) for (let t = 0; t < 2; t += 0.1) {
    const sk = new Skeleton(doc); sk.skin = skin; sk.setToSetup(); applyAnimation(sk, anim, t); sk.updateWorld();
    for (const s of sk.drawOrder) { const g = slotGeometry(sk, s); if (g) out.push(`${rename(name)} ${rename(g.image)} ${Array.from(g.verts, (v) => v.toFixed(2)).join(',')}`); }
  }
  return out;
}

describe.skipIf(!ready)('find and replace in names', () => {
  it('renames front ↔ back everywhere in spineboy and it moves exactly as before', () => {
    const doc = load('spineboy'), before = frames(doc, null);
    const plan = planRename(doc, { find: '(front|rear)', replace: '$1', regex: true, kinds: ['bone', 'slot', 'attachment', 'image', 'constraint'] });
    expect(plan).toEqual([]); // nothing changes when the replacement is the same text
    // Trade places: front → rear and rear → front, through two passes with no clash.
    const swap = (s: string) => s.replace(/front|rear/g, (m) => (m === 'front' ? 'rear' : 'front'));
    const p1 = planRename(doc, { find: 'front', replace: '\u0002', kinds: ['bone', 'slot', 'attachment', 'image', 'constraint'] });
    applyRename(doc, p1);
    applyRename(doc, planRename(doc, { find: 'rear', replace: 'front', kinds: ['bone', 'slot', 'attachment', 'image', 'constraint'] }));
    const r = applyRename(doc, planRename(doc, { find: '\u0002', replace: 'rear', kinds: ['bone', 'slot', 'attachment', 'image', 'constraint'] }));
    expect(r.renamed).toBeGreaterThan(10);
    expect(doc.bones.some((b) => b.name === 'front-shin')).toBe(true);
    // The image names changed, so compare with the old names swapped.
    expect(frames(doc, null)).toEqual(before.map((l) => { const [a, img, v] = l.split(' '); return `${a} ${swap(img)} ${v}`; }));
  });

  it('renames animations, events, skins and constraints, and flags clashes', () => {
    const doc = load('goblins'), before = frames(doc, 'goblin');
    const plan = planRename(doc, { find: 'goblin', replace: 'orc', kinds: ['skin', 'animation', 'event'] });
    expect(plan.map((i) => `${i.kind}:${i.from}>${i.to}`)).toContain('skin:goblin>orc');
    applyRename(doc, plan);
    expect(frames(doc, 'orc')).toEqual(before);
    const clash = planRename(doc, { find: 'walk', replace: 'orc', kinds: ['animation', 'skin'] });
    expect(clash.find((i) => i.kind === 'skin')).toBeUndefined();
    expect(planRename(doc, { find: 'left', replace: 'right', kinds: ['bone'] }).some((i) => i.clash === '이미 있는 이름')).toBe(true);
    expect(planRename(doc, { find: '.*', replace: '', regex: true, kinds: ['bone'] })[0].clash).toBe('이름이 비어요');
  });

  it.skipIf(!existsSync(REF))('the official runtime reads the renamed spineboy and tank', async () => {
    const spine: any = await import(/* @vite-ignore */ REF);
    for (const name of ['spineboy', 'tank']) {
      const doc = load(name);
      applyRename(doc, planRename(doc, { find: '-', replace: '_', kinds: ['bone', 'slot', 'attachment', 'constraint', 'animation', 'event'] }));
      const json = exportJson(doc, '4.2').json;
      const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader({ findRegion: () => ({ u: 0, v: 0, u2: 1, v2: 1, width: 1, height: 1, originalWidth: 1, originalHeight: 1, offsetX: 0, offsetY: 0, degrees: 0, texture: null }) })).readSkeletonData(json);
      expect(data.bones.every((b: any) => !b.name.includes('-'))).toBe(true);
      expect(data.animations.length).toBe(Object.keys(doc.animations!).length);
    }
  });
});

describe.skipIf(!ready)('left ↔ right', () => {
  it('trades every left and right name in goblins and the goblin still moves the same, sides swapped', async () => {
    const { planSwap } = await import('../src/model/findreplace');
    const doc = load('goblins'), before = frames(doc, 'goblin');
    const names = (d: any) => d.bones.map((b: any) => b.name).sort();
    const old = names(doc);
    const plan = planSwap(doc, ['bone', 'slot', 'attachment', 'image', 'constraint']);
    expect(plan.filter((i) => i.clash)).toEqual([]);
    expect(plan.find((i) => i.from === 'left-arm')?.to).toBe('right-arm');
    applyRename(doc, plan);
    expect(names(doc)).toEqual(old); // the same set of names, traded between the sides
    const swap = (s: string) => s.replace(/left|right/g, (m) => (m === 'left' ? 'right' : 'left'));
    const after = frames(doc, 'goblin');
    // Each drawn piece now carries the other side's image name, at the same place.
    expect(after.map((l) => l.split(' ')[2])).toEqual(before.map((l) => l.split(' ')[2]));
    expect(after.map((l) => l.split(' ')[1])).toEqual(before.map((l) => swap(l.split(' ')[1])));
  });
  it('treats L and R only as a whole part of a name', async () => {
    const { planSwap } = await import('../src/model/findreplace');
    const doc: any = { skeleton: {}, bones: [{ name: 'root' }, { name: 'arm_L', parent: 'root' }, { name: 'arm_R', parent: 'root' }, { name: 'Lamp', parent: 'root' }, { name: 'l.leg', parent: 'root' }], slots: [], skins: [{ name: 'default', attachments: {} }], animations: {} };
    const plan = planSwap(doc, ['bone']);
    expect(plan.map((i) => `${i.from}>${i.to}`).sort()).toEqual(['arm_L>arm_R', 'arm_R>arm_L', 'l.leg>r.leg']);
  });
});
