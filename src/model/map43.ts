// Spine 4.3 transform constraint property mappings, kept on a document's transform constraint as `map43`:
// { properties: { from: { offset?, to: { to: { offset?, max?, scale? } } } }, localSource, localTarget, additive, clamp }.
// These helpers edit it as a flat list of rows, one per from → to link, the way the 4.3 editor shows them.

export const PROPS = ['rotate', 'x', 'y', 'scaleX', 'scaleY', 'shearY'] as const;
export type Prop = typeof PROPS[number];
export const PROP_LABEL: Record<Prop, string> = { rotate: '회전', x: '위치 X', y: '위치 Y', scaleX: '크기 X', scaleY: '크기 Y', shearY: '기울기 Y' };

export interface Map43 {
  properties: Record<string, { offset?: number; to: Record<string, { offset?: number; max?: number; scale?: number }> }>;
  localSource?: boolean; localTarget?: boolean; additive?: boolean; clamp?: boolean;
}
export interface Row { from: Prop; to: Prop; fromOffset: number; offset: number; max: number; scale: number }

export function rows(m: Map43): Row[] {
  const out: Row[] = [];
  for (const [from, e] of Object.entries(m.properties ?? {})) for (const [to, t] of Object.entries(e?.to ?? {})) {
    if (!PROPS.includes(from as Prop) || !PROPS.includes(to as Prop)) continue;
    out.push({ from: from as Prop, to: to as Prop, fromOffset: e.offset ?? 0, offset: t?.offset ?? 0, max: t?.max ?? 1, scale: t?.scale ?? 1 });
  }
  return out;
}

/** Writes rows back, grouped by source property in first-seen order (the order the runtime applies them). */
export function setRows(m: Map43, list: Row[]) {
  const props: Map43['properties'] = {};
  for (const r of list) {
    const e = (props[r.from] ??= { to: {} });
    if (r.fromOffset) e.offset = r.fromOffset; else if (!e.offset) delete e.offset;
    const t: { offset?: number; max?: number; scale?: number } = {};
    if (r.offset) t.offset = r.offset;
    if (r.max !== 1) t.max = r.max;
    if (r.scale !== 1) t.scale = r.scale;
    e.to[r.to] = t;
  }
  m.properties = props;
}

/** A property mapping that does exactly what the constraint does now: each of the six drives itself. */
export function enableMap(c: any): Map43 {
  const m: Map43 = { properties: Object.fromEntries(PROPS.map((p) => [p, { to: { [p]: {} } }])) };
  if (c.local) { m.localSource = true; m.localTarget = true; }
  if (c.relative) m.additive = true;
  c.map43 = m;
  return m;
}

/** Back to the 4.2 constraint: the closest local and relative settings stay. */
export function disableMap(c: any) {
  const m: Map43 | undefined = c.map43;
  if (!m) return;
  if (m.localTarget) c.local = true; else delete c.local;
  if (m.additive) c.relative = true; else delete c.relative;
  delete c.map43;
}

/** Changes one row. A change that would repeat another row's from → to pair is refused (returns false). */
export function editRow(m: Map43, i: number, patch: Partial<Row>): boolean {
  const list = rows(m);
  const r = { ...list[i], ...patch };
  if (list.some((o, j) => j !== i && o.from === r.from && o.to === r.to)) return false;
  // Every row from the same property shares its offset.
  if (patch.fromOffset !== undefined) for (const o of list) if (o.from === r.from) o.fromOffset = r.fromOffset;
  list[i] = r;
  setRows(m, list);
  return true;
}

/** Adds a link from one property to another that has none yet; returns its row index, or -1 when every pair is taken. */
export function addRow(m: Map43): number {
  const list = rows(m);
  for (const from of PROPS) for (const to of PROPS) {
    if (list.some((o) => o.from === from && o.to === to)) continue;
    list.push({ from, to, fromOffset: list.find((o) => o.from === from)?.fromOffset ?? 0, offset: 0, max: 1, scale: 1 });
    setRows(m, list);
    return rows(m).findIndex((o) => o.from === from && o.to === to);
  }
  return -1;
}

export function removeRow(m: Map43, i: number) {
  const list = rows(m);
  list.splice(i, 1);
  setRows(m, list);
}
