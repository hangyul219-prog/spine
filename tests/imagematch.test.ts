import { describe, expect, it } from 'vitest';
import { matchImageFiles } from '../src/model/imagematch';

describe('linking an images folder', () => {
  it('ties files to pictures by path, then by a file name only one picture has', () => {
    const names = ['head', 'body/arm', 'legs/arm', 'eyes/eye-open', 'gun'];
    const r = matchImageFiles(['images/head.png', 'body/arm.png', 'art/legs/arm.png', 'eyes/old/eye-open.png', 'notes.txt', 'arm.png', 'images/new/cape.png', 'gun.jpg'], names);
    expect([...r.matched]).toEqual([
      ['images/head.png', 'head'], ['body/arm.png', 'body/arm'], ['art/legs/arm.png', 'legs/arm'], ['gun.jpg', 'gun'], ['eyes/old/eye-open.png', 'eyes/eye-open']]);
    // Two pictures are named arm, so a bare arm.png can't be told apart; it and the new cape become new pictures.
    expect([...r.fresh]).toEqual([['arm.png', 'arm'], ['images/new/cape.png', 'new/cape']]);
  });
  it('gives each picture to one file only', () => {
    const r = matchImageFiles(['a/head.png', 'b/head.png'], ['head']);
    expect(r.matched.size).toBe(1);
    expect(r.fresh.size).toBe(1);
  });
});
