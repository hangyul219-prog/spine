import { describe, expect, it } from 'vitest';
import type { SpineDoc } from '../src/model/doc';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import { EXPORT_VERSIONS, exportJson, importJson } from '../src/io/versions';
import { readSkel21, writeSkel21, isSkel21 } from '../src/io/binary21';
import { atlasText, pack, parseAtlas, regionDraw } from '../src/io/atlas';
import { unzip, zip } from '../src/io/zip';
import { planDD, readDD } from '../src/io/dd';

export function fixture(): SpineDoc {
  return {
    skeleton: { spine: '4.2.43', width: 100, height: 200 },
    bones: [
      { name: 'root' },
      { name: 'hip', parent: 'root', y: 50 },
      { name: 'arm', parent: 'hip', x: 10, y: 40, rotation: 30, length: 40 },
      { name: 'hand', parent: 'arm', x: 40, length: 15 },
      { name: 'target', parent: 'root', x: 60, y: 80 },
      { name: 'head', parent: 'hip', y: 60, scaleX: 1.2, inherit: 'noScale' },
    ],
    slots: [
      { name: 'body', bone: 'hip', attachment: 'body' },
      { name: 'arm', bone: 'arm', attachment: 'arm', color: 'ffeeddff' },
      { name: 'head', bone: 'head', attachment: 'head' },
    ],
    ik: [{ name: 'armIk', bones: ['arm', 'hand'], target: 'target', mix: 1, bendPositive: false }],
    skins: [{
      name: 'default',
      attachments: {
        body: { body: { x: 0, y: 10, width: 60, height: 80 } },
        arm: { arm: { type: 'mesh', uvs: [0, 1, 1, 1, 1, 0, 0, 0], triangles: [0, 1, 2, 2, 3, 0], hull: 4,
          vertices: [1, 2, 0, -5, 1, 1, 2, 40, -5, 1, 2, 2, 40, 5, 0.5, 3, 40, 5, 0.5, 1, 2, 0, 5, 1], width: 40, height: 10 } },
        head: { head: { x: 5, y: 5, width: 40, height: 40 }, head2: { x: 5, y: 5, width: 44, height: 40 } },
      },
    }],
    events: { step: { int: 1, string: 'foot' } },
    animations: {
      walk: {
        bones: {
          hip: {
            rotate: [{ time: 0, value: 0, curve: [0.2, 0, 0.4, 100] }, { time: 0.5, value: 200 }, { time: 1, value: 360 }],
            translate: [{ time: 0, x: 0, y: 0 }, { time: 1, x: 10, y: -5 }],
            scale: [{ time: 0, x: 1, y: 1 }, { time: 1, x: 1.5, y: 0.8 }],
          },
          head: { scale: [{ time: 0, x: 1, y: 1 }, { time: 1, x: 2, y: 1 }] },
        },
        slots: {
          arm: { rgba: [{ time: 0, color: 'ffffffff' }, { time: 1, color: 'ff000080' }] },
          head: { attachment: [{ time: 0.5, name: 'head2' }] },
        },
        ik: { armIk: [{ time: 0, mix: 1 }, { time: 1, mix: 0.5, bendPositive: true }] },
        attachments: { default: { arm: { arm: { deform: [{ time: 0 }, { time: 1, offset: 2, vertices: [3, 4, 5, 6] }] } } } },
        drawOrder: [{ time: 0.25, offsets: [{ slot: 'body', offset: 2 }] }],
        events: [{ time: 0.5, name: 'step' }],
      },
    },
  };
}

function poseAt(doc: SpineDoc, t: number) {
  const sk = new Skeleton(doc);
  sk.setToSetup();
  applyAnimation(sk, doc.animations!.walk, t);
  sk.updateWorld();
  return {
    bones: sk.bones.map((b) => [b.worldX, b.worldY, b.a, b.b, b.c, b.d]).flat(),
    att: sk.slots.map((s) => s.attachmentName),
    color: sk.slots.map((s) => [...s.color]).flat(),
    order: sk.drawOrder.map((s) => s.data.name),
  };
}

function expectSamePose(a: SpineDoc, b: SpineDoc, tol = 0.6) {
  for (const t of [0, 0.1, 0.25, 0.4, 0.5, 0.75, 0.9, 1]) {
    const p = poseAt(a, t), q = poseAt(b, t);
    p.bones.forEach((v, i) => expect(Math.abs(v - q.bones[i]), `bone value ${i} at t=${t}`).toBeLessThan(tol));
    expect(q.att).toEqual(p.att);
    p.color.forEach((v, i) => expect(Math.abs(v - q.color[i])).toBeLessThan(0.02));
    expect(q.order).toEqual(p.order);
  }
}

