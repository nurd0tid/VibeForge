// The Design Studio painter, shared by the canvas and image export so both render the same pixels.
import { defaultPointCount, shapePath } from '@/lib/design-shapes';
import { cornersOf, traceBox } from '@/lib/design-corners';
import { applyCase, caseChar } from '@/lib/design-text-case';
import { branchPaths, networkOf } from '@/lib/design-network';
import { placeOnPath } from '@/lib/design-text-path';
import { lineDirection, wrapParagraphs } from '@/lib/design-text-wrap';
export { lineDirection } from '@/lib/design-text-wrap';
export { applyCase };
import type { BlendMode, Paint, DesignNode, Gradient, PathPoint, Shadow, TextRange } from './client';

export type ImageSource = CanvasImageSource & { width: number; height: number };
type Context = CanvasRenderingContext2D;
// The fill rule of the layer being painted (compound paths), set while painting it.
let activeRule: CanvasFillRule = 'nonzero';

/** The CSS font of a text layer; a named family falls back to the system UI font. */
export function fontFor(node: Pick<DesignNode, 'fontWeight' | 'fontSize' | 'fontFamily'>, scale = 1) {
  const family = node.fontFamily ? `"${node.fontFamily.replace(/["\\]/g, '')}", system-ui` : 'system-ui';
  return `${node.fontWeight ?? 400} ${(node.fontSize ?? 16) * scale}px ${family}`;
}

/** Trace a vector path: straight segments, or cubic ones where an anchor has a handle. */
export function tracePath(context: Context | Path2D, path: PathPoint[], closed: boolean) {
  if (!path.length) return;
  context.moveTo(path[0].x, path[0].y);
  const segment = (from: PathPoint, to: PathPoint) => {
    if (!from.handleOut && !to.handleIn) context.lineTo(to.x, to.y);
    else {
      const [c1x, c1y] = from.handleOut ?? [from.x, from.y];
      const [c2x, c2y] = to.handleIn ?? [to.x, to.y];
      context.bezierCurveTo(c1x, c1y, c2x, c2y, to.x, to.y);
    }
  };
  for (let index = 1; index < path.length; index++) segment(path[index - 1], path[index]);
  if (closed && path.length > 2) {
    segment(path.at(-1)!, path[0]);
    context.closePath();
  }
}

const compositeNames: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over', darken: 'darken', multiply: 'multiply', colorBurn: 'color-burn', lighten: 'lighten', screen: 'screen',
  colorDodge: 'color-dodge', overlay: 'overlay', softLight: 'soft-light', hardLight: 'hard-light', difference: 'difference',
  exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
export const compositeFor = (mode: BlendMode | undefined) => compositeNames[mode ?? 'normal'] ?? 'source-over';

/** Scale of the current transform, for effects measured in device pixels (shadows, blur). */
function deviceScale(context: Context) {
  const { a, b, c, d } = context.getTransform();
  return Math.sqrt(Math.abs(a * d - b * c));
}

const rectangular = (node: DesignNode) => !['ellipse', 'polygon', 'star', 'vector', 'line', 'text', 'group', 'boolean', 'slice'].includes(node.kind);

/** Trace a vector's or boolean layer's compound path: its own path and every extra closed subpath. */
export function traceCompound(context: Context | Path2D, node: Pick<DesignNode, 'kind' | 'path' | 'closed' | 'contours'>) {
  if (node.kind === 'vector') tracePath(context, node.path ?? [], node.closed);
  for (const contour of node.contours ?? []) tracePath(context, contour, true);
}

/** Trace a vector network's branches, which are stroked but never filled. */
export function traceBranches(context: Context | Path2D, node: Pick<DesignNode, 'path' | 'closed' | 'branches'>) {
  if (node.branches?.length) for (const branch of branchPaths(networkOf(node))) tracePath(context, branch, false);
}

