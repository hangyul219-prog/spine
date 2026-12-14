// Renders a contact sheet of the example: setup pose plus a few frames of each animation.
import { writeFileSync } from 'node:fs';
import { buildMercenary, pictures } from '../examples/mercenary';
import { animationDuration } from '../src/pose/skeleton';
import { encodePng, render, strip } from './raster';
const doc = buildMercenary(), pics = pictures();
const outDir = process.argv[2] ?? '/tmp';
const rows = [strip([render(doc, pics, null, 0, 260, 300, 110, 20, 'knight'), render(doc, pics, null, 0, 260, 300, 110, 20, 'veteran')])];
for (const a of Object.keys(doc.animations!)) {
  const d = animationDuration(doc.animations![a]);
  rows.push(strip([0, 0.2, 0.4, 0.6, 0.8].map((f) => render(doc, pics, a, d * f, 200, 260, 80, 10, 'knight'))));
  writeFileSync(`${outDir}/preview-${a}.png`, encodePng(rows[rows.length - 1]));
}
writeFileSync(`${outDir}/preview-setup.png`, encodePng(rows[0]));
console.log('ok', Object.keys(doc.animations!).join(' '));
