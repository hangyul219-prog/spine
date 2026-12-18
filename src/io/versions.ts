// Converts Spine JSON between editor versions. The editor works in 4.2; older files are upgraded on
// import and downgraded on export. Each step lists what the target version cannot hold.

import { parseColor, colorHex, SPINE_VERSION, type Key, type SpineDoc } from '../model/doc';
import { sample } from '../pose/curve';
import { bakeConstraints } from './bake';
import { bakeSequences } from '../model/sequence';

export type Ver = [number, number];
export const EXPORT_VERSIONS = ['4.3', '4.2', '4.1', '4.0', '3.8', '3.7', '3.6', '3.5', '3.4', '3.0', '2.1'] as const;
export type ExportVersion = (typeof EXPORT_VERSIONS)[number];
const FULL: Record<ExportVersion, string> = {
  '4.3': '4.3.00', '4.2': SPINE_VERSION, '4.1': '4.1.24', '4.0': '4.0.64', '3.8': '3.8.99', '3.7': '3.7.94', '3.6': '3.6.53',
  '3.5': '3.5.51', '3.4': '3.4.02', '3.0': '3.0.10', '2.1': '2.1.27',
};

export function parseVersion(s: unknown): Ver | null {
  const m = typeof s === 'string' ? /^(\d+)\.(\d+)/.exec(s) : null;
  return m ? [+m[1], +m[2]] : null;
}
const lt = (v: Ver, major: number, minor = 0) => v[0] < major || (v[0] === major && v[1] < minor);

/** Guesses a version for files that do not say (old exports omit skeleton.spine). */
export function detectVersion(src: any): Ver {
  const v = parseVersion(src?.skeleton?.spine);
  if (v) return v;
  const anims = Object.values(src?.animations ?? {}) as any[];
  const anyKey = (pred: (k: any) => boolean) => anims.some((a) => Object.values(a?.bones ?? {}).some((tl: any) => Object.values(tl ?? {}).some((ks: any) => Array.isArray(ks) && ks.some(pred))));
  if (anims.some((a) => a?.ffd) || (src?.bones ?? []).some((b: any) => 'inheritScale' in b || 'flipX' in b)) return [2, 1];
  if (anyKey((k) => 'angle' in k)) return Array.isArray(src?.skins) ? [3, 8] : [3, 7];
  if ((src?.physics ?? []).length || (src?.bones ?? []).some((b: any) => 'inherit' in b)) return [4, 2];
  if (anims.some((a) => a?.attachments)) return [4, 1];
  return Array.isArray(src?.skins) ? [4, 2] : [3, 7];
}

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const time = (k: Key) => k.time ?? 0;

/** Reads a pre-4.0 curve on key k as normalized [cx1, cy1, cx2, cy2], 'stepped' or undefined (linear). */
function oldCurve(k: any): number[] | 'stepped' | undefined {
  const c = k.curve;
  if (c === undefined || c === null) return undefined;
  if (c === 'stepped') return 'stepped';
  if (Array.isArray(c)) return c.length >= 4 ? c.slice(0, 4) : undefined;
  if (typeof c === 'number') return [c, k.c2 ?? 0, k.c3 ?? 1, k.c4 ?? 1];
  return undefined;
}

/**
 * Upgrades normalized curves on a key list to 4.x absolute curves.
 * `channels` reads each channel's value; percent=true makes cy values 0..1 (deform and similar).
 */
function upgradeCurves(keys: any[], channels: ((k: any) => number)[], percent = false) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], c = oldCurve(k), n = keys[i + 1];
    delete k.c2; delete k.c3; delete k.c4;
    if (c === 'stepped') { k.curve = 'stepped'; continue; }
    if (!c || !n) { delete k.curve; continue; }
    const t0 = time(k), t1 = time(n), out: number[] = [];
    const chs = percent ? [() => 0] : channels;
    for (const ch of chs) {
      const v0 = percent ? 0 : ch(k), v1 = percent ? 1 : ch(n);
      out.push(t0 + (t1 - t0) * c[0], v0 + (v1 - v0) * c[1], t0 + (t1 - t0) * c[2], v0 + (v1 - v0) * c[3]);
    }
    k.curve = out;
  }
}

/** Downgrades 4.x absolute curves to one normalized curve per key, using the channel that moves most. */
/** True when the curve of the channel that moves most also gives every other channel within a hair. */
function fits(k: any, n: any, c: number[], channels: ((k: any) => number)[]) {
  const t0 = time(k), t1 = time(n);
  let best = 0, bestD = -1;
  channels.forEach((ch, j) => { const d = Math.abs(ch(n) - ch(k)); if (d > bestD) { bestD = d; best = j; } });
  const vb0 = channels[best](k), vb1 = channels[best](n), dvb = vb1 - vb0;
  // A normalized curve can't move when both ends hold the same value.
  if (Math.abs(dvb) < 1e-6 && channels.some((_, j) => Math.abs(c[j * 4 + 1] - vb0) > 0.005 || Math.abs(c[j * 4 + 3] - vb0) > 0.005)) return false;
  for (let j = 0; j < channels.length; j++) {
    if (j === best) continue;
    const v0 = channels[j](k), v1 = channels[j](n), dv = v1 - v0;
    for (let q = 1; q < 8; q++) {
      const t = t0 + (t1 - t0) * q / 8;
      const exact = channelAt(t0, v0, t1, v1, c, j * 4, t);
      const shape = Math.abs(dvb) > 1e-9 ? (channelAt(t0, vb0, t1, vb1, c, best * 4, t) - vb0) / dvb : (t - t0) / (t1 - t0);
      if (Math.abs(v0 + shape * dv - exact) > Math.max(0.005, Math.abs(dv) * 0.002)) return false;
    }
  }
  return true;
}

