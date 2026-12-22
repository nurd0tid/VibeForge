import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode, SharedStyle } from '@/features/design/client';
import { autoLayout, layerPatch, normalizeCreatePosition, pageToParentPosition, sharedStyle, toLayout, toPatch, toStyle } from './design-agent.ts';
import { z } from 'zod';

const node = (patch: Partial<DesignNode>) => ({ id: 'n', name: 'Layer', kind: 'frame', ...patch }) as DesignNode;
const styles: Record<string, SharedStyle> = {
  brand: { name: 'Brand', value: { type: 'paint', fill: '#112233' } },
  title: { name: 'Title', value: { type: 'text', fontWeight: 700, fontSize: 24, lineHeight: 30 } },
};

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
  assert.equal(patch.safeParse({ fontWeight: 450 }).success, false);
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
