// A small painter for example art: shapes given as signed distance functions (pixels, positive inside),
// stacked in layers, lit as rounded volumes with two-step cel shading, inked outlines and inner lines,
// and optional strokes for details such as hair strands or laces. Images are y-down, like PNGs.

export interface Picture { w: number; h: number; rgba: Uint8Array }
export type SDF = (x: number, y: number) => number;
type RGB = [number, number, number];

export const hex = (s: string): RGB => [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];

export interface Layer {
  f: SDF;
  color: string;
  /** Rounding radius: how far in from the edge the surface turns to face the viewer. */
  round?: number;
  /** Extra shine where the light hits straight on (metal, leather). */
  gloss?: number;
  /** Paint without shading. */
  flat?: boolean;
  /** Only where the layers below already paint (trims, patterns, shading shapes). */
  clip?: boolean;
  /** Draw a thin ink line where this layer meets what is under it. */
  line?: boolean;
  opacity?: number;
}
export interface Stroke { pts: number[]; width: number; color: string; opacity?: number; clip?: boolean }
export interface PaintOptions {
  /** Ink outline width around the whole picture, in pixels. 0 for none. */
  ink?: number;
  inkColor?: string;
  /** Light direction in the picture, x right and y down, toward the viewer. */
  light?: [number, number, number];
  /** Brightness of the shadow and core shadow steps. */
  steps?: [number, number];
  /** Picture edges where the outline is left off, so the shape can run on under another part. */
  open?: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean };
  strokes?: Stroke[];
}

const smooth = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

export function paintLayers(w: number, h: number, layers: Layer[], o: PaintOptions = {}): Picture {
  const rgba = new Uint8Array(w * h * 4);
  const ink = hex(o.inkColor ?? '1a1214'), inkW = o.ink ?? 1.8;
  const L = o.light ?? [-0.5, -0.62, 0.6];
  const ll = Math.hypot(...L); const lx = L[0] / ll, ly = L[1] / ll, lz = L[2] / ll;
  const [s1, s2] = o.steps ?? [0.76, 0.6];
  const base = layers.filter((l) => !l.clip);
  const U = (x: number, y: number) => {
    let d = -Infinity;
    for (const l of base) d = Math.max(d, l.f(x, y));
    // An open edge: treat the shape as running on past the border there.
    if (o.open?.left && x < 3) d = Math.max(d, Math.min(d + (3 - x) * 4, 6));
    if (o.open?.right && x > w - 3) d = Math.max(d, Math.min(d + (x - w + 3) * 4, 6));
    if (o.open?.top && y < 3) d = Math.max(d, Math.min(d + (3 - y) * 4, 6));
    if (o.open?.bottom && y > h - 3) d = Math.max(d, Math.min(d + (y - h + 3) * 4, 6));
    return d;
  };
  const strokeSdf = (s: Stroke): SDF => (x, y) => {
    let best = Infinity;
    for (let i = 0; i + 3 < s.pts.length; i += 2) best = Math.min(best, segDist(x, y, s.pts[i], s.pts[i + 1], s.pts[i + 2], s.pts[i + 3]));
    return s.width / 2 - best;
  };
  const strokes = (o.strokes ?? []).map((s) => ({ s, f: strokeSdf(s), c: hex(s.color) }));
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const x = px + 0.5, y = py + 0.5;
    const u = U(x, y);
    if (u <= -0.5) continue;
    const cover = Math.min(1, u + 0.5);
    let col: RGB = [0, 0, 0];
    let under = -1;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      let d = l.f(x, y);
      if (l.clip) d = Math.min(d, u);
      if (d <= -0.5) continue;
      const a = Math.min(1, d + 0.5) * (l.opacity ?? 1);
      let c = hex(l.color) as RGB;
      if (!l.flat) {
        // Surface normal of a rounded volume: flat in the middle, turning away near the edge.
        const r = l.round ?? 7;
        const gx = l.f(x + 1, y) - l.f(x - 1, y), gy = l.f(x, y + 1) - l.f(x, y - 1), gl = Math.hypot(gx, gy) || 1;
        const t = Math.max(0, Math.min(1, d / r)), edge = 1 - t;
        const nz = Math.sqrt(Math.max(0, 1 - edge * edge)), nxy = edge;
        const nx = (-gx / gl) * nxy, ny = (-gy / gl) * nxy;
        const lam = nx * lx + ny * ly + nz * lz;
        let k = 1;
        k = s2 + (s1 - s2) * smooth(0.02, 0.1, lam);
        k = k + (1 - k) * smooth(0.38, 0.46, lam);
        c = c.map((v) => v * k) as RGB;
        if (l.gloss) { const sh = smooth(0.88, 0.94, lam) * l.gloss; c = c.map((v) => v + (255 - v) * sh) as RGB; }
      }
      if (l.line && under >= 0) { const lineK = smooth(0.4, 1.3, d); c = c.map((v, j) => ink[j] + (v - ink[j]) * (0.35 + 0.65 * lineK)) as RGB; }
      col = col.map((v, j) => v + (c[j] - v) * a) as RGB;
      under = i;
    }
    for (const { s, f, c } of strokes) {
      let d = f(x, y);
      if (s.clip !== false) d = Math.min(d, u - 1);
      if (d <= -0.5) continue;
      const a = Math.min(1, d + 0.5) * (s.opacity ?? 1);
      col = col.map((v, j) => v + (c[j] - v) * a) as RGB;
    }
    if (inkW > 0 && u < inkW + 0.5) { const t = smooth(inkW - 0.6, inkW + 0.5, u); col = col.map((v, j) => ink[j] + (v - ink[j]) * t) as RGB; }
    const i4 = (py * w + px) * 4;
    rgba[i4] = Math.max(0, Math.min(255, Math.round(col[0])));
    rgba[i4 + 1] = Math.max(0, Math.min(255, Math.round(col[1])));
    rgba[i4 + 2] = Math.max(0, Math.min(255, Math.round(col[2])));
    rgba[i4 + 3] = Math.round(cover * 255);
  }
  return { w, h, rgba };
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

