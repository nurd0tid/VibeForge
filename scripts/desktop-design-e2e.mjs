// End-to-end Design Studio check against a real Electron window.
// Usage: start `pnpm dev`, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-e2e.mjs [screenshot-directory]
// Uses a disposable project and an isolated Electron profile. Input goes through
// Chrome DevTools Protocol mouse and keyboard events; assertions read the saved file.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace, mac } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-e2e-project-'));

async function savedDocument() {
  const folder = path.join(project, '.vibeforge', 'design');
  const [file] = (await fs.readdir(folder)).filter((name) => name.endsWith('.vfdesign.json'));
  return JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
}
async function waitForDocument(predicate, label) {
  const started = Date.now();
  let last;
  while (Date.now() - started < 15000) {
    last = await savedDocument().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(100);
  }
  throw new Error(`Saved document did not reach: ${label}\n${JSON.stringify(last)}`);
}
async function savedNamed(name) {
  const folder = path.join(project, '.vibeforge', 'design');
  for (const file of (await fs.readdir(folder)).filter((entry) => entry.endsWith('.vfdesign.json'))) {
    const document = JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
    if (document.name === name) return document;
  }
}
async function waitForNamed(name, predicate, label) {
  const started = Date.now();
  let last;
  while (Date.now() - started < 15000) {
    last = await savedNamed(name).catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(100);
  }
  throw new Error(`Saved ${name} did not reach: ${label}\n${JSON.stringify(last)}`);
}
const byName = (document, name) => Object.entries(document.nodes).find(([, node]) => node.name === name);

