// The web player: a small page that plays a character exported from the studio, like the Spine Web Player.
// Everything it needs (skeleton, pictures, sounds) is inside the one HTML file, so it opens from a disk, a chat
// attachment or any web host. Drawing and motion are the studio's own, so it looks exactly like the editor's preview.

import type { SpineDoc } from '../model/doc';
import { folderGroups } from '../model/folders';
import { Skeleton, applyAnimation, animationDuration } from '../pose/skeleton';
import { AnimationState, AnimationStateData, type TrackEntry } from '../pose/state';
import { buildAnimations, type SpineEvent } from '../pose/animation';
import { GLRenderer, type View } from '../editor/gl';
import type { ImageEntry } from '../editor/state';
import { addSound, playEvent, setMuted } from '../editor/audio';

export interface PlayerData {
  title: string;
  doc: SpineDoc;
  /** Picture name → PNG data URL. */
  images: Record<string, string>;
  /** Sound name → base64 bytes. */
  sounds?: Record<string, string>;
  anim?: string | null;
  skin?: string | null;
  /** 'check' | 'dark' | 'light' | 'none' (see-through, for OBS or a web page behind it). */
  bg?: string;
  mix?: number;
}

const css = `
html,body{margin:0;height:100%;background:#1b1d22;color:#e8e8ea;font:13px system-ui,-apple-system,'Segoe UI','Malgun Gothic',sans-serif;overflow:hidden}
body.bg-none{background:transparent}
#stage{position:fixed;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
#stage:active{cursor:grabbing}
body.bg-check #stage{background:repeating-conic-gradient(#2a2d33 0 25%,#22252a 0 50%) 0 0/24px 24px}
body.bg-dark #stage{background:#1b1d22} body.bg-light #stage{background:#e9e9ec}
#bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center;
 background:rgba(20,22,26,.86);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:6px 8px;max-width:calc(100% - 24px);box-sizing:border-box;transition:opacity .3s}
body.idle #bar,body.idle #title{opacity:0}
#bar select,#bar button{background:#2b2e35;color:inherit;border:1px solid rgba(255,255,255,.12);border-radius:6px;padding:4px 8px;font:inherit}
#bar button.on{background:#3d6fd9;border-color:#3d6fd9}
#bar input[type=range]{width:110px}
#title{position:fixed;left:14px;top:10px;font-size:15px;font-weight:600;text-shadow:0 1px 3px #000;transition:opacity .3s}
#time{min-width:74px;text-align:right;font-variant-numeric:tabular-nums;opacity:.75}
`;

