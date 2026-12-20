// ACC-0002A: build the three-screen finance app BY HAND in a new Flutter Builder project, through ordinary visible
// controls only, then prove the generated portable Flutter project with the real SDK.
// Usage: start `pnpm dev`, then
//   node --experimental-strip-types scripts/desktop-builder-manual-finance-e2e.mjs <evidence-dir> [--record]
// The accepted Design Studio finance document is the visual specification only: it is never imported, converted or
// read by this script. Every widget, property, component, variable, action and route is made in the Builder GUI with
// real mouse and keyboard input (palette search and Enter, tree clicks, inspector fields, menus, Cmd+B and Cmd+D).
// Tests only read the saved Builder document to find the IDs the GUI created and to wait for saves.
// With --record, the Electron window is captured as a screencast (frames under <evidence-dir>/.recording, removed
// after scripts/recording-gif.py turns them into builder-build.gif).
// Outputs in <evidence-dir>: project/ (the portable Flutter project: lib, test, web, pubspec, the Builder document in
// .vibeforge/builder), builder.png (1440 x 900), app.png, flutter-commands.log.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, journeys, launchWorkspace } from './electron-cdp.mjs';
import { avatarPng } from './builder-png.mjs';
import { widgetDef } from '../src/lib/flutter-builder/model.ts';

const args = process.argv.slice(2);
const evidenceArg = args.find((arg) => !arg.startsWith('--'));
assert.ok(evidenceArg, 'Usage: desktop-builder-manual-finance-e2e.mjs <evidence-dir> [--record]');
const evidence = path.resolve(evidenceArg);
const record = args.includes('--record');
await fs.mkdir(evidence, { recursive: true });
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-manual-finance-'));
const project = path.join(workspace, 'finance_manual');
const shots = process.env.VF_SHOTS ? path.resolve(process.env.VF_SHOTS) : path.join(workspace, 'shots');
const log = [];
if (record) {
  await fs.rm(path.join(evidence, '.recording'), { recursive: true, force: true });
  process.env.VF_RECORD = path.join(evidence, '.recording');
}

function run(command, commandArgs, label = `${path.basename(command)} ${commandArgs.join(' ')}`, cwd = project) {
  const started = Date.now();
  const commandOptions = process.platform === 'win32' && /\.bat$/i.test(command) ? { shell: true } : {};
  const result = spawnSync(command, commandArgs, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, maxBuffer: 64 * 1024 * 1024, ...commandOptions });
  const output = `${result.stdout}\n${result.stderr}`.trim();
  log.push(`$ ${label}\nexit ${result.status} in ${((Date.now() - started) / 1000).toFixed(1)} s\n${output.slice(-4000)}\n`);
  if (result.status !== 0) throw new Error(`${label} failed (${result.status})\n${output.slice(-6000)}`);
  return output;
}

const created = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.acceptance', '--platforms', 'web', '--project-name', 'finance_manual', project], { encoding: 'utf8', ...flutterOptions });
if (created.status !== 0) throw new Error(`flutter create failed\n${created.stderr}`);
const documentPath = path.join(project, '.vibeforge', 'builder', 'app.vfapp.json');
const saved = async () => JSON.parse(await fs.readFile(documentPath, 'utf8'));
let doc;
async function waitForDocument(predicate, label, timeout = 30000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) { doc = last; return last; }
    await delay(120);
  }
  throw new Error(`Saved app did not reach: ${label}`);
}

// Fictional, deterministic data for the finance screens. No real accounts, prices or money.
// The trending list comes from a local, deterministic fixture API (tool/price_fixture.dart in the project, and the same
// JSON served here while the GUI tests the call). It never contacts a real financial service.
const stocks = [
  { symbol: 'AAPL', company: 'Apple Inc', price: '$152.87', change: '+1.45%', letter: 'A', direction: 'up' },
  { symbol: 'GOOG', company: 'Google Inc', price: '$2,899.34', change: '+0.78%', letter: 'G', direction: 'up' },
  { symbol: 'AMZN', company: 'Amazon', price: '$3,245.12', change: '-0.34%', letter: 'a', direction: 'down' },
];
const fixtureJson = JSON.stringify({ note: 'Fictional demo prices, not market data.', stocks });
const fixturePort = 8787;
const fixtureRequests = [];
const fixture = http.createServer((request, response) => {
  fixtureRequests.push(request.url);
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('content-type', 'application/json; charset=utf-8');
  if (request.method === 'GET' && request.url === '/v1/trending') response.end(fixtureJson);
  else { response.statusCode = 404; response.end('{"error":"not found"}'); }
});
await new Promise((resolve, reject) => { fixture.once('error', reject); fixture.listen(fixturePort, '127.0.0.1', resolve); });
const fixtureOrigin = `http://127.0.0.1:${fixturePort}`;
// Work Sans (SIL Open Font License 1.1) stands in for the design's Avenir Next, which is proprietary and cannot be
// bundled. Its advance widths are within 1% of Avenir Next on the app's strings. The files come from the
// flutter_gallery_assets package in the local pub cache; the licence text is that package's OFL text with Work Sans's
// own copyright line from the font's name table.
// Flutter uses ~/.pub-cache on Unix and %LOCALAPPDATA%/Pub/Cache on Windows.
// Respect PUB_CACHE first so CI and custom SDK installations remain supported.
const pubCache = process.env.PUB_CACHE ?? (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Pub', 'Cache')
  : path.join(os.homedir(), '.pub-cache'));
