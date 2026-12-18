// Starting points for new designs. Each is a list of ordinary edits, so everything in it can be changed.
import type { AutoLayout, DesignNode, DesignOperation, DesignPatch } from '../features/design/client';

type Layer = { kind: 'frame' | 'rectangle' | 'ellipse' | 'text'; name: string; x: number; y: number; width: number; height: number; fill?: string; text?: string; patch?: DesignPatch; children?: Layer[] };
export type DesignTemplate = { id: string; name: string; detail: string; layers: Layer[] };

const text = (name: string, value: string, x: number, y: number, width: number, fontSize: number, fontWeight = 400, fill = '#14161f', patch: DesignPatch = {}): Layer => ({
  kind: 'text', name, text: value, x, y, width, height: Math.round(fontSize * 1.3), fill, patch: { fontSize, fontWeight, textResize: 'autoHeight', ...patch },
});
const stack = (direction: AutoLayout['direction'], gap: number, padding: AutoLayout['padding'], more: Partial<AutoLayout> = {}): AutoLayout => ({ direction, gap, padding, primaryAlign: 'start', counterAlign: 'start', ...more });
const button = (name: string, label: string, x: number, y: number, width: number): Layer => ({
  kind: 'frame', name, x, y, width, height: 48, fill: '#3056d3',
  patch: { cornerRadius: 12, layout: stack('horizontal', 8, [12, 16, 12, 16], { primaryAlign: 'center', counterAlign: 'center' }), horizontalSizing: 'fixed', verticalSizing: 'fixed' },
  children: [text('Label', label, 0, 0, 80, 16, 600, '#ffffff', { textResize: 'autoWidth' })],
});

export const designTemplates: DesignTemplate[] = [
  {
    id: 'phone', name: 'Phone screen', detail: '390 × 844 with a title, a card and a button', layers: [{
      kind: 'frame', name: 'Home', x: 0, y: 0, width: 390, height: 844, fill: '#f5f6fa', patch: { clipsContent: true }, children: [
        text('Title', 'Good morning', 24, 72, 342, 28, 700),
        { kind: 'frame', name: 'Card', x: 24, y: 128, width: 342, height: 120, fill: '#ffffff', patch: { cornerRadius: 16, layout: stack('vertical', 8, [20, 20, 20, 20]), verticalSizing: 'hug' }, children: [
          text('Card title', 'Today', 0, 0, 302, 18, 600), text('Card text', 'Describe what matters most on this screen.', 0, 0, 302, 15, 400, '#5b6072'),
        ] },
        button('Primary button', 'Continue', 24, 764, 342),
      ],
    }],
  },
  {
    id: 'web', name: 'Web page', detail: '1440 × 900 with a header and a hero', layers: [{
      kind: 'frame', name: 'Landing', x: 0, y: 0, width: 1440, height: 900, fill: '#ffffff', patch: { clipsContent: true }, children: [
        { kind: 'frame', name: 'Header', x: 0, y: 0, width: 1440, height: 72, fill: '#ffffff', patch: { stroke: '#e3e5ec', strokeWidth: 1, constraints: { horizontal: 'stretch', vertical: 'min' } }, children: [text('Brand', 'Brand', 80, 22, 200, 20, 700)] },
        text('Headline', 'Say what you make', 80, 260, 720, 56, 700), text('Subtitle', 'One sentence that tells visitors why it helps them.', 80, 348, 560, 20, 400, '#5b6072'),
        button('Primary button', 'Get started', 80, 412, 160),
      ],
    }],
  },
  {
    id: 'prototype', name: 'Two linked screens', detail: 'A list that opens a detail, ready to present', layers: [
      { kind: 'frame', name: 'List', x: 0, y: 0, width: 390, height: 844, fill: '#f5f6fa', patch: { clipsContent: true }, children: [text('Title', 'Items', 24, 72, 342, 28, 700), button('Open detail', 'Open detail', 24, 128, 342)] },
      { kind: 'frame', name: 'Detail', x: 470, y: 0, width: 390, height: 844, fill: '#f5f6fa', patch: { clipsContent: true }, children: [text('Title', 'Detail', 24, 72, 342, 28, 700), button('Back', 'Back', 24, 128, 342)] },
    ],
  },
];

/** The edits that build a template on a page. */
export function templateOperations(template: DesignTemplate, pageId: string, newId: () => string): DesignOperation[] {
  const operations: DesignOperation[] = [];
  const ids = new Map<string, string>();
  const add = (layer: Layer, parentId: string | null, path: string) => {
    const id = newId();
    ids.set(`${path}${layer.name}`, id);
    operations.push({ type: 'addNode', id, pageId, parentId, kind: layer.kind as DesignNode['kind'], name: layer.name, x: layer.x, y: layer.y, width: layer.width, height: layer.height, fill: layer.fill ?? null, ...(layer.text ? { text: layer.text } : {}) });
    for (const child of layer.children ?? []) add(child, id, `${path}${layer.name}/`);
    if (layer.patch) operations.push({ type: 'updateNode', id, patch: layer.patch });
  };
  for (const layer of template.layers) add(layer, null, '');
  const [list, detail] = [ids.get('List'), ids.get('Detail')];
  if (list && detail) {
    const transition = { duration: 300, easing: 'easeOut' } as const;
    operations.push(
      { type: 'updateNode', id: ids.get('List/Open detail')!, patch: { reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'navigate', destination: detail, transition: { kind: 'push', direction: 'left', ...transition } }] }] } },
      { type: 'updateNode', id: ids.get('Detail/Back')!, patch: { reactions: [{ trigger: { type: 'click' }, actions: [{ type: 'back' }] }] } },
      { type: 'setFlows', pageId, flows: [{ id: newId(), name: 'Main flow', startId: list }] },
    );
  }
  return operations;
}
