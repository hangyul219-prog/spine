// Extra atlas scales: what the export dialog accepts, and the names each scale's files get.
import { describe, expect, it } from 'vitest';
import { parseScales, scaleSuffix } from '../src/model/scales';
import { atlasText, pack, parseAtlas } from '../src/io/atlas';

describe('extra atlas scales', () => {
  it('reads numbers and percents, once each, without the main scale', () => {
    expect(parseScales('0.5, 25%  0.5 ; @0.75x')).toEqual({ scales: [0.5, 0.25, 0.75], bad: [] });
    expect(parseScales('1, 0.5', 1).scales).toEqual([0.5]);
    expect(parseScales('0.5', 0.5).scales).toEqual([]);
    expect(parseScales('2, abc, 0.01, 0.5')).toEqual({ scales: [0.5], bad: ['2', 'abc', '0.01'] });
    expect(parseScales('').scales).toEqual([]);
  });

  it('names files the way the packer does', () => {
    expect(scaleSuffix(0.5)).toBe('@0.5x');
    expect(scaleSuffix(0.25)).toBe('@0.25x');
    expect(scaleSuffix(1 / 3)).toBe('@0.333x');
  });

  it('a half-size atlas lists the same regions at half the pixels', () => {
    const full = pack([{ name: 'a', w: 40, h: 20 }, { name: 'b', w: 10, h: 30 }], { padding: 2 });
    const half = pack([{ name: 'a', w: 20, h: 10 }, { name: 'b', w: 5, h: 15 }], { padding: 2 });
    const A = parseAtlas(atlasText(['x.png'], full, '4', {})), B = parseAtlas(atlasText(['x@0.5x.png'], half, '4', {}));
    expect(B.regions.map((r) => r.name).sort()).toEqual(A.regions.map((r) => r.name).sort());
    for (const r of B.regions) { const f = A.regions.find((q) => q.name === r.name)!; expect([r.origW * 2, r.origH * 2]).toEqual([f.origW, f.origH]); }
    expect(B.pages[0].name).toBe('x@0.5x.png');
  });
});
