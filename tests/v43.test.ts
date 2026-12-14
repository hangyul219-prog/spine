// Spine 4.3: the .skel and .json of the same official sample must load to the same document.
// Needs the official 4.3 samples in SPINE_SAMPLES/4.3; skipped otherwise.
import { existsSync, readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { readSkel, skelVersion } from '../src/io/binary';
import { exportJson, importJson } from '../src/io/versions';

const DIR = `${process.env.SPINE_SAMPLES ?? ''}/4.3`;
const ready = !!process.env.SPINE_SAMPLES && existsSync(`${DIR}/spineboy-pro.skel`);

const near = (v: any) => v === undefined || v === false || v === null || v === 'ffffffff' || v === '9b9b9bff'
  || (typeof v === 'number' && ([0, 1, 5000, 60, 100].includes(v) || Math.abs(v) < 1e-3));
function diff(a: any, b: any, p: string, out: string[]) {
  if ((a === undefined && near(b)) || (b === undefined && near(a))) return;
  if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > 0.01 * Math.max(1, Math.abs(a))) out.push(`${p}: ${a} vs ${b}`); return; }
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${p}.${k}`, out); return; }
  if (a !== b) out.push(`${p}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

describe.skipIf(!ready)('Spine 4.3 samples', () => {
  for (const n of ['spineboy-pro', 'celestial-circus-pro']) it(n, () => {
    const bytes = new Uint8Array(readFileSync(`${DIR}/${n}.skel`));
    expect(skelVersion(bytes)).toMatch(/^4\.3/);
    const bin = importJson(readSkel(bytes)).doc as any;
    const json = importJson(JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8'))).doc as any;
    const out: string[] = [];
    // Mesh vertices and deform keys are rounded in the JSON export; compare the structure and constraints.
    for (const k of ['bones', 'slots', 'ik', 'transform', 'path', 'physics', 'events']) diff(bin[k], json[k], k, out);
    expect(out).toEqual([]);
    expect(Object.keys(bin.animations)).toEqual(Object.keys(json.animations));
    expect(Object.keys(bin.skins[0].attachments)).toEqual(Object.keys(json.skins[0].attachments));
  });
});

const DIR42 = `${process.env.SPINE_SAMPLES ?? ''}/4.2`;
describe.skipIf(!process.env.SPINE_SAMPLES || !existsSync(`${DIR42}/spineboy-pro.json`))('export to 4.3 and back', () => {
  for (const n of ['spineboy-pro', 'raptor-pro', 'tank-pro', 'celestial-circus-pro', 'stretchyman-pro']) it(n, () => {
    const doc = importJson(JSON.parse(readFileSync(`${DIR42}/${n}.json`, 'utf8'))).doc as any;
    const { json } = exportJson(doc, '4.3');
    expect(Array.isArray(json.constraints)).toBe(true);
    const back = importJson(json);
    expect(back.warnings).toEqual([]);
    const out: string[] = [];
    // Constraints are compared by name; only the order they run in, across all kinds, has to survive.
    const byName = (l: any[] = []) => Object.fromEntries(l.map(({ order: _o, ...c }) => [c.name, c]));
    const runOrder = (d: any) => ['ik', 'transform', 'path', 'physics'].flatMap((t) => (d[t] ?? []).map((c: any, i: number) => ({ n: c.name, o: c.order ?? 0, i })))
      .sort((a, b) => a.o - b.o).map((c) => c.n);
    for (const k of ['bones', 'slots', 'skins', 'animations']) diff((back.doc as any)[k], doc[k], k, out);
    for (const k of ['ik', 'path', 'physics']) diff(byName((back.doc as any)[k]), byName(doc[k]), k, out);
    expect(out).toEqual([]);
    expect(runOrder(back.doc)).toEqual(runOrder(doc));
  });
});
