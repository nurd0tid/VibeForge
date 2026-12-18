// Design Studio layout, text sizing, zoom and JPEG journeys in a real Electron window: auto layout gap, space
// between, cross-axis and text-baseline alignment, per-edge padding, fill and fixed children, absolute children,
// wrapping a selection in auto layout (and nesting it), text resize modes that persist and drive hugging parents,
// zoom around the pointer with clamping, JPEG export composited on white, local comment threads and local version
// history (save, restore with undo, branch), Alt measurement, the eyedropper, Quick actions, Dev Mode handoff status
// and annotations, and properties that follow the selection and the Design/Prototype mode.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-layout-e2e.mjs [screenshot-directory]
// Assertions read the saved document (positions are relative to the parent), canvas pixels and the exported file.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const CTRL = 2;
const META = 4;
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-layout-e2e-'));
const downloads = path.join(project, 'downloads');
await fs.mkdir(downloads);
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
  throw new Error(`The saved design did not reach: ${label}\n${JSON.stringify(last?.nodes, null, 1)?.slice(0, 4000)}`);
}
const added = (before, after) => Object.keys(after.nodes).filter((id) => !before.nodes[id]);

await journeys('Design layout', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Layout E2E' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  let doc = await until(() => true, 'created');

  const commit = async (label, predicate = () => true) => {
    const revision = doc.revision;
    doc = await until((d) => d.revision > revision && predicate(d), label);
    await idle();
  };
  const field = async (label, value, predicate) => {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
    await replaceFocused(String(value));
    await press('Enter');
    await commit(`${label} = ${value}`, predicate);
  };
  /** Choose an option of a native select by its value or its visible text. */
  const choose = async (label, option, predicate) => {
    await center(`select[aria-label=${JSON.stringify(label)}]`);
    const ok = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(`select[aria-label=${JSON.stringify(label)}]`)});
      const match = [...el.options].find((entry) => entry.value === ${JSON.stringify(option)} || entry.textContent.trim() === ${JSON.stringify(option)});
      if (!match) return false;
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, match.value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert.ok(ok, `option ${option} of ${label}`);
    if (predicate) await commit(`${label} = ${option}`, predicate);
  };
  const button = async (label) => click(await center(`button[aria-label=${JSON.stringify(label)}]`));
  const buttonText = async (scope, text) => click(await driver.centerOfText(`${scope} button`, text));
  const tab = async (text) => click(await driver.centerOfText('[role="tab"]', text));
  const selectRow = async (id, modifiers = 0) => {
    await click(await center(`[data-layer-id="${id}"] button.flex-1`), { modifiers });
    await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, `select ${id}`);
  };
  const draw = async (key, from, to, label) => {
    const before = doc;
    await press(key);
    await drag(at(from.x, from.y), at(to.x, to.y));
    await commit(label, (d) => added(before, d).length === 1);
    return added(before, doc)[0];
  };
  const pixel = async (x, y) => {
    await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    return evaluate(`(() => {
      const c = document.querySelector('canvas[aria-label="Design canvas"]');
      const ratio = c.width / c.getBoundingClientRect().width;
      return [...c.getContext('2d').getImageData(Math.round((44 + ${x}) * ratio), Math.round((44 + ${y}) * ratio), 1, 1).data];
    })()`);
  };
  const near = (actual, expected, tolerance = 12) => expected.every((value, index) => Math.abs(actual[index] - value) <= tolerance);
  const fillColor = [0x85, 0x9a, 0xff];
  const close = (actual, expected, label, tolerance = 0.05) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
  const menu = async (trigger, item) => {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} item`);
    await click(await menuItemPoint(driver, item));
  };
  const leave = async () => {
    const header = await box('aside[aria-label="Design properties"] > div');
    await click({ x: header.x + 40, y: header.y + header.height / 2 });
  };
  const setText = async (id, value) => {
    await selectRow(id);
    await click(await center('textarea[aria-label="Layer text"]'));
    await replaceFocused(value);
    await leave();
    await commit(`text ${JSON.stringify(value)}`, (d) => d.nodes[id].text === value);
  };
  const check = async (label) => {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
  };
  const wrap = async (ids) => {
    await selectRow(ids[0]);
    for (const id of ids.slice(1)) await selectRow(id, SHIFT);
    const before = doc;
    await press('A', SHIFT, 'KeyA');
    await commit('wrap in auto layout', (d) => added(before, d).length === 1);
    return added(before, doc)[0];
  };
  const size = async (id, width, height) => {
    if (Math.abs(doc.nodes[id].width - width) > 0.01) await field('Width', width);
    if (Math.abs(doc.nodes[id].height - height) > 0.01) await field('Height', height);
  };
  const unselect = async () => {
    await click(at(700, 560));
    await press('Escape');
  };

  // Auto layout: wrap two rectangles, then gap, padding, alignment, space between, fill, fixed and absolute children.
  const a = await draw('r', { x: 40, y: 40 }, { x: 80, y: 80 }, 'rectangle A');
  await size(a, 40, 40);
  const b = await draw('r', { x: 120, y: 40 }, { x: 180, y: 60 }, 'rectangle B');
  await size(b, 60, 20);
  const row = await wrap([a, b]);
  assert.deepEqual(doc.nodes[row].children, [a, b]);
  assert.equal(doc.nodes[row].layout.direction, 'horizontal');
  assert.deepEqual([doc.nodes[row].horizontalSizing, doc.nodes[row].verticalSizing], ['hug', 'hug']);
  pass('Shift+A on two side-by-side rectangles wraps them in a new hugging horizontal auto layout frame (FD-LAYOUT-0018)');

  await selectRow(row);
  await field('Gap between items', 20, (d) => d.nodes[row].layout.gap === 20);
  close(doc.nodes[b].x - (doc.nodes[a].x + doc.nodes[a].width), 20, 'gap');
  await field('Padding top', 7, (d) => d.nodes[row].layout.padding[0] === 7);
  await field('Padding left', 11, (d) => d.nodes[row].layout.padding[3] === 11);
  await field('Padding right', 13, (d) => d.nodes[row].layout.padding[1] === 13);
  await field('Padding bottom', 5, (d) => d.nodes[row].layout.padding[2] === 5);
  close(doc.nodes[a].x, 11, 'left padding');
  close(doc.nodes[a].y, 7, 'top padding');
  close(doc.nodes[row].width, 11 + 40 + 20 + 60 + 13, 'hug width with padding');
  close(doc.nodes[row].height, 7 + 40 + 5, 'hug height with padding');
  pass('gap 20 and per-edge padding 7/13/5/11 place the children and size the hugging frame exactly (FD-LAYOUT-0005, FD-LAYOUT-0009)');

  await click(await center('[aria-label="Align bottom left"]'));
  await commit('align bottom', (d) => d.nodes[row].layout.counterAlign === 'end');
  close(doc.nodes[b].y, 7 + 40 - 20, 'bottom aligned');
  await click(await center('[aria-label="Align middle left"]'));
  await commit('align middle', (d) => d.nodes[row].layout.counterAlign === 'center');
  close(doc.nodes[b].y, 7 + 10, 'centered');
  pass('cross-axis alignment bottom and middle move the shorter child to 27 and 17 (FD-LAYOUT-0007)');

  await menu('button[aria-label^="Width sizing"]', 'Fixed');
  // Fixed is the default, so the saved document leaves it out.
  await commit('fixed width', (d) => (d.nodes[row].horizontalSizing ?? 'fixed') === 'fixed');
  await field('Width', 300, (d) => d.nodes[row].width === 300);
  await check('Space between');
  await commit('space between', (d) => d.nodes[row].layout.primaryAlign === 'spaceBetween');
  close(doc.nodes[a].x, 11, 'first child at the start');
  close(doc.nodes[b].x + 60, 300 - 13, 'last child at the end');
  await check('Space between');
  await commit('packed', (d) => d.nodes[row].layout.primaryAlign === 'start');
  pass('space between pushes the children to both inner edges of a 300 px frame, and unchecking packs them again (FD-LAYOUT-0006)');

  await selectRow(a);
  await menu('button[aria-label^="Width sizing"]', 'Fill container');
  await commit('fill', (d) => d.nodes[a].horizontalSizing === 'fill');
  close(doc.nodes[a].width, 300 - 11 - 13 - 20 - 60, 'fill width');
  await selectRow(row);
  await field('Width', 340, (d) => d.nodes[row].width === 340);
  close(doc.nodes[a].width, 340 - 11 - 13 - 20 - 60, 'fill grows with the parent');
  close(doc.nodes[b].width, 60, 'fixed child keeps its width');
  close(doc.nodes[b].x + 60, 340 - 13, 'fixed child follows the fill');
  pass('a fill child takes the free width and grows 40 px with its parent; the fixed sibling keeps 60 px (FD-LAYOUT-0012, FD-LAYOUT-0013)');

  await selectRow(b);
  const bx = doc.nodes[b].x;
  await check('Absolute position');
  await commit('absolute', (d) => d.nodes[b].layoutAbsolute === true);
  close(doc.nodes[a].width, 340 - 11 - 13, 'the flow no longer reserves the absolute child');
  close(doc.nodes[b].x, bx, 'the absolute child stays where it was');
  pass('an absolute child leaves the flow: the fill sibling takes the whole inner width and the child keeps its place (FD-LAYOUT-0014)');
  await screenshot('layout-01-auto-layout');

  // Text resize modes: auto width follows the text, auto height keeps the width; both persist.
  await unselect();
  const t = await draw('t', { x: 40, y: 200 }, { x: 200, y: 230 }, 'text');
  await setText(t, 'Hi');
  await menu('button[aria-label^="Text resize"]', 'Auto width');
  await commit('auto width', (d) => d.nodes[t].textResize === 'autoWidth');
  const narrow = doc.nodes[t].width;
  assert.ok(narrow < 40, `"Hi" fits in ${narrow} px`);
  close(doc.nodes[t].height, 16 * 1.2, 'one line');
  await setText(t, 'Hello, a much wider line');
  assert.ok(doc.nodes[t].width > narrow + 80, `the box widened to ${doc.nodes[t].width}`);
  await setText(t, 'Two\nlines');
  close(doc.nodes[t].height, 2 * 16 * 1.2, 'two lines');
  await field('Width', 150, (d) => d.nodes[t].width === 150);
  assert.equal(doc.nodes[t].textResize, 'autoHeight', 'typing a width switches auto width to auto height');
  await setText(t, 'One\nTwo\nThree');
  close(doc.nodes[t].width, 150, 'auto height keeps the width');
  close(doc.nodes[t].height, 3 * 16 * 1.2, 'auto height fits three lines');
  await menu('button[aria-label^="Text resize"]', 'Fixed size');
  await commit('fixed', (d) => d.nodes[t].textResize === undefined);
  await setText(t, 'One');
  close(doc.nodes[t].height, 3 * 16 * 1.2, 'a fixed box keeps its size');
  await menu('button[aria-label^="Text resize"]', 'Auto height');
  await commit('auto height again', (d) => d.nodes[t].textResize === 'autoHeight' && Math.abs(d.nodes[t].height - 19.2) < 0.05);
  pass('text resize: auto width follows the text, a typed width switches to auto height, auto height fits lines, fixed keeps the box (FD-TEXT-0010)');

  // Hugging and nested auto layout follow text edits.
  await menu('button[aria-label^="Text resize"]', 'Auto width');
  await commit('auto width for hugging', (d) => d.nodes[t].textResize === 'autoWidth');
  await unselect();
  const dot = await draw('r', { x: 300, y: 200 }, { x: 320, y: 220 }, 'dot');
  const inner = await wrap([t]);
  const outer = await wrap([inner, dot]);
  assert.equal(doc.nodes[outer].children.includes(inner), true);
  const [innerWidth, outerWidth] = [doc.nodes[inner].width, doc.nodes[outer].width];
  await setText(t, 'One, now a far longer line of text');
  const grown = doc.nodes[t].width - 0;
  assert.ok(doc.nodes[inner].width > innerWidth + 100, 'the hugging frame grew with the text');
  close(doc.nodes[inner].width - innerWidth, doc.nodes[outer].width - outerWidth, 'the outer frame grew by the same amount', 0.1);
  assert.ok(grown > 100);
  pass('a hugging auto layout frame and its hugging parent widen by the same amount when the text inside gets longer (FD-LAYOUT-0011, FD-LAYOUT-0017)');

  // Text baselines: a 32 px and a 12 px text in a row line up on their first baselines.
  await unselect();
  const big = await draw('t', { x: 40, y: 400 }, { x: 120, y: 440 }, 'big text');
  await setText(big, 'Big');
  await field('Font size', 32, (d) => d.nodes[big].fontSize === 32);
  await unselect();
  const small = await draw('t', { x: 200, y: 400 }, { x: 260, y: 420 }, 'small text');
  await setText(small, 'small');
  await field('Font size', 12, (d) => d.nodes[small].fontSize === 12);
  const line = await wrap([big, small]);
  assert.equal(doc.nodes[line].layout.direction, 'horizontal');
  await selectRow(line);
  await check('Align text baselines');
  await commit('baselines', (d) => d.nodes[line].layout.counterAlign === 'baseline');
  // First baseline: half the line height plus 0.35 em, the painter's middle-baseline text.
  close(doc.nodes[small].y - doc.nodes[big].y, (32 * 1.2 / 2 + 32 * 0.35) - (12 * 1.2 / 2 + 12 * 0.35), 'baselines line up');
  close(doc.nodes[big].height, 40, 'children keep their sizes');
  pass('Align text baselines lines up a 32 px and a 12 px text on their first baselines without resizing them (FD-LAYOUT-0008)');
  await screenshot('layout-02-text');

  // Reopen: resize modes and baseline alignment persist.
  await evaluate('location.reload()');
  await driver.open('/design', `[...document.querySelectorAll('button')].some((button) => button.textContent.includes('Layout E2E'))`, 'design list');
  await click(await driver.centerOfText('button', 'Layout E2E'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas after reopen');
  await delay(500);
  await selectRow(t);
  await waitFor(`!!document.querySelector('button[aria-label="Text resize: Auto width"]')`, 'auto width after reopen');
  await setText(t, 'Short');
  assert.ok(doc.nodes[t].width < grown, 'auto width still follows the text after reopen');
  await selectRow(line);
  assert.equal(await evaluate(`document.querySelector('input[aria-label="Align text baselines"]').checked`), true);
  pass('after a reload and reopen, the text keeps auto width (and still shrinks with its text) and the row keeps baseline alignment (FD-TEXT-0010)');

  // Zoom around the pointer: the layer corner under the pointer stays under it; zoom clamps at 25600 %.
  await unselect();
  const target = await draw('r', { x: 400, y: 300 }, { x: 460, y: 360 }, 'zoom target');
  await unselect();
  const corner = at(400, 300);
  const zoomLabel = () => evaluate(`document.querySelector('[aria-label^="Zoom "][aria-label$="zoom options"]').getAttribute('aria-label')`);
  assert.match(await zoomLabel(), /^Zoom 100%/);
  for (let step = 0; step < 4; step++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: corner.x, y: corner.y, deltaX: 0, deltaY: -60, modifiers: 2 });
    await delay(60);
  }
  await waitFor(`!document.querySelector('[aria-label^="Zoom 100%"]')`, 'zoomed in');
  const zoomed = Number((await zoomLabel()).match(/Zoom (\d+)%/)[1]);
  assert.ok(zoomed > 200, `zoomed to ${zoomed}%`);
  assert.ok(near(await pixel(404, 304), fillColor), 'just inside the corner is still the rectangle');
  assert.ok(!near(await pixel(396, 304), fillColor), 'just left of the corner is still outside');
  assert.ok(!near(await pixel(404, 296), fillColor), 'just above the corner is still outside');
  for (let step = 0; step < 40; step++) await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: corner.x, y: corner.y, deltaX: 0, deltaY: -800, modifiers: 2 });
  await waitFor(`!!document.querySelector('[aria-label^="Zoom 25600%"]')`, 'zoom clamps at 25600%');
  assert.ok(near(await pixel(402, 302), fillColor), 'the corner is still anchored at the maximum zoom');
  await press('0', SHIFT, 'Digit0');
  await waitFor(`!!document.querySelector('[aria-label^="Zoom 100%"]')`, 'back to 100%');
  pass(`Ctrl/Cmd+wheel zooms around the pointer (the rectangle's corner stays under it at ${zoomed}% and at the 25600% limit) (FD-SHELL-0008)`);

  // JPEG export: 2x pixels, transparent corners composited on white, the document unchanged.
  await selectRow(target);
  await field('Corner radius', 20);
  const revision = doc.revision;
  await click(await center('button[aria-label^="Export format"]'));
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === 'JPG')`, 'JPG item');
  await click(await menuItemPoint(driver, 'JPG'));
  const name = doc.nodes[target].name;
  await evaluate(`[...document.querySelectorAll('[aria-label="Export"] button')].find((b) => b.textContent.includes(${JSON.stringify(`Export ${name}`)}))?.scrollIntoView({ block: 'center' })`);
  await click(await driver.centerOfText('[aria-label="Export"] button', `Export ${name}`));
  const file = path.join(downloads, `${name}@2x.jpg`);
  let jpeg;
  for (const started = Date.now(); Date.now() - started < 30000 && !jpeg?.length; await delay(100)) jpeg = await fs.readFile(file).catch(() => undefined);
  assert.ok(jpeg?.length, 'the JPEG was downloaded');
  await delay(300);
  jpeg = await fs.readFile(file);
  assert.deepEqual([jpeg[0], jpeg[1]], [0xff, 0xd8], 'a JPEG file');
  const decoded = await evaluate(`new Promise((resolve) => { const image = new Image(); image.onload = () => { const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const g = c.getContext('2d'); g.drawImage(image, 0, 0); resolve({ width: image.width, height: image.height, corner: [...g.getImageData(1, 1, 1, 1).data], middle: [...g.getImageData(60, 60, 1, 1).data] }); }; image.src = 'data:image/jpeg;base64,${jpeg.toString('base64')}'; })`);
  assert.deepEqual([decoded.width, decoded.height], [120, 120], '2x of 60 x 60');
  assert.ok(near(decoded.corner, [255, 255, 255, 255], 6), `the rounded-off corner is white: ${decoded.corner}`);
  assert.ok(near(decoded.middle, [...fillColor, 255], 10), `the middle is the fill: ${decoded.middle}`);
  await delay(500);
  assert.equal((await saved()).revision, revision, 'exporting does not change the document');
  pass('export as JPG at 2x: a 120 x 120 JPEG with transparent corners on white and the fill inside; the document is unchanged (FD-HAND-0007)');

  // Alt-hover measurement: the red-line distance to the hovered layer is drawn and announced.
  await unselect();
  const m1 = await draw('r', { x: 500, y: 80 }, { x: 540, y: 120 }, 'measure 1');
  await size(m1, 40, 40);
  await unselect();
  const m2 = await draw('r', { x: 600, y: 80 }, { x: 640, y: 120 }, 'measure 2');
  await size(m2, 40, 40);
  await field('Fill hex', '00FF00', (d) => d.nodes[m2].fill?.startsWith('#00ff00'));
  const gapBetween = doc.nodes[m2].x - (doc.nodes[m1].x + 40);
  await selectRow(m1);
  await driver.mouse('mouseMoved', at(620, 100), { modifiers: ALT, button: 'none' });
  await driver.mouse('mouseMoved', at(621, 101), { modifiers: ALT, button: 'none' });
  await waitFor(`document.querySelector('[data-measurements]')?.textContent.includes('horizontal ${gapBetween}')`, 'measurement');
  const announced = await evaluate(`document.querySelector('[data-measurements]').textContent`);
  await screenshot('layout-05-measure');
  await driver.mouse('mouseMoved', at(622, 101), { button: 'none' });
  await waitFor(`document.querySelector('[data-measurements]')?.textContent === ''`, 'measurement cleared');
  pass(`holding Alt over another layer measures the gap to it: "${announced}" (FD-GEO-0009)`);

  // Eyedropper: I, then a click on the canvas applies the rendered color to the selection; Esc cancels.
  await selectRow(m1);
  await press('i', 0, 'KeyI');
  await waitFor(`[...document.querySelectorAll('[role=status]')].some((el) => el.textContent.includes('Click a color'))`, 'eyedropper on');
  await press('Escape');
  await waitFor(`![...document.querySelectorAll('[role=status]')].some((el) => el.textContent.includes('Click a color'))`, 'eyedropper cancelled');
  assert.equal(doc.nodes[m1].fill, '#859aff');
  await press('i', 0, 'KeyI');
  await waitFor(`[...document.querySelectorAll('[role=status]')].some((el) => el.textContent.includes('Click a color'))`, 'eyedropper on again');
  await click(at(620, 100));
  await commit('sampled', (d) => d.nodes[m1].fill === '#00ff00');
  pass('I picks a color: Esc cancels, and a click on the green rectangle makes the selected rectangle green (FD-PAINT-0017)');

  // Quick actions: Cmd/Ctrl+/ searches the commands valid for the selection and runs one.
  await selectRow(m1);
  await press('/', PRIMARY, 'Slash');
  await waitFor(`!!document.querySelector('input[aria-label="Search commands"]')`, 'quick actions');
  await send('Input.insertText', { text: 'flip hor' });
  await waitFor(`document.querySelector('[role=option][aria-selected=true]')?.textContent.startsWith('Flip horizontal')`, 'Flip horizontal highlighted');
  await press('Enter');
  await commit('flipped', (d) => d.nodes[m1].flipX === true);
  assert.equal(await evaluate(`!!document.querySelector('input[aria-label="Search commands"]')`), false, 'the dialog closed');
  await unselect();
  await press('/', PRIMARY, 'Slash');
  await waitFor(`!!document.querySelector('input[aria-label="Search commands"]')`, 'quick actions without selection');
  await send('Input.insertText', { text: 'delete' });
  await waitFor(`!document.querySelector('[role=option]') && document.querySelector('#quick-actions-list').textContent.includes('No action matches')`, 'no Delete without a selection');
  await press('Escape');
  await waitFor(`!document.querySelector('input[aria-label="Search commands"]')`, 'closed');
  pass('Quick actions (Cmd/Ctrl+/) finds "Flip horizontal" for the selection and runs it with Enter; with nothing selected, Delete is not offered (FD-SHELL-0010)');

  // Properties follow the selection and the mode: text shows typography, a frame auto layout; Prototype shows interactions.
  await selectRow(t);
  assert.equal(await evaluate(`!!document.querySelector('textarea[aria-label="Layer text"]') && !document.querySelector('[aria-label="Add auto layout"], [aria-label="Remove auto layout"]')`), true, 'text: typography, no auto layout');
  await selectRow(row);
  assert.equal(await evaluate(`!document.querySelector('textarea[aria-label="Layer text"]') && !!document.querySelector('[aria-label="Remove auto layout"]')`), true, 'frame: auto layout, no typography');
  await tab('Prototype');
  await waitFor(`!!document.querySelector('button[aria-label="Add interaction"]') && !document.querySelector('[aria-label="Remove auto layout"]')`, 'prototype mode');
  await tab('Design');
  await waitFor(`!!document.querySelector('[aria-label="Remove auto layout"]')`, 'design mode');
  pass('the inspector shows only applicable sections (typography for text, auto layout for frames) and switches between Design and Prototype modes (FD-SHELL-0005, FD-SHELL-0006)');

  // Dev Mode handoff: mark the frame ready for development and add an annotation.
  await tab('Dev');
  await choose('Development status', 'ready', (d) => d.nodes[row].devStatus === 'ready');
  await click(await center('input[aria-label="New annotation"]'));
  await send('Input.insertText', { text: 'Use the 8 px spacing scale' });
  await buttonText('[aria-label="Handoff"]', 'Add');
  await commit('annotation', (d) => d.nodes[row].annotations?.[0] === 'Use the 8 px spacing scale');
  await waitFor(`document.querySelector('[aria-label="Handoff"]').textContent.includes('Ready for development')`, 'status shown');
  await screenshot('layout-06-handoff');
  await button('Remove annotation 1');
  await commit('annotation removed', (d) => !d.nodes[row].annotations?.length);
  await choose('Development status', 'completed', (d) => d.nodes[row].devStatus === 'completed');
  await tab('Design');
  pass('Dev Mode marks the frame ready for development, then completed, and adds and removes a developer annotation (FD-HAND-0009, FD-HAND-0010)');

  // Comments: a thread anchored to the selected layer, a reply, resolve and reopen; stored beside the design.
  const designFile = async () => path.join(folder, (await fs.readdir(folder)).find((name) => name.endsWith('.vfdesign.json')));
  await selectRow(target);
  await tab('Comments');
  await waitFor(`!!document.querySelector('textarea[aria-label="New comment"]')`, 'comments panel');
  await click(await center('textarea[aria-label="New comment"]'));
  await send('Input.insertText', { text: 'Tighten the corner radius' });
  await buttonText('[aria-label="Comments"]', 'Comment');
  await waitFor(`!!document.querySelector('[aria-label="Comment thread: Tighten the corner radius"]')`, 'thread');
  await click(await center('[aria-label="Comment thread: Tighten the corner radius"] input[aria-label="Reply"]'));
  await send('Input.insertText', { text: 'Agreed, 12 px' });
  await buttonText('[aria-label="Comment thread: Tighten the corner radius"]', 'Reply');
  await waitFor(`document.querySelector('[aria-label="Comment thread: Tighten the corner radius"]').textContent.includes('Agreed, 12 px')`, 'reply');
  let sidecar = JSON.parse(await fs.readFile(`${await designFile()}.comments.json`, 'utf8'));
  assert.deepEqual([sidecar.threads[0].nodeId, sidecar.threads[0].messages.length, sidecar.threads[0].resolved], [target, 2, false]);
  await button('Resolve thread');
  await waitFor(`!document.querySelector('[aria-label="Comment thread: Tighten the corner radius"]')`, 'resolved threads hide');
  await click(await center('input[aria-label="Show resolved"]'));
  await waitFor(`document.querySelector('[aria-label="Comment thread: Tighten the corner radius"]')?.hasAttribute('data-resolved')`, 'resolved thread shown');
  await button('Reopen thread');
  await waitFor(`!document.querySelector('[aria-label="Comment thread: Tighten the corner radius"]').hasAttribute('data-resolved')`, 'reopened');
  sidecar = JSON.parse(await fs.readFile(`${await designFile()}.comments.json`, 'utf8'));
  assert.equal(sidecar.threads[0].resolved, false);
  assert.doesNotMatch(await fs.readFile(await designFile(), 'utf8'), /Tighten/, 'comments are not in the design document');
  await click(await driver.centerOfText('[aria-label="Comment thread: Tighten the corner radius"] button', doc.nodes[target].name));
  await waitFor(`document.querySelector('[data-layer-id="${target}"]')?.getAttribute('aria-selected') === 'true'`, 'the anchor layer is selected');
  await screenshot('layout-03-comments');
  pass('a comment anchored to the selected layer gets a reply, is resolved (hidden), shown with Show resolved and reopened; its anchor selects the layer; threads live beside the design (FD-COLLAB-0001..0003)');

  // Version history: save a named version, change the fill, restore (undoable), then branch a new design from it.
  const fileMenu = async (item) => {
    await click(await center('button[aria-label="File menu"]'));
    await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((entry) => entry.textContent.includes(${JSON.stringify(item)}))`, 'File menu');
    await click(await driver.centerOfText('[role=menuitem]', item));
  };
  const originalFill = doc.nodes[target].fill;
  await fileMenu('Version history');
  await waitFor(`!!document.querySelector('input[aria-label="Version name"]')`, 'version history');
  await click(await center('input[aria-label="Version name"]'));
  await send('Input.insertText', { text: 'Before color' });
  await buttonText('[role=dialog]', 'Save version');
  await waitFor(`!!document.querySelector('[data-version="Before color"]')`, 'saved version listed');
  await press('Escape');
  await waitFor(`!document.querySelector('[role=dialog]')`, 'dialog closed');
  await selectRow(target);
  await field('Fill hex', 'FF0000', (d) => d.nodes[target].fill?.startsWith('#ff0000'));
  await fileMenu('Version history');
  await waitFor(`!!document.querySelector('[data-version="Before color"]')`, 'versions');
  await button('Restore Before color');
  await commit('restored', (d) => d.nodes[target].fill === originalFill);
  await waitFor(`!document.querySelector('[role=dialog]')`, 'dialog closed after restore');
  await click(at(700, 560));
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo restore', (d) => d.nodes[target].fill?.startsWith('#ff0000'));
  await fileMenu('Version history');
  await waitFor(`!!document.querySelector('[data-version^="Before restoring"]')`, 'automatic version of the replaced state');
  await button('Branch from Before color');
  await click(await center('input[aria-label="Branch name"]'));
  await send('Input.insertText', { text: 'Alt idea' });
  await buttonText('[role=dialog]', 'Create branch');
  await waitFor(`document.querySelector('header h1')?.textContent === 'Alt idea'`, 'branch opened', 20000);
  const files = (await fs.readdir(folder)).filter((name) => name.endsWith('.vfdesign.json'));
  assert.equal(files.length, 2, 'the branch is a second design');
  const branchDoc = JSON.parse(await fs.readFile(path.join(folder, files.find((name) => name.includes('Alt idea'))), 'utf8'));
  assert.equal(branchDoc.nodes[target].fill, originalFill, 'the branch starts from the version');
  await screenshot('layout-04-branch');
  pass('Version history saves "Before color", restores it after a fill change (and Cmd/Ctrl+Z undoes the restore), keeps the replaced state as an automatic version, and branches a new design "Alt idea" from it (FD-COLLAB-0007, FD-COLLAB-0008)');
});
if (process.exitCode) process.exit(process.exitCode);
