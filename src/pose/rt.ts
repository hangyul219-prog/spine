// Helpers and constraint data for the solvers ported from the Spine 4.2 runtime (rt-constraints.ts).
// The data objects use the runtime's field names and JSON defaults, built from our 4.2 JSON document.
import type { IkData, PhysicsData, SpineDoc } from '../model/doc';

export class MathUtils {
  static PI = 3.1415927;
  static PI2 = MathUtils.PI * 2;
  static invPI2 = 1 / MathUtils.PI2;
  static radiansToDegrees = 180 / MathUtils.PI;
  static radDeg = MathUtils.radiansToDegrees;
  static degreesToRadians = MathUtils.PI / 180;
  static degRad = MathUtils.degreesToRadians;
  static cosDeg(d: number) { return Math.cos(d * MathUtils.degRad); }
  static sinDeg(d: number) { return Math.sin(d * MathUtils.degRad); }
  static signum(v: number) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
}

export class Utils {
  static arrayFill<T>(array: ArrayLike<T>, from: number, to: number, value: T) { for (let i = from; i < to; i++) (array as T[])[i] = value; }
  static setArraySize<T>(array: T[], size: number, value: any = 0): T[] {
    const old = array.length;
    if (old === size) return array;
    array.length = size;
    for (let i = old; i < size; i++) array[i] = value;
    return array;
  }
}

export class Vector2 {
  constructor(public x = 0, public y = 0) {}
  set(x: number, y: number) { this.x = x; this.y = y; return this; }
}

/** The runtime's Inherit enum, as the strings our documents use. */
export const Inherit = {
  Normal: 'normal', OnlyTranslation: 'onlyTranslation', NoRotationOrReflection: 'noRotationOrReflection',
  NoScale: 'noScale', NoScaleOrReflection: 'noScaleOrReflection',
} as const;

/** How physics constraints run on an update: as in the runtime. */
export enum Physics { none, reset, update, pose }
export enum PositionMode { Fixed, Percent }
export enum SpacingMode { Length, Fixed, Percent, Proportional }
export enum RotateMode { Tangent, Chain, ChainScale }

type Named = { name: string };
const nm = (n: string): Named => ({ name: n });
const num = (o: any, k: string, d: number): number => (typeof o?.[k] === 'number' ? o[k] : d);
const enumOf = <T>(e: any, v: unknown, d: string): T => {
  const s = String(v ?? d).toLowerCase();
  for (const k of Object.keys(e)) if (isNaN(Number(k)) && k.toLowerCase() === s) return e[k];
  return e[d];
};

export interface RtIkData { name: string; order: number; skinRequired: boolean; bones: Named[]; target: Named; bendDirection: number; compress: boolean; stretch: boolean; uniform: boolean; mix: number; softness: number }
export interface RtTransformData {
  name: string; order: number; skinRequired: boolean; bones: Named[]; target: Named; local: boolean; relative: boolean;
  offsetRotation: number; offsetX: number; offsetY: number; offsetScaleX: number; offsetScaleY: number; offsetShearY: number;
  mixRotate: number; mixX: number; mixY: number; mixScaleX: number; mixScaleY: number; mixShearY: number;
}
export interface RtPathData {
  name: string; order: number; skinRequired: boolean; bones: Named[]; target: Named;
  positionMode: PositionMode; spacingMode: SpacingMode; rotateMode: RotateMode;
  offsetRotation: number; position: number; spacing: number; mixRotate: number; mixX: number; mixY: number;
}
export interface RtPhysicsData {
  name: string; order: number; skinRequired: boolean; bone: { index: number; name: string };
  x: number; y: number; rotate: number; scaleX: number; shearX: number; limit: number; step: number;
  inertia: number; strength: number; damping: number; massInverse: number; wind: number; gravity: number; mix: number;
  /** Which properties follow the timelines keyed for all physics constraints at once. */
  global: Record<string, boolean>;
}

/** A path attachment in the runtime's shape: `bones` is null when unweighted, else [count, bone…] per vertex. */
export interface RtPath {
  type: 'path'; closed: boolean; constantSpeed: boolean; lengths: number[]; worldVerticesLength: number;
  bones: number[] | null; vertices: number[];
  computeWorldVertices(slot: any, start: number, count: number, world: ArrayLike<number>, offset: number, stride: number): void;
}

export function ikData(d: IkData): RtIkData {
  return {
    name: d.name, order: d.order ?? 0, skinRequired: !!d.skin, bones: d.bones.map(nm), target: nm(d.target),
    bendDirection: d.bendPositive === false ? -1 : 1, compress: !!d.compress, stretch: !!d.stretch, uniform: !!d.uniform,
    mix: num(d, 'mix', 1), softness: num(d, 'softness', 0),
  };
}