describe('version conversion', () => {
  it('4.2 → every version → 4.2 keeps the pose', () => {
    for (const v of EXPORT_VERSIONS) {
      const doc = fixture();
      if (v === '2.1') { delete (doc.bones[5] as any).inherit; }
      const { json } = exportJson(doc, v);
      const back = importJson(JSON.parse(JSON.stringify(json))).doc;
      expectSamePose(doc, back, v === '2.1' || v.startsWith('3') ? 1.5 : 0.05);
    }
  });

  it('writes the field names each version uses', () => {
    const j38 = exportJson(fixture(), '3.8').json;
    expect(j38.animations.walk.bones.hip.rotate[0]).toHaveProperty('angle');
    expect(typeof j38.animations.walk.bones.hip.rotate[0].curve).toBe('number');
    expect(Array.isArray(j38.skins)).toBe(true);
    expect(j38.animations.walk.deform.default.arm.arm).toHaveLength(2);
    expect(j38.bones[5].transform).toBe('noScale');
    const j37 = exportJson(fixture(), '3.7').json;
    expect(Array.isArray(j37.skins)).toBe(false);
    expect(Array.isArray(j37.animations.walk.bones.hip.rotate[0].curve)).toBe(true);
    const j21 = exportJson(fixture(), '2.1').json;
    expect(j21.bones[5].inheritScale).toBe(false);
    expect(j21.skins.default.arm.arm.type).toBe('skinnedmesh');
    expect(j21.animations.walk.ffd).toBeDefined();
    // 200 degrees in one segment is too far for old runtimes; a key gets inserted.
    expect(j21.animations.walk.bones.hip.rotate.length).toBeGreaterThan(3);
  });

  it('reads 2.1 additive scale keys', () => {
    const src = { skeleton: { spine: '2.1.27' }, bones: [{ name: 'root', scaleX: 2 }], slots: [], skins: { default: {} },
      animations: { a: { bones: { root: { scale: [{ time: 0, x: 1, y: 1 }, { time: 1, x: 1.5, y: 1 }] } } } } };
    const doc = importJson(src).doc;
    const sk = new Skeleton(doc);
    applyAnimation(sk, doc.animations!.a, 1);
    sk.updateWorld();
    // 2.1: setup 2 + (1.5 - 1) = 2.5
    expect(sk.bones[0].a).toBeCloseTo(2.5, 4);
  });

  it('upgrades 3.8 curves to absolute 4.x curves', () => {
    const src = { skeleton: { spine: '3.8.99' }, bones: [{ name: 'root' }], skins: [],
      animations: { a: { bones: { root: { rotate: [{ angle: 10, curve: 0.25, c3: 0.75 }, { time: 2, angle: 30 }] } } } } };
    const k = importJson(src).doc.animations!.a.bones!.root.rotate![0];
    expect(k.curve).toEqual([0.5, 10, 1.5, 30]);
  });

  it('unwraps pre-4.0 rotations to the short way', () => {
    const src = { skeleton: { spine: '3.7.94' }, bones: [{ name: 'root' }],
      animations: { a: { bones: { root: { rotate: [{ time: 0, angle: 170 }, { time: 1, angle: -170 }] } } } } };
    const keys = importJson(src).doc.animations!.a.bones!.root.rotate!;
    expect(keys[1].value).toBeCloseTo(190);
  });
});

describe('2.1.27 binary', () => {
  it('round-trips through .skel bytes', () => {
    const doc = fixture();
    delete (doc.bones[5] as any).inherit;
    const { json } = exportJson(doc, '2.1');
    const bytes = writeSkel21(json, { nonessential: true });
    expect(isSkel21(bytes)).toBe(true);
    const back = readSkel21(bytes);
    expect(back.skeleton.spine).toBe('2.1.27');
    expect(back.bones.map((b: any) => b.name)).toEqual(json.bones.map((b: any) => b.name));
    expect(back.skins.default.arm.arm.vertices).toHaveLength(json.skins.default.arm.arm.vertices.length);
    expect(back.animations.walk.events[0].name).toBe('step');
    // Writing what we read gives the same bytes.
    expect(writeSkel21(back, { nonessential: true })).toEqual(bytes);
    expectSamePose(doc, importJson(back).doc, 1.5);
  });

  it('handles non-ASCII names', () => {
    const json = { skeleton: {}, bones: [{ name: '뿌리' }], slots: [{ name: '몸', bone: '뿌리' }], skins: { default: {} }, animations: {} };
    const back = readSkel21(writeSkel21(json));
    expect(back.bones[0].name).toBe('뿌리');
    expect(back.slots[0].name).toBe('몸');
  });
});

