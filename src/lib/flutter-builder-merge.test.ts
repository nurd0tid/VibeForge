import assert from 'node:assert/strict';
import test from 'node:test';
import { describeValue, mergeDocuments, mergeStretches } from './flutter-builder/merge.ts';
import { applyOperations, createDocument, type BuilderDocument, type BuilderOperation } from './flutter-builder/model.ts';

const ids = (prefix: string) => { let next = 0; return () => `${prefix}${++next}`; };
/** A page "Home" (root b2, column b3, text b4) with a button, a row of two texts, and a second page. */
function baseApp(): BuilderDocument {
  return applyOperations(createDocument('Shop', ids('b')), [
    { type: 'addWidget', id: 'button', widgetType: 'Button', parentId: 'b3' },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: 'b3' },
    { type: 'addWidget', id: 'left', widgetType: 'Text', parentId: 'row' },
    { type: 'addWidget', id: 'right', widgetType: 'Text', parentId: 'row' },
    { type: 'addPage', id: 'cart', rootId: 'cartRoot', name: 'Cart', route: '/cart' },
    { type: 'addVariable', scope: 'app', variable: { name: 'count', type: 'int', initial: 0 } },
  ]);
}
const edit = (document: BuilderDocument, ...operations: BuilderOperation[]) => applyOperations(document, operations);
const keys = (result: ReturnType<typeof mergeDocuments>) => result.changes.flatMap((change) => change.fields.filter((field) => field.conflict).map((field) => field.key));

test('independent edits of widgets and actions merge and keep every ID', () => {
  const base = baseApp();
  const ours = edit(base,
    { type: 'updateProps', id: 'button', props: { label: 'Buy now' } },
    { type: 'addWidget', id: 'mine', widgetType: 'Text', parentId: 'b3' },
    { type: 'addVariable', scope: 'app', variable: { name: 'total', type: 'double', initial: 0 } });
  const theirs = edit(base,
    { type: 'setActions', id: 'button', trigger: 'onTap', actions: [{ type: 'navigate', page: 'cart' }] },
    { type: 'addWidget', id: 'yours', widgetType: 'Icon', parentId: 'row', index: 1 },
    { type: 'addPage', id: 'help', rootId: 'helpRoot', name: 'Help', route: '/help' });
  const merged = mergeDocuments(base, ours, theirs);
  assert.deepEqual([merged.unresolved, merged.problem], [[], undefined]);
  assert.equal(merged.document.widgets.button.props.label, 'Buy now');
  assert.equal(merged.document.widgets.button.actions?.onTap.length, 1);
  assert.deepEqual(merged.document.widgets.row.children, ['left', 'yours', 'right']);
  assert.ok(merged.document.widgets.b3.children.includes('mine'));
  assert.deepEqual(merged.document.appState?.map((variable) => variable.name), ['count', 'total']);
  assert.deepEqual(merged.document.pages.map((page) => page.id), ['b1', 'cart', 'help']);
  assert.deepEqual(merged.changes.map((change) => [change.entity, change.change]).toSorted(), [['pages:help', 'added'], ['widget:button', 'changed'], ['widget:yours', 'added']]);
  // The same merge the other way round has the same widgets.
  const other = mergeDocuments(base, theirs, ours);
  assert.deepEqual(Object.keys(other.document.widgets).toSorted(), Object.keys(merged.document.widgets).toSorted());
});

test('overlapping edits show both values and follow the choice', () => {
  const base = baseApp();
  const ours = edit(base, { type: 'updateProps', id: 'button', props: { label: 'Buy' } }, { type: 'setActions', id: 'button', trigger: 'onTap', actions: [{ type: 'back' }] });
  const theirs = edit(base, { type: 'updateProps', id: 'button', props: { label: 'Order' } }, { type: 'setActions', id: 'button', trigger: 'onTap', actions: [{ type: 'navigate', page: 'cart' }] });
  const open = mergeDocuments(base, ours, theirs);
  assert.deepEqual(open.unresolved, ['widget:button/props/label', 'widget:button/actions/onTap']);
  const label = open.changes[0].fields.find((field) => field.key.endsWith('label'))!;
  assert.deepEqual([label.ours, label.theirs, label.conflict], ['Buy', 'Order', true]);
  assert.equal(open.document.widgets.button.props.label, 'Buy');
  const done = mergeDocuments(base, ours, theirs, { 'widget:button/props/label': 'theirs', 'widget:button/actions/onTap': 'ours' });
  assert.deepEqual([done.unresolved, done.document.widgets.button.props.label, done.document.widgets.button.actions?.onTap], [[], 'Order', [{ type: 'back' }]]);
});

test('separate stretches of one action list merge; changes at the same place do not', () => {
  assert.deepEqual(mergeStretches([1, 2, 3, 4], [0, 1, 2, 3, 4], [1, 2, 3, 5]), [0, 1, 2, 3, 5]);
  assert.deepEqual(mergeStretches([1, 2, 3], [1, 3], [1, 2, 3, 4]), [1, 3, 4]);
  assert.equal(mergeStretches([1], [1, 2], [1, 3]), undefined);
  assert.equal(mergeStretches([1, 2], [1, 8], [1, 9]), undefined);
});

