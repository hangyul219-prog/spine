// The stage: camera, drawing (WebGL attachments + 2D overlay for bones and handles) and mouse tools.

import { imagePath, isMesh, isRegion, isWeighted, uniqueName, type MeshAttachment, type RegionAttachment } from '../model/doc';
import { readWeights, writeWeights } from '../model/mesh';
import { setKey, timelines } from '../model/keys';
import { snapStep, snapTo } from '../model/snap';
import { motionPaths, pathTimes, type PathPoint } from '../model/motionpath';
import { Skeleton, applyAnimation, deformLength, meshWorld, shapeDeformLength, type Bone } from '../pose/skeleton';
import { refreshPathLengths, vertexCountOf } from '../model/shapes';
import { distToSegment, shapeGeometry, slotGeometry, uvAt, type Geo } from './geometry';
import { GLRenderer, type View } from './gl';
import { compensator } from './compensate';
import { addVertexAt, featherAt, lockedBones, sculptPoints } from './meshtools';
import { neighbours } from '../model/weights';
import { alongAxis, axisDirs, axisScale } from '../model/axes';
import { round, type Editor, type Sel } from './state';
import { hoverPick, nextPick } from '../model/pickcycle';
import { placeLabels, type Label } from '../model/labels';
import { easeCam, frameBox } from '../model/frame';
import { moveSlotToBone } from './tree';
import { cancelSetParent, finishSetParent } from './setparent';

const RAD = Math.PI / 180;

export class Viewport {
  el: HTMLDivElement;
  private bg: HTMLCanvasElement;
  private glc: HTMLCanvasElement;
  private ov: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bgx: CanvasRenderingContext2D;
  gl: GLRenderer;
  cam = { x: 0, y: 150, zoom: 1 };
  private w = 100; private h = 100;
  private mouse = { x: 0, y: 0, wx: 0, wy: 0 };
  private drag: null | { kind: string; sx: number; sy: number; wx: number; wy: number; data: any } = null;
  private spaceDown = false;
  /** Selected mesh vertices (indices) while the mesh tool is on. */
  selVerts = new Set<number>();
  /** Start of a bone made by two clicks, waiting for the tip. */
  /** Set when a press on empty space began a drag of the selected bone; a click without moving clears the selection instead. */
  private clearOnClick = false;
  private lastPick: { sx: number; sy: number } | null = null;
  private pendingPick: { list: { key: string; sel: NonNullable<Sel> }[]; before: string | null; same: boolean } | null = null;
  pendingBone: { parent: string; wx: number; wy: number; adopt?: string | null } | null = null;
  brush = { size: 40, strength: 0.08, add: true, mode: 'paint' as 'paint' | 'feather' };
  hint = '';
  /** The move or scale arrow under the mouse (0 = X, 1 = Y), drawn brighter. */
  private hoverAxis = -1;
  /** What a click at the cursor would pick, shown before you press, the way Spine lights it up. */
  private hover: { sel: NonNullable<Sel>; sx: number; sy: number } | null = null;
  private hoverAt = 0;
  private last = performance.now();

  constructor(private ed: Editor) {
    this.el = document.createElement('div');
    this.el.className = 'stage';
    this.bg = document.createElement('canvas');
    this.glc = document.createElement('canvas');
    this.ov = document.createElement('canvas');
    for (const c of [this.bg, this.glc, this.ov]) this.el.appendChild(c);
    this.ctx = this.ov.getContext('2d')!;
    this.bgx = this.bg.getContext('2d')!;
    this.gl = new GLRenderer(this.glc);
    this.ov.tabIndex = 0;
    this.bindEvents();
    new ResizeObserver(() => this.resize()).observe(this.el);
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (this.camAnim) {
        const a = this.camAnim, t = (now - a.start) / a.dur;
        this.cam = easeCam(a.from, a.to, t);
        if (t >= 1) this.camAnim = null;
      }
      if (ed.playing || ed.mode === 'preview') ed.tick(dt);
      else if (ed.sk.physics.length && (ed.mode === 'animate' || ed.shakeLeft > 0)) ed.pose(dt);
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private resize() {
    const r = this.el.getBoundingClientRect();
    this.w = Math.max(10, r.width); this.h = Math.max(10, r.height);
    const dpr = window.devicePixelRatio || 1;
    for (const c of [this.bg, this.ov]) { c.width = Math.round(this.w * dpr); c.height = Math.round(this.h * dpr); c.style.width = this.w + 'px'; c.style.height = this.h + 'px'; }
    this.glc.style.width = this.w + 'px'; this.glc.style.height = this.h + 'px';
  }

  toScreen(wx: number, wy: number): [number, number] { return [(wx - this.cam.x) * this.cam.zoom + this.w / 2, this.h / 2 - (wy - this.cam.y) * this.cam.zoom]; }
  toWorld(sx: number, sy: number): [number, number] { return [(sx - this.w / 2) / this.cam.zoom + this.cam.x, (this.h / 2 - sy) / this.cam.zoom + this.cam.y]; }

  /** Frames the whole skeleton. */
  /** Zoom to what is picked (Shift+F, or a double-click in the tree), with a short smooth move. False when nothing is picked. */
  focusSelection(): boolean {
    const ed = this.ed, sk = ed.sk, doc = ed.doc, sel = ed.sel;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    const slotBox = (s: any) => { if (!s) return; const g = slotGeometry(sk, s) ?? shapeGeometry(sk, s); if (g) for (let i = 0; i < g.verts.length; i += 2) grow(g.verts[i], g.verts[i + 1]); else grow(s.bone.worldX, s.bone.worldY); };
    const boneBox = (n: string) => {
      const b = sk.boneByName.get(n); if (!b) return;
      grow(b.worldX, b.worldY); grow(...b.tip());
      for (const s of sk.slots) if (s.bone === b) slotBox(s);
    };
    if (!sel) return false;
    if (sel.kind === 'bone') for (const n of ed.multi.length > 1 && ed.multi.includes(sel.name) ? ed.multi : [sel.name]) boneBox(n);
    else if (sel.kind === 'slot' || sel.kind === 'attachment') slotBox(sk.slotByName.get(sel.kind === 'slot' ? sel.name : sel.slot));
    else if (sel.kind !== 'skeleton') {
      const lists: Record<string, any[] | undefined> = { ik: doc.ik, transform: doc.transform as any, path: doc.path as any, physics: doc.physics, slider: doc.slider };
      const c = lists[sel.kind]?.find((x: any) => x.name === (sel as any).name);
      if (!c) return false;
      for (const n of [...(c.bones ?? []), c.bone, c.target].filter(Boolean)) { const b = sk.boneByName.get(n); if (b) { grow(b.worldX, b.worldY); grow(...b.tip()); } }
      if (sel.kind === 'path' && c.target) slotBox(sk.slotByName.get(c.target));
    } else return false;
    if (!isFinite(x0)) return false;
    this.moveCam(frameBox({ x0, y0, x1, y1 }, this.w, this.h, { pad: 120 }));
    return true;
  }

  private camAnim: { from: { x: number; y: number; zoom: number }; to: { x: number; y: number; zoom: number }; start: number; dur: number } | null = null;
  moveCam(to: { x: number; y: number; zoom: number }, dur = 220) {
    this.camAnim = { from: { ...this.cam }, to, start: performance.now(), dur };
  }

  fit() {
    this.camAnim = null;
    const sk = this.ed.sk;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    for (const s of sk.slots) { const g = slotGeometry(sk, s); if (g) for (let i = 0; i < g.verts.length; i += 2) grow(g.verts[i], g.verts[i + 1]); }
    for (const b of sk.bones) { grow(b.worldX, b.worldY); grow(...b.tip()); }
    // Nothing to frame but a bone or two at one spot: keep 100% there rather than zooming in on a point.
    if (!isFinite(x0) || (x1 - x0 < 40 && y1 - y0 < 40)) { this.cam = { x: isFinite(x0) ? (x0 + x1) / 2 : 0, y: isFinite(y0) ? (y0 + y1) / 2 + 150 : 150, zoom: 1 }; return; }
    const pad = 80;
    this.cam.x = (x0 + x1) / 2; this.cam.y = (y0 + y1) / 2;
    this.cam.zoom = Math.max(0.05, Math.min(8, Math.min((this.w - pad) / Math.max(1, x1 - x0), (this.h - pad) / Math.max(1, y1 - y0))));
  }

  // ---------- drawing ----------

  draw() {
    const ed = this.ed, sk = ed.sk;
    const view: View = { ...this.cam, w: this.w, h: this.h };
    this.drawGrid();
    this.gl.begin(view);
    if (ed.showImages) {
      if (ed.onion && ed.mode === 'animate' && ed.current) {
        const ghost = new Skeleton(ed.doc);
        ghost.skin = ed.skin;
        for (const [t, tint] of this.ghostTimes()) {
          applyAnimation(ghost, ed.current, t);
          ghost.updateWorld();
          this.gl.drawSkeleton(ghost, ed.images, tint, ed.hiddenSlots);
        }
      }
      this.gl.drawSkeleton(sk, ed.images, undefined, ed.hiddenSlots);
    }
    this.gl.end();
    this.drawOverlay();
  }

  /** Times and tints of the ghosts to draw: every few frames, or at the nearest keys, fading with distance. */
  ghostTimes(): [number, number[]][] {
    const ed = this.ed, o = ed.ghost, anim = ed.current!, dur = ed.duration;
    const hex = (c: string) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
    let before: number[] = [], after: number[] = [];
    if (o.keysOnly) {
      const bone = ed.sel?.kind === 'bone' ? ed.sel.name : null;
      const ts = new Set<number>();
      for (const t of timelines(anim)) if (!o.selectedOnly || !bone || t.owner === bone) for (const k of t.keys) ts.add(Math.round((k.time ?? 0) * 1e4) / 1e4);
      const all = [...ts].sort((a, b) => a - b);
      before = all.filter((t) => t < ed.time - 1e-4).reverse().slice(0, o.before);
      after = all.filter((t) => t > ed.time + 1e-4).slice(0, o.after);
    } else {
      const step = Math.max(1, o.step) / ed.fps;
      for (let i = 1; i <= o.before; i++) { const t = ed.time - i * step; if (t >= -1e-6) before.push(Math.max(0, t)); }
      for (let i = 1; i <= o.after; i++) { const t = ed.time + i * step; if (t <= dur + 1e-6) after.push(t); }
    }
    const out: [number, number[]][] = [];
    const add = (ts: number[], col: string) => ts.forEach((t, i) => out.unshift([t, [...hex(col), o.opacity * (1 - i / (ts.length + 1))]]));
    add(before, o.beforeColor); add(after, o.afterColor);
    return out;
  }

  private drawGrid() {
    const c = this.bgx, dpr = window.devicePixelRatio || 1;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#23262d'; c.fillRect(0, 0, this.w, this.h);
    let step = 50 * this.cam.zoom;
    while (step < 20) step *= 2;
    while (step > 160) step /= 2;
    const [ox, oy] = this.toScreen(0, 0);
    c.strokeStyle = '#2b2f37'; c.lineWidth = 1; c.beginPath();
    for (let x = ox % step; x < this.w; x += step) { c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, this.h); }
    for (let y = oy % step; y < this.h; y += step) { c.moveTo(0, Math.round(y) + 0.5); c.lineTo(this.w, Math.round(y) + 0.5); }
    c.stroke();
    c.strokeStyle = '#3a404b'; c.beginPath();
    c.moveTo(ox + 0.5, 0); c.lineTo(ox + 0.5, this.h); c.moveTo(0, oy + 0.5); c.lineTo(this.w, oy + 0.5); c.stroke();
    // Reference underlay: centred on (x, y), one image pixel = `scale` world units.
    const r = this.ed.reference, img = r?.show ? this.ed.images.get(r.image) : null;
    if (r && img) {
      const [sx, sy] = this.toScreen(r.x, r.y), k = this.cam.zoom * r.scale;
      c.save(); c.globalAlpha = r.opacity; c.translate(sx, sy); c.rotate((-r.rotation * Math.PI) / 180); c.scale(k, k);
      c.drawImage(img.canvas, -img.w / 2, -img.h / 2); c.restore();
    }
  }

