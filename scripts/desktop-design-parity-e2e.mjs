// Design Studio parity journeys in a real Electron window: stroke position, join and cap; blend mode; inner shadow,
// spread and layer blur; radial, angular and diamond gradients; copy and paste properties; batch rename; smart
// guides; vector path editing (handles, mirroring, Alt to break, anchors, inserting and deleting points, point undo);
// text spacing and truncation; wrapping auto layout with minimum size; transparent PNG, SVG and PDF export; reopen.
// Usage: start `pnpm dev`, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-parity-e2e.mjs [screenshot-directory]
// Uses a disposable project and an isolated profile. All input is mouse and keyboard through Chrome DevTools
// Protocol; assertions read the saved document, canvas pixels and the exported files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-parity-e2e-'));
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

/** Decode an 8-bit RGBA or RGB PNG into { width, height, pixel(x, y) }. */
function decodePng(buffer) {
  assert.equal(buffer.subarray(1, 4).toString(), 'PNG');
  let offset = 8;
  let width, height, type;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const kind = buffer.subarray(offset + 4, offset + 8).toString();
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); type = body[9]; assert.equal(body[8], 8); }
    if (kind === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  const channels = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      out[y * stride + x] = (value + [0, a, b, (a + b) >> 1, paeth][filter]) & 255;
    }
  }
  return { width, height, pixel: (x, y) => [...out.subarray(y * stride + x * channels, y * stride + x * channels + channels)].concat(channels === 3 ? [255] : []) };
}

