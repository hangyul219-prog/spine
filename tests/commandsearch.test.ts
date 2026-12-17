import { describe, expect, it } from 'vitest';
import { initials, scoreCommand, searchCommands, type Command } from '../src/model/commandsearch';

const cmds: Command[] = ['애니메이션 복제', '뼈 복제', '화면 맞추기', '고른 것에 맞추기', '움직임 경로 (고른 뼈 끝이 지나는 길)', '내보내기…', '다키스트 던전으로 내보내기…', '이름 찾아 바꾸기']
  .map((label) => ({ label, group: label.includes('내보내기') ? '파일' : '편집', run: () => {} }));
const top = (q: string) => searchCommands(q, cmds).map((c) => c.label);

describe('command search', () => {
  it('turns Hangul into initial consonants', () => {
    expect(initials('뼈 복제')).toBe('ㅃ ㅂㅈ');
    expect(initials('Spine 4.2')).toBe('spine 4.2');
  });
  it('matches by substring, initials and scattered letters', () => {
    expect(top('복제')).toEqual(['뼈 복제', '애니메이션 복제']);
    expect(top('ㅂㅈ')[0]).toBe('뼈 복제');
    expect(top('애복')[0]).toBe('애니메이션 복제');
    expect(top('경로')[0]).toBe('움직임 경로 (고른 뼈 끝이 지나는 길)');
    expect(top('다키')[0]).toBe('다키스트 던전으로 내보내기…');
    expect(top('파일 내보')).toContain('내보내기…');
    expect(top('zzz')).toEqual([]);
  });
  it('ranks a start match above a middle one', () => {
    expect(scoreCommand('맞추', '화면 맞추기')).toBeGreaterThan(0);
    expect(scoreCommand('화면', '화면 맞추기')).toBeGreaterThan(scoreCommand('맞추', '화면 맞추기'));
  });
});
