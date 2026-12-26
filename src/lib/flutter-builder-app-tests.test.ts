import assert from 'node:assert/strict';
import test from 'node:test';
import { describeStep, pageAfter, recordStep, testFiles, type AppTest } from './flutter-builder/app-tests.ts';
import { generate } from './flutter-builder/dart.ts';
import { applyOperations, createDocument, findOwner, type BuilderOperation } from './flutter-builder/model.ts';

const start = () => {
  let count = 0;
  return applyOperations(createDocument('Shop', () => `w${++count}`), [
    { type: 'addPage', id: 'done', rootId: 'doneRoot', name: 'Done', route: '/done' },
    { type: 'addWidget', id: 'card', widgetType: 'Container', parentId: 'w3' },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: 'card', props: { text: 'Open' } },
    { type: 'setActions', id: 'card', trigger: 'onTap', actions: [{ type: 'navigate', page: 'done' }] },
    { type: 'addWidget', id: 'note', widgetType: 'TextField', parentId: 'w3' },
    { type: 'setApiCall', call: { id: 'load', name: 'Load', method: 'GET', url: 'https://shop.test/a(b)/[id]', headers: [], params: [], body: '', variables: [{ name: 'id', type: 'int', initial: 1 }], paths: [] } },
  ]);
};
const one = (patch: Partial<AppTest> = {}): BuilderOperation => ({ type: 'setTest', test: { id: 't', name: 'Opens it', page: 'w1', steps: [], ...patch } });

test('clicks become steps, and the canvas follows the app', () => {
  const document = start();
  const page = findOwner(document, 'w1')!;
  assert.deepEqual(recordStep(document, page, 'label'), { step: { type: 'tap', widget: 'card' }, page: 'done' });
  assert.deepEqual(recordStep(document, page, 'label', true), { step: { type: 'seeText', text: 'Open', shown: true } });
  assert.deepEqual(recordStep(document, page, 'note'), { step: { type: 'enterText', widget: 'note', text: '' } });
  assert.deepEqual(recordStep(document, page, 'note', true), { step: { type: 'seeWidget', widget: 'note', shown: true } });
  assert.equal(recordStep(document, page, page.rootId), undefined);
  assert.equal(pageAfter(document, { id: 't', name: 'T', page: 'w1', steps: [{ type: 'tap', widget: 'card' }] }), 'done');
  assert.equal(pageAfter(document, { id: 't', name: 'T', page: 'gone', steps: [{ type: 'tap', widget: 'old' }] }), document.startPageId);
});

test('each test is a file, and an app without tests has none', () => {
  const document = applyOperations(start(), [one({ steps: [{ type: 'tap', widget: 'card' }], answers: [{ call: 'load', status: 200, body: '{"a": "$x"}' }] }), one({ id: 'u', name: 'opens IT!' })]);
  assert.deepEqual([...testFiles(document.tests!).values()], ['test/vibeforge/opens_it_test.dart', 'test/vibeforge/opens_it_2_test.dart']);
  const files = new Map(generate(document).map((file) => [file.path, file.content]));
  const code = files.get('test/vibeforge/opens_it_test.dart')!;
  assert.ok(code.includes(String.raw`Answer('GET', RegExp('^https:\\/\\/shop\\.test\\/a\\(b\\)\\/[^/?#]*(?:[?#].*)?\$'), 200, '{"a": "\$x"}')`), code);
  assert.ok(files.has('test/vibeforge/support.dart'));
  assert.ok(!generate(start()).some((file) => file.path.startsWith('test/')));
  assert.equal(applyOperations(document, [{ type: 'removeTest', id: 't' }, { type: 'removeTest', id: 'u' }]).tests, undefined);
});

test('a deleted widget or page fails its test, not the app', () => {
  let document = applyOperations(start(), [one({ steps: [{ type: 'tap', widget: 'card' }] }), one({ id: 'u', name: 'On done', page: 'done' })]);
  document = applyOperations(document, [{ type: 'removeWidget', id: 'card' }, { type: 'removePage', id: 'done' }]);
  const code = generate(document).filter((file) => file.path.endsWith('_test.dart')).map((file) => file.content).join('\n');
  assert.match(code, /Step 1: the widget is no longer in the app/);
  assert.match(code, /The page this test starts on is no longer/);
  assert.equal(describeStep(document, { type: 'tap', widget: 'card' }), 'Tap a widget that is no longer in the app');
});

test('names, steps and answers are checked', () => {
  const refused = (patch: object, message: RegExp) => assert.throws(() => applyOperations(start(), [one(patch)]), message);
  refused({ name: ' ' }, /Tests need a name/);
  refused({ steps: [{ type: 'seeText', text: '', shown: true }] }, /needs the text/);
  refused({ steps: [{ type: 'tap', widget: 'x', more: 1 }] }, /invalid/);
  refused({ steps: [{ type: 'run' }] }, /invalid/);
  refused({ answers: [{ call: 'load', status: 99, body: '' }] }, /status from 100 to 599/);
  assert.throws(() => applyOperations(start(), [one(), one({ id: 'u', name: 'OPENS it' })]), /already a test named/);
});
