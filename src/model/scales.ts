// Spine's texture packer can write several atlases at once, one for each scale (for example full size and half size
// for phones), each with a suffix on its file names. The skeleton stays the same: runtimes size each region from the
// attachment, so a smaller atlas only makes the pictures softer, never the character smaller.

/** Reads extra scales typed as "0.5, 0.25" or "50% 25%". Keeps scales from 5% to 100%, in the order typed, once each,
 *  and leaves out the main scale. Anything else is returned in `bad`. */
export function parseScales(text: string, main = 1): { scales: number[]; bad: string[] } {
  const scales: number[] = [], bad: string[] = [];
  for (const raw of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = /^@?(\d*\.?\d+)(%|x)?$/i.exec(raw);
    let k = m ? Number(m[1]) : NaN;
    if (m?.[2] === '%') k /= 100;
    if (!Number.isFinite(k) || k < 0.05 || k > 1) { bad.push(raw); continue; }
    k = Math.round(k * 1000) / 1000;
    if (Math.abs(k - main) < 1e-9 || scales.includes(k)) continue;
    scales.push(k);
  }
  return { scales, bad };
}

/** The suffix that goes on that scale's file names, as Spine's packer writes it: 0.5 is "@0.5x". */
export function scaleSuffix(k: number) {
  return `@${Number(k.toFixed(3))}x`;
}
