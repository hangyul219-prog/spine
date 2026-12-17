// Curve copy/paste and saved curves: take the ease from one key and put it on others, and keep hand-made curves
// as named presets that come back in later sessions.
import type { Norm } from './keys';

export interface SavedCurve { name: string; curve: Norm }

/** A curve that is safe to apply: linear, stepped, or four finite numbers with x inside 0..1 (as Spine requires). */
export function validCurve(c: unknown): c is Norm {
  if (c === null || c === 'stepped') return true;
  if (!Array.isArray(c) || c.length !== 4 || !c.every((v) => typeof v === 'number' && Number.isFinite(v))) return false;
  return c[0] >= 0 && c[0] <= 1 && c[2] >= 0 && c[2] <= 1 && Math.abs(c[1]) <= 10 && Math.abs(c[3]) <= 10;
}

/** Reads the saved list, dropping anything broken, duplicate names keep the first. */
export function parseCurves(text: string | null | undefined): SavedCurve[] {
  let raw: unknown;
  try { raw = JSON.parse(text ?? '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const out: SavedCurve[] = [], seen = new Set<string>();
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const name = typeof (e as any).name === 'string' ? (e as any).name.trim().slice(0, 40) : '';
    if (!name || seen.has(name) || !validCurve((e as any).curve)) continue;
    seen.add(name); out.push({ name, curve: (e as any).curve });
    if (out.length >= 40) break;
  }
  return out;
}

/** Adds or replaces a saved curve by name (newest last), keeping at most 40. */
export function saveCurve(list: SavedCurve[], name: string, curve: Norm): SavedCurve[] {
  const n = name.trim().slice(0, 40);
  if (!n || !validCurve(curve)) return list;
  return [...list.filter((c) => c.name !== n), { name: n, curve }].slice(-40);
}

export function removeCurve(list: SavedCurve[], name: string): SavedCurve[] {
  return list.filter((c) => c.name !== name);
}
