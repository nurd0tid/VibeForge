// Custom types of a Flutter Builder app: enums and records in state, bindings, conditions and actions.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOperations, createDocument, type BuilderDocument, type BuilderOperation } from './flutter-builder/model.ts';
import { generate, needsNetwork } from './flutter-builder/dart.ts';
import { planRename, renameTargets } from './flutter-builder/rename.ts';
import { findVariable } from './flutter-builder/logic.ts';
import { fieldPaths } from './flutter-builder/data-types.ts';

let count = 0;
const start = () => createDocument('Orders', () => `t${++count}`);
const column = (document: BuilderDocument) => document.widgets[document.pages[0].rootId].children[0];
const status = { id: 'status', name: 'OrderStatus', values: ['draft', 'paid', 'shipped'] };
const address = { id: 'address', name: 'Address', fields: [{ name: 'city', type: 'String' }, { name: 'floor', type: 'int' }] } as const;
const order = { id: 'order', name: 'Order', fields: [{ name: 'status', type: 'enum:status' }, { name: 'total', type: 'double' }, { name: 'address', type: 'data:address' }] } as const;
const initial = '{"status":"paid","total":12.5,"address":{"city":"Bandung","floor":3}}';

function ordersApp(): BuilderDocument {
  const base = start();
  const into = column(base);
  const pageId = base.pages[0].id;
  const operations = [
    { type: 'setEnum', definition: status }, { type: 'setDataType', definition: address }, { type: 'setDataType', definition: order },
    { type: 'addVariable', scope: 'app', variable: { name: 'order', type: 'data:order', initial, persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'lastStatus', type: 'enum:status', initial: 'shipped', persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'firstStatus', type: 'enum:status', initial: 'draft', constant: true } },
    { type: 'addVariable', scope: 'page', pageId, variable: { name: 'home', type: 'data:address', initial: '{"city":"Jakarta","floor":1}' } },
    { type: 'addWidget', id: 'city', widgetType: 'Text', parentId: into },
    { type: 'setBinding', id: 'city', prop: 'text', ref: { scope: 'app', name: 'order', field: 'address.city' } },
    { type: 'addWidget', id: 'state', widgetType: 'Text', parentId: into },
    { type: 'setBinding', id: 'state', prop: 'text', ref: { scope: 'app', name: 'order', field: 'status' } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: into, props: { text: 'Waiting' } },
    { type: 'setConditional', id: 'label', prop: 'text', cases: [{ condition: { combine: 'and', terms: [{ left: { variable: { scope: 'app', name: 'order', field: 'status' } }, op: '==', right: { literal: 'shipped' } }] }, value: 'On its way' }] },
    { type: 'addWidget', id: 'ship', widgetType: 'Button', parentId: into, props: { label: 'Ship' } },
    { type: 'setActions', id: 'ship', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'app', name: 'order', field: 'status' }, operation: 'set', value: { literal: 'shipped' } },
      { type: 'updateState', target: { scope: 'app', name: 'order', field: 'address.city' }, operation: 'set', value: { variable: { scope: 'page', name: 'home', field: 'city' } } },
      { type: 'updateState', target: { scope: 'app', name: 'order', field: 'address.floor' }, operation: 'increment' },
      { type: 'updateState', target: { scope: 'page', name: 'home' }, operation: 'set', value: { literal: '{"city":"Medan","floor":9}' } },
      { type: 'updateState', target: { scope: 'app', name: 'lastStatus' }, operation: 'set', value: { variable: { scope: 'app', name: 'order', field: 'status' } } },
    ] },
  ];
  return applyOperations(base, operations as unknown as BuilderOperation[]);
}

const apply = (document: BuilderDocument, ...operations: unknown[]) => applyOperations(document, operations as BuilderOperation[]);
const file = (document: BuilderDocument, name: string) => generate(document).find((entry) => entry.path.endsWith(name))!.content;

