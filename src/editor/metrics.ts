// What a skeleton costs a game to draw, like Spine's Metrics view: counts for the whole character, for the pose on
// screen and the most any frame of an animation asks for, plus the changes that make it lighter.
//
// Draw calls are counted the way the runtimes batch: a new batch whenever the texture page or the blend mode changes.
// Clipping is done on the CPU by the runtimes (no new batch), and costs per triangle that passes through a clip.

import type { AnimationData, SpineDoc } from '../model/doc';
import { isMesh, isRegion } from '../model/doc';
import { animationDuration, applyAnimation, Skeleton, shapeWorld } from '../pose/skeleton';
import { slotGeometry } from './geometry';
import { pack } from '../io/atlas';
import { usedImages } from '../io/dd';
import type { Editor } from './state';
import { button, dialog, fmt, h } from './ui';

export interface SetupMetrics {
  bones: number; slots: number; skins: number; animations: number; events: number;
  constraints: { ik: number; transform: number; path: number; physics: number; slider: number };
  attachments: { region: number; mesh: number; linkedmesh: number; clipping: number; boundingbox: number; path: number; point: number };
  meshVertices: number; weightedMeshes: number;
  /** The most bones any one mesh vertex is bound to, with the mesh it is in. */
  maxInfluences: number; maxInfluencesAt: string;
  /** Meshes, biggest first: [slot/attachment, vertices]. */
  bigMeshes: [string, number][];
}

export interface PoseMetrics {
  activeBones: number;
  /** Attachments with a picture that are drawn this frame. */
  drawn: number;
  vertices: number; triangles: number;
  /** Bone-times-vertex products the runtime works out: 4 per region, one per unweighted mesh vertex, one per weight. */
  vertexTransforms: number;
  /** Meshes whose shape comes from deform keys this frame. */
  deformed: number;
  drawCalls: number; blendChanges: number;
  clips: number; clipVertices: number; clippedTriangles: number;
}

export function setupMetrics(doc: SpineDoc): SetupMetrics {
  const at = { region: 0, mesh: 0, linkedmesh: 0, clipping: 0, boundingbox: 0, path: 0, point: 0 };
  let meshVertices = 0, weightedMeshes = 0, maxInfluences = 0, maxInfluencesAt = '';
  const big: [string, number][] = [];
  for (const skin of doc.skins ?? []) for (const [slot, atts] of Object.entries(skin.attachments ?? {})) for (const [name, a] of Object.entries(atts)) {
    const type = ((a as any).type ?? 'region') as keyof typeof at;
    if (type in at) at[type]++;
    if (type !== 'mesh') continue;
    const m = a as any, n = (m.uvs?.length ?? 0) / 2;
    meshVertices += n;
    big.push([`${slot}/${name}`, n]);
    if (m.vertices?.length !== n * 2) {
      weightedMeshes++;
      for (let i = 0; i < m.vertices.length;) { const k = m.vertices[i]; if (k > maxInfluences) { maxInfluences = k; maxInfluencesAt = `${slot}/${name}`; } i += 1 + k * 4; }
    }
  }
  big.sort((a, b) => b[1] - a[1]);
  return {
    bones: doc.bones?.length ?? 0, slots: doc.slots?.length ?? 0, skins: doc.skins?.length ?? 0,
    animations: Object.keys(doc.animations ?? {}).length, events: Object.keys(doc.events ?? {}).length,
    constraints: { ik: doc.ik?.length ?? 0, transform: doc.transform?.length ?? 0, path: doc.path?.length ?? 0, physics: (doc as any).physics?.length ?? 0, slider: (doc as any).slider?.length ?? 0 },
    attachments: at, meshVertices, weightedMeshes, maxInfluences, maxInfluencesAt, bigMeshes: big.slice(0, 5),
  };
}