const cubic = (a: number, b: number, c: number, d: number, s: number) => {
  const r = 1 - s;
  return r * r * r * a + 3 * r * r * s * b + 3 * r * s * s * c + s * s * s * d;
};
/** Bezier parameter where the curve's time reaches `t` (time is monotonic for Spine curves). */
function solveS(x0: number, x1: number, x2: number, x3: number, t: number) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (cubic(x0, x1, x2, x3, m) < t) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
/** Value of one channel of a 4.x curve at time t. */
function channelAt(t0: number, v0: number, t1: number, v1: number, c: number[], o: number, t: number) {
  const s = solveS(t0, c[o], c[o + 2], t1, t);
  return cubic(v0, c[o + 1], c[o + 3], v1, s);
}
/** De Casteljau split of one channel at time t: control points of the left and right halves. */
function splitChannel(t0: number, v0: number, t1: number, v1: number, c: number[], o: number, t: number) {
  const s = solveS(t0, c[o], c[o + 2], t1, t);
  const lerp = (a: number[], b: number[]) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  const p0 = [t0, v0], p1 = [c[o], c[o + 1]], p2 = [c[o + 2], c[o + 3]], p3 = [t1, v1];
  const a = lerp(p0, p1), b = lerp(p1, p2), e = lerp(p2, p3), f = lerp(a, b), g = lerp(b, e), m = lerp(f, g);
  return { left: [a[0], a[1], f[0], f[1]], right: [g[0], g[1], e[0], e[1]], value: m[1] };
}

/**
 * 4.x curves → 3.x normalized curves. 3.x has one curve per key, so when the channels of a key
 * (x and y, or the mixes) follow different curves the segment is split at its middle, exactly,
 * until one curve fits every channel. `fields` names the channels so split keys can be written.
 */
function downgradeCurves(keys: any[], channels: ((k: any) => number)[], style: '3.8' | 'array', percent = false, fields?: string[]) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], n = keys[i + 1], c = k.curve;
    if (c === 'stepped' || !Array.isArray(c) || !n) { if (c !== 'stepped') delete k.curve; continue; }
    const t0 = time(k), t1 = time(n), dt = t1 - t0 || 1;
    if (fields && channels.length && c.length >= channels.length * 4 && t1 - t0 > 1 / 240 && !fits(k, n, c, channels)) {
      const tm = (t0 + t1) / 2, mid: any = { time: tm }, left: number[] = [], right: number[] = [];
      channels.forEach((ch, j) => {
        const sp = splitChannel(t0, ch(k), t1, ch(n), c, j * 4, tm);
        mid[fields[j]] = sp.value; left.push(...sp.left); right.push(...sp.right);
      });
      for (const f of Object.keys(k)) if (!(f in mid) && f !== 'curve' && f !== 'time' && typeof k[f] !== 'number') mid[f] = k[f];
      k.curve = left; mid.curve = right;
      keys.splice(i + 1, 0, mid);
      i--;
      continue;
    }
    let best = 0, bestD = -1;
    const chs = percent ? [() => 0] : channels;
    chs.forEach((ch, j) => { const d = percent ? 1 : Math.abs(ch(n) - ch(k)); if (d > bestD && c.length >= j * 4 + 4) { bestD = d; best = j; } });
    const o = best * 4, v0 = percent ? 0 : chs[best](k), v1 = percent ? 1 : chs[best](n), dv = v1 - v0;
    const nx1 = (c[o] - t0) / dt, nx2 = (c[o + 2] - t0) / dt;
    const ny1 = Math.abs(dv) > 1e-9 ? (c[o + 1] - v0) / dv : nx1, ny2 = Math.abs(dv) > 1e-9 ? (c[o + 3] - v0) / dv : nx2;
    const norm = [nx1, ny1, nx2, ny2].map((v) => Math.round(v * 10000) / 10000);
    if (style === 'array') k.curve = norm;
    else { k.curve = norm[0]; k.c2 = norm[1]; k.c3 = norm[2]; k.c4 = norm[3]; }
  }
}

const v = (f: string, d = 0) => (k: any) => (typeof k[f] === 'number' ? k[f] : d);
const col = (i: number) => (k: any) => parseColor(k.color)[i];

export interface Converted { doc: SpineDoc; warnings: string[]; from: string }

/** Any Spine JSON (2.x to 4.2) → editor document (4.2). */

/**
 * Spine 4.3 keeps every constraint in one ordered `constraints` list with a type, transform constraints map
 * properties (from → to) and there are sliders. This turns it into the 4.2 lists the editor works on.
 */
