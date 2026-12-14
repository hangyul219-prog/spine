// Converts Spine JSON between editor versions. The editor works in 4.2; older files are upgraded on
// import and downgraded on export. Each step lists what the target version cannot hold.

import { parseColor, colorHex, SPINE_VERSION, type Key, type SpineDoc } from '../model/doc';
import { sample } from '../pose/curve';

export type Ver = [number, number];
export const EXPORT_VERSIONS = ['4.2', '4.1', '4.0', '3.8', '3.7', '3.6', '3.5', '3.4', '3.0', '2.1'] as const;
export type ExportVersion = (typeof EXPORT_VERSIONS)[number];
const FULL: Record<ExportVersion, string> = {
  '4.2': SPINE_VERSION, '4.1': '4.1.24', '4.0': '4.0.64', '3.8': '3.8.99', '3.7': '3.7.94', '3.6': '3.6.53',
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
function downgradeCurves(keys: any[], channels: ((k: any) => number)[], style: '3.8' | 'array', percent = false) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], n = keys[i + 1], c = k.curve;
    if (c === 'stepped' || !Array.isArray(c) || !n) { if (c !== 'stepped') delete k.curve; continue; }
    const t0 = time(k), t1 = time(n), dt = t1 - t0 || 1;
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
export function importJson(src: any): Converted {
  const ver = detectVersion(src);
  const from = `${ver[0]}.${ver[1]}`;
  const d: any = clone(src);
  const warn = new Set<string>();
  d.skeleton ??= {};
  d.bones ??= [];
  d.slots ??= [];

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
export function exportJson(doc: SpineDoc, target: ExportVersion): { json: any; warnings: string[] } {
  const tv = parseVersion(target)!;
  const d: any = clone(doc);
  const warn = new Set<string>();
  d.skeleton.spine = FULL[target];
  if (target === '4.2') return { json: d, warnings: [] };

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
    for (const skin of d.skins ?? []) for (const atts of Object.values(skin.attachments ?? {}) as any[]) for (const a of Object.values(atts) as any[]) {
      if (a.sequence) { delete a.sequence; warn.add(`시퀀스 첨부물은 ${target}에 없어서 첫 장만 남겼어요.`); }
      if (a.type === 'linkedmesh' && 'timelines' in a) { a.deform = a.timelines; delete a.timelines; }
    }
    for (const a of Object.values(d.animations ?? {}) as any[]) {
      if (!a.attachments) continue;
      const deform: any = {};
      for (const [skin, slots] of Object.entries(a.attachments) as [string, any][]) for (const [slot, atts] of Object.entries(slots) as [string, any][]) for (const [att, tls] of Object.entries(atts) as [string, any][]) {
        if (tls.sequence) warn.add(`시퀀스 키는 ${target}에 없어서 뺐어요.`);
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
          downgradeCurves(tls.rotate, [v('value')], style);
          for (const k of tls.rotate) { k.angle = k.value ?? 0; delete k.value; }
        }
        if (tls.translate) downgradeCurves(tls.translate, [v('x'), v('y')], style);
        if (tls.shear) downgradeCurves(tls.shear, [v('x'), v('y')], style);
        if (tls.scale) {
          downgradeCurves(tls.scale, [v('x', 1), v('y', 1)], style);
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
          if (lt(tv, 3, 6)) warn.add(`2색 틴트는 ${target}에 없어서 뺐어요.`);
          else tls.twoColor = tls.rgba2;
          delete tls.rgba2;
        }
      }
      for (const keys of Object.values(a.ik ?? {}) as any[][]) downgradeCurves(keys, [v('mix', 1), v('softness')], style);
      for (const keys of Object.values(a.transform ?? {}) as any[][]) {
        downgradeCurves(keys, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1), v('mixScaleX', 1), v('mixScaleY', 1), v('mixShearY', 1)], style);
        for (const k of keys) back(k);
      }
      for (const tls of Object.values(a.path ?? {}) as any[]) {
        for (const name of ['position', 'spacing']) if (tls[name]) {
          downgradeCurves(tls[name], [v('value')], style);
          for (const k of tls[name]) { k[name] = k.value; delete k.value; }
        }
        if (tls.mix) { downgradeCurves(tls.mix, [v('mixRotate', 1), v('mixX', 1), v('mixY', 1)], style); for (const k of tls.mix) back(k); }
      }
      for (const slots of Object.values(a.deform ?? {}) as any[]) for (const atts of Object.values(slots) as any[]) for (const keys of Object.values(atts) as any[][]) downgradeCurves(keys, [], style, true);
    }
    if (lt(tv, 3, 8)) {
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
