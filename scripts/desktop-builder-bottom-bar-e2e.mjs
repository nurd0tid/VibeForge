// The Bottom bar page part through the Builder GUI: palette search, placement, canvas position, saved document.
// Usage: start `pnpm dev`, then
//   node --experimental-strip-types scripts/desktop-builder-bottom-bar-e2e.mjs [screenshot-directory]
// Works in a temporary one-page project; nothing in the repository is written.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { createDocument } from '../src/lib/flutter-builder/model.ts';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-bottom-bar-e2e-'));
let n = 0;
const start = createDocument('Bottom bar check', () => `seed${++n}`);
await fs.mkdir(path.join(project, '.vibeforge', 'builder'), { recursive: true });
await fs.writeFile(path.join(project, 'pubspec.yaml'), 'name: bottom_bar_check\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
const file = path.join(project, '.vibeforge', 'builder', 'app.vfapp.json');
await fs.writeFile(file, JSON.stringify(start, null, 2));
const rootId = start.pages[0].rootId;
const saved = async (check, what) => {
  for (let i = 0; i < 60; i++) {
    const doc = JSON.parse(await fs.readFile(file, 'utf8'));
    if (check(doc)) return doc;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`saved document never showed: ${what}`);
};

await journeys('Bottom bar', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, click, press, type, screenshot } = driver;
  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="Widget tree panel"]')`, 'Flutter Builder');
  const addFromPalette = async (query, label) => {
    await click(await center('[aria-label="Search widgets"]'));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Search widgets'`, 'palette search focused');
    await evaluate('document.activeElement.select()');
    await type(query);
    await waitFor(`document.querySelector('#builder-palette-results [aria-selected="true"]')?.textContent === ${JSON.stringify(label)}`, `${label} first`);
    await press('Enter');
  };

  // Select the page itself, then add the bar from the palette.
  await click(await center('[aria-label="Widget tree panel"]'));
  await click(await center(`[data-widget-row="${rootId}"] button[data-row-label]`));
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow === ${JSON.stringify(rootId)}`, 'page selected');
  await addFromPalette('bottom bar', 'Bottom bar');
  let doc = await saved((d) => Object.values(d.widgets).some((w) => w.type === 'BottomBar'), 'bottom bar added');
  const barId = Object.keys(doc.widgets).find((id) => doc.widgets[id].type === 'BottomBar');
  assert.ok(doc.widgets[rootId].children.includes(barId), 'the bar is a part of the page, not of its body');
  pass('searching the palette for "bottom bar" and pressing Enter with the page selected adds the bar to the page');

  // The bar is selected; add a text to it so it has content.
  await waitFor(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.dataset.widgetRow === ${JSON.stringify(barId)}`, 'bar selected');
  await addFromPalette('text', 'Text');
  doc = await saved((d) => d.widgets[barId]?.children.length === 1, 'text inside the bar');
  const geometry = await evaluate(`(() => {
    const frame = document.querySelector('[data-canvas-height][data-widget-id="${rootId}"]').getBoundingClientRect();
    const bar = document.querySelector('[data-bottom-bar]').getBoundingClientRect();
    const body = document.querySelector('[data-widget-id="${doc.widgets[rootId].children[0]}"]').getBoundingClientRect();
    return { frameBottom: frame.bottom, barBottom: bar.bottom, barTop: bar.top, bodyBottom: body.bottom };
  })()`);
  assert.ok(Math.abs(geometry.frameBottom - geometry.barBottom) < 1.5, `the bar sits on the device's bottom edge (${JSON.stringify(geometry)})`);
  assert.ok(geometry.bodyBottom <= geometry.barTop + 1, 'the body ends above the bar');
  await screenshot('bottom-bar-canvas');
  pass('on the canvas the bar sits on the bottom edge of a short page, under the body');

  // A second bar is refused with a reason.
  await click(await center(`[data-widget-row="${rootId}"] button[data-row-label]`));
  await addFromPalette('bottom bar', 'Bottom bar');
  await waitFor(`/Home already has a bottom bar\. A page can have only one/.test(document.body.innerText)`, "one bar per page message");
  doc = await saved(() => true, 'reread');
  assert.equal(Object.values(doc.widgets).filter((w) => w.type === 'BottomBar').length, 1);
  pass('a second bottom bar on the same page is refused, and the notice says the page already has one');
}).finally(() => fs.rm(project, { recursive: true, force: true }));
