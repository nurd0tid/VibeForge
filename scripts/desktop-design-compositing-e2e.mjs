// Containers drawn as one picture, and the pixel and keyboard selection tools of the canvas, in a real Electron window.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-compositing-e2e.mjs [screenshot-directory]
// Colors are read from the canvas, from the exported PNG and SVG, and (on macOS) from the exported PDF drawn by the system.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace, mac } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const CTRL = 2;
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-compositing-e2e-')));
const downloads = path.join(project, 'downloads');
await fs.mkdir(downloads);
const folder = path.join(project, '.vibeforge', 'design');
async function saved() {
  const file = (await fs.readdir(folder).catch(() => [])).find((name) => name.endsWith('.vfdesign.json'));
  return file ? JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')) : undefined;
}
async function until(predicate, label) {
  let last;
  for (const started = Date.now(); Date.now() - started < 15000; await delay(50)) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) return last;
  }
  throw new Error(`The saved design did not reach: ${label}\n${JSON.stringify(last?.nodes).slice(0, 3000)}`);
}

const [red, blue] = ['#ff0000', '#0000ff'];
/** The points read in the 300 x 200 stage, and the color each has when its container fades as one picture. */
const points = [
  ['faded frame, where its children overlap', 65, 60, [127, 127, 255]],
  ['faded frame, its first child alone', 30, 30, [255, 127, 127]],
  ['faded frame in a faded group, where the children overlap', 185, 60, [191, 191, 255]],
  ['multiplied group, where its children overlap', 65, 150, [0, 0, 255]],
  ['faded outline over its own fill', 143, 150, [127, 127, 255]],
  ['faded fill inside the outline', 165, 150, [255, 127, 127]],
  ['blurred and faded frame, where its children overlap', 250, 150, [127, 127, 255]],
  ['faded frame with a fill, under its child', 250, 50, [255, 127, 127]],
  ['faded frame with a fill, beside its child', 225, 25, [127, 255, 127]],
  ['the stage', 290, 190, [255, 255, 255]],
];