function from43(d: any, warn: Set<string>) {
  const list = d.constraints as any[];
  delete d.constraints;
  const PROPS = ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'] as const;
  const MIX: Record<string, string> = { rotate: 'mixRotate', x: 'mixX', y: 'mixY', scaleX: 'mixScaleX', scaleY: 'mixScaleY', shearY: 'mixShearY' };
  let sliders = 0, mapped = 0, scaleYMode = 0;
  list.forEach((c0, order) => {
    const { type, ...c } = c0;
    if (order) c.order = order;
    if (type === 'ik') {
      if (c.scaleY === 'uniform') c.uniform = true; else if ('scaleY' in c && c.scaleY !== 'none') scaleYMode++;
      delete c.scaleY;
      (d.ik ??= []).push(c);
    } else if (type === 'path') {
      c.target = c.slot; delete c.slot;
      (d.path ??= []).push(c);
    } else if (type === 'physics') {
      if ('scaleY' in c) { scaleYMode++; delete c.scaleY; }
      // 4.3 changed two defaults (4.2: 1 and 1), so write them out.
      c.inertia ??= 0.5; c.damping ??= 0.85;
      (d.physics ??= []).push(c);
    } else if (type === 'transform') {
      c.target = c.source; delete c.source;
      const props = (c.properties ?? {}) as Record<string, any>;
      delete c.properties;
      // A property driving itself (scale 1, no offsets) is what 4.2 does. Anything else (one property driving
      // another, offsets, scale, clamp, a local source with a world target, local scale) keeps its 4.3 mapping
      // as `map43`, which the pose engine runs as the 4.3 runtime does and the 4.3 export writes back.
      const on = new Set<string>();
      let exact = !c.clamp && !!c.localSource === !!c.localTarget;
      for (const [from, entry] of Object.entries(props)) for (const [to, t] of Object.entries((entry as any)?.to ?? {}) as [string, any][]) {
        on.add(to);
        if (!(from === to && (t?.scale ?? 1) === 1 && !t?.offset && !(entry as any)?.offset)) exact = false;
        if ((to === 'scaleX' || to === 'scaleY') && c.localTarget && !c.additive) exact = false;
      }
      if (!exact && on.size) {
        c.map43 = { properties: props, localSource: !!c.localSource, localTarget: !!c.localTarget, additive: !!c.additive, clamp: !!c.clamp };
        mapped++;
      }
      for (const p of PROPS) if (!on.has(p)) c[MIX[p]] = 0; else c['_on_' + p] = true;
      if (c.mixY === undefined && on.has('y') && c.mixX !== undefined) c.mixY = c.mixX;
      if (c.mixScaleY === undefined && on.has('scaleY') && c.mixScaleX !== undefined) c.mixScaleY = c.mixScaleX;
      if (c.localSource || c.localTarget) c.local = true;
      if (c.additive) c.relative = true;
      delete c.localSource; delete c.localTarget; delete c.additive; delete c.clamp;
      (d.transform ??= []).push(c);
    } else if (type === 'slider') { sliders++; (d.slider ??= []).push(c); }
  });
  // A 4.3 key's unlisted mixes default to 1 but only touch mapped properties; in 4.2 they would act, so zero them.
  const unmapped = new Map<string, string[]>((d.transform ?? []).map((c: any) => [c.name, PROPS.filter((p) => c[MIX[p]] === 0 && !c['_on_' + p]).map((p) => MIX[p])]));
  // 4.3 calls a linked mesh's source mesh `source` and may take it from another slot, which 4.2 cannot.
  let otherSlot = 0;
  const skins = Array.isArray(d.skins) ? d.skins : Object.values(d.skins ?? {}).map((attachments) => ({ attachments }));
  for (const skin of skins) for (const atts of Object.values(skin.attachments ?? {}) as any[]) for (const a of Object.values(atts) as any[]) {
    if (a?.type === 'linkedmesh' && 'source' in a) { a.parent = a.source; delete a.source; }
    if (a?.type === 'linkedmesh' && 'slot' in a) { otherSlot++; delete a.slot; }
  }
  if (otherSlot) warn.add(`다른 슬롯의 메시를 잇는 4.3 연결 메시 ${otherSlot}개는 4.2에 없어서 같은 슬롯 기준으로 바꿨어요.`);
  for (const a of Object.values(d.animations ?? {}) as any[]) {
    for (const [name, keys] of Object.entries(a?.transform ?? {}) as [string, any[]][]) {
      const off = unmapped.get(name) ?? [];
      // 4.3 keys default mixScaleY to 1, where 4.2 takes it from mixScaleX; mixY follows the key's own mixX before that is zeroed.
      for (const k of keys) { k.mixScaleY ??= 1; k.mixY ??= k.mixX ?? 1; for (const m of off) k[m] = 0; }
    }
  }
  for (const c of d.transform ?? []) for (const p of PROPS) delete c['_on_' + p];
  void sliders; void mapped;
  if (scaleYMode) warn.add('4.3 제약의 scaleY 모드는 4.2에 없어서 기본 동작으로 바꿨어요.');
}

