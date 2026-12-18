import assert from 'node:assert/strict';
import test from 'node:test';
import { commandForKey } from './design-commands.ts';
import {
  clickTarget, drawParent, enterGroup, planBoolean, planFlatten, planMask, planOutlineStroke, planVariants, planFrameSelection, planLayerDrop, planGroup, planUngroup, marqueeSelection, planAlign, planMove, planSelection, rangeInRows, selectAll, selectionRoots, toggleInSelection, type SelectionNode,
} from './design-selection.ts';

const at = (x: number, y: number): SelectionNode['matrix'] => [1, 0, 0, 1, x, y];
const base = { kind: 'rectangle', visible: true, locked: false, flipX: false, flipY: false, rotation: 0, interactive: true };
const layer = (id: string, x: number, y: number, width: number, height: number, parentId?: string, parent = { x: 0, y: 0 }): SelectionNode =>
  ({ ...base, id, pageId: 'p', parentId, name: id, x: parent.x + x, y: parent.y + y, width, height, matrix: at(parent.x + x, parent.y + y) });

const frame = { ...layer('frame', 100, 100, 400, 300), kind: 'frame' };
const nodes: SelectionNode[] = [
  frame,
  layer('a', 10, 10, 50, 20, 'frame', frame),
  layer('b', 100, 50, 30, 40, 'frame', frame),
  layer('c', 300, 200, 20, 20, 'frame', frame),
  layer('top', 600, 0, 40, 40),
];

