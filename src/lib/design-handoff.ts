// Dev Mode handoff: CSS and Flutter snippets of a layer, the design tokens it uses, and the distances between
// two layers for the measurement overlay. Values come from the resolved scene, so they match the canvas.
import type { DesignNode, Variables } from '../features/design/client';

type Box = { minX: number; minY: number; maxX: number; maxY: number };
type Measured = Pick<DesignNode, 'matrix' | 'width' | 'height'>;

const round = (value: number) => Math.round(value * 100) / 100;
const px = (value: number) => `${round(value)}px`;

/** The axis-aligned world box of a layer. */
export function worldBox(node: Measured): Box {
  const [a, b, c, d, e, f] = node.matrix;
  const corners = [[0, 0], [node.width, 0], [0, node.height], [node.width, node.height]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  return {
    minX: Math.min(...corners.map((corner) => corner[0])), maxX: Math.max(...corners.map((corner) => corner[0])),
    minY: Math.min(...corners.map((corner) => corner[1])), maxY: Math.max(...corners.map((corner) => corner[1])),
  };
}

export type Measurement = { axis: 'x' | 'y'; from: number; to: number; at: number; distance: number };

/**
 * Red-line distances from a selected layer to another: gaps between them when apart, or insets when one
 * contains the other, as the reference shows while holding Option/Alt.
 */
export function measure(selected: Measured, other: Measured): Measurement[] {
  const a = worldBox(selected);
  const b = worldBox(other);
  const out: Measurement[] = [];
  const midY = (Math.max(a.minY, b.minY) + Math.min(a.maxY, b.maxY)) / 2;
  const midX = (Math.max(a.minX, b.minX) + Math.min(a.maxX, b.maxX)) / 2;
  const aY = (a.minY + a.maxY) / 2;
  const aX = (a.minX + a.maxX) / 2;
  const contains = b.minX <= a.minX && b.maxX >= a.maxX && b.minY <= a.minY && b.maxY >= a.maxY;
  if (contains) {
    out.push({ axis: 'x', from: b.minX, to: a.minX, at: aY, distance: a.minX - b.minX });
    out.push({ axis: 'x', from: a.maxX, to: b.maxX, at: aY, distance: b.maxX - a.maxX });
    out.push({ axis: 'y', from: b.minY, to: a.minY, at: aX, distance: a.minY - b.minY });
    out.push({ axis: 'y', from: a.maxY, to: b.maxY, at: aX, distance: b.maxY - a.maxY });
    return out.filter((entry) => entry.distance > 0).map((entry) => ({ ...entry, distance: round(entry.distance) }));
  }
  if (b.minX >= a.maxX) out.push({ axis: 'x', from: a.maxX, to: b.minX, at: b.minY < a.maxY && b.maxY > a.minY ? midY : aY, distance: b.minX - a.maxX });
  else if (b.maxX <= a.minX) out.push({ axis: 'x', from: b.maxX, to: a.minX, at: b.minY < a.maxY && b.maxY > a.minY ? midY : aY, distance: a.minX - b.maxX });
  if (b.minY >= a.maxY) out.push({ axis: 'y', from: a.maxY, to: b.minY, at: b.minX < a.maxX && b.maxX > a.minX ? midX : aX, distance: b.minY - a.maxY });
  else if (b.maxY <= a.minY) out.push({ axis: 'y', from: b.maxY, to: a.minY, at: b.minX < a.maxX && b.maxX > a.minX ? midX : aX, distance: a.minY - b.maxY });
  return out.map((entry) => ({ ...entry, distance: round(entry.distance) }));
}

const rgba = (hex: string) => {
  if (hex.length !== 9) return hex;
  const [r, g, b, a] = [1, 3, 5, 7].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${round(a / 255)})`;
};
const flutterColor = (hex: string) => `Color(0x${(hex.length === 9 ? hex.slice(7, 9) : 'ff')}${hex.slice(1, 7)})`.toUpperCase().replace('COLOR(0X', 'Color(0x');

type TokenNames = Record<string, string>;

/** Token names for bound properties, `--name` style for CSS. */
function tokenNames(node: DesignNode, variables?: Variables): TokenNames {
  return Object.fromEntries(Object.entries(node.bindings ?? {}).flatMap(([property, id]) => {
    const name = variables?.variables?.[id]?.name;
    return name ? [[property, name]] : [];
  }));
}
const cssVar = (name: string) => `--${name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()}`;
const dartName = (name: string) => {
  const parts = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const joined = parts.map((part, index) => (index ? part[0].toUpperCase() + part.slice(1) : part.toLowerCase())).join('');
  return /^[a-zA-Z]/.test(joined) ? joined : `token${joined}`;
};

/** CSS for a layer: box, paint, border, radius, effects and text, with tokens as custom properties. */
export function cssFor(node: DesignNode, variables?: Variables): string {
  const tokens = tokenNames(node, variables);
  const value = (property: string, literal: string) => (tokens[property] ? `var(${cssVar(tokens[property])}, ${literal})` : literal);
  const lines: string[] = [];
  const add = (property: string, text: string) => lines.push(`${property}: ${text};`);
  add('width', value('width', px(node.width)));
  add('height', value('height', px(node.height)));
  if (node.layout) {
    add('display', node.layout.columns ? 'grid' : 'flex');
    if (node.layout.columns) add('grid-template-columns', `repeat(${node.layout.columns}, 1fr)`);
    else add('flex-direction', node.layout.direction === 'horizontal' ? 'row' : 'column');
    if (node.layout.wrap) add('flex-wrap', 'wrap');
    if (node.layout.columns) add('row-gap', px(node.layout.counterGap ?? 0));
    add(node.layout.columns ? 'column-gap' : 'gap', value('gap', px(node.layout.gap)));
    add('padding', node.layout.padding.map(px).join(' '));
    const main = { start: 'flex-start', center: 'center', end: 'flex-end', spaceBetween: 'space-between' } as Record<string, string>;
    add(node.layout.columns ? 'justify-items' : 'justify-content', main[node.layout.primaryAlign] ?? 'flex-start');
    add('align-items', node.layout.counterAlign === 'baseline' ? 'baseline' : main[node.layout.counterAlign] ?? 'flex-start');
  }
  if (node.kind === 'text') {
    if (node.fill) add('color', value('fill', rgba(node.fill)));
    add('font-family', value('fontFamily', node.fontFamily ? `"${node.fontFamily}"` : 'system-ui'));
    add('font-size', value('fontSize', px(node.fontSize ?? 16)));
    add('font-weight', String(node.fontWeight ?? 400));
    if (node.lineHeight) add('line-height', value('lineHeight', px(node.lineHeight)));
    if (node.letterSpacing) add('letter-spacing', value('letterSpacing', px(node.letterSpacing)));
    if (node.textAlign && node.textAlign !== 'left') add('text-align', node.textAlign);
  } else if (node.gradient) {
    const stops = node.gradient.stops.map((stop) => `${rgba(stop.color)} ${round(stop.position * 100)}%`).join(', ');
    add('background', node.gradient.kind === 'radial' ? `radial-gradient(${stops})` : `linear-gradient(${round(node.gradient.angle + 90)}deg, ${stops})`);
  } else if (node.fill && node.kind !== 'line') add('background', value('fill', rgba(node.fill)));
  if (node.stroke && node.strokeWidth > 0) add(node.kind === 'line' ? 'border-top' : 'border', `${value('strokeWidth', px(node.strokeWidth))} ${node.dash?.length ? 'dashed' : 'solid'} ${value('stroke', rgba(node.stroke))}`);
  if (node.cornerRadii) add('border-radius', node.cornerRadii.map(px).join(' '));
  else if (node.cornerRadius > 0) add('border-radius', value('cornerRadius', px(node.cornerRadius)));
  if (node.kind === 'ellipse') add('border-radius', '50%');
  if (node.opacity < 1) add('opacity', value('opacity', String(round(node.opacity))));
  if (node.rotation) add('transform', `rotate(${round(-node.rotation)}deg)`);
  const shadows = (node.shadows ?? []).map((shadow) => `${shadow.inner ? 'inset ' : ''}${px(shadow.x)} ${px(shadow.y)} ${px(shadow.blur)} ${px(shadow.spread ?? 0)} ${rgba(shadow.color)}`);
  if (shadows.length) add(node.kind === 'text' ? 'text-shadow' : 'box-shadow', shadows.join(', '));
  if (node.blur) add('filter', `blur(${px(node.blur / 2)})`);
  if (node.blendMode && node.blendMode !== 'normal') add('mix-blend-mode', node.blendMode.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`));
  if (node.clipsContent) add('overflow', 'hidden');
  return lines.join('\n');
}

