// ACC-0002C hybrid run: Builder UI + developer-owned Dart, regenerated without touching the developer's files.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/model.ts';
import { customWidgetStarter, entryPoint, generate } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/dart.ts';
const require = createRequire(import.meta.url);
const { makeFlutterBuilder } = require('/Users/cloudnow/WORK/VibeForge/desktop/flutter-builder.cjs');
const root = process.argv[2]; const step = process.argv[3];
const builder = makeFlutterBuilder();
const call = async (request: object) => { const result = await builder.handle(request); if (result.error) throw new Error(result.error); return result.data; };
let n = 0; const id = () => `w${++n}`;
const custom = { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String' as const, initial: '' }, { name: 'price', type: 'double' as const, initial: 0 }] };
const docFor = (symbol: string) => {
  const d = createDocument('Hybrid', id); n = 100;
  const col = d.widgets[d.pages[0].rootId].children[0];
  return applyOperations(d, [
    { type: 'setCustomWidget', custom },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: col, props: { text: 'Watchlist' } },
    { type: 'addWidget', id: 'placed', widgetType: 'CustomWidget', parentId: col, props: { custom: 'ticker', height: 56 } },
    { type: 'setComponentArg', id: 'placed', param: 'symbol', value: { literal: symbol } },
    { type: 'setComponentArg', id: 'placed', param: 'price', value: { literal: 152.87 } },
  ]);
};
const hash = (file: string) => createHash('sha256').update(fs.readFileSync(`${root}/${file}`)).digest('hex');
if (step === 'first') {
  const d = docFor('AAPL');
  console.log('generate', JSON.stringify(await call({ action: 'generate', projectPath: root, files: generate(d) })).slice(0, 200));
  console.log('starter', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: custom.file, content: customWidgetStarter(custom) })));
  await call({ action: 'useEntry', projectPath: root, content: entryPoint() }).catch((e: Error) => console.log('entry', e.message));
} else {
  const before = { ticker: hash('lib/custom/stock_ticker.dart'), format: hash('lib/custom/price_format.dart') };
  const d = docFor('MSFT');   // the Builder edit: a managed property changes
  console.log('regenerate', JSON.stringify(await call({ action: 'generate', projectPath: root, files: generate(d) })).slice(0, 300));
  console.log('starter again', JSON.stringify(await call({ action: 'createCustomFile', projectPath: root, file: custom.file, content: customWidgetStarter(custom) })));
  const after = { ticker: hash('lib/custom/stock_ticker.dart'), format: hash('lib/custom/price_format.dart') };
  console.log('developer files unchanged:', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
}