export function importJson(src: any): Converted {
  const ver = detectVersion(src);
  const from = `${ver[0]}.${ver[1]}`;
  const d: any = clone(src);
  const warn = new Set<string>();
  d.skeleton ??= {};
  d.bones ??= [];
  d.slots ??= [];
  if (Array.isArray(d.constraints)) from43(d, warn);

  // Skins: object map before 3.8.
  if (d.skins && !Array.isArray(d.skins)) d.skins = Object.entries(d.skins).map(([name, attachments]) => ({ name, attachments }));
  d.skins ??= [];

  for (const b of d.bones) {
    if ('transform' in b) { b.inherit = b.transform; delete b.transform; }
    if ('inheritScale' in b || 'inheritRotation' in b) {
      const s = b.inheritScale !== false, r = b.inheritRotation !== false;
      const mode = s && r ? 'normal' : !s && !r ? 'onlyTranslation' : !r ? 'noRotationOrReflection' : 'noScale';
      if (mode !== 'normal') b.inherit = mode;
      delete b.inheritScale; delete b.inheritRotation;
    }
    if (b.flipX) { b.scaleX = -(b.scaleX ?? 1); warn.add('뼈 flipX를 음수 스케일로 바꿨어요.'); }
    if (b.flipY) { b.scaleY = -(b.scaleY ?? 1); warn.add('뼈 flipY를 음수 스케일로 바꿨어요.'); }
    delete b.flipX; delete b.flipY;
    if (b.inherit === 'normal') delete b.inherit;
  }
  for (const s of d.slots) {
    if (s.additive === true) s.blend = 'additive';
    delete s.additive;
  }
  for (const skin of d.skins) for (const atts of Object.values(skin.attachments ?? {}) as any[]) for (const a of Object.values(atts) as any[]) {
    if (a.type === 'skinnedmesh' || a.type === 'weightedmesh') a.type = 'mesh';
    if (a.type === 'weightedlinkedmesh') a.type = 'linkedmesh';
    if (a.type === 'linkedmesh' && lt(ver, 4, 1) && 'deform' in a) { a.timelines = a.deform; delete a.deform; }
    if (lt(ver, 3, 0) && (a.type === 'mesh') && Array.isArray(a.hull)) a.hull = a.hull.length;
  }
  const mixRename = (o: any) => {
    if ('rotateMix' in o) { o.mixRotate = o.rotateMix; delete o.rotateMix; }
    if ('translateMix' in o) { o.mixX = o.translateMix; delete o.translateMix; }
    if ('scaleMix' in o) { o.mixScaleX = o.scaleMix; delete o.scaleMix; }
    if ('shearMix' in o) { o.mixShearY = o.shearMix; delete o.shearMix; }
  };
  if (lt(ver, 4, 0)) { for (const c of d.transform ?? []) mixRename(c); for (const c of d.path ?? []) mixRename(c); }

  const boneSetup = new Map<string, any>(d.bones.map((b: any) => [b.name, b]));
  for (const [animName, a] of Object.entries(d.animations ?? {}) as [string, any][]) {
    for (const [boneName, tls] of Object.entries(a.bones ?? {}) as [string, any][]) {
      for (const [tl, keys] of Object.entries(tls) as [string, any[]][]) {
        if (!Array.isArray(keys)) continue;
        if (tl === 'flipX' || tl === 'flipY') { delete tls[tl]; warn.add(`${animName}: flip 타임라인은 4.2에 없어서 뺐어요.`); continue; }
        if (!lt(ver, 4, 0)) continue;
        if (tl === 'rotate') {
          for (const k of keys) { if ('angle' in k) { k.value = k.angle; delete k.angle; } }
          // Pre-4.0 runtimes rotate the short way between keys; 4.x does not, so unwrap.
          for (let i = 1; i < keys.length; i++) {
            const prev = keys[i - 1].value ?? 0, cur = keys[i].value ?? 0;
            let dlt = (cur - prev) % 360; if (dlt > 180) dlt -= 360; else if (dlt < -180) dlt += 360;
            keys[i].value = prev + dlt;
          }
          upgradeCurves(keys, [v('value')]);
        } else if (tl === 'translate' || tl === 'shear') {
          upgradeCurves(keys, [v('x'), v('y')]);
        } else if (tl === 'scale') {
          if (lt(ver, 3, 0)) {
            // 2.x scale keys add to setup minus one; 3.x+ multiply setup.
            const b = boneSetup.get(boneName) ?? {}, sx = b.scaleX ?? 1, sy = b.scaleY ?? 1;
            for (const k of keys) {
              const x = k.x ?? 1, y = k.y ?? 1;
              k.x = sx ? (sx - 1 + x) / sx : x; k.y = sy ? (sy - 1 + y) / sy : y;
            }
          }
          upgradeCurves(keys, [v('x', 1), v('y', 1)]);
        }
      }
    }
    for (const tls of Object.values(a.slots ?? {}) as any[]) {
      if (tls.color) { tls.rgba = tls.color; delete tls.color; if (lt(ver, 4, 0)) upgradeCurves(tls.rgba, [col(0), col(1), col(2), col(3)]); }
      if (tls.twoColor) {
        tls.rgba2 = tls.twoColor; delete tls.twoColor;
        if (lt(ver, 4, 0)) upgradeCurves(tls.rgba2, [0, 1, 2, 3].map((i) => (k: any) => parseColor(k.light)[i]).concat([0, 1, 2].map((i) => (k: any) => parseColor(k.dark)[i])));
      }
    }
    if (lt(ver, 4, 0)) {
      for (const keys of Object.values(a.ik ?? {}) as any[][]) upgradeCurves(keys, [v('mix', 1), v('softness')]);
      for (const keys of Object.values(a.transform ?? {}) as any[][]) {
        for (const k of keys) mixRename(k);
        upgradeCurves(keys, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1), v('mixScaleX', 1), v('mixScaleY', 1), v('mixShearY', 1)]);
        for (const k of keys) if ('mixX' in k && !('mixY' in k)) k.mixY = k.mixX;
      }
      // Path constraint keys sit under "paths" before 3.8.
      if (a.paths && !a.path) { a.path = a.paths; }
      delete a.paths;
      for (const tls of Object.values(a.path ?? {}) as any[]) {
        for (const name of ['position', 'spacing']) {
          for (const k of tls[name] ?? []) { if (name in k) { k.value = k[name]; delete k[name]; } }
          if (tls[name]) upgradeCurves(tls[name], [v('value')]);
        }
        if (tls.mix) { for (const k of tls.mix) mixRename(k); upgradeCurves(tls.mix, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1)]); }
      }
    }
    const deform = a.ffd ?? a.deform;
    if (deform) {
      a.attachments ??= {};
      for (const [skin, slots] of Object.entries(deform) as [string, any][]) for (const [slot, atts] of Object.entries(slots) as [string, any][]) for (const [att, keys] of Object.entries(atts) as [string, any[]][]) {
        if (lt(ver, 4, 0)) upgradeCurves(keys, [], true);
        ((a.attachments[skin] ??= {})[slot] ??= {})[att] = { deform: keys };
      }
      delete a.ffd; delete a.deform;
    }
    if (a.draworder) { a.drawOrder = a.draworder; delete a.draworder; }
  }
  d.skeleton.spine = SPINE_VERSION;
  return { doc: d as SpineDoc, warnings: [...warn], from };
}

