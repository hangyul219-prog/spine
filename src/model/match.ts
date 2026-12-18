// Lines pieces up on a finished illustration. A parts sheet holds the pieces scattered and upright; the full
// picture shows where each one goes. For every piece this finds the spot, turn and size at which its pixels look
// most like the picture's, so the pieces can be placed for rigging without dragging each one into place by hand.
//
// The search compares colours, not edges, at two sizes: a quick pass over the whole picture at 1/8 size with a
// few hundred of the piece's pixels, then a fine pass at 1/2 size around the best few spots. Parts of a piece
// hidden in the picture (a thigh under a skirt, a tail behind the body) cost a fixed amount instead of counting
// against the match, so a piece that is partly covered still finds its place. Pieces that look alike (two ears,
// two shins) are told apart by not letting two of them take the same spot.

export interface Raster { w: number; h: number; rgba: Uint8Array | Uint8ClampedArray }
export interface Placement {
  /** Where the piece's centre lands in the picture, in picture pixels. */
  x: number; y: number;
  /** Turn in degrees (counter-clockwise on screen) and size relative to the piece. */
  rotation: number; scale: number;
  /** Mean colour difference of the piece's pixels over the picture, lower is better (0 to 1). */
  cost: number;
  /** Share of the piece's pixels that land on the figure in the picture. */
  covered: number;
}
export interface MatchOptions {
  /** Turns to try, in degrees either way. */
  maxTurn?: number;
  /** Sizes to try, as [smallest, largest] relative to the piece. */
  scales?: [number, number];
  /** Spots already taken by other pieces, each a mask over the picture at 1/8 size, to keep alike pieces apart. */
  taken?: Uint8Array[];
  /** Look only within `radius` picture pixels of this spot, for a piece dragged roughly into place. */
  near?: { x: number; y: number; radius: number; rotation?: number };
  /** Step between sizes tried in the quick pass. */
  scaleStep?: number;
}

const CAP = 1; // cost of a pixel that is hidden or off the figure, on the 0..1 scale

/** A smaller copy, averaging colour over opaque pixels only so outlines do not bleed into the background. */
export function shrink(r: Raster, f: number): Raster & { a: Float32Array; c: Float32Array } {
  const w = Math.max(1, Math.floor(r.w / f)), h = Math.max(1, Math.floor(r.h / f));
  const a = new Float32Array(w * h), c = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = 0, sa = 0, s0 = 0, s1 = 0, s2 = 0;
    for (let yy = y * f; yy < (y + 1) * f && yy < r.h; yy++) for (let xx = x * f; xx < (x + 1) * f && xx < r.w; xx++) {
      const p = (yy * r.w + xx) * 4, al = r.rgba[p + 3] / 255;
      n++; sa += al;
      if (al > 0.5) { s0 += r.rgba[p]; s1 += r.rgba[p + 1]; s2 += r.rgba[p + 2]; }
    }
    const o = y * w + x, k = sa / n;
    a[o] = k;
    const m = Math.max(1, Math.round(sa));
    c[o * 3] = s0 / m; c[o * 3 + 1] = s1 / m; c[o * 3 + 2] = s2 / m;
  }
  return { w, h, rgba: new Uint8Array(0), a, c };
}

interface Sample { dx: number; dy: number; r: number; g: number; b: number }

/** Up to `n` of the piece's solid pixels spread evenly over it, as offsets from its centre at size 1/f. */
function samples(piece: ReturnType<typeof shrink>, n: number): Sample[] {
  const all: Sample[] = [];
  const cx = piece.w / 2, cy = piece.h / 2;
  for (let y = 0; y < piece.h; y++) for (let x = 0; x < piece.w; x++) {
    const o = y * piece.w + x;
    if (piece.a[o] < 0.9) continue;
    all.push({ dx: x + 0.5 - cx, dy: y + 0.5 - cy, r: piece.c[o * 3], g: piece.c[o * 3 + 1], b: piece.c[o * 3 + 2] });
  }
  if (all.length <= n) return all;
  const step = all.length / n, out: Sample[] = [];
  for (let i = 0; i < n; i++) out.push(all[Math.floor(i * step)]);
  return out;
}

function turned(s: Sample[], deg: number, scale: number): Int32Array {
  // Screen y points down, so a counter-clockwise turn on screen is clockwise in these coordinates.
  const t = -deg * Math.PI / 180, cs = Math.cos(t) * scale, sn = Math.sin(t) * scale;
  const out = new Int32Array(s.length * 2);
  s.forEach((p, i) => { out[i * 2] = Math.round(p.dx * cs - p.dy * sn); out[i * 2 + 1] = Math.round(p.dx * sn + p.dy * cs); });
  return out;
}

