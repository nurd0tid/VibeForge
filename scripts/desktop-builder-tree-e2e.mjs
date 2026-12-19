// Widget tree usability on a deep, real project: the converted finance app (17 levels, ~480 widgets).
// Usage: start `pnpm dev`, then
//   node scripts/desktop-builder-tree-e2e.mjs [screenshot-directory]
// Copies the evidence project into a temporary folder (the evidence is never written), opens it in the
// Electron workspace and checks: full labels (no clipping) with sideways scrolling, revealing a deep
// selected row in both directions, keyboard navigation, search, collapse/expand all, and a resizable,
// persisted side panel.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const source = path.resolve('docs/overview/evidence/acceptance/builder-finance-semantic/project/finance_app');
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-tree-e2e-'));
const project = path.join(workspace, 'finance_app');
await fs.mkdir(path.join(project, '.vibeforge', 'builder'), { recursive: true });
await fs.copyFile(path.join(source, 'pubspec.yaml'), path.join(project, 'pubspec.yaml'));
// The portable finance evidence intentionally contains generated Dart, not the ignored Builder
// working document. Recreate the deep fixture from the shared model instead of assuming an
// ignored .vibeforge file was committed with the evidence bundle.
const fixture = spawnSync(process.execPath, ['--experimental-strip-types', path.resolve('scripts/builder-tree-fixture.ts'), project], { encoding: 'utf8' });
if (fixture.status !== 0) throw new Error(`Could not create the deep Builder fixture\n${fixture.stdout}\n${fixture.stderr}`);
const doc = JSON.parse(await fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8'));
const home = doc.pages.find((page) => page.id === doc.startPageId) ?? doc.pages[0];
let deepest = { id: home.rootId, depth: 0 };
const walk = (id, depth) => { if (depth > deepest.depth) deepest = { id, depth }; for (const child of doc.widgets[id].children) walk(child, depth + 1); };
walk(home.rootId, 0);
assert.ok(deepest.depth >= 12, `the fixture must be deep (got ${deepest.depth})`);

await journeys('Widget tree', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, screenshot } = driver;
  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]') || !!document.querySelector('[aria-label="Widget tree panel"]')`, 'Flutter Builder');
  await click(await center('[aria-label="Widget tree panel"]'));
  await waitFor(`document.querySelectorAll('[role="tree"][aria-label="Widget tree"] [role="treeitem"]').length > 100`, 'deep tree rendered');
  const rows = await evaluate(`document.querySelectorAll('[role="tree"][aria-label="Widget tree"] [role="treeitem"]').length`);

  // Every label is shown in full: no row clips its text; the tree scrolls sideways instead.
  const clipped = await evaluate(`[...document.querySelectorAll('[role="tree"][aria-label="Widget tree"] button[data-row-label]')].filter((b) => b.scrollWidth > b.clientWidth + 1).length`);
  assert.equal(clipped, 0, 'no row label is clipped');
  const scroll = await evaluate(`(() => { const t = document.querySelector('[data-tree-scroll]'); return { sw: t.scrollWidth, cw: t.clientWidth }; })()`);
  assert.ok(scroll.sw > scroll.cw, `deep rows make the tree scroll sideways (${scroll.sw} > ${scroll.cw})`);
  const titled = await evaluate(`[...document.querySelectorAll('[role="tree"][aria-label="Widget tree"] [role="treeitem"]')].every((li) => li.title && li.title.length > 0)`);
  assert.equal(titled, true, 'every row has its full label as a tooltip');
  pass(`a ${rows}-row tree, ${deepest.depth} levels deep, shows every label in full and scrolls sideways (${scroll.sw}px content in ${scroll.cw}px)`);

  // Selecting the deepest widget on the canvas reveals its row, scrolling down and sideways.
  await evaluate(`document.querySelector('[data-tree-scroll]').scrollTo(0, 0)`);
  await click(await center(`[data-widget-id="${deepest.id}"]`));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow === ${JSON.stringify(deepest.id)}`, 'deep row selected');
  await waitFor(`(() => { const t = document.querySelector('[data-tree-scroll]').getBoundingClientRect(); const r = document.querySelector('[role="treeitem"][aria-selected="true"] button[data-row-label]').getBoundingClientRect(); return r.left >= t.left - 1 && r.left < t.right - 40 && r.top >= t.top - 1 && r.bottom <= t.bottom + 1; })()`, 'deep row revealed in both directions');
  const tools = await evaluate(`(() => { const t = document.querySelector('[data-tree-scroll]').getBoundingClientRect(); const b = document.querySelector('[role="treeitem"][aria-selected="true"] [aria-label="Delete widget"]').getBoundingClientRect(); return { right: b.right, inside: b.left >= t.left && b.right <= t.right + 1 }; })()`);
  assert.equal(tools.inside, true, 'the selected row tools stay in view');
  // The path bar names every ancestor; choosing one selects it.
  const crumbs = await evaluate(`[...document.querySelectorAll('nav[aria-label="Selected widget path"] button')].map((b) => b.textContent)`);
  assert.equal(crumbs.length, deepest.depth + 1, 'the path lists the page root down to the selection');
  await screenshot('tree-deep-selected');
  pass('clicking the deepest widget on the canvas reveals its row down and sideways, with the row tools still in view');

  // Keyboard: Left goes to the parent, Up/Down move through rows; the selection stays revealed.
  await click(await center('[role="treeitem"][aria-selected="true"] button[data-row-label]'));
  const parent = await evaluate(`(() => { const d = ${JSON.stringify(doc.widgets)}; return Object.keys(d).find((id) => d[id].children.includes(${JSON.stringify(deepest.id)})); })()`);
  await press('ArrowLeft');
  if (await evaluate(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow`) !== parent) await press('ArrowLeft');
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow === ${JSON.stringify(parent)}`, 'parent selected by keyboard');
  await press('ArrowUp');
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow !== ${JSON.stringify(parent)}`, 'previous row selected');
  const target = await evaluate(`document.querySelectorAll('nav[aria-label="Selected widget path"] button')[2].textContent`);
  await click(await centerOfText('nav[aria-label="Selected widget path"] button', target));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"] button[data-row-label]')?.textContent.startsWith(${JSON.stringify(target)})`, 'path selects an ancestor');
  pass('arrow keys move to the parent and through rows; the path bar selects an ancestor');

  // Collapse all, then search finds a deep row with its ancestors; clearing the search restores the tree.
  await click(await center('[aria-label="Collapse all"]'));
  await waitFor(`document.querySelectorAll('[role="tree"][aria-label="Widget tree"] [role="treeitem"]').length < 10`, 'collapsed');
  const name = await evaluate(`document.querySelector('[data-widget-row=${JSON.stringify(deepest.id)}]')?.title ?? null`);
  await click(await center('[aria-label="Search widget tree"]'));
  const term = doc.widgets[deepest.id].name ?? (doc.widgets[deepest.id].props.text ? String(doc.widgets[deepest.id].props.text).slice(0, 8) : doc.widgets[deepest.id].type);
  await type(term);
  await waitFor(`!!document.querySelector('[data-widget-row=${JSON.stringify(deepest.id)}]')`, 'search shows the deep row');
  await driver.replaceFocused('');
  await click(await center('[aria-label="Expand all"]'));
  await waitFor(`document.querySelectorAll('[role="tree"][aria-label="Widget tree"] [role="treeitem"]').length === ${rows}`, 'expanded');
  pass(`collapse all, search for "${term}" through collapsed ancestors, and expand all${name ? '' : ''}`);

  // The side panel resizes by drag and keyboard, within limits, and keeps its width after a reload.
  const width = () => evaluate(`Math.round(document.querySelector('aside[aria-label="Pages and widgets"]').getBoundingClientRect().width)`);
  const before = await width();
  const handle = await center('[role="separator"][aria-label="Resize side panel"]');
  await driver.drag(handle, { x: handle.x + 160, y: handle.y });
  const dragged = await width();
  assert.ok(Math.abs(dragged - before - 160) <= 4, `dragging widened the panel (${before} → ${dragged})`);
  await click(await center('[role="separator"][aria-label="Resize side panel"]'));
  await press('End');
  assert.equal(await width(), 640, 'End goes to the maximum');
  await press('ArrowLeft');
  assert.equal(await width(), 624, 'Left arrow narrows by 16px');
  const wider = await evaluate(`(() => { const t = document.querySelector('[data-tree-scroll]'); return t.scrollWidth - t.clientWidth; })()`);
  assert.ok(wider < scroll.sw - scroll.cw, 'a wider panel needs less sideways scrolling');
  await screenshot('tree-wide-panel');
  await driver.open('/flutter-builder', `!!document.querySelector('aside[aria-label="Pages and widgets"]')`, 'Flutter Builder again');
  await waitFor(`Math.round(document.querySelector('aside[aria-label="Pages and widgets"]').getBoundingClientRect().width) === 624`, 'width kept after reload');
  await click(await center('[role="separator"][aria-label="Resize side panel"]'));
  await press('Home');
  assert.equal(await width(), 256, 'Home goes to the minimum');
  await driver.doubleClick(await center('[role="separator"][aria-label="Resize side panel"]'));
  assert.equal(await width(), 304, 'double-click resets');
  pass('the side panel resizes by drag and keyboard between 256 and 640px, keeps its width after a reload, and resets on double-click');
}, () => fs.rm(workspace, { recursive: true, force: true }));
