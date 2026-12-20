// ACC-0002: build the finance app in the Flutter Builder from the finance design, through the GUI only, then prove the
// generated Flutter app with the real SDK.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-builder-finance-e2e.mjs <design.vfdesign.json> <evidence-dir>
// 1. flutter create a disposable project; the design (and its images) is saved into the project's .vibeforge/design,
//    where Design Studio keeps project designs. The source design file is only read.
// 2. In Electron: create the Builder app, open Pages → "Add pages from Design Studio…", choose the design and its
//    Home, Live Chart and Deposit frames, add them, make Home the start page, delete the starter page, generate Dart
//    and use it as the app entry.
// 3. flutter analyze, a widget test of the generated pages, and flutter build web.
// The project is kept at <evidence-dir>/project-path.txt's location for the runtime steps that follow.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const [source, evidenceArg] = process.argv.slice(2);
// Widget IDs the GUI gave actions to, for the runtime navigation test.
const navigation = {};
let doc;
assert.ok(source && evidenceArg, 'Usage: desktop-builder-finance-e2e.mjs <design.vfdesign.json> <evidence-dir>');
const evidence = path.resolve(evidenceArg);
const shots = path.join(evidence, 'screenshots');
await fs.mkdir(shots, { recursive: true });
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-finance-app-'));
const project = path.join(workspace, 'finance_app');
const log = [];

function run(args, label = `flutter ${args.join(' ')}`) {
  const started = Date.now();
  const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', env: { ...process.env, CI: 'true' }, maxBuffer: 64 * 1024 * 1024, ...flutterOptions });
  const output = `${result.stdout}\n${result.stderr}`.trim();
  log.push(`$ ${label}\nexit ${result.status} in ${((Date.now() - started) / 1000).toFixed(1)} s\n${output.slice(-4000)}\n`);
  if (result.status !== 0) throw new Error(`${label} failed (${result.status})\n${output.slice(-6000)}`);
  return output;
}

const created = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.acceptance', '--platforms', 'web,macos', '--project-name', 'finance_app', project], { encoding: 'utf8', ...flutterOptions });
if (created.status !== 0) throw new Error(`flutter create failed\n${created.stderr}`);
const design = JSON.parse(await fs.readFile(source, 'utf8'));
const designFolder = path.join(project, '.vibeforge', 'design');
await fs.mkdir(designFolder, { recursive: true });
await fs.copyFile(source, path.join(designFolder, `00000000-0000-4000-8000-0000000000f1--${design.name}.vfdesign.json`));
await fs.cp(path.join(path.dirname(source), 'assets'), path.join(designFolder, 'assets'), { recursive: true });
const documentPath = path.join(project, '.vibeforge', 'builder', 'app.vfapp.json');
const saved = async () => JSON.parse(await fs.readFile(documentPath, 'utf8'));
async function waitForDocument(predicate, label, timeout = 30000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(150);
  }
  throw new Error(`Saved app did not reach: ${label}`);
}

