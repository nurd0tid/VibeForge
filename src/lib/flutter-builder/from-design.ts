// Design Studio → Flutter Builder conversion.
// A top-level design frame becomes a Builder page made of ordinary Builder widgets, created with the same operations
// the Builder's own editing uses, so the result is editable, validated and generated like any other page.
//
// Mapping:
// - Auto layout → Container (fill, corners, border, shadow, padding) with a Column or Row (gap, alignment, hug).
//   Fill on the main axis → Expanded. Absolute children → a Stack beside the flow.
// - Page body (responsive layout, the default): a drawn status bar becomes the device's own status bar (Safe area),
//   a full-width bar resting on the bottom becomes the page's Bottom bar part, and the rest is a scrolling Column of
//   vertical bands. Layers side by side in a band become a Row (wide ones Expanded); overlapping layers become a
//   small Stack. Wide layers stretch with their margins, so the page follows the device width.
// - Free placement inside frames → Stack of Positioned children anchored to the nearest edge, centred, or
//   stretched between both edges for wide layers. A child resting on the bottom edge is anchored to the bottom.
// - Text → Text (family, size, weight, color, alignment, line height) in a box of the layer's size.
// - Rectangles and circles → Container; image fills → Image.asset clipped to the corners.
// - Vectors, lines and other ellipses → Vector (CustomPaint) with the path, fill or gradient, and stroke.
// - A layer the user maps to a widget in the review (Button, Text field, Switch, Checkbox, Line chart, Divider) → that
//   widget with the layer's text, colors and size; mappableLayers finds the layers that have such a choice.
// - Instances are expanded with their overrides, then shareComponents turns the instances of one design component into
//   one Builder component: text that differs between instances becomes a String parameter, and instances that differ
//   in anything else stay editable widgets, named in the report.
import { cornersOf } from '../design-corners.ts';
import type { DesignNode, Gradient, Matrix, Paint, PathPoint } from '../../features/design/client.ts';
import { applyOperations, propsFor, type DesignRole, type BuilderDocument, type BuilderOperation, type PropValue, type Widget } from './model.ts';
import { branchPaths, networkOf } from '../design-network.ts';
import { defaultPointCount, shapePath, shapePoints, type ShapePathCommand } from '../design-shapes.ts';

export type DesignPageSource = { nodes: DesignNode[]; frameId: string; pageBackground?: string | null };
/** Review choices for a page. `responsive` builds bands, scrolling and a bottom bar; `fixed` keeps design positions. */
export type ConversionChoices = {
  layout?: 'responsive' | 'fixed'; statusBar?: 'device' | 'keep';
  /** Layers converted into a working widget, or left out, instead of as drawn; by layer ID. */
  roles?: Readonly<Record<string, DesignRole>>;
};
/** Layers whose meaning the drawing does not settle: same-named layers with the same alternatives share one choice. */
export type MappableLayers = { name: string; ids: string[]; options: DesignRole[]; suggested?: DesignRole };
/** A converted design instance: the Builder widget that holds it and the design component it came from. */
export type ConvertedInstance = { widgetId: string; componentId: string; componentName: string };
export type ConversionResult = { operations: BuilderOperation[]; pageId: string; widgetCount: number; notes: string[]; instances: ConvertedInstance[] };
type Placement =
  | { kind: 'page'; width: number; height: number }
  | { kind: 'stack'; width: number; height: number; originX?: number; originY?: number }
  // `loose`: the parent takes the size of its content along the flow, so nothing is left over for a child to fill.
  | { kind: 'flex'; direction: 'horizontal' | 'vertical'; stretch: boolean; wrap?: boolean; loose?: boolean }
  // A layer in a responsive band: fixed height, and either stretched across or at its own width.
  // `room` is free space beside a text, which a wider font may use before it wraps.
  | { kind: 'band'; stretch: boolean; room?: number };

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const channels = (color: string) => [1, 3, 5, 7].map((at) => (at < color.length ? parseInt(color.slice(at, at + 2), 16) : 255) / 255);
const isOpaque = (paint: Paint) => (paint.gradient ? paint.gradient.stops.every((stop) => channels(stop.color)[3] === 1) : channels(paint.fill!)[3] === 1);
/** `top` painted over `base` as one color. */
function over(top: string, base: string): string {
  const [a, b] = [channels(top), channels(base)];
  const alpha = a[3] + b[3] * (1 - a[3]);
  const hex = (value: number) => Math.round(value * 255).toString(16).padStart(2, '0');
  const mixed = [0, 1, 2].map((at) => hex(alpha ? (a[at] * a[3] + b[at] * b[3] * (1 - a[3])) / alpha : 0)).join('');
  return `#${mixed}${alpha < 0.999 ? hex(alpha) : ''}`;
}
/**
 * The fills of a layer reduced to as few as look the same: an opaque fill hides those below it, and a plain color over
 * a color or an opaque gradient mixes into it. What cannot be mixed stays in extraFills, above the base fill.
 */
export function mixFills(node: DesignNode): DesignNode {
  if (!node.extraFills?.length) return node;
  // An open path is painted by its stroke only.
  const shown = node.kind === 'vector' && !node.closed && !node.contours?.length ? [] : node.extraFills.filter((paint) => !paint.hidden && (paint.fill || paint.gradient));
  const base: Paint[] = node.gradient ? [{ gradient: node.gradient }] : node.fill ? [{ fill: node.fill }] : [];
  const layers: Paint[] = node.assetId ? [] : base;
  let image = node.assetId;
  for (const paint of shown) {
    const below = layers.at(-1);
    if (isOpaque(paint)) { layers.length = 0; image = undefined; layers.push(paint); }
    else if (paint.fill && !paint.gradient && below?.fill && !below.gradient) layers[layers.length - 1] = { fill: over(paint.fill, below.fill) };
    else if (paint.fill && !paint.gradient && below?.gradient && isOpaque(below)) {
      layers[layers.length - 1] = { gradient: { ...below.gradient, stops: below.gradient.stops.map((stop) => ({ ...stop, color: over(paint.fill!, stop.color) })) } };
    } else layers.push(paint);
  }
  if (image) return { ...node, extraFills: layers };
  const [first, ...rest] = layers;
  return { ...node, assetId: undefined, imageCrop: undefined, fill: first?.gradient ? null : first?.fill ?? null, gradient: first?.gradient, extraFills: rest };
}

/** Flutter's radial gradient is a circle around one of nine points; the closest one, and whether it looks the same. */
function radial(gradient: Gradient, width: number, height: number) {
  const [cx, cy] = gradient.center ?? [0.5, 0.5];
  const [rx, ry] = [(gradient.radius?.[0] ?? 0.5) * width, (gradient.radius?.[1] ?? 0.5) * height];
  const third = (value: number) => Math.min(2, Math.max(0, Math.round(value * 2)));
  const names = [['topLeft', 'topCenter', 'topRight'], ['centerLeft', 'center', 'centerRight'], ['bottomLeft', 'bottomCenter', 'bottomRight']];
  const [column, row] = [third(cx), third(cy)];
  return {
    gradientCenter: names[row][column], gradientRadius: Math.min(10, Math.max(0.01, round3((rx + ry) / 2 / Math.min(width, height)))),
    exact: near(rx, ry) && Math.abs(cx - column / 2) < 0.01 && Math.abs(cy - row / 2) < 0.01,
  };
}
const gradientStopsText = (gradient: Gradient) => gradient.stops.map((stop) => `${stop.color} ${round(stop.position)}`).join('\n');
const inCase = (text: string, textCase: DesignNode['textCase']) => (textCase === 'upper' ? text.toUpperCase() : textCase === 'lower' ? text.toLowerCase()
  : textCase === 'title' ? text.replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase()) : text);