/** Editor document (4.2) → JSON for an older (or the same) version. */
export interface ExportOptions {
  /** Write what physics, transform and path constraints do as plain bone keys when the target lacks them (default on). */
  bake?: boolean;
  /** Frames per second for baking. */
  bakeFps?: number;
  /** Set when slider motion was already baked into keys, so dropping the sliders loses nothing. */
  slidersBaked?: boolean;
}

/** 4.2 document → Spine 4.3 JSON: one ordered constraint list, transform mixes as same-property mappings. */
function to43(d: any) {
  const PROPS = ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'] as const;
  const all: { type: string; c: any; i: number }[] = [];
  for (const type of ['ik', 'transform', 'path', 'physics', 'slider']) for (const c of d[type] ?? []) all.push({ type, c, i: all.length });
  all.sort((a, b) => (a.c.order ?? 0) - (b.c.order ?? 0) || a.i - b.i);
  d.constraints = all.map(({ type, c: c0 }) => {
    const { order: _o, ...c } = c0;
    if (type === 'ik' && c.uniform) c.scaleY = 'uniform';
    if (type === 'ik') delete c.uniform;
    if (type === 'path') { c.slot = c.target; delete c.target; }
    if (type === 'physics') { c.inertia ??= 1; c.damping ??= 1; } // 4.3 changed these defaults to 0.5 and 0.85
    if (type === 'transform') {
      c.source = c.target; delete c.target;
      // Every 4.2 mix, with 4.2's defaults written out, drives its own property.
      c.mixRotate ??= 1; c.mixX ??= 1; c.mixY ??= c.mixX; c.mixScaleX ??= 1; c.mixScaleY ??= c.mixScaleX; c.mixShearY ??= 1;
      if (c.map43) {
        // Kept from a 4.3 file: write its own mapping and flags back unchanged.
        const m = c.map43;
        c.properties = clone(m.properties ?? {});
        if (m.localSource) c.localSource = true;
        if (m.localTarget) c.localTarget = true;
        if (m.additive) c.additive = true;
        if (m.clamp) c.clamp = true;
      } else {
        c.properties = Object.fromEntries(PROPS.map((p) => [p, { to: { [p]: {} } }]));
        if (c.local) { c.localSource = true; c.localTarget = true; }
        if (c.relative) c.additive = true;
      }
      delete c.local; delete c.relative; delete c.map43;
    }
    return { type, ...c };
  });
  for (const type of ['ik', 'transform', 'path', 'physics', 'slider']) delete d[type];
  for (const skin of d.skins ?? []) for (const atts of Object.values(skin.attachments ?? {}) as any[]) for (const a of Object.values(atts) as any[]) {
    if (a?.type === 'linkedmesh' && 'parent' in a) { a.source = a.parent; delete a.parent; }
  }
}