test('deleting a part the other side changed is a conflict; an untouched part is deleted', () => {
  const base = baseApp();
  const deleted = edit(base, { type: 'removeWidget', id: 'row' });
  const changed = edit(base, { type: 'updateProps', id: 'left', props: { text: 'New' } });
  assert.deepEqual(mergeDocuments(base, deleted, base).document.widgets.row, undefined);
  const clean = mergeDocuments(base, base, deleted);
  assert.deepEqual([clean.unresolved, clean.document.widgets.row, clean.changes[0].change], [[], undefined, 'removed']);
  assert.ok(mergeDocuments(base, base, deleted, { 'skip:widget:row': 'ours' }).document.widgets.right);
  for (const [ours, theirs, keep] of [[deleted, changed, 'theirs'], [changed, deleted, 'ours']] as const) {
    const open = mergeDocuments(base, ours, theirs);
    assert.deepEqual(open.unresolved, ['widget:row/removed']);
    const kept = mergeDocuments(base, ours, theirs, { 'widget:row/removed': keep });
    assert.deepEqual([kept.unresolved, kept.document.widgets.left?.props.text, kept.document.widgets.row?.children], [[], 'New', ['left', 'right']]);
    const gone = mergeDocuments(base, ours, theirs, { 'widget:row/removed': keep === 'ours' ? 'theirs' : 'ours' });
    assert.equal(gone.document.widgets.left, undefined);
  }
});

test('a page deleted here and edited there comes back whole when its version is chosen', () => {
  const base = edit(baseApp(), { type: 'addWidget', id: 'note', widgetType: 'Text', parentId: 'cartRoot' });
  const ours = edit(base, { type: 'removePage', id: 'cart' });
  const theirs = edit(base, { type: 'updateProps', id: 'note', props: { text: 'Empty' } });
  const open = mergeDocuments(base, ours, theirs);
  assert.deepEqual(open.unresolved, ['pages:cart/removed']);
  assert.equal(open.document.widgets.note, undefined);
  const kept = mergeDocuments(base, ours, theirs, { 'pages:cart/removed': 'theirs' });
  assert.deepEqual([kept.problem, kept.document.widgets.note.props.text, kept.document.pages.length], [undefined, 'Empty', 2]);
});

test('a widget moved to two places is a conflict, and moves into each other never make a loop', () => {
  const base = edit(baseApp(), { type: 'addWidget', id: 'column', widgetType: 'Column', parentId: 'b3' });
  const ours = edit(base, { type: 'moveWidget', id: 'button', parentId: 'row', index: 0 });
  const theirs = edit(base, { type: 'moveWidget', id: 'button', parentId: 'column', index: 0 });
  assert.deepEqual(keys(mergeDocuments(base, ours, theirs)), ['widget:button/place']);
  assert.deepEqual(mergeDocuments(base, ours, theirs, { 'widget:button/place': 'theirs' }).document.widgets.column.children, ['button']);
  const loop = mergeDocuments(base, edit(base, { type: 'moveWidget', id: 'row', parentId: 'column', index: 0 }), edit(base, { type: 'moveWidget', id: 'column', parentId: 'row', index: 0 }));
  assert.equal(loop.problem, undefined);
  assert.deepEqual([loop.document.widgets.column.children, loop.document.widgets.right !== undefined], [['row'], true]);
});

test('a link to a page the other side deleted is reported and can be left out', () => {
  const base = baseApp();
  const ours = edit(base, { type: 'removePage', id: 'cart' });
  const theirs = edit(base, { type: 'setActions', id: 'button', trigger: 'onTap', actions: [{ type: 'navigate', page: 'cart' }] });
  assert.match(mergeDocuments(base, ours, theirs).problem!, /page/i);
  assert.equal(mergeDocuments(base, ours, theirs, { 'skip:widget:button': 'ours' }).problem, undefined);
});

test('only the side that reorders decides the order; two different orders are a conflict', () => {
  const base = baseApp();
  const move = (id: string, index: number) => edit(base, { type: 'moveWidget', id, parentId: 'b3', index });
  const ours = edit(base, { type: 'addWidget', id: 'mine', widgetType: 'Text', parentId: 'b3', index: 1 });
  const merged = mergeDocuments(base, ours, move('row', 0));
  assert.deepEqual([merged.unresolved, merged.document.widgets.b3.children], [[], ['row', 'b4', 'mine', 'button']]);
  const both = mergeDocuments(base, move('button', 0), move('row', 0));
  assert.deepEqual(both.unresolved, ['widget:b3/order']);
  assert.deepEqual(mergeDocuments(base, move('button', 0), move('row', 0), { 'widget:b3/order': 'theirs' }).document.widgets.b3.children, ['row', 'b4', 'button']);
});

test('values are described with the names people gave', () => {
  const base = baseApp();
  assert.equal(describeValue([{ type: 'navigate', page: 'cart' }, { type: 'snackBar', message: { literal: 'Done' } }], base), 'Navigate to page: page Cart\nShow snack bar: message Done');
  assert.deepEqual([describeValue(undefined, base), describeValue('row', base), describeValue(12, base)], ['Not set', 'Row', '12']);
});
