// Auto key off: posing a bone only previews until K writes the keys; moving in time drops the unkeyed pose.
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/editor/state';

function editor() {
  const ed = new Editor();
  ed.edit('뼈', () => { ed.doc.bones.push({ name: 'arm', parent: ed.doc.bones[0].name, length: 50 }); });
  ed.setMode('animate');
  return ed;
}

describe('auto key', () => {
  it('keys at once when on', () => {
    const ed = editor();
    const b = ed.sk.boneByName.get('arm')!;
    ed.edit('회전', () => { b.rotation = 30; ed.keyBone('arm', ['rotate']); });
    expect(ed.current!.bones!.arm.rotate![0].value).toBe(30);
  });

  it('holds the pose without a key when off, and K writes it', () => {
    const ed = editor();
    ed.autoKey = false;
    ed.setTime(10 / 30);
    const b = ed.sk.boneByName.get('arm')!;
    ed.edit('회전', () => { b.rotation = 45; ed.keyBone('arm', ['rotate']); });
    expect(ed.current!.bones?.arm?.rotate).toBeUndefined();
    expect(ed.sk.boneByName.get('arm')!.rotation).toBe(45); // still shown after the rebuild
    expect(ed.unkeyedBones).toEqual(['arm']);
    expect(ed.keyNow()).toBe(true);
    const k = ed.current!.bones!.arm.rotate![0];
    expect(k.value).toBe(45);
    expect(k.time).toBeCloseTo(10 / 30, 4);
    expect(ed.unkeyedBones).toEqual([]);
    ed.doUndo();
    expect(ed.current!.bones?.arm?.rotate).toBeUndefined();
  });

  it('drops an unkeyed pose when the time moves', () => {
    const ed = editor();
    ed.autoKey = false;
    const b = ed.sk.boneByName.get('arm')!;
    b.x = 12; ed.keyBone('arm', ['translate']); ed.pose();
    expect(ed.sk.boneByName.get('arm')!.x).toBe(12);
    ed.setTime(5 / 30);
    expect(ed.unkeyedBones).toEqual([]);
    expect(ed.sk.boneByName.get('arm')!.x).toBe(0);
    expect(ed.keyNow()).toBe(false);
  });
});