await journeys('Design Studio', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, mouse, click, doubleClick, drag, press, replaceFocused, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');

  // Create a document.
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'E2E Board' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  pass('create a design document from the project');

  // Draw with the R shortcut.
  await click(at(-20, -20));
  await press('r');
  await waitFor(`document.querySelector('[aria-label="Rectangle"]')?.getAttribute('aria-pressed') === 'true'`, 'rectangle tool');
  await drag(at(100, 100), at(300, 220));
  let doc = await waitForDocument((d) => Object.keys(d.nodes).length === 1, 'one rectangle');
  const [rectId, rect] = Object.entries(doc.nodes)[0];
  assert.deepEqual([rect.kind, rect.x, rect.y, rect.width, rect.height], ['rectangle', 100, 100, 200, 120]);
  await idle();
  pass('tool shortcut R and drag-to-draw a rectangle');

  // Duplicate, undo, redo, undo.
  await press('d', PRIMARY);
  doc = await waitForDocument((d) => Object.keys(d.nodes).length === 2, 'duplicate');
  assert.ok(byName(doc, 'Rectangle copy'));
  assert.deepEqual(doc.pages[0].children[0], rectId);
  await idle();
  await press('z', PRIMARY);
  doc = await waitForDocument((d) => Object.keys(d.nodes).length === 1, 'undo duplicate');
  await idle();
  await press('z', PRIMARY | SHIFT);
  doc = await waitForDocument((d) => Object.keys(d.nodes).length === 2, 'redo duplicate');
  await idle();
  const redoRevision = doc.revision;
  await click(await center('[aria-label="Undo"]'));
  doc = await waitForDocument((d) => Object.keys(d.nodes).length === 1 && d.revision === redoRevision + 1, 'undo from toolbar');
  await idle();
  pass(`duplicate with ${mac ? 'Cmd' : 'Ctrl'}+D, undo, redo and toolbar undo as new saved revisions`);

  // Select and resize with the right edge handle.
  await click(at(200, 160));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes('Rectangle')`, 'selection');
  await drag(at(300, 160), at(360, 160));
  doc = await waitForDocument((d) => d.nodes[rectId].width === 260, 'resize');
  assert.equal(doc.nodes[rectId].x, 100);
  await idle();
  pass('resize from the right edge handle keeps the left edge');

  // Rotate with Shift snapping from outside the top-right corner (center 230,160).
  await drag(at(368, 92), at(230 + 68, 160 + 138), SHIFT);
  doc = await waitForDocument((d) => d.nodes[rectId].rotation !== undefined, 'rotation');
  assert.equal(doc.nodes[rectId].rotation, 90);
  await idle();
  pass('rotate outside a corner with Shift snapping to 90°');

  // Inspector opacity and corner radius.
  await click(await center('input[aria-label="Opacity %"]'));
  await replaceFocused('50');
  await press('Enter');
  doc = await waitForDocument((d) => d.nodes[rectId].opacity === 0.5, 'opacity');
  await idle();
  await click(await center('input[aria-label="Corner radius"]'));
  await replaceFocused('12');
  await press('Enter');
  doc = await waitForDocument((d) => d.nodes[rectId].cornerRadius === 12, 'corner radius');
  await idle();
  pass('inspector opacity and corner radius persist');

  // Hide and show from the layer row.
  await click(await center('[aria-label="Hide Rectangle"]'));
  doc = await waitForDocument((d) => d.nodes[rectId].visible === false, 'hidden');
  await idle();
  await click(await center('[aria-label="Show Rectangle"]'));
  doc = await waitForDocument((d) => d.nodes[rectId].visible === undefined, 'shown');
  await idle();
  pass('hide and show a layer from the layer list');

  // Draw an ellipse to the right, then bring the rectangle forward.
  await press('o');
  await drag(at(420, 120), at(520, 220));
  doc = await waitForDocument((d) => Object.keys(d.nodes).length === 2, 'ellipse');
  const [ellipseId] = byName(doc, 'Ellipse');
  assert.deepEqual(doc.pages[0].children, [rectId, ellipseId]);
  await idle();
  await click(await center('[role="treeitem"]:last-child button.flex-1'));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.includes('Rectangle')`, 'rectangle selected in layers');
  await press(']', PRIMARY, 'BracketRight');
  doc = await waitForDocument((d) => d.pages[0].children[0] === ellipseId, 'bring forward');
  await idle();
  pass(`${mac ? 'Cmd' : 'Ctrl'}+] brings a layer forward`);

  // Canvas context menu on the ellipse: Bring to front.
  await click(at(500, 200), { button: 'right' });
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.includes('Bring to front'))`, 'canvas context menu');
  await screenshot('design-context-menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.startsWith('Bring to front')).click()`);
  doc = await waitForDocument((d) => d.pages[0].children.at(-1) === ellipseId, 'bring to front');
  await idle();
  pass('right-click selects the layer under the pointer and the context menu reorders it');

  // Pages: add, rename by double-click, reorder from the page menu.
  await click(await center('[aria-label="Add page"]'));
  doc = await waitForDocument((d) => d.pages.length === 2, 'second page');
  await idle();
  const pageButton = `[aria-label="Pages"] li:nth-child(2) button`;
  await doubleClick(await center(pageButton));
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Page name'`, 'page rename field');
  await replaceFocused('Archive');
  await press('Enter');
  doc = await waitForDocument((d) => d.pages[1].name === 'Archive', 'rename page');
  await idle();
  await click(await center(pageButton), { button: 'right' });
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent === 'Move page up')`, 'page menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Move page up').click()`);
  doc = await waitForDocument((d) => d.pages[0].name === 'Archive', 'reorder page');
  await idle();
  pass('add a page, rename it by double-click and move it up from its menu');

  // Move the ellipse to the Archive page from its layer menu.
  await click(await center(`[aria-label="Pages"] li:nth-child(2) button`));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].length === 2`, 'page 1 layers');
  const ellipseRow = await evaluate(`(() => { const row = [...document.querySelectorAll('[role="treeitem"] button.flex-1')].find((b) => b.textContent.includes('Ellipse')); const r = row.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await click(ellipseRow, { button: 'right' });
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.includes('Move to page'))`, 'layer menu');
  // The menu may still be moving into place, so the entry is measured again until its submenu opens.
  const opened = `[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent === 'Archive')`;
  for (let attempt = 0; attempt < 20 && !await evaluate(opened); attempt++) {
    const submenu = await evaluate(`(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent.includes('Move to page')); const r = item.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await mouse('mouseMoved', { x: submenu.x + attempt % 2 * 4, y: submenu.y }, { button: 'none' });
    await evaluate('new Promise((done) => setTimeout(done, 250))');
  }
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent === 'Archive')`, 'page submenu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Archive').click()`);
  doc = await waitForDocument((d) => d.pages[0].children.includes(ellipseId), 'move to page');
  assert.equal(doc.nodes[ellipseId].x, 420);
  await idle();
  pass('move a layer to another page and keep its absolute position');

  // Text: place, edit inline, lock, and confirm Delete is refused.
  await press('t');
  await click(at(100, 400));
  doc = await waitForDocument((d) => Object.values(d.nodes).some((node) => node.kind === 'text'), 'text layer');
  const [textId] = Object.entries(doc.nodes).find(([, node]) => node.kind === 'text');
  await idle();
  await doubleClick(at(120, 415));
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Edit text layer'`, 'inline text editor');
  await replaceFocused('Hello design');
  await press('Escape');
  doc = await waitForDocument((d) => d.nodes[textId].text === 'Hello design', 'inline text');
  await idle();
  await press('l', PRIMARY | SHIFT);
  doc = await waitForDocument((d) => d.nodes[textId].locked === true, 'lock');
  await idle();
  await press('Backspace');
  await delay(500);
  assert.ok((await savedDocument()).nodes[textId], 'a locked layer must not be deleted');
  await press('ArrowRight', SHIFT);
  await delay(300);
  assert.equal((await savedDocument()).nodes[textId].x, 100, 'a locked layer must not be nudged');
  await press('l', PRIMARY | SHIFT);
  doc = await waitForDocument((d) => !d.nodes[textId].locked, 'unlock');
  await idle();
  await press('ArrowRight', SHIFT);
  doc = await waitForDocument((d) => d.nodes[textId].x === 110, 'nudge');
  await idle();
  await screenshot('design-editor');
  pass('inline text editing, lock refusing delete and nudge, then Shift+Arrow nudge after unlock');

  // Multi-selection on a fresh page: Shift-click, align, marquee, group move, select all and delete.
  await click(await center('[aria-label="Add page"]'));
  doc = await waitForDocument((d) => d.pages.length === 3, 'third page');
  await idle();
  const shapes = [[100, 100, 160, 140], [220, 150, 260, 170], [400, 80, 480, 120]];
  for (const [x1, y1, x2, y2] of shapes) {
    await press('r');
    await drag(at(x1, y1), at(x2, y2));
    const count = shapes.indexOf(shapes.find((entry) => entry[0] === x1)) + 1;
    doc = await waitForDocument((d) => d.pages[2].children.length === count, `shape ${count}`);
    await idle();
  }
  const [first, second, third] = doc.pages[2].children;
  const selectedRows = () => evaluate(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length`);
  await click(at(130, 120));
  await click(at(240, 160), { modifiers: SHIFT });
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2`, 'two selected');
  await waitFor(`document.querySelector('[aria-live="polite"]:not(header *)')?.textContent === '2 layers selected' || [...document.querySelectorAll('p')].some((p) => p.textContent === '2 layers selected')`, 'selection count');
  await press('a', ALT, 'KeyA');
  doc = await waitForDocument((d) => d.nodes[second].x === 100, 'align left');
  assert.equal(doc.nodes[first].x, 100);
  await idle();
  pass(`Shift-click adds to the selection and ${mac ? 'Option' : 'Alt'}+A aligns the layers' left edges`);

  await drag(at(40, 40), at(500, 200));
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 3`, 'marquee selection');
  await click(await center('[aria-label="Align top"]'));
  doc = await waitForDocument((d) => [first, second, third].every((id) => d.nodes[id].y === 80), 'align top');
  await idle();
  await drag(at(130, 100), at(180, 130));
  doc = await waitForDocument((d) => d.nodes[first].x === 150 && d.nodes[second].x === 150 && d.nodes[third].x === 450, 'group move');
  assert.deepEqual([first, second, third].map((id) => doc.nodes[id].y), [110, 110, 110]);
  await idle();
  await screenshot('design-multi-select');
  pass('marquee selects three layers, the Align top button aligns them and dragging moves them together');

  await click(at(470, 120));
  assert.equal(await selectedRows(), 1);
  await press('a', PRIMARY);
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 3`, 'select all');
  await press('Backspace');
  doc = await waitForDocument((d) => d.pages[2].children.length === 0, 'delete selection');
  await idle();
  await press('z', PRIMARY);
  doc = await waitForDocument((d) => d.pages[2].children.length === 3, 'undo delete');
  await idle();
  pass(`${mac ? 'Cmd' : 'Ctrl'}+A selects all layers, Backspace deletes them in one step and one undo restores them`);

  // Group two layers, select through the group, move it, deep-select a child, then ungroup.
  const selectedName = () => evaluate(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((row) => row.textContent.trim()).join('|')`);
  await click(at(200, 140));
  await click(at(170, 120), { modifiers: SHIFT });
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2`, 'two layers for grouping');
  await press('g', PRIMARY);
  doc = await waitForDocument((d) => Object.values(d.nodes).some((n) => n.kind === 'group'), 'group');
  const [groupId, group] = Object.entries(doc.nodes).find(([, n]) => n.kind === 'group');
  assert.deepEqual(group.children, [first, second]);
  assert.deepEqual([group.x, group.y, group.width, group.height], [150, 110, 60, 40]);
  assert.deepEqual(doc.pages[2].children, [groupId, third]);
  await idle();
  await click(at(300, 320));
  await click(at(200, 140));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((r) => r.textContent.trim()).join('|') === 'Group'`, 'click selects the group');
  await drag(at(200, 140), at(220, 150));
  doc = await waitForDocument((d) => d.nodes[groupId]?.x === 170 && d.nodes[groupId].y === 120, 'group move');
  assert.deepEqual([doc.nodes[first].x, doc.nodes[first].y], [0, 0]);
  await idle();
  await click(at(220, 150), { modifiers: PRIMARY });
  await waitFor(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((r) => r.textContent.trim()).join('|') === 'Rectangle'`, 'deep select');
  await press('Escape');
  await waitFor(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((r) => r.textContent.trim()).join('|') === 'Group'`, 'Escape selects the group');
  await screenshot('design-group');
  await press('g', PRIMARY | SHIFT);
  doc = await waitForDocument((d) => !d.nodes[groupId], 'ungroup');
  assert.deepEqual(doc.pages[2].children, [first, second, third]);
  assert.deepEqual([doc.nodes[first].x, doc.nodes[first].y, doc.nodes[second].x], [170, 120, 170]);
  assert.equal(await selectedName(), 'Rectangle|Rectangle');
  await idle();
  pass(`${mac ? 'Cmd' : 'Ctrl'}+G groups, a click selects the group and moves it, ${mac ? 'Cmd' : 'Ctrl'}-click selects inside, ${mac ? 'Shift+Cmd' : 'Shift+Ctrl'}+G ungroups in place`);

  // Draw a frame, draw a shape that starts inside it, and confirm clipping limits rendering and hit testing.
  await press('f');
  await drag(at(100, 300), at(300, 400));
  doc = await waitForDocument((d) => Object.values(d.nodes).some((n) => n.kind === 'frame' && n.y === 300), 'frame');
  const [frameId, frameNode] = Object.entries(doc.nodes).find(([, n]) => n.kind === 'frame' && n.y === 300);
  assert.equal(frameNode.clipsContent, true, 'new frames clip their content');
  await idle();
  await press('r');
  await drag(at(250, 350), at(350, 380));
  doc = await waitForDocument((d) => d.nodes[frameId].children?.length === 1, 'child drawn into the frame');
  const clippedId = doc.nodes[frameId].children[0];
  assert.deepEqual([doc.nodes[clippedId].x, doc.nodes[clippedId].y, doc.nodes[clippedId].width], [150, 50, 100]);
  await idle();
  await click(at(330, 365));
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 0`, 'clipped area is not hit');
  await click(at(270, 365));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((r) => r.textContent.trim()).join('|') === 'Rectangle'`, 'visible part selects the child');
  await screenshot('design-clip');
  await click(at(120, 320));
  await waitFor(`!!document.querySelector('input[aria-label="Clip content"]')`, 'frame inspector');
  await click(await center('input[aria-label="Clip content"]'));
  doc = await waitForDocument((d) => !d.nodes[frameId].clipsContent, 'clip off');
  await idle();
  await click(at(330, 365));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((r) => r.textContent.trim()).join('|') === 'Rectangle'`, 'unclipped overflow is hit');
  pass('new frames clip content; a shape drawn inside a frame becomes its child; clipping limits hits until Clip content is turned off');

  // Frame selection wraps two siblings in a fitted frame; undo restores the page hierarchy.
  await click(at(200, 150));
  await click(at(180, 125), { modifiers: SHIFT });
  await waitFor(`document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2`, 'two layers to frame');
  const beforeFrame = (await savedDocument()).pages[2].children;
  await press('g', PRIMARY | ALT, 'KeyG');
  doc = await waitForDocument((d) => d.pages[2].children.length === beforeFrame.length - 1, 'frame selection');
  const wrapper = doc.pages[2].children.find((id) => !beforeFrame.includes(id));
  assert.deepEqual([doc.nodes[wrapper].kind, doc.nodes[wrapper].x, doc.nodes[wrapper].y, doc.nodes[wrapper].width, doc.nodes[wrapper].height], ['frame', 170, 120, 60, 40]);
  assert.deepEqual(doc.nodes[wrapper].children, [first, second]);
  assert.deepEqual([doc.nodes[second].x, doc.nodes[second].y], [0, 0]);
  await idle();
  await press('z', PRIMARY);
  doc = await waitForDocument((d) => d.pages[2].children.join() === beforeFrame.join(), 'undo frame selection');
  await idle();
  pass(`${mac ? 'Option+Cmd' : 'Alt+Ctrl'}+G frames the selection at its bounds without moving it, and undo restores the hierarchy`);

  // Drag a layer into a frame in the layer list, then back out above the frame; canvas positions hold.
  const rowBox = (id) => evaluate(`(() => { const r = document.querySelector('[data-layer-id="${id}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, top: r.top, bottom: r.bottom, y: r.y + r.height / 2 }; })()`);
  let source = await rowBox(third);
  let target = await rowBox(frameId);
  await drag({ x: source.x, y: source.y }, { x: target.x, y: target.y });
  doc = await waitForDocument((d) => d.nodes[frameId].children.includes(third), 'drop inside the frame');
  assert.deepEqual(doc.nodes[frameId].children, [clippedId, third]);
  assert.deepEqual([doc.nodes[third].x, doc.nodes[third].y], [350, -190]);
  await idle();
  source = await rowBox(third);
  target = await rowBox(frameId);
  await drag({ x: source.x, y: source.y }, { x: target.x, y: target.top + 2 });
  doc = await waitForDocument((d) => d.pages[2].children.at(-1) === third, 'drop above the frame');
  assert.deepEqual(doc.pages[2].children, [first, second, frameId, third]);
  assert.deepEqual([doc.nodes[third].x, doc.nodes[third].y], [450, 110]);
  assert.equal(await selectedName(), 'Rectangle');
  await idle();
  pass('dragging a layer row into a frame reparents it and dragging it above the frame restores it, keeping its canvas position');

  // Reopen from the document list after leaving the route.
  const revision = doc.revision;
  const openRows = await evaluate(`document.querySelectorAll('[role="treeitem"]').length`);
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/' });
  await delay(1000);
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/design' });
  await waitFor(`[...document.querySelectorAll('aside button')].some((b) => b.textContent === 'E2E Board')`, 'document list');
  await evaluate(`[...document.querySelectorAll('aside button')].find((b) => b.textContent === 'E2E Board').click()`);
  // It opens on the page left open. The first page is now Archive (the ellipse); Page 1 holds the rectangle and text.
  await waitFor(`document.querySelectorAll('[role="treeitem"]').length === ${openRows}`, 'reopened on the last page');
  await click(await center(`[aria-label="Pages"] li:nth-child(1) button`));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].map((row) => row.textContent).join() === 'Ellipse'`, 'reopened Archive layers');
  await click(await center(`[aria-label="Pages"] li:nth-child(2) button`));
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].length === 2`, 'reopened Page 1 layers');
  const reopened = await savedDocument();
  assert.equal(reopened.revision, revision);
  assert.deepEqual(reopened.pages.map((page) => page.name), ['Archive', 'Page 1', 'Page 3']);
  pass('leave and reopen the document with pages and layers intact');

  // An open design owns the window: no app sidebar or status bar until asked for; closing returns to the home.
  assert.equal(await evaluate(`!!document.querySelector('aside nav a[href="/dashboard"]')`), false);
  await click(await center('[aria-label="Show app navigation"]'));
  await waitFor(`!!document.querySelector('aside nav a[href="/dashboard"]')`, 'navigation on request');
  await click(await center('[aria-label="Close navigation"]'));
  await waitFor(`!document.querySelector('aside nav a[href="/dashboard"]')`, 'navigation dismissed');
  await press('\\', PRIMARY, 'Backslash');
  await waitFor(`!document.querySelector('[aria-label="Pages and layers"]') && !document.querySelector('[aria-label="Design properties"]')`, 'panels hidden');
  await press('\\', PRIMARY, 'Backslash');
  await waitFor(`!!document.querySelector('[aria-label="Pages and layers"]') && !!document.querySelector('[aria-label="Design properties"]')`, 'panels shown');
  await click(await center('[aria-label="Shape tools"]'));
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.startsWith('Ellipse'))`, 'shape tool menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.startsWith('Ellipse')).click(), true`);
  await waitFor(`document.querySelector('[aria-label="Ellipse"]')?.getAttribute('aria-pressed') === 'true' && !document.querySelector('[aria-label="Rectangle"]')`, 'ellipse shown in its family slot');
  await press('v');
  await screenshot('design-immersive');
  await click(await center('[aria-label="Close design"]'));
  await waitFor(`!!document.querySelector('[aria-label="Design home"]') && !!document.querySelector('aside nav a[href="/dashboard"]')`, 'home with navigation');
  pass('an open design hides the app navigation and status bar until asked for, Cmd+\\ hides and shows the panels, a tool family menu switches its slot to Ellipse, and closing returns to the design home');

  // Reference editor states 01–03 and the shape, region, page and zoom tools, in a fresh document.
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Shapes' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && document.querySelector('header')?.textContent.includes('Shapes')`, 'blank canvas');
  await waitFor(`!!document.querySelector('[aria-label="Page properties"]') && !!document.querySelector('[aria-label^="Zoom 100%"]')`, 'page properties and zoom in the panel header');
  await screenshot('01-design-blank');
  const sheet = await box('canvas[aria-label="Design canvas"]');
  const on = (x, y) => ({ x: sheet.x + 44 + x, y: sheet.y + 44 + y });
  await click(on(-20, -20));
  await press('l');
  await waitFor(`document.querySelector('[aria-label="Line"]')?.getAttribute('aria-pressed') === 'true'`, 'line tool');
  await drag(on(100, 300), on(260, 420), SHIFT);
  let board = await waitForNamed('Shapes', (d) => Object.values(d.nodes).some((node) => node.kind === 'line'), 'line');
  const line = Object.values(board.nodes).find((node) => node.kind === 'line');
  assert.deepEqual([line.height, line.rotation, line.stroke, line.strokeWidth, line.fill], [0, 45, '#e8eaf2', 2, undefined]);
  assert.ok(Math.abs(line.width - 200) < 0.01, `Shift keeps the drawn length: ${line.width}`);
  await idle();
  await press('L', SHIFT);
  await waitFor(`document.querySelector('[aria-label="Arrow"]')?.getAttribute('aria-pressed') === 'true'`, 'arrow tool');
  await drag(on(400, 100), on(560, 100));
  board = await waitForNamed('Shapes', (d) => Object.values(d.nodes).some((node) => node.endArrow), 'arrow');
  const arrow = Object.values(board.nodes).find((node) => node.endArrow);
  assert.deepEqual([arrow.kind, arrow.width, arrow.rotation, arrow.name], ['line', 160, undefined, 'Arrow']);
  await idle();
  pass('L draws a line snapped to 45° with Shift, and Shift+L draws an arrow; both save as zero-height stroked lines');

  await click(await center('[aria-label="Shape tools"]'));
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.startsWith('Star'))`, 'shape tool menu');
  await screenshot('02-design-tool-dropdown');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)`),
    ['RectangleR', 'LineL', 'ArrowShift+L', 'EllipseO', 'Polygon', 'Star', `ImageShift+${mac ? 'Cmd' : 'Ctrl'}+K`]);
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.startsWith('Star')).click(), true`);
  await waitFor(`document.querySelector('[aria-label="Star"]')?.getAttribute('aria-pressed') === 'true'`, 'star tool');
  await drag(on(600, 250), on(700, 350));
  board = await waitForNamed('Shapes', (d) => Object.values(d.nodes).some((node) => node.kind === 'star'), 'star');
  const [starId, star] = Object.entries(board.nodes).find(([, node]) => node.kind === 'star');
  assert.deepEqual([star.pointCount, star.innerRadius, star.width, star.height], [5, 0.382, 100, 100]);
  await idle();
  await click(await center('input[aria-label="Point count"]'));
  await replaceFocused('8');
  await press('Enter');
  await waitForNamed('Shapes', (d) => d.nodes[starId].pointCount === 8, 'eight points');
  await idle();
  await click(await center('input[aria-label="Star ratio %"]'));
  await replaceFocused('50');
  await press('Enter');
  await waitForNamed('Shapes', (d) => d.nodes[starId].innerRadius === 0.5, 'star ratio');
  await idle();
  await screenshot('03-design-selected-inspector');
  pass('the shape family menu lists rectangle, line, arrow, ellipse, polygon and star; a drawn star saves five points and its count and ratio edit from the inspector');

  await press('S', SHIFT);
  await waitFor(`document.querySelector('[aria-label="Section"]')?.getAttribute('aria-pressed') === 'true'`, 'section tool');
  await drag(on(0, 460), on(380, 720));
  board = await waitForNamed('Shapes', (d) => Object.values(d.nodes).some((node) => node.kind === 'section'), 'section');
  const [sectionId] = Object.entries(board.nodes).find(([, node]) => node.kind === 'section');
  await idle();
  await press('f');
  await drag(on(40, 520), on(200, 660));
  board = await waitForNamed('Shapes', (d) => d.nodes[sectionId].children?.length === 1, 'frame in section');
  assert.equal(board.nodes[board.nodes[sectionId].children[0]].kind, 'frame');
  await idle();
  pass('Shift+S draws a section and a frame drawn inside it becomes its child');

  // Escape selects the parent section, as in the reference editor; a click on empty canvas clears the selection.
  await press('Escape');
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.textContent.startsWith('Section')`, 'Escape selects the section');
  await click(on(-20, -20));
  await waitFor(`!!document.querySelector('[aria-label="Page properties"]')`, 'page properties');
  // The native color picker is outside the page; set the color input's value and commit it as the picker does.
  await evaluate(`(() => { const input = document.querySelector('input[aria-label="Page background"]'); input.focus(); input.value = '#0b0f1a'; input.blur(); return true; })()`);
  board = await waitForNamed('Shapes', (d) => d.pages[0].background === '#0b0f1a', 'page background');
  await idle();
  await click(await center('[aria-label^="Zoom 100%"]'));
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.startsWith('Zoom in'))`, 'zoom menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.startsWith('Zoom in')).click(), true`);
  await waitFor(`!!document.querySelector('[aria-label^="Zoom 200%"]')`, 'zoomed in');
  await click(on(-20, -20));
  await press(')', SHIFT, 'Digit0');
  await waitFor(`!!document.querySelector('[aria-label^="Zoom 100%"]')`, 'Shift+0 resets to 100%');
  await press('=', PRIMARY, 'Equal');
  await waitFor(`!!document.querySelector('[aria-label^="Zoom 200%"]')`, 'Cmd+= zooms in');
  await press('!', SHIFT, 'Digit1');
  await waitFor(`!document.querySelector('[aria-label^="Zoom 200%"]')`, 'Shift+1 fits');
  await screenshot('design-board-sections');
  pass('the page background saves from Page properties, and the zoom menu in the panel header, Shift+0, Cmd/Ctrl+= and Shift+1 zoom the canvas');
  await click(await center('[aria-label="Close design"]'));
  await waitFor(`!!document.querySelector('[aria-label="Design home"]')`, 'home again');

  // Without any project: a new draft, drawn on, closed, found in Recent and Drafts, and reopened.
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[aria-label="Design source"] [role="radio"]')].map((b) => b.textContent)`), ['This project', 'Drafts']);
  await evaluate(`(() => { const state = JSON.stringify({ state: { openedFolder: null, recentFolders: [] }, version: 0 }); sessionStorage.setItem('vibeforge-ui-storage', state); localStorage.setItem('vibeforge-ui-storage', state); return true; })()`);
  await driver.open('/design', `!!document.querySelector('[aria-label="Design home"]')`, 'design home without a project');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Design source"]')`), false);
  await evaluate(`[...document.querySelectorAll('[aria-label="Design home"] button')].find((b) => b.textContent.includes('New design')).click(), true`);
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && document.querySelector('header')?.textContent.includes('Untitled')`, 'draft canvas');
  const draftCanvas = await box('canvas[aria-label="Design canvas"]');
  await click({ x: draftCanvas.x + 24, y: draftCanvas.y + 24 });
  await press('r');
  await drag({ x: draftCanvas.x + 144, y: draftCanvas.y + 144 }, { x: draftCanvas.x + 264, y: draftCanvas.y + 224 });
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].map((row) => row.textContent).join() === 'Rectangle'`, 'draft layer');
  await idle();
  await click(await center('[aria-label="Close design"]'));
  await waitFor(`[...document.querySelectorAll('[aria-label="Recent designs"] li')].some((row) => row.textContent.includes('Untitled') && row.textContent.includes('Drafts'))`, 'draft in Recent');
  assert.ok(await evaluate(`[...document.querySelectorAll('[aria-label="Design documents and layers"] li button')].some((b) => b.textContent === 'Untitled')`));
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/dashboard' });
  await delay(800);
  await driver.open('/design', `[...document.querySelectorAll('[aria-label="Recent designs"] li button')].some((b) => b.textContent.includes('Untitled'))`, 'design home again');
  await evaluate(`[...document.querySelectorAll('[aria-label="Recent designs"] li button')].find((b) => b.textContent.includes('Untitled')).click(), true`);
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].map((row) => row.textContent).join() === 'Rectangle'`, 'reopened draft layer');
  await click(await center('[aria-label="Close design"]'));
  await waitFor(`!!document.querySelector('[aria-label="Remove Untitled from Recent"]')`, 'recent row');
  await click(await center('[aria-label="Remove Untitled from Recent"]'));
  await waitFor(`![...document.querySelectorAll('[aria-label="Recent designs"] li')].some((row) => row.textContent.includes('Untitled'))`, 'removed from Recent');
  assert.ok(await evaluate(`[...document.querySelectorAll('[aria-label="Design documents and layers"] li button')].some((b) => b.textContent === 'Untitled')`), 'the draft itself stays in Drafts');
  await screenshot('design-home');
  pass('without a project, New design makes a draft that saves as it is drawn on, appears in Recent and Drafts after closing, reopens after leaving the page, and leaves Recent without being deleted');
}, () => fs.rm(project, { recursive: true, force: true }));
