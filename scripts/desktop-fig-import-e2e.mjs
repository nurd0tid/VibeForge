// Track A — genuine .fig import into Design Studio, in a real Electron window.
// Usage: start `pnpm dev`, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-fig-import-e2e.mjs [screenshot-directory] [keep-directory]
// Imports the MIT-licensed fixtures in scripts/fixtures/fig through the visible Import .fig control (the native file
// chooser is answered through Chrome DevTools Protocol), then edits the result with mouse and keyboard only.
// Assertions read the saved design file. Uses a disposable project and an isolated profile. When keep-directory is
// given, the imported medium-complex design (with its assets) is copied there for export and visual comparison.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import figFixtures from '../desktop/fig-test-fixtures.cjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const keep = process.argv[3] ? path.resolve(process.argv[3]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const fixtures = path.join(root, 'scripts', 'fixtures', 'fig');
const checkout = path.join(fixtures, 'openpencil-checkout.fig');
const medium = path.join(fixtures, 'openfig-medium-complex.fig');
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-fig-import-e2e-'));
const folder = path.join(project, '.vibeforge', 'design');
const malformed = path.join(project, 'not-a-design.fig');
await fs.writeFile(malformed, 'This is plain text with a .fig extension, not a Figma file.');
// No public sample has branching lines or text on a path, so this file is written here with the same encoder as the tests.
const drawn = path.join(project, 'networks.fig');
const red = { r: 1, g: 0, b: 0, a: 1 };
const node = (id, parent, type, name, over) => ({ guid: { sessionID: 1, localID: id }, ...(parent === undefined ? {} : { parentIndex: { guid: { sessionID: 1, localID: parent }, position: `a${id}` } }), type, name, ...over });
const place = (x, y) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
await fs.writeFile(drawn, figFixtures.zip([['canvas.fig', figFixtures.canvasFig({
  nodeChanges: [node(0, undefined, 'DOCUMENT', 'Document'), node(1, 0, 'CANVAS', 'Page'),
    node(2, 1, 'FRAME', 'Board', { size: { x: 400, y: 260 }, transform: place(0, 0), fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }] }),
    node(3, 2, 'VECTOR', 'Antler', { size: { x: 100, y: 100 }, transform: place(30, 40), strokePaints: [{ type: 'SOLID', color: red }], strokeWeight: 4, vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 100, y: 100 } } }),
    node(4, 2, 'TEXT_PATH', 'Arc text', { size: { x: 160, y: 80 }, transform: place(200, 60), fontSize: 20, fontName: { family: 'Inter', style: 'Regular' }, textData: { characters: 'Around we go' },
      fillPaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }], vectorData: { vectorNetworkBlob: 1, normalizedSize: { x: 160, y: 80 } }, textPathStart: { tValue: 0.25, forward: true } })],
  // A trunk with a curved line off its middle, and half a circle.
  blobs: [{ bytes: [...figFixtures.networkBlob([[0, 0], [50, 0], [100, 0], [50, 100]], [[0, 1], [1, 2], [1, 3, [60, 0], [60, 0]]])] }, { bytes: [...figFixtures.networkBlob([[0, 80], [160, 80]], [[0, 1, [0, -107], [0, -107]]])] }],
})]]));
const sha256 = async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const originals = { checkout: await sha256(checkout), medium: await sha256(medium) };

async function designs() {
  return (await fs.readdir(folder).catch(() => [])).filter((name) => name.endsWith('.vfdesign.json'));
}
async function read(file) { return JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')); }
const list = (doc) => Object.entries(doc.nodes).map(([id, node]) => ({ ...node, id }));
async function until(file, predicate, label, timeout = 15000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await read(file).catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(50);
  }
  throw new Error(`The saved design did not reach: ${label}`);
}