/** Counts for the skeleton as it is posed now. `pageOf` says which texture page an image is on (all on one page when left out). */
export function poseMetrics(sk: Skeleton, pageOf: (image: string) => number = () => 0): PoseMetrics {
  const out: PoseMetrics = { activeBones: sk.bones.filter((b) => b.isActive()).length, drawn: 0, vertices: 0, triangles: 0, vertexTransforms: 0, deformed: 0,
    drawCalls: 0, blendChanges: 0, clips: 0, clipVertices: 0, clippedTriangles: 0 };
  let page = -1, blend = '', clipEnd: string | null | undefined;
  for (const slot of sk.drawOrder) {
    const a = sk.attachment(slot) as any;
    if (a?.type === 'clipping' && slot.attachmentName) {
      if (clipEnd === undefined) {
        const poly = shapeWorld(sk, slot, a);
        if (poly.length >= 6) { out.clips++; out.clipVertices += poly.length / 2; clipEnd = a.end ?? null; }
      }
      continue;
    }
    // Like the runtimes' renderers, a slot at alpha 0 or on a bone outside the skin is skipped, but still ends a clip.
    const g = slot.color[3] === 0 || !slot.bone.isActive() ? null : slotGeometry(sk, slot);
    if (g) {
      out.drawn++;
      out.vertices += g.verts.length / 2;
      out.triangles += g.tris.length / 3;
      if (clipEnd !== undefined) out.clippedTriangles += g.tris.length / 3;
      if (isRegion(a)) out.vertexTransforms += 4;
      else if (isMesh(a)) {
        const n = a.uvs.length / 2;
        if (a.vertices.length === n * 2) out.vertexTransforms += n;
        else for (let i = 0; i < a.vertices.length;) { const k = a.vertices[i]; out.vertexTransforms += k; i += 1 + k * 4; }
        if (slot.deform?.length) out.deformed++;
      }
      const p = pageOf(g.image);
      if (p !== page || g.blend !== blend) {
        if (out.drawCalls && g.blend !== blend) out.blendChanges++;
        out.drawCalls++; page = p; blend = g.blend;
      }
    }
    if (clipEnd !== undefined && clipEnd === slot.data.name) clipEnd = undefined;
  }
  return out;
}

function posed(doc: SpineDoc, skin: string | null, anim: AnimationData | null, t: number) {
  const sk = new Skeleton(doc);
  sk.skin = skin;
  sk.setToSetup();
  if (anim) applyAnimation(sk, anim, t);
  sk.updateWorld();
  return sk;
}

export interface AnimationMetrics {
  duration: number; timelines: number; keys: number;
  /** The largest value of each count over the animation, and the time it happens. */
  max: { [K in keyof PoseMetrics]: [number, number] };
}

/** Timelines and keys of an animation, and the heaviest frame of it sampled at `fps`. */
export function animationMetrics(doc: SpineDoc, skin: string | null, name: string, fps = 30, pageOf?: (image: string) => number): AnimationMetrics {
  const anim = doc.animations?.[name] as AnimationData;
  let timelines = 0, keys = 0;
  const walk = (o: unknown, depth: number) => {
    if (Array.isArray(o)) { if (depth > 0) { timelines++; keys += o.length; } return; }
    if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v, depth + 1);
  };
  for (const [g, v] of Object.entries(anim ?? {})) {
    if (g === 'drawOrder' || g === 'draworder' || g === 'events') { if (Array.isArray(v) && v.length) { timelines++; keys += v.length; } continue; }
    walk(v, 0);
  }
  const duration = animationDuration(anim);
  const frames = Math.max(1, Math.ceil(duration * fps));
  const max = {} as AnimationMetrics['max'];
  for (let f = 0; f <= frames; f++) {
    const t = Math.min(duration, f / fps), m = poseMetrics(posed(doc, skin, anim, t), pageOf);
    for (const [k, v] of Object.entries(m)) {
      const cur = (max as any)[k];
      if (!cur || (v as number) > cur[0]) (max as any)[k] = [v, t];
    }
  }
  return { duration, timelines, keys, max };
}

