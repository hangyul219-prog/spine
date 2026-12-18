import { describe, expect, it } from 'vitest';
import { josa, ro } from '../src/model/korean';
import { skeletonBounds } from '../src/io/dd';
import { newDoc } from '../src/model/doc';

describe('Korean particles', () => {
  it('picks the right particle for Hangul, digits and English names', () => {
    expect(josa('가슴', '을', '를')).toBe('을');
    expect(josa('머리', '을', '를')).toBe('를');
    expect(josa('body', '을', '를')).toBe('를');
    expect(josa('chest', '을', '를')).toBe('를');
    expect(josa('arm', '을', '를')).toBe('을');
    expect(ro('arm')).toBe('으로');
    expect(ro('tail')).toBe('로');
    expect(ro('4.3')).toBe('으로');
    expect(ro('4.2')).toBe('로');
    expect(ro('2.1')).toBe('로');
  });
});

describe('setup bounds', () => {
  it('measures only the setup pose when asked', () => {
    const doc = newDoc();
    doc.slots = [{ name: 's', bone: 'root', attachment: 'a' }];
    doc.skins = [{ name: 'default', attachments: { s: { a: { x: 10, y: 20, width: 40, height: 30 } as any } } }];
    doc.animations = { move: { bones: { root: { translate: [{ x: 0, y: 0 }, { time: 1, x: 500, y: 0 }] } } } };
    const b = skeletonBounds(doc, 0, false);
    expect(b.x).toBeCloseTo(-10, 4); expect(b.y).toBeCloseTo(5, 4); expect(b.width).toBeCloseTo(40, 4); expect(b.height).toBeCloseTo(30, 4);
    expect(skeletonBounds(doc).width).toBeGreaterThan(400);
  });
});