export function exportJson(doc: SpineDoc, target: ExportVersion, opts: ExportOptions = {}): { json: any; warnings: string[] } {
  const tv = parseVersion(target)!;
  const warn = new Set<string>();
  let slidersBaked = !!opts.slidersBaked;
  if (target !== '4.3' && opts.bake !== false) {
    const older = target !== '4.2';
    const allTransform = older && lt(tv, 3, 0);
    const res = bakeConstraints(doc, { physics: older, transform: allTransform, mapped43: true, path: older && lt(tv, 3, 4), slider: true, fps: opts.bakeFps, shear: !lt(tv, 3, 0) });
    const label: Record<string, string> = { physics: '물리 제약', transform: 'transform 제약', path: 'path 제약', slider: '슬라이더' };
    for (const kind of ['physics', 'transform', 'path', 'slider']) {
      const list = res.baked.filter((b) => b.kind === kind);
      if (!list.length) continue;
      if (kind === 'transform' && !allTransform) warn.add(`4.3식 속성 연결이 있는 변형 제약 ${list.length}개는 ${target}에 없어서, 움직임을 키로 구워 넣었어요.`);
      else warn.add(`${label[kind]} ${list.length}개는 ${target}에 없어서, 움직임을 키로 구워 넣었어요.`);
    }
    if (res.baked.some((b) => b.kind === 'slider')) {
      slidersBaked = true;
      warn.add('구운 슬라이더 움직임은 애니메이션을 재생할 때 보여요. 애니메이션 없이 셋업 자세만 쓰는 곳에서는 안 보여요.');
    }
    res.lost?.forEach((l) => warn.add(l));
    doc = res.doc;
  }
  const d: any = clone(doc);
  d.skeleton.spine = FULL[target];
  // Runtimes read draw order offsets in setup order; files saved before that was kept may hold them in any order.
  const slotAt = new Map<string, number>((d.slots ?? []).map((s: any, i: number) => [s.name, i]));
  for (const a of Object.values<any>(d.animations ?? {})) for (const k of a.drawOrder ?? []) k.offsets?.sort((x: any, y: any) => (slotAt.get(x.slot) ?? 0) - (slotAt.get(y.slot) ?? 0));
  if (target !== '4.3') {
    // Without the bake, a 4.3 property mapping falls back to the nearest 4.2 behaviour (each mix on its own property).
    const kept = (d.transform ?? []).filter((c: any) => c.map43);
    if (kept.length) warn.add(`변형 제약 ${kept.length}개의 4.3식 속성 연결은 ${target}에 없어서 같은 속성끼리 잇는 방식으로 바꿨어요.`);
    for (const c of kept) delete c.map43;
    // Sliders arrived in 4.3. Their motion is baked into keys above for older versions; the constraint itself goes.
    if (d.slider?.length && !slidersBaked) warn.add(`슬라이더 ${d.slider.length}개는 ${target}에 없어서 뺐어요.`);
    delete d.slider;
    for (const skin of d.skins ?? []) delete skin.slider;
    for (const a of Object.values(d.animations ?? {}) as any[]) delete a.slider;
  }
  if (target === '4.2') return { json: d, warnings: [...warn] };
  if (target === '4.3') { to43(d); return { json: d, warnings: [] }; }

  if (d.physics?.length) warn.add(`물리 제약은 ${target}에 없어서 뺐어요.`);
  delete d.physics;
  for (const skin of d.skins ?? []) delete skin.physics;
  for (const b of d.bones) {
    const mode = b.inherit; delete b.inherit;
    if (!mode || mode === 'normal') continue;
    if (lt(tv, 3, 5)) {
      if (mode === 'onlyTranslation') { b.inheritRotation = false; b.inheritScale = false; }
      else if (mode === 'noRotationOrReflection') b.inheritRotation = false;
      else b.inheritScale = false;
    } else b.transform = mode;
  }
  for (const a of Object.values(d.animations ?? {}) as any[]) {
    delete a.physics;
    for (const tls of Object.values(a.bones ?? {}) as any[]) if (tls.inherit) { delete tls.inherit; warn.add(`상속 키는 ${target}에 없어서 뺐어요.`); }
  }

  if (lt(tv, 4, 1)) {
    // Sequences become one attachment per frame plus attachment keys, so flip-book effects still play.
    for (const n of bakeSequences(d).notes) warn.add(n);
    for (const skin of d.skins ?? []) for (const atts of Object.values(skin.attachments ?? {}) as any[]) for (const a of Object.values(atts) as any[]) {
      if (a.type === 'linkedmesh' && 'timelines' in a) { a.deform = a.timelines; delete a.timelines; }
    }
    for (const a of Object.values(d.animations ?? {}) as any[]) {
      if (!a.attachments) continue;
      const deform: any = {};
      for (const [skin, slots] of Object.entries(a.attachments) as [string, any][]) for (const [slot, atts] of Object.entries(slots) as [string, any][]) for (const [att, tls] of Object.entries(atts) as [string, any][]) {
        if (tls.deform) ((deform[skin] ??= {})[slot] ??= {})[att] = tls.deform;
      }
      delete a.attachments;
      if (Object.keys(deform).length) a.deform = deform;
    }
  }

  if (lt(tv, 4, 0)) {
    const style = target === '3.8' ? '3.8' : 'array';
    const back = (o: any) => {
      if ('mixRotate' in o) { o.rotateMix = o.mixRotate; delete o.mixRotate; }
      if ('mixX' in o) { o.translateMix = o.mixX; delete o.mixX; }
      delete o.mixY;
      if ('mixScaleX' in o) { o.scaleMix = o.mixScaleX; delete o.mixScaleX; }
      delete o.mixScaleY;
      if ('mixShearY' in o) { o.shearMix = o.mixShearY; delete o.mixShearY; }
    };
    for (const c of d.transform ?? []) back(c);
    for (const c of d.path ?? []) back(c);
    const boneSetup = new Map<string, any>(d.bones.map((b: any) => [b.name, b]));
    for (const [animName, a] of Object.entries(d.animations ?? {}) as [string, any][]) {
      for (const [boneName, tls] of Object.entries(a.bones ?? {}) as [string, any][]) {
        mergeSplit(tls, 'translate', 'translatex', 'translatey', 0);
        mergeSplit(tls, 'scale', 'scalex', 'scaley', 1);
        mergeSplit(tls, 'shear', 'shearx', 'sheary', 0);
        if (tls.rotate) {
          tls.rotate = splitLongRotations(tls.rotate, () => warn.add(`${animName}: 180도 넘는 회전은 ${target}에서 짧은 쪽으로 돌아서 중간 키를 넣었어요.`));
          downgradeCurves(tls.rotate, [v('value')], style, false, ['value']);
          for (const k of tls.rotate) { k.angle = k.value ?? 0; delete k.value; }
        }
        if (tls.translate) downgradeCurves(tls.translate, [v('x'), v('y')], style, false, ['x', 'y']);
        if (tls.shear) downgradeCurves(tls.shear, [v('x'), v('y')], style, false, ['x', 'y']);
        if (tls.scale) {
          downgradeCurves(tls.scale, [v('x', 1), v('y', 1)], style, false, ['x', 'y']);
          if (lt(tv, 3, 0)) {
            const b = boneSetup.get(boneName) ?? {}, sx = b.scaleX ?? 1, sy = b.scaleY ?? 1;
            for (const k of tls.scale) { k.x = sx * (k.x ?? 1) - sx + 1; k.y = sy * (k.y ?? 1) - sy + 1; }
          }
        }
      }
      for (const [slotName, tls] of Object.entries(a.slots ?? {}) as [string, any][]) {
        const slot = (d.slots ?? []).find((s: any) => s.name === slotName);
        if (tls.rgb || tls.alpha) {
          tls.rgba = mergeColor(tls.rgba, tls.rgb, tls.alpha, slot?.color);
          delete tls.rgb; delete tls.alpha;
          warn.add(`${animName}: RGB와 알파 키를 색 키 하나로 합쳤어요.`);
        }
        if (tls.rgba) { downgradeCurves(tls.rgba, [col(0), col(1), col(2), col(3)], style); tls.color = tls.rgba; delete tls.rgba; }
        if (tls.rgb2) { tls.rgba2 = tls.rgb2.map((k: any) => ({ ...k, light: (k.light ?? 'ffffff').slice(0, 6) + 'ff' })); delete tls.rgb2; }
        if (tls.rgba2) {
          downgradeCurves(tls.rgba2, [0, 1, 2, 3].map((i) => (k: any) => parseColor(k.light)[i]), style);
          if (lt(tv, 3, 6)) {
            // No dark colour here: keep the light colour as ordinary colour keys so the tint still shows.
            if (!tls.color) tls.color = tls.rgba2.map(({ light, dark, ...k }: any) => ({ ...k, color: light ?? 'ffffffff' }));
            warn.add(`2색 틴트는 ${target}에 없어서 어두운 색은 빼고 밝은 색만 남겼어요.`);
          } else tls.twoColor = tls.rgba2;
          delete tls.rgba2;
        }
      }
      for (const keys of Object.values(a.ik ?? {}) as any[][]) {
        // Before 3.8 there is no softness, so the one curve per key follows mix alone.
        if (lt(tv, 3, 8)) downgradeCurves(keys, [v('mix', 1)], style, false, ['mix']);
        else downgradeCurves(keys, [v('mix', 1), v('softness')], style, false, ['mix', 'softness']);
      }
      for (const keys of Object.values(a.transform ?? {}) as any[][]) {
        downgradeCurves(keys, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1), v('mixScaleX', 1), v('mixScaleY', 1), v('mixShearY', 1)], style, false, ['mixRotate', 'mixX', 'mixY', 'mixScaleX', 'mixScaleY', 'mixShearY']);
        for (const k of keys) back(k);
      }
      for (const tls of Object.values(a.path ?? {}) as any[]) {
        for (const name of ['position', 'spacing']) if (tls[name]) {
          downgradeCurves(tls[name], [v('value')], style, false, ['value']);
          for (const k of tls[name]) { k[name] = k.value; delete k.value; }
        }
        if (tls.mix) { downgradeCurves(tls.mix, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1)], style, false, ['mixRotate', 'mixX', 'mixY']); for (const k of tls.mix) back(k); }
      }
      if (lt(tv, 3, 8) && a.path) { a.paths = a.path; delete a.path; }
      for (const slots of Object.values(a.deform ?? {}) as any[]) for (const atts of Object.values(slots) as any[]) for (const keys of Object.values(atts) as any[][]) downgradeCurves(keys, [], style, true);
    }
    if (lt(tv, 3, 8)) {
      // IK softness came in 3.8; compress, stretch and uniform in 3.7.
      const ikFields = lt(tv, 3, 7) ? ['softness', 'compress', 'stretch', 'uniform'] : ['softness'];
      const drop = (o: any) => { for (const f of ikFields) if (o[f]) { warn.add(`IK ${f}는 ${target}에 없어서 뺐어요.`); } for (const f of ikFields) delete o[f]; };
      for (const c of d.ik ?? []) drop(c);
      for (const a of Object.values(d.animations ?? {}) as any[]) for (const keys of Object.values(a.ik ?? {}) as any[][]) for (const k of keys) drop(k);
      const map: any = {};
      for (const s of d.skins ?? []) {
        if (s.bones || s.ik || s.transform || s.path) warn.add(`스킨 전용 뼈와 제약은 ${target}에 없어서 모든 스킨에 들어가요.`);
        map[s.name] = s.attachments ?? {};
      }
      d.skins = map;
      for (const b of d.bones) delete b.skin;
    }
    for (const s of d.slots ?? []) if (lt(tv, 3, 6) && s.dark) { delete s.dark; warn.add(`2색 틴트는 ${target}에 없어서 뺐어요.`); }
  }

  if (lt(tv, 3, 4) && !lt(tv, 3, 0)) {
    if (d.path?.length) { warn.add(`path 제약은 ${target}에 없어서 뺐어요.`); delete d.path; }
    for (const a of Object.values(d.animations ?? {}) as any[]) { delete a.path; delete a.paths; }
  }
  if (lt(tv, 3, 0)) {
    for (const b of d.bones) {
      if (b.shearX || b.shearY) warn.add('기울이기(shear)는 2.1에 없어서 뺐어요.');
      delete b.shearX; delete b.shearY;
    }
    for (const s of d.slots ?? []) {
      if (s.blend === 'additive') s.additive = true;
      else if (s.blend && s.blend !== 'normal') warn.add(`${s.blend} 블렌드는 2.1에 없어서 기본으로 바꿨어요.`);
      delete s.blend;
    }
    for (const kind of ['transform', 'path'] as const) if (d[kind]?.length) { warn.add(`${kind} 제약은 2.1에 없어서 뺐어요.`); delete d[kind]; }
    for (const c of d.ik ?? []) { delete c.order; delete c.softness; delete c.compress; delete c.stretch; delete c.uniform; }
    const skins = d.skins as Record<string, any>;
    for (const atts of Object.values(skins) as any[]) for (const [slot, entries] of Object.entries(atts) as [string, any][]) for (const [name, a] of Object.entries(entries) as [string, any][]) {
      if (a.type === 'linkedmesh') {
        const parent = (skins[a.skin ?? 'default']?.[slot] ?? {})[a.parent];
        if (parent) entries[name] = { ...clone(parent), path: a.path ?? parent.path ?? a.parent };
        else delete entries[name];
        warn.add('링크드 메시는 2.1에 없어서 일반 메시로 복사했어요.');
      } else if (a.type === 'mesh') {
        if (a.vertices.length > a.uvs.length) a.type = 'skinnedmesh';
      } else if (['clipping', 'path', 'point'].includes(a.type)) {
        delete entries[name]; warn.add(`${a.type} 첨부물은 2.1에 없어서 뺐어요.`);
      }
    }
    for (const [animName, a] of Object.entries(d.animations ?? {}) as [string, any][]) {
      for (const tls of Object.values(a.bones ?? {}) as any[]) if (tls.shear) { delete tls.shear; warn.add(`${animName}: 기울이기 키는 2.1에 없어서 뺐어요.`); }
      for (const kind of ['transform', 'path']) if (a[kind]) { delete a[kind]; warn.add(`${animName}: ${kind} 키는 2.1에 없어서 뺐어요.`); }
      for (const tls of Object.values(a.slots ?? {}) as any[]) if (tls.twoColor) { delete tls.twoColor; }
      for (const keys of Object.values(a.ik ?? {}) as any[][]) for (const k of keys) { delete k.softness; delete k.compress; delete k.stretch; }
      if (a.deform) { a.ffd = a.deform; delete a.deform; }
      if (a.events?.some((e: any) => e.volume !== undefined || e.balance !== undefined)) for (const e of a.events) { delete e.volume; delete e.balance; }
    }
    for (const e of Object.values(d.events ?? {}) as any[]) { delete e.audio; delete e.volume; delete e.balance; }
  }
  return { json: d, warnings: [...warn] };
}