/** Changes that make the character lighter, in plain words, the biggest saving first. */
export function advice(setup: SetupMetrics, pose: PoseMetrics, anims: Record<string, AnimationMetrics> = {}): string[] {
  const out: string[] = [];
  const worst = <K extends keyof AnimationMetrics['max']>(k: K): [string, number, number] | null => {
    let best: [string, number, number] | null = null;
    for (const [n, a] of Object.entries(anims)) if (!best || a.max[k][0] > best[1]) best = [n, a.max[k][0], a.max[k][1]];
    return best;
  };
  const clipped = worst('clippedTriangles') ?? (pose.clippedTriangles ? ['지금 자세', pose.clippedTriangles, 0] : null);
  if (clipped && clipped[1] > 30)
    out.push(`클리핑을 지나가는 삼각형이 ${clipped[1]}개예요(${clipped[0]}). 런타임은 이 삼각형을 하나하나 잘라서 그려서 무거워요. 클리핑이 꼭 필요한 슬롯까지만 끝나게(끝 슬롯) 좁혀 보세요.`);
  const clipV = worst('clipVertices') ?? (pose.clipVertices ? ['지금 자세', pose.clipVertices, 0] : null);
  if (clipV && clipV[1] > 8) out.push(`클리핑 외곽 점이 ${clipV[1]}개예요. 점이 적고 볼록할수록 가벼워요(스파인 권장은 몇 개 안쪽).`);
  const calls = worst('drawCalls') ?? ['지금 자세', pose.drawCalls, 0];
  const changes = worst('blendChanges') ?? ['지금 자세', pose.blendChanges, 0];
  if (changes[1] >= 3) out.push(`섞기 방식(더하기·곱하기 등)이 바뀌는 자리마다 한 번씩 더 그려서, 그리기가 최대 ${calls[1]}번이에요(${calls[0]}). 더하기 슬롯을 그리는 순서에서 한데 모으면 줄어요.`);
  if (setup.maxInfluences > 4) out.push(`정점 하나에 뼈가 ${setup.maxInfluences}개 묶인 곳이 있어요(${setup.maxInfluencesAt}). 4개를 넘으면 계산만 늘고 차이는 거의 안 보여요. 가중치 칸의 '가지치기'로 줄여 보세요.`);
  for (const [name, n] of setup.bigMeshes) if (n > 250) out.push(`메시 ${name}의 점이 ${n}개예요. 접히는 관절과 외곽만 남기면 보기에는 같고 더 가벼워요.`);
  return out;
}

// ---- The window (View > 성능 보기) ----


/** Which page each image would land on in a 2048 atlas, as the export packs it, and how many pages that makes. */
export function atlasPages(ed: Editor, max = 2048): { pageOf: (image: string) => number; pages: number } {
  const items = usedImages(ed.doc).filter((n) => ed.images.has(n)).map((n) => ({ name: n, w: ed.images.get(n)!.w, h: ed.images.get(n)!.h }));
  try {
    const res = pack(items, { max, padding: 2, rotate: true });
    const at = new Map(res.rects.map((r) => [r.name, r.page]));
    return { pageOf: (n) => at.get(n) ?? 0, pages: res.pages.length };
  } catch { return { pageOf: () => 0, pages: 1 }; }
}

