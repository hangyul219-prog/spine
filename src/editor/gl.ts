// WebGL drawing of attachments: batched, premultiplied alpha, Spine's four blend modes.

import { shapeWorld, type Skeleton } from '../pose/skeleton';
import { slotGeometry } from './geometry';
import type { ImageEntry } from './state';

export interface View { x: number; y: number; zoom: number; w: number; h: number }

// Two-colour tint, the same formula as the runtimes' tint-black shader: with a black dark colour it is plain tinting.
const VS = `attribute vec2 aPos; attribute vec2 aUv; attribute vec4 aColor; attribute vec4 aDark;
uniform vec4 uView; varying vec2 vUv; varying vec4 vColor; varying vec4 vDark;
void main(){ gl_Position = vec4((aPos.x - uView.x) * uView.z, (aPos.y - uView.y) * uView.w, 0.0, 1.0); vUv = aUv; vColor = aColor; vDark = aDark; }`;
const FS = `precision mediump float; uniform sampler2D uTex; varying vec2 vUv; varying vec4 vColor; varying vec4 vDark;
void main(){ vec4 t = texture2D(uTex, vUv);
  gl_FragColor.a = t.a * vColor.a;
  gl_FragColor.rgb = ((t.a - 1.0) * vDark.a + 1.0 - t.rgb) * vDark.rgb + t.rgb * vColor.rgb; }`;
const STRIDE = 12;

const MAX_VERTS = 65000;

export class GLRenderer {
  gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private vbo: WebGLBuffer;
  private ibo: WebGLBuffer;
  private verts = new Float32Array(MAX_VERTS * STRIDE);
  private idx = new Uint16Array(MAX_VERTS * 3);
  private nv = 0; private ni = 0;
  private tex: WebGLTexture | null = null;
  private blend = '';
  private textures = new Map<ImageEntry, { tex: WebGLTexture; version: number }>();
  private white: WebGLTexture;
  private uView: WebGLUniformLocation;