await journeys('Design compositing', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, centerOfText, click, drag, press, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  const add = (id, parentId, kind, x, y, width, height, fill) => ({ type: 'addNode', id, pageId: 'PAGE', ...(parentId ? { parentId } : {}), kind, name: id, x, y, width, height, fill });
  const set = (id, patch) => ({ type: 'updateNode', id, patch });
  const pair = (parent, x = 0, y = 0) => [add(`${parent} red`, parent, 'rectangle', x, y, 60, 60, red), add(`${parent} blue`, parent, 'rectangle', x + 30, y + 20, 60, 60, blue)];
  const operations = [
    add('Stage', null, 'frame', 0, 0, 300, 200, '#ffffff'),
    add('Fade', 'Stage', 'frame', 20, 20, 100, 85, null), ...pair('Fade'), set('Fade', { opacity: 0.5 }),
    add('Inner', 'Stage', 'frame', 140, 20, 75, 85, null), ...pair('Inner'), set('Inner', { opacity: 0.5, clipsContent: true }),
    { type: 'groupNodes', id: 'Outer', ids: ['Inner'], name: 'Outer' }, set('Outer', { opacity: 0.5 }),
    add('Multiply', 'Stage', 'frame', 20, 110, 100, 85, null), ...pair('Multiply'), set('Multiply', { blendMode: 'multiply' }),
    add('Outlined', 'Stage', 'rectangle', 140, 120, 50, 60, red), set('Outlined', { stroke: blue, strokeWidth: 8, strokeAlign: 'inside', opacity: 0.5 }),
    add('Blurred', 'Stage', 'frame', 210, 110, 80, 80, null), add('Under', 'Blurred', 'rectangle', 10, 10, 60, 60, red), add('Over', 'Blurred', 'rectangle', 10, 10, 60, 60, blue), set('Blurred', { blur: 3, opacity: 0.5 }),
    add('Filled', 'Stage', 'frame', 220, 20, 60, 60, '#00ff00'), add('On top', 'Filled', 'rectangle', 15, 15, 40, 40, red), set('Filled', { opacity: 0.5 }),
    // Glass: a layer that blurs what is behind it, in a half-faded group, over a thin red stripe.
    add('Board', null, 'frame', 400, 0, 100, 100, '#ffffff'), add('Stripe', 'Board', 'rectangle', 46, 0, 8, 100, red),
    add('Glass', 'Board', 'rectangle', 10, 10, 80, 80, '#ffffff01'), set('Glass', { backgroundBlur: 8 }), { type: 'groupNodes', id: 'Haze', ids: ['Glass'], name: 'Haze' }, set('Haze', { opacity: 0.5 }),
  ];
  const problem = await evaluate(`(async () => {
    const bridge = window.vibeforgeDesktop; const location = { kind: 'project', path: ${JSON.stringify(project)} };
    const made = await bridge.design({ action: 'create', location, name: 'Compositing' });
    if ('error' in made) return made.error;
    const ids = {}; const { document } = made.data;
    const named = JSON.parse(${JSON.stringify(JSON.stringify(operations))}, (key, value) => key === 'pageId' ? document.pages[0].id
      : ['id', 'parentId'].includes(key) && typeof value === 'string' ? ids[value] ??= crypto.randomUUID() : key === 'ids' ? value.map((id) => ids[id] ??= crypto.randomUUID()) : value);
    const done = await bridge.design({ action: 'apply', location, id: made.data.id, revision: document.revision, operations: named });
    return done.error ?? null; })()`);
  assert.equal(problem, null);
  const openDesign = async () => {
    await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
    const inProject = await evaluate(`[...document.querySelectorAll('[role="radio"]')].some((entry) => entry.textContent === 'This project')`);
    if (inProject) await click(await centerOfText('[role="radio"]', 'This project'));
    await waitFor(`[...document.querySelectorAll('ul[aria-label="Designs"] button')].some((entry) => entry.textContent.includes('Compositing'))`, 'the design is listed');
    await click(await centerOfText('ul[aria-label="Designs"] button', 'Compositing'));
    await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && document.querySelectorAll('[data-layer-id]').length > 0`, 'the design', 20000);
    await delay(300);
  };
  await openDesign();
  let doc = await saved();
  const layer = (name) => Object.keys(doc.nodes).find((id) => doc.nodes[id].name === name);
  const read = (label, colors, shown = (color) => color) => {
    for (const [index, [name, , , color]] of points.entries()) {
      const want = shown(color);
      const got = colors[index];
      assert.ok(want.every((value, channel) => Math.abs(value - got[channel]) <= 6), `${label}: ${name} is ${got}, not ${want}`);
    }
  };
  const onCanvas = () => evaluate(`(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const c = document.querySelector('canvas[aria-label="Design canvas"]'); const ratio = c.width / c.getBoundingClientRect().width; const g = c.getContext('2d');
    return ${JSON.stringify(points.map(([, x, y]) => [x, y]))}.map(([x, y]) => [...g.getImageData(Math.round((44 + x) * ratio), Math.round((44 + y) * ratio), 1, 1).data]); })()`);
  const inImage = (bytes, type) => evaluate(`(async () => { const image = new Image(); image.src = 'data:${type};base64,${bytes.toString('base64')}'; await image.decode();
    const c = document.createElement('canvas'); [c.width, c.height] = [300, 200]; const g = c.getContext('2d'); g.drawImage(image, 0, 0, 300, 200);
    return ${JSON.stringify(points.map(([, x, y]) => [x, y]))}.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]); })()`);
  read('canvas', await onCanvas());
  const glass = await evaluate(`(() => { const c = document.querySelector('canvas[aria-label="Design canvas"]'); const ratio = c.width / c.getBoundingClientRect().width;
    return [[450, 50], [450, 5]].map(([x, y]) => [...c.getContext('2d').getImageData(Math.round((44 + x) * ratio), Math.round((44 + y) * ratio), 1, 1).data]); })()`);
  // Half of the sharp stripe (green 0) and half of its blur (mostly white): neither the stripe alone nor the blur alone.
  assert.ok(glass[0][0] >= 250 && glass[0][1] >= 55 && glass[0][1] <= 115, `background blur in a faded group: ${glass[0]}`);
  assert.deepEqual(glass[1].slice(0, 3), [255, 0, 0], 'the stripe beside the glass stays sharp');
  await screenshot('compositing-01-canvas');
  await openDesign();
  read('canvas after reopening', await onCanvas());
  pass('a faded, multiplied or blurred frame or group is one picture on the canvas: children do not show through each other, nested opacity multiplies once, and it stays so after reopening (FD-PAINT-GROUP-0001)');

  const row = async (name) => { await click(await center(`[data-layer-id="${layer(name)}"] button.flex-1`)); await waitFor(`document.querySelector('[data-layer-id="${layer(name)}"]')?.getAttribute('aria-selected') === 'true'`, `${name} selected`); };
  await row('Stage');
  const menu = async (selector, item) => {
    await click(await center(selector));
    await waitFor(`[...document.querySelectorAll('[role^="menuitem"]')].some((entry) => entry.textContent.trim().startsWith(${JSON.stringify(item)}))`, `${item} item`);
    await click(await menuItemPoint(driver, item, { starts: true }));
    await delay(200);
  };
  const exported = async (file, format) => {
    if (format) await menu('button[aria-label^="Export format"]', format);
    await click(await centerOfText('[aria-label="Export"] button', 'Export Stage'));
    for (const started = Date.now(); Date.now() - started < 20000; await delay(100)) {
      if ((await fs.readFile(path.join(downloads, file)).catch(() => undefined))?.length) { await delay(200); return fs.readFile(path.join(downloads, file)); }
    }
    throw new Error(`${file} was not exported: ${await fs.readdir(downloads)}`);
  };
  read('PNG', await inImage(await exported('Stage@2x.png'), 'image/png'));
  const svg = await exported('Stage.svg', 'SVG');
  read('SVG', await inImage(svg, 'image/svg+xml'));
  assert.doesNotMatch(svg.toString(), /<image/, 'the SVG stays vector');
  const pdf = await exported('Stage.pdf', 'PDF');
  if (shots) { await fs.writeFile(path.join(shots, 'stage.svg'), svg); await fs.writeFile(path.join(shots, 'stage.pdf'), pdf); }
  assert.ok(pdf.toString('latin1').match(/\/S \/Transparency/g).length >= 6, 'containers are transparency groups');
  if (mac) {
    const drawn = path.join(downloads, 'pdf.png');
    await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'png', path.join(downloads, 'Stage.pdf'), '--out', drawn]);
    // The system draws in Display P3, where the three pure colors have these values; a tint is mixed there with white.
    const pure = [[234, 51, 35], [117, 251, 76], [0, 0, 245]];
    const inP3 = ([r, g, b]) => { const share = 1 - Math.min(r, g, b) / 255; const hue = pure[[r, g, b].indexOf(255)]; return hue.map((value) => 255 - share * (255 - value)); };
    await promisify(execFile)('/usr/bin/sips', ['-d', 'profile', drawn, '--out', drawn]);
    read('PDF', await inImage(await fs.readFile(drawn), 'image/png'), inP3);
  }
  pass(`the PNG, SVG${mac ? ' and PDF' : ''} show the same colors, with vector groups in SVG and transparency groups in PDF (FD-PAINT-GROUP-0001)`);

  // --- Snap to pixel grid ------------------------------------------------------------------------------------
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y, scale = 1, view = { x: 44, y: 44 }) => ({ x: canvas.x + view.x + x * scale, y: canvas.y + view.y + y * scale });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  const commit = async (label, act, predicate = () => true) => {
    const { revision } = doc;
    await act();
    doc = await until((d) => d.revision > revision && predicate(d), label);
    await idle(); await delay(150);
  };
  const drawn = async (from, to) => {
    const before = new Set(Object.keys(doc.nodes));
    await press('Escape'); await press('Escape');
    await press('r');
    await commit('rectangle', () => drag(from, to), (d) => Object.keys(d.nodes).length > before.size);
    const id = Object.keys(doc.nodes).find((key) => !before.has(key));
    await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, 'the new layer');
    return id;
  };
  const whole = (value) => Math.abs(value - Math.round(value)) < 1e-6;
  // Fractions of a pixel come from drawing between them.
  const snapped = await drawn(at(20.4, 230.3), at(80.7, 270.6));
  let node = doc.nodes[snapped];
  assert.ok([node.x, node.y, node.width, node.height].every(whole), `whole pixels: ${JSON.stringify([node.x, node.y, node.width, node.height])}`);
  await press('"', PRIMARY | SHIFT, 'Quote');
  assert.equal(await evaluate(`localStorage.getItem('vibeforge-design-snap-pixels')`), 'off');
  const free = await drawn(at(120.4, 230.3), at(180.7, 270.6));
  node = doc.nodes[free];
  assert.ok(!whole(node.x) && !whole(node.width), `free: ${JSON.stringify([node.x, node.y, node.width, node.height])}`);
  await press('"', PRIMARY | SHIFT, 'Quote');
  await commit('moved onto pixels', () => drag(at(150, 250), at(163.2, 261.1)), (d) => d.nodes[free].x !== node.x);
  node = doc.nodes[free];
  assert.ok(whole(node.x) && whole(node.y), `a move ends on whole pixels: ${node.x}, ${node.y}`);
  const right = node.x + node.width;
  await commit('resized onto pixels', () => drag(at(right, node.y + node.height / 2), at(right + 9.3, node.y + node.height / 2)), (d) => d.nodes[free].width !== node.width);
  assert.ok(whole(doc.nodes[free].x + doc.nodes[free].width), 'a resized side ends on a whole pixel');
  await menu('button[aria-label*="zoom options"]', 'Zoom to 100%');
  pass('with Snap to pixel grid on (the default), drawing, moving and resizing end on whole pixels; Shift+Cmd+\' turns it off and on and the choice is kept (FD-SHELL-0011)');

  // --- Pixel preview -----------------------------------------------------------------------------------------
  await row('Blurred');
  await evaluate(`document.activeElement?.blur()`);
  await press('@', SHIFT, 'Digit2');
  await waitFor(`/^Zoom [5-8]\\d\\d%/.test(document.querySelector('button[aria-label*="zoom options"]').getAttribute('aria-label'))`, 'the layer fills the view');
  const zoom = Number(await evaluate(`document.querySelector('button[aria-label*="zoom options"]').getAttribute('aria-label').match(/\\d+/)[0]`)) / 100;
  await press('Escape'); await press('Escape');
  await press("'", PRIMARY, 'Quote');
  /** The width in pixels of the page of the narrowest color step across the blurred layer's soft edge. */
  const step = async () => {
    await delay(250);
    const run = await evaluate(`(() => { const c = document.querySelector('canvas[aria-label="Design canvas"]'); const ratio = c.width / c.getBoundingClientRect().width;
      const y = Math.round(c.height / 2); const { data } = c.getContext('2d').getImageData(0, y, c.width, 1); const runs = []; let start = 0;
      for (let x = 1; x < c.width; x++) if (data[x * 4] !== data[x * 4 - 4] || data[x * 4 + 1] !== data[x * 4 - 3]) { runs.push((x - start) / ratio); start = x; }
      return { narrowest: Math.min(...runs.slice(1)), steps: runs.length }; })()`);
    assert.ok(run.steps > 6, `the row crosses the soft edge: ${JSON.stringify(run)}`);
    return run.narrowest / zoom;
  };
  const toggle = () => press('p', mac ? CTRL : CTRL | ALT, 'KeyP');
  assert.ok(await step() < 0.3, 'a soft edge is smooth');
  await toggle();
  const single = await step();
  assert.ok(Math.abs(single - 1) < 0.15, `each pixel of a 1x export is a square: ${single}`);
  await screenshot('compositing-02-pixel-preview');
  await menu('button[aria-label*="zoom options"]', 'Pixel preview 2x');
  const double = await step();
  assert.ok(Math.abs(double - 0.5) < 0.15, `and of a 2x export half as wide: ${double}`);
  await menu('button[aria-label*="zoom options"]', 'Pixel preview 2x');
  assert.ok(await step() < 0.3, 'and smooth again');
  await press("'", PRIMARY, 'Quote');
  await menu('button[aria-label*="zoom options"]', 'Reset pan and zoom');
  read('canvas without pixel preview', await onCanvas());
  await toggle();
  await delay(200);
  read('pixel preview at 100%', await onCanvas());
  await toggle();
  pass('Pixel preview shows the page in the pixels of a 1x or 2x export, from its shortcut and the zoom menu, and turns off again (FD-SHELL-0011)');

  // --- Keyboard box selection --------------------------------------------------------------------------------
  const selected = () => evaluate(`[...document.querySelectorAll('[data-layer-id][aria-selected="true"]')].map((entry) => entry.dataset.layerId).sort()`);
  await row('Stage');
  await evaluate(`document.activeElement?.blur()`);
  await press(' ', mac ? ALT : CTRL, 'Space');
  await waitFor(`!!document.querySelector('[data-keyboard-cursor]')`, 'the keyboard pointer');
  await screenshot('compositing-03-keyboard-pointer');
  // It starts in the middle of the selected stage (150, 100); go to the snapped rectangle at (50, 250).
  for (let step = 0; step < 3; step++) await press('ArrowDown', SHIFT);
  for (let step = 0; step < 10; step++) await press('ArrowLeft');
  await press('Enter');
  await waitFor(`document.querySelector('[data-layer-id="${snapped}"]')?.getAttribute('aria-selected') === 'true'`, 'the layer under the pointer');
  assert.deepEqual(await selected(), [snapped]);
  for (let step = 0; step < 3; step++) await press('ArrowRight', PRIMARY | SHIFT);
  await press('ArrowDown', PRIMARY);
  await waitFor(`document.querySelectorAll('[data-layer-id][aria-selected="true"]').length === 2`, 'both rectangles in the box');
  assert.deepEqual(await selected(), [snapped, free].sort());
  assert.match(await evaluate(`[...document.querySelectorAll('[role="status"]')].map((entry) => entry.textContent).join('|')`), /2 layers in the box/);
  await screenshot('compositing-04-keyboard-box');
  await press('Escape');
  await waitFor(`!document.querySelector('[data-keyboard-cursor]')`, 'the pointer is gone');
  assert.deepEqual(await selected(), [snapped, free].sort(), 'the selection stays');
  await press('Escape'); await press('Escape');
  const before = Object.keys(doc.nodes).length;
  await press('o');
  await commit('ellipse placed', () => press('Enter'), (d) => Object.keys(d.nodes).length === before + 1);
  pass('Option+Space (Ctrl+Space) starts a keyboard pointer: arrows move it, Enter selects what is under it, Cmd with arrows draws a selection box, Escape leaves with the selection; Enter places a new layer with a drawing tool (FD-SHELL-0011)');
}, async () => { await fs.rm(project, { recursive: true, force: true }).catch(() => {}); });
if (process.exitCode) process.exit(process.exitCode);
