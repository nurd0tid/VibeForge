// Multi-layer selection: selection changes, and commands planned as one transaction.
// Single-layer commands stay in design-commands.ts; this module handles two or more layers,
// alignment and distribution (single or multiple), marquee and Select all.
import { apply, identity, invert, localDelta, type Matrix, type Point } from './design-geometry.ts';
import { siblingsOf, type AlignCommand, type CommandNode, type DesignCommand } from './design-commands.ts';

export type SelectionNode = CommandNode & { width: number; height: number; rotation: number; matrix: Matrix; interactive?: boolean };
export type SelectionPlan = { operations?: Record<string, unknown>[]; select?: string[]; rename?: string };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };


const round = (value: number) => Math.round(value * 100) / 100;

/** World-space axis-aligned bounds of a layer's transformed box. */
export function boundsOf(node: Pick<SelectionNode, 'matrix' | 'width' | 'height'>): Bounds {
  const corners = [[0, 0], [node.width, 0], [0, node.height], [node.width, node.height]].map(([x, y]) => apply(node.matrix, { x, y }));
  return {
    minX: Math.min(...corners.map((c) => c.x)), minY: Math.min(...corners.map((c) => c.y)),
    maxX: Math.max(...corners.map((c) => c.x)), maxY: Math.max(...corners.map((c) => c.y)),
  };
}

export function unionBounds(list: Bounds[]): Bounds | undefined {
  if (!list.length) return undefined;
  return {
    minX: Math.min(...list.map((b) => b.minX)), minY: Math.min(...list.map((b) => b.minY)),
    maxX: Math.max(...list.map((b) => b.maxX)), maxY: Math.max(...list.map((b) => b.maxY)),
  };
}

/** Selected layers without a selected ancestor, in paint order. Commands act on these. */
export function selectionRoots<T extends CommandNode>(nodes: T[], ids: string[]): T[] {
  const chosen = new Set(ids);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const hasSelectedAncestor = (node: T) => {
    for (let parent = node.parentId ? byId.get(node.parentId) : undefined; parent; parent = parent.parentId ? byId.get(parent.parentId) : undefined) {
      if (chosen.has(parent.id)) return true;
    }
    return false;
  };
  return nodes.filter((node) => chosen.has(node.id) && !hasSelectedAncestor(node));
}