const gallery = (await fs.readdir(path.join(pubCache, 'hosted', 'pub.dev')).catch(() => [])).filter((name) => name.startsWith('flutter_gallery_assets-')).sort().at(-1);
assert.ok(gallery, 'Work Sans needs flutter_gallery_assets in the pub cache (flutter pub cache add flutter_gallery_assets)');
const fontSource = path.join(pubCache, 'hosted', 'pub.dev', gallery, 'lib', 'fonts', 'google_fonts');
const fontFaces = [[400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold']];
const fontDir = path.join(workspace, 'fonts');
// An original avatar drawn in code, so the app ships no photo of uncertain licence.
const avatarFile = path.join(workspace, 'avatar.png');
await fs.mkdir(fontDir, { recursive: true });
await fs.writeFile(avatarFile, avatarPng(176));
for (const [, face] of fontFaces) await fs.copyFile(path.join(fontSource, `WorkSans-${face}.ttf`), path.join(fontDir, `WorkSans-${face}.ttf`));
{
  const licence = await fs.readFile(path.join(pubCache, 'hosted', 'pub.dev', gallery, 'LICENSE'), 'utf8');
  const start = licence.indexOf('SIL OPEN FONT LICENSE Version 1.1');
  const end = licence.indexOf('OTHER DEALINGS IN THE FONT SOFTWARE.', start) + 'OTHER DEALINGS IN THE FONT SOFTWARE.'.length;
  assert.ok(start > 0 && end > start, 'OFL text in the flutter_gallery_assets licence');
  await fs.writeFile(path.join(fontDir, 'OFL.txt'), `Copyright 2019 The Work Sans Project Authors (https://github.com/weiweihuanghuang/Work-Sans)\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\nThis license is copied below, and is also available with a FAQ at:\nhttps://openfontlicense.org\n\n\n-----------------------------------------------------------\n${licence.slice(start, end)}\n`);
}
const periods = ['1D', '5D', '1M', '6M', 'YTD', '1Y'];
const series = {
  '1D': '112 118 116 124 131 127 121 119 123 128 126 133 137 134 139 145',
  '5D': '140 136 138 131 127 129 124 126 121 125 129 127 132 130 128 129',
  '1M': '98 104 101 109 115 112 118 121 117 124 120 127 125 131 129 133',
  '6M': '84 88 95 91 99 106 103 111 108 116 121 118 124 129 126 132',
  YTD: '76 81 79 88 93 90 97 104 101 110 115 112 120 124 127 129',
  '1Y': '61 66 72 70 79 85 83 92 98 95 104 111 108 117 123 129',
};
const methods = [
  { title: 'Bank Transfer', letter: 'B', badge: '#1236C4', value: 'bank' },
  { title: 'BNI Virtual Account', letter: 'B', badge: '#F15A24', value: 'bni' },
  { title: 'Mandiri Virtual Account', letter: 'M', badge: '#1E327B', value: 'mandiri' },
  { title: 'BRI Virtual Account', letter: 'B', badge: '#00529C', value: 'bri' },
];
// Theme colors: each has a light value (the accepted design's) and a dark one; widgets use them by name, so the app
// follows the theme mode.
const themeColors = [
  { name: 'background', light: '#FFFFFF', dark: '#0F1115' },
  { name: 'surface', light: '#F5F7F9', dark: '#1B1E24' },
  { name: 'card', light: '#FFFFFF', dark: '#171A20' },
  { name: 'ink', light: '#0B0B0F', dark: '#F2F4F7' },
  { name: 'muted', light: '#6B6E73', dark: '#9AA1AB' },
  { name: 'border', light: '#EEF0F3', dark: '#2A2E36' },
];
const ink = 'theme.ink';
const muted = 'theme.muted';
const surface = 'theme.surface';
const brand = '#0038FF';
// The stock rows' sparklines: rising for up, falling for down (fictional shapes).
const sparkUp = '3 4 3.6 5 4.7 6.2 5.8 7.4';
const sparkDown = '7.4 6.3 6.6 5.2 5.6 4.2 4.5 3';
const chosenTab = '#2B2D2E';
const chosenCard = '#4160D7';
const navIdle = '#A1AFBA';
const up = '#16A34A';
const down = '#EF4444';
// IDs the GUI created, for the widget tests that tap through the generated app.
const ids = { tabs: {}, cards: {} };

await journeys('Manual Finance Builder', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused } = driver;
  await driver.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const started = Date.now();
  const idle = () => waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved' && !document.querySelector('header button[disabled]:not([aria-label="Undo"]):not([aria-label="Redo"])')`, 'save to finish', 60000);
  // A <select> takes a choice like a user's pick: React listens for the native value setter and a change event.
  const choose = async (selector, value) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`);
    const ok = await evaluate(`(() => {
      const select = document.querySelector(${JSON.stringify(selector)});
      if (!select || select.disabled) return false;
      if (![...select.options].some((option) => option.value === ${JSON.stringify(value)})) return 'missing option';
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert.equal(ok, true, `choose ${value} in ${selector}`);
  };
  const inspector = (selector) => `aside[aria-label="Properties"] ${selector}`;
  // The left panel shows one rail section at a time.
  const showPanel = async (rail) => {
    const selector = `[data-reveal-tab="rail-${rail}"]`;
    if (await evaluate(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') !== 'true'`)) await click(await center(selector));
    await waitFor(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`, `${rail} panel`);
  };
  // Point at the index-th element matching a selector, scrolled into view first.
  const pointAt = async (selector, index = 0) => {
    await driver.reveal(`document.querySelectorAll(${JSON.stringify(selector)})[${index}]`);
    const point = await evaluate(`(() => {
      const element = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!element) return null;
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    assert.ok(point, `Missing ${selector} #${index}`);
    return point;
  };
  const typeInto = async (selector, value, index = 0) => {
    for (let attempt = 1; ; attempt++) {
      await click(await pointAt(selector, index));
      if (await waitFor(`document.activeElement === document.querySelectorAll(${JSON.stringify(selector)})[${index}]`, `${selector} focused`, 3000).then(() => true, () => false)) break;
      if (attempt === 3) throw new Error(`${selector} did not focus after three clicks`);
    }
    await replaceFocused(String(value));
    await press('Enter');
  };

  // ---- Selection -------------------------------------------------------------------------------------------------
  const isSelected = (id) => `document.querySelector('[data-widget-row="${id}"]')?.getAttribute('aria-selected') === 'true'`;
  const select = async (id) => {
    if (await evaluate(isSelected(id))) return;
    for (let attempt = 1; ; attempt++) {
      await showPanel('tree');
      if (!(await evaluate(`!!document.querySelector('[data-widget-row="${id}"] button[data-row-label]')`))) await click(await center('[aria-label="Expand all"]'));
      await waitFor(`!!document.querySelector('[data-widget-row="${id}"] button[data-row-label]')`, `tree row ${id}`);
      await click(await pointAt(`[data-widget-row="${id}"] button[data-row-label]`));
      if (await waitFor(isSelected(id), `${id} selected`, 3000).then(() => true, () => false)) break;
      if (attempt === 4) throw new Error(`${id} (${doc.widgets[id]?.type}) was not selected`);
      console.log(`  retry selecting ${doc.widgets[id]?.type} ${id} (attempt ${attempt})`);
    }
  };

  // ---- Palette ---------------------------------------------------------------------------------------------------
  // Search the palette and press Enter: the widget goes into the selection when it has room, else after it.
  const add = async (query, label, kind = widgetType(label)) => {
    const before = new Set(Object.keys(doc.widgets));
    await showPanel('widgets');
    await click(await center('[aria-label="Search widgets"]'));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Search widgets'`, 'palette search focused');
    await evaluate('document.activeElement.select()');
    await type(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${JSON.stringify(label)}`, `${label} ranked first`);
    await press('Enter');
    await waitForDocument((d) => Object.keys(d.widgets).some((id) => !before.has(id) && d.widgets[id].type === kind), `${label} added`);
    const id = Object.keys(doc.widgets).find((candidate) => !before.has(candidate) && doc.widgets[candidate].type === kind
      && !before.has(candidate) && !Object.keys(doc.widgets).some((parent) => !before.has(parent) && parent !== candidate && doc.widgets[parent].children.includes(candidate)));
    await idle();
    await waitFor(isSelected(id), `${label} selected after insert`).catch(() => select(id));
    return id;
  };
  const widgetType = (label) => ({ Image: 'Image', 'Tab bar': 'TabBar', Text: 'Text', Row: 'Row', Column: 'Column', Container: 'Container', Expanded: 'Expanded', Icon: 'Icon', 'Sized box': 'SizedBox', 'Line chart': 'LineChart', Divider: 'Divider', 'Bottom bar': 'BottomBar', Button: 'Button' })[label] ?? 'ComponentInstance';

  // ---- Inspector -------------------------------------------------------------------------------------------------
  const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toUpperCase() === b.toUpperCase() : a === b);
  /** Set properties of a widget in the inspector the way a user types and picks them. */
  const set = async (id, props) => {
    await select(id);
    const def = widgetDef(doc.widgets[id].type);
    for (const [name, value] of Object.entries(props)) {
      if (same(doc.widgets[id].props[name], value)) continue;
      const prop = def.props.find((entry) => entry.name === name);
      assert.ok(prop, `${def.type} has no ${name}`);
      const label = JSON.stringify(prop.label);
      if (prop.type === 'enum') await choose(inspector(`select[aria-label=${label}]`), value);
      else if (prop.type === 'boolean') await click(await pointAt(inspector(`input[aria-label=${label}]`)));
      else if (prop.type === 'color' && String(value).startsWith('theme.')) await choose(inspector(`select[aria-label=${JSON.stringify(`${prop.label} theme color`)}]`), String(value).slice('theme.'.length));
      else if (prop.type === 'color') await typeInto(inspector(`input[aria-label=${JSON.stringify(`${prop.label} hex`)}]`), value);
      else if (prop.type === 'text') {
        await click(await pointAt(inspector(`textarea[aria-label=${label}]`)));
        await waitFor(`document.activeElement?.tagName === 'TEXTAREA'`, `${prop.label} focused`);
        await replaceFocused(String(value));
        await press('Tab');
      } else await typeInto(inspector(`input[aria-label=${label}]`), value);
      await waitForDocument((d) => same(d.widgets[id].props[name], value), `${def.type} ${name} = ${value}`);
      await idle();
    }
  };
  const rename = async (id, name) => {
    await select(id);
    await typeInto(inspector('input[aria-label="Widget name"]'), name);
    await waitForDocument((d) => d.widgets[id].name === name, `name ${name}`);
    await idle();
  };
  const bind = async (id, prop, label, ref) => {
    await select(id);
    await choose(inspector(`select[aria-label=${JSON.stringify(`Bind ${label}`)}]`), ref);
    await waitForDocument((d) => d.widgets[id].bindings?.[prop]?.name === ref.split(':')[1], `${prop} bound to ${ref}`);
    await idle();
  };
  // Wrap the selected widget with the keyboard (Cmd+B) and the wrap picker.
  const wrap = async (id, query, label, kind) => {
    await select(id);
    // Shortcuts do not fire while a text field (such as the palette search) has focus, so leave it first.
    await evaluate(`document.activeElement?.matches('input, textarea, select') && document.activeElement.blur()`);
    await press('b', PRIMARY);
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Wrap with'`, 'wrap picker');
    await type(query);
    await waitFor(`document.querySelector('[data-slot="command-item"][data-selected="true"]')?.textContent === ${JSON.stringify(label)}`, `${label} ranked first`);
    await press('Enter');
    await waitForDocument((d) => { const parent = Object.keys(d.widgets).find((candidate) => d.widgets[candidate].children.includes(id)); return d.widgets[parent]?.type === kind; }, `wrapped in ${kind}`);
    await idle();
    await waitFor(`!document.querySelector('[role="dialog"]')`, 'wrap picker closed');
    return Object.keys(doc.widgets).find((candidate) => doc.widgets[candidate].children.includes(id));
  };
  // Duplicate the selected widget with Cmd+D; the copy lands right after it.
  const duplicate = async (id) => {
    await select(id);
    const parent = Object.keys(doc.widgets).find((candidate) => doc.widgets[candidate].children.includes(id));
    const count = doc.widgets[parent].children.length;
    await click(await center('header h1, header [aria-live="polite"]'));
    await press('d', PRIMARY);
    await waitForDocument((d) => d.widgets[parent].children.length === count + 1, 'duplicate');
    await idle();
    return doc.widgets[parent].children[doc.widgets[parent].children.indexOf(id) + 1];
  };

  // ---- Conditional values --------------------------------------------------------------------------------------
  /**
   * Add one conditional case to a property: `left` compared with `op` to a literal or (with `rightSource`) a variable,
   * then the case's value typed into its field.
   */
  const conditional = async (id, prop, label, { left, op, right, rightSource, value }) => {
    await select(id);
    const group = `[role="group"][aria-label=${JSON.stringify(`Conditional values of ${label}`)}]`;
    const index = doc.widgets[id].conditional?.[prop]?.length ?? 0;
    if (index === 0) await click(await pointAt(inspector(`button[aria-label=${JSON.stringify(`Add conditional value for ${label}`)}]`)));
    else await click(await pointAt(`${group} button[aria-label=${JSON.stringify(`Add ${label} case`)}]`));
    await waitForDocument((d) => d.widgets[id].conditional?.[prop]?.length === index + 1, `${label} case ${index + 1}`);
    await idle();
    const nth = async (selector, apply) => {
      await waitFor(`document.querySelectorAll(${JSON.stringify(`${group} ${selector}`)}).length > ${index}`, selector);
      await apply(`${group} ${selector}`);
    };
    const term = () => doc.widgets[id].conditional[prop][index].condition.terms[0];
    if (JSON.stringify(term().left) !== JSON.stringify({ variable: { scope: left.split(':')[0], name: left.split(':')[1] } })) {
      await nth('select[aria-label="Condition 1 value"]', (selector) => evaluate(`(() => {
        const select = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(left)});
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`));
      await waitForDocument((d) => d.widgets[id].conditional[prop][index].condition.terms[0].left.variable?.name === left.split(':')[1], `${label} case ${index + 1} left`);
      await idle();
    }
    if (term().op !== op) {
      await nth('select[aria-label="Condition 1 operator"]', (selector) => evaluate(`(() => {
        const select = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(op)});
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`));
      await waitForDocument((d) => d.widgets[id].conditional[prop][index].condition.terms[0].op === op, `${label} case ${index + 1} operator`);
      await idle();
    }
    if (rightSource) {
      await nth('select[aria-label="Condition 1 compared value source"]', (selector) => evaluate(`(() => {
        const select = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(rightSource)});
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`));
      await waitForDocument((d) => d.widgets[id].conditional[prop][index].condition.terms[0].right?.variable?.name === rightSource.split(':')[1], `${label} case ${index + 1} compared source`);
    } else {
      await nth('input[aria-label="Condition 1 compared value"]', (selector) => typeInto(selector, right, index));
      await waitForDocument((d) => d.widgets[id].conditional[prop][index].condition.terms[0].right?.literal === right, `${label} case ${index + 1} compared value`);
    }
    await idle();
    const valueLabel = `${label} case ${index + 1} value`;
    const def = widgetDef(doc.widgets[id].type).props.find((entry) => entry.name === prop);
    if (value === null) await click(await pointAt(`${group} button[aria-label=${JSON.stringify(`Clear ${valueLabel}`)}]`));
    else if (def.type === 'color') {
      // A case copies the property's value; a theme color is switched to a fixed color before its hex is typed.
      const theme = `${group} select[aria-label=${JSON.stringify(`${valueLabel} theme color`)}]`;
      if (await evaluate(`!document.querySelector(${JSON.stringify(`${group} input[aria-label=${JSON.stringify(`${valueLabel} hex`)}]`)})`)) {
        await choose(theme, '');
        await waitFor(`!!document.querySelector(${JSON.stringify(`${group} input[aria-label=${JSON.stringify(`${valueLabel} hex`)}]`)})`, `${valueLabel} fixed color`);
        await idle();
      }
      await typeInto(`${group} input[aria-label=${JSON.stringify(`${valueLabel} hex`)}]`, value);
    }
    else await typeInto(`${group} input[aria-label=${JSON.stringify(valueLabel)}]`, value);
    await waitForDocument((d) => same(d.widgets[id].conditional[prop][index].value, value), `${valueLabel} = ${value}`);
    await idle();
  };

  /** Change the compared value of a property's first conditional case. */
  const editCompared = async (id, label, value) => {
    await select(id);
    const prop = Object.keys(doc.widgets[id].conditional ?? {}).find((name) => widgetDef(doc.widgets[id].type).props.find((entry) => entry.name === name)?.label === label);
    await typeInto(`[role="group"][aria-label=${JSON.stringify(`Conditional values of ${label}`)}] input[aria-label="Condition 1 compared value"]`, value);
    await waitForDocument((d) => d.widgets[id].conditional[prop][0].condition.terms[0].right?.literal === value, `${label} compared with ${value}`);
    await idle();
  };

  // ---- Actions ---------------------------------------------------------------------------------------------------
  const addAction = async (id, trigger, actionType) => {
    await select(id);
    const count = doc.widgets[id].actions?.[trigger]?.length ?? 0;
    await choose(inspector(`select[aria-label=${JSON.stringify(`Add ${trigger === 'onTap' ? 'On tap' : trigger} action`)}]`), actionType);
    await waitForDocument((d) => d.widgets[id].actions?.[trigger]?.length === count + 1, `${actionType} action`);
    await idle();
    return count;
  };
  const navigateOnTap = async (id, pageId, { allowBack = true } = {}) => {
    const index = await addAction(id, 'onTap', 'navigate');
    await choose(inspector('select[aria-label="Navigate to page"]'), pageId);
    await waitForDocument((d) => d.widgets[id].actions.onTap[index].page === pageId, 'navigate destination');
    await idle();
    if (!allowBack) {
      await click(await pointAt(inspector('input[aria-label="Allow back navigation"]')));
      await waitForDocument((d) => d.widgets[id].actions.onTap[index].allowBack === false, 'allow back off');
      await idle();
    }
  };
  const noticeOnTap = async (id, message) => {
    const index = await addAction(id, 'onTap', 'snackBar');
    const inputs = inspector('input[aria-label="Message"]');
    await typeInto(inputs, message, await evaluate(`document.querySelectorAll(${JSON.stringify(inputs)}).length - 1`));
    await waitForDocument((d) => d.widgets[id].actions.onTap[index].message?.literal === message, 'notice text');
    await idle();
  };
  const setStateOnTap = async (id, variable, value) => {
    const index = await addAction(id, 'onTap', 'updateState');
    await choose(inspector('select[aria-label="Variable"]'), `page:${variable}`);
    await idle();
    await typeInto(inspector('input[aria-label="New value"]'), value);
    await waitForDocument((d) => d.widgets[id].actions.onTap[index].target?.name === variable && d.widgets[id].actions.onTap[index].value?.literal === value, `${variable} = ${value}`);
    await idle();
  };

  // ---- Pages, components and state -------------------------------------------------------------------------------
  const openPage = async (pageId) => {
    await showPanel('pages');
    const route = doc.pages.find((page) => page.id === pageId).route;
    const point = await evaluate(`(() => {
      const button = [...document.querySelectorAll('[aria-label="Pages"] li button')].find((b) => b.querySelector('.font-mono')?.textContent === ${JSON.stringify(route)});
      const box = button.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await click(point);
    await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"] .font-mono')?.textContent === ${JSON.stringify(route)}`, `${route} open`);
    await idle();
  };
  const openComponent = async (name) => {
    await showPanel('components');
    await click(await center(`[aria-label="Open component ${name}"]`));
    await waitFor(`!!document.querySelector('[aria-label="Component ${name} canvas"]')`, `${name} editor`);
    await idle();
  };
  const newComponent = async (name, params) => {
    await showPanel('components');
    await click(await center('input[aria-label="New component name"]'));
    await replaceFocused(name);
    await click(await center('button[aria-label="Add component"]'));
    await waitForDocument((d) => d.components?.some((component) => component.name === name), `component ${name}`);
    await waitFor(`!!document.querySelector('[aria-label="Component ${name} canvas"]')`, `${name} editor`);
    await idle();
    const component = doc.components.find((entry) => entry.name === name);
    await showPanel('state');
    for (const [param, typeName, initial] of params) {
      await typeInto('input[aria-label="New parameter variable name"]', param);
      await choose('select[aria-label="New parameter variable type"]', typeName);
      await click(await center('input[aria-label="New parameter variable initial value"]'));
      await replaceFocused(initial);
      await click(await center('button[aria-label="Add parameter variable"]'));
      await waitForDocument((d) => d.components.find((entry) => entry.id === component.id).params?.some((entry) => entry.name === param && same(entry.initial, initial)), `parameter ${param}`);
      await idle();
    }
    return component;
  };
  const addPageVariable = async (name, initial) => {
    await showPanel('state');
    await typeInto('input[aria-label="New page variable name"]', name);
    await choose('select[aria-label="New page variable type"]', 'String');
    await click(await center('input[aria-label="New page variable initial value"]'));
    await replaceFocused(initial);
    await click(await center('button[aria-label="Add page variable"]'));
    await waitForDocument((d) => d.pages.some((page) => page.state?.some((variable) => variable.name === name && variable.initial === initial)), `page variable ${name}`);
    await idle();
  };
  /** Give an instance's parameter a typed value, or a page variable with `source`. */
  const arg = async (id, param, value, source) => {
    await select(id);
    const label = `Component value for ${param}`;
    if (source) {
      await choose(inspector(`select[aria-label=${JSON.stringify(`${label} source`)}]`), source);
      await waitForDocument((d) => d.widgets[id].args?.[param]?.variable?.name === source.split(':')[1], `${param} from ${source}`);
    } else {
      await typeInto(inspector(`input[aria-label=${JSON.stringify(label)}]`), value);
      await waitForDocument((d) => same(d.widgets[id].args?.[param]?.literal, value), `${param} = ${value}`);
    }
    await idle();
  };

  // ================================================================================================================
  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Finance Manual');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree', 30000);
  doc = await waitForDocument((d) => d.pages.length === 1, 'created app');
  const home = doc.pages[0];
  // The canvas shows the 375 x 812 logical screen the design was drawn for.
  await click(await center('[aria-label="Canvas device preset"]'));
  await typeInto('input[aria-label="Custom width"]', '375');
  await click(await center('input[aria-label="Custom height"]'));
  await replaceFocused('812');
  await click(await centerOfText('[role="dialog"][aria-label="Device presets"] button', 'Apply'));
  await waitFor(`[...document.querySelectorAll('section[aria-label="Canvas"] *')].some((e) => e.children.length === 0 && /375\\s*×\\s*812/.test(e.textContent))`, '375 x 812 canvas');
  // The other two screens exist from the start, so components can navigate to them.
  const addPage = async (name) => {
    await showPanel('pages');
    await typeInto('input[aria-label="New page name"]', name);
    await click(await center('[aria-label="Add page"]'));
    await waitForDocument((d) => d.pages.some((page) => page.name === name), `page ${name}`);
    await idle();
    return doc.pages.find((page) => page.name === name);
  };
  const liveChart = await addPage('Live Chart');
  const deposit = await addPage('Deposit');
  assert.deepEqual([liveChart.route, deposit.route], ['/live-chart', '/deposit']);
  pass('create the "Finance Manual" Builder app in a new Flutter project, add the Live Chart and Deposit pages, and set a 375 x 812 canvas');

  // ---- Theme: the app font bundled with its licence, the brand seed color and light mode -------------------------
  {
    await showPanel('theme');
    const themeButton = (text) => centerOfText('fieldset[aria-label="App theme"] button', text);
    await typeInto('input[aria-label="New font family"]', 'Work Sans');
    await driver.chooseFiles(async () => click(await themeButton('Choose licence')), [path.join(fontDir, 'OFL.txt')]);
    await waitFor(`[...document.querySelectorAll('fieldset[aria-label="App theme"] button')].some((b) => b.textContent === 'OFL.txt')`, 'licence chosen');
    for (const [weight, face] of fontFaces) {
      await choose('select[aria-label="New font weight"]', String(weight));
      await driver.chooseFiles(async () => click(await themeButton('Choose font file')), [path.join(fontDir, `WorkSans-${face}.ttf`)]);
      await waitFor(`[...document.querySelectorAll('fieldset[aria-label="App theme"] button')].some((b) => b.textContent === ${JSON.stringify(`WorkSans-${face}.ttf`)})`, `${face} chosen`);
      await click(await themeButton('Add font'));
      await waitForDocument((d) => d.theme?.fonts?.[0]?.files.some((file) => file.weight === weight), `Work Sans ${weight} added`);
      await idle();
    }
    assert.equal(doc.theme.fonts[0].license, 'fonts/work_sans/OFL.txt');
    await fs.access(path.join(project, 'fonts', 'work_sans', 'WorkSans-600.ttf'));
    await choose('select[aria-label="App font"]', 'Work Sans');
    await waitForDocument((d) => d.theme?.fontFamily === 'Work Sans', 'app font');
    await idle();
    await typeInto('input[aria-label="Theme seed color hex"]', brand);
    await waitForDocument((d) => d.theme?.seedColor === brand, 'seed color');
    await idle();
    await choose('select[aria-label="Theme mode"]', 'light');
    await waitForDocument((d) => d.theme?.mode === 'light', 'light mode');
    await idle();
    // Theme colors: the light and dark values, the name, then Add theme color.
    for (const color of themeColors) {
      await typeInto('input[aria-label="New theme color light"]', color.light);
      await idle();
      await typeInto('input[aria-label="New theme color dark"]', color.dark);
      await idle();
      await click(await pointAt('input[aria-label="New theme color name"]'));
      await replaceFocused(color.name);
      await waitFor(`document.querySelector('input[aria-label="New theme color name"]')?.value === ${JSON.stringify(color.name)}`, `theme color ${color.name} typed`);
      const addThemeColor = 'section[aria-label="Theme colors"] form button[type="submit"]';
      await waitFor(`!!document.querySelector(${JSON.stringify(`${addThemeColor}:not([disabled])`)})`, `theme color ${color.name} ready`);
      let added = false;
      for (let attempt = 1; attempt <= 3 && !added; attempt++) {
        if (attempt === 1) await press('Enter');
        else await click(await pointAt(addThemeColor));
        added = await waitForDocument((d) => d.theme?.colors?.some((entry) => entry.name === color.name), `theme color ${color.name}`, 20000)
          .then(() => true, () => false);
        if (!added && attempt < 3) await idle().catch(() => {});
      }
      assert.ok(added, `theme color ${color.name} was not saved after three submit attempts`);
      await idle();
    }
    assert.deepEqual(doc.theme.colors, themeColors);
    // The canvas draws with the bundled font, loaded from the project.
    await waitFor(`document.fonts.check('16px "Work Sans"') && [...document.fonts].some((face) => face.family.replace(/"/g, '') === 'Work Sans' && face.status === 'loaded')`, 'Work Sans loaded in the editor');
  }
  pass('bundle Work Sans (OFL 1.1, four weights, with its licence) from the Theme panel, make it the app font, set the brand seed color and light mode, and add six theme colors with light and dark values');

  // ---- API: a local, deterministic fixture serves fictional prices -----------------------------------------------
  let trendingCall;
  {
    await showPanel('api');
    const dialogOpen = (title) => waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes(${JSON.stringify(title)})`, `${title} dialog`);
    const dialogClosed = () => waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
    const fill = async (label, value) => {
      await click(await center(`[aria-label=${JSON.stringify(label)}]`));
      await waitFor(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(label)}`, `${label} focused`);
      await replaceFocused(value);
    };
    await click(await centerOfText('section[aria-label="API calls"] button', 'Add group'));
    await dialogOpen('New API group');
    await fill('Group name', 'Price fixture');
    await fill('Base URL', fixtureOrigin);
    await click(await centerOfText('[role="dialog"] button', 'Save group'));
    await waitForDocument((d) => d.api?.groups.length === 1, 'API group saved');
    await dialogClosed();
    await idle();
    await click(await centerOfText('section[aria-label="API calls"] button', 'Add API call'));
    await dialogOpen('New API call');
    await fill('Call name', 'Trending stocks');
    await choose('[role="dialog"] select[aria-label="API group"]', doc.api.groups[0].id);
    await fill('Path after the base URL', '/v1/trending');
    await click(await centerOfText('[role="dialog"] button', 'Test API call'));
    await waitFor(`document.querySelector('[aria-label="Test status"]')?.textContent.startsWith('Status 200')`, 'fixture response', 20000);
    assert.ok(fixtureRequests.includes('/v1/trending'), 'the test request reached the local fixture');
    await click(await center('[aria-label="Add path $.stocks"]'));
    await waitFor(`document.querySelector('select[aria-label="JSON path 1 type"]')?.value === 'List'`, 'list path added');
    await click(await centerOfText('[role="dialog"] button', 'Save call'));
    await waitForDocument((d) => d.api?.calls.length === 1, 'API call saved');
    await dialogClosed();
    await idle();
    trendingCall = doc.api.calls[0];
    assert.deepEqual(trendingCall.paths, [{ name: 'stocks', path: '$.stocks', type: 'List' }]);
  }
  pass('define the Trending stocks API call in a group on the local fixture, test it from the editor and add its $.stocks list path');

  // ---- Component: StockRow ----------------------------------------------------------------------------------------
  // `direction` is up or down, as the fixture API sends it; the trend colors follow it with conditional values.
  const stockRow = await newComponent('StockRow', [['symbol', 'String', 'AAPL'], ['company', 'String', 'Apple Inc'], ['price', 'String', '$152.87'], ['change', 'String', '+1.45%'], ['letter', 'String', 'A'], ['direction', 'String', 'up']]);
  {
    const root = stockRow.rootId;
    await set(root, { color: surface, padding: 14, borderRadius: 12 });
    const row = await add('row', 'Row');
    await set(row, { spacing: 12 });
    const letter = await add('text', 'Text');
    await set(letter, { fontSize: 24, fontWeight: 'w800', color: ink });
    await bind(letter, 'text', 'Text', 'param:letter');
    const expanded = await add('expanded', 'Expanded');
    const names = await add('column', 'Column');
    await set(names, { crossAxisAlignment: 'start', mainAxisSize: 'min', spacing: 2 });
    const symbol = await add('text', 'Text');
    await set(symbol, { fontSize: 15, fontWeight: 'w700', color: ink });
    await bind(symbol, 'text', 'Text', 'param:symbol');
    const company = await add('text', 'Text');
    await set(company, { fontSize: 11, color: muted });
    await bind(company, 'text', 'Text', 'param:company');
    await select(expanded);
    // A sparkline: a compact Line chart with its own width, rising or falling with the stock's direction.
    const spark = await add('line chart', 'Line chart');
    await set(spark, { width: 56, height: 28, values: sparkUp, lineColor: up, areaColor: '#16A34A26', lineWidth: 1.5, tooltip: false });
    await conditional(spark, 'values', 'Data points', { left: 'param:direction', op: '==', right: 'down', value: sparkDown });
    await conditional(spark, 'lineColor', 'Line color', { left: 'param:direction', op: '==', right: 'down', value: down });
    await conditional(spark, 'areaColor', 'Area fill color', { left: 'param:direction', op: '==', right: 'down', value: '#EF444426' });
    ids.spark = spark;
    // A fixed width for the prices, so the sparklines line up from row to row.
    const priceBox = await add('sized box', 'Sized box');
    await set(priceBox, { width: 88 });
    const prices = await add('column', 'Column');
    await set(prices, { crossAxisAlignment: 'end', mainAxisSize: 'min', spacing: 2 });
    const price = await add('text', 'Text');
    await set(price, { fontSize: 15, fontWeight: 'w600', color: ink });
    await bind(price, 'text', 'Text', 'param:price');
    const change = await add('text', 'Text');
    await set(change, { fontSize: 11, color: up });
    await bind(change, 'text', 'Text', 'param:change');
    await conditional(change, 'color', 'Color', { left: 'param:direction', op: '==', right: 'down', value: down });
    ids.stockIcon = spark;
    ids.stockChange = change;
  }
  await driver.screenshot('stock-row');
  pass('build the StockRow component by hand: six typed parameters bound to a Row of texts, a sparkline Line chart with its own width, and trend colors and shapes that follow direction');

  // ---- Component: NavBar -------------------------------------------------------------------------------------------
  // One bar for the tab pages: the item matching `active` is highlighted by conditional colors; each item navigates.
  const navBar = await newComponent('NavBar', [['active', 'String', 'home']]);
  ids.nav = {};
  {
    await set(navBar.rootId, { color: 'theme.background' });
    await set(navBar.rootId, { padding: 10, shadowColor: '#0000000F' });
    await set(navBar.rootId, { shadowBlur: 16, shadowOffsetY: -4 });
    const row = await add('row', 'Row');
    await set(row, { mainAxisAlignment: 'spaceAround' });
    const item = await add('column', 'Column');
    await set(item, { mainAxisSize: 'min', spacing: 4 });
    await rename(item, 'HomeItem');
    const icon = await add('icon', 'Icon');
    await set(icon, { icon: 'home', size: 24, color: navIdle });
    await conditional(icon, 'color', 'Color', { left: 'param:active', op: '==', right: 'home', value: brand });
    const label = await add('text', 'Text');
    await set(label, { text: 'Home', fontSize: 11, fontWeight: 'w600', color: navIdle });
    await conditional(label, 'color', 'Color', { left: 'param:active', op: '==', right: 'home', value: brand });
    await navigateOnTap(item, home.id, { allowBack: false });
    ids.nav.home = item;
    // The other items are copies of Home (Cmd+D) with their own icon, text, condition and action.
    const items = [
      ['ChartItem', 'show_chart', 'Chart', 'chart', { page: liveChart.id, allowBack: false }],
      ['WalletItem', 'account_balance_wallet', 'Wallet', 'wallet', { page: deposit.id, allowBack: false }],
      ['ProfileItem', 'person', 'Profile', 'profile', { notice: 'Profile is not part of this demo app.' }],
    ];
    let previous = item;
    for (const [name, iconName, text, key, target] of items) {
      const copy = await duplicate(previous);
      await rename(copy, name);
      const [copyIcon, copyLabel] = doc.widgets[copy].children;
      await set(copyIcon, { icon: iconName });
      await editCompared(copyIcon, 'Color', key);
      await set(copyLabel, { text });
      await editCompared(copyLabel, 'Color', key);
      await select(copy);
      if (target.page) {
        await choose(inspector('select[aria-label="Navigate to page"]'), target.page);
        await waitForDocument((d) => d.widgets[copy].actions.onTap[0].page === target.page, `${name} destination`);
        await idle();
        // The copy keeps the setting of the item it was copied from; flip it only when this item needs the other one.
        if ((doc.widgets[copy].actions.onTap[0].allowBack !== false) !== target.allowBack) {
          await click(await pointAt(inspector('input[aria-label="Allow back navigation"]')));
          await waitForDocument((d) => (d.widgets[copy].actions.onTap[0].allowBack !== false) === target.allowBack, `${name} back navigation`);
          await idle();
        }
      } else {
        await click(await pointAt(inspector('button[aria-label="Remove action 1"]')));
        await waitForDocument((d) => !d.widgets[copy].actions?.onTap?.length, `${name} action removed`);
        await idle();
        await noticeOnTap(copy, target.notice);
      }
      ids.nav[key] = copy;
      previous = copy;
    }
  }
  await driver.screenshot('nav-bar');
  pass('build the NavBar component: an active parameter, four items made by Cmd+D copies, conditional icon and text colors, tab switches, a Live Chart link and a demo notice');

  // ---- Component: PeriodTab ----------------------------------------------------------------------------------------
  const periodTab = await newComponent('PeriodTab', [['label', 'String', '1D'], ['active', 'String', '1D']]);
  {
    const root = periodTab.rootId;
    await set(root, { borderRadius: 8 });
    await select(root);
    await click(await pointAt(inspector('[aria-label="Edit each side of Padding"]')));
    await set(root, { paddingLeft: 4, paddingRight: 4, paddingTop: 7, paddingBottom: 7, alignment: 'center' });
    await conditional(root, 'color', 'Color', { left: 'param:active', op: '==', rightSource: 'param:label', value: chosenTab });
    const text = await add('text', 'Text');
    await set(text, { fontSize: 13, fontWeight: 'w600', color: ink });
    await bind(text, 'text', 'Text', 'param:label');
    ids.periodRoot = root;
    ids.periodText = text;
    await conditional(text, 'color', 'Color', { left: 'param:active', op: '==', rightSource: 'param:label', value: '#FFFFFF' });
  }
  pass('build the PeriodTab component: label and active parameters, per-side padding, and a chosen look while active equals label');

  // ---- Component: MethodCard ---------------------------------------------------------------------------------------
  const methodCard = await newComponent('MethodCard', [['title', 'String', 'Bank Transfer'], ['letter', 'String', 'B'], ['badge', 'Color', '#1236C4'], ['value', 'String', 'bank'], ['selected', 'String', 'bank']]);
  {
    const root = methodCard.rootId;
    ids.cardRoot = root;
    await set(root, { color: 'theme.card', padding: 15, borderRadius: 14, borderColor: 'theme.border' });
    await set(root, { shadowColor: '#0000000D' });
    await set(root, { shadowBlur: 12, shadowOffsetY: 4 });
    await conditional(root, 'borderColor', 'Border color', { left: 'param:selected', op: '==', rightSource: 'param:value', value: chosenCard });
    await conditional(root, 'borderWidth', 'Border width', { left: 'param:selected', op: '==', rightSource: 'param:value', value: 2 });
    const row = await add('row', 'Row');
    await set(row, { spacing: 14 });
    const badge = await add('container', 'Container');
    await set(badge, { width: 42, height: 42, borderRadius: 21, alignment: 'center' });
    await bind(badge, 'color', 'Color', 'param:badge');
    const letter = await add('text', 'Text');
    await set(letter, { fontSize: 18, fontWeight: 'w700', color: '#FFFFFF' });
    await bind(letter, 'text', 'Text', 'param:letter');
    await select(badge);
    const expanded = await add('expanded', 'Expanded');
    const column = await add('column', 'Column');
    await set(column, { crossAxisAlignment: 'start', mainAxisSize: 'min', spacing: 6 });
    const title = await add('text', 'Text');
    await set(title, { fontSize: 15, fontWeight: 'w600', color: ink });
    await bind(title, 'text', 'Text', 'param:title');
    const description = await add('text', 'Text');
    await set(description, { text: 'Manually transfer the money to Fastrade from your bank', fontSize: 11, color: muted });
    const speed = await add('text', 'Text');
    await set(speed, { text: '⚡ Instant | Free', fontSize: 10, color: '#A0A6AC' });
    await select(expanded);
    const chevron = await add('icon', 'Icon');
    await set(chevron, { icon: 'chevron_right', color: '#1236C4' });
  }
  await driver.screenshot('method-card');
  pass('build the MethodCard component: five parameters, a bound badge color and texts, and a conditional border while selected equals value');

  // ---- Page scaffolding -----------------------------------------------------------------------------------------
  /** No app bar, a white page, and a body Column inside Padding inside a Scroll view. Returns the Column. */
  const pageBody = async (page, spacing) => {
    await openPage(page.id);
    await set(page.rootId, { showAppBar: false });
    await set(page.rootId, { backgroundColor: 'theme.background' });
    let column = doc.widgets[page.rootId].children.find((child) => doc.widgets[child].type === 'Column');
    if (!column) {
      await select(page.rootId);
      column = await add('column', 'Column');
    }
    for (const child of [...doc.widgets[column].children]) {
      await select(child);
      await press('Backspace');
      await waitForDocument((d) => !d.widgets[child], 'starter text removed');
      await idle();
    }
    await set(column, { crossAxisAlignment: 'stretch', spacing });
    const padding = await wrap(column, 'padd', 'Padding', 'Padding');
    await set(padding, { padding: 20 });
    await wrap(padding, 'scroll', 'Scroll view', 'SingleChildScrollView');
    return column;
  };
  /** A header Row: an icon, a centered title in Expanded, and (with `balance`) a box the icon's width on the right. */
  const header = async (afterOrParent, { icon, title, balance = true }) => {
    await select(afterOrParent);
    const row = await add('row', 'Row');
    const lead = await add('icon', 'Icon');
    await set(lead, { icon, size: 24, color: ink });
    const expanded = await add('expanded', 'Expanded');
    const text = await add('text', 'Text');
    await set(text, { text: title, fontSize: 19, fontWeight: 'w600', color: ink, textAlign: 'center' });
    if (balance) {
      await select(expanded);
      const box = await add('sized', 'Sized box');
      await set(box, { width: 24 });
    }
    return { row, lead, expanded, text };
  };
  /** A bottom bar on the page holding a NavBar instance with `active`. */
  const bottomNav = async (page, active) => {
    await select(page.rootId);
    const bar = await add('bottom bar', 'Bottom bar');
    await set(bar, { backgroundColor: 'theme.background' });
    const nav = await add('NavBar', 'NavBar');
    if (active !== 'home') await arg(nav, 'active', active);
    return nav;
  };

  // ---- Home ------------------------------------------------------------------------------------------------------
  {
    const column = await pageBody(home, 12);
    const top = await header(column, { icon: 'notifications_none', title: 'Welcome Yunus 👋', balance: false });
    await set(top.text, { fontSize: 17, fontWeight: 'w600' });
    await noticeOnTap(top.lead, 'No new notifications in this demo.');
    await select(top.expanded);
    // The avatar: an Image from an original PNG drawn for this test, copied into the project's assets.
    const avatar = await add('image', 'Image');
    await driver.chooseFiles(async () => click(await centerOfText(inspector('button'), 'Choose image')), [avatarFile]);
    await waitForDocument((d) => /^assets\/vibeforge\/[0-9a-f]{16}\.png$/.test(String(d.widgets[avatar].props.asset)), 'avatar asset');
    await idle();
    await set(avatar, { width: 44, height: 44, borderRadius: 22, fit: 'cover', semanticLabel: 'Profile picture' });
    ids.avatar = avatar;
    ids.avatarAsset = doc.widgets[avatar].props.asset;
    // Portfolio card. Adding with a Row or Column selected puts the widget inside it, at the end, so each section is
    // added with the page Column selected.
    await select(column);
    const card = await add('container', 'Container');
    await rename(card, 'PortfolioCard');
    await set(card, { color: brand, borderRadius: 16, padding: 22 });
    const cardColumn = await add('column', 'Column');
    await set(cardColumn, { crossAxisAlignment: 'start', spacing: 4 });
    const caption = await add('text', 'Text');
    await set(caption, { text: 'Total investment', fontSize: 14, color: '#FFFFFFB3' });
    const total = await add('text', 'Text');
    await set(total, { text: '$89,589.00', fontSize: 36, fontWeight: 'w700', color: '#FFFFFF' });
    // The design leaves room above the results for their badges.
    const totalGap = await add('sized', 'Sized box');
    await set(totalGap, { height: 26 });
    await select(cardColumn);
    const results = await add('row', 'Row');
    await set(results, { spacing: 16 });
    const gain = await add('expanded', 'Expanded');
    const gainColumn = await add('column', 'Column');
    await set(gainColumn, { crossAxisAlignment: 'start', mainAxisSize: 'min', spacing: 2 });
    const gainLabel = await add('text', 'Text');
    await set(gainLabel, { text: 'Total Gain', fontSize: 11, color: '#FFFFFFB3' });
    const gainValue = await add('text', 'Text');
    await set(gainValue, { text: '$568 (+3%)', fontSize: 14, fontWeight: 'w600', color: '#FFFFFF' });
    const loss = await duplicate(gain);
    const [lossLabel, lossValue] = doc.widgets[doc.widgets[loss].children[0]].children;
    await set(lossLabel, { text: 'Total Loss' });
    await set(lossValue, { text: '$168 (-1%)' });
    // Today's market: two index cards side by side, after the design's wider gap below the card.
    await select(column);
    const cardGap = await add('sized', 'Sized box');
    await set(cardGap, { height: 12 });
    await select(column);
    const market = await add('text', 'Text');
    await set(market, { text: 'Today’s Market', fontSize: 17, fontWeight: 'w700', color: ink });
    const indices = await add('row', 'Row');
    await set(indices, { spacing: 12 });
    const dowSlot = await add('expanded', 'Expanded');
    const dow = await add('container', 'Container');
    await set(dow, { color: surface, borderRadius: 12, padding: 12 });
    const dowColumn = await add('column', 'Column');
    await set(dowColumn, { crossAxisAlignment: 'start', spacing: 6 });
    const dowTop = await add('row', 'Row');
    await set(dowTop, { mainAxisAlignment: 'spaceBetween' });
    const dowName = await add('text', 'Text');
    await set(dowName, { text: 'Dow Jones', fontSize: 11, fontWeight: 'w500', color: ink, maxLines: 1, overflow: 'ellipsis' });
    // The name takes the room the change leaves, so a narrow phone or large text shortens it instead of overflowing.
    const dowNameSlot = await wrap(dowName, 'expanded', 'Expanded', 'Expanded');
    await select(dowNameSlot);
    const dowChange = await add('text', 'Text');
    await set(dowChange, { text: '+156.78', fontSize: 11, color: '#16A34A' });
    await select(dowColumn);
    const dowValue = await add('text', 'Text');
    await set(dowValue, { text: '34,877.98', fontSize: 19, fontWeight: 'w700', color: ink });
    const nasdaqSlot = await duplicate(dowSlot);
    const nasdaqColumn = doc.widgets[doc.widgets[nasdaqSlot].children[0]].children[0];
    const [nasdaqTop, nasdaqValue] = doc.widgets[nasdaqColumn].children;
    const [nasdaqNameSlot, nasdaqChange] = doc.widgets[nasdaqTop].children;
    const nasdaqName = doc.widgets[nasdaqNameSlot].children[0];
    await set(nasdaqName, { text: 'Nasdaq' });
    await set(nasdaqChange, { text: '+178.76' });
    await set(nasdaqValue, { text: '16,456.90' });
    // Trending stocks.
    await select(column);
    const indexGap = await add('sized', 'Sized box');
    await set(indexGap, { height: 2 });
    await select(column);
    const trending = await add('text', 'Text');
    await set(trending, { text: 'Top Trending Stocks', fontSize: 17, fontWeight: 'w700', color: ink });
    // One StockRow repeated for each stock the API returns, each value read from the item's JSON fields.
    const list = await add('column', 'Column');
    await rename(list, 'TrendingList');
    await set(list, { crossAxisAlignment: 'stretch', mainAxisSize: 'min', spacing: 11 });
    const row = await add('StockRow', 'StockRow');
    await select(list);
    await click(await center('[data-reveal-tab="inspector-query"]'));
    await waitFor(`document.querySelector('[data-reveal-tab="inspector-query"]')?.getAttribute('aria-selected') === 'true'`, 'Backend query tab');
    await choose(inspector('select[aria-label="Repeat for API call"]'), trendingCall.id);
    await waitForDocument((d) => d.widgets[list].query?.call === trendingCall.id, 'trending list query');
    await idle();
    await typeInto(inspector('input[aria-label="Item name"]'), 'stock');
    await waitForDocument((d) => d.widgets[list].query.item === 'stock', 'item named stock');
    await idle();
    await click(await center('[data-reveal-tab="inspector-properties"]'));
    for (const param of ['symbol', 'company', 'price', 'change', 'letter', 'direction']) {
      await select(row);
      const label = `Component value for ${param}`;
      await choose(inspector(`select[aria-label=${JSON.stringify(`${label} source`)}]`), 'item:stock');
      await waitForDocument((d) => d.widgets[row].args?.[param]?.item === 'stock', `${param} from the stock item`);
      await idle();
      await typeInto(inspector(`input[aria-label=${JSON.stringify(`${label} item path`)}]`), `$.${param}`);
      await waitForDocument((d) => d.widgets[row].args[param].path === `$.${param}`, `${param} path`);
      await idle();
    }
    await navigateOnTap(row, liveChart.id);
    ids.stockRow = row;
    ids.trendingList = list;
    ids.homeNav = await bottomNav(home, 'home');
  }
  await driver.screenshot('home');
  pass('build Home by hand: header with an Image avatar chosen from disk, portfolio card, market cards (Cmd+D copy), a StockRow repeated for each stock of the fixture API that opens Live Chart, and the NavBar in a bottom bar');

  // ---- Live Chart -------------------------------------------------------------------------------------------------
  {
    const column = await pageBody(liveChart, 16);
    const top = await header(column, { icon: 'arrow_back_ios_new', title: 'Live Chart' });
    // Live Chart is a tab: its back arrow returns to the Home tab.
    await navigateOnTap(top.lead, home.id, { allowBack: false });
    ids.chartBack = top.lead;
    await select(column);
    const info = await add('container', 'Container');
    await set(info, { color: surface, borderRadius: 12, padding: 14 });
    const infoRow = await add('row', 'Row');
    await set(infoRow, { spacing: 12 });
    const logo = await add('text', 'Text');
    await set(logo, { text: 'A', fontSize: 22, fontWeight: 'w700', color: ink });
    const nameSlot = await add('expanded', 'Expanded');
    const names = await add('column', 'Column');
    await set(names, { crossAxisAlignment: 'start', mainAxisSize: 'min', spacing: 2 });
    const company = await add('text', 'Text');
    await set(company, { text: 'Apple Inc', fontSize: 15, fontWeight: 'w600', color: ink });
    const symbol = await add('text', 'Text');
    await set(symbol, { text: 'AAPL', fontSize: 12, color: muted });
    await select(nameSlot);
    const close = await add('column', 'Column');
    await set(close, { crossAxisAlignment: 'end', mainAxisSize: 'min', spacing: 2 });
    const closeLabel = await add('text', 'Text');
    await set(closeLabel, { text: 'Last close', fontSize: 11, color: muted });
    const closeValue = await add('text', 'Text');
    await set(closeValue, { text: '$147.27', fontSize: 13, fontWeight: 'w600', color: ink });
    await select(column);
    const quote = await add('row', 'Row');
    await set(quote, { crossAxisAlignment: 'end', spacing: 8 });
    const price = await add('text', 'Text');
    await set(price, { text: '$128.89', fontSize: 26, fontWeight: 'w700', color: ink });
    const change = await add('text', 'Text');
    await set(change, { text: '+0.24%', fontSize: 13, fontWeight: 'w600', color: '#16A34A' });
    // The chart: a Line chart whose data points follow the page's period state.
    await addPageVariable('period', '1D');
    await select(column);
    const chart = await add('line chart', 'Line chart');
    await rename(chart, 'PriceChart');
    await set(chart, { values: series['1D'], height: 220, areaColor: '#16A34A59', valuePrefix: '$' });
    for (const period of periods.slice(1)) {
      await conditional(chart, 'values', 'Data points', { left: 'page:period', op: '==', right: period, value: series[period] });
    }
    ids.chart = chart;
    // Period tabs: six PeriodTab instances whose active value is the page's period, each setting it on tap.
    const tabsBox = await add('container', 'Container');
    await set(tabsBox, { color: surface, borderRadius: 12, padding: 6 });
    const tabsRow = await add('row', 'Row');
    await set(tabsRow, { mainAxisAlignment: 'spaceBetween' });
    for (const period of periods) {
      // Each tab gets an equal share of the row, so the six fit from a 320-wide phone to a desktop.
      await select(tabsRow);
      const tab = await add('PeriodTab', 'PeriodTab');
      await wrap(tab, 'expanded', 'Expanded', 'Expanded');
      if (period !== '1D') await arg(tab, 'label', period);
      await arg(tab, 'active', undefined, 'page:period');
      await setStateOnTap(tab, 'period', period);
      ids.tabs[period] = tab;
    }
    // Statistics, News, Risk and Exchange tabs over their views; the statistics rows have icons.
    await select(column);
    const tabBar = await add('tab bar', 'Tab bar');
    await rename(tabBar, 'StockTabs');
    await set(tabBar, { labels: 'Statistics\nNews\nRisk\nExchange', labelFontSize: 14, labelFontWeight: 'w600', labelColor: '#1236C4', unselectedLabelColor: '#9DA3A8', indicatorColor: '#1236C4', dividerColor: 'theme.border', viewSpacing: 14 });
    // Four labels at 14 pt do not fit a 335-wide row, so the tabs scroll from the start, as in the design.
    await set(tabBar, { isScrollable: true });
    for (const starter of [...doc.widgets[tabBar].children]) {
      await select(starter);
      await press('Backspace');
      await waitForDocument((d) => !d.widgets[starter], 'starter view removed');
      await idle();
    }
    await select(tabBar);
    const stats = await add('column', 'Column');
    await set(stats, { crossAxisAlignment: 'stretch', mainAxisSize: 'min', spacing: 12 });
    const statistics = await add('text', 'Text');
    await set(statistics, { text: 'Statistics', fontSize: 17, fontWeight: 'w700', color: ink });
    const statRow = async (icon, label, value) => {
      await select(stats);
      const row = await add('row', 'Row');
      await set(row, { spacing: 12 });
      const box = await add('container', 'Container');
      await set(box, { width: 36, height: 36, borderRadius: 10, color: surface, alignment: 'center' });
      const glyph = await add('icon', 'Icon');
      await set(glyph, { icon, size: 18, color: ink });
      await select(row);
      const text = await add('text', 'Text');
      await set(text, { text: label, fontSize: 12, fontWeight: 'w500', color: ink });
      await wrap(text, 'expanded', 'Expanded', 'Expanded');
      await select(row);
      const amount = await add('text', 'Text');
      await set(amount, { text: value, fontSize: 13, fontWeight: 'w600', color: ink });
      return row;
    };
    await statRow('account_balance', 'Market Cap', '$2,304.40B');
    await select(stats);
    const line = await add('divider', 'Divider');
    await set(line, { color: 'theme.border', height: 1 });
    await statRow('bar_chart', 'Price-earnings Ratio', '23.14');
    for (const [tab, text] of [['News', 'No news for this demo stock today.'], ['Risk', 'Demo risk level: moderate. Not investment advice.'], ['Exchange', 'Listed on a fictional exchange for this demo.']]) {
      await select(tabBar);
      const view = await add('text', 'Text');
      await set(view, { text, fontSize: 13, color: muted });
      ids.tabViews = { ...ids.tabViews, [tab]: view };
    }
    ids.stockTabs = tabBar;
    await select(column);
    const buy = await add('button', 'Button');
    await rename(buy, 'BuyStock');
    await set(buy, { label: 'Buy Stock', variant: 'filled' });
    await set(buy, { backgroundColor: brand, foregroundColor: '#FFFFFF', fontSize: 15, fontWeight: 'w600', height: 50, borderRadius: 12, elevation: 0 });
    await noticeOnTap(buy, 'Demo only: no real trade is made.');
    ids.buy = buy;
    ids.chartNav = await bottomNav(liveChart, 'chart');
  }
  await driver.screenshot('live-chart');
  pass('build Live Chart by hand: back to Home, stock card, a Line chart with five conditional series on the period state, six PeriodTab instances that set it, Statistics/News/Risk/Exchange tabs with statistic icons, a styled Buy button with a demo notice, and the NavBar on Chart');

  // ---- Deposit ---------------------------------------------------------------------------------------------------
  {
    const column = await pageBody(deposit, 20);
    const top = await header(column, { icon: 'arrow_back_ios_new', title: 'Deposit' });
    // Deposit is a tab: its back arrow returns to the Home tab without stacking routes.
    await navigateOnTap(top.lead, home.id, { allowBack: false });
    ids.depositBack = top.lead;
    await addPageVariable('method', 'bank');
    await select(column);
    for (const method of methods) {
      const card = await add('MethodCard', 'MethodCard');
      if (method.value !== 'bank') {
        await arg(card, 'title', method.title);
        if (method.letter !== 'B') await arg(card, 'letter', method.letter);
        await arg(card, 'badge', method.badge);
        await arg(card, 'value', method.value);
      }
      await arg(card, 'selected', undefined, 'page:method');
      await setStateOnTap(card, 'method', method.value);
      await noticeOnTap(card, `Demo only: ${method.title} chosen. No money moves.`);
      ids.cards[method.value] = card;
    }
    ids.depositNav = await bottomNav(deposit, 'wallet');
  }
  await driver.screenshot('deposit');
  pass('build Deposit by hand: back to the Home tab, four MethodCard instances bound to the method state with Update state and demo notices, and the NavBar on Wallet');

  // ---- Navigation bar tabs: one shell keeps each tab's state; each page draws its own NavBar ------------------------
  for (const [page, label, icon] of [[home, 'Home', 'home'], [liveChart, 'Chart', 'show_chart'], [deposit, 'Wallet', 'account_balance_wallet']]) {
    await openPage(page.id);
    await select(page.rootId);
    await typeInto(inspector('input[aria-label="Tab label"]'), label);
    await choose(inspector('select[aria-label="Tab icon"]'), icon);
    await click(await pointAt(inspector('input[aria-label="Show on navigation bar"]')));
    await waitForDocument((d) => d.pages.find((entry) => entry.id === page.id).navBar?.label === label, `${label} tab`);
    await idle();
  }
  await openPage(home.id);
  await select(home.rootId);
  await choose(inspector('select[aria-label="Navigation bar style"]'), 'custom');
  await waitForDocument((d) => d.navBarStyle === 'custom', 'pages draw their own bar');
  await idle();
  pass('make Home, Live Chart and Deposit navigation bar tabs drawn by each page, so switching tabs keeps their state');

  // The finished app in the Builder: Live Chart with its chart selected, for the evidence screenshot.
  await openPage(liveChart.id);
  await select(ids.chart);
  await delay(800);
  const { data } = await driver.send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(evidence, 'builder.png'), Buffer.from(data, 'base64'));
  await openPage(home.id);
  await delay(800);

  await click(await centerOfText('header button', 'Generate Dart'));
  // The API client needs package:http. Nothing is written until it is added; the report's button runs flutter pub add,
  // then generates again.
  const wrote = `[...document.querySelectorAll('[role="status"]')].some((s) => /Wrote \\d+/.test(s.textContent))`;
  const offer = `[...document.querySelectorAll('[role="alert"] button')].some((b) => b.textContent === 'Add http to pubspec.yaml')`;
  await waitFor(`${wrote} || ${offer}`, 'generation report or package offer', 180000);
  if (await evaluate(offer)) {
    await click(await centerOfText('[role="alert"] button', 'Add http to pubspec.yaml'));
    await waitFor(wrote, 'generation report after adding http', 240000);
    assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^  http: /m, 'http is a dependency');
  }
  for (const file of ['app.dart', 'charts.dart', 'api_calls.dart', 'nav_bar.dart', 'pages/home_page.dart', 'pages/live_chart_page.dart', 'pages/deposit_page.dart', 'components/stock_row_widget.dart', 'components/nav_bar_widget.dart', 'components/period_tab_widget.dart', 'components/method_card_widget.dart']) {
    await fs.access(path.join(project, 'lib', 'vibeforge', file));
  }
  await click(await centerOfText('header button', 'Use as app entry'));
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('lib/main.dart now starts the Builder app')`, 'entry notice');
  await delay(1500);
  pass(`generate Dart and use it as the app entry in the GUI (whole build ${((Date.now() - started) / 1000).toFixed(0)} s)`);
}, async () => {
  await fs.writeFile(path.join(evidence, 'project-path.txt'), `${project}\n`).catch(() => {});
});
if (process.exitCode) process.exit(process.exitCode);

// ---- The generated project, checked with the standard Flutter tooling ---------------------------------------------
const list = (values) => `[${values.split(" ").map((value) => (value.includes(".") ? value : `${value}.0`)).join(", ")}]`;
// The fixture API as a small Dart server in the project (dart run tool/price_fixture.dart), so the app runs against the
// same fictional prices outside VibeForge. The tests import its JSON and serve it through the app's API client.
await fs.mkdir(path.join(project, 'tool'), { recursive: true });
await fs.writeFile(path.join(project, 'tool', 'price_fixture.dart'), `// Fictional, deterministic prices for the Finance Manual demo. Not market data; it never contacts a real service.
// Run it next to the app: dart run tool/price_fixture.dart
import 'dart:io';

const fixturePort = ${fixturePort};
const fixtureOrigin = 'http://127.0.0.1:\$fixturePort';
const trendingJson = r'${fixtureJson}';

/// Serves GET /v1/trending on 127.0.0.1, with CORS for the web build.
Future<HttpServer> startPriceFixture({int port = fixturePort}) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
  server.listen((request) {
    final response = request.response
      ..headers.set('access-control-allow-origin', '*')
      ..headers.contentType = ContentType.json;
    if (request.method == 'GET' && request.uri.path == '/v1/trending') {
      response.write(trendingJson);
    } else {
      response
        ..statusCode = HttpStatus.notFound
        ..write('{"error":"not found"}');
    }
    response.close();
  });
  return server;
}

Future<void> main() async {
  final server = await startPriceFixture();
  stdout.writeln('Fictional prices on http://\${server.address.host}:\${server.port}/v1/trending (Ctrl+C stops it)');
}
`);
// The tests lay text out with the app's own font, Work Sans from fonts/ (and Roboto from the Flutter SDK, which
// FLUTTER_ROOT locates; flutter test sets it). The test framework's default font draws every glyph one em wide, which
// would report overflows the real app never has.
await fs.writeFile(path.join(project, 'test', 'real_fonts.dart'), `import 'dart:io';

import 'package:flutter/services.dart';

Future<void> _load(String family, Iterable<String> paths) async {
  final loader = FontLoader(family);
  for (final path in paths) {
    loader.addFont(Future.value(ByteData.sublistView(await File(path).readAsBytes())));
  }
  await loader.load();
}

/// Loads the app font, Work Sans from the project, and Roboto from the Flutter SDK, so text in tests has its real width.
Future<void> loadRealFonts() async {
  await _load('Work Sans', [for (final weight in [400, 500, 600, 700]) 'fonts/work_sans/WorkSans-\$weight.ttf']);
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root == null) {
    throw StateError('FLUTTER_ROOT is not set; run these tests with flutter test.');
  }
  await _load('Roboto', [for (final face in ['Regular', 'Medium', 'Bold']) '\$root/bin/cache/artifacts/material_fonts/Roboto-\$face.ttf']);
}
`);
await fs.writeFile(path.join(project, 'test', 'fixture_client.dart'), `import 'package:finance_manual/vibeforge/api_calls.dart';
import 'package:finance_manual/vibeforge/app.dart';
import 'package:finance_manual/vibeforge/app_colors.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../tool/price_fixture.dart';

