// Snap to pixel grid: edges drawn, moved and resized on the canvas land on whole pixels.
import type { Guide } from './design-snap.ts';

export type Point = { x: number; y: number };

/** The nearest whole pixel; a place that is already on one keeps its value exactly. */
export const onPixel = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) });

/**
 * A move offset that puts a box's left and top edge on whole pixels, along the directions it moves. Guides the box no
 * longer touches after rounding are left out.
 */
export function moveOnPixels(origin: Point, offset: Point & { guides: Guide[] }): Point & { guides: Guide[] } {
  const along = (start: number, by: number) => by === 0 ? 0 : Math.round(start + by) - start;
  const next = { x: along(origin.x, offset.x), y: along(origin.y, offset.y) };
  return { ...next, guides: offset.guides.filter((guide) => Math.abs(next[guide.axis] - offset[guide.axis]) < 0.01) };
}
