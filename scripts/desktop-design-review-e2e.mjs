// Design Studio review journeys in a real Electron window: a local branch with a conflict, its review and merge; the
// keyboard shortcuts dialog; publishing a local library, using it in a second design and accepting its update; comment
// pins on the canvas; and vector networks with branching segments.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-review-e2e.mjs [screenshot-directory]
// Assertions read the saved documents, the comment file, the interface and canvas pixels.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-review-e2e-'));
const downloads = path.join(project, 'downloads');
await fs.mkdir(downloads);
const folder = path.join(project, '.vibeforge', 'design');

// The design under test; the script switches between several.
let design = 'Kit';
async function saved() {
  const file = (await fs.readdir(folder).catch(() => [])).find((name) => name.endsWith(`--${design}.vfdesign.json`));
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

await journeys('Design review', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  // VIBEFORGE_E2E_THEME=light runs the same journeys, and takes the same screenshots, in the light theme.
  if (process.env.VIBEFORGE_E2E_THEME) {
    await evaluate(`localStorage.setItem('theme', ${JSON.stringify(process.env.VIBEFORGE_E2E_THEME)})`);
    await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
    assert.equal(await evaluate(`document.documentElement.classList.contains('dark')`), process.env.VIBEFORGE_E2E_THEME === 'dark');
  }
  const create = async (name) => {
    await waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'Design home');
    await click(await center('[aria-label="New design name"]'));
    await send('Input.insertText', { text: name });
    await click(await center('[aria-label="Create design"]'));
    await waitFor(`document.querySelector('header h1')?.textContent === ${JSON.stringify(name)} && !!document.querySelector('canvas[aria-label="Design canvas"]')`, `${name} open`, 20000);
    design = name;
    doc = await until(() => true, 'created');
  };
  let doc;
  await create('Kit');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });

  const commit = async (label, predicate = () => true) => {
    const revision = doc.revision;
    doc = await until((d) => d.revision > revision && predicate(d), label);
    // Measured text boxes are saved right after the edit they belong to.
    for (let last; last !== doc.revision; doc = await saved()) { last = doc.revision; await idle(); await delay(250); }
  };
  const field = async (label, value, predicate) => {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
    await replaceFocused(String(value));
    await press('Enter');
    await commit(`${label} = ${value}`, predicate);
  };
  const button = async (label) => click(await center(`button[aria-label=${JSON.stringify(label)}]`));
  const buttonText = async (scope, text) => click(await driver.centerOfText(`${scope} button`, text));
  const tab = async (text) => click(await driver.centerOfText('[role="tab"]', text));
  const dialog = (label) => waitFor(`!!document.querySelector('[role="dialog"][aria-label="${label}"]')`, label);
  const closed = () => waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed');
  const fileMenu = async (item) => {
    await button('File menu');
    await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((entry) => entry.textContent.includes(${JSON.stringify(item)}))`, `File menu: ${item}`);
    await delay(200);
    await click(await driver.centerOfText('[role=menuitem]', item));
  };
  const opened = async (name) => {
    await waitFor(`document.querySelector('header h1')?.textContent === ${JSON.stringify(name)}`, `${name} open`, 20000);
    design = name;
    doc = await until(() => true, name);
    await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
    await idle();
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
  const pixel = async (x, y) => {
    await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    return evaluate(`(() => {
      const c = document.querySelector('canvas[aria-label="Design canvas"]');
      const ratio = c.width / c.getBoundingClientRect().width;
      return [...c.getContext('2d').getImageData(Math.round((44 + ${x}) * ratio), Math.round((44 + ${y}) * ratio), 1, 1).data];
    })()`);
  };
  const menu = async (trigger, item) => {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} item`);
    await click(await menuItemPoint(driver, item));
  };
  const downloaded = async (file) => {
    for (const started = Date.now(); Date.now() - started < 40000; await delay(100)) {
      const bytes = await fs.readFile(path.join(downloads, file)).catch(() => undefined);
      if (bytes?.length) { await delay(250); return fs.readFile(path.join(downloads, file)); }
    }
    throw new Error(`${file} was not downloaded; found ${(await fs.readdir(downloads)).join(', ')}`);
  };
  const exportAs = async (format, label) => {
    await menu('button[aria-label^="Export format"]', format);
    await evaluate(`[...document.querySelectorAll('[aria-label="Export"] button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))?.scrollIntoView({ block: 'center' })`);
    await click(await driver.centerOfText('[aria-label="Export"] button', label));
  };

  const type = async (selector, text) => { await click(await center(selector)); await send('Input.insertText', { text }); };
  /** Nothing in a dialog may stick out of it. */
  const tidy = async (selector, label) => {
    const out = await evaluate(`(() => {
      const host = document.querySelector(${JSON.stringify(selector)});
      const box = host.getBoundingClientRect();
      const bad = [...host.querySelectorAll('button, input, p, h2, canvas')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.left < box.left - 1 || r.right > box.right + 1); });
      return { wide: host.scrollWidth > host.clientWidth + 1, screen: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, bad: bad.map((el) => el.textContent || el.ariaLabel) };
    })()`);
    assert.deepEqual(out, { wide: false, screen: true, bad: [] }, `${label} keeps its content inside`);
  };

  // --- Local branch, review and merge -------------------------------------------------------------------------
  const card = await draw('f', { x: 20, y: 20 }, { x: 140, y: 100 }, 'card');
  await field('Fill hex', '3366FF', (d) => d.nodes[card].fill?.startsWith('#3366ff'));
  const other = await draw('r', { x: 20, y: 140 }, { x: 140, y: 200 }, 'other');
  await fileMenu('Version history');
  await type('input[aria-label="New branch name"]', 'Kit idea');
  await buttonText('[role=dialog]', 'Branch from now');
  await opened('Kit idea');
  await waitFor(`document.querySelector('header').parentElement.textContent.includes('Branch of Kit')`, 'the branch names its source');
  await selectRow(card);
  await field('Fill hex', 'FF0000', (d) => d.nodes[card].fill?.startsWith('#ff0000'));
  await selectRow(other);
  await field('Width', 200, (d) => d.nodes[other].width === 200);
  await fileMenu('Open Kit');
  await opened('Kit');
  assert.ok(doc.nodes[card].fill.startsWith('#3366ff'), 'the original is untouched by the branch');
  await selectRow(card);
  await field('Fill hex', '00AA00', (d) => d.nodes[card].fill?.startsWith('#00aa00'));
  await click(await driver.centerOfText('button', 'Kit idea').catch(async () => { await button('Close design'); return driver.centerOfText('button', 'Kit idea'); }));
  await opened('Kit idea');
  await fileMenu('Review branch');
  await dialog('Review branch');
  await waitFor(`document.querySelectorAll('[data-change]').length === 2`, 'two changes');
  assert.equal(await evaluate(`document.querySelectorAll('[data-conflict]').length`), 1, 'the card changed in both designs');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.startsWith('Merge 2')).disabled`), true, 'a conflict needs a choice');
  await waitFor(`document.querySelectorAll('[role=dialog] figure canvas').length === 2`, 'before and after previews');
  await tidy('[role=dialog]', 'Review branch');
  await screenshot('review-01-conflict');
  await click(await driver.centerOfText('[data-conflict] [role=radio]', 'Kit idea'));
  await waitFor(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.startsWith('Merge 2'))?.disabled === false`, 'merge allowed');
  await buttonText('[role=dialog]', 'Merge 2');
  await closed();
  await opened('Kit');
  assert.ok(doc.nodes[card].fill.startsWith('#ff0000'), 'the chosen fill'); assert.equal(doc.nodes[other].width, 200);
  await press('z', PRIMARY, 'KeyZ');
  await commit('merge undone', (d) => d.nodes[card].fill.startsWith('#00aa00') && d.nodes[other].width === 120);
  await fileMenu('Version history');
  await waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Before merging')`, 'the state before the merge is a version');
  await press('Escape');
  await closed();
  pass('a branch is made from the current state, both designs change, the review shows two changes with previews and asks for a choice where both changed the same property; merging writes Kit, keeps a version and is one undo step (FD-COLLAB-0009)');

  // --- Keyboard shortcuts ------------------------------------------------------------------------------------
  await click(at(400, 400));
  await press('?', 2 | SHIFT, 'Slash');
  await dialog('Keyboard shortcuts');
  const listed = await evaluate(`document.querySelectorAll('[role=dialog] li').length`);
  assert.ok(listed > 60, `${listed} shortcuts`);
  await tidy('[role=dialog]', 'Keyboard shortcuts');
  await screenshot('review-02-shortcuts');
  await type('input[aria-label="Search shortcuts"]', 'comment');
  await waitFor(`document.querySelectorAll('[role=dialog] li').length < 5`, 'search');
  await press('Escape');
  await closed();
  pass(`Ctrl+Shift+? lists ${listed} keyboard actions for this platform with a search (FD-SHELL-0011)`);

  // --- Local library -----------------------------------------------------------------------------------------
  await selectRow(card);
  await press('k', PRIMARY | ALT, 'KeyK');
  await commit('component', (d) => d.nodes[card].kind === 'component');
  const name = doc.nodes[card].name;
  const publish = async (text, changes = '1 change') => {
    await tab('Assets');
    await buttonText('[aria-label="Libraries"]', 'Publish…');
    await dialog('Publish library');
    await waitFor(`!!document.querySelector('[aria-label="Changes to publish"]')`, 'changes');
    await type('input[aria-label="Version description"]', text);
    await tidy('[role=dialog]', 'Publish library');
    await screenshot(`review-03-publish-${text.replaceAll(' ', '-')}`);
    await buttonText('[role=dialog]', `Publish ${changes}`);
    await closed();
  };
  await publish('First version');
  await waitFor(`document.querySelector('[aria-label="Libraries"]').textContent.includes('Published as version 1')`, 'published');
  await button('Close design');
  await create('App');
  await tab('Assets');
  await waitFor(`!!document.querySelector('button[aria-label="Insert ${name}"]')`, 'library item');
  const empty = doc;
  await button(`Insert ${name}`);
  await commit('instance placed', (d) => Object.values(d.nodes).some((node) => node.kind === 'instance'));
  const instance = Object.keys(doc.nodes).find((id) => doc.nodes[id].kind === 'instance');
  assert.ok(doc.nodes[instance].fill.startsWith('#00aa00'));
  await screenshot('review-04-library');
  await press('z', PRIMARY, 'KeyZ');
  await commit('insert undone', (d) => Object.keys(d.nodes).length === Object.keys(empty.nodes).length);
  await press('z', PRIMARY | SHIFT, 'KeyZ');
  await commit('insert redone', (d) => Boolean(d.nodes[instance]));
  await tab('Layers');
  await selectRow(instance);
  await field('Width', 90, (d) => d.nodes[instance].width === 90);
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'Kit'));
  await opened('Kit');
  await tab('Layers');
  await selectRow(card);
  await field('Fill hex', '8800FF', (d) => d.nodes[card].fill?.startsWith('#8800ff'));
  await publish('Purple card');
  await waitFor(`document.querySelector('[aria-label="Libraries"]').textContent.includes('Published as version 2')`, 'published again');
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'App'));
  await opened('App');
  assert.ok(doc.nodes[instance].fill.startsWith('#00aa00'), 'nothing changes before the update is accepted');
  await tab('Assets');
  await waitFor(`document.querySelector('[data-library]')?.textContent.includes('Review 1 update')`, 'update offered');
  await buttonText('[aria-label="Libraries"]', 'Review 1 update');
  await dialog('Library update');
  await waitFor(`document.querySelectorAll('[role=dialog] figure canvas').length === 2`, 'update previews');
  await tidy('[role=dialog]', 'Library update');
  await screenshot('review-05-update');
  await buttonText('[role=dialog]', 'Update 1 item');
  await commit('library updated', (d) => d.nodes[instance].fill.startsWith('#8800ff'));
  assert.equal(doc.nodes[instance].width, 90, 'the change made to the instance stays');
  await press('z', PRIMARY, 'KeyZ');
  await commit('update undone', (d) => d.nodes[instance].fill.startsWith('#00aa00'));
  pass('a design is published as a local library, its component is placed in another design in one undo step, version 2 is offered, reviewed with previews and accepted; the instance keeps its own width and the update can be undone (FD-TOKEN-0009, FD-TOKEN-0010)');

  // --- A component set from a library, and taking the library back --------------------------------------------
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'Kit'));
  await opened('Kit');
  await tab('Layers');
  await selectRow(other);
  await press('k', PRIMARY | ALT, 'KeyK');
  // A rectangle becomes a component by way of a frame around it.
  await commit('second component', (d) => Object.values(d.nodes).filter((node) => node.kind === 'component').length === 2);
  await click(await center(`[data-layer-id="${card}"] button.flex-1`), { modifiers: PRIMARY });
  await buttonText('[aria-label="Selection"]', 'Combine as variants');
  await commit('variants', (d) => Object.values(d.nodes).some((node) => node.kind === 'componentSet'));
  const set = Object.values(doc.nodes).find((node) => node.kind === 'componentSet');
  const corner = set.children.map((id) => ({ id, ...doc.nodes[id] })).sort((a, b) => a.y - b.y || a.x - b.x)[0].id;
  await publish('As variants', '2 changes');
  await waitFor(`document.querySelector('[aria-label="Libraries"]').textContent.includes('Published as version 3')`, 'third version');
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'App'));
  await opened('App');
  await tab('Assets');
  await waitFor(`!!document.querySelector(${JSON.stringify(`button[aria-label="Insert ${set.name}"]`)})`, 'the set can be placed');
  const beforeSet = doc;
  await button(`Insert ${set.name}`);
  await commit('set placed', (d) => added(beforeSet, d).some((id) => d.nodes[id].kind === 'instance'));
  const variant = added(beforeSet, doc).find((id) => doc.nodes[id].kind === 'instance');
  assert.ok(doc.nodes[variant].componentId.endsWith(corner), 'a set is placed as the variant at its top left');
  assert.equal(doc.nodes[instance].width, 90);
  await waitFor(`!!document.querySelector('select[aria-label^="Variant "]')`, 'the variant can be changed');
  await screenshot('review-06-library-set');
  await press('z', PRIMARY, 'KeyZ');
  await commit('set undone', (d) => Object.keys(d.nodes).length === Object.keys(beforeSet.nodes).length);
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'Kit'));
  await opened('Kit');
  await tab('Assets');
  await buttonText('[aria-label="Libraries"]', 'Unpublish…');
  await dialog('Unpublish library');
  await tidy('[role=dialog]', 'Unpublish library');
  await screenshot('review-07-unpublish');
  await buttonText('[role=dialog]', 'Unpublish');
  await closed();
  await waitFor(`!document.querySelector('[aria-label="Libraries"]').textContent.includes('Published as version')`, 'unpublished');
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'App'));
  await opened('App');
  await tab('Assets');
  await waitFor(`document.querySelector('[data-library]')?.textContent.includes('This library was unpublished')`, 'the other design says so');
  assert.equal(doc.nodes[instance].width, 90, 'what the design took stays');
  pass('a component set of a library is placed as its top-left variant in one undo step and switches variants there; an unpublished library offers nothing more and what a design took from it stays (FD-TOKEN-0009)');

  // --- Comment pins ------------------------------------------------------------------------------------------
  await tab('Layers');
  const pinned = await draw('r', { x: 200, y: 200 }, { x: 320, y: 280 }, 'layer with a pin');
  const threads = async () => JSON.parse(await fs.readFile(path.join(folder, (await fs.readdir(folder)).find((name) => name.endsWith('--App.vfdesign.json.comments.json'))), 'utf8'));
  const pin = '[aria-label="Canvas comments"] button[aria-label^="Comment by"]';
  await press('c');
  await click(at(220, 240));
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Canvas comment'`, 'comment editor');
  await send('Input.insertText', { text: 'Round these corners' });
  await screenshot('review-06-new-comment');
  await press('Enter');
  await waitFor(`!!document.querySelector(${JSON.stringify(pin)})`, 'pin');
  let stored = await threads();
  let thread = (stored.threads ?? stored)[0];
  assert.deepEqual([thread.nodeId, thread.x, thread.y], [pinned, 20, 40]);
  const before = await box(pin);
  await button('Close comment');
  await press('v');
  await selectRow(pinned);
  await field('X', 260, (d) => d.nodes[pinned].x === 260);
  await waitFor(`Math.abs(document.querySelector(${JSON.stringify(pin)}).getBoundingClientRect().x - ${before.x + 60}) < 1.5`, 'the pin follows its layer');
  const here = await box(pin);
  await drag({ x: here.x + 14, y: here.y + 14 }, { x: here.x + 14 + 150, y: here.y + 14 + 120 });
  await delay(400);
  stored = await threads();
  thread = (stored.threads ?? stored)[0];
  assert.deepEqual([thread.nodeId, thread.x, thread.y], [undefined, 430, 360], 'dropped on the page');
  const point = await center(pin);
  await click(point);
  await waitFor(`!!document.querySelector('[role=dialog][aria-label="Comment"]')`, 'thread');
  await tidy('[role=dialog][aria-label="Comment"]', 'Comment');
  await screenshot('review-07-thread');
  await button('Resolve thread');
  await waitFor(`!!document.querySelector('button[aria-label="Reopen thread"]')`, 'resolved');
  await button('Close comment');
  await waitFor(`!document.querySelector(${JSON.stringify(pin)})`, 'resolved pin hides');
  await tab('Comments');
  await click(await center('input[aria-label="Show resolved"]'));
  await waitFor(`!!document.querySelector(${JSON.stringify(pin)})`, 'resolved pin shown');
  await click(at(40, 420));
  await press('C', SHIFT, 'KeyC');
  await waitFor(`!document.querySelector(${JSON.stringify(pin)})`, 'Shift+C hides pins');
  await press('C', SHIFT, 'KeyC');
  await waitFor(`!!document.querySelector(${JSON.stringify(pin)})`, 'Shift+C shows pins');
  pass('the Comment tool pins a thread to a layer, the pin follows the layer, can be dragged to the page, opens its thread, hides when resolved and toggles with Shift+C (FD-COLLAB-0001)');

  // --- Vector networks ---------------------------------------------------------------------------------------
  await tab('Layers');
  const start = doc;
  await press('p');
  for (const [x, y] of [[20, 340], [80, 340], [140, 340]]) { await click(at(x, y)); await delay(120); }
  await press('Enter');
  await commit('path', (d) => added(start, d).length === 1);
  const net = added(start, doc)[0];
  await field('Stroke width', 4, (d) => d.nodes[net].strokeWidth === 4);
  await click(at(400, 60));
  await selectRow(net);
  await evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').focus()`);
  await press('Enter');
  await press('p');
  await click(at(80, 340));
  await delay(150);
  await click(at(80, 400));
  await commit('branch', (d) => d.nodes[net].branches?.[0]?.points.length === 1);
  assert.deepEqual(doc.nodes[net].branches.map(({ from, to }) => [from, to]), [[1, undefined]]);
  await click(at(140, 340));
  await commit('joined', (d) => d.nodes[net].branches?.[0]?.to === 2);
  assert.equal(doc.nodes[net].height, 60, 'the box grows around the branch');
  await screenshot('review-08-network');
  await press('Escape');
  await press('v');
  // The branch is painted and can be clicked.
  await click(at(400, 60));
  const painted = await pixel(80, 370);
  const beside = await pixel(60, 380);
  assert.notDeepEqual(painted, beside, 'the branch is painted');
  await click(at(80, 370));
  await waitFor(`document.querySelector('[data-layer-id="${net}"]')?.getAttribute('aria-selected') === 'true'`, 'a click on a branch selects the vector');
  // Moving the shared anchor moves every segment that meets there.
  await driver.doubleClick(at(80, 370));
  await delay(200);
  await drag(at(80, 340), at(80, 320));
  await commit('shared anchor moved', (d) => d.nodes[net].height === 80);
  assert.equal(doc.nodes[net].path[1].y, 0);
  assert.equal(doc.nodes[net].branches[0].from, 1);
  await press('z', PRIMARY, 'KeyZ');
  await commit('move undone', (d) => d.nodes[net].height === 60);
  const kept = doc.nodes[net];
  await press('Escape');
  await button('Close design');
  await click(await driver.centerOfText('aside button', 'App'));
  await opened('App');
  assert.deepEqual(doc.nodes[net].branches, kept.branches, 'the network survives reopening');
  // Exports draw the branch.
  await selectRow(net);
  await exportAs('SVG', 'Export Vector');
  assert.match((await downloaded('Vector.svg')).toString(), /M60 0L60 60L120 0/, 'the branch is in the SVG');
  await exportAs('PDF', 'Export Vector');
  const raw = (await downloaded('Vector.pdf')).toString('latin1');
  const pdf = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((match) => { try { return inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { return ''; } }).join('\n');
  assert.match(pdf.replace(/\s+/g, ' '), /60 0 m 60 60 l 120 0 l/, 'and in the PDF');
  // Removing the branch's own anchor leaves the direct segment between the anchors it joined.
  await selectRow(net);
  await evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').focus()`);
  await press('Enter');
  await click(at(80, 400));
  await press('Backspace');
  await commit('branch point removed', (d) => d.nodes[net].branches[0].points.length === 0);
  assert.deepEqual([doc.nodes[net].branches[0].from, doc.nodes[net].branches[0].to], [1, 2]);
  pass('the Pen starts a new segment at an existing point and joins another one; the branch is painted, hit, moves with the shared point, survives undo and reopening, is in SVG and PDF exports, and removing its point keeps the connection (FD-VEC-0009)');
});
if (process.exitCode) process.exit(process.exitCode);
