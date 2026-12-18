// A design frame whose sizes follow rules that Flutter reads differently. Used by the unit tests and by the real-Flutter check.
import type { DesignNode } from '../features/design/client.ts';

type Fields = Partial<DesignNode> & Pick<DesignNode, 'kind' | 'x' | 'y' | 'width' | 'height'>;
const layer = (id: string, fields: Fields, parent?: DesignNode): DesignNode => {
  const [a, b, c, d, e, f] = parent?.matrix ?? [1, 0, 0, 1, 0, 0];
  return {
    id, pageId: 'p', parentId: parent?.id ?? null, name: id, visible: true, locked: false, opacity: 1, rotation: 0, flipX: false, flipY: false,
    cornerRadius: 0, clipsContent: false, strokeWidth: 1, endArrow: false, closed: false, horizontalSizing: 'fixed', verticalSizing: 'fixed',
    layoutAbsolute: false, alpha: 1, interactive: true,
    matrix: [a, b, c, d, a * fields.x + c * fields.y + e, b * fields.x + d * fields.y + f],
    ...fields,
  } as DesignNode;
};
const layout = (direction: 'horizontal' | 'vertical', gap: number, padding = 0): DesignNode['layout'] =>
  ({ direction, gap, padding: [padding, padding, padding, padding], primaryAlign: 'start', counterAlign: 'start' });

/** Layers of one screen: a hugging card with a filling part, a hugging chip, texts as wide as their words, and one slice. */
export function sizingDesign(): DesignNode[] {
  const screen = layer('Screen', { kind: 'frame', x: 0, y: 0, width: 375, height: 812, fill: '#ffffff' });
  const title = layer('Title', { kind: 'text', x: 20, y: 60, width: 90, height: 24, text: 'My orders', fontSize: 18, lineHeight: 24, textResize: 'autoWidth' }, screen);
  const card = layer('Card', { kind: 'frame', x: 20, y: 110, width: 335, height: 160, fill: '#f5f6fa', cornerRadii: [24, 24, 4, 0], layout: layout('vertical', 10, 20), verticalSizing: 'hug' }, screen);
  const head = layer('Head', { kind: 'text', x: 20, y: 20, width: 295, height: 20, text: 'Desk', fontSize: 14, lineHeight: 20, horizontalSizing: 'fill' }, card);
  const filler = layer('Filler', { kind: 'rectangle', x: 20, y: 50, width: 295, height: 90, fill: '#d9ddff', horizontalSizing: 'fill', verticalSizing: 'fill' }, card);
  const chip = layer('Chip', { kind: 'frame', x: 20, y: 290, width: 150, height: 40, fill: '#e8f5e9', cornerRadii: [8, 8, 8, 8], layout: layout('horizontal', 8, 10), horizontalSizing: 'hug', verticalSizing: 'hug' }, screen);
  const dot = layer('Dot', { kind: 'rectangle', x: 10, y: 10, width: 20, height: 20, fill: '#16a34a' }, chip);
  const word = layer('Word', { kind: 'rectangle', x: 38, y: 10, width: 102, height: 20, fill: '#0b0b0f', horizontalSizing: 'fill' }, chip);
  const left = layer('Left label', { kind: 'text', x: 20, y: 360, width: 60, height: 20, text: 'Sent by', fontSize: 14, lineHeight: 20, textResize: 'autoWidth' }, screen);
  const right = layer('Right value', { kind: 'text', x: 285, y: 360, width: 70, height: 20, text: '2 to 3 km', fontSize: 14, lineHeight: 20, textResize: 'autoWidth', textAlign: 'right' }, screen);
  const slice = layer('Export area', { kind: 'slice', x: 0, y: 0, width: 375, height: 400 }, screen);
  return [screen, title, card, head, filler, chip, dot, word, left, right, slice];
}

/** A free frame of 300 by 200 whose layers hold to its edges in every way a design can ask for. */
export function heldDesign(): DesignNode[] {
  const screen = layer('Held', { kind: 'frame', x: 0, y: 0, width: 300, height: 200, fill: '#ffffff' });
  const box = (id: string, x: number, y: number, width: number, height: number, horizontal: string, vertical: string) =>
    layer(id, { kind: 'rectangle', x, y, width, height, fill: '#3344ff', constraints: { horizontal, vertical } as DesignNode['constraints'] }, screen);
  return [screen,
    box('Corner', 10, 10, 250, 20, 'min', 'min'), box('Far', 20, 150, 60, 30, 'max', 'max'), box('Both', 30, 40, 40, 100, 'stretch', 'stretch'),
    box('Middle', 130, 60, 40, 20, 'center', 'min'), box('Share', 200, 60, 50, 20, 'scale', 'scale'), box('Off', 180, 100, 40, 20, 'center', 'center')];
}
