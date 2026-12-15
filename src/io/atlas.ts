// Texture atlas: packing rectangles, writing .atlas text (4.x and the old 2.x layout), and reading any .atlas.

/** w, h: the packed size. With whitespace stripped, ox/oy (from the left and the bottom) and ow/oh give the original. */
export interface PackInput { name: string; w: number; h: number; ox?: number; oy?: number; ow?: number; oh?: number }
/** w, h are the region's own (unturned) size; `rotated` means it lies turned 90° on the page, taking h × w there. */
export interface Placed { name: string; x: number; y: number; w: number; h: number; page: number; ox?: number; oy?: number; ow?: number; oh?: number; rotated?: boolean }
export interface PackResult { pages: { w: number; h: number }[]; rects: Placed[] }

const pow2 = (v: number) => { let p = 1; while (p < v) p *= 2; return p; };

/** Packs rectangles into pages with a max-rects packer (best short side fit). With `rotate`, a region may lie turned 90° when that fits better, as Spine's packer does. */
export function pack(items: PackInput[], opts: { max?: number; padding?: number; pot?: boolean; rotate?: boolean } = {}): PackResult {
  const max = opts.max ?? 4096, pad = opts.padding ?? 2, rot = !!opts.rotate;
  const todo = [...items].sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h);
  for (const it of todo) {
    const fits = (w: number, h: number) => w + pad * 2 <= max && h + pad * 2 <= max;
    if (!fits(it.w, it.h) && !(rot && fits(it.h, it.w))) throw new Error(`이미지가 아틀라스 최대 크기(${max})보다 커요: ${it.name}`);
  }
  const pages: { w: number; h: number }[] = [];
  const rects: Placed[] = [];
  while (todo.length) {
    // The last pad on the right and bottom stays inside the page, so a page never goes past max.
    const free: { x: number; y: number; w: number; h: number }[] = [{ x: 0, y: 0, w: max - pad, h: max - pad }];
    const placed: Placed[] = [];
    for (let i = 0; i < todo.length; ) {
      const it = todo[i];
      let best = -1, bestScore = Infinity, bestY = Infinity, turned = false;
      for (const t of rot && it.w !== it.h ? [false, true] : [false]) {
        const w = (t ? it.h : it.w) + pad, h = (t ? it.w : it.h) + pad;
        free.forEach((f, j) => {
          if (w > f.w || h > f.h) return;
          const score = Math.min(f.w - w, f.h - h);
          const y = f.y + h + f.x * 1e-3;
          if (y < bestY - 1e-6 || (Math.abs(y - bestY) < 1e-6 && score < bestScore)) { best = j; bestScore = score; bestY = y; turned = t; }
        });
      }
      if (best < 0) { i++; continue; }
      const f = free[best];
      const r = { x: f.x, y: f.y, w: (turned ? it.h : it.w) + pad, h: (turned ? it.w : it.h) + pad };
      placed.push({ ...it, x: r.x + pad, y: r.y + pad, page: pages.length, ...(turned ? { rotated: true } : {}) });
      todo.splice(i, 1);
      // Split every free rectangle the new one overlaps, then drop contained ones.
      const next: typeof free = [];
      for (const q of free) {
        if (r.x >= q.x + q.w || r.x + r.w <= q.x || r.y >= q.y + q.h || r.y + r.h <= q.y) { next.push(q); continue; }
        if (r.x > q.x) next.push({ x: q.x, y: q.y, w: r.x - q.x, h: q.h });
        if (r.x + r.w < q.x + q.w) next.push({ x: r.x + r.w, y: q.y, w: q.x + q.w - r.x - r.w, h: q.h });
        if (r.y > q.y) next.push({ x: q.x, y: q.y, w: q.w, h: r.y - q.y });
        if (r.y + r.h < q.y + q.h) next.push({ x: q.x, y: r.y + r.h, w: q.w, h: q.y + q.h - r.y - r.h });
      }
      free.length = 0;
      next.forEach((a, ia) => { if (!next.some((b, ib) => ib !== ia && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (ib < ia || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y))) free.push(a); });
    }
    if (!placed.length) throw new Error('아틀라스에 이미지를 넣지 못했어요.');
    let w = 1, h = 1;
    for (const p of placed) { const [pw, ph] = footprint(p); w = Math.max(w, p.x + pw + pad); h = Math.max(h, p.y + ph + pad); }
    if (opts.pot) { w = pow2(w); h = pow2(h); }
    pages.push({ w, h });
    rects.push(...placed);
  }
  return { pages, rects };
}

