// What the Design Studio agent tools accept, and how it becomes design operations. The limits match the document
// engine's, so a mistake is reported with the field that is wrong before anything is sent.
import { z } from 'zod';
import type { AutoLayout, DesignNode, DesignPatch, RulerGuide, SharedStyle } from '@/features/design/client';

export const color = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Use a hex color such as #1f6feb.');
export const size = z.number().min(1).max(20000);
export const coordinate = z.number().min(-100000).max(100000);
const spacing = z.number().min(0).max(2000);
const padding = z.union([spacing, z.tuple([spacing, spacing, spacing, spacing])]);

export const autoLayout = z.object({
  direction: z.enum(['horizontal', 'vertical']),
  gap: spacing.default(8),
  padding: padding.default(0).describe('One number, or [top, right, bottom, left].'),
  primaryAlign: z.enum(['start', 'center', 'end', 'spaceBetween']).default('start'),
  counterAlign: z.enum(['start', 'center', 'end', 'baseline']).default('start').describe('baseline lines up text in a horizontal layout.'),
  wrap: z.boolean().optional().describe('Horizontal only: continue on more rows.'),
  columns: z.number().int().min(1).max(100).optional().describe('Horizontal only: a grid of this many equal columns, filled row by row.'),
  counterGap: spacing.optional().describe('Space between the rows of a wrapping or grid layout.'),
}).superRefine((value, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message });
  if (value.direction !== 'horizontal') {
    for (const key of ['wrap', 'columns'] as const) if (value[key]) issue(key, 'Needs direction "horizontal".');
    if (value.counterAlign === 'baseline') issue('counterAlign', 'baseline needs direction "horizontal".');
  }
  if (value.wrap && value.columns) issue('columns', 'Use wrap or columns, not both.');
  if (value.counterGap !== undefined && !value.wrap && !value.columns) issue('counterGap', 'Only applies with wrap or columns.');
});
export type AutoLayoutInput = z.infer<typeof autoLayout>;

export function toLayout(value: AutoLayoutInput): AutoLayout {
  const pad = typeof value.padding === 'number' ? [value.padding, value.padding, value.padding, value.padding] as [number, number, number, number] : value.padding;
  return {
    direction: value.direction, gap: value.gap, padding: pad, primaryAlign: value.primaryAlign, counterAlign: value.counterAlign,
    ...(value.wrap ? { wrap: true } : {}), ...(value.columns ? { columns: value.columns } : {}),
    ...(value.counterGap !== undefined ? { counterGap: value.counterGap } : {}),
  };
}

/** Return a stable page of the flattened scene tree without discarding later rows. */
export function listDesignLayerPage(
  nodes: readonly DesignNode[],
  options: { parentId?: string; offset?: number; limit?: number; imagesOnly?: boolean } = {},
) {
  const { parentId, offset = 0, limit = 20, imagesOnly = false } = options;
  const targetParentId = parentId?.trim() || undefined;
  const scoped = nodes.filter((node) => (targetParentId === undefined || node.parentId === targetParentId) && (!imagesOnly || Boolean(node.assetId)));
  const layers = scoped.slice(offset, offset + limit);
  return { count: scoped.length, offset, layers, nextOffset: offset + layers.length < scoped.length ? offset + layers.length : null };
}

/** Return a frame and its descendants in document order, with stable pagination. */
export function listDesignFramePage(
  nodes: readonly DesignNode[],
  frameId: string,
  options: { offset?: number; limit?: number } = {},
) {
  const { offset = 0, limit = 500 } = options;
  const frame = nodes.find((node) => node.id === frameId);
  if (!frame) return { count: 0, offset, layers: [] as DesignNode[], nextOffset: null as number | null };
  const descendants = new Set<string>([frameId]);
  // Scene nodes are stored parent before child. Iterate until no new children so
  // imported files with unusual ordering still produce a complete subtree.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (node.parentId && descendants.has(node.parentId) && !descendants.has(node.id)) {
        descendants.add(node.id);
        changed = true;
      }
    }
  }
  const scoped = nodes.filter((node) => descendants.has(node.id));
  const layers = scoped.slice(offset, offset + limit);
  return { count: scoped.length, offset, layers, nextOffset: offset + layers.length < scoped.length ? offset + layers.length : null };
}

