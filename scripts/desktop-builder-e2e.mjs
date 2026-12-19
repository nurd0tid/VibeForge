// End-to-end Flutter Builder check against a real Electron window and the real Flutter SDK.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-builder-e2e.mjs [screenshot-directory]
// Creates a disposable Flutter project, builds two pages through the UI only, generates Dart,
// handles a hand-edit conflict with a backup, then runs flutter analyze and a behavioral widget test
// against the app the UI produced.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace, mac } from './electron-cdp.mjs';
import { avatarPng } from './builder-png.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-e2e-'));
const project = path.join(workspace, 'e2e_shop');

function run(args) {
  const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', env: { ...process.env, CI: 'true' }, ...flutterOptions });
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${output.slice(-6000)}`);
  return output;
}
// Runs Flutter without blocking the event loop, so the API fixture server can answer the widget tests.
function runAsync(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(flutter, args, { cwd: project, env: { ...process.env, CI: 'true' }, ...flutterOptions });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (status) => (status === 0 ? resolve(output) : reject(new Error(`flutter ${args.join(' ')} failed (${status})\n${output.slice(-6000)}`))));
  });
}
// A local API the editor's tester and the generated app's widget test both call.
const apiRequests = [];
const apiServer = http.createServer((request, response) => {
  apiRequests.push({ url: request.url, headers: request.headers });
  const people = request.url.startsWith('/api/people');
  const found = people || request.url.startsWith('/api/users/');
  response.writeHead(found ? 200 : 404, { 'content-type': 'application/json' });
  response.end(JSON.stringify(people ? { people: [{ name: 'Grace Hopper' }, { name: 'Katherine Johnson' }] }
    : found ? { data: { name: 'Ada Lovelace', id: request.url.split('/').at(-1), active: true } } : { error: 'missing' }));
});
await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
const apiOrigin = `http://127.0.0.1:${apiServer.address().port}`;

const create = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--project-name', 'e2e_shop', project], { encoding: 'utf8', ...flutterOptions });
if (create.status !== 0) throw new Error(`flutter create failed\n${create.stderr}`);

const documentPath = path.join(project, '.vibeforge', 'builder', 'app.vfapp.json');
const saved = async () => JSON.parse(await fs.readFile(documentPath, 'utf8'));
async function waitForDocument(predicate, label) {
  const started = Date.now();
  let last;
  while (Date.now() - started < 15000) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(100);
  }
  throw new Error(`Saved app did not reach: ${label}\n${JSON.stringify(last)}`);
}
const ofType = (doc, type) => Object.entries(doc.widgets).filter(([, widget]) => widget.type === type);

