import type { BlendMode, DesignNode } from '../features/design/client';

/**
 * A layer that is drawn as one picture before it meets what is under it: a frame or group whose opacity, blend mode,
 * blur or soft mask applies to everything in it together, so overlapping children do not show through each other.
 */
export type Composite = { node: DesignNode; opacity: number; blend: BlendMode; blur: number };

export type Compositing = {
  /** The pictures a layer is drawn into, outermost first; its own last when it is one. */
  within: (node: DesignNode) => Composite[];
  /** A layer's own opacity, without its containers'. */
  opacity: (node: DesignNode) => number;
};

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** How many times a layer paints over itself: fills, image, stroke and shadows. */
function parts(node: DesignNode) {
  if (node.kind === 'text') return 1;
  return Number(Boolean(node.fill || node.gradient)) + Number(Boolean(node.assetId)) + (node.extraFills ?? []).filter((paint) => !paint.hidden).length
    + Number(Boolean(node.stroke && node.strokeWidth > 0)) + (node.shadows?.length ?? 0);
}

/**
 * Which layers of a scene are drawn as one picture. `nodes` are in paint order with parents first; with `rootId` only
 * that layer and what it holds are considered. `single` also includes layers without children that paint over
 * themselves, such as a shape with a fill and a stroke.
 */
export function compositing(nodes: readonly DesignNode[], { rootId, single = false }: { rootId?: string; single?: boolean } = {}): Compositing {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const holds = new Set<string>();
  for (const node of nodes) if (node.parentId && node.alpha > 0 && !node.isMask && !node.operand && node.kind !== 'slice') holds.add(node.parentId);
  const opacity = (node: DesignNode) => {
    // Alpha is the product down the tree, and what a running transition changes, so the own share is read from it.
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    return clamp(parent && parent.alpha > 0 ? node.alpha / parent.alpha : node.alpha);
  };
  const known = new Map<string, Composite[]>();
  const within = (node: DesignNode): Composite[] => {
    const seen = known.get(node.id);
    if (seen) return seen;
    const parent = node.id !== rootId && node.parentId ? byId.get(node.parentId) : undefined;
    const outer = parent ? within(parent) : [];
    const own: Composite = { node, opacity: opacity(node), blend: node.blendMode ?? 'normal', blur: node.blur ?? 0 };
    const effect = own.opacity < 0.9995 || own.blend !== 'normal' || own.blur > 0;
    const softMask = holds.has(node.id) && node.id !== rootId && (node.maskIds ?? []).some((id) => byId.get(id)?.maskType && !parent?.maskIds?.includes(id));
    const is = !node.isMask && !node.operand && ((holds.has(node.id) && (effect || softMask)) || (single && effect && !holds.has(node.id) && parts(node) > 1));
    const result = is ? [...outer, own] : outer;
    known.set(node.id, result);
    return result;
  };
  return { within, opacity };
}