const round = (value: number) => Math.round(value * 100) / 100;
const near = (a: number, b: number) => Math.abs(a - b) < 0.75;

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
function multiply([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}
const apply = ([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];
/** A rotated or flipped transform: anything other than a plain move. */
const turns = ([a, b, c, d]: Matrix) => Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a < 0 || d < 0;
/**
 * A box layer's place in its parent: its own size, at the position it has before turning. Flutter turns it about
 * its centre when painting, so a rotated or flipped layer keeps the centre the design gives it.
 */
function boxIn(relative: Matrix, width: number, height: number) {
  if (!turns(relative)) return { x: relative[4], y: relative[5], width, height };
  const [cx, cy] = apply(relative, width / 2, height / 2);
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** How a layer at `x` with width `width` keeps its place when its `extent`-wide parent changes width. */
export function horizontalAnchor(x: number, width: number, extent: number, fixedArtwork: boolean): 'stretch' | 'left' | 'right' | 'center' {
  if (!fixedArtwork && width >= extent * 0.6) return 'stretch';
  if (Math.abs(x + width / 2 - extent / 2) < 1) return 'center';
  return x + width / 2 > extent / 2 ? 'right' : 'left';
}

/** The frames that can become pages: top-level ones, except on the pages that hold the components of linked libraries. */
export function importableFrames(view: { document: { pages: readonly { id: string; name: string }[] }; scene: { nodes: readonly DesignNode[] } }): { node: DesignNode; page: string }[] {
  return view.document.pages.filter((page) => !page.id.startsWith('library-')).flatMap((page) => view.scene.nodes
    .filter((node) => node.pageId === page.id && !node.parentId && ['frame', 'component', 'instance'].includes(node.kind))
    .map((node) => ({ node, page: page.name })));
}

/** The branches of a vector network as open paths, in the layer's box. They are stroked, never filled. */
const branchesOf = (node: DesignNode) => (node.kind === 'vector' && node.branches?.length ? branchPaths(networkOf(node)) : []);

/** A layer drawn as the phone's status bar: at the very top, full width, short, named so or showing a clock. */
export function isDrawnStatusBar(node: DesignNode, frame: DesignNode, texts: (node: DesignNode) => string[]): boolean {
  // Position in the frame from the world transforms, wherever the frame sits on the canvas.
  const [, , , , x, y] = multiply(invert(frame.matrix), node.matrix);
  const atTop = Math.abs(y) < 1 && Math.abs(x) < 1 && Math.abs(node.width - frame.width) < 1 && node.height <= 54;
  return atTop && (/status\s*bar/i.test(node.name) || texts(node).some((text) => /^\s*\d{1,2}:\d{2}\s*$/.test(text)));
}

/** Heights of an open path at even steps from left to right, as numbers that grow upwards: the data of a drawn line chart. */
export function chartValues(points: readonly PathPoint[], height: number): number[] | null {
  if (points.length < 4 || points.some((point, index) => index > 0 && point.x <= points[index - 1].x)) return null;
  const count = Math.min(points.length, 60);
  const [first, last] = [points[0].x, points[points.length - 1].x];
  return Array.from({ length: count }, (_, step) => {
    const x = first + ((last - first) * step) / (count - 1);
    const next = Math.max(1, points.findIndex((point) => point.x >= x - 1e-6));
    const [a, b] = [points[next - 1], points[next]];
    return round(height - (a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)));
  });
}

/**
 * The layers of a frame that could be a working widget rather than a drawing, with the alternatives for each. A name
 * such as "Buy button" gives a suggestion, but nothing is mapped until it is chosen.
 */
export function mappableLayers(nodes: readonly DesignNode[], frameId: string): MappableLayers[] {
  const childrenOf = new Map<string, DesignNode[]>();
  for (const node of nodes) if (node.parentId && node.visible) childrenOf.set(node.parentId, [...(childrenOf.get(node.parentId) ?? []), node]);
  const below = (node: DesignNode): DesignNode[] => (childrenOf.get(node.id) ?? []).flatMap((child) => [child, ...below(child)]);
  const found = new Map<string, MappableLayers>();
  const alternatives = (node: DesignNode): [DesignRole[], DesignRole?] | null => {
    const named = (pattern: RegExp, role: DesignRole) => (pattern.test(node.name) ? role : undefined);
    if (node.kind === 'vector') return !node.closed && !node.branches?.length && node.width >= 40 && chartValues(node.path ?? [], node.height) ? [['lineChart'], named(/chart|graph|spark|trend/i, 'lineChart')] : null;
    if (node.kind === 'line') return near(node.matrix[1], 0) && node.width >= 40 ? [['divider'], named(/divider|separator/i, 'divider')] : null;
    if (node.kind === 'rectangle' && node.height <= 2 && node.width >= 40) return [['divider'], named(/divider|separator/i, 'divider')];
    if (!['rectangle', 'frame', 'instance', 'component', 'group'].includes(node.kind)) return null;
    const inner = below(node);
    const texts = inner.filter((layer) => layer.kind === 'text');
    const painted = Boolean(node.fill || node.gradient || (node.stroke && node.strokeWidth > 0));
    const circle = inner.some((layer) => layer.kind === 'ellipse' && near(layer.width, layer.height) && layer.height >= node.height * 0.5);
    if (!texts.length && circle && painted && node.cornerRadius >= node.height / 2 - 1 && node.height <= 44 && node.width >= node.height * 1.3 && node.width <= node.height * 2.6) return [['switch'], 'switch'];
    if (!texts.length && near(node.width, node.height) && node.width >= 12 && node.width <= 32 && /check/i.test(node.name)) return [['checkbox'], 'checkbox'];
    if (texts.length === 1 && painted && node.height >= 28 && node.height <= 72 && node.width >= 44) {
      return [['button', 'textField'], named(/input|field|search|e-?mail|password/i, 'textField') ?? named(/button|btn|cta/i, 'button')];
    }
    return null;
  };
  const visit = (node: DesignNode) => {
    const choice = alternatives(node);
    if (choice) {
      const key = `${node.name}|${choice[0]}`;
      const known = found.get(key);
      if (known) known.ids.push(node.id);
      else found.set(key, { name: node.name, ids: [node.id], options: [...choice[0], 'omit'], suggested: choice[1] });
    }
    (childrenOf.get(node.id) ?? []).forEach(visit);
  };
  (childrenOf.get(frameId) ?? []).forEach(visit);
  return [...found.values()];
}

/** A widget name from a layer name: letters, digits and underscores, starting with a letter, unique on the page. */
function namer() {
  const used = new Set<string>();
  return (layer: string) => {
    const words = layer.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    let base = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('').slice(0, 56) || 'Layer';
    if (!/^[A-Za-z]/.test(base)) base = `Layer${base}`.slice(0, 56);
    let name = base;
    for (let index = 2; used.has(name); index++) name = `${base}${index}`;
    used.add(name);
    return name;
  };
}

/** Path commands for a vector's anchors in its own box, with cubic segments where an anchor has a handle. */
export function pathData(points: PathPoint[], closed: boolean, map: (x: number, y: number) => [number, number] = (x, y) => [x, y]): string {
  if (!points.length) return '';
  const point = (x: number, y: number) => map(x, y).map(round).join(' ');
  const parts = [`M${point(points[0].x, points[0].y)}`];
  const segment = (from: PathPoint, to: PathPoint) => {
    if (!from.handleOut && !to.handleIn) return `L${point(to.x, to.y)}`;
    const [x1, y1] = from.handleOut ?? [from.x, from.y];
    const [x2, y2] = to.handleIn ?? [to.x, to.y];
    return `C${point(x1, y1)} ${point(x2, y2)} ${point(to.x, to.y)}`;
  };
  for (let index = 1; index < points.length; index++) parts.push(segment(points[index - 1], points[index]));
  if (closed && points.length > 2) {
    const last = points[points.length - 1];
    if (last.handleOut || points[0].handleIn) parts.push(segment(last, points[0]));
    parts.push('Z');
  }
  return parts.join(' ');
}

/** An ellipse in a `width` by `height` box as four curves, every point taken through `map`. */
const ellipsePath = (width: number, height: number, map: (x: number, y: number) => [number, number]) => {
  const k = 0.5522847498;
  const [rx, ry] = [width / 2, height / 2];
  const p = (x: number, y: number) => map(rx + x * rx, ry + y * ry).map(round).join(' ');
  return [`M${p(1, 0)}`, `C${p(1, k)} ${p(k, 1)} ${p(0, 1)}`, `C${p(-k, 1)} ${p(-1, k)} ${p(-1, 0)}`, `C${p(-1, -k)} ${p(-k, -1)} ${p(0, -1)}`, `C${p(k, -1)} ${p(1, -k)} ${p(1, 0)}`, 'Z'].join(' ');
};

const shapePathData = (commands: ShapePathCommand[], map: (x: number, y: number) => [number, number]) => commands.map((command) => {
  if (command.kind === 'close') return 'Z';
  const point = (x: number, y: number) => map(x, y).map(round).join(' ');
  if (command.kind === 'move') return `M${point(command.x, command.y)}`;
  if (command.kind === 'line') return `L${point(command.x, command.y)}`;
  return `C${point(command.x1, command.y1)} ${point(command.x2, command.y2)} ${point(command.x, command.y)}`;
}).join(' ');

/**
 * Plan the Builder operations that add the design frame `frameId` as a new page.
 * `assets` maps an image digest to its project asset path (copied beforehand); `newId` makes unique IDs.
 */
export function convertFrame(design: DesignPageSource, options: { route: string; assets: ReadonlyMap<string, string>; newId: () => string; choices?: ConversionChoices }): ConversionResult {
  const source = { ...design, nodes: design.nodes.map(mixFills) };
  const byId = new Map(source.nodes.map((node) => [node.id, node]));
  const childrenOf = new Map<string, DesignNode[]>();
  for (const node of source.nodes) if (node.parentId) childrenOf.set(node.parentId, [...(childrenOf.get(node.parentId) ?? []), node]);
  const frame = byId.get(source.frameId);
  if (!frame) throw new Error('The design frame no longer exists.');
  if (!['frame', 'component', 'instance'].includes(frame.kind)) throw new Error('Choose a frame to convert into a page.');
  const roleOf = (node: DesignNode) => options.choices?.roles?.[node.id];
  const visible = (node: DesignNode) => node.kind !== 'slice' && node.visible && node.alpha > 0 && roleOf(node) !== 'omit';
  const kids = (node: DesignNode) => (childrenOf.get(node.id) ?? []).filter(visible);
  // The page body is built as one widget tree and inserted in a single edit, like a paste.
  const widgets: Record<string, Widget> = {};
  const notes = new Set<string>();
  const instances: ConvertedInstance[] = [];
  const choices = { layout: 'responsive', statusBar: 'device', ...options.choices };
  const responsive = choices.layout === 'responsive';
  const name = namer();
  let count = 0;
  const add = (parentId: string | null, widgetType: string, props: Record<string, PropValue>, label?: string) => {
    const id = options.newId();
    widgets[id] = { type: widgetType, props: propsFor(widgetType, props), children: [], ...(label ? { name: name(label) } : {}) };
    if (parentId) widgets[parentId].children.push(id);
    count++;
    return id;
  };

  /** The properties of a layer that its widget cannot show, for the report. */
  const report = (node: DesignNode, box: boolean) => {
    const lost: string[] = [];
    const kind = node.gradient?.kind ?? 'linear';
    if (node.gradient && kind !== 'linear' && !(box && kind === 'radial' && radial(node.gradient, node.width, node.height).exact)) {
      lost.push(box && kind === 'radial' ? 'its radial gradient is a circle in Flutter, around the nearest edge, corner or centre' : `its ${kind} gradient is linear in Flutter`);
    }
    if (!box && node.extraFills?.length) lost.push(`${node.extraFills.length === 1 ? 'a fill' : `${node.extraFills.length} fills`} above the first ${node.extraFills.length === 1 ? 'is' : 'are'} left out, because a ${node.kind === 'text' ? 'text' : 'vector'} has one fill`);
    if (node.shadows?.some((shadow) => shadow.inner)) lost.push('its inner shadow is left out');
    if (!box && node.shadows?.some((shadow) => !shadow.inner)) lost.push('its shadow is left out');
    if ((node.blendMode ?? 'normal') !== 'normal') lost.push(`its ${node.blendMode} blend mode is left out`);
    if (node.blur > 0) lost.push('its layer blur is left out; wrap it in a Blur widget if it needs one');
    if (node.backgroundBlur) lost.push('its background blur is left out; wrap it in a Blur widget with Backdrop if it needs one');
    if (node.stroke && node.strokeWidth > 0 && node.strokeAlign === 'outside') lost.push('its stroke is drawn outside in the design and inside in Flutter');
    if (node.letterSpacing) lost.push('its letter spacing is left out');
    if (node.paragraphSpacing && /\n/.test(node.text ?? '')) lost.push('its paragraph spacing is left out');
    if (node.textPath) lost.push('its text follows a path in the design and runs straight in Flutter');
    if (node.textRanges?.length) lost.push('the styles of parts of its text are left out; the whole text has one style');
    if (node.maskIds?.length) lost.push('it is not cut to its mask');
    if (node.overflow) lost.push('it scrolls in the prototype; use a Scroll view if it should scroll');
    if ([node.minWidth, node.maxWidth, node.minHeight, node.maxHeight].some((value) => value !== undefined)) lost.push('its minimum and maximum sizes are left out');
    if (node.contours?.length && node.fillRule === 'evenodd') lost.push('overlapping parts of its path are filled in Flutter');
    if (node.reactions?.length) lost.push('its prototype interactions are left out; add actions in the Builder');
    if (lost.length) notes.add(`${node.name}: ${lost.join('; ')}.`);
  };

  /** What a frame that clips its content cuts off: something past its bottom edge, only something else, or nothing. */
  const cutOf = (node: DesignNode): 'bottom' | 'edge' | null => {
    if (!node.clipsContent) return null;
    const toFrame = invert(node.matrix), radius = Math.min(node.cornerRadius, node.width / 2, node.height / 2);
    let cut: 'edge' | null = null;
    const inside = kids(node).flatMap(function all(child): DesignNode[] { return [child, ...kids(child).flatMap(all)]; });
    for (const layer of inside) {
      if (layer.kind !== 'text' && !layer.fill && !layer.stroke && !layer.gradient && !layer.assetId && !layer.extraFills?.length) continue;
      const box = boxIn(multiply(toFrame, layer.matrix), layer.width, layer.height);
      const right = box.x + box.width, bottom = box.y + box.height;
      if (bottom > node.height + 0.5) return 'bottom';
      const reach = (layer.shadows ?? []).filter((shadow) => !shadow.inner).map((shadow) => ({ ...shadow, size: shadow.blur + (shadow.spread ?? 0) }));
      const outside = box.x < -0.5 || box.y < -0.5 || right > node.width + 0.5
        || reach.some(({ x, y, size }) => box.x + x - size < 0 || box.y + y - size < 0 || right + x + size > node.width || bottom + y + size > node.height);
      // A square corner of a layer that lies outside the rounded corner of the frame.
      const corner = radius > 0 && [[box.x, box.y], [right, box.y], [box.x, bottom], [right, bottom]].some(([x, y]) => {
        const dx = Math.max(radius - x, x - (node.width - radius), 0), dy = Math.max(radius - y, y - (node.height - radius), 0);
        return dx > 0 && dy > 0 && Math.hypot(dx, dy) > radius + 0.5;
      });
      if (outside || corner) cut = 'edge';
    }
    return cut;
  };

  const cropOf = (node: DesignNode): Record<string, PropValue> => (node.imageCrop ? { zoom: round3(node.imageCrop.zoom), focusX: round3(node.imageCrop.x), focusY: round3(node.imageCrop.y) } : {});
  const paintProps = (paint: Paint, node: DesignNode): Record<string, PropValue> => decoration({ ...node, fill: paint.fill, gradient: paint.gradient, stroke: null, shadows: [], extraFills: [] });
  /**
   * Paints what lies above the base fill of a box, below its content: an image and the fills that could not be mixed.
   * Returns the widget that takes the box's content.
   */
  const fillLayers = (container: string, node: DesignNode): string => {
    const asset = node.assetId ? options.assets.get(node.assetId) : undefined;
    if (node.assetId && !asset) notes.add(`${node.name}: its image is missing from the design, so the fill color is used.`);
    // A Flutter border insets what is inside it, so the corners of the layers shrink with it.
    const inset = node.stroke && node.strokeWidth > 0 ? node.strokeWidth : 0;
    const inner = { ...node, kind: 'frame' as const, cornerRadius: Math.max(0, (node.kind === 'ellipse' ? node.width / 2 : node.cornerRadius) - inset) };
    const extras = node.extraFills ?? [];
    if (!asset) return extras.reduce((host, paint) => add(host, 'Container', paintProps(paint, inner)), container);
    const stack = add(container, 'Stack', { fit: 'passthrough' });
    const slot = () => add(stack, 'Positioned', { left: 0, top: 0, right: 0, bottom: 0, width: null, height: null });
    add(slot(), 'Image', { source: 'asset', asset, fit: 'cover', ...cropOf(node), borderRadius: round(inner.cornerRadius), semanticLabel: node.name }, `${node.name} image`);
    for (const paint of extras) add(slot(), 'Container', paintProps(paint, inner));
    return kids(node).length ? add(stack, 'Container', {}) : container;
  };

  const decoration = (node: DesignNode): Record<string, PropValue> => {
    const props: Record<string, PropValue> = {};
    if (node.gradient && node.gradient.kind === 'radial' && node.gradient.stops.length >= 2) {
      const { gradientCenter, gradientRadius } = radial(node.gradient, node.width, node.height);
      Object.assign(props, { gradient: 'radial', gradientStops: gradientStopsText(node.gradient), gradientCenter, gradientRadius });
    } else if (node.gradient && node.gradient.stops.length >= 2) {
      props.gradient = 'linear';
      props.gradientStops = node.gradient.stops.map((stop) => `${stop.color} ${round(stop.position)}`).join('\n');
      props.gradientAngle = round(node.gradient.angle);
    } else if (node.fill) props.color = node.fill;
    const radius = node.kind === 'ellipse' ? node.width / 2 : node.cornerRadius;
    const corners = node.kind !== 'ellipse' && node.cornerRadii ? cornersOf(node) : undefined;
    if (corners && new Set(corners).size > 1) {
      const [topLeft, topRight, bottomRight, bottomLeft] = corners.map(round);
      Object.assign(props, { borderRadius: 0, borderRadiusTopLeft: topLeft, borderRadiusTopRight: topRight, borderRadiusBottomRight: bottomRight, borderRadiusBottomLeft: bottomLeft });
    } else if (corners ? corners[0] > 0 : radius > 0) props.borderRadius = round(corners ? corners[0] : radius);
    if (node.stroke && node.strokeWidth > 0) {
      props.borderColor = node.stroke;
      props.borderWidth = round(node.strokeWidth);
      // Dashes keep their lengths, drawn inside the box by the generated dashed border painter.
      if (node.dash?.some((length) => length > 0)) props.borderDash = node.dash.map(round).join(' ');
    }
    const [shadow, ...more] = (node.shadows ?? []).filter((entry) => !entry.inner);
    if (shadow) Object.assign(props, { shadowColor: shadow.color, shadowBlur: round(shadow.blur), ...(shadow.spread ? { shadowSpread: round(shadow.spread) } : {}), shadowOffsetX: round(shadow.x), shadowOffsetY: round(shadow.y) });
    // Shadows after the first keep their order, as the design paints them.
    if (more.length) props.moreShadows = more.map((extra) => `${extra.color} ${round(extra.blur)} ${round(extra.spread ?? 0)} ${round(extra.x)} ${round(extra.y)}`).join('\n');
    return props;
  };

  /**
   * Top and bottom padding that make an auto layout frame's content height equal its design height, when the
   * content fits; null when the frame needs its fixed height (content larger than the frame).
   */
  const hugPadding = (node: DesignNode): [number, number] | null => {
    const layout = node.layout!;
    const flowing = kids(node).filter((child) => !child.layoutAbsolute);
    if (!flowing.length) return null;
    const boxes = flowing.map((child) => boxIn(multiply(invert(node.matrix), child.matrix), child.width, child.height));
    const first = Math.min(...boxes.map((b) => b.y)), last = Math.max(...boxes.map((b) => b.y + b.height));
    if (last > node.height + 0.5 || first < -0.5) return null;
    return layout.direction === 'vertical' ? [round(layout.padding[0]), round(node.height - last)] : [round(first), round(node.height - last)];
  };

  /** The edge a free layer keeps to: the resize constraint set in the design, or what its place suggests. */
  const anchorOf = (node: DesignNode, x: number, width: number, extent: number, fixedArtwork: boolean): ReturnType<typeof horizontalAnchor> => {
    const set = node.constraints?.horizontal;
    if (set === 'center') return Math.abs(x + width / 2 - extent / 2) < 1 ? 'center' : 'left';
    return set === 'stretch' ? 'stretch' : set === 'max' ? 'right' : set ? 'left' : horizontalAnchor(x, width, extent, fixedArtwork);
  };
  const oneLine = (node: DesignNode) => node.kind === 'text' && node.textResize === 'autoWidth' && !node.textPath && !(node.text ?? '').trim().includes('\n');

  /** Add `node` under `parentId`, wrapped for its placement, and return nothing; children follow recursively. */
  const place = (node: DesignNode, parentId: string, placement: Placement, parent: DesignNode) => {
    if (node.isMask) { notes.add(`${node.name}: a mask is not converted, so the layers it cuts show whole.`); return; }
    // A layer anchored to one edge or centred in a Stack keeps its own size; a stretched one fills its slot.
    let stackFixed = false;
    // Held to the top and the bottom of its Stack, so it takes its height from there.
    let sides = false;
    let stretchVector = false;
    const relative = multiply(invert(parent.matrix), node.matrix);
    const vectorLike = node.kind === 'vector' || node.kind === 'line' || (node.kind === 'ellipse' && !near(node.width, node.height) && !node.assetId)
      || node.kind === 'polygon' || node.kind === 'star' || node.kind === 'boolean';
    report(node, !vectorLike && node.kind !== 'text');
    // Box in the parent: for vectors, the bounds of the transformed shape; otherwise the layer's own box.
    let box = { x: relative[4], y: relative[5], width: node.width, height: node.height };
    const origin = placement.kind === 'stack' ? [placement.originX ?? 0, placement.originY ?? 0] : [0, 0];
    let vector: { data: string; width: number; height: number; branches?: string } | undefined;
    if (vectorLike) {
      // Polygons and stars become closed paths through the corners Design Studio draws.
      const shape = node.kind === 'polygon' || node.kind === 'star';
      const points: PathPoint[] = node.kind === 'line' ? [{ x: 0, y: 0 }, { x: node.width, y: 0 }]
        : node.kind === 'vector' ? node.path ?? []
          : node.kind === 'polygon' || node.kind === 'star' ? shapePoints(node.kind, node.width, node.height, node.pointCount ?? defaultPointCount(node.kind), node.innerRadius) : [];
      if (node.kind === 'boolean' && !node.contours?.length) { notes.add(`${node.name}: this combined shape has no outline to convert, so it is left out.`); return; }
      const branches = branchesOf(node);
      // An ellipse turned by its matrix reaches this far from its centre.
      const [wide, high] = [0, 1].map((axis) => Math.hypot(relative[axis] * node.width, relative[axis + 2] * node.height) / 2);
      const centre = apply(relative, node.width / 2, node.height / 2);
      const roundedShape = node.kind === 'polygon' || node.kind === 'star' ? shapePath(node.kind, node.width, node.height, node.pointCount ?? defaultPointCount(node.kind), node.innerRadius, node.cornerRadius) : undefined;
      const corners = node.kind === 'ellipse' ? []
        : [...points, ...(node.contours ?? []).flat(), ...branches.flat()].flatMap((p) => [[p.x, p.y], ...(p.handleIn ? [p.handleIn] : []), ...(p.handleOut ? [p.handleOut] : [])]);
      if (roundedShape) {
        corners.push(...roundedShape.flatMap((command) => command.kind === 'close' ? [] : command.kind === 'cubic'
          ? [[command.x1, command.y1], [command.x2, command.y2], [command.x, command.y]]
          : [[command.x, command.y]]));
      }
      const mapped = node.kind === 'ellipse' ? [[centre[0] - wide, centre[1] - high], [centre[0] + wide, centre[1] + high]] : corners.map(([x, y]) => apply(relative, x, y));
      const pad = node.stroke ? node.strokeWidth / 2 : 0;
      const minX = Math.min(...mapped.map((p) => p[0])) - pad, minY = Math.min(...mapped.map((p) => p[1])) - pad;
      const maxX = Math.max(...mapped.map((p) => p[0])) + pad, maxY = Math.max(...mapped.map((p) => p[1])) + pad;
      box = { x: minX, y: minY, width: Math.max(maxX - minX, 0.01), height: Math.max(maxY - minY, 0.01) };
      const local = (x: number, y: number): [number, number] => { const [px, py] = apply(relative, x, y); return [px - minX, py - minY]; };
      // Branches join the path they start from, unless a fill would also fill the area they enclose.
      const filled = (node.closed || Boolean(node.contours?.length)) && Boolean(node.fill || node.gradient);
      const apart = filled && branches.some((branch) => branch.length > 2 || branch.some((point) => point.handleIn || point.handleOut));
      const branchData = branches.map((branch) => pathData(branch, false, local));
      vector = {
        ...(apart ? { branches: branchData.join(' ') } : {}),
        data: node.kind === 'ellipse' ? ellipsePath(node.width, node.height, local) : [roundedShape ? shapePathData(roundedShape, local) : pathData(points, shape || node.closed, local), ...(node.contours ?? []).map((contour) => pathData(contour, true, local)), ...(apart ? [] : branchData)].filter(Boolean).join(' '),
        width: box.width, height: box.height,
      };
      if (node.kind === 'line' && node.endArrow) notes.add(`${node.name}: the arrowhead is not converted.`);
    }
    // A rotated or flipped box keeps its own size and centre and turns when painted, like the design draws it.
    let turn: { degrees: number; flip: boolean } | undefined;
    if (!vectorLike && turns(relative)) {
      const [a, b, c, d] = relative;
      const flip = a * d - b * c < 0;
      // Flipped, the matrix is a rotation after a horizontal mirror; its first column is the mirrored x axis.
      const degrees = round((Math.atan2(flip ? -b : b, flip ? -a : a) * 180) / Math.PI);
      box = boxIn(relative, node.width, node.height);
      if (degrees !== 0 || flip) turn = { degrees, flip };
    }

    // In a responsive page, text and frames take the height of their content (the design's height at 100 % text
    // size), so larger text or a narrower screen grows them instead of clipping or overflowing.
    const frameLike = ['frame', 'component', 'instance', 'group', 'section'].includes(node.kind) && kids(node).length > 0;
    const autoPadding = frameLike && node.layout ? hugPadding(node) : null;
    const role = roleOf(node);
    const cut = frameLike ? cutOf(node) : null;
    // Content cut off at the bottom edge must not make the frame grow to show it.
    const keepsHeight = cut === 'bottom';
    const grows = !role && !vector && !keepsHeight && (node.textPath !== undefined || responsive) && (node.kind === 'text' || (frameLike && (!node.layout || autoPadding !== null)));
    // One line in the design that is as wide as its words: a font that draws wider must not break it.
    const ownWidth = responsive && !role && !turn && oneLine(node);
    // The wrapper that places the widget in its parent.
    let host = parentId;
    if (placement.kind === 'stack' || placement.kind === 'page') {
      const x = box.x - origin[0], y = box.y - origin[1];
      // Wide vector artwork (a chart) stretches with its parent; other artwork keeps its size.
      const down = node.constraints?.vertical;
      const fixedArtwork = !!vector && !(responsive && node.kind === 'vector' && box.width >= placement.width * 0.6);
      const anchor = anchorOf(node, x, box.width, placement.width, fixedArtwork);
      const across = node.constraints?.horizontal;
      sides = down === 'stretch' && !turn && !vector && anchor !== 'center';
      const kept = [
        ...(across === 'scale' ? ['its share of the width'] : across === 'center' && anchor !== 'center' ? ['its distance to the middle'] : []),
        ...(down === 'scale' ? ['its share of the height'] : down === 'center' ? ['its distance to the middle of the height'] : down === 'stretch' && !sides ? ['its distance to the top and the bottom'] : []),
      ];
      if (kept.length) notes.add(`${node.name}: when ${parent.name} is resized the design keeps ${kept.join(' and ')}. In Flutter it keeps its size and its distance to the edge instead.`);
      if (vector && anchor === 'stretch') stretchVector = true;
      const onBottom = down ? down === 'max' : near(y + box.height, placement.height) && y > placement.height / 2;
      const below = round(placement.height - y - box.height);
      host = add(parentId, 'Positioned', {
        ...(anchor === 'stretch' ? { left: round(x), right: round(Math.max(0, placement.width - x - box.width)), width: null }
          : anchor === 'right' && ownWidth ? { left: 0, right: round(Math.max(0, placement.width - x - box.width)), width: null }
          : anchor === 'right' ? { left: null, right: round(Math.max(0, placement.width - x - box.width)), width: round(box.width) }
          : anchor === 'center' ? { left: 0, right: 0, width: null }
          // A text that sets its own width may use the space up to the far edge before it wraps.
          : ownWidth ? { left: round(x), right: 0, width: null }
          : { left: round(x), right: null, width: round(box.width) }),
        top: onBottom ? null : round(y), bottom: onBottom ? (down ? below : 0) : sides ? below : null, height: grows || sides ? null : round(box.height),
      });
      // A centred layer keeps its own width inside a full-width slot.
      if (anchor === 'center' || (ownWidth && anchor !== 'stretch')) host = add(host, 'Align', { alignment: anchor === 'center' ? 'topCenter' : anchor === 'right' ? 'topRight' : 'topLeft' });
      if (anchor === 'center' || anchor === 'left' || anchor === 'right') stackFixed = true;
    } else if (placement.kind === 'flex' && !node.layoutAbsolute) {
      const main = placement.direction === 'horizontal' ? node.horizontalSizing : node.verticalSizing;
      if (main === 'fill' && !placement.wrap && !placement.loose) host = add(parentId, 'Expanded', {});
    }
    if (turn) {
      if (turn.degrees !== 0) host = add(host, 'Transform', { transformType: 'rotate', rotate: turn.degrees });
      if (turn.flip) host = add(host, 'Transform', { transformType: 'scale', scaleX: -1, scaleY: 1 });
    }
    const inFlex = placement.kind === 'flex';
    // Sizes a flex child sets itself: fixed axes, and fill across the flow unless the parent stretches.
    const size = (axis: 'width' | 'height'): number | null => {
      if (axis === 'height' && (grows || sides)) return null;
      if (axis === 'width' && ownWidth && placement.kind === 'band' && !placement.stretch) return placement.room === undefined ? null : round(box.width + placement.room);
      if (axis === 'width' && ownWidth && stackFixed) return null;
      if (placement.kind === 'band') return axis === 'height' || !placement.stretch ? round(axis === 'width' ? box.width : box.height) : null;
      if (stackFixed) return round(axis === 'width' ? box.width : box.height);
      if (!inFlex) return null;
      const sizing = axis === 'width' ? node.horizontalSizing : node.verticalSizing;
      const mainAxis = (placement.direction === 'horizontal') === (axis === 'width');
      if (sizing === 'fixed' || (sizing === 'fill' && (placement.wrap || (mainAxis && placement.loose))) || (sizing === 'fill' && !mainAxis && !placement.stretch)) return round(axis === 'width' ? box.width : box.height);
      return null;
    };
    const opacity = node.opacity < 1 ? node.opacity : undefined;
    const finish = (id: string) => { if (opacity !== undefined) widgets[id].opacity = round(opacity); return id; };

    if (role) {
      const inner = kids(node).flatMap(function all(child): DesignNode[] { return [child, ...kids(child).flatMap(all)]; });
      const label = inner.find((layer) => layer.kind === 'text');
      const stroke = node.stroke && node.strokeWidth > 0 ? node.stroke : null;
      if (role === 'button') {
        finish(add(host, 'Button', {
          label: (label?.text ?? node.name).replace(/\s+/g, ' ').trim().slice(0, 200), variant: 'filled', width: size('width'), height: size('height') ?? (inFlex ? round(box.height) : null),
          backgroundColor: node.fill ?? '#00000000', foregroundColor: label?.fill ?? null, fontSize: label?.fontSize ?? null,
          fontWeight: `w${Math.min(900, Math.max(100, Math.round((label?.fontWeight ?? 500) / 100) * 100))}`, borderRadius: round(Math.min(node.cornerRadius, node.height / 2)),
          borderColor: stroke, borderWidth: stroke ? round(node.strokeWidth) : 1, elevation: 0, paddingHorizontal: 8, paddingVertical: 0,
        }, node.name));
        if (node.gradient) notes.add(`${node.name}: became a Button, which has one fill color, so its gradient is not carried over.`);
        if (inner.some((layer) => layer.kind === 'vector' || layer.assetId)) notes.add(`${node.name}: became a Button with its text; the artwork inside is left out. Set the Button's Icon if it needs one.`);
        notes.add(`${node.name}: became a Button, as chosen. Give it an On tap action.`);
      } else if (role === 'textField') {
        const field = finish(add(host, 'Container', { width: size('width') }, `${node.name} box`));
        add(field, 'TextField', { label: (label?.text ?? node.name).replace(/\s+/g, ' ').trim().slice(0, 200), ...(/password/i.test(`${node.name} ${label?.text ?? ''}`) ? { obscureText: true } : {}), ...(/e-?mail/i.test(`${node.name} ${label?.text ?? ''}`) ? { keyboardType: 'emailAddress' } : {}) }, node.name);
        notes.add(`${node.name}: became a Text field, as chosen. It uses the app's field style, with the drawn text as its label.`);
      } else if (role === 'switch' || role === 'checkbox') {
        const knob = inner.find((layer) => layer.kind === 'ellipse');
        const on = role === 'checkbox' ? inner.length > 0 : Boolean(knob && apply(multiply(invert(node.matrix), knob.matrix), knob.width / 2, 0)[0] > node.width / 2);
        finish(add(host, role === 'switch' ? 'Switch' : 'Checkbox', { initialValue: on, ...(on && node.fill ? { [role === 'switch' ? 'activeTrackColor' : 'activeColor']: node.fill } : {}) }, node.name));
        notes.add(`${node.name}: became a ${role === 'switch' ? 'Switch' : 'Checkbox'} that starts ${on ? 'on' : 'off'}, as drawn.`);
      } else if (role === 'divider') {
        const thickness = round(Math.max(0.5, node.kind === 'line' ? node.strokeWidth : node.height));
        finish(add(host, 'Divider', { color: node.kind === 'line' ? node.stroke ?? null : node.fill ?? stroke, thickness, height: thickness, width: size('width') }, node.name));
      } else {
        const values = chartValues(node.path ?? [], node.height);
        if (!values) throw new Error(`${node.name} cannot become a Line chart: its path does not run from left to right.`);
        finish(add(host, 'LineChart', {
          values: values.join(' '), width: size('width'), height: round(box.height), lineColor: node.stroke ?? node.fill ?? '#16A34A', lineWidth: round(Math.max(0.5, node.strokeWidth)),
          curved: (node.path ?? []).some((point) => point.handleIn || point.handleOut), semanticLabel: node.name,
        }, node.name));
        notes.add(`${node.name}: became a Line chart with ${values.length} points read from the drawn line. Its values are heights in the drawing, so replace or bind them to real data.`);
      }
      return;
    }
    if (vector) {
      // Polygons and stars are always closed.
      const closed = node.closed || node.kind === 'boolean' || Boolean(node.contours?.length) || node.kind === 'polygon' || node.kind === 'star';
      const gradient = node.gradient && node.gradient.stops.length >= 2 && closed;
      if (placement.kind === 'band' && placement.stretch) stretchVector = true;
      const strokes: Record<string, PropValue> = {
        width: round(vector.width), height: round(vector.height), ...(stretchVector ? { fit: 'width' } : {}),
        strokeColor: node.stroke && node.strokeWidth > 0 ? node.stroke : null,
        ...(node.stroke && node.strokeWidth > 0 ? { strokeWidth: round(node.strokeWidth), strokeCap: node.dash?.length ? 'butt' : 'round' } : {}),
        // Dashes keep their lengths; Design Studio draws them with butt caps, so the gaps stay open.
        ...(node.stroke && node.strokeWidth > 0 && node.dash?.some((length) => length > 0) ? { dashPattern: node.dash.map(round).join(' ') } : {}),
      };
      const owner = vector.branches && strokes.strokeColor ? finish(add(host, 'Stack', {}, `${node.name} network`)) : undefined;
      const shape = add(owner ?? host, 'VectorPath', {
        ...strokes, pathData: vector.data, fillColor: closed || node.kind === 'ellipse' ? (gradient ? null : node.fill ?? null) : null,
        ...(gradient ? { gradient: 'linear', gradientStops: node.gradient!.stops.map((stop) => `${stop.color} ${round(stop.position)}`).join('\n'), gradientAngle: round(node.gradient!.angle) } : {}),
      }, node.name);
      if (owner) add(owner, 'VectorPath', { ...strokes, pathData: vector.branches!, fillColor: null }, `${node.name} branches`);
      else finish(shape);
      if (!closed && node.kind === 'vector' && node.fill && !node.stroke) notes.add(`${node.name}: an open path's fill is not converted.`);
      return;
    }
    if (node.kind === 'text') {
      const align = node.textAlign ?? 'left';
      const fontSize = node.fontSize ?? 16;
      const lineHeight = node.lineHeight ?? fontSize * 1.2;
      // A growing text box keeps the room the design leaves below its lines.
      const lines = node.textPath ? 1 : Math.max(1, Math.round(box.height / lineHeight));
      const below = grows ? round(Math.max(0, box.height - lines * lineHeight)) : 0;
      const container = finish(add(host, 'Container', {
        width: size('width'), height: size('height'), ...(below > 0 ? { padding: 0, paddingBottom: below } : {}),
        alignment: align === 'center' ? 'topCenter' : align === 'right' ? 'topRight' : 'topLeft',
      }, `${node.name} box`));
      const weight = Math.min(900, Math.max(100, Math.round((node.fontWeight ?? 400) / 100) * 100));
      add(container, 'Text', {
        text: inCase(node.text ?? '', node.textCase), fontSize: round(fontSize), fontWeight: `w${weight}`, color: node.fill ?? null,
        textAlign: align === 'center' ? 'center' : align === 'right' ? 'end' : 'start',
        // A one-line value without spaces (a price, a ticker) stays on one line rather than breaking mid-number.
        ...(node.maxLines ? { maxLines: node.maxLines, overflow: 'ellipsis' } : responsive && lines === 1 && !node.textPath && !/\s/.test((node.text ?? '').trim()) ? { maxLines: 1, overflow: 'ellipsis' } : {}),
        fontFamily: node.fontFamily ?? '', lineHeight: round(lineHeight / fontSize),
      }, node.name);
      return;
    }
    const asset = node.assetId ? options.assets.get(node.assetId) : undefined;
    // An image on its own is an Image widget; one with fills, a border or content above it is painted inside its box.
    if (asset && !node.extraFills?.length && !kids(node).length && !(node.cornerRadii && new Set(node.cornerRadii).size > 1)) {
      finish(add(host, 'Image', {
        source: 'asset', asset, width: size('width'), height: size('height'), fit: 'cover', ...cropOf(node),
        borderRadius: round(node.kind === 'ellipse' ? node.width / 2 : node.cornerRadius), semanticLabel: node.name,
      }, node.name));
      return;
    }
    if (node.kind === 'rectangle' || node.kind === 'ellipse') {
      fillLayers(finish(add(host, 'Container', { width: size('width'), height: size('height'), ...decoration(node) }, node.name)), node);
      return;
    }
    // Frames, components, instances, groups and sections.
    if (node.kind === 'group' || node.kind === 'section') notes.add(`${node.name}: a ${node.kind} is converted as a frame.`);
    const container = finish(add(host, 'Container', { width: size('width'), height: size('height'), ...decoration(node), ...(cut ? { clipContent: true } : {}) }, node.name));
    if (node.kind === 'instance' && node.componentId) instances.push({ widgetId: container, componentId: node.componentId, componentName: byId.get(node.componentId)?.name ?? node.name });
    const content = fillLayers(container, node);
    const children = kids(node);
    if (!children.length) return;
    const layout = node.layout;
    if (!layout && responsive && !keepsHeight) {
      const end = flow(node, content, children, 0);
      if (node.height - end > 0.5) Object.assign(widgets[content].props, { padding: 0, paddingBottom: round(node.height - end) });
      return;
    }
    if (!layout) {
      const stack = add(content, 'Stack', {});
      for (const child of children) place(child, stack, { kind: 'stack', width: node.width, height: node.height }, node);
      return;
    }
    const flowing = children.filter((child) => !child.layoutAbsolute);
    const absolute = children.filter((child) => child.layoutAbsolute);
    let [top, right, bottom, left] = layout.padding;
    // Design Studio lets laid-out content run past the padding of a fixed-size frame; Flutter reports that as an
    // overflow. The content keeps its position when the end padding shrinks by the overflow, so it is reduced.
    const fits = (end: number, extent: number, padding: number, sizing: string, side: string) => {
      if (sizing === 'hug' || !flowing.length) return padding;
      const over = end - (extent - padding);
      if (over <= 0.01) return padding;
      if (over > padding + 0.01) {
        notes.add(`${node.name}: its content is ${round(over - padding)} pt larger than the frame in the design, so Flutter will report an overflow.`);
        return padding;
      }
      notes.add(`${node.name}: its content runs ${round(over)} pt into the ${side} padding in the design; the ${side} padding is ${round(Math.max(0, padding - over))} in Flutter so the layout fits.`);
      return Math.max(0, round(padding - over));
    };
    // Child boxes in this frame's own coordinates, from the world transforms.
    const local = flowing.map((child) => boxIn(multiply(invert(node.matrix), child.matrix), child.width, child.height));
    if (grows && autoPadding) {
      if (autoPadding[1] < bottom - 0.01) notes.add(`${node.name}: its content runs ${round(bottom - autoPadding[1])} pt into the bottom padding in the design; the bottom padding is ${autoPadding[1]} in Flutter, and the frame takes the height of its content.`);
      [top, bottom] = autoPadding;
    }
    else bottom = fits(Math.max(...local.map((child) => child.y + child.height)), node.height, bottom, node.verticalSizing, 'bottom');
    right = fits(Math.max(...local.map((child) => child.x + child.width)), node.width, right, node.horizontalSizing, 'right');
    // A Flutter border insets the content by its width; a design stroke does not move content, so padding gives way.
    const border = node.stroke && node.strokeWidth > 0 ? node.strokeWidth : 0;
    if (border) {
      if (Math.min(top, right, bottom, left) < border) notes.add(`${node.name}: its ${border} pt border is wider than some padding, so content moves inward by up to ${border} pt in Flutter.`);
      [top, right, bottom, left] = [top, right, bottom, left].map((side) => round(Math.max(0, side - border)));
    }
    const padding: Record<string, PropValue> = top === right && right === bottom && bottom === left ? { padding: round(top) }
      : { padding: 0, paddingTop: round(top), paddingRight: round(right), paddingBottom: round(bottom), paddingLeft: round(left) };
    let flowHost = content;
    if (absolute.length) {
      const stack = add(content, 'Stack', {});
      flowHost = add(stack, 'Container', padding);
      for (const child of absolute) place(child, stack, { kind: 'stack', width: node.width, height: node.height }, node);
    } else {
      Object.assign(widgets[content].props, padding);
    }
    const horizontal = layout.direction === 'horizontal';
    if (horizontal && layout.columns) {
      // Equal columns filled row by row: a Row of Expanded cells per row, so each row is as tall as its tallest child.
      const columns = Math.max(1, layout.columns);
      if (node.horizontalSizing === 'hug') widgets[container].props.width = round(node.width);
      const rows = add(flowHost, 'Column', { crossAxisAlignment: 'stretch', mainAxisSize: 'min', spacing: round(layout.counterGap ?? 0) });
      const cellAlignment = layout.primaryAlign === 'center' ? 'topCenter' : layout.primaryAlign === 'end' ? 'topRight' : 'topLeft';
      for (let start = 0; start < flowing.length; start += columns) {
        const row = add(rows, 'Row', { crossAxisAlignment: layout.counterAlign === 'baseline' ? 'start' : layout.counterAlign, spacing: round(layout.gap) });
        const members = flowing.slice(start, start + columns);
        for (const child of members) {
          const cell = child.horizontalSizing === 'fill' ? row : add(add(row, 'Expanded', {}), 'Align', { alignment: cellAlignment });
          place(child, cell, { kind: 'flex', direction: 'horizontal', stretch: false }, node);
        }
        for (let empty = members.length; empty < columns; empty++) add(row, 'Spacer', {});
      }
      return;
    }
    if (horizontal && layout.wrap) {
      const wrap = add(flowHost, 'Wrap', {
        spacing: layout.primaryAlign === 'spaceBetween' ? 0 : round(layout.gap), runSpacing: round(layout.counterGap ?? 0), alignment: layout.primaryAlign,
        crossAxisAlignment: layout.counterAlign === 'baseline' ? 'start' : layout.counterAlign,
      });
      if (layout.counterAlign === 'baseline') notes.add(`${node.name}: a wrapping row cannot line up baselines in Flutter, so its rows line up at the top.`);
      for (const child of flowing) place(child, wrap, { kind: 'flex', direction: 'horizontal', stretch: false, wrap: true }, node);
      return;
    }
    // Only a row has a baseline to share; down a column the design starts at the left too.
    const counterAlign = layout.counterAlign === 'baseline' && !horizontal ? 'start' : layout.counterAlign;
    const noText = counterAlign === 'baseline' ? flowing.filter((child) => child.kind !== 'text').map((child) => child.name) : [];
    if (noText.length) notes.add(`${node.name}: its row lines up text baselines. ${[...new Set(noText)].join(', ')} rest${noText.length === 1 ? 's' : ''} on that line in the design; Flutter uses the baseline of the text inside, or the top of the row without any.`);
    const across = (child: DesignNode) => (horizontal ? child.verticalSizing : child.horizontalSizing);
    const stretch = flowing.length > 0 && flowing.every((child) => across(child) === 'fill');
    const hug = (horizontal ? node.horizontalSizing : node.verticalSizing) === 'hug';
    // A frame that hugs its content, or grows with it in a scrolling page, has no space to share: Expanded would fail there.
    const bounded = !horizontal && grows && placement.kind === 'flex' && placement.direction === 'vertical' && !placement.loose && node.verticalSizing === 'fill';
    const loose = hug || (!horizontal && grows && !bounded);
    const filling = loose ? flowing.filter((child) => (horizontal ? child.horizontalSizing : child.verticalSizing) === 'fill') : [];
    if (filling.length) notes.add(`${node.name} takes the size of its content, so ${[...new Set(filling.map((child) => child.name))].join(', ')} keep${filling.length === 1 ? 's' : ''} the design ${horizontal ? 'width' : 'height'} instead of filling it.`);
    const flex = add(flowHost, horizontal ? 'Row' : 'Column', {
      mainAxisAlignment: layout.primaryAlign,
      crossAxisAlignment: stretch ? 'stretch' : counterAlign,
      mainAxisSize: loose ? 'min' : 'max',
      spacing: layout.primaryAlign === 'spaceBetween' ? 0 : round(layout.gap),
    });
    for (const child of flowing) place(child, flex, { kind: 'flex', direction: layout.direction, stretch, loose }, node);
  };

  /** The layer's box in `owner`, including the drawn extent of vectors. */
  const boxOf = (node: DesignNode, owner: DesignNode) => {
    const relative = multiply(invert(owner.matrix), node.matrix);
    if (node.kind !== 'vector' && node.kind !== 'line') return boxIn(relative, node.width, node.height);
    const points = node.kind === 'line' ? [[0, 0], [node.width, 0]] : [...(node.path ?? []), ...(node.contours ?? []).flat(), ...branchesOf(node).flat()].flatMap((p) => [[p.x, p.y], ...(p.handleIn ? [p.handleIn] : []), ...(p.handleOut ? [p.handleOut] : [])]);
    const mapped = points.map(([x, y]) => apply(relative, x, y));
    const pad = node.stroke ? node.strokeWidth / 2 : 0;
    if (!mapped.length) return { x: relative[4], y: relative[5], width: node.width, height: node.height };
    const minX = Math.min(...mapped.map((p) => p[0])) - pad, minY = Math.min(...mapped.map((p) => p[1])) - pad;
    return { x: minX, y: minY, width: Math.max(...mapped.map((p) => p[0])) + pad - minX, height: Math.max(...mapped.map((p) => p[1])) + pad - minY };
  };
  const artwork = (node: DesignNode) => ['vector', 'line', 'polygon', 'star', 'boolean'].includes(node.kind) || (node.kind === 'ellipse' && !near(node.width, node.height));
  type Item = { node: DesignNode; box: { x: number; y: number; width: number; height: number } };
  /** Groups items whose spans on one axis overlap, in order along that axis. */
  const groups = (items: Item[], axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'width' : 'height';
    const sorted = [...items].sort((a, b) => a.box[axis] - b.box[axis]);
    const result: Item[][] = [];
    let end = -Infinity;
    for (const item of sorted) {
      const itemEnd = item.box[axis] + item.box[size];
      if (result.length && item.box[axis] < end - 0.5) {
        result[result.length - 1].push(item);
        end = Math.max(end, itemEnd);
      } else {
        result.push([item]);
        end = itemEnd;
      }
    }
    return result;
  };
  const bounds = (items: Item[]) => {
    const x = Math.min(...items.map((i) => i.box.x)), y = Math.min(...items.map((i) => i.box.y));
    return { x, y, width: Math.max(...items.map((i) => i.box.x + i.box.width)) - x, height: Math.max(...items.map((i) => i.box.y + i.box.height)) - y };
  };
  /**
   * One unit of a band: a single layer; layers stacked one above another (a label over its value) as their own
   * Column; or layers that really overlap in a Stack of their combined size.
   */
  const unit = (parentId: string, items: Item[], stretch: boolean, owner: DesignNode, room?: number) => {
    if (items.length === 1) { place(items[0].node, parentId, { kind: 'band', stretch, room }, owner); return; }
    const area = bounds(items);
    if (groups(items, 'y').length > 1) {
      const box = add(parentId, 'Container', { width: stretch ? null : round(area.width) });
      flowItems(box, items, area.x, area.width, area.y, owner);
      return;
    }
    const box = add(parentId, 'Container', { width: stretch ? null : round(area.width), height: round(area.height) });
    const stack = add(box, 'Stack', {});
    for (const item of items.sort((a, b) => source.nodes.indexOf(a.node) - source.nodes.indexOf(b.node))) {
      place(item.node, stack, { kind: 'stack', width: area.width, height: area.height, originX: area.x, originY: area.y }, owner);
    }
  };
  /**
   * Lays out free-placed `layers` of `owner` as a Column of vertical bands under `hostId`, starting at `top`.
   * Returns where the content ends, so the caller can keep the space below it.
   */
  const flow = (owner: DesignNode, hostId: string, layers: DesignNode[], top: number) => {
    const pinned = layers.filter((node) => node.constraints?.vertical && node.constraints.vertical !== 'min');
    if (pinned.length) notes.add(`${[...new Set(pinned.map((node) => node.name))].join(', ')}: held to the bottom, the middle or the height of ${owner.name} in the design. The responsive page follows its content downwards, so ${pinned.length === 1 ? 'it comes' : 'they come'} after the layers above; choose Keep design positions to hold ${pinned.length === 1 ? 'it' : 'them'}.`);
    return flowItems(hostId, layers.map((node) => ({ node, box: boxOf(node, owner) })), 0, owner.width, top, owner);
  };
  /** The bands of `items` (in `owner` coordinates) within the region from `originX`, `extent` wide. */
  const flowItems = (hostId: string, items: Item[], originX: number, extent: number, top: number, owner: DesignNode): number => {
    const stretches = (group: Item[]) => group.some((item) => (!artwork(item.node) || item.node.kind === 'vector') && item.box.width >= extent * 0.6);
    const content = add(hostId, 'Column', { crossAxisAlignment: 'stretch', mainAxisSize: 'min', spacing: 0 });
    let previous = top;
    for (const band of groups(items, 'y')) {
      const area = { ...bounds(band) };
      area.x -= originX; // from here on, x is measured from the region's left edge
      const gap = Math.max(0, area.y - previous);
      previous = Math.max(previous, area.y + area.height);
      const clusters = groups(band, 'x');
      // One unit, or units anchored around a centred one (a title between two icons): keep the anchors in a Stack.
      const centred = clusters.length > 1 && clusters.some((cluster) => { const part = bounds(cluster); return Math.abs(part.x - originX + part.width / 2 - extent / 2) < 1 && !stretches(cluster); });
      if (clusters.length === 1 || centred) {
        // A unit spanning most of the width (a label at one edge, a value at the other) stretches with its margins
        // rather than staying centred at its design width.
        const set = band.length === 1 && band[0].node.constraints?.horizontal;
        const held = set ? anchorOf(band[0].node, area.x, area.width, extent, true) : horizontalAnchor(area.x, area.width, extent, true);
        const stretch = centred || (set ? held === 'stretch' : stretches(band) || (held === 'center' && area.width >= extent * 0.5));
        const anchor = stretch ? 'stretch' : held;
        const slot = add(content, 'Container', {
          padding: 0, paddingTop: round(gap), paddingBottom: 0,
          paddingLeft: anchor === 'left' || (anchor === 'stretch' && !centred) ? round(area.x) : 0,
          paddingRight: anchor === 'right' || (anchor === 'stretch' && !centred) ? round(Math.max(0, extent - area.x - area.width)) : 0,
          alignment: anchor === 'stretch' ? 'none' : anchor === 'center' ? 'topCenter' : anchor === 'right' ? 'topRight' : 'topLeft',
        });
        if (centred) {
          // Positions are kept relative to the full width, so each unit stays at its edge or in the centre.
          const box = add(slot, 'Container', { height: round(area.height) });
          const stack = add(box, 'Stack', {});
          for (const item of band) place(item.node, stack, { kind: 'stack', width: extent, height: area.height, originX, originY: area.y }, owner);
        } else {
          unit(slot, band, stretch, owner);
        }
        continue;
      }
      // Side by side: a Row. Wide units share the width by their design widths; the gaps between units are
      // proportional spacers, so a narrower screen shrinks the gaps before anything overlaps. A band that runs
      // past the edge in the design (like a tab strip) scrolls sideways at its design widths instead.
      // Text boxes are often drawn wider than their words, so text counts by an estimate of its widest line.
      const reach = Math.max(...band.map((item) => {
        if (item.node.kind !== 'text') return item.box.x - originX + item.box.width;
        const longest = Math.max(...(item.node.text ?? '').split('\n').map((line) => line.length));
        return item.box.x - originX + Math.min(item.box.width, longest * (item.node.fontSize ?? 16) * 0.6);
      }));
      const overflows = reach > extent + 0.5;
      const slot = add(content, 'Container', {
        padding: 0, paddingTop: round(gap), paddingBottom: 0, paddingLeft: overflows ? 0 : round(area.x), paddingRight: overflows ? 0 : round(Math.max(0, extent - area.x - area.width)),
      });
      let rowHost = slot;
      if (overflows) {
        rowHost = add(slot, 'SingleChildScrollView', { direction: 'horizontal' });
        const names = band.map((item) => item.node.name);
        notes.add(`${[...new Set(names)].join(', ')}: wider than ${owner === frame ? 'the screen' : owner.name} in the design (${round(area.x + area.width)} of ${round(extent)} pt), so the row scrolls sideways.`);
      }
      const row = add(rowHost, 'Row', { crossAxisAlignment: 'start', mainAxisSize: overflows ? 'min' : 'max', spacing: 0 });
      if (overflows && area.x > 0.5) add(row, 'SizedBox', { width: round(area.x) });
      let x = area.x;
      for (const [at, cluster] of clusters.entries()) {
        const part = { ...bounds(cluster) };
        part.x -= originX;
        const wide = !overflows && (stretches(cluster) || (!cluster.every((item) => artwork(item.node)) && part.width >= extent * 0.3));
        // A text as wide as its words takes some of the gap beside it, in case the app's font draws wider.
        let room: number | undefined;
        if (cluster.length === 1 && oneLine(cluster[0].node) && !wide && !overflows) {
          const atEnd = cluster[0].node.textAlign === 'right';
          const next = at + 1 < clusters.length ? bounds(clusters[at + 1]).x - originX : extent;
          const gap = atEnd ? part.x - x : at + 1 < clusters.length ? next - part.x - part.width : 0;
          room = Math.max(0, Math.min(gap, part.width * 0.2));
          if (atEnd) part.x -= room;
          part.width += room;
        }
        const space = part.x - x;
        if (space > 0.5) add(row, overflows ? 'SizedBox' : 'Spacer', overflows ? { width: round(space) } : { flex: Math.max(1, Math.round(space)) });
        x = part.x + part.width;
        let host: string = wide ? add(row, 'Expanded', { flex: Math.max(1, Math.round(part.width)) }) : row;
        if (part.y - area.y > 0.5) host = add(host, 'Container', { padding: 0, paddingTop: round(part.y - area.y) });
        unit(host, cluster, wide, owner, room);
      }
    }
    return previous;
  };
  /**
   * The page body: a scrolling Column of bands. A full-width bar resting on the bottom edge goes into the page's
   * Bottom bar part (Scaffold.bottomNavigationBar), so it stays on the screen's bottom edge however short the page is,
   * and its color reaches the edge under the home indicator. Returns that part's root, built as its own tree.
   */
  const responsiveBody = (bodyId: string, layers: DesignNode[], top: number): string | undefined => {
    const bottomBar = layers.find((node) => { const box = boxOf(node, frame); return near(box.x, 0) && near(box.width, frame.width) && near(box.y + box.height, frame.height) && box.height <= 120; });
    const column = add(bodyId, 'Column', { crossAxisAlignment: 'stretch', mainAxisSize: 'max', spacing: 0 });
    const scrollSlot = add(column, 'Expanded', {});
    const scroll = add(scrollSlot, 'SingleChildScrollView', {});
    flow(frame, scroll, layers.filter((node) => node !== bottomBar), top);
    if (!bottomBar) return undefined;
    // A bar whose content already stops well above its bottom edge was drawn with room for the home indicator.
    const box = boxOf(bottomBar, frame);
    const ends = kids(bottomBar).map((child) => { const inner = boxOf(child, frame); return inner.y + inner.height - box.y; });
    const contentEnd = ends.length ? Math.max(...ends) : box.height;
    const leavesRoom = box.height - contentEnd >= 20;
    const part = add(null, 'BottomBar', { backgroundColor: bottomBar.gradient ? null : bottomBar.fill ?? frame.fill ?? source.pageBackground ?? null, safeArea: !leavesRoom });
    if (bottomBar.assetId || bottomBar.extraFills?.length || bottomBar.gradient) notes.add(`${bottomBar.name}: the area under the home indicator has one plain color.`);
    place(bottomBar, part, { kind: 'band', stretch: true }, frame);
    notes.add(leavesRoom
      ? `${bottomBar.name}: became the page's bottom bar, on the screen's bottom edge however short the page is. Its content already leaves ${round(box.height - contentEnd)} pt below for the home indicator, so the bar's safe area is off.`
      : `${bottomBar.name}: became the page's bottom bar, on the screen's bottom edge however short the page is. Its content sits above the home indicator (the bar's safe area is on) and its color reaches the screen edge.`);
    return part;
  };

  const pageId = options.newId();
  const rootId = options.newId();
  const body = add(null, 'Container', { ...decoration(frame), color: frame.gradient ? null : frame.fill ?? null }, frame.name);
  report(frame, true);
  const pageHost = fillLayers(body, frame);
  let children = kids(frame);
  if (frame.layout) notes.add(`${frame.name}: the page body's auto layout is converted as ${choices.layout === 'fixed' ? 'free placement' : 'responsive bands'}.`);
  const texts = (node: DesignNode): string[] => [...(node.kind === 'text' ? [node.text ?? ''] : []), ...kids(node).flatMap(texts)];
  // Device chrome belongs to the device: a drawn status bar is replaced by the real one through Safe area.
  const statusBar = children.find((child) => isDrawnStatusBar(child, frame, texts));
  let top = 0;
  if (statusBar && choices.statusBar === 'device') {
    children = children.filter((child) => child !== statusBar);
    top = statusBar.height;
    notes.add(`${statusBar.name}: the drawn status bar is left out; the page uses the device's own status bar (Safe area on), so the clock and icons are not doubled.`);
  } else if (statusBar) {
    notes.add(`${statusBar.name}: the drawn status bar is kept as content, as chosen; on a phone the real status bar shows over it.`);
  }
  const safeArea = !!statusBar && choices.statusBar === 'device';
  let bar: string | undefined;
  if (choices.layout === 'fixed') {
    const stack = add(pageHost, 'Stack', {});
    for (const child of children) place(child, stack, { kind: 'stack', width: frame.width, height: frame.height, originY: top }, frame);
  } else {
    bar = responsiveBody(pageHost, children, top);
  }
  const kept = new Set(instances.map((instance) => instance.widgetId));
  count -= foldSpacingWrappers(widgets, body, kept);
  if (bar) count -= foldSpacingWrappers(widgets, bar, kept);
  // The body and the bottom bar are separate trees under the page, each inserted in one edit.
  const treeOf = (root: string) => {
    const tree: Record<string, Widget> = {};
    const visit = (id: string) => { tree[id] = widgets[id]; widgets[id].children.forEach(visit); };
    visit(root);
    return tree;
  };
  const operations: BuilderOperation[] = [
    { type: 'addPage', id: pageId, rootId, name: frame.name.slice(0, 64) || 'Page', route: options.route },
    { type: 'updateProps', id: rootId, props: { showAppBar: false, safeArea, backgroundColor: frame.fill ?? source.pageBackground ?? null } },
    { type: 'insertTree', rootId: body, widgets: bar ? treeOf(body) : widgets, parentId: rootId },
    ...(bar ? [{ type: 'insertTree' as const, rootId: bar, widgets: treeOf(bar), parentId: rootId }] : []),
  ];
  return { operations, pageId, widgetCount: count, notes: [...notes], instances };
}

const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
/** Each side of a Container's padding or margin: the per-side value, or the uniform one when the side is unset. */
const edgeValues = (props: Record<string, PropValue>, edge: 'padding' | 'margin') =>
  sides.map((side) => Number(props[`${edge}${side}`] ?? props[edge] ?? 0) || 0);

/**
 * Removes wrappers that only add space. Placement makes an unnamed Container with nothing but padding around a single
 * Container; in Flutter that wrapper is just Padding, so it lays out exactly like the child with that much more margin
 * (Container applies margin outside its size and decoration). The child keeps its name, size, decoration and alignment.
 * A wrapper with a size, decoration, alignment, margin of its own, name or logic is kept, and so is a child that is a
 * component instance (its margin would make instances differ). Returns how many wrappers were removed.
 */
export function foldSpacingWrappers(widgets: Record<string, Widget>, rootId: string, keep: ReadonlySet<string>): number {
  const spacingOnly = (widget: Widget) => {
    // Anything beyond type, props and children (a name, opacity, bindings, logic, responsive values) keeps the wrapper.
    if (widget.type !== 'Container' || widget.children.length !== 1 || Object.keys(widget).some((key) => !['type', 'props', 'children'].includes(key))) return false;
    const defaults = propsFor('Container', {});
    return Object.entries(widget.props).every(([key, value]) => /^padding/.test(key) || value === defaults[key]);
  };
  let folded = 0;
  const visit = (id: string) => {
    const widget = widgets[id];
    widget.children = widget.children.map((childId) => {
      let current = childId;
      for (;;) {
        const wrapper = widgets[current];
        const inner = wrapper && spacingOnly(wrapper) ? widgets[wrapper.children[0]] : undefined;
        if (!inner || inner.type !== 'Container' || keep.has(wrapper.children[0]) || edgeValues(inner.props, 'margin').some((value) => value !== 0)) break;
        const [top, right, bottom, left] = edgeValues(wrapper.props, 'padding');
        inner.props = { ...inner.props, margin: 0, marginTop: top, marginRight: right, marginBottom: bottom, marginLeft: left };
        const next = wrapper.children[0];
        delete widgets[current];
        folded++;
        current = next;
      }
      return current;
    });
    for (const child of widget.children) visit(child);
  };
  visit(rootId);
  return folded;
}

/** A Builder component name from a design name: capitalised words, letters and digits, unique against `taken`. */
function componentName(name: string, taken: ReadonlySet<string>): string {
  const words = name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('').slice(0, 56);
  if (!/^[A-Z]/.test(base)) base = `Design${base}`.slice(0, 56);
  let result = base;
  for (let index = 2; taken.has(result); index++) result = `${base}${index}`;
  return result;
}

/** A parameter name from a layer name: lowerCamel letters and digits, unique against `taken`. */
function paramName(name: string, taken: ReadonlySet<string>): string {
  // Converted layer names carry a number for uniqueness on the page (Change3); the parameter takes the plain name.
  // Each word drops that number too: the color of layer Badge2 is badgeColor.
  const words = name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).map((word) => word.replace(/(?<=[A-Za-z])\d+$/, '')).filter(Boolean);
  let base = words.map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word.toLowerCase())).join('').slice(0, 56);
  if (!/^[a-z]/.test(base)) base = `text${base}`;
  if (['key', 'child', 'context', 'text', 'value', 'default', 'new', 'class', 'is', 'in'].includes(base)) base = `${base}Text`;
  let result = base;
  for (let index = 2; taken.has(result); index++) result = `${base}${index}`;
  return result;
}

