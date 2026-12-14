// Parts sheets: one picture holding many separate pieces of a character (arms, legs, armour plates), as artists and
// image generators deliver them. Finds each piece, takes a flat background colour out, and removes small stray marks
// such as joint pins or guide dots. Works on raw RGBA so it can be tested without a browser.

export interface Box { x: number; y: number; w: number; h: number; area: number; ids?: number[] }
export interface CutOptions { alphaMin?: number; gap?: number; minArea?: number; tolerance?: number; keepRatio?: number }

/** The background colour if the border of the picture is mostly one opaque colour, else null. */
export function borderColor(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): [number, number, number] | null {
  const counts = new Map<number, number>();
  let total = 0;
  const add = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    total++;
    if (rgba[p + 3] < 250) return;
    const key = ((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { add(0, y); add(w - 1, y); }
  let best = -1, n = 0;
  for (const [k, c] of counts) if (c > n) { n = c; best = k; }
  if (best < 0 || n < total * 0.6) return null;
  return [((best >> 10) & 31) * 8 + 4, ((best >> 5) & 31) * 8 + 4, (best & 31) * 8 + 4];
}

/**
 * Makes pixels close to `bg` transparent, with a soft edge and colour spill removed (a magenta or green background
 * would otherwise tint the outline). Returns how many pixels changed.
 */
export function keyOut(rgba: Uint8ClampedArray | Uint8Array, bg: [number, number, number], tolerance = 60): number {
  let changed = 0;
  const soft = tolerance * 1.6;
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3] === 0) continue;
    const d = Math.hypot(rgba[p] - bg[0], rgba[p + 1] - bg[1], rgba[p + 2] - bg[2]);
    if (d >= soft) continue;
    const a = d <= tolerance ? 0 : (d - tolerance) / (soft - tolerance);
    if (a < 1) {
      // Take the background's share out of the colour so the edge keeps the piece's own colour.
      for (let k = 0; k < 3; k++) rgba[p + k] = a > 0 ? Math.max(0, Math.min(255, Math.round((rgba[p + k] - bg[k] * (1 - a)) / a))) : 0;
      rgba[p + 3] = Math.round(rgba[p + 3] * a);
      changed++;
    }
  }
  return changed;
}

/**
 * Takes what is left of the background's tint out of the outline: pixels within `band` of the transparent edge whose
 * colour leans toward the background's hue lose that lean (a magenta halo turns to the grey or black line it was).
 * Colours of another hue, and everything deeper inside the piece, stay as drawn. Returns how many pixels changed.
 */
export function defringe(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, bg: [number, number, number], band = 2): number {
  const g0 = (bg[0] + bg[1] + bg[2]) / 3, c = [bg[0] - g0, bg[1] - g0, bg[2] - g0];
  const cc = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  if (cc < 900) return 0; // a grey background leaves no tint to take out
  // Distance (in steps) from the transparent outside, up to the band.
  const dist = new Uint8Array(w * h).fill(255);
  let edge: number[] = [];
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] < 128) { dist[i] = 0; edge.push(i); }
  for (let d = 1; d <= band && edge.length; d++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X;
        if (dist[j] > d) { dist[j] = d; next.push(j); }
      }
    }
    edge = next;
  }
  let changed = 0;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (dist[i] > band || rgba[p + 3] === 0) continue;
    const g = (rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3, v = [rgba[p] - g, rgba[p + 1] - g, rgba[p + 2] - g];
    const dot = v[0] * c[0] + v[1] * c[1] + v[2] * c[2], vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if (dot <= 0 || dot * dot < 0.64 * vv * cc) continue; // not the background's hue
    const k = dot / cc;
    for (let q = 0; q < 3; q++) rgba[p + q] = Math.max(0, Math.min(255, Math.round(rgba[p + q] - k * c[q])));
    changed++;
  }
  return changed;
}

/** Labels opaque pixels into 8-connected pieces. Returns the label per pixel (0 = empty) and each piece's box. */
export function label(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, alphaMin = 16): { labels: Int32Array; boxes: Box[] } {
  const labels = new Int32Array(w * h), boxes: Box[] = [], stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (labels[start] || rgba[start * 4 + 3] < alphaMin) continue;
    const id = boxes.length + 1;
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
    labels[start] = id; stack.push(start);
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i / w) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) {
          const j = ny * w + nx;
          if (!labels[j] && rgba[j * 4 + 3] >= alphaMin) { labels[j] = id; stack.push(j); }
        }
      }
    }
    boxes.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  return { labels, boxes };
}

/**
 * Finds the pieces of a parts sheet: opaque islands, merged when their pixels come closer than `gap` pixels (a shield
 * and its strap), dropping islands smaller than `minArea` pixels (joint pins, dots, stray marks). Two pieces whose boxes
 * overlap but whose pixels stay apart (a boot tucked under a long axe handle) stay separate. Sorted in reading order.
 * Each box carries `ids`: the island labels it is made of, for cutting it out with `crop(..., mask)`.
 */
export function findParts(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, o: CutOptions = {}): Box[] {
  return findPartsMasked(rgba, w, h, o).boxes;
}