/** Shift- or Cmd-click on a layer: add it, or remove it when already selected. The last entry is primary. */
export function toggleInSelection(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

/** Shift-click in the layer list: select the visible rows between the anchor and the clicked row. */
export function rangeInRows(rowIds: string[], anchor: string | undefined, id: string): string[] {
  const from = anchor ? rowIds.indexOf(anchor) : -1;
  const to = rowIds.indexOf(id);
  if (from < 0 || to < 0) return [id];
  const range = rowIds.slice(Math.min(from, to), Math.max(from, to) + 1);
  return from <= to ? range : range.reverse();
}

/** Select all: the siblings of the primary layer, or every top-level layer of the page. */
export function selectAll(nodes: CommandNode[], ids: string[]): string[] {
  const primary = nodes.find((node) => node.id === ids.at(-1));
  const parent = primary?.parentId ?? null;
  return nodes.filter((node) => (node.parentId ?? null) === parent).map((node) => node.id);
}

/** Marquee from empty canvas: top-level, selectable layers whose bounds touch the rectangle. */
export function marqueeSelection(nodes: SelectionNode[], start: Point, end: Point): string[] {
  const area = { minX: Math.min(start.x, end.x), minY: Math.min(start.y, end.y), maxX: Math.max(start.x, end.x), maxY: Math.max(start.y, end.y) };
  return nodes.filter((node) => !node.parentId && node.interactive !== false).filter((node) => {
    const box = boundsOf(node);
    return box.maxX >= area.minX && box.minX <= area.maxX && box.maxY >= area.minY && box.minY <= area.maxY;
  }).map((node) => node.id);
}

function parentOf(nodes: SelectionNode[], node: SelectionNode) {
  return nodes.find((candidate) => candidate.id === node.parentId);
}

/** Move a layer by a world-space delta, expressed in its parent's coordinates. */
function moveBy(nodes: SelectionNode[], node: SelectionNode, world: Point, extra: Record<string, unknown> = {}) {
  const parent = parentOf(nodes, node);
  const delta = localDelta(parent?.matrix ?? identity, world);
  return {
    type: 'updateNode', id: node.id,
    patch: { x: round(node.x - (parent?.x ?? 0) + delta.x), y: round(node.y - (parent?.y ?? 0) + delta.y), ...extra },
  };
}

/** Drag-move the selection by a world-space delta. Locked layers stay in place. */
export function planMove(nodes: SelectionNode[], ids: string[], world: Point): SelectionPlan | undefined {
  const movable = selectionRoots(nodes, ids).filter((node) => !node.locked);
  if (!movable.length || (world.x === 0 && world.y === 0)) return undefined;
  return { operations: movable.map((node) => moveBy(nodes, node, world)) };
}

/**
 * Align or distribute. Two or more layers align to their combined bounds; a single layer
 * aligns inside its parent frame. Distribution needs three layers and evens the gaps.
 */
export function planAlign(command: AlignCommand, nodes: SelectionNode[], ids: string[]): SelectionPlan | undefined {
  const roots = selectionRoots(nodes, ids).filter((node) => !node.locked);
  if (!roots.length) return undefined;
  const boxes = new Map(roots.map((node) => [node.id, boundsOf(node)]));
  let target: Bounds | undefined;
  if (roots.length === 1 && ids.length === 1) {
    const parent = parentOf(nodes, roots[0]);
    if (!parent) return undefined;
    target = boundsOf(parent);
  } else target = unionBounds([...boxes.values()]);
  if (!target) return undefined;
  const operations: Record<string, unknown>[] = [];
  const push = (node: SelectionNode, dx: number, dy: number) => {
    if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) operations.push(moveBy(nodes, node, { x: dx, y: dy }));
  };
  if (command === 'distributeHorizontal' || command === 'distributeVertical') {
    if (roots.length < 3) return undefined;
    const horizontal = command === 'distributeHorizontal';
    const min = (box: Bounds) => (horizontal ? box.minX : box.minY);
    const size = (box: Bounds) => (horizontal ? box.maxX - box.minX : box.maxY - box.minY);
    const ordered = [...roots].sort((a, b) => min(boxes.get(a.id)!) - min(boxes.get(b.id)!));
    const span = (horizontal ? target.maxX - target.minX : target.maxY - target.minY);
    const gap = (span - ordered.reduce((sum, node) => sum + size(boxes.get(node.id)!), 0)) / (ordered.length - 1);
    let cursor = min(boxes.get(ordered[0].id)!);
    for (const node of ordered) {
      const box = boxes.get(node.id)!;
      const delta = cursor - min(box);
      push(node, horizontal ? delta : 0, horizontal ? 0 : delta);
      cursor += size(box) + gap;
    }
  } else {
    for (const node of roots) {
      const box = boxes.get(node.id)!;
      const dx = {
        alignLeft: target.minX - box.minX, alignRight: target.maxX - box.maxX,
        alignHorizontalCenter: (target.minX + target.maxX) / 2 - (box.minX + box.maxX) / 2,
      }[command as 'alignLeft'] ?? 0;
      const dy = {
        alignTop: target.minY - box.minY, alignBottom: target.maxY - box.maxY,
        alignVerticalCenter: (target.minY + target.maxY) / 2 - (box.minY + box.maxY) / 2,
      }[command as 'alignTop'] ?? 0;
      push(node, dx, dy);
    }
  }
  return operations.length ? { operations } : undefined;
}