/** Folds 4.x split x/y timelines back into one two-channel timeline (sampled at every key time). */
function mergeSplit(tls: any, name: string, xn: string, yn: string, def: number) {
  const xs: Key[] | undefined = tls[xn], ys: Key[] | undefined = tls[yn];
  if (!xs && !ys) return;
  const base: Key[] = tls[name] ?? [];
  const times = [...new Set([...base, ...(xs ?? []), ...(ys ?? [])].map(time))].sort((p, q) => p - q);
  const get = (keys: Key[] | undefined, f: string, t: number, ch: number) => (keys?.length ? sample(keys, t, ch, (k) => (typeof k[f] === 'number' ? (k[f] as number) : def)) : def);
  const isScale = def === 1;
  tls[name] = times.map((t) => {
    const bx = get(base, 'x', t, 0), by = get(base, 'y', t, 1);
    const x = isScale ? bx * get(xs, 'value', t, 0) : bx + get(xs, 'value', t, 0);
    const y = isScale ? by * get(ys, 'value', t, 0) : by + get(ys, 'value', t, 0);
    return { time: t, x, y };
  });
  delete tls[xn]; delete tls[yn];
}

/**
 * Inserts keys so no segment turns more than 179 degrees (older runtimes take the short way).
 * Bezier segments are cut with de Casteljau, so the motion stays exactly the same.
 */
