import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOperations, createDocument, type BuilderOperation, type PropValue } from './flutter-builder/model.ts';
import { previewDocument, previewFiles } from './flutter-builder/preview.ts';

const ids = () => { let count = 0; return () => `w${++count}`; };
const add = (id: string, widgetType: string, parentId: string, props: Record<string, PropValue> = {}): BuilderOperation => ({ type: 'addWidget', id, widgetType, parentId, props });

function shop() {
  const base = createDocument('Shop', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  return applyOperations(base, [
    { type: 'addPage', id: 'other', rootId: 'other-root', name: 'Other', route: '/other' },
    { type: 'addVariable', scope: 'app', variable: { name: 'taps', type: 'int', initial: 0 } },
    add('row', 'Row', column), add('grow', 'Expanded', 'row'), add('label', 'Text', 'grow', { text: 'Grows' }),
    add('buy', 'Button', column, { label: 'Buy' }),
    add('card', 'Container', column, { color: '#ffffff' }), add('card-text', 'Text', 'card', { text: 'In the card' }),
    { type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'taps' }, operation: 'increment' }] },
  ]);
}
const pageCode = (files: { path: string; content: string }[], name: string) => files.find((file) => file.path.endsWith(`/pages/${name}`))!.content;

test('a widget preview shows only that widget, on its own page, with its actions', () => {
  const source = shop();
  const before = structuredClone(source);
  const preview = previewDocument(source, 'buy');
  assert.deepEqual(source, before, 'the app is not changed');
  assert.equal(preview.label, 'Button');
  const files = previewFiles(preview);
  assert.ok(files.every((file) => file.path === 'main.dart' || file.path.startsWith('vibeforge/')));
  const code = pageCode(files, 'home_page.dart');
  assert.match(code, /Center\(/);
  assert.match(code, /'Buy'/);
  assert.match(code, /taps/);
  assert.doesNotMatch(code, /Grows|In the card|appBar:/);
});

test('a widget that needs something around it is previewed with the nearest parent that can stand alone', () => {
  const source = shop();
  assert.equal(previewDocument(source, 'grow').widgetId, 'row', 'Expanded only works in a Row or Column');
  assert.equal(previewDocument(source, 'label').widgetId, 'label');
  const page = previewDocument(source, source.pages[0].rootId);
  assert.equal(page.label, source.pages[0].name);
  assert.match(pageCode(previewFiles(page), 'home_page.dart'), /Grows/);
});

test('a component is previewed through an instance of it', () => {
  const source = applyOperations(shop(), [{ type: 'extractComponent', id: 'card', componentId: 'comp', instanceId: 'inst', name: 'PriceCard' }]);
  const component = source.components![0];
  const preview = previewDocument(source, component.rootId);
  assert.equal(preview.label, 'PriceCard');
  const files = previewFiles(preview);
  assert.match(pageCode(files, 'widget_preview_page.dart'), /PriceCard/);
  assert.ok(files.some((file) => file.path.startsWith('vibeforge/components/')));
});
