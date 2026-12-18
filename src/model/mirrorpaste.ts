// Paste keys onto the other side of the body: the front leg's keys onto the back leg, the left arm's onto
// the right. This is how a walk is usually built: pose the first contact, then paste it swapped at the
// half-way point.
//
// Two kinds of rig need different handling, and the setup pose tells them apart:
//  - side view (most game characters, Darkest Dungeon heroes): both legs point the same way, so the front
//    leg's rotation is simply the back leg's rotation. Bones without a partner (spine, head) keep their keys.
//  - front view: the left and right bones are mirror images, so a rotation turns the other way, and the
//    body's middle bones turn the other way too, so the whole pose becomes its mirror image.
import type { Key, SpineDoc } from './doc';
import { Skeleton } from '../pose/skeleton';

const PAIRS: [string, string][] = [
  ['front', 'back'], ['front', 'rear'], ['left', 'right'], ['l', 'r'], ['lf', 'rt'], ['왼', '오른'], ['앞', '뒤'], ['좌', '우'],
];

/** The other side's name for `name`, if a bone, slot or constraint of that name is in `have`. */
export function counterpart(name: string, have: Set<string>): string | null {
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
  for (const [a, b] of PAIRS) {
    for (const [from, to] of [[a, b], [b, a]]) {
      const tries: string[] = [];
      if (/[가-힣]/.test(from)) tries.push(name.split(from).join(to));
      else {
        // A whole word between non-letters (front-arm, arm_L, R hand), keeping its case.
        tries.push(name.replace(new RegExp(`(^|[^a-zA-Z])(${from})(?=$|[^a-zA-Z])`, 'gi'), (_m, pre: string, w: string) =>
          pre + (w === w.toUpperCase() ? to.toUpperCase() : w === cap(w.toLowerCase()) ? cap(to) : to)));
        // A word that starts a camelCase name (leftHand, FrontLeg).
        if (from.length > 1) tries.push(name.replace(new RegExp(`(^|[^a-zA-Z])(${from}|${cap(from)})(?=[A-Z])`, 'g'), (_m, pre: string, w: string) => pre + (w === from ? to : cap(to))));
        // A capitalised word inside camelCase (armLeft, handL).
        tries.push(name.replace(new RegExp(`([a-z])${cap(from)}(?=$|[^a-z])`, 'g'), (_m, pre: string) => pre + cap(to)));
        if (from.length === 1) tries.push(name.replace(new RegExp(`([a-z])${from.toUpperCase()}(?=$|[^a-zA-Z])`, 'g'), (_m, pre: string) => pre + to.toUpperCase()));
      }
      for (const out of tries) if (out !== name && have.has(out)) return out;
    }
  }
  return null;
}

/** Whether the rig is drawn from the front, with left and right bones as mirror images of each other. */
export function frontFacing(doc: SpineDoc): boolean {
  const names = new Set(doc.bones.map((b) => b.name));
  const sk = new Skeleton(doc);
  sk.setToSetup(); sk.updateWorld();
  const rot = new Map(sk.bones.map((b) => [b.data.name, Math.atan2(b.c, b.a) * 180 / Math.PI]));
  const wrap = (d: number) => ((d + 540) % 360) - 180;
  let same = 0, mirrored = 0;
  for (const b of doc.bones) {
    const o = counterpart(b.name, names);
    if (!o || o < b.name) continue;
    const r1 = rot.get(b.name)!, r2 = rot.get(o)!;
    const dSame = Math.abs(wrap(r1 - r2)), dMirror = Math.abs(wrap(r1 - (180 - r2)));
    if (dMirror + 5 < dSame) mirrored++; else same++;
  }
  return mirrored > same;
}

function negCurve(k: Key, c: number) {
  const cv = k.curve;
  if (!Array.isArray(cv) || cv.length < c * 4 + 4) return;
  cv[c * 4 + 1] = -cv[c * 4 + 1]; cv[c * 4 + 3] = -cv[c * 4 + 3];
}
const negField = (k: Key, f: string, c: number) => { if (typeof k[f] === 'number' && k[f] !== 0) k[f] = -(k[f] as number); negCurve(k, c); };

export interface ClipKey { path: string; dt: number; key: Key }

/** The clipboard's keys moved to the other side: each owner swapped for its partner, values mirrored on a front-view rig. */
export function mirrorClipboard(doc: SpineDoc, clip: ClipKey[]): { keys: ClipKey[]; front: boolean; swapped: number } {
  const front = frontFacing(doc);
  const bones = new Set(doc.bones.map((b) => b.name));
  const slots = new Set((doc.slots ?? []).map((s) => s.name));
  const cons = new Set([...(doc.ik ?? []), ...(doc.transform ?? []), ...(doc.path ?? []), ...(doc.physics ?? [])].map((c: any) => c.name as string));
  let swapped = 0;
  const keys = clip.map((c) => {
    const parts = c.path.split('|');
    const [group, owner] = parts;
    const have = group === 'bones' ? bones : group === 'slots' || group === 'deform' ? slots : cons;
    const other = owner ? counterpart(owner, have) : null;
    if (other) { parts[1] = other; swapped++; }
    const key = structuredClone(c.key);
    if (front && group === 'bones') {
      const ch = parts[2];
      if (ch === 'rotate') negField(key, key.value !== undefined ? 'value' : 'angle', 0);
      else if (ch === 'translate') negField(key, 'x', 0);
      else if (ch === 'translatex') negField(key, 'value', 0);
      else if (ch === 'shear') { negField(key, 'x', 0); negField(key, 'y', 1); }
      else if (ch === 'shearx' || ch === 'sheary') negField(key, 'value', 0);
    }
    if (front && group === 'ik' && typeof key.bendPositive === 'boolean') key.bendPositive = !key.bendPositive;
    return { path: parts.join('|'), dt: c.dt, key };
  });
  return { keys, front, swapped };
}
