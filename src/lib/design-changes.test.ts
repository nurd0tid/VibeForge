import assert from 'node:assert/strict';
import test from 'node:test';
import { withChanges } from './design-changes.ts';

const layer = (id: string, x = 0) => ({ id, x });

test('an edit replaces what it changed and leaves every other layer the same object', () => {
  const before = [layer('a'), layer('b'), layer('c')];
  const after = withChanges(before, { nodes: [layer('b', 5)], at: 3, removed: 0, ids: [] });
  assert.deepEqual(after, [layer('a'), layer('b', 5), layer('c')]);
  assert.equal(after[0], before[0]);
  assert.equal(after[2], before[2]);
});

test('layers are added, removed and moved within the list', () => {
  const before = ['a', 'b', 'c', 'd'].map((id) => layer(id));
  const ids = (changes: Parameters<typeof withChanges<{ id: string; x: number }>>[1]) => withChanges(before, changes).map((node) => node.id).join('');
  assert.equal(ids({ nodes: [layer('n')], at: 2, removed: 0, ids: ['n'] }), 'abncd');
  assert.equal(ids({ nodes: [], at: 1, removed: 2, ids: [] }), 'ad');
  assert.equal(ids({ nodes: [], at: 0, removed: 3, ids: ['c', 'a', 'b'] }), 'cabd');
  assert.throws(() => ids({ nodes: [], at: 0, removed: 0, ids: ['lost'] }), /Reopen the design/);
});