  private pathCache: { key: string; paths: Map<string, PathPoint[]>; keys: Map<string, Set<number>> } | null = null;

  /** The bones whose paths to show: the selected bone and any others picked with it. */
  private pathBones(): string[] {
    const ed = this.ed, out = new Set<string>();
    if (ed.sel?.kind === 'bone') out.add(ed.sel.name);
    for (const n of ed.multi) if (ed.sk.boneByName.has(n)) out.add(n);
    return [...out].slice(0, 8);
  }

  /**
   * Spine-style motion paths for animating arcs: the line the bone's tip follows over the whole animation, one dot per
   * frame (dots bunch up where it moves slowly), a ring on each key, and the current frame filled in.
   */
  private drawMotionPaths() {
    const ed = this.ed, anim = ed.current!, bones = this.pathBones(), c = this.ctx;
    if (!bones.length) return;
    const key = [ed.anim, bones.join(','), ed.fps, ed.duration, ed.changes].join('|');
    if (this.pathCache?.key !== key) {
      const scratch = new Skeleton(ed.doc);
      scratch.skin = ed.skin;
      const paths = motionPaths(scratch, anim, bones, pathTimes(ed.duration, ed.fps));
      const keys = new Map<string, Set<number>>();
      for (const b of bones) keys.set(b, new Set(timelines(anim).filter((t) => t.group === 'bones' && t.owner === b).flatMap((t) => t.keys.map((k) => Math.round((k.time ?? 0) * ed.fps)))));
      this.pathCache = { key, paths, keys };
    }
    const cur = Math.round(ed.time * ed.fps);
    c.save();
    for (const [b, pts] of this.pathCache.paths) {
      if (pts.length < 2) continue;
      const sp = pts.map((p) => this.toScreen(p.x, p.y));
      c.strokeStyle = 'rgba(255, 170, 60, 0.75)'; c.lineWidth = 1.5;
      c.beginPath(); sp.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
      const ks = this.pathCache.keys.get(b)!;
      pts.forEach((p, i) => {
        const [x, y] = sp[i], f = Math.round(p.t * ed.fps);
        if (ks.has(f)) { c.strokeStyle = '#ffd27a'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.stroke(); }
        c.fillStyle = f === cur ? '#ffffff' : 'rgba(255, 170, 60, 0.95)';
        c.beginPath(); c.arc(x, y, f === cur ? 3.5 : 1.8, 0, Math.PI * 2); c.fill();
      });
    }
    c.restore();
  }

  /** The motion path dot under the mouse: the bone and frame time, nearest first. */
  pathDotAt(sx: number, sy: number): { bone: string; t: number } | null {
    const ed = this.ed;
    if (!ed.showMotionPath || ed.mode !== 'animate' || !ed.current || !this.pathCache) return null;
    let best: { bone: string; t: number } | null = null, bestD = 7;
    for (const [bone, pts] of this.pathCache.paths) for (const p of pts) {
      const [x, y] = this.toScreen(p.x, p.y), d = Math.hypot(x - sx, y - sy);
      if (d < bestD) { bestD = d; best = { bone, t: p.t }; }
    }
    return best;
  }

  /** Jumps to the dot's frame and drags the bone's tip there: a turn for a bone with length, a move otherwise or for an IK target. */
  private startPathDrag(hit: { bone: string; t: number }, sx: number, sy: number, wx: number, wy: number) {
    const ed = this.ed;
    ed.setTime(hit.t);
    ed.pose();
    if (ed.sel?.kind !== 'bone' || ed.sel.name !== hit.bone) ed.select({ kind: 'bone', name: hit.bone }, ed.multi.includes(hit.bone));
    const b = ed.sk.boneByName.get(hit.bone)!;
    const ikTarget = (ed.doc.ik ?? []).some((c) => c.target === hit.bone);
    const len = b.data.length ?? 0;
    const kind = ikTarget || len <= 0 ? 'translate' : 'pose';
    this.drag = { kind, sx, sy, wx, wy, data: { bone: hit.bone, x: b.x, y: b.y, rotation: b.rotation, scaleX: b.scaleX, scaleY: b.scaleY, shearX: b.shearX, shearY: b.shearY, length: len, ox: kind === 'translate' ? b.worldX : b.worldX, oy: b.worldY, parentDet: b.parent?.det ?? 1, tipLocal: b.worldToLocal(wx, wy), comp: null, others: [], axis: null, path: true } };
    ed.begin();
    this.hint = `${Math.round(hit.t * ed.fps)} 프레임의 ${hit.bone} 자세를 바꾸는 중이에요.`;
  }

  private drawOverlay() {
    const ed = this.ed, sk = ed.sk, c = this.ctx, dpr = window.devicePixelRatio || 1;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const sel = ed.sel;
    // Selected attachment outline.
    const selSlot = sel?.kind === 'slot' ? sel.name : sel?.kind === 'attachment' ? sel.slot : null;
    if (selSlot) {
      const s = sk.slotByName.get(selSlot);
      const g = s && slotGeometry(sk, s);
      if (g) this.outline(g, '#5fb3ff');
    }
    // Missing images get a dashed box so you can still find them.
    for (const s of sk.drawOrder) {
      const g = slotGeometry(sk, s);
      if (g && !ed.images.has(g.image)) { c.setLineDash([4, 3]); this.outline(g, '#8a93a6'); c.setLineDash([]); }
    }
    // Hit boxes, clips, paths and points, the way Spine shows them in its viewport.
    if (ed.showBones || ed.mode === 'setup') this.drawShapes(selSlot);
    // Mesh wireframe.
    const g = this.selectedMeshGeo();
    if (g && (ed.showMesh || ed.tool === 'mesh' || ed.tool === 'weights')) this.drawMesh(g);
    if (ed.showMotionPath && ed.mode === 'animate' && ed.current) this.drawMotionPaths();
    if (ed.showBones) this.drawBones();
    if (ed.showBoneNames || ed.showSlotNames) this.drawNames();
    // IK lines.
    for (const k of sk.ik) {
      if (ed.hiddenBones.has(k.target.data.name) && k.bones.every((b) => ed.hiddenBones.has(b.data.name))) continue;
      const last = k.bones[k.bones.length - 1];
      const [ax, ay] = this.toScreen(k.bones[0].worldX, k.bones[0].worldY);
      const [tx, ty] = this.toScreen(k.target.worldX, k.target.worldY);
      c.strokeStyle = 'rgba(255,170,60,0.7)'; c.setLineDash([5, 4]); c.beginPath(); c.moveTo(ax, ay); c.lineTo(tx, ty); c.stroke(); c.setLineDash([]);
      const [lx, ly] = this.toScreen(...last.tip());
      c.fillStyle = '#ffaa3c'; c.beginPath(); c.arc(lx, ly, 3, 0, 7); c.fill();
      c.strokeStyle = '#ffaa3c'; c.beginPath(); c.arc(tx, ty, 9, 0, 7); c.stroke();
    }
    // Rotate gizmo around the selected bone.
    if (sel?.kind === 'bone' && ed.tool === 'rotate') {
      const b = sk.boneByName.get(sel.name);
      if (b) { const [x, y] = this.toScreen(b.worldX, b.worldY); c.strokeStyle = 'rgba(95,179,255,0.35)'; c.beginPath(); c.arc(x, y, 42, 0, 7); c.stroke(); }
    }
    // Move arrows and scale handles, as in Spine: X red, Y green, in the chosen axes (scale always on the bone's own).
    for (const ax of this.axisHandles()) {
      const hot = this.hoverAxis === ax.i || (this.drag?.data?.axis?.i === ax.i && (this.drag.kind === 'translate' || this.drag.kind === 'scale'));
      const col = ax.i === 0 ? (hot ? '#ff8a80' : '#e0544b') : (hot ? '#9dffb0' : '#3fbf7f');
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = hot ? 3 : 2;
      if (this.drag?.data?.axis?.i === ax.i) {
        c.save(); c.globalAlpha = 0.35; c.lineWidth = 1; c.setLineDash([6, 4]); c.beginPath();
        c.moveTo(ax.ox - ax.sx * 2000, ax.oy - ax.sy * 2000); c.lineTo(ax.ox + ax.sx * 2000, ax.oy + ax.sy * 2000); c.stroke(); c.restore();
      }
      c.beginPath(); c.moveTo(ax.ox + ax.sx * 12, ax.oy + ax.sy * 12); c.lineTo(ax.ex, ax.ey); c.stroke();
      if (ax.kind === 'translate') {
        const px = -ax.sy, py = ax.sx;
        c.beginPath(); c.moveTo(ax.ex + ax.sx * 9, ax.ey + ax.sy * 9); c.lineTo(ax.ex + px * 5, ax.ey + py * 5); c.lineTo(ax.ex - px * 5, ax.ey - py * 5); c.closePath(); c.fill();
      } else c.fillRect(ax.ex - 5, ax.ey - 5, 10, 10);
      c.lineWidth = 1;
    }
    if (ed.tool === 'mesh' && g && ed.softRadius > 0) { c.strokeStyle = 'rgba(255,200,80,0.5)'; c.setLineDash([4, 4]); c.beginPath(); c.arc(this.mouse.x, this.mouse.y, ed.softRadius, 0, 7); c.stroke(); c.setLineDash([]); }
    if (ed.tool === 'mesh' && g && ed.sculpt) { c.strokeStyle = 'rgba(120,220,255,0.7)'; c.beginPath(); c.arc(this.mouse.x, this.mouse.y, this.brush.size, 0, 7); c.stroke(); }
    if (ed.tool === 'weights' && g) { c.strokeStyle = 'rgba(255,255,255,0.6)'; c.beginPath(); c.arc(this.mouse.x, this.mouse.y, this.brush.size, 0, 7); c.stroke(); }
    if (this.drag?.kind === 'create' || (this.pendingBone && ed.tool === 'create')) {
      const d = this.drag?.data ?? this.pendingBone!;
      const [ax, ay] = this.toScreen(d.wx, d.wy);
      c.strokeStyle = '#7dff9a'; c.beginPath(); c.moveTo(ax, ay); c.lineTo(this.mouse.x, this.mouse.y); c.stroke();
    }
    if (this.drag?.kind === 'box' || this.drag?.kind === 'bonebox') {
      const d = this.drag;
      c.strokeStyle = 'rgba(140,200,255,0.9)'; c.fillStyle = 'rgba(140,200,255,0.08)'; c.setLineDash([4, 3]);
      const x = Math.min(d.sx, this.mouse.x), y = Math.min(d.sy, this.mouse.y), w = Math.abs(this.mouse.x - d.sx), hh = Math.abs(this.mouse.y - d.sy);
      c.fillRect(x, y, w, hh); c.strokeRect(x + 0.5, y + 0.5, w, hh); c.setLineDash([]);
    }
    this.drawHover();
    if (ed.parentPick) {
      // Set Parent: the bones that will move, and what to do next.
      for (const n of ed.parentPick) {
        const b = sk.boneByName.get(n); if (!b) continue;
        const [x, y] = this.toScreen(b.worldX, b.worldY);
        c.strokeStyle = '#ff9a3c'; c.lineWidth = 2; c.setLineDash([3, 3]); c.beginPath(); c.arc(x, y, 9, 0, 7); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
      }
      const msg = `새 부모 뼈를 누르세요. 옮길 뼈: ${ed.parentPick.length > 3 ? `${ed.parentPick.length}개` : ed.parentPick.join(', ')} (자리는 그대로). Esc로 취소`;
      c.font = '13px system-ui, sans-serif';
      const w = c.measureText(msg).width + 16;
      c.fillStyle = 'rgba(255,154,60,0.92)'; c.fillRect((this.w - w) / 2, 8, w, 24);
      c.fillStyle = '#1b1e26'; c.fillText(msg, (this.w - w) / 2 + 8, 25);
    }
    // Mode frame and hint.
    if (ed.mode !== 'setup') { c.strokeStyle = ed.mode === 'animate' ? '#e0544b' : '#3fbf7f'; c.lineWidth = 3; c.strokeRect(1.5, 1.5, this.w - 3, this.h - 3); c.lineWidth = 1; }
    c.fillStyle = '#9aa3b5'; c.font = '12px system-ui, sans-serif';
    c.fillText(`${this.hint}  x ${this.mouse.wx.toFixed(1)}  y ${this.mouse.wy.toFixed(1)}  ${Math.round(this.cam.zoom * 100)}%`, 10, this.h - 10);
  }

