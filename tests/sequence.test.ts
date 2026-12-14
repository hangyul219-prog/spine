// Sequences (flip-book attachments): frame choice in every mode against the official runtime, finding frames by
// image name, and baking into per-frame attachments for versions without sequences.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { importJson, exportJson } from '../src/io/versions';
import { Skeleton, applyAnimation } from '../src/pose/skeleton';
import { buildAnimations } from '../src/pose/animation';
import { AnimationState, AnimationStateData } from '../src/pose/state';
import { findFrames, seqPath, SEQ_MODES } from '../src/model/sequence';
import { usedImages } from '../src/io/dd';
import { readSkel, writeSkel } from '../src/io/binary';

const REF = new URL('../.ref/spine-core/index.ts', import.meta.url).pathname;

function json() {
  const seqKeys = [
    { mode: 'loop', delay: 0.1 },
    { time: 0.8, mode: 'pingpong', index: 1, delay: 0.05 },
    { time: 1.3, mode: 'onceReverse' },
    { time: 1.7, mode: 'loopReverse', index: 2, delay: 0.1 },
    { time: 2.2, mode: 'pingpongReverse', delay: 0.07 },
    { time: 2.9, mode: 'hold', index: 3 },
    { time: 3.1, mode: 'once', delay: 0.2 },
  ];
  return {
    skeleton: { spine: '4.2.43' },
    bones: [{ name: 'root' }],
    slots: [{ name: 'fx', bone: 'root', attachment: 'fire' }, { name: 'other', bone: 'root', attachment: 'fire' }],
    skins: [{ name: 'default', attachments: {
      fx: { fire: { path: 'fire_', width: 40, height: 60, sequence: { count: 5, start: 1, digits: 2, setup: 2 } }, still: { width: 10, height: 10 } },
      other: { fire: { path: 'fire_', width: 40, height: 60, sequence: { count: 5, start: 1, digits: 2 } } },
    } }],
    animations: {
      a: {
        slots: { fx: { attachment: [{ time: 2.5, name: 'still' }, { time: 2.6, name: 'fire' }] } },
        attachments: { default: { fx: { fire: { sequence: seqKeys } } } },
      },
    },
  };
}

