// Debug helper: compares readSkel(x.skel) with x.json for every sample and prints differences.
import { readFileSync, readdirSync } from 'node:fs';
import { readSkel } from '../src/io/binary';
import { importJson } from '../src/io/versions';

const root = process.argv[2] ?? '/home/claude/samples';
const only = process.argv[3];
const DEFAULTS: Record<string, unknown> = { scaleX: 1, scaleY: 1, mix: 1, mixRotate: 1, mixX: 1, mixY: 1, mixScaleX: 1, mixScaleY: 1, mixShearY: 1,
  color: 'ffffffff', inherit: 'normal', blend: 'normal', bendPositive: true, x: 0, y: 0, rotation: 0, shearX: 0, shearY: 0, length: 0,
  skin: false, compress: false, stretch: false, uniform: false, softness: 0, order: 0, int: 0, float: 0, offset: 0, value: 0, angle: 0, time: 0, position: 0, positionMode: 'percent', spacingMode: 'length', rotateMode: 'tangent', spacing: 0 };

function diff(a: any, b: any, path: string, out: string[]) {
  if (out.length > 25) return;
  if (typeof a === 'number' || typeof b === 'number') { const d = /\.scale\.\d+\.[xy]$/.test(path) ? 1 : 0; if (a === undefined) a = d; if (b === undefined) b = d; }
  if (typeof a === 'number' && typeof b === 'number') { const tol = path.includes('.curve') ? 0.6 : 0.011; if (Math.abs(a - b) > tol + 1e-3 * Math.abs(a)) out.push(`${path}: ${a} != ${b}`); return; }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[k], y = b[k];
      if (k === 'color' && /\.bones\.\d+$|\.attachments\./.test(path)) continue;
      if (k === 'bendPositive' && a.bones?.length === 1) continue;
      if (k === 'deform' && Array.isArray(x) && Array.isArray(y)) { diffDeform(x, y, `${path}.deform`, out); continue; }
      if (x === undefined && y !== undefined && (DEFAULTS[k] === y || (typeof y === 'string' && y.toLowerCase() === DEFAULTS[k]))) continue;
      if (y === undefined && x !== undefined && (DEFAULTS[k] === x || (typeof x === 'string' && x.toLowerCase() === DEFAULTS[k]))) continue;
      diff(x, y, `${path}.${k}`, out);
    }
    return;
  }
  if (typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()) return;
  if (a !== b) out.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} != ${JSON.stringify(b)?.slice(0, 80)}`);
}

function diffDeform(a: any[], b: any[], path: string, out: string[]) {
  if (a.length !== b.length) { out.push(`${path}: ${a.length} keys != ${b.length}`); return; }
  a.forEach((k, i) => {
    const ex = (q: any) => { const r: number[] = []; (q.vertices ?? []).forEach((v: number, j: number) => { r[(q.offset ?? 0) + j] = v; }); return r; };
    const p = ex(k), q = ex(b[i]);
    for (let j = 0; j < Math.max(p.length, q.length); j++) if (Math.abs((p[j] ?? 0) - (q[j] ?? 0)) > 0.011) { out.push(`${path}.${i}[${j}]: ${p[j]} != ${q[j]}`); return; }
    if (Math.abs((k.time ?? 0) - (b[i].time ?? 0)) > 1e-3) out.push(`${path}.${i}.time`);
  });
}

for (const v of readdirSync(root)) for (const f of readdirSync(`${root}/${v}`)) {
  if (!f.endsWith('.skel')) continue;
  if (only && !`${v}/${f}`.includes(only)) continue;
  const base = f.slice(0, -5);
  try {
    const fromBin = importJson(readSkel(new Uint8Array(readFileSync(`${root}/${v}/${f}`)))).doc as any;
    const fromJson = importJson(JSON.parse(readFileSync(`${root}/${v}/${base}.json`, 'utf8'))).doc as any;
    delete fromBin.skeleton; delete fromJson.skeleton;
    const out: string[] = [];
    diff(fromJson, fromBin, '', out);
    console.log(`${v}/${base}: ${out.length ? out.length + ' diffs' : 'OK'}`);
    for (const l of out.slice(0, 8)) console.log('   ', l);
  } catch (e: any) { console.log(`${v}/${base}: ERROR ${e.message}`); console.log(e.stack.split('\n').slice(1, 4).join('\n')); }
}
