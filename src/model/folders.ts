// Spine keeps folders in names: an animation called "combat/attack" sits in the folder "combat".
// These helpers split names that way, for lists that group them as the Spine editor's tree does.

/** The folder part of a name ("" at the top), and the name inside it. */
export function splitFolder(name: string): { folder: string; leaf: string } {
  const i = name.lastIndexOf('/');
  return i < 0 ? { folder: '', leaf: name } : { folder: name.slice(0, i), leaf: name.slice(i + 1) };
}

/** Names grouped by folder: top-level names first, then each folder in the order it first appears. */
export function folderGroups(names: string[]): { folder: string; items: { name: string; leaf: string }[] }[] {
  const groups = new Map<string, { name: string; leaf: string }[]>([['', []]]);
  for (const name of names) {
    const { folder, leaf } = splitFolder(name);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder)!.push({ name, leaf: leaf || name });
  }
  return [...groups].filter(([, items]) => items.length).map(([folder, items]) => ({ folder, items }));
}

/** The name moved into `folder` ("" for the top), keeping its own part. Slashes at either end of the folder are dropped. */
export function inFolder(name: string, folder: string): string {
  const f = folder.trim().replace(/^\/+|\/+$/g, '');
  const { leaf } = splitFolder(name);
  return f ? `${f}/${leaf}` : leaf;
}