test('selection helpers toggle, range, select all and drop descendants of selected parents', () => {
  assert.deepEqual(toggleInSelection(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleInSelection(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(rangeInRows(['top', 'frame', 'c', 'b', 'a'], 'c', 'a'), ['c', 'b', 'a']);
  assert.deepEqual(rangeInRows(['top', 'frame', 'c', 'b', 'a'], 'a', 'c'), ['a', 'b', 'c']);
  assert.deepEqual(rangeInRows(['a'], undefined, 'a'), ['a']);
  assert.deepEqual(selectAll(nodes, ['b']), ['a', 'b', 'c']);
  assert.deepEqual(selectAll(nodes, []), ['frame', 'top']);
  assert.deepEqual(selectionRoots(nodes, ['a', 'frame']).map((node) => node.id), ['frame']);
});

test('marquee selects top-level selectable layers it touches', () => {
  assert.deepEqual(marqueeSelection(nodes, { x: 450, y: -10 }, { x: 610, y: 120 }), ['frame', 'top']);
  assert.deepEqual(marqueeSelection(nodes, { x: 520, y: -10 }, { x: 590, y: 50 }), []);
  const locked = nodes.map((node) => node.id === 'top' ? { ...node, interactive: false } : node);
  assert.deepEqual(marqueeSelection(locked, { x: 450, y: -10 }, { x: 610, y: 120 }), ['frame']);
});

test('align to selection bounds, align one layer inside its frame, distribute gaps', () => {
  const left = planAlign('alignLeft', nodes, ['a', 'b', 'c']);
  assert.deepEqual(left?.operations, [
    { type: 'updateNode', id: 'b', patch: { x: 10, y: 50 } },
    { type: 'updateNode', id: 'c', patch: { x: 10, y: 200 } },
  ]);
  const bottom = planAlign('alignBottom', nodes, ['a', 'b']);
  assert.deepEqual(bottom?.operations, [{ type: 'updateNode', id: 'a', patch: { x: 10, y: 70 } }]);
  const centered = planAlign('alignHorizontalCenter', nodes, ['c']);
  assert.deepEqual(centered?.operations, [{ type: 'updateNode', id: 'c', patch: { x: 190, y: 200 } }]);
  assert.equal(planAlign('alignLeft', nodes, ['top']), undefined, 'a top-level layer has no frame to align to');
  // a spans 10..60, b 100..130, c 300..320 → total 310, sizes 100, gaps 105.
  const spread = planAlign('distributeHorizontal', nodes, ['c', 'a', 'b']);
  assert.deepEqual(spread?.operations, [{ type: 'updateNode', id: 'b', patch: { x: 165, y: 50 } }]);
  assert.equal(planAlign('distributeVertical', nodes, ['a', 'b']), undefined);
});

test('multi-layer commands plan one transaction', () => {
  assert.deepEqual(planSelection('delete', nodes, ['a', 'top'])?.operations, [{ type: 'removeNode', id: 'a' }, { type: 'removeNode', id: 'top' }]);
  const withLocked = nodes.map((node) => node.id === 'b' ? { ...node, locked: true } : node);
  assert.deepEqual(planSelection('delete', withLocked, ['a', 'b'])?.operations, [{ type: 'removeNode', id: 'a' }]);
  assert.deepEqual(planSelection('nudgeRight', withLocked, ['a', 'b'], { amount: 10 })?.operations, [{ type: 'updateNode', id: 'a', patch: { x: 20 } }]);
  assert.deepEqual(planSelection('toggleVisible', nodes, ['a', 'b'])?.operations?.map((op) => op.patch), [{ visible: false }, { visible: false }]);
  const dup = planSelection('duplicate', nodes, ['a', 'c'], { newIds: ['a2', 'c2'] });
  assert.deepEqual(dup?.select, ['a2', 'c2']);
  assert.equal(dup?.operations?.length, 2);
  assert.deepEqual(planSelection('selectParent', nodes, ['a', 'b'])?.select, ['frame']);
  assert.deepEqual(planSelection('deselect', nodes, ['a', 'b'])?.select, []);
});

test('stacking moves a multi-selection as a block', () => {
  const front = planSelection('bringToFront', nodes, ['a', 'b']);
  assert.deepEqual(front?.operations, [
    { type: 'moveNode', id: 'c', pageId: 'p', parentId: 'frame', index: 0 },
  ]);
  const back = planSelection('sendToBack', nodes, ['c', 'b']);
  assert.deepEqual(back?.operations?.map((op) => [op.id, op.index]), [['b', 0], ['c', 1]]);
  const forward = planSelection('bringForward', nodes, ['a', 'b']);
  assert.deepEqual(forward?.operations?.map((op) => [op.id, op.index]), [['c', 0]]);
  assert.equal(planSelection('bringForward', nodes, ['b', 'c']), undefined, 'already at the front');
});

test('group flip mirrors positions about the selection bounds', () => {
  // a 110..160, b 200..230 in world space → bounds 110..230.
  const flipped = planSelection('flipHorizontal', nodes, ['a', 'b']);
  assert.deepEqual(flipped?.operations, [
    { type: 'updateNode', id: 'a', patch: { x: 80, y: 10, flipX: true } },
    { type: 'updateNode', id: 'b', patch: { x: 10, y: 50, flipX: true } },
  ]);
});

test('drag-moving the selection moves only unlocked roots', () => {
  const moved = planMove(nodes, ['frame', 'a', 'top'], { x: 5, y: -5 });
  assert.deepEqual(moved?.operations, [
    { type: 'updateNode', id: 'frame', patch: { x: 105, y: 95 } },
    { type: 'updateNode', id: 'top', patch: { x: 605, y: -5 } },
  ]);
  assert.equal(planMove(nodes, ['a'], { x: 0, y: 0 }), undefined);
});

test('select all and alignment shortcuts', () => {
  const key = (k: string, extra: Record<string, unknown>) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });
  assert.deepEqual(commandForKey(key('a', { metaKey: true }), true), { command: 'selectAll' });
  assert.deepEqual(commandForKey(key('a', { ctrlKey: true }), false), { command: 'selectAll' });
  assert.deepEqual(commandForKey(key('å', { altKey: true, code: 'KeyA' }), true), { command: 'alignLeft' });
  assert.deepEqual(commandForKey(key('Ó', { altKey: true, shiftKey: true, code: 'KeyH' }), true), { command: 'distributeHorizontal' });
  assert.deepEqual(commandForKey(key('w', { altKey: true, code: 'KeyW' }), false), { command: 'alignTop' });
  assert.equal(commandForKey(key('q', { altKey: true, code: 'KeyQ' }), true), undefined);
});

test('group plans require one parent; ungroup releases children; clicks select through groups', () => {
  assert.deepEqual(planGroup(nodes, ['b', 'a'], 'g'), {
    operations: [{ type: 'groupNodes', id: 'g', ids: ['a', 'b'], name: 'Group' }], select: ['g'],
  });
  assert.deepEqual(planGroup(nodes, ['a', 'top'], 'g'), { error: 'Only layers inside the same frame or group can be grouped together.' });
  assert.equal(planGroup(nodes, [], 'g'), undefined);
  const group = { ...layer('g', 10, 10, 120, 80, 'frame', frame), kind: 'group' };
  const inner = { ...layer('inner', 0, 0, 50, 20, 'g', group) };
  const nested = { ...layer('nested', 0, 40, 30, 40, 'g', group), kind: 'group' };
  const deep = layer('deep', 0, 0, 30, 40, 'nested', nested);
  const grouped = [frame, group, inner, nested, deep];
  assert.deepEqual(planUngroup(grouped, ['g']), { operations: [{ type: 'ungroupNode', id: 'g' }], select: ['inner', 'nested'] });
  assert.equal(planUngroup(grouped, ['inner']), undefined);
  assert.equal(clickTarget(grouped, deep, false)?.id, 'g', 'the outermost group is selected');
  assert.equal(clickTarget(grouped, deep, true)?.id, 'deep', 'Cmd/Ctrl-click selects the deepest layer');
  assert.equal(clickTarget(grouped, frame, false)?.id, 'frame');
  assert.equal(enterGroup(grouped, 'g', deep)?.id, 'nested', 'double-click enters one level');
  assert.equal(enterGroup(grouped, 'nested', deep)?.id, 'deep');
  assert.equal(enterGroup(grouped, 'frame', deep), undefined, 'frames are not entered by double-click');
  assert.equal(planSelection('flipHorizontal', grouped, ['g', 'inner']), undefined);
});

test('a shape drawn inside a frame is placed in it, in frame coordinates', () => {
  assert.deepEqual(drawParent(nodes, { x: 150, y: 120 }), { parentId: 'frame', origin: { x: 50, y: 20 } });
  assert.deepEqual(drawParent(nodes, { x: 610, y: 10 }), { parentId: null, origin: { x: 610, y: 10 } });
  const nested = { ...layer('inner', 20, 20, 50, 50, 'frame', frame), kind: 'frame' };
  assert.equal(drawParent([...nodes, nested], { x: 130, y: 130 }).parentId, 'inner', 'the deepest frame wins');
  assert.equal(drawParent([...nodes, { ...nested, interactive: false }], { x: 130, y: 130 }).parentId, 'frame', 'locked or hidden frames are skipped');
  const section = { ...layer('zone', -500, -500, 2000, 2000), kind: 'section' };
  const withSection = [section, ...nodes];
  assert.equal(drawParent(withSection, { x: 610, y: 10 }).parentId, 'zone', 'shapes go into a section');
  assert.equal(drawParent(withSection, { x: 150, y: 120 }).parentId, 'frame', 'a frame inside the section wins');
  assert.equal(drawParent(withSection, { x: 150, y: 120 }, true).parentId, 'zone', 'a new section skips frames');
  assert.equal(drawParent(nodes, { x: 150, y: 120 }, true).parentId, null, 'a section never goes into a frame');
});

test('frame selection fits a new frame around siblings and keeps their canvas positions', () => {
  // a: frame-relative (10,10) 50x20 → absolute 110..160 x 110..130; b: (100,50) 30x40 → 200..230 x 150..190.
  const plan = planFrameSelection(nodes, ['b', 'a'], 'f');
  assert.ok(plan && !('error' in plan));
  assert.deepEqual(plan.operations?.[0], {
    type: 'addNode', id: 'f', pageId: 'p', parentId: 'frame', kind: 'frame', name: 'Frame', fill: null,
    x: 10, y: 10, width: 120, height: 80, index: 2,
  });
  assert.deepEqual(plan.operations?.slice(1), [
    { type: 'moveNode', id: 'a', pageId: 'p', parentId: 'f', index: 0 },
    { type: 'updateNode', id: 'a', patch: { x: 0, y: 0 } },
    { type: 'moveNode', id: 'b', pageId: 'p', parentId: 'f', index: 1 },
    { type: 'updateNode', id: 'b', patch: { x: 90, y: 40 } },
  ]);
  assert.deepEqual(plan.select, ['f']);
  assert.ok('error' in (planFrameSelection(nodes, ['a', 'top'], 'f') ?? {}));
  assert.deepEqual(commandForKey({ key: '©', code: 'KeyG', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true }, true), { command: 'frameSelection' });
});

test('layer list drops reorder, reparent with kept canvas positions, and refuse cycles', () => {
  // Frame children paint a, b, c (c on top); the list shows c, b, a.
  assert.deepEqual(planLayerDrop(nodes, ['a'], 'c', 'above')?.operations, [
    { type: 'moveNode', id: 'b', pageId: 'p', parentId: 'frame', index: 0 },
    { type: 'moveNode', id: 'c', pageId: 'p', parentId: 'frame', index: 1 },
  ]);
  assert.deepEqual(planLayerDrop(nodes, ['c'], 'a', 'below')?.operations, [
    { type: 'moveNode', id: 'c', pageId: 'p', parentId: 'frame', index: 0 },
  ]);
  assert.equal(planLayerDrop(nodes, ['b'], 'a', 'above'), undefined, 'already there');
  // Out of the frame to the page, above the top-level 'top' layer, keeping canvas position.
  assert.deepEqual(planLayerDrop(nodes, ['a'], 'top', 'above')?.operations, [
    { type: 'moveNode', id: 'a', pageId: 'p', parentId: null, index: 2 },
    { type: 'updateNode', id: 'a', patch: { x: 110, y: 110 } },
  ]);
  // Into the frame: top of its children, coordinates relative to the frame.
  assert.deepEqual(planLayerDrop(nodes, ['top'], 'frame', 'inside')?.operations, [
    { type: 'moveNode', id: 'top', pageId: 'p', parentId: 'frame', index: 3 },
    { type: 'updateNode', id: 'top', patch: { x: 500, y: -100 } },
  ]);
  assert.equal(planLayerDrop(nodes, ['frame'], 'a', 'above'), undefined, 'a frame cannot go inside itself');
  assert.equal(planLayerDrop(nodes, ['top'], 'a', 'inside'), undefined, 'only containers accept inside drops');
  // Two layers keep their relative order.
  const two = planLayerDrop(nodes, ['c', 'a'], 'top', 'below');
  assert.deepEqual(two?.operations?.filter((op) => op.type === 'moveNode').map((op) => [op.id, op.index]), [['a', 1], ['c', 2]], 'below the top-level layer is still above the frame');
  assert.deepEqual(two?.select, ['a', 'c']);
});

test('auto layout is inferred from how children are arranged', async () => {
  const { inferAutoLayout, planAutoLayout } = await import('./design-selection.ts');
  const row = inferAutoLayout({ width: 200, height: 40 }, [
    { x: 10, y: 5, width: 40, height: 30 }, { x: 60, y: 10, width: 40, height: 20 }, { x: 110, y: 5, width: 40, height: 30 },
  ]);
  assert.deepEqual(row, { direction: 'horizontal', gap: 10, padding: [5, 50, 5, 10], primaryAlign: 'start', counterAlign: 'center' });
  const column = inferAutoLayout({ width: 100, height: 100 }, [{ x: 0, y: 0, width: 100, height: 20 }, { x: 0, y: 32, width: 60, height: 20 }]);
  assert.equal(column.direction, 'vertical');
  assert.equal(column.gap, 12);
  assert.equal(column.counterAlign, 'start');
  const frame = { id: 'f', pageId: 'p', parentId: null, kind: 'frame', name: 'F', x: 100, y: 100, width: 200, height: 40, rotation: 0, visible: true, locked: false, flipX: false, flipY: false, matrix: [1, 0, 0, 1, 100, 100] as [number, number, number, number, number, number] };
  const child = { ...frame, id: 'c', parentId: 'f', kind: 'rectangle', x: 110, y: 105, width: 40, height: 30, matrix: [1, 0, 0, 1, 110, 105] as [number, number, number, number, number, number] };
  const plan = planAutoLayout([frame, child], ['f'], 'n');
  assert.ok(plan && !('error' in plan));
  assert.deepEqual(plan.operations?.[0], { type: 'updateNode', id: 'f', patch: { layout: { direction: 'vertical', gap: 10, padding: [5, 150, 5, 10], primaryAlign: 'start', counterAlign: 'start' } } });
  // A loose layer is framed first, and the new frame hugs it.
  const wrapped = planAutoLayout([frame, child], ['c'], 'n');
  assert.ok(wrapped && !('error' in wrapped));
  assert.deepEqual(wrapped.operations?.at(-1), { type: 'updateNode', id: 'n', patch: { layout: { direction: 'vertical', gap: 10, padding: [0, 0, 0, 0], primaryAlign: 'start', counterAlign: 'start' }, horizontalSizing: 'hug', verticalSizing: 'hug' } });
  // Layers inside an instance are not re-parented.
  assert.equal(planLayerDrop([frame, { ...child, mainId: 'x' }], ['c'], 'f', 'inside'), undefined);
});

test('boolean, flatten, outline stroke, mask and variant plans', () => {
  const union = planBoolean(nodes, ['b', 'a'], 'union', 'u');
  assert.deepEqual(union, { operations: [{ type: 'groupNodes', id: 'u', ids: ['a', 'b'], name: 'Union', operation: 'union' }], select: ['u'] });
  assert.ok('error' in planBoolean(nodes, ['a'], 'union', 'u')!);
  assert.ok('error' in planBoolean(nodes, ['a', 'top'], 'union', 'u')!);
  const boolean = [...nodes, { ...layer('bool', 0, 0, 10, 10), kind: 'boolean' }];
  assert.deepEqual(planBoolean(boolean, ['bool'], 'exclude', 'x')?.operations, [{ type: 'updateNode', id: 'bool', patch: { booleanOperation: 'exclude' } }]);
  assert.deepEqual(planFlatten(nodes, ['a'], 'f')?.operations, [{ type: 'flatten', id: 'a' }]);
  assert.deepEqual((planFlatten(nodes, ['a', 'b'], 'f') as { operations: { type: string }[] }).operations.map((operation) => operation.type), ['groupNodes', 'flatten']);
  assert.ok('error' in planOutlineStroke(nodes, ['a'], ['o'])!);
  const stroked = nodes.map((node) => node.id === 'a' ? { ...node, stroke: '#000000', strokeWidth: 2 } : node);
  assert.deepEqual(planOutlineStroke(stroked, ['a', 'b'], ['o1', 'o2'])?.operations, [{ type: 'outlineStroke', id: 'a', newId: 'o1' }]);
  assert.deepEqual(planMask(nodes, ['a'], 'm')?.operations, [{ type: 'updateNode', id: 'a', patch: { isMask: true } }]);
  const masked = planMask(nodes, ['b', 'a'], 'm') as { operations: Record<string, unknown>[] };
  assert.deepEqual(masked.operations.at(-1), { type: 'updateNode', id: 'a', patch: { isMask: true } }, 'the bottom layer masks the others');
  const components = [{ ...layer('c1', 0, 0, 10, 10), kind: 'component', name: 'Button=Small' }, { ...layer('c2', 20, 0, 10, 10), kind: 'component', name: 'Button=Large' }];
  assert.deepEqual(planVariants(components, ['c1', 'c2'], 'set')?.operations, [{ type: 'combineAsVariants', id: 'set', ids: ['c1', 'c2'], name: 'Button' }]);
  assert.ok('error' in planVariants(nodes, ['a', 'b'], 'set')!);
});