/**
 * Turn converted design instances into Builder components, after the pages are added. The instances of one design
 * component that convert to the same widgets, apart from their text, share one component: the first is extracted, its
 * differing texts become String parameters, and the others are replaced by instances with their own values. Instances
 * that differ in more than text (overridden fills, shadows or sizes) keep their editable widgets and are reported.
 * Inner instances are shared before the ones around them, so a shared outer component uses the inner component.
 */
/** Color properties a design instance may override and a component parameter can set. */
const shareableColors: Record<string, readonly string[]> = { Container: ['color', 'borderColor'], Text: ['color'], Icon: ['color'] };

export function shareComponents(document: BuilderDocument, instances: readonly ConvertedInstance[], newId: () => string): { operations: BuilderOperation[]; components: string[]; notes: string[] } {
  const operations: BuilderOperation[] = [];
  const notes: string[] = [];
  const created: string[] = [];
  let doc = document;
  const run = (ops: BuilderOperation[]) => { doc = applyOperations(doc, ops); operations.push(...ops); };
  const taken = new Set([...(doc.components ?? []).map((component) => component.name), ...doc.pages.map((page) => page.name)]);
  const parentOf = (id: string) => Object.entries(doc.widgets).find(([, widget]) => widget.children.includes(id))?.[0];
  const depth = (id: string) => { let d = 0; for (let at = parentOf(id); at; at = parentOf(at)) d++; return d; };
  /**
   * The widgets of an instance in a fixed order, as a shape without names, texts and colors, and the values that
   * may differ between instances: texts, and the colors a Color parameter can set. Whether a color is set stays in
   * the shape, because a missing border or fill is a different widget, not a different value.
   */
  const read = (id: string) => {
    const texts: { id: string; name: string; prop: string; type: 'String' | 'Color'; value: string }[] = [];
    const shape = (at: string): unknown => {
      const widget = doc.widgets[at];
      const props: Record<string, unknown> = { ...widget.props };
      const label = widget.name ?? widget.type;
      if (widget.type === 'Text') { texts.push({ id: at, name: widget.name ?? 'text', prop: 'text', type: 'String', value: String(props.text ?? '') }); delete props.text; }
      for (const prop of shareableColors[widget.type] ?? []) {
        const value = props[prop];
        if (typeof value !== 'string') continue;
        texts.push({ id: at, name: `${label} ${prop === 'color' ? 'color' : prop.replace(/Color$/, ' color')}`, prop, type: 'Color', value });
        props[prop] = '*';
      }
      return [widget.type, props, widget.opacity ?? 1, widget.children.map(shape)];
    };
    return { shape: JSON.stringify(shape(id)), texts };
  };
  const groups = new Map<string, ConvertedInstance[]>();
  for (const instance of instances) groups.set(instance.componentId, [...(groups.get(instance.componentId) ?? []), instance]);
  const order = [...groups.values()].map((group) => ({ group, depth: Math.max(...group.filter((entry) => doc.widgets[entry.widgetId]).map((entry) => depth(entry.widgetId)), -1) }))
    .sort((a, b) => b.depth - a.depth);
  for (const { group } of order) {
    const present = group.filter((entry) => doc.widgets[entry.widgetId]);
    if (!present.length) continue;
    const readings = present.map((entry) => ({ entry, ...read(entry.widgetId) }));
    const counts = new Map<string, number>();
    for (const reading of readings) counts.set(reading.shape, (counts.get(reading.shape) ?? 0) + 1);
    const shape = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const sharing = readings.filter((reading) => reading.shape === shape);
    const differing = readings.length - sharing.length;
    const label = present[0].componentName;
    if (differing) notes.push(`${label}: ${differing} instance${differing === 1 ? ' differs' : 's differ'} from the component in more than text and colors (overridden strokes, shadows, sizes or a missing fill or border), so ${differing === 1 ? 'it stays' : 'they stay'} as editable widgets.`);
    // One matching instance gains nothing from a component: it stays as editable widgets.
    if (sharing.length < 2) { notes.push(`${label}: only one instance converts to the same widgets, so it stays as editable widgets rather than a one-use component.`); continue; }
    const [first, ...rest] = sharing;
    const name = componentName(label, taken);
    taken.add(name);
    const componentId = newId();
    // Instances keep the layer names the conversion gave the widgets they replace (StockRow, StockRow2…).
    const firstName = doc.widgets[first.entry.widgetId].name;
    const firstInstance = newId();
    run([
      { type: 'extractComponent', id: first.entry.widgetId, componentId, instanceId: firstInstance, name },
      ...(firstName ? [{ type: 'renameWidget', id: firstInstance, name: firstName } as BuilderOperation] : []),
    ]);
    created.push(name);
    // A text or color that differs between the sharing instances becomes a String or Color parameter, with the first instance's value.
    const params: { index: number; name: string }[] = [];
    const used = new Set<string>();
    first.texts.forEach((text, index) => {
      if (rest.every((other) => other.texts[index].value === text.value)) return;
      const param = paramName(text.name, used);
      used.add(param);
      params.push({ index, name: param });
    });
    run(params.flatMap(({ index, name: param }) => [
      { type: 'addVariable', scope: 'param', pageId: componentId, variable: { name: param, type: first.texts[index].type, initial: first.texts[index].value } } as BuilderOperation,
      { type: 'setBinding', id: first.texts[index].id, prop: first.texts[index].prop, ref: { scope: 'param', name: param } } as BuilderOperation,
    ]));
    for (const other of rest) {
      const parentId = parentOf(other.entry.widgetId)!;
      const index = doc.widgets[parentId].children.indexOf(other.entry.widgetId);
      const id = newId();
      const { opacity, name: otherName } = doc.widgets[other.entry.widgetId];
      run([
        { type: 'removeWidget', id: other.entry.widgetId },
        { type: 'addWidget', id, widgetType: 'ComponentInstance', parentId, index, props: { component: componentId } },
        ...(opacity !== undefined ? [{ type: 'setOpacity', id, opacity } as BuilderOperation] : []),
        ...(otherName ? [{ type: 'renameWidget', id, name: otherName } as BuilderOperation] : []),
        ...params.filter(({ index: at }) => other.texts[at].value !== first.texts[at].value)
          .map(({ index: at, name: param }) => ({ type: 'setComponentArg', id, param, value: { literal: other.texts[at].value } }) as BuilderOperation),
      ]);
    }
    if (params.length) notes.push(`${name}: ${sharing.length} instance${sharing.length === 1 ? '' : 's'} share the component; ${params.map((param) => param.name).join(', ')} ${params.length === 1 ? 'is a parameter' : 'are parameters'}.`);
  }
  return { operations, components: created, notes };
}

/** A route from a page name: /lowercase-words, made unique against `taken`. */
export function routeFor(name: string, taken: ReadonlySet<string>): string {
  const base = `/${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page'}`;
  let route = base;
  for (let index = 2; taken.has(route); index++) route = `${base}-${index}`;
  return route;
}
