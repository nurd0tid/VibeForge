// ACC-0002C / FF-CODE-0004: on top of hybrid-action.ts, a developer-written custom function supplies values:
// a Text's change label is set by a button from changeLabel(change), and its colour from changeColor(change).
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/model.ts';
import { customActionStarter, customFunctionStarter, customWidgetStarter, generate } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/dart.ts';
const require = createRequire(import.meta.url);
const { makeFlutterBuilder } = require('/Users/cloudnow/WORK/VibeForge/desktop/flutter-builder.cjs');
const root = process.argv[2];
const builder = makeFlutterBuilder();
const call = async (request: object) => { const result = await builder.handle(request); if (result.error) throw new Error(result.error); return result.data; };
let n = 0; const id = () => `w${++n}`;
const widget = { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String' as const, initial: '' }, { name: 'price', type: 'double' as const, initial: 0 }] };
const action = { id: 'quote', name: 'fetchQuote', file: 'custom/quote_actions.dart', returns: 'String' as const, params: [{ name: 'symbol', type: 'String' as const, initial: '' }] };
const label = { id: 'label', name: 'changeLabel', file: 'custom/change_functions.dart', returns: 'String' as const, params: [{ name: 'change', type: 'double' as const, initial: 0 }] };
const color = { id: 'color', name: 'changeColor', file: 'custom/change_functions.dart', returns: 'Color' as const, params: [{ name: 'change', type: 'double' as const, initial: 0 }] };
let d = createDocument('Hybrid', id); n = 100;
const col = d.widgets[d.pages[0].rootId].children[0];
d = applyOperations(d, [
  { type: 'setCustomWidget', custom: widget }, { type: 'setCustomAction', custom: action },
  { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: col, props: { text: 'Watchlist' } },
  { type: 'addWidget', id: 'placed', widgetType: 'CustomWidget', parentId: col, props: { custom: 'ticker', height: 56 } },
  { type: 'setComponentArg', id: 'placed', param: 'symbol', value: { literal: 'MSFT' } },
  { type: 'setComponentArg', id: 'placed', param: 'price', value: { literal: 152.87 } },
  { type: 'addWidget', id: 'quoteButton', widgetType: 'Button', parentId: col, props: { label: 'Get quote' } },
  { type: 'setActions', id: 'quoteButton', trigger: 'onTap', actions: [
    { type: 'customAction', action: 'quote', args: { symbol: { literal: 'MSFT' } }, output: 'quoteText' },
    { type: 'snackBar', message: { output: 'quoteText' } },
  ] },
  // Custom functions: the page keeps a change label and colour; a button fills both from the developer's functions.
  { type: 'setCustomFunction', custom: label }, { type: 'setCustomFunction', custom: color },
  { type: 'addVariable', scope: 'page', pageId: d.pages[0].id, variable: { name: 'changeText', type: 'String', initial: 'No change yet' } },
  { type: 'addVariable', scope: 'page', pageId: d.pages[0].id, variable: { name: 'changeTint', type: 'Color', initial: '#6B7280' } },
  { type: 'addWidget', id: 'change', widgetType: 'Text', parentId: col, props: { text: 'No change yet' } },
  { type: 'setBinding', id: 'change', prop: 'text', ref: { scope: 'page', name: 'changeText' } },
  { type: 'setBinding', id: 'change', prop: 'color', ref: { scope: 'page', name: 'changeTint' } },
  { type: 'addWidget', id: 'changeButton', widgetType: 'Button', parentId: col, props: { label: 'Show change' } },
  { type: 'setActions', id: 'changeButton', trigger: 'onTap', actions: [
    { type: 'updateState', target: { scope: 'page', name: 'changeText' }, operation: 'set', value: { function: 'label', args: { change: { literal: -1.25 } } } },
    { type: 'updateState', target: { scope: 'page', name: 'changeTint' }, operation: 'set', value: { function: 'color', args: { change: { literal: -1.25 } } } },
  ] },
] as never);
const before = createHash('sha256').update(fs.readFileSync(`${root}/lib/custom/stock_ticker.dart`)).digest('hex');
console.log('generate', JSON.stringify((await call({ action: 'generate', projectPath: root, files: generate(d) })).written));
console.log('action starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: action.file, content: customActionStarter(action) })));
console.log('widget starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: widget.file, content: customWidgetStarter(widget) })));
console.log('function starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: label.file, content: customFunctionStarter(label) })));
console.log('ticker unchanged', before === createHash('sha256').update(fs.readFileSync(`${root}/lib/custom/stock_ticker.dart`)).digest('hex'));
console.log('status', JSON.stringify(await call({ action: 'customStatus', projectPath: root, widgets: [{ kind: 'function', name: 'fetchQuote', file: action.file, params: ['symbol'] }, { name: 'StockTicker', file: widget.file, params: ['symbol', 'price'] }, { kind: 'pure', name: 'changeLabel', file: label.file, params: ['change'] }, { kind: 'pure', name: 'changeColor', file: color.file, params: ['change'] }] })));