test('a record field of any depth binds, compares and updates', () => {
  const document = ordersApp();
  assert.deepEqual(findVariable(document, { scope: 'app', name: 'order', field: 'address.city' }), { name: 'order.address.city', type: 'String', initial: 'Bandung', persisted: true });
  assert.deepEqual(fieldPaths(document, 'data:order').map((entry) => entry.path), ['status', 'total', 'address', 'address.city', 'address.floor']);
  const page = file(document, 'home_page.dart');
  assert.match(page, /import '\.\.\/data_types\.dart' as data_types;/);
  assert.match(page, /data_types\.Address home = const data_types\.Address\(city: 'Jakarta', floor: 1\);/);
  assert.match(page, /AppState\.instance\.order\.address\.city/);
  assert.match(page, /AppState\.instance\.order\.status\.name/);
  assert.match(page, /AppState\.instance\.order\.status == data_types\.OrderStatus\.shipped/);
  assert.match(page, /AppState\.instance\.order = AppState\.instance\.order\.copyWith\(status: data_types\.OrderStatus\.shipped\);/);
  assert.match(page, /copyWith\(address: AppState\.instance\.order\.address\.copyWith\(city: home\.city\)\)/);
  const types = file(document, 'data_types.dart');
  assert.match(types, /enum OrderStatus \{ draft, paid, shipped \}/);
  assert.match(types, /this\.address = const Address\(/);
  const state = file(document, 'app_state.dart');
  assert.match(state, /static const data_types\.OrderStatus firstStatus = data_types\.OrderStatus\.draft;/);
  assert.match(state, /data_types\.Order\.decode\(preferences\.get\('vibeforge\.order'\)\)/);
});

test('type mismatches are refused with the place and the type names', () => {
  const document = ordersApp();
  const bind = (ref: unknown) => () => apply(document, { type: 'setBinding', id: 'city', prop: 'text', ref });
  assert.throws(bind({ scope: 'app', name: 'order' }), /cannot show a Order variable \(order\)\. Choose one of its fields/);
  assert.throws(bind({ scope: 'app', name: 'order', field: 'address.street' }), /reads order\.address\.street, which Order does not have/);
  assert.throws(() => apply(document, { type: 'addVariable', scope: 'app', variable: { name: 'bad', type: 'data:address', initial: '{"city":1,"floor":2}' } }), /bad\.city must be a String/);
  assert.throws(() => apply(document, { type: 'setActions', id: 'ship', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'lastStatus' }, operation: 'set', value: { literal: 'lost' } }] }), /"lost", which is not a value of OrderStatus\. Choose one of draft, paid, shipped/);
  assert.throws(() => apply(document, { type: 'setActions', id: 'ship', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'lastStatus' }, operation: 'set', value: { variable: { scope: 'app', name: 'order', field: 'total' } } }] }), /must be a OrderStatus; the chosen value is double/);
  assert.throws(() => apply(document, { type: 'addVariable', scope: 'param', pageId: document.pages[0].id, variable: { name: 'x', type: 'list:String', initial: '[]' } }), /unsupported type/);
  // Changing the type of a field in use names the widget that uses it.
  assert.throws(() => apply(document, { type: 'setDataType', definition: { ...address, fields: [{ name: 'city', type: 'int' }, { name: 'floor', type: 'int' }] } }), /Address\.city cannot become int while it is used by Text.* on Home/);
});

test('a removed enum value is refused with its uses, and a replacement moves every use', () => {
  const document = ordersApp();
  const without = { ...status, values: ['draft', 'paid', 'delivered'] };
  assert.throws(() => apply(document, { type: 'setEnum', definition: without }), /OrderStatus value shipped is still used by .*initial value of lastStatus in app state.*Waiting.*Ship/);
  const next = apply(document, { type: 'setEnum', definition: without, renames: { shipped: 'delivered' } });
  assert.equal(next.appState!.find((variable) => variable.name === 'lastStatus')!.initial, 'delivered');
  assert.match(file(next, 'home_page.dart'), /== data_types\.OrderStatus\.delivered/);
  assert.doesNotMatch(generate(next).map((entry) => entry.content).join(), /OrderStatus\.shipped/);
  // Inside a record too.
  const paid = apply(document, { type: 'setEnum', definition: { ...status, values: ['draft', 'shipped'] }, renames: { paid: 'draft' } });
  assert.match(String(paid.appState![0].initial), /"status":"draft"/);
});

