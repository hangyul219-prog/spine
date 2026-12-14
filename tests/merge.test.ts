// Importing another file's animations onto the open character: keep what has a target here, add events, rename clashes.
import { describe, expect, it } from 'vitest';
import { mergeAnimations } from '../src/model/merge';
import type { SpineDoc } from '../src/model/doc';

const mesh = (n: number) => ({ type: 'mesh', uvs: new Array(n * 2).fill(0), vertices: new Array(n * 2).fill(0), triangles: [], hull: n });

describe('mergeAnimations', () => {
  it('copies animations, drops what has nothing to move, and brings events', () => {
    const dst = {
      skeleton: {}, bones: [{ name: 'root' }, { name: 'arm', parent: 'root' }],
      slots: [{ name: 'arm', bone: 'arm' }], ik: [{ name: 'reach', bones: ['arm'], target: 'root' }],
      skins: [{ name: 'default', attachments: { arm: { arm: mesh(4) } } }],
      animations: { walk: {} },
    } as unknown as SpineDoc;
    const src = {
      skeleton: {}, bones: [{ name: 'root' }, { name: 'arm', parent: 'root' }, { name: 'tail', parent: 'root' }],
      slots: [{ name: 'arm', bone: 'arm' }, { name: 'tail', bone: 'tail' }],
      skins: [{ name: 'default', attachments: { arm: { arm: mesh(4) }, tail: { tail: mesh(3) } } }],
      events: { step: { int: 2 } },
      animations: {
        walk: {
          bones: { arm: { rotate: [{ value: 10 }] }, tail: { rotate: [{ value: 5 }] } },
          slots: { tail: { rgba: [{ color: 'ff0000ff' }] } },
          ik: { reach: [{ mix: 0.5 }], gone: [{ mix: 1 }] },
          attachments: { default: { arm: { arm: { deform: [{ time: 0 }] } }, tail: { tail: { deform: [{ time: 0 }] } } } },
          drawOrder: [{ time: 0, offsets: [{ slot: 'tail', offset: 1 }] }],
          events: [{ time: 0.2, name: 'step' }],
        },
        wave: { bones: { arm: { rotate: [{ value: 30 }] } } },
      },
    } as unknown as SpineDoc;
    const r = mergeAnimations(dst, src);
    expect(r.added).toEqual([{ from: 'walk', to: 'walk2' }, { from: 'wave', to: 'wave' }]);
    const w = dst.animations!.walk2;
    expect(Object.keys(w.bones!)).toEqual(['arm']);
    expect(w.slots).toBeUndefined();
    expect(Object.keys(w.ik!)).toEqual(['reach']);
    expect(Object.keys(w.attachments!.default)).toEqual(['arm']);
    expect(w.drawOrder).toBeUndefined();
    expect(w.events).toHaveLength(1);
    expect(dst.events).toEqual({ step: { int: 2 } });
    expect(r.skipped.sort()).toEqual(['IK gone', '그리는 순서', '메시 tail/tail', '뼈 tail', '슬롯 tail'].sort());
    // The source is left alone.
    expect(Object.keys(src.animations!.walk.bones!)).toEqual(['arm', 'tail']);
  });
});
