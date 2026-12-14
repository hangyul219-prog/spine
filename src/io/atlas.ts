// Texture atlas: packing rectangles, writing .atlas text (4.x and the old 2.x layout), and reading any .atlas.

export interface PackInput { name: string; w: number; h: number }
export interface Placed { name: string; x: number; y: number; w: number; h: number; page: number }
export interface PackResult { pages: { w: number; h: number }[]; rects: Placed[] }

const pow2 = (v: number) => { let p = 1; while (p < v) p *= 2; return p; };

/** Packs rectangles into pages with a max-rects packer (best short side fit, no rotation). */
export function pack(items: PackInput[], opts: { max?: number; padding?: number; pot?: boolean } = {}): PackResult {
  const max = opts.max ?? 4096, pad = opts.padding ?? 2;
  const todo = [...items].sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h);
  for (const it of todo) if (it.w + pad * 2 > max || it.h + pad * 2 > max) throw new Error(`이미지가 아틀라스 최대 크기(${max})보다 커요: ${it.name}`);
  const pages: { w: number; h: number }[] = [];
  const rects: Placed[] = [];
  while (todo.length) {
    const free: { x: number; y: number; w: number; h: number }[] = [{ x: 0, y: 0, w: max, h: max }];
    const placed: Placed[] = [];
    for (let i = 0; i < todo.length; ) {
      const it = todo[i], w = it.w + pad, h = it.h + pad;
      let best = -1, bestScore = Infinity, bestY = Infinity;
      free.forEach((f, j) => {
        if (w > f.w || h > f.h) return;
        const score = Math.min(f.w - w, f.h - h);
        const y = f.y + h + f.x * 1e-3;
        if (y < bestY - 1e-6 || (Math.abs(y - bestY) < 1e-6 && score < bestScore)) { best = j; bestScore = score; bestY = y; }
      });
      if (best < 0) { i++; continue; }
      const f = free[best];
      const r = { x: f.x, y: f.y, w, h };
      placed.push({ name: it.name, x: r.x + pad, y: r.y + pad, w: it.w, h: it.h, page: pages.length });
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
    for (const p of placed) { w = Math.max(w, p.x + p.w + pad); h = Math.max(h, p.y + p.h + pad); }
    if (opts.pot) { w = pow2(w); h = pow2(h); }
    pages.push({ w, h });
    rects.push(...placed);
  }
  return { pages, rects };
}

/** .atlas text. style '4' is what Spine 4.x writes; '2' is the older layout that Spine 2.1/3.x and Darkest Dungeon read. */
export function atlasText(pageNames: string[], res: PackResult, style: '4' | '2' = '4'): string {
  let out = '';
  res.pages.forEach((p, i) => {
    if (style === '4') {
      out += `${i ? '\n' : ''}${pageNames[i]}\nsize:${p.w},${p.h}\nfilter:Linear,Linear\n`;
      for (const r of res.rects.filter((r) => r.page === i)) out += `${r.name}\nbounds:${r.x},${r.y},${r.w},${r.h}\n`;
    } else {
      out += `\n${pageNames[i]}\nsize: ${p.w},${p.h}\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n`;
      for (const r of res.rects.filter((r) => r.page === i))
        out += `${r.name}\n  rotate: false\n  xy: ${r.x}, ${r.y}\n  size: ${r.w}, ${r.h}\n  orig: ${r.w}, ${r.h}\n  offset: 0, 0\n  index: -1\n`;
    }
  });
  return out;
}

export interface AtlasRegion {
  name: string; page: number; x: number; y: number; w: number; h: number;
  degrees: number; offX: number; offY: number; origW: number; origH: number; index: number;
}
export interface AtlasData { pages: { name: string; w: number; h: number }[]; regions: AtlasRegion[] }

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
        continue;
      }
      page = { name: line.trim(), w: 0, h: 0 };
      data.pages.push(page);
      continue;
    }
    if (e) {
      const n = e.vals.map((v) => parseInt(v, 10));
      if (!region) { if (e.key === 'size') { page.w = n[0]; page.h = n[1]; } continue; }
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
  return { sx: r.x, sy: r.y, sw: r.w, sh: r.h, m: [1, 0, 0, 1, dx, dy] as const };
}
