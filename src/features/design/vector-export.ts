// SVG and PDF export of a layer and its descendants. Shapes, strokes and text stay vector; images are embedded.
// Geometry is built once as move/line/cubic commands and written as SVG path data or PDF path operators, so both
// formats draw the same outlines as the canvas painter.
import { textOverflow } from './text-fit';
import { branchPaths, networkOf } from '@/lib/design-network';
import { defaultPointCount, shapePath } from '@/lib/design-shapes';
import { cornersOf, type Corners } from '@/lib/design-corners';
import type { DesignNode, Gradient, Matrix, PathPoint } from './client';
import { compositing, type Composite } from '@/lib/design-compositing';
import { paintLayers, paintReach, within } from './layers';
import { fontFor, gradientPaint, imagePlacement, needsShaping, paintNode, pathText, shownFills, richLayout, runFont, textLines, type ImageSource } from './paint';
import { embedding, noSubsetting, parseFont, pickFace, standalone, subsetTag, subsetTrueType, toUnicode, widths, type FontFace } from '@/lib/design-pdf-fonts';

type Command = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];
const kappa = 0.5522847498;

function ellipse(cx: number, cy: number, rx: number, ry: number): Command[] {
  const [ox, oy] = [rx * kappa, ry * kappa];
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry],
    ['C', cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy],
    ['C', cx - rx, cy - oy, cx - ox, cy - ry, cx, cy - ry],
    ['C', cx + ox, cy - ry, cx + rx, cy - oy, cx + rx, cy],
    ['Z'],
  ];
}

function rect(x: number, y: number, w: number, h: number, [tl, tr, br, bl]: Corners = [0, 0, 0, 0]): Command[] {
  if (tl + tr + br + bl <= 0) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
  const o = (r: number) => r * (1 - kappa);
  return [
    ['M', x + tl, y], ['L', x + w - tr, y], ['C', x + w - o(tr), y, x + w, y + o(tr), x + w, y + tr],
    ['L', x + w, y + h - br], ['C', x + w, y + h - o(br), x + w - o(br), y + h, x + w - br, y + h],
    ['L', x + bl, y + h], ['C', x + o(bl), y + h, x, y + h - o(bl), x, y + h - bl],
    ['L', x, y + tl], ['C', x, y + o(tl), x + o(tl), y, x + tl, y], ['Z'],
  ];
}

/** A layer's outline in its local box, grown by `spread` (negative shrinks), as the canvas painter traces it. */
export function outlineCommands(node: DesignNode, spread = 0): Command[] {
  const { width, height } = node;
  if (node.kind === 'ellipse') return ellipse(width / 2, height / 2, Math.max(0, width / 2 + spread), Math.max(0, height / 2 + spread));
  if (node.kind === 'line') return [['M', 0, 0], ['L', width, 0]];
  let commands: Command[];
  if (node.kind === 'polygon' || node.kind === 'star') {
    commands = shapePath(node.kind, width, height, node.pointCount ?? defaultPointCount(node.kind), node.innerRadius, node.cornerRadius)
      .map((command): Command => command.kind === 'close' ? ['Z'] : command.kind === 'cubic'
        ? ['C', command.x1, command.y1, command.x2, command.y2, command.x, command.y]
        : [command.kind === 'move' ? 'M' : 'L', command.x, command.y]);
  } else if (node.kind === 'vector' || node.kind === 'boolean') {
    // The vector's own path, then every closed subpath of a compound path or boolean result.
    commands = node.kind === 'vector' ? pathCommands(node.path ?? [], node.closed) : [];
    for (const contour of node.contours ?? []) commands.push(...pathCommands(contour, true));
    // An open network is painted by its strokes only, so its branches belong to the outline.
    if (!fillableNode(node)) commands.push(...branchCommands(node));
  } else {
    const [w, h] = [Math.max(0, width + 2 * spread), Math.max(0, height + 2 * spread)];
    return rect(-spread, -spread, w, h, cornersOf(node, spread));
  }
  if (spread && width > 0 && height > 0) {
    // Polygons, stars and vectors grow about their center, as on the canvas.
    const [sx, sy] = [Math.max(0, width + 2 * spread) / width, Math.max(0, height + 2 * spread) / height];
    const map = (x: number, y: number) => [width / 2 + (x - width / 2) * sx, height / 2 + (y - height / 2) * sy];
    commands = commands.map((command): Command => command[0] === 'Z' ? command
      : command[0] === 'C' ? ['C', ...map(command[1], command[2]), ...map(command[3], command[4]), ...map(command[5], command[6])] as Command
        : [command[0], ...map(command[1], command[2])] as Command);
  }
  return commands;
}

function pathCommands(path: PathPoint[], closed: boolean): Command[] {
  const commands: Command[] = path.length ? [['M', path[0].x, path[0].y]] : [];
  const count = path.length - 1 + (closed && path.length > 2 ? 1 : 0);
  for (let index = 0; index < count; index++) {
    const [from, to] = [path[index], path[(index + 1) % path.length]];
    if (!from.handleOut && !to.handleIn) commands.push(['L', to.x, to.y]);
    else {
      const [c1x, c1y] = from.handleOut ?? [from.x, from.y];
      const [c2x, c2y] = to.handleIn ?? [to.x, to.y];
      commands.push(['C', c1x, c1y, c2x, c2y, to.x, to.y]);
    }
  }
  if (closed && path.length > 2) commands.push(['Z']);
  return commands;
}

/** A vector network's branches, which are stroked but never filled. */
const branchCommands = (node: DesignNode): Command[] => node.branches?.length ? branchPaths(networkOf(node)).flatMap((branch) => pathCommands(branch, false)) : [];

/** Whether a layer's outline encloses an area that takes a fill. */
const fillableNode = (node: DesignNode) => node.kind !== 'vector' || node.closed || Boolean(node.contours?.length);

