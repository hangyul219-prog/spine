// Korean particles that depend on whether the word before them ends in a consonant sound.

/** Last sound of a word: 'final' (받침), 'rieul' (ㄹ 받침) or 'open'. Latin letters and digits go by how they are read. */
function ending(word: string): 'final' | 'rieul' | 'open' {
  const ch = word.trim().replace(/["'”’)\]]+$/, '').slice(-1), c = ch.charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) { const f = (c - 0xac00) % 28; return f === 0 ? 'open' : f === 8 ? 'rieul' : 'final'; }
  if (/[0-9]/.test(ch)) return '178'.includes(ch) ? 'rieul' : '036'.includes(ch) ? 'final' : 'open';
  // English as Koreans read it: arm 암, neck 넥, hip 힙, wing 윙 end closed; tail 테일 takes ㄹ;
  // chest 체스트, leg 레그, head 헤드, hair 헤어 end open.
  const w = word.trim().toLowerCase();
  if (/l$/.test(w)) return 'rieul';
  if (/(m|n|ng|ck|k|p|b)$/.test(w)) return 'final';
  return 'open';
}

/** Picks the particle form: josa('허벅지', '은', '는') is '는'. */
export function josa(word: string, withFinal: string, without: string) {
  return ending(word) === 'open' ? without : withFinal;
}

/** 으로 or 로: ㄹ takes 로 as an open syllable does. */
export function ro(word: string) { return ending(word) === 'final' ? '으로' : '로'; }
