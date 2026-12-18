// The editor's document IS a Spine 4.2 JSON object, so save/load round-trips with no conversion layer.

export type Inherit = 'normal' | 'onlyTranslation' | 'noRotationOrReflection' | 'noScale' | 'noScaleOrReflection';
export type Blend = 'normal' | 'additive' | 'multiply' | 'screen';
export type Curve = 'stepped' | number[] | undefined;

export interface BoneData {
  name: string; parent?: string; length?: number;
  x?: number; y?: number; rotation?: number;
  scaleX?: number; scaleY?: number; shearX?: number; shearY?: number;
  inherit?: Inherit; color?: string;
  [k: string]: unknown;
}

export interface SlotData {
  name: string; bone: string; color?: string; dark?: string;
  attachment?: string; blend?: Blend;
  [k: string]: unknown;
}

export interface RegionAttachment {
  type?: 'region'; path?: string; name?: string;
  x?: number; y?: number; rotation?: number; scaleX?: number; scaleY?: number;
  width: number; height: number; color?: string;
  [k: string]: unknown;
}

export interface MeshAttachment {
  type: 'mesh'; path?: string; name?: string;
  /** Pairs of 0..1 texture coordinates, one per vertex. */
  uvs: number[];
  triangles: number[];
  /** Unweighted: x,y pairs. Weighted: per vertex boneCount, then (boneIndex, bindX, bindY, weight) per bone. */
  vertices: number[];
  hull: number; edges?: number[]; width?: number; height?: number; color?: string;
  [k: string]: unknown;
}

export interface PointAttachment { type: 'point'; x?: number; y?: number; rotation?: number; color?: string; [k: string]: unknown }
export interface BoxAttachment { type: 'boundingbox'; vertexCount: number; vertices: number[]; color?: string; [k: string]: unknown }

export type Attachment = RegionAttachment | MeshAttachment | PointAttachment | BoxAttachment | ({ type: string } & Record<string, unknown>);

export interface SkinData {
  name: string;
  attachments?: Record<string, Record<string, Attachment>>;
  [k: string]: unknown;
}

export interface Key { time?: number; curve?: Curve; [k: string]: unknown }

export interface DrawOrderKey { time?: number; offsets?: { slot: string; offset: number }[] }
export interface EventKey { time?: number; name: string; int?: number; float?: number; string?: string; volume?: number; balance?: number }

export interface AnimationData {
  bones?: Record<string, Partial<Record<'rotate' | 'translate' | 'scale' | 'shear', Key[]>> & Record<string, Key[] | undefined>>;
  slots?: Record<string, Partial<Record<'attachment' | 'rgba', Key[]>> & Record<string, Key[] | undefined>>;
  ik?: Record<string, Key[]>;
  transform?: Record<string, Key[]>;
  /** constraint → position / spacing / mix keys */
  path?: Record<string, Record<string, Key[]>>;
  physics?: Record<string, Record<string, Key[]>>;
  /** slider → time / mix keys (value) */
  slider?: Record<string, Record<string, Key[]>>;
  /** skin → slot → attachment → { deform: keys with offset/vertices } */
  attachments?: Record<string, Record<string, Record<string, { deform?: Key[]; sequence?: Key[]; [k: string]: unknown }>>>;
  drawOrder?: DrawOrderKey[];
  events?: EventKey[];
  [k: string]: unknown;
}

export interface IkData {
  name: string; order?: number; skin?: boolean;
  bones: string[]; target: string;
  mix?: number; softness?: number; bendPositive?: boolean;
  compress?: boolean; stretch?: boolean; uniform?: boolean;
  [k: string]: unknown;
}

export interface PhysicsData {
  name: string; order?: number; skin?: boolean; bone: string;
  x?: number; y?: number; rotate?: number; scaleX?: number; shearX?: number;
  limit?: number; fps?: number; inertia?: number; strength?: number; damping?: number;
  mass?: number; wind?: number; gravity?: number; mix?: number;
  [k: string]: unknown;
}

/** Spine 4.3 slider: plays an animation at a time set by a key or by a bone's property. */
export interface SliderData {
  name: string; order?: number; skin?: boolean;
  animation: string;
  additive?: boolean; loop?: boolean; mix?: number; time?: number;
  bone?: string; property?: 'rotate' | 'x' | 'y' | 'scaleX' | 'scaleY' | 'shearY';
  from?: number; to?: number; scale?: number; max?: number; local?: boolean;
  [k: string]: unknown;
}