export function transformData(d: any): RtTransformData {
  const mixX = num(d, 'mixX', 1), mixScaleX = num(d, 'mixScaleX', 1);
  return {
    name: d.name, order: num(d, 'order', 0), skinRequired: !!d.skin, bones: (d.bones ?? []).map(nm), target: nm(d.target),
    local: !!d.local, relative: !!d.relative,
    offsetRotation: num(d, 'rotation', 0), offsetX: num(d, 'x', 0), offsetY: num(d, 'y', 0),
    offsetScaleX: num(d, 'scaleX', 0), offsetScaleY: num(d, 'scaleY', 0), offsetShearY: num(d, 'shearY', 0),
    mixRotate: num(d, 'mixRotate', 1), mixX, mixY: num(d, 'mixY', mixX), mixScaleX, mixScaleY: num(d, 'mixScaleY', mixScaleX), mixShearY: num(d, 'mixShearY', 1),
  };
}

export function pathData(d: any): RtPathData {
  const mixX = num(d, 'mixX', 1);
  return {
    name: d.name, order: num(d, 'order', 0), skinRequired: !!d.skin, bones: (d.bones ?? []).map(nm), target: nm(d.target),
    positionMode: enumOf<PositionMode>(PositionMode, d.positionMode, 'Percent'),
    spacingMode: enumOf<SpacingMode>(SpacingMode, d.spacingMode, 'Length'),
    rotateMode: enumOf<RotateMode>(RotateMode, d.rotateMode, 'Tangent'),
    offsetRotation: num(d, 'rotation', 0), position: num(d, 'position', 0), spacing: num(d, 'spacing', 0),
    mixRotate: num(d, 'mixRotate', 1), mixX, mixY: num(d, 'mixY', mixX),
  };
}

export function physicsData(d: PhysicsData, boneIndex: number): RtPhysicsData {
  return {
    name: d.name, order: d.order ?? 0, skinRequired: !!d.skin, bone: { index: boneIndex, name: d.bone },
    x: num(d, 'x', 0), y: num(d, 'y', 0), rotate: num(d, 'rotate', 0), scaleX: num(d, 'scaleX', 0), shearX: num(d, 'shearX', 0),
    limit: num(d, 'limit', 5000), step: 1 / num(d, 'fps', 60),
    inertia: num(d, 'inertia', 1), strength: num(d, 'strength', 100), damping: num(d, 'damping', 1),
    massInverse: 1 / num(d, 'mass', 1), wind: num(d, 'wind', 0), gravity: num(d, 'gravity', 0), mix: num(d, 'mix', 1),
    global: Object.fromEntries(['inertia', 'strength', 'damping', 'mass', 'wind', 'gravity', 'mix'].map((k) => [k, !!(d as any)[k + 'Global']])),
  };
}

/** Wraps a JSON path attachment for the path solver. `deform` holds our deltas (not absolute vertices). */
export function pathAttachment(a: any): RtPath {
  const count = Number(a.vertexCount ?? 0) * 2, raw: number[] = a.vertices ?? [];
  let bones: number[] | null = null, vertices = raw;
  if (raw.length !== count) {
    bones = []; vertices = [];
    for (let i = 0; i < raw.length;) {
      const n = raw[i++]; bones.push(n);
      for (let j = 0; j < n; j++, i += 4) { bones.push(raw[i]); vertices.push(raw[i + 1], raw[i + 2], raw[i + 3]); }
    }
  }
  return {
    type: 'path', closed: !!a.closed, constantSpeed: a.constantSpeed !== false, lengths: a.lengths ?? [], worldVerticesLength: count,
    bones, vertices,
    computeWorldVertices(slot, start, cnt, world, offset, stride) {
      const out = world as number[], deform: number[] | null = slot.deform?.length ? slot.deform : null;
      cnt = offset + (cnt >> 1) * stride;
      if (!bones) {
        const b = slot.bone;
        for (let v = start, w = offset; w < cnt; v += 2, w += stride) {
          const vx = vertices[v] + (deform?.[v] ?? 0), vy = vertices[v + 1] + (deform?.[v + 1] ?? 0);
          out[w] = vx * b.a + vy * b.b + b.worldX; out[w + 1] = vx * b.c + vy * b.d + b.worldY;
        }
        return;
      }
      let v = 0, skip = 0;
      for (let i = 0; i < start; i += 2) { const n = bones[v]; v += n + 1; skip += n; }
      const sb = slot.bone.skeleton.bones;
      for (let w = offset, b = skip * 3, f = skip << 1; w < cnt; w += stride) {
        let wx = 0, wy = 0, n = bones[v++];
        n += v;
        for (; v < n; v++, b += 3, f += 2) {
          const bone = sb[bones[v]];
          const vx = vertices[b] + (deform?.[f] ?? 0), vy = vertices[b + 1] + (deform?.[f + 1] ?? 0), wt = vertices[b + 2];
          wx += (vx * bone.a + vy * bone.b + bone.worldX) * wt; wy += (vx * bone.c + vy * bone.d + bone.worldY) * wt;
        }
        out[w] = wx; out[w + 1] = wy;
      }
    },
  };
}

export type { SpineDoc };
