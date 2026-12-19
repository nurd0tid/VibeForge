// Captures the Flutter Builder reference editor states (Stage 1 of the product experience correction) in the real Electron window.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-builder-states.mjs <screenshot-directory>
// Needs a Flutter SDK on PATH (or FLUTTER). Every step goes through the user interface; the states are:
//   04 empty mobile page with the widget catalog, 05 device selector open, 06 populated widget tree,
//   07 selected widget with its properties, 08 the app running in the integrated Flutter Web preview.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = path.resolve(process.argv[2] ?? 'editor-states');
await fs.mkdir(shots, { recursive: true });
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-states-'));
const project = path.join(workspace, 'finance_states');
const created = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.states', '--platforms', 'web', '--project-name', 'finance_states', project], { encoding: 'utf8', ...flutterOptions });
if (created.status !== 0) throw new Error(`flutter create failed\n${created.stderr}`);
const documentPath = path.join(project, '.vibeforge', 'builder', 'app.vfapp.json');
const saved = async () => JSON.parse(await fs.readFile(documentPath, 'utf8'));
async function waitForDocument(predicate, label) {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    const document = await saved().catch(() => undefined);
    if (document && predicate(document)) return document;
    await delay(100);
  }
  throw new Error(`Saved app did not reach: ${label}`);
}
const ofType = (doc, type) => Object.entries(doc.widgets).filter(([, widget]) => widget.type === type).map(([id]) => id);

