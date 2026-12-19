// Design Studio paint, style, guide and grid journeys in a real Electron window: stacked fills (order, visibility),
// image crop, shared paint and text styles (create, link, propagate, detach), rulers and guides with snapping,
// grid auto layout, exporting several layers with a name suffix, and right-to-left and complex-script text.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-styles-e2e.mjs [screenshot-directory]
// Assertions read the saved document, canvas pixels and the exported files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-styles-e2e-'));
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

await journeys('Design styles', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  // Windows can take longer to repaint the mutation status after a text edit even though the
  // saved document is already durable. Give the real save indicator a full minute before
  // declaring a timeout; this is still bounded and catches a genuinely stuck mutation.
  const idle = () => waitFor(`document.querySelector('header [aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish', 60000);
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Styles E2E' });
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
  /** Type a hex color into a color field, which the color input's label plus "hex" names. */
  const color = (label, hex, predicate) => field(`${label} hex`, hex, predicate);

  // Stacked fills: order and visibility decide which color shows.
  const box1 = await draw('r', { x: 40, y: 40 }, { x: 140, y: 140 }, 'rectangle');
  await selectRow(box1);
  await buttonText('[aria-label="More fills"]', 'Add fill');
  await commit('second fill', (d) => d.nodes[box1].extraFills?.length === 1);
  await color('Fill 2 color', '00FF00', (d) => d.nodes[box1].extraFills[0].fill.startsWith('#00ff00'));
  await field('Fill 2 color opacity %', 100, (d) => d.nodes[box1].extraFills[0].fill === '#00ff00');
  await buttonText('[aria-label="More fills"]', 'Add fill');
  await commit('third fill', (d) => d.nodes[box1].extraFills?.length === 2);
  await color('Fill 3 color', 'FF0000', (d) => d.nodes[box1].extraFills[1].fill.startsWith('#ff0000'));
  await field('Fill 3 color opacity %', 100, (d) => d.nodes[box1].extraFills[1].fill === '#ff0000');
  assert.ok(near(await pixel(60, 60), [255, 0, 0]), `the top fill shows: ${await pixel(60, 60)}`);
  await button('Move fill 3 down');
  await commit('reordered', (d) => d.nodes[box1].extraFills[1].fill.startsWith('#00ff00'));
  assert.ok(near(await pixel(60, 60), [0, 255, 0]), 'the fill moved to the top shows');
  await button('Hide fill 3');
  await commit('hidden', (d) => d.nodes[box1].extraFills[1].hidden === true);
  assert.ok(near(await pixel(60, 60), [255, 0, 0]), 'hiding the top fill shows the one below');
  await button('Move fill 2 down');
  await commit('swapped with the base fill', (d) => d.nodes[box1].fill.startsWith('#ff0000') && near([0x85, 0x9a, 0xff], [...d.nodes[box1].extraFills[0].fill.matchAll(/[0-9a-f]{2}/g)].slice(0, 3).map(([hex]) => parseInt(hex, 16))));
  assert.ok(near(await pixel(60, 60), fillColor), 'the old base fill is now above');
  await screenshot('styles-01-fills');
  await exportAs('SVG', `Export ${doc.nodes[box1].name}`);
  const svg = (await downloaded(`${doc.nodes[box1].name}.svg`)).toString();
  assert.ok(svg.indexOf('#ff0000') >= 0 && svg.indexOf('#859aff') > svg.indexOf('#ff0000'), 'the SVG paints the base first');
  assert.ok(!svg.includes('#00ff00'), 'the hidden fill is not exported');
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo', (d) => d.nodes[box1].extraFills[0].fill.startsWith('#ff0000'));
  pass('three stacked fills: adding, recoloring, moving up and down (also past the base fill), hiding and undo change the painted color; the SVG has the visible fills in order (FD-PAINT-0002)');

  // Image crop: a two-by-one color image, shifted and zoomed inside a square layer.
  const image = path.join(project, 'halves.png');
  const base64 = await evaluate(`(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; const g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 100, 100); g.fillStyle = '#0000ff'; g.fillRect(100, 0, 100, 100); return c.toDataURL('image/png').split(',')[1]; })()`);
  await fs.writeFile(image, Buffer.from(base64, 'base64'));
  const photo = await draw('r', { x: 200, y: 40 }, { x: 300, y: 140 }, 'image layer');
  await selectRow(photo);
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  await menu('button[aria-label^="Fill type"]', 'Image…');
  const { root } = await send('DOM.getDocument', {});
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[aria-label="Choose image file"]' });
  await send('DOM.setFileInputFiles', { nodeId, files: [image] });
  await commit('image placed', (d) => Boolean(d.nodes[photo].assetId));
  await waitFor(`!!document.querySelector('[aria-label="Image crop"]')`, 'crop fields');
  for (const started = Date.now(); Date.now() - started < 10000 && !near(await pixel(210, 90), [255, 0, 0]); await delay(100));
  assert.ok(near(await pixel(210, 90), [255, 0, 0]) && near(await pixel(290, 90), [0, 0, 255]), 'the centered image shows both halves');
  await field('Image position X %', 100, (d) => d.nodes[photo].imageCrop?.x === 1);
  assert.ok(near(await pixel(210, 90), [0, 0, 255]), 'the right end shows only blue');
  await field('Image zoom %', 400, (d) => d.nodes[photo].imageCrop?.zoom === 4);
  await field('Image position X %', 0, (d) => d.nodes[photo].imageCrop?.x === 0);
  assert.ok(near(await pixel(290, 90), [255, 0, 0]), 'the zoomed left end shows only red');
  await screenshot('styles-02-crop');
  await exportAs('SVG', `Export ${doc.nodes[photo].name}`);
  const cropSvg = (await downloaded(`${doc.nodes[photo].name}.svg`)).toString();
  assert.match(cropSvg, /<image [^>]*x="0" y="-150" width="800" height="400"/, 'the SVG places the cropped image');
  pass('an image fill is cropped non-destructively by position and zoom (pixels and the exported SVG placement follow); the asset is unchanged (FD-PAINT-0007)');

  // Shared paint style: create from a layer, link another, edit the style, detach one.
  const p1 = await draw('r', { x: 40, y: 180 }, { x: 80, y: 220 }, 'styled 1');
  const p2 = await draw('r', { x: 100, y: 180 }, { x: 140, y: 220 }, 'styled 2');
  const createStyle = async (kind, label) => {
    await menu(`button[aria-label^="${kind}:"]`, 'Create style…');
    await waitFor(`!!document.querySelector('input[aria-label="${kind} name"]')`, 'style name');
    await click(await center(`input[aria-label="${kind} name"]`));
    await send('Input.insertText', { text: label });
    await click(await driver.centerOfText('aside[aria-label="Design properties"] form button', 'Create'));
  };
  await selectRow(p1);
  await color('Fill', '123456', (d) => d.nodes[p1].fill.startsWith('#123456'));
  await createStyle('Fill style', 'Brand');
  await commit('paint style', (d) => Object.keys(d.styles ?? {}).length === 1 && d.nodes[p1].fillStyle);
  const brand = doc.nodes[p1].fillStyle;
  await selectRow(p2);
  await menu('button[aria-label^="Fill style:"]', 'Brand');
  await commit('linked', (d) => d.nodes[p2].fillStyle === brand && d.nodes[p2].fill.startsWith('#123456'));
  await selectRow(p1);
  await button('Detach fill style');
  await commit('detached', (d) => !d.nodes[p1].fillStyle && d.nodes[p1].fill.startsWith('#123456'));
  await unselect();
  await button('Edit style Brand');
  await color('Style color', '22AA66', (d) => d.styles[brand].value.fill.startsWith('#22aa66') && d.nodes[p2].fill.startsWith('#22aa66'));
  assert.ok(doc.nodes[p1].fill.startsWith('#123456'), 'the detached layer keeps its color');
  assert.ok(near(await pixel(120, 200), [0x22, 0xaa, 0x66]), 'the linked layer is repainted');
  await screenshot('styles-03-styles');
  await selectRow(p2);
  await color('Fill', 'FFFFFF', (d) => !d.nodes[p2].fillStyle && d.nodes[p2].fill.startsWith('#ffffff'));
  pass('a paint style created from a layer is linked to a second one; editing the style repaints the linked layer only; detaching keeps the value and a direct edit breaks the link (FD-TOKEN-0008 paint)');

  // Shared text style.
  const text = async (x, y, value) => {
    const before = doc;
    await press('t');
    await click(at(x, y));
    await commit('text layer', (d) => added(before, d).length === 1);
    await driver.doubleClick(at(x + 20, y + 15));
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Edit text layer'`, 'inline text editor');
    await replaceFocused(value);
    await press('Escape');
    await commit(`text ${value}`, (d) => d.nodes[added(before, d)[0]].text === value);
    return added(before, doc)[0];
  };
  const t1 = await text(40, 260, 'Heading one');
  const t2 = await text(40, 320, 'Heading two');
  await selectRow(t1);
  await field('Font size', 24, (d) => d.nodes[t1].fontSize === 24);
  await createStyle('Text style', 'Heading');
  await commit('text style', (d) => Boolean(d.nodes[t1].textStyle));
  const heading = doc.nodes[t1].textStyle;
  await selectRow(t2);
  await menu('button[aria-label^="Text style:"]', 'AgHeading');
  await commit('text linked', (d) => d.nodes[t2].textStyle === heading && d.nodes[t2].fontSize === 24);
  await unselect();
  await button('Edit style Heading');
  await field('Style font size', 30, (d) => d.styles[heading].value.fontSize === 30 && d.nodes[t1].fontSize === 30 && d.nodes[t2].fontSize === 30);
  pass('a text style created from one layer is applied to another and changing its size updates both (FD-TEXT-0011, FD-TOKEN-0008)');

  // Right-to-left and complex scripts: edit, save and paint from the right edge.
  const inked = (x, y, w, h) => evaluate(`(() => { const c = document.querySelector('canvas[aria-label="Design canvas"]'); const r = c.width / c.getBoundingClientRect().width; const d = c.getContext('2d').getImageData(Math.round((44 + ${x}) * r), Math.round((44 + ${y}) * r), Math.round(${w} * r), Math.round(${h} * r)); const bg = d.data.slice(0, 3); let min = Infinity, max = -1, count = 0; for (let i = 0; i < d.data.length; i += 4) if (Math.abs(d.data[i] - bg[0]) + Math.abs(d.data[i + 1] - bg[1]) + Math.abs(d.data[i + 2] - bg[2]) > 90) { const at = (i / 4) % d.width; min = Math.min(min, at); max = Math.max(max, at); count++; } return { min: min / r, max: max / r, count }; })()`);
  for (const [value, y] of [['مرحبا ABC', 380], ['שלום 123', 430], ['नमस्ते', 480]]) {
    const id = await text(300, y, value);
    await unselect();
    const node = doc.nodes[id];
    assert.equal(node.text, value, 'the text is stored in logical order');
    const ink = await inked(node.x + 1, node.y, Math.max(node.width - 2, 10), node.height);
    assert.ok(ink.count > 20, `${value} is painted: ${JSON.stringify(ink)}`);
    if (value.startsWith('مرحبا')) {
      // The painted columns match the line laid out right to left (Latin word on the left), not left to right.
      const match = await evaluate(`(() => {
        const c = document.querySelector('canvas[aria-label="Design canvas"]');
        const r = c.width / c.getBoundingClientRect().width;
        const [w, h] = [Math.round(${node.width} * r), Math.round(${node.height} * r)];
        const profile = (data, background) => Array.from({ length: w }, (_, x) => { let sum = 0; for (let y = 0; y < h; y++) for (let k = 0; k < 3; k++) sum += Math.abs(data[(y * w + x) * 4 + k] - background[k]); return sum; });
        const shown = c.getContext('2d').getImageData(Math.round((44 + ${node.x}) * r), Math.round((44 + ${node.y}) * r), w, h).data;
        const reference = (direction) => {
          const o = document.createElement('canvas'); o.width = w; o.height = h;
          const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000';
          g.font = '${node.fontWeight ?? 400} ' + ${node.fontSize ?? 16} * r + 'px system-ui'; g.textBaseline = 'middle'; g.direction = direction; g.textAlign = 'left';
          g.fillText(${JSON.stringify(value)}, 0, h / 2);
          return profile(g.getImageData(0, 0, w, h).data, [255, 255, 255]);
        };
        const correlate = (a, b) => { const mean = (v) => v.reduce((x, y) => x + y, 0) / v.length; const [ma, mb] = [mean(a), mean(b)]; let ab = 0, aa = 0, bb = 0; a.forEach((v, i) => { ab += (v - ma) * (b[i] - mb); aa += (v - ma) ** 2; bb += (b[i] - mb) ** 2; }); return ab / Math.sqrt(aa * bb); };
        const actual = profile(shown, shown.slice(0, 3));
        return { rtl: correlate(actual, reference('rtl')), ltr: correlate(actual, reference('ltr')) };
      })()`);
      assert.ok(match.rtl > match.ltr + 0.1, `the line is laid out right to left: ${JSON.stringify(match)}`);
    }
  }
  await screenshot('styles-04-bidi');
  await selectRow(Object.keys(doc.nodes).find((id) => doc.nodes[id].text === 'مرحبا ABC'));
  const rtlName = doc.nodes[Object.keys(doc.nodes).find((id) => doc.nodes[id].text === 'مرحبا ABC')].name;
  await exportAs('PDF', `Export ${rtlName}`);
  const rtlPdf = await downloaded(`${rtlName}.pdf`);
  assert.equal(rtlPdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(rtlPdf.toString('latin1'), /\/Subtype ?\/Image/, 'the shaped text is embedded as drawn');
  pass('Arabic with Latin, Hebrew with digits and Devanagari are typed, stored in logical order, painted, and exported to PDF as drawn (FD-TEXT-0012)');

  // Several layers exported at once, with a suffix; same names get numbers.
  await selectRow(p1);
  const shared = doc.nodes[p1].name;
  await fs.rm(path.join(downloads, `${shared}.svg`), { force: true });
  await selectRow(p2, SHIFT);
  await click(await center('input[aria-label="Export file name suffix"]'));
  await send('Input.insertText', { text: '-icon' });
  assert.equal(doc.nodes[p2].name, shared, 'both layers have the same name');
  await exportAs('SVG', 'Export 2 layers');
  const [one, two] = [(await downloaded(`${shared}-icon.svg`)).toString(), (await downloaded(`${shared} 2-icon.svg`)).toString()];
  assert.deepEqual([one, two].map((entry) => entry.includes('#123456')).sort(), [false, true], 'each file has its own layer');
  pass('two selected layers with the same name export to separate files named with the configured suffix and a number (FD-HAND-0008)');

  // Grid auto layout: equal columns, row heights from the tallest child, fill children, gaps.
  const cells = [];
  for (let index = 0; index < 5; index++) cells.push(await draw('r', { x: 560 + index * 30, y: 40 + (index % 2) }, { x: 580 + index * 30, y: 60 + (index % 2) + index * 8 }, `cell ${index}`));
  const grid = await wrap(cells);
  await selectRow(grid);
  await click(await center('button[aria-label="Grid layout"]'));
  await commit('grid', (d) => d.nodes[grid].layout.columns === 2);
  await field('Grid columns', 3, (d) => d.nodes[grid].layout.columns === 3);
  await field('Gap between columns', 12, (d) => d.nodes[grid].layout.gap === 12);
  await field('Gap between rows', 16, (d) => d.nodes[grid].layout.counterGap === 16);
  await menu('button[aria-label^="Width sizing"]', 'Fixed');
  await commit('fixed width', (d) => (d.nodes[grid].horizontalSizing ?? 'fixed') === 'fixed');
  await field('Width', 324, (d) => d.nodes[grid].width === 324);
  const order = doc.nodes[grid].children;
  await selectRow(order[1]);
  await menu('button[aria-label^="Width sizing"]', 'Fill container');
  await commit('fill cell', (d) => d.nodes[order[1]].horizontalSizing === 'fill');
  const [top, right, , left] = doc.nodes[grid].layout.padding;
  const column = (324 - left - right - 24) / 3;
  close(doc.nodes[order[1]].width, column, 'a fill child takes its column');
  close(doc.nodes[order[1]].x, left + column + 12, 'second column');
  const firstRow = Math.max(...order.slice(0, 3).map((id) => doc.nodes[id].height));
  close(doc.nodes[order[3]].x, left, 'the fourth child starts the second row');
  close(doc.nodes[order[3]].y, top + firstRow + 16, 'the second row is below the tallest child');
  await screenshot('styles-05-grid');
  pass('a three-column grid places five children in two rows with column and row gaps; a fill child takes its column width; rows follow the tallest child (FD-LAYOUT-0004)');

  // Rulers and guides: pull, move, snap, delete, undo, hide.
  await unselect();
  await press('R', SHIFT, 'KeyR');
  await waitFor(`!!document.querySelector('[data-rulers]')`, 'rulers');
  const ruler = await box('[aria-label="Vertical ruler"]');
  await drag({ x: ruler.x + 10, y: ruler.y + 300 }, at(400, 260));
  await commit('vertical guide', (d) => d.pages[0].guides?.length === 1);
  assert.equal(doc.pages[0].guides[0].axis, 'x');
  close(doc.pages[0].guides[0].position, 400, 'guide position', 1);
  const guide = doc.pages[0].guides[0].position;
  const moved = await draw('r', { x: 440, y: 200 }, { x: 480, y: 240 }, 'snapping layer');
  await drag(at(460, 220), at(460 - 37, 220));
  await commit('snapped', (d) => d.nodes[moved].x !== 440);
  close(doc.nodes[moved].x, guide, 'the dragged layer snaps to the guide');
  await unselect();
  await drag(at(guide, 300), at(guide + 100, 300));
  await commit('guide moved', (d) => Math.abs(d.pages[0].guides[0].position - guide - 100) <= 1);
  await screenshot('styles-06-guides');
  await drag(at(doc.pages[0].guides[0].position, 300), { x: ruler.x + 6, y: ruler.y + 300 });
  await commit('guide removed', (d) => !d.pages[0].guides?.length);
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo guide removal', (d) => d.pages[0].guides?.length === 1);
  await press('R', SHIFT, 'KeyR');
  await waitFor(`!document.querySelector('[data-rulers]')`, 'rulers hidden');
  pass('Shift+R shows rulers; a guide is pulled from the ruler, snaps a dragged layer, moves, is removed by dropping it on the ruler, and comes back with undo (FD-GEO-0008)');
});
if (process.exitCode) process.exit(process.exitCode);