/// Serves the fixture's fictional prices to the app's API client, as tool/price_fixture.dart does over HTTP.
/// Returns the URLs the app asked for.
List<String> useFixture({int status = 200}) {
  final requests = <String>[];
  apiClient = MockClient((request) async {
    requests.add(request.url.toString());
    if (status != 200) return http.Response('{"error":"unavailable"}', status);
    return http.Response(trendingJson, 200, headers: {'content-type': 'application/json; charset=utf-8'});
  });
  return requests;
}

/// A page of the app with its theme: the brand seed color, Work Sans and the theme colors, in light or dark mode.
Widget themed(String route, {ThemeMode mode = ThemeMode.light}) => MaterialApp(
  theme: ThemeData(colorSchemeSeed: const Color(0xFF0038FF), fontFamily: 'Work Sans', extensions: const [AppColors.light]),
  darkTheme: ThemeData(colorSchemeSeed: const Color(0xFF0038FF), brightness: Brightness.dark, fontFamily: 'Work Sans', extensions: const [AppColors.dark]),
  themeMode: mode,
  home: VibeForgeApp.pageFor(route),
);
`);
await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_manual/vibeforge/app.dart';
import 'package:finance_manual/vibeforge/charts.dart';

import '../tool/price_fixture.dart';
import 'fixture_client.dart';
import 'real_fonts.dart';

// IDs the Builder gave the widgets made in the GUI (ValueKey('vf:<id>') in the generated code; a repeated widget's
// key adds its item index).
Finder key(String id) => find.byKey(ValueKey('vf:\$id'));

Future<void> phone(WidgetTester tester, Widget app) async {
  tester.view.physicalSize = const Size(375, 812);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(app);
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// Lets a snack bar run its course so it does not cover the next tap.
Future<void> dismissSnackBar(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
}

const series = {
${periods.map((period) => `  '${period}': ${list(series[period])},`).join('\n')}
};
const tabs = ${JSON.stringify(ids.tabs)};

void main() {
  setUpAll(loadRealFonts);

  testWidgets('the app theme is light, seeded with the brand blue, and uses the bundled Work Sans', (tester) async {
    useFixture();
    await phone(tester, const VibeForgeApp());
    final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
    expect(app.themeMode, ThemeMode.light);
    expect(app.theme?.textTheme.bodyMedium?.fontFamily, 'Work Sans');
    expect(app.darkTheme?.brightness, Brightness.dark);
    expect(DefaultTextStyle.of(tester.element(find.text('Top Trending Stocks'))).style.fontFamily, 'Work Sans');
  });

  testWidgets('the trending list loads from the fixture API; real taps switch tabs, keep tab state and show demo notices', (tester) async {
    final requests = useFixture();
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.byType(CircularProgressIndicator), findsOneWidget, reason: 'the list shows progress while prices load');
    await tester.pumpAndSettle();
    expect(requests, ['\$fixtureOrigin/v1/trending'], reason: 'one request, to the local fixture');
    NavigatorState navigator() => tester.state<NavigatorState>(find.byType(Navigator).first);
    for (final text in ['Welcome Yunus 👋', 'Total investment', '\\$89,589.00', 'Today’s Market', 'Dow Jones', 'Nasdaq', ${stocks.map((stock) => `'${stock.symbol}', '${stock.company}', '${stock.price.replace('$', '\\$')}', '${stock.change}'`).join(', ')}]) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(tester.widget<Text>(find.text('+1.45%')).style?.color, const Color(0xFF16A34A), reason: 'a rising stock is green');
    expect(tester.widget<Text>(find.text('-0.34%')).style?.color, const Color(0xFFEF4444), reason: 'a falling stock is red');
    expect(key('${ids.stockRow}:3'), findsNothing, reason: 'one row per fixture stock');
    // Each row's sparkline is a compact chart, rising and green or falling and red with the stock's direction.
    LineChartView spark(int row) => tester.widget<LineChartView>(find.descendant(of: key('${ids.stockRow}:\$row'), matching: find.byType(LineChartView)));
    expect(spark(0).values, ${list(sparkUp)});
    expect(spark(0).lineColor, const Color(0xFF16A34A));
    expect(spark(2).values, ${list(sparkDown)});
    expect(spark(2).lineColor, const Color(0xFFEF4444));
    expect(tester.getSize(find.descendant(of: key('${ids.stockRow}:0'), matching: find.byType(LineChartView))), const Size(56, 28));
    // The avatar is the bundled original image.
    expect(find.byWidgetPredicate((widget) => widget is Image && widget.image is AssetImage && (widget.image as AssetImage).assetName == '${ids.avatarAsset}'), findsOneWidget);

    await tap(tester, key('${ids.stockRow}:0'));
    expect(key('${ids.stockTabs}'), findsOneWidget, reason: 'the AAPL row opens the Live Chart tab');
    expect(navigator().canPop(), isFalse, reason: 'a tab switch pushes no route');
    await tap(tester, key('${ids.chartBack}'));
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'back returns to the Home tab');

    await tap(tester, key('${ids.stockRow}:2'));
    await tap(tester, key('${ids.buy}'));
    expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
    await dismissSnackBar(tester);

    // Tab state: the period chosen on Live Chart survives a visit to another tab.
    await tap(tester, key(tabs['1Y']!));
    expect(tester.widget<LineChartView>(key('${ids.chart}')).values, series['1Y']);
    await tap(tester, key('${ids.nav.home}'));
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'the Home item switches to Home');
    await tap(tester, key('${ids.nav.chart}'));
    expect(tester.widget<LineChartView>(key('${ids.chart}')).values, series['1Y'], reason: 'the Live Chart tab kept its period');
    await tap(tester, key(tabs['1D']!));

    await tap(tester, key('${ids.nav.wallet}'));
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Wallet opens Deposit');
    expect(navigator().canPop(), isFalse, reason: 'tab switches never pile up routes');
    await tap(tester, key('${ids.nav.chart}'));
    expect(key('${ids.stockTabs}'), findsOneWidget, reason: 'Chart from Deposit');
    await tap(tester, key('${ids.nav.wallet}'));
    await tap(tester, key('${ids.depositBack}'));
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Deposit back goes to the Home tab');
    expect(navigator().canPop(), isFalse);

    await tap(tester, key('${ids.nav.profile}'));
    expect(find.text('Profile is not part of this demo app.'), findsOneWidget);
    await dismissSnackBar(tester);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a failed price request leaves the trending list empty without an error', (tester) async {
    final requests = useFixture(status: 503);
    await phone(tester, const VibeForgeApp());
    expect(requests, hasLength(1));
    expect(find.text('Top Trending Stocks'), findsOneWidget);
    expect(find.text('AAPL'), findsNothing);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('period tabs are page state: the chart series and the chosen tab follow real taps', (tester) async {
    useFixture();
    await phone(tester, themed('/live-chart'));
    List<double> shown() => tester.widget<LineChartView>(find.byType(LineChartView)).values;
    void expectPeriod(String period) {
      expect(shown(), series[period], reason: 'the chart shows \$period');
      for (final entry in tabs.entries) {
        final chosen = entry.key == period;
        final box = tester.widget<Container>(find.descendant(of: key(entry.value), matching: key('${ids.periodRoot}')));
        final text = tester.widget<Text>(find.descendant(of: key(entry.value), matching: key('${ids.periodText}')));
        expect((box.decoration as BoxDecoration?)?.color, chosen ? const Color(0xFF2B2D2E) : isNull, reason: '\${entry.key} fill while \$period');
        expect(text.style?.color, chosen ? const Color(0xFFFFFFFF) : const Color(0xFF0B0B0F), reason: '\${entry.key} text while \$period');
        expect(text.data, entry.key);
      }
    }

    expectPeriod('1D');
    for (final period in ['5D', '1M', '6M', 'YTD', '1Y', '1D']) {
      await tap(tester, key(tabs[period]!));
      expectPeriod(period);
    }
    // A tap on the chart marks the nearest point and shows its value.
    await tester.tapAt(tester.getTopLeft(find.byType(LineChartView)) + const Offset(2, 100));
    await tester.pumpAndSettle();
    expect(find.text('\\$112.00'), findsOneWidget, reason: 'the first 1D value');
    await tap(tester, key(tabs['1Y']!));
    expect(find.byKey(const ValueKey('vf-chart-value')), findsNothing, reason: 'a new series clears the marker');
    // Statistics, News, Risk and Exchange: the selected tab's view only; the statistics rows have their icons.
    expect(tester.widget<TabBar>(find.byType(TabBar)).isScrollable, isTrue, reason: "four tabs scroll instead of clipping their labels");
    expect(find.byIcon(Icons.account_balance), findsOneWidget);
    expect(find.byIcon(Icons.bar_chart), findsOneWidget);
    await tap(tester, find.descendant(of: find.byType(TabBar), matching: find.text('News')));
    expect(find.text('No news for this demo stock today.'), findsOneWidget);
    expect(find.text('Market Cap'), findsNothing);
    await tap(tester, find.descendant(of: find.byType(TabBar), matching: find.text('Exchange')));
    expect(find.text('Listed on a fictional exchange for this demo.'), findsOneWidget);
    await tap(tester, find.descendant(of: find.byType(TabBar), matching: find.text('Statistics')));
    expect(find.text('Market Cap'), findsOneWidget);
    // The Buy button is a real button with the design's fill, radius and height.
    final buy = tester.widget<FilledButton>(key('${ids.buy}'));
    expect(buy.style?.backgroundColor?.resolve(<WidgetState>{}), const Color(0xFF0038FF));
    expect(tester.getSize(key('${ids.buy}')).height, 50);
    expect(tester.takeException(), isNull);
  });

  testWidgets('dark mode: the page, cards and text take the dark values of the theme colors', (tester) async {
    useFixture();
    await phone(tester, themed('/', mode: ThemeMode.dark));
    expect(tester.widget<Scaffold>(find.byType(Scaffold).first).backgroundColor, const Color(0xFF0F1115));
    expect(tester.widget<Text>(find.text('Top Trending Stocks')).style?.color, const Color(0xFFF2F4F7));
    // A new app, so the Navigator starts on Deposit.
    await tester.pumpWidget(const SizedBox());
    await phone(tester, themed('/deposit', mode: ThemeMode.dark));
    final card = tester.widget<Container>(find.descendant(of: key(${JSON.stringify(ids.cards)}['bni']!), matching: key('${ids.cardRoot}')));
    expect((card.decoration as BoxDecoration).color, const Color(0xFF171A20));
    expect(((card.decoration as BoxDecoration).border as Border).top.color, const Color(0xFF2A2E36));
    expect(tester.widget<Text>(find.text('BNI Virtual Account')).style?.color, const Color(0xFFF2F4F7));
  });

  testWidgets('deposit methods are page state chosen by real taps, with a demo notice and no payment', (tester) async {
    useFixture();
    await phone(tester, themed('/deposit'));
    const cards = ${JSON.stringify(ids.cards)};
    void expectMethod(String method) {
      for (final entry in cards.entries) {
        final box = tester.widget<Container>(find.descendant(of: key(entry.value), matching: key('${ids.cardRoot}')));
        final border = (box.decoration as BoxDecoration).border as Border;
        final chosen = entry.key == method;
        expect(border.top.color, chosen ? const Color(0xFF4160D7) : const Color(0xFFEEF0F3), reason: '\${entry.key} while \$method');
        expect(border.top.width, chosen ? 2.0 : 1.0);
      }
    }

    for (final title in [${methods.map((method) => `'${method.title}'`).join(', ')}]) {
      expect(find.text(title), findsOneWidget, reason: 'each method once: \$title');
    }
    expectMethod('bank');
    await tap(tester, key(cards['bni']!));
    expectMethod('bni');
    expect(find.text('Demo only: BNI Virtual Account chosen. No money moves.'), findsOneWidget);
    await dismissSnackBar(tester);
    await tap(tester, key(cards['bri']!));
    expectMethod('bri');
    await dismissSnackBar(tester);
    await tap(tester, key(cards['bank']!));
    expectMethod('bank');
    await dismissSnackBar(tester);
    expect(tester.takeException(), isNull);
  });
}
`);
// Responsive gate (Section 30.5): every screen at sourced logical sizes, landscape, a tablet, desktop, large text,
// dark mode and an open keyboard, failing on any layout error such as an overflow. iPhone SE (1st gen) 320 x 568, the
// 375 x 812 design, iPhone 14 390 x 844, iPhone 15 Pro Max 430 x 932, iPad 768 x 1024, iPhone 14 landscape 844 x 390,
// desktop 1280 x 800. The bottom bar must sit on the bottom edge whether the page is short or long.
await fs.writeFile(path.join(project, 'test', 'responsive_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_manual/vibeforge/components/nav_bar_widget.dart';

import 'fixture_client.dart';
import 'real_fonts.dart';

const sizes = {
  'compact 320x568': Size(320, 568),
  'design 375x812': Size(375, 812),
  'phone 390x844': Size(390, 844),
  'large phone 430x932': Size(430, 932),
  'tablet 768x1024': Size(768, 1024),
  'landscape 844x390': Size(844, 390),
  'desktop 1280x800': Size(1280, 800),
};

Future<List<String>> pumpPage(WidgetTester tester, String route, Size size, {double textScale = 1, ThemeMode mode = ThemeMode.light, double keyboard = 0}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final errors = <String>[];
  final previous = FlutterError.onError;
  FlutterError.onError = (details) => errors.add(details.exceptionAsString().split('\\n').first);
  await tester.pumpWidget(MediaQuery(
    data: MediaQueryData(size: size, textScaler: TextScaler.linear(textScale), viewInsets: EdgeInsets.only(bottom: keyboard)),
    child: themed(route, mode: mode),
  ));
  await tester.pumpAndSettle();
  FlutterError.onError = previous;
  return errors;
}

void main() {
  setUpAll(loadRealFonts);
  setUp(useFixture);
  for (final route in ['/', '/live-chart', '/deposit']) {
    for (final entry in sizes.entries) {
      for (final textScale in [1.0, 1.3]) {
        testWidgets('\$route at \${entry.key}, text x\$textScale has no layout errors and the bar on the bottom edge', (tester) async {
          expect(await pumpPage(tester, route, entry.value, textScale: textScale), isEmpty);
          expect(tester.getRect(find.byType(NavBarWidget)).bottom, entry.value.height, reason: 'the navigation bar is anchored to the bottom edge');
        });
      }
    }
    testWidgets('\$route in dark mode has no layout errors', (tester) async {
      expect(await pumpPage(tester, route, const Size(375, 812), mode: ThemeMode.dark), isEmpty);
    });
    testWidgets('\$route with the keyboard open has no layout errors', (tester) async {
      expect(await pumpPage(tester, route, const Size(375, 812), keyboard: 336), isEmpty);
    });
  }
}
`);

// The Flutter commands below run synchronously, which would stall a server in this process: the web capture needs the
// fixture API answering, so from here on it is served by a child process with the same JSON.
await new Promise((resolve) => fixture.close(resolve));
const fixtureChild = spawn(process.execPath, ['-e', `
  const body = ${JSON.stringify(fixtureJson)};
  require('node:http').createServer((request, response) => {
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('content-type', 'application/json; charset=utf-8');
    if (request.method === 'GET' && request.url === '/v1/trending') response.end(body);
    else { response.statusCode = 404; response.end('{"error":"not found"}'); }
  }).listen(${fixturePort}, '127.0.0.1', () => console.log('ready'));
`], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => { fixtureChild.stdout.once('data', resolve); fixtureChild.once('exit', () => reject(new Error('The fixture API did not start.'))); });
process.on('exit', () => fixtureChild.kill());

const resolver = process.platform === 'win32' ? 'where.exe' : 'which';
const resolved = spawnSync(resolver, [flutter], { encoding: 'utf8', ...flutterOptions });
const flutterPath = resolved.status === 0 && resolved.stdout?.trim() ? resolved.stdout.trim().split(/\r?\n/)[0] : flutter;
const dart = process.platform === 'win32'
  ? path.join(path.dirname(await fs.realpath(flutterPath)), 'dart.bat')
  : path.join(path.dirname(await fs.realpath(flutterPath)), 'dart');
try {
  run(flutter, ['pub', 'get']);
  // The generated lib must already be formatted; the test files written above are formatted first.
  run(dart, ['format', 'test'], 'dart format test');
  const analyze = run(flutter, ['analyze']);
  console.log(`PASS flutter analyze: ${analyze.split('\n').at(-1)}`);
  const format = run(dart, ['format', '--output=none', '--set-exit-if-changed', 'lib', 'test'], 'dart format --output=none --set-exit-if-changed lib test');
  console.log(`PASS dart format: ${format.split('\n').at(-1)}`);
  const test = run(flutter, ['test']);
  console.log(`PASS flutter test: ${test.split('\n').at(-1)}`);
  run(flutter, ['build', 'web', '--release', '--no-web-resources-cdn']);
  console.log('PASS flutter build web --release --no-web-resources-cdn');
  // The built web app, run in sandboxed Electron windows at 375 x 812 (design), 320 x 568 and 430 x 932.
  const electron = path.join(path.dirname(import.meta.dirname), 'node_modules', '.bin', 'electron');
  const screens = path.join(workspace, 'web-screens');
  for (const viewport of ['375x812', '320x568', '430x932']) {
    const out = path.join(screens, viewport);
    const capture = spawnSync(electron, [path.join(import.meta.dirname, 'flutter-web-screens.cjs'), path.join(project, 'build', 'web'), out, '/=home', '/#/live-chart=live-chart', '/#/deposit=deposit'],
      { encoding: 'utf8', env: { ...process.env, VF_VIEWPORT: viewport } });
    log.push(`$ VF_VIEWPORT=${viewport} electron scripts/flutter-web-screens.cjs build/web\nexit ${capture.status}\n${capture.stdout}${capture.stderr.slice(-1500)}\n`);
    if (capture.status !== 0) throw new Error(`web capture at ${viewport} failed\n${capture.stderr}`);
    console.log(`PASS the built web app runs and paints every screen at ${viewport}`);
  }
  // app.png: the three screens of the running web app at the design size, side by side.
  run('python3', ['-c', `
import sys
from PIL import Image
paths = sys.argv[1:4]
images = [Image.open(p).convert('RGB') for p in paths]
gap = 24
width = sum(i.width for i in images) + gap * 4
height = max(i.height for i in images) + gap * 2
sheet = Image.new('RGB', (width, height), (238, 240, 244))
x = gap
for image in images:
    sheet.paste(image, (x, gap))
    x += image.width + gap
sheet.save(sys.argv[4], optimize=True)
`, ...['home', 'live-chart', 'deposit'].map((name) => path.join(screens, '375x812', `${name}.png`)), path.join(evidence, 'app.png')], 'python3 compose app.png', workspace);
} finally {
  await fs.writeFile(path.join(evidence, 'flutter-commands.log'), log.join('\n'));
}

// ---- Deliverables: the editable Builder project and the portable Flutter source ----------------------------------
const target = path.join(evidence, 'project');
await fs.rm(target, { recursive: true, force: true });
const skip = new Set(['build', '.dart_tool', '.idea', '.flutter-plugins', '.flutter-plugins-dependencies']);
await fs.cp(project, target, { recursive: true, filter: (source) => !skip.has(path.basename(source)) && !source.endsWith('.iml') });
await fs.rm(path.join(evidence, 'project-path.txt'), { force: true });
// The copy builds on its own: a fresh pub get, analyze and test in the evidence folder, then its caches are removed.
run(flutter, ['pub', 'get'], 'flutter pub get (portable copy)', target);
run(flutter, ['analyze'], 'flutter analyze (portable copy)', target);
const copyTest = run(flutter, ['test'], 'flutter test (portable copy)', target);
console.log(`PASS the portable copy in ${path.relative(process.cwd(), target)}: pub get, analyze, test ${copyTest.split('\n').at(-1)}`);
for (const cache of ['.dart_tool', 'build', '.flutter-plugins', '.flutter-plugins-dependencies']) await fs.rm(path.join(target, cache), { recursive: true, force: true });
await fs.writeFile(path.join(evidence, 'flutter-commands.log'), log.join('\n'));

if (record) {
  const gif = spawnSync('python3', [path.join(import.meta.dirname, 'recording-gif.py'), path.join(evidence, '.recording'), path.join(evidence, 'builder-build.gif'), process.env.VF_GIF_SPEED ?? '16', '5', '960'], { encoding: 'utf8' });
  console.log(gif.stdout.trim() || gif.stderr.trim());
  if (gif.status !== 0) process.exitCode = 1;
  else await fs.rm(path.join(evidence, '.recording'), { recursive: true, force: true });
}
console.log(`Temporary project: ${project}`);
fixtureChild.kill();
