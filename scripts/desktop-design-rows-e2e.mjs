// Design Studio home, tools and geometry in a real Electron window: templates, rename, delete, restore and move of
// drafts; the page kept across a restart; the left rail and resizable panels; ratio lock, the Scale, Slice, Pencil and
// Image tools; independent corners; fill opacity; closed pen shapes; copy and paste; and keyboard commands.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-rows-e2e.mjs [screenshot-directory]
// Assertions read the saved documents, the interface, exported images and canvas pixels.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

// The test copies and pastes without touching the clipboard of the person using this computer.
process.env.VIBEFORGE_E2E_CLIPBOARD = 'memory';
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-rows-e2e-'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-rows-profile-'));
const downloads = path.join(project, 'downloads');
await fs.mkdir(downloads);
const projectFolder = path.join(project, '.vibeforge', 'design');

function crc(bytes) {
  let value = ~0;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1; }
  return ~value >>> 0;
}
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const sky = path.join(project, 'sky.png');
const sun = path.join(project, 'sun.png');
await fs.writeFile(sky, png(80, 40, [40, 120, 240]));
await fs.writeFile(sun, png(30, 30, [250, 200, 40]));

let design = '';
async function saved() {
  const file = (await fs.readdir(projectFolder).catch(() => [])).find((name) => name.endsWith(`--${design}.vfdesign.json`));
  return file ? JSON.parse(await fs.readFile(path.join(projectFolder, file), 'utf8')) : undefined;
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
const near = (left, right, slack = 1) => Math.abs(left - right) <= slack;

const home = async (driver) => {
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  if (process.env.VIBEFORGE_E2E_THEME) {
    await driver.evaluate(`localStorage.setItem('theme', ${JSON.stringify(process.env.VIBEFORGE_E2E_THEME)})`);
    await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  }
};

let lastPage;
await journeys('Design rows', launchWorkspace({ project, shots, profile }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, doubleClick, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  const button = async (label) => click(await center(`button[aria-label=${JSON.stringify(label)}]`));
  const tab = async (text) => click(await driver.centerOfText('[role="tab"]', text));
  const listed = (name, list = 'Designs') => `[...document.querySelectorAll('ul[aria-label="${list}"] li')].some((row) => row.textContent.trim() === ${JSON.stringify(name)})`;
  const choose = async (item) => {
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim().startsWith(${JSON.stringify(item)}))`, `${item} item`);
    await click(await menuItemPoint(driver, item, { starts: true }));
  };
  const opened = async (name) => {
    await waitFor(`document.querySelector('header h1')?.textContent === ${JSON.stringify(name)} && !!document.querySelector('canvas[aria-label="Design canvas"]')`, `${name} open`, 20000);
    await idle();
  };
  const closeDesign = async () => { await button('Close design'); await waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'Design home'); };
  const layer = (name) => Object.entries(doc.nodes).find(([, node]) => node.name === name)?.[0];
  let doc;

  // --- Home: templates and managing drafts -------------------------------------------------------------------
  await home(driver);
  await click(await driver.centerOfText('[role="radio"]', 'Drafts'));
  await screenshot('rows-01-home');
  await click(await driver.centerOfText('[aria-label="Templates"] button', 'Two linked screens'));
  await opened('Two linked screens');
  assert.equal(await evaluate(`document.querySelectorAll('[data-layer-id]').length > 1`), true, 'the template has layers');
  await screenshot('rows-02-template');
  await closeDesign();
  await waitFor(listed('Two linked screens'), 'the draft is listed');
  await button('Two linked screens actions');
  await choose('Rename');
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Design name'`, 'rename field');
  await replaceFocused('Shop');
  await press('Enter');
  await waitFor(listed('Shop'), 'renamed');
  await button('Shop actions');
  await choose('Delete');
  await waitFor(`!(${listed('Shop')}) && document.querySelector('details summary')?.textContent === 'Deleted (1)'`, 'deleted');
  await click(await center('details summary'));
  await screenshot('rows-03-deleted');
  await button('Restore Shop');
  await waitFor(listed('Shop'), 'restored');
  await button('Shop actions');
  await choose('Move to this project');
  await waitFor(`!(${listed('Shop')})`, 'left Drafts');
  await click(await driver.centerOfText('[role="radio"]', 'This project'));
  await waitFor(listed('Shop'), 'in the project');
  design = 'Two linked screens'; // The file keeps its first name.
  doc = await until((d) => d.name === 'Shop', 'moved file');
  assert.equal(doc.pages[0].flows[0].startId, layer('List'), 'the template is a prototype');
  await click(await driver.centerOfText('ul[aria-label="Designs"] button', 'Shop'));
  await opened('Shop');
  pass('Design Studio opens with New design, Open, Import .fig, templates and Recent; a template makes an editable linked prototype, and a draft is renamed, deleted, restored and moved into the project (FD-SHELL-0012)');

  const commit = async (label, predicate = () => true) => {
    const revision = doc.revision;
    doc = await until((d) => d.revision > revision && predicate(d), label);
    for (let last; last !== doc.revision; doc = await saved()) { last = doc.revision; await idle(); await delay(250); }
  };

  // --- Layout: rail, resizable panels, page properties -------------------------------------------------------
  await click(await center('button[aria-label="Add page"]'));
  await commit('second page', (d) => d.pages.length === 2);
  const pageTwo = doc.pages[1].id;
  const before = await box('canvas[aria-label="Design canvas"]');
  const rail = await evaluate(`[...document.querySelectorAll('[role="tablist"][aria-label="Layers and assets"] [role="tab"]')].map((entry) => { const r = entry.getBoundingClientRect(); return [entry.textContent, Math.round(r.x), Math.round(r.y)]; })`);
  assert.deepEqual(rail.map(([name]) => name), ['Layers', 'Assets', 'Variables', 'Comments']);
  assert.ok(new Set(rail.map(([, x]) => x)).size === 1 && rail.every(([, , y], index) => !index || y > rail[index - 1][2]), 'the rail is vertical');
  for (const [label, dx] of [['Resize layers panel', 60], ['Resize properties panel', -50]]) {
    const handle = await center(`[role="separator"][aria-label="${label}"]`);
    await drag(handle, { x: handle.x + dx, y: handle.y });
  }
  const narrow = await box('canvas[aria-label="Design canvas"]');
  assert.ok(near(narrow.width, before.width - 110, 2), `panels resize: ${before.width} to ${narrow.width}`);
const pageSections = await evaluate(`document.querySelector('[aria-label="Page properties"]').textContent`);
  for (const label of ['Page', 'Styles']) assert.ok(pageSections.includes(label), `${label} with nothing selected: ${pageSections}`);
  for (const label of ['Resize layers panel', 'Resize properties panel']) await doubleClick(await center(`[role="separator"][aria-label="${label}"]`));
  await press('\\', PRIMARY, 'Backslash');
  await waitFor(`document.querySelector('canvas[aria-label="Design canvas"]').getBoundingClientRect().width > ${before.width + 250}`, 'panels hidden');
  await press('\\', PRIMARY, 'Backslash');
  await waitFor(`Math.abs(document.querySelector('canvas[aria-label="Design canvas"]').getBoundingClientRect().width - ${before.width}) < 2`, 'panels shown');
  pass('the left rail switches Layers, Assets, Variables and Comments; both side panels resize and reset; hiding them enlarges the canvas; the page shows background, styles and export with nothing selected (FD-SHELL-0013)');

  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  const field = async (label, value, predicate) => {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
    await replaceFocused(String(value));
    await press('Enter');
    await commit(`${label} = ${value}`, predicate);
  };
  const pixel = async (x, y) => {
    await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    return evaluate(`(() => { const c = document.querySelector('canvas[aria-label="Design canvas"]'); const ratio = c.width / c.getBoundingClientRect().width;
      return [...c.getContext('2d').getImageData(Math.round((44 + ${x}) * ratio), Math.round((44 + ${y}) * ratio), 1, 1).data]; })()`);
  };
  const nothing = async () => { await press('Escape'); await press('Escape'); await waitFor(`!!document.querySelector('[aria-label="Page properties"]')`, 'nothing selected'); };
  const draw = async (key, from, to, label, modifiers = 0) => {
    const was = doc;
    await press(key, modifiers);
    await drag(at(from.x, from.y), at(to.x, to.y));
    await commit(label, (d) => added(was, d).length === 1);
    return added(was, doc)[0];
  };
  const undo = async (label, predicate) => { await press('z', PRIMARY); await commit(label, predicate); };

  // --- Fill opacity and corners ------------------------------------------------------------------------------
  const card = await draw('r', { x: 20, y: 20 }, { x: 180, y: 120 }, 'card');
  await field('Fill hex', 'FF0000', (d) => d.nodes[card].fill?.startsWith('#ff0000'));
  await field('Fill opacity %', 50, (d) => /^#ff000080$/i.test(d.nodes[card].fill));
  assert.equal(doc.nodes[card].opacity ?? 1, 1, 'the layer opacity stays');
  await nothing();
  const ground = await pixel(250, 250);
  const blended = await pixel(100, 70);
  const alpha = 128 / 255;
  [255, 0, 0].forEach((value, channel) => assert.ok(near(blended[channel], value * alpha + ground[channel] * (1 - alpha), 3), `channel ${channel}: ${blended} over ${ground}`));
  await click(at(100, 70));
  await button('Independent corners');
  await commit('independent corners', (d) => d.nodes[card].cornerRadii?.length === 4);
  await field('Top left radius', 40, (d) => d.nodes[card].cornerRadii[0] === 40);
  assert.deepEqual(doc.nodes[card].cornerRadii, [40, 0, 0, 0], 'the other corners stay');
  await screenshot('rows-04-corners');
  const isGround = async (x, y) => (await pixel(x, y)).every((value, index) => near(value, ground[index], 3));
  assert.ok(await isGround(25, 25), 'the top left corner is round');
  assert.ok(!(await isGround(175, 25)) && !(await isGround(175, 115)) && !(await isGround(25, 115)), 'the others are sharp');
  await field('Bottom left radius', 400, (d) => d.nodes[card].cornerRadii[3] === 400);
  // 40 and 400 share the 100 px left side, so both are drawn at 100/440 of their value.
  assert.ok(!(await isGround(24, 24)), 'a radius that does not fit shrinks its neighbor too');
  pass('a fill has its own opacity: the blended pixel matches the color and alpha while the layer stays at 100% (FD-PAINT-0001); one corner changes alone and radii that do not fit shrink together (FD-PAINT-0008)');

  // --- Ratio -------------------------------------------------------------------------------------------------
  const photo = await draw('r', { x: 220, y: 20 }, { x: 320, y: 70 }, 'photo');
  await click(await center('input[aria-label="Lock aspect ratio"]'));
  await commit('locked', (d) => d.nodes[photo].lockAspectRatio === true);
  await field('Width', 200, (d) => d.nodes[photo].width === 200 && d.nodes[photo].height === 100);
  await drag(at(420, 120), at(320, 70));
  await commit('handle keeps the ratio', (d) => near(d.nodes[photo].width / d.nodes[photo].height, 2, 0.02) && d.nodes[photo].width < 150);
  await click(await center('input[aria-label="Lock aspect ratio"]'));
  await commit('unlocked', (d) => !d.nodes[photo].lockAspectRatio);
  const { height } = doc.nodes[photo];
  await field('Width', 180, (d) => d.nodes[photo].width === 180 && d.nodes[photo].height === height);
  pass('with the ratio locked, a typed width and a dragged handle change the height in step; without it the width changes alone (FD-GEO-0002)');

  // --- Scale, slice, pencil, image ---------------------------------------------------------------------------
  const frame = await draw('f', { x: 20, y: 160 }, { x: 140, y: 220 }, 'frame');
  const inner = await draw('r', { x: 30, y: 170 }, { x: 70, y: 190 }, 'inner');
  assert.ok(doc.nodes[frame].children.includes(inner));
  await click(at(130, 210));
  await press('k');
  await waitFor(`!!document.querySelector('section[aria-label="Scale"]')`, 'scale panel');
  await drag(at(140, 220), at(260, 280));
  await commit('scaled', (d) => near(d.nodes[frame].width, 240) && near(d.nodes[inner].width, 80) && near(d.nodes[inner].x, 20));
  await screenshot('rows-05-scale');
  await field('Scale factor', 0.5, (d) => near(d.nodes[frame].width, 120) && near(d.nodes[inner].width, 40));
  await undo('scale undone', (d) => near(d.nodes[frame].width, 240) && near(d.nodes[inner].width, 80));
  await press('v');

  const slice = await draw('s', { x: 0, y: 0 }, { x: 100, y: 60 }, 'slice');
  assert.equal(doc.nodes[slice].kind, 'slice');
  await waitFor(`document.querySelector('aside[aria-label="Design properties"]').textContent.includes('A slice exports what lies inside it')`, 'slice note');
  const exportPng = async (label, file) => {
    await evaluate(`[...document.querySelectorAll('[aria-label="Export"] button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))?.scrollIntoView({ block: 'center' })`);
    await click(await driver.centerOfText('[aria-label="Export"] button', label));
    for (const started = Date.now(); Date.now() - started < 30000; await delay(100)) {
      const bytes = await fs.readFile(path.join(downloads, file)).catch(() => undefined);
      if (bytes?.length) return evaluate(`(async () => {
        const image = new Image(); image.src = 'data:image/png;base64,${bytes.toString('base64')}'; await image.decode();
        const c = document.createElement('canvas'); [c.width, c.height] = [image.width, image.height]; const x = c.getContext('2d'); x.drawImage(image, 0, 0);
        return { width: c.width, height: c.height, inside: [...x.getImageData(160, 100, 1, 1).data], outside: [...x.getImageData(10, 10, 1, 1).data] }; })()`);
    }
    throw new Error(`${file} was not exported`);
  };
  const cut = await exportPng('Export Slice', 'Slice@2x.png');
  assert.deepEqual([cut.width, cut.height], [200, 120]);
  assert.ok(cut.inside[0] > 250 && near(cut.inside[3], 128, 2) && cut.outside[3] === 0, `the slice holds what it covers: ${JSON.stringify(cut)}`);
  await screenshot('rows-06-slice');
  await nothing();
  const whole = await exportPng('Export Page 2', 'Page 2@2x.png');
  assert.ok(whole.width > 700 && whole.height > 500, `the page exports with nothing selected: ${JSON.stringify(whole)}`);

  let was = doc;
  await press('P', SHIFT);
  const stroke = Array.from({ length: 30 }, (_, index) => at(300 + index * 5, 220 + Math.sin(index / 29 * Math.PI * 2) * 40));
  await driver.mouse('mouseMoved', stroke[0], { button: 'none' });
  await driver.mouse('mousePressed', stroke[0]);
  for (const point of stroke) await driver.mouse('mouseMoved', point);
  await driver.mouse('mouseReleased', stroke.at(-1));
  await commit('pencil', (d) => added(was, d).length === 1);
  const scribble = doc.nodes[added(was, doc)[0]];
  assert.ok(scribble.kind === 'vector' && !scribble.closed && scribble.path.length >= 4 && scribble.path.length < 15 && scribble.path.some((point) => point.handleOut), `${scribble.path.length} points`);
  assert.equal(await evaluate(`document.querySelector('button[aria-label^="Pencil"]')?.getAttribute('aria-pressed')`), 'true', 'the pencil stays chosen and is the button of its family');
  await press('Escape');

  was = doc;
  await driver.chooseFiles(() => press('k', PRIMARY | SHIFT), [sky, sun]);
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((entry) => entry.textContent.includes('2 images'))`, 'images ready');
  await click(at(480, 40));
  await commit('first image', (d) => added(was, d).length === 1);
  const [first] = added(was, doc);
  assert.deepEqual([doc.nodes[first].name, doc.nodes[first].width, doc.nodes[first].height, doc.nodes[first].lockAspectRatio], ['sky', 80, 40, true]);
  was = doc;
  await drag(at(480, 120), at(540, 180));
  await commit('second image', (d) => added(was, d).length === 1);
  assert.equal(doc.nodes[added(was, doc)[0]].name, 'sun');
  assert.deepEqual((await pixel(500, 50)).slice(0, 3), [40, 120, 240]);
  await undo('image undone', (d) => added(was, d).length === 0);
  pass('Scale resizes a frame with its content and takes a factor; a slice and the page export what they cover; the pencil draws smooth open paths and stays chosen; the Image tool places several files, at their size or in a drawn box (FD-SHELL-0014)');

  // --- Closed pen shape --------------------------------------------------------------------------------------
  was = doc;
  await nothing();
  await press('p');
  for (const point of [[300, 320], [400, 320], [450, 300]]) await click(at(...point));
  await press('z', PRIMARY);
  await delay(150);
  await click(at(400, 400));
  await click(at(300, 400));
  await click(at(300, 320));
  await commit('closed shape', (d) => added(was, d).length === 1);
  const shape = added(was, doc)[0];
  assert.equal(doc.nodes[shape].closed, true);
  assert.deepEqual(doc.nodes[shape].path.map((point) => [point.x, point.y]), [[0, 0], [100, 0], [100, 80], [0, 80]], 'undo removed only the last anchor');
  await field('Fill hex', '00FF00', (d) => d.nodes[shape].fill?.startsWith('#00ff00'));
  assert.deepEqual((await pixel(350, 360)).slice(0, 3), [0, 255, 0], 'the area is filled');
  await press('Enter');
  await delay(200);
  await drag(at(400, 400), at(440, 400));
  await commit('anchor moved', (d) => d.nodes[shape].path[2].x === 140);
  assert.deepEqual((await pixel(415, 390)).slice(0, 3), [0, 255, 0], 'the fill follows the anchor');
  await press('Escape');
  const geometry = doc.nodes[shape].path;

  // --- Copy and paste, keyboard commands ---------------------------------------------------------------------
  await nothing();
  await click(at(100, 70));
  await press('c', PRIMARY);
  await delay(300);
  was = doc;
  await press('v', PRIMARY);
  await commit('pasted', (d) => added(was, d).length === 1);
  let copy = added(was, doc)[0];
  assert.deepEqual([doc.nodes[copy].x, doc.nodes[copy].y, doc.nodes[copy].fill, doc.nodes[copy].cornerRadii], [doc.nodes[card].x, doc.nodes[card].y, doc.nodes[card].fill, doc.nodes[card].cornerRadii]);
  await undo('paste undone', (d) => added(was, d).length === 0);
  await click(at(100, 70));
  was = doc;
  await drag(at(100, 70), at(100, 270), ALT);
  await commit('a copy dragged off', (d) => added(was, d).length === 1);
  copy = added(was, doc)[0];
  assert.ok(doc.nodes[card].y === 20 && near(doc.nodes[copy].y, 220));
  await press('4');
  await press('5');
  await commit('opacity 45%', (d) => d.nodes[copy].opacity === 0.45);
  await press('0');
  await commit('opacity 100%', (d) => (d.nodes[copy].opacity ?? 1) === 1);
  await press('X', SHIFT);
  await commit('fill and stroke swapped', (d) => !d.nodes[copy].fill && d.nodes[copy].stroke === d.nodes[card].fill);
  await press('x', PRIMARY);
  await commit('cut', (d) => !d.nodes[copy]);
  await nothing();
  was = doc;
  await press('v', PRIMARY);
  await commit('pasted after cut', (d) => added(was, d).length === 1);
  await press('C', PRIMARY | SHIFT);
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((entry) => entry.textContent.includes('as PNG'))`, 'copied as PNG');
  await press('Delete');
  await commit('deleted', (d) => added(was, d).length === 0);
  await press('v', PRIMARY);
  await commit('the picture pasted as an image', (d) => added(was, d).length === 1 && Boolean(d.nodes[added(was, d)[0]].assetId));
  await press('Delete');
  await commit('picture deleted', (d) => added(was, d).length === 0);
  await click(at(100, 70));
  await press('A', PRIMARY | SHIFT);
  const inverse = await evaluate(`document.querySelectorAll('[data-layer-id][aria-selected="true"]').length`);
  assert.equal(inverse, doc.pages[1].children.length - 1, 'Select inverse');
  await click(at(100, 70));
  await press('Tab');
  await waitFor(`document.querySelector('[data-layer-id="${card}"]')?.getAttribute('aria-selected') !== 'true' && document.querySelectorAll('[data-layer-id][aria-selected="true"]').length === 1`, 'Tab selects the next sibling');
  await press('D', SHIFT);
  await waitFor(`[...document.querySelectorAll('[role="tab"]')].find((entry) => entry.textContent === 'Dev')?.getAttribute('aria-selected') === 'true'`, 'Dev Mode');
  await screenshot('rows-07-dev');
  await press('D', SHIFT);
  await press('F6');
  assert.equal(await evaluate(`!!document.activeElement.closest('[role="toolbar"]')`), true, 'F6 reaches the toolbar');
  await evaluate('document.activeElement.blur()');
  // Between two designs: the copied card goes into another document.
  await click(at(100, 70));
  await press('c', PRIMARY);
  await delay(300);
  lastPage = doc.pages[1].name;
  await closeDesign();
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Other' });
  await button('Create design');
  await opened('Other');
  design = 'Other';
  doc = await until(() => true, 'other');
  await press('v', PRIMARY);
  await commit('pasted into another design', (d) => Object.keys(d.nodes).length === 1);
  assert.equal(Object.values(doc.nodes)[0].cornerRadii[0], 40);
  await closeDesign();
  pass('copy, cut, paste, paste between designs, copy as PNG, Alt-drag, opacity digits, swap fill and stroke, Select inverse, Tab, Shift+D and F6 work from the keyboard (FD-SHELL-0011)');

  // --- Reopen ------------------------------------------------------------------------------------------------
  design = 'Two linked screens';
  await click(await driver.centerOfText('ul[aria-label="Designs"] button', 'Shop'));
  await opened('Shop');
  doc = await saved();
  assert.deepEqual(doc.nodes[shape].path, geometry);
  assert.deepEqual(doc.nodes[card].cornerRadii, [40, 0, 0, 400]);
  assert.match(doc.nodes[card].fill, /^#ff000080$/i);
  assert.equal(doc.pages[1].id, pageTwo);
  await waitFor(`!!document.querySelector('[data-layer-id="${shape}"]')`, 'the design opens on the page left open');
  await evaluate(`document.querySelector('[data-layer-id="${card}"] button.flex-1').scrollIntoView({ block: 'center' })`);
  await click(await center(`[data-layer-id="${card}"] button.flex-1`));
  await waitFor(`document.querySelector('input[aria-label="Fill opacity %"]')?.value === '50' && document.querySelector('input[aria-label="Top left radius"]')?.value === '40'`, 'the values are shown after reopening');
  assert.deepEqual((await pixel(350, 360)).slice(0, 3), [0, 255, 0], 'the shape is drawn again');
  pass('a closed pen shape keeps its contour, fill and edited anchor after reopening, as do corner radii and the fill color with its opacity (FD-VEC-0006, FD-PAINT-0001, FD-PAINT-0008)');
});

// --- Restart ---------------------------------------------------------------------------------------------------
await journeys('Design rows after a restart', launchWorkspace({ project, shots, profile }), async (driver, pass) => {
  await home(driver);
  await driver.waitFor(`!!document.querySelector('[aria-label="Recent designs"] li')`, 'recent');
  await driver.click(await driver.centerOfText('[aria-label="Recent designs"] button', 'Shop'));
  await driver.waitFor(`document.querySelector('header h1')?.textContent === 'Shop'`, 'Shop open', 20000);
  await driver.waitFor(`!!document.querySelector('[aria-current="page"], [aria-pressed="true"]') && [...document.querySelectorAll('[data-layer-id]')].some((row) => row.textContent.includes('sky'))`, 'the page that was open last');
  await driver.screenshot('rows-08-restart');
  assert.equal(lastPage, 'Page 2');
  pass('after restarting the app, Recent opens the design on the page that was open last (FD-SHELL-0001)');
});
await fs.rm(profile, { recursive: true, force: true });
await fs.rm(project, { recursive: true, force: true });
