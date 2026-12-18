// Text on a path: where each piece of text sits along a vector path. The caller measures the pieces.
import type { PathPoint } from './design-path';

type Point = { x: number; y: number };
export type Placed<T> = T & { x: number; y: number; angle: number };

/** The path as short straight steps, with the distance reached at each point. */
export function flattenPath(path: PathPoint[], closed: boolean, reverse = false): { points: Point[]; at: number[]; length: number } {
  const points: Point[] = path.length ? [{ x: path[0].x, y: path[0].y }] : [];
  const segments = path.length - 1 + (closed && path.length > 1 ? 1 : 0);
  for (let index = 0; index < segments; index++) {
    const [from, to] = [path[index], path[(index + 1) % path.length]];
    if (!from.handleOut && !to.handleIn) { points.push({ x: to.x, y: to.y }); continue; }
    const [ax, ay] = from.handleOut ?? [from.x, from.y];
    const [bx, by] = to.handleIn ?? [to.x, to.y];
    const rough = Math.hypot(ax - from.x, ay - from.y) + Math.hypot(bx - ax, by - ay) + Math.hypot(to.x - bx, to.y - by);
    const steps = Math.min(400, Math.max(8, Math.ceil(rough / 2)));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const s = 1 - t;
      const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      points.push({ x: a * from.x + b * ax + c * bx + d * to.x, y: a * from.y + b * ay + c * by + d * to.y });
    }
  }
  if (reverse) points.reverse();
  const at = [0];
  for (let index = 1; index < points.length; index++) at.push(at[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  return { points, at, length: at.at(-1) ?? 0 };
}

/**
 * Place measured pieces one after another on a path. Text starts `start` (0 to 1) along it, aligned within the part
 * that follows; on a closed path it may run past the end back to the start. Pieces that do not fit are left out.
 */
export function placeOnPath<T extends { width: number }>(
  pieces: T[], path: PathPoint[], closed: boolean, { start = 0, flip = false, align = 'left' }: { start?: number; flip?: boolean; align?: 'left' | 'center' | 'right' } = {},
): Placed<T>[] {
  const { points, at, length } = flattenPath(path, closed, flip);
  if (!(length > 0)) return [];
  const from = start * length;
  const room = closed ? length : length - from;
  const total = pieces.reduce((sum, piece) => sum + piece.width, 0);
  let distance = from + (align === 'left' ? 0 : Math.max(0, room - total) * (align === 'center' ? 0.5 : 1));
  let index = 1;
  const out: Placed<T>[] = [];
  for (const piece of pieces) {
    const middle = distance + piece.width / 2;
    distance += piece.width;
    // Half a pixel of slack for rounding, as in lines of text.
    if (distance - from > room + 0.5) break;
    const along = closed ? middle % length : Math.min(middle, length);
    if (along < at[index - 1]) index = 1;
    while (index < points.length - 1 && at[index] < along) index++;
    const [a, b] = [points[index - 1], points[index]];
    const step = at[index] - at[index - 1];
    const t = step > 0 ? (along - at[index - 1]) / step : 0;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const center = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    out.push({ ...piece, x: center.x - Math.cos(angle) * piece.width / 2, y: center.y - Math.sin(angle) * piece.width / 2, angle });
  }
  return out;
}

/** How far along a path (0 to 1) the closest point to a position is. */
export function nearestStart(path: PathPoint[], closed: boolean, position: Point): number {
  const { points, at, length } = flattenPath(path, closed);
  let best = { distance: Infinity, along: 0 };
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1], points[index]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const square = dx * dx + dy * dy;
    const t = square > 0 ? Math.min(1, Math.max(0, ((position.x - a.x) * dx + (position.y - a.y) * dy) / square)) : 0;
    const distance = Math.hypot(a.x + dx * t - position.x, a.y + dy * t - position.y);
    if (distance < best.distance) best = { distance, along: at[index - 1] + Math.sqrt(square) * t };
  }
  return length > 0 ? best.along / length : 0;
}