function costAt(pic: ReturnType<typeof shrink>, s: Sample[], off: Int32Array, cx: number, cy: number, limit: number): [number, number] {
  let sum = 0, on = 0;
  const n = s.length;
  for (let i = 0; i < n; i++) {
    const x = cx + off[i * 2], y = cy + off[i * 2 + 1];
    if (x < 0 || y < 0 || x >= pic.w || y >= pic.h) { sum += CAP; if (sum > limit) return [Infinity, 0]; continue; }
    const o = y * pic.w + x;
    if (pic.a[o] < 0.5) { sum += CAP; if (sum > limit) return [Infinity, 0]; continue; }
    on++;
    const p = s[i];
    const d = (Math.abs(pic.c[o * 3] - p.r) + Math.abs(pic.c[o * 3 + 1] - p.g) + Math.abs(pic.c[o * 3 + 2] - p.b)) / 240;
    sum += d < CAP ? d : CAP;
    if (sum > limit) return [Infinity, 0];
  }
  return [sum / n, on / n];
}

interface Cand { x: number; y: number; rot: number; scale: number; cost: number; covered: number }

/** Finds where `piece` sits in `picture`. Returns the best few spots, best first. */
export function matchPiece(picture: Raster, piece: Raster, o: MatchOptions = {}, prepared?: { coarse: ReturnType<typeof shrink>; fine: ReturnType<typeof shrink> }): Placement[] {
  const maxTurn = o.maxTurn ?? 45, [s0, s1] = o.scales ?? [0.85, 1.15];
  const coarse = prepared?.coarse ?? shrink(picture, 8), fine = prepared?.fine ?? shrink(picture, 2);
  const pc = shrink(piece, 8), pf = shrink(piece, 2);
  const sc = samples(pc, 220);
  if (!sc.length) return [];
  const cands: Cand[] = [];
  const keep = 12;
  let worst = Infinity;
  const push = (c: Cand) => {
    cands.push(c); cands.sort((p, q) => p.cost - q.cost);
    // Keep spots apart, so the few kept are different places and not one place many times.
    for (let i = cands.length - 1; i > 0; i--) for (let j = 0; j < i; j++) {
      if (Math.hypot(cands[i].x - cands[j].x, cands[i].y - cands[j].y) < 3) { cands.splice(i, 1); break; }
    }
    if (cands.length > keep) cands.length = keep;
    worst = cands.length === keep ? cands[keep - 1].cost : Infinity;
  };
  const taken = o.taken ?? [];
  const nr = o.near, r0 = nr?.rotation ?? 0;
  const inRange = (cx: number, cy: number) => !nr || Math.hypot(cx * 8 + 4 - nr.x, cy * 8 + 4 - nr.y) <= nr.radius;
  for (let rot = r0 - maxTurn; rot <= r0 + maxTurn; rot += 5) {
    for (let sc0 = s0; sc0 <= s1 + 1e-9; sc0 += o.scaleStep ?? 0.075) {
      const off = turned(sc, rot, sc0);
      for (let cy = 0; cy < coarse.h; cy++) for (let cx = 0; cx < coarse.w; cx++) {
        if (coarse.a[cy * coarse.w + cx] < 0.3 || !inRange(cx, cy)) continue; // a piece's centre lies on the figure
        const [c, cov] = costAt(coarse, sc, off, cx, cy, worst * sc.length);
        if (c === Infinity) continue;
        let pen = 0;
        for (const t of taken) if (t[cy * coarse.w + cx]) pen += 0.08;
        if (c + pen < worst) push({ x: cx, y: cy, rot, scale: sc0, cost: c + pen, covered: cov });
      }
    }
  }
  // Fine pass around each kept spot, at 1/2 size with more of the piece's pixels.
  const sf = samples(pf, 2500);
  const out: Placement[] = [];
  for (const c of cands) {
    let best = { x: c.x * 4 + 2, y: c.y * 4 + 2, rot: c.rot, scale: c.scale, cost: Infinity, covered: 0 };
    const tryAt = (x: number, y: number, rot: number, scale: number, off: Int32Array) => {
      const [k, cov] = costAt(fine, sf, off, x, y, best.cost * sf.length);
      if (k < best.cost) best = { x, y, rot, scale, cost: k, covered: cov };
    };
    // Turn and size first on a coarse grid of spots, then spot by spot, then a last small turn and size.
    for (let rot = c.rot - 4; rot <= c.rot + 4; rot += 2) for (let s = c.scale - 0.05; s <= c.scale + 0.05 + 1e-9; s += 0.025) {
      const off = turned(sf, rot, s);
      for (let y = best.y - 8; y <= best.y + 8; y += 2) for (let x = best.x - 8; x <= best.x + 8; x += 2) tryAt(x, y, rot, s, off);
    }
    for (let pass = 0; pass < 2; pass++) {
      const r0 = best.rot, s0b = best.scale, x0 = best.x, y0 = best.y;
      for (let rot = r0 - 1.5; rot <= r0 + 1.5; rot += 0.5) for (let s = s0b - 0.02; s <= s0b + 0.02 + 1e-9; s += 0.01) {
        const off = turned(sf, rot, s);
        for (let y = y0 - 2; y <= y0 + 2; y++) for (let x = x0 - 2; x <= x0 + 2; x++) tryAt(x, y, rot, s, off);
      }
    }
    // The fine picture is 1/2 size: centre of a fine pixel back in picture pixels.
    out.push({ x: best.x * 2 + 1, y: best.y * 2 + 1, rotation: best.rot, scale: best.scale, cost: best.cost, covered: best.covered });
  }
  out.sort((p, q) => p.cost - q.cost);
  return out;
}