/** Reorder selected siblings as a block, emitting moves that reach the final order. */
function stackingMoves(nodes: SelectionNode[], roots: SelectionNode[], command: DesignCommand): Record<string, unknown>[] {
  const operations: Record<string, unknown>[] = [];
  const groups = new Map<string, SelectionNode[]>();
  for (const node of roots.filter((entry) => !entry.locked)) {
    const key = `${node.pageId}\u0000${node.parentId ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), node]);
  }
  for (const group of groups.values()) {
    const chosen = new Set(group.map((node) => node.id));
    const current = siblingsOf(nodes, group[0]).map((node) => node.id);
    let order = [...current];
    if (command === 'bringToFront') order = [...order.filter((id) => !chosen.has(id)), ...order.filter((id) => chosen.has(id))];
    else if (command === 'sendToBack') order = [...order.filter((id) => chosen.has(id)), ...order.filter((id) => !chosen.has(id))];
    else if (command === 'bringForward') {
      for (let index = order.length - 2; index >= 0; index--) {
        if (chosen.has(order[index]) && !chosen.has(order[index + 1])) [order[index], order[index + 1]] = [order[index + 1], order[index]];
      }
    } else if (command === 'sendBackward') {
      for (let index = 1; index < order.length; index++) {
        if (chosen.has(order[index]) && !chosen.has(order[index - 1])) [order[index], order[index - 1]] = [order[index - 1], order[index]];
      }
    }
    const working = [...current];
    order.forEach((id, index) => {
      if (working[index] === id) return;
      working.splice(working.indexOf(id), 1);
      working.splice(index, 0, id);
      operations.push({ type: 'moveNode', id, pageId: group[0].pageId, parentId: group[0].parentId ?? null, index });
    });
  }
  return operations;
}

/**
 * Group the selection. Layers must share one parent; the group takes the place of the
 * top-most of them and keeps their order and canvas positions.
 */
export function planGroup(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  const parent = roots[0].parentId ?? null;
  if (roots.some((node) => (node.parentId ?? null) !== parent)) return { error: 'Only layers inside the same frame or group can be grouped together.' };
  return { operations: [{ type: 'groupNodes', id: newId, ids: roots.map((node) => node.id), name: 'Group' }], select: [newId] };
}

const operandKinds = ['rectangle', 'ellipse', 'polygon', 'star', 'vector', 'line', 'boolean', 'group', 'text'];

/**
 * Boolean operation on the selection: sibling shapes become the operands of a new boolean layer, bottom operand
 * first. On one selected boolean layer it changes the operation instead.
 */
export function planBoolean(nodes: SelectionNode[], ids: string[], operation: 'union' | 'subtract' | 'intersect' | 'exclude', newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (roots.length === 1 && roots[0].kind === 'boolean') return { operations: [{ type: 'updateNode', id: roots[0].id, patch: { booleanOperation: operation } }], select: [roots[0].id] };
  if (roots.length < 2) return { error: 'Select two or more shapes for a boolean operation.' };
  if (roots.some((node) => (node.parentId ?? null) !== (roots[0].parentId ?? null))) return { error: 'Only layers inside the same frame or group can be combined.' };
  if (roots.some((node) => !operandKinds.includes(node.kind) || node.mainId)) return { error: 'Boolean operations combine shapes, vectors, text and groups.' };
  if (roots.some((node) => node.rotation || node.flipX || node.flipY)) return { error: 'Rotated or flipped layers cannot be combined yet; flatten them first.' };
  const name = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' }[operation];
  return { operations: [{ type: 'groupNodes', id: newId, ids: roots.map((node) => node.id), name, operation }], select: [newId] };
}

/** Flatten: one layer becomes a vector; several become one vector of their union. */
export function planFlatten(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  if (roots.length === 1) {
    if (!['rectangle', 'ellipse', 'polygon', 'star', 'vector', 'boolean', 'line', 'group'].includes(roots[0].kind) || roots[0].mainId) return { error: 'Only shapes, vectors, boolean layers and groups can be flattened.' };
    return { operations: [{ type: 'flatten', id: roots[0].id }], select: [roots[0].id] };
  }
  const plan = planBoolean(nodes, ids, 'union', newId);
  if (!plan || 'error' in plan) return plan;
  return { operations: [...plan.operations!, { type: 'flatten', id: newId }], select: [newId] };
}

/** Outline stroke: each selected layer with a stroke gets a filled vector of its stroke. */
export function planOutlineStroke(nodes: SelectionNode[], ids: string[], newIds: string[]): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids).filter((node) => (node as SelectionNode & { stroke?: string | null; strokeWidth?: number }).stroke && ((node as SelectionNode & { strokeWidth?: number }).strokeWidth ?? 0) > 0);
  if (!roots.length) return { error: 'Select a layer with a stroke to outline it.' };
  if (roots.some((node) => node.mainId)) return { error: 'Layers inside an instance follow their main component.' };
  return { operations: roots.map((node, index) => ({ type: 'outlineStroke', id: node.id, newId: newIds[index] })), select: roots.map((_, index) => newIds[index]) };
}

/**
 * Use as mask: one layer toggles its mask; several are grouped and the bottom one masks the others, as in the
 * reference editor.
 */
export function planMask(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  const maskable = (node: SelectionNode) => !['group', 'section', 'componentSet'].includes(node.kind) && !node.mainId;
  if (roots.length === 1) {
    const node = roots[0] as SelectionNode & { isMask?: boolean };
    if (!maskable(node)) return { error: 'Groups and sections cannot be masks.' };
    return { operations: [{ type: 'updateNode', id: node.id, patch: { isMask: !node.isMask } }], select: [node.id] };
  }
  if (!maskable(roots[0])) return { error: 'The bottom layer of the selection becomes the mask; it cannot be a group or section.' };
  const group = planGroup(nodes, ids, newId);
  if (!group || 'error' in group) return group;
  return { operations: [...group.operations!, { type: 'updateNode', id: newId, patch: { name: 'Mask group' } }, { type: 'updateNode', id: roots[0].id, patch: { isMask: true } }], select: [newId] };
}

/** Combine main components with the same parent into a variant set. */
export function planVariants(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  if (roots.some((node) => node.kind !== 'component')) return { error: 'Only main components can be combined as variants.' };
  if (roots.some((node) => (node.parentId ?? null) !== (roots[0].parentId ?? null))) return { error: 'Components to combine must be inside the same frame or on the page.' };
  const parent = nodes.find((node) => node.id === roots[0].parentId);
  if (parent?.kind === 'componentSet') return { error: 'These components are already variants.' };
  return { operations: [{ type: 'combineAsVariants', id: newId, ids: roots.map((node) => node.id), name: roots[0].name.split('=')[0].trim() || 'Component' }], select: [newId] };
}

/**
 * Frame selection: wrap sibling layers in a new frame fitted to their visual bounds,
 * placed where the top-most of them was. Every layer keeps its canvas position.
 */
export function planFrameSelection(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  const parentId = roots[0].parentId ?? null;
  if (roots.some((node) => (node.parentId ?? null) !== parentId)) return { error: 'Only layers inside the same frame or group can be framed together.' };
  const parent = nodes.find((node) => node.id === parentId);
  if (parent && (parent.rotation || parent.flipX || parent.flipY)) return { error: 'Layers inside a rotated or flipped frame cannot be framed yet.' };
  const area = unionBounds(roots.map(boundsOf))!;
  // Without rotation or flip on the parent chain this frame's world bounds equal its absolute layer coordinates.
  const siblings = siblingsOf(nodes, roots[0]);
  const top = Math.max(...roots.map((node) => siblings.findIndex((candidate) => candidate.id === node.id)));
  const origin = { x: round(area.minX), y: round(area.minY) };
  return {
    operations: [
      {
        type: 'addNode', id: newId, pageId: roots[0].pageId, parentId, kind: 'frame', name: 'Frame', fill: null,
        x: round(origin.x - (parent?.x ?? 0)), y: round(origin.y - (parent?.y ?? 0)),
        width: Math.max(0.01, round(area.maxX - area.minX)), height: Math.max(0.01, round(area.maxY - area.minY)), index: top + 1,
      },
      ...roots.flatMap((node, index) => [
        { type: 'moveNode', id: node.id, pageId: node.pageId, parentId: newId, index },
        { type: 'updateNode', id: node.id, patch: { x: round(node.x - origin.x), y: round(node.y - origin.y) } },
      ]),
    ],
    select: [newId],
  };
}

export type DropPosition = 'above' | 'below' | 'inside';

/**
 * Drop dragged layers in the layer list. The list shows top-most layers first, so `above`
 * a row means painted just over it, `below` means just under it, and `inside` puts the
 * layers at the top of a frame or group. Layers keep their canvas position.
 */
export function planLayerDrop(nodes: SelectionNode[], ids: string[], targetId: string, position: DropPosition): SelectionPlan | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const target = byId.get(targetId);
  const dragged = selectionRoots(nodes, ids);
  if (!target || !dragged.length) return undefined;
  const draggedIds = new Set(dragged.map((node) => node.id));
  for (let current: SelectionNode | undefined = target; current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    if (draggedIds.has(current.id) && !(current.id === target.id && position !== 'inside' && dragged.length === 1)) return undefined;
  }
  if (position === 'inside' && !['frame', 'component', 'group', 'section'].includes(target.kind)) return undefined;
  // An instance's layers follow its main component; they are not moved or re-parented.
  if (target.mainId || (position === 'inside' && target.kind === 'instance') || dragged.some((node) => node.mainId)) return undefined;
  const parentId = position === 'inside' ? target.id : target.parentId ?? null;
  const parent = parentId ? byId.get(parentId) : undefined;
  if (parent && (parent.rotation || parent.flipX || parent.flipY) && dragged.some((node) => (node.parentId ?? null) !== parentId)) return undefined;
  const current = nodes.filter((node) => node.pageId === target.pageId && (node.parentId ?? null) === parentId).map((node) => node.id);
  const remaining = current.filter((id) => !draggedIds.has(id));
  if (position === 'inside' && draggedIds.has(target.id)) return undefined;
  const at = position === 'inside' ? remaining.length
    : remaining.indexOf(target.id) + (position === 'above' ? 1 : 0);
  if (at < 0) return undefined;
  const final = [...remaining.slice(0, at), ...dragged.map((node) => node.id), ...remaining.slice(at)];
  const operations: Record<string, unknown>[] = [];
  const working = [...current];
  final.forEach((id, index) => {
    if (working[index] === id) return;
    const from = working.indexOf(id);
    if (from >= 0) working.splice(from, 1);
    working.splice(index, 0, id);
    operations.push({ type: 'moveNode', id, pageId: target.pageId, parentId, index });
  });
  for (const node of dragged) {
    if ((node.parentId ?? null) === parentId) continue;
    operations.push({ type: 'updateNode', id: node.id, patch: { x: round(node.x - (parent?.x ?? 0)), y: round(node.y - (parent?.y ?? 0)) } });
  }
  return operations.length ? { operations, select: dragged.map((node) => node.id) } : undefined;
}

/** Ungroup every selected group and select the released layers. */
export function planUngroup(nodes: SelectionNode[], ids: string[]): SelectionPlan | undefined {
  const groups = selectionRoots(nodes, ids).filter((node) => node.kind === 'group' || node.kind === 'boolean');
  if (!groups.length) return undefined;
  const released = groups.flatMap((group) => nodes.filter((node) => node.parentId === group.id).map((node) => node.id));
  return { operations: groups.map((group) => ({ type: 'ungroupNode', id: group.id })), select: released };
}

/**
 * Where a shape drawn from a canvas point belongs: inside the deepest visible, unlocked frame or section
 * under that point, positioned in the frame's coordinates, or on the page.
 */
export function drawParent(nodes: SelectionNode[], start: Point, section = false): { parentId: string | null; origin: Point } {
  // A section goes on the page or into another section; other layers go into frames and sections.
  const frame = nodes.findLast((node) => {
    if (!(node.kind === 'section' || (!section && (node.kind === 'frame' || node.kind === 'component') && !node.mainId)) || node.interactive === false) return false;
    const local = invert(node.matrix, start);
    return Boolean(local && local.x >= 0 && local.y >= 0 && local.x <= node.width && local.y <= node.height);
  });
  if (!frame) return { parentId: null, origin: start };
  const local = invert(frame.matrix, start)!;
  return { parentId: frame.id, origin: { x: round(local.x), y: round(local.y) } };
}

/** The layer a canvas click selects: the outermost group around the hit layer, unless deep selecting. */
export function clickTarget<T extends CommandNode>(nodes: T[], hit: T | undefined, deep: boolean): T | undefined {
  if (!hit || deep) return hit;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let target = hit;
  for (let parent = hit.parentId ? byId.get(hit.parentId) : undefined; parent?.kind === 'group'; parent = parent.parentId ? byId.get(parent.parentId) : undefined) {
    target = parent;
  }
  return target;
}

/** Double-click inside a selected group: select its direct child that contains the hit layer. */
export function enterGroup<T extends CommandNode>(nodes: T[], selectedId: string | undefined, hit: T | undefined): T | undefined {
  if (!hit || !selectedId) return undefined;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (let current: T | undefined = hit; current; current = current.parentId ? byId.get(current.parentId) : undefined) {
    if (current.parentId === selectedId && byId.get(selectedId)?.kind === 'group') return current;
  }
  return undefined;
}

/** The siblings of the selection that are not selected, as the reference editor's Select inverse. */
export function selectInverse(nodes: SelectionNode[], ids: string[]): string[] {
  const chosen = new Set(ids);
  const parentId = nodes.find((node) => node.id === ids.at(-1))?.parentId ?? null;
  return nodes.filter((node) => (node.parentId ?? null) === parentId && !chosen.has(node.id) && node.interactive !== false).map((node) => node.id);
}

/** The next or previous sibling of a layer, around the end. Next goes down the layers panel, from front to back. */
export function siblingAfter(nodes: CommandNode[], id: string, step: 1 | -1): string | undefined {
  const node = nodes.find((candidate) => candidate.id === id);
  if (!node) return undefined;
  const siblings = siblingsOf(nodes, node).reverse();
  return siblings[(siblings.findIndex((candidate) => candidate.id === id) + step + siblings.length) % siblings.length].id;
}

/** Layers of the same kind and name at the same place (the same names and depth of parents) in other frames. */
export function matchingLayers(nodes: CommandNode[], id: string): string[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // The path from the layer up to, and without, its top-level frame.
  const route = (node: CommandNode) => {
    const steps: string[] = [];
    for (let current: CommandNode | undefined = node; current?.parentId; current = byId.get(current.parentId)) steps.push(`${current.kind}/${current.name}`);
    return steps.join('|') || `${node.kind}/${node.name}`;
  };
  const source = byId.get(id);
  if (!source) return [];
  return nodes.filter((node) => node.id === id || (Boolean(node.parentId) === Boolean(source.parentId) && route(node) === route(source))).map((node) => node.id);
}

/** Alt-drag: copies of the selection moved by a world-space delta; the originals stay. */
export function planDuplicateMove(nodes: SelectionNode[], ids: string[], delta: Point, newIds: string[]): SelectionPlan | undefined {
  const roots = selectionRoots(nodes, ids).filter((node) => !(node as { mainId?: string }).mainId);
  if (!roots.length) return undefined;
  return {
    operations: roots.flatMap((node, index) => [
      { type: 'duplicateNode', id: node.id, newId: newIds[index], offsetX: 0, offsetY: 0 },
      { ...moveBy(nodes, node, delta), id: newIds[index] },
    ]),
    select: roots.map((_, index) => newIds[index]),
  };
}

/** Plan an editor command for two or more selected layers as one transaction. */
export function planSelection(
  command: DesignCommand,
  nodes: SelectionNode[],
  ids: string[],
  options: { amount?: number; newIds?: string[] } = {},
): SelectionPlan | undefined {
  const roots = selectionRoots(nodes, ids);
  if (!roots.length) return undefined;
  const unlocked = roots.filter((node) => !node.locked);
  const amount = options.amount ?? 1;
  const updateAll = (list: SelectionNode[], patch: Record<string, unknown>) => (list.length ? { operations: list.map((node) => ({ type: 'updateNode', id: node.id, patch })) } : undefined);
  switch (command) {
    case 'deselect': return { select: [] };
    case 'rename': return { rename: ids.at(-1) };
    case 'selectParent': {
      const parents = [...new Set(roots.map((node) => node.parentId).filter((id): id is string => Boolean(id)))];
      return parents.length ? { select: parents } : undefined;
    }
    case 'selectChild': {
      const children = roots.map((node) => nodes.find((candidate) => candidate.parentId === node.id)?.id).filter((id): id is string => Boolean(id));
      return children.length ? { select: children } : undefined;
    }
    case 'toggleVisible': return updateAll(roots, { visible: !roots.some((node) => node.visible) });
    case 'toggleLocked': return updateAll(roots, { locked: !roots.some((node) => node.locked) });
    case 'delete': return unlocked.length ? { operations: unlocked.map((node) => ({ type: 'removeNode', id: node.id })), select: [] } : undefined;
    case 'duplicate': {
      const newIds = options.newIds ?? [];
      if (newIds.length < roots.length) return undefined;
      return {
        operations: roots.map((node, index) => ({ type: 'duplicateNode', id: node.id, newId: newIds[index], offsetX: 0, offsetY: 0 })),
        select: newIds.slice(0, roots.length),
      };
    }
    case 'nudgeLeft': case 'nudgeRight': case 'nudgeUp': case 'nudgeDown': {
      if (!unlocked.length) return undefined;
      const axis = command === 'nudgeLeft' || command === 'nudgeRight' ? 'x' : 'y';
      const sign = command === 'nudgeLeft' || command === 'nudgeUp' ? -1 : 1;
      return {
        operations: unlocked.map((node) => {
          const parent = parentOf(nodes, node);
          const relative = axis === 'x' ? node.x - (parent?.x ?? 0) : node.y - (parent?.y ?? 0);
          return { type: 'updateNode', id: node.id, patch: { [axis]: relative + sign * amount } };
        }),
      };
    }
    case 'flipHorizontal': case 'flipVertical': {
      // Mirror the selection as a whole about its combined bounds, as one object.
      if (!unlocked.length || unlocked.some((node) => node.kind === 'group')) return undefined;
      const horizontal = command === 'flipHorizontal';
      const area = unionBounds(unlocked.map(boundsOf))!;
      return {
        operations: unlocked.map((node) => {
          const center = apply(node.matrix, { x: node.width / 2, y: node.height / 2 });
          const mirrored = horizontal ? { x: area.minX + area.maxX - center.x, y: center.y } : { x: center.x, y: area.minY + area.maxY - center.y };
          const extra: Record<string, unknown> = horizontal ? { flipX: !node.flipX } : { flipY: !node.flipY };
          if (node.rotation) extra.rotation = -node.rotation;
          return moveBy(nodes, node, { x: mirrored.x - center.x, y: mirrored.y - center.y }, extra);
        }),
      };
    }
    case 'bringForward': case 'sendBackward': case 'bringToFront': case 'sendToBack': {
      const operations = stackingMoves(nodes, roots, command);
      return operations.length ? { operations } : undefined;
    }
    default: return undefined;
  }
}

type LayoutGuess = {
  direction: 'horizontal' | 'vertical'; gap: number; padding: [number, number, number, number];
  primaryAlign: 'start'; counterAlign: 'start' | 'center' | 'end';
};

/**
 * Auto layout inferred from how a container's children are arranged, as the reference editor does when
 * auto layout is added: the direction along which they spread, their mean spacing, and the margins
 * around them. Child positions are relative to the container.
 */
export function inferAutoLayout(container: { width: number; height: number }, children: { x: number; y: number; width: number; height: number }[]): LayoutGuess {
  if (!children.length) return { direction: 'vertical', gap: 10, padding: [10, 10, 10, 10], primaryAlign: 'start', counterAlign: 'start' };
  const spreadX = Math.max(...children.map((child) => child.x)) - Math.min(...children.map((child) => child.x));
  const spreadY = Math.max(...children.map((child) => child.y)) - Math.min(...children.map((child) => child.y));
  const horizontal = spreadX > spreadY;
  const sorted = [...children].sort((left, right) => horizontal ? left.x - right.x : left.y - right.y);
  const gaps = sorted.slice(1).map((child, index) => horizontal
    ? child.x - (sorted[index].x + sorted[index].width)
    : child.y - (sorted[index].y + sorted[index].height));
  const gap = gaps.length ? Math.max(0, round(gaps.reduce((sum, value) => sum + value, 0) / gaps.length)) : 10;
  const minX = Math.min(...children.map((child) => child.x));
  const minY = Math.min(...children.map((child) => child.y));
  const maxX = Math.max(...children.map((child) => child.x + child.width));
  const maxY = Math.max(...children.map((child) => child.y + child.height));
  const padding: [number, number, number, number] = [minY, container.width - maxX, container.height - maxY, minX].map((value) => Math.max(0, round(value))) as [number, number, number, number];
  // Children sharing a center line across the direction keep it.
  const across = children.map((child) => horizontal ? child.y + child.height / 2 : child.x + child.width / 2);
  const centered = children.length > 1 && Math.max(...across) - Math.min(...across) < 1 && children.some((child) => (horizontal ? child.height : child.width) !== (horizontal ? children[0].height : children[0].width));
  return { direction: horizontal ? 'horizontal' : 'vertical', gap, padding, primaryAlign: 'start', counterAlign: centered ? 'center' : 'start' };
}

/**
 * Add auto layout (Shift+A): a single frame, component or instance gets auto layout inferred from its
 * children; any other selection is first wrapped in a new frame.
 */
export function planAutoLayout(nodes: SelectionNode[], ids: string[], newId: string): SelectionPlan | { error: string } | undefined {
  const single = ids.length === 1 ? nodes.find((node) => node.id === ids[0]) : undefined;
  const hug = { horizontalSizing: 'hug', verticalSizing: 'hug' };
  if (single && ['frame', 'component', 'instance'].includes(single.kind)) {
    if ((single as SelectionNode & { layout?: unknown }).layout) return undefined;
    const children = nodes.filter((node) => node.parentId === single.id).map((node) => ({ ...node, x: node.x - single.x, y: node.y - single.y }));
    return { operations: [{ type: 'updateNode', id: single.id, patch: { layout: inferAutoLayout(single, children) } }], select: [single.id] };
  }
  const framed = planFrameSelection(nodes, ids, newId);
  if (!framed || 'error' in framed) return framed;
  const roots = selectionRoots(nodes, ids);
  const area = unionBounds(roots.map(boundsOf))!;
  const children = roots.map((node) => ({ x: node.x - area.minX, y: node.y - area.minY, width: node.width, height: node.height }));
  const layout = inferAutoLayout({ width: area.maxX - area.minX, height: area.maxY - area.minY }, children);
  return { ...framed, operations: [...framed.operations!, { type: 'updateNode', id: newId, patch: { layout, ...hug } }] };
}
