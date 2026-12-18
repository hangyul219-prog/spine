import { describe, expect, it } from 'vitest';
import { loopGaps, sealLoop } from '../src/model/loopseal';
import { animationDuration } from '../src/pose/skeleton';
import type { AnimationData } from '../src/model/doc';

describe('loop seal', () => {
  it('finds rows whose end differs from the start and closes them', () => {
    const anim: AnimationData = {
      bones: {
        arm: { rotate: [{ value: 10 }, { time: 0.5, value: 40 }, { time: 1, value: 12 }], translate: [{ x: 1, y: 2 }, { time: 0.5, x: 5, y: 2 }] },
        leg: { rotate: [{ value: 5 }, { time: 1, value: 5 }] },
        late: { rotate: [{ time: 0.2, value: 1 }, { time: 1, value: 9 }] },
      },
      slots: { hand: { attachment: [{ name: 'open' }, { time: 0.6, name: 'fist' }] } },
      events: [{ time: 0.3, name: 'step' }],
    } as AnimationData;
    const dur = 1;
    const gaps = loopGaps(anim, dur).map((r) => `${r.owner}.${r.name}`).sort();
    expect(gaps).toEqual(['arm.rotate', 'arm.translate', 'hand.attachment']);
    expect(sealLoop(anim, dur)).toEqual({ changed: 1, added: 2 });
    expect(loopGaps(anim, dur)).toHaveLength(0);
    expect(anim.bones!.arm.rotate!.at(-1)).toMatchObject({ time: 1, value: 10 });
    expect(anim.bones!.arm.translate!.at(-1)).toMatchObject({ time: 1, x: 1, y: 2 });
    expect((anim.slots!.hand.attachment as any).at(-1)).toMatchObject({ time: 1, name: 'open' });
    expect(anim.bones!.late.rotate!.at(-1)).toMatchObject({ value: 9 });
  });

  it('leaves a clean spineboy walk alone except real gaps', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = `${process.env.SPINE_SAMPLES ?? ''}/4.3/spineboy-pro.json`;
    if (!process.env.SPINE_SAMPLES || !existsSync(path)) return;
    const walk = JSON.parse(readFileSync(path, 'utf8')).animations.walk as AnimationData;
    const dur = animationDuration(walk);
    const n = loopGaps(walk, dur).length;
    sealLoop(walk, dur);
    expect(loopGaps(walk, dur)).toHaveLength(0);
    expect(n).toBeLessThan(10);
  });
});
