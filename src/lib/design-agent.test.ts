import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode, SharedStyle } from '@/features/design/client';
import { autoLayout, designFrameOutline, designNodeForAgent, designNodeForAgentInspection, layerPatch, listDesignFramePage, listDesignLayerPage, normalizeCreatePosition, pageToParentPosition, sharedStyle, toLayout, toPatch, toStyle } from './design-agent.ts';
import { z } from 'zod';

const node = (patch: Partial<DesignNode>) => ({ id: 'n', name: 'Layer', kind: 'frame', ...patch }) as DesignNode;
const styles: Record<string, SharedStyle> = {
  brand: { name: 'Brand', value: { type: 'paint', fill: '#112233' } },
  title: { name: 'Title', value: { type: 'text', fontWeight: 700, fontSize: 24, lineHeight: 30 } },
};

test('design agent: layer listing paginates the whole scene and filters a parent or image layers', () => {
  const nodes = [
    node({ id: 'a', parentId: null }),
    node({ id: 'b', parentId: 'a', assetId: 'asset-1' }),
    node({ id: 'c', parentId: 'a' }),
    node({ id: 'd', parentId: null, assetId: 'asset-2' }),
  ];
  assert.deepEqual(listDesignLayerPage(nodes, { offset: 0, limit: 2 }), { count: 4, offset: 0, layers: nodes.slice(0, 2), nextOffset: 2 });
  assert.deepEqual(listDesignLayerPage(nodes, { offset: 2, limit: 2 }), { count: 4, offset: 2, layers: nodes.slice(2), nextOffset: null });
  assert.deepEqual(listDesignLayerPage(nodes, { parentId: 'a', imagesOnly: true }), { count: 1, offset: 0, layers: [nodes[1]], nextOffset: null });
  assert.deepEqual(listDesignLayerPage(nodes, { parentId: '', imagesOnly: true }), { count: 2, offset: 0, layers: [nodes[1], nodes[3]], nextOffset: null });
});

test('design agent: frame inspection returns its full nested subtree in scene order', () => {
  const nodes = [
    node({ id: 'frame', name: 'Home', kind: 'frame', pageId: 'p' }),
    node({ id: 'section', name: 'Hero', kind: 'frame', pageId: 'p', parentId: 'frame' }),
    node({ id: 'heading', name: 'Title', kind: 'text', pageId: 'p', parentId: 'section' }),
    node({ id: 'outside', name: 'Other', kind: 'frame', pageId: 'p' }),
  ];
  assert.deepEqual(listDesignFramePage(nodes, 'frame', { limit: 2 }), { count: 3, offset: 0, layers: nodes.slice(0, 2), nextOffset: 2 });
  assert.deepEqual(listDesignFramePage(nodes, 'frame', { offset: 2, limit: 2 }), { count: 3, offset: 2, layers: [nodes[2]], nextOffset: null });
  assert.equal(listDesignFramePage(nodes, 'missing').count, 0);
});

test('design agent: compact code-generation nodes preserve exact visual properties and omit repeated defaults', () => {
  const source = node({
    id: 'headline', kind: 'text', x: 12.375, y: 28.625, width: 411.5, height: 54.25,
    fontFamily: 'Circular Std', fontWeight: 650, fontSize: 47.5, lineHeight: 56.25, letterSpacing: -1.2,
    opacity: 0.84, rotation: 2.5, strokeWeights: [1, 2, 3, 4], cornerSmoothing: 0.62,
    gradient: { kind: 'linear', angle: 28, stops: [{ color: '#111111', position: 0 }, { color: '#eeeeee', position: 1 }] },
    constraints: { horizontal: 'center', vertical: 'top' }, clipsContent: true,
  });
  const actual = designNodeForAgent(source);
  assert.equal(actual.id, source.id);
  assert.equal(actual.name, source.name);
  assert.equal(actual.kind, source.kind);
  assert.equal(actual.parentId, source.parentId);
  assert.equal(actual.pageId, undefined);
  assert.equal(actual.matrix, undefined);
  assert.equal(actual.x, 12.375);
  assert.equal(actual.y, 28.625);
  assert.equal(actual.width, 411.5);
  assert.equal(actual.height, 54.25);
  assert.equal(actual.fontFamily, 'Circular Std');
  assert.equal(actual.fontWeight, 650);
  assert.equal(actual.lineHeight, 56.25);
  assert.equal(actual.gradient?.angle, 28);
  assert.deepEqual(actual.strokeWeights, [1, 2, 3, 4]);
  assert.equal(actual.cornerSmoothing, 0.62);
  assert.equal(actual.clipsContent, true);
  assert.equal(actual.visible, undefined);
  assert.equal(actual.locked, undefined);
  assert.equal(actual.strokeWidth, undefined);
  assert.equal(actual.horizontalSizing, undefined);
  assert.equal(actual.rotation, 2.5);
});

