// Paints a list of layers in order, drawing faded, blended, blurred and masked containers as one picture each.
import { compositing, type Composite } from '@/lib/design-compositing';
import { traceBox } from '@/lib/design-corners';
import { apply } from '@/lib/design-geometry';
import type { DesignNode, Matrix } from './client';
import { clipToMask, compositeFor, paintNode, paintSoftMasked, paintWireframeNode, releaseScratch, scratchCanvas, type Backdrop, type ImageSource, type SoftMask } from './paint';
import { textOverflow } from './text-fit';

type Context = CanvasRenderingContext2D;
type Box = { left: number; top: number; right: number; bottom: number };
type Target = { context: Context; left: number; top: number };
type Open = Target & { composite: Composite; width: number; height: number };

/** The clipping frames around a layer, outermost first. */
export function clipChain(byId: ReadonlyMap<string, DesignNode>, node: DesignNode): DesignNode[] {
  const chain: DesignNode[] = [];
  for (let frame = node.clipId ? byId.get(node.clipId) : undefined; frame; frame = frame.clipId ? byId.get(frame.clipId) : undefined) chain.unshift(frame);
  return chain;
}

/** The mask layers a layer shows through. */
export const masksOf = (byId: ReadonlyMap<string, DesignNode>, node: DesignNode): DesignNode[] => (node.maskIds ?? []).flatMap((id) => byId.get(id) ?? []);

/** The clips and masks that apply to a layer inside the picture it is drawn into; the rest apply to that picture. */
export function within(byId: ReadonlyMap<string, DesignNode>, node: DesignNode, holder: DesignNode | undefined) {
  const outerClips = new Set(holder ? clipChain(byId, holder).map((frame) => frame.id) : []);
  const outerMasks = new Set(holder?.maskIds ?? []);
  return { clips: clipChain(byId, node).filter((frame) => !outerClips.has(frame.id)), masks: masksOf(byId, node).filter((mask) => !outerMasks.has(mask.id)) };
}

/** How far a layer's paint reaches past its box, in its own units. */
export function paintReach(node: DesignNode) {
  const shadows = Math.max(0, ...(node.shadows ?? []).map((shadow) => Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 2 + Math.abs(shadow.spread ?? 0)));
  // A mitered corner reaches up to ten half stroke widths; an arrowhead is at most four widths.
  return shadows + (node.stroke ? Math.max(8, node.strokeWidth * 5) : 0) + (node.blur ?? 0) * 3 + textOverflow(node) + 2;
}

const scaleOf = ([a, b, c, d]: Matrix) => Math.sqrt(Math.abs(a * d - b * c));

export type PaintLayers = {
  /** Device pixels of a layer's box: its transform on the target canvas. */
  matrixOf: (node: DesignNode) => Matrix;
  scale: number;
  images: ReadonlyMap<string, ImageSource>;
  /** Draw layer paths and text glyph contours without fills, images, or effects. */
  wireframe?: boolean;
  /** Paint only this layer and what it holds; opacity, clips and masks around it do not apply. */
  rootId?: string;
  /** Layers outside the view, left out. */
  skip?: (node: DesignNode) => boolean;
  /** The layer as it is painted, when that differs from the list (text being typed, a path being edited). */
  shown?: (node: DesignNode) => DesignNode;
  /** Called after each layer with the target canvas, to add marks of the editor. */
  after?: (node: DesignNode, context: Context) => void;
};

