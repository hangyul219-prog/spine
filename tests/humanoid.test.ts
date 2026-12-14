import { describe, expect, it } from 'vitest';
import { newDoc } from '../src/model/doc';
import { addHumanRig, findHuman, makeMotion } from '../src/model/humanoid';
import { applyAnimation, Skeleton } from '../src/pose/skeleton';
import { buildHeroine } from '../examples/heroine';

const ankleAt = (doc: ReturnType<typeof newDoc>, anim: string, t: number, bone: string) => {
  const sk = new Skeleton(doc); applyAnimation(sk, doc.animations![anim], t); sk.updateWorld();
  const b = sk.findBone(bone); return [b.worldX, b.worldY, b.worldRotationX];
};

describe('human rig and motions', () => {
  it('builds a rig and recognises its parts', () => {
    const doc = newDoc();
    addHumanRig(doc, { height: 360 });
    const R = findHuman(doc);
    expect([R.hip, R.spine, R.chest, R.neck, R.head]).toEqual(['hip', 'torso', 'chest', 'neck', 'head']);
    expect(R.legs.map((l) => [l.side, l.upper, l.lower, l.end, l.target, !!l.level])).toEqual([
      ['front', 'front-thigh', 'front-shin', 'front-foot', 'front-foot-target', true],
      ['back', 'back-thigh', 'back-shin', 'back-foot', 'back-foot-target', true]]);
    expect(R.arms.map((l) => [l.side, l.upper, l.lower, l.end])).toEqual([['front', 'front-upper-arm', 'front-forearm', 'front-hand'], ['back', 'back-upper-arm', 'back-forearm', 'back-hand']]);
    expect(R.facing).toBe(1);
    // Feet stand on the ground in the setup pose.
    const sk = new Skeleton(doc); sk.setToSetup(); sk.updateWorld();
    expect(Math.abs(sk.findBone('front-foot').worldY - 360 / 7.9 * 0.2)).toBeLessThan(0.5);
    // A second rig gets its own names.
    expect(addHumanRig(doc).prefix).toBe('human2-');
  });

  it('walks with IK: the planted foot stays on the ground and slides back steadily, then lifts and swings forward', () => {
    const doc = newDoc(); addHumanRig(doc);
    const { name, notes } = makeMotion(doc, 'walk');
    expect(notes).toEqual([]);
    const d = 1.05, ys: number[] = [], xs: number[] = [];
    for (let i = 0; i <= 20; i++) { const [x, y] = ankleAt(doc, name, (d * i) / 20, 'front-foot'); xs.push(x); ys.push(y); }
    const ground = ys[0];
    // Stance (first 60%): on the ground, moving back at an even pace.
    for (let i = 0; i <= 11; i++) expect(Math.abs(ys[i] - ground)).toBeLessThan(0.6);
    const steps = xs.slice(1, 12).map((x, i) => x - xs[i]);
    for (const s of steps) expect(s).toBeLessThan(0);
    expect(Math.max(...steps) - Math.min(...steps)).toBeLessThan(1.5);
    // Swing: off the ground, comes back to where it started.
    expect(Math.max(...ys.slice(13, 19)) - ground).toBeGreaterThan(10);
    expect(Math.abs(xs[20] - xs[0])).toBeLessThan(0.01);
  });

  it('walks without IK by solving the leg angles, landing the ankle on the same path', () => {
    const ik = newDoc(); addHumanRig(ik); makeMotion(ik, 'walk');
    const fk = newDoc(); addHumanRig(fk);
    fk.ik = []; fk.transform = [];
    fk.bones = fk.bones.filter((b) => !b.name.endsWith('-target'));
    const R = findHuman(fk);
    expect(R.legs.every((l) => !l.target)).toBe(true);
    makeMotion(fk, 'walk');
    let worst = 0;
    for (let i = 0; i <= 64; i++) {
      const t = (1.05 * i) / 64;
      for (const foot of ['front-foot', 'back-foot']) {
        const a = ankleAt(ik, 'walk', t, foot), b = ankleAt(fk, 'walk', t, foot);
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
    }
    // Same feet within a couple of units between the keys too (leg is ~170 units long).
    expect(worst).toBeLessThan(2.5);
  });

  it('works on a hand-made skeleton: heroine idle with blink, run', { timeout: 60000 }, () => {
    const doc = buildHeroine();
    const R = findHuman(doc);
    expect(R.legs.map((l) => l.target)).toEqual(['front-foot-target', 'back-foot-target']);
    expect(R.eyes.map((e) => [e.slot, e.closed])).toEqual([['eye', 'eye-closed']]);
    const idle = makeMotion(doc, 'idle', { name: 'auto-idle' });
    expect(idle.notes).toEqual([]);
    expect(doc.animations!['auto-idle'].slots!.eye.attachment!.map((k) => k.name)).toEqual(['eye', 'eye-closed', 'eye']);
    const run = makeMotion(doc, 'run', { name: 'auto-run' });
    expect(run.notes).toEqual([]);
    const ys = Array.from({ length: 13 }, (_, i) => ankleAt(doc, 'auto-run', (0.66 * i) / 12, 'front-foot')[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(30);
  });
});

describe('posed actions', () => {
  for (const kind of ['combat', 'attack', 'hit', 'jump', 'defend', 'sit', 'death'] as const) {
    it(`${kind}: IK and solved-FK rigs put the feet in the same places`, () => {
      const ik = newDoc(); addHumanRig(ik); const made = makeMotion(ik, kind);
      expect(made.notes).toEqual([]);
      const fk = newDoc(); addHumanRig(fk); fk.ik = []; fk.transform = []; fk.bones = fk.bones.filter((b) => !b.name.endsWith('-target'));
      makeMotion(fk, kind);
      const d = Math.max(...Object.values(ik.animations![kind].bones!).flatMap((t) => Object.values(t!).flatMap((ks) => ks!.map((k) => k.time ?? 0))));
      let worst = 0;
      for (let i = 0; i <= 40; i++) for (const foot of ['front-foot', 'back-foot']) {
        const a = ankleAt(ik, kind, (d * i) / 40, foot), b = ankleAt(fk, kind, (d * i) / 40, foot);
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
      expect(worst).toBeLessThan(4);
      // Starts and ends on the same pose so it loops or hands back cleanly (sitting and dying end in a new pose).
      if (kind === 'sit' || kind === 'death') return;
      const s = ankleAt(ik, kind, 0, 'front-hand'), e = ankleAt(ik, kind, d, 'front-hand');
      expect(Math.hypot(s[0] - e[0], s[1] - e[1])).toBeLessThan(0.01);
    });
  }
});

describe('three-quarter view', () => {
  it('turns the walk: the far foot plants higher and the hips twist, with IK and FK feet agreeing', () => {
    const flat = newDoc(); addHumanRig(flat); makeMotion(flat, 'walk');
    const ik = newDoc(); addHumanRig(ik); makeMotion(ik, 'walk', { view: 1 });
    const fk = newDoc(); addHumanRig(fk); fk.ik = []; fk.transform = []; fk.bones = fk.bones.filter((b) => !b.name.endsWith('-target'));
    makeMotion(fk, 'walk', { view: 1 });
    // The flat walk is untouched by the option's existence.
    expect(flat.animations!.walk.bones!['front-thigh']?.translate).toBeUndefined();
    expect(ik.animations!.walk.bones!['front-thigh']!.translate!.length).toBeGreaterThan(2);
    const d = 1.05;
    let worst = 0, farLow = Infinity, nearLow = Infinity;
    for (let i = 0; i <= 40; i++) for (const foot of ['front-foot', 'back-foot']) {
      const a = ankleAt(ik, 'walk', (d * i) / 40, foot), b = ankleAt(fk, 'walk', (d * i) / 40, foot);
      worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      if (foot === 'back-foot') farLow = Math.min(farLow, a[1]); else nearLow = Math.min(nearLow, a[1]);
    }
    expect(worst).toBeLessThan(3.5);
    expect(farLow - nearLow).toBeGreaterThan(5);
  });
});

describe('looking around', () => {
  it('glances up and down, turns the head to look behind, and loops back to the start', () => {
    const doc = newDoc(); addHumanRig(doc);
    const made = makeMotion(doc, 'look');
    expect(made.name).toBe('look');
    const a = doc.animations!.look, head = findHuman(doc).head!;
    const rot = a.bones![head].rotate!.map((k) => Number(k.value ?? 0));
    expect(Math.max(...rot)).toBeGreaterThan(10);
    expect(Math.min(...rot)).toBeLessThan(-4);
    expect(rot[0]).toBe(rot[rot.length - 1]);
    const scale = a.bones![head].scale!;
    expect(scale.some((k) => Number(k.y ?? 1) < 0 || Number(k.x ?? 1) < 0)).toBe(true);
    const last = scale[scale.length - 1];
    expect([last.x ?? 1, last.y ?? 1]).toEqual([1, 1]);
    // The body keeps breathing under it.
    expect(Object.keys(a.bones!).length).toBeGreaterThan(4);
  });
});

describe('blocking with a shield', () => {
  it('holds the shield arm out straight in front instead of covering the face', () => {
    const plain = newDoc(); addHumanRig(plain); makeMotion(plain, 'defend');
    const doc = newDoc(); addHumanRig(doc);
    (doc.slots ??= []).push({ name: 'shield', bone: 'back-hand' } as any);
    const made = makeMotion(doc, 'defend');
    expect(made.notes.join(' ')).toContain('방패');
    const R = findHuman(doc), f = R.facing, t = 0.5;
    const reach = (d: typeof doc) => { const hand = ankleAt(d, 'defend', t, 'back-hand'), chest = ankleAt(d, 'defend', t, R.chest ?? R.spine!); return f * (hand[0] - chest[0]); };
    expect(reach(doc)).toBeGreaterThan(reach(plain) + 10);
    // Elbow nearly straight: the forearm points about the same way as the upper arm.
    const up = ankleAt(doc, 'defend', t, 'back-upper-arm')[2], lo = ankleAt(doc, 'defend', t, 'back-forearm')[2];
    expect(Math.abs(((lo - up + 540) % 360) - 180)).toBeLessThan(40);
  });
});

describe('bows and two-handed weapons', () => {
  const bowDoc = () => { const d = newDoc(); addHumanRig(d); (d.slots ??= []).push({ name: 'longbow', bone: 'back-hand' } as any); return d; };
  it('aims a bow with one arm out straight and the other hand at the face, then looses it', () => {
    const doc = bowDoc();
    expect(makeMotion(doc, 'combat').notes.join(' ')).toContain('활');
    const R = findHuman(doc), f = R.facing;
    const bowArm = R.arms.find((l) => l.end === 'back-hand') ?? R.arms[0];
    const other = R.arms.find((l) => l !== bowArm)!;
    const at = (bone: string, t: number, anim = 'combat') => ankleAt(doc, anim, t, bone);
    // Bow hand far out in front of the chest, at about shoulder height.
    const chest = at(R.chest ?? R.spine!, 0), bh = at(bowArm.end!, 0), dh = at(other.end!, 0);
    expect(f * (bh[0] - chest[0])).toBeGreaterThan(f * (dh[0] - chest[0]) + 15);
    makeMotion(doc, 'attack');
    const a = doc.animations!.attack;
    expect(a.events?.length).toBe(1);
    const release = a.events![0].time!;
    // At full draw the drawing hand is pulled back further than at the start; after the release it flies back.
    const rel = (t: number) => at(other.end!, t, 'attack')[0] - at(R.chest ?? R.spine!, t, 'attack')[0];
    expect(f * (rel(0) - rel(release - 0.01))).toBeGreaterThan(3);
    // Planted: the hips do not travel.
    expect(Math.abs(at(R.hip!, release, 'attack')[0] - at(R.hip!, 0, 'attack')[0])).toBeLessThan(1);
  });

  it('puts both hands on a two-handed weapon', () => {
    const doc = newDoc(); addHumanRig(doc);
    (doc.slots ??= []).push({ name: 'greatsword', bone: 'front-hand' } as any);
    expect(makeMotion(doc, 'attack').notes.join(' ')).toContain('양손');
    const R = findHuman(doc), fa = R.arms.find((l) => l.side === 'front')!, ba = R.arms.find((l) => l.side === 'back')!;
    let worst = 0;
    for (let i = 0; i <= 20; i++) {
      const t = 0.9 * i / 20, h1 = ankleAt(doc, 'attack', t, fa.end!), h2 = ankleAt(doc, 'attack', t, ba.end!);
      worst = Math.max(worst, Math.hypot(h1[0] - h2[0], h1[1] - h2[1]));
    }
    // The hands stay close together all through the swing (rig arms start a shoulder-width apart).
    expect(worst).toBeLessThan(findHuman(doc).legLength * 0.45);
    // A one-handed axe is not made two-handed.
    const axe = newDoc(); addHumanRig(axe); (axe.slots ??= []).push({ name: 'axe', bone: 'front-hand' } as any);
    expect(makeMotion(axe, 'attack').notes.join(' ')).not.toContain('양손');
  });
});

describe('spears and staffs', () => {
  const armed = (name: string) => { const d = newDoc(); addHumanRig(d); (d.slots ??= []).push({ name, bone: 'front-hand' } as any); return d; };
  it('thrusts a spear straight out at shoulder height with both hands on the shaft', () => {
    const doc = armed('spear');
    const notes = makeMotion(doc, 'attack').notes.join(' ');
    expect(notes).toContain('찌르');
    expect(notes).toContain('두 손');
    const R = findHuman(doc), f = R.facing, fa = R.arms.find((l) => l.side === 'front')!;
    const k = doc.animations!.attack.events![0].time!;
    // At the strike the hand is far in front of the chest and near the shoulder's height (a straight thrust, not a cut down low).
    const hand = ankleAt(doc, 'attack', k + 0.03, fa.end!), chest = ankleAt(doc, 'attack', k + 0.03, R.chest ?? R.spine!), sh = ankleAt(doc, 'attack', k + 0.03, fa.upper);
    expect(f * (hand[0] - chest[0])).toBeGreaterThan(R.legLength * 0.5);
    expect(Math.abs(hand[1] - sh[1])).toBeLessThan(R.legLength * 0.25);
    // At the wind-up the hand is drawn back near the body.
    const back = ankleAt(doc, 'attack', 0.9 * 0.24, fa.end!), c0 = ankleAt(doc, 'attack', 0.9 * 0.24, R.chest ?? R.spine!);
    expect(f * (back[0] - c0[0])).toBeLessThan(f * (hand[0] - chest[0]) - R.legLength * 0.3);
  });

  it('raises a staff high, then points it to cast with the feet planted', () => {
    const doc = armed('staff');
    expect(makeMotion(doc, 'attack').notes.join(' ')).toContain('주문');
    const R = findHuman(doc), f = R.facing, fa = R.arms.find((l) => l.side === 'front')!, ba = R.arms.find((l) => l.side === 'back')!;
    const k = doc.animations!.attack.events![0].time!, w = 1 * 0.3;
    const head = ankleAt(doc, 'attack', w, R.head!), raised = ankleAt(doc, 'attack', w, fa.end!);
    // Gathering: the staff hand is up above the head.
    expect(raised[1]).toBeGreaterThan(head[1]);
    // Casting: both hands point out in front.
    const chest = ankleAt(doc, 'attack', k, R.chest ?? R.spine!);
    for (const arm of [fa, ba]) expect(f * (ankleAt(doc, 'attack', k, arm.end!)[0] - chest[0])).toBeGreaterThan(R.legLength * 0.35);
    // The feet do not step.
    const foot = R.legs.find((l) => l.side === 'front')!;
    const f0 = ankleAt(doc, 'attack', 0, foot.end ?? foot.lower), f1 = ankleAt(doc, 'attack', k, foot.end ?? foot.lower);
    expect(Math.hypot(f1[0] - f0[0], f1[1] - f0[1])).toBeLessThan(2);
  });

  it('does not take a spike or a staff for something else', () => {
    expect(armed('hair-spike').slots!.length).toBeGreaterThan(0);
    const spiky = armed('hair-spike');
    expect(makeMotion(spiky, 'attack').notes.join(' ')).not.toContain('찌르');
  });
});