await journeys('Finance Builder', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, replaceFocused, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved' && !document.querySelector('header button[disabled]:not([aria-label="Undo"]):not([aria-label="Redo"])')`, 'save to finish', 60000);
  const choose = (label, value) => evaluate(`(() => {
    const select = document.querySelector('select[aria-label=${JSON.stringify(label)}]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const fill = async (label, value) => {
    await click(await center(`[aria-label=${JSON.stringify(label)}]`));
    await replaceFocused(value);
  };
  const started = Date.now();
  // The centre of a button once its position has stopped moving and it is the topmost element there: the
  // inspector lays out in several passes after a page opens, and a click computed mid-layout lands beside it.
  const settledCenter = async (selector, text) => {
    let last = '';
    for (const deadline = Date.now() + 15000; Date.now() < deadline; await delay(150)) {
      const found = await evaluate(`(() => {
        const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.includes(${JSON.stringify(text)}));
        if (!button || button.disabled) return null;
        const box = button.getBoundingClientRect();
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        return button.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
      })()`);
      const key = JSON.stringify(found);
      if (found && key === last) return found;
      last = key;
    }
    throw new Error(`${text} did not settle under ${selector}`);
  };
  // Pages are picked by route: the starter page is also named Home.
  // The left panel shows one rail section at a time.
  const showPanel = async (rail) => {
    const selector = `[data-reveal-tab="rail-${rail}"]`;
    if (await evaluate(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') !== 'true'`)) await click(await center(selector));
    await waitFor(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`, `${rail} panel`);
  };
  const openPage = async (route) => {
    await showPanel('pages');
    const point = await evaluate(`(() => {
      const button = [...document.querySelectorAll('[aria-label="Pages"] li button')].find((b) => b.querySelector('.font-mono')?.textContent === ${JSON.stringify(route)});
      const box = button.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await click(point);
    await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"] .font-mono')?.textContent === ${JSON.stringify(route)}`, `${route} open`);
    await idle();
  };

  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Finance App');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree', 30000);
  const starter = (await waitForDocument((d) => d.pages.length === 1, 'created app')).pages[0];
  pass('create the "Finance App" Builder app in a new Flutter project');

  await click(await center('button[aria-label="Pages panel"]'));
  await click(await centerOfText('button', 'Add pages from Design Studio…'));
  await waitFor(`[...document.querySelectorAll('select[aria-label="Design"] option')].some((o) => o.textContent === ${JSON.stringify(design.name)})`, 'design list', 30000);
  const designId = await evaluate(`[...document.querySelectorAll('select[aria-label="Design"] option')].find((o) => o.textContent === ${JSON.stringify(design.name)}).value`);
  await choose('Design', designId);
  for (const frame of ['Home', 'Live Chart', 'Deposit']) {
    await waitFor(`!!document.querySelector('input[aria-label="Convert ${frame}"]')`, `${frame} frame`, 30000);
    await click(await center(`input[aria-label="Convert ${frame}"]`));
  }
  // This journey adds per-widget page state to the tabs and cards, so it keeps design instances as editable widgets.
  // Shared components with parameters are covered by their own conversion run (ACC-0002B components).
  await choose('Design components', 'expand');
  await screenshot('finance-builder-01-import-dialog');
  await click(await centerOfText('[role="dialog"] button', 'Add 3 pages'));
  await waitFor(`!!document.querySelector('[aria-label="Conversion report"]')`, 'conversion report', 120000);
  const report = await evaluate(`document.querySelector('[aria-label="Conversion report"]').innerText`);
  await fs.writeFile(path.join(evidence, 'conversion-report.txt'), `${report}\n`);
  await screenshot('finance-builder-02-conversion-report');
  doc = await waitForDocument((d) => d.pages.length === 4, 'three converted pages');
  const pages = Object.fromEntries(doc.pages.map((page) => [page.name, page]));
  assert.deepEqual(['Home', 'Live Chart', 'Deposit'].map((name) => pages[name]?.route), ['/home', '/live-chart', '/deposit']);
  const types = Object.values(doc.widgets).reduce((counts, widget) => ({ ...counts, [widget.type]: (counts[widget.type] ?? 0) + 1 }), {});
  assert.ok(types.VectorPath > 20 && types.Row > 5 && types.Text > 80 && types.Image === 1, JSON.stringify(types));
  const asset = Object.values(doc.widgets).find((widget) => widget.type === 'Image').props.asset;
  await fs.access(path.join(project, asset));
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /\n {2}assets:\n {4}- assets\/vibeforge\//);
  await click(await centerOfText('[role="dialog"] button', 'Done'));
  pass(`add Home, Live Chart and Deposit from the design through "Add pages from Design Studio" (${Object.keys(doc.widgets).length} widgets: ${types.Text} Text, ${types.VectorPath} Vector, ${types.Row} Row, ${types.Column ?? 0} Column, 1 asset Image)`);

  // Page properties expose the three top-level editors requested by the shell parity row.
  await openPage('/home');
  await waitFor(`!!document.querySelector('[role="tablist"][aria-label="Page properties"] button')`, 'page properties tabs');
  await evaluate(`document.querySelector('[role="tablist"][aria-label="Page properties"] button')?.click()`);
  await waitFor(`!!document.querySelector('#page-parameters [aria-label="New parameter variable name"]')`, 'Page Parameters editor');
  await fill('New parameter variable name', 'probe');
  await fill('New parameter variable initial value', 'window');
  await click(await center('[aria-label="Add parameter variable"]'));
  doc = await waitForDocument((d) => d.pages.find((candidate) => candidate.route === '/home')?.params?.some((variable) => variable.name === 'probe'), 'page parameter saved');
  await click(await center('[aria-label="Delete parameter variable probe"]'));
  doc = await waitForDocument((d) => !(d.pages.find((candidate) => candidate.route === '/home')?.params ?? []).some((variable) => variable.name === 'probe'), 'page parameter removed');
  await evaluate(`([...document.querySelectorAll('[role="tablist"][aria-label="Page properties"] button')].find((button) => button.textContent.includes('Page Imports')))?.click()`);
  await waitFor(`!!document.querySelector('#page-imports [data-page-imports]')`, 'Page Imports editor');
  await evaluate(`([...document.querySelectorAll('[role="tablist"][aria-label="Page properties"] button')].find((button) => button.textContent.includes('Route Settings')))?.click()`);
  await waitFor(`document.querySelector('#page-route input[name="route"]')?.value === '/home'`, 'Route Settings editor');
  pass('page properties open Page Parameters, Page Imports and Route Settings; parameter edits persist and the route path is visible');

  // Make Home the start page, then delete the starter page — both in the page settings.
  await openPage('/home');
  await click(await settledCenter('[aria-label="Route settings"] button', 'Make start page'));
  doc = await waitForDocument((d) => d.startPageId === pages.Home.id, 'Home is the start page');
  await idle();
  await openPage(starter.route);
  await click(await center('[aria-label="Route settings"] button[aria-label="Delete page"]'));
  doc = await waitForDocument((d) => d.pages.length === 3, 'starter page deleted');
  await idle();
  await openPage('/home');
  await waitFor(`!!document.querySelector('img[data-widget-id][src^="data:image/png"]')`, 'avatar asset on the canvas', 15000);
  await delay(1500);
  await screenshot('finance-builder-03-home-in-builder');
  for (const name of ['Live Chart', 'Deposit']) {
    await openPage(pages[name].route);
    await delay(1500);
    await screenshot(`finance-builder-0${name === 'Live Chart' ? 4 : 5}-${name.toLowerCase().replace(' ', '-')}-in-builder`);
  }
  pass('make Home the start page and delete the starter page in the page settings');

  // Navigation and demo feedback, set in the Builder like a user would: find the widget with the widget tree's
  // search, select its row, then add an On tap action in the Actions inspector. Data is fictional; actions that
  // would trade or move money only show a demo notice.
  const press = (key) => driver.press(key);
  const pageRoots = () => Object.fromEntries(doc.pages.map((page) => [page.route, page.rootId]));
  const inPage = (route, name) => {
    const ids = [];
    const visit = (id) => { ids.push(id); for (const child of doc.widgets[id].children) visit(child); };
    visit(pageRoots()[route]);
    const found = ids.find((id) => doc.widgets[id].name === name);
    assert.ok(found, `${name} on ${route}`);
    return found;
  };
  const selectWidget = async (route, name) => {
    const id = inPage(route, name);
    const row = `[data-widget-row="${id}"] button[data-row-label]`;
    for (let attempt = 1; ; attempt++) {
      await showPanel('tree');
      await click(await center('input[aria-label="Search widget tree"]'));
      await replaceFocused(name);
      await waitFor(`!!document.querySelector('${row}')`, `${name} row`);
      await evaluate(`document.querySelector('${row}')?.scrollIntoView({ block: 'center' })`);
      // A dev-server reload (Fast Refresh after a source edit) remounts the Builder and resets its panels; the
      // document is saved, so the step starts over from the panel instead of failing.
      const point = await settledCenter(row, '').catch(() => null);
      const rail = await evaluate(`document.querySelector('[data-reveal-tab][aria-pressed="true"]')?.dataset.revealTab`);
      if (point && rail === 'rail-tree') await click(point);
      const selected = await waitFor(`document.querySelector('[data-widget-row="${id}"]')?.getAttribute('aria-selected') === 'true'`, `${name} selected`, 4000).then(() => true, () => false);
      if (selected) break;
      const now = await evaluate(`document.querySelector('[data-reveal-tab][aria-pressed="true"]')?.dataset.revealTab`);
      console.log(`  retry selecting ${name} (attempt ${attempt}; rail before click ${rail}, after ${now})`);
      if (attempt === 5) throw new Error(`${name} was not selected`);
      if (await evaluate(`!!document.querySelector('[role="dialog"]')`)) { await driver.press('Escape'); await delay(300); }
    }
    await click(await center('input[aria-label="Search widget tree"]'));
    await replaceFocused('');
    await idle();
    return id;
  };
  const navigateOnTap = async (route, name, target) => {
    const id = await selectWidget(route, name);
    await choose('Add On tap action', target === 'back' ? 'back' : 'navigate');
    doc = await waitForDocument((d) => d.widgets[id].actions?.onTap?.length === 1, `${name} On tap action`);
    await idle();
    if (target !== 'back') {
      const page = doc.pages.find((entry) => entry.route === target);
      await choose('Navigate to page', page.id);
      doc = await waitForDocument((d) => d.widgets[id].actions.onTap[0].page === page.id, `${name} navigates to ${target}`);
      await idle();
    }
    return id;
  };
  const noticeOnTap = async (route, name, message) => {
    const id = await selectWidget(route, name);
    await choose('Add On tap action', 'snackBar');
    doc = await waitForDocument((d) => d.widgets[id].actions?.onTap?.length === 1, `${name} notice action`);
    await idle();
    await click(await center('input[aria-label="Message"]'));
    await replaceFocused(message);
    await press('Enter');
    doc = await waitForDocument((d) => d.widgets[id].actions.onTap[0].message?.literal === message, `${name} notice text`);
    await idle();
    return id;
  };
  // Home and Deposit are the bottom bar's tabs (page settings > Navigation bar), so the app shares one shell for them:
  // a tab switch keeps each tab's state and never piles up routes. The design draws its own bar on each tab page.
  const makeTab = async (route, label, icon) => {
    await openPage(route);
    const page = doc.pages.find((entry) => entry.route === route);
    await click(await settledCenter('input[aria-label="Tab label"]', ''));
    await replaceFocused(label);
    await choose('Tab icon', icon);
    await idle();
    await click(await center('input[aria-label="Show on navigation bar"]'));
    doc = await waitForDocument((d) => d.pages.find((entry) => entry.id === page.id).navBar?.label === label, `${route} is the ${label} tab`);
    await idle();
  };
  await makeTab('/home', 'Home', 'home');
  await makeTab('/deposit', 'Wallet', 'account_balance_wallet');
  await choose('Navigation bar style', 'custom');
  doc = await waitForDocument((d) => d.navBarStyle === 'custom', 'tab pages draw their own bar');
  await idle();
  await screenshot('finance-builder-05b-navigation-bar-tabs');
  pass('make Home and Deposit the navigation bar tabs (Home, Wallet) drawn by the pages, in the page settings');

  await openPage('/home');
  navigation.homeChart = await navigateOnTap('/home', 'ChartItem', '/live-chart');
  navigation.homeWallet = await navigateOnTap('/home', 'WalletItem', '/deposit');
  navigation.homeAapl = await navigateOnTap('/home', 'StockRow', '/live-chart');
  navigation.homeProfile = await noticeOnTap('/home', 'ProfileItem', 'Profile is not part of this demo app.');
  await openPage('/live-chart');
  navigation.chartBack = await navigateOnTap('/live-chart', 'Back', 'back');
  navigation.buy = await noticeOnTap('/live-chart', 'BuyStockButton', 'Demo only: no real trade is made.');
  await openPage('/deposit');
  // Deposit is a bottom-bar tab: its Back goes to the Home tab, as the shell has no route below a tab.
  navigation.depositBack = await navigateOnTap('/deposit', 'Back', '/home');
  navigation.depositHome = await navigateOnTap('/deposit', 'HomeItem', '/home');
  navigation.depositChart = await navigateOnTap('/deposit', 'ChartItem', '/live-chart');
  await screenshot('finance-builder-06-deposit-actions');
  pass('set navigation (bottom bar tab switches, stock row, back) and demo notices with the widget tree search and the Actions inspector');

  // Page state, set like a user would (ACC-0002-RT): a page variable, an Update state action on each choice, and
  // conditional values that style the chosen one. The chosen look is a condition of the state, never a fixed style.
  const scoped = (group, selector) => `document.querySelector('[role="group"][aria-label=${JSON.stringify(group)}] ${selector}')`;
  const chooseIn = (group, label, value) => evaluate(`(() => {
    const select = ${scoped(group, `select[aria-label=${JSON.stringify(label)}]`)};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const typeIn = async (selector, value) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
    await click(await center(selector));
    await replaceFocused(value);
    await press('Enter');
  };
  // Use the adjacent hex field instead of opening the native color picker; this is deterministic on Windows and
  // exercises React's real keyboard/change path a user uses.
  const pickColor = async (label, hex) => {
    const selector = `input[aria-label=${JSON.stringify(`${label} hex`)}]`;
    await click(await center(selector));
    await replaceFocused(hex);
    await press('Enter');
    return true;
  };
  const addPageVariable = async (route, name, initial) => {
    await openPage(route);
    await showPanel('state');
    await click(await center('input[aria-label="New page variable name"]'));
    await replaceFocused(name);
    await choose('New page variable type', 'String');
    await click(await center('input[aria-label="New page variable initial value"]'));
    await replaceFocused(initial);
    await click(await center('button[aria-label="Add page variable"]'));
    doc = await waitForDocument((d) => d.pages.find((page) => page.route === route).state?.some((variable) => variable.name === name && variable.initial === initial), `page variable ${name}`);
    await idle();
  };
  // One conditional case on a property of the selected widget: `variable op value` gives `apply`'s value.
  const conditionalCase = async (id, prop, label, variable, op, compared, apply) => {
    const group = `Conditional values of ${label}`;
    await evaluate(`document.querySelector('button[aria-label="Add conditional value for ${label}"]').scrollIntoView({ block: 'center' })`);
    await click(await center(`button[aria-label="Add conditional value for ${label}"]`));
    doc = await waitForDocument((d) => d.widgets[id].conditional?.[prop]?.length === 1, `${label} case`);
    await idle();
    // A new case compares the first variable; choose it only when it is another one.
    if (await evaluate(`${scoped(group, 'select[aria-label="Condition 1 value"]')}.value`) !== `page:${variable}`) {
      await chooseIn(group, 'Condition 1 value', `page:${variable}`);
      await idle();
    }
    await waitFor(`!${scoped(group, 'select[aria-label="Condition 1 operator"]')}.closest('fieldset').disabled`, 'inspector enabled');
    await chooseIn(group, 'Condition 1 operator', op);
    doc = await waitForDocument((d) => d.widgets[id].conditional[prop][0].condition.terms[0].op === op, `${label} operator`);
    await idle();
    await typeIn(`[role="group"][aria-label="${group}"] input[aria-label="Condition 1 compared value"]`, compared);
    doc = await waitForDocument((d) => d.widgets[id].conditional[prop][0].condition.terms[0].right?.literal === compared, `${label} compared value`);
    await idle();
    await apply(`${label} case 1 value`);
    await idle();
  };
  const setCaseColor = (id, prop, hex) => async (label) => {
    assert.equal(await pickColor(label, hex), true, `${label} hex field exists`);
    doc = await waitForDocument((d) => String(d.widgets[id].conditional[prop][0].value ?? '').toUpperCase() === hex.toUpperCase(), `${label} ${hex}`);
  };
  const clearCase = (id, prop) => async (label) => {
    await click(await center(`button[aria-label="Clear ${label}"]`));
    doc = await waitForDocument((d) => d.widgets[id].conditional[prop][0].value === null, `${label} cleared`);
  };
  const setStateOnTap = async (route, name, variable, value) => {
    const id = await selectWidget(route, name);
    await choose('Add On tap action', 'updateState');
    doc = await waitForDocument((d) => d.widgets[id].actions?.onTap?.[0]?.type === 'updateState', `${name} Update state`);
    await idle();
    await choose('Variable', `page:${variable}`);
    await idle();
    await typeIn('input[aria-label="New value"]', value);
    doc = await waitForDocument((d) => d.widgets[id].actions.onTap[0].target.name === variable && d.widgets[id].actions.onTap[0].value?.literal === value, `${name} sets ${variable} to ${value}`);
    await idle();
    return id;
  };
  const chosenTab = '#2b2d2e';
  const tabs = [['Layer1DSelected', 'Label', '1D'], ['Layer5DBox', 'Layer5D', '5D'], ['Layer1MBox', 'Layer1M', '1M'], ['Layer6MBox', 'Layer6M', '6M'], ['YTDBox', 'YTD', 'YTD'], ['Layer1YBox', 'Layer1Y', '1Y']];
  await addPageVariable('/live-chart', 'period', '1D');
  navigation.periods = {};
  for (const [box, label, period] of tabs) {
    const boxId = await setStateOnTap('/live-chart', box, 'period', period);
    const first = period === '1D';
    // The design draws 1D chosen; the other periods get the same rounded fill while chosen.
    if (!first) {
      await typeIn('input[aria-label="Corner radius"]', '6');
      doc = await waitForDocument((d) => d.widgets[boxId].props.borderRadius === 6, `${box} corner radius`);
      await idle();
    }
    await conditionalCase(boxId, 'color', 'Color', 'period', first ? '!=' : '==', period, first ? clearCase(boxId, 'color') : setCaseColor(boxId, 'color', chosenTab));
    const labelId = await selectWidget('/live-chart', label);
    await conditionalCase(labelId, 'color', 'Color', 'period', first ? '!=' : '==', period, setCaseColor(labelId, 'color', first ? '#0b0b0f' : '#ffffff'));
    navigation.periods[period] = { box: boxId, label: labelId };
  }
  await screenshot('finance-builder-07-period-tab-state');
  const cards = [['MethodCard', 'bank'], ['MethodCard2', 'bni'], ['MethodCard3', 'mandiri'], ['MethodCard4', 'mandiri2']];
  await addPageVariable('/deposit', 'method', 'bank');
  navigation.methods = {};
  for (const [card, method] of cards) {
    const cardId = await setStateOnTap('/deposit', card, 'method', method);
    if (method === 'bank') {
      await conditionalCase(cardId, 'borderColor', 'Border color', 'method', '!=', method, clearCase(cardId, 'borderColor'));
    } else {
      await conditionalCase(cardId, 'borderColor', 'Border color', 'method', '==', method, setCaseColor(cardId, 'borderColor', '#4160d7'));
      // The border width shows once the border has a conditional color.
      await typeIn('input[aria-label="Border width"]', '2');
      doc = await waitForDocument((d) => d.widgets[cardId].props.borderWidth === 2, `${card} border width`);
      await idle();
    }
    navigation.methods[method] = cardId;
  }
  await screenshot('finance-builder-08-deposit-method-state');
  pass('make the Live Chart period tabs and the Deposit method cards page state: page variables, Update state on tap, and conditional colors and borders in the inspector');

  await click(await centerOfText('header button', 'Generate Dart'));
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((s) => /Wrote \\d+/.test(s.textContent))`, 'generation report', 180000);
  for (const file of ['app.dart', 'vectors.dart', 'pages/home_page.dart', 'pages/live_chart_page.dart', 'pages/deposit_page.dart']) await fs.access(path.join(project, 'lib', 'vibeforge', file));
  await click(await centerOfText('header button', 'Use as app entry'));
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('lib/main.dart now starts the Builder app')`, 'entry notice');
  pass(`generate Dart and use it as the app entry, all in the GUI (${((Date.now() - started) / 1000).toFixed(0)} s)`);
}, async () => {
  await fs.writeFile(path.join(evidence, 'project-path.txt'), `${project}\n`);
});
if (process.exitCode) process.exit(process.exitCode);

// The SDK checks run on the files the GUI wrote.
await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_app/vibeforge/app.dart';

void main() {
  Future<void> open(WidgetTester tester, String route) async {
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor(route)));
    await tester.pumpAndSettle();
  }

  testWidgets('Home shows the portfolio, markets and trending stocks', (tester) async {
    await open(tester, '/home');
    for (final text in ['Welcome Yunus 👋', 'Total investment', '\\$89,589.00', 'Today’s Market', 'Top Trending Stocks', 'AAPL', 'GOOG', 'AMZN']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.byType(CustomPaint), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Live Chart shows the chart, periods and statistics', (tester) async {
    await open(tester, '/live-chart');
    for (final text in ['Live Chart', 'Apple Inc', '\\$128.89', '1D', 'YTD', 'Statistics', 'Buy Stock']) {
      expect(find.text(text), findsWidgets, reason: text);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('real taps navigate between the screens, go back, and show demo notices', (tester) async {
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    expect(find.text('Top Trending Stocks'), findsOneWidget);
    await tester.tap(key('${navigation.homeChart}'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart opens Live Chart');
    await tester.tap(key('${navigation.buy}'));
    await tester.pump();
    expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
    // A SnackBar stays about 4 s over the bottom of the screen, as in the real app; its timer starts once it
    // has slid in. Let it go.
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await tester.tap(key('${navigation.chartBack}'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back returns to Home');
    await tester.tap(key('${navigation.homeAapl}'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'the AAPL row opens Live Chart');
    await tester.tap(key('${navigation.chartBack}'), warnIfMissed: false);
    await tester.pumpAndSettle();
    await tester.tap(key('${navigation.homeWallet}'));
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Wallet opens Deposit');
    NavigatorState navigator() => tester.state<NavigatorState>(find.byType(Navigator).first);
    expect(navigator().canPop(), isFalse, reason: 'Wallet switches tabs: Deposit is the only route');
    await tester.tap(key('${navigation.depositChart}'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart from Deposit');
    await tester.tap(key('${navigation.chartBack}'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Back from Live Chart returns to Deposit');
    await tester.tap(key('${navigation.depositBack}'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back on the Deposit tab returns to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'the Home tab is the only route');
    await tester.tap(key('${navigation.homeWallet}'));
    await tester.pumpAndSettle();
    await tester.tap(key('${navigation.depositHome}'));
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'the Home item switches to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'switching tabs never piles up routes');
    await tester.tap(key('${navigation.homeProfile}'));
    await tester.pump();
    expect(find.text('Profile is not part of this demo app.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('period tabs and deposit methods are page state chosen by real taps', (tester) async {
    Finder key(String id) => find.byKey(ValueKey('vf:\$id'));
    BoxDecoration? box(String id) => tester.widget<Container>(key(id)).decoration as BoxDecoration?;
    Color? textColor(String id) => tester.widget<Text>(key(id)).style?.color;
    Future<void> tap(String id) async {
      await tester.ensureVisible(key(id));
      await tester.pumpAndSettle();
      await tester.tap(key(id));
      await tester.pumpAndSettle();
    }
    const chosen = Color(0xFF2B2D2E);
    final periods = ${JSON.stringify(navigation.periods)};
    void expectPeriod(String period) {
      for (final entry in periods.entries) {
        final on = entry.key == period;
        expect(box(entry.value['box']!)?.color, on ? chosen : isNull, reason: '\${entry.key} fill while \$period is chosen');
        expect(textColor(entry.value['label']!), on ? const Color(0xFFFFFFFF) : const Color(0xFF0B0B0F), reason: '\${entry.key} text while \$period is chosen');
      }
    }
    await open(tester, '/live-chart');
    expectPeriod('1D');
    await tap(periods['5D']!['box']!);
    expectPeriod('5D');
    await tap(periods['YTD']!['box']!);
    expectPeriod('YTD');
    await tap(periods['1D']!['box']!);
    expectPeriod('1D');

    final methods = ${JSON.stringify(navigation.methods)};
    void expectMethod(String method) {
      for (final entry in methods.entries) {
        final border = box(entry.value)?.border as Border?;
        if (entry.key == method) {
          expect(border?.top.color, const Color(0xFF4160D7), reason: '\${entry.key} is chosen');
          expect(border?.top.width, 2.0);
        } else {
          expect(border, isNull, reason: '\${entry.key} is not chosen while \$method is');
        }
      }
    }
    await open(tester, '/deposit');
    expectMethod('bank');
    await tap(methods['bni']!);
    expectMethod('bni');
    await tap(methods['mandiri2']!);
    expectMethod('mandiri2');
    await tap(methods['bank']!);
    expectMethod('bank');
    expect(tester.takeException(), isNull);
  });

  testWidgets('Deposit lists the transfer methods', (tester) async {
    await open(tester, '/deposit');
    for (final text in ['Deposit', 'Bank Transfer', 'BNI Virtual Account']) {
      expect(find.text(text), findsWidgets, reason: text);
    }
    expect(find.text('Mandiri Virtual Account'), findsNWidgets(2));
    expect(tester.takeException(), isNull);
  });
}
`);
// Responsive gate (Revision 4, Section 30.5): every screen at sourced logical sizes, landscape, a tablet, desktop
// and large text, failing on any layout error. Sizes: iPhone SE (1st gen) 320 x 568, the 375 x 812 design,
// iPhone 14 390 x 844, iPhone 15 Pro Max 430 x 932, iPad 768 x 1024, iPhone 14 landscape 844 x 390, desktop 1280 x 800.
await fs.writeFile(path.join(project, 'test', 'responsive_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_app/vibeforge/app.dart';

const sizes = {
  'compact 320x568': Size(320, 568),
  'design 375x812': Size(375, 812),
  'phone 390x844': Size(390, 844),
  'large phone 430x932': Size(430, 932),
  'tablet 768x1024': Size(768, 1024),
  'landscape 844x390': Size(844, 390),
  'desktop 1280x800': Size(1280, 800),
};

void main() {
  for (final route in ['/home', '/live-chart', '/deposit']) {
    for (final entry in sizes.entries) {
      for (final textScale in [1.0, 1.3]) {
        testWidgets('\$route at \${entry.key}, text x\$textScale has no layout errors', (tester) async {
          tester.view.physicalSize = entry.value;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final errors = <String>[];
          final previous = FlutterError.onError;
          FlutterError.onError = (details) => errors.add(details.exceptionAsString().split('\\n').first);
          await tester.pumpWidget(MediaQuery(
            data: MediaQueryData(size: entry.value, textScaler: TextScaler.linear(textScale)),
            child: MaterialApp(home: VibeForgeApp.pageFor(route)),
          ));
          await tester.pumpAndSettle();
          FlutterError.onError = previous;
          expect(errors, isEmpty);
        });
      }
    }
  }
}
`);
try {
  run(['pub', 'get']);
  const analyze = run(['analyze']);
  console.log(`PASS flutter analyze: ${analyze.split('\n').at(-1)}`);
  const test = run(['test']);
  console.log(`PASS flutter test: ${test.split('\n').at(-1)}`);
  run(['build', 'web', '--release', '--no-web-resources-cdn']);
  console.log('PASS flutter build web --release --no-web-resources-cdn');
} finally {
  await fs.writeFile(path.join(evidence, 'flutter-commands.log'), log.join('\n'));
}
console.log(`Project: ${project}`);
