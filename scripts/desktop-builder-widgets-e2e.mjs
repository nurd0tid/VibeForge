// Short Flutter Builder check in a real Electron window: charts, calendar, PIN code, signature, barcode, Markdown, data
// table, carousel, drag and drop, pickers, parallel branches, gestures, animations, Hero tags and accessibility settings
// are added through the UI only, then generated, analyzed and tested with the real Flutter SDK.
// Usage: node scripts/desktop-builder-widgets-e2e.mjs [screenshot-directory]   (needs the isolated development server)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-widgets-'));
const project = path.join(workspace, 'widgets_app');
function run(args) {
  const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', ...flutterOptions });
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${output.slice(-6000)}`);
  return output;
}
const create = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--project-name', 'widgets_app', project], { encoding: 'utf8', ...flutterOptions });
if (create.status !== 0) throw new Error(`flutter create failed\n${create.stderr}`);

// The accepted finance design, placed where Design Studio keeps project designs.
const source = path.resolve(import.meta.dirname, '../docs/overview/evidence/acceptance/design-finance-components/Finance App.vfdesign.json');
const designFolder = path.join(project, '.vibeforge', 'design');
const designId = '00000000-0000-4000-8000-0000000000f1';
await fs.mkdir(designFolder, { recursive: true });
await fs.copyFile(source, path.join(designFolder, `${designId}--Finance App.vfdesign.json`));
await fs.cp(path.join(path.dirname(source), 'assets'), path.join(designFolder, 'assets'), { recursive: true });

const saved = async () => JSON.parse(await fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8'));
const q = JSON.stringify;

await journeys('Flutter Builder widgets', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  let doc;
  const until = async (predicate, label) => {
    for (const started = Date.now(); Date.now() - started < 15000; await delay(100)) {
      doc = await saved().catch(() => undefined);
      if (doc && predicate(doc)) {
        await waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved' && !document.querySelector('header button[disabled]:not([aria-label="Undo"]):not([aria-label="Redo"])')`, 'save to finish');
        return doc;
      }
    }
    throw new Error(`Saved app did not reach: ${label}`);
  };
  const typed = (type) => Object.keys(doc.widgets).filter((id) => doc.widgets[id].type === type);
  const choose = (label, value) => evaluate(`(() => {
    const select = document.querySelector('select[aria-label=${q(label)}]');
    if (!select) throw new Error('missing select ${label}');
    if (![...select.options].some((option) => option.value === ${q(value)} && !option.disabled)) throw new Error('${label} does not offer ${value}');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${q(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const select = async (id) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await click(await center(`[data-widget-row="${id}"] button[data-row-label]`));
      if (await waitFor(`!!document.querySelector('[data-widget-row="${id}"][aria-selected="true"], [data-widget-row="${id}"] [aria-selected="true"]') || document.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute('data-widget-row') === ${q(id)}`, `${id} selected`, 2500).then(() => true, () => false)) return;
    }
    throw new Error(`Could not select ${id}`);
  };
  const add = async (parentId, query, label, type_) => {
    await select(parentId);
    const before = new Set(Object.keys(doc.widgets));
    await click(await center('[aria-label="Search widgets"]'));
    await evaluate('document.activeElement.select()');
    await type(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${q(label)}`, `${label} first`);
    await press('Enter');
    await until((d) => Object.entries(d.widgets).some(([id, widget]) => !before.has(id) && widget.type === type_), `${label} added`);
    return Object.keys(doc.widgets).find((id) => !before.has(id) && doc.widgets[id].type === type_);
  };
  const fill = async (label, value, check) => {
    const field = `#inspector-properties [aria-label=${q(label)}], #inspector-actions [aria-label=${q(label)}]`;
    await click(await center(field));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === ${q(label)}`, `${label} focused`);
    await replaceFocused(value);
    await evaluate('document.activeElement.blur()');
    await until(check, `${label} = ${value}`);
  };
  const action = async (event, value, check) => { await choose(`Add ${event} action`, value); await until(check, `${event} ${value}`); };

  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Widgets');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
  await until((d) => d.pages.length === 1, 'created app');
  const root = doc.pages[0].rootId;
  const [column] = typed('Column');
  // A scrolling page: the column is wrapped, so every widget fits whatever the device height.
  const bars = await add(column, 'bar chart', 'Bar chart', 'BarChart');
  await fill('Values', '4 -2 8', (d) => d.widgets[bars].props.values === '4 -2 8');
  await waitFor(`document.body.innerText.includes('1 issue')`, 'extra labels are an issue, not an error');
  await fill('Labels (one per line)', 'Q1\nQ2\nQ3', (d) => d.widgets[bars].props.labels === 'Q1\nQ2\nQ3');
  await fill('Height', '90', (d) => d.widgets[bars].props.height === 90);
  await waitFor(`[...document.querySelectorAll('[data-widget-id="${bars}"] [data-bar]')].map((bar) => bar.dataset.bar).join() === '4,-2,8'`, 'canvas bars');
  const refusedValues = `document.querySelector('[role="alert"], [data-sonner-toast]')?.textContent ?? ''`;
  await click(await center('#inspector-properties [aria-label="Values"]'));
  await replaceFocused('4 many');
  await evaluate('document.activeElement.blur()');
  await waitFor(`(${refusedValues}).includes('1 to 50 numbers') || document.body.innerText.includes('1 to 50 numbers')`, 'the reason bad values are refused');
  assert.equal((await saved()).widgets[bars].props.values, '4 -2 8');
  const pie = await add(column, 'pie chart', 'Pie chart', 'PieChart');
  await fill('Diameter', '80', (d) => d.widgets[pie].props.diameter === 80);
  const code = await add(column, 'barcode', 'Barcode', 'Barcode');
  await fill('Height', '40', (d) => d.widgets[code].props.height === 40);
  const table = await add(column, 'data table', 'Data table', 'DataTable');
  const markdown = await add(column, 'markdown', 'Markdown', 'Markdown');
  await fill('Markdown', '## Notes\nSome **bold** text', (d) => d.widgets[markdown].props.data === '## Notes\nSome **bold** text');
  await waitFor(`document.querySelector('[data-widget-id="${markdown}"] strong')?.textContent === 'bold'`, 'bold text on the canvas');
  await screenshot('widgets-charts');
  pass('add a bar chart, pie chart, barcode, data table and Markdown; values that cannot be drawn are refused with the reason');

  await click(await center('[data-reveal-tab="rail-pages"]'));
  await click(await center('[aria-label="New page name"]'));
  await type('Input');
  await click(await center('[aria-label="Add page"]'));
  await until((d) => d.pages.length === 2, 'second page');
  const inputRoot = doc.pages[1].rootId;
  await click(await center('[aria-label="Widget palette panel"]'));
  const form = await add(inputRoot, 'column', 'Column', 'Column');
  const pin = await add(form, 'pin code', 'PIN code', 'PinCode');
  await fill('Number of fields', '4', (d) => d.widgets[pin].props.length === 4);
  await waitFor(`document.querySelectorAll('[data-widget-id="${pin}"] > span').length === 4`, 'four fields on the canvas');
  await action('On completed', 'snackBar', (d) => d.widgets[pin].actions?.onCompleted?.length === 1);
  const calendar = await add(form, 'calendar', 'Calendar', 'Calendar');
  await fill('Initial date (yyyy-mm-dd)', '2026-12-18', (d) => d.widgets[calendar].props.initialValue === '2026-12-18');
  await waitFor(`document.querySelector('[data-widget-id="${calendar}"]')?.textContent.includes('December 2026')`, 'the month on the canvas');
  const sign = await add(form, 'signature', 'Signature', 'Signature');
  await fill('Height', '70', (d) => d.widgets[sign].props.height === 70);
  const item = await add(form, 'draggable', 'Draggable', 'Draggable');
  const itemText = await add(item, 'text', 'Text', 'Text');
  await fill('Text', 'Parcel', (d) => d.widgets[itemText].props.text === 'Parcel');
  const zone = await add(form, 'drag target', 'Drag target', 'DragTarget');
  await action('On drop', 'snackBar', (d) => d.widgets[zone].actions?.onAccept?.length === 1);
  const zoneText = await add(zone, 'text', 'Text', 'Text');
  await fill('Text', 'Drop here', (d) => d.widgets[zoneText].props.text === 'Drop here');
  await screenshot('widgets-input');
  pass('add a PIN code, calendar, signature, draggable and drag target with their events');

  await select(zoneText);
  await choose('Animation effect', 'shake');
  await until((d) => d.widgets[zoneText].animation?.effect === 'shake', 'animation');
  await choose('Animation starts', 'action');
  await until((d) => d.widgets[zoneText].animation.trigger === 'action', 'animation trigger');
  await fill('Hero tag', 'parcel', (d) => d.widgets[zoneText].heroTag === 'parcel');
  await fill('Screen reader label', 'Drop area', (d) => d.widgets[zoneText].semantics?.label === 'Drop area');
  await screenshot('widgets-settings');
  await action('On long press', 'animate', (d) => d.widgets[zoneText].actions?.onLongPress?.[0]?.widget === zoneText);
  pass('give a widget an animation started by a long press, a Hero tag and a screen reader label');

  const pick = await add(form, 'button', 'Button', 'Button');
  await fill('Label', 'Pick both', (d) => d.widgets[pick].props.label === 'Pick both');
  await action('On tap', 'parallel', (d) => d.widgets[pick].actions?.onTap?.[0]?.branches.length === 2);
  await action('Branch 1', 'alertDialog', (d) => d.widgets[pick].actions.onTap[0].branches[0].length === 1);
  await action('Branch 2', 'pickDate', (d) => d.widgets[pick].actions.onTap[0].branches[1][0]?.type === 'pickDate');
  await action('On tap', 'snackBar', (d) => d.widgets[pick].actions.onTap.length === 2);
  await screenshot('widgets-actions');
  pass('build two parallel branches, one with a date picker, followed by another action');

  await click(await centerOfText('header button', 'Generate Dart'));
  const expected = ['shape_charts', 'barcodes', 'data_tables', 'markdown_views', 'pin_codes', 'calendars', 'signatures', 'drag_drop', 'animations', 'pickers'].map((name) => `${name}.dart`);
  let files = [];
  for (let tries = 0; !expected.every((name) => files.includes(name)); tries++) {
    assert.ok(tries < 120, `not written: ${expected.filter((name) => !files.includes(name))}`);
    await delay(500);
    files = await fs.readdir(path.join(project, 'lib/vibeforge')).catch(() => []);
  }
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((status) => /Wrote \\d+/.test(status.textContent))`, 'generation report', 60000);
  assert.ok(!files.includes('carousels.dart'), 'a widget that is not used writes no file');

  // Design layers become the widgets the user chooses.
  await click(await center('button[aria-label="Pages panel"]'));
  await click(await centerOfText('button', 'Add pages from Design Studio…'));
  await waitFor(`[...document.querySelectorAll('select[aria-label="Design"] option')].some((option) => option.textContent === 'Finance App')`, 'design list', 30000);
  await choose('Design', await evaluate(`[...document.querySelectorAll('select[aria-label="Design"] option')].find((option) => option.textContent === 'Finance App').value`));
  await waitFor(`!!document.querySelector('input[aria-label="Convert Live Chart"]')`, 'Live Chart frame', 30000);
  await click(await center('input[aria-label="Convert Live Chart"]'));
  await waitFor(`!!document.querySelector('select[aria-label="Widget for Buy Stock button"]')`, 'layer choices');
  assert.equal(await evaluate(`document.querySelector('select[aria-label="Widget for Buy Stock button"]').value`), '', 'a suggestion is not applied by itself');
  await choose('Widget for Buy Stock button', 'button');
  await choose('Widget for Chart line', 'lineChart');
  await evaluate(`document.querySelector('[aria-label="Layer widgets"]').scrollIntoView({ block: 'center' })`);
  assert.ok(await evaluate(`(() => { const body = document.querySelector('[aria-label="Layer widgets"]').closest('.overflow-y-auto'); const edge = body.getBoundingClientRect().right; return body.scrollWidth <= body.clientWidth && [...body.querySelectorAll('select')].every((select) => select.getBoundingClientRect().right <= edge); })()`), 'every choice fits the dialog');
  await screenshot('widgets-design-choices');
  await click(await centerOfText('[role="dialog"] button', 'Add 1 page'));
  await until((d) => d.pages.some((page) => page.route === '/live-chart'), 'Live Chart page');
  const [buy] = typed('Button').filter((id) => doc.widgets[id].props.label === 'Buy Stock');
  const [priceLine] = typed('LineChart');
  assert.ok(buy && priceLine, 'the chosen layers are a Button and a Line chart');
  assert.deepEqual(Object.values(doc.designMappings ?? {}).map((roles) => Object.values(roles).sort()), [['button', 'lineChart']]);
  await waitFor(`!!document.querySelector('[aria-label="Conversion report"]')`, 'conversion report');
  await click(await centerOfText('[role="dialog"] button', 'Done'));
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'import dialog closed');
  // The canvas lays the button out as the app does: across the column, not at its label's width.
  assert.ok(await evaluate(`(() => { const button = document.querySelector('[data-widget-id="${buy}"]').getBoundingClientRect(), page = document.querySelector('[data-widget-id="${doc.pages.find((page) => page.route === '/live-chart').rootId}"]').getBoundingClientRect(); return button.width > page.width * 0.8; })()`), 'Buy Stock spans the screen');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('widgets-converted');
  // Converting the design again offers the saved choices.
  await click(await centerOfText('button', 'Add pages from Design Studio…'));
  await waitFor(`[...document.querySelectorAll('select[aria-label="Design"] option')].some((option) => option.textContent === 'Finance App')`, 'design list again', 30000);
  await choose('Design', await evaluate(`[...document.querySelectorAll('select[aria-label="Design"] option')].find((option) => option.textContent === 'Finance App').value`));
  await waitFor(`!!document.querySelector('input[aria-label="Convert Live Chart"]')`, 'Live Chart frame again', 30000);
  await click(await center('input[aria-label="Convert Live Chart"]'));
  await waitFor(`document.querySelector('select[aria-label="Widget for Buy Stock button"]')?.value === 'button'`, 'the saved choice');
  await press('Escape');
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
  pass('turn a drawn button and chart line into a real Button and Line chart in the conversion review; the choices are kept for the next conversion');

  // The diff is shown before writing; Cancel writes nothing, and a generation can be undone.
  const dart = async () => {
    const list = (await fs.readdir(path.join(project, 'lib/vibeforge'), { recursive: true })).filter((name) => name.endsWith('.dart')).sort();
    return Object.fromEntries(await Promise.all(list.map(async (name) => {
      // fs.readdir returns the platform separator on Windows; the Builder report uses Dart's
      // forward-slash paths. Normalize the test snapshot keys so both describe the same files.
      const relative = name.split(path.sep).join('/');
      return [relative, await fs.readFile(path.join(project, 'lib/vibeforge', name), 'utf8')];
    })));
  };
  const before = await dart();
  const review = async () => {
    await waitFor(`[...document.querySelectorAll('header button')].some((button) => button.textContent.trim() === 'Review Dart changes' && !button.disabled)`, 'review ready');
    await click(await centerOfText('header button', 'Review Dart changes'));
    await waitFor(`!!document.querySelector('[aria-label="Changed files"] button')`, 'changed files', 60000);
  };
  await review();
  const listed = await evaluate(`[...document.querySelectorAll('[aria-label="Changed files"] button')].map((button) => button.title)`);
  assert.ok(listed.includes('lib/vibeforge/pages/live_chart_page.dart') && listed.includes('lib/vibeforge/app.dart'), listed.join(', '));
  await click(await center('[aria-label="Changed files"] button[title="lib/vibeforge/app.dart"]'));
  await waitFor(`[...document.querySelectorAll('[aria-label="Changes in lib/vibeforge/app.dart"] tr[data-diff="add"]')].some((row) => row.textContent.includes('live_chart_page.dart'))`, 'the added import in the diff');
  await screenshot('widgets-review');
  await click(await centerOfText('[role="dialog"] button', 'Cancel'));
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'review closed');
  assert.deepEqual(await dart(), before, 'Cancel writes nothing');
  await review();
  await click(await centerOfText('[role="dialog"] button', `Write ${listed.length} files`));
  await waitFor(`!document.querySelector('[role="dialog"]') && [...document.querySelectorAll('button')].some((button) => button.textContent === 'Undo generation' && !button.disabled)`, 'written', 60000);
  const after = await dart();
  assert.ok(after['pages/live_chart_page.dart']);
  await click(await centerOfText('button', 'Undo generation'));
  await waitFor(`document.body.innerText.includes('Undid the last generation')`, 'undo notice', 30000);
  assert.deepEqual(await dart(), before, 'every file is back as it was');
  assert.ok((await saved()).pages.some((page) => page.route === '/live-chart'), 'the app in the Builder is unchanged');
  await review();
  await click(await centerOfText('[role="dialog"] button', `Write ${listed.length} files`));
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'written again', 60000);
  assert.deepEqual(await dart(), after);
  pass('review the Dart diff, cancel without writing, write it, undo the generation and write it again');

  await click(await center('[data-reveal-tab="rail-pages"]'));
  await click(await center('[aria-label="New page name"]'));
  await type('Welcome');
  await click(await center('[aria-label="Add page"]'));
  await until((d) => d.pages.some((page) => page.route === '/welcome'), 'welcome page');
  const welcomeRoot = doc.pages.find((page) => page.route === '/welcome').rootId;
  await click(await center('[aria-label="Widget palette panel"]'));
  const greetings = await add(welcomeRoot, 'column', 'Column', 'Column');
  const greeting = await add(greetings, 'text', 'Text', 'Text');
  await fill('Text', 'Hello', (d) => d.widgets[greeting].props.text === 'Hello');
  await click(await center('[aria-label="Project settings panel"]'));
  await choose('Add a language', 'fr');
  await until((d) => d.languages?.join() === 'en,fr', 'French added');
  await choose('Canvas language', 'fr');
  await screenshot('widgets-languages');
  await fill('Text in French', 'Bonjour', (d) => d.widgets[greeting].translations?.text?.fr === 'Bonjour');
  await waitFor(`document.querySelector('[data-widget-id="${greeting}"]')?.textContent.includes('Bonjour')`, 'French on the canvas');
  await click(await center('[aria-label="Widget palette panel"]'));
  const switcher = await add(greetings, 'button', 'Button', 'Button');
  await fill('Label', 'Français', (d) => d.widgets[switcher].props.label === 'Français');
  await action('On tap', 'setLanguage', (d) => d.widgets[switcher].actions?.onTap?.[0]?.language === 'fr');
  await screenshot('widgets-translation');
  // The packages the languages need come from the local package cache here; the Builder offers them after generating.
  run(['pub', 'add', 'shared_preferences', '--offline']);
  run(['pub', 'add', 'flutter_localizations', '--sdk=flutter', '--offline']);
  await review();
  await click(await centerOfText('[role="dialog"] button', await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent.trim()).find((text) => text.startsWith('Write '))`)));
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'languages written', 60000);
  assert.match((await dart())['pages/welcome_page.dart'], /context\.tr\('Hello', const \{'fr': 'Bonjour'\}\)/);
  pass('add French, translate a text, see it on the canvas, and switch the language from a button');

  const panels = () => evaluate(`Object.fromEntries(['Pages and widgets', 'Properties'].map((name) => [name, document.querySelector('aside[aria-label="' + name + '"]').offsetWidth > 0]).concat([['canvas', Math.round(document.querySelector('section[aria-label="Canvas"]').offsetWidth)]]))`);
  const resize = (width) => driver.page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  const settled = async (check, label) => { for (let i = 0; i < 50; i++) { const now = await panels(); if (check(now)) return now; await delay(100); } throw new Error(`${label}: ${q(await panels())}`); };
  await resize(1440);
  await settled((now) => now['Pages and widgets'] && now.Properties, 'both panels in a wide window');
  await resize(760);
  const narrow = await settled((now) => !(now['Pages and widgets'] && now.Properties), 'a panel folds away');
  assert.ok(narrow.canvas >= 400, `the canvas keeps a usable width: ${q(narrow)}`);
  await screenshot('widgets-narrow');
  await click(await center('[aria-label="Widget tree panel"]'));
  await settled((now) => now['Pages and widgets'], 'choosing a section opens its panel');
  await click(await center('[aria-label="Hide side panel"]'));
  await settled((now) => !now['Pages and widgets'], 'the side panel closes');
  await resize(1440);
  await settled((now) => now.Properties, 'properties return');
  if (!(await panels())['Pages and widgets']) await click(await center('[aria-label="Show side panel"]'));
  await click(await center('[aria-label="Hide properties"]'));
  await settled((now) => !now.Properties && now['Pages and widgets'], 'properties hidden by hand');
  await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'Flutter Builder again');
  await settled((now) => !now.Properties && now['Pages and widgets'], 'the choice is remembered');
  await click(await center('[aria-label="Show properties"]'));
  await settled((now) => now.Properties && now['Pages and widgets'], 'properties shown again');
  await driver.page.send('Emulation.clearDeviceMetricsOverride');
  pass('side panels fold away in a narrow window so the canvas stays usable; opening and closing them by hand is remembered');

  // The storyboard shows the app's own connections: link the Welcome page to the Input page, then open both ends from it.
  await click(await center('[aria-label="Pages panel"]'));
  await click(await centerOfText('section[aria-label="Pages"] li button', 'Welcome/welcome'));
  await waitFor(`!!document.querySelector('[data-widget-id="${greeting}"]')`, 'the Welcome page');
  await click(await center('[aria-label="Widget palette panel"]'));
  const opener = await add(greetings, 'button', 'Button', 'Button');
  await fill('Label', 'Open input', (d) => d.widgets[opener].props.label === 'Open input');
  await choose('Add On tap action', 'navigate');
  await until((d) => d.widgets[opener].actions?.onTap?.[0]?.type === 'navigate', 'navigate action');
  await choose('Navigate to page', doc.pages[1].id);
  await until((d) => d.widgets[opener].actions.onTap[0].page === d.pages[1].id, 'destination');
  await click(await center('[aria-label="Pages panel"]'));
  await click(await centerOfText('section[aria-label="Pages"] button', 'Storyboard'));
  await waitFor(`!!document.querySelector('[role="dialog"] [data-link="Welcome > Input"]')`, 'the connection in the page map');
  await delay(500);
  await screenshot('widgets-storyboard');
  const beforeStoryboard = JSON.stringify(doc);
  await click(await center(`[role="dialog"] button[aria-label="Open Input"]`));
  await waitFor(`!document.querySelector('[role="dialog"]') && !!document.querySelector('[data-widget-id="${pin}"]')`, 'the destination page');
  await click(await centerOfText('section[aria-label="Pages"] button', 'Storyboard'));
  await waitFor(`!!document.querySelector('[role="dialog"] section[aria-label="Connections"] li button')`, 'connections');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] section[aria-label="Connections"] li button')].find((button) => button.textContent.includes('Open input')).click()`);
  await waitFor(`!document.querySelector('[role="dialog"]') && document.querySelector('aside[aria-label="Properties"] [title="Generated widget key"]')?.textContent.includes(${q(opener.slice(0, 8))})`, 'the source widget selected');
  assert.equal(JSON.stringify(await saved()), beforeStoryboard, 'looking at the storyboard changes nothing');
  pass('open the storyboard, follow a connection to its page and back to the button that makes it');

  // A constant can be bound like any variable, but Update state does not offer it.
  await click(await center('[aria-label="App and page state panel"]'));
  await click(await center('[aria-label="New app variable name"]'));
  await type('supportEmail');
  await choose('New app variable type', 'String');
  await click(await center('[aria-label="New app variable initial value"]'));
  await type('help@example.com');
  await click(await center('[aria-label="Add app variable"]'));
  await until((d) => d.appState?.some((variable) => variable.name === 'supportEmail'), 'app variable');
  await click(await center('[aria-label="App variable supportEmail constant"]'));
  await until((d) => d.appState.find((variable) => variable.name === 'supportEmail').constant === true, 'constant');
  await waitFor(`!document.querySelector('[aria-label="App variable supportEmail persisted"]')`, 'Persisted gone for a constant');
  await screenshot('widgets-constant');
  pass('declare an app variable and make it a constant');

  // Cards to swipe and a header that sticks, added from the palette like any other widget.
  await click(await center('[aria-label="Pages panel"]'));
  await click(await centerOfText('section[aria-label="Pages"] li button', 'Welcome/welcome'));
  await click(await center('[aria-label="Widget palette panel"]'));
  const deck = await add(greetings, 'swipeable', 'Swipeable stack', 'SwipeableStack');
  await fill('Height', '120', (d) => d.widgets[deck].props.height === 120);
  const card = await add(deck, 'text', 'Text', 'Text');
  await select(deck);
  await action('On swipe right', 'setLanguage', (d) => d.widgets[deck].actions?.onSwipeRight?.length === 1);
  const sticky = await add(greetings, 'sticky', 'Sticky header', 'StickyHeader');
  const heading = await add(sticky, 'text', 'Text', 'Text');
  await waitFor(`[${q(deck)}, ${q(card)}, ${q(sticky)}, ${q(heading)}].every((id) => document.querySelector('[data-widget-id="' + id + '"]')?.getBoundingClientRect().height > 0)`, 'both on the canvas');
  await screenshot('widgets-decks');
  pass('add a swipeable stack with an action per side and a sticky header');

  await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:widgets_app/vibeforge/app.dart';
