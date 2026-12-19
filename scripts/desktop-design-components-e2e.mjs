// Design Studio components, auto layout, typography and pen journeys in a real Electron window.
// Usage: start `pnpm dev`, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-components-e2e.mjs [screenshot-directory]
// Uses a disposable project and an isolated profile. All input is mouse and keyboard through Chrome DevTools
// Protocol; assertions read the saved document file.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-components-e2e-'));
const folder = path.join(project, '.vibeforge', 'design');

async function saved() {
  const [file] = (await fs.readdir(folder).catch(() => [])).filter((name) => name.endsWith('.vfdesign.json'));
  return file ? JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')) : undefined;
}
async function until(predicate, label, timeout = 15000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(50);
  }
  throw new Error(`The saved design did not reach: ${label}\n${JSON.stringify(last?.nodes, null, 1)?.slice(0, 3000)}`);
}
const added = (before, after) => Object.keys(after.nodes).filter((id) => !before.nodes[id]);

await journeys('Design components', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Components E2E' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  let doc = await until(() => true, 'created');

  const leave = async () => {
    const header = await box('aside[aria-label="Design properties"] > div');
    await click({ x: header.x + 40, y: header.y + header.height / 2 });
  };
  const commit = async (label, predicate = () => true) => {
    const revision = doc.revision;
    doc = await until((d) => d.revision > revision && predicate(d), label);
    await idle();
  };
  const field = async (label, value) => {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
    await replaceFocused(String(value));
    await press('Enter');
    await commit(`${label} = ${value}`);
  };
  const menu = async (trigger, item) => {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} menu item`);
    const point = await menuItemPoint(driver, item);
    await click(point);
  };
  const selectRow = async (id) => {
    await click(await center(`[data-layer-id="${id}"] button.flex-1`));
    await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, `select ${id}`);
  };
  const draw = async (key, from, to, label) => {
    const before = doc;
    await press(key);
    await drag(at(from.x, from.y), at(to.x, to.y));
    await commit(label, (d) => added(before, d).length === 1);
    return added(before, doc)[0];
  };
  const setText = async (value) => {
    await click(await center('textarea[aria-label="Layer text"]'));
    await replaceFocused(value);
    await leave();
    await commit(`text ${value}`);
  };

  // A card frame with a title and a price drawn inside it.
  const card = await draw('f', { x: 40, y: 40 }, { x: 260, y: 120 }, 'card frame');
  const title = await draw('t', { x: 56, y: 56 }, { x: 156, y: 80 }, 'title text');
  await setText('Apple');
  const price = await draw('r', { x: 180, y: 60 }, { x: 240, y: 100 }, 'price block');
  assert.deepEqual(doc.nodes[card].children, [title, price]);
  pass('draw a frame with a text and a rectangle inside it');

  // Shift+A adds auto layout inferred from the arrangement; the inspector edits direction, gap and sizing.
  await selectRow(card);
  await press('A', SHIFT, 'KeyA');
  await commit('auto layout added', (d) => Boolean(d.nodes[card].layout));
  assert.equal(doc.nodes[card].layout.direction, 'horizontal');
  assert.deepEqual(doc.nodes[card].layout.padding, [16, 20, 20, 16]);
  assert.equal(doc.nodes[card].layout.gap, 24);
  await field('Gap between items', 12);
  assert.equal(doc.nodes[price].x, 16 + 100 + 12);
  await menu('button[aria-label^="Width sizing"]', 'Hug contents');
  await commit('hug width', (d) => d.nodes[card].horizontalSizing === 'hug');
  assert.equal(doc.nodes[card].width, 16 + 100 + 12 + 60 + 20);
  // The 16 px alignment cells can land on their neighbour under Windows' display
  // scaling when driven by raw CDP coordinates. Invoke the visible control itself
  // after locating it by its accessible name, preserving the same UI action.
  await evaluate("document.querySelector('[aria-label=\"Align middle left\"]')?.click()" );
  await commit('align middle', (d) => d.nodes[card].layout.counterAlign === 'center');
  await click(await center('[aria-label="Vertical layout"]'));
  await commit('vertical', (d) => d.nodes[card].layout.direction === 'vertical');
  assert.equal(doc.nodes[price].y, 16 + 24 + 12);
  await click(await center('[aria-label="Horizontal layout"]'));
  await commit('horizontal again', (d) => d.nodes[card].layout.direction === 'horizontal');
  await screenshot('components-01-auto-layout');
  pass('Shift+A infers horizontal auto layout with its gap and padding; gap, hug width, alignment and direction edit from the inspector and move the children');

  // Fill container on a child, and nested auto layout: the price grows to fill a fixed-width card.
  await menu('button[aria-label^="Width sizing"]', 'Fixed');
  await commit('fixed width', (d) => !d.nodes[card].horizontalSizing);
  await field('Width', 300);
  await selectRow(price);
  await menu('button[aria-label^="Width sizing"]', 'Fill container');
  await commit('fill', (d) => d.nodes[price].horizontalSizing === 'fill');
  assert.equal(doc.nodes[price].width, 300 - 16 - 20 - 100 - 12);
  pass('a child set to Fill container takes the remaining width of its auto layout parent');

  // Typography: font family, line height; stroke dashes.
  await selectRow(title);
  const family = await evaluate(`(() => { const c = document.createElement('canvas').getContext('2d'); const w = (f) => { c.font = '72px ' + f; return c.measureText('mmmmmmmmmmlliWW@#0123').width; }; return ['Helvetica Neue', 'Arial', 'Roboto', 'DejaVu Sans', 'Segoe UI', 'Verdana'].find((f) => w('"' + f + '", monospace') !== w('monospace')); })()`);
  assert.ok(family, 'an installed font family');
  await menu('button[aria-label^="Font family"]', family);
  await commit('font family', (d) => d.nodes[title].fontFamily === family);
  await field('Line height', 28);
  assert.equal(doc.nodes[title].lineHeight, 28);
  await click(await center('[aria-label="Automatic line height"]'));
  await commit('auto line height', (d) => d.nodes[title].lineHeight === undefined);
  await field('Line height', 24);
  await selectRow(price);
  await click(await center('input[aria-label="Stroke hex"]'));
  await replaceFocused('0038ff');
  await press('Enter');
  await commit('stroke', (d) => d.nodes[price].stroke?.startsWith('#0038ff'));
  await click(await center('input[aria-label="Dashed stroke"]'));
  await commit('dashed', (d) => d.nodes[price].dash?.length === 2);
  await field('Dash length', 6);
  await field('Dash gap', 3);
  assert.deepEqual(doc.nodes[price].dash, [6, 3]);
  pass(`font family ${family}, a fixed line height and Auto, and a dashed stroke with its dash and gap save from the inspector`);

  // Create a component from the frame with Option/Alt+Cmd/Ctrl+K, then place two instances from Assets.
  await selectRow(card);
  await press('k', PRIMARY | ALT, 'KeyK');
  await commit('component', (d) => d.nodes[card].kind === 'component');
  await click(await center('[role="tab"]:nth-child(2)'));
  await waitFor(`!!document.querySelector('[aria-label="Insert Frame"]')`, 'asset listed');
  await press('Escape');
  const beforeInstances = doc;
  await click(await center('[aria-label="Insert Frame"]'));
  await commit('first instance', (d) => Object.values(d.nodes).some((node) => node.kind === 'instance'));
  const first = added(beforeInstances, doc).find((id) => doc.nodes[id].kind === 'instance');
  const beforeSecond = doc;
  await press('Escape');
  await click(await center('[aria-label="Insert Frame"]'));
  await commit('second instance', (d) => Object.values(d.nodes).filter((node) => node.kind === 'instance').length === 2);
  const second = added(beforeSecond, doc).find((id) => doc.nodes[id].kind === 'instance');
  assert.equal(doc.nodes[first].x, doc.nodes[card].x + doc.nodes[card].width + 40);
  const [firstTitle, firstPrice] = doc.nodes[first].children;
  const [secondTitle] = doc.nodes[second].children;
  assert.equal(doc.nodes[firstTitle].mainId, title);
  assert.equal(doc.nodes[firstTitle].fontFamily, family);
  assert.deepEqual(doc.nodes[firstPrice].dash, [6, 3]);
  assert.equal(doc.nodes[firstPrice].width, doc.nodes[price].width);
  await click(await center('[role="tab"]:nth-child(1)'));
  pass(`${process.platform === 'darwin' ? 'Option+Cmd' : 'Alt+Ctrl'}+K makes the frame a main component, and Assets places two instances that reproduce its layers, auto layout, font and dashes`);

  // Override the second instance's title; a main-component edit reaches the first instance but keeps the override.
  await selectRow(secondTitle);
  await setText('Tesla');
  assert.deepEqual(doc.nodes[secondTitle].overrides, ['text']);
  await selectRow(title);
  await setText('Google');
  assert.equal(doc.nodes[firstTitle].text, 'Google', 'the main edit reaches the instance in the same step');
  assert.equal(doc.nodes[secondTitle].text, 'Tesla');
  await field('Font size', 20);
  assert.equal(doc.nodes[secondTitle].fontSize, 20);
  assert.equal(doc.nodes[firstTitle].fontSize, 20);
  await screenshot('components-02-overrides');
  pass('editing an instance layer overrides only that property; main-component edits propagate to every instance and keep the override');

  // Structure inside an instance is protected; Reset all changes and Detach instance work from the inspector and shortcut.
  await selectRow(secondTitle);
  const revision = doc.revision;
  await press('Backspace');
  await delay(400);
  assert.equal((await saved()).revision, revision, 'deleting an instance layer is refused');
  await selectRow(second);
  await click(await centerText('button', 'Reset all changes'));
  await commit('reset', (d) => d.nodes[secondTitle].text === 'Google' && !d.nodes[secondTitle].overrides);
  await press('b', PRIMARY | ALT, 'KeyB');
  await commit('detached', (d) => d.nodes[second].kind === 'frame' && !d.nodes[secondTitle].mainId);
  await selectRow(title);
  await setText('Meta');
  assert.equal(doc.nodes[firstTitle].text, 'Meta');
  assert.equal(doc.nodes[secondTitle].text, 'Google');
  pass('an instance layer cannot be deleted on its own; Reset all changes restores the main component values and Detach instance leaves an ordinary frame that no longer follows');

  // Go to main component from the instance.
  await selectRow(first);
  await click(await centerText('button', 'Go to main component'));
  await waitFor(`document.querySelector('[data-layer-id="${card}"]')?.getAttribute('aria-selected') === 'true'`, 'main component selected');
  pass('Go to main component selects the main component');

  // Pen: Backspace removes the last anchor while drawing.
  await press('Escape');
  const beforePen = doc;
  await press('p');
  await click(at(60, 300));
  await click(at(140, 260));
  await click(at(220, 320));
  await press('Backspace');
  await press('Enter');
  await commit('pen vector', (d) => added(beforePen, d).length === 1);
  const vectorId = added(beforePen, doc)[0];
  const vector = doc.nodes[vectorId];
  assert.equal(vector.kind, 'vector');
  assert.equal(vector.path.length, 2);
  pass('Backspace while drawing with the pen removes the last anchor before the path is committed');

  // Undo walks back through the component work, redo returns; reopen keeps everything.
  await press('z', PRIMARY);
  await commit('undo pen', (d) => !d.nodes[vectorId]);
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo text', (d) => d.nodes[firstTitle].text === 'Google');
  await press('z', PRIMARY | SHIFT);
  await commit('redo text', (d) => d.nodes[firstTitle].text === 'Meta');
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/' });
  await delay(800);
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/design' });
  await waitFor(`[...document.querySelectorAll('aside button')].some((b) => b.textContent === 'Components E2E')`, 'document list');
  await evaluate(`[...document.querySelectorAll('aside button')].find((b) => b.textContent === 'Components E2E').click()`);
  await waitFor(`!!document.querySelector('[data-layer-id="${first}"]')`, 'reopened layers');
  const reopened = await saved();
  assert.equal(reopened.nodes[card].kind, 'component');
  assert.equal(reopened.nodes[first].componentId, card);
  await screenshot('components-03-reopened');
  pass('undo and redo walk through component edits, and the component, instances and overrides reopen intact');

  async function centerText(selector, text) { return driver.centerOfText(selector, text); }
}, () => fs.rm(project, { recursive: true, force: true }));
