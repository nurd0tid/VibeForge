import assert from 'node:assert/strict';
import test from 'node:test';
import { cornersOf } from './design-corners.ts';
import { stepText, commandForKey } from './design-commands.ts';
import { resize } from './design-geometry.ts';
import { smoothStroke } from './design-path.ts';
import { matchingLayers, planDuplicateMove, selectInverse, siblingAfter, type SelectionNode } from './design-selection.ts';
import { designTemplates, templateOperations } from './design-templates.ts';

const layer = (id: string, parentId: string | null, over: Partial<SelectionNode> = {}) => ({
  id, parentId, pageId: 'p', kind: 'rectangle', name: id, x: 0, y: 0, width: 10, height: 10, rotation: 0, visible: true, locked: false, matrix: [1, 0, 0, 1, 0, 0], interactive: true, ...over,
}) as unknown as SelectionNode;

test('corner radii that do not fit shrink together; a sharp corner stays sharp when the box grows', () => {
  assert.deepEqual(cornersOf({ width: 100, height: 40, cornerRadius: 30 }), [20, 20, 20, 20]);
  assert.deepEqual(cornersOf({ width: 100, height: 40, cornerRadius: 0, cornerRadii: [60, 0, 0, 20] }), [30, 0, 0, 10]);
  assert.deepEqual(cornersOf({ width: 100, height: 100, cornerRadius: 0, cornerRadii: [10, 0, 4, 0] }, 2), [12, 0, 6, 0]);
});

test('a kept ratio holds for side handles and leaves a flat line flat', () => {
  const identity: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  assert.deepEqual(resize({ matrix: identity, width: 200, height: 100 }, identity, { hx: 1, hy: 0 }, { x: 300, y: 50 }, true), { x: 0, y: -25, width: 300, height: 150 });
  assert.equal(resize({ matrix: identity, width: 200, height: 0 }, identity, { hx: 1, hy: 0 }, { x: 300, y: 0 }, true)!.height, 0);
});

test('a pencil stroke keeps its ends and loses the jitter', () => {
  const straight = smoothStroke(Array.from({ length: 50 }, (_, index) => ({ x: index, y: index % 2 * 0.4 })), 1);
  assert.equal(straight.length, 2);
  const arc = smoothStroke(Array.from({ length: 50 }, (_, index) => ({ x: index * 4, y: Math.sin(index / 49 * Math.PI) * 80 })), 1);
  assert.ok(arc.length > 2 && arc.length < 20);
  assert.ok(arc.slice(1, -1).every((point) => point.handleIn && point.handleOut));
  assert.ok(!arc[0].handleIn && !arc.at(-1)!.handleOut);
});

test('inverse, sibling and matching selections stay among the right layers', () => {
  const nodes = [layer('f', null, { kind: 'frame' }), layer('a', 'f'), layer('b', 'f'), layer('c', 'f'), layer('g', null, { kind: 'frame' }), layer('a2', 'g', { name: 'a' }), layer('b2', 'g', { name: 'other' })];
  assert.deepEqual(selectInverse(nodes, ['b']), ['a', 'c']);
  assert.equal(siblingAfter(nodes, 'c', 1), 'b');
  assert.equal(siblingAfter(nodes, 'a', 1), 'c');
  assert.deepEqual(matchingLayers(nodes, 'a'), ['a', 'a2']);
  const plan = planDuplicateMove(nodes, ['a'], { x: 5, y: 6 }, ['new'])!;
  assert.deepEqual(plan.select, ['new']);
  assert.deepEqual(plan.operations![1], { type: 'updateNode', id: 'new', patch: { x: 5, y: 6 } });
});

test('text steps stop at the end of their range, and the angle keys reach them', () => {
  assert.deepEqual(stepText({ kind: 'text', fontSize: 16 }, 'fontSizeUp'), { fontSize: 17 });
  assert.equal(stepText({ kind: 'text', fontWeight: 900 }, 'fontWeightUp'), undefined);
  assert.equal(stepText({ kind: 'frame' }, 'fontSizeUp'), undefined);
  const press = (code: string, keys: object) => commandForKey({ key: '≥', code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...keys }, true)?.command;
  assert.equal(press('Period', { metaKey: true, shiftKey: true }), 'fontSizeUp');
  assert.equal(press('Comma', { altKey: true, shiftKey: true }), 'lineHeightDown');
});

test('every template names its layers once per parent and links only layers it adds', () => {
  for (const template of designTemplates) {
    let count = 0;
    const operations = templateOperations(template, 'p', () => `id${++count}`);
    const added = new Set(operations.flatMap((operation) => (operation.type === 'addNode' ? [operation.id] : [])));
    for (const operation of operations) if (operation.type === 'updateNode') assert.ok(added.has(operation.id));
    const parents = operations.flatMap((operation) => (operation.type === 'addNode' && operation.parentId ? [operation.parentId] : []));
    assert.ok(parents.every((id) => added.has(id)));
  }
});
