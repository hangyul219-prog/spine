// Skin placeholders: a slot and name that other skins fill but this one leaves empty is a gap, unless default covers it.
import { describe, expect, it } from 'vitest';
import { placeholderSkins, skinGaps } from '../src/model/skins';
import type { SpineDoc } from '../src/model/doc';

const r = { type: 'region', width: 1, height: 1 } as any;
const doc = {
  skeleton: {}, bones: [{ name: 'root' }], slots: [],
  skins: [
    { name: 'default', attachments: { body: { body: r } } },
    { name: 'knight', attachments: { weapon: { weapon: r }, helm: { helm: r }, body: { body: r } } },
    { name: 'thief', attachments: { weapon: { weapon: r } } },
    { name: 'empty', attachments: {} },
  ],
} as unknown as SpineDoc;

describe('skin gaps', () => {
  it('lists what other skins fill and this one does not, skipping what default covers', () => {
    const g = skinGaps(doc);
    expect(g.get('knight')).toEqual([]);
    expect(g.get('thief')).toEqual([{ slot: 'helm', key: 'helm' }]);
    expect(g.get('empty')!.map((x) => x.slot).sort()).toEqual(['helm', 'weapon']);
    expect(g.has('default')).toBe(false);
  });

  it('says which skins fill one placeholder', () => {
    expect(placeholderSkins(doc, 'weapon', 'weapon')).toEqual({ filled: ['knight', 'thief'], empty: ['empty'] });
    expect(placeholderSkins(doc, 'body', 'body')).toEqual({ filled: ['default', 'knight'], empty: [] });
  });
});
