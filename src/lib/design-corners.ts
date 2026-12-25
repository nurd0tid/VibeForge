// Corner radii as they are drawn: one radius for all corners or independent ones, clockwise from the top left.
export type Corners = [number, number, number, number];
type Rounded = { width: number; height: number; cornerRadius: number; cornerRadii?: Corners | null; cornerSmoothing?: number };

/** The four radii of a box grown by `spread`. Radii that do not fit along a side shrink together, as the engine does. */
export function cornersOf(node: Rounded, spread = 0): Corners {
  const smoothing = Math.min(1, Math.max(0, node.cornerSmoothing ?? 0));
  // Canvas has no native squircle primitive. Figma's smoothing expands the corner's shoulder;
  // using a slightly larger radius keeps the corner visually faithful while preserving editability.
  const radiusScale = 1 + smoothing * 0.5;
  const radii = (node.cornerRadii ?? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius]).map((radius) => (radius > 0 ? Math.max(0, radius * radiusScale + spread) : 0)) as Corners;
  const [a, b, c, d] = radii;
  const [width, height] = [Math.max(0, node.width + 2 * spread), Math.max(0, node.height + 2 * spread)];
  const fit = Math.min(1, ...[[width, a + b], [height, b + c], [width, c + d], [height, d + a]].flatMap(([side, sum]) => (sum > 0 ? [side / sum] : [])));
  return radii.map((radius) => radius * fit) as Corners;
}

/** Add the box of a frame or rectangle, grown by `spread`, to a canvas path. */
export function traceBox(path: Pick<CanvasPath, 'rect' | 'roundRect'>, node: Rounded, spread = 0) {
  const [width, height] = [Math.max(0, node.width + 2 * spread), Math.max(0, node.height + 2 * spread)];
  const corners = cornersOf(node, spread);
  if (corners.some((radius) => radius > 0)) path.roundRect(-spread, -spread, width, height, corners);
  else path.rect(-spread, -spread, width, height);
}
