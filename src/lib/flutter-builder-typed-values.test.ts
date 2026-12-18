// Custom types as page and component parameters, callback and API values, and list fields of records.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOperations, type BuilderDocument, type BuilderOperation } from './flutter-builder/model.ts';
import { generate } from './flutter-builder/dart.ts';
import { findVariable } from './flutter-builder/logic.ts';
import { fieldPaths, typeDefault, typeUsers } from './flutter-builder/data-types.ts';
import { shopApp } from './flutter-builder-typed-values.fixture.ts';
import { testRequest } from './flutter-builder/api.ts';

const apply = (document: BuilderDocument, ...operations: unknown[]) => applyOperations(document, operations as BuilderOperation[]);
const file = (document: BuilderDocument, name: string) => generate(document).find((entry) => entry.path.endsWith(name))!.content;

test('records and enums travel through parameters, callbacks and API calls', () => {
  const { document } = shopApp();
  const detail = file(document, 'detail_page.dart');
  assert.match(detail, /import '\.\.\/data_types\.dart' as data_types;/);
  assert.match(detail, /this\.order = const data_types\.Order\(title: 'Nothing', status: data_types\.OrderStatus\.draft, tags: <String>\['none'\]\)/);
  assert.match(detail, /final data_types\.Order value => value, final Object\? value => data_types\.Order\.decode\(value\) \?\?/);
  assert.match(detail, /order\.tags\.join\(', '\)/);
  const card = file(document, 'order_card_widget.dart');
  assert.match(card, /final Future<void> Function\(data_types\.Order chosen, data_types\.OrderStatus state\)\? onOpen;/);
  assert.match(card, /onOpen\?\.call\(order, data_types\.OrderStatus\.shipped\)/);
  const api = file(document, 'api_calls.dart');
  assert.match(api, /import 'data_types\.dart' as data_types;/);
  assert.match(api, /static data_types\.Order\? found\(Object\? json\) => switch/);
  assert.match(api, /jsonEncode\(order\)/);
  assert.match(api, /jsonInner\(status\.name\)/);
  assert.match(api, /Uri\.encodeComponent\(status\.name\)/);
  const home = file(document, 'home_page.dart');
  assert.match(home, /final entryList = AppState\.instance\.basket\.orders;/);
  assert.match(home, /order: entry,/);
  assert.match(home, /copyWith\(orders: \[\.\.\.AppState\.instance\.basket\.orders, /);
  assert.match(home, /copyWith\(orders: const \[\]\)/);
});

test('list fields have checked values, a length, and JSON that survives bad items', () => {
  const { document } = shopApp();
  assert.deepEqual(fieldPaths(document, 'data:basket').map((entry) => entry.path), ['orders', 'orders.length', 'sizes', 'sizes.length', 'steps', 'steps.length', 'shades', 'shades.length']);
  assert.equal(findVariable(document, { scope: 'app', name: 'basket', field: 'orders.length' })!.initial, 1);
  assert.equal(typeDefault(document, 'data:basket'), '{"orders":[],"sizes":[],"steps":[],"shades":[]}');
  const types = file(document, 'data_types.dart');
  assert.match(types, /final List<Order> orders;/);
  assert.match(types, /listEquals\(other\.orders, orders\)/);
  assert.match(types, /Object\.hashAll\(orders\)/);
  const set = (field: string, operation: string, value?: unknown) => apply(document, { type: 'setActions', id: 'clear', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'basket', field }, operation, ...(value === undefined ? {} : { value }) }] });
  assert.throws(() => set('orders.length', 'increment'), /changes with the list/);
  assert.throws(() => set('sizes', 'addItem', { literal: 'big' }), /must be a double/);
  assert.throws(() => set('steps', 'addItem', { literal: 'lost' }), /not a value of OrderStatus/);
  assert.throws(() => set('sizes', 'increment'), /Only a number/);
  assert.throws(() => apply(document, { type: 'updateVariable', scope: 'app', name: 'basket', variable: { name: 'basket', type: 'data:basket', initial: '{"orders":[{"title":1}],"sizes":[],"steps":[],"shades":[]}' } }), /orders item 1\.title must be a String/);
  assert.throws(() => apply(document, { type: 'addVariable', scope: 'app', variable: { name: 'loose', type: 'list:String', initial: '[]' } }), /unsupported type/);
  // A record can hold a list of itself.
  assert.ok(apply(document, { type: 'setDataType', definition: { id: 'reply', name: 'Reply', fields: [{ name: 'body', type: 'String' }, { name: 'replies', type: 'list:data:reply' }] } }));
});

test('renames and removals of a type reach parameters, callbacks, API values and list items', () => {
  const { document } = shopApp();
  const renamed = apply(document, { type: 'setEnum', definition: { id: 'status', name: 'OrderStatus', values: ['draft', 'settled', 'sent'] }, renames: { paid: 'settled', shipped: 'sent' } });
  assert.equal(renamed.api!.calls[0].variables[1].initial, 'settled');
  assert.match(String(renamed.appState![0].initial), /"status":"settled"/);
  assert.match(JSON.stringify(renamed.widgets.cardOpen.actions), /"literal":"sent"/);
  assert.match(JSON.stringify(renamed.widgets.add.actions), /"right":\{"literal":"settled"\}/);
  const bound = apply(document, { type: 'addWidget', id: 'plain', widgetType: 'Column', parentId: document.widgets[document.pages[0].rootId].children[0] },
    { type: 'addWidget', id: 'plainText', widgetType: 'Text', parentId: 'plain' },
    { type: 'setQuery', id: 'plain', query: { call: '', args: {}, path: '', item: 'row', list: { scope: 'app', name: 'basket', field: 'orders' } } },
    { type: 'setItemBinding', id: 'plainText', prop: 'text', binding: { item: 'row', path: '$.title', type: 'String' } });
  const field = apply(bound, { type: 'setDataType', definition: { id: 'order', name: 'Order', fields: [{ name: 'heading', type: 'String' }, { name: 'status', type: 'enum:status' }, { name: 'tags', type: 'list:String' }, { name: 'paidOn', type: 'String' }] }, renames: { title: 'heading' } });
  assert.equal(field.widgets.plainText.itemBindings!.text.path, '$.heading');
  assert.match(String(field.pages[1].params![0].initial), /"heading":"Nothing".*"paidOn":""/);
  assert.match(String(field.appState![0].initial), /"heading":"Two lamps"/);
  assert.match(file(field, 'home_page.dart'), /row\.heading/);
  assert.throws(() => apply(document, { type: 'removeType', kind: 'data', id: 'order' }), /is the type of/);
  assert.ok(typeUsers(document, 'data:order').some((user) => user.includes('OrderCard.onOpen')));
  assert.ok(typeUsers(document, 'data:order').includes('Basket.orders'));
  assert.throws(() => apply(bound, { type: 'setItemBinding', id: 'plainText', prop: 'text', binding: { item: 'row', path: '$.price', type: 'String' } }), /does not have/);
});

test('a test request sends a record as an object', () => {
  const { document } = shopApp();
  const request = testRequest(document.api!, document.api!.calls[0], {});
  assert.deepEqual(JSON.parse(request.body), { order: { title: '', status: 'draft', tags: [] }, status: 'paid', note: 'for paid' });
  assert.equal(request.url, 'https://shop.example.com/orders/paid');
});
