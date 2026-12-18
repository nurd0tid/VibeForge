// ACC-0002C / FF-CODE-0003: a Builder button runs a developer-written async action and shows its result.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/model.ts';
import { customActionStarter, customWidgetStarter, generate } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/dart.ts';
const require = createRequire(import.meta.url);
const { makeFlutterBuilder } = require('/Users/cloudnow/WORK/VibeForge/desktop/flutter-builder.cjs');
const root = process.argv[2];
const builder = makeFlutterBuilder();
const call = async (request: object) => { const result = await builder.handle(request); if (result.error) throw new Error(result.error); return result.data; };
let n = 0; const id = () => `w${++n}`;
const widget = { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String' as const, initial: '' }, { name: 'price', type: 'double' as const, initial: 0 }] };
const action = { id: 'quote', name: 'fetchQuote', file: 'custom/quote_actions.dart', returns: 'String' as const, params: [{ name: 'symbol', type: 'String' as const, initial: '' }] };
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
]);
const before = createHash('sha256').update(fs.readFileSync(`${root}/lib/custom/stock_ticker.dart`)).digest('hex');
console.log('generate', JSON.stringify((await call({ action: 'generate', projectPath: root, files: generate(d) })).written));
console.log('action starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: action.file, content: customActionStarter(action) })));
console.log('widget starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: widget.file, content: customWidgetStarter(widget) })));
console.log('ticker unchanged', before === createHash('sha256').update(fs.readFileSync(`${root}/lib/custom/stock_ticker.dart`)).digest('hex'));
console.log('status', JSON.stringify(await call({ action: 'customStatus', projectPath: root, widgets: [{ kind: 'function', name: 'fetchQuote', file: action.file, params: ['symbol'] }, { name: 'StockTicker', file: widget.file, params: ['symbol', 'price'] }] })));