export function findPartsMasked(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, o: CutOptions = {}): { boxes: Box[]; labels: Int32Array } {
  const { labels, boxes } = label(rgba, w, h, o.alphaMin ?? 16);
  const minArea = o.minArea ?? Math.max(64, (w * h) / 20000), gap = o.gap ?? 6;
  const keep = boxes.map((b) => b.area >= minArea);
  // Grow every kept island by half the gap: islands within `gap` pixels of each other now touch.
  const rad = Math.max(0, Math.ceil(gap / 2));
  const grown = new Int32Array(w * h);
  for (let i = 0; i < labels.length; i++) if (labels[i] && keep[labels[i] - 1]) grown[i] = labels[i];
  const parent = boxes.map((_, i) => i + 1);
  const find = (a: number): number => { while (parent[a - 1] !== a) { parent[a - 1] = parent[parent[a - 1] - 1]; a = parent[a - 1]; } return a; };
  const join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b) - 1] = Math.min(a, b); };
  if (rad) {
    // Square dilation in two passes; where two islands' growth meets, they join.
    const pass = (src: Int32Array, horizontal: boolean) => {
      const out = new Int32Array(w * h);
      const lines = horizontal ? h : w, len = horizontal ? w : h;
      for (let l = 0; l < lines; l++) for (let k = 0; k < len; k++) {
        const idx = horizontal ? l * w + k : k * w + l;
        const v = src[idx];
        if (!v) continue;
        for (let d = -rad; d <= rad; d++) {
          const kk = k + d;
          if (kk < 0 || kk >= len) continue;
          const j = horizontal ? l * w + kk : kk * w + l;
          if (!out[j]) out[j] = v; else if (out[j] !== v) join(out[j], v);
        }
      }
      return out;
    };
    pass(pass(grown, true), false);
  }
  const groups = new Map<number, Box & { ids: number[] }>();
  boxes.forEach((b, i) => {
    if (!keep[i]) return;
    const root = find(i + 1), g = groups.get(root);
    if (!g) { groups.set(root, { ...b, ids: [i + 1] }); return; }
    const x = Math.min(g.x, b.x), y = Math.min(g.y, b.y);
    g.w = Math.max(g.x + g.w, b.x + b.w) - x; g.h = Math.max(g.y + g.h, b.y + b.h) - y; g.x = x; g.y = y; g.area += b.area; g.ids.push(i + 1);
  });
  const list = [...groups.values()];
  const row = Math.max(8, Math.min(...list.map((b) => b.h), h) / 2);
  return { boxes: list.sort((a, b) => (Math.abs(a.y - b.y) < row ? a.x - b.x : a.y - b.y)), labels };
}

/**
 * Erases small islands inside one cut piece: anything under `keepRatio` of the biggest island, which takes out joint
 * pins and guide marks left on the art. Returns how many pixels were cleared.
 */
export function removeSpecks(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, keepRatio = 0.02, alphaMin = 16): number {
  const { labels, boxes } = label(rgba, w, h, alphaMin);
  if (boxes.length < 2) return 0;
  const big = Math.max(...boxes.map((b) => b.area)), cut = big * keepRatio;
  let n = 0;
  for (let i = 0; i < labels.length; i++) {
    const id = labels[i];
    if (id && boxes[id - 1].area < cut) { rgba[i * 4 + 3] = 0; n++; }
  }
  // Faint pixels that belonged to nothing kept are left as they are (soft edges).
  return n;
}

/**
 * Copies a box out of a sheet, with `pad` empty pixels around it (texture packers bleed into the padding). With the
 * sheet's `labels` (from findPartsMasked), only the box's own islands are copied, so a neighbour reaching into the box
 * stays out; faint edge pixels next to its islands come along.
 */
export function crop(rgba: Uint8ClampedArray | Uint8Array, w: number, b: Box, pad = 2, labels?: Int32Array): { data: Uint8ClampedArray; w: number; h: number } {
  const ow = b.w + pad * 2, oh = b.h + pad * 2, out = new Uint8ClampedArray(ow * oh * 4);
  const own = labels && b.ids ? new Set(b.ids) : null;
  for (let y = 0; y < b.h; y++) {
    const src = ((b.y + y) * w + b.x) * 4;
    if (!own) { out.set(rgba.subarray(src, src + b.w * 4), ((y + pad) * ow + pad) * 4); continue; }
    for (let x = 0; x < b.w; x++) {
      const i = (b.y + y) * w + b.x + x, id = labels![i];
      if (id ? !own.has(id) : !nearOwn(labels!, w, i, own)) continue;
      out.set(rgba.subarray(i * 4, i * 4 + 4), ((y + pad) * ow + pad + x) * 4);
    }
  }
  return { data: out, w: ow, h: oh };
}
/** An unlabelled (faint) pixel that touches one of the piece's own islands. */
function nearOwn(labels: Int32Array, w: number, i: number, own: Set<number>) {
  const x = i % w;
  for (const j of [i - 1, i + 1, i - w, i + w]) {
    if (j < 0 || j >= labels.length || (Math.abs((j % w) - x) > 1)) continue;
    if (own.has(labels[j])) return true;
  }
  return false;
}

/** Angle in degrees (y up, counter-clockwise) of the long axis of the opaque pixels, and how elongated they are (0..1). */
export function principalAxis(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, alphaMin = 16): { angle: number; elongation: number } {
  let n = 0, mx = 0, my = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] >= alphaMin) { n++; mx += x; my += y; }
  if (!n) return { angle: 0, elongation: 0 };
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] >= alphaMin) {
    const dx = x - mx, dy = -(y - my); // y up
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const angle = (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  return { angle, elongation: l1 > 0 ? 1 - l2 / l1 : 0 };
}
