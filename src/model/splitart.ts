// Cuts one whole-character picture into pieces, one per bone, so a single illustration can be rigged as
// cut-out parts. Each opaque pixel goes to the bone segment nearest to it; a piece also keeps the pixels a
// little past its border (the overlap), so that when a joint bends the two pieces still cover each other
// instead of opening a gap. Pure pixel math: the editor supplies the picture and where it sits in the world.

/** group: bones of one limb (or the body) share a name here, and a colour region is given to whole limbs, not single bones. */
export interface Segment { name: string; x0: number; y0: number; x1: number; y1: number; group?: string }
export interface Piece { bone: string; x: number; y: number; w: number; h: number; data: Uint8ClampedArray; pixels: number }
export interface SplitOptions {
  /** World position of pixel (0, 0)'s corner, and the world step for one pixel right (u) and one pixel down (v). */
  origin: [number, number]; u: [number, number]; v: [number, number];
  /** How far past its border, in pixels of the picture, a piece reaches into its neighbours. */
  overlap?: number;
  alphaMin?: number;
  /** Pieces with fewer pixels than this share of the picture's opaque pixels are dropped (their pixels stay with the others). */
  minShare?: number;
  /** Colour step that still counts as one painted region (0 turns region matching off). */
  regionTol?: number;
  /** Bone names back to front: a piece also gets what the pieces drawn over it hide, painted in its own colours. */
  order?: string[];
}

function segDist(px: number, py: number, s: Segment) {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - s.x0) * dx + (py - s.y0) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (s.x0 + dx * t), py - (s.y0 + dy * t));
}

/** Splits the opaque pixels into colour regions: neighbours join when no channel differs by more than tol. */
// The pairwise merge looks at regions of 8 pixels or more; a picture with thousands of those (noise, dithering)
// is capped so the split stays quick, and the rest simply stay unmerged.
function colourRegions(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, alphaMin: number, tol: number) {
  const n = w * h, label = new Int32Array(n).fill(-1), sizes: number[] = [], stack = new Int32Array(n);
  const near = (a: number, b: number) => rgba[b * 4 + 3] >= alphaMin && Math.abs(rgba[a * 4] - rgba[b * 4]) <= tol && Math.abs(rgba[a * 4 + 1] - rgba[b * 4 + 1]) <= tol
    && Math.abs(rgba[a * 4 + 2] - rgba[b * 4 + 2]) <= tol && Math.abs(rgba[a * 4 + 3] - rgba[b * 4 + 3]) <= tol * 2;
  for (let i = 0; i < n; i++) {
    if (label[i] >= 0 || rgba[i * 4 + 3] < alphaMin) continue;
    const c = sizes.length; let top = 0, size = 0;
    label[i] = c; stack[top++] = i;
    while (top) {
      const p = stack[--top]; size++;
      const x = p % w;
      if (x > 0 && label[p - 1] < 0 && near(p, p - 1)) { label[p - 1] = c; stack[top++] = p - 1; }
      if (x < w - 1 && label[p + 1] < 0 && near(p, p + 1)) { label[p + 1] = c; stack[top++] = p + 1; }
      if (p >= w && label[p - w] < 0 && near(p, p - w)) { label[p - w] = c; stack[top++] = p - w; }
      if (p < n - w && label[p + w] < 0 && near(p, p + w)) { label[p + w] = c; stack[top++] = p + w; }
    }
    sizes.push(size);
  }
  // Pieces of one material split apart by something painted over them (the body on both sides of an arm)
  // count as one: regions whose average colours match are merged, wherever they lie.
  const R = sizes.length, sum = new Float64Array(R * 4);
  for (let i = 0; i < n; i++) { const c = label[i]; if (c < 0) continue; for (let ch = 0; ch < 4; ch++) sum[c * 4 + ch] += rgba[i * 4 + ch]; }
  const up = Int32Array.from({ length: R }, (_, i) => i);
  const find = (a: number): number => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  const big = [...sizes.keys()].filter((c) => sizes[c] >= 8).sort((a, b) => sizes[b] - sizes[a]).slice(0, 1500);
  const mean = (c: number, ch: number) => sum[c * 4 + ch] / sizes[c];
  for (let x = 0; x < big.length; x++) for (let y = x + 1; y < big.length; y++) {
    const a = big[x], b = big[y];
    if (find(a) === find(b)) continue;
    let d = 0; for (let ch = 0; ch < 4; ch++) d = Math.max(d, Math.abs(mean(a, ch) - mean(b, ch)) / (ch === 3 ? 2 : 1));
    if (d <= tol * 0.5) up[find(a)] = find(b);
  }
  const raw = label.slice();
  const id = new Int32Array(R).fill(-1), merged: number[] = [];
  for (let c = 0; c < R; c++) { const r = find(c); if (id[r] < 0) { id[r] = merged.length; merged.push(0); } id[c] = id[r]; merged[id[c]] += sizes[c]; }
  for (let i = 0; i < n; i++) if (label[i] >= 0) label[i] = id[label[i]];
  return { label, sizes: merged, raw, rawSizes: sizes };
}