export function startPlayer(data: PlayerData, root: HTMLElement = document.body) {
  document.title = data.title;
  const style = document.createElement('style'); style.textContent = css; document.head.append(style);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: (Node | string)[]) => {
    const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e;
  };
  const canvas = el('canvas', { id: 'stage' });
  const title = el('div', { id: 'title' }, data.title);
  const bar = el('div', { id: 'bar' });
  root.append(canvas, title, bar);
  const r = new GLRenderer(canvas);

  // Pictures: decoded once into canvases, the way the editor keeps them.
  const images = new Map<string, ImageEntry>();
  const loads = Object.entries(data.images).map(([name, url]) => new Promise<void>((done) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      images.set(name, { name, canvas: c, w: c.width, h: c.height, version: 1 });
      done();
    };
    img.onerror = () => done();
    img.src = url;
  }));
  const hasSound = !!data.sounds && Object.keys(data.sounds).length > 0;
  for (const [n, b64] of Object.entries(data.sounds ?? {})) addSound(n, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  setMuted(true);

  const doc = data.doc;
  const sk = new Skeleton(doc);
  const skins = (doc.skins ?? []).map((s) => s.name);
  sk.skin = data.skin && skins.includes(data.skin) ? data.skin : skins.find((s) => s !== 'default') ?? null;
  const stateData = new AnimationStateData(buildAnimations(sk));
  stateData.defaultMix = data.mix ?? 0.2;
  const state = new AnimationState(stateData);
  state.listeners.push({ event: (_e: TrackEntry, ev: SpineEvent) => playEvent(doc.events?.[ev.name], { volume: (ev as any).volume, balance: (ev as any).balance }) });
  const anims = Object.keys(doc.animations ?? {});
  let anim = data.anim && anims.includes(data.anim) ? data.anim : anims[0] ?? '';
  let playing = true, speed = 1, loop = true;
  sk.setToSetup(); sk.resetPhysics();
  if (anim) state.setAnimation(0, anim, loop);

  // View: centred on the character, fitted over the animation's frames.
  let view: View = { x: 0, y: 0, zoom: 1, w: 1, h: 1 };
  const fit = () => {
    const probe = new Skeleton(doc); probe.skin = sk.skin;
    const a = anim ? doc.animations?.[anim] : undefined, d = Math.max(animationDuration(a), 0);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const steps = a && d > 0 ? 12 : 1;
    for (let i = 0; i < steps; i++) {
      probe.setToSetup();
      if (a) applyAnimation(probe, a, (d * i) / steps);
      probe.updateWorld();
      for (const [x, y] of r.points(probe)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (!(x0 <= x1)) { x0 = -100; x1 = 100; y0 = 0; y1 = 200; }
    const w = canvas.clientWidth, h = canvas.clientHeight - 70;
    view.zoom = Math.min(w / (x1 - x0), h / (y1 - y0)) * 0.85;
    view.x = (x0 + x1) / 2; view.y = (y0 + y1) / 2 - 35 / view.zoom;
  };

  // Controls.
  const select = (items: string[], value: string, on: (v: string) => void, title: string, folders = false) => {
    // Animation and skin names may hold Spine folders ("combat/attack"): those show grouped, by their own part.
    const opts = folders
      ? folderGroups(items).flatMap(({ folder, items: its }) => {
          const o = its.map(({ name, leaf }) => el('option', { value: name, selected: name === value }, folder ? leaf : name));
          return folder ? [el('optgroup', { label: folder }, ...o)] : o;
        })
      : items.map((n) => el('option', { value: n, selected: n === value }, n));
    const s = el('select', { title }, ...opts);
    s.addEventListener('change', () => on(s.value));
    return s;
  };
  const btn = (text: string, on: () => void, title = '') => { const b = el('button', { textContent: text, title }); b.addEventListener('click', on); return b; };
  const play = btn('일시정지', () => { playing = !playing; play.textContent = playing ? '일시정지' : '재생'; }, '스페이스');
  const time = el('span', { id: 'time' });
  if (anims.length) bar.append(select(anims, anim, (v) => { anim = v; state.setAnimation(0, v, loop); fit(); }, '애니메이션', true));
  if (skins.length > 1) bar.append(select(skins, sk.skin ?? 'default', (v) => { sk.skin = v; sk.setToSetup(); }, '스킨', true));
  const loopBtn = btn('반복', () => { loop = !loop; loopBtn.classList.toggle('on', loop); const e = state.getCurrent(0); if (e) e.loop = loop; }, '한 번만 재생하거나 반복');
  loopBtn.classList.add('on');
  const speedSel = select(['0.25', '0.5', '1', '1.5', '2'], '1', (v) => { speed = +v; }, '속도');
  speedSel.value = '1';
  bar.append(play, loopBtn, el('span', {}, '속도'), speedSel);
  const bgs: [string, string][] = [['check', '체크'], ['dark', '어둡게'], ['light', '밝게'], ['none', '투명']];
  const setBg = (b: string) => { for (const [k] of bgs) document.body.classList.toggle('bg-' + k, k === b); };
  bar.append(select(bgs.map(([k]) => k), data.bg ?? 'check', setBg, '배경'));
  (bar.lastChild as HTMLSelectElement).querySelectorAll('option').forEach((o, i) => { o.textContent = '배경: ' + bgs[i][1]; });
  setBg(data.bg ?? 'check');
  if (hasSound) {
    const s = btn('소리 켜기', () => { const on = s.textContent === '소리 켜기'; setMuted(!on); s.textContent = on ? '소리 끄기' : '소리 켜기'; s.classList.toggle('on', on); }, '이벤트 소리');
    bar.append(s);
  }
  bar.append(btn('맞추기', fit, '화면에 맞추기 (더블클릭)'), time);

  // Pan by dragging, zoom with the wheel or a pinch, double-click to fit again.
  const pointers = new Map<number, [number, number]>();
  let pinch = 0;
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); });
  canvas.addEventListener('pointerup', (e) => { pointers.delete(e.pointerId); pinch = 0; });
  canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = 0; });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pointers.size === 1) { view.x -= (e.clientX - p[0]) / view.zoom; view.y += (e.clientY - p[1]) / view.zoom; }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) view.zoom *= d / pinch;
      pinch = d;
    }
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = Math.exp(-e.deltaY * 0.0015), rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2, my = rect.height / 2 - (e.clientY - rect.top);
    view.x += mx / view.zoom - mx / (view.zoom * k); view.y += my / view.zoom - my / (view.zoom * k);
    view.zoom *= k;
  }, { passive: false });
  canvas.addEventListener('dblclick', fit);
  window.addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); play.click(); } });
  // The controls fade away while nobody touches the page.
  let idle = 0;
  const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = window.setTimeout(() => document.body.classList.add('idle'), 2500); };
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, wake, { passive: true });
  wake();

  let last = 0;
  const frame = (now: number) => {
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0; last = now;
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    view.w = w; view.h = h;
    const step = playing ? dt * speed : 0;
    state.update(step);
    state.apply(sk);
    sk.physicsDelta = step;
    sk.updateWorld();
    r.begin(view, dpr);
    r.drawSkeleton(sk, images);
    r.end();
    const e = state.getCurrent(0);
    if (e) { const d = e.animation.duration, t = d > 0 ? (loop ? e.trackTime % d : Math.min(e.trackTime, d)) : 0; time.textContent = `${t.toFixed(2)} / ${d.toFixed(2)}초`; }
    requestAnimationFrame(frame);
  };
  return Promise.all(loads).then(() => { fit(); requestAnimationFrame(frame); return { state, sk, images, view: () => view }; });
}

const src = document.getElementById('spine-studio-data');
if (src?.textContent) (window as any).player = startPlayer(JSON.parse(src.textContent));
