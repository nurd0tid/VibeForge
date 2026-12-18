// Pure transform math for Design Studio handles. Matrices use canvas order:
// x' = a*x + c*y + e, y' = b*x + d*y + f.

export type Matrix = [number, number, number, number, number, number];
export type Point = { x: number; y: number };
export type Handle = { hx: -1 | 0 | 1; hy: -1 | 0 | 1 };

export const identity: Matrix = [1, 0, 0, 1, 0, 0];

export function apply(matrix: Matrix, point: Point): Point {
  const [a, b, c, d, e, f] = matrix;
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f };
}

export function invert(matrix: Matrix, point: Point): Point | undefined {
  const [a, b, c, d, e, f] = matrix;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < Number.EPSILON) return undefined;
  const px = point.x - e;
  const py = point.y - f;
  return { x: (d * px - c * py) / determinant, y: (a * py - b * px) / determinant };
}

/** Map a world-space displacement into a parent's local space (ignoring translation). */
export function localDelta(parent: Matrix, delta: Point): Point {
  const [a, b, c, d] = parent;
  return invert([a, b, c, d, 0, 0], delta) ?? delta;
}

/**
 * Resize a layer by dragging one of its eight handles. `pointer` is in the layer's
 * own local box coordinates. Returns parent-relative geometry that keeps the
 * opposite edge fixed in world space, including for rotated or flipped layers.
 */
export function resize(
  layer: { matrix: Matrix; width: number; height: number },
  parent: Matrix,
  handle: Handle,
  pointer: Point,
  keepRatio = false,
): { x: number; y: number; width: number; height: number } | undefined {
  let [x0, x1, y0, y1] = [0, layer.width, 0, layer.height];
  if (handle.hx === 1) x1 = Math.max(x0 + 1, pointer.x);
  if (handle.hx === -1) x0 = Math.min(x1 - 1, pointer.x);
  if (handle.hy === 1) y1 = Math.max(y0 + 1, pointer.y);
  if (handle.hy === -1) y0 = Math.min(y1 - 1, pointer.y);
  if (keepRatio) {
    const [wide, high] = [(x1 - x0) / (layer.width || 1), (y1 - y0) / (layer.height || 1)];
    const scale = handle.hx && handle.hy ? Math.max(wide, high) : handle.hx ? wide : high;
    const width = layer.width && Math.max(1, layer.width * scale);
    const height = layer.height && Math.max(1, layer.height * scale);
    // A side handle keeps the opposite side in place and grows evenly across it.
    if (handle.hx === 1) x1 = x0 + width; else if (handle.hx === -1) x0 = x1 - width; else [x0, x1] = [(layer.width - width) / 2, (layer.width + width) / 2];
    if (handle.hy === 1) y1 = y0 + height; else if (handle.hy === -1) y0 = y1 - height; else [y0, y1] = [(layer.height - height) / 2, (layer.height + height) / 2];
  }
  const width = x1 - x0;
  const height = y1 - y0;
  const center = invert(parent, apply(layer.matrix, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }));
  if (!center) return undefined;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

/** Normalize degrees into (-180, 180]. */
export function normalizeDegrees(degrees: number): number {
  const turned = ((degrees % 360) + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
}

/**
 * New parent-relative rotation after dragging from `start` to `pointer` around
 * the layer's world-space `center`. A mirrored parent reverses the direction.
 */
export function rotate(
  startRotation: number,
  center: Point,
  start: Point,
  pointer: Point,
  parent: Matrix,
  snap = false,
): number {
  const angle = (point: Point) => Math.atan2(point.y - center.y, point.x - center.x);
  let delta = ((angle(pointer) - angle(start)) * 180) / Math.PI;
  const [a, b, c, d] = parent;
  if (a * d - b * c < 0) delta = -delta;
  let next = normalizeDegrees(startRotation + delta);
  if (snap) next = normalizeDegrees(Math.round(next / 15) * 15);
  return Math.round(next * 100) / 100;
}

export const handles: Handle[] = [
  { hx: -1, hy: -1 }, { hx: 0, hy: -1 }, { hx: 1, hy: -1 }, { hx: 1, hy: 0 },
  { hx: 1, hy: 1 }, { hx: 0, hy: 1 }, { hx: -1, hy: 1 }, { hx: -1, hy: 0 },
];

/** Local position of a handle on a width×height box. */
export function handlePoint(handle: Handle, width: number, height: number): Point {
  return { x: ((handle.hx + 1) / 2) * width, y: ((handle.hy + 1) / 2) * height };
}
