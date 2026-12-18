import { describe, expect, it } from 'vitest';
import { folderGroups, inFolder, splitFolder } from '../src/model/folders';
import { importJson, exportJson } from '../src/io/versions';
import { renameAnimation } from '../src/model/ops';

describe('Spine name folders', () => {
  it('splits names at the last slash and groups them, top level first', () => {
    expect(splitFolder('combat/melee/slash')).toEqual({ folder: 'combat/melee', leaf: 'slash' });
    expect(splitFolder('idle')).toEqual({ folder: '', leaf: 'idle' });
    const g = folderGroups(['combat/attack', 'idle', 'combat/defend', 'emote/wave', 'walk']);
    expect(g.map((x) => x.folder)).toEqual(['', 'combat', 'emote']);
    expect(g[0].items.map((x) => x.name)).toEqual(['idle', 'walk']);
    expect(g[1].items.map((x) => x.leaf)).toEqual(['attack', 'defend']);
    expect(folderGroups(['a', 'b'])).toHaveLength(1);
  });

  it('moves a name into a folder and back out', () => {
    expect(inFolder('attack', 'combat')).toBe('combat/attack');
    expect(inFolder('combat/attack', ' /skills/fire/ ')).toBe('skills/fire/attack');
    expect(inFolder('combat/attack', '')).toBe('attack');
  });

  it('keeps folders through a move, export and reimport, with keys and references', () => {
    const src = {
      skeleton: { spine: '4.2.43' },
      bones: [{ name: 'root' }, { name: 'arm', parent: 'root' }],
      animations: { attack: { bones: { arm: { rotate: [{ value: 0 }, { time: 0.5, value: 40 }] } } }, idle: {} },
    };
    const doc: any = importJson(src).doc;
    renameAnimation(doc, 'attack', inFolder('attack', 'combat'));
    for (const v of ['4.2', '4.3', '3.8'] as const) {
      const back: any = importJson(exportJson(doc, v).json).doc;
      expect(Object.keys(back.animations)).toContain('combat/attack');
      expect(back.animations['combat/attack'].bones.arm.rotate).toHaveLength(2);
    }
  });
});
