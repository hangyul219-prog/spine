// Reads Spine's Photoshop tags from a layer tree and plans the rig: which layers become bones, slots, skins,
// attachments and images. Kept apart from pixel work so it can be tested without a browser.
//
// Tags (in layer or group names, any case):
//   [bone] [bone:name]   group becomes a bone at the bottom centre of its contents; layers inside go on it
//   [slot] [slot:name]   group becomes one slot; each layer inside is one of its attachments (top visible is shown)
//   [skin] [skin:name]   layers inside belong to that skin; the same layer name in two skins is the same slot
//   [folder] [folder:x]  adds a folder to the image paths of everything inside
//   [merge]              group is flattened into one image
//   [ignore]             skipped, with everything inside
//   [mesh]               layer becomes an outline mesh
//   [mesh:x]             layer becomes a linked mesh of mesh x in the same slot (skins share one mesh's points)
//   [pad:x]              x transparent pixels around the image
//   [trim:false]         image keeps the whole canvas instead of being cut to the layer's pixels
//   [path:x] [name:x]    image path / attachment name
//   [scale:x]            image is stored at x of its size; the attachment is scaled back up
//   [origin]             the centre of this layer is the skeleton's origin (not imported)
//   blend modes          linear dodge/add, screen and multiply become slot blend modes

export interface PsdLayer {
  name?: string; hidden?: boolean; opacity?: number; blendMode?: string;
  left?: number; top?: number; right?: number; bottom?: number;
  children?: PsdLayer[];
}
export interface PlannedImage { name: string; layer: PsdLayer; merge: boolean; scale: number; pad: number; full?: [number, number] }
export interface PlannedAttachment { skin: string; key: string; image: string; cx: number; cy: number; width: number; height: number; mesh: boolean; scale: number; color?: string; linked?: string }
export interface PlannedSlot { name: string; bone: string; blend?: string; setup: string | null; attachments: PlannedAttachment[] }
export interface PsdPlan { bones: { name: string; parent: string; x: number; y: number }[]; slots: PlannedSlot[]; images: PlannedImage[]; skins: string[]; origin: [number, number] }