export function splitByBones(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, segs: Segment[], o: SplitOptions): Piece[] {
  const alphaMin = o.alphaMin ?? 16, n = w * h;
  const [ox, oy] = o.origin, [ux, uy] = o.u, [vx, vy] = o.v;
  const pxWorld = Math.hypot(ux, uy) || 1, overlap = (o.overlap ?? 12) * pxWorld;
  const at = (i: number): [number, number] => { const x = (i % w) + 0.5, y = Math.floor(i / w) + 0.5; return [ox + ux * x + vx * y, oy + uy * x + vy * y]; };
  const tol = o.regionTol ?? 28;
  const reg = tol > 0 ? colourRegions(rgba, w, h, alphaMin, tol) : null;
  let opaque = 0;
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] >= alphaMin) opaque++;
  const bigMin = Math.max(20, opaque * 0.0005);
  // Two bones lying on top of each other (a far arm hidden right behind the near one, as a side view's rig
  // starts) cannot both be seen in one flat picture: the one drawn in front takes the pixels.
  const rank = new Map((o.order ?? []).map((nm, r) => [nm, r]));
  const same = (a: Segment, b: Segment) => {
    const e = Math.max(3 * pxWorld, 0.08 * Math.min(Math.hypot(a.x1 - a.x0, a.y1 - a.y0), Math.hypot(b.x1 - b.x0, b.y1 - b.y0)));
    return Math.hypot(a.x0 - b.x0, a.y0 - b.y0) <= e && Math.hypot(a.x1 - b.x1, a.y1 - b.y1) <= e;
  };
  let live = segs.filter((a, i) => !segs.some((b, j) => j !== i && (b.group ?? b.name) !== (a.group ?? a.name) && same(a, b)
    && ((rank.get(b.name) ?? -j) > (rank.get(a.name) ?? -i))));
  for (let round = 0; round < 3 && live.length; round++) {
    const L = live.length;
    // Plain nearest bone per opaque pixel.
    const best = new Float32Array(n).fill(Infinity), owner = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (rgba[i * 4 + 3] < alphaMin) continue;
      const [px, py] = at(i);
      for (let k = 0; k < L; k++) { const d = segDist(px, py, live[k]); if (d < best[i]) { best[i] = d; owner[i] = k; } }
    }
    // A colour region (an arm painted over the body, say) belongs to the bones most of it is nearest to, so
    // a limb lying across the body does not take a stripe of the body with it, and the body keeps its colours.
    let allowed: ((i: number, k: number) => boolean) | null = null;
    let sameGroup = (_a: number, _b: number) => false;
    if (reg) {
      const gname = [...new Set(live.map((g) => g.group ?? g.name))], G = gname.length;
      const gid = live.map((g) => gname.indexOf(g.group ?? g.name));
      const big = new Int32Array(reg.sizes.length).fill(-1); let nb = 0;
      reg.sizes.forEach((s, c) => { if (s >= bigMin) big[c] = nb++; });
      const votes = new Uint32Array(nb * G);
      for (let i = 0; i < n; i++) { const c = reg.label[i]; if (c >= 0 && big[c] >= 0) votes[big[c] * G + gid[owner[i]]]++; }
      // A region goes to the limb (or the body) it belongs with both ways round: most of the region lies near
      // that limb, and much of that limb's area is this region. An arm painted across the body then keeps its own
      // colours, and the body keeps the body's, even where the two sets of bones lie on top of each other.
      // Scored per bone, so a large group (the whole body with its head) is not penalised for its size.
      const total = new Float64Array(L), bv = new Float64Array(nb * L);
      for (let i = 0; i < n; i++) if (owner[i] >= 0) { total[owner[i]]++; const c = reg.label[i]; if (c >= 0 && big[c] >= 0) bv[big[c] * L + owner[i]]++; }
      const okG = new Uint8Array(nb * G), score = new Float64Array(G);
      for (let c = 0; c < reg.sizes.length; c++) {
        const b = big[c]; if (b < 0) continue;
        score.fill(0);
        for (let k = 0; k < L; k++) { const v = bv[b * L + k]; if (v) score[gid[k]] = Math.max(score[gid[k]], v * v / (reg.sizes[c] * total[k])); }
        let top = 0; for (let g = 1; g < G; g++) if (score[g] > score[top]) top = g;
        // Truly shared, as bare skin running from the body into an arm is.
        for (let g = 0; g < G; g++) okG[b * G + g] = g === top || (score[g] >= score[top] * 0.6 && votes[b * G + g] >= reg.sizes[c] * 0.15) ? 1 : 0;
      }
      const brank = live.map((sg) => rank.get(sg.name) ?? -1), ranked = brank.some((r) => r >= 0), prefer = overlap + 4 * pxWorld;
      const ok = (c: number, k: number) => okG[big[c] * G + gid[k]] === 1;
      // A patch on its own that lies mostly near one limb is that limb's, whatever else shares its colour: a
      // bare hand keeps its skin though the face, with far more of it, has the same skin.
      const patch = new Map<number, number>();
      for (let i = 0; i < n; i++) { const r = reg.raw[i]; if (r >= 0 && owner[i] >= 0) { const key = r * G + gid[owner[i]]; patch.set(key, (patch.get(key) ?? 0) + 1); } }
      const own = new Set<number>();
      for (const [key, v] of patch) if (v >= reg.rawSizes[Math.floor(key / G)] * 0.5 && v >= 8) own.add(key);
      allowed = (i, k) => { const c = reg.label[i]; return c < 0 || big[c] < 0 || ok(c, k); };
      const ownPatch = (i: number, k: number) => own.has(reg.raw[i] * G + gid[k]);
      sameGroup = (a, b) => gid[a] === gid[b];
      for (let i = 0; i < n; i++) {
        if (owner[i] < 0) continue;
        const [px, py] = at(i);
        const k0 = owner[i], d0 = best[i];
        if (!allowed(i, k0)) {
          best[i] = Infinity;
          for (let k = 0; k < L; k++) if (allowed(i, k)) { const d = segDist(px, py, live[k]); if (d < best[i]) { best[i] = d; owner[i] = k; } }
          // The patch rule wins only where no bone that owns the colour is nearly as close: a strip of the body
          // beside an arm stays the body's, a bare hand away from the body is the hand's.
          if (ownPatch(i, k0) && d0 + Math.max(4 * pxWorld, overlap * 0.5) < best[i]) { best[i] = d0; owner[i] = k0; }
        }
        // Where a part drawn in front lies almost as close, the pixel is that part's: a flat picture shows the
        // part in front (the body over a far arm, a near arm over the body).
        if (!ranked) continue;
        const r0 = brank[owner[i]];
        for (let k = 0; k < L; k++) {
          if (brank[k] <= brank[owner[i]] || brank[k] <= r0 || gid[k] === gid[owner[i]] || !allowed(i, k)) continue;
          const d = segDist(px, py, live[k]);
          if (d <= best[i] + prefer) { best[i] = d; owner[i] = k; }
        }
      }
    }
    const owned = new Array(L).fill(0);
    for (let i = 0; i < n; i++) if (owner[i] >= 0) owned[owner[i]]++;
    const keep = live.filter((_, k) => owned[k] >= Math.max(1, opaque * (o.minShare ?? 0.004)));
    if (!(keep.length === L || !keep.length)) { live = keep; continue; }
    return live.map((s, k) => {
      // The overlap band: pixels a little past the border, from this bone's own colour regions, or around the joint it starts at.
      const near = (i: number) => {
        if (owner[i] < 0) return false;
        const [px, py] = at(i), d = segDist(px, py, s);
        if (d > best[i] + overlap) return false;
        if (sameGroup(owner[i], k)) return true;
        // Under a part drawn in front, this piece is filled in with its own colours instead (below), so it never
        // carries a copy of the front part that would show once that part moves.
        if (o.order && (rank.get(live[owner[i]].name) ?? -1) > (rank.get(s.name) ?? -1)) return false;
        if (!allowed || allowed(i, k)) return true;
        // Where the bone leaves its parent (a shoulder, a hip) it reaches a little into the parent's colours,
        // unless the parent's piece is filled in under it (with a drawing order given), which hides the seam.
        return !o.order && Math.hypot(px - s.x0, py - s.y0) <= overlap;
      };
      const take = (i: number) => owner[i] === k || near(i);
      // What a piece drawn over this one hides of it: painted with this piece's own nearest colours, so a gap
      // does not open where the arm used to lie when the arm swings away.
      let fill: Int32Array | undefined;
      const rk = rank.get(s.name);
      if (rk !== undefined && owned[k]) {
        const ds: number[] = [];
        for (let i = 0; i < n; i++) if (owner[i] === k) ds.push(best[i]);
        ds.sort((a, b) => a - b);
        const thick = ds[Math.floor(ds.length * 0.9)] ?? 0;
        const hid = new Uint8Array(n);
        let any = false;
        for (let i = 0; i < n; i++) {
          if (owner[i] < 0 || owner[i] === k) continue;
          const r2 = rank.get(live[owner[i]].name);
          if (r2 === undefined || r2 <= rk || take(i)) continue;
          if (segDist(...at(i), s) <= thick) { hid[i] = 1; any = true; }
        }
        if (any) fill = spread(w, h, hid, take);
      }
      return cut(rgba, w, h, take, s.name, owned[k], fill);
    }).filter((p): p is Piece => !!p);
  }
  return [];
}