import 'package:widgets_app/vibeforge/localization.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  for (final size in const [Size(375, 812), Size(820, 1180)]) {
    testWidgets('both pages fit \${size.width} px', (tester) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      for (final route in ['/', '/input']) {
        await tester.pumpWidget(MaterialApp(key: ValueKey(route), home: VibeForgeApp.pageFor(route)));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }
      await tester.pumpWidget(MaterialApp(key: const ValueKey('chart'), home: VibeForgeApp.pageFor('/live-chart')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('vf:${buy}')), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Buy Stock'), findsOneWidget);
      expect(find.byKey(const ValueKey('vf:${priceLine}')), findsOneWidget);
      await tester.pumpWidget(const VibeForgeApp());
      await tester.pumpAndSettle();
      tester.state<NavigatorState>(find.byType(Navigator)).pushNamed('/welcome');
      await tester.pumpAndSettle();
      await AppLocale.use('');
      await tester.pumpAndSettle();
      expect(find.text('Hello'), findsOneWidget);
      await tester.tap(find.text('Français'));
      await tester.pumpAndSettle();
      expect(find.text('Bonjour'), findsOneWidget);
      await tester.pumpWidget(MaterialApp(key: const ValueKey('input'), home: VibeForgeApp.pageFor('/input')));
      await tester.pumpAndSettle();
      await tester.enterText(find.descendant(of: find.byKey(const ValueKey('vf:${pin}')), matching: find.byType(EditableText)), '2580');
      await tester.pump();
      expect(find.byType(SnackBar), findsOneWidget);
      await tester.pumpAndSettle(const Duration(seconds: 5));
      await tester.tap(find.text('Pick both'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(find.byType(DatePickerDialog), findsOneWidget);
    });
  }
}
`);
  run(['pub', 'get', '--offline']);
  assert.match(run(['analyze']), /No issues found/);
  assert.match(run(['test']), /All tests passed/);
  pass('generated Dart analyzes clean, fits a phone and a tablet, completes a PIN and opens both parallel dialogs');
  assert.ok(root && table);
}, async () => {
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
});