/** The fill rule of a compound path. */
export const fillRuleOf = (node: Pick<DesignNode, 'fillRule'>): CanvasFillRule => (node.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');

/** Clip the context to a mask layer's shape; the transform must already map the mask's local box. */
export function clipToMask(context: Context, mask: DesignNode) {
  context.beginPath();
  if (mask.kind === 'text' || mask.kind === 'line') context.rect(0, 0, mask.width, Math.max(mask.height, mask.strokeWidth));
  else traceOutline(context, mask);
  context.clip(fillRuleOf(mask));
}

/** Add the layer's outline to the current path, grown (or shrunk, when negative) by `spread`. */
function traceOutline(context: Context, node: DesignNode, spread = 0) {
  const { width, height } = node;
  if (node.kind === 'ellipse') {
    context.ellipse(width / 2, height / 2, Math.max(0, width / 2 + spread), Math.max(0, height / 2 + spread), 0, 0, 2 * Math.PI);
    return;
  }
  if (rectangular(node)) {
    traceBox(context, node, spread);
    return;
  }
  // Polygons, stars and vectors grow about their center so their box gains `spread` on every side.
  const scaled = spread !== 0 && width > 0 && height > 0;
  if (scaled) {
    context.save();
    context.translate(width / 2, height / 2);
    context.scale(Math.max(0, width + 2 * spread) / width, Math.max(0, height + 2 * spread) / height);
    context.translate(-width / 2, -height / 2);
  }
  if (node.kind === 'polygon' || node.kind === 'star') {
    const commands = shapePath(node.kind, width, height, node.pointCount ?? defaultPointCount(node.kind), node.innerRadius, node.cornerRadius);
    for (const command of commands) {
      if (command.kind === 'move') context.moveTo(command.x, command.y);
      else if (command.kind === 'line') context.lineTo(command.x, command.y);
      else if (command.kind === 'cubic') context.bezierCurveTo(command.x1, command.y1, command.x2, command.y2, command.x, command.y);
      else context.closePath();
    }
  } else if (node.kind === 'vector' || node.kind === 'boolean') traceCompound(context, node);
  if (scaled) context.restore();
}

/** Sample the gradient's color at `t` (0 to 1) as premultiplication-free RGBA. */
function sample(stops: Gradient['stops'], t: number): [number, number, number, number] {
  const rgba = (hex: string): [number, number, number, number] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).concat(hex.length === 9 ? parseInt(hex.slice(7, 9), 16) : 255) as [number, number, number, number];
  if (t <= stops[0].position) return rgba(stops[0].color);
  for (let index = 1; index < stops.length; index++) {
    const [from, to] = [stops[index - 1], stops[index]];
    if (t <= to.position) {
      const span = to.position - from.position || 1;
      const k = (t - from.position) / span;
      const [a, b] = [rgba(from.color), rgba(to.color)];
      return a.map((value, at) => value + (b[at] - value) * k) as [number, number, number, number];
    }
  }
  return rgba(stops.at(-1)!.color);
}

