const assert = require('node:assert/strict');
const test = require('node:test');
const { mergeDesigns } = require('./design-merge.cjs');

const node = (name, fields = {}) => ({ kind: 'rectangle', name, x: 0, y: 0, width: 10, height: 10, fill: '#111111', ...fields });
const base = () => ({
  version: 1, revision: 4, name: 'Main',
  pages: [{ id: 'p', name: 'Page', children: ['frame', 'c'] }],
  nodes: { frame: node('Frame', { kind: 'frame', children: ['a', 'b'] }), a: node('A'), b: node('B'), c: node('C') },
  styles: { s: { name: 'Brand', value: { type: 'paint', fill: '#222222' } } },
  variables: { collections: { k: { name: 'Theme' } }, variables: { v: { name: 'Gap', values: { light: 1, dark: 2 } } } },
});
const edited = (change) => { const document = base(); change(document); return document; };
const row = (changes, key) => changes.find((change) => change.key === key);

test('merge: one-sided changes combine, down to separate properties of one layer', () => {
  const ours = edited((d) => { d.revision = 9; d.name = 'Renamed'; d.nodes.a.fill = '#aaaaaa'; d.nodes.frame.children = ['a', 'b', 'mine']; d.nodes.mine = node('Mine'); d.variables.variables.v.values.light = 5; });
  const theirs = edited((d) => {
    d.name = 'Branch'; d.nodes.a.x = 40; d.nodes.frame.children = ['new', 'a', 'b']; d.nodes.new = node('New'); delete d.nodes.c; d.pages[0].children = ['frame'];
    d.pages.push({ id: 'q', name: 'Second', children: ['z'] }); d.nodes.z = node('Z'); d.variables.variables.v.values.dark = 7; d.styles.s.value.fill = '#333333';
  });
  const { document, changes } = mergeDesigns(base(), ours, theirs);
  assert.equal(document.name, 'Renamed');
  assert.deepEqual([document.nodes.a.fill, document.nodes.a.x], ['#aaaaaa', 40]);
  assert.deepEqual(document.nodes.frame.children, ['new', 'a', 'b', 'mine']);
  assert.equal(document.nodes.c, undefined);
  assert.deepEqual(document.pages.map((page) => [page.id, page.children]), [['p', ['frame']], ['q', ['z']]]);
  assert.deepEqual(document.variables.variables.v.values, { light: 5, dark: 7 });
  assert.equal(document.styles.s.value.fill, '#333333');
  assert.equal(changes.filter((change) => change.conflicts.length).length, 0);
  assert.deepEqual(changes.map((change) => `${change.key} ${change.change}`).sort(), ['n:a changed', 'n:c removed', 'n:new added', 'p:q added', 'style:s changed', 'variable:v changed'].sort());
  assert.deepEqual(row(changes, 'n:a').properties, ['x']);
});

test('merge: the same property changed on both sides is a conflict that the choice settles', () => {
  const ours = edited((d) => { d.nodes.a.fill = '#aaaaaa'; d.nodes.a.width = 99; });
  const theirs = edited((d) => { d.nodes.a.fill = '#bbbbbb'; d.nodes.a.x = 3; });
  const kept = mergeDesigns(base(), ours, theirs);
  assert.deepEqual(row(kept.changes, 'n:a').conflicts, ['fill']);
  assert.deepEqual([kept.document.nodes.a.fill, kept.document.nodes.a.width, kept.document.nodes.a.x], ['#aaaaaa', 99, 3]);
  const taken = mergeDesigns(base(), ours, theirs, { 'n:a': 'theirs' });
  assert.deepEqual([taken.document.nodes.a.fill, taken.document.nodes.a.width, taken.document.nodes.a.x], ['#bbbbbb', 99, 3]);
});

test('merge: removing a layer conflicts with edits inside it, and takes its layers along', () => {
  const ours = edited((d) => { d.nodes.b.fill = '#00ff00'; });
  const theirs = edited((d) => { for (const id of ['frame', 'a', 'b']) delete d.nodes[id]; d.pages[0].children = ['c']; });
  const kept = mergeDesigns(base(), ours, theirs);
  assert.deepEqual(kept.changes.map((change) => [change.key, change.conflicts]), [['n:frame', ['removed']]]);
  assert.deepEqual(Object.keys(kept.document.nodes).sort(), ['a', 'b', 'c', 'frame']);
  const removed = mergeDesigns(base(), ours, theirs, { 'n:frame': 'theirs' });
  assert.deepEqual(Object.keys(removed.document.nodes), ['c']);
  assert.deepEqual(removed.document.pages[0].children, ['c']);
  // The other way round: our removal stands unless the branch is chosen.
  assert.deepEqual(Object.keys(mergeDesigns(base(), theirs, ours).document.nodes), ['c']);
  assert.equal(mergeDesigns(base(), theirs, ours, { 'n:frame': 'theirs' }).document.nodes.b.fill, '#00ff00');
});

test('merge: moves, reordering and moves into each other keep a valid tree', () => {
  const moved = edited((d) => { d.pages[0].children = ['frame']; d.nodes.frame.children = ['c', 'a', 'b']; });
  const reordered = edited((d) => { d.nodes.frame.children = ['b', 'a']; });
  const { document } = mergeDesigns(base(), reordered, moved);
  assert.deepEqual(document.pages[0].children, ['frame']);
  assert.deepEqual(document.nodes.frame.children, ['c', 'b', 'a']);
  const two = () => ({ version: 1, revision: 0, name: 'T', pages: [{ id: 'p', name: 'P', children: ['a', 'b'] }], nodes: { a: node('A', { kind: 'frame' }), b: node('B', { kind: 'frame' }) } });
  const aInB = two(); aInB.pages[0].children = ['b']; aInB.nodes.b.children = ['a'];
  const bInA = two(); bInA.pages[0].children = ['a']; bInA.nodes.a.children = ['b'];
  const cycle = mergeDesigns(two(), aInB, bInA).document;
  assert.deepEqual([cycle.pages[0].children, cycle.nodes.b.children, cycle.nodes.a.children], [['b'], ['a'], undefined]);
});

test('merge: values the engine works out are not conflicts', () => {
  const auto = () => edited((d) => { d.nodes.frame.layout = { direction: 'vertical' }; });
  const ours = auto(); ours.nodes.b.y = 20;
  const theirs = auto(); theirs.nodes.b.y = 30;
  assert.deepEqual(mergeDesigns(auto(), ours, theirs).changes, []);
});
