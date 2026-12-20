// Geometry of Design Studio's polygon and star layers, shared by the canvas and the Flutter Builder converter.

/** Corners of a regular polygon or star inscribed in a box, starting at the top center. */
export function shapePoints(kind: 'polygon' | 'star', width: number, height: number, count: number, inner = 0.382): { x: number; y: number }[] {
  const steps = kind === 'star' ? count * 2 : count;
  return Array.from({ length: steps }, (_, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / steps;
    const radius = kind === 'star' && index % 2 ? inner : 1;
    return { x: width / 2 + (Math.cos(angle) * radius * width) / 2, y: height / 2 + (Math.sin(angle) * radius * height) / 2 };
  });
}

export type ShapePathCommand =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'line'; x: number; y: number }
  | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { kind: 'close' };

/**
 * The outline of a polygon/star, optionally rounding every vertex. A radius is
 * clamped per vertex so narrow star points cannot self-intersect. The same
 * commands are consumed by the canvas, vector export, and Flutter converter.
 */
export function shapePath(kind: 'polygon' | 'star', width: number, height: number, count: number, inner = 0.382, radius = 0): ShapePathCommand[] {
  const points = shapePoints(kind, width, height, count, inner);
  if (radius <= 0 || points.length < 3) return points.map((point, index) => ({ kind: index ? 'line' : 'move', ...point } as ShapePathCommand)).concat({ kind: 'close' });
  const corners = points.map((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    const next = points[(index + 1) % points.length];
    const previousLength = Math.hypot(previous.x - point.x, previous.y - point.y);
    const nextLength = Math.hypot(next.x - point.x, next.y - point.y);
    const inset = Math.min(radius, previousLength * 0.45, nextLength * 0.45);
    const before = { x: point.x + (previous.x - point.x) * inset / (previousLength || 1), y: point.y + (previous.y - point.y) * inset / (previousLength || 1) };
    const after = { x: point.x + (next.x - point.x) * inset / (nextLength || 1), y: point.y + (next.y - point.y) * inset / (nextLength || 1) };
    return { point, before, after };
  });
  const first = corners[0];
  const commands: ShapePathCommand[] = [{ kind: 'move', ...first.after }];
  for (let index = 1; index <= corners.length; index++) {
    const corner = corners[index % corners.length];
    commands.push({ kind: 'line', ...corner.before });
    commands.push({
      kind: 'cubic',
      x1: corner.before.x + (corner.point.x - corner.before.x) * 2 / 3,
      y1: corner.before.y + (corner.point.y - corner.before.y) * 2 / 3,
      x2: corner.after.x + (corner.point.x - corner.after.x) * 2 / 3,
      y2: corner.after.y + (corner.point.y - corner.after.y) * 2 / 3,
      x: corner.after.x,
      y: corner.after.y,
    });
  }
  commands.push({ kind: 'close' });
  return commands;
}

/** The corner count a polygon or star layer draws with when it has none set. */
export const defaultPointCount = (kind: 'polygon' | 'star') => (kind === 'star' ? 5 : 3);