test('design agent: compact layer data retains image, vector, layout, and non-default paint fields', () => {
  const source = node({
    id: 'asset', pageId: 'p', kind: 'vector', x: 8, y: 12,
    matrix: [1, 0, 0, 1, 8, 12], assetId: 'sha256-image-id', imageCrop: { zoom: 1.2, x: 0.1, y: 0.3 },
    path: [{ x: 0, y: 0 }, { x: 20, y: 12, handleOut: [18, 12] }], closed: true,
    fill: '#112233', extraFills: [{ fill: '#445566', hidden: true }], opacity: 0.8,
    cornerRadii: [1, 2, 3, 4], layout: { direction: 'horizontal', gap: 8, padding: [1, 2, 3, 4], primaryAlign: 'start', counterAlign: 'center' },
  });
  const actual = designNodeForAgent(source);
  assert.equal(actual.assetId, source.assetId);
  assert.deepEqual(actual.imageCrop, source.imageCrop);
  assert.deepEqual(actual.path, source.path);
  assert.equal(actual.closed, true);
  assert.equal(actual.fill, '#112233');
  assert.deepEqual(actual.extraFills, source.extraFills);
  assert.equal(actual.opacity, 0.8);
  assert.deepEqual(actual.cornerRadii, source.cornerRadii);
  assert.deepEqual(actual.layout, source.layout);
});

test('design agent: complete frame inspection encodes exact vector paths compactly without dropping rendered geometry', () => {
  const source = node({
    id: 'vector', kind: 'vector', width: 30, height: 20, closed: true,
    path: [{ x: 0.125, y: 0, handleOut: [4, 2] }, { x: 20, y: 12, handleIn: [17, 11] }, { x: 0, y: 20 }],
    contours: [[{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }]],
    branches: [{ from: 0, to: 1, points: [{ x: 10, y: 5 }], fromHandle: [1, 2], toHandle: [-2, 0] }],
    extensions: { importerOnly: { raw: 'kept in local source document' } },
  } as Partial<DesignNode>);
  const actual = designNodeForAgentInspection(source);
  assert.equal(actual.extensions, undefined);
  assert.equal(actual.path, undefined);
  assert.equal(actual.contours, undefined);
  assert.equal(actual.branches, undefined);
  assert.deepEqual(actual.vectorPaths, [
    'M0.125 0 C4 2 17 11 20 12 L0 20 L0.125 0 Z',
    'M2 2 L8 2 L8 8 L2 2 Z',
    'M0.125 0 C1.125 2 10 5 10 5 C10 5 18 12 20 12',
  ]);
  assert.equal(actual.width, 30);
  assert.equal(actual.height, 20);
});

test('design agent: frame outline gives each visible top-level section geometry, representative copy and image names', () => {
  const nodes = [
    node({ id: 'frame', name: 'Home', kind: 'frame', pageId: 'p' }),
    node({ id: 'hero', name: 'Hero', kind: 'frame', pageId: 'p', parentId: 'frame', x: 0, y: 80, width: 1440, height: 620, fill: '#e7f7fa' }),
    node({ id: 'title', name: 'Headline', kind: 'text', pageId: 'p', parentId: 'hero', text: 'Fresh recipes for everyone' }),
    node({ id: 'photo', name: 'Chicken photo', kind: 'rectangle', pageId: 'p', parentId: 'hero', assetId: 'image-1', width: 640, height: 620 }),
    node({ id: 'hidden', name: 'Hidden image', kind: 'rectangle', pageId: 'p', parentId: 'hero', assetId: 'image-2', visible: false }),
    node({ id: 'footer', name: 'Footer', kind: 'frame', pageId: 'p', parentId: 'frame', x: 0, y: 620, width: 1440, height: 200 }),
    node({ id: 'outside', name: 'Other page', kind: 'frame', pageId: 'other' }),
  ];
  assert.deepEqual(designFrameOutline(nodes, 'frame'), [
    { id: 'hero', name: 'Hero', kind: 'frame', x: 0, y: 80, width: 1440, height: 620, fill: '#e7f7fa', textCount: 1, text: ['Fresh recipes for everyone'], imageCount: 1, images: [{ id: 'photo', name: 'Chicken photo', width: 640, height: 620 }] },
    { id: 'footer', name: 'Footer', kind: 'frame', x: 0, y: 620, width: 1440, height: 200, textCount: 0, text: [], imageCount: 0, images: [] },
  ]);
});

test('design agent: frame outline returns all section copy and image references', () => {
  const longCopy = 'A'.repeat(240);
  const nodes = [
    node({ id: 'frame', name: 'Home', kind: 'frame', pageId: 'p' }),
    node({ id: 'hero', name: 'Hero', kind: 'frame', pageId: 'p', parentId: 'frame' }),
    ...Array.from({ length: 8 }, (_, index) => node({ id: `copy-${index}`, name: `Copy ${index}`, kind: 'text', pageId: 'p', parentId: 'hero', text: longCopy })),
    ...Array.from({ length: 5 }, (_, index) => node({ id: `image-${index}`, name: `Image ${index}`, kind: 'rectangle', pageId: 'p', parentId: 'hero', assetId: `asset-${index}` })),
  ];
  const [hero] = designFrameOutline(nodes, 'frame');
  assert.equal(hero.text.length, 8);
  assert.ok(hero.text.every((text) => text.length === longCopy.length));
  assert.equal(hero.images.length, 5);
});