  constructor(public canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true, stencil: true });
    if (!gl) throw new Error('이 브라우저는 WebGL을 못 써요.');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    this.prog = p;
    gl.useProgram(p);
    this.uView = gl.getUniformLocation(p, 'uView')!;
    this.vbo = gl.createBuffer()!; this.ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.idx.byteLength, gl.DYNAMIC_DRAW);
    const attr = (name: string, size: number, off: number) => {
      const loc = gl.getAttribLocation(p, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4);
    };
    attr('aPos', 2, 0); attr('aUv', 2, 2); attr('aColor', 4, 4); attr('aDark', 4, 8);
    gl.enable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.white = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  }

  private texture(img: ImageEntry | undefined): WebGLTexture {
    if (!img) return this.white;
    const gl = this.gl;
    let t = this.textures.get(img);
    if (!t || t.version !== img.version) {
      // Uploading binds the new texture, so draw what is batched with the old one first.
      this.flush();
      const tex = t?.tex ?? gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t = { tex, version: img.version };
      this.textures.set(img, t);
      this.tex = tex;
    }
    return t.tex;
  }

  /** Frees textures for images that are gone. */
  prune(live: Iterable<ImageEntry>) {
    const keep = new Set(live);
    for (const [img, t] of this.textures) if (!keep.has(img)) { this.gl.deleteTexture(t.tex); this.textures.delete(img); }
  }

  begin(view: View, pixelRatio?: number) {
    const gl = this.gl, dpr = pixelRatio ?? (window.devicePixelRatio || 1);
    const w = Math.round(view.w * dpr), h = Math.round(view.h * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.STENCIL_TEST);
    gl.useProgram(this.prog);
    gl.uniform4f(this.uView, view.x, view.y, (2 * view.zoom) / view.w, (2 * view.zoom) / view.h);
    this.tex = null; this.blend = '';
  }

  private flush() {
    if (!this.ni) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.verts.subarray(0, this.nv * STRIDE));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.idx.subarray(0, this.ni));
    gl.drawElements(gl.TRIANGLES, this.ni, gl.UNSIGNED_SHORT, 0);
    this.nv = 0; this.ni = 0;
  }

  private setState(tex: WebGLTexture, blend: string) {
    if (tex === this.tex && blend === this.blend) return;
    this.flush();
    const gl = this.gl;
    if (tex !== this.tex) { gl.bindTexture(gl.TEXTURE_2D, tex); this.tex = tex; }
    if (blend !== this.blend) {
      if (blend === 'additive') gl.blendFunc(gl.ONE, gl.ONE);
      else if (blend === 'multiply') gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
      else if (blend === 'screen') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.blend = blend;
    }
  }

  draw(verts: ArrayLike<number>, uvs: ArrayLike<number>, tris: ArrayLike<number>, color: number[], img: ImageEntry | undefined, blend: string, dark?: number[]) {
    const n = verts.length / 2;
    if (n > MAX_VERTS) return;
    this.setState(this.texture(img), blend);
    if (this.nv + n > MAX_VERTS || this.ni + tris.length > this.idx.length) this.flush();
    const a = color[3], r = color[0] * a, g = color[1] * a, b = color[2] * a;
    // Additive in premultiplied form keeps alpha out of the destination.
    const outA = blend === 'additive' ? 0 : a;
    // Dark colour in premultiplied form: scaled by the light alpha, with alpha 1 to switch the formula on.
    const dr = dark ? dark[0] * a : 0, dg = dark ? dark[1] * a : 0, db = dark ? dark[2] * a : 0, da = dark ? 1 : 0;
    let o = this.nv * STRIDE;
    for (let i = 0; i < n; i++) {
      this.verts[o++] = verts[i * 2]; this.verts[o++] = verts[i * 2 + 1];
      this.verts[o++] = uvs[i * 2]; this.verts[o++] = uvs[i * 2 + 1];
      this.verts[o++] = r; this.verts[o++] = g; this.verts[o++] = b; this.verts[o++] = outA;
      this.verts[o++] = dr; this.verts[o++] = dg; this.verts[o++] = db; this.verts[o++] = da;
    }
    for (let i = 0; i < tris.length; i++) this.idx[this.ni++] = tris[i] + this.nv;
    this.nv += n;
  }

  /** Starts masking to a polygon: the stencil's INVERT trick fills any simple polygon, convex or not. */
  private clipStart(poly: ArrayLike<number>) {
    const gl = this.gl, n = poly.length / 2;
    this.flush();
    gl.enable(gl.STENCIL_TEST);
    gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, 1);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
    const tris: number[] = [];
    for (let i = 1; i < n - 1; i++) tris.push(0, i, i + 1);
    this.draw(poly, new Float32Array(n * 2), tris, [1, 1, 1, 1], undefined, 'normal');
    this.flush();
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.EQUAL, 1, 1);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  }

  private clipEnd() { this.flush(); this.gl.disable(this.gl.STENCIL_TEST); }

  drawSkeleton(sk: Skeleton, images: Map<string, ImageEntry>, tint = [1, 1, 1, 1], hidden?: Set<string>) {
    // Clipping works like the runtimes: one clip at a time, from its slot through its end slot (inclusive).
    let clipEnd: string | null | undefined;
    for (const slot of sk.drawOrder) {
      const a = sk.attachment(slot) as any;
      if (a?.type === 'clipping' && slot.attachmentName) {
        if (clipEnd === undefined) {
          const poly = shapeWorld(sk, slot, a);
          if (poly.length >= 6) { this.clipStart(poly); clipEnd = a.end ?? null; }
        }
        // The runtimes skip the end check on the clipping slot itself, so a clip whose end is its own slot runs to the last slot.
        continue;
      }
      const g = hidden?.has(slot.data.name) ? null : slotGeometry(sk, slot);
      if (g) {
        const img = images.get(g.image);
        const color = img ? g.color.map((c, i) => c * tint[i]) : [0.55, 0.6, 0.7, 0.35 * g.color[3] * tint[3]];
        this.draw(g.verts, g.uvs, g.tris, color, img, g.blend, img ? g.dark : undefined);
      }
      if (clipEnd !== undefined && clipEnd === slot.data.name) { this.clipEnd(); clipEnd = undefined; }
    }
    if (clipEnd !== undefined) this.clipEnd();
  }

  end() { this.flush(); }

  /** Every drawn vertex in world space, for fitting a view around the pictures. */
  *points(sk: Skeleton): Generator<[number, number]> {
    for (const slot of sk.drawOrder) {
      const g = slotGeometry(sk, slot);
      if (!g) continue;
      for (let i = 0; i < g.verts.length; i += 2) yield [g.verts[i], g.verts[i + 1]];
    }
  }
}