await journeys('Design parity', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Parity E2E' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  let doc = await until(() => true, 'created');

  const leave = async () => {
    const header = await box('aside[aria-label="Design properties"] > div');
    await click({ x: header.x + 40, y: header.y + header.height / 2 });
  };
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
  const menu = async (trigger, item) => {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} menu item`);
    const point = await menuItemPoint(driver, item);
    await click(point);
  };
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
  /** The canvas color at a scene point, after the next frames have painted. */
  const pixel = async (x, y) => {
    await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    return evaluate(`(() => {
      const c = document.querySelector('canvas[aria-label="Design canvas"]');
      const ratio = c.width / c.getBoundingClientRect().width;
      return [...c.getContext('2d').getImageData(Math.round((44 + ${x}) * ratio), Math.round((44 + ${y}) * ratio), 1, 1).data];
    })()`);
  };
  const near = (actual, expected, tolerance = 12) => expected.every((value, index) => Math.abs(actual[index] - value) <= tolerance);
  /** Wait until the canvas pixel at a point is (or is not) near a color. */
  const paints = async (x, y, color, expected, label) => {
    const started = Date.now();
    let last;
    while (Date.now() - started < 4000) {
      last = await pixel(x, y);
      if (near(last, color) === expected) return;
      await delay(100);
    }
    assert.fail(`${label}: pixel (${x}, ${y}) is ${last}`);
  };
  const red = [255, 0, 0];
  const fillColor = [0x85, 0x9a, 0xff];

  // Stroke position on the canvas: inside, outside and center, read back as pixels either side of the left edge.
  const a = await draw('r', { x: 40, y: 40 }, { x: 200, y: 140 }, 'rectangle A');
  await field('Stroke hex', 'ff0000', (d) => d.nodes[a].stroke === '#ff0000');
  await field('Stroke width', 8, (d) => d.nodes[a].strokeWidth === 8);
  await menu('button[aria-label^="Stroke position"]', 'Inside');
  await commit('inside stroke', (d) => d.nodes[a].strokeAlign === 'inside');
  await paints(37, 60, red, false, 'no stroke outside an inside stroke');
  await paints(43, 60, red, true, 'inside stroke covers the inner edge');
  await menu('button[aria-label^="Stroke position"]', 'Outside');
  await commit('outside stroke', (d) => d.nodes[a].strokeAlign === 'outside');
  await paints(37, 60, red, true, 'outside stroke covers the outer edge');
  await paints(43, 60, fillColor, true, 'fill shows inside an outside stroke');
  await menu('button[aria-label^="Stroke position"]', 'Center');
  await commit('center stroke', (d) => !d.nodes[a].strokeAlign);
  await paints(37, 60, red, true, 'centered stroke outside half');
  await paints(43, 60, red, true, 'centered stroke inside half');
  await menu('button[aria-label^="Stroke position"]', 'Inside');
  await commit('inside again', (d) => d.nodes[a].strokeAlign === 'inside');
  await menu('button[aria-label^="Stroke join"]', 'Bevel join');
  await commit('bevel', (d) => d.nodes[a].strokeJoin === 'bevel');
  await screenshot('parity-01-inside-stroke');
  pass('stroke position Inside, Outside and Center render on the correct side of the edge, and the join saves');

  // Blend mode, inner shadow with spread, layer blur.
  await menu('button[aria-label^="Blend mode"]', 'Multiply');
  await commit('multiply', (d) => d.nodes[a].blendMode === 'multiply');
  await click(await center('button[aria-label="Add drop shadow"]'));
  await commit('shadow added', (d) => d.nodes[a].shadows?.length === 1);
  await menu('button[aria-label^="Shadow 1 type"]', 'Inner shadow');
  await commit('inner shadow', (d) => d.nodes[a].shadows[0].inner === true);
  await field('Shadow 1 spread', 3, (d) => d.nodes[a].shadows[0].spread === 3);
  await click(await center('button[aria-label="Add drop shadow"]'));
  await commit('drop shadow', (d) => d.nodes[a].shadows?.length === 2 && !d.nodes[a].shadows[1].inner);
  await click(await center('button[aria-label="Add drop shadow"]'));
  await commit('third effect', (d) => d.nodes[a].shadows?.length === 3);
  await menu('button[aria-label^="Shadow 3 type"]', 'Layer blur');
  await commit('layer blur', (d) => d.nodes[a].blur === 4 && d.nodes[a].shadows.length === 2);
  await field('Layer blur radius', 2, (d) => d.nodes[a].blur === 2);
  pass('blend mode Multiply; + adds drop shadows, the effect type menu makes one an inner shadow with spread and another a layer blur');

  // Gradient kinds: radial with a moved center, then angular and diamond keep the stops.
  await menu('button[aria-label^="Fill type"]', 'Radial gradient');
  await commit('radial', (d) => d.nodes[a].gradient?.kind === 'radial');
  await field('Gradient center X %', 25, (d) => d.nodes[a].gradient.center?.[0] === 0.25);
  await field('Gradient radius width %', 80, (d) => d.nodes[a].gradient.radius?.[0] === 0.8);
  await menu('button[aria-label^="Fill type"]', 'Angular gradient');
  await commit('angular', (d) => d.nodes[a].gradient?.kind === 'angular');
  await menu('button[aria-label^="Fill type"]', 'Diamond gradient');
  await commit('diamond', (d) => d.nodes[a].gradient?.kind === 'diamond' && d.nodes[a].gradient.stops.length === 2);
  await screenshot('parity-02-diamond-gradient');
  pass('fill type switches to radial (center and radius edited), angular and diamond gradients');

  // Copy properties from A and paste them onto an ellipse.
  const b = await draw('o', { x: 260, y: 40 }, { x: 340, y: 120 }, 'ellipse B');
  await selectRow(a);
  await press('c', PRIMARY | ALT, 'KeyC');
  await waitFor(`document.querySelector('[role="status"]')?.textContent.startsWith('Copied the properties')`, 'copied notice');
  await selectRow(b);
  await press('v', PRIMARY | ALT, 'KeyV');
  await commit('paste properties', (d) => d.nodes[b].strokeAlign === 'inside');
  assert.equal(doc.nodes[b].stroke, '#ff0000');
  assert.equal(doc.nodes[b].blendMode, 'multiply');
  assert.equal(doc.nodes[b].gradient.kind, 'diamond');
  assert.deepEqual(doc.nodes[b].shadows, doc.nodes[a].shadows);
  assert.equal(doc.nodes[b].cornerRadius, undefined);
  pass('Option+Cmd+C copies a layer\'s properties and Option+Cmd+V pastes them onto an ellipse (no corner radius)');

  // Batch rename: two layers, numbered.
  await selectRow(a);
  await selectRow(b, PRIMARY);
  await press('r', PRIMARY);
  await waitFor(`!!document.querySelector('input[aria-label="Rename to"]')`, 'batch rename dialog');
  await click(await center('input[aria-label="Rename to"]'));
  await replaceFocused('Tile $n');
  await waitFor(`document.querySelector('[aria-label="Rename preview"]')?.textContent.includes('Tile 2')`, 'rename preview');
  await click(await driver.centerOfText('[role="dialog"] button', 'Rename'));
  await commit('batch rename', (d) => d.nodes[a].name === 'Tile 1' && d.nodes[b].name === 'Tile 2');
  pass('Cmd+R on two layers opens batch rename; "Tile $n" previews and renames them in one step');

  // Smart guides: dragging a rectangle 3 units short of A's right edge snaps onto it.
  const c = await draw('r', { x: 40, y: 200 }, { x: 120, y: 260 }, 'rectangle C');
  await press('Escape');
  await drag(at(80, 230), at(80 + 157, 230));
  await commit('snapped move', (d) => d.nodes[c].x !== 40);
  assert.equal(doc.nodes[c].x, 200);
  assert.equal(doc.nodes[c].y, 200);
  pass('a moved layer snaps its left edge to a sibling\'s right edge within the snap distance');

  // Vector path editing.
  await press('Escape');
  const beforePen = doc;
  await press('p');
  await click(at(60, 320));
  await drag(at(160, 300), at(200, 300));
  await click(at(260, 340));
  await press('Enter');
  await commit('pen vector', (d) => added(beforePen, d).length === 1);
  const v = added(beforePen, doc)[0];
  assert.deepEqual(doc.nodes[v].path[1], { x: 100, y: 0, handleIn: [60, 0], handleOut: [140, 0] });
  await waitFor(`document.querySelector('[data-layer-id="${v}"]')?.getAttribute('aria-selected') === 'true'`, 'vector selected');
  await press('Enter');
  await click(at(160, 300));
  await drag(at(200, 300), at(200, 260));
  await commit('mirrored handle', (d) => d.nodes[v].path[1].handleOut[1] === -40);
  assert.deepEqual(doc.nodes[v].path[1].handleIn, [60, 40]);
  assert.deepEqual([doc.nodes[v].x, doc.nodes[v].y, doc.nodes[v].width, doc.nodes[v].height], [60, 300, 200, 40]);
  await screenshot('parity-03-path-edit');
  pass('Enter edits a pen path; dragging a smooth anchor\'s handle mirrors the opposite handle');
  await drag(at(200, 260), at(220, 300), ALT);
  await commit('broken handle', (d) => d.nodes[v].path[1].handleOut[0] === 160);
  assert.deepEqual(doc.nodes[v].path[1].handleIn, [60, 40]);
  await press('z', PRIMARY);
  await commit('undo handle', (d) => d.nodes[v].path[1].handleOut[0] === 140);
  await press('z', PRIMARY | SHIFT);
  await commit('redo handle', (d) => d.nodes[v].path[1].handleOut[0] === 160);
  pass('Alt-dragging a handle moves it alone; undo and redo step through each point edit');
  await drag(at(260, 340), at(280, 360));
  await commit('anchor moved', (d) => d.nodes[v].width === 220);
  assert.deepEqual(doc.nodes[v].path[2], { x: 220, y: 60 });
  assert.deepEqual([doc.nodes[v].x, doc.nodes[v].y, doc.nodes[v].height], [60, 300, 60]);
  await driver.doubleClick(at(60, 320));
  await commit('anchor smooth', (d) => Boolean(d.nodes[v].path[0].handleOut));
  // Double-click the middle of the first segment to add an anchor there, then delete it.
  const curve = (p, q, t) => {
    const [c1, c2] = [p.handleOut ?? [p.x, p.y], q.handleIn ?? [q.x, q.y]];
    const u = 1 - t;
    return [0, 1].map((k) => u * u * u * [p.x, p.y][k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * [q.x, q.y][k]);
  };
  const [mx, my] = curve(doc.nodes[v].path[0], doc.nodes[v].path[1], 0.5);
  await driver.doubleClick(at(60 + mx, 300 + my));
  await commit('point inserted', (d) => d.nodes[v].path.length === 4);
  assert.ok(Math.abs(doc.nodes[v].path[1].x - mx) < 1 && Math.abs(doc.nodes[v].path[1].y - my) < 1);
  await press('Delete');
  await commit('point deleted', (d) => d.nodes[v].path.length === 3);
  // With the pen in path editing, a click on the path adds an anchor.
  const [px, py] = curve(doc.nodes[v].path[0], doc.nodes[v].path[1], 0.5);
  await press('p');
  await click(at(doc.nodes[v].x + px, doc.nodes[v].y + py));
  await commit('pen inserted', (d) => d.nodes[v].path.length === 4);
  await press('Escape');
  await press('v');
  pass('dragging an anchor refits the box, double-click makes an anchor smooth, double-click and the pen add anchors on the path, Delete removes one');

  // Text: letter spacing, paragraph spacing and truncation.
  const t = await draw('t', { x: 40, y: 420 }, { x: 200, y: 470 }, 'text');
  await click(await center('textarea[aria-label="Layer text"]'));
  await replaceFocused('One\nTwo\nThree');
  await leave();
  await commit('text', (d) => d.nodes[t].text === 'One\nTwo\nThree');
  await field('Letter spacing', 2, (d) => d.nodes[t].letterSpacing === 2);
  await field('Paragraph spacing', 6, (d) => d.nodes[t].paragraphSpacing === 6);
  await click(await center('input[aria-label="Truncate text"]'));
  await commit('truncate', (d) => d.nodes[t].maxLines === 1);
  await field('Max lines', 2, (d) => d.nodes[t].maxLines === 2);
  pass('letter spacing, paragraph spacing and truncation with a line limit save from the inspector');

  // Wrapping auto layout with a minimum height.
  const f = await draw('f', { x: 400, y: 40 }, { x: 560, y: 200 }, 'frame F');
  const r1 = await draw('r', { x: 410, y: 50 }, { x: 470, y: 80 }, 'r1');
  const r2 = await draw('r', { x: 480, y: 50 }, { x: 540, y: 80 }, 'r2');
  const r3 = await draw('r', { x: 410, y: 100 }, { x: 470, y: 130 }, 'r3');
  assert.deepEqual(doc.nodes[f].children, [r1, r2, r3]);
  await selectRow(f);
  await click(await center('button[aria-label="Add auto layout"]'));
  await commit('auto layout', (d) => Boolean(d.nodes[f].layout));
  await click(await center('[aria-label="Horizontal layout"]'));
  await commit('horizontal', (d) => d.nodes[f].layout.direction === 'horizontal');
  await click(await center('input[aria-label="Wrap"]'));
  await commit('wrap', (d) => d.nodes[f].layout.wrap === true);
  assert.deepEqual([doc.nodes[r3].x, doc.nodes[r3].y], [10, 40]);
  await field('Gap between rows', 8, (d) => d.nodes[f].layout.counterGap === 8);
  assert.equal(doc.nodes[r3].y, 48);
  await menu('button[aria-label^="Height sizing"]', 'Hug contents');
  await commit('hug height', (d) => d.nodes[f].verticalSizing === 'hug');
  assert.equal(doc.nodes[f].height, 88);
  await field('Min height', 120, (d) => d.nodes[f].minHeight === 120);
  assert.equal(doc.nodes[f].height, 120);
  await screenshot('parity-04-wrap');
  pass('horizontal auto layout wraps onto a second row with a row gap, hugs its height, and a minimum height clamps it');

  // Export: a frame without fill exports as a transparent PNG, and as vector SVG and PDF.
  await press('Escape');
  const g = await draw('f', { x: 400, y: 260 }, { x: 560, y: 380 }, 'frame G');
  await click(await center('button[aria-label="Remove fill"]'));
  await commit('frame without fill', (d) => !d.nodes[g].fill);
  const dot = await draw('o', { x: 420, y: 280 }, { x: 480, y: 340 }, 'ellipse in G');
  const label = await draw('t', { x: 490, y: 290 }, { x: 550, y: 320 }, 'text in G');
  assert.deepEqual(doc.nodes[g].children, [dot, label]);
  await field('Letter spacing', 1, (d) => d.nodes[label].letterSpacing === 1);
  await selectRow(g);
  await field('Layer name', 'Badge', (d) => d.nodes[g].name === 'Badge');
  await menu('button[aria-label^="Export scale"]', '1x');
  await waitFor(`!!document.querySelector('button[aria-label="Export scale: 1x"]')`, 'export scale 1x');
  const exported = async (file, format) => {
    await fs.rm(path.join(downloads, file), { force: true });
    if (format) await menu('button[aria-label^="Export format"]', format);
    await click(await driver.centerOfText('[aria-label="Export"] button', 'Export Badge'));
    const started = Date.now();
    while (Date.now() - started < 15000) {
      const bytes = await fs.readFile(path.join(downloads, file)).catch(() => undefined);
      if (bytes?.length) { await delay(200); return fs.readFile(path.join(downloads, file)); }
      await delay(100);
    }
    throw new Error(`${file} was not downloaded`);
  };
  const png = decodePng(await exported('Badge.png'));
  assert.deepEqual([png.width, png.height], [160, 120]);
  assert.equal(png.pixel(2, 2)[3], 0, 'transparent corner');
  assert.ok(near(png.pixel(50, 50), [...fillColor, 255], 2), `ellipse center ${png.pixel(50, 50)}`);
  pass('a frame without fill exports as a PNG with transparent background and the ellipse painted');
  const svg = (await exported('Badge.svg', 'SVG')).toString();
  if (shots) await fs.writeFile(path.join(shots, 'parity-badge.svg'), svg);
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="160" height="120"/);
  assert.match(svg, /<g transform="matrix\(1 0 0 1 20 20\)"[^>]*><path d="M60 30C60 [^"]*Z" fill="#859aff"\/>/, 'the ellipse is a vector path');
  assert.match(svg, /<text [^>]*letter-spacing="1"[^>]*><tspan x="0" y="[\d.]+">Text<\/tspan><\/text>/, 'the text stays text');
  assert.doesNotMatch(svg, /<image/);
  pass('SVG export keeps the ellipse as a path and the text as text, with its letter spacing');
  const pdf = await exported('Badge.pdf', 'PDF');
  if (shots) await fs.writeFile(path.join(shots, 'parity-badge.pdf'), pdf);
  assert.equal(pdf.subarray(0, 8).toString(), '%PDF-1.4');
  assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 160 120\]/);
  const streams = [...pdf.toString('latin1').matchAll(/stream\n/g)].map((match) => match.index + 7);
  const content = streams.map((start) => { try { return zlib.inflateSync(pdf.subarray(start, pdf.indexOf('\nendstream', start))).toString('latin1'); } catch { return ''; } }).find((text) => text.includes('Tj'));
  assert.ok(content, 'a content stream with text');
  assert.match(content, / c\n/, 'curves for the ellipse');
  assert.match(content, /\(Text\) Tj/);
  assert.match(content, /0\.522 0\.604 1 rg/, 'the ellipse fill color');
  pass('PDF export draws the ellipse with curve operators and the text with a text operator');

  // Reopen: every property survives leaving and reopening the document.
  const before = await saved();
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/' });
  await delay(800);
  await send('Page.navigate', { url: 'http://127.0.0.1:3456/design' });
  await waitFor(`[...document.querySelectorAll('aside button')].some((b) => b.textContent === 'Parity E2E')`, 'document list');
  await evaluate(`[...document.querySelectorAll('aside button')].find((b) => b.textContent === 'Parity E2E').click()`);
  await waitFor(`!!document.querySelector('[data-layer-id="${v}"]')`, 'reopened layers');
  const reopened = await saved();
  assert.deepEqual(reopened.nodes, before.nodes);
  await delay(300);
  await screenshot('parity-05-reopened');
  pass('the document reopens with strokes, effects, gradients, paths, text and layout settings intact');
}, () => fs.rm(project, { recursive: true, force: true }));
