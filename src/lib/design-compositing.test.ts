import assert from 'node:assert/strict';
import test from 'node:test';
import type { DesignNode } from '../features/design/client';
import { compositing } from './design-compositing.ts';

const layer = (id: string, fields: Partial<DesignNode> = {}) => ({
  id, pageId: 'p', kind: 'rectangle', name: id, x: 0, y: 0, width: 10, height: 10, visible: true, locked: false, opacity: 1, rotation: 0,
  strokeWidth: 0, cornerRadius: 0, fill: '#ff0000', matrix: [1, 0, 0, 1, 0, 0], alpha: 1, interactive: true, ...fields,
}) as unknown as DesignNode;
const ids = (chain: { node: DesignNode }[]) => chain.map((entry) => entry.node.id);

test('a faded container is one picture: its opacity applies once and its children keep their own', () => {
  const nodes = [
    layer('outer', { kind: 'frame', opacity: 0.5, alpha: 0.5 }),
    layer('plain', { kind: 'group', parentId: 'outer', alpha: 0.5 }),
    layer('inner', { kind: 'group', parentId: 'plain', opacity: 0.4, alpha: 0.2 }),
    layer('a', { parentId: 'inner', alpha: 0.2 }),
    layer('b', { parentId: 'inner', opacity: 0.5, alpha: 0.1 }),
    layer('c', { opacity: 0.5, alpha: 0.5 }),
  ];
  const plan = compositing(nodes);
  const of = (id: string) => nodes.find((node) => node.id === id)!;
  assert.deepEqual(ids(plan.within(of('outer'))), ['outer']);
  assert.deepEqual(ids(plan.within(of('plain'))), ['outer']);
  assert.deepEqual(ids(plan.within(of('b'))), ['outer', 'inner']);
  assert.ok(Math.abs(plan.within(of('b'))[1].opacity - 0.4) < 1e-9);
  assert.ok(Math.abs(plan.opacity(of('b')) - 0.5) < 1e-9);
  assert.deepEqual(ids(plan.within(of('c'))), [], 'a layer that paints once needs no picture');
  // An exported layer leaves its containers' opacity behind.
  assert.deepEqual(ids(compositing(nodes, { rootId: 'inner' }).within(of('a'))), ['inner']);
});

test('blend, blur, soft masks and layers that paint over themselves also make one picture', () => {
  const nodes = [
    layer('empty', { kind: 'frame', opacity: 0.5, alpha: 0.5 }),
    layer('outlined', { opacity: 0.5, alpha: 0.5, stroke: '#000000', strokeWidth: 4 }),
    layer('mask', { isMask: true, maskType: 'alpha' }),
    layer('masked', { kind: 'group', maskIds: ['mask'] }),
    layer('child', { parentId: 'masked', maskIds: ['mask'] }),
    layer('multiplied', { kind: 'frame', blendMode: 'multiply' }),
    layer('on', { parentId: 'multiplied' }),
    layer('blurred', { kind: 'frame', blur: 4 }),
    layer('under', { parentId: 'blurred' }),
    layer('shape', { kind: 'boolean', opacity: 0.5, alpha: 0.5 }),
    layer('operand', { parentId: 'shape', operand: true, alpha: 0.5 }),
  ];
  const chain = (id: string, single = false) => ids(compositing(nodes, { single }).within(nodes.find((node) => node.id === id)!));
  assert.deepEqual(chain('empty', true), []);
  assert.deepEqual(chain('outlined'), []);
  assert.deepEqual(chain('outlined', true), ['outlined']);
  assert.deepEqual(chain('child'), ['masked']);
  assert.deepEqual(chain('on'), ['multiplied']);
  assert.deepEqual(chain('under'), ['blurred']);
  assert.deepEqual(chain('shape', true), []);
});

test('a running transition changes alpha only, and each layer keeps its share', () => {
  const half = [layer('frame', { kind: 'frame', alpha: 0.5 }), layer('child', { parentId: 'frame', alpha: 0.5 })];
  const plan = compositing(half);
  assert.deepEqual(ids(plan.within(half[1])), ['frame']);
  assert.equal(plan.opacity(half[1]), 1);
});
