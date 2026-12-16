// Framing a part of the character in the viewport (zoom to selection): centre and zoom that fit a box with a
// margin, never closer than `maxZoom`, and never framing less than `minSpan` world units so a lone bone
// doesn't fill the screen.

export interface Box { x0: number; y0: number; x1: number; y1: number }

export function frameBox(b: Box, w: number, h: number, opts: { pad?: number; minSpan?: number; maxZoom?: number; minZoom?: number } = {}) {
  const pad = opts.pad ?? 80, minSpan = opts.minSpan ?? 120, maxZoom = opts.maxZoom ?? 8, minZoom = opts.minZoom ?? 0.05;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const sw = Math.max(minSpan, b.x1 - b.x0), sh = Math.max(minSpan, b.y1 - b.y0);
  const zoom = Math.max(minZoom, Math.min(maxZoom, Math.min(Math.max(1, w - pad) / sw, Math.max(1, h - pad) / sh)));
  return { x: cx, y: cy, zoom };
}

/** One step of a smooth camera move, eased so it slows into place. `t` runs from 0 to 1. */
export function easeCam(from: { x: number; y: number; zoom: number }, to: { x: number; y: number; zoom: number }, t: number) {
  const k = t >= 1 ? 1 : 1 - Math.pow(1 - t, 3);
  // Zoom in log space, so zooming in and out feel the same speed.
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * k) };
}