  private outline(g: Geo, color: string) {
    const c = this.ctx, v = g.verts;
    c.strokeStyle = color; c.lineWidth = 1.5; c.beginPath();
    const n = g.mesh ? g.hull : 4;
    for (let i = 0; i < n; i++) { const [x, y] = this.toScreen(v[i * 2], v[i * 2 + 1]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.closePath(); c.stroke(); c.lineWidth = 1;
  }

  selectedMeshGeo(): Geo | null {
    const s = this.ed.sel;
    const slotName = s?.kind === 'attachment' ? s.slot : s?.kind === 'slot' ? s.name : null;
    if (!slotName) return null;
    const slot = this.ed.sk.slotByName.get(slotName);
    if (!slot) return null;
    const g = slotGeometry(this.ed.sk, slot) ?? shapeGeometry(this.ed.sk, slot);
    return g?.mesh ? g : null;
  }

  private shapePath(g: Geo) {
    const c = this.ctx, v = g.verts, n = v.length / 2;
    const p = (i: number) => this.toScreen(v[((i + n) % n) * 2], v[((i + n) % n) * 2 + 1]);
    c.beginPath();
    if (g.shape === 'path') {
      const closed = !!(this.ed.sk.attachment(g.slot) as any)?.closed, curves = closed ? n / 3 : n / 3 - 1;
      for (let i = 0; i < curves; i++) {
        const [x1, y1] = p(3 * i + 1), [c1x, c1y] = p(3 * i + 2), [c2x, c2y] = p(3 * i + 3), [x2, y2] = p(3 * i + 4);
        if (!i) c.moveTo(x1, y1);
        c.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
      }
    } else {
      for (let i = 0; i < n; i++) { const [x, y] = p(i); i ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.closePath();
    }
  }

  private drawShapes(selSlot: string | null) {
    const ed = this.ed, sk = ed.sk, c = this.ctx;
    const css = (col: number[], a: number) => `rgba(${Math.round(col[0] * 255)},${Math.round(col[1] * 255)},${Math.round(col[2] * 255)},${a})`;
    for (const slot of sk.drawOrder) {
      const sel = slot.data.name === selSlot;
      const g = shapeGeometry(sk, slot);
      if (g) {
        c.lineWidth = sel ? 2 : 1.2;
        this.shapePath(g);
        if (g.shape === 'boundingbox') { c.fillStyle = css(g.color, sel ? 0.18 : 0.08); c.fill(); }
        if (g.shape === 'clipping') c.setLineDash([6, 4]);
        c.strokeStyle = css(g.color, sel ? 1 : 0.6); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
        continue;
      }
      const a = sk.attachment(slot) as any;
      if (a?.type === 'point' && slot.attachmentName) {
        const b = slot.bone, [wx, wy] = b.localToWorld(a.x ?? 0, a.y ?? 0);
        const r = ((a.rotation ?? 0) * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
        const ex = b.a * dx + b.b * dy, ey = b.c * dx + b.d * dy, l = Math.hypot(ex, ey) || 1;
        const [x, y] = this.toScreen(wx, wy), col = css(parseColorSafe(a.color, [0.95, 0.95, 0]), sel ? 1 : 0.75);
        c.strokeStyle = col; c.fillStyle = col;
        c.beginPath(); c.arc(x, y, sel ? 6 : 4.5, 0, 7); c.stroke();
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + (ex / l) * 18, y - (ey / l) * 18); c.stroke();
        c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill();
      }
    }
  }

  private drawMesh(g: Geo) {
    const c = this.ctx, v = g.verts, t = g.tris;
    if (g.shape) {
      // Shapes: handles for every vertex; a path also shows its tangent handles.
      if (g.shape === 'path') {
        c.strokeStyle = 'rgba(255,170,90,0.6)'; c.beginPath();
        for (let i = 0; i + 2 < v.length / 2; i += 3) {
          const [ax, ay] = this.toScreen(v[i * 2], v[i * 2 + 1]), [px, py] = this.toScreen(v[i * 2 + 2], v[i * 2 + 3]), [bx, by] = this.toScreen(v[i * 2 + 4], v[i * 2 + 5]);
          c.moveTo(ax, ay); c.lineTo(px, py); c.lineTo(bx, by);
        }
        c.stroke();
      }
      for (let i = 0; i < v.length / 2; i++) {
        const [x, y] = this.toScreen(v[i * 2], v[i * 2 + 1]);
        const handle = g.shape === 'path' && i % 3 !== 1;
        c.fillStyle = this.selVerts.has(i) ? '#ffe14d' : handle ? '#ffb070' : '#ffffff';
        if (handle) { c.beginPath(); c.arc(x, y, 3, 0, 7); c.fill(); } else c.fillRect(x - 3.5, y - 3.5, 7, 7);
      }
      return;
    }
    const m = this.ed.sk.attachment(g.slot) as MeshAttachment;
    const weightBone = this.ed.tool === 'weights' && this.ed.sel?.kind === 'attachment' ? this.weightBoneIndex() : -1;
    if (weightBone >= 0 && isWeighted(m)) {
      // Heat map of the chosen bone's weight.
      const ws = readWeights(m);
      for (let i = 0; i < t.length; i += 3) {
        const w = (ws[t[i]].find((q) => q.bone === weightBone)?.w ?? 0) + (ws[t[i + 1]].find((q) => q.bone === weightBone)?.w ?? 0) + (ws[t[i + 2]].find((q) => q.bone === weightBone)?.w ?? 0);
        c.fillStyle = heat(w / 3);
        c.beginPath();
        for (let j = 0; j < 3; j++) { const [x, y] = this.toScreen(v[t[i + j] * 2], v[t[i + j] * 2 + 1]); j ? c.lineTo(x, y) : c.moveTo(x, y); }
        c.closePath(); c.fill();
      }
    }
    c.strokeStyle = 'rgba(120,200,255,0.55)'; c.beginPath();
    for (let i = 0; i < t.length; i += 3) for (let j = 0; j < 3; j++) {
      const a = t[i + j], b = t[i + ((j + 1) % 3)];
      const [x0, y0] = this.toScreen(v[a * 2], v[a * 2 + 1]), [x1, y1] = this.toScreen(v[b * 2], v[b * 2 + 1]);
      c.moveTo(x0, y0); c.lineTo(x1, y1);
    }
    c.stroke();
    for (let i = 0; i < v.length / 2; i++) {
      const [x, y] = this.toScreen(v[i * 2], v[i * 2 + 1]);
      c.fillStyle = this.selVerts.has(i) ? '#ffe14d' : i < g.hull ? '#5fb3ff' : '#cfe8ff';
      c.fillRect(x - 3, y - 3, 6, 6);
    }
  }

  weightBoneIndex(): number {
    const name = this.ed.multi[this.ed.multi.length - 1];
    return name ? this.ed.sk.boneByName.get(name)?.index ?? -1 : -1;
  }

  /** Bone and slot names, picked ones always, the rest wherever they don't cover another name. */
  private drawNames() {
    const ed = this.ed, sk = ed.sk, c = this.ctx;
    c.font = '11px system-ui, sans-serif';
    const items: (Label & { text: string; color: string })[] = [];
    const selBone = ed.sel?.kind === 'bone' ? ed.sel.name : null;
    const selSlot = ed.sel?.kind === 'slot' ? ed.sel.name : ed.sel?.kind === 'attachment' ? ed.sel.slot : null;
    if (ed.showBoneNames && ed.showBones) for (const b of sk.bones) {
      const n = b.data.name;
      if (ed.hiddenBones.has(n)) continue;
      const [x, y] = this.toScreen(b.worldX, b.worldY), [tx, ty] = this.toScreen(...b.tip());
      const long = Math.hypot(tx - x, ty - y) > 24;
      const px = long ? (x + tx) / 2 : x + 6, py = long ? (y + ty) / 2 : y - 6;
      const w = c.measureText(n).width + 6, picked = n === selBone || ed.multi.includes(n);
      items.push({ x: px - (long ? w / 2 : 0), y: py - 14, w, h: 14, must: picked, order: items.length, text: n, color: picked ? '#5fb3ff' : '#d6dbe5' });
    }
    if (ed.showSlotNames) for (let i = sk.drawOrder.length - 1; i >= 0; i--) {
      const s = sk.drawOrder[i], g = slotGeometry(sk, s) ?? shapeGeometry(sk, s);
      if (!g || !g.verts.length) continue;
      let mx = 0, my = 0; const n = g.verts.length / 2;
      for (let k = 0; k < n; k++) { mx += g.verts[k * 2]; my += g.verts[k * 2 + 1]; }
      const [x, y] = this.toScreen(mx / n, my / n), w = c.measureText(s.data.name).width + 6, picked = s.data.name === selSlot;
      items.push({ x: x - w / 2, y: y - 7, w, h: 14, must: picked, order: 10000 + items.length, text: s.data.name, color: picked ? '#5fb3ff' : '#9fe0b0' });
    }
    for (const i of placeLabels(items)) {
      const l = items[i];
      if (l.x > this.w || l.y > this.h || l.x + l.w < 0 || l.y + l.h < 0) continue;
      c.fillStyle = 'rgba(16,18,24,0.72)'; c.fillRect(l.x, l.y, l.w, l.h);
      c.fillStyle = l.color; c.fillText(l.text, l.x + 3, l.y + 11);
    }
  }

  private drawBones() {
    const ed = this.ed, sk = ed.sk, c = this.ctx;
    const selName = ed.sel?.kind === 'bone' ? ed.sel.name : null;
    const unkeyed = new Set(ed.mode === 'animate' ? ed.unkeyedBones : []);
    for (const b of sk.bones) {
      if (ed.hiddenBones.has(b.data.name)) continue;
      const [x, y] = this.toScreen(b.worldX, b.worldY);
      const [tx, ty] = this.toScreen(...b.tip());
      const len = Math.hypot(tx - x, ty - y);
      const isSel = b.data.name === selName, inMulti = ed.multi.includes(b.data.name);
      const base = (b.data.color as string | undefined) ? '#' + (b.data.color as string).slice(0, 6) : '#c8ced9';
      // Orange: posed with auto key off and not keyed yet.
      const col = unkeyed.has(b.data.name) ? '#ff9a3c' : isSel ? '#5fb3ff' : inMulti ? '#8fd0ff' : base;
      if (b.parent) {
        const [px, py] = this.toScreen(b.parent.worldX, b.parent.worldY);
        c.strokeStyle = 'rgba(200,206,217,0.15)'; c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke();
      }
      if (len > 2) {
        const ang = Math.atan2(ty - y, tx - x), wdt = Math.min(7, len * 0.15);
        const nx = -Math.sin(ang) * wdt, ny = Math.cos(ang) * wdt;
        const mx = x + (tx - x) * 0.15, my = y + (ty - y) * 0.15;
        c.fillStyle = isSel ? 'rgba(95,179,255,0.55)' : 'rgba(200,206,217,0.35)';
        c.strokeStyle = col;
        c.beginPath(); c.moveTo(x, y); c.lineTo(mx + nx, my + ny); c.lineTo(tx, ty); c.lineTo(mx - nx, my - ny); c.closePath(); c.fill(); c.stroke();
      }
      c.fillStyle = col; c.beginPath(); c.arc(x, y, isSel ? 4.5 : 3.5, 0, 7); c.fill();
      if (len <= 2) { c.strokeStyle = col; c.beginPath(); c.arc(x, y, 7, 0, 7); c.stroke(); }
    }
    for (const p of sk.physics) {
      const [x, y] = this.toScreen(p.bone.worldX, p.bone.worldY);
      c.strokeStyle = '#c38bff'; c.beginPath(); c.arc(x, y, 6, 0, 7); c.stroke();
    }
  }

  // ---------- picking ----------

  /** The arrows (move tool) or handles (scale tool) of the selected bone on screen, with their world directions. */
  axisHandles(): { i: number; kind: 'translate' | 'scale'; dir: [number, number]; ox: number; oy: number; sx: number; sy: number; ex: number; ey: number; len: number }[] {
    const ed = this.ed, tool = ed.tool;
    if ((tool !== 'translate' && tool !== 'scale') || ed.mode === 'preview' || !ed.showBones || ed.sel?.kind !== 'bone') return [];
    const b = ed.sk.boneByName.get(ed.sel.name);
    if (!b || ed.hiddenBones.has(b.data.name)) return [];
    const dirs = axisDirs(b as any, tool === 'scale' ? 'local' : ed.axes);
    const [ox, oy] = this.toScreen(b.worldX, b.worldY), L = 58;
    return dirs.map((dir, i) => {
      const [px, py] = this.toScreen(b.worldX + dir[0], b.worldY + dir[1]);
      const l = Math.hypot(px - ox, py - oy) || 1, sx = (px - ox) / l, sy = (py - oy) / l;
      return { i, kind: tool, dir, ox, oy, sx, sy, ex: ox + sx * L, ey: oy + sy * L, len: L / this.cam.zoom };
    });
  }

  /** The arrow or handle at a screen point, if any. */
  axisAt(sx: number, sy: number) {
    let best: ReturnType<Viewport['axisHandles']>[number] | null = null, bd = 8;
    for (const ax of this.axisHandles()) {
      const d = distToSegment(sx, sy, ax.ox + ax.sx * 14, ax.oy + ax.sy * 14, ax.ex + ax.sx * 8, ax.ey + ax.sy * 8);
      if (d < bd) { bd = d; best = ax; }
    }
    return best;
  }

  /** Every bone near the cursor, nearest first. */
  pickBones(sx: number, sy: number): Bone[] {
    const out: [Bone, number][] = [];
    for (const b of this.ed.sk.bones) {
      if (this.ed.hiddenBones.has(b.data.name) || this.ed.boneLocked(b.data.name)) continue;
      const [x, y] = this.toScreen(b.worldX, b.worldY), [tx, ty] = this.toScreen(...b.tip());
      const d = Math.min(distToSegment(sx, sy, x, y, tx, ty), Math.hypot(sx - x, sy - y) - 2);
      if (d < 8) out.push([b, d]);
    }
    return out.sort((a, c) => a[1] - c[1]).map((o) => o[0]);
  }

  /** What a click here can pick, top first, as selection keys: bones, then a shape's edge, then pictures. */
  pickList(sx: number, sy: number, wx: number, wy: number): { key: string; sel: NonNullable<Sel> }[] {
    const ed = this.ed, out: { key: string; sel: NonNullable<Sel> }[] = [];
    const add = (sel: NonNullable<Sel>) => { const key = selKey(sel); if (!out.some((o) => o.key === key)) out.push({ key, sel }); };
    if (ed.showBones) for (const b of this.pickBones(sx, sy)) add({ kind: 'bone', name: b.data.name });
    for (const g of [this.pickShape(sx, sy), ...this.pickSlots(wx, wy)]) {
      if (!g) continue;
      add(ed.mode === 'animate' ? { kind: 'bone', name: g.slot.bone.data.name } : { kind: 'attachment', slot: g.slot.data.name, name: g.key });
    }
    return out;
  }

  /** Works out what is under the cursor at most every 40 ms, so a big rig stays smooth. */
  private updateHover(sx: number, sy: number, wx: number, wy: number, off: boolean) {
    const ed = this.ed;
    if (off || ed.mode === 'preview' || !HOVER_TOOLS.has(ed.tool)) { this.hover = null; return; }
    const now = performance.now();
    if (now - this.hoverAt < 40 && this.hover && Math.hypot(sx - this.hover.sx, sy - this.hover.sy) < 3) return;
    this.hoverAt = now;
    if (ed.parentPick) {
      const b = this.pickList(sx, sy, wx, wy).find((o) => o.sel.kind === 'bone');
      this.hover = b ? { sel: b.sel, sx, sy } : null;
      return;
    }
    const last = this.lastPick, same = !!last && Math.hypot(last.sx - sx, last.sy - sy) < 4;
    const top = hoverPick(this.pickList(sx, sy, wx, wy), ed.sel ? selKey(ed.sel) : null, same);
    this.hover = top ? { sel: top.sel, sx, sy } : null;
  }

  private drawHover() {
    const h = this.hover, ed = this.ed, c = this.ctx;
    if (!h || this.drag || ed.mode === 'preview') return;
    if (ed.sel && selKey(ed.sel) === selKey(h.sel)) return;
    // White over a dark edge, so it shows on any bone colour and any picture.
    const col = '#ffffff';
    if (h.sel.kind === 'bone') {
      const b = ed.sk.boneByName.get(h.sel.name);
      if (!b) return;
      const [x, y] = this.toScreen(b.worldX, b.worldY), [tx, ty] = this.toScreen(...b.tip());
      for (const [w, st] of [[5, 'rgba(0,0,0,0.6)'], [2.5, col]] as const) {
        c.strokeStyle = st; c.lineWidth = w; c.beginPath(); c.moveTo(x, y); c.lineTo(tx, ty); c.stroke();
        c.beginPath(); c.arc(x, y, 6, 0, 7); c.stroke();
      }
      c.lineWidth = 1;
    } else if (h.sel.kind === 'attachment') {
      const s = ed.sk.slotByName.get(h.sel.slot);
      const g = s && (slotGeometry(ed.sk, s) ?? shapeGeometry(ed.sk, s));
      if (g && g.verts?.length >= 8 && !g.shape) { this.outline(g, 'rgba(0,0,0,0.6)'); c.setLineDash([5, 3]); this.outline(g, col); c.setLineDash([]); }
      else if (g && g.shape && g.verts?.length >= 4) { c.strokeStyle = col; c.lineWidth = 2; this.shapePath(g); c.stroke(); c.lineWidth = 1; }
    }
    const text = selLabel(h.sel);
    c.font = '12px system-ui, sans-serif';
    const w = c.measureText(text).width + 10, x = Math.min(h.sx + 14, this.w - w - 4), y = Math.max(h.sy - 26, 4);
    c.fillStyle = 'rgba(20,23,30,0.88)'; c.fillRect(x, y, w, 18);
    c.fillStyle = '#ffe9a8'; c.fillText(text, x + 5, y + 13);
  }

  pickBone(sx: number, sy: number): Bone | null {
    let best: Bone | null = null, bd = 8;
    for (const b of this.ed.sk.bones) {
      if (this.ed.hiddenBones.has(b.data.name) || this.ed.boneLocked(b.data.name)) continue;
      const [x, y] = this.toScreen(b.worldX, b.worldY), [tx, ty] = this.toScreen(...b.tip());
      const d = Math.min(distToSegment(sx, sy, x, y, tx, ty), Math.hypot(sx - x, sy - y) - 2);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** A point, or the edge of a hit box, clip or path, under the cursor (screen pixels). */
  pickShape(sx: number, sy: number): Geo | null {
    const sk = this.ed.sk;
    for (let i = sk.drawOrder.length - 1; i >= 0; i--) {
      const slot = sk.drawOrder[i], a = sk.attachment(slot) as any;
      if (!a || !slot.attachmentName) continue;
      if (a.type === 'point') {
        const [x, y] = this.toScreen(...slot.bone.localToWorld(a.x ?? 0, a.y ?? 0));
        if (Math.hypot(x - sx, y - sy) < 8) return { slot, key: slot.attachmentName } as Geo;
        continue;
      }
      const g = shapeGeometry(sk, slot);
      if (!g) continue;
      const v = g.verts, n = v.length / 2;
      for (let j = 0; j < n; j++) {
        if (g.shape === 'path' && j === n - 1 && !a.closed) break;
        const [x0, y0] = this.toScreen(v[j * 2], v[j * 2 + 1]), k = (j + 1) % n, [x1, y1] = this.toScreen(v[k * 2], v[k * 2 + 1]);
        if (distToSegment(sx, sy, x0, y0, x1, y1) < 5) return g;
      }
    }
    return null;
  }

  pickSlot(wx: number, wy: number): Geo | null {
    return this.pickSlots(wx, wy, true)[0] ?? null;
  }

  /** Pictures under the cursor where they aren't clear, top of the draw order first. */
  pickSlots(wx: number, wy: number, first = false): Geo[] {
    const sk = this.ed.sk, out: Geo[] = [];
    for (let i = sk.drawOrder.length - 1; i >= 0; i--) {
      if (this.ed.hiddenSlots.has(sk.drawOrder[i].data.name)) continue;
      const g = slotGeometry(sk, sk.drawOrder[i]);
      if (!g) continue;
      const uv = uvAt(g, wx, wy);
      if (!uv) continue;
      const img = this.ed.images.get(g.image);
      if (!img) { out.push(g); if (first) break; continue; }
      const px = Math.floor(uv[0] * img.w), py = Math.floor(uv[1] * img.h);
      const a = img.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(Math.max(0, Math.min(img.w - 1, px)), Math.max(0, Math.min(img.h - 1, py)), 1, 1).data[3];
      if (a > 12) { out.push(g); if (first) break; }
    }
    return out;
  }

  // ---------- input ----------

  private bindEvents() {
    const ov = this.ov;
    ov.addEventListener('contextmenu', (e) => e.preventDefault());
    ov.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camAnim = null;
      const [wx, wy] = this.toWorld(e.offsetX, e.offsetY);
      const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
      this.cam.zoom = Math.max(0.02, Math.min(40, this.cam.zoom * f));
      const [nx, ny] = this.toWorld(e.offsetX, e.offsetY);
      this.cam.x += wx - nx; this.cam.y += wy - ny;
    }, { passive: false });
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !isTyping()) { this.spaceDown = true; } });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.spaceDown = false; });
    ov.addEventListener('pointerdown', (e) => this.down(e));
    ov.addEventListener('pointermove', (e) => this.move(e));
    ov.addEventListener('pointerleave', () => { this.hover = null; });
    ov.addEventListener('pointerup', (e) => this.up(e));
    ov.addEventListener('pointercancel', () => { if (this.drag) { if (this.drag.kind === 'pv-move') this.ed.previewDrag = false; else this.ed.cancel(); this.drag = null; } });
    // Double-click on empty space fits the view; on a part, two quick clicks walk down through what overlaps there.
    ov.addEventListener('dblclick', (e) => { const [wx, wy] = this.toWorld(e.offsetX, e.offsetY); if (this.ed.mode === 'preview' || !this.pickList(e.offsetX, e.offsetY, wx, wy).length) this.fit(); });
  }

  private down(e: PointerEvent) {
    this.hover = null;
    if (this.ed.parentPick && e.button === 0 && !this.spaceDown) {
      const ed = this.ed;
      if (ed.mode !== 'setup') { cancelSetParent(ed); return; }
      const [wx, wy] = this.toWorld(e.offsetX, e.offsetY);
      const hit = this.pickList(e.offsetX, e.offsetY, wx, wy).find((o) => o.sel.kind === 'bone');
      if (hit && hit.sel.kind === 'bone') finishSetParent(ed, hit.sel.name);
      else this.hint = '새 부모가 될 뼈를 누르세요 (Esc로 취소).';
      return;
    }
    this.ov.focus();
    this.ov.setPointerCapture(e.pointerId);
    const ed = this.ed, sx = e.offsetX, sy = e.offsetY, [wx, wy] = this.toWorld(sx, sy);
    // In preview, a left drag carries the character around so its physics swing (Spine 4.2's preview); other buttons pan.
    if (ed.mode === 'preview' && e.button === 0 && !this.spaceDown && ed.sk.physics.length) { this.drag = { kind: 'pv-move', sx, sy, wx, wy, data: { ...ed.previewOffset } }; ed.previewDrag = true; return; }
    if (e.button === 1 || e.button === 2 || this.spaceDown || ed.mode === 'preview') { this.camAnim = null; this.drag = { kind: 'pan', sx, sy, wx, wy, data: { ...this.cam } }; return; }
    if (e.button !== 0) return;
    const tool = ed.tool;
    // Editable motion path: drag a frame's dot to re-pose the bone at that frame (its tip follows the mouse).
    const pathHit = this.pathDotAt(sx, sy);
    if (pathHit) { this.startPathDrag(pathHit, sx, sy, wx, wy); return; }

    if ((tool === 'mesh' || tool === 'weights') && this.selectedMeshGeo() && !(tool === 'weights' && this.selectedMeshGeo()!.shape)) {
      const g = this.selectedMeshGeo()!;
      if (tool === 'weights') { this.drag = { kind: 'paint', sx, sy, wx, wy, data: { g } }; ed.begin(); this.paint(g, sx, sy, e.altKey); return; }
      if (tool === 'mesh' && ed.sculpt) {
        this.drag = { kind: 'sculpt', sx, sy, wx, wy, data: { g, verts: Float32Array.from(g.verts), cur: Float32Array.from(g.verts), deform: g.slot.deform?.slice() ?? null, nb: neighbours(Array.from(g.tris), g.verts.length / 2).map((s) => [...s]), lx: wx, ly: wy, pinch: e.altKey } };
        ed.begin();
        this.sculptStep(this.drag, wx, wy, e.altKey);
        return;
      }
      let hit = -1, hd = 8;
      for (let i = 0; i < g.verts.length / 2; i++) { const [x, y] = this.toScreen(g.verts[i * 2], g.verts[i * 2 + 1]); const d = Math.hypot(x - sx, y - sy); if (d < hd) { hd = d; hit = i; } }
      if (hit >= 0) {
        if (e.shiftKey) { this.selVerts.has(hit) ? this.selVerts.delete(hit) : this.selVerts.add(hit); }
        else if (!this.selVerts.has(hit)) { this.selVerts.clear(); this.selVerts.add(hit); }
        this.drag = { kind: 'verts', sx, sy, wx, wy, data: { g, verts: Float32Array.from(g.verts), deform: g.slot.deform?.slice() ?? null, moving: this.softWeights(g.verts) } };
        ed.begin();
        return;
      }
      if (e.altKey && tool === 'mesh' && !g.shape) {
        if (ed.mode !== 'setup') { this.hint = '메시 점은 셋업 모드에서 더해요.'; return; }
        const at = addVertexAt(ed, wx, wy);
        if (at >= 0) { this.selVerts.clear(); this.selVerts.add(at); this.hint = '점을 더했어요. Delete로 고른 점을 지워요.'; }
        return;
      }
      if (!e.shiftKey) this.selVerts.clear();
      this.drag = { kind: 'box', sx, sy, wx, wy, data: { g } };
      return;
    }

    if (tool === 'create') {
      if (ed.mode !== 'setup') { this.hint = '뼈는 셋업 모드에서 만들어요.'; return; }
      // Like Spine: images selected before drawing a bone go onto the new bone, which grows from their bone.
      const adopt = ed.sel?.kind === 'slot' ? ed.sel.name : ed.sel?.kind === 'attachment' ? ed.sel.slot : null;
      const adoptBone = adopt ? ed.doc.slots?.find((s) => s.name === adopt)?.bone : undefined;
      const parentName = ed.sel?.kind === 'bone' ? ed.sel.name : adoptBone ?? ed.doc.bones[0].name;
      const p = this.pendingBone;
      this.drag = p ? { kind: 'create', sx, sy, wx: p.wx, wy: p.wy, data: { parent: p.parent, wx: p.wx, wy: p.wy, second: true, adopt: p.adopt } } : { kind: 'create', sx, sy, wx, wy, data: { parent: parentName, wx, wy, adopt } };
      return;
    }

    // Pick: bone first (if bones are shown), then attachments. A click in the same place as the last one picks
    // what lies under the current pick instead (checked on release, so pressing to drag still drags).
    const last = this.lastPick, list = this.pickList(sx, sy, wx, wy);
    this.pendingPick = !e.shiftKey ? { list, before: ed.sel ? selKey(ed.sel) : null, same: !!last && Math.hypot(last.sx - sx, last.sy - sy) < 4 } : null;
    const bone = ed.showBones ? this.pickBone(sx, sy) : null;
    const curBone = ed.sel?.kind === 'bone' ? ed.sk.boneByName.get(ed.sel.name) : null;
    const axisHit = curBone && !e.shiftKey ? this.axisAt(sx, sy) : null;
    const nearSelected = curBone && (!!axisHit || bone === curBone || (tool === 'rotate' && Math.hypot(...sub(this.toScreen(curBone.worldX, curBone.worldY), [sx, sy])) < 46));
    if (bone && !nearSelected) ed.select({ kind: 'bone', name: bone.data.name }, e.shiftKey);
    else if (!bone && !nearSelected) {
      const g = this.pickShape(sx, sy) ?? this.pickSlot(wx, wy);
      if (g) {
        if (ed.mode === 'animate') ed.select({ kind: 'bone', name: g.slot.bone.data.name });
        else ed.select({ kind: 'attachment', slot: g.slot.data.name, name: g.key });
      } else if (!e.shiftKey && curBone && (tool === 'rotate' || tool === 'translate' || tool === 'scale' || tool === 'shear')) {
        // Like Spine: dragging on empty space still turns, moves or sizes the selected bone; a plain click there clears the selection.
        this.clearOnClick = true;
      } else if (ed.showBones) {
        // Empty space with nothing to turn (or with Shift): drag a box to pick bones, Shift adds to the pick.
        this.drag = { kind: 'bonebox', sx, sy, wx, wy, data: { add: e.shiftKey } };
        return;
      } else if (!e.shiftKey) ed.select(null);
    }
    if (e.shiftKey) return;
    const s = ed.sel;
    if (s?.kind === 'bone') {
      const b = ed.sk.boneByName.get(s.name)!;
      const ikTarget = (ed.doc.ik ?? []).some((c) => c.target === s.name);
      if (tool === 'length' && ed.mode !== 'setup') { this.hint = '뼈 길이는 셋업 모드에서 바꿔요.'; return; }
      const comp = ed.mode === 'setup' && tool !== 'length' && tool !== 'pose' ? compensator(ed.doc, ed.sk, s.name, ed.compBones, ed.compImages) : null;
      // Other picked bones go along, as in Spine: same turn, scale and shear each about its own origin; moving
      // shifts only the topmost ones (a child of a picked bone already moves with it).
      const picked = new Set(ed.multi);
      const others = tool === 'pose' || tool === 'length' ? [] : ed.multi.filter((n) => n !== s.name).map((n) => ed.sk.boneByName.get(n)).filter((o): o is NonNullable<typeof o> => !!o).map((o) => {
        let up = o.parent, under = false;
        while (up) { if (picked.has(up.data.name)) { under = true; break; } up = up.parent; }
        return { name: o.data.name, x: o.x, y: o.y, rotation: o.rotation, scaleX: o.scaleX, scaleY: o.scaleY, shearX: o.shearX, shearY: o.shearY, under, det: o.parent?.det ?? 1 };
      });
      this.drag = { kind: tool === 'pose' ? (ikTarget ? 'translate' : 'pose') : tool, sx, sy, wx, wy, data: { bone: s.name, x: b.x, y: b.y, rotation: b.rotation, scaleX: b.scaleX, scaleY: b.scaleY, shearX: b.shearX, shearY: b.shearY, length: b.data.length ?? 0, ox: b.worldX, oy: b.worldY, parentDet: b.parent?.det ?? 1, tipLocal: b.worldToLocal(wx, wy), comp, others, axis: axisHit && axisHit.kind === tool ? { i: axisHit.i, dir: axisHit.dir, len: axisHit.len } : null } };
      ed.begin();
    } else if (s?.kind === 'attachment' && ed.mode === 'setup') {
      const slot = ed.sk.slotByName.get(s.slot)!;
      const a = ed.sk.attachment(slot);
      if ((a as any)?.type === 'point') {
        const p = a as any, [ox, oy] = slot.bone.localToWorld(p.x ?? 0, p.y ?? 0);
        this.drag = { kind: tool === 'rotate' ? 'point-rotate' : 'point-move', sx, sy, wx, wy, data: { slot: s.slot, ox, oy } };
        ed.begin();
      } else if (isRegion(a)) {
        const [lx, ly] = slot.bone.worldToLocal(wx, wy);
        const [cx, cy] = slot.bone.localToWorld(a.x ?? 0, a.y ?? 0);
        this.drag = { kind: 'att-' + tool, sx, sy, wx, wy, data: { slot: s.slot, key: s.name, x: a.x ?? 0, y: a.y ?? 0, rotation: a.rotation ?? 0, scaleX: a.scaleX ?? 1, scaleY: a.scaleY ?? 1, lx, ly, cx, cy } };
        ed.begin();
      }
    }
    // Nothing to drag (a mesh, say): still note the click, so a second click here can pick what lies under it.
    if (!this.drag && this.pendingPick) this.drag = { kind: 'click', sx, sy, wx, wy, data: null };
  }

  private move(e: PointerEvent) {
    const sx = e.offsetX, sy = e.offsetY;
    let [wx, wy] = this.toWorld(sx, sy);
    this.mouse = { x: sx, y: sy, wx, wy };
    const d = this.drag;
    if (!d) {
      const ax = this.axisAt(sx, sy);
      this.hoverAxis = ax ? ax.i : -1;
      this.ov.style.cursor = ax ? 'pointer' : '';
      this.updateHover(sx, sy, wx, wy, !!ax || e.buttons !== 0);
      return;
    }
    if (d.kind === 'click') return;
    // Dragging a move arrow: only the part of the drag along the arrow counts.
    if (d.kind === 'translate' && d.data?.axis) { const [ox, oy] = alongAxis(wx - d.wx, wy - d.wy, d.data.axis.dir); wx = d.wx + ox; wy = d.wy + oy; }
    const ed = this.ed;
    if (d.kind === 'pv-move') { ed.previewOffset = { x: d.data.x + wx - d.wx, y: d.data.y + wy - d.wy }; return; }
    if (d.kind === 'pan') { this.cam.x = d.data.x - (sx - d.sx) / this.cam.zoom; this.cam.y = d.data.y + (sy - d.sy) / this.cam.zoom; return; }
    if (d.kind === 'create' || d.kind === 'box' || d.kind === 'bonebox') return;
    if (d.kind === 'paint') { this.paint(d.data.g, sx, sy, e.altKey); return; }
    if (d.kind === 'verts') { this.moveVerts(d, wx, wy); return; }
    if (d.kind === 'sculpt') { this.sculptStep(d, wx, wy, e.altKey); return; }
    if (d.kind === 'point-move' || d.kind === 'point-rotate') {
      const slot = ed.sk.slotByName.get(d.data.slot), p = slot && (ed.sk.attachment(slot) as any);
      if (!p) return;
      if (d.kind === 'point-move') { const [lx, ly] = slot!.bone.worldToLocal(d.data.ox + wx - d.wx, d.data.oy + wy - d.wy); p.x = round(lx); p.y = round(ly); }
      else {
        const [lx, ly] = slot!.bone.worldToLocal(wx, wy);
        p.rotation = round((Math.atan2(ly - (p.y ?? 0), lx - (p.x ?? 0)) * 180) / Math.PI);
      }
      ed.rebuild(); ed.emit('pose');
      return;
    }
    const fine = e.shiftKey ? 0.2 : 1;
    const flip = e.ctrlKey || e.metaKey;
    const rs = snapStep(ed.snap, 'rotate', flip), ts = snapStep(ed.snap, 'translate', flip), ss = snapStep(ed.snap, 'scale', flip);
    if (d.kind.startsWith('att-')) { this.dragAttachment(d, wx, wy, fine, rs, ts, ss); return; }
    const b = ed.sk.boneByName.get(d.data.bone);
    if (!b) return;
    const v = d.data;
    const setup = ed.mode === 'setup';
    const bd = b.data;
    if (d.kind === 'rotate' || d.kind === 'pose') {
      const a0 = Math.atan2(d.wy - v.oy, d.wx - v.ox), a1 = Math.atan2(wy - v.oy, wx - v.ox);
      let delta = (a1 - a0) / RAD;
      if (d.kind === 'pose') {
        // Point the bone's tip at the mouse.
        const tipAng = Math.atan2(b.c, b.a);
        delta = (Math.atan2(wy - v.oy, wx - v.ox) - tipAng) / RAD + (b.rotation - v.rotation);
      }
      delta = ((delta + 540) % 360) - 180;
      const rot = snapTo(round(v.rotation + delta * fine * (v.parentDet < 0 ? -1 : 1)), rs);
      if (setup) bd.rotation = round(rot - 0) || undefined;
      else { b.rotation = rot; ed.keyBone(bd.name, ['rotate']); }
    } else if (d.kind === 'translate') {
      const nwx = v.ox + (wx - d.wx) * fine, nwy = v.oy + (wy - d.wy) * fine;
      const [rx, ry] = b.parent ? b.parent.worldToLocal(nwx, nwy) : [nwx - ed.sk.x, nwy - ed.sk.y];
      const lx = snapTo(rx, ts), ly = snapTo(ry, ts);
      if (setup) { bd.x = round(lx) || undefined; bd.y = round(ly) || undefined; }
      else { b.x = lx; b.y = ly; ed.keyBone(bd.name, ['translate']); }
    } else if (d.kind === 'scale') {
      const [l0x, l0y] = v.tipLocal;
      const [l1x, l1y] = b.worldToLocal(wx, wy);
      // Bone-local axes are already scaled; compare to the start position in the start frame.
      const r0 = Math.hypot(d.wx - v.ox, d.wy - v.oy) || 1, r1 = Math.hypot(wx - v.ox, wy - v.oy);
      let fx = 1 + (r1 / r0 - 1) * fine, fy = fx;
      if (v.axis) {
        // A scale handle: size along that one axis of the bone.
        const f = axisScale(v.axis.len, wx - d.wx, wy - d.wy, v.axis.dir, fine);
        if (v.axis.i === 0) { fx = f; fy = 1; } else { fx = 1; fy = f; }
      } else if (e.altKey && Math.abs(l0x) > 1e-3 && Math.abs(l0y) > 1e-3) {
        const [cx, cy] = [l1x * b.scaleX / v.scaleX, l1y * b.scaleY / v.scaleY];
        fx = cx / l0x; fy = cy / l0y;
        if (Math.abs(l0x) < Math.abs(l0y) * 0.3) fx = 1;
        if (Math.abs(l0y) < Math.abs(l0x) * 0.3) fy = 1;
      }
      if (ss) {
        // Snap the resulting scale, not the factor, so values land on 1, 1.1, 1.2 …; an axis left alone stays as it was.
        if (fx !== 1) fx = snapTo(v.scaleX * fx, ss, true) / (v.scaleX || 1);
        if (fy !== 1) fy = snapTo(v.scaleY * fy, ss, true) / (v.scaleY || 1);
      }
      if (setup) { bd.scaleX = round(v.scaleX * fx); bd.scaleY = round(v.scaleY * fy); if (bd.scaleX === 1) delete bd.scaleX; if (bd.scaleY === 1) delete bd.scaleY; }
      else { b.scaleX = v.scaleX * fx; b.scaleY = v.scaleY * fy; ed.keyBone(bd.name, ['scale']); }
    } else if (d.kind === 'shear') {
      // Screen pixels to degrees: a 100px drag is 45°.
      const deg = ((e.altKey ? -(sy - d.sy) : sx - d.sx) * 0.45) * fine;
      const fx = e.altKey ? 'shearY' : 'shearX';
      const val = round(v[fx] + deg);
      if (setup) { bd[fx] = val || undefined; } else { b[fx] = val; ed.keyBone(bd.name, ['shear']); }
    } else if (d.kind === 'length') {
      const [lx] = b.worldToLocal(wx, wy);
      bd.length = Math.max(0, round(lx));
    }
    if (v.others?.length) this.moveOthers(d, b, wx, wy, fine, e.altKey);
    if (setup) { ed.rebuild(); if (v.comp) { v.comp(ed.sk); ed.rebuild(); } } else ed.pose();
    ed.emit('pose');
  }

  /** Gives the other picked bones the change the dragged bone just got. */
  private moveOthers(d: NonNullable<Viewport['drag']>, b: { rotation: number; scaleX: number; scaleY: number; shearX: number; shearY: number; data: any }, wx: number, wy: number, fine: number, alt: boolean) {
    const ed = this.ed, v = d.data, setup = ed.mode === 'setup';
    const now = setup ? { rotation: b.data.rotation ?? 0, scaleX: b.data.scaleX ?? 1, scaleY: b.data.scaleY ?? 1, shearX: b.data.shearX ?? 0, shearY: b.data.shearY ?? 0 } : b;
    for (const o of v.others as any[]) {
      const ob = ed.sk.boneByName.get(o.name);
      if (!ob) continue;
      const od = ob.data as any;
      if (d.kind === 'rotate') {
        // The same turn on screen: flip it for a bone under a mirrored parent, as for the dragged one.
        const delta = (now.rotation - v.rotation) * (o.det < 0 ? -1 : 1) * (v.parentDet < 0 ? -1 : 1);
        const rot = round(o.rotation + delta);
        if (setup) od.rotation = rot || undefined; else { ob.rotation = rot; ed.keyBone(o.name, ['rotate']); }
      } else if (d.kind === 'translate') {
        if (o.under) continue;
        const dx = (wx - d.wx) * fine, dy = (wy - d.wy) * fine, p = ob.parent;
        const [lx, ly] = p ? (() => { const [ax, ay] = p.worldToLocal(p.worldX + dx, p.worldY + dy); return [o.x + ax, o.y + ay]; })() : [o.x + dx, o.y + dy];
        if (setup) { od.x = round(lx) || undefined; od.y = round(ly) || undefined; } else { ob.x = lx; ob.y = ly; ed.keyBone(o.name, ['translate']); }
      } else if (d.kind === 'scale') {
        const fx = now.scaleX / (v.scaleX || 1), fy = now.scaleY / (v.scaleY || 1);
        if (setup) { od.scaleX = round(o.scaleX * fx); od.scaleY = round(o.scaleY * fy); if (od.scaleX === 1) delete od.scaleX; if (od.scaleY === 1) delete od.scaleY; }
        else { ob.scaleX = o.scaleX * fx; ob.scaleY = o.scaleY * fy; ed.keyBone(o.name, ['scale']); }
      } else if (d.kind === 'shear') {
        const f = alt ? 'shearY' : 'shearX';
        const val = round(o[f] + (now[f] - v[f]));
        if (setup) od[f] = val || undefined; else { (ob as any)[f] = val; ed.keyBone(o.name, ['shear']); }
      }
    }
  }

  private dragAttachment(d: NonNullable<Viewport['drag']>, wx: number, wy: number, fine: number, rs = 0, ts = 0, ss = 0) {
    const ed = this.ed, v = d.data;
    const slot = ed.sk.slotByName.get(v.slot)!;
    const a = ed.sk.attachment(slot) as RegionAttachment;
    const bone = slot.bone;
    const tool = d.kind.slice(4);
    if (tool === 'translate') {
      const [lx, ly] = bone.worldToLocal(wx, wy);
      a.x = snapTo(round(v.x + (lx - v.lx) * fine), ts); a.y = snapTo(round(v.y + (ly - v.ly) * fine), ts);
    } else if (tool === 'rotate' || tool === 'pose') {
      const a0 = Math.atan2(d.wy - v.cy, d.wx - v.cx), a1 = Math.atan2(wy - v.cy, wx - v.cx);
      const delta = (((a1 - a0) / RAD + 540) % 360) - 180;
      a.rotation = snapTo(round(v.rotation + delta * fine * (bone.det < 0 ? -1 : 1)), rs);
    } else if (tool === 'scale') {
      const r0 = Math.hypot(d.wx - v.cx, d.wy - v.cy) || 1, r1 = Math.hypot(wx - v.cx, wy - v.cy);
      const f = 1 + (r1 / r0 - 1) * fine;
      a.scaleX = snapTo(round(v.scaleX * f), ss, true); a.scaleY = snapTo(round(v.scaleY * f), ss, true);
    }
    ed.rebuild(); ed.emit('pose');
  }

  /** The points a vertex drag moves and by how much: the selected ones fully, and with soft dragging on,
   * the ones nearby less and less with distance (a smooth falloff), so a bulge or a fold stays round. */
  private softWeights(verts: ArrayLike<number>): [number, number][] {
    const out: [number, number][] = [...this.selVerts].map((i) => [i, 1]);
    const r = this.ed.softRadius / this.cam.zoom;
    if (r <= 0 || !this.selVerts.size) return out;
    for (let i = 0; i < verts.length / 2; i++) {
      if (this.selVerts.has(i)) continue;
      let best = Infinity;
      for (const j of this.selVerts) best = Math.min(best, Math.hypot(verts[i * 2] - verts[j * 2], verts[i * 2 + 1] - verts[j * 2 + 1]));
      if (best >= r) continue;
      const t = 1 - best / r;
      out.push([i, t * t * (3 - 2 * t)]);
    }
    return out;
  }

  private moveVerts(d: NonNullable<Viewport['drag']>, wx: number, wy: number) {
    const dx = wx - d.wx, dy = wy - d.wy;
    this.offsetVerts(d, (d.data.moving as [number, number][]).map(([i, f]) => [i, dx * f, dy * f]));
  }

  /** One brush step: moves the drag's working copy of the points (world space), then writes the total change. */
  private sculptStep(d: NonNullable<Viewport['drag']>, wx: number, wy: number, alt: boolean) {
    const ed = this.ed, cur: Float32Array = d.data.cur, n = cur.length / 2;
    const r = this.brush.size / this.cam.zoom, str = this.brush.strength;
    const sdx = wx - d.data.lx, sdy = wy - d.data.ly;
    d.data.lx = wx; d.data.ly = wy;
    if (ed.sculpt) sculptPoints(cur, ed.sculpt, wx, wy, sdx, sdy, r, str, alt, d.data.nb);
    const start: Float32Array = d.data.verts, out: [number, number, number][] = [];
    for (let i = 0; i < n; i++) { const ox = cur[i * 2] - start[i * 2], oy = cur[i * 2 + 1] - start[i * 2 + 1]; if (ox || oy) out.push([i, ox, oy]); }
    if (out.length) this.offsetVerts(d, out);
  }

  /** Writes points moved by a world offset each, counted from the drag's start: setup mesh points, or a deform key. */
  private offsetVerts(d: NonNullable<Viewport['drag']>, moved: [number, number, number][]) {
    const ed = this.ed, g: Geo = d.data.g;
    const slot = ed.sk.slotByName.get(g.slot.data.name)!;
    const m = ed.sk.attachment(slot) as MeshAttachment;
    const nv = vertexCountOf(m), weighted = isWeighted(m, nv);
    const start: Float32Array = d.data.verts;
    if (ed.mode === 'setup') {
      if (!weighted) {
        for (const [i, ox, oy] of moved) {
          const [lx, ly] = slot.bone.worldToLocal(start[i * 2] + ox, start[i * 2 + 1] + oy);
          m.vertices[i * 2] = round(lx); m.vertices[i * 2 + 1] = round(ly);
        }
      } else {
        const ws = readWeights(m, nv);
        d.data.ws0 ??= readWeights(m, nv).map((l) => l.map((q) => ({ ...q })));
        for (const [i, ox, oy] of moved) ws[i] = d.data.ws0[i].map((q: any) => {
          const b = ed.sk.bones[q.bone];
          const [bx, by] = b.localToWorld(q.x, q.y);
          const [lx, ly] = b.worldToLocal(bx + ox, by + oy);
          return { ...q, x: lx, y: ly };
        });
        m.vertices = writeWeights(ws);
      }
      refreshPathLengths(m);
      ed.rebuild();
    } else {
      // Animate: deform offsets, keyed at the current time.
      const len = g.shape ? shapeDeformLength(m) : deformLength(m);
      const base: number[] = d.data.deform?.length === len ? d.data.deform : new Array(len).fill(0);
      const def = base.slice();
      if (!weighted) {
        for (const [i, ox, oy] of moved) {
          const bx = m.vertices[i * 2] + base[i * 2], by = m.vertices[i * 2 + 1] + base[i * 2 + 1];
          const [wx0, wy0] = slot.bone.localToWorld(bx, by);
          const [lx, ly] = slot.bone.worldToLocal(wx0 + ox, wy0 + oy);
          def[i * 2] = round(lx - m.vertices[i * 2]); def[i * 2 + 1] = round(ly - m.vertices[i * 2 + 1]);
        }
      } else {
        const ws = readWeights(m, nv);
        let f = 0;
        const offset = new Map(moved.map(([i, ox, oy]) => [i, [ox, oy]]));
        ws.forEach((inf, i) => {
          const k = offset.get(i);
          for (const q of inf) {
            if (k) {
              const b = ed.sk.bones[q.bone];
              // Move each influence by the same world delta in its bone's frame.
              const [ox, oy] = b.localToWorld(0, 0), [px, py] = b.worldToLocal(ox + k[0], oy + k[1]);
              def[f] = round(base[f] + px); def[f + 1] = round(base[f + 1] + py);
            }
            f += 2;
          }
        });
      }
      const anim = ed.current!;
      const skin = ed.skin ?? 'default';
      anim.attachments ??= {};
      const tl = (((anim.attachments[skin] ??= {})[slot.data.name] ??= {})[g.key] ??= {});
      const keys = (tl.deform ??= []);
      let first = def.findIndex((v) => v !== 0), last = def.length - 1;
      while (last >= 0 && def[last] === 0) last--;
      if (first < 0) setKey(keys, 'deform', ed.time, { offset: undefined, vertices: undefined });
      else setKey(keys, 'deform', ed.time, { offset: first || undefined, vertices: def.slice(first, last + 1) });
      ed.pose();
    }
    ed.emit('pose');
  }

  private paint(g: Geo, sx: number, sy: number, subtract: boolean) {
    const ed = this.ed;
    const slot = ed.sk.slotByName.get(g.slot.data.name)!;
    const m = ed.sk.attachment(slot) as MeshAttachment;
    const bi = this.weightBoneIndex();
    if (bi < 0 || !isWeighted(m) || ed.mode !== 'setup') { this.hint = '가중치를 칠할 뼈를 고르고(Shift+클릭), 메시에 가중치를 먼저 붙여 주세요.'; return; }
    const locked = lockedBones(ed);
    if (locked.has(bi)) { this.hint = `${ed.sk.bones[bi].data.name} 뼈는 가중치가 잠겨 있어요. 속성의 가중치 표에서 풀어 주세요.`; return; }
    const ws = readWeights(m);
    const verts = meshWorld(ed.sk, slot, m);
    const bone = ed.sk.bones[bi];
    let changed = false;
    if (this.brush.mode === 'feather') {
      const hits: { i: number; amount: number }[] = [];
      for (let i = 0; i < ws.length; i++) {
        const [x, y] = this.toScreen(verts[i * 2], verts[i * 2 + 1]), dist = Math.hypot(x - sx, y - sy);
        if (dist <= this.brush.size) hits.push({ i, amount: Math.min(1, this.brush.strength * 3 * (1 - dist / this.brush.size)) });
      }
      if (hits.length) { featherAt(ed, m, hits, Array.from(verts)); ed.rebuild(); ed.emit('pose'); }
      return;
    }
    for (let i = 0; i < ws.length; i++) {
      const [x, y] = this.toScreen(verts[i * 2], verts[i * 2 + 1]);
      const dist = Math.hypot(x - sx, y - sy);
      if (dist > this.brush.size) continue;
      const amt = this.brush.strength * (1 - dist / this.brush.size) * (subtract || !this.brush.add ? -1 : 1);
      const inf = ws[i];
      let q = inf.find((p) => p.bone === bi);
      if (!q) {
        if (amt <= 0) continue;
        const [lx, ly] = bone.worldToLocal(verts[i * 2], verts[i * 2 + 1]);
        q = { bone: bi, x: lx, y: ly, w: 0 };
        inf.push(q);
      }
      // Locked bones keep their weight; the painted bone and the unlocked others share what is left.
      const others = inf.filter((p) => p !== q && !locked.has(p.bone));
      const room = Math.max(0, 1 - inf.filter((p) => p !== q && locked.has(p.bone)).reduce((s, p) => s + p.w, 0));
      const nw = Math.max(0, Math.min(room, q.w + amt));
      const rest = others.reduce((s, p) => s + p.w, 0);
      if (others.length === 0 && nw < room) continue; // nothing to give the remainder to
      q.w = nw;
      for (const p of others) p.w = rest > 1e-6 ? (p.w / rest) * (room - nw) : (room - nw) / others.length;
      ws[i] = inf.filter((p) => p.w > 0.001);
      const s = ws[i].reduce((t, p) => t + p.w, 0) || 1;
      for (const p of ws[i]) p.w /= s;
      changed = true;
    }
    if (changed) { m.vertices = writeWeights(ws); ed.rebuild(); ed.emit('pose'); }
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    const clear = this.clearOnClick; this.clearOnClick = false;
    const pp = this.pendingPick; this.pendingPick = null;
    const clicked = !!pp && !!d && Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) < 4 && !['pan', 'pv-move', 'bonebox', 'box', 'create'].includes(d.kind);
    // Only a plain click marks the place; after a drag, the next click there starts from the top again.
    this.lastPick = clicked && d ? { sx: d.sx, sy: d.sy } : null;
    if (clicked && pp.list.length > 1 && !pp.same) this.hint = `여기 ${pp.list.length}개가 겹쳐 있어요. 같은 자리를 다시 누르면 그 아래 것을 골라요.`;
    else if (clicked && pp.list.length <= 1 && this.hint.startsWith('여기 ')) this.hint = '';
    if (clicked && pp.same && pp.list.length > 1) {
      const keys = pp.list.map((o) => o.key), i = nextPick(keys, pp.before, true);
      if (pp.before !== null && keys.includes(pp.before)) {
        this.ed.cancel();
        this.ed.select(pp.list[i].sel);
        this.hint = `여기 겹친 ${pp.list.length}개 가운데 ${i + 1}번째: ${selLabel(pp.list[i].sel)}. 같은 자리를 다시 누르면 그 아래 것을 골라요.`;
        return;
      }
    }
    if (!d || d.kind === 'click') return;
    const ed = this.ed;
    const [wx, wy] = this.toWorld(e.offsetX, e.offsetY);
    if (d.kind === 'pan') return;
    if (d.kind === 'pv-move') { ed.previewDrag = false; return; }
    if (clear && Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) < 4) { ed.cancel(); ed.select(null); return; }
    if (d.kind === 'bonebox') {
      if (Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) < 4) { if (!d.data.add) ed.select(null); return; }
      const [x0, y0, x1, y1] = [Math.min(d.sx, e.offsetX), Math.min(d.sy, e.offsetY), Math.max(d.sx, e.offsetX), Math.max(d.sy, e.offsetY)];
      const inBox = ed.sk.bones.filter((bn) => { const [x, y] = this.toScreen(bn.worldX, bn.worldY); return bn.parent && x >= x0 && x <= x1 && y >= y0 && y <= y1; }).map((bn) => bn.data.name);
      const names = d.data.add ? [...ed.multi, ...inBox.filter((n) => !ed.multi.includes(n))] : inBox;
      if (!names.length) { if (!d.data.add) ed.select(null); return; }
      ed.multi = names;
      ed.sel = { kind: 'bone', name: d.data.add && ed.sel?.kind === 'bone' && names.includes(ed.sel.name) ? ed.sel.name : names[0] };
      this.hint = `뼈 ${names.length}개를 골랐어요. 끌면 함께 돌고 움직여요.`;
      ed.emit('select');
      return;
    }
    if (d.kind === 'box') {
      const g: Geo = d.data.g;
      const [x0, y0, x1, y1] = [Math.min(d.sx, e.offsetX), Math.min(d.sy, e.offsetY), Math.max(d.sx, e.offsetX), Math.max(d.sy, e.offsetY)];
      for (let i = 0; i < g.verts.length / 2; i++) { const [x, y] = this.toScreen(g.verts[i * 2], g.verts[i * 2 + 1]); if (x >= x0 && x <= x1 && y >= y0 && y <= y1) this.selVerts.add(i); }
      ed.emit('pose');
      return;
    }
    if (d.kind === 'create') {
      const parent = ed.sk.boneByName.get(d.data.parent)!;
      const len = Math.hypot(wx - d.wx, wy - d.wy);
      // A click without dragging starts a bone; the next click sets its tip (Spine's click, click).
      if (!d.data.second && Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) < 4) { this.pendingBone = { parent: d.data.parent, wx: d.wx, wy: d.wy, adopt: d.data.adopt }; this.hint = '뼈 끝을 클릭하세요 (Esc로 취소).'; return; }
      this.pendingBone = null;
      ed.edit('뼈 만들기', () => {
        const name = uniqueName('bone', (n) => ed.doc.bones.some((b) => b.name === n));
        const [lx, ly] = parent.worldToLocal(d.wx, d.wy);
        const worldAng = len > 2 ? Math.atan2(wy - d.wy, wx - d.wx) / RAD : parent.worldRotationX;
        const rot = worldAng - parent.worldRotationX;
        const scale = parent.worldScaleX || 1;
        const idx = ed.doc.bones.findIndex((b) => b.name === parent.data.name);
        // Insert after the parent's subtree so parents stay before children.
        let at = idx + 1;
        const desc = new Set([parent.data.name]);
        while (at < ed.doc.bones.length && desc.has(ed.doc.bones[at].parent ?? '')) { desc.add(ed.doc.bones[at].name); at++; }
        const bd: any = { name, parent: parent.data.name, x: round(lx), y: round(ly), rotation: round(((rot + 540) % 360) - 180) };
        if (len > 2) bd.length = round(len / scale);
        for (const k of ['x', 'y', 'rotation']) if (!bd[k]) delete bd[k];
        ed.doc.bones.splice(at, 0, bd);
        if (d.data.adopt) { ed.rebuild(); moveSlotToBone(ed, d.data.adopt, name); }
        ed.sel = { kind: 'bone', name }; ed.multi = [name];
      });
      return;
    }
    const labels: Record<string, string> = { rotate: '회전', translate: '이동', scale: '크기', shear: '기울기', length: '뼈 길이', pose: '포즈', verts: '정점 이동', paint: '가중치 칠하기', sculpt: '메시 붓' };
    ed.commit(labels[d.kind] ?? labels[d.kind.slice(4)] ?? '편집');
  }
}

