import type { DesignNode } from './client';
import { boundsOf, unionBounds } from '@/lib/design-selection';

/**
 * The layers an export of `node` draws. A slice exports what lies inside its box, whatever it belongs to, so it
 * stands in as a clipping frame around the page's layers; any other layer exports itself and its content.
 */
export function exportScope(nodes: DesignNode[], node: DesignNode): DesignNode[] {
  if (node.kind !== 'slice') return nodes;
  const region: DesignNode = { ...node, kind: 'frame', parentId: null, clipsContent: true, visible: true, opacity: 1, alpha: 1 };
  return [region, ...nodes.filter((item) => item.kind !== 'slice').map((item) => (item.parentId ? item : { ...item, parentId: node.id }))];
}

/** A slice around everything visible on a page, to export the page. */
export function pageSlice(nodes: DesignNode[], name: string): DesignNode | undefined {
  const shown = nodes.filter((item) => item.alpha > 0 && item.kind !== 'slice');
  const area = unionBounds(shown.map((item) => boundsOf(item)));
  if (!area) return undefined;
  const [x, y, width, height] = [area.minX, area.minY, Math.max(1, area.maxX - area.minX), Math.max(1, area.maxY - area.minY)];
  return { ...shown[0], id: 'page-export', kind: 'slice', name, parentId: null, x, y, width, height, matrix: [1, 0, 0, 1, x, y], maskIds: undefined, isMask: false, layout: undefined, children: undefined, fill: null, stroke: null, gradient: undefined, shadows: [], assetId: undefined, extraFills: undefined, cornerRadius: 0, cornerRadii: undefined, blur: 0, backgroundBlur: 0, blendMode: 'normal', layoutGrids: undefined } as DesignNode;
}