export async function metricsDialog(ed: Editor) {
  const body = h('div', { class: 'form metrics' });
  const { pageOf, pages } = atlasPages(ed);
  const row = (label: string, ...cells: (string | number)[]) => h('tr', {}, h('td', {}, label), ...cells.map((c) => h('td', { class: 'num' }, String(c))));
  const table = (head: string[], rows: HTMLElement[]) => h('table', { class: 'mtable' }, h('tr', {}, ...head.map((t) => h('th', {}, t))), ...rows);
  const render = (all: boolean) => {
    body.replaceChildren();
    const s = setupMetrics(ed.doc);
    const sk = posed(ed.doc, ed.skin, ed.current ?? null, ed.time);
    const p = poseMetrics(sk, pageOf);
    const names = all ? Object.keys(ed.doc.animations ?? {}) : ed.anim ? [ed.anim] : [];
    const anims: Record<string, AnimationMetrics> = {};
    for (const n of names) anims[n] = animationMetrics(ed.doc, ed.skin, n, 30, pageOf);
    const c = s.constraints, a = s.attachments;
    body.append(
      h('div', { class: 'sect-title' }, '캐릭터 전체'),
      table(['', ''], [
        row('뼈 · 슬롯 · 스킨', `${s.bones} · ${s.slots} · ${s.skins}`),
        row('제약 (IK · 변환 · 경로 · 물리 · 슬라이더)', `${c.ik} · ${c.transform} · ${c.path} · ${c.physics} · ${c.slider}`),
        row('그림 (영역 · 메시 · 연결 메시)', `${a.region} · ${a.mesh} · ${a.linkedmesh}`),
        row('클리핑 · 바운딩 박스 · 경로 · 점', `${a.clipping} · ${a.boundingbox} · ${a.path} · ${a.point}`),
        row('메시 점 (가중치 메시 수)', `${s.meshVertices} (${s.weightedMeshes})`),
        row('정점 하나에 묶인 뼈 최대', s.maxInfluences || '-'),
        row('아틀라스 (2048 기준)', `${pages}장`),
        row('동작 · 이벤트', `${s.animations} · ${s.events}`),
      ]),
      h('div', { class: 'sect-title' }, `지금 화면 (${ed.anim ?? '셋업'}${ed.anim ? ` ${fmt(ed.time)}초` : ''})`),
      table(['', ''], [
        row('쓰는 뼈', p.activeBones),
        row('그리는 그림 · 정점 · 삼각형', `${p.drawn} · ${p.vertices} · ${p.triangles}`),
        row('정점 계산 (뼈×정점)', p.vertexTransforms),
        row('변형 키로 모양이 바뀐 메시', p.deformed),
        row('그리기 횟수 (섞기 바뀜)', `${p.drawCalls} (${p.blendChanges})`),
        row('클리핑 · 외곽 점 · 잘리는 삼각형', `${p.clips} · ${p.clipVertices} · ${p.clippedTriangles}`),
      ]),
    );
    if (names.length) {
      const k = (m: AnimationMetrics, key: keyof AnimationMetrics['max']) => m.max[key][0];
      body.append(h('div', { class: 'sect-title' }, all ? '동작마다 가장 무거운 프레임' : `이 동작에서 가장 무거운 프레임`),
        table(['동작', '길이', '키', '삼각형', '정점 계산', '그리기', '잘리는 삼각형'], names.map((n) => {
          const m = anims[n];
          return row(n, `${fmt(m.duration)}초`, m.keys, k(m, 'triangles'), k(m, 'vertexTransforms'), k(m, 'drawCalls'), k(m, 'clippedTriangles'));
        })));
    }
    const tips = advice(s, p, anims);
    body.append(h('div', { class: 'sect-title' }, '더 가볍게 하려면'),
      tips.length ? h('ul', {}, ...tips.map((t) => h('li', {}, t))) : h('div', { class: 'info' }, '눈에 띄게 무거운 곳은 없어요.'),
      h('div', { class: 'info' }, '그리기 횟수는 런타임처럼 텍스처 장이나 섞기 방식이 바뀔 때마다 한 번으로 셌어요. 클리핑은 런타임이 삼각형마다 잘라 그려서, 잘리는 삼각형이 많을수록 무거워요.'),
      ...(all ? [] : [button('모든 동작 살펴보기', () => render(true), { title: '동작마다 30fps로 훑어 가장 무거운 프레임을 찾아요' })]));
  };
  render(false);
  await dialog('성능 보기 (스파인 메트릭)', body, [['닫기', () => {}]]);
}
