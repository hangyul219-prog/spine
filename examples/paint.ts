// A small painter for example art: shapes given as signed distance functions (in picture units, positive
// inside), stacked in layers and lit as rounded volumes. Shading is soft with one firm terminator, shadows shift
// toward a cool or warm shadow colour, a cool rim light catches the edges facing away from the key light, trims
// cast small contact shadows on what is under them, and materials carry a fine grain. The outline is a dark
// version of the colour under it, heavier on the shadow side. Pictures are painted `density` pixels per unit,
// so the same drawing can be exported sharp at any size. Images are y-down, like PNGs.

export interface Picture { w: number; h: number; rgba: Uint8Array; /** Pixels per unit of the drawing. */ scale?: number }
export type SDF = (x: number, y: number) => number;
type RGB = [number, number, number];

export const hex = (s: string): RGB => [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];

export interface Layer {
  f: SDF;
  color: string;
  /** Rounding radius: how far in from the edge the surface turns to face the viewer. */
  round?: number;
  /** Shine where the light hits straight on: about 0.3 for leather, 1 for polished metal. */
  gloss?: number;
  /** Paint without shading. */
  flat?: boolean;
  /** Only where the layers below already paint (trims, patterns, shading shapes). */
  clip?: boolean;
  /** Draw a thin ink line where this layer meets what is under it. */
  line?: boolean;
  opacity?: number;
  /** Colour of the shadow side; by default the colour darkened toward a cool violet. */
  shade?: string;
  /** Fine surface grain (cloth, leather): 0 to about 0.15. */
  grain?: number;
  /** Strength of the rim light, default 1. */
  rim?: number;
}
export interface Stroke { pts: number[]; width: number; color: string; opacity?: number; clip?: boolean }
export interface PaintOptions {
  /** Ink outline width around the whole picture, in units. 0 for none. */
  ink?: number;
  inkColor?: string;
  /** Light direction in the picture, x right and y down, toward the viewer. */
  light?: [number, number, number];
  /** Picture edges where the outline is left off, so the shape can run on under another part. */
  open?: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean };
  strokes?: Stroke[];
  /** Pixels per unit (default DENSITY). */
  density?: number;
}

/** Default pixels per unit for every picture painted here. */
export let DENSITY = 3;
export const setDensity = (d: number) => { DENSITY = d; };

const smooth = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const RIM: RGB = [150, 180, 235];
const WARM: RGB = [255, 244, 226];

