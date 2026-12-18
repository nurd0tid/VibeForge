/** Where a picture of the scene, taken at one view, lands when it is shown at another, and what it leaves uncovered. */
export type SceneView = { x: number; y: number; scale: number };
export type Area = { x: number; y: number; width: number; height: number };

/** `areas` are the parts of the window (in its own points) the picture does not reach, without overlap. */
export function reuse(taken: SceneView, now: SceneView, size: { width: number; height: number }) {
  const zoom = now.scale / taken.scale;
  const x = now.x - taken.x * zoom, y = now.y - taken.y * zoom;
  const clamp = (value: number, most: number) => Math.min(most, Math.max(0, value));
  const [left, right] = [clamp(x, size.width), clamp(x + size.width * zoom, size.width)];
  const [top, bottom] = [clamp(y, size.height), clamp(y + size.height * zoom, size.height)];
  const areas: Area[] = [
    { x: 0, y: 0, width: size.width, height: top },
    { x: 0, y: bottom, width: size.width, height: size.height - bottom },
    { x: 0, y: top, width: left, height: bottom - top },
    { x: right, y: top, width: size.width - right, height: bottom - top },
  ].filter((area) => area.width > 0 && area.height > 0);
  const open = areas.reduce((sum, area) => sum + area.width * area.height, 0) / (size.width * size.height);
  return { x, y, zoom, areas, open };
}

/** Whether the picture can stand in while the view moves: not shrunk into a speck, and most of the window covered. */
export const canStandIn = ({ zoom, open }: { zoom: number; open: number }) => zoom >= 0.4 && open <= 0.35;
