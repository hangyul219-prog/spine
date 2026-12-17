// Finding a command by typing part of its name, like a command palette. Korean names also match by their initial
// consonants (초성), so "ㅂㅈ" finds "복제", and the letters may be spread out ("애복" finds "애니메이션 복제").
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

/** Each Hangul syllable replaced by its initial consonant; other characters kept (lower-cased). */
export function initials(s: string): string {
  let out = '';
  for (const ch of s.toLowerCase()) {
    const c = ch.charCodeAt(0);
    out += c >= 0xac00 && c <= 0xd7a3 ? CHO[Math.floor((c - 0xac00) / 588)] : ch;
  }
  return out;
}

const clean = (s: string) => s.toLowerCase().replace(/[\s·…✓()/,.\-]+/g, '');
const isJamo = (ch: string) => CHO.includes(ch);

/** True when the query's characters appear in order in the text; a lone initial consonant matches that syllable. */
function inOrder(q: string, text: string, ini: string): number {
  let i = 0, gaps = 0, last = -1;
  for (let j = 0; j < text.length && i < q.length; j++) {
    if (text[j] === q[i] || (isJamo(q[i]) && ini[j] === q[i])) { if (last >= 0 && j > last + 1) gaps++; last = j; i++; }
  }
  return i === q.length ? gaps : -1;
}

/** Higher is better; 0 means no match. Whole-word and early matches rank first. */
export function scoreCommand(query: string, label: string): number {
  const q = clean(query), t = clean(label);
  if (!q) return 1;
  if (t.startsWith(q)) return 1000 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 800 - at * 5 - t.length;
  const ini = initials(t);
  if (ini.startsWith(q)) return 700 - t.length;
  const iat = ini.indexOf(q);
  if (iat >= 0) return 600 - iat * 5 - t.length;
  const gaps = inOrder(q, t, ini);
  return gaps >= 0 ? Math.max(1, 400 - gaps * 40 - t.length) : 0;
}

export interface Command { label: string; group: string; key?: string; run: () => void }

/** The commands that match, best first (ties keep their menu order). */
export function searchCommands(query: string, list: Command[], max = 12): Command[] {
  return list.map((c, i) => ({ c, i, s: Math.max(scoreCommand(query, c.label), scoreCommand(query, `${c.group} ${c.label}`) - 50) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max).map((x) => x.c);
}