const sub = (a: [number, number], b: [number, number]): [number, number] => [a[0] - b[0], a[1] - b[1]];
export const isTyping = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a as HTMLElement).isContentEditable); };

function heat(w: number) {
  const r = Math.round(255 * Math.min(1, w * 2)), b = Math.round(255 * Math.min(1, (1 - w) * 2));
  return `rgba(${r},${Math.round(80 * (1 - Math.abs(w - 0.5) * 2))},${b},0.45)`;
}

export { imagePath, isMesh };

function parseColorSafe(hex: string | undefined, def: number[]): number[] {
  if (!hex || hex.length < 6) return def;
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}


/** One key for a selection, to tell picks apart. */
export function selKey(s: NonNullable<Sel>): string {
  return s.kind === 'attachment' ? `att:${s.slot}/${s.name}` : `${s.kind}:${(s as any).name ?? ''}`;
}

/** How a pick reads in the hint. */
const HOVER_TOOLS = new Set(['rotate', 'translate', 'scale', 'shear', 'length', 'pose']);

function selLabel(s: NonNullable<Sel>): string {
  return s.kind === 'bone' ? `뼈 ${s.name}` : s.kind === 'attachment' ? `그림 ${s.name} (슬롯 ${s.slot})` : String((s as any).name ?? s.kind);
}
