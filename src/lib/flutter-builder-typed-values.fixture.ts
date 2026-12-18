// An app whose records and enums travel through parameters, callbacks, API calls and lists, for the unit and Flutter checks.
import { applyOperations, createDocument, type BuilderDocument, type BuilderOperation } from './flutter-builder/model.ts';

const apply = (document: BuilderDocument, ...operations: unknown[]) => applyOperations(document, operations as BuilderOperation[]);

/** A list of orders in state; tapping a card opens the order on its own page, and a call loads and sends orders. */
export function shopApp(url = 'https://shop.example.com'): { document: BuilderDocument; home: string } {
  let count = 0;
  const base = createDocument('Shop', () => `v${++count}`);
  const home = base.pages[0].id;
  const into = base.widgets[base.pages[0].rootId].children[0];
  const document = apply(base,
    { type: 'setEnum', definition: { id: 'status', name: 'OrderStatus', values: ['draft', 'paid', 'shipped'] } },
    { type: 'setDataType', definition: { id: 'order', name: 'Order', fields: [{ name: 'title', type: 'String' }, { name: 'status', type: 'enum:status' }, { name: 'tags', type: 'list:String' }] } },
    { type: 'setDataType', definition: { id: 'basket', name: 'Basket', fields: [{ name: 'orders', type: 'list:data:order' }, { name: 'sizes', type: 'list:double' }, { name: 'steps', type: 'list:enum:status' }, { name: 'shades', type: 'list:Color' }] } },
    { type: 'addVariable', scope: 'app', variable: { name: 'basket', type: 'data:basket', persisted: true, initial: '{"orders":[{"title":"Two lamps","status":"paid","tags":["home","light"]}],"sizes":[1.5],"steps":["draft"],"shades":["#112233"]}' } },
    { type: 'setApiCall', call: { id: 'load', name: 'Load order', method: 'POST', url: `${url}/orders/[status]`, headers: [], params: [{ name: 'order', value: '[order]' }], body: '{"order": <order>, "status": "<status>", "note": "for <status>"}',
      variables: [{ name: 'order', type: 'data:order', initial: '{"title":"","status":"draft","tags":[]}' }, { name: 'status', type: 'enum:status', initial: 'paid' }],
      paths: [{ name: 'found', path: '$.order', type: 'data:order' }, { name: 'state', path: '$.order.status', type: 'enum:status' }, { name: 'all', path: '$.orders', type: 'List' }] } },
    // A component that shows an order and passes it on when tapped.
    { type: 'addComponent', id: 'card', name: 'OrderCard', rootId: 'cardRoot', widgetType: 'Column' },
    { type: 'addVariable', scope: 'param', pageId: 'card', variable: { name: 'order', type: 'data:order', initial: '{"title":"None","status":"draft","tags":[]}' } },
    { type: 'setComponentCallbacks', id: 'card', callbacks: [{ name: 'onOpen', params: [{ name: 'chosen', type: 'data:order' }, { name: 'state', type: 'enum:status' }] }] },
    { type: 'addWidget', id: 'cardTitle', widgetType: 'Text', parentId: 'cardRoot' },
    { type: 'setBinding', id: 'cardTitle', prop: 'text', ref: { scope: 'param', name: 'order', field: 'title' } },
    { type: 'addWidget', id: 'cardOpen', widgetType: 'Button', parentId: 'cardRoot', props: { label: 'Open' } },
    { type: 'setActions', id: 'cardOpen', trigger: 'onTap', actions: [{ type: 'callback', name: 'onOpen', args: { chosen: { variable: { scope: 'param', name: 'order' } }, state: { literal: 'shipped' } } }] },
    // The page an order opens on.
    { type: 'addPage', id: 'detail', rootId: 'detailRoot', name: 'Detail', route: '/detail' },
    { type: 'addWidget', id: 'detailBody', widgetType: 'Column', parentId: 'detailRoot' },
    { type: 'addVariable', scope: 'param', pageId: 'detail', variable: { name: 'order', type: 'data:order', initial: '{"title":"Nothing","status":"draft","tags":["none"]}' } },
    { type: 'addVariable', scope: 'param', pageId: 'detail', variable: { name: 'state', type: 'enum:status', initial: 'draft' } },
    { type: 'addWidget', id: 'detailTitle', widgetType: 'Text', parentId: 'detailBody' },
    { type: 'setBinding', id: 'detailTitle', prop: 'text', ref: { scope: 'param', name: 'order', field: 'title' } },
    { type: 'addWidget', id: 'detailTags', widgetType: 'Text', parentId: 'detailBody' },
    { type: 'setBinding', id: 'detailTags', prop: 'text', ref: { scope: 'param', name: 'order', field: 'tags' } },
    { type: 'addWidget', id: 'detailState', widgetType: 'Text', parentId: 'detailBody' },
    { type: 'setBinding', id: 'detailState', prop: 'text', ref: { scope: 'param', name: 'state' } },
    // The list on the home page.
    { type: 'addWidget', id: 'amount', widgetType: 'Text', parentId: into },
    { type: 'setBinding', id: 'amount', prop: 'text', ref: { scope: 'app', name: 'basket', field: 'orders.length' } },
    { type: 'addWidget', id: 'list', widgetType: 'Column', parentId: into },
    { type: 'addWidget', id: 'one', widgetType: 'ComponentInstance', parentId: 'list', props: { component: 'card' } },
    { type: 'setQuery', id: 'list', query: { call: '', args: {}, path: '', item: 'entry', list: { scope: 'app', name: 'basket', field: 'orders' } } },
    { type: 'setComponentArg', id: 'one', param: 'order', value: { item: 'entry', path: '$', type: 'data:order' } },
    { type: 'setActions', id: 'one', trigger: 'onOpen', actions: [{ type: 'navigate', page: 'detail', args: { order: { output: 'chosen' }, state: { output: 'state' } } }] },
    { type: 'addWidget', id: 'add', widgetType: 'Button', parentId: into, props: { label: 'Load' } },
    { type: 'setActions', id: 'add', trigger: 'onTap', actions: [
      { type: 'apiCall', call: 'load', args: { order: { literal: '{"title":"New chair","status":"draft","tags":["wood"]}' } }, output: 'answer' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'answer', field: 'state' }, op: '==', right: { literal: 'paid' } }] },
        then: [{ type: 'updateState', target: { scope: 'app', name: 'basket', field: 'orders' }, operation: 'addItem', value: { output: 'answer', field: 'found' } }], else: [] },
    ] },
    { type: 'addWidget', id: 'clear', widgetType: 'Button', parentId: into, props: { label: 'Empty' } },
    { type: 'setActions', id: 'clear', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'app', name: 'basket', field: 'steps' }, operation: 'addItem', value: { literal: 'paid' } },
      { type: 'updateState', target: { scope: 'app', name: 'basket', field: 'steps' }, operation: 'removeItem', value: { literal: 'draft' } },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { variable: { scope: 'app', name: 'basket', field: 'orders' } }, op: 'isNotEmpty' }] },
        then: [{ type: 'updateState', target: { scope: 'app', name: 'basket', field: 'orders' }, operation: 'clear' }], else: [] },
    ] },
  );
  return { document, home };
}
