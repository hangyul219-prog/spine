// Writes an example character to examples/<name>/: its images, a project file for the editor,
// exports for every Spine version (JSON and .skel, with atlas), a Darkest Dungeon hero folder and preview sheets.
// Run: npx vite-node scripts/build-example.ts   (CHAR=heroine for the shieldmaiden, written to examples/heroine/)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as mercenary from '../examples/mercenary';
import * as heroine from '../examples/heroine';
import type { Picture } from '../examples/paint';
import { EXPORT_VERSIONS, exportJson } from '../src/io/versions';
import { writeSkel, SKEL_VERSIONS } from '../src/io/binary';
import { atlasText, pack } from '../src/io/atlas';
import { planDD, usedImages } from '../src/io/dd';
import { zip } from '../src/io/zip';
import { animationDuration } from '../src/pose/skeleton';
import { blit, encodePng, render, strip } from './raster';

const NAME = process.env.CHAR === 'heroine' ? 'heroine' : 'mercenary';
const SKINS = NAME === 'heroine' ? ['ember', 'raven'] : ['knight', 'veteran'];
const TALL = NAME === 'heroine' ? 380 : 300;
const OUT = new URL(`../examples/${NAME}/`, import.meta.url).pathname;
rmSync(OUT, { recursive: true, force: true });
const put = (path: string, data: Uint8Array | string) => { mkdirSync(dirname(OUT + path), { recursive: true }); writeFileSync(OUT + path, data); };

const doc = NAME === 'heroine' ? heroine.buildHeroine() : mercenary.buildMercenary();
const pics = NAME === 'heroine' ? heroine.pictures() : mercenary.pictures();
for (const [n, p] of pics) put(`images/${n}.png`, encodePng(p));

const project: Record<string, Uint8Array | string> = {
  'project.json': JSON.stringify({ app: 'spine-studio', version: 1, name: NAME }),
  'skeleton.json': JSON.stringify(doc, null, 1),
};
for (const [n, p] of pics) project[`images/${n}.png`] = encodePng(p);
put(`${NAME}.spinestudio`, zip(project));

function atlas(style: '4' | '2') {
  const names = usedImages(doc);
  const res = pack(names.map((n) => ({ name: n, w: pics.get(n)!.w, h: pics.get(n)!.h })), { max: 2048, padding: 2 });
  const pages = res.pages.map((pg) => ({ w: pg.w, h: pg.h, rgba: new Uint8Array(pg.w * pg.h * 4) } as Picture));
  for (const r of res.rects) blit(pages[r.page], pics.get(r.name)!, r.x, r.y);
  return { res, pages };
}
const a4 = atlas('4');
for (const v of EXPORT_VERSIONS) {
  const { json, warnings } = exportJson(doc, v);
  const dir = `export/${v}/`;
  put(`${dir}${NAME}.json`, JSON.stringify(json, null, 1));
  if ((SKEL_VERSIONS as readonly string[]).includes(v)) put(`${dir}${NAME}.skel`, writeSkel(json, v));
  const pageNames = a4.pages.map((_, i) => (i ? `${NAME}_${i + 1}.png` : `${NAME}.png`));
  put(`${dir}${NAME}.atlas`, atlasText(pageNames, a4.res, v.startsWith('4') ? '4' : '2'));
  a4.pages.forEach((pg, i) => put(dir + pageNames[i], encodePng(pg)));
  if (warnings.length) put(`${dir}notes.txt`, warnings.join('\n') + '\n');
}

const plan = planDD(doc, NAME, new Map([...pics].map(([n, p]) => [n, { w: p.w, h: p.h }])), { palettes: ['A'] });
const sheet: Picture = { w: plan.packed.pages[0].w, h: plan.packed.pages[0].h, rgba: new Uint8Array(plan.packed.pages[0].w * plan.packed.pages[0].h * 4) };
for (const r of plan.packed.rects) blit(sheet, pics.get(r.name)!, r.x, r.y);
for (const [p, data] of Object.entries(plan.files)) put(`darkest-dungeon/${p}`, data);
for (const p of plan.pngPaths) put(`darkest-dungeon/${p}`, encodePng(sheet));
if (plan.warnings.length) put('darkest-dungeon/notes.txt', plan.warnings.join('\n') + '\n');

put('preview/setup.png', encodePng(strip([...SKINS.map((k) => render(doc, pics, null, 0, 260, TALL, 110, 20, k))])));
for (const a of Object.keys(doc.animations!)) {
  const d = animationDuration(doc.animations![a]);
  put(`preview/${a}.png`, encodePng(strip([0, 0.2, 0.4, 0.6, 0.8].map((f) => render(doc, pics, a, d * f, 220, TALL - 30, 90, 10, SKINS[0])))));
}
console.log('wrote', OUT);
