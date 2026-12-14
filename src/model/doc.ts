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

export type Attachment = RegionAttachment | ({ type: string } & Record<string, unknown>);

export interface SkinData {
  name: string;
  attachments?: Record<string, Record<string, Attachment>>;
  [k: string]: unknown;
}

export interface Key { time?: number; curve?: Curve; [k: string]: unknown }

export interface AnimationData {
  bones?: Record<string, Partial<Record<'rotate' | 'translate' | 'scale' | 'shear', Key[]>> & Record<string, Key[] | undefined>>;
  slots?: Record<string, Partial<Record<'attachment' | 'rgba', Key[]>> & Record<string, Key[] | undefined>>;
  [k: string]: unknown;
}

export interface SpineDoc {
  skeleton: { hash?: string; spine?: string; x?: number; y?: number; width?: number; height?: number; images?: string; audio?: string; fps?: number; [k: string]: unknown };
  bones: BoneData[];
  slots?: SlotData[];
  skins?: SkinData[];
  animations?: Record<string, AnimationData>;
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