export function paintLayers(context: Context, nodes: readonly DesignNode[], options: PaintLayers) {
  const { matrixOf, scale, images, rootId, skip, shown = (node) => node, after, wireframe = false } = options;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inside = (node: DesignNode) => {
    if (!rootId) return true;
    for (let current: DesignNode | undefined = node; current; current = current.parentId ? byId.get(current.parentId) : undefined) if (current.id === rootId) return true;
    return false;
  };
  const plan = compositing(nodes, { rootId, single: true });
  const painted = nodes.filter((node) => node.alpha > 0 && inside(node) && !skip?.(node));
  const root: Target = { context, left: 0, top: 0 };
  const bounds = new Map<string, Box>();
  const { width: fullWidth, height: fullHeight } = context.canvas;
  for (const node of painted) {
    const chain = plan.within(node);
    if (!chain.length || node.kind === 'group' || node.isMask || node.operand) continue;
    const live = shown(node);
    const matrix = matrixOf(node);
    let reach = paintReach(live);
    const corners = [[-reach, -reach], [live.width + reach, -reach], [-reach, live.height + reach], [live.width + reach, live.height + reach]].map(([x, y]) => apply(matrix, { x, y }));
    const box = { left: Math.min(...corners.map((c) => c.x)), top: Math.min(...corners.map((c) => c.y)), right: Math.max(...corners.map((c) => c.x)), bottom: Math.max(...corners.map((c) => c.y)) };
    reach = 0;
    for (const { node: holder, blur } of [...chain].reverse()) {
      // A picture holds its content unblurred; the ones around it hold the blurred result.
      const known = bounds.get(holder.id);
      const grown = { left: box.left - reach, top: box.top - reach, right: box.right + reach, bottom: box.bottom + reach };
      bounds.set(holder.id, known ? { left: Math.min(known.left, grown.left), top: Math.min(known.top, grown.top), right: Math.max(known.right, grown.right), bottom: Math.max(known.bottom, grown.bottom) } : grown);
      reach += blur * 3 * scaleOf(matrixOf(holder));
    }
  }

  const place = (target: Target, matrix: Matrix) => target.context.setTransform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - target.left, matrix[5] - target.top);
  /** Draw with the clips and masks of a layer that apply inside its target. */
  const restricted = (target: Target, node: DesignNode, holder: DesignNode | undefined, matrix: Matrix | undefined, blend: GlobalCompositeOperation, alpha: number, draw: (to: Context) => void) => {
    const { clips, masks } = node.id === rootId ? { clips: [], masks: [] } : within(byId, node, holder);
    target.context.save();
    for (const frame of clips.filter(inside)) {
      place(target, matrixOf(frame));
      target.context.beginPath();
      traceBox(target.context, frame);
      target.context.clip();
    }
    const soft: SoftMask[] = [];
    for (const mask of masks.filter(inside)) {
      place(target, matrixOf(mask));
      if (mask.maskType) soft.push({ mask: { ...mask, alpha: plan.opacity(mask) }, transform: target.context.getTransform() });
      else clipToMask(target.context, mask);
    }
    if (matrix) place(target, matrix); else target.context.setTransform(1, 0, 0, 1, 0, 0);
    target.context.globalAlpha = alpha;
    target.context.globalCompositeOperation = blend;
    if (soft.length) paintSoftMasked(target.context, soft, scale, images, draw);
    else draw(target.context);
    target.context.restore();
  };

  const stack: Open[] = [];
  const top = (): Target => stack.at(-1) ?? root;
  const holderOf = (chain: Composite[], composite: Composite) => chain[chain.indexOf(composite) - 1]?.node;
  const close = () => {
    const done = stack.pop()!;
    const { composite, width, height } = done;
    if (width <= 0 || height <= 0) return;
    const target = top();
    const blur = composite.blur * scaleOf(matrixOf(composite.node));
    restricted(target, composite.node, holderOf(plan.within(composite.node), composite), undefined, compositeFor(composite.blend), composite.opacity, (to) => {
      const { a, d, e, f } = to.getTransform();
      to.save();
      // A soft mask draws into a smaller canvas of its own, shifted by its transform.
      to.setTransform(a, 0, 0, d, e, f);
      if (blur > 0) to.filter = `blur(${blur}px)`;
      to.drawImage(done.context.canvas, 0, 0, width, height, done.left - target.left, done.top - target.top, width, height);
      to.restore();
    });
  };
  const open = (composite: Composite) => {
    const box = bounds.get(composite.node.id);
    const margin = Math.ceil(composite.blur * 3 * scaleOf(matrixOf(composite.node)));
    const outer = stack.at(-1);
    const limit = outer ? { left: outer.left, top: outer.top, right: outer.left + outer.width, bottom: outer.top + outer.height } : { left: 0, top: 0, right: fullWidth, bottom: fullHeight };
    const left = Math.floor(Math.max(box?.left ?? 0, limit.left - margin));
    const topEdge = Math.floor(Math.max(box?.top ?? 0, limit.top - margin));
    const width = Math.ceil(Math.min(box?.right ?? 0, limit.right + margin)) - left;
    const height = Math.ceil(Math.min(box?.bottom ?? 0, limit.bottom + margin)) - topEdge;
    const layer = scratchCanvas(2 + stack.length, Math.max(1, width), Math.max(1, height));
    if (layer) stack.push({ composite, context: layer, left, top: topEdge, width, height });
    return Boolean(layer);
  };

  for (const node of painted) {
    const chain = plan.within(node);
    while (stack.length && chain[stack.length - 1]?.node !== stack.at(-1)!.composite.node) close();
    while (stack.length < chain.length) if (!open(chain[stack.length])) break;
    const target = top();
    const self = chain.at(-1)?.node === node;
    const live = shown(node);
    if (!stack.length || stack.at(-1)!.width > 0 && stack.at(-1)!.height > 0) {
      const backdrop: Backdrop[] = [root, ...stack].map((entry) => ({ canvas: entry.context.canvas, x: entry.left - target.left, y: entry.top - target.top }));
      const blend = self ? 'source-over' : compositeFor(node.blendMode);
      restricted(target, node, self ? node : chain.at(-1)?.node, matrixOf(node), blend, self ? 1 : plan.opacity(node), (to) =>
        wireframe ? paintWireframeNode(to, live, scale) : paintNode(to, live, scale, images, { blend: 'normal', blur: self ? 0 : node.blur ?? 0, ...(to === target.context ? { backdrop } : {}) }));
    }
    if (after) {
      context.save();
      place(root, matrixOf(node));
      context.globalAlpha = 1;
      after(node, context);
      context.restore();
    }
  }
  while (stack.length) close();
  if (rootId) releaseScratch();
}