/** The width and height a placed region takes on its page. */
export const footprint = (r: Placed): [number, number] => (r.rotated ? [r.h, r.w] : [r.w, r.h]);

/** Canvas transform (a, b, c, d, e, f) that draws a region's own w × h picture, from its top-left, into its place on the page. */
export function placeTransform(r: Placed): [number, number, number, number, number, number] {
  // Turned regions are stored the way Spine's runtimes read them: the picture's top edge runs up the page's left side.
  return r.rotated ? [0, -1, 1, 0, r.x, r.y + r.w] : [1, 0, 0, 1, r.x, r.y];
}

/** Adds a region for every alias, at the same place as the picture it copies, so identical pictures take page space once. */
export function withAliases(res: PackResult, aliases: Map<string, string>): PackResult {
  const by = new Map(res.rects.map((r) => [r.name, r]));
  const extra: Placed[] = [];
  for (const [alias, of] of aliases) { const r = by.get(of); if (r) extra.push({ ...r, name: alias }); }
  return { pages: res.pages, rects: [...res.rects, ...extra] };
}

/**
 * Bleed: every fully clear pixel takes the colour of the nearest picture pixel (alpha stays 0), so linear filtering
 * at a picture's edge blends toward its own colour instead of black or white. Straight alpha only. In place.
 */
export function bleed(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, maxDistance = 16) {
  const n = w * h, dist = new Uint8Array(n).fill(255);
  let queue = new Int32Array(n), qn = 0;
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] > 0) { dist[i] = 0; queue[qn++] = i; }
  let next = new Int32Array(n);
  for (let d = 1; d <= maxDistance && qn; d++) {
    let nn = 0;
    for (let k = 0; k < qn; k++) {
      const i = queue[k], x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || dist[j] !== 255) continue;
        dist[j] = d;
        // The average of the already-coloured neighbours, for a smooth spread.
        const jx = j % w, jy = (j - jx) / w;
        let r = 0, g = 0, b = 0, c = 0;
        for (const q of [jx > 0 ? j - 1 : -1, jx < w - 1 ? j + 1 : -1, jy > 0 ? j - w : -1, jy < h - 1 ? j + w : -1])
          if (q >= 0 && dist[q] < d) { r += rgba[q * 4]; g += rgba[q * 4 + 1]; b += rgba[q * 4 + 2]; c++; }
        rgba[j * 4] = Math.round(r / c); rgba[j * 4 + 1] = Math.round(g / c); rgba[j * 4 + 2] = Math.round(b / c);
        next[nn++] = j;
      }
    }
    [queue, next] = [next, queue]; qn = nn;
  }
}

/** .atlas text. style '4' is what Spine 4.x writes; '2' is the older layout that Spine 2.1/3.x and Darkest Dungeon read. */
export function atlasText(pageNames: string[], res: PackResult, style: '4' | '2' = '4', opts: { pma?: boolean; filter?: 'Linear' | 'Nearest' | 'MipMapLinearLinear' } = {}): string {
  let out = '';
  const filter = opts.filter ?? 'Linear', mag = filter === 'Nearest' ? 'Nearest' : 'Linear';
  res.pages.forEach((p, i) => {
    if (style === '4') {
      out += `${i ? '\n' : ''}${pageNames[i]}\nsize:${p.w},${p.h}\nfilter:${filter},${mag}\n${opts.pma ? 'pma:true\n' : ''}`;
      for (const r of res.rects.filter((r) => r.page === i)) {
        out += `${r.name}\nbounds:${r.x},${r.y},${r.w},${r.h}\n${r.rotated ? 'rotate:90\n' : ''}`;
        if (trimmed(r)) out += `offsets:${r.ox ?? 0},${r.oy ?? 0},${r.ow},${r.oh}\n`;
      }
    } else {
      out += `\n${pageNames[i]}\nsize: ${p.w},${p.h}\nformat: RGBA8888\nfilter: ${filter},${mag}\nrepeat: none\n`;
      for (const r of res.rects.filter((r) => r.page === i))
        out += `${r.name}\n  rotate: ${r.rotated ? 'true' : 'false'}\n  xy: ${r.x}, ${r.y}\n  size: ${r.w}, ${r.h}\n  orig: ${r.ow ?? r.w}, ${r.oh ?? r.h}\n  offset: ${r.ox ?? 0}, ${r.oy ?? 0}\n  index: -1\n`;
    }
  });
  return out;
}

