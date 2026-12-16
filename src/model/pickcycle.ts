// Clicking again in the same place picks what lies under the thing already picked, as in Spine: bones nearest first,
// then pictures from the top of the draw order down, and round again after the last one.

/** Which of the things under the cursor a click picks. `list` is top first; `current` is what was picked before the
 *  click. A click in a new place takes the top one; a click in the same place moves one down from `current`. */
export function nextPick(list: string[], current: string | null, samePlace: boolean): number {
  if (!list.length) return -1;
  const i = current === null ? -1 : list.indexOf(current);
  if (!samePlace || i < 0) return 0;
  return (i + 1) % list.length;
}

/** Keeps the first of each, so a picture and its bone don't count twice in animate mode. */
export function uniqueKeys(keys: string[]) {
  return keys.filter((k, i) => keys.indexOf(k) === i);
}
