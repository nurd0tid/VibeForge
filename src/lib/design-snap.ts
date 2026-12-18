// Smart guides for Design Studio: while layers move, their edges and centers snap to the edges and centers of
// nearby layers (siblings and the containing frame), and the matching lines are drawn as guides.
import type { Bounds } from './design-selection.ts';

export type Guide = { axis: 'x' | 'y'; at: number; from: number; to: number };

const lines = (box: Bounds, axis: 'x' | 'y') => axis === 'x'
  ? [box.minX, (box.minX + box.maxX) / 2, box.maxX]
  : [box.minY, (box.minY + box.maxY) / 2, box.maxY];

/**
 * Snap a moving box (already offset by the drag) to target boxes. `threshold` is in canvas units (a few screen
 * pixels at the current zoom). Returns the correction to add to the drag and the guides to draw.
 */
export function snapMove(moving: Bounds, targets: Bounds[], threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const correction = { x: 0, y: 0 };
  for (const axis of ['x', 'y'] as const) {
    let best: number | undefined;
    for (const target of targets) {
      for (const want of lines(target, axis)) {
        for (const have of lines(moving, axis)) {
          const delta = want - have;
          if (Math.abs(delta) <= threshold && (best === undefined || Math.abs(delta) < Math.abs(best))) best = delta;
        }
      }
    }
    correction[axis] = best ?? 0;
  }
  const snapped: Bounds = { minX: moving.minX + correction.x, maxX: moving.maxX + correction.x, minY: moving.minY + correction.y, maxY: moving.maxY + correction.y };
  const guides: Guide[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (correction[axis] === 0 && !targets.some((target) => lines(target, axis).some((want) => lines(snapped, axis).some((have) => Math.abs(want - have) < 1e-6)))) continue;
    for (const have of lines(snapped, axis)) {
      const matches = targets.filter((target) => lines(target, axis).some((want) => Math.abs(want - have) < 1e-6));
      if (!matches.length) continue;
      // The guide spans the moving box and every box it lines up with, across the other axis.
      const span = [snapped, ...matches].flatMap((box) => axis === 'x' ? [box.minY, box.maxY] : [box.minX, box.maxX]);
      guides.push({ axis, at: have, from: Math.min(...span), to: Math.max(...span) });
    }
  }
  return { dx: correction.x, dy: correction.y, guides };
}
