// Names drawn in the viewport, as Spine's Names option does: keep the important ones, drop any that would
// sit on top of one already placed, so a big rig still reads.

export interface Label { x: number; y: number; w: number; h: number; /** Higher goes first and is never dropped. */ must?: boolean; order?: number }

/** Indices of the labels to draw: every `must` label, then the rest in order while they don't overlap. */
export function placeLabels(list: Label[], gap = 2): number[] {
  const idx = list.map((_, i) => i).sort((a, b) => Number(!!list[b].must) - Number(!!list[a].must) || (list[a].order ?? a) - (list[b].order ?? b));
  const kept: number[] = [];
  const hits = (a: Label, b: Label) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  for (const i of idx) {
    const l = list[i];
    if (l.must || !kept.some((k) => hits(l, list[k]))) kept.push(i);
  }
  return kept.sort((a, b) => a - b);
}