const num = (value: number) => {
  const fixed = (Math.round(value * 1000) / 1000).toString();
  return fixed === '-0' ? '0' : fixed;
};
export const svgPathData = (commands: Command[]) => commands.map((command) => command[0] + command.slice(1).map((value) => num(value as number)).join(' ')).join('');

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
function multiply([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

/**
 * The exported layer and its descendants in paint order with their transforms relative to it. `within` names the
 * pictures a layer is drawn into; its opacity, clips and masks are those that apply inside the innermost one.
 */
function subtree(nodes: DesignNode[], rootId: string, single: boolean) {
  const root = nodes.find((node) => node.id === rootId);
  if (!root) throw new Error('The layer to export no longer exists.');
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inside = (node: DesignNode) => {
    for (let current: DesignNode | undefined = node; current; current = current.parentId ? byId.get(current.parentId) : undefined) if (current.id === rootId) return true;
    return false;
  };
  const inverse = invert(root.matrix);
  const plan = compositing(nodes, { rootId, single });
  const limits = (node: DesignNode, holder: DesignNode | undefined) => {
    if (node.id === rootId) return { clips: [], masks: [] };
    const { clips, masks } = within(byId, node, holder);
    return { clips: clips.filter(inside), masks: masks.filter(inside) };
  };
  const members = nodes.filter((node) => inside(node) && node.alpha > 0).map((node) => {
    const chain = plan.within(node);
    const self = chain.at(-1)?.node === node;
    return {
      node, chain, matrix: multiply(inverse, node.matrix),
      alpha: self ? 1 : plan.opacity(node), blend: self ? 'normal' as const : node.blendMode ?? 'normal', blur: self ? 0 : node.blur ?? 0,
      ...limits(node, chain.at(-1)?.node),
    };
  }).filter(({ node }) => node.id === rootId || (!node.isMask && !node.operand));
  /** The clips and masks of a picture inside the one around it. */
  const around = (chain: Composite[], index: number) => limits(chain[index].node, chain[index - 1]?.node);
  return { root, members, around, opacity: plan.opacity, local: (node: DesignNode) => multiply(inverse, node.matrix) };
}

/** `#RRGGBB` and an opacity from `#RRGGBB` or `#RRGGBBAA`. */
function color(value: string): { hex: string; alpha: number } {
  return { hex: value.slice(0, 7), alpha: value.length === 9 ? parseInt(value.slice(7, 9), 16) / 255 : 1 };
}

const escapeXml = (value: string) => value.replace(/[<>&"']/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!);
const kebab = (value: string) => value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
const matrixScale = ([a, b, c, d]: Matrix) => Math.sqrt(Math.abs(a * d - b * c));
const matrixAttr = (m: Matrix) => `matrix(${m.map(num).join(' ')})`;

/** A gradient that SVG and PDF cannot express directly, rasterized over the layer's box. */
function gradientImage(gradient: Gradient, width: number, height: number): HTMLCanvasElement | undefined {
  const scale = Math.min(2, 2048 / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.scale(canvas.width / Math.max(width, 0.01), canvas.height / Math.max(height, 0.01));
  const paint = gradientPaint(context, gradient, width, height);
  if (!paint) return undefined;
  context.beginPath();
  context.rect(0, 0, width, height);
  if (paint.transform) {
    const { a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = paint.transform;
    context.transform(a, b, c, d, e, f);
  }
  context.fillStyle = paint.style;
  context.fill();
  return canvas;
}

function imageCanvas(image: ImageSource, width: number, height: number, node?: DesignNode): HTMLCanvasElement | undefined {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  if (node) {
    const at = imagePlacement({ width: canvas.width, height: canvas.height, imageCrop: node.imageCrop }, image);
    context.drawImage(image, at.x, at.y, at.width, at.height);
  } else context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const measure = (() => {
  let context: CanvasRenderingContext2D | null | undefined;
  return () => (context === undefined ? (context = document.createElement('canvas').getContext('2d')) : context);
})();

/** Lines of a text layer as the canvas lays them out: wrapped, with the ellipsis of a line limit. */
function laidOutText(node: DesignNode) {
  const context = measure();
  return context ? textLines(context, node) : [];
}

/** SVG of a layer and its descendants, sized to the layer's box. */
export function exportSvg(nodes: DesignNode[], rootId: string, images: ReadonlyMap<string, ImageSource>): string {
  const { root, members, around, opacity, local } = subtree(nodes, rootId, false);
  const defs: string[] = [];
  let body: string[] = [];
  let next = 0;
  const id = (prefix: string) => `${prefix}${++next}`;
  const clipIds = new Map<string, string>();
  const clipFor = (frame: DesignNode, matrix: Matrix) => {
    let clip = clipIds.get(frame.id);
    if (!clip) {
      clip = id('clip');
      defs.push(`<clipPath id="${clip}"><path transform="${matrixAttr(matrix)}" d="${svgPathData(outlineCommands({ ...frame, kind: 'rectangle' }))}"/></clipPath>`);
      clipIds.set(frame.id, clip);
    }
    return clip;
  };
  const maskIds = new Map<string, string>();
  const maskFor = (mask: DesignNode) => {
    let clip = maskIds.get(mask.id);
    if (!clip) {
      clip = id('mask');
      const raster = mask.maskType ? maskImage({ ...mask, alpha: opacity(mask) }, images) : undefined;
      if (raster) {
        // An alpha or luminance mask: SVG masks with the mask layer painted as an image, in the same mode.
        const far = 1e6;
        defs.push(`<mask id="${clip}" style="mask-type:${mask.maskType}" maskUnits="userSpaceOnUse" x="${-far}" y="${-far}" width="${2 * far}" height="${2 * far}"><image transform="${matrixAttr(local(mask))}" x="${num(raster.x)}" y="${num(raster.y)}" width="${num(raster.width)}" height="${num(raster.height)}" preserveAspectRatio="none" href="${raster.canvas.toDataURL('image/png')}"/></mask>`);
      } else {
        const d = mask.kind === 'text' || mask.kind === 'line' ? svgPathData(rect(0, 0, mask.width, Math.max(mask.height, mask.strokeWidth))) : svgPathData(outlineCommands({ ...mask, branches: undefined }));
        defs.push(`<clipPath id="${clip}"><path transform="${matrixAttr(local(mask))}" clip-rule="${mask.fillRule ?? 'nonzero'}" d="${d}"/></clipPath>`);
      }
      maskIds.set(mask.id, clip);
    }
    return clip;
  };
  const blurFilter = (radius: number) => {
    const filter = id('blur');
    defs.push(`<filter id="${filter}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(radius / 2)}"/></filter>`);
    return filter;
  };
  /** An element with its opacity, blur and blend mode, inside the masks and clips that apply to it. */
  const wrapped = (content: string, effects: { matrix?: Matrix; alpha: number; blend: string; blur: number; name?: string }, masks: DesignNode[], clips: DesignNode[]) => {
    // A clip or mask starts a new stacking context, so the blend mode goes on the outermost element.
    const blend = effects.blend !== 'normal' ? `style="mix-blend-mode:${kebab(effects.blend)}"` : '';
    const limits = [...[...masks].reverse().map((mask) => {
      const reference = maskFor(mask);
      return reference.startsWith('mask') && mask.maskType ? `mask="url(#${reference})"` : `clip-path="url(#${reference})"`;
    }), ...[...clips].reverse().map((frame) => `clip-path="url(#${clipFor(frame, local(frame))})"`)];
    const attributes = [
      effects.matrix ? `transform="${matrixAttr(effects.matrix)}"` : '',
      effects.alpha < 1 ? `opacity="${num(effects.alpha)}"` : '',
      limits.length ? '' : blend,
      effects.blur > 0 ? `filter="url(#${blurFilter(effects.blur)})"` : '',
      effects.name === undefined ? '' : `data-name="${escapeXml(effects.name)}"`,
    ].filter(Boolean).join(' ');
    return limits.reduce((element, limit, index) => `<g ${limit}${blend && index === limits.length - 1 ? ` ${blend}` : ''}>${element}</g>`, `<g ${attributes}>${content}</g>`);
  };
  const stack: { chain: Composite[]; outside: string[] }[] = [];
  const close = () => {
    const { chain, outside } = stack.pop()!;
    const { node, opacity: alpha, blend, blur } = chain.at(-1)!;
    const content = body.join('');
    body = outside;
    // The blur radius is in the layer's units; a picture is in the export's.
    const { masks, clips } = around(chain, chain.length - 1);
    if (content) body.push(wrapped(content, { alpha, blend, blur: blur * matrixScale(local(node)), name: node.name }, masks, clips));
  };
  for (const { node, chain, matrix, alpha, clips, masks, blend, blur } of members) {
    while (stack.length && chain[stack.length - 1]?.node !== stack.at(-1)!.chain.at(-1)!.node) close();
    while (stack.length < chain.length) { stack.push({ chain: chain.slice(0, stack.length + 1), outside: body }); body = []; }
    if (node.kind === 'group' || node.isMask) continue;
    const parts: string[] = [];
    const d = svgPathData(outlineCommands(node));
    const fillable = fillableNode(node);
    const rule = node.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
    const path = (fill: string, opacity: number) => `<path d="${d}" fill="${fill}"${rule}${opacity < 1 ? ` fill-opacity="${num(opacity)}"` : ''}/>`;
    /** The element for one fill: a path, or for angular and diamond gradients a clipped image. */
    const paintElement = (source: { fill?: string | null; gradient?: Gradient }): string | undefined => {
      if (source.gradient) {
        const kind = source.gradient.kind ?? 'linear';
        if (kind === 'linear' || kind === 'radial') {
          const gradient = id('grad');
          const stops = source.gradient.stops.map((stop) => { const c = color(stop.color); return `<stop offset="${num(stop.position)}" stop-color="${c.hex}"${c.alpha < 1 ? ` stop-opacity="${num(c.alpha)}"` : ''}/>`; }).join('');
          const radians = (source.gradient.angle * Math.PI) / 180;
          if (kind === 'linear') {
            const [dx, dy] = [Math.cos(radians), Math.sin(radians)];
            const half = Math.abs((node.width / 2) * dx) + Math.abs((node.height / 2) * dy);
            defs.push(`<linearGradient id="${gradient}" gradientUnits="userSpaceOnUse" x1="${num(node.width / 2 - dx * half)}" y1="${num(node.height / 2 - dy * half)}" x2="${num(node.width / 2 + dx * half)}" y2="${num(node.height / 2 + dy * half)}">${stops}</linearGradient>`);
          } else {
            const [cx, cy] = source.gradient.center ?? [0.5, 0.5];
            const [rx, ry] = source.gradient.radius ?? [0.5, 0.5];
            const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
            const [sx, sy] = [rx * node.width, ry * node.height];
            defs.push(`<radialGradient id="${gradient}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="${matrixAttr([cos * sx, sin * sx, -sin * sy, cos * sy, cx * node.width, cy * node.height])}">${stops}</radialGradient>`);
          }
          return path(`url(#${gradient})`, 1);
        } else {
          // Angular and diamond gradients have no SVG paint: a rasterized gradient clipped to the shape.
          const image = gradientImage(source.gradient, node.width, node.height);
          if (image) {
            const clip = id('shape');
            defs.push(`<clipPath id="${clip}"><path d="${d}"/></clipPath>`);
            return `<image clip-path="url(#${clip})" width="${num(node.width)}" height="${num(node.height)}" preserveAspectRatio="none" href="${image.toDataURL('image/png')}"/>`;
          }
        }
      } else if (source.fill) {
        const c = color(source.fill);
        return path(c.hex, c.alpha);
      }
      return undefined;
    };
    const painted = fillable && node.kind !== 'text' && node.kind !== 'line';
    const base = painted ? paintElement(node) : undefined;
    const extras = painted ? shownFills(node).flatMap((entry) => paintElement(entry) ?? []) : [];
    if (base) parts.push(base);
    // Drop shadows under the shape, inner shadows over its fill, as the canvas paints them.
    const shadows = node.kind === 'text' ? [] : node.shadows ?? [];
    const under: string[] = [];
    for (const shadow of shadows.filter((entry) => !entry.inner)) {
      const c = color(shadow.color);
      const filter = shadow.blur > 0 ? ` filter="url(#${blurFilter(shadow.blur)})"` : '';
      const shape = node.kind === 'line' || !fillable || (!parts.length && !extras.length)
        ? `<path d="${svgPathData(outlineCommands(node))}" fill="none" stroke="${c.hex}" stroke-width="${num(Math.max(0, node.strokeWidth + 2 * (shadow.spread ?? 0)))}"/>`
        : `<path d="${svgPathData(outlineCommands(node, shadow.spread ?? 0))}" fill="${c.hex}"/>`;
      under.push(`<g transform="translate(${num(shadow.x)} ${num(shadow.y)})" opacity="${num(c.alpha)}"${filter}>${shape}</g>`);
    }
    if (node.kind === 'text') {
      const lines = laidOutText(node);
      const c = color(node.fill || '#e8eaf2');
      const anchor = node.textAlign === 'center' ? 'middle' : node.textAlign === 'right' ? 'end' : 'start';
      const x = node.textAlign === 'center' ? node.width / 2 : node.textAlign === 'right' ? node.width : 0;
      const family = node.fontFamily ? `${escapeXml(node.fontFamily)}, system-ui, sans-serif` : 'system-ui, sans-serif';
      if (node.textPath) parts.push(pathSvgText(node, family, c));
      else if (node.textRanges?.length) parts.push(richSvgText(node, family, c));
      else parts.push(`<text font-family="${family}" font-size="${num(node.fontSize ?? 16)}" font-weight="${node.fontWeight ?? 400}" fill="${c.hex}"${c.alpha < 1 ? ` fill-opacity="${num(c.alpha)}"` : ''} text-anchor="${anchor}" dominant-baseline="central"${node.letterSpacing ? ` letter-spacing="${num(node.letterSpacing)}"` : ''} xml:space="preserve">${lines.map((line) => `<tspan x="${num(x)}" y="${num(line.y)}">${escapeXml(line.text)}</tspan>`).join('')}</text>`);
    } else if (node.kind !== 'line') {
      const image = node.assetId ? images.get(node.assetId) : undefined;
      if (image && fillable && image.width > 0 && image.height > 0) {
        const clip = id('image');
        defs.push(`<clipPath id="${clip}"><path d="${d}"/></clipPath>`);
        const source = 'src' in image && typeof image.src === 'string' && image.src.startsWith('data:') ? image.src : imageCanvas(image, image.width, image.height)?.toDataURL('image/png');
        const at = imagePlacement(node, image);
        if (source) parts.push(`<image clip-path="url(#${clip})" x="${num(at.x)}" y="${num(at.y)}" width="${num(at.width)}" height="${num(at.height)}" preserveAspectRatio="none" href="${source}"/>`);
      }
      parts.push(...extras);
      for (const shadow of fillable ? shadows.filter((entry) => entry.inner) : []) {
        const c = color(shadow.color);
        const clip = id('inner');
        defs.push(`<clipPath id="${clip}"><path d="${d}"/></clipPath>`);
        const reach = Math.max(node.width, node.height) * 4 + Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 4 + 1000;
        const ring = svgPathData([...rect(-reach, -reach, node.width + 2 * reach, node.height + 2 * reach), ...outlineCommands(node, -(shadow.spread ?? 0))]);
        const filter = shadow.blur > 0 ? ` filter="url(#${blurFilter(shadow.blur)})"` : '';
        parts.push(`<g clip-path="url(#${clip})"><g transform="translate(${num(shadow.x)} ${num(shadow.y)})" opacity="${num(c.alpha)}"${filter}><path d="${ring}" fill="${c.hex}" fill-rule="evenodd"/></g></g>`);
      }
    }
    if (node.stroke && node.strokeWidth > 0 && node.kind !== 'text') {
      const c = color(node.stroke);
      const dashed = Boolean(node.dash?.length);
      const open = node.kind === 'line' || !fillable;
      const cap = node.strokeCap ? (node.strokeCap === 'none' ? 'butt' : node.strokeCap) : dashed || node.kind === 'line' ? 'butt' : 'round';
      const join = node.strokeJoin ?? (node.kind === 'line' ? 'miter' : 'round');
      const align = fillable && node.kind !== 'line' ? node.strokeAlign ?? 'center' : 'center';
      const width = align === 'center' ? node.strokeWidth : node.strokeWidth * 2;
      let strokeD = d;
      if (node.kind === 'line' && node.endArrow) {
        const head = Math.min(node.width, Math.max(8, node.strokeWidth * 4));
        const arrow = `M${num(node.width - head)} ${num(-head * 0.6)}L${num(node.width)} 0L${num(node.width - head)} ${num(head * 0.6)}`;
        if (dashed) parts.push(`<path d="${arrow}" fill="none" stroke="${c.hex}" stroke-width="${num(node.strokeWidth)}" stroke-linecap="${cap}" stroke-linejoin="${join}"${c.alpha < 1 ? ` stroke-opacity="${num(c.alpha)}"` : ''}/>`);
        else strokeD += arrow;
      }
      const branches = fillable ? svgPathData(branchCommands(node)) : '';
      const line = `" fill="none" stroke="${c.hex}"${c.alpha < 1 ? ` stroke-opacity="${num(c.alpha)}"` : ''} stroke-linejoin="${join}"${dashed ? ` stroke-dasharray="${node.dash!.map(num).join(' ')}"` : ''}`;
      // Branches have no inside, so their stroke is always centered.
      if (branches) parts.push(`<path d="${branches}${line} stroke-width="${num(node.strokeWidth)}" stroke-linecap="${cap}"/>`);
      let wrapper = '';
      if (align === 'inside') {
        const clip = id('stroke');
        defs.push(`<clipPath id="${clip}"><path d="${d}"/></clipPath>`);
        wrapper = ` clip-path="url(#${clip})"`;
      } else if (align === 'outside') {
        const mask = id('outside');
        const reach = Math.max(node.width, node.height) + node.strokeWidth * 2 + 10;
        defs.push(`<mask id="${mask}" maskUnits="userSpaceOnUse" x="${num(-reach)}" y="${num(-reach)}" width="${num(node.width + 2 * reach)}" height="${num(node.height + 2 * reach)}"><rect x="${num(-reach)}" y="${num(-reach)}" width="${num(node.width + 2 * reach)}" height="${num(node.height + 2 * reach)}" fill="#fff"/><path d="${d}" fill="#000"/></mask>`);
        wrapper = ` mask="url(#${mask})"`;
      }
      parts.push(`<path${wrapper} d="${strokeD}" fill="none" stroke="${c.hex}" stroke-width="${num(width)}"${c.alpha < 1 ? ` stroke-opacity="${num(c.alpha)}"` : ''} stroke-linecap="${open || dashed ? cap : 'butt'}" stroke-linejoin="${join}"${dashed ? ` stroke-dasharray="${node.dash!.map(num).join(' ')}"` : ''}/>`);
    }
    if (!parts.length && !under.length) continue;
    body.push(wrapped(`${under.join('')}${parts.join('')}`, { matrix, alpha, blend, blur, name: node.name }, masks, clips));
  }
  while (stack.length) close();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(root.width)}" height="${num(root.height)}" viewBox="0 0 ${num(root.width)} ${num(root.height)}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body.join('')}</svg>`;
}

/** SVG text of a layer with styled ranges: one tspan per run, positioned as the canvas lays them out. */
function richSvgText(node: DesignNode, family: string, base: { hex: string; alpha: number }) {
  const context = measure();
  if (!context) return '';
  const lines = richLayout(context, node);
  const spans = lines.flatMap((line) => {
    const start = node.textAlign === 'center' ? (node.width - line.width) / 2 : node.textAlign === 'right' ? node.width - line.width : 0;
    return line.runs.map((run) => {
      const c = color(run.style.fill ?? node.fill ?? '#e8eaf2');
      const attributes = [
        `x="${num(start + run.x)}" y="${num(line.y)}"`,
        run.style.fontFamily ? `font-family="${escapeXml(run.style.fontFamily)}, system-ui, sans-serif"` : '',
        run.style.fontSize ? `font-size="${num(run.style.fontSize)}"` : '',
        run.style.fontWeight ? `font-weight="${run.style.fontWeight}"` : '',
        run.style.italic ? 'font-style="italic"' : '',
        run.style.letterSpacing !== undefined ? `letter-spacing="${num(run.style.letterSpacing)}"` : '',
        run.style.decoration === 'underline' ? 'text-decoration="underline"' : run.style.decoration === 'strikethrough' ? 'text-decoration="line-through"' : '',
        run.style.fill ? `fill="${c.hex}"${c.alpha < 1 ? ` fill-opacity="${num(c.alpha)}"` : ''}` : '',
      ].filter(Boolean).join(' ');
      return `<tspan ${attributes}>${escapeXml(run.text)}</tspan>`;
    });
  });
  return `<text font-family="${family}" font-size="${num(node.fontSize ?? 16)}" font-weight="${node.fontWeight ?? 400}" fill="${base.hex}"${base.alpha < 1 ? ` fill-opacity="${num(base.alpha)}"` : ''} dominant-baseline="central"${node.letterSpacing ? ` letter-spacing="${num(node.letterSpacing)}"` : ''} xml:space="preserve">${spans.join('')}</text>`;
}

/** Text on a path: each character is its own SVG text element, placed and turned as on the canvas. */
function pathSvgText(node: DesignNode, family: string, base: { hex: string; alpha: number }) {
  const context = measure();
  if (!context) return '';
  const spans = pathText(context, node).map((glyph) => {
    const c = color(glyph.style.fill ?? node.fill ?? '#e8eaf2');
    const spacing = glyph.style.letterSpacing ?? node.letterSpacing ?? 0;
    const attributes = [
      `transform="matrix(${[Math.cos(glyph.angle), Math.sin(glyph.angle), -Math.sin(glyph.angle), Math.cos(glyph.angle), glyph.x, glyph.y].map((value) => Number(value.toFixed(4))).join(' ')})"`,
      glyph.style.fontFamily ? `font-family="${escapeXml(glyph.style.fontFamily)}, system-ui, sans-serif"` : '',
      glyph.style.fontSize ? `font-size="${num(glyph.style.fontSize)}"` : '',
      glyph.style.fontWeight ? `font-weight="${glyph.style.fontWeight}"` : '',
      glyph.style.italic ? 'font-style="italic"' : '',
      spacing ? `letter-spacing="${num(spacing)}"` : '',
      glyph.style.decoration === 'underline' ? 'text-decoration="underline"' : glyph.style.decoration === 'strikethrough' ? 'text-decoration="line-through"' : '',
      glyph.style.fill ? `fill="${c.hex}"${c.alpha < 1 ? ` fill-opacity="${num(c.alpha)}"` : ''}` : '',
    ].filter(Boolean).join(' ');
    return `<text ${attributes}>${escapeXml(glyph.text)}</text>`;
  });
  return `<g aria-label="${escapeXml(node.text ?? '')}" font-family="${family}" font-size="${num(node.fontSize ?? 16)}" font-weight="${node.fontWeight ?? 400}" fill="${base.hex}"${base.alpha < 1 ? ` fill-opacity="${num(base.alpha)}"` : ''} xml:space="preserve">${spans.join('')}</g>`;
}

type Raster = { canvas: HTMLCanvasElement; x: number; y: number; width: number; height: number };

/** A canvas over a layer's local box grown by `reach`, at a resolution that keeps blurs smooth. */
function rasterCanvas(node: DesignNode, reach: number): (Raster & { context: CanvasRenderingContext2D }) | undefined {
  const [width, height] = [node.width + 2 * reach, Math.max(node.height, node.kind === 'line' ? node.strokeWidth : 0) + 2 * reach];
  const scale = Math.min(2, 4096 / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.setTransform(scale, 0, 0, scale, reach * scale, reach * scale);
  return { canvas, context, x: -reach, y: -reach, width, height };
}

/** A drop shadow of a layer as an image (a canvas blurs in its own pixels, whatever its scale): its outline (or its stroke for unfilled layers), offset and blurred. */
function shadowImage(node: DesignNode, shadow: NonNullable<DesignNode['shadows']>[number], filled: boolean): Raster | undefined {
  const spread = shadow.spread ?? 0;
  const raster = rasterCanvas(node, Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 2 + Math.abs(spread) + node.strokeWidth + 2);
  if (!raster) return undefined;
  const { context } = raster;
  context.filter = shadow.blur > 0 ? `blur(${shadow.blur / 2 * raster.canvas.width / raster.width}px)` : 'none';
  context.translate(shadow.x, shadow.y);
  context.fillStyle = context.strokeStyle = shadow.color;
  if (filled) context.fill(new Path2D(svgPathData(outlineCommands(node, spread))), node.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
  else {
    context.lineWidth = Math.max(0, node.strokeWidth + 2 * spread);
    context.stroke(new Path2D(svgPathData(outlineCommands(node))));
  }
  return raster;
}

/** An inner shadow as an image: a blurred ring around the shape, offset; the caller clips it to the shape. */
function innerShadowImage(node: DesignNode, shadow: NonNullable<DesignNode['shadows']>[number]): Raster | undefined {
  const raster = rasterCanvas(node, 0);
  if (!raster) return undefined;
  const { context } = raster;
  const reach = Math.max(node.width, node.height) * 2 + Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 4 + 100;
  context.filter = shadow.blur > 0 ? `blur(${shadow.blur / 2 * raster.canvas.width / raster.width}px)` : 'none';
  context.translate(shadow.x, shadow.y);
  context.fillStyle = shadow.color;
  context.fill(new Path2D(svgPathData([...rect(-reach, -reach, node.width + 2 * reach, node.height + 2 * reach), ...outlineCommands(node, -(shadow.spread ?? 0))])), 'evenodd');
  return raster;
}

/** A mask layer painted with its own paint (for alpha and luminance masks), not as a mask. */
function maskImage(mask: DesignNode, images: ReadonlyMap<string, ImageSource>): Raster | undefined {
  const raster = rasterCanvas(mask, 0);
  if (!raster) return undefined;
  const scale = raster.canvas.width / raster.width;
  raster.context.globalAlpha = Math.max(0, Math.min(1, mask.alpha));
  paintNode(raster.context, { ...mask, isMask: false, operand: false, backgroundBlur: 0, shadows: [], blur: 0, blendMode: 'normal' }, scale, images);
  return raster;
}

/** A container with everything in it and its blur, without its opacity, blend mode, clips and masks, which the caller applies. */
function containerImage(nodes: DesignNode[], container: DesignNode, local: (node: DesignNode) => Matrix, images: ReadonlyMap<string, ImageSource>): Raster | undefined {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const held = (node: DesignNode) => {
    for (let current: DesignNode | undefined = node; current; current = current.parentId ? byId.get(current.parentId) : undefined) if (current.id === container.id) return true;
    return false;
  };
  const content = nodes.filter((node) => held(node) && node.alpha > 0);
  const corners = content.flatMap((node) => {
    const reach = paintReach(node) + (container.blur ?? 0) * 3;
    const [a, b, c, d, e, f] = local(node);
    return [[-reach, -reach], [node.width + reach, -reach], [-reach, node.height + reach], [node.width + reach, node.height + reach]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  });
  const [x, y] = [Math.min(...corners.map((corner) => corner[0])), Math.min(...corners.map((corner) => corner[1]))];
  const [width, height] = [Math.max(...corners.map((corner) => corner[0])) - x, Math.max(...corners.map((corner) => corner[1])) - y];
  const scale = Math.min(2, 4096 / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  paintLayers(context, nodes.map((node) => node.id === container.id ? { ...node, parentId: 'export', alpha: 1, blendMode: 'normal' as const }
    : held(node) ? { ...node, alpha: node.alpha / container.alpha } : node), {
    rootId: container.id, scale, images,
    matrixOf: (node) => multiply([scale, 0, 0, scale, -x * scale, -y * scale], local(node)),
  });
  return { canvas, x, y, width, height };
}

/** A layer painted with its blur, as the canvas paints it. */
function blurredImage(node: DesignNode, blur: number, images: ReadonlyMap<string, ImageSource>): Raster | undefined {
  const shadowReach = Math.max(0, ...(node.shadows ?? []).map((shadow) => Math.abs(shadow.x) + Math.abs(shadow.y) + shadow.blur * 2 + Math.abs(shadow.spread ?? 0)));
  const raster = rasterCanvas(node, blur * 2 + shadowReach + node.strokeWidth + 2 + textOverflow(node));
  if (!raster) return undefined;
  const scale = raster.canvas.width / raster.width;
  paintNode(raster.context, node, scale, images, { blend: 'normal', blur });
  return raster;
}

/** PDF text with styled ranges in the standard fonts: per-run size, weight, color, spacing and decoration. */
function richPdfText(
  node: DesignNode, out: string[], alpha: number, blend: string,
  state: (fill: number, stroke: number, blend: string) => string, rgb: (hex: string) => string, show: TextShow,
) {
  const context = measure();
  if (!context) return;
  for (const line of richLayout(context, node)) {
    const start = node.textAlign === 'center' ? (node.width - line.width) / 2 : node.textAlign === 'right' ? node.width - line.width : 0;
    for (const run of line.runs) {
      const c = color(run.style.fill ?? node.fill ?? '#e8eaf2');
      const shown = show(run.text, run.style.fontFamily ?? node.fontFamily, run.style.fontWeight ?? node.fontWeight ?? 400, Boolean(run.style.italic));
      context.font = shown.embedded ? runFont(node, run.style) : runFont(node, run.style).replace(/(px )(.*)$/, '$1Helvetica, Arial, sans-serif');
      context.letterSpacing = `${run.style.letterSpacing ?? node.letterSpacing ?? 0}px`;
      const width = context.measureText(run.text).width;
      const x = start + run.x;
      out.push(`/${state(c.alpha * alpha, 1, blend)} gs`, `${rgb(c.hex)} rg`,
        `BT /${shown.font} ${num(run.size)} Tf ${num(run.style.letterSpacing ?? node.letterSpacing ?? 0)} Tc 1 0 0 -1 ${num(x)} ${num(line.y + run.size * 0.35)} Tm ${shown.operand} Tj ET`);
      if (run.style.decoration === 'underline' || run.style.decoration === 'strikethrough') {
        const offset = run.style.decoration === 'underline' ? run.size * 0.45 : 0;
        out.push(`${num(x)} ${num(line.y + offset)} ${num(width)} ${num(Math.max(1, run.size / 14))} re f`);
      }
    }
  }
  context.letterSpacing = '0px';
}

// ---- PDF ----------------------------------------------------------------------------------------------------

/** Show text in the font for a family, weight and slant: the PDF font resource and the string operand. */
type TextShow = (text: string, family: string | undefined, weight: number, italic: boolean) => { font: string; operand: string; embedded: boolean };
type EmbeddedFont = { name: string; face: FontFace; used: Map<number, string> };
type LocalFont = { family: string; style: string; postscriptName: string; blob: () => Promise<Blob> };

const fontKey = (family: string, weight: number, italic: boolean) => `${family.toLowerCase()}|${weight}|${italic ? 'i' : ''}`;
let installed: Promise<LocalFont[] | undefined> | undefined;
let fontsKnown = false;
const parsedFaces = new Map<string, FontFace>();

/** Installed fonts through the browser's local font access, once per session. */
function installedFonts(): Promise<LocalFont[] | undefined> {
  const query = (globalThis as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;
  if (!query) return Promise.resolve(undefined);
  // The query takes a second or two (longer on a busy machine); never wait on it forever.
  const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 20000));
  installed ??= Promise.race([query.call(globalThis), timeout]).then((fonts) => {
    if (!fonts) installed = undefined;
    fontsKnown = Boolean(fonts);
    return fonts;
  }, () => {
    installed = undefined;
    return undefined;
  });
  return installed;
}

/** Start reading the installed fonts ahead of a PDF export, so the export itself does not wait. */
export function warmInstalledFonts() {
  void installedFonts();
}

/** Whether the installed fonts have been read in this session. */
export function installedFontsReady() {
  return fontsKnown;
}

/** The installed, embeddable face for each requested family, weight and slant; what cannot be embedded is noted. */
async function embeddedFonts(requests: { family: string; weight: number; italic: boolean }[], omitted: Set<string>): Promise<Map<string, EmbeddedFont>> {
  const result = new Map<string, EmbeddedFont>();
  if (!requests.length) return result;
  const fonts = await installedFonts();
  const byFace = new Map<string, EmbeddedFont>();
  for (const request of requests) {
    if (!fonts) { omitted.add(`font ${request.family} (installed fonts are not readable here; Helvetica is used)`); continue; }
    const match = pickFace(fonts, request.family, request.weight, request.italic);
    if (!match) { omitted.add(`font ${request.family} (not installed; Helvetica is used)`); continue; }
    let face = parsedFaces.get(match.postscriptName);
    try {
      if (!face) {
        face = parseFont(new Uint8Array(await (await match.blob()).arrayBuffer()), match.postscriptName);
        if (parsedFaces.size > 32) parsedFaces.delete(parsedFaces.keys().next().value!);
        parsedFaces.set(match.postscriptName, face);
      }
    } catch (error) {
      omitted.add(`font ${request.family} (${error instanceof Error ? error.message : 'unreadable'}; Helvetica is used)`);
      continue;
    }
    const allowed = embedding(face);
    if (allowed !== 'allowed') {
      omitted.add(`font ${match.postscriptName} (its license does not allow embedding${allowed === 'bitmapOnly' ? ' outlines' : ''}; Helvetica is used)`);
      continue;
    }
    let entry = byFace.get(face.postscriptName);
    if (!entry) {
      entry = { name: `E${byFace.size + 1}`, face, used: new Map() };
      // A variable font's file carries its default instance's outlines; other instances need variation data PDF lacks.
      if (face.tables.has('fvar')) omitted.add(`font ${match.postscriptName} (a variable font: its default instance is embedded)`);
      byFace.set(face.postscriptName, entry);
    }
    result.set(fontKey(request.family, request.weight, request.italic), entry);
  }
  return result;
}

const pdfBlend: Record<string, string> = {
  normal: 'Normal', darken: 'Darken', multiply: 'Multiply', colorBurn: 'ColorBurn', lighten: 'Lighten', screen: 'Screen', colorDodge: 'ColorDodge',
  overlay: 'Overlay', softLight: 'SoftLight', hardLight: 'HardLight', difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue',
  saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity',
};

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const pdfOps = (commands: Command[]) => commands.map((command) => command[0] === 'Z' ? 'h'
  : `${command.slice(1).map((value) => num(value as number)).join(' ')} ${command[0] === 'M' ? 'm' : command[0] === 'L' ? 'l' : 'c'}`).join('\n');

/** Text for a PDF string in the standard WinAnsi font encoding; characters outside it become "?". */
function pdfString(text: string): { value: string; replaced: boolean } {
  let replaced = false;
  const value = [...text].map((char) => {
    const code = char.codePointAt(0)!;
    if (code > 255 || code < 32) { replaced = true; return '?'; }
    if (char === '(' || char === ')' || char === '\\') return `\\${char}`;
    return code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : char;
  }).join('');
  return { value, replaced };
}

/**
 * A one-page PDF of a layer and its descendants. Paths, compound paths, masks, strokes, dashes, opacity and blend
 * modes are PDF vector operators; text uses the standard Helvetica fonts; images, angular or diamond gradients,
 * shadows and blurred layers are embedded as images. Returns the file and what the format could not carry.
 */
export async function exportPdf(nodes: DesignNode[], rootId: string, images: ReadonlyMap<string, ImageSource>): Promise<{ bytes: Uint8Array; omitted: string[] }> {
  const { root, members, around, opacity, local } = subtree(nodes, rootId, true);
  const omitted = new Set<string>();
  const states = new Map<string, string>();
  const state = (fillAlpha: number, strokeAlpha: number, blend: string) => {
    const key = `${num(fillAlpha)}|${num(strokeAlpha)}|${blend}`;
    if (!states.has(key)) states.set(key, `GS${states.size + 1}`);
    return states.get(key)!;
  };
  const xobjects: { name: string; width: number; height: number; rgb: Uint8Array; alpha: Uint8Array }[] = [];
  // Alpha and luminance masks: a transparency group drawing the mask layer's image, used as a soft mask.
  const softMasks: { name: string; type: 'Alpha' | 'Luminosity'; image: string; x: number; y: number; width: number; height: number }[] = [];
  const embed = (canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!;
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Uint8Array(canvas.width * canvas.height * 3);
    const alpha = new Uint8Array(canvas.width * canvas.height);
    for (let pixel = 0; pixel < alpha.length; pixel++) {
      rgb.set(data.subarray(pixel * 4, pixel * 4 + 3), pixel * 3);
      alpha[pixel] = data[pixel * 4 + 3];
    }
    const name = `Im${xobjects.length + 1}`;
    xobjects.push({ name, width: canvas.width, height: canvas.height, rgb, alpha });
    return name;
  };
  const rgb = (hex: string) => [1, 3, 5].map((at) => num(parseInt(hex.slice(at, at + 2), 16) / 255)).join(' ');
  const fonts = new Set<string>();
  // Named families are embedded from the installed fonts where their licenses allow; others use Helvetica.
  const wanted = new Map<string, { family: string; weight: number; italic: boolean }>();
  for (const { node } of members) {
    if (node.kind !== 'text' || needsShaping(node.text ?? '')) continue;
    const add = (family: string | undefined, weight: number, italic: boolean) => { if (family) wanted.set(fontKey(family, weight, italic), { family, weight, italic }); };
    add(node.fontFamily, node.fontWeight ?? 400, false);
    for (const range of node.textRanges ?? []) add(range.fontFamily ?? node.fontFamily, range.fontWeight ?? node.fontWeight ?? 400, Boolean(range.italic));
  }
  const embedded = await embeddedFonts([...wanted.values()], omitted);
  const show: TextShow = (text, family, weight, italic) => {
    const font = family ? embedded.get(fontKey(family, weight, italic)) : undefined;
    if (font) {
      let hex = '';
      let missing = false;
      for (const char of text) {
        const glyph = font.face.glyphFor(char.codePointAt(0)!);
        if (!glyph) missing = true;
        if (!font.used.has(glyph) || glyph === 0) font.used.set(glyph, char);
        hex += glyph.toString(16).padStart(4, '0');
      }
      if (missing) omitted.add(`characters missing from ${font.face.postscriptName}`);
      return { font: font.name, operand: `<${hex}>`, embedded: true };
    }
    const helvetica = `F${(weight >= 600 ? 2 : 1) + (italic ? 2 : 0)}`;
    fonts.add(helvetica);
    const value = pdfString(text);
    if (value.replaced) omitted.add('characters outside the standard PDF font');
    return { font: helvetica, operand: `(${value.value})`, embedded: false };
  };
  let out: string[] = [`1 0 0 -1 0 ${num(root.height)} cm`];
  const placeImage = (canvas: HTMLCanvasElement, x: number, y: number, width: number, height: number) =>
    `${num(width)} 0 0 ${num(-height)} ${num(x)} ${num(y + height)} cm /${embed(canvas)} Do`;
  /** Clip and mask what follows, until the graphics state is restored. */
  const limit = (clips: DesignNode[], masks: DesignNode[]) => {
    for (const frame of clips) out.push(`${local(frame).map(num).join(' ')} cm`, pdfOps(outlineCommands({ ...frame, kind: 'rectangle' })), 'W n', `${invert(local(frame)).map(num).join(' ')} cm`);
    let softMasked = false;
    for (const mask of masks) {
      const raster = mask.maskType ? maskImage({ ...mask, alpha: opacity(mask) }, images) : undefined;
      if (raster && !softMasked) {
        // The soft mask is set in the mask's own box; the graphics state keeps it for this layer.
        const name = `SM${softMasks.length + 1}`;
        softMasks.push({ name, type: mask.maskType === 'alpha' ? 'Alpha' : 'Luminosity', image: embed(raster.canvas), x: raster.x, y: raster.y, width: raster.width, height: raster.height });
        out.push(`${local(mask).map(num).join(' ')} cm`, `/${name} gs`, `${invert(local(mask)).map(num).join(' ')} cm`);
        softMasked = true;
        continue;
      }
      if (raster) omitted.add('more than one alpha or luminance mask on a layer (the outer mask clips by its outline)');
      const shape = mask.kind === 'text' || mask.kind === 'line' ? rect(0, 0, mask.width, Math.max(mask.height, mask.strokeWidth)) : outlineCommands({ ...mask, branches: undefined });
      out.push(`${local(mask).map(num).join(' ')} cm`, pdfOps(shape), mask.fillRule === 'evenodd' ? 'W* n' : 'W n', `${invert(local(mask)).map(num).join(' ')} cm`);
    }
  };
  // A faded, blended or masked container is a transparency group: its content is drawn first and then shown as one picture.
  const forms: { name: string; content: string }[] = [];
  const stack: { chain: Composite[]; outside: string[]; blurred: boolean }[] = [];
  const close = () => {
    const { chain, outside, blurred } = stack.pop()!;
    const { node, opacity: alpha, blend } = chain.at(-1)!;
    const content = out.join('\n');
    out = outside;
    // Everything in a blurred container is already in its picture.
    if (stack.some((entry) => entry.blurred)) return;
    const { clips, masks } = around(chain, chain.length - 1);
    const show = `/${state(alpha, alpha, pdfBlend[blend] ?? 'Normal')} gs`;
    out.push('q');
    limit(clips, masks);
    if (blurred) {
      // A blur has no vector form, so the container is embedded as the canvas paints it.
      const raster = containerImage(nodes, node, local, images);
      if (raster) out.push(show, placeImage(raster.canvas, raster.x, raster.y, raster.width, raster.height));
    } else {
      const name = `Fm${forms.length + 1}`;
      forms.push({ name, content });
      out.push(show, `/${name} Do`);
    }
    out.push('Q');
  };
  for (const { node, chain, matrix, alpha, clips, masks, ...effects } of members) {
    while (stack.length && chain[stack.length - 1]?.node !== stack.at(-1)!.chain.at(-1)!.node) close();
    while (stack.length < chain.length) { stack.push({ chain: chain.slice(0, stack.length + 1), outside: out, blurred: chain[stack.length].blur > 0 }); out = []; }
    if (node.kind === 'group' || node.isMask || stack.some((entry) => entry.blurred)) continue;
    out.push('q');
    limit(clips, masks);
    if ((node.backgroundBlur ?? 0) > 0) omitted.add('background blur (PDF has no backdrop filter)');
    out.push(`${matrix.map(num).join(' ')} cm`);
    const blend = pdfBlend[effects.blend] ?? 'Normal';
    if (effects.blur > 0) {
      // A blurred layer has no vector form: it is embedded as an image of the blurred layer, as the canvas paints it.
      const raster = blurredImage(node, effects.blur, images);
      if (raster) out.push(`/${state(alpha, 1, blend)} gs`, placeImage(raster.canvas, raster.x, raster.y, raster.width, raster.height));
      out.push('Q');
      continue;
    }
    const path = pdfOps(outlineCommands(node));
    const fillable = fillableNode(node);
    const [fillOp, clipOp] = node.fillRule === 'evenodd' ? ['f*', 'W* n'] : ['f', 'W n'];
    // Drop shadows under the shape as images of the blurred shadow; inner shadows go over the fill below.
    const shadows = node.kind === 'text' ? [] : node.shadows ?? [];
    for (const shadow of shadows.filter((entry) => !entry.inner)) {
      const raster = shadowImage(node, shadow, fillable && node.kind !== 'line' && Boolean(node.fill || node.gradient || node.assetId || shownFills(node).length || !node.stroke));
      if (raster) out.push('q', `/${state(alpha, 1, blend)} gs`, placeImage(raster.canvas, raster.x, raster.y, raster.width, raster.height), 'Q');
    }
    if (node.kind === 'text' && needsShaping(node.text ?? '')) {
      // Arabic, Hebrew and Indic text needs joined, reordered glyphs: it is embedded as the canvas draws it.
      const raster = blurredImage(node, 0, images);
      if (raster) out.push(`/${state(alpha, 1, blend)} gs`, placeImage(raster.canvas, raster.x, raster.y, raster.width, raster.height));
      omitted.add('selectable text in right-to-left or complex scripts (embedded as an image)');
      out.push('Q');
      continue;
    }
    if (node.textPath) {
      const context = measure();
      for (const glyph of context ? pathText(context, node) : []) {
        const c = color(glyph.style.fill ?? node.fill ?? '#e8eaf2');
        const shown = show(glyph.text, glyph.style.fontFamily ?? node.fontFamily, glyph.style.fontWeight ?? node.fontWeight ?? 400, Boolean(glyph.style.italic));
        const [cos, sin] = [Math.cos(glyph.angle), Math.sin(glyph.angle)];
        out.push(`/${state(c.alpha * alpha, 1, blend)} gs`, `${rgb(c.hex)} rg`,
          `BT /${shown.font} ${num(glyph.size)} Tf ${[cos, sin, sin, -cos].map((value) => Number(value.toFixed(4))).join(' ')} ${num(glyph.x)} ${num(glyph.y)} Tm ${shown.operand} Tj ET`);
      }
      out.push('Q');
      continue;
    }
    if (node.kind === 'text' && node.textRanges?.length) {
      richPdfText(node, out, alpha, blend, state, rgb, show);
      out.push('Q');
      continue;
    }
    if (node.kind === 'text') {
      const c = color(node.fill || '#e8eaf2');
      const bold = (node.fontWeight ?? 400) >= 600;
      const size = node.fontSize ?? 16;
      const context = measure();
      out.push(`/${state(c.alpha * alpha, 1, blend)} gs`, `${rgb(c.hex)} rg`);
      for (const line of laidOutText(node)) {
        const shown = show(line.text, node.fontFamily, node.fontWeight ?? 400, false);
        let width = 0;
        if (context) {
          context.font = shown.embedded ? fontFor(node) : `${bold ? 700 : 400} ${size}px Helvetica, Arial, sans-serif`;
          context.letterSpacing = `${node.letterSpacing ?? 0}px`;
          width = context.measureText(line.text).width;
        }
        const x = node.textAlign === 'center' ? node.width / 2 - width / 2 : node.textAlign === 'right' ? node.width - width : 0;
        // The page is flipped to the canvas's y-down axes; the text matrix flips the glyphs back. Baseline from the line center.
        out.push(`BT /${shown.font} ${num(size)} Tf ${num(node.letterSpacing ?? 0)} Tc 1 0 0 -1 ${num(x)} ${num(line.y + size * 0.35)} Tm ${shown.operand} Tj ET`);
      }
      out.push('Q');
      continue;
    }
    if (fillable && node.kind !== 'line') {
      const paintFill = (source: { fill?: string | null; gradient?: Gradient }) => {
        if (source.gradient) {
          // PDF gradients are embedded as an image of the gradient clipped to the shape.
          const canvas = gradientImage(source.gradient, node.width, node.height);
          if (canvas) out.push('q', `/${state(alpha, 1, blend)} gs`, path, clipOp, `${num(node.width)} 0 0 ${num(-node.height)} 0 ${num(node.height)} cm`, `/${embed(canvas)} Do`, 'Q');
        } else if (source.fill) {
          const c = color(source.fill);
          out.push(`/${state(c.alpha * alpha, 1, blend)} gs`, `${rgb(c.hex)} rg`, path, fillOp);
        }
      };
      paintFill(node);
      const image = node.assetId ? images.get(node.assetId) : undefined;
      if (image && image.width > 0 && image.height > 0) {
        const scale = Math.min(2, 4096 / Math.max(node.width, node.height, 1));
        const canvas = imageCanvas(image, node.width * scale, node.height * scale, node);
        if (canvas) out.push('q', `/${state(alpha, 1, blend)} gs`, path, clipOp, `${num(node.width)} 0 0 ${num(-node.height)} 0 ${num(node.height)} cm`, `/${embed(canvas)} Do`, 'Q');
      }
      for (const entry of shownFills(node)) paintFill(entry);
      for (const shadow of shadows.filter((entry) => entry.inner)) {
        const raster = innerShadowImage(node, shadow);
        if (raster) out.push('q', `/${state(alpha, 1, blend)} gs`, path, clipOp, placeImage(raster.canvas, raster.x, raster.y, raster.width, raster.height), 'Q');
      }
    }
    if (node.stroke && node.strokeWidth > 0) {
      const c = color(node.stroke);
      const dashed = Boolean(node.dash?.length);
      const open = node.kind === 'line' || !fillable;
      const capName = node.strokeCap ? (node.strokeCap === 'none' ? 'butt' : node.strokeCap) : dashed || node.kind === 'line' ? 'butt' : 'round';
      const join = node.strokeJoin ?? (node.kind === 'line' ? 'miter' : 'round');
      const align = fillable && node.kind !== 'line' ? node.strokeAlign ?? 'center' : 'center';
      out.push('q', `/${state(1, c.alpha * alpha, blend)} gs`, `${rgb(c.hex)} RG`,
        `${num(align === 'center' ? node.strokeWidth : node.strokeWidth * 2)} w`,
        `${{ butt: 0, round: 1, square: 2 }[open || dashed ? capName : 'butt']} J`, `${{ miter: 0, round: 1, bevel: 2 }[join]} j`,
        dashed ? `[${node.dash!.map(num).join(' ')}] 0 d` : '[] 0 d');
      const branches = fillable ? branchCommands(node) : [];
      if (branches.length) out.push('q', `${num(node.strokeWidth)} w ${{ butt: 0, round: 1, square: 2 }[capName]} J`, pdfOps(branches), 'S', 'Q');
      if (align === 'inside') out.push(path, clipOp);
      if (align === 'outside') {
        const reach = Math.max(node.width, node.height) + node.strokeWidth * 2 + 10;
        out.push(pdfOps(rect(-reach, -reach, node.width + 2 * reach, node.height + 2 * reach)), path, 'W* n');
      }
      out.push(path, 'S');
      if (node.kind === 'line' && node.endArrow) {
        const head = Math.min(node.width, Math.max(8, node.strokeWidth * 4));
        out.push('[] 0 d', `${num(node.width - head)} ${num(-head * 0.6)} m ${num(node.width)} 0 l ${num(node.width - head)} ${num(head * 0.6)} l S`);
      }
      out.push('Q');
    }
    out.push('Q');
  }
  while (stack.length) close();

  // Assemble the file: catalog, pages, page, content, fonts, graphics states and images, then the cross-reference table.
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const objects: (string | (() => Promise<[string, Uint8Array]>))[] = [];
  const add = (body: string | (() => Promise<[string, Uint8Array]>)) => { objects.push(body); return objects.length; };
  const content = await deflate(encoder.encode(out.join('\n')));
  const fontIds = new Map<string, number>();
  const baseFonts: Record<string, string> = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Helvetica-Oblique', F4: 'Helvetica-BoldOblique' };
  for (const font of fonts) fontIds.set(font, add(`<< /Type /Font /Subtype /Type1 /BaseFont /${baseFonts[font]} /Encoding /WinAnsiEncoding >>`));
  let version = '1.4';
  for (const font of new Set(embedded.values())) {
    if (!font.used.size || fontIds.has(font.name)) continue;
    if (!font.used.has(0)) font.used.set(0, '');
    const { face } = font;
    const glyphs = [...font.used.keys()];
    const subset = !face.cff && !noSubsetting(face);
    const baseName = `${subset ? `${subsetTag(face.postscriptName + glyphs.join(','))}+` : ''}${face.postscriptName.replace(/[^\x21-\x7e]|[()<>[\]{}/%#]/g, '')}`;
    const program = face.cff ? standalone(face) : subset ? subsetTrueType(face, glyphs) : standalone(face);
    if (face.cff) version = '1.6';
    const file = add(async () => [face.cff ? '<< /Subtype /OpenType /Filter /FlateDecode' : `<< /Length1 ${program.length} /Filter /FlateDecode`, await deflate(program)]);
    const scale = 1000 / face.unitsPerEm;
    const flags = 32 + (face.italicAngle !== 0 ? 64 : 0) + (face.fixedPitch ? 1 : 0);
    const descriptor = add(`<< /Type /FontDescriptor /FontName /${baseName} /Flags ${flags} /FontBBox [${face.bbox.map((value) => Math.round(value * scale)).join(' ')}] /ItalicAngle ${num(face.italicAngle)} /Ascent ${Math.round(face.ascent * scale)} /Descent ${Math.round(face.descent * scale)} /CapHeight ${Math.round(face.capHeight * scale)} /StemV 80 /${face.cff ? 'FontFile3' : 'FontFile2'} ${file} 0 R >>`);
    const cid = add(`<< /Type /Font /Subtype /${face.cff ? 'CIDFontType0' : 'CIDFontType2'} /BaseFont /${baseName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /W ${widths(face, glyphs)}${face.cff ? '' : ' /CIDToGIDMap /Identity'} >>`);
    const unicode = add(async () => ['<< /Filter /FlateDecode', await deflate(encoder.encode(toUnicode(new Map([...font.used].filter(([glyph]) => glyph !== 0)))))]);
    fontIds.set(font.name, add(`<< /Type /Font /Subtype /Type0 /BaseFont /${baseName} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`));
  }
  const stateIds = new Map<string, number>();
  for (const [key, name] of states) {
    const [fill, stroke, blend] = key.split('|');
    stateIds.set(name, add(`<< /Type /ExtGState /ca ${fill} /CA ${stroke} /BM /${blend} >>`));
  }
  const imageIds = new Map<string, number>();
  for (const image of xobjects) {
    const mask = add(async () => [`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, await deflate(image.alpha)]);
    imageIds.set(image.name, add(async () => [`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${mask} 0 R /Filter /FlateDecode`, await deflate(image.rgb)]));
  }
  for (const mask of softMasks) {
    const image = imageIds.get(mask.image)!;
    const draw = `${num(mask.width)} 0 0 ${num(-mask.height)} ${num(mask.x)} ${num(mask.y + mask.height)} cm /${mask.image} Do`;
    const group = add(async () => [`<< /Type /XObject /Subtype /Form /BBox [${num(mask.x)} ${num(mask.y)} ${num(mask.x + mask.width)} ${num(mask.y + mask.height)}] /Group << /S /Transparency /CS /DeviceRGB >> /Resources << /XObject << /${mask.image} ${image} 0 R >> >>`, encoder.encode(draw)]);
    stateIds.set(mask.name, add(`<< /Type /ExtGState /SMask << /Type /Mask /S /${mask.type} /G ${group} 0 R >> >>`));
  }
  const contentId = add(async () => ['<< /Filter /FlateDecode', content]);
  // Transparency groups and the page share one resource dictionary, so a group can show another group.
  const resourcesId = objects.length + 1;
  objects.push('');
  for (const form of forms) imageIds.set(form.name, add(async () => [`<< /Type /XObject /Subtype /Form /BBox [0 0 ${num(root.width)} ${num(root.height)}] /Group << /S /Transparency /CS /DeviceRGB /I true >> /Resources ${resourcesId} 0 R /Filter /FlateDecode`, await deflate(encoder.encode(form.content))]));
  objects[resourcesId - 1] = `<< /Font << ${[...fontIds].map(([name, at]) => `/${name} ${at} 0 R`).join(' ')} >> /ExtGState << ${[...stateIds].map(([name, at]) => `/${name} ${at} 0 R`).join(' ')} >> /XObject << ${[...imageIds].map(([name, at]) => `/${name} ${at} 0 R`).join(' ')} >> >>`;
  const pageId = objects.length + 1;
  const pagesId = objects.length + 2;
  add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(root.width)} ${num(root.height)}] /Resources ${resourcesId} 0 R /Contents ${contentId} 0 R >>`);
  add(`<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  add(`<< /Producer (VibeForge Design Studio) /Title ${`(${pdfString(root.name).value})`} >>`);
  const infoId = objects.length;
  write(`%PDF-${version}\n%âãÏÓ\n`);
  for (const [index, body] of objects.entries()) {
    offsets.push(length);
    write(`${index + 1} 0 obj\n`);
    if (typeof body === 'string') write(`${body}\nendobj\n`);
    else {
      const [dictionary, stream] = await body();
      write(`${dictionary} /Length ${stream.length} >>\nstream\n`);
      write(stream);
      write('\nendstream\nendobj\n');
    }
  }
  const xref = length;
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`);
  write(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return { bytes, omitted: [...omitted] };
}