const diamondCache = new Map<string, HTMLCanvasElement>();
/** A diamond gradient, rasterized once per gradient into a tile that is stretched over the layer's box. */
function diamondTile(gradient: Gradient, width: number, height: number): HTMLCanvasElement | undefined {
  const size = 256;
  const key = JSON.stringify([gradient, Math.round((width / Math.max(height, 0.01)) * 100)]);
  const cached = diamondCache.get(key);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  tile.width = tile.height = size;
  const context = tile.getContext('2d');
  if (!context) return undefined;
  const image = context.createImageData(size, size);
  const [cx, cy] = gradient.center ?? [0.5, 0.5];
  const [rx, ry] = gradient.radius ?? [0.5, 0.5];
  const radians = (gradient.angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Box fractions to pixels, rotate into the diamond's axes, then measure its L1 distance.
      const [dx, dy] = [((x + 0.5) / size - cx) * width, ((y + 0.5) / size - cy) * height];
      const [u, v] = [dx * cos + dy * sin, -dx * sin + dy * cos];
      const t = Math.min(1, Math.abs(u) / (rx * width || 1) + Math.abs(v) / (ry * height || 1));
      image.data.set(sample(gradient.stops, t).map(Math.round), (y * size + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  if (diamondCache.size > 64) diamondCache.delete(diamondCache.keys().next().value!);
  diamondCache.set(key, tile);
  return tile;
}

/**
 * The paint for a gradient: a canvas gradient or pattern, and the transform to fill it under. The path is built
 * before the transform is applied, so only the paint moves: radial gradients become elliptical and rotate.
 */
export function gradientPaint(context: Context, gradient: Gradient, width: number, height: number): { style: CanvasGradient | CanvasPattern; transform?: DOMMatrix2DInit } | undefined {
  const kind = gradient.kind ?? 'linear';
  const [cx, cy] = gradient.center ?? [0.5, 0.5];
  const [rx, ry] = gradient.radius ?? [0.5, 0.5];
  const radians = (gradient.angle * Math.PI) / 180;
  const addStops = (result: CanvasGradient) => {
    for (const stop of gradient.stops) result.addColorStop(stop.position, stop.color);
    return result;
  };
  if (kind === 'linear') {
    if (gradient.handles && gradient.handles.length >= 2) {
      const [[sx, sy], [ex, ey]] = gradient.handles;
      return { style: addStops(context.createLinearGradient(sx * width, sy * height, ex * width, ey * height)) };
    }
    // Through the box center at a clockwise angle, spanning the box along that direction.
    const [dx, dy] = [Math.cos(radians), Math.sin(radians)];
    const half = Math.abs((width / 2) * dx) + Math.abs((height / 2) * dy);
    return { style: addStops(context.createLinearGradient(width / 2 - dx * half, height / 2 - dy * half, width / 2 + dx * half, height / 2 + dy * half)) };
  }
  if (kind === 'angular') return { style: addStops(context.createConicGradient(radians, cx * width, cy * height)) };
  if (kind === 'radial') {
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    const [sx, sy] = [Math.max(rx * width, 0.001), Math.max(ry * height, 0.001)];
    // A unit circle stretched to the radii, rotated, and moved to the center.
    return { style: addStops(context.createRadialGradient(0, 0, 0, 0, 0, 1)), transform: { a: cos * sx, b: sin * sx, c: -sin * sy, d: cos * sy, e: cx * width, f: cy * height } };
  }
  const tile = width > 0 && height > 0 ? diamondTile(gradient, width, height) : undefined;
  const pattern = tile && context.createPattern(tile, 'no-repeat');
  if (!pattern) return undefined;
  return { style: pattern, transform: { a: width / tile.width, b: 0, c: 0, d: height / tile.height, e: 0, f: 0 } };
}

/** Where an image fill is drawn: covering the box, zoomed and shifted by its crop; centered without one. */
export function imagePlacement(node: Pick<DesignNode, 'width' | 'height' | 'imageCrop'>, image: { width: number; height: number }) {
  const crop = node.imageCrop ?? { zoom: 1, x: 0.5, y: 0.5 };
  const cover = Math.max(node.width / image.width, node.height / image.height) * crop.zoom;
  const [width, height] = [image.width * cover, image.height * cover];
  return { x: (node.width - width) * crop.x, y: (node.height - height) * crop.y, width, height };
}

/** The visible fills above a layer's base fill, bottom to top. */
export const shownFills = (node: Pick<DesignNode, 'extraFills'>): Paint[] => (node.extraFills ?? []).filter((paint) => !paint.hidden);

/** Fill the current path with a solid color or a gradient. */
function fillWith(context: Context, paint: string | { style: CanvasGradient | CanvasPattern; transform?: DOMMatrix2DInit }, rule: CanvasFillRule = activeRule) {
  if (typeof paint === 'string' || !paint.transform) {
    context.fillStyle = typeof paint === 'string' ? paint : paint.style;
    context.fill(rule);
    return;
  }
  context.save();
  const { a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = paint.transform;
  context.transform(a, b, c, d, e, f);
  context.fillStyle = paint.style;
  context.fill(rule);
  context.restore();
}

// Shapes drawn this far away (in device pixels) cast only their shadow onto the visible canvas.
const away = 60_000;

/** Set a shadow whose shape is drawn `away` device pixels to the left, so only the shadow shows. */
function farShadow(context: Context, shadow: Shadow) {
  const scale = deviceScale(context);
  const { a, b, c, d, e, f } = context.getTransform();
  context.shadowColor = shadow.color;
  context.shadowBlur = shadow.blur * scale;
  context.shadowOffsetX = a * shadow.x + c * shadow.y + away;
  context.shadowOffsetY = b * shadow.x + d * shadow.y;
  context.setTransform(a, b, c, d, e - away, f);
}

/** Whether text needs shaping or reordering that placing one glyph per character cannot give. */
export const needsShaping = (text: string) => /[\u0590-\u08ff\u0900-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(text);

/** Text lines as laid out: wrapped to the layer's width, with an ellipsis where the line limit cuts. */
export function textLines(context: Context, node: DesignNode): { text: string; y: number; rtl: boolean }[] {
  return richLayout(context, node).map((line) => ({ text: line.runs.map((run) => run.text).join(''), y: line.y, rtl: line.rtl }));
}

/** The height of a text layer's lines (its box for text on a path): at least one line, each as tall as its largest text. */
export function textHeight(context: Context, node: DesignNode): number {
  if (node.textPath) return node.height;
  return richLayout(context, node).at(-1)?.bottom ?? node.lineHeight ?? (node.fontSize ?? 16) * 1.2;
}

/** What is already painted under a layer, with each canvas's place on the one being painted. */
export type Backdrop = { canvas: HTMLCanvasElement; x: number; y: number };

/** Paint one layer in its local box (the transform maps the box), with its effects, blend mode and blur. */
export function paintNode(context: Context, node: DesignNode, scale: number, images: ReadonlyMap<string, ImageSource>, effects?: { blend: BlendMode; blur: number; backdrop?: Backdrop[] }) {
  // Masks clip their siblings instead of painting; boolean operands paint through their boolean layer.
  if (node.kind === 'group' || node.isMask || node.operand) return;
  activeRule = fillRuleOf(node);
  const blend = effects?.blend ?? node.blendMode;
  const blur = effects?.blur ?? node.blur ?? 0;
  context.save();
  if (blend && blend !== 'normal') context.globalCompositeOperation = compositeFor(blend);
  if (node.backgroundBlur && node.backgroundBlur > 0) blurBehind(context, node, node.backgroundBlur, effects?.backdrop);
  if (blur > 0) context.filter = `blur(${blur * deviceScale(context)}px)`;
  paintShape(context, node, scale, images);
  context.restore();
  activeRule = 'nonzero';
}

/** Draw actual layer paths and glyph contours without fills, images, or visual effects. */
export function paintWireframeNode(context: Context, node: DesignNode, scale: number) {
  if (node.kind === 'group' || node.isMask || node.operand) return;
  context.save();
  context.globalAlpha = 1;
  context.strokeStyle = '#f3f4f6';
  context.lineWidth = Math.max(0.75, 1 / Math.max(scale, 0.01));
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (node.kind === 'text') {
    if (node.textPath) {
      for (const glyph of pathText(context, node)) {
        context.save();
        context.translate(glyph.x, glyph.y);
        context.rotate(glyph.angle);
        context.font = runFont(node, glyph.style);
        context.letterSpacing = `${glyph.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
        context.strokeText(glyph.text, 0, 0);
        context.restore();
      }
    } else {
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      for (const line of richLayout(context, node)) {
        const start = node.textAlign === 'center' ? (node.width - line.width) / 2 : node.textAlign === 'right' ? node.width - line.width : 0;
        for (const run of line.runs) {
          context.font = runFont(node, run.style);
          context.letterSpacing = `${run.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
          context.direction = line.rtl ? 'rtl' : 'ltr';
          context.strokeText(run.text, start + run.x, line.y);
        }
      }
      context.letterSpacing = '0px';
    }
  } else if (node.kind === 'line') {
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(node.width, node.height);
    context.stroke();
  } else {
    context.beginPath();
    traceOutline(context, node);
    context.stroke();
    if (node.assetId) {
      context.beginPath();
      context.moveTo(0, 0); context.lineTo(node.width, node.height);
      context.moveTo(node.width, 0); context.lineTo(0, node.height);
      context.stroke();
    }
  }
  context.restore();
}

/** Blur what is already painted under the layer's shape, as a background blur does. */
function blurBehind(context: Context, node: DesignNode, radius: number, backdrop: Backdrop[] = [{ canvas: context.canvas, x: 0, y: 0 }]) {
  context.save();
  context.beginPath();
  if (node.kind === 'text') context.rect(0, 0, node.width, node.height);
  else traceOutline(context, node);
  context.clip(fillRuleOf(node));
  const blur = radius * deviceScale(context);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = 'source-over';
  context.filter = `blur(${blur}px)`;
  for (const { canvas, x, y } of backdrop) context.drawImage(canvas, x, y);
  context.restore();
}

const scratch: HTMLCanvasElement[] = [];
let software = false;
/** Forget every offscreen canvas after the graphics process dropped them; `cpu` draws the new ones without it. */
export function resetCanvases(cpu: boolean) {
  software = cpu;
  scratch.length = 0;
  diamondCache.clear();
}
/** A reusable offscreen canvas of at least the given size, cleared. */
export function scratchCanvas(index: number, width: number, height: number): CanvasRenderingContext2D | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = (scratch[index] ??= document.createElement('canvas'));
  if (canvas.width < width || canvas.height < height) {
    canvas.width = Math.max(canvas.width, width);
    canvas.height = Math.max(canvas.height, height);
  }
  const context = canvas.getContext('2d', { willReadFrequently: software || index === 1 });
  if (!context) return undefined;
  if (context.isContextLost?.()) {
    // A lost surface stays empty; the next frame gets a new one.
    delete scratch[index];
    return undefined;
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, width, height);
  return context;
}

/** Free the canvases containers were drawn into, which an export can make much larger than the screen. */
export function releaseScratch() {
  for (const canvas of scratch.splice(2)) if (canvas) canvas.width = canvas.height = 0;
}

/** Device-pixel bounds of a layer's box under a transform. */
function deviceBounds(transform: DOMMatrix, width: number, height: number) {
  const points = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => transform.transformPoint({ x, y }));
  return {
    left: Math.floor(Math.min(...points.map((point) => point.x))), top: Math.floor(Math.min(...points.map((point) => point.y))),
    right: Math.ceil(Math.max(...points.map((point) => point.x))), bottom: Math.ceil(Math.max(...points.map((point) => point.y))),
  };
}

/** A soft mask: an alpha or luminance mask layer and the device transform of its box. */
export type SoftMask = { mask: DesignNode; transform: DOMMatrix };

/**
 * Paint a layer through alpha and luminance masks: the layer is drawn offscreen, each mask is painted with its own
 * paint, and the layer keeps only the mask's opacity (alpha) or brightness times opacity (luminance).
 * The context's transform must map the layer's box; its clip still applies to the result.
 */
export function paintSoftMasked(context: Context, masks: SoftMask[], scale: number, images: ReadonlyMap<string, ImageSource>, paint: (target: Context) => void) {
  // Only the area every mask covers can show, so work in that region of the device canvas.
  let region = { left: 0, top: 0, right: context.canvas.width, bottom: context.canvas.height };
  for (const { mask, transform } of masks) {
    const bounds = deviceBounds(transform, mask.width, mask.height);
    region = { left: Math.max(region.left, bounds.left), top: Math.max(region.top, bounds.top), right: Math.min(region.right, bounds.right), bottom: Math.min(region.bottom, bounds.bottom) };
  }
  const [width, height] = [region.right - region.left, region.bottom - region.top];
  if (width <= 0 || height <= 0) return;
  const layer = scratchCanvas(0, width, height);
  if (!layer) return;
  const shift = (transform: DOMMatrix) => new DOMMatrix([transform.a, transform.b, transform.c, transform.d, transform.e - region.left, transform.f - region.top]);
  layer.setTransform(shift(context.getTransform()));
  layer.globalAlpha = context.globalAlpha;
  paint(layer);
  for (const { mask, transform } of masks) {
    const target = scratchCanvas(1, width, height);
    if (!target) return;
    target.setTransform(shift(transform));
    target.globalAlpha = Math.max(0, Math.min(1, mask.alpha));
    paintNode(target, { ...mask, isMask: false, operand: false, backgroundBlur: 0, shadows: [], blur: 0, blendMode: 'normal' }, scale, images);
    if (mask.maskType === 'luminance') {
      const pixels = target.getImageData(0, 0, width, height);
      const data = pixels.data;
      for (let at = 0; at < data.length; at += 4) {
        const luma = (0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2]) / 255;
        data[at + 3] = Math.round(data[at + 3] * luma);
      }
      target.putImageData(pixels, 0, 0);
    }
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'destination-in';
    layer.drawImage(target.canvas, 0, 0, width, height, 0, 0, width, height);
    layer.globalCompositeOperation = 'source-over';
  }
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.drawImage(layer.canvas, 0, 0, width, height, region.left, region.top, width, height);
  context.restore();
}

function strokeStyle(node: DesignNode, open: boolean) {
  const dashed = Boolean(node.dash?.length);
  // Documents from before the options used round joins and caps, flat on dashes and lines; keep those defaults.
  const join: CanvasLineJoin = node.strokeJoin ?? 'round';
  const cap: CanvasLineCap = node.strokeCap ? (node.strokeCap === 'none' ? 'butt' : node.strokeCap) : dashed || node.kind === 'line' ? 'butt' : 'round';
  return { join, cap: open || dashed ? cap : 'butt' as CanvasLineCap, dash: node.dash ?? [] };
}

/** Paint Figma's independent rectangle borders without collapsing them to one width. */
function strokeBoxSides(context: Context, node: DesignNode, style: ReturnType<typeof strokeStyle>) {
  const [top, right, bottom, left] = node.strokeWeights ?? [node.strokeWidth, node.strokeWidth, node.strokeWidth, node.strokeWidth];
  const weights = [top, right, bottom, left].map((value) => Math.max(0, value));
  if (!weights.some(Boolean)) return;
  const corners = cornersOf(node);
  const [tl, tr, br, bl] = corners;
  const { width, height } = node;
  const sides: [number, [number, number], [number, number]][] = [
    [top, [tl, 0], [width - tr, 0]],
    [right, [width, tr], [width, height - br]],
    [bottom, [width - br, height], [bl, height]],
    [left, [0, height - bl], [0, tl]],
  ];
  context.save();
  context.strokeStyle = node.stroke!;
  context.lineJoin = style.join;
  context.lineCap = style.cap;
  context.setLineDash(style.dash);
  for (const [weight, from, to] of sides) {
    if (!weight) continue;
    context.beginPath();
    context.moveTo(from[0], from[1]);
    context.lineTo(to[0], to[1]);
    context.lineWidth = weight;
    context.stroke();
  }
  context.restore();
}

function paintShape(context: Context, node: DesignNode, scale: number, images: ReadonlyMap<string, ImageSource>) {
  const { width, height } = node;
  if (node.kind === 'text') {
    context.fillStyle = node.fill || '#e8eaf2';
    context.font = fontFor(node);
    if (node.letterSpacing) context.letterSpacing = `${node.letterSpacing}px`;
    // Lines are placed by their line height with the glyphs centered in it, as in the reference editor.
    context.textBaseline = 'middle';
    context.textAlign = node.textAlign ?? 'left';
    const x = node.textAlign === 'center' ? width / 2 : node.textAlign === 'right' ? width : 0;
    if (node.textPath) {
      paintPathText(context, node);
      return;
    }
    // Lines past the bottom of a fixed box stay visible, as in the reference; only a line limit cuts text.
    if (node.textRanges?.length) {
      paintRichText(context, node);
      return;
    }
    for (const line of textLines(context, node)) {
      context.direction = line.rtl ? 'rtl' : 'ltr';
      context.fillText(line.text, x, line.y);
    }
    return;
  }
  if (node.kind === 'line') {
    if (!node.stroke || node.strokeWidth <= 0) return;
    const style = strokeStyle(node, true);
    context.strokeStyle = node.stroke;
    context.lineWidth = node.strokeWidth;
    context.lineCap = style.cap;
    context.lineJoin = node.strokeJoin ?? 'miter';
    context.setLineDash(style.dash);
    const trace = () => {
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(width, 0);
    };
    for (const shadow of node.shadows ?? []) {
      if (shadow.inner) continue;
      context.save();
      farShadow(context, shadow);
      trace();
      context.lineWidth = Math.max(0, node.strokeWidth + 2 * (shadow.spread ?? 0));
      context.stroke();
      context.restore();
    }
    trace();
    if (node.endArrow) {
      // An open arrowhead whose size follows the stroke weight. A dashed line keeps a solid head.
      const head = Math.min(width, Math.max(8, node.strokeWidth * 4));
      if (style.dash.length) {
        context.stroke();
        context.setLineDash([]);
        context.beginPath();
      }
      context.moveTo(width - head, -head * 0.6);
      context.lineTo(width, 0);
      context.lineTo(width - head, head * 0.6);
    }
    context.stroke();
    return;
  }
  // An open vector is painted by its stroke only, as in the reference editor.
  const fillable = node.kind !== 'vector' || node.closed || Boolean(node.contours?.length);
  const outline = (spread = 0) => {
    context.beginPath();
    traceOutline(context, node, spread);
    if (!fillable) traceBranches(context, node);
  };
  const paintOf = (source: { fill?: string | null; gradient?: Gradient }) => source.gradient ? gradientPaint(context, source.gradient, width, height) : source.fill ?? undefined;
  const base = fillable ? paintOf(node) : undefined;
  const extras = fillable ? shownFills(node).flatMap((entry) => paintOf(entry) ?? []) : [];
  // Shadows follow the base fill, or the lowest extra fill when there is none.
  const paint = base ?? extras[0];
  const stroked = Boolean(node.stroke && node.strokeWidth > 0);
  // Inside and outside strokes need an area to sit in; open paths keep a centered stroke.
  const align = fillable ? node.strokeAlign ?? 'center' : 'center';
  const style = strokeStyle(node, !fillable);
  const applyStroke = () => {
    context.strokeStyle = node.stroke!;
    context.lineJoin = style.join;
    context.lineCap = style.cap;
    context.setLineDash(style.dash);
  };
  const drops = (node.shadows ?? []).filter((shadow) => !shadow.inner);
  if (drops.length && (paint || stroked)) {
    for (const shadow of drops) {
      context.save();
      if (shadow.spread) {
        // The spread shape is drawn far away so only its shadow lands.
        farShadow(context, shadow);
        outline(paint ? shadow.spread : 0);
        if (paint) fillWith(context, paint);
        else {
          applyStroke();
          context.lineWidth = Math.max(0, node.strokeWidth + 2 * shadow.spread);
          context.stroke();
        }
      } else {
        // Canvas shadow offsets and blur are in device pixels, so map them through the current transform.
        const { a, b, c, d } = context.getTransform();
        context.shadowColor = shadow.color;
        context.shadowBlur = shadow.blur * deviceScale(context);
        context.shadowOffsetX = a * shadow.x + c * shadow.y;
        context.shadowOffsetY = b * shadow.x + d * shadow.y;
        outline();
        if (paint) fillWith(context, paint);
        else {
          applyStroke();
          context.lineWidth = node.strokeWidth;
          context.stroke();
        }
      }
      context.restore();
    }
  }
  outline();
  if (base) fillWith(context, base);
  const image = node.assetId ? images.get(node.assetId) : undefined;
  if (image && fillable && image.width > 0 && image.height > 0) {
    // An image fill covers the shape, centered and cropped, like the reference's Fill scale mode.
    const at = imagePlacement(node, image);
    context.save();
    context.clip();
    context.drawImage(image, at.x, at.y, at.width, at.height);
    context.restore();
  }
  for (const extra of extras) fillWith(context, extra);
  const inners = fillable ? (node.shadows ?? []).filter((shadow) => shadow.inner) : [];
  for (const shadow of inners) {
    // An inner shadow is cast by everything outside the (spread-shrunk) shape, clipped to the shape.
    context.save();
    outline();
    context.clip();
    farShadow(context, shadow);
    context.beginPath();
    const reach = Math.max(width, height) * 4 + Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 4 + 1000;
    context.rect(-reach, -reach, width + 2 * reach, height + 2 * reach);
    traceOutline(context, node, -(shadow.spread ?? 0));
    context.fillStyle = '#000000';
    context.fill('evenodd');
    context.restore();
  }
  if (stroked) {
    applyStroke();
    if (fillable && node.branches?.length) {
      context.beginPath();
      traceBranches(context, node);
      context.lineWidth = node.strokeWidth;
      context.stroke();
    }
    const independentBoxStroke = Boolean(node.strokeWeights && rectangular(node) && new Set(node.strokeWeights).size > 1);
    if (independentBoxStroke) {
      strokeBoxSides(context, node, style);
    } else if (align === 'center') {
      outline();
      context.lineWidth = node.strokeWidth;
      context.stroke();
    } else {
      // Double width, clipped to the inside or the outside of the shape.
      context.save();
      context.beginPath();
      if (align === 'outside') {
        const reach = Math.max(width, height) + node.strokeWidth * 2 + 10;
        context.rect(-reach, -reach, width + 2 * reach, height + 2 * reach);
      }
      traceOutline(context, node);
      context.clip('evenodd');
      outline();
      context.lineWidth = node.strokeWidth * 2;
      context.stroke();
      context.restore();
    }
    context.setLineDash([]);
  } else if (['frame', 'section', 'component', 'instance'].includes(node.kind) && !paint && !image && !node.parentId) {
    // Only a top-level frame or section without paint gets an editor outline, so it can be found on the canvas.
    outline();
    context.strokeStyle = '#656979';
    context.lineWidth = 1 / scale;
    context.setLineDash([]);
    context.stroke();
  }
}

/** A run of characters in one line with the style it paints with. */
export type TextRun = { text: string; style: Omit<TextRange, 'start' | 'end'> };

/** Split a text layer into lines of styled runs, by its explicit line breaks and its text ranges. */
export function textRuns(node: Pick<DesignNode, 'text' | 'textRanges' | 'textCase'>): TextRun[][] {
  const characters = Array.from(node.text ?? '');
  const ranges = node.textRanges ?? [];
  const lines: TextRun[][] = [[]];
  let current: TextRun | undefined;
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index];
    if (character === '\n') {
      lines.push([]);
      current = undefined;
      continue;
    }
    const shown = caseChar(character, characters[index - 1], node.textCase);
    const range = ranges.find((candidate) => index >= candidate.start && index < candidate.end);
    const style: TextRun['style'] = {};
    if (range) for (const [key, value] of Object.entries(range)) if (key !== 'start' && key !== 'end') (style as Record<string, unknown>)[key] = value;
    if (!current || JSON.stringify(current.style) !== JSON.stringify(style)) {
      current = { text: '', style };
      lines.at(-1)!.push(current);
    }
    current.text += shown;
  }
  return lines;
}

