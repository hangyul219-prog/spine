// A tail, rope, tentacle or hair strand set up the way Spine riggers do it: a path runs through a chain of
// bones, a path constraint lays the bones along it, and each knot of the path is held by its own control bone.
// Moving a few control bones then bends the whole chain smoothly, which is far easier than rotating every
// link. The path passes exactly through the chain as it stands, so nothing moves until a control bone does.

import { defaultSkin, type SpineDoc } from './doc';
import { slotTaken, uniqueBone } from './ops';
import { pathLengths } from './shapes';
import { uniqueName } from './doc';
import { Skeleton } from '../pose/skeleton';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface ChainPathResult { slot: string; constraint: string; controls: string[] }

/** Makes the control bones, the path and the path constraint for `chain` (bones from root end to tip). */
export function addChainPath(doc: SpineDoc, chain: string[], opts: { controls?: number } = {}): ChainPathResult | { error: string } {
  if (chain.length < 2) return { error: '뼈를 두 개 이상 고르세요.' };
  const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
  const bones = chain.map((n) => sk.boneByName.get(n));
  if (bones.some((b) => !b)) return { error: '없는 뼈가 있어요.' };
  // Root end first: order by depth, and each link must hang from the one before it.
  const depth = (b: any) => { let d = 0; for (let p = b.parent; p; p = p.parent) d++; return d; };
  bones.sort((a, b) => depth(a) - depth(b));
  for (let i = 1; i < bones.length; i++) if (bones[i]!.parent !== bones[i - 1]) return { error: '고른 뼈가 한 줄로 이어진 사슬이 아니에요. 꼬리처럼 부모에서 자식으로 이어진 뼈들을 고르세요.' };
  const host = bones[0]!.parent;
  if (!host) return { error: '사슬의 첫 뼈에 부모가 있어야 해요 (경로는 부모 뼈에 붙어요).' };

  // Points along the chain: each link's start, and the tip of the last one.
  const pts: [number, number][] = bones.map((b) => [b!.worldX, b!.worldY]);
  const last = bones[bones.length - 1]!;
  const tipLen = last.data.length || Math.hypot(pts[pts.length - 1][0] - pts[pts.length - 2][0], pts[pts.length - 1][1] - pts[pts.length - 2][1]);
  pts.push(last.localToWorld(tipLen, 0));
  // Knots: as many as asked (default: about one per two links, at least 2), sampled along the chain.
  const want = Math.max(2, Math.min(pts.length, opts.controls ?? Math.ceil(pts.length / 2) + 1));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  if (total < 1e-3) return { error: '뼈 길이가 0이라 경로를 만들 수 없어요.' };
  const at = (d: number): [number, number] => {
    let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  };
  const knots = Array.from({ length: want }, (_, k) => at(total * k / (want - 1)));
  // Smooth handles: along the line through the neighbours, a third of the way to each.
  const handles = knots.map((p, k) => {
    const a = knots[Math.max(0, k - 1)], b = knots[Math.min(knots.length - 1, k + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const inLen = k ? Math.hypot(p[0] - knots[k - 1][0], p[1] - knots[k - 1][1]) / 3 : 0;
    const outLen = k < knots.length - 1 ? Math.hypot(knots[k + 1][0] - p[0], knots[k + 1][1] - p[1]) / 3 : 0;
    return { inH: [p[0] - tx * (inLen || outLen), p[1] - ty * (inLen || outLen)], outH: [p[0] + tx * (outLen || inLen), p[1] + ty * (outLen || inLen)] };
  });

  const base = chain[0].replace(/\d+$/, '').replace(/[-_ ]+$/, '') || chain[0];
  const hostData = host.data;
  // Control bones sit on the knots, children of the chain's parent, unrotated relative to it.
  const controls: string[] = [];
  const firstNew = doc.bones.length;
  for (let k = 0; k < knots.length; k++) {
    const name = uniqueBone(doc, `${base}-ctrl${k + 1}`);
    const [lx, ly] = host.worldToLocal(knots[k][0], knots[k][1]);
    doc.bones.push({ name, parent: hostData.name, x: r3(lx), y: r3(ly), color: 'ff3f00ff' } as any);
    controls.push(name);
  }
  // Each knot's three points [in, point, out] hang fully on its control bone, in that bone's space,
  // which has the host's rotation and scale.
  const det = host.a * host.d - host.b * host.c || 1;
  const toLocal = (wx: number, wy: number, k: number) => {
    const dx = wx - knots[k][0], dy = wy - knots[k][1];
    return [(host.d * dx - host.b * dy) / det, (-host.c * dx + host.a * dy) / det];
  };
  const verts: number[] = [], world: number[] = [];
  knots.forEach((p, k) => {
    const h = handles[k];
    for (const w of [h.inH, p, h.outH]) {
      const [x, y] = toLocal(w[0], w[1], k);
      verts.push(1, firstNew + k, r3(x), r3(y), 1);
      world.push(w[0], w[1]);
    }
  });
  const slot = uniqueName(`${base}-path`, (n) => slotTaken(doc, n));
  const hostSlotAt = Math.max(-1, ...(doc.slots ?? []).map((s, i) => s.bone === hostData.name ? i : -1));
  (doc.slots ??= []).splice(hostSlotAt + 1 || doc.slots.length, 0, { name: slot, bone: hostData.name, attachment: slot } as any);
  ((defaultSkin(doc).attachments ??= {})[slot] ??= {})[slot] = {
    type: 'path', vertexCount: knots.length * 3, vertices: verts, closed: false, constantSpeed: true,
    lengths: pathLengths(world, false).map(r3), color: 'ff7f00ff',
  } as any;
  // The constraint keeps each link's length and turns it along the curve.
  const cname = uniqueName(`${base}-경로`, (n) => [...(doc.ik ?? []), ...(doc.transform ?? []), ...(doc.path ?? []), ...(doc.physics ?? []), ...(doc.slider ?? [])].some((c: any) => c.name === n));
  const order = (doc.ik?.length ?? 0) + (doc.transform?.length ?? 0) + (doc.path?.length ?? 0) + (doc.physics?.length ?? 0) + (doc.slider?.length ?? 0);
  (doc.path ??= []).push({ name: cname, order, bones: bones.map((b) => b!.data.name), target: slot, positionMode: 'fixed', spacingMode: 'proportional', rotateMode: 'chain', position: 0, spacing: 1, mixRotate: 1, mixX: 1, mixY: 1 } as any);
  return { slot, constraint: cname, controls };
}