// ---- shapes

export const circle = (cx: number, cy: number, r: number): SDF => (x, y) => r - Math.hypot(x - cx, y - cy);
export const ellipse = (cx: number, cy: number, rx: number, ry: number): SDF => (x, y) => {
  const dx = (x - cx) / rx, dy = (y - cy) / ry, k = Math.hypot(dx, dy);
  // A first-order distance: exact on the axes, close enough elsewhere for shading.
  const g = Math.hypot(dx / rx, dy / ry) || 1;
  return (1 - k) * (k / g);
};
/** A capsule from a to b whose radius goes from ra to rb. */
export const limb = (ax: number, ay: number, bx: number, by: number, ra: number, rb = ra): SDF => (x, y) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return ra + (rb - ra) * t - Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
export const rect = (x0: number, y0: number, x1: number, y1: number, r = 0): SDF => (x, y) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = (x1 - x0) / 2 - r, hh = (y1 - y0) / 2 - r;
  const qx = Math.abs(x - cx) - hw, qy = Math.abs(y - cy) - hh;
  return r - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
};
export const poly = (pts: number[]): SDF => (x, y) => {
  let inside = false, best = Infinity;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const ax = pts[j], ay = pts[j + 1], bx = pts[i], by = pts[i + 1];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    best = Math.min(best, segDist(x, y, ax, ay, bx, by));
  }
  return inside ? best : -best;
};
/** A closed shape through points, smoothed with Catmull-Rom splines. */
export const blob = (pts: number[], steps = 8): SDF => poly(spline(pts, steps, true));
export function spline(pts: number[], steps = 8, closed = false): number[] {
  const n = pts.length / 2, out: number[] = [];
  const P = (i: number) => { const k = closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)); return [pts[k * 2], pts[k * 2 + 1]]; };
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      for (let c = 0; c < 2; c++) out.push(0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3));
    }
  }
  if (!closed) out.push(...P(n - 1));
  return out;
}
export const union = (...fs: SDF[]): SDF => (x, y) => Math.max(...fs.map((f) => f(x, y)));
export const cut = (a: SDF, b: SDF): SDF => (x, y) => Math.min(a(x, y), -b(x, y));
export const meet = (a: SDF, b: SDF): SDF => (x, y) => Math.min(a(x, y), b(x, y));
/** Smooth union: blends two shapes with a fillet of size k. */
export const soft = (k: number, ...fs: SDF[]): SDF => (x, y) => {
  let d = fs[0](x, y);
  for (let i = 1; i < fs.length; i++) {
    const e = fs[i](x, y), hh = Math.max(k - Math.abs(d - e), 0) / k;
    d = Math.max(d, e) + hh * hh * k * 0.25;
  }
  return d;
};
export const shift = (f: SDF, dx: number, dy: number): SDF => (x, y) => f(x - dx, y - dy);