await journeys('Flutter Builder editor states', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  const row = async (id) => click(await center(`[data-widget-row="${id}"] button[data-row-label]`));
  const add = async (query, widgetType) => {
    const before = new Set(ofType(await saved(), widgetType));
    await click(await center('[aria-label="Search widgets"]'));
    await replaceFocused(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${JSON.stringify(query)}`, `${query} ranked first`);
    await press('Enter');
    const doc = await waitForDocument((d) => ofType(d, widgetType).length === before.size + 1, `${widgetType} added`);
    await idle();
    return ofType(doc, widgetType).find((id) => !before.has(id));
  };
  const fill = async (label, value) => {
    await click(await center(`[aria-label="${label}"]`));
    await replaceFocused(value);
    await press('Enter');
  };
  // Multi-line text commits when the field loses focus.
  const fillText = async (value) => {
    await click(await center('textarea[aria-label="Text"]'));
    await replaceFocused(value);
    await click(await center('header h1'));
  };

  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Finance');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
  let doc = await waitForDocument((d) => d.pages.length === 1, 'created app');
  const column = ofType(doc, 'Column')[0];
  // Empty the page: remove the starter Text so the page body is the drop target.
  await row(ofType(doc, 'Text')[0]);
  await press('Backspace');
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 0, 'empty page');
  await idle();
  await row(column);
  await click(await center('[data-reveal-tab="rail-widgets"]'));
  await waitFor(`!!document.querySelector('[data-empty-body]') && !document.querySelector('[data-reveal-panel="rail-widgets"]').hidden`, 'empty page with catalog');
  await screenshot('04-builder-empty-catalog');
  pass('an empty mobile page shows the drop target, with the widget catalog open');

  await click(await center('[aria-label="Canvas device preset"]'));
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Device presets"]')`, 'device presets');
  await type('');
  await screenshot('05-builder-device-selector');
  // Choosing a preset resizes the canvas to its logical size; a custom size is validated before Apply.
  const preset = await evaluate(`(() => { const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.querySelector('span span')?.textContent === 'iPhone 14 Pro'); option.scrollIntoView({ block: 'nearest' }); const r = option.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(preset);
  await waitFor(`document.querySelector('[data-canvas-width]')?.dataset.canvasWidth === '393' && document.querySelector('[data-device-screen]')?.dataset.deviceScreen === 'iphone-14-pro'`, 'iPhone 14 Pro canvas');
  await click(await center('[aria-label="Canvas device preset"]'));
  await click(await center('[aria-label="Custom width"]'));
  await replaceFocused('100');
  await click(await centerOfText('[role="dialog"] button', 'Apply'));
  await waitFor(`document.querySelector('[role="dialog"][aria-label="Device presets"] [role="alert"]')?.textContent.includes('Width must be')`, 'custom size refused');
  await press('Escape');
  await click(await center('[aria-label="Landscape orientation"]'));
  await waitFor(`document.querySelector('[data-canvas-width]')?.dataset.canvasWidth === '852'`, 'landscape');
  await click(await center('[aria-label="Landscape orientation"]'));
  await waitFor(`document.querySelector('[data-canvas-width]')?.dataset.canvasWidth === '393'`, 'portrait');
  pass('the device selector lists presets with physical and logical sizes, applies a preset, refuses an invalid custom size, and rotates');

  // A small portfolio header, built through the catalog and inspector only.
  await row(column);
  const heading = await add('Text', 'Text');
  await fillText('Portfolio');
  await waitForDocument((d) => d.widgets[heading]?.props.text === 'Portfolio', 'heading text');
  await idle();
  const card = await add('Container', 'Container');
  await fill('Widget name', 'BalanceCard');
  await waitForDocument((d) => d.widgets[card]?.name === 'BalanceCard', 'card named');
  await idle();
  const cardRow = await add('Row', 'Row');
  await add('Icon', 'Icon');
  const value = await add('Text', 'Text');
  await fillText('$24,562.00');
  await waitForDocument((d) => d.widgets[value]?.props.text === '$24,562.00', 'balance text');
  await idle();
  await row(column);
  const button = await add('Button', 'Button');
  await fill('Widget name', 'InvestButton');
  doc = await waitForDocument((d) => d.widgets[button]?.name === 'InvestButton', 'button named');
  await idle();
  await fill('Label', 'Invest now');
  doc = await waitForDocument((d) => d.widgets[button]?.props.label === 'Invest now', 'button label');
  await idle();
  assert.equal(doc.widgets[cardRow].children.length, 2);
  await click(await center('[data-reveal-tab="rail-tree"]'));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((r) => r.textContent.includes('BalanceCard'))`, 'named tree row');
  await row(card);
  await screenshot('06-builder-widget-tree');
  pass('a populated page shows its hierarchy with names, icons and nesting');

  await row(button);
  await waitFor(`document.querySelector('[data-selection-label]')?.textContent.includes('InvestButton') && document.querySelector('[aria-label="Widget name"]')?.value === 'InvestButton'`, 'selection label and inspector');
  await click(await center('[aria-label="Opacity"]'));
  await replaceFocused('0.9');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[button]?.opacity === 0.9, 'opacity');
  await idle();
  await screenshot('07-builder-selected-properties');
  pass('a selected widget shows its canvas label, name, tabs, sections, visibility and opacity, and edits persist');

  await click(await centerOfText('header button', 'Use as app entry'));
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('lib/main.dart')`, 'entry point');
  await click(await centerOfText('header button', 'Generate Dart'));
  await waitFor(`!!document.querySelector('[role="status"]')?.textContent.includes('Wrote')`, 'generated');
  await click(await centerOfText('header button', 'Run'));
  await waitFor(`!document.getElementById('flutter-surface-web')?.hidden && !!document.querySelector('#flutter-surface-web button')`, 'web surface');
  await evaluate(`([...document.querySelectorAll('#flutter-surface-web button')].find((b) => b.textContent.includes('Run web preview'))?.click(), true)`);
  await waitFor(`!!document.querySelector('#flutter-surface-web webview')?.getAttribute('src')`, 'running preview', 300000);
  const guest = await driver.attach((target) => target.type === 'webview', 60000);
  await guest.waitFor(`!!document.querySelector('flt-glass-pane, flutter-view, flt-semantics-host')`, 'Flutter view', 120000);
  await delay(4000);
  await screenshot('08-builder-web-preview');
  pass('Run opens the integrated Flutter Web preview with the generated app');
}, async () => {
  await fs.rm(workspace, { recursive: true, force: true }).catch(() => {});
});
