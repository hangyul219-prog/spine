// Snapping, as in Spine's toolbar: while dragging, rotation lands on whole steps of degrees, position on a grid and scale on
// steps. Holding Ctrl flips it for that drag (off when on, the usual step when off).
export type SnapKind = 'rotate' | 'translate' | 'scale';
export type Snap = Record<SnapKind, number>;

export const SNAP_DEFAULT: Snap = { rotate: 15, translate: 10, scale: 0.1 };
export const SNAP_OPTIONS: Record<SnapKind, number[]> = {
  rotate: [5, 15, 30, 45, 90],
  translate: [1, 5, 10, 25, 50, 100],
  scale: [0.05, 0.1, 0.25, 0.5],
};

/** The step to use for one drag: 0 means no snapping. */
export function snapStep(snap: Snap, kind: SnapKind, flip: boolean): number {
  const s = snap[kind] > 0 ? snap[kind] : 0;
  return flip ? (s ? 0 : SNAP_DEFAULT[kind]) : s;
}

/** Rounds to the nearest step (no change when step is 0). Scale never snaps to 0, which would flatten the bone. */
export function snapTo(v: number, step: number, keepNonZero = false): number {
  if (!(step > 0)) return v;
  let out = Math.round(v / step) * step;
  if (keepNonZero && Math.abs(out) < 1e-9) out = v < 0 ? -step : step;
  return Math.round(out * 1e6) / 1e6;
}

export function parseSnap(text: string | null): Snap {
  const out: Snap = { rotate: 0, translate: 0, scale: 0 };
  try {
    const j = JSON.parse(text ?? '{}');
    for (const k of Object.keys(out) as SnapKind[]) if (typeof j?.[k] === 'number' && j[k] >= 0 && j[k] <= 1000) out[k] = j[k];
  } catch { /* keep defaults */ }
  return out;
}