const trimmed = (r: Placed) => r.ow !== undefined && (r.ow !== r.w || r.oh !== r.h || (r.ox ?? 0) !== 0 || (r.oy ?? 0) !== 0);

/**
 * The smallest box holding every pixel with alpha above `threshold` in RGBA data, as atlas whitespace
 * offsets (ox from the left, oy from the bottom). A fully clear image keeps one pixel.
 */
export function trimBox(rgba: ArrayLike<number>, w: number, h: number, threshold = 0) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > threshold) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1, ox: 0, oy: h - 1 };
  const tw = x1 - x0 + 1, th = y1 - y0 + 1;
  return { x: x0, y: y0, w: tw, h: th, ox: x0, oy: h - y0 - th };
}

export interface AtlasRegion {
  name: string; page: number; x: number; y: number; w: number; h: number;
  degrees: number; offX: number; offY: number; origW: number; origH: number; index: number;
}
export interface AtlasData { pages: { name: string; w: number; h: number; pma?: boolean }[]; regions: AtlasRegion[] }

/** Reads any Spine .atlas (2.x to 4.2 layouts). */
export function parseAtlas(text: string): AtlasData {
  const lines = text.replace(/\r/g, '').split('\n');
  const data: AtlasData = { pages: [], regions: [] };
  let page: AtlasData['pages'][number] | null = null;
  let region: AtlasRegion | null = null;
  const entry = (line: string) => {
    const c = line.indexOf(':');
    if (c < 0) return null;
    return { key: line.slice(0, c).trim(), vals: line.slice(c + 1).split(',').map((s) => s.trim()) };
  };
  const finish = () => {
    if (region) {
      if (!region.origW && !region.origH) { region.origW = region.w; region.origH = region.h; }
      data.regions.push(region);
    }
    region = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { finish(); page = null; continue; }
    const e = entry(line);
    if (!page) {
      if (e && data.pages.length && !region) {
        // Page fields directly after a page name.
        const last = data.pages[data.pages.length - 1];
        if (e.key === 'size') { last.w = +e.vals[0]; last.h = +e.vals[1]; }
        if (e.key === 'pma' && e.vals[0] === 'true') last.pma = true;
        continue;
      }
      page = { name: line.trim(), w: 0, h: 0 };
      data.pages.push(page);
      continue;
    }
    if (e) {
      const n = e.vals.map((v) => parseInt(v, 10));
      if (!region) { if (e.key === 'size') { page.w = n[0]; page.h = n[1]; } if (e.key === 'pma' && e.vals[0] === 'true') page.pma = true; continue; }
      switch (e.key) {
        case 'xy': region.x = n[0]; region.y = n[1]; break;
        case 'size': region.w = n[0]; region.h = n[1]; break;
        case 'bounds': [region.x, region.y, region.w, region.h] = n; break;
        case 'offset': region.offX = n[0]; region.offY = n[1]; break;
        case 'orig': region.origW = n[0]; region.origH = n[1]; break;
        case 'offsets': [region.offX, region.offY, region.origW, region.origH] = n; break;
        case 'rotate': region.degrees = e.vals[0] === 'true' ? 90 : e.vals[0] === 'false' ? 0 : n[0] || 0; break;
        case 'index': region.index = n[0]; break;
      }
      continue;
    }
    finish();
    region = { name: line.trim(), page: data.pages.length - 1, x: 0, y: 0, w: 0, h: 0, degrees: 0, offX: 0, offY: 0, origW: 0, origH: 0, index: -1 };
  }
  finish();
  return data;
}

/**
 * How to draw a region back into an image of its original size: draw page rect (sx, sy, sw, sh)
 * with canvas transform `m` (a, b, c, d, e, f).
 */
export function regionDraw(r: AtlasRegion) {
  const dx = r.offX, dy = r.origH - r.offY - r.h;
  if (r.degrees === 90) return { sx: r.x, sy: r.y, sw: r.h, sh: r.w, m: [0, 1, -1, 0, dx + r.w, dy] as const };
  // 4.x atlases can also turn a region 180 or 270 degrees on the page.
  if (r.degrees === 270) return { sx: r.x, sy: r.y, sw: r.h, sh: r.w, m: [0, -1, 1, 0, dx, dy + r.h] as const };
  if (r.degrees === 180) return { sx: r.x, sy: r.y, sw: r.w, sh: r.h, m: [-1, 0, 0, -1, dx + r.w, dy + r.h] as const };
  return { sx: r.x, sy: r.y, sw: r.w, sh: r.h, m: [1, 0, 0, 1, dx, dy] as const };
}