export interface EventData { int?: number; float?: number; string?: string; audio?: string; volume?: number; balance?: number; [k: string]: unknown }

export interface SpineDoc {
  skeleton: { hash?: string; spine?: string; x?: number; y?: number; width?: number; height?: number; images?: string; audio?: string; fps?: number; [k: string]: unknown };
  bones: BoneData[];
  slots?: SlotData[];
  skins?: SkinData[];
  animations?: Record<string, AnimationData>;
  ik?: IkData[];
  transform?: Record<string, unknown>[];
  path?: Record<string, unknown>[];
  physics?: PhysicsData[];
  slider?: SliderData[];
  events?: Record<string, EventData>;
  [k: string]: unknown;
}

export const SPINE_VERSION = '4.2.43';

export function newDoc(): SpineDoc {
  return {
    skeleton: { spine: SPINE_VERSION, x: 0, y: 0, width: 0, height: 0, images: './images/', audio: '' },
    bones: [{ name: 'root' }],
    slots: [],
    skins: [{ name: 'default', attachments: {} }],
    animations: {},
  };
}

export const isRegion = (a: Attachment | undefined): a is RegionAttachment =>
  !!a && (a.type === undefined || a.type === 'region');
export const isMesh = (a: Attachment | undefined): a is MeshAttachment => !!a && a.type === 'mesh';
/** Weighted meshes store more numbers than uv pairs. */
export const isWeighted = (m: { uvs?: number[]; vertices: number[] }, vertexCount = (m.uvs?.length ?? 0) / 2) => m.vertices.length > vertexCount * 2;

export function findSkin(doc: SpineDoc, name: string): SkinData | undefined {
  return doc.skins?.find((s) => s.name === name);
}

/** Looks an attachment up in the given skin, then in the default skin, like the runtimes do. */
export function getAttachment(doc: SpineDoc, skin: string | null, slot: string, key: string): Attachment | undefined {
  if (skin && skin !== 'default') {
    const a = findSkin(doc, skin)?.attachments?.[slot]?.[key];
    if (a) return a;
  }
  return findSkin(doc, 'default')?.attachments?.[slot]?.[key];
}

/**
 * A linked mesh drawn as a mesh: the parent's geometry and weights with the linked attachment's own image
 * and colour. The arrays are shared, so editing the points edits the parent, as in Spine.
 * `timelineKey` names the attachment whose deform keys apply.
 */
export function resolveLinked(doc: SpineDoc, skin: string | null, slot: string, key: string, a: Attachment | undefined): Attachment | undefined {
  if (!a || a.type !== 'linkedmesh') return a;
  const parentSkin = (a.skin as string | undefined) ?? 'default';
  const parent = findSkin(doc, parentSkin)?.attachments?.[slot]?.[a.parent as string] ?? getAttachment(doc, skin, slot, a.parent as string);
  if (!isMesh(parent)) return undefined;
  const view: any = { ...parent, path: imagePath(a, key), timelineKey: a.timelines === false ? key : (a.parent as string) };
  if (a.color !== undefined) view.color = a.color; else delete view.color;
  if (a.width !== undefined) view.width = a.width;
  if (a.height !== undefined) view.height = a.height;
  return view as MeshAttachment;
}

/** True for attachments that show an image: regions, meshes and linked meshes. */
export const hasImage = (a: Attachment | undefined) => isRegion(a) || isMesh(a) || a?.type === 'linkedmesh';

/** Image name used for texture lookup: path if set, else the attachment's name, else its key. */
export const imagePath = (a: Attachment, key: string) => (a.path as string | undefined) ?? (a.name as string | undefined) ?? key;

export function defaultSkin(doc: SpineDoc): SkinData {
  doc.skins ??= [];
  let s = doc.skins.find((k) => k.name === 'default');
  if (!s) { s = { name: 'default', attachments: {} }; doc.skins.unshift(s); }
  s.attachments ??= {};
  return s;
}

export function uniqueName(base: string, taken: (n: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`;
}

/** Parses "rrggbbaa" (or "rrggbb") into 0..1 floats. */
export function parseColor(hex: string | undefined, out = [1, 1, 1, 1]): number[] {
  if (!hex) { out[0] = out[1] = out[2] = out[3] = 1; return out; }
  for (let i = 0; i < 4; i++) out[i] = i * 2 < hex.length ? parseInt(hex.substr(i * 2, 2), 16) / 255 : 1;
  return out;
}

export function colorHex(c: number[]): string {
  return c.slice(0, 4).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}