await journeys('Fig import', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, click, center, centerOfText, press, replaceFocused, screenshot, chooseFiles } = driver;
  const dialogText = () => evaluate(`document.querySelector('[role=dialog]')?.innerText ?? ''`);
  const importFrom = async (opener, file) => chooseFiles(async () => click(await opener()), [file]);
  const homeButton = () => centerOfText('button', 'Import .fig file');
  const closeDialog = async (label) => {
    await waitFor(`[...document.querySelectorAll('[role=dialog] button')].some((button) => button.textContent.includes(${JSON.stringify(label)}))`, `${label} button`);
    await click(await centerOfText('[role=dialog] button', label));
    await waitFor(`!document.querySelector('[role=dialog]')`, 'dialog to close');
  };

  await driver.open('/design', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Import .fig file'))`, 'Design Studio with Import .fig');
  pass('Design Studio offers Import .fig file… on its home screen');

  // A file with a .fig extension that is not a Figma file: a clear error, nothing saved.
  await importFrom(homeButton, malformed);
  await waitFor(`document.querySelector('[role=dialog] [role=alert]')?.textContent.includes('not a Figma design file')`, 'malformed error');
  await screenshot('fig-import-error-malformed');
  assert.equal((await designs()).length, 0);
  assert.ok((await dialogText()).includes('Choose another file'));
  await closeDialog('Close');
  pass('A malformed .fig shows an error and saves nothing');

  // Cancel while the import runs: the Cancel button is clicked as soon as it appears.
  await evaluate(`(() => {
    const observer = new MutationObserver(() => {
      const button = [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.includes('Cancel import'));
      if (button) { observer.disconnect(); button.click(); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.__figCancelObserver = observer;
  })()`);
  await importFrom(homeButton, medium);
  await waitFor(`(document.querySelector('[role=dialog]')?.innerText ?? '').includes('Import cancelled')`, 'cancelled state', 20000);
  await screenshot('fig-import-cancelled');
  await delay(500);
  assert.equal((await designs()).length, 0, 'a cancelled import saves nothing');
  await closeDialog('Close');
  pass('Cancelling a running import stops it and saves nothing');

  // Import the checkout fixture.
  await importFrom(homeButton, checkout);
  await waitFor(`!!document.querySelector('[data-fig-import-report]')`, 'import report', 60000);
  const count = (key) => evaluate(`Number(document.querySelector('[data-fig-count="${key}"]')?.textContent)`);
  assert.equal(await count('pages'), 1);
  assert.equal(await count('layers'), 45);
  assert.equal(await count('components'), 2);
  assert.equal(await count('textLayers'), 20);
  const fonts = await evaluate(`[...document.querySelectorAll('[data-fig-font]')].map((e) => e.dataset.figFont)`);
  assert.deepEqual(fonts.sort(), ['Inter', 'Roboto Mono']);
  assert.equal(await evaluate(`!!document.querySelector('[data-fig-issue="text.styleRuns"]')`), false, 'mixed text runs import as text ranges, not as an issue');
  await screenshot('fig-import-checkout-report');
  pass('Importing a real .fig shows counts, fonts and every unsupported property; mixed text runs are no longer an issue');

  let [file] = await designs();
  assert.ok(file, 'the import saved a design file');
  let doc = await read(file);
  const record = doc.extensions['vibeforge.figImport'];
  assert.equal(record.source.sha256, originals.checkout);
  assert.equal(record.source.path, checkout);
  assert.equal(record.importer.name, 'vibeforge-fig-import');
  assert.equal(await sha256(checkout), originals.checkout, 'the original .fig is unchanged');
  assert.ok(Object.values(doc.nodes).every((node) => node.kind !== 'image'), 'nothing was flattened to an image');
  // The Button state group is a variant set; the Brand collection keeps its 4 variables.
  const sets = Object.values(doc.nodes).filter((node) => node.kind === 'componentSet');
  assert.equal(sets.length, 1, 'one variant set');
  assert.ok(sets[0].children.every((child) => doc.nodes[child].kind === 'component'), 'its variants are components');
  assert.equal(Object.keys(doc.variables?.variables ?? {}).length, 4, 'four imported variables');
  assert.ok(Object.values(doc.nodes).some((node) => node.kind === 'text' && node.textRanges?.length), 'mixed text runs are kept as editable text ranges');
  pass('The saved design keeps the source path, hash and importer version, mixed text runs as text ranges; the original is unchanged');

  await closeDialog('Start editing');
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const treeCount = await evaluate(`document.querySelectorAll('[role=tree][aria-label=Layers] [role=treeitem]').length`);
  assert.ok(treeCount >= 30, `layer tree rows: ${treeCount}`);
  await screenshot('fig-import-checkout-canvas');
  pass('The imported design opens with its editable layer tree');

  // Select a nested text layer (Checkout > Heading) in the layer tree and change its text.
  const heading = list(doc).find((node) => node.kind === 'text' && node.name === 'Heading');
  assert.ok(heading);
  const before = heading.text;
  await click(await center(`[data-layer-id="${heading.id}"] button.flex-1`));
  await waitFor(`!!document.querySelector('textarea[aria-label="Layer text"]')`, 'text inspector');
  await click(await center('textarea[aria-label="Layer text"]'));
  await replaceFocused('Order summary');
  await click(await center('input[aria-label="Layer name"]'));
  doc = await until(file, (d) => d.nodes[heading.id].text === 'Order summary', 'edited text');
  await screenshot('fig-import-edited-text');
  pass('A nested imported text layer is selected in the tree and its text edited');

  await click(await center('button[aria-label="Undo"]'));
  doc = await until(file, (d) => d.nodes[heading.id].text === before, 'undo');
  await click(await center('button[aria-label="Redo"]'));
  doc = await until(file, (d) => d.nodes[heading.id].text === 'Order summary', 'redo');
  pass('Undo and redo restore and reapply the edit');

  // Edit a layer inside a component instance: the change is kept as an override of that instance only.
  const instance = list(doc).find((node) => node.kind === 'instance');
  assert.ok(instance);
  const copyText = list(doc).find((node) => node.kind === 'text' && node.mainId && instance.children?.includes(node.id)) ?? list(doc).find((node) => node.kind === 'text' && node.mainId);
  assert.ok(copyText, 'an instance copy text layer');
  const mainText = doc.nodes[copyText.mainId]?.text;
  await evaluate(`document.querySelector('[data-layer-id="${copyText.id}"]')?.scrollIntoView({ block: 'center' })`);
  await click(await center(`[data-layer-id="${copyText.id}"] button.flex-1`));
  await waitFor(`!!document.querySelector('textarea[aria-label="Layer text"]')`, 'text inspector');
  await click(await center('textarea[aria-label="Layer text"]'));
  await replaceFocused('Pay securely');
  await click(await center('input[aria-label="Layer name"]'));
  doc = await until(file, (d) => d.nodes[copyText.id].text === 'Pay securely' && d.nodes[copyText.id].overrides?.includes('text'), 'instance text override');
  assert.equal(doc.nodes[copyText.mainId]?.text, mainText, 'the main component is unchanged');
  await screenshot('fig-import-instance-override');
  pass('Editing text inside an imported instance becomes an override of that instance only');

  // Close and reopen: the edits persist, and the import report is available from the File menu.
  await click(await center('button[aria-label="Close design"]'));
  await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Import .fig file'))`, 'home');
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(doc.name)})?.click()`);
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && !!document.querySelector('[data-layer-id="${heading.id}"]')`, 'reopened design');
  await click(await center(`[data-layer-id="${heading.id}"] button.flex-1`));
  await waitFor(`document.querySelector('textarea[aria-label="Layer text"]')?.value === 'Order summary'`, 'persisted text after reopen');
  await click(await center('button[aria-label="File menu"]'));
  await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((item) => item.textContent.includes('Import report'))`, 'File menu open');
  await click(await centerOfText('[role=menuitem]', 'Import report'));
  await waitFor(`!!document.querySelector('[data-fig-import-report]')`, 'report from the File menu');
  assert.equal(await count('layers'), 45);
  await screenshot('fig-import-report-reopened');
  await closeDialog('Close');
  pass('After close and reopen the edits persist and File > Import report shows the record');

  // Import a larger real file from the File menu of the open design.
  await click(await center('button[aria-label="File menu"]'));
  await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((item) => item.textContent.includes('Import .fig file'))`, 'File menu open');
  await importFrom(() => centerOfText('[role=menuitem]', 'Import .fig file'), medium);
  await waitFor(`!!document.querySelector('[data-fig-import-report]')`, 'second import report', 60000);
  assert.equal(await count('pages'), 4);
  assert.equal(await count('layers'), 384);
  assert.equal(await count('components'), 18);
  assert.equal(await count('instances'), 30);
  await screenshot('fig-import-medium-report');
  await closeDialog('Start editing');
  await waitFor(`document.querySelector('header h1')?.textContent === 'medium_complex'`, 'medium design opened');
  await delay(800);
  await screenshot('fig-import-medium-canvas');
  const mediumFile = (await designs()).find((name) => name !== file);
  const mediumDoc = await read(mediumFile);
  assert.equal(Object.keys(mediumDoc.nodes).length, 384);
  const mediumNodes = Object.values(mediumDoc.nodes);
  assert.equal(mediumNodes.filter((node) => node.kind === 'boolean').length, 42, 'booleans stay live with their operands');
  assert.ok(mediumNodes.filter((node) => node.kind === 'boolean').every((node) => node.children.length && node.contours?.length));
  assert.ok(mediumNodes.some((node) => node.kind === 'vector' && node.contours?.length), 'multi-subpath vectors stay one compound vector');
  assert.ok(mediumNodes.filter((node) => node.constraints).length >= 300, 'resizing constraints are imported');
  assert.ok(mediumNodes.some((node) => node.layoutGrids?.length), 'a layout grid is imported');
  assert.equal(await sha256(medium), originals.medium, 'the original .fig is unchanged');
  if (keep) {
    await fs.mkdir(keep, { recursive: true });
    await fs.copyFile(path.join(folder, mediumFile), path.join(keep, 'medium_complex.vfdesign.json'));
    await fs.cp(path.join(folder, 'assets'), path.join(keep, 'assets'), { recursive: true }).catch(() => {});
  }
  pass('File > Import .fig file… imports a 384-layer, 4-page file with components, instances, 42 live booleans and compound vectors');

  // Branching lines stay one vector network and text on a path stays text; both are edited with the ordinary tools.
  const known = await designs();
  await click(await center('button[aria-label="File menu"]'));
  await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((item) => item.textContent.includes('Import .fig file'))`, 'File menu open');
  await importFrom(() => centerOfText('[role=menuitem]', 'Import .fig file'), drawn);
  await waitFor(`!!document.querySelector('[data-fig-import-report]')`, 'third import report', 60000);
  assert.equal(await evaluate(`!!document.querySelector('[data-fig-issue^="vector."], [data-fig-issue="text.path"]')`), false, 'nothing about these layers was approximated');
  await closeDialog('Start editing');
  const drawnFile = (await designs()).find((name) => !known.includes(name));
  let sketch = await read(drawnFile);
  const [antler, arc] = ['Antler', 'Arc text'].map((name) => list(sketch).find((layer) => layer.name === name));
  assert.deepEqual([antler.kind, antler.path.length, antler.branches], ['vector', 3, [{ from: 1, points: [{ x: 50, y: 100, handleIn: [110, 100] }], fromHandle: [60, 0] }]]);
  assert.deepEqual([arc.kind, arc.text, arc.textPath], ['text', 'Around we go', { start: 0.25 }]);
  await waitFor(`!!document.querySelector('[data-layer-id="${antler.id}"]')`, 'the imported layers');
  await delay(500);
  await screenshot('fig-import-networks');
  await click(await center(`[data-layer-id="${arc.id}"] button.flex-1`));
  await waitFor(`document.querySelector('textarea[aria-label="Layer text"]')?.value === 'Around we go'`, 'the path text in the inspector');
  await click(await center('textarea[aria-label="Layer text"]'));
  await replaceFocused('Over the hill');
  await click(await center('input[aria-label="Layer name"]'));
  sketch = await until(drawnFile, (d) => d.nodes[arc.id].text === 'Over the hill', 'edited path text');
  assert.deepEqual(sketch.nodes[arc.id].textPath, { start: 0.25 });
  // Scaling the network scales the curve of its branch too.
  await click(await center(`[data-layer-id="${antler.id}"] button.flex-1`));
  await waitFor(`document.querySelector('input[aria-label="Layer name"]')?.value === 'Antler'`, 'the network in the inspector');
  await click(await center('input[aria-label="Width"]'));
  await replaceFocused('200');
  await press('Enter');
  sketch = await until(drawnFile, (d) => d.nodes[antler.id].width === 200, 'a wider network');
  assert.deepEqual([sketch.nodes[antler.id].branches[0].fromHandle, sketch.nodes[antler.id].branches[0].points[0].handleIn], [[120, 0], [220, 100]]);
  await delay(300);
  await screenshot('fig-import-networks-edited');
  pass('Branching lines import as one vector network and text on a path as text; both stay editable');
}, () => fs.rm(project, { recursive: true, force: true }));
