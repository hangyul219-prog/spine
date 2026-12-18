// Spine keeps an images folder and redraws a picture when its file changes on disk. To do the same we tie each
// file in a linked folder to the picture it stands for: by its path without the extension (an "images/" folder at
// the front may be left out), else by its file name when only one picture has that name.

const stem = (p: string) => p.replace(/\\/g, '/').replace(/\.(png|jpe?g|webp)$/i, '');

export interface ImageMatch { /** file path → picture name */ matched: Map<string, string>; /** files that are no picture yet, with the name they would get */ fresh: Map<string, string> }

export function matchImageFiles(files: string[], names: string[]): ImageMatch {
  const have = new Set(names);
  const byBase = new Map<string, string[]>();
  for (const n of names) { const b = n.slice(n.lastIndexOf('/') + 1); (byBase.get(b) ?? byBase.set(b, []).get(b)!).push(n); }
  const matched = new Map<string, string>(), fresh = new Map<string, string>(), taken = new Set<string>();
  const pics = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
  // Whole paths first, so a file name shared by two folders goes to the right one.
  const rest: string[] = [];
  for (const f of pics) {
    const s = stem(f), parts = s.split('/');
    let hit: string | undefined;
    for (let i = 0; i < parts.length && !hit; i++) { const tail = parts.slice(i).join('/'); if (have.has(tail) && !taken.has(tail)) hit = tail; }
    if (hit) { matched.set(f, hit); taken.add(hit); } else rest.push(f);
  }
  for (const f of rest) {
    const s = stem(f), b = s.slice(s.lastIndexOf('/') + 1), same = (byBase.get(b) ?? []).filter((n) => !taken.has(n));
    if (same.length === 1) { matched.set(f, same[0]); taken.add(same[0]); }
    else fresh.set(f, s.replace(/^(.*\/)?images\//, ''));
  }
  return { matched, fresh };
}