await journeys('Flutter Builder', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved' && !document.querySelector('header button[disabled]:not([aria-label="Undo"]):not([aria-label="Redo"])')`, 'save to finish');
  const selectedRow = (text) => waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes(${JSON.stringify(text)})`, `${text} selected`)
    .catch(async (error) => { console.error('DEBUG', await evaluate(`JSON.stringify({ sel: document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent, rows: [...document.querySelectorAll('[data-widget-row]')].map((r) => r.textContent).slice(0, 40), active: document.activeElement?.outerHTML.slice(0, 200) })`)); throw error; });
  // Click a tree row and wait for it to be selected. A click that lands while the tree re-renders after a save is
  // sometimes not registered (seen as rare timeouts), so the click is retried twice before failing.
  const pickRow = (rowText, selectedText = rowText) => pick(() => centerOfText('[role="treeitem"] button', rowText), rowText, selectedText);
  const pickId = (id, selectedText) => pick(() => center(`[data-widget-row="${id}"] button[data-row-label]`), selectedText, selectedText);
  const pick = async (target, rowText, selectedText) => {
    for (let attempt = 1; ; attempt++) {
      await click(await target());
      const ok = await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes(${JSON.stringify(selectedText)})`, `${selectedText} selected`, 3000).then(() => true, () => false);
      if (ok) return;
      if (attempt === 3) return selectedRow(selectedText);
      console.error(`RETRY click on tree row ${rowText} (attempt ${attempt})`);
    }
  };
  // React listens for the native value setter followed by a change event on <select>.
  const choose = async (label, value) => {
    const native = `select[aria-label=${JSON.stringify(label)}]`;
    if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(native)}))`)) {
      await evaluate(`(() => { const select = document.querySelector(${JSON.stringify(native)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)}); select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      return;
    }
    const trigger = `[data-slot="select-trigger"][aria-label=${JSON.stringify(label)}]`;
    await waitFor(`!!document.querySelector(${JSON.stringify(trigger)})`, `${label} select`);
    await click(await center(trigger));
    await waitFor(`!!document.querySelector('[role="option"]')`, `${label} options`);
    await click(await centerOfText('[role="option"]', value));
    await waitFor(`document.querySelector(${JSON.stringify(trigger)})?.textContent.includes(${JSON.stringify(value)})`, `${label} = ${value}`);
  };
  const blank = async () => click(await center('header h1'));

  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');

  // Create the app document.
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('E2E Shop');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
  let doc = await waitForDocument((d) => d.pages.length === 1, 'created app');
  assert.equal(doc.appName, 'E2E Shop');
  const home = doc.pages[0];
  const [[columnId]] = ofType(doc, 'Column');
  pass('create a Builder app with a Home page, Scaffold, Column and Text');

  // Select the Column from the tree and add a Button from the palette with the keyboard.
  await pickRow('Column', 'Column');
  await click(await center('[aria-label="Search widgets"]'));
  await type('butt');
  await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === 'Button'`, 'Button ranked first');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === 1, 'button added');
  const [[buttonId]] = ofType(doc, 'Button');
  assert.equal(doc.widgets[columnId].children.at(-1), buttonId);
  await selectedRow('Button');
  await idle();
  pass('palette search and Enter insert a Button into the selected Column');

  // Edit the label in the inspector.
  await click(await center('input[aria-label="Label"]'));
  await replaceFocused('Open details');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[buttonId].props.label === 'Open details', 'button label');
  await idle();
  pass('inspector text property commits on Enter and persists');

  // Add a second page, then come back to Home.
  await click(await center('[aria-label="New page name"]'));
  await type('Order Details');
  await click(await center('[aria-label="Add page"]'));
  doc = await waitForDocument((d) => d.pages.length === 2, 'second page');
  const details = doc.pages[1];
  assert.equal(details.route, '/order-details');
  await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"]')?.textContent.includes('Order Details')`, 'details page active');
  await idle();
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Open details'))`, 'home tree');
  pass('add a page with a derived route and switch pages');

  // Wire the button to navigate to the new page; the destination field appears only for navigate.
  await pickRow('Open details', 'Open details');
  assert.equal(await evaluate(`!!document.querySelector('select[aria-label="Destination page"]')`), false);
  await choose('On tap', 'navigate');
  doc = await waitForDocument((d) => d.widgets[buttonId].props.action === 'navigate', 'navigate action');
  await idle();
  await waitFor(`!!document.querySelector('select[aria-label="Destination page"]')`, 'destination field');
  await choose('Destination page', details.id);
  doc = await waitForDocument((d) => d.widgets[buttonId].props.route === details.id, 'destination');
  await idle();
  pass('conditional property: On tap → navigate reveals Destination page and both persist');

  // Undo from the toolbar, redo from the keyboard.
  await click(await center('[aria-label="Undo"]'));
  doc = await waitForDocument((d) => d.widgets[buttonId].props.route == null, 'undo destination');
  await idle();
  await blank();
  await press('z', PRIMARY | SHIFT);
  doc = await waitForDocument((d) => d.widgets[buttonId].props.route === details.id, 'redo destination');
  await idle();
  pass(`toolbar Undo and ${mac ? 'Shift+Cmd+Z' : 'Shift+Ctrl+Z'} redo restore saved revisions`);

  // Select from the layout preview, duplicate with the keyboard, delete with Backspace.
  const [[textId]] = ofType(doc, 'Text');
  await click(await center(`[data-widget-id="${textId}"]`));
  await selectedRow('Text');
  await blank();
  await press('d', PRIMARY);
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 2, 'duplicate');
  await idle();
  await selectedRow('Text');
  await press('Backspace');
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 1, 'delete');
  assert.ok(doc.widgets[textId], 'the original Text remains');
  await idle();
  pass(`preview click selects; ${mac ? 'Cmd' : 'Ctrl'}+D duplicates and Backspace deletes the copy`);

  // Drag a Text from the palette onto the upper half of the Button in the preview, then reorder it in the tree.
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await press('Backspace');
  await waitFor(`document.querySelectorAll('#builder-palette-results [role="option"]').length > 5`, 'full palette');
  const paletteText = await evaluate(`(() => { const b = [...document.querySelectorAll('#builder-palette-results button')].find((e) => e.textContent === 'Text'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const buttonBox = await driver.box(`[data-widget-id="${buttonId}"]`);
  await driver.drag(paletteText, { x: buttonBox.x + buttonBox.width / 2, y: buttonBox.y + 4 });
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 2, 'palette drop');
  const dropped = doc.widgets[columnId].children.find((id) => id !== textId && doc.widgets[id].type === 'Text');
  assert.deepEqual(doc.widgets[columnId].children, [textId, dropped, buttonId]);
  await idle();
  await selectedRow('Text');
  const rowCenter = async (id) => {
    await driver.reveal(`document.querySelector('[data-widget-row="${id}"]')`);
    return evaluate(`(() => { const r = document.querySelector('[data-widget-row="${id}"]').getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2, bottom: r.bottom }; })()`);
  };
  const from = await rowCenter(dropped);
  const to = await rowCenter(buttonId);
  await driver.drag(from, { x: to.x, y: to.bottom - 2 });
  doc = await waitForDocument((d) => d.widgets[columnId].children.at(-1) === dropped, 'tree reorder');
  assert.deepEqual(doc.widgets[columnId].children, [textId, buttonId, dropped]);
  await idle();
  await screenshot('builder-drag');
  await blank();
  await press('Backspace');
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 1, 'remove dropped text');
  await idle();
  pass('drag a Text from the palette onto the preview before the Button, then drag its tree row below the Button');

  // Catalog widgets: add a GridView from the palette, set its columns, then drop a Container inside it.
  await pickRow('Column', 'Column');
  await click(await center('[aria-label="Search widgets"]'));
  await type('grid');
  await waitFor(`document.querySelectorAll('#builder-palette-results [role="option"]').length === 1`, 'grid in palette');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'GridView').length === 1, 'grid added');
  const [[gridId]] = ofType(doc, 'GridView');
  await selectedRow('Grid view');
  await idle();
  await click(await center('input[aria-label="Columns"]'));
  await replaceFocused('3');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[gridId].props.crossAxisCount === 3, 'grid columns');
  await idle();
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await press('Backspace');
  await waitFor(`document.querySelectorAll('#builder-palette-results [role="option"]').length > 5`, 'full palette');
  const paletteContainer = await evaluate(`(() => { const b = [...document.querySelectorAll('#builder-palette-results button')].find((e) => e.textContent === 'Container'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await driver.drag(paletteContainer, await center(`[data-widget-id="${gridId}"]`));
  doc = await waitForDocument((d) => d.widgets[gridId].children.length === 1, 'container dropped into grid');
  assert.equal(doc.widgets[doc.widgets[gridId].children[0]].type, 'Container');
  await idle();
  // Like Flutter's tight cell constraints, a sizeless Container fills its square cell: a third of the grid width.
  const gridBox = await driver.box(`[data-widget-id="${gridId}"]`);
  const cellBox = await driver.box(`[data-widget-id="${doc.widgets[gridId].children[0]}"]`);
  assert.ok(Math.abs(cellBox.width - gridBox.width / 3) < 2 && Math.abs(cellBox.height - cellBox.width) < 2, JSON.stringify({ gridBox, cellBox }));
  await screenshot('builder-catalog');
  pass('palette adds a GridView, the inspector sets Columns, and a Container drops inside it');

  // Wrap with Cmd+B, unwrap from the context menu, then copy and paste with the keyboard.
  const parentIn = (d, id) => Object.keys(d.widgets).find((candidate) => d.widgets[candidate].children.includes(id));
  await pickRow('Text · Welcome', 'Welcome');
  const textIndex = doc.widgets[columnId].children.indexOf(textId);
  await press('b', PRIMARY);
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Wrap with'`, 'wrap picker');
  await type('padd');
  await waitFor(`document.querySelector('[data-slot="command-item"][data-selected="true"]')?.textContent === 'Padding'`, 'Padding ranked first');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[parentIn(d, textId)]?.type === 'Padding', 'wrapped in Padding');
  const paddingId = parentIn(doc, textId);
  assert.equal(doc.widgets[columnId].children[textIndex], paddingId, 'the wrapper takes the original slot');
  await selectedRow('Padding');
  await idle();
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'wrap picker closed');
  await click(await centerOfText('[role="treeitem"] button', 'Padding'), { button: 'right' });
  await waitFor(`!!document.querySelector('[role="menu"][aria-label="Widget actions"]')`, 'widget menu');
  const wrapEntries = await evaluate(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.textContent)`);
  for (const label of ['Wrap with', 'Unwrap', 'Copy', 'Paste', 'Duplicate', 'Delete']) assert.ok(wrapEntries.some((entry) => entry.startsWith(label)), `menu has ${label}: ${wrapEntries}`);
  await click(await centerOfText('[role="menuitem"]', 'Unwrap'));
  doc = await waitForDocument((d) => !d.widgets[paddingId] && d.widgets[columnId].children[textIndex] === textId, 'unwrapped');
  await idle();
  await pickRow('Text · Welcome', 'Welcome');
  await press('c', PRIMARY);
  await pickRow('Button · Open details', 'Open details');
  await press('v', PRIMARY);
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 2, 'pasted text');
  const pastedId = doc.widgets[columnId].children[doc.widgets[columnId].children.indexOf(buttonId) + 1];
  assert.equal(doc.widgets[pastedId].type, 'Text');
  assert.notEqual(pastedId, textId);
  assert.equal(doc.widgets[pastedId].props.text, doc.widgets[textId].props.text);
  await idle();
  await click(await center(`[data-widget-id="${pastedId}"]`), { button: 'right' });
  await waitFor(`!!document.querySelector('[role="menu"][aria-label="Widget actions"]')`, 'preview menu');
  await screenshot('builder-context-menu');
  await click(await centerOfText('[role="menuitem"]', 'Delete'));
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 1 && !d.widgets[pastedId], 'menu delete');
  await idle();
  pass(`${mac ? 'Cmd' : 'Ctrl'}+B wraps in Padding, the context menu unwraps, copy and paste make a fresh Text after the Button, and right-click Delete removes it`);

  // Independent sides and corners: edit one side and one corner, check the preview, then relink the padding.
  const cellId = doc.widgets[gridId].children[0];
  await pickId(cellId, 'Container');
  await click(await center('[aria-label="Edit each side of Padding"]'));
  await waitFor(`!!document.querySelector('input[aria-label="Padding top"]')`, 'side fields');
  await click(await center('input[aria-label="Padding top"]'));
  await replaceFocused('10');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[cellId].props.paddingTop === 10, 'padding top');
  await idle();
  await click(await center('[aria-label="Edit each corner of Corner radius"]'));
  await click(await center('input[aria-label="Corner radius top left"]'));
  await replaceFocused('8');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[cellId].props.borderRadiusTopLeft === 8, 'top-left radius');
  await idle();
  const style = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('[data-widget-id="${cellId}"]')); return [s.paddingTop, s.paddingLeft, s.borderTopLeftRadius, s.borderTopRightRadius]; })()`);
  assert.deepEqual(style, ['10px', '0px', '8px', '0px']);
  await screenshot('builder-edges');
  await click(await center('[aria-label="Edit each side of Padding"]'));
  doc = await waitForDocument((d) => d.widgets[cellId].props.paddingTop === null, 'relinked padding');
  assert.equal(doc.widgets[cellId].props.borderRadiusTopLeft, 8, 'corners stay independent');
  await idle();
  pass('the inspector edits one padding side and one corner independently, the preview follows, and relinking clears the sides');

  // Decoration: a linear gradient with an added color and an edited stop, a refused stop, and a box shadow.
  await choose('Gradient', 'linear');
  doc = await waitForDocument((d) => d.widgets[cellId].props.gradient === 'linear', 'linear gradient');
  await idle();
  await click(await center('[aria-label="Add gradient color"]'));
  doc = await waitForDocument((d) => d.widgets[cellId].props.gradientStops?.split('\n').length === 3, 'third gradient color');
  await idle();
  await click(await center('input[aria-label="Gradient stop 2"]'));
  await replaceFocused('0.3');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[cellId].props.gradientStops === '#3F51B5 0\n#00BCD4 0.3\n#00BCD4 1', 'edited stop');
  await idle();
  await click(await center('input[aria-label="Gradient stop 2"]'));
  await replaceFocused('2');
  await press('Enter');
  await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((alert) => alert.textContent.includes('Gradient stops must be numbers from 0 to 1'))`, 'out-of-range stop refused');
  assert.equal((await saved()).widgets[cellId].props.gradientStops, '#3F51B5 0\n#00BCD4 0.3\n#00BCD4 1', 'the refused stop is not saved');
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Shadow color"]');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#000000');
    input.blur();
  })()`);
  doc = await waitForDocument((d) => d.widgets[cellId].props.shadowColor === '#000000', 'shadow color');
  await idle();
  const decorated = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('[data-widget-id="${cellId}"]')); return [s.backgroundImage.startsWith('linear-gradient'), s.boxShadow !== 'none']; })()`);
  assert.deepEqual(decorated, [true, true]);
  pass('the inspector sets a linear gradient, adds a color and edits its stop, refuses an out-of-range stop, adds a box shadow, and the preview paints both');

  // Dashed border: a border color reveals the dash pattern; an invalid pattern is refused, a valid one is drawn in dashes.
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Border color"]');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#16A34A');
    input.blur();
  })()`);
  doc = await waitForDocument((d) => String(d.widgets[cellId].props.borderColor).toUpperCase() === '#16A34A', 'border color');
  await idle();
  await waitFor(`!!document.querySelector('input[aria-label="Border dash pattern (lengths)"]')`, 'dash pattern field');
  await click(await center('input[aria-label="Border dash pattern (lengths)"]'));
  await replaceFocused('0 0');
  await press('Enter');
  await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((alert) => alert.textContent.includes('A border dash pattern is up to 16 lengths'))`, 'zero dash pattern refused');
  assert.equal((await saved()).widgets[cellId].props.borderDash ?? '', '', 'the refused pattern is not saved');
  await click(await center('input[aria-label="Border dash pattern (lengths)"]'));
  await replaceFocused('6 3');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[cellId].props.borderDash === '6 3', 'dash pattern');
  await idle();
  const dashedBorder = await evaluate(`(() => {
    const box = document.querySelector('[data-widget-id="${cellId}"]');
    const shape = box.querySelector(':scope > svg[data-dashed-border] rect, :scope > svg[data-dashed-border] path');
    return [getComputedStyle(box).borderTopWidth, shape?.getAttribute('stroke-dasharray'), shape?.getAttribute('stroke')];
  })()`);
  assert.deepEqual([dashedBorder[0], dashedBorder[1], dashedBorder[2]?.toUpperCase()], ['0px', '6 3', '#16A34A']);
  await screenshot('builder-dashed-border');
  pass('a border color reveals Border dash pattern, 0 0 is refused and not saved, and 6 3 draws the border in dashes on the canvas');

  // Form inputs: a Dropdown with edited options refuses an initial choice that is not an option; a Switch starts on.
  await pickRow('Column', 'Column');
  await click(await center('[aria-label="Search widgets"]'));
  await type('dropdown');
  await waitFor(`document.querySelectorAll('#builder-palette-results [role="option"]').length === 1`, 'dropdown in palette');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'Dropdown').length === 1, 'dropdown added');
  const [[dropdownId]] = ofType(doc, 'Dropdown');
  await selectedRow('Dropdown');
  await idle();
  await click(await center('textarea[aria-label="Options (one per line)"]'));
  await evaluate('document.activeElement.select()');
  await type('Small\nLarge');
  await click(await center('input[aria-label="Hint"]'));
  doc = await waitForDocument((d) => d.widgets[dropdownId].props.options === 'Small\nLarge', 'dropdown options');
  await idle();
  await click(await center('input[aria-label="Initial choice"]'));
  await replaceFocused('Huge');
  await press('Enter');
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('Huge is not one of the options')`, 'invalid choice refused');
  assert.equal((await saved()).widgets[dropdownId].props.initialValue ?? '', '', 'nothing was saved');
  await click(await center('input[aria-label="Initial choice"]'));
  await replaceFocused('Large');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[dropdownId].props.initialValue === 'Large', 'dropdown initial choice');
  await waitFor(`document.querySelector('[data-widget-id="${dropdownId}"]')?.textContent.includes('Large')`, 'preview shows the choice');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-widget-id="${dropdownId}"]')).color`), 'rgb(29, 27, 32)', 'preview text is dark on the light surface');
  await idle();
  await click(await centerOfText('[role="treeitem"] button', 'Dropdown'));
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await type('switch');
  await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === 'Switch'`, 'Switch first');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'Switch').length === 1, 'switch added');
  const [[switchId]] = ofType(doc, 'Switch');
  await idle();
  await click(await center('input[aria-label="Initially on"]'));
  doc = await waitForDocument((d) => d.widgets[switchId].props.initialValue === true, 'switch initially on');
  await idle();
  await screenshot('builder-form');
  pass('a Dropdown takes edited options and refuses an initial choice outside them; a Switch from the palette starts on; the page will generate as a StatefulWidget');

  // State: a page counter and an app-wide label, bound in the inspector, changed by an On tap action.
  await click(await center('input[aria-label="New page variable name"]'));
  await type('taps');
  await click(await center('[aria-label="Add page variable"]'));
  doc = await waitForDocument((d) => d.pages[0].state?.[0]?.name === 'taps', 'page variable');
  assert.deepEqual(doc.pages[0].state, [{ name: 'taps', type: 'int', initial: 0 }]);
  await idle();
  await click(await center('input[aria-label="New app variable name"]'));
  await type('cta');
  await choose('New app variable type', 'String');
  await click(await center('input[aria-label="New app variable initial value"]'));
  await type('Tap me');
  await click(await center('[aria-label="Add app variable"]'));
  doc = await waitForDocument((d) => d.appState?.[0]?.initial === 'Tap me', 'app variable');
  await idle();
  // Persisted is offered on app state only; turning it on and off round-trips through the saved document.
  assert.equal(await evaluate(`Boolean(document.querySelector('input[aria-label="Page variable taps persisted"]'))`), false);
  await click(await center('input[aria-label="App variable cta persisted"]'));
  doc = await waitForDocument((d) => d.appState?.[0]?.persisted === true, 'app variable persisted');
  await idle();
  await waitFor(`document.querySelector('input[aria-label="App variable cta persisted"]')?.checked === true`, 'persisted checkbox on');
  await click(await center('input[aria-label="App variable cta persisted"]'));
  doc = await waitForDocument((d) => d.appState?.[0] && !('persisted' in d.appState[0]), 'app variable not persisted');
  await idle();
  await click(await center('input[aria-label="Secure persisted fields"]'));
  doc = await waitForDocument((d) => d.securePersisted === true, 'secure persisted fields on');
  await idle();
  await waitFor(`document.getElementById('builder-secure-persisted-note')?.textContent.includes('no longer reads secure storage')`, 'turning off is explained');
  await click(await center('input[aria-label="Secure persisted fields"]'));
  doc = await waitForDocument((d) => !('securePersisted' in d), 'secure persisted fields off');
  await idle();
  await pickRow('Column', 'Column');
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await type('text');
  await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === 'Text'`, 'Text first');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'Text').length === 2, 'counter text');
  const counterId = ofType(doc, 'Text').map(([id]) => id).find((id) => id !== textId);
  await idle();
  await choose('Bind Text', 'page:taps');
  doc = await waitForDocument((d) => d.widgets[counterId].bindings?.text?.name === 'taps', 'text bound');
  await waitFor(`document.querySelector('[data-widget-id="${counterId}"]')?.textContent === '0'`, 'preview shows the initial value');
  await idle();
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await type('button');
  await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === 'Button'`, 'Button first');
  await press('Enter');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === 2, 'counter button');
  const tapId = ofType(doc, 'Button').map(([id]) => id).find((id) => id !== buttonId);
  await idle();
  await choose('Bind Label', 'app:cta');
  doc = await waitForDocument((d) => d.widgets[tapId].bindings?.label?.scope === 'app', 'label bound');
  await idle();
  await choose('Add On tap action', 'updateState');
  doc = await waitForDocument((d) => d.widgets[tapId].actions?.onTap?.length === 1, 'action added');
  assert.deepEqual(doc.widgets[tapId].actions.onTap, [{ type: 'updateState', target: { scope: 'page', name: 'taps' }, operation: 'increment' }]);
  await idle();
  await click(await center('input[aria-label="Step (default 1)"]'));
  await replaceFocused('2');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap[0].value?.literal === 2, 'action step');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${tapId}"]')?.textContent === 'Tap me'`, 'preview shows the app label');
  await screenshot('builder-state');
  // A Color page variable from the State panel sets the counter Text's color, and the canvas shows it.
  await click(await center('input[aria-label="New page variable name"]'));
  await type('accent');
  await choose('New page variable type', 'Color');
  await click(await center('input[aria-label="New page variable initial value"]'));
  await type('#16A34A');
  await click(await center('[aria-label="Add page variable"]'));
  doc = await waitForDocument((d) => d.pages[0].state?.some((variable) => variable.name === 'accent'), 'color variable');
  assert.deepEqual(doc.pages[0].state.find((variable) => variable.name === 'accent'), { name: 'accent', type: 'Color', initial: '#16A34A' });
  await idle();
  await click(await center(`[data-widget-id="${counterId}"]`));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes('Text')`, 'counter text selected');
  await choose('Bind Color', 'page:accent');
  doc = await waitForDocument((d) => d.widgets[counterId].bindings?.color?.name === 'accent', 'text color bound');
  assert.equal(await evaluate(`[...document.querySelectorAll('select[aria-label="Bind Text"] option')].some((option) => option.value === 'page:accent')`), false, 'a Color variable is not offered for text');
  await waitFor(`(() => { const box = document.querySelector('[data-widget-id="${counterId}"]'); return [box, ...box.querySelectorAll('*')].some((node) => getComputedStyle(node).color === 'rgb(22, 163, 74)'); })()`, 'canvas shows the bound color');
  await idle();
  // The next journey continues on the counter button.
  await click(await center(`[data-widget-id="${tapId}"]`));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes('Button')`, 'counter button selected again');
  await idle();
  pass('a page variable and an app variable from the State panel bind to a Text and a Button label, the app variable turns Persisted on and off, Secure persisted fields turns on with its warning and off, an On tap action increments by a step of 2, and a Color page variable sets the Text color in the canvas');

  // Logic: a condition on the Switch's value with an alert dialog and a snack bar branch, and an On page load action.
  await choose('Add On tap action', 'condition');
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap.length === 2, 'condition added');
  assert.deepEqual(doc.widgets[tapId].actions.onTap[1].condition.terms, [{ left: { variable: { scope: 'page', name: 'taps' } }, op: '>', right: { literal: 0 } }]);
  await idle();
  await choose('Condition 1 value', `widget:${switchId}`);
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap[1].condition.terms[0].left.widget === switchId, 'condition reads the switch');
  assert.deepEqual(doc.widgets[tapId].actions.onTap[1].condition.terms[0], { left: { widget: switchId }, op: '==', right: { literal: true } });
  await idle();
  await choose('Add If true action', 'alertDialog');
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap[1].then.length === 1, 'then branch');
  await idle();
  await click(await center('input[aria-label="Dialog message"]'));
  assert.equal(await evaluate(`(() => { const aside = document.querySelector('aside[aria-label="Properties"]'); return aside.scrollWidth <= aside.clientWidth; })()`), true, 'nested actions fit the panel width');
  await replaceFocused('Switch is on');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap[1].then[0].message?.literal === 'Switch is on', 'dialog message');
  await idle();
  await choose('Add Otherwise action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[tapId].actions.onTap[1].else.length === 1, 'else branch');
  assert.deepEqual(doc.widgets[tapId].actions.onTap[1], {
    type: 'condition', condition: { combine: 'and', terms: [{ left: { widget: switchId }, op: '==', right: { literal: true } }] },
    then: [{ type: 'alertDialog', title: { literal: 'Title' }, message: { literal: 'Switch is on' }, dismiss: 'OK' }],
    else: [{ type: 'snackBar', message: { literal: 'Message' } }],
  });
  await idle();
  await screenshot('builder-logic');
  // An action that reads a widget keeps that widget from being deleted silently.
  await click(await center(`[data-widget-id="${switchId}"]`));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes('Switch')`, 'switch selected');
  await press('Backspace');
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('reads a widget that is not on Home')`, 'delete refused');
  doc = await waitForDocument((d) => Boolean(d.widgets[switchId]), 'switch kept');
  await pickRow('Page', 'Page');
  await choose('Add On page load action', 'snackBar');
  doc = await waitForDocument((d) => d.pages[0].actions?.onLoad?.length === 1, 'page load action');
  await idle();
  await choose('Message source', 'page:taps');
  doc = await waitForDocument((d) => d.pages[0].actions.onLoad[0].message.variable?.name === 'taps', 'page load message');
  assert.deepEqual(doc.pages[0].actions, { onLoad: [{ type: 'snackBar', message: { variable: { scope: 'page', name: 'taps' } } }] });
  await idle();
  pass('a condition on the Switch value opens an alert dialog or shows a snack bar, deleting the read Switch is refused, and On page load shows page state');

  // Forms: a required text field inside a Form, and a button that validates, confirms and resets it.
  const addFromPalette = async (query, label) => {
    await click(await center('[aria-label="Search widgets"]'));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Search widgets'`, 'palette search focused');
    await evaluate('document.activeElement.select()');
    await type(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${JSON.stringify(label)}`, `${label} first`);
    await press('Enter');
  };
  await pickRow('Column', 'Column');
  await addFromPalette('form', 'Form');
  doc = await waitForDocument((d) => ofType(d, 'Form').length === 1, 'form added');
  const [[formId]] = ofType(doc, 'Form');
  await idle();
  await selectedRow('Form');
  await addFromPalette('text field', 'Text field');
  doc = await waitForDocument((d) => d.widgets[formId].children.length === 1, 'field inside the form');
  const [fieldId] = doc.widgets[formId].children;
  await idle();
  await click(await center('input[aria-label="Required"]'));
  doc = await waitForDocument((d) => d.widgets[fieldId].props.required === true, 'required');
  await idle();
  await click(await center('input[aria-label="Error message"]'));
  await replaceFocused('Email is required');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[fieldId].props.requiredMessage === 'Email is required', 'required message');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${fieldId}"]')?.textContent.includes('Label *')`, 'preview marks the field required');
  await pickRow('Column', 'Column');
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === 3, 'send button');
  const sendId = ofType(doc, 'Button').map(([id]) => id).find((id) => id !== buttonId && id !== tapId);
  await idle();
  await choose('Add On tap action', 'validateForm');
  doc = await waitForDocument((d) => d.widgets[sendId].actions?.onTap?.length === 1, 'validate action');
  await idle();
  await choose('Add On tap action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[sendId].actions.onTap.length === 2, 'snack bar action');
  await idle();
  await click(await center('input[aria-label="Message"]'));
  await replaceFocused('Sent');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[sendId].actions.onTap[1].message?.literal === 'Sent', 'snack bar message');
  await idle();
  await choose('Add On tap action', 'resetFormField');
  doc = await waitForDocument((d) => d.widgets[sendId].actions.onTap.length === 3, 'reset action');
  await idle();
  await choose('Form field', fieldId);
  doc = await waitForDocument((d) => d.widgets[sendId].actions.onTap[2].widget === fieldId, 'reset target');
  assert.deepEqual(doc.widgets[sendId].actions.onTap, [{ type: 'validateForm', form: formId }, { type: 'snackBar', message: { literal: 'Sent' } }, { type: 'resetFormField', widget: fieldId }]);
  await idle();
  await screenshot('builder-form-validation');
  // Unwrapping the Form would leave a validated field outside any Form, so it is refused.
  await click(await centerOfText('[role="treeitem"] button', 'Form'), { button: 'right' });
  await waitFor(`!!document.querySelector('[role="menu"][aria-label="Widget actions"]')`, 'form menu');
  await waitFor(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((e) => e.textContent.startsWith('Unwrap'))?.matches('[aria-disabled="true"], [data-disabled]')`, 'Unwrap disabled for the Form');
  await press('Escape');
  await waitFor(`!document.querySelector('[role="menu"]')`, 'menu closed');
  pass('a required field inside a Form, and a button that validates the Form, shows a snack bar and resets the field; Unwrap is disabled for the Form because the field needs it');

  // Project issues: a List view that cannot size itself in a Column is flagged, jumped to and fixed.
  await waitFor(`document.querySelector('section[aria-label="Issues"]')?.textContent.includes('No layout issues')`, 'no issues yet');
  await pickRow('Column', 'Column');
  await addFromPalette('list view', 'List view');
  doc = await waitForDocument((d) => ofType(d, 'ListView').length === 1, 'list added');
  const [[listId]] = ofType(doc, 'ListView');
  await idle();
  await click(await center('input[aria-label="Size to children"]'));
  doc = await waitForDocument((d) => d.widgets[listId].props.shrinkWrap === false, 'size to children off');
  await idle();
  await waitFor(`document.querySelector('section[aria-label="Issues"]')?.textContent.includes('(1)')`, 'one issue');
  assert.match(await evaluate(`document.querySelector('section[aria-label="Issues"] li').textContent`), /Home · List view.*needs Size to children turned on/);
  await waitFor(`document.querySelector('[data-widget-id="${listId}"]')?.dataset.issue === 'true' && document.querySelector('[data-widget-row="${listId}"]')?.textContent.includes('(layout issue)')`, 'preview and tree mark the list');
  await screenshot('builder-issues');
  await pickRow('Column', 'Column');
  await click(await center('section[aria-label="Issues"] li button'));
  await selectedRow('List view');
  await click(await center('input[aria-label="Size to children"]'));
  doc = await waitForDocument((d) => d.widgets[listId].props.shrinkWrap === true, 'size to children on');
  await idle();
  await waitFor(`document.querySelector('section[aria-label="Issues"]')?.textContent.includes('No layout issues')`, 'issue cleared');
  await press('Backspace');
  doc = await waitForDocument((d) => !d.widgets[listId], 'list removed');
  await idle();
  pass('turning off Size to children on a List view in a Column raises a layout issue that marks the preview and tree, jumps to the widget and clears when fixed');

  // Action outputs: a confirm dialog's result drives a condition, and renaming the output follows into the condition.
  await pickRow('Column', 'Column');
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === 4, 'confirm button');
  const askId = ofType(doc, 'Button').map(([id]) => id).find((id) => ![buttonId, tapId, sendId].includes(id));
  await idle();
  await choose('Add On tap action', 'confirmDialog');
  doc = await waitForDocument((d) => d.widgets[askId].actions?.onTap?.[0]?.type === 'confirmDialog', 'confirm action');
  assert.equal(doc.widgets[askId].actions.onTap[0].output, 'confirmed');
  await idle();
  await choose('Add On tap action', 'condition');
  doc = await waitForDocument((d) => d.widgets[askId].actions.onTap.length === 2, 'condition on output');
  assert.deepEqual(doc.widgets[askId].actions.onTap[1].condition.terms, [{ left: { output: 'confirmed' }, op: '==', right: { literal: true } }]);
  await idle();
  await choose('Add If true action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[askId].actions.onTap[1].then.length === 1, 'then snack bar');
  await idle();
  await click(await center('input[aria-label="Output name"]'));
  await replaceFocused('sure');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[askId].actions.onTap[0].output === 'sure', 'output renamed');
  assert.deepEqual(doc.widgets[askId].actions.onTap[1].condition.terms[0].left, { output: 'sure' }, 'the condition follows the rename');
  await idle();
  await screenshot('builder-confirm');
  pass('a confirm dialog sets an output, a new condition tests it, and renaming the output renames its use');

  // API calls: a group and a call defined in the editor, tested against a local server, run by an action, renamed and protected from deletion.
  const dialogOpen = (title) => waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes(${JSON.stringify(title)})`, `${title} dialog`);
  const dialogClosed = () => waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
  const fill = async (label, value) => {
    await click(await center(`[aria-label=${JSON.stringify(label)}]`));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(label)}`, `${label} focused`);
    await replaceFocused(value);
  };
  await click(await centerOfText('section[aria-label="API calls"] button', 'Add group'));
  await dialogOpen('New API group');
  await fill('Group name', 'Fixture API');
  await fill('Base URL', `${apiOrigin}/api`);
  await click(await centerOfText('[role="dialog"] button', 'Add header'));
  await fill('Header 1 name', 'X-App');
  await fill('Header 1 value', 'vibeforge');
  await click(await centerOfText('[role="dialog"] button', 'Save group'));
  doc = await waitForDocument((d) => d.api?.groups.length === 1, 'group saved');
  const groupId = doc.api.groups[0].id;
  assert.deepEqual(doc.api.groups[0], { id: groupId, name: 'Fixture API', baseUrl: `${apiOrigin}/api`, headers: [{ name: 'X-App', value: 'vibeforge' }] });
  await dialogClosed();
  await idle();
  await click(await centerOfText('section[aria-label="API calls"] button', 'Add API call'));
  await dialogOpen('New API call');
  await fill('Call name', 'Get user');
  await choose('API group', groupId);
  await fill('Path after the base URL', '/users/[userId]');
  await click(await centerOfText('[role="dialog"] button', 'Add variable'));
  await fill('Variable 1 name', 'userId');
  await fill('Variable 1 default', 'ada');
  await waitFor(`document.querySelector('[aria-label="Full URL"]')?.textContent === ${JSON.stringify(`${apiOrigin}/api/users/[userId]`)}`, 'full URL preview');
  await click(await centerOfText('[role="dialog"] button', 'Test API call'));
  await waitFor(`document.querySelector('[aria-label="Test status"]')?.textContent.startsWith('Status 200')`, 'test response', 20000);
  assert.equal(apiRequests.at(-1).url, '/api/users/ada');
  assert.equal(apiRequests.at(-1).headers['x-app'], 'vibeforge');
  await click(await center('[aria-label="Add path $.data.name"]'));
  await waitFor(`document.querySelector('input[aria-label="JSON path 1 name"]')?.value === 'name'`, 'suggested path added');
  await screenshot('builder-api');
  await click(await centerOfText('[role="dialog"] button', 'Save call'));
  try {
    doc = await waitForDocument((d) => d.api?.calls.length === 1, 'call saved');
  } catch (error) {
    const state = await evaluate(`(() => ({ dialog: document.querySelector('[role="dialog"]')?.textContent?.slice(-1200), alerts: [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent), buttons: [...document.querySelectorAll('[role="dialog"] button')].map((el) => ({ text: el.textContent, disabled: el.disabled })) }))()`);
    throw new Error(`${error.message}\nUI after Save call: ${JSON.stringify(state)}`);
  }
  const callId = doc.api.calls[0].id;
  assert.deepEqual({ ...doc.api.calls[0], id: undefined }, {
    id: undefined, name: 'Get user', group: groupId, method: 'GET', url: '/users/[userId]', headers: [], params: [], body: '',
    variables: [{ name: 'userId', type: 'String', initial: 'ada' }], paths: [{ name: 'name', path: '$.data.name', type: 'String' }],
  });
  await dialogClosed();
  await idle();
  await pickRow('Column', 'Column');
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === 5, 'API button');
  const loadId = ofType(doc, 'Button').map(([id]) => id).find((id) => ![buttonId, tapId, sendId, askId].includes(id));
  await idle();
  await choose('Add On tap action', 'apiCall');
  doc = await waitForDocument((d) => d.widgets[loadId].actions?.onTap?.[0]?.type === 'apiCall', 'API call action');
  assert.deepEqual(doc.widgets[loadId].actions.onTap[0], { type: 'apiCall', call: callId, args: {}, output: 'apiResult' });
  await idle();
  await choose('Add On tap action', 'condition');
  doc = await waitForDocument((d) => d.widgets[loadId].actions.onTap.length === 2, 'condition on the response');
  assert.deepEqual(doc.widgets[loadId].actions.onTap[1].condition.terms, [{ left: { output: 'apiResult', field: 'succeeded' }, op: '==', right: { literal: true } }], 'a new condition tests Succeeded');
  await idle();
  await choose('Add If true action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[loadId].actions.onTap[1].then.length === 1, 'then snack bar');
  await idle();
  await choose('Message source', 'output:apiResult.name');
  doc = await waitForDocument((d) => d.widgets[loadId].actions.onTap[1].then[0].message?.field === 'name', 'message reads the JSON path');
  await idle();
  await click(await center('[aria-label="Edit API call Get user"]'));
  await dialogOpen('Edit Get user');
  await fill('JSON path 1 name', 'fullName');
  await click(await centerOfText('[role="dialog"] button', 'Save call'));
  doc = await waitForDocument((d) => d.api.calls[0].paths[0].name === 'fullName', 'path renamed');
  assert.deepEqual(doc.widgets[loadId].actions.onTap[1].then[0].message, { output: 'apiResult', field: 'fullName' }, 'the action follows the renamed path');
  await dialogClosed();
  await idle();
  await click(await center('[aria-label="Edit API call Get user"]'));
  await dialogOpen('Edit Get user');
  await click(await centerOfText('[role="dialog"] button', 'Delete call'));
  await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('used by 1 action')`, 'delete refused');
  await click(await centerOfText('[role="dialog"] button', 'Cancel'));
  await dialogClosed();
  assert.equal((await saved()).api.calls.length, 1);

  // Repeated children: a List view on the second page repeats its Text for each person of an API list.
  await click(await centerOfText('section[aria-label="API calls"] button', 'Add API call'));
  await dialogOpen('New API call');
  await fill('Call name', 'List people');
  await choose('API group', groupId);
  await fill('Path after the base URL', '/people');
  await click(await centerOfText('[role="dialog"] button', 'Test API call'));
  await waitFor(`document.querySelector('[aria-label="Test status"]')?.textContent.startsWith('Status 200')`, 'list test response', 20000);
  await click(await center('[aria-label="Add path $.people"]'));
  await waitFor(`document.querySelector('select[aria-label="JSON path 1 type"]')?.value === 'List'`, 'list path added');
  await click(await centerOfText('[role="dialog"] button', 'Save call'));
  doc = await waitForDocument((d) => d.api?.calls.length === 2, 'list call saved');
  const listCall = doc.api.calls[1];
  assert.deepEqual(listCall.paths, [{ name: 'people', path: '$.people', type: 'List' }]);
  await dialogClosed();
  await idle();
  await click(await centerOfText('[aria-label="Pages"] button', 'Order Details'));
  await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"]')?.textContent.includes('Order Details')`, 'details page active');
  await pickRow('Page', 'Page');
  await addFromPalette('list view', 'List view');
  doc = await waitForDocument((d) => ofType(d, 'ListView').length === 1, 'people list added');
  const [[peopleId]] = ofType(doc, 'ListView');
  await idle();
  await selectedRow('List view');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[peopleId].children.length === 1, 'template text');
  const [personTextId] = doc.widgets[peopleId].children;
  await idle();
  await pickRow('List view', 'List view');
  await choose('Repeat for API call', listCall.id);
  doc = await waitForDocument((d) => d.widgets[peopleId].query?.call === listCall.id, 'list query');
  assert.deepEqual(doc.widgets[peopleId].query, { call: listCall.id, args: {}, path: 'people', item: 'item' });
  await idle();
  await fill('Item name', 'person');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[peopleId].query.item === 'person', 'item renamed');
  await idle();
  await pickId(personTextId, 'Text');
  await choose('Bind Text', 'item:person');
  doc = await waitForDocument((d) => d.widgets[personTextId].itemBindings?.text?.item === 'person', 'item binding');
  await idle();
  await fill('Text item path', '$.name');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[personTextId].itemBindings.text.path === '$.name', 'item path');
  assert.deepEqual(doc.widgets[personTextId].itemBindings, { text: { item: 'person', path: '$.name', type: 'String' } });
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${personTextId}"]')?.textContent.includes('{name}') && document.querySelector('[data-widget-id="${peopleId}"]')?.dataset.repeat === 'person'`, 'preview shows the item field');
  await screenshot('builder-api-list');
  // Infinite scroll turns on and off from the query editor; off again, the list loads once as before.
  await pickId(peopleId, 'List view');
  await click(await center('input[type="checkbox"][aria-label="Enable infinite scroll"]'));
  doc = await waitForDocument((d) => d.widgets[peopleId].query.infinite === true, 'infinite scroll on');
  await idle();
  await click(await center('input[type="checkbox"][aria-label="Enable infinite scroll"]'));
  doc = await waitForDocument((d) => d.widgets[peopleId].query.infinite === undefined, 'infinite scroll off');
  assert.deepEqual(doc.widgets[peopleId].query, { call: listCall.id, args: {}, path: 'people', item: 'person' });
  await idle();
  await click(await center('input[type="checkbox"][aria-label="Enable pull to refresh"]'));
  doc = await waitForDocument((d) => d.widgets[peopleId].query.refresh === true, 'pull to refresh on');
  await idle();
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Column'))`, 'home tree again');
  pass('an API group and call are defined and tested against a local server, a suggested JSON path is added, an action runs the call and branches on Succeeded, renaming the path follows into the action, deleting a used call is refused, and a List view repeats a Text bound to a field of each item of a List path, with infinite scroll toggled on and off and pull to refresh on');

  // Components: convert a Container to a component, give it a typed parameter bound to its Text, pass a value per instance.
  await pickId(columnId, 'Column');
  await addFromPalette('container', 'Container');
  doc = await waitForDocument((d) => ofType(d, 'Container').some(([id]) => d.widgets[columnId].children.includes(id)), 'card container');
  const cardId = ofType(doc, 'Container').find(([id]) => doc.widgets[columnId].children.includes(id))[0];
  await idle();
  await selectedRow('Container');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[cardId].children.length === 1, 'card text');
  const [cardTextId] = doc.widgets[cardId].children;
  await idle();
  await click(await center(`[data-widget-row="${cardId}"] button[data-row-label]`), { button: 'right' });
  await waitFor(`!!document.querySelector('[role="menu"][aria-label="Widget actions"]')`, 'container menu');
  await click(await centerOfText('[role="menuitem"]', 'Convert to component'));
  await waitFor(`!!document.querySelector('[role="dialog"] input[aria-label="Component name"]')`, 'component name dialog');
  await type('greeting card');
  await waitFor(`document.querySelector('[role="dialog"]')?.textContent.includes('Saved as GreetingCard')`, 'PascalCase name');
  await click(await centerOfText('[role="dialog"] button', 'Create component'));
  doc = await waitForDocument((d) => d.components?.[0]?.name === 'GreetingCard', 'component created');
  const card = doc.components[0];
  assert.equal(card.rootId, cardId, 'the Container and its Text moved into the component');
  const [[instanceId]] = ofType(doc, 'ComponentInstance');
  assert.equal(doc.widgets[columnId].children.includes(instanceId), true, 'an instance took its place');
  await waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
  await idle();
  await selectedRow('Component · GreetingCard');
  await click(await centerOfText('button', 'Edit component'));
  await waitFor(`!!document.querySelector('[aria-label="Component GreetingCard canvas"]') && document.querySelector('[aria-label="Components"] button[aria-pressed="true"]')?.textContent.includes('GreetingCard')`, 'component editor');
  await fill('New parameter variable name', 'title');
  await choose('New parameter variable type', 'String');
  await fill('New parameter variable initial value', 'Hello');
  await click(await center('[aria-label="Add parameter variable"]'));
  doc = await waitForDocument((d) => d.components[0].params?.[0]?.name === 'title', 'parameter added');
  assert.deepEqual(doc.components[0].params, [{ name: 'title', type: 'String', initial: 'Hello' }]);
  await idle();
  await pickId(cardTextId, 'Text');
  await choose('Bind Text', 'param:title');
  doc = await waitForDocument((d) => d.widgets[cardTextId].bindings?.text?.scope === 'param', 'text bound to the parameter');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${cardTextId}"]')?.textContent === 'Hello'`, 'component canvas shows the default');
  // A callback (action parameter) with one String value, declared on the component.
  await click(await center(`[data-widget-row="${cardId}"] button[data-row-label]`));
  await waitFor(`!!document.querySelector('[aria-label="New callback name"]')`, 'callbacks editor');
  await fill('New callback name', 'onGreet');
  await click(await center('[aria-label="Add callback"]'));
  doc = await waitForDocument((d) => d.components[0].callbacks?.[0]?.name === 'onGreet', 'callback added');
  await idle();
  await click(await center('[aria-label="Add a value to callback onGreet"]'));
  doc = await waitForDocument((d) => d.components[0].callbacks[0].params?.[0]?.name === 'value', 'callback value added');
  assert.deepEqual(doc.components[0].callbacks, [{ name: 'onGreet', params: [{ name: 'value', type: 'String' }] }]);
  await idle();
  // A component cannot place itself: the palette leaves it out while editing it.
  await click(await center('[aria-label="Search widgets"]'));
  await evaluate('document.activeElement.select()');
  await type('greeting');
  await waitFor(`!document.querySelector('#builder-palette-results [aria-label="Component GreetingCard"]')`, 'no self placement');
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Component · GreetingCard'))`, 'home tree with the instance');
  await pickId(instanceId, 'Component · GreetingCard');
  await fill('Component value for title', 'Hi from E2E');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[instanceId].args?.title?.literal === 'Hi from E2E', 'instance value');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${instanceId}"][data-component="GreetingCard"]')?.textContent === 'Hi from E2E'`, 'preview shows the value passed in');
  // The instance handles onGreet with a snack bar that reads the callback's value.
  await choose('Add onGreet action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[instanceId].actions?.onGreet?.length === 1, 'callback handler');
  await idle();
  await choose('Message source', 'output:value');
  doc = await waitForDocument((d) => d.widgets[instanceId].actions.onGreet[0].message?.output === 'value', 'handler reads the value');
  assert.deepEqual(doc.widgets[instanceId].actions, { onGreet: [{ type: 'snackBar', message: { output: 'value' } }] });
  await idle();
  await addFromPalette('greeting', 'GreetingCard');
  doc = await waitForDocument((d) => ofType(d, 'ComponentInstance').length === 2, 'second instance');
  const secondInstanceId = ofType(doc, 'ComponentInstance').map(([id]) => id).find((id) => id !== instanceId);
  assert.equal(doc.widgets[secondInstanceId].args, undefined, 'a new instance uses the parameter default');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${secondInstanceId}"]')?.textContent === 'Hello'`, 'second instance shows the default');
  await screenshot('builder-components');
  pass('Convert to component turns a Container into GreetingCard with an instance in its place; a String parameter bound to its Text shows its default in the component canvas; a callback with a String value is declared and the instance handles it with a snack bar reading that value; an instance passes its own value; the palette places a second instance and leaves the component out while it is edited');

  // Child widgets: the component declares one and places its placeholder; one instance drops its own Text into it.
  await click(await center('[aria-label="Open component GreetingCard"]'));
  await waitFor(`!!document.querySelector('[aria-label="Component GreetingCard canvas"]')`, 'component editor again');
  await click(await center(`[data-widget-row="${cardTextId}"] button[data-row-label]`));
  await press('b', PRIMARY);
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Wrap with'`, 'wrap picker in the component');
  await type('column');
  await waitFor(`document.querySelector('[data-slot="command-item"][data-selected="true"]')?.textContent === 'Column'`, 'Column ranked first');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[d.widgets[cardId].children[0]]?.type === 'Column', 'card text wrapped in a Column');
  const cardColumnId = doc.widgets[cardId].children[0];
  await idle();
  await waitFor(`!!document.querySelector('[data-widget-row="${cardId}"] button[data-row-label]')`, 'component root row');
  await evaluate(`document.querySelector('[data-widget-row="${cardId}"] button[data-row-label]').click(), true`);
  await waitFor(`!!document.querySelector('[aria-label="New child widget name"]')`, 'child widgets editor');
  await fill('New child widget name', 'extra');
  await click(await center('[aria-label="Add child widget"]'));
  doc = await waitForDocument((d) => d.components[0].slots?.[0] === 'extra', 'child widget declared');
  await idle();
  await pickId(cardColumnId, 'Column');
  await addFromPalette('child widget', 'Child widget extra');
  doc = await waitForDocument((d) => ofType(d, 'ChildSlot').length === 1, 'placeholder placed');
  assert.equal(doc.widgets[ofType(doc, 'ChildSlot')[0][0]].props.slot, 'extra');
  await idle();
  await waitFor(`document.querySelector('[aria-label="Component GreetingCard canvas"]')?.textContent.includes('Child widget · extra')`, 'placeholder on the component canvas');
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  const fillId = doc.widgets[instanceId].children.find((child) => doc.widgets[child].type === 'SlotFill');
  assert.ok(fillId, 'every instance gained content for the new child widget');
  assert.ok(doc.widgets[secondInstanceId].children.length === 1, 'the second instance too');
  await waitFor(`!!document.querySelector('[data-widget-row="${fillId}"]')`, 'child widget row under the instance');
  await pickId(fillId, 'Child widget · extra');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[fillId].children.length === 1, 'content dropped into the child widget');
  const slotTextId = doc.widgets[fillId].children[0];
  await idle();
  await click(await center('textarea[aria-label="Text"]'));
  await replaceFocused('Slot content');
  await blank();
  doc = await waitForDocument((d) => d.widgets[slotTextId].props.text === 'Slot content', 'content text');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${instanceId}"]')?.textContent.includes('Slot content') && !document.querySelector('[data-widget-id="${secondInstanceId}"]')?.textContent.includes('Slot content')`, 'only the first instance shows the content');
  await waitFor(`!!document.querySelector('[data-widget-id="${slotTextId}"]')`, 'the content is selectable on the page canvas');
  pass('Child widgets: the component declares extra and places its placeholder from the palette; each instance gains an empty child widget; a Text dropped into one instance shows only there and stays selectable on the page');

  // Widget builders: GreetingCard declares badge with a String value title, places it and passes its own title parameter;
  // the first instance chooses a compatible component (GreetingCard itself takes a String title).
  const cardComponentId = doc.components[0].id;
  await click(await center('[aria-label="Open component GreetingCard"]'));
  await waitFor(`!!document.querySelector('[aria-label="Component GreetingCard canvas"]')`, 'component editor for builders');
  await click(await center(`[data-widget-row="${cardId}"] button[data-row-label]`));
  await waitFor(`!!document.querySelector('[aria-label="New widget builder name"]')`, 'widget builders editor');
  await fill('New widget builder name', 'badge');
  await click(await center('[aria-label="Add widget builder"]'));
  doc = await waitForDocument((d) => d.components[0].builders?.[0]?.name === 'badge', 'widget builder declared');
  await idle();
  await click(await center('[aria-label="Add a value to widget builder badge"]'));
  doc = await waitForDocument((d) => d.components[0].builders[0].params?.[0]?.name === 'value', 'builder value added');
  await idle();
  await click(await center('[aria-label="Widget builder badge value value name"]'));
  await replaceFocused('title');
  await blank();
  doc = await waitForDocument((d) => d.components[0].builders[0].params[0].name === 'title', 'builder value renamed');
  assert.deepEqual(doc.components[0].builders, [{ name: 'badge', params: [{ name: 'title', type: 'String' }] }]);
  await idle();
  await pickId(cardColumnId, 'Column');
  await addFromPalette('widget builder', 'Widget builder badge');
  doc = await waitForDocument((d) => ofType(d, 'BuilderSlot').length === 1, 'builder placeholder placed');
  const [[builderSlotId]] = ofType(doc, 'BuilderSlot');
  await idle();
  await click(await center(`[data-widget-row="${builderSlotId}"] button[data-row-label]`));
  await waitFor(`!!document.querySelector('select[aria-label="Widget builder value for title source"]')`, 'builder values editor');
  await choose('Widget builder value for title source', 'param:title');
  doc = await waitForDocument((d) => d.widgets[builderSlotId].args?.title?.variable?.name === 'title', 'placeholder passes the title parameter');
  await idle();
  await waitFor(`document.querySelector('[aria-label="Component GreetingCard canvas"]')?.textContent.includes('Widget builder · badge')`, 'builder placeholder on the canvas');
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  await waitFor(`!!document.querySelector('[data-widget-row="${instanceId}"]')`, 'home tree for builders');
  await pickId(instanceId, 'Component · GreetingCard');
  await waitFor(`!!document.querySelector('select[aria-label="Widget builder badge component"] option[value="${cardComponentId}"]')`, 'compatible components offered');
  await choose('Widget builder badge component', cardComponentId);
  doc = await waitForDocument((d) => d.widgets[instanceId].builders?.badge === cardComponentId, 'instance chose a component');
  await idle();
  await waitFor(`(document.querySelector('[data-widget-id="${instanceId}"]')?.textContent.split('Hi from E2E').length ?? 0) === 3`, 'the chosen component shows the value the placeholder passes');
  pass('Widget builders: GreetingCard declares badge with a renamed String value, places it from the palette and passes its own title parameter; the instance chooses a compatible component, which the canvas builds with that value');

  // Page parameters: Order Details takes a String note shown by a Text; Home's button passes a value with a Navigate action.
  await click(await centerOfText('[aria-label="Pages"] button', 'Order Details'));
  await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"]')?.textContent.includes('Order Details')`, 'details page for parameters');
  await pickId(peopleId, 'List view');
  await press('b', PRIMARY);
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Wrap with'`, 'wrap picker for the list');
  await type('column');
  await waitFor(`document.querySelector('[data-slot="command-item"][data-selected="true"]')?.textContent === 'Column'`, 'Column ranked first for the list');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[d.pages[1].rootId].children.some((id) => d.widgets[id].type === 'Column' && d.widgets[id].children.includes(peopleId)), 'list wrapped in a Column');
  const detailsColumnId = doc.widgets[doc.pages[1].rootId].children[0];
  await idle();
  await pickId(detailsColumnId, 'Column');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[detailsColumnId].children.length === 2, 'text after the list');
  const noteTextId = doc.widgets[detailsColumnId].children[1];
  await idle();
  await fill('New parameter variable name', 'note');
  await fill('New parameter variable initial value', 'none');
  await click(await center('[aria-label="Add parameter variable"]'));
  doc = await waitForDocument((d) => d.pages[1].params?.[0]?.name === 'note', 'page parameter added');
  assert.deepEqual(doc.pages[1].params, [{ name: 'note', type: 'String', initial: 'none' }]);
  await idle();
  await pickId(noteTextId, 'Text');
  await choose('Bind Text', 'param:note');
  doc = await waitForDocument((d) => d.widgets[noteTextId].bindings?.text?.scope === 'param', 'text bound to the page parameter');
  await idle();
  await waitFor(`document.querySelector('[data-widget-id="${noteTextId}"]')?.textContent === 'none'`, 'canvas shows the parameter default');
  await click(await centerOfText('[aria-label="Pages"] button', 'Home'));
  await waitFor(`!!document.querySelector('[data-widget-row="${buttonId}"]')`, 'home tree for navigation');
  await pickId(buttonId, 'Open details');
  await choose('On tap', 'none');
  doc = await waitForDocument((d) => d.widgets[buttonId].props.action === 'none', 'plain On tap cleared');
  await idle();
  await choose('Add On tap action', 'navigate');
  doc = await waitForDocument((d) => d.widgets[buttonId].actions?.onTap?.some((action) => action.type === 'navigate'), 'navigate action added');
  await idle();
  await choose('Navigate to page', details.id);
  doc = await waitForDocument((d) => d.widgets[buttonId].actions.onTap.find((action) => action.type === 'navigate')?.page === details.id, 'navigate to details');
  await idle();
  await waitFor(`!!document.querySelector('[aria-label="Page value for note"]')`, 'page parameter field');
  await fill('Page value for note', 'From home');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[buttonId].actions.onTap.find((action) => action.type === 'navigate')?.args?.note?.literal === 'From home', 'navigate passes the note');
  await idle();
  pass('Page parameters: Order Details declares a String parameter bound to a Text that shows its default; the Home button navigates with a Navigate action that passes its own value');

  // Page parts: a Drawer with a Text, and a floating action button whose On tap opens it. Both go on the page whatever is selected.
  await addFromPalette('drawer', 'Drawer');
  doc = await waitForDocument((d) => ofType(d, 'Drawer').length === 1, 'drawer added');
  const [[drawerId]] = ofType(doc, 'Drawer');
  assert.equal(doc.widgets[doc.pages[0].rootId].children.includes(drawerId), true, 'the drawer belongs to the page');
  await idle();
  await pickId(drawerId, 'Drawer');
  await waitFor(`!!document.querySelector('[data-widget-id="${drawerId}"]')`, 'selected drawer shows over the page');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[drawerId].children.length === 1, 'drawer content');
  const drawerTextId = doc.widgets[drawerId].children[0];
  await idle();
  await click(await center('textarea[aria-label="Text"]'));
  await replaceFocused('Drawer item');
  await blank();
  doc = await waitForDocument((d) => d.widgets[drawerTextId].props.text === 'Drawer item', 'drawer text');
  await idle();
  await addFromPalette('floating', 'Floating action button');
  doc = await waitForDocument((d) => ofType(d, 'FloatingActionButton').length === 1, 'floating action button added');
  const [[fabId]] = ofType(doc, 'FloatingActionButton');
  await idle();
  await waitFor(`!document.querySelector('[data-widget-id="${drawerId}"]') && !!document.querySelector('[data-widget-id="${fabId}"]')`, 'drawer hides when deselected; the button floats on the page');
  await click(await center(`[data-widget-id="${fabId}"]`));
  await selectedRow('Floating action button');
  await fill('Tooltip', 'Open the drawer');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[fabId].props.tooltip === 'Open the drawer', 'fab tooltip');
  await idle();
  await choose('Add On tap action', 'openDrawer');
  doc = await waitForDocument((d) => d.widgets[fabId].actions?.onTap?.[0]?.type === 'openDrawer', 'fab opens the drawer');
  await idle();
  pass('Page parts: the palette puts a Drawer and a floating action button on the page; the selected drawer shows over the page with its Text; the button floats on the canvas and its On tap opens the drawer');

  // App bar: an action from the palette goes on the page and shows in the app bar; the page's Center title setting.
  await addFromPalette('app bar action', 'App bar action');
  doc = await waitForDocument((d) => ofType(d, 'AppBarAction').length === 1, 'app bar action added');
  const [[appBarActionId]] = ofType(doc, 'AppBarAction');
  assert.equal(doc.widgets[doc.pages[0].rootId].children.includes(appBarActionId), true, 'the app bar action belongs to the page');
  await idle();
  await waitFor(`!!document.querySelector('[data-widget-id="${appBarActionId}"][aria-label^="App bar action"]')`, 'action shows in the app bar');
  await selectedRow('App bar action');
  await fill('Tooltip', 'Menu from the bar');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[appBarActionId].props.tooltip === 'Menu from the bar', 'app bar action tooltip');
  await idle();
  await choose('Add On tap action', 'openDrawer');
  doc = await waitForDocument((d) => d.widgets[appBarActionId].actions?.onTap?.[0]?.type === 'openDrawer', 'app bar action opens the drawer');
  await idle();
  const homeRootId = doc.pages[0].rootId;
  await pickId(homeRootId, 'Page');
  await click(await center('input[type="checkbox"][aria-label="Center title"]'));
  doc = await waitForDocument((d) => d.widgets[homeRootId].props.appBarCenterTitle === true, 'center title');
  await idle();
  pass('App bar: the palette puts an App bar action on the page; it shows in the canvas app bar, takes a tooltip and an On tap action; the page turns on Center title');

  // Page view: it starts with three pages; Add page appends a fourth and shows it; a Text goes into each of the first two pages.
  const bodyColumnId = doc.widgets[homeRootId].children.find((id) => !['FloatingActionButton', 'Drawer', 'EndDrawer', 'AppBarAction'].includes(doc.widgets[id].type));
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('page view', 'Page view');
  doc = await waitForDocument((d) => ofType(d, 'PageView').length === 1, 'page view added');
  const [[pageViewId]] = ofType(doc, 'PageView');
  assert.equal(doc.widgets[bodyColumnId].children.includes(pageViewId), true, 'the page view goes into the selected Column');
  assert.deepEqual(doc.widgets[pageViewId].children.map((id) => doc.widgets[id].type), ['Container', 'Container', 'Container'], 'three starter pages');
  await idle();
  await selectedRow('Page view');
  // The Pages panel also has "Add pages from Design Studio…", so this is the inspector's own Add page button.
  await click(await centerOfText('aside[aria-label="Properties"] button', 'Add page'));
  doc = await waitForDocument((d) => d.widgets[pageViewId].children.length === 4 && d.widgets[pageViewId].props.activePage === 3, 'page added and active');
  await waitFor(`document.querySelector('[data-widget-id="${pageViewId}"]')?.getAttribute('data-page-view-page') === '3'`, 'canvas shows the added page');
  await idle();
  for (const [index, name] of [[0, 'Slide A'], [1, 'Slide B']]) {
    const pageId = doc.widgets[pageViewId].children[index];
    await click(await center(`[data-widget-row="${pageId}"] button[data-row-label]`));
    await selectedRow('Container');
    await waitFor(`document.querySelector('[data-widget-id="${pageViewId}"]')?.getAttribute('data-page-view-page') === ${JSON.stringify(String(index))}`, `canvas shows page ${index + 1}`);
    await addFromPalette('text', 'Text');
    doc = await waitForDocument((d) => d.widgets[pageId].children.length === 1, `${name} added`);
    const slideId = doc.widgets[pageId].children[0];
    await idle();
    await click(await center('textarea[aria-label="Text"]'));
    await replaceFocused(name);
    await blank();
    doc = await waitForDocument((d) => d.widgets[slideId].props.text === name, `${name} text`);
    await idle();
  }
  await pickId(bodyColumnId, 'Column');
  const buttonsBefore = new Set(ofType(doc, 'Button').map(([id]) => id));
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === buttonsBefore.size + 1, 'slide button added');
  const [[slideButtonId]] = ofType(doc, 'Button').filter(([id]) => !buttonsBefore.has(id));
  assert.equal(doc.widgets[bodyColumnId].children.includes(slideButtonId), true, 'the button goes into the Column');
  await idle();
  await fill('Label', 'Next slide');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[slideButtonId].props.label === 'Next slide', 'slide button label');
  await idle();
  await choose('Add On tap action', 'controlPageView');
  doc = await waitForDocument((d) => d.widgets[slideButtonId].actions?.onTap?.[0]?.type === 'controlPageView' && d.widgets[slideButtonId].actions.onTap[0].widget === pageViewId, 'button controls the page view');
  await idle();
  pass('Page view: the palette puts a Page view with three starter pages in the Column; Add page appends and shows a fourth; the canvas shows the page holding the selection; Text goes into two pages; a Button runs Control page view on it');

  // Responsive visibility: a Text hidden on Mobile and Tablet disappears from the Mobile canvas and shows on Desktop;
  // Breakpoint large moves to 1000, so the generated app shows it from 1000 px wide.
  await pickId(bodyColumnId, 'Column');
  const textsBefore = new Set(ofType(doc, 'Text').map(([id]) => id));
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => ofType(d, 'Text').length === textsBefore.size + 1, 'banner text added');
  const [[bannerId]] = ofType(doc, 'Text').filter(([id]) => !textsBefore.has(id));
  assert.equal(doc.widgets[bodyColumnId].children.includes(bannerId), true, 'the banner goes into the Column');
  await idle();
  await click(await center('textarea[aria-label="Text"]'));
  await replaceFocused('Desktop banner');
  await blank();
  doc = await waitForDocument((d) => d.widgets[bannerId].props.text === 'Desktop banner', 'banner text');
  await idle();
  await click(await center('button[aria-label="Show on Mobile"]'));
  doc = await waitForDocument((d) => d.widgets[bannerId].hiddenOn?.join() === 'mobile', 'hidden on mobile');
  await idle();
  await click(await center('button[aria-label="Show on Tablet"]'));
  doc = await waitForDocument((d) => d.widgets[bannerId].hiddenOn?.join() === 'mobile,tablet', 'hidden on tablet');
  await idle();
  await waitFor(`!document.querySelector('[data-widget-id="${bannerId}"]') && document.querySelector('button[aria-label="Show on Mobile"]')?.getAttribute('aria-pressed') === 'false'`, 'banner hidden on the mobile canvas');
  // Responsive value: the banner's font size is 30 on Wide screens; the Mobile value stays 16.
  await click(await center('button[aria-label="Responsive Font size"]'));
  await fill('Font size on Wide', '30');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[bannerId].responsive?.fontSize?.desktop === 30, 'responsive font size');
  await idle();
  await click(await centerOfText('[aria-label="Canvas device"] button', 'Desktop'));
  await waitFor(`!!document.querySelector('[data-widget-id="${bannerId}"]') && document.querySelector('[data-canvas-width]')?.dataset.canvasWidth === '1280'`, 'banner shown on the desktop canvas');
  await waitFor(`getComputedStyle(document.querySelector('[data-widget-id="${bannerId}"]')).fontSize === '30px'`, 'wide font size on the desktop canvas');
  await click(await centerOfText('[aria-label="Canvas device"] button', 'Mobile'));
  await waitFor(`!document.querySelector('[data-widget-id="${bannerId}"]')`, 'banner hidden again on mobile');
  await fill('Breakpoint large', '1000');
  await press('Enter');
  doc = await waitForDocument((d) => d.breakpoints?.large === 1000 && d.breakpoints.small === 600 && d.breakpoints.medium === 900, 'breakpoint large');
  await idle();
  pass('Responsive visibility and values: a Text hidden on Mobile and Tablet leaves the Mobile canvas and shows on the Desktop canvas with its Wide font size; Breakpoint large changes in the theme');

  // Action blocks: an App level block with a String parameter shows it and returns it; a button runs the block with its
  // own value and shows the returned output; deleting the block while a button runs it is refused.
  await fill('New action block name', 'shout');
  await choose('New action block level', 'app');
  await click(await center('button[aria-label="Create action block"]'));
  doc = await waitForDocument((d) => d.actionBlocks?.[0]?.name === 'shout', 'app action block');
  const blockId = doc.actionBlocks[0].id;
  await idle();
  await waitFor(`document.querySelector('button[aria-label="Edit action block shout"]')?.getAttribute('aria-pressed') === 'true'`, 'block editor open');
  await fill('New block variable name', 'word');
  await choose('New block variable type', 'String');
  await fill('New block variable initial value', 'hey');
  await click(await center('button[aria-label="Add block variable"]'));
  doc = await waitForDocument((d) => d.actionBlocks[0].params?.[0]?.name === 'word', 'block parameter');
  await idle();
  await choose('Add shout action', 'snackBar');
  doc = await waitForDocument((d) => d.actionBlocks[0].actions[0]?.type === 'snackBar', 'block action');
  await idle();
  await choose('Message source', 'output:word');
  doc = await waitForDocument((d) => d.actionBlocks[0].actions[0].message.output === 'word', 'block action reads its parameter');
  await idle();
  await choose('Return value type', 'String');
  doc = await waitForDocument((d) => d.actionBlocks[0].returns?.type === 'String', 'block returns a String');
  await idle();
  await choose('Return value source', 'output:word');
  doc = await waitForDocument((d) => d.actionBlocks[0].returns.value.output === 'word', 'block return value');
  await idle();
  await click(await center('button[aria-label="Edit action block shout"]'));
  await waitFor(`!document.querySelector('select[aria-label="Return value type"]')`, 'block editor closed');
  await pickId(bodyColumnId, 'Column');
  const shoutBefore = new Set(ofType(doc, 'Button').map(([id]) => id));
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === shoutBefore.size + 1, 'shout button');
  const [[shoutId]] = ofType(doc, 'Button').filter(([id]) => !shoutBefore.has(id));
  await idle();
  await click(await center('textarea[aria-label="Label"], input[aria-label="Label"]'));
  await replaceFocused('Shout');
  await blank();
  doc = await waitForDocument((d) => d.widgets[shoutId].props.label === 'Shout', 'shout label');
  await idle();
  await choose('Add On tap action', 'actionBlock');
  doc = await waitForDocument((d) => d.widgets[shoutId].actions?.onTap?.[0]?.type === 'actionBlock', 'execute action block');
  assert.deepEqual(doc.widgets[shoutId].actions.onTap[0], { type: 'actionBlock', block: blockId, args: {}, output: 'blockResult' });
  await idle();
  await fill('Block value for word', 'loud');
  await blank();
  doc = await waitForDocument((d) => d.widgets[shoutId].actions.onTap[0].args.word?.literal === 'loud', 'block value');
  await idle();
  await choose('Add On tap action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[shoutId].actions.onTap.length === 2, 'snack bar after the block');
  await idle();
  await evaluate(`(() => {
    const select = document.querySelectorAll('select[aria-label="Message source"]')[0];
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'output:blockResult');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  doc = await waitForDocument((d) => d.widgets[shoutId].actions.onTap[1].message.output === 'blockResult', 'snack bar reads the returned value');
  await idle();
  await click(await center('button[aria-label="Delete action block shout"]'));
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('shout is run by 1 action')`, 'deleting a used block refused');
  assert.equal((await saved()).actionBlocks.length, 1);
  pass('Action blocks: an App level block takes a String parameter, shows it in a snack bar and returns it; a button runs it with its own value and shows the returned output; deleting the used block is refused');

  // Timer and Mouse region: a Timer from the palette, a button that starts and then resets it, and a Mouse region with an On mouse enter action.
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('timer', 'Timer');
  doc = await waitForDocument((d) => ofType(d, 'Timer').length === 1, 'timer added');
  const [[timerId]] = ofType(doc, 'Timer');
  assert.deepEqual([doc.widgets[timerId].props.timerType, doc.widgets[timerId].props.initialTime, doc.widgets[timerId].props.format], ['countdown', 60000, 'mm:ss']);
  await waitFor(`document.querySelector('[data-widget-id="${timerId}"]')?.textContent === '01:00'`, 'canvas shows the initial time');
  await idle();
  await pickId(bodyColumnId, 'Column');
  const clockButtonsBefore = new Set(ofType(doc, 'Button').map(([id]) => id));
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => ofType(d, 'Button').length === clockButtonsBefore.size + 1, 'timer button added');
  const [[clockButtonId]] = ofType(doc, 'Button').filter(([id]) => !clockButtonsBefore.has(id));
  await idle();
  await choose('Add On tap action', 'controlTimer');
  doc = await waitForDocument((d) => d.widgets[clockButtonId].actions?.onTap?.[0]?.type === 'controlTimer', 'timer action');
  assert.deepEqual(doc.widgets[clockButtonId].actions.onTap[0], { type: 'controlTimer', widget: timerId, operation: 'start' });
  await idle();
  await choose('Timer action', 'reset');
  doc = await waitForDocument((d) => d.widgets[clockButtonId].actions.onTap[0].operation === 'reset', 'reset timer chosen');
  await idle();
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('mouse', 'Mouse region');
  doc = await waitForDocument((d) => ofType(d, 'MouseRegion').length === 1, 'mouse region added');
  const [[regionId]] = ofType(doc, 'MouseRegion');
  await idle();
  // An empty Mouse region fills its parent, which a Column cannot give it: the issue clears once it has a child.
  await waitFor(`document.querySelector('[data-widget-row="${regionId}"]')?.textContent.includes('(layout issue)') && document.querySelector('section[aria-label="Issues"]')?.textContent.includes('Mouse region without a child')`, 'empty mouse region flagged');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[regionId].children.length === 1, 'text inside the mouse region');
  await idle();
  await waitFor(`!document.querySelector('[data-widget-row="${regionId}"]')?.textContent.includes('(layout issue)') && document.querySelector('section[aria-label="Issues"]')?.textContent.includes('No layout issues')`, 'mouse region issue cleared');
  await pickId(regionId, 'Mouse region');
  await choose('Mouse cursor', 'click');
  doc = await waitForDocument((d) => d.widgets[regionId].props.cursor === 'click', 'cursor chosen');
  await idle();
  await choose('Add On mouse enter action', 'controlTimer');
  doc = await waitForDocument((d) => d.widgets[regionId].actions?.onMouseEnter?.[0]?.type === 'controlTimer', 'mouse enter starts the timer');
  await idle();
  await pickId(timerId, 'Timer');
  await press('Backspace');
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('Timer actions need a Timer')`, 'deleting a used timer refused');
  assert.equal(ofType(await saved(), 'Timer').length, 1);
  pass('Timer and Mouse region: the palette adds a Timer shown as 01:00; a button runs a timer action changed to Reset timer; an empty Mouse region is flagged as a layout issue until a Text goes into it; with the click cursor it starts the timer On mouse enter; deleting the used Timer is refused');

  // Flippable card and Expandable: palette insertion brings their fixed slots; the canvas follows Edit back of card and the selected slot.
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('flippable', 'Flippable card');
  doc = await waitForDocument((d) => ofType(d, 'FlippableCard').length === 1, 'flippable card added');
  const [[flipCardId]] = ofType(doc, 'FlippableCard');
  assert.deepEqual(doc.widgets[flipCardId].children.map((id) => doc.widgets[id].type), ['CardFront', 'CardBack']);
  await waitFor(`document.querySelector('[data-widget-id="${flipCardId}"]')?.dataset.cardSide === 'front'`, 'canvas shows the front');
  await idle();
  await click(await center('input[aria-label="Edit back of card"]'));
  doc = await waitForDocument((d) => d.widgets[flipCardId].props.editBack === true, 'edit back of card');
  await waitFor(`document.querySelector('[data-widget-id="${flipCardId}"]')?.dataset.cardSide === 'back'`, 'canvas shows the back');
  await idle();
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('expandable', 'Expandable');
  doc = await waitForDocument((d) => ofType(d, 'Expandable').length === 1, 'expandable added');
  const [[sectionId]] = ofType(doc, 'Expandable');
  const [, , expandedSlotId] = doc.widgets[sectionId].children;
  await waitFor(`document.querySelector('[data-widget-id="${sectionId}"]')?.dataset.expandableView === 'collapsed'`, 'canvas shows the collapsed view');
  await idle();
  await pickId(expandedSlotId, 'Expanded view');
  await waitFor(`document.querySelector('[data-widget-id="${sectionId}"]')?.dataset.expandableView === 'expanded'`, 'canvas shows the selected expanded view');
  await press('Backspace');
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('Expandable keeps exactly Header, Collapsed view, Expanded view')`, 'deleting a slot refused');
  assert.equal((await saved()).widgets[sectionId].children.length, 3);
  await waitFor(`![...document.querySelectorAll('#builder-palette-results [role="option"]')].some((o) => o.textContent === 'Card back')`, 'slots stay out of the palette');
  pass('Flippable card and Expandable: the palette adds them with Card front and back, Header, Collapsed and Expanded view slots; Edit back of card and selecting the Expanded view switch the canvas; deleting a slot is refused');

  // Custom code function: defined in the Components rail (its starter file is written once into lib/custom), then a button's snack bar
  // shows its result for a value typed in the Actions inspector; deleting it while used is refused.
  await click(await center('[aria-label="Components panel"]'));
  await waitFor(`!!document.querySelector('section[aria-label="Custom functions"]')`, 'custom functions panel');
  await fill('Custom function name', 'greetingFor');
  await choose('Custom function returns', 'String');
  await click(await centerOfText('section[aria-label="Custom functions"] button', 'Parameter'));
  await fill('Function parameter 1 name', 'name');
  await click(await centerOfText('section[aria-label="Custom functions"] button', 'Add custom function'));
  doc = await waitForDocument((d) => d.customFunctions?.[0]?.name === 'greetingFor', 'custom function defined');
  const greeting = doc.customFunctions[0];
  assert.deepEqual(greeting, { id: greeting.id, name: 'greetingFor', file: 'custom/greeting_for.dart', returns: 'String', params: [{ name: 'name', type: 'String', initial: '' }] });
  await waitFor(`[...document.querySelectorAll('section[aria-label="Custom functions"] [role="status"]')].some((s) => s.textContent.includes('Created lib/custom/greeting_for.dart'))`, 'starter written');
  assert.match(await fs.readFile(path.join(project, 'lib', 'custom', 'greeting_for.dart'), 'utf8'), /String greetingFor\(\{String name = ''\}\) \{\n  return '';\n\}/);
  await waitFor(`[...document.querySelectorAll('section[aria-label="Custom functions"] [role="status"]')].some((s) => s.textContent.includes('Code found'))`, 'function found in its file');
  await idle();
  await pickId(bodyColumnId, 'Column');
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => d.widgets[bodyColumnId].children.some((id) => d.widgets[id].type === 'Button' && !d.widgets[id].actions), 'greeting button');
  const greetButtonId = doc.widgets[bodyColumnId].children.filter((id) => doc.widgets[id].type === 'Button').at(-1);
  await idle();
  await choose('Add On tap action', 'snackBar');
  doc = await waitForDocument((d) => d.widgets[greetButtonId].actions?.onTap?.length === 1, 'snack bar added');
  await idle();
  await choose('Message source', `function:${greeting.id}`);
  doc = await waitForDocument((d) => d.widgets[greetButtonId].actions.onTap[0].message.function === greeting.id, 'message from the function');
  await idle();
  await fill('greetingFor value for name', 'Ada');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[greetButtonId].actions.onTap[0].message.args?.name?.literal === 'Ada', 'function value');
  assert.deepEqual(doc.widgets[greetButtonId].actions.onTap[0], { type: 'snackBar', message: { function: greeting.id, args: { name: { literal: 'Ada' } } } });
  await idle();
  await click(await center('[aria-label="Components panel"]'));
  await click(await center('section[aria-label="Custom functions"] [aria-label="Delete greetingFor"]'));
  await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((a) => a.textContent.includes('greetingFor is still used as a value'))`, 'deleting a used function refused');
  assert.equal((await saved()).customFunctions?.length, 1);
  await screenshot('builder-custom-function');
  pass('a custom code function is defined in the Components rail with its starter file written once, a button shows its result in a snack bar with a value typed in the Actions inspector, and deleting it while used is refused');

  // Generate Dart: the API client needs http, which is added to pubspec.yaml only on request; then make it the app entry.
  await click(await centerOfText('header button', 'Generate Dart'));
  await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((a) => a.textContent.includes('Nothing was written') && a.textContent.includes('http'))`, 'missing package report', 60000);
  await fs.access(path.join(project, 'lib', 'vibeforge')).then(() => assert.fail('nothing is written while http is missing'), () => {});
  await click(await centerOfText('button', 'Add http to pubspec.yaml'));
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((s) => s.textContent.includes('Wrote 12'))`, 'generation report', 180000);
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^ {2}http: /m);
  for (const file of ['app.dart', 'app_state.dart', 'api_calls.dart', 'action_blocks.dart', 'timers.dart', 'vectors.dart', 'pages/home_page.dart', 'pages/order_details_page.dart', 'components/greeting_card_widget.dart']) await fs.access(path.join(project, 'lib', 'vibeforge', file));
  await click(await centerOfText('header button', 'Use as app entry'));
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('lib/main.dart now starts the Builder app')`, 'entry notice');
  assert.match(await fs.readFile(path.join(project, 'lib', 'main.dart'), 'utf8'), /runApp\(const VibeForgeApp\(\)\)/);
  const homeDart = await fs.readFile(path.join(project, 'lib', 'vibeforge', 'pages', 'home_page.dart'), 'utf8');
  assert.match(homeDart, /import '\.\.\/\.\.\/custom\/greeting_for\.dart';/);
  assert.match(homeDart, /SnackBar\(content: Text\(greetingFor\(name: 'Ada'\)\)\)/);
  await screenshot('builder-editor');
  pass('Generate Dart writes app and page files; Use as app entry replaces lib/main.dart with a backup');

  // Packages in Project settings: the list comes from pubspec.yaml; a package the generated code imports stays; a new one
  // is previewed with --dry-run, added, then removed again, each change backed up first.
  await click(await center('[aria-label="Project settings panel"]'));
  const packages = 'section[aria-label="Packages"]';
  await waitFor(`!!document.querySelector('${packages} [data-package="http"]') && !!document.querySelector('${packages} [data-package="flutter"]')`, 'package list', 30000);
  assert.equal(await evaluate(`document.querySelector('${packages} [aria-label="Remove package flutter"]').disabled`), true, 'flutter cannot be removed');
  await click(await center(`${packages} [aria-label="Remove package http"]`));
  await waitFor(`document.querySelector('${packages} [role="alert"]')?.textContent.includes('The generated code imports http')`, 'http is kept');
  const pubspecBefore = await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8');
  await click(await center(`${packages} input[aria-label="Package name"]`));
  await type('intl');
  await click(await center(`${packages} input[aria-label="Package version"]`));
  await type('^0.20.2');
  await click(await centerOfText(`${packages} button`, 'Preview add'));
  await waitFor(`!!document.querySelector('${packages} [aria-label="Package change preview"]')?.textContent.includes('flutter pub add intl:^0.20.2')`, 'add preview', 180000);
  assert.equal(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), pubspecBefore, 'a preview writes nothing');
  await screenshot('builder-packages-preview');
  await click(await centerOfText(`${packages} [aria-label="Package change preview"] button`, 'Add package'));
  await waitFor(`!!document.querySelector('${packages} [data-package="intl"]')`, 'intl listed', 180000);
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^ {2}intl: \^0\.20\.2$/m);
  await click(await center(`${packages} [aria-label="Remove package intl"]`));
  await waitFor(`!!document.querySelector('${packages} [aria-label="Package change preview"]')?.textContent.includes('flutter pub remove intl')`, 'remove preview', 180000);
  await click(await centerOfText(`${packages} [aria-label="Package change preview"] button`, 'Remove package'));
  await waitFor(`!document.querySelector('${packages} [data-package="intl"]')`, 'intl removed', 180000);
  assert.doesNotMatch(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^ {2}intl:/m);
  const pubBackups = await fs.readdir(path.join(project, '.vibeforge', 'backups'), { recursive: true });
  assert.ok(pubBackups.filter((entry) => entry.endsWith('pubspec.yaml')).length >= 3, 'each pubspec change was backed up');
  await click(await center('[aria-label="Widget palette panel"]'));
  pass('Project settings list the pubspec packages, keep one the generated code imports, and preview with --dry-run, add and remove another with backups');

  // A hand edit stays when the app changes elsewhere, and replacing it is a choice (see desktop-builder-project-e2e.mjs for the same line).
  const homeFile = path.join(project, 'lib', 'vibeforge', 'pages', 'home_page.dart');
  await fs.appendFile(homeFile, '// my manual note\n');
  const noted = await fs.readFile(homeFile, 'utf8');
  await pickRow('Text', 'Text');
  await click(await center('textarea[aria-label="Text"]'));
  await replaceFocused('Welcome shopper');
  await blank();
  doc = await waitForDocument((d) => d.widgets[textId].props.text === 'Welcome shopper', 'text edit');
  await idle();
  await click(await centerOfText('header button', 'Generate Dart'));
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((s) => s.textContent.includes('Merged with your edits: lib/vibeforge/pages/home_page.dart'))`, 'merge report', 60000);
  await screenshot('builder-merge');
  const regenerated = await fs.readFile(homeFile, 'utf8');
  assert.match(regenerated, /my manual note/);
  assert.match(regenerated, /Welcome shopper/);
  const backups = (await fs.readdir(path.join(project, '.vibeforge', 'backups'), { recursive: true })).filter((entry) => entry.endsWith('home_page.dart'));
  assert.ok((await Promise.all(backups.map((entry) => fs.readFile(path.join(project, '.vibeforge', 'backups', entry), 'utf8')))).includes(noted), 'the hand-edited file was backed up');
  pass('a hand-edited file keeps its edit when the app changes, with a backup of the file as it was');

  // Reopen after leaving the route.
  await driver.open('/', 'document.readyState === "complete"', 'home');
  await driver.open('/flutter-builder', `[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Welcome shopper'))`, 'reopened builder');
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Pages"] li').length`), 2);
  pass('leave and reopen the Builder with pages and widgets intact');

  // Theme colors, a tab bar, a compact line chart and an image chosen from disk, on a new page, then generated.
  await click(await center('[data-reveal-tab="rail-pages"]'));
  await click(await center('[aria-label="New page name"]'));
  await type('Extras');
  await click(await center('[aria-label="Add page"]'));
  doc = await waitForDocument((d) => d.pages.some((p) => p.name === 'Extras'), 'extras page');
  const extras = doc.pages.find((p) => p.name === 'Extras');
  await idle();
  await click(await center('[data-reveal-tab="rail-theme"]'));
  const themeColors = 'section[aria-label="Theme colors"]';
  await fill('New theme color name', 'ink');
  await fill('New theme color light', '#141414');
  await fill('New theme color dark', '#F2F4F7');
  await click(await centerOfText(`${themeColors} button`, 'Add theme color'));
  doc = await waitForDocument((d) => d.theme?.colors?.length === 1, 'theme color');
  assert.deepEqual(doc.theme.colors, [{ name: 'ink', light: '#141414', dark: '#F2F4F7' }]);
  await idle();
  // A new page is an empty Scaffold, selected; the palette puts a Column into it.
  await click(await center('[aria-label="Widget palette panel"]'));
  await addFromPalette('column', 'Column');
  doc = await waitForDocument((d) => d.widgets[extras.rootId].children.some((id) => d.widgets[id].type === 'Column'), 'extras column');
  const extrasColumn = doc.widgets[extras.rootId].children.find((id) => doc.widgets[id].type === 'Column');
  await idle();
  await addFromPalette('tab bar', 'Tab bar');
  doc = await waitForDocument((d) => ofType(d, 'TabBar').length === 1, 'tab bar added');
  const [[tabsId]] = ofType(doc, 'TabBar');
  assert.equal(doc.widgets[tabsId].children.length, 2, 'a tab bar starts with two tab views');
  await idle();
  await click(await center('textarea[aria-label="Tab labels (one per line)"]'));
  await replaceFocused('Statistics\nNews');
  await blank();
  doc = await waitForDocument((d) => d.widgets[tabsId].props.labels === 'Statistics\nNews', 'tab labels');
  await idle();
  await waitFor(`[...document.querySelectorAll('[data-widget-id="${tabsId}"] [role="tab"]')].map((tab) => tab.textContent).join('|') === 'Statistics|News'`, 'canvas tabs');
  await pickRow('Tab bar', 'Tab bar');
  await click(await center('input[aria-label="Active tab on canvas"]'));
  await replaceFocused('1');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[tabsId].props.activeTab === 1, 'active tab');
  await waitFor(`document.querySelector('[data-widget-id="${tabsId}"]')?.dataset.tabBarTab === '1'`, 'canvas shows the second tab');
  await idle();
  await pickRow('Column', 'Column');
  await addFromPalette('text', 'Text');
  doc = await waitForDocument((d) => d.widgets[extrasColumn].children.length === 2, 'text added');
  const inkText = doc.widgets[extrasColumn].children[1];
  await idle();
  await choose('Color theme color', 'ink');
  doc = await waitForDocument((d) => d.widgets[inkText].props.color === 'theme.ink', 'theme color chosen');
  await waitFor(`!!document.querySelector('[aria-label="Color uses theme color ink"]')`, 'inspector shows the theme color');
  await waitFor(`getComputedStyle(document.querySelector('[data-widget-id="${inkText}"]')).color === 'rgb(20, 20, 20)'`, 'canvas draws the light value');
  await idle();
  await pickRow('Column', 'Column');
  await addFromPalette('line chart', 'Line chart');
  doc = await waitForDocument((d) => ofType(d, 'LineChart').length === 1, 'chart added');
  const [[sparkId]] = ofType(doc, 'LineChart');
  await idle();
  await click(await center('input[aria-label="Width"]'));
  await replaceFocused('56');
  await press('Enter');
  doc = await waitForDocument((d) => d.widgets[sparkId].props.width === 56, 'chart width');
  await waitFor(`document.querySelector('[data-widget-id="${sparkId}"]')?.getBoundingClientRect().width > 0 && document.querySelector('[data-widget-id="${sparkId}"]').getAttribute('width') === '56'`, 'compact chart on canvas');
  await idle();
  await pickRow('Column', 'Column');
  await addFromPalette('image', 'Image');
  doc = await waitForDocument((d) => ofType(d, 'Image').length === 1, 'image added');
  const [[imageId]] = ofType(doc, 'Image');
  await idle();
  const avatarFile = path.join(os.tmpdir(), `vibeforge-avatar-${process.pid}.png`);
  await fs.writeFile(avatarFile, avatarPng(96));
  await driver.chooseFiles(async () => click(await centerOfText('button', 'Choose image…')), [avatarFile]);
  // Choosing a file switches a network image to that asset.
  doc = await waitForDocument((d) => d.widgets[imageId].props.source === 'asset' && /^assets\/vibeforge\/[0-9a-f]{16}\.png$/.test(String(d.widgets[imageId].props.asset)), 'asset chosen');
  const avatarAsset = doc.widgets[imageId].props.asset;
  assert.deepEqual(await fs.readFile(path.join(project, avatarAsset)), await fs.readFile(avatarFile), 'the image was copied as it is');
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /assets\/vibeforge\//);
  await waitFor(`document.querySelector('[data-widget-id="${imageId}"] img, img[data-widget-id="${imageId}"]')?.src.startsWith('data:image/png')`, 'canvas shows the image');
  await idle();
  await choose('Image alignment', 'topLeft');
  doc = await waitForDocument((d) => d.widgets[imageId].props.alignment === 'topLeft', 'image alignment');
  await waitFor(`getComputedStyle(document.querySelector('[data-widget-id="${imageId}"] img, img[data-widget-id="${imageId}"]')).objectPosition === '0% 0%'`, 'canvas image at the top left');
  await idle();
  // A button whose On tap gives heavy haptic feedback.
  await pickRow('Column', 'Column');
  await addFromPalette('button', 'Button');
  doc = await waitForDocument((d) => d.widgets[extrasColumn].children.some((id) => d.widgets[id].type === 'Button'), 'button added');
  const buzzId = doc.widgets[extrasColumn].children.find((id) => doc.widgets[id].type === 'Button');
  await idle();
  await choose('Add On tap action', 'haptic');
  doc = await waitForDocument((d) => d.widgets[buzzId].actions?.onTap?.length === 1, 'haptic action');
  await idle();
  await choose('Haptic style', 'heavy');
  doc = await waitForDocument((d) => d.widgets[buzzId].actions.onTap[0].style === 'heavy', 'haptic style');
  assert.deepEqual(doc.widgets[buzzId].actions.onTap, [{ type: 'haptic', style: 'heavy' }]);
  await idle();
  await screenshot('builder-extras');
  await click(await centerOfText('header button', 'Generate Dart'));
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((s) => /Wrote \\d+/.test(s.textContent))`, 'generation report', 180000);
  // An earlier report may still be showing, so wait for the page file itself.
  const extrasFile = path.join(project, 'lib', 'vibeforge', 'pages', 'extras_page.dart');
  for (let tries = 0; !(await fs.readFile(extrasFile, 'utf8').catch(() => '')).includes('HapticFeedback'); tries++) {
    assert.ok(tries < 120, 'extras_page.dart was written');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const extrasDart = await fs.readFile(extrasFile, 'utf8');
  assert.match(extrasDart, /TabsView\(/);
  assert.match(extrasDart, /labels: const \['Statistics', 'News'\]/);
  assert.match(extrasDart, /color: AppColors\.of\(context\)\.ink/);
  assert.match(extrasDart, /width: 56\.0,\s+child: LineChartView\(/);
  assert.match(extrasDart, new RegExp(`Image\\.asset\\(\\s+'${avatarAsset}'`));
  assert.match(extrasDart, /alignment: Alignment\.topLeft/);
  assert.match(extrasDart, /^import 'package:flutter\/services\.dart';$/m);
  assert.match(extrasDart, /HapticFeedback\.heavyImpact\(\);/);
  for (const file of ['tabs.dart', 'app_colors.dart', 'charts.dart']) await fs.access(path.join(project, 'lib', 'vibeforge', file));
  pass('a theme color from the Theme panel colors a Text, a Tab bar from the palette takes its labels and canvas tab, a Line chart gets its own width, an Image takes a file chosen from disk and a top-left alignment, and a Button gets a Haptic feedback action; all generate Dart');

  // The app built entirely in the UI must analyze cleanly and behave in a real widget test.
  await fs.rm(path.join(project, 'test', 'widget_test.dart'), { force: true });
  await fs.writeFile(path.join(project, 'test', 'builder_e2e_test.dart'), `import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:e2e_shop/vibeforge/api_calls.dart';
import 'package:e2e_shop/vibeforge/app.dart';

/// The UI-built home page is taller than the default 800x600 test surface.
void tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  // The test binding answers every request with 400; the API test talks to the local fixture server.
  setUpAll(() => HttpOverrides.global = null);
  // Pages that load lists answer instantly in tests that do not exercise the network; API tests use the real client.
  setUp(() => apiClient = MockClient((request) async => http.Response('{"people": []}', 200)));

  testWidgets('UI-built API call: a real request fills the snack bar from a JSON path', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump();
    apiClient = http.Client();
    final load = find.byKey(const ValueKey('vf:${loadId}'));
    ScaffoldMessenger.of(tester.element(load)).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.tap(load);
      await Future<void>.delayed(const Duration(milliseconds: 800));
    });
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Ada Lovelace')), findsOneWidget);
  });

  testWidgets('UI-built list: the second page repeats its Text for each person from the API', (tester) async {
    apiClient = http.Client();
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('${details.route}')));
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    // The request started inside the fake clock, so let real time pass between pumps until it finishes.
    for (var step = 0; step < 100 && find.byType(CircularProgressIndicator).evaluate().isNotEmpty; step++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
    }
    expect(find.text('Grace Hopper'), findsOneWidget);
    expect(find.text('Katherine Johnson'), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:${personTextId}:1')), findsOneWidget);
    // The HTTP client's idle-connection timer was created inside the fake clock; let it expire.
    await tester.pump(const Duration(seconds: 31));
  });

  testWidgets('UI-built components: each instance shows its own value or the default', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.descendant(of: find.byKey(const ValueKey('vf:${secondInstanceId}')), matching: find.text('Hello')), findsOneWidget);
    // Two instances plus the GreetingCard the first one builds for its badge widget builder, with its title.
    expect(find.byKey(const ValueKey('vf:${cardId}')), findsNWidgets(3));
    expect(find.descendant(of: find.byKey(const ValueKey('vf:${instanceId}')), matching: find.text('Hi from E2E')), findsNWidgets(2));
    // Child widget content appears inside the first card only.
    expect(find.descendant(of: find.byKey(const ValueKey('vf:${instanceId}')), matching: find.text('Slot content')), findsOneWidget);
    expect(find.descendant(of: find.byKey(const ValueKey('vf:${secondInstanceId}')), matching: find.text('Slot content')), findsNothing);
  });

  testWidgets('UI-built page parts: the floating action button opens the drawer', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.text('Drawer item'), findsNothing);
    await tester.tap(find.byTooltip('Open the drawer'));
    await tester.pumpAndSettle();
    expect(find.text('Drawer item'), findsOneWidget);
  });

  testWidgets('UI-built responsive visibility: the banner shows from Breakpoint large', (tester) async {
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    tester.view.physicalSize = const Size(800, 2400);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.text('Desktop banner'), findsNothing);
    tester.view.physicalSize = const Size(1000, 2400);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump();
    expect(find.text('Desktop banner'), findsOneWidget);
    expect(tester.widget<Text>(find.text('Desktop banner')).style!.fontSize, 30, reason: 'the Wide font size from Breakpoint large');
  });

  testWidgets('UI-built action block: the button passes its value and shows what the block returns', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump();
    // On page load shows its own snack bar first; clear it so the block's snack bars show next.
    ScaffoldMessenger.of(tester.element(find.text('Shout'))).clearSnackBars();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Shout'));
    await tester.tap(find.text('Shout'));
    await tester.pump();
    expect(find.text('loud'), findsOneWidget, reason: 'the block shows its parameter');
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.text('loud'), findsOneWidget, reason: 'the button shows the value the block returned');
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
  });

  testWidgets('UI-built page view: a button moves to the next page and a swipe returns', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.text('Slide A'), findsOneWidget);
    await tester.ensureVisible(find.text('Next slide'));
    await tester.tap(find.text('Next slide'));
    await tester.pumpAndSettle();
    expect(find.text('Slide B'), findsOneWidget);
    await tester.fling(find.text('Slide B'), const Offset(400, 0), 1000);
    await tester.pumpAndSettle();
    expect(find.text('Slide A'), findsOneWidget);
  });

  testWidgets('UI-built app bar: centered title and an action that opens the drawer', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    expect(tester.widget<AppBar>(find.byType(AppBar)).centerTitle, isTrue);
    await tester.tap(find.byTooltip('Menu from the bar'));
    await tester.pumpAndSettle();
    expect(find.text('Drawer item'), findsOneWidget);
  });

  testWidgets('UI-built app navigates to the second page', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.text('Welcome shopper'), findsOneWidget);
    await tester.tap(find.text('Open details'));
    await tester.pumpAndSettle();
    expect(find.text('Welcome shopper'), findsNothing);
    expect(find.byKey(const ValueKey('vf:${details.rootId}')), findsOneWidget);
    expect(find.text('From home'), findsOneWidget, reason: 'the Navigate action passed the page parameter');
  });

  testWidgets('UI-built state: the bound counter follows the On tap action', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    final counter = find.byKey(const ValueKey('vf:${counterId}'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('0')), findsOneWidget, reason: 'On page load shows page state');
    ScaffoldMessenger.of(tester.element(counter)).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    expect(tester.widget<Text>(counter).data, '0');
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('Tap me'));
      await tester.pumpAndSettle();
      expect(find.text('Switch is on'), findsOneWidget, reason: 'the Switch starts on, so the condition opens the dialog');
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
    }
    expect(tester.widget<Text>(counter).data, '4');
    await tester.tap(find.byKey(const ValueKey('vf:${switchId}')));
    await tester.pump();
    await tester.tap(find.text('Tap me'));
    await tester.pumpAndSettle();
    expect(find.text('Switch is on'), findsNothing);
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Message')), findsOneWidget, reason: 'with the Switch off the otherwise branch runs');
    expect(tester.widget<Text>(counter).data, '6');
  });

  testWidgets('UI-built confirm dialog: confirming runs the If true branch', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump();
    final ask = find.byKey(const ValueKey('vf:${askId}'));
    ScaffoldMessenger.of(tester.element(ask)).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(ask);
    await tester.pumpAndSettle();
    expect(find.text('Are you sure?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.text('Message'), findsNothing, reason: 'cancel skips the branch');
    await tester.tap(ask);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Message')), findsOneWidget);
  });

  testWidgets('UI-built form: Validate form stops at an empty required field', (tester) async {
    tall(tester);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pump();
    final send = find.byKey(const ValueKey('vf:${sendId}'));
    final field = find.byKey(const ValueKey('vf:${fieldId}'));
    ScaffoldMessenger.of(tester.element(send)).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(send);
    await tester.pump();
    expect(find.text('Email is required'), findsOneWidget);
    expect(find.text('Sent'), findsNothing);
    await tester.enterText(field, 'ada@example.io');
    await tester.tap(send);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 750));
    expect(find.text('Email is required'), findsNothing);
    expect(find.descendant(of: find.byType(SnackBar), matching: find.text('Sent')), findsOneWidget);
    expect(tester.widget<TextField>(find.descendant(of: field, matching: find.byType(TextField))).controller!.text, '', reason: 'Reset form field restores the initial text');
  });
}
`);
  run(['pub', 'get']);
  assert.match(run(['analyze']), /No issues found/);
  const served = apiRequests.length;
  assert.match(await runAsync(['test']), /All tests passed/);
  const sent = apiRequests.slice(served);
  assert.deepEqual(sent.map((request) => request.url).sort(), ['/api/people', '/api/users/ada'], 'the widget tests sent one real request for each API test');
  pass('flutter analyze reports no issues; widget tests tap the UI-built buttons to navigate, update bound state, open the dialog, take the otherwise branch, validate the form, confirm and call the API');
}, async () => {
  apiServer.close();
  // KEEP=1 leaves the generated project for inspection.
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
});