test('renaming, adding and removing record fields carries stored values and references', () => {
  const document = ordersApp();
  const next = apply(document, { type: 'setDataType', definition: { ...address, name: 'Place', fields: [{ name: 'town', type: 'String' }, { name: 'floor', type: 'int' }, { name: 'zip', type: 'String' }] }, renames: { city: 'town' } });
  assert.equal(next.widgets.city.bindings!.text.field, 'address.town');
  assert.equal(next.appState![0].initial, '{"status":"paid","total":12.5,"address":{"town":"Bandung","floor":3,"zip":""}}');
  assert.equal(next.pages[0].state![0].initial, '{"town":"Jakarta","floor":1,"zip":""}');
  assert.throws(() => apply(document, { type: 'setDataType', definition: { ...address, fields: [{ name: 'floor', type: 'int' }] } }), /Address\.city is still used by/);
});

test('custom types are validated', () => {
  const document = ordersApp();
  assert.throws(() => apply(document, { type: 'removeType', kind: 'enum', id: 'status' }), /OrderStatus is the type of app state lastStatus/);
  assert.throws(() => apply(document, { type: 'setDataType', definition: { ...address, fields: [...address.fields, { name: 'back', type: 'data:order' }] } }), /holds itself \(Address → Order → Address\)|holds itself/);
  assert.throws(() => apply(document, { type: 'setEnum', definition: { id: 'b', name: 'Bad', values: ['class'] } }), /class is reserved/);
  assert.throws(() => apply(document, { type: 'setEnum', definition: { id: 'b', name: 'Order', values: ['one'] } }), /Two custom types are named Order/);
  assert.throws(() => apply(document, { type: 'setEnum', definition: { id: 'b', name: 'Bad', values: [] } }), /needs 1–/);
  const free = apply(document, { type: 'setEnum', definition: { id: 'b', name: 'Free', values: ['one'] } });
  assert.equal(apply(free, { type: 'removeType', kind: 'enum', id: 'b' }).enums!.length, 1);
});

test('a rename is planned with every generated file it changes and then applied', () => {
  const document = ordersApp();
  const find = (kind: string, name: string) => renameTargets(document).find((target) => target.kind === kind && target.name === name)!;
  const page = planRename(document, find('Page', 'Home'), 'Order list');
  assert.deepEqual(page.symbols, [{ from: 'HomePage', to: 'OrderListPage' }, { from: 'home_page.dart', to: 'order_list_page.dart' }]);
  assert.deepEqual(page.files.map((file) => [file.path, file.from]), [['lib/vibeforge/pages/order_list_page.dart', 'lib/vibeforge/pages/home_page.dart'], ['lib/vibeforge/app.dart', undefined]]);
  const state = planRename(document, find('App state', 'order'), 'basket');
  assert.equal(state.next.widgets.city.bindings!.text.name, 'basket');
  assert.deepEqual(state.files.map((file) => file.path.split('/').pop()), ['home_page.dart', 'app_state.dart']);
  const value = planRename(document, find('Enum value', 'shipped'), 'sent');
  assert.deepEqual(value.symbols, [{ from: 'shipped', to: 'sent' }]);
  assert.deepEqual(value.files.map((file) => file.path.split('/').pop()).sort(), ['app_state.dart', 'data_types.dart', 'home_page.dart']);
  assert.throws(() => planRename(document, find('Data type', 'Address'), 'Order'), /Two custom types are named Order/);
});

test('an app that calls a server is recognised, so it gets permission for it', () => {
  const document = start();
  assert.equal(needsNetwork(document), false);
  assert.equal(needsNetwork(apply(document, { type: 'addWidget', id: 'photo', widgetType: 'Image', parentId: column(document), props: { url: 'https://example.com/a.png' } })), true);
});