describe('sequences', () => {
  it('names frames as the runtime does and finds them among images', () => {
    expect(seqPath('fire_', { count: 5, start: 1, digits: 2 }, 0)).toBe('fire_01');
    expect(seqPath('fx/smoke', { count: 12, start: 0, digits: 0 }, 11)).toBe('fx/smoke11');
    const imgs = ['fire_01', 'fire_02', 'fire_03', 'fire_04', 'fire_07', 'head'];
    expect(findFrames('fire_02', imgs)).toEqual({ base: 'fire_', start: 1, digits: 2, count: 4, setup: 1 });
    expect(findFrames('fire', imgs)).toEqual({ base: 'fire_', start: 1, digits: 2, count: 4, setup: 0 });
    expect(findFrames('smoke1', ['smoke1', 'smoke2', 'smoke3'])).toEqual({ base: 'smoke', start: 1, digits: 0, count: 3, setup: 0 });
    expect(findFrames('head', imgs)).toBeNull();
    expect(SEQ_MODES.length).toBe(7);
  });

  it('lists every frame image for the atlas', () => {
    const doc = importJson(json()).doc;
    expect(usedImages(doc).filter((n) => n.startsWith('fire_')).sort()).toEqual(['fire_01', 'fire_02', 'fire_03', 'fire_04', 'fire_05']);
  });

  it('keeps sequences and their keys through 4.1 and 4.2 JSON and binary', () => {
    const doc = importJson(json()).doc;
    for (const v of ['4.1', '4.2'] as const) {
      const out = exportJson(doc, v).json;
      for (const back of [out, readSkel(writeSkel(out, v))]) {
        const d = importJson(back).doc;
        const fire: any = d.skins!.find((k) => k.name === 'default')!.attachments!.fx.fire;
        expect(fire.sequence).toMatchObject({ count: 5, digits: 2, setup: 2 });
        const keys: any[] = (d.animations!.a.attachments as any).default.fx.fire.sequence;
        expect(keys.map((k) => k.mode ?? 'hold')).toEqual(['loop', 'pingpong', 'onceReverse', 'loopReverse', 'pingpongReverse', 'hold', 'once']);
      }
    }
  });

  it('bakes into per-frame attachments and attachment keys for 4.0 and older', () => {
    const doc = importJson(json()).doc;
    for (const v of ['4.0', '3.8', '2.1'] as const) {
      const { json: out, warnings } = exportJson(doc, v);
      const skins: any = Array.isArray(out.skins) ? out.skins.find((s: any) => s.name === 'default').attachments : out.skins.default;
      expect(Object.keys(skins.fx).sort()).toEqual(['fire_01', 'fire_02', 'fire_03', 'fire_04', 'fire_05', 'still']);
      expect(out.slots.find((s: any) => s.name === 'fx').attachment).toBe('fire_03'); // setup frame 2
      // Re-read the baked file and compare the frame shown with the sequence version, frame by frame.
      const back = importJson(out).doc, a = new Skeleton(doc), b = new Skeleton(back);
      // Sampled just off the key times: exactly on one, float32 key times can tip either way by a millionth of a second.
      for (let f = 0; f < 3.1 * 30; f++) { // within the animation; past its end the runtime holds the last time
        const t = f / 30 + 0.001;
        applyAnimation(a, doc.animations!.a, t); applyAnimation(b, back.animations!.a, t);
        const sa = a.slotByName.get('fx')!, sb = b.slotByName.get('fx')!;
        const att: any = a.attachment(sa);
        const want = att?.sequence ? seqPath(att.path, att.sequence, sa.sequenceIndex === -1 ? att.sequence.setup ?? 0 : Math.min(sa.sequenceIndex, att.sequence.count - 1)) : sa.attachmentName;
        expect(sb.attachmentName, `${v} at frame ${f}`).toBe(want);
      }
      expect(warnings.join(' ')).toContain('시퀀스');
    }
  });
});

describe.skipIf(!existsSync(REF))('sequence timeline matches the official runtime', () => {
  it('gives the same frame in every mode, through the track player and the editor pose', async () => {
    const spine: any = await import(/* @vite-ignore */ REF);
    const src = json();
    let atlas = 'page.png\nsize:256,256\nfilter:Linear,Linear\n';
    for (let i = 1; i <= 5; i++) atlas += `fire_0${i}\nbounds:${i * 40},0,40,60\n`;
    atlas += 'still\nbounds:0,100,10,10\n';
    const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(new spine.TextureAtlas(atlas))).readSkeletonData(JSON.stringify(src));
    const doc = importJson(src).doc;
    const rs = new spine.Skeleton(data), os = new Skeleton(doc), es = new Skeleton(doc);
    const ra = new spine.AnimationState(new spine.AnimationStateData(data)), oa = new AnimationState(new AnimationStateData(buildAnimations(os)));
    ra.setAnimation(0, 'a', true); oa.setAnimation(0, 'a', true);
    const dur = data.findAnimation('a').duration;
    for (let f = 0; f < 150; f++) {
      if (f) { ra.update(1 / 30); oa.update(1 / 30); }
      ra.apply(rs); oa.apply(os);
      for (const n of ['fx', 'other']) {
        const r = rs.findSlot(n), o = os.slotByName.get(n)!;
        expect(o.sequenceIndex, `${n} frame ${f}`).toBe(r.sequenceIndex);
        expect(o.attachmentName).toBe(r.attachment?.name ?? null);
      }
      const t = (f / 30) % dur;
      applyAnimation(es, doc.animations!.a, t);
      expect(es.slotByName.get('fx')!.sequenceIndex, `editor frame ${f}`).toBe(rs.findSlot('fx').sequenceIndex);
    }
  });
});