/** The picture-sized mask (at 1/8 size) a placed piece covers, to keep alike pieces from taking the same spot. */
export function footprint(picture: { w: number; h: number }, piece: Raster, p: Placement): Uint8Array {
  const w = Math.floor(picture.w / 8), h = Math.floor(picture.h / 8);
  const m = new Uint8Array(w * h);
  const pc = shrink(piece, 8);
  const s = samples(pc, 100000);
  const off = turned(s, p.rotation, p.scale);
  const cx = Math.round(p.x / 8), cy = Math.round(p.y / 8);
  for (let i = 0; i < s.length; i++) {
    const x = cx + off[i * 2], y = cy + off[i * 2 + 1];
    if (x >= 0 && y >= 0 && x < w && y < h) m[y * w + x] = 1;
  }
  return m;
}

/**
 * Places many pieces on one picture. The surest pieces go first, and each later piece pays for landing where an
 * earlier one already is, so two ears or two shins end up on different sides.
 */
export function matchAll(picture: Raster, pieces: Raster[], o: MatchOptions & { sameScale?: boolean } = {}): Placement[] & { scale?: number } {
  const coarse = shrink(picture, 8), fine = shrink(picture, 2);
  let opts = o;
  let common: number | undefined;
  if (o.sameScale !== false && !o.scales) {
    // A sheet is drawn at one size, so learn that size from the biggest pieces (they show most of themselves in
    // the picture) over a wide range, then hold every piece close to it. Without this a covered piece shrinks
    // to fit the part of it that shows.
    const solid = (r: Raster) => { let n = 0; for (let k = 3; k < r.rgba.length; k += 4) if (r.rgba[k] > 128) n++; return n; };
    const big = pieces.map((p, i) => [solid(p), i]).sort((a, b) => b[0] - a[0]).slice(0, Math.min(4, pieces.length)).map((x) => x[1]);
    const found = big.map((i) => matchPiece(picture, pieces[i], { ...o, scales: [0.5, 2], scaleStep: 0.1 }, { coarse, fine })[0]).filter(Boolean)
      .sort((a, b) => a.cost - b.cost).slice(0, 3).map((p) => p.scale).sort((a, b) => a - b);
    if (found.length) { common = found[Math.floor(found.length / 2)]; opts = { ...o, scales: [common * 0.94, common * 1.06], scaleStep: 0.04 * common }; }
  }
  const first = pieces.map((p) => matchPiece(picture, p, opts, { coarse, fine }));
  const order = pieces.map((_, i) => i).sort((a, b) => (first[a][0]?.cost ?? 9) - (first[b][0]?.cost ?? 9));
  const placed: Placement[] = new Array(pieces.length);
  const marks: Uint8Array[] = [];
  for (const i of order) {
    // Re-score the kept spots against what is already placed; overlap with another piece costs in proportion.
    let best: Placement | undefined, bestCost = Infinity;
    for (const c of first[i]) {
      const m = footprint(picture, pieces[i], c);
      let area = 0, over = 0;
      for (let k = 0; k < m.length; k++) if (m[k]) { area++; for (const t of marks) if (t[k]) { over++; break; } }
      const share = area ? over / area : 0;
      const total = c.cost + (share > 0.5 ? (share - 0.5) * 0.6 : 0);
      if (total < bestCost) { bestCost = total; best = c; }
    }
    if (!best) continue;
    placed[i] = best;
    marks.push(footprint(picture, pieces[i], best));
  }
  return Object.assign(placed, { scale: common });
}