describe('atlas', () => {
  it('packs without overlap and parses both layouts back', () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ name: `img${i}`, w: 20 + ((i * 37) % 90), h: 15 + ((i * 53) % 120) }));
    const res = pack(items, { max: 512 });
    for (const a of res.rects) for (const b of res.rects) {
      if (a === b || a.page !== b.page) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
    for (const style of ['4', '2'] as const) {
      const parsed = parseAtlas(atlasText(res.pages.map((_, i) => `p${i}.png`), res, style));
      expect(parsed.pages).toHaveLength(res.pages.length);
      expect(parsed.regions).toHaveLength(items.length);
      const r = parsed.regions.find((q) => q.name === 'img7')!, o = res.rects.find((q) => q.name === 'img7')!;
      expect([r.x, r.y, r.w, r.h]).toEqual([o.x, o.y, o.w, o.h]);
      expect(parsed.pages[r.page].w).toBe(res.pages[o.page].w);
    }
  });

  it('reads rotated, trimmed regions', () => {
    const a = parseAtlas('\nx.png\nsize: 64,64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nhead\n  rotate: true\n  xy: 2, 4\n  size: 10, 20\n  orig: 14, 24\n  offset: 1, 3\n  index: -1\n');
    const r = a.regions[0];
    expect(r).toMatchObject({ name: 'head', degrees: 90, x: 2, y: 4, w: 10, h: 20, origW: 14, origH: 24, offX: 1, offY: 3 });
    const d = regionDraw(r);
    // Top-left of the page rect lands at the image's top-right corner of the trimmed area.
    const [ma, mb, mc, md, me, mf] = d.m;
    expect([ma * 0 + mc * 0 + me, mb * 0 + md * 0 + mf]).toEqual([11, 1]);
  });
});

describe('zip', () => {
  it('round-trips files', async () => {
    const z = zip({ 'a.txt': 'hello', 'dir/b.bin': new Uint8Array([1, 2, 3]), '한글.json': '{}' });
    const out = await unzip(z);
    expect(new TextDecoder().decode(out['a.txt'])).toBe('hello');
    expect([...out['dir/b.bin']]).toEqual([1, 2, 3]);
    expect(out['한글.json']).toBeDefined();
  });

  it('reads deflate entries', async () => {
    const data = new TextEncoder().encode('spine '.repeat(500));
    const cs = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const comp = new Uint8Array(await new Response(cs).arrayBuffer());
    const z = zip({ 'x.txt': comp });
    // Patch the method fields to 8 (deflate) and the uncompressed size.
    const dv = new DataView(z.buffer);
    dv.setUint16(8, 8, true); dv.setUint32(22, data.length, true);
    const cd = z.length - 22 - (46 + 5);
    dv.setUint16(cd + 10, 8, true); dv.setUint32(cd + 24, data.length, true);
    const out = await unzip(z);
    expect(new TextDecoder().decode(out['x.txt'])).toBe('spine '.repeat(500));
  });
});

describe('Darkest Dungeon', () => {
  it('plans one skel/atlas/png per animation and reads them back', () => {
    const doc = fixture();
    delete (doc.bones[5] as any).inherit;
    doc.animations!.idle = { bones: { hip: { translate: [{ time: 0 }, { time: 1, y: 3 }] } } };
    const sizes = new Map([['body', { w: 60, h: 80 }], ['arm', { w: 40, h: 10 }], ['head', { w: 40, h: 40 }], ['head2', { w: 44, h: 40 }]]);
    const plan = planDD(doc, 'Paladin', sizes, { palettes: ['A', 'B'] });
    expect(Object.keys(plan.files).sort()).toEqual([
      'heroes/paladin/anim/paladin.sprite.idle.atlas', 'heroes/paladin/anim/paladin.sprite.idle.skel',
      'heroes/paladin/anim/paladin.sprite.walk.atlas', 'heroes/paladin/anim/paladin.sprite.walk.skel',
    ]);
    expect(plan.pngPaths).toContain('heroes/paladin/paladin_B/anim/paladin.sprite.walk.png');
    const skel = readSkel21(plan.files['heroes/paladin/anim/paladin.sprite.walk.skel'] as Uint8Array);
    expect(Object.keys(skel.animations)).toEqual(['walk']);
    expect(skel.skeleton.width).toBeGreaterThan(0);
    const bin: Record<string, Uint8Array> = {};
    for (const [p, v] of Object.entries(plan.files)) bin[p] = typeof v === 'string' ? new TextEncoder().encode(v) : v;
    const { doc: merged, atlases } = readDD(bin);
    expect(Object.keys(merged.animations!).sort()).toEqual(['idle', 'walk']);
    expect(atlases).toHaveLength(2);
  });
});
