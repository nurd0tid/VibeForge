import type { DesignNode } from './client';
import type { SceneView } from '@/lib/design-scene-view';

/**
 * Pictures of a heavy scene, so that moving the view, dragging a layer or pointing at one does not paint thousands of
 * unchanged layers again for every frame. They are only a shortcut for the canvas: the scene is always painted from
 * the design, and painted again as soon as the view rests or anything in it changes.
 */
type Picture = { context: CanvasRenderingContext2D; key: unknown[]; view: SceneView };
/**
 * `wide` is an earlier picture of more of the scene, for the edges that open when zooming out again. `ground` is the
 * scene without the dragged layers; `below` and `above` are all that lies under and over them.
 */
type Slot = 'scene' | 'wide' | 'ground' | 'below' | 'above';

let fonts = 0;
if (typeof document !== 'undefined') document.fonts?.addEventListener('loadingdone', () => { fonts++; });
/** Changes when a font arrives, which changes how texts are drawn. */
export const fontEpoch = () => fonts;

/** A part of the window a layer can paint in. */
export type Reach = { left: number; top: number; right: number; bottom: number };
const same = (left: readonly unknown[], right: readonly unknown[]) => left.length === right.length && left.every((value, index) => value === right[index]);

/** A scene with this many layers in view, or one that takes this long (ms) to paint, is worth keeping. */
const many = 60, slow = 8;

export class SceneCache {
  private pictures: Partial<Record<Slot, Picture>> = {};
  /** The scene was expensive the last time it was painted. */
  heavy = false;
  /** The view has rested: paint it sharply now. */
  rested = false;

  constructor(readonly software: boolean) {}

  private boxes?: { key: unknown[]; of: Map<DesignNode, Reach> };
  /** Where layers can paint, kept for as long as the design and the view stay as they are. */
  reaches(key: unknown[]) {
    if (!this.boxes || !same(this.boxes.key, key)) this.boxes = { key, of: new Map() };
    return this.boxes.of;
  }

  note(layers: number, ms: number) {
    this.heavy = layers >= many || ms > slow;
    // The wide picture stays: zooming out from a few layers leads back to many.
    if (!this.heavy) this.drop('scene', 'ground', 'below', 'above');
  }

  /** The picture taken with exactly these inputs, unless the graphics process dropped it. */
  get(slot: Slot, key: unknown[]): Picture | undefined {
    const picture = this.pictures[slot];
    return picture && same(picture.key, key) && !picture.context.isContextLost?.() ? picture : undefined;
  }

  /** An empty canvas for a new picture, or nothing when the browser gives none. */
  take(slot: Slot, key: unknown[], view: SceneView, width: number, height: number): Picture | undefined {
    let context = this.pictures[slot]?.context;
    if (!context || context.isContextLost?.()) context = document.createElement('canvas').getContext('2d', { willReadFrequently: this.software }) ?? undefined;
    if (!context) return undefined;
    if (context.canvas.width !== width || context.canvas.height !== height) {
      context.canvas.width = width;
      context.canvas.height = height;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, width, height);
    return this.pictures[slot] = { context, key, view: { x: view.x, y: view.y, scale: view.scale } };
  }

  /** Before a new picture of the whole view is taken: keep the old one when it shows more of the scene. */
  widen(key: unknown[], view: SceneView) {
    const [old, wide] = [this.get('scene', key), this.get('wide', key)];
    if (old && old.view.scale < view.scale * 0.8 && (!wide || old.view.scale <= wide.view.scale)) {
      [this.pictures.scene, this.pictures.wide] = [this.pictures.wide, old];
    } else if (!wide || wide.view.scale >= view.scale) this.drop('wide');
  }

  drop(...slots: Slot[]) {
    for (const slot of slots.length ? slots : ['scene', 'wide', 'ground', 'below', 'above'] as const) {
      const picture = this.pictures[slot];
      if (picture) picture.context.canvas.width = picture.context.canvas.height = 0;
      delete this.pictures[slot];
    }
  }
}

const mixing = new WeakMap<readonly DesignNode[], boolean>();
/**
 * The run of layers that a drag moves, when everything before and after it can be drawn as two still pictures: no
 * layer mixes with what is under it, no moved layer masks another, and no faded or masked container is cut in two.
 */
export function movingRun(nodes: readonly DesignNode[], byId: ReadonlyMap<string, DesignNode>, moving: ReadonlySet<string>): { first: number; last: number } | undefined {
  let mixes = mixing.get(nodes);
  if (mixes === undefined) mixing.set(nodes, mixes = nodes.some((node) => node.alpha > 0 && ((node.blendMode ?? 'normal') !== 'normal' || node.backgroundBlur)));
  if (mixes) return undefined;
  let first = -1, last = -1;
  for (const [index, node] of nodes.entries()) {
    if (!moving.has(node.id)) continue;
    if (node.isMask) return undefined;
    if (first < 0) first = index;
    last = index;
    if (node.parentId && moving.has(node.parentId)) continue;
    for (let holder = node.parentId ? byId.get(node.parentId) : undefined; holder; holder = holder.parentId ? byId.get(holder.parentId) : undefined) {
      if (holder.opacity < 1 || holder.blur || holder.maskIds?.length) return undefined;
    }
  }
  return first < 0 ? undefined : { first, last };
}
