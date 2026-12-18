// Number fields take arithmetic like Spine's: "10+5", "(3*4)/2", and relative edits "+10", "*2", "/4", "+-5".

/** Evaluates `text` against the field's current value; null when it isn't a number expression. */
export function evalNumber(text: string, current: number): number | null {
  let s = text.trim().replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/');
  if (!s) return null;
  if (/^[+*/]/.test(s)) s = `(${current})${s}`;
  let i = 0;
  const peek = () => s[i];
  const ws = () => { while (s[i] === ' ') i++; };
  const num = (): number => {
    ws();
    if (peek() === '(') { i++; const v = add(); ws(); if (peek() !== ')') throw 0; i++; return v; }
    if (peek() === '-') { i++; return -num(); }
    if (peek() === '+') { i++; return num(); }
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const mul = (): number => {
    let v = num();
    for (;;) { ws(); const c = peek(); if (c !== '*' && c !== '/' && c !== '%') return v; i++; const r = num(); v = c === '*' ? v * r : c === '/' ? v / r : v % r; }
  };
  const add = (): number => {
    let v = mul();
    for (;;) { ws(); const c = peek(); if (c !== '+' && c !== '-') return v; i++; const r = mul(); v = c === '+' ? v + r : v - r; }
  };
  try {
    const v = add();
    ws();
    return i === s.length && isFinite(v) ? v : null;
  } catch { return null; }
}