/** Compact direct-child map for frame-to-code prompts, which must survive tool-output clipping. */
export function designFrameOutline(nodes: readonly DesignNode[], frameId: string) {
  const children = new Map<string, DesignNode[]>();
  for (const node of nodes) {
    if (!node.parentId || node.visible === false) continue;
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  const visit = (root: DesignNode) => {
    const result: DesignNode[] = [];
    const pending = [...(children.get(root.id) ?? [])];
    const seen = new Set<string>();
    while (pending.length) {
      const node = pending.shift()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      result.push(node);
      pending.unshift(...(children.get(node.id) ?? []));
    }
    return result;
  };
  return (children.get(frameId) ?? []).map((section) => {
    const descendants = visit(section);
    const textNodes = descendants.filter((node) => node.kind === 'text' && node.text?.trim());
    const images = descendants.filter((node) => Boolean(node.assetId));
    return {
      id: section.id, name: section.name, kind: section.kind,
      x: Math.round(section.x), y: Math.round(section.y), width: Math.round(section.width), height: Math.round(section.height),
      ...(section.fill ? { fill: section.fill } : {}),
      textCount: textNodes.length, text: textNodes.slice(0, 4).map((node) => node.text!.slice(0, 120)),
      imageCount: images.length, images: images.slice(0, 3).map((node) => ({ id: node.id, name: node.name, width: Math.round(node.width), height: Math.round(node.height) })),
    };
  });
}

const gradient = z.object({
  kind: z.enum(['linear', 'radial', 'angular', 'diamond']).default('linear'),
  angle: z.number().min(-360).max(360).default(90).describe('Degrees; 0 runs left to right, 90 top to bottom.'),
  stops: z.array(z.object({ color, position: z.number().min(0).max(1) })).min(2).max(16),
});
const paint = z.object({ fill: color.optional(), gradient: gradient.optional(), hidden: z.boolean().optional() })
  .refine((value) => Boolean(value.fill) !== Boolean(value.gradient), 'Give one fill color or one gradient.');

/** The properties a layer update may set; null clears where it is allowed. */
export const layerPatch = {
  name: z.string().min(1).max(80).optional(), x: coordinate.optional(), y: coordinate.optional(), width: size.optional(), height: size.optional(),
  fill: color.nullable().optional(), gradient: gradient.nullable().optional(),
  extraFills: z.array(paint).max(16).optional().describe('Fills painted above the base fill, bottom to top; replaces the list.'),
  imageCrop: z.object({ zoom: z.number().min(1).max(100), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable().optional()
    .describe('For a layer with an image: zoom over covering the box, and which part shows (0 to 1 per axis).'),
  text: z.string().max(2000).optional(), fontSize: z.number().min(1).max(400).optional(),
  fontFamily: z.string().min(1).max(64).nullable().optional(), fontWeight: z.number().int().min(100).max(900).multipleOf(100).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  textResize: z.enum(['fixed', 'autoWidth', 'autoHeight']).optional().describe('autoWidth grows sideways on one line; autoHeight wraps to the width and grows down; fixed wraps in a fixed box.'),
  horizontalSizing: z.enum(['fixed', 'hug', 'fill']).optional(), verticalSizing: z.enum(['fixed', 'hug', 'fill']).optional(),
  cornerRadius: z.number().min(0).max(1000).optional(), opacity: z.number().min(0).max(1).optional(), visible: z.boolean().optional(),
  devStatus: z.enum(['ready', 'completed']).nullable().optional().describe('Dev Mode handoff status of a frame, section or component; null clears it.'),
  annotations: z.array(z.string().trim().min(1).max(1000)).max(20).optional().describe('Handoff notes for developers; replaces the list.'),
  fillStyle: z.string().max(80).nullable().optional().describe('ID of a shared paint style to link, from design_list_styles; null detaches.'),
  textStyle: z.string().max(80).nullable().optional().describe('ID of a shared text style to link; null detaches.'),
};
export type LayerPatchInput = z.infer<z.ZodObject<typeof layerPatch>>;

/** Convert a page-space point to the local coordinates stored by a layer's parent. */
export function pageToParentPosition(nodes: Pick<DesignNode, 'id' | 'parentId' | 'matrix'>[], node: Pick<DesignNode, 'parentId'>, x: number, y: number) {
  const parent = node.parentId ? nodes.find((candidate) => candidate.id === node.parentId) : undefined;
  if (!parent) return { x, y };
  const [a, b, c, d, e, f] = parent.matrix;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < Number.EPSILON) return { x: x - e, y: y - f };
  const px = x - e;
  const py = y - f;
  return { x: (d * px - c * py) / determinant, y: (a * py - b * px) / determinant };
}

/**
 * Create tools historically accepted parent-relative coordinates. If a model sends
 * the page-space coordinates it just read back, recognize that unambiguous mistake
 * and normalize it instead of silently placing the layer outside its frame.
 */
export function normalizeCreatePosition(
  nodes: Pick<DesignNode, 'id' | 'parentId' | 'matrix' | 'x' | 'y' | 'width' | 'height'>[],
  parentId: string | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (!parentId) return { x, y, recoveredAbsolute: false };
  const parent = nodes.find((candidate) => candidate.id === parentId);
  if (!parent) return { x, y, recoveredAbsolute: false };
  const local = { x, y };
  const page = { x: parent.x, y: parent.y };
  const candidate = pageToParentPosition(nodes, { parentId }, x, y);
  const looksLikePagePoint = (axis: 'x' | 'y', value: number, size: number) => {
    const origin = page[axis];
    const extent = parent[axis] + (axis === 'x' ? parent.width : parent.height);
    return value >= origin && value <= extent && (value > (axis === 'x' ? parent.width : parent.height) || value + size > (axis === 'x' ? parent.width : parent.height));
  };
  if ((looksLikePagePoint('x', x, width) || looksLikePagePoint('y', y, height))
    && candidate.x + width >= 0 && candidate.y + height >= 0
    && candidate.x <= parent.width && candidate.y <= parent.height) {
    return { ...candidate, recoveredAbsolute: true };
  }
  return { ...local, recoveredAbsolute: false };
}

type Styles = Record<string, SharedStyle>;
const text = (node: DesignNode) => node.kind === 'text';
const handoff = new Set(['frame', 'section', 'component', 'componentSet']);

/** The engine patch for a requested update, or an error naming what does not apply to this layer. */
export function toPatch(node: DesignNode, input: LayerPatchInput, styles: Styles = {}): DesignPatch {
  const refuse = (message: string): never => { throw new Error(`${node.name} (${node.kind}) ${message}`); };
  for (const key of ['text', 'fontSize', 'fontFamily', 'fontWeight', 'textAlign', 'textResize', 'textStyle'] as const) {
    if (input[key] !== undefined && !text(node)) refuse(`is not a text layer, so ${key} does not apply.`);
  }
  if (input.extraFills?.length && (text(node) || node.kind === 'line' || node.kind === 'group')) refuse('cannot have more than one fill.');
  if (input.imageCrop && !node.assetId) refuse('has no image to crop.');
  if (input.devStatus && !handoff.has(node.kind)) refuse('cannot have a handoff status; frames, sections and components can.');
  for (const [key, type] of [['fillStyle', 'paint'], ['textStyle', 'text']] as const) {
    const id = input[key];
    if (id && styles[id]?.value.type !== type) throw new Error(`There is no ${type} style with id ${id}. Use design_list_styles.`);
  }
  const { textResize, ...rest } = input;
  return { ...rest, ...(textResize ? { textResize: textResize === 'fixed' ? null : textResize } : {}) } as DesignPatch;
}

export const sharedStyle = z.object({
  id: z.string().max(80).optional().describe('An existing style to change; leave out to create one.'),
  name: z.string().trim().min(1).max(80).optional(),
  paint: z.object({ fill: color.optional(), gradient: gradient.optional() }).optional(),
  text: z.object({
    fontFamily: z.string().min(1).max(64).optional(), fontWeight: z.number().int().min(100).max(900).multipleOf(100).optional(),
    fontSize: z.number().min(1).max(400).optional(), lineHeight: z.number().min(1).max(1000).optional(),
    letterSpacing: z.number().min(-100).max(100).optional(), paragraphSpacing: z.number().min(0).max(1000).optional(),
  }).optional(),
});
export type SharedStyleInput = z.infer<typeof sharedStyle>;

/** The full style to save: what is given over what the style already has. */
export function toStyle(input: SharedStyleInput, styles: Styles): SharedStyle {
  const known = input.id ? styles[input.id] : undefined;
  if (input.id && !known) throw new Error(`No style with id ${input.id}. Use design_list_styles.`);
  if (input.paint && input.text) throw new Error('Give paint or text, not both.');
  const name = input.name ?? known?.name;
  if (!name) throw new Error('A new style needs a name.');
  if (known && (input.paint ?? input.text) && known.value.type !== (input.paint ? 'paint' : 'text')) throw new Error(`${known.name} is a ${known.value.type} style.`);
  if (input.paint) {
    if (Boolean(input.paint.fill) === Boolean(input.paint.gradient)) throw new Error('A paint style needs one fill color or one gradient.');
    return { name, value: { type: 'paint', ...input.paint } };
  }
  if (input.text) {
    const before = known?.value.type === 'text' ? known.value : { fontWeight: 400, fontSize: 16 };
    return { name, value: { ...before, ...input.text, type: 'text' } };
  }
  if (!known) throw new Error('Give the paint or text properties of the new style.');
  return { name, value: known.value };
}

export const rulerGuides = z.array(z.object({ axis: z.enum(['x', 'y']), position: coordinate })).max(200);
export type GuidesInput = RulerGuide[];