/** The CSS font of one run: its own family, weight, size and style over the layer's. */
export function runFont(node: DesignNode, style: TextRun['style']) {
  const base = fontFor({ fontWeight: style.fontWeight ?? node.fontWeight, fontSize: style.fontSize ?? node.fontSize, fontFamily: style.fontFamily ?? node.fontFamily });
  return style.italic ? `italic ${base}` : base;
}

export type TextLine = { y: number; width: number; bottom: number; rtl: boolean; runs: (TextRun & { x: number; width: number; size: number })[] };
// Layers are immutable, so a layer's lines are measured once and reused for every frame it is painted in.
let layouts = new WeakMap<DesignNode, TextLine[]>();
// A font that arrives late changes every measurement.
if (typeof document !== 'undefined') document.fonts?.addEventListener('loadingdone', () => { layouts = new WeakMap(); });

/**
 * Lay out a text layer: its paragraphs wrapped to the layer's width (unless its width follows the text), each run's x
 * offset and width, and each line's center. The canvas, the exporters and the box measurement all use these lines.
 */
export function richLayout(context: Context, node: DesignNode): TextLine[] {
  const known = layouts.get(node);
  if (known) return known;
  const size = node.fontSize ?? 16;
  const widths = new Map<string, number>();
  context.save();
  const measure = (text: string, style: TextRun['style']) => {
    const font = runFont(node, style);
    const spacing = style.letterSpacing ?? node.letterSpacing ?? 0;
    const key = `${font}|${spacing}|${text}`;
    let width = widths.get(key);
    if (width === undefined) {
      context.font = font;
      context.letterSpacing = `${spacing}px`;
      width = context.measureText(text).width;
      widths.set(key, width);
    }
    return width;
  };
  const lines = wrapParagraphs(textRuns(node), measure, {
    width: node.textResize === 'autoWidth' ? undefined : node.width, maxLines: node.maxLines ?? undefined, ellipsisWidth: node.width,
  });
  context.restore();
  const out: TextLine[] = [];
  let top = 0;
  for (const line of lines) {
    let x = 0;
    let tallest = size;
    const runs = line.pieces.map((run) => {
      const width = measure(run.text, run.style);
      const runSize = run.style.fontSize ?? size;
      tallest = Math.max(tallest, runSize);
      const placed = { ...run, x, width, size: runSize };
      x += width;
      return placed;
    });
    // Runs of a right-to-left line are placed from its right edge.
    if (line.rtl) for (const run of runs) run.x = x - run.x - run.width;
    const lineHeight = node.lineHeight ?? tallest * 1.2;
    out.push({ y: top + lineHeight / 2, width: x, bottom: top + lineHeight, rtl: line.rtl, runs });
    top += lineHeight + (line.last ? node.paragraphSpacing ?? 0 : 0);
  }
  layouts.set(node, out);
  return out;
}

