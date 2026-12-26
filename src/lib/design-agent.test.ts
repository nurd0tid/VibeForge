import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode, SharedStyle } from '@/features/design/client';
import { autoLayout, designFrameOutline, layerPatch, listDesignFramePage, listDesignLayerPage, normalizeCreatePosition, pageToParentPosition, sharedStyle, toLayout, toPatch, toStyle } from './design-agent.ts';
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