/** A Flutter widget for a layer: Text for text, otherwise a sized Container with its decoration. */
export function flutterFor(node: DesignNode, variables?: Variables): string {
  const tokens = tokenNames(node, variables);
  const token = (property: string, literal: string) => (tokens[property] ? `${dartName(tokens[property])} /* ${literal} */` : literal);
  if (node.kind === 'text') {
    const style = [
      node.fill ? `color: ${token('fill', flutterColor(node.fill))}` : '',
      `fontSize: ${token('fontSize', String(round(node.fontSize ?? 16)))}`,
      `fontWeight: FontWeight.w${Math.round((node.fontWeight ?? 400) / 100) * 100}`,
      node.fontFamily ? `fontFamily: ${token('fontFamily', `'${node.fontFamily.replace(/'/g, "\\'")}'`)}` : '',
      node.lineHeight && node.fontSize ? `height: ${round(node.lineHeight / node.fontSize)}` : '',
      node.letterSpacing ? `letterSpacing: ${round(node.letterSpacing)}` : '',
    ].filter(Boolean).join(',\n    ');
    const align = node.textAlign && node.textAlign !== 'left' ? `\n  textAlign: TextAlign.${node.textAlign},` : '';
    return `Text(\n  '${(node.text ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}',${align}\n  style: TextStyle(\n    ${style},\n  ),\n)`;
  }
  const decoration = [
    node.gradient ? `gradient: LinearGradient(colors: [${node.gradient.stops.map((stop) => flutterColor(stop.color)).join(', ')}], stops: [${node.gradient.stops.map((stop) => round(stop.position)).join(', ')}])`
      : node.fill && node.kind !== 'line' ? `color: ${token('fill', flutterColor(node.fill))}` : '',
    node.kind === 'ellipse' ? 'shape: BoxShape.circle' : node.cornerRadii ? `borderRadius: BorderRadius.only(${(['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const).flatMap((corner, index) => (node.cornerRadii![index] > 0 ? [`${corner}: Radius.circular(${round(node.cornerRadii![index])})`] : [])).join(', ')})` : node.cornerRadius > 0 ? `borderRadius: BorderRadius.circular(${token('cornerRadius', String(round(node.cornerRadius)))})` : '',
    node.stroke && node.strokeWidth > 0 ? `border: Border.all(color: ${token('stroke', flutterColor(node.stroke))}, width: ${token('strokeWidth', String(round(node.strokeWidth)))})` : '',
    node.shadows?.filter((shadow) => !shadow.inner).length ? `boxShadow: [${node.shadows.filter((shadow) => !shadow.inner).map((shadow) => `BoxShadow(color: ${flutterColor(shadow.color)}, offset: Offset(${round(shadow.x)}, ${round(shadow.y)}), blurRadius: ${round(shadow.blur)}, spreadRadius: ${round(shadow.spread ?? 0)})`).join(', ')}]` : '',
  ].filter(Boolean);
  const padding = node.layout ? `\n  padding: EdgeInsets.fromLTRB(${[node.layout.padding[3], node.layout.padding[0], node.layout.padding[1], node.layout.padding[2]].map(round).join(', ')}),` : '';
  const child = node.layout ? `\n  child: ${node.layout.direction === 'horizontal' ? 'Row' : 'Column'}(\n    spacing: ${round(node.layout.gap)},\n    children: [],\n  ),` : '';
  const container = `Container(\n  width: ${token('width', String(round(node.width)))},\n  height: ${token('height', String(round(node.height)))},${padding}${decoration.length ? `\n  decoration: BoxDecoration(\n    ${decoration.join(',\n    ')},\n  ),` : ''}${node.clipsContent ? '\n  clipBehavior: Clip.hardEdge,' : ''}${child}\n)`;
  return node.opacity < 1 ? `Opacity(\n  opacity: ${round(node.opacity)},\n  child: ${container.replace(/\n/g, '\n  ')},\n)` : container;
}

export type Token = { property: string; name: string; value: string; collection: string };

/** The variables a layer uses, with their resolved values on the layer. */
export function tokensFor(node: DesignNode, variables?: Variables): Token[] {
  return Object.entries(node.bindings ?? {}).flatMap(([property, id]) => {
    const variable = variables?.variables?.[id];
    if (!variable) return [];
    const value = (node as unknown as Record<string, unknown>)[property];
    const side = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].indexOf(property);
    const shown = property === 'gap' ? String(node.layout?.gap ?? '') : side >= 0 ? String(node.layout?.padding[side] ?? '')
      : property === 'opacity' && typeof value === 'number' ? `${round(value * 100)}%` : String(value ?? '');
    return [{ property, name: variable.name, value: shown, collection: variables?.collections?.[variable.collectionId]?.name ?? '' }];
  });
}