export function paintLayers(w: number, h: number, layers: Layer[], o: PaintOptions = {}): Picture {
  const D = o.density ?? DENSITY, W = Math.ceil(w * D), H = Math.ceil(h * D);
  const rgba = new Uint8Array(W * H * 4);
  const inkBase = hex(o.inkColor ?? '1a1214'), inkW = o.ink ?? 1.4;
  const L = o.light ?? [-0.5, -0.62, 0.6];
  const ll = Math.hypot(...L); const lx = L[0] / ll, ly = L[1] / ll, lz = L[2] / ll;
  const fl = Math.hypot(lx, ly) || 1;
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
  const cols = layers.map((l) => hex(l.color));
  const shades = layers.map((l, i) => l.shade ? hex(l.shade) : [cols[i][0] * 0.5, cols[i][1] * 0.44, cols[i][2] * 0.6] as RGB);
  const e = 0.5 / D;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const x = (px + 0.5) / D, y = (py + 0.5) / D;
    const u = U(x, y);
    if (u * D <= -0.5) continue;
    const cover = Math.min(1, u * D + 0.5);
    let col: RGB = [0, 0, 0];
    let under = -1, lastBase: RGB = cols[0];
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      let d = l.f(x, y);
      if (l.clip) d = Math.min(d, u);
      if (d * D <= -0.5) continue;
      const a = Math.min(1, d * D + 0.5) * (l.opacity ?? 1);
      let c: RGB = cols[i];
      if (!l.flat) {
        // Surface normal of a rounded volume: flat in the middle, turning away near the edge.
        const r = l.round ?? 7;
        const gx = l.f(x + e, y) - l.f(x - e, y), gy = l.f(x, y + e) - l.f(x, y - e), gl = Math.hypot(gx, gy) || 1;
        const t = Math.max(0, Math.min(1, d / r)), edge = 1 - t;
        const nz = Math.sqrt(Math.max(0, 1 - edge * edge)), nxy = edge;
        const nx = (-gx / gl) * nxy, ny = (-gy / gl) * nxy;
        const lam = nx * lx + ny * ly + nz * lz;
        // Soft half-lambert with one firm terminator, shading from the shadow colour to a warm lit colour.
        const half = lam * 0.5 + 0.5;
        let k = 0.55 * smooth(0.2, 0.75, half) + 0.45 * smooth(0.5, 0.56, half);
        // Contact shadows: a layer above this one, nudged toward the light, darkens it here.
        let occ = 0;
        for (let j = i + 1; j < layers.length; j++) {
          const lj = layers[j];
          if (lj.flat || (lj.opacity ?? 1) < 0.6) continue;
          const here = lj.f(x, y);
          if (here > 0) continue;
          const there = lj.f(x + lx / fl * 1.6, y + ly / fl * 1.6);
          if (there > 0) occ = Math.max(occ, smooth(0, 1.2, there) * smooth(-2.2, 0, here));
        }
        k *= 1 - 0.55 * occ;
        c = mix(shades[i], [cols[i][0] * WARM[0] / 255, cols[i][1] * WARM[1] / 255, cols[i][2] * WARM[2] / 255], k);
        // Bounce light lifts the deepest shadows a little.
        c = mix(c, cols[i], 0.12 * (1 - k) * smooth(0.3, 1, nz));
        // Cool rim light on edges turned away from the key light.
        const back = Math.max(0, -(nx * lx + ny * ly) / fl);
        const rim = smooth(0.35, 0.85, edge) * back * (l.rim ?? 1) * 0.42;
        c = mix(c, RIM, rim * (1 - occ));
        if (l.gloss) {
          const sp = smooth(0.82, 0.95, lam) * l.gloss;
          c = mix(c, [255, 252, 244], sp);
          // Polished metal also mirrors a dark band under the highlight.
          if (l.gloss > 0.7) c = mix(c, [c[0] * 0.55, c[1] * 0.55, c[2] * 0.6], 0.5 * smooth(0.35, 0.5, lam) * (1 - smooth(0.55, 0.7, lam)));
        }
        if (l.grain) { const g = (noise(x * 1.3, y * 1.3) * 0.6 + noise(x * 4.1, y * 4.1) * 0.4 - 0.5) * 2 * l.grain; c = c.map((v) => v * (1 + g)) as RGB; }
      }
      if (l.line && under >= 0) { const lineK = smooth(0.25, 0.9, d); const dk: RGB = [c[0] * 0.3, c[1] * 0.26, c[2] * 0.32]; c = mix(dk, c, 0.25 + 0.75 * lineK); }
      col = mix(col, c, a);
      under = i; lastBase = cols[i];
    }
    for (const { s, f, c } of strokes) {
      let d = f(x, y);
      if (s.clip !== false) d = Math.min(d, u - 0.6);
      if (d * D <= -0.5) continue;
      const a = Math.min(1, d * D + 0.5) * (s.opacity ?? 1);
      col = mix(col, c, a);
    }
    if (inkW > 0) {
      // Heavier ink on the shadow side of the silhouette.
      const gx = U(x + e, y) - U(x - e, y), gy = U(x, y + e) - U(x, y - e), gl = Math.hypot(gx, gy) || 1;
      const away = Math.max(0, ((gx / gl) * lx + (gy / gl) * ly) / fl);
      const wgt = inkW * (0.7 + 0.7 * away);
      if (u < wgt + 0.5 / D) {
        const t = smooth(wgt - 0.45, wgt + 0.4, u);
        const ink = mix(inkBase, [lastBase[0] * 0.22, lastBase[1] * 0.2, lastBase[2] * 0.24], 0.45);
        col = mix(ink, col, t);
      }
    }
    const i4 = (py * W + px) * 4;
    rgba[i4] = Math.max(0, Math.min(255, Math.round(col[0])));
    rgba[i4 + 1] = Math.max(0, Math.min(255, Math.round(col[1])));
    rgba[i4 + 2] = Math.max(0, Math.min(255, Math.round(col[2])));
    rgba[i4 + 3] = Math.round(cover * 255);
  }
  return { w: W, h: H, rgba, scale: D };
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
