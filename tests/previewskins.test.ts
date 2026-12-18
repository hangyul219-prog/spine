// Preview: combined skins (a later skin's attachment wins, its bones and constraints turn on) and per-track
// options (speed, backwards, hold the previous track, shortest rotation) reaching the runtime's track entries.
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/editor/state';
import { Skeleton } from '../src/pose/skeleton';
import { deformOwner } from '../src/pose/animation';
import type { SpineDoc } from '../src/model/doc';

function doc(): SpineDoc {
  return {
    skeleton: { spine: '4.2.00' },
    bones: [{ name: 'root' }, { name: 'hat-bone', parent: 'root', skin: true } as any],
    slots: [{ name: 'body', bone: 'root', attachment: 'shirt' }, { name: 'hat', bone: 'root', attachment: 'hat' }],
    skins: [
      { name: 'default', attachments: { body: { shirt: { type: 'region', width: 10, height: 10 } as any } } },
      { name: 'red', attachments: { body: { shirt: { type: 'region', width: 20, height: 10 } as any } } },
      { name: 'armor', bones: ['hat-bone'], attachments: { body: { shirt: { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1], vertices: [0, 0, 30, 0, 30, 30], triangles: [0, 1, 2], hull: 3, width: 30, height: 30 } as any }, hat: { hat: { type: 'region', width: 5, height: 5 } as any } } } as any,
    ],
    animations: { idle: {}, wave: {} },
  } as SpineDoc;
}

describe('combined skins', () => {
  it('takes each attachment from the last skin that has it, then default', () => {
    const sk = new Skeleton(doc());
    sk.skin = 'red';
    sk.setToSetup();
    sk.updateWorld();
    const body = sk.slotByName.get('body')!, hat = sk.slotByName.get('hat')!;
    expect((sk.attachment(body) as any).width).toBe(20);
    expect(sk.attachment(hat)).toBeUndefined();
    expect(sk.boneByName.get('hat-bone')!.active).toBe(false);

    sk.extraSkins = ['armor'];
    sk.updateWorld();
    expect((sk.attachment(body) as any).type).toBe('mesh');
    expect((sk.attachment(hat) as any).width).toBe(5);
    expect(sk.boneByName.get('hat-bone')!.active).toBe(true);
    expect(deformOwner(sk, body)).toBe('armor/shirt');

    sk.extraSkins = [];
    sk.updateWorld();
    expect((sk.attachment(body) as any).width).toBe(20);
    expect(sk.boneByName.get('hat-bone')!.active).toBe(false);
  });

  it('only combines in preview mode', () => {
    const ed = new Editor();
    ed.load(doc(), new Map());
    ed.skin = 'red';
    ed.previewSkins = ['armor'];
    ed.rebuild();
    expect(ed.sk.extraSkins).toEqual([]);
    ed.setMode('preview');
    ed.pose();
    expect(ed.sk.extraSkins).toEqual(['armor']);
    expect((ed.sk.attachment(ed.sk.slotByName.get('hat')!) as any).width).toBe(5);
    ed.setMode('setup');
    ed.pose();
    expect(ed.sk.extraSkins).toEqual([]);
  });
});

describe('preview track options', () => {
  it('sets speed, backwards, hold previous and shortest rotation on the entry', () => {
    const ed = new Editor();
    ed.load(doc(), new Map());
    ed.setMode('preview');
    ed.previewSet(0, { anim: 'idle', loop: true, alpha: 1, additive: false, mix: null }, false);
    ed.previewSet(1, { anim: 'wave', loop: false, alpha: 0.5, additive: false, mix: 0.1, speed: 2, reverse: true, hold: true, shortest: true }, false);
    const e = ed.previewState!.getCurrent(1)!;
    expect(e.timeScale).toBe(2);
    expect(e.reverse).toBe(true);
    expect(e.holdPrevious).toBe(true);
    expect(e.shortestRotation).toBe(true);
    expect(ed.previewState!.getCurrent(0)!.timeScale).toBe(1);
    expect(ed.previewTracks[1]!.speed).toBe(2);
  });
});
