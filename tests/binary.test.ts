import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expectSameDoc } from './helpers';
import { exportJson, importJson } from '../src/io/versions';
import { readSkel, skelVersion, writeSkel, SKEL_VERSIONS } from '../src/io/binary';

// Esoteric's example projects exported by each editor version (not kept in the repo).
const ROOT = process.env.SPINE_SAMPLES ?? '/home/claude/samples';
const samples: { v: string; name: string; dir: string }[] = existsSync(ROOT)
  ? readdirSync(ROOT).flatMap((v) => readdirSync(`${ROOT}/${v}`).filter((f) => f.endsWith('.skel')).map((f) => ({ v, name: f.slice(0, -5), dir: `${ROOT}/${v}` })))
  : [];

const bytes = (path: string) => new Uint8Array(readFileSync(path));

describe.skipIf(!samples.length)('binary .skel against the official examples', () => {
  for (const s of samples) {
    it(`${s.v} ${s.name}: reads the .skel the same as the .json`, () => {
      const bin = bytes(`${s.dir}/${s.name}.skel`);
      expect(skelVersion(bin)?.startsWith(s.v)).toBe(true);
      const fromBin = importJson(readSkel(bin)).doc;
      const fromJson = importJson(JSON.parse(readFileSync(`${s.dir}/${s.name}.json`, 'utf8'))).doc;
      // The editor rounds JSON numbers to two decimals and the .skel keeps full floats, hence the room.
      expectSameDoc(fromJson, fromBin, 2.5, `${s.v}/${s.name}`);
    });

    it(`${s.v} ${s.name}: writes back a .skel that reads the same`, () => {
      const first = readSkel(bytes(`${s.dir}/${s.name}.skel`));
      const again = readSkel(writeSkel(first, s.v));
      delete first.skeleton.hash; delete again.skeleton.hash;
      expect(again).toEqual(first);
    });
  }

  it('converts every example to every binary version and keeps the pose', () => {
    for (const s of samples.filter((x) => x.v === '4.2')) {
      const doc = importJson(readSkel(bytes(`${s.dir}/${s.name}.skel`))).doc;
      for (const target of ['4.1', '4.0', '3.8', '3.7'] as const) {
        const { json } = exportJson(doc, target);
        let bin: Uint8Array;
        try { bin = writeSkel(json, target); } catch (e: any) { throw new Error(`${s.name} → ${target}: ${e.message}`); }
        expect(skelVersion(bin)?.startsWith(target)).toBe(true);
        const back = importJson(readSkel(bin)).doc;
        // Physics exists only in 4.2, so the celestial circus is compared as far as it can go.
        if (s.name.startsWith('celestial')) { expect(back.bones.length).toBe(doc.bones.length); continue; }
        expectSameDoc(doc, back, target.startsWith('3') ? 2 : 0.05, `${s.name} → ${target}`);
      }
    }
  });
});

describe('binary versions', () => {
  it('lists every version it can write', () => {
    expect(SKEL_VERSIONS).toEqual(expect.arrayContaining(['4.2', '4.1', '4.0', '3.8', '3.7', '2.1']));
  });
});
