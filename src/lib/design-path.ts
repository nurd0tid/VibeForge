// Vector path editing for Design Studio: anchors, Bézier handles, inserting and removing points, and keeping the
// layer's box around its anchors without moving the path on the canvas. Pure functions, shared by the canvas and tests.

export type PathPoint = { x: number; y: number; handleIn?: [number, number]; handleOut?: [number, number] };
type Point = { x: number; y: number };

const round = (value: number) => Math.round(value * 100) / 100;
const pair = (point: Point): [number, number] => [round(point.x), round(point.y)];

/** Number of segments in a path: one less than its anchors, plus the closing one. */
export const segmentCount = (path: PathPoint[], closed: boolean) => Math.max(0, path.length - 1 + (closed && path.length > 2 ? 1 : 0));

function controls(path: PathPoint[], index: number): [Point, Point, Point, Point] {
  const from = path[index];
  const to = path[(index + 1) % path.length];
  const c1 = from.handleOut ? { x: from.handleOut[0], y: from.handleOut[1] } : from;
  const c2 = to.handleIn ? { x: to.handleIn[0], y: to.handleIn[1] } : to;
  return [from, c1, c2, to];
}

function cubic([p0, p1, p2, p3]: [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

/** The point on the path nearest to `target`: its segment, the curve parameter and the distance. */
export function nearestOnPath(path: PathPoint[], closed: boolean, target: Point): { index: number; t: number; point: Point; distance: number } | undefined {
  let best: { index: number; t: number; point: Point; distance: number } | undefined;
  for (let index = 0; index < segmentCount(path, closed); index++) {
    const curve = controls(path, index);
    // A straight segment is measured linearly, matching how a point is inserted on it.
    const straight = !path[index].handleOut && !path[(index + 1) % path.length].handleIn;
    const at = (t: number) => straight ? { x: curve[0].x + (curve[3].x - curve[0].x) * t, y: curve[0].y + (curve[3].y - curve[0].y) * t } : cubic(curve, t);
    const consider = (t: number) => {
      const point = at(t);
      const distance = Math.hypot(point.x - target.x, point.y - target.y);
      if (!best || distance < best.distance) best = { index, t, point, distance };
    };
    for (let step = 0; step <= 64; step++) consider(step / 64);
    // Refine around the best sample of this segment.
    if (best?.index === index) {
      let [low, high] = [Math.max(0, best.t - 1 / 64), Math.min(1, best.t + 1 / 64)];
      for (let pass = 0; pass < 24; pass++) {
        const [a, b] = [low + (high - low) / 3, high - (high - low) / 3];
        const [da, db] = [at(a), at(b)].map((point) => Math.hypot(point.x - target.x, point.y - target.y));
        if (da < db) high = b; else low = a;
      }
      consider((low + high) / 2);
    }
  }
  return best;
}

/**
 * Insert an anchor on segment `index` at curve parameter `t`. A curved segment is split with de Casteljau's
 * construction, so the curve keeps its exact shape; a straight one gets a corner anchor.
 */
export function insertPoint(path: PathPoint[], index: number, t: number): { path: PathPoint[]; inserted: number } {
  const next = (index + 1) % path.length;
  const from = path[index];
  const to = path[next];
  const copy = path.map((point) => ({ ...point }));
  if (!from.handleOut && !to.handleIn) {
    const point = { x: round(from.x + (to.x - from.x) * t), y: round(from.y + (to.y - from.y) * t) };
    copy.splice(index + 1, 0, point);
    return { path: copy, inserted: index + 1 };
  }
  const [p0, p1, p2, p3] = controls(path, index);
  const lerp = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [q0, q1, q2] = [lerp(p0, p1), lerp(p1, p2), lerp(p2, p3)];
  const [r0, r1] = [lerp(q0, q1), lerp(q1, q2)];
  const s = lerp(r0, r1);
  copy[index] = { ...copy[index], handleOut: pair(q0) };
  copy[next] = { ...copy[next], handleIn: pair(q2) };
  const point: PathPoint = { x: round(s.x), y: round(s.y), handleIn: pair(r0), handleOut: pair(r1) };
  // The closing segment's new anchor goes at the end, after the last anchor.
  const at = next === 0 ? copy.length : index + 1;
  copy.splice(at, 0, point);
  return { path: copy, inserted: at };
}

/** Move an anchor with its handles. */
export function moveAnchor(path: PathPoint[], index: number, dx: number, dy: number): PathPoint[] {
  return path.map((point, at) => at !== index ? point : {
    x: round(point.x + dx), y: round(point.y + dy),
    ...(point.handleIn ? { handleIn: [round(point.handleIn[0] + dx), round(point.handleIn[1] + dy)] as [number, number] } : {}),
    ...(point.handleOut ? { handleOut: [round(point.handleOut[0] + dx), round(point.handleOut[1] + dy)] as [number, number] } : {}),
  });
}

/** Whether an anchor's two handles point in opposite directions (a smooth anchor), within a small tolerance. */
export function mirrored(point: PathPoint): boolean {
  if (!point.handleIn || !point.handleOut) return false;
  const [ax, ay] = [point.handleIn[0] - point.x, point.handleIn[1] - point.y];
  const [bx, by] = [point.handleOut[0] - point.x, point.handleOut[1] - point.y];
  const [la, lb] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
  if (la < 1e-6 || lb < 1e-6) return false;
  return (ax * bx + ay * by) / (la * lb) < -0.995;
}

/**
 * Move one handle of an anchor to `to`. On a smooth anchor the opposite handle follows: with `lengths` it mirrors
 * angle and length, otherwise angle only. `independent` (Alt while dragging) breaks the link and moves one handle.
 */
export function moveHandle(path: PathPoint[], index: number, which: 'in' | 'out', to: Point, options: { independent?: boolean; lengths?: boolean } = {}): PathPoint[] {
  return path.map((point, at) => {
    if (at !== index) return point;
    const own = which === 'in' ? 'handleIn' : 'handleOut';
    const other = which === 'in' ? 'handleOut' : 'handleIn';
    const next: PathPoint = { ...point, [own]: pair(to) };
    const opposite = point[other];
    if (!options.independent && opposite && mirrored(point)) {
      const [dx, dy] = [to.x - point.x, to.y - point.y];
      const length = Math.hypot(dx, dy);
      const keep = options.lengths ? length : Math.hypot(opposite[0] - point.x, opposite[1] - point.y);
      if (length > 1e-6) next[other] = pair({ x: point.x - (dx / length) * keep, y: point.y - (dy / length) * keep });
    }
    return next;
  });
}

/**
 * Double-clicking an anchor toggles it: a curved anchor becomes a corner (no handles); a corner becomes smooth,
 * with mirrored handles along the line between its neighbours, a third of the way to each.
 */
export function toggleSmooth(path: PathPoint[], closed: boolean, index: number): PathPoint[] {
  const point = path[index];
  if (point.handleIn || point.handleOut) return path.map((entry, at) => at === index ? { x: entry.x, y: entry.y } : entry);
  const previous = index > 0 ? path[index - 1] : closed ? path.at(-1)! : undefined;
  const following = index < path.length - 1 ? path[index + 1] : closed ? path[0] : undefined;
  const a = previous ?? point;
  const b = following ?? point;
  let [dx, dy] = [b.x - a.x, b.y - a.y];
  let length = Math.hypot(dx, dy);
  if (length < 1e-6) { [dx, dy, length] = [1, 0, 1]; }
  const [ux, uy] = [dx / length, dy / length];
  const back = previous ? Math.hypot(point.x - previous.x, point.y - previous.y) / 3 : 0;
  const ahead = following ? Math.hypot(following.x - point.x, following.y - point.y) / 3 : 0;
  const reach = Math.max(back, ahead, 1);
  return path.map((entry, at) => at !== index ? entry : {
    x: entry.x, y: entry.y,
    handleIn: pair({ x: entry.x - ux * (previous ? back || reach : reach), y: entry.y - uy * (previous ? back || reach : reach) }),
    handleOut: pair({ x: entry.x + ux * (following ? ahead || reach : reach), y: entry.y + uy * (following ? ahead || reach : reach) }),
  });
}

/** Remove an anchor. A path keeps at least two anchors; a closed path needs three, or it opens. */
export function removeAnchor(path: PathPoint[], closed: boolean, index: number): { path: PathPoint[]; closed: boolean } | undefined {
  if (path.length <= 2) return undefined;
  const next = path.filter((_, at) => at !== index);
  return { path: next, closed: closed && next.length > 2 };
}

/**
 * Fit a layer's box to its anchors. Returns the path relative to the new box, the box size, and how far the box's
 * position (in its parent) moves so the path stays where it is on the canvas, whatever the layer's rotation and flip.
 */
export function fitPath(path: PathPoint[], box: { width: number; height: number; rotation: number; flipX: boolean; flipY: boolean }): { path: PathPoint[]; width: number; height: number; dx: number; dy: number } {
  const xs = path.map((point) => point.x);
  const ys = path.map((point) => point.y);
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [round(Math.max(...xs) - minX), round(Math.max(...ys) - minY)];
  const shift = ([x, y]: [number, number]): [number, number] => [round(x - minX), round(y - minY)];
  const fitted = path.map((point) => ({
    x: round(point.x - minX), y: round(point.y - minY),
    ...(point.handleIn ? { handleIn: shift(point.handleIn) } : {}),
    ...(point.handleOut ? { handleOut: shift(point.handleOut) } : {}),
  }));
  // The layer's local matrix turns about the box center: keep M'(p - min) = M(p) for every point p.
  const radians = (box.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const [sx, sy] = [box.flipX ? -1 : 1, box.flipY ? -1 : 1];
  const linear = (x: number, y: number) => ({ x: cos * sx * x - sin * sy * y, y: sin * sx * x + cos * sy * y });
  const [cx, cy, nx, ny] = [box.width / 2, box.height / 2, width / 2, height / 2];
  const turned = linear(nx - cx + minX, ny - cy + minY);
  return { path: fitted, width, height, dx: round(cx - nx + turned.x), dy: round(cy - ny + turned.y) };
}

/** A hand-drawn stroke as a smooth open path: points within `tolerance` of the line are dropped, the rest become smooth anchors. */
export function smoothStroke(points: Point[], tolerance: number): PathPoint[] {
  const keep = new Set([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const [a, b] = [points[from], points[to]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let [far, farthest] = [tolerance, -1];
    for (let index = from + 1; index < to; index++) {
      const point = points[index];
      const distance = length ? Math.abs((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) / length : Math.hypot(point.x - a.x, point.y - a.y);
      if (distance > far) [far, farthest] = [distance, index];
    }
    if (farthest > 0) { keep.add(farthest); stack.push([from, farthest], [farthest, to]); }
  }
  const anchors = [...keep].sort((left, right) => left - right).map((index) => points[index]);
  return anchors.map((point, index) => {
    const [before, after] = [anchors[index - 1], anchors[index + 1]];
    const at = { x: round(point.x), y: round(point.y) };
    if (!before || !after) return at;
    // The tangent follows the neighbors; each handle reaches a third of the way to its own neighbor.
    const span = Math.hypot(after.x - before.x, after.y - before.y) || 1;
    const [tx, ty] = [(after.x - before.x) / span, (after.y - before.y) / span];
    const [back, ahead] = [Math.hypot(point.x - before.x, point.y - before.y) / 3, Math.hypot(after.x - point.x, after.y - point.y) / 3];
    return { ...at, handleIn: pair({ x: point.x - tx * back, y: point.y - ty * back }), handleOut: pair({ x: point.x + tx * ahead, y: point.y + ty * ahead }) };
  });
}