/** For each marked pixel, the nearest pixel the piece already has (grown outward step by step); -1 where none reaches. */
function spread(w: number, h: number, hid: Uint8Array, has: (i: number) => boolean) {
  const n = w * h, src = new Int32Array(n).fill(-1);
  let front: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!hid[i]) continue;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !hid[j] && has(j)) { src[i] = j; front.push(i); break; }
  }
  while (front.length) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && hid[j] && src[j] < 0) { src[j] = src[i]; next.push(j); }
    }
    front = next;
  }
  return src;
}

function cut(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, take: (i: number) => boolean, bone: string, pixels: number, fill?: Int32Array): Piece | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (take(i)) mask[i] = 1;
    else if (fill && fill[i] >= 0) mask[i] = 2;
    else continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  // One transparent pixel of padding keeps edges clean when the piece is scaled or rotated.
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);
  const pw = x1 - x0 + 1, ph = y1 - y0 + 1, data = new Uint8ClampedArray(pw * ph * 4);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (y + y0) * w + x + x0;
    if (!mask[i]) continue;
    const o = (y * pw + x) * 4, f = mask[i] === 2 ? fill![i] : i;
    data[o] = rgba[f * 4]; data[o + 1] = rgba[f * 4 + 1]; data[o + 2] = rgba[f * 4 + 2]; data[o + 3] = Math.min(rgba[f * 4 + 3], mask[i] === 2 ? rgba[i * 4 + 3] : 255);
  }
  return { bone, x: x0, y: y0, w: pw, h: ph, data, pixels };
}