function splitLongRotations(keys: Key[], onSplit: () => void): Key[] {
  const out: Key[] = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], n = keys[i + 1];
    if (!n || k.curve === 'stepped') { out.push(k); continue; }
    const t0 = time(k), t1 = time(n), v0 = (k.value as number) ?? 0, v1 = (n.value as number) ?? 0;
    const c = Array.isArray(k.curve) && k.curve.length >= 4 ? k.curve : [t0 + (t1 - t0) / 3, v0 + (v1 - v0) / 3, t0 + ((t1 - t0) * 2) / 3, v0 + ((v1 - v0) * 2) / 3];
    const linear = !Array.isArray(k.curve);
    let parts = Math.ceil(Math.abs(v1 - v0) / 179);
    if (parts <= 1) { out.push(k); continue; }
    onSplit();
    const P = [[t0, v0], [c[0], c[1]], [c[2], c[3]], [t1, v1]];
    const pieces = (m: number) => {
      const segs: number[][][] = [];
      let rest = P;
      for (let p = 0; p < m; p++) {
        const s = 1 / (m - p);
        if (s >= 1) { segs.push(rest); break; }
        const [a, b] = splitBezier(rest, s);
        segs.push(a); rest = b;
      }
      return segs;
    };
    let segs = pieces(parts);
    while (segs.some((g) => Math.abs(g[3][1] - g[0][1]) >= 179.5) && parts < 64) segs = pieces(++parts);
    segs.forEach((g, j) => {
      const key: Key = j === 0 ? { ...k } : { time: g[0][0], value: g[0][1] };
      if (linear) delete key.curve; else key.curve = [g[1][0], g[1][1], g[2][0], g[2][1]];
      out.push(key);
    });
  }
  return out;
}

function splitBezier(P: number[][], s: number): [number[][], number[][]] {
  const lerp = (a: number[], b: number[]) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  const a = lerp(P[0], P[1]), b = lerp(P[1], P[2]), c = lerp(P[2], P[3]);
  const d = lerp(a, b), e = lerp(b, c), f = lerp(d, e);
  return [[P[0], a, d, f], [f, e, c, P[3]]];
}

function mergeColor(rgba: Key[] | undefined, rgb: Key[] | undefined, alpha: Key[] | undefined, setup?: string): Key[] {
  const s = parseColor(setup);
  const times = [...new Set([...(rgba ?? []), ...(rgb ?? []), ...(alpha ?? [])].map(time))].sort((p, q) => p - q);
  return times.map((t) => {
    const c = [s[0], s[1], s[2], s[3]];
    if (rgba?.length) for (let i = 0; i < 4; i++) c[i] = sample(rgba, t, i, (k) => parseColor(k.color as string)[i]);
    if (rgb?.length) for (let i = 0; i < 3; i++) c[i] = sample(rgb, t, i, (k) => parseColor(k.color as string)[i]);
    if (alpha?.length) c[3] = sample(alpha, t, 0, (k) => (k.value as number) ?? 1);
    return { time: t, color: colorHex(c) };
  });
}