const tag = (raw: string, t: string): string | null | undefined => {
  const m = raw.match(new RegExp(`\\[${t}(?::([^\\]]*))?\\]`, 'i'));
  return m ? (m[1]?.trim() || null) : undefined; // undefined: no tag; null: tag without a value
};
const has = (raw: string, t: string) => tag(raw, t) !== undefined;
const clean = (n: string) => n.replace(/\[[^\]]*\]/g, '').trim().replace(/[\\:*?"<>|]/g, '_') || 'layer';
const BLENDS: Record<string, string> = { 'linear dodge': 'additive', add: 'additive', 'color dodge': 'additive', screen: 'screen', multiply: 'multiply' };

function bounds(l: PsdLayer): [number, number, number, number] | null {
  if (l.children) {
    let b: [number, number, number, number] | null = null;
    for (const c of l.children) {
      if (c.hidden || has(c.name ?? '', 'ignore')) continue;
      const cb = bounds(c);
      if (cb) b = b ? [Math.min(b[0], cb[0]), Math.min(b[1], cb[1]), Math.max(b[2], cb[2]), Math.max(b[3], cb[3])] : cb;
    }
    return b;
  }
  if (l.right === undefined || l.bottom === undefined || l.right <= (l.left ?? 0) || l.bottom <= (l.top ?? 0)) return null;
  return [l.left ?? 0, l.top ?? 0, l.right, l.bottom];
}

export function planPsd(layers: PsdLayer[], width: number, height: number, prefix = ''): PsdPlan {
  // Origin: an [origin] layer anywhere, else the bottom centre of the canvas.
  let origin: [number, number] = [width / 2, height];
  const findOrigin = (ls: PsdLayer[]) => { for (const l of ls) { if (has(l.name ?? '', 'origin')) { const b = bounds(l); if (b) origin = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; } if (l.children) findOrigin(l.children); } };
  findOrigin(layers);
  const toWorld = (px: number, py: number): [number, number] => [round(px - origin[0]), round(origin[1] - py)];

  const plan: PsdPlan = { bones: [], slots: [], images: [], skins: [], origin };
  const bonePos = new Map<string, [number, number]>([['root', [0, 0]]]);
  const slotByName = new Map<string, PlannedSlot>();
  const taken = (set: { name: string }[]) => (n: string) => set.some((x) => x.name === n);
  const unique = (base: string, used: (n: string) => boolean) => { let n = base, i = 2; while (used(n)) n = `${base}${i++}`; return n; };

  type Ctx = { bone: string; folder: string; skin: string; slot: PlannedSlot | null; scale: number; pad: number; trim: boolean };
  const addLayer = (l: PsdLayer, raw: string, c: Ctx, merge: boolean) => {
    const lb = bounds(l);
    if (!lb) return;
    const base = clean(raw);
    const scale = Number(tag(raw, 'scale')) || c.scale;
    const pad = Math.max(0, Math.round(Number(tag(raw, 'pad')) || c.pad));
    const trimTag = tag(raw, 'trim');
    const trim = trimTag === undefined ? c.trim : trimTag?.toLowerCase() !== 'false';
    // Untrimmed: the picture is the whole canvas, so its centre is the canvas centre.
    const b: [number, number, number, number] = trim ? lb : [0, 0, width, height];
    const imgName = unique(prefix + c.folder + (tag(raw, 'path') ?? base), taken(plan.images));
    plan.images.push({ name: imgName, layer: l, merge, scale, pad, ...(trim ? {} : { full: [width, height] as [number, number] }) });
    const [cx, cy] = toWorld((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
    const [bx, by] = bonePos.get(c.bone) ?? [0, 0];
    const key = tag(raw, 'name') ?? base;
    const att: PlannedAttachment = { skin: c.skin, key, image: imgName, cx: round(cx - bx), cy: round(cy - by), width: b[2] - b[0], height: b[3] - b[1], mesh: has(raw, 'mesh'), scale };
    const parentMesh = tag(raw, 'mesh');
    if (parentMesh) att.linked = parentMesh;
    if (l.opacity !== undefined && l.opacity < 1) att.color = 'ffffff' + Math.round(l.opacity * 255).toString(16).padStart(2, '0');
    let slot = c.slot;
    if (!slot) {
      // Outside a [slot] group: one slot per layer name (shared by skins).
      const sname = c.skin !== 'default' ? base : unique(base, (n) => slotByName.has(n));
      slot = slotByName.get(sname) ?? null;
      if (!slot) { slot = { name: sname, bone: c.bone, setup: null, attachments: [] }; slotByName.set(sname, slot); plan.slots.push(slot); }
    }
    const blend = BLENDS[(l.blendMode ?? '').toLowerCase()];
    if (blend) slot.blend = blend;
    slot.attachments.push(att);
    if (c.skin !== 'default') slot.setup = key; // skin placeholders share the key
    else if (!c.slot || !l.hidden) slot.setup = key; // in a [slot] group the topmost visible layer wins (PSD lists bottom first)
  };

  const walk = (ls: PsdLayer[], c: Ctx) => {
    for (const l of ls) {
      const raw = l.name ?? 'layer';
      if (has(raw, 'ignore') || has(raw, 'origin')) continue;
      const inSlot = !!c.slot;
      if (l.hidden && !inSlot) continue;
      if (!l.children || has(raw, 'merge')) { addLayer(l, raw, c, !!l.children); continue; }
      const next: Ctx = { ...c };
      const name = clean(raw);
      const folder = tag(raw, 'folder');
      if (folder !== undefined) next.folder = c.folder + (folder ?? name) + '/';
      const sc = Number(tag(raw, 'scale'));
      if (sc) next.scale = sc;
      const pd = Number(tag(raw, 'pad'));
      if (pd >= 0 && tag(raw, 'pad') != null) next.pad = Math.round(pd);
      const tr = tag(raw, 'trim');
      if (tr !== undefined) next.trim = tr?.toLowerCase() !== 'false';
      const skin = tag(raw, 'skin');
      if (skin !== undefined) { next.skin = skin ?? name; if (!plan.skins.includes(next.skin)) plan.skins.push(next.skin); }
      const bone = tag(raw, 'bone');
      if (bone !== undefined) {
        const bb = bounds(l);
        const [wx, wy] = bb ? toWorld((bb[0] + bb[2]) / 2, bb[3]) : [0, 0];
        const bn = unique(bone ?? name, (n) => n === 'root' || plan.bones.some((x) => x.name === n));
        const [px, py] = bonePos.get(c.bone) ?? [0, 0];
        plan.bones.push({ name: bn, parent: c.bone, x: round(wx - px), y: round(wy - py) });
        bonePos.set(bn, [wx, wy]);
        next.bone = bn;
      }
      const slot = tag(raw, 'slot');
      if (slot !== undefined) {
        const sn = unique(slot ?? name, (n) => slotByName.has(n));
        const s: PlannedSlot = { name: sn, bone: next.bone, setup: null, attachments: [] };
        slotByName.set(sn, s); plan.slots.push(s);
        next.slot = s;
        const blend = BLENDS[(l.blendMode ?? '').toLowerCase()];
        if (blend) s.blend = blend;
      }
      walk(l.children, next);
    }
  };
  walk(layers, { bone: 'root', folder: '', skin: 'default', slot: null, scale: 1, pad: 0, trim: true });
  return plan;
}

const round = (v: number) => Math.round(v * 100) / 100;