/** Which side a bone is on from its name: 0 far (back, left), 2 near (front, right), 1 the body's middle. */
export const sideOf = (n: string) => /(^|[-_ ])(back|left|far|rear|l)([-_ ]|$)|^back|뒤|왼/i.test(n) ? 0 : /(^|[-_ ])(front|right|near|r)([-_ ]|$)|^front|앞|오른/i.test(n) ? 2 : 1;
const side = sideOf;
/** A bone or limb name without its side word: front-upper-arm and back-upper-arm are both upper-arm. */
export const stripSide = (n: string) => sideOf(n) === 1 ? n
  : n.replace(/back|front|left|right|far|near|rear|뒤|앞|왼|오른/gi, '').replace(/(^|[-_ ])[lr](?=[-_ ]|$)/gi, '$1').replace(/[-_ ]{2,}/g, '-').replace(/^[-_ ]+|[-_ ]+$/g, '');

/** Back-to-front order for the pieces: far-side limbs, then the body from hip to head (hair behind the head), then near-side limbs. */
export function pieceOrder(names: string[], boneOrder: string[]): string[] {
  // The near arm swings over the near leg, and the far arm sits behind the far leg.
  const arm = (n: string) => /arm|hand|팔|손/i.test(n);
  const rank = (n: string) => side(n) * 1e4 + (side(n) === 1 && /hair|머리카락/i.test(n) ? -5000 : 0) + (side(n) === 2 && arm(n) ? 5000 : 0) + (side(n) === 0 && arm(n) ? -5000 : 0) + boneOrder.indexOf(n);
  return [...names].sort((a, b) => rank(a) - rank(b));
}
