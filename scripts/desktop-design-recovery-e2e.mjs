// Design Studio when something underneath it goes away: the graphics process, and image files on disk.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-recovery-e2e.mjs [screenshot-directory]
// The graphics process is really ended (only the one of this test window). A canvas that never comes back is simulated
// by sending the browser's own "context lost" event, because Chromium always offers a new one.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-recovery-e2e-')));
const folder = path.join(project, '.vibeforge', 'design');
const saved = async () => {
  const file = (await fs.readdir(folder).catch(() => [])).find((name) => name.endsWith('.vfdesign.json'));
  return file ? JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')) : undefined;
};
async function until(predicate, label) {
  let last;
  for (const started = Date.now(); Date.now() - started < 15000; await delay(50)) {
    last = await saved().catch(() => undefined);
    if (last && predicate(last)) return last;
  }
  throw new Error(`The saved design did not reach: ${label}\n${JSON.stringify(last?.nodes).slice(0, 2000)}`);
}

await journeys('Design recovery', launchWorkspace({ project, shots, mainProcess: true }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, drag, press, screenshot, chooseFiles } = driver;
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  // Two files with the same picture under different names, and a different picture.
  const picture = (color) => evaluate(`(() => { const c = document.createElement('canvas'); [c.width, c.height] = [80, 60]; const g = c.getContext('2d'); g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 80, 60); return c.toDataURL('image/png').split(',')[1]; })()`);
  const [green, blue] = [Buffer.from(await picture('#00c040'), 'base64'), Buffer.from(await picture('#2040ff'), 'base64')];
  const [meadow, copy, other] = ['meadow.png', 'holiday copy.png', 'other.png'].map((name) => path.join(project, name));
  await fs.writeFile(meadow, green); await fs.writeFile(copy, green); await fs.writeFile(other, blue);
  const digest = createHash('sha256').update(green).digest('hex');

  const problem = await evaluate(`(async () => {
    const location = { kind: 'project', path: ${JSON.stringify(project)} };
    const made = await window.vibeforgeDesktop.design({ action: 'create', location, name: 'Recovery' });
    if ('error' in made) return made.error;
    const done = await window.vibeforgeDesktop.design({ action: 'apply', location, id: made.data.id, revision: made.data.document.revision, operations: [
      { type: 'addNode', id: 'block', pageId: made.data.document.pages[0].id, kind: 'rectangle', name: 'Block', x: 20, y: 20, width: 100, height: 80, fill: '#ff0000' }] });
    return done.error ?? null; })()`);
  assert.equal(problem, null);
  const openDesign = async () => {
    await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
    if (await evaluate(`[...document.querySelectorAll('[role="radio"]')].some((entry) => entry.textContent === 'This project')`)) await click(await centerOfText('[role="radio"]', 'This project'));
    await waitFor(`[...document.querySelectorAll('ul[aria-label="Designs"] button')].some((entry) => entry.textContent.includes('Recovery'))`, 'the design is listed');
    await click(await centerOfText('ul[aria-label="Designs"] button', 'Recovery'));
    await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && document.querySelectorAll('[data-layer-id]').length > 0`, 'the design', 20000);
    await delay(400);
  };
  await openDesign();
  const canvasBox = await driver.box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvasBox.x + 44 + x, y: canvasBox.y + 44 + y });
  const color = (x, y) => evaluate(`(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const c = document.querySelector('canvas[aria-label="Design canvas"]'); const ratio = c.width / c.getBoundingClientRect().width;
    return [...c.getContext('2d').getImageData(Math.round(${44 + x} * ratio), Math.round(${44 + y} * ratio), 1, 1).data].slice(0, 3); })()`);
  const mode = () => evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').dataset.renderMode`);
  const idle = () => waitFor(`document.body.innerText.includes('Saved')`, 'saved');

  // --- The graphics process ends ---------------------------------------------------------------------------
  // Reading pixels moves a canvas off the graphics card, so nothing is read before the loss; the events are counted.
  await evaluate(`(() => { window.__surface = []; const c = document.querySelector('canvas[aria-label="Design canvas"]'); for (const type of ['contextlost', 'contextrestored']) c.addEventListener(type, () => window.__surface.push(type)); window.__canvas = c; })()`);
  const gpu = () => driver.main(`require('electron').app.getAppMetrics().find((entry) => entry.type === 'GPU')?.pid ?? null`);
  const before = await gpu();
  assert.ok(before, 'the window has a graphics process');
  await driver.main(`process.kill(${before}, 'SIGKILL')`);
  for (const started = Date.now(); Date.now() - started < 20000; await delay(200)) { const now = await gpu(); if (now && now !== before) break; }
  assert.notEqual(await gpu(), before, 'the app started a new graphics process');
  await waitFor(`document.querySelector('canvas[aria-label="Design canvas"]').dataset.renderMode !== 'lost'`, 'the canvas is back', 10000);
  const events = await evaluate('window.__surface');
  console.log(`  after ending the graphics process: ${JSON.stringify(events)}, mode ${await mode()}, same canvas ${await evaluate(`window.__canvas === document.querySelector('canvas[aria-label="Design canvas"]')`)}`);
  await screenshot('recovery-01-after-gpu-loss');
  assert.deepEqual(await color(70, 60), [255, 0, 0], 'the design is drawn again');
  await drag(at(70, 60), at(90, 60));
  await until((d) => Math.abs(d.nodes.block.x - 40) <= 1, 'the layer moved after the loss');
  await idle();
  await press('z', PRIMARY);
  await until((d) => d.nodes.block.x === 20, 'undo works after the loss');
  await idle();
  pass(`the graphics process is ended: the canvas reports ${events.join(' then ') || 'no loss'}, draws the same design again, and editing, saving and undo go on (CORE-GPU-0001)`);

  // --- A canvas that stays away ----------------------------------------------------------------------------
  await evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').dispatchEvent(new Event('contextlost'))`);
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((entry) => entry.textContent.includes('Restoring the canvas'))`, 'the loss is shown');
  await waitFor(`document.querySelector('canvas[aria-label="Design canvas"]').dataset.renderMode === 'software'`, 'software drawing', 5000);
  await screenshot('recovery-02-software');
  assert.equal(await evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').getContext('2d').getContextAttributes().willReadFrequently`), true, 'the new canvas is drawn by the processor');
  assert.deepEqual(await color(70, 60), [255, 0, 0]);
  await drag(at(70, 60), at(70, 80));
  await until((d) => Math.abs(d.nodes.block.y - 40) <= 1, 'the layer moved in software mode');
  await idle();
  await click(await centerOfText('[role="status"] button', 'Use it again'));
  await waitFor(`document.querySelector('canvas[aria-label="Design canvas"]').dataset.renderMode === 'gpu'`, 'the graphics card again');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="status"]')].some((entry) => entry.textContent.includes('graphics card'))`), false);
  assert.deepEqual(await color(70, 80), [255, 0, 0]);
  await press('z', PRIMARY);
  await until((d) => d.nodes.block.y === 20, 'one history across both canvases');
  await idle();
  assert.equal(await evaluate(`document.querySelectorAll('canvas[aria-label="Design canvas"]').length`), 1);
  pass('a canvas that does not come back is replaced by one drawn without the graphics card, with a notice; edits go to the same design, and the graphics card can be used again (CORE-GPU-0001)');

  // --- One picture under two names -------------------------------------------------------------------------
  await chooseFiles(() => press('k', PRIMARY | SHIFT), [meadow, copy]);
  await waitFor(`[...document.querySelectorAll('[role="status"]')].some((entry) => entry.textContent.includes('2 images'))`, 'images ready');
  await click(at(200, 20));
  await until((d) => Object.keys(d.nodes).length === 2, 'the first image');
  await idle();
  await click(at(320, 20));
  let doc = await until((d) => Object.keys(d.nodes).length === 3, 'the second image');
  await idle();
  const placed = Object.entries(doc.nodes).filter(([, node]) => node.assetId);
  assert.deepEqual(placed.map(([, node]) => node.name).sort(), ['holiday copy', 'meadow'], 'each layer keeps the name of its file');
  assert.deepEqual([...new Set(placed.map(([, node]) => node.assetId))], [digest]);
  assert.deepEqual([Object.keys(doc.assets), await fs.readdir(path.join(folder, 'assets'))], [[digest], [digest]], 'the picture is stored once');
  assert.deepEqual([await color(220, 40), await color(340, 40)], [[0, 192, 64], [0, 192, 64]]);
  pass('the same picture from two files is stored once; each layer keeps its own name and looks the same (CORE-ASSET-0001)');

  // --- The stored file is gone, then damaged ---------------------------------------------------------------
  const stored = path.join(folder, 'assets', digest);
  const marked = `document.querySelector('[role="alert"]')?.textContent.includes('missing') || document.querySelector('[role="alert"]')?.textContent.includes('damaged')`;
  await fs.rm(stored);
  await openDesign();
  await waitFor(marked, 'the missing image is reported');
  assert.notDeepEqual(await color(220, 40), [0, 192, 64]);
  const select = async (id) => { await click(await center(`[data-layer-id="${id}"] button.flex-1`)); await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, 'selected'); };
  const meadowId = placed.find(([, node]) => node.name === 'meadow')[0];
  await select(meadowId);
  await waitFor(`[...document.querySelectorAll('button')].some((entry) => entry.textContent === 'Restore…')`, 'Restore…');
  await screenshot('recovery-03-image-missing');
  const was = JSON.stringify((await saved()).nodes);
  await chooseFiles(async () => click(await centerOfText('button', 'Restore…')), [other]);
  await waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('different image')`, 'a different picture is refused');
  assert.equal(JSON.stringify((await saved()).nodes), was, 'nothing was swapped in');
  await chooseFiles(async () => click(await centerOfText('button', 'Restore…')), [copy]);
  await waitFor(`![...document.querySelectorAll('button')].some((entry) => entry.textContent === 'Restore…')`, 'restored');
  await delay(200);
  assert.deepEqual([await color(220, 40), await color(340, 40)], [[0, 192, 64], [0, 192, 64]], 'both layers are back');
  assert.equal(JSON.stringify((await saved()).nodes), was, 'the design itself never changed');
  await fs.writeFile(stored, 'not a picture');
  await openDesign();
  await waitFor(marked, 'the damaged image is reported');
  await select(meadowId);
  await chooseFiles(async () => click(await centerOfText('button', 'Restore…')), [meadow]);
  await waitFor(`![...document.querySelectorAll('button')].some((entry) => entry.textContent === 'Restore…')`, 'restored again');
  assert.deepEqual(await fs.readFile(stored), green, 'the damaged file was written again');
  await openDesign();
  assert.deepEqual(await color(220, 40), [0, 192, 64]);
  await screenshot('recovery-04-image-restored');
  pass('a missing or damaged picture is marked on its layers; the same file brings it back everywhere, a different one is refused and nothing is replaced silently (CORE-ASSET-0001)');

  // --- Layout rules that Flutter does not share ------------------------------------------------------------
  const wrong = await evaluate(`(async () => {
    const location = { kind: 'project', path: ${JSON.stringify(project)} };
    const listed = await window.vibeforgeDesktop.design({ action: 'list', location });
    const id = listed.data.find((entry) => entry.name === 'Recovery')?.id;
    const view = await window.vibeforgeDesktop.design({ action: 'open', location, id });
    const pageId = view.data.document.pages[0].id;
    const add = (id, parentId, kind, x, y, width, height) => ({ type: 'addNode', id, pageId, ...(parentId ? { parentId } : {}), kind, name: id, x, y, width, height, fill: '#dddddd' });
    const done = await window.vibeforgeDesktop.design({ action: 'apply', location, id, revision: view.data.document.revision, operations: [
      add('Tight', null, 'frame', 20, 200, 100, 40), add('One', 'Tight', 'rectangle', 0, 0, 70, 40), add('Two', 'Tight', 'rectangle', 0, 0, 70, 40),
      { type: 'updateNode', id: 'Tight', patch: { layout: { direction: 'horizontal', gap: 10, padding: [0, 0, 0, 0], primaryAlign: 'start', counterAlign: 'start' } } }] });
    return done.error ?? null; })()`);
  assert.equal(wrong, null);
  await openDesign();
  await select('Tight');
  await click(await centerOfText('button', 'Dev'));
  await waitFor(`document.querySelector('[aria-label="Different in Flutter"]')?.textContent.includes('need 150 but there is room for 100')`, 'the difference is explained');
  await evaluate(`document.querySelector('[aria-label="Different in Flutter"]').scrollIntoView({ block: 'center' })`);
  await screenshot('recovery-05-different-in-flutter');
  await select('block');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Different in Flutter"]')`), false);
  pass('Dev mode says where Flutter lays a frame out by other rules, and leaves the design as it is (CORE-LYT-0001)');
}, () => fs.rm(project, { recursive: true, force: true }));