test('design agent: auto layout accepts baseline, wrapping and grid columns, and explains what conflicts', () => {
  assert.deepEqual(toLayout(autoLayout.parse({ direction: 'horizontal', columns: 3, counterGap: 12, padding: [1, 2, 3, 4] })),
    { direction: 'horizontal', gap: 8, padding: [1, 2, 3, 4], primaryAlign: 'start', counterAlign: 'start', columns: 3, counterGap: 12 });
  assert.equal(toLayout(autoLayout.parse({ direction: 'horizontal', counterAlign: 'baseline' })).counterAlign, 'baseline');
  const paths = (value: unknown) => autoLayout.safeParse(value).error?.issues.map((issue) => issue.path.join('.'));
  assert.deepEqual(paths({ direction: 'vertical', columns: 2, counterAlign: 'baseline' }), ['columns', 'counterAlign']);
  assert.deepEqual(paths({ direction: 'horizontal', columns: 2, wrap: true }), ['columns']);
  assert.deepEqual(paths({ direction: 'horizontal', counterGap: 2 }), ['counterGap']);
  assert.deepEqual(paths({ direction: 'horizontal', columns: 0 }), ['columns']);
});

test('design agent: layer updates are checked against the layer before they are sent', () => {
  assert.deepEqual(toPatch(node({ kind: 'text' }), { textResize: 'fixed' }), { textResize: null });
  assert.deepEqual(toPatch(node({ kind: 'text' }), { textResize: 'autoHeight', width: 120 }), { textResize: 'autoHeight', width: 120 });
  assert.throws(() => toPatch(node({}), { textResize: 'autoWidth' }), /not a text layer/);
  assert.throws(() => toPatch(node({ kind: 'rectangle' }), { devStatus: 'ready' }), /handoff status/);
  assert.throws(() => toPatch(node({}), { imageCrop: { zoom: 2, x: 0, y: 1 } }), /no image/);
  assert.deepEqual(toPatch(node({ assetId: 'a' }), { imageCrop: { zoom: 2, x: 0, y: 1 } }), { imageCrop: { zoom: 2, x: 0, y: 1 } });
  assert.throws(() => toPatch(node({ kind: 'text' }), { extraFills: [{ fill: '#000000' }] }), /more than one fill/);
  assert.throws(() => toPatch(node({}), { fillStyle: 'title' }, styles), /no paint style/);
  assert.deepEqual(toPatch(node({}), { fillStyle: 'brand', annotations: ['Tap target 44 px'], devStatus: 'ready' }, styles),
    { fillStyle: 'brand', annotations: ['Tap target 44 px'], devStatus: 'ready' });
  const patch = z.object(layerPatch);
  assert.equal(patch.safeParse({ extraFills: [{ fill: '#000000', gradient: { stops: [{ color: '#000000', position: 0 }, { color: '#ffffff', position: 1 }] } }] }).success, false);
  assert.equal(patch.safeParse({ annotations: ['  '] }).success, false);
  assert.equal(patch.safeParse({ fontWeight: 450 }).success, true);
});

test('design agent: a shared style is created, changed in part, and refused when its kind does not match', () => {
  assert.deepEqual(toStyle(sharedStyle.parse({ name: 'Accent', paint: { fill: '#abcdef' } }), styles), { name: 'Accent', value: { type: 'paint', fill: '#abcdef' } });
  assert.deepEqual(toStyle({ id: 'title', text: { fontSize: 28 } }, styles), { name: 'Title', value: { type: 'text', fontWeight: 700, fontSize: 28, lineHeight: 30 } });
  assert.deepEqual(toStyle({ id: 'brand', name: 'Primary' }, styles), { name: 'Primary', value: { type: 'paint', fill: '#112233' } });
  assert.throws(() => toStyle({ id: 'brand', text: { fontSize: 2 } }, styles), /paint style/);
  assert.throws(() => toStyle({ name: 'Empty' }, styles), /properties/);
  assert.throws(() => toStyle({ name: 'Both', paint: {} }, styles), /one fill color or one gradient/);
  assert.throws(() => toStyle({ id: 'gone', name: 'x' }, styles), /No style/);
});

test('design agent: page-space updates are converted to parent-local coordinates', () => {
  const frame = { id: 'frame', parentId: null, x: 1600, y: 800, width: 600, height: 400, matrix: [1, 0, 0, 1, 1600, 800] as [number, number, number, number, number, number] };
  const child = { id: 'child', parentId: 'frame', x: 40, y: 40, width: 100, height: 50, matrix: [1, 0, 0, 1, 1640, 840] as [number, number, number, number, number, number] };
  assert.deepEqual(pageToParentPosition([frame, child], child, 1800, 900), { x: 200, y: 100 });
  assert.deepEqual(normalizeCreatePosition([frame, child], 'frame', 1640, 920, 160, 80), { x: 40, y: 120, recoveredAbsolute: true });
  assert.deepEqual(normalizeCreatePosition([frame, child], 'frame', 24, 24, 160, 80), { x: 24, y: 24, recoveredAbsolute: false });
});
