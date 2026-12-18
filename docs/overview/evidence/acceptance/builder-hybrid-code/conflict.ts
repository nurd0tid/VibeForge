import { createRequire } from 'node:module';
import fs from 'node:fs';
import { applyOperations, createDocument } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/model.ts';
import { generate } from '/Users/cloudnow/WORK/VibeForge/src/lib/flutter-builder/dart.ts';
const require = createRequire(import.meta.url);
const { makeFlutterBuilder } = require('/Users/cloudnow/WORK/VibeForge/desktop/flutter-builder.cjs');
const root = process.argv[2];
let n = 0; const id = () => `w${++n}`;
let d = createDocument('Hybrid', id); n = 100;
const col = d.widgets[d.pages[0].rootId].children[0];
d = applyOperations(d, [
  { type: 'setCustomWidget', custom: { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String', initial: '' }, { name: 'price', type: 'double', initial: 0 }] } },
  { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: col, props: { text: 'Watchlist' } },
  { type: 'addWidget', id: 'placed', widgetType: 'CustomWidget', parentId: col, props: { custom: 'ticker', height: 56 } },
  { type: 'setComponentArg', id: 'placed', param: 'symbol', value: { literal: 'GOOG' } },
]);
const builder = makeFlutterBuilder();
const first = await builder.handle({ action: 'generate', projectPath: root, files: generate(d) });
console.log('without consent:', JSON.stringify(first.data ?? first));
console.log('manual edit kept:', fs.readFileSync(`${root}/lib/vibeforge/pages/home_page.dart`, 'utf8').includes('My watchlist'));
const second = await builder.handle({ action: 'generate', projectPath: root, files: generate(d), overwrite: ['lib/vibeforge/pages/home_page.dart'] });
console.log('with consent:', JSON.stringify(second.data ?? second).slice(0, 300));
console.log('backups:', fs.readdirSync(`${root}/.vibeforge`, { recursive: true }).filter((f) => String(f).includes('backup')).slice(0, 5));
