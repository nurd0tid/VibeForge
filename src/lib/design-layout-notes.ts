import type { Constraint, DesignNode } from '../features/design/client.ts';

/**
 * Design Studio and Flutter size layers by different rules. The design engine (crates/visual-core/src/layout.rs)
 * gives every layer a size of its own first, lets frames hug those sizes, then shares out what is left, and lets
 * content run past a frame. Flutter passes limits down and sizes up in one pass, and treats content that does not
 * fit as an error. Neither result is copied over the other: the design keeps its own values, and these notes name
 * the layers where both cannot hold, with what each side does.
 */
export type LayoutNote = { id: string; name: string; reason: string };

const round = (value: number) => Math.round(value * 100) / 100;
const KEPT: Record<'horizontal' | 'vertical', Record<Constraint, string>> = {
  horizontal: { min: 'its distance to the left', max: 'its distance to the right', center: 'its distance to the middle', stretch: 'its distance to both sides', scale: 'its share of the width' },
  vertical: { min: 'its distance to the top', max: 'its distance to the bottom', center: 'its distance to the middle', stretch: 'its distance to the top and bottom', scale: 'its share of the height' },
};

/** The notes of one layer: about itself in its parent, and about its children when it is a frame. */
export function layoutNotes(node: DesignNode, nodes: readonly DesignNode[]): LayoutNote[] {
  const notes: LayoutNote[] = [];
  const add = (reason: string) => notes.push({ id: node.id, name: node.name, reason });
  const parent = nodes.find((entry) => entry.id === node.parentId);
  const flows = !!parent?.layout && !node.layoutAbsolute;

  if (parent && !flows && node.constraints) {
    const kept = (['horizontal', 'vertical'] as const).flatMap((axis) => (node.constraints![axis] && node.constraints![axis] !== 'min' ? [KEPT[axis][node.constraints![axis]!]] : []));
    if (kept.length) add(`When ${parent.name} is resized, the design keeps ${kept.join(' and ')}. The Flutter import goes by where the layer is now, not by this setting, so check it on a wider and a taller screen.`);
  }

  if (flows) {
    const layout = parent.layout!, horizontal = layout.direction === 'horizontal';
    const along = horizontal ? node.horizontalSizing : node.verticalSizing;
    const hugs = (horizontal ? parent.horizontalSizing : parent.verticalSizing) === 'hug';
    if (along === 'fill' && hugs && !layout.columns) {
      add(`${parent.name} hugs its contents while this layer fills it. The design settles on the layer's own ${horizontal ? 'width' : 'height'} (${round(horizontal ? node.width : node.height)}); in Flutter an Expanded child makes ${parent.name} take all the ${horizontal ? 'width' : 'height'} it is offered, or fails where that has no limit, as in a scroll view. Give one of the two a fixed size.`);
    }
    if (along === 'fill' && (horizontal ? [node.minWidth, node.maxWidth] : [node.minHeight, node.maxHeight]).some((limit) => limit !== undefined)) {
      add(`Its minimum or maximum ${horizontal ? 'width' : 'height'} changes the share it gets in the design. An Expanded child in Flutter always takes its whole share, so the limit is not carried over.`);
    }
  }

  if (node.layout && !node.layout.wrap && !node.layout.columns) {
    const layout = node.layout, horizontal = layout.direction === 'horizontal';
    const children = nodes.filter((child) => child.parentId === node.id && child.visible && !child.layoutAbsolute);
    const hugs = (horizontal ? node.horizontalSizing : node.verticalSizing) === 'hug';
    const [top, right, bottom, left] = layout.padding;
    const room = horizontal ? node.width - left - right : node.height - top - bottom;
    const gaps = layout.primaryAlign === 'spaceBetween' ? 0 : layout.gap * Math.max(0, children.length - 1);
    const used = children.reduce((sum, child) => sum + (horizontal ? child.width : child.height), gaps);
    const over = used - room;
    if (!hugs && over > 0.5) {
      const squeezed = children.filter((child) => (horizontal ? child.horizontalSizing : child.verticalSizing) === 'fill').map((child) => child.name);
      add(`Its contents need ${round(used)} but there is room for ${round(room)}. The design keeps the sizes and lets them run ${round(over)} past the ${horizontal ? 'right' : 'bottom'} padding${squeezed.length ? `, with no space left for ${squeezed.join(', ')}` : ''}; a Flutter ${horizontal ? 'Row' : 'Column'} reports an overflow. Let the frame hug, wrap or scroll, or make a child fill.`);
    }
  }
  return notes;
}

/** Every note in a frame and the layers inside it that are shown. */
export function frameLayoutNotes(frameId: string, nodes: readonly DesignNode[]): LayoutNote[] {
  const children = Map.groupBy(nodes, (node) => node.parentId ?? '');
  const inside: DesignNode[] = [];
  const visit = (node: DesignNode) => { if (!node.visible) return; inside.push(node); children.get(node.id)?.forEach(visit); };
  nodes.filter((node) => node.id === frameId).forEach(visit);
  return inside.flatMap((node) => layoutNotes(node, nodes));
}