export type PathGlyph = TextRun & { x: number; y: number; angle: number; width: number; size: number };

/**
 * The pieces of a text on a path, each at its baseline and turned with the path. Line breaks count as spaces. Pieces
 * are single characters, except in scripts whose letters join, where whole words keep their shapes.
 */
export function pathText(context: Context, node: DesignNode): PathGlyph[] {
  const size = node.fontSize ?? 16;
  const runs = textRuns({ ...node, text: (node.text ?? '').replaceAll('\n', ' ') })[0];
  const joined = needsShaping(node.text ?? '');
  context.save();
  const pieces = runs.flatMap((run) => {
    context.font = runFont(node, run.style);
    context.letterSpacing = `${run.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
    const texts = joined ? run.text.split(/(?<=\s)/) : Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(run.text), (entry) => entry.segment);
    return texts.map((text) => ({ text, style: run.style, size: run.style.fontSize ?? size, width: context.measureText(text).width }));
  });
  context.restore();
  if (lineDirection(node.text ?? '') === 'rtl') pieces.reverse();
  return placeOnPath(pieces, node.path ?? [], node.closed, { ...node.textPath, align: node.textAlign });
}

function paintPathText(context: Context, node: DesignNode) {
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  for (const glyph of pathText(context, node)) {
    context.save();
    context.translate(glyph.x, glyph.y);
    context.rotate(glyph.angle);
    context.font = runFont(node, glyph.style);
    context.letterSpacing = `${glyph.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
    context.fillStyle = glyph.style.fill ?? node.fill ?? '#e8eaf2';
    context.fillText(glyph.text, 0, 0);
    if (glyph.style.decoration === 'underline' || glyph.style.decoration === 'strikethrough') {
      context.fillRect(0, glyph.style.decoration === 'underline' ? glyph.size * 0.1 : -glyph.size * 0.3, glyph.width, Math.max(1, glyph.size / 14));
    }
    context.restore();
  }
}

/** Paint a text layer with styled runs: per-run font, size, color, spacing and decoration. */
function paintRichText(context: Context, node: DesignNode) {
  const base = node.fill || '#e8eaf2';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const line of richLayout(context, node)) {
    const start = node.textAlign === 'center' ? (node.width - line.width) / 2 : node.textAlign === 'right' ? node.width - line.width : 0;
    for (const run of line.runs) {
      context.font = runFont(node, run.style);
      context.letterSpacing = `${run.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
      context.fillStyle = run.style.fill ?? base;
      context.direction = line.rtl ? 'rtl' : 'ltr';
      context.fillText(run.text, start + run.x, line.y);
      if (run.style.decoration === 'underline' || run.style.decoration === 'strikethrough') {
        const offset = run.style.decoration === 'underline' ? run.size * 0.45 : 0;
        context.fillRect(start + run.x, line.y + offset, run.width, Math.max(1, run.size / 14));
      }
    }
  }
  context.letterSpacing = '0px';
}
