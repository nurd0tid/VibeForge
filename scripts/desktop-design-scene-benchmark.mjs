// Response of the Design Studio canvas on a large scene: frame times, input delay, memory, what crosses the bridge,
// and whether the graphics card, the software fallback and the exports draw the same picture.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then, with no other test window open,
//   VIBEFORGE_E2E_GUI_SLOTS=1 node scripts/desktop-design-scene-benchmark.mjs [output-directory] [layers]
// Every number is measured in the real window with real pointer and wheel input. Frame times are what the display got
// on this machine; `work` is the time the app itself spent drawing a frame.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const out = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (out) await fs.mkdir(out, { recursive: true });
const wanted = Math.min(9000, Number(process.argv[3]) || 3000);
const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-scene-benchmark-')));
const downloads = path.join(project, 'downloads');
await fs.mkdir(downloads);

/** Boards of 50 layers: cards with text, gradients, shadows, round avatars and curves, as in an app design. */
function boards(count, pageId) {
  const operations = [];
  for (let board = 0; board < count; board++) {
    const id = `board-${board}`;
    operations.push({ type: 'addNode', id, pageId, kind: 'frame', name: `Board ${board + 1}`, x: (board % 10) * 420, y: Math.floor(board / 10) * 760, width: 375, height: 700, fill: '#f6f7fb' });
    const add = (key, kind, x, y, width, height, { fontSize, ...extra } = {}) => {
      operations.push({ type: 'addNode', id: `${id}-${key}`.replace(' ', '-'), pageId, parentId: id, kind, name: key, x, y, width, height, fill: '#222230', ...extra });
      if (fontSize) patch(key, { fontSize });
    };
    const patch = (key, value) => operations.push({ type: 'updateNode', id: `${id}-${key}`.replace(' ', '-'), patch: value });
    for (let row = 0; row < 7; row++) {
      const y = 16 + row * 96;
      add(`card ${row}`, 'rectangle', 16, y, 343, 84, { fill: '#ffffff' });
      patch(`card ${row}`, { cornerRadius: 14, shadows: [{ x: 0, y: 4, blur: 12, color: '#00000022' }] });
      add(`avatar ${row}`, 'ellipse', 28, y + 18, 48, 48, { fill: '#859aff' });
      patch(`avatar ${row}`, { gradient: { angle: 45, stops: [{ color: '#859aff', position: 0 }, { color: '#22c7a9', position: 1 }] } });
      add(`title ${row}`, 'text', 88, y + 18, 130, 20, { text: `Stock ${board * 7 + row}`, fontSize: 15 });
      add(`note ${row}`, 'text', 88, y + 44, 130, 16, { text: 'Updated today', fontSize: 12, fill: '#70758a' });
      add(`price ${row}`, 'text', 262, y + 18, 85, 20, { text: `$${(board * 13 + row * 7) % 900}.20`, fontSize: 15 });
      add(`tag ${row}`, 'rectangle', 290, y + 46, 57, 20, { fill: '#22c7a933' });
      add(`dot ${row}`, 'ellipse', 296, y + 52, 8, 8, { fill: '#22c7a9' });
    }
  }
  return operations;
}
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)] : 0; };
const summary = (values) => ({ p50: +percentile(values, 50).toFixed(1), p95: +percentile(values, 95).toFixed(1), max: +Math.max(0, ...values).toFixed(1) });
const report = { machine: { cpu: os.cpus()[0].model, memoryGB: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()} ${os.arch()}`, loadBefore: os.loadavg().map((n) => +n.toFixed(1)) }, scene: {}, memoryMB: {}, modes: {}, bridge: {}, accuracy: {} };

await journeys('Design scene benchmark', launchWorkspace({ project, shots: out, mainProcess: true }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, screenshot, send, main } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });
  const memory = async () => { await send('HeapProfiler.collectGarbage'); await delay(500); const processes = await main(`(() => { const sum = {}; for (const entry of require('electron').app.getAppMetrics()) sum[entry.type] = (sum[entry.type] ?? 0) + entry.memory.workingSetSize / 1024; return Object.fromEntries(Object.entries(sum).map(([type, value]) => [type, Math.round(value)])); })()`); const { usedJSHeapSize } = await evaluate('({ usedJSHeapSize: performance.memory.usedJSHeapSize })'); return { ...processes, tabScriptHeap: Math.round(usedJSHeapSize / 2 ** 20) }; };
  report.machine.electron = await main(`({ electron: process.versions.electron, chrome: process.versions.chrome, features: require('electron').app.getGPUFeatureStatus() })`);
  const engine = path.join('crates', 'visual-core', 'target', 'release', `vibeforge-visual-core${process.platform === 'win32' ? '.exe' : ''}`);
  report.machine.engineBinaryKB = Math.round((await fs.stat(engine)).size / 1024);

  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  const location = { kind: 'project', path: project };
  const request = (value) => evaluate(`window.vibeforgeDesktop.design(${JSON.stringify(value)}).then((result) => result.error ? { error: result.error } : { id: result.data.id, revision: result.data.document.revision, pageId: result.data.document.pages[0].id, layers: result.data.scene.nodes.length })`);
  let view = await request({ action: 'create', location, name: 'Large' });
  const all = boards(Math.ceil(wanted / 50), view.pageId);
  for (let index = 0; index < all.length; index += 100) {
    view = await request({ action: 'apply', location, id: view.id, revision: view.revision, operations: all.slice(index, index + 100) });
    assert.equal(view.error, undefined, view.error);
  }
  const folder = path.join(project, '.vibeforge', 'design');
  const file = (await fs.readdir(folder)).find((name) => name.endsWith('.vfdesign.json'));
  const saved = async () => JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
  report.scene = { layers: view.layers, documentKB: Math.round((await fs.stat(path.join(folder, file))).size / 1024) };
  report.memoryMB.beforeOpening = await memory();

  // Count what the canvas sends to the main process from here on.
  await main(`(() => { const { ipcMain } = require('electron'); const handlers = ipcMain._invokeHandlers; const original = handlers.get('vibeforge:design'); globalThis.__calls = [];
    handlers.set('vibeforge:design', async (event, request) => { const started = performance.now(); const result = await original(event, request); globalThis.__calls.push({ action: request.action, sent: JSON.stringify(request).length, received: JSON.stringify(result).length, ms: Math.round(performance.now() - started) }); return result; }); })()`);
  const calls = () => main('globalThis.__calls.splice(0)');

  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  if (await evaluate(`[...document.querySelectorAll('[role="radio"]')].some((entry) => entry.textContent === 'This project')`)) await click(await centerOfText('[role="radio"]', 'This project'));
  await waitFor(`[...document.querySelectorAll('ul[aria-label="Designs"] button')].some((entry) => entry.textContent.includes('Large'))`, 'the design is listed');
  const opening = Date.now();
  await click(await centerOfText('ul[aria-label="Designs"] button', 'Large'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]') && document.querySelectorAll('[data-layer-id]').length > 0`, 'the design', 60000);
  report.scene.openMs = Date.now() - opening;
  await delay(2500);
  report.memoryMB.opened = await memory();
  report.bridge.open = await calls();
  const canvas = await driver.box('canvas[aria-label="Design canvas"]');
  const middle = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };

  // Frame times: the gap between animation frames; work: time inside the app's own frame callbacks; delay: from the
  // moment the system made the input to the end of the frame that shows it.
  await evaluate(`(() => {
    const original = window.requestAnimationFrame.bind(window); const meter = window.__meter = { on: false, gaps: [], work: [], delays: [], last: 0, input: 0 };
    const note = (event) => { if (!meter.input) meter.input = event.timeStamp; };
    addEventListener('pointermove', note, true); addEventListener('wheel', note, { capture: true, passive: true });
    window.requestAnimationFrame = (callback) => original((time) => { const started = performance.now(); callback(time); const ended = performance.now(); if (meter.on && callback !== tick) { meter.work.push(ended - started); if (meter.input) { meter.delays.push(ended - meter.input); meter.input = 0; } } });
    const tick = (time) => { if (meter.on && meter.last) meter.gaps.push(time - meter.last); meter.last = time; original(tick); };
    original(tick); })()`);
  const measure = async (name, gesture) => {
    await evaluate(`Object.assign(window.__meter, { on: true, gaps: [], work: [], delays: [], input: 0, last: 0 })`);
    await gesture();
    const { gaps, work, delays } = await evaluate(`(window.__meter.on = false, window.__meter)`);
    const result = { frames: gaps.length, frameMs: summary(gaps), workMs: summary(work), inputDelayMs: summary(delays), slowFramesPct: +(100 * gaps.filter((gap) => gap > 25).length / Math.max(1, gaps.length)).toFixed(1) };
    console.log(`  ${name}: ${JSON.stringify(result)}`);
    return result;
  };
  const pace = async (steps, step) => { for (let index = 0; index < steps; index++) { const started = Date.now(); await step(index); await delay(Math.max(0, 8 - (Date.now() - started))); } };
  const wheel = (deltaX, deltaY, modifiers = 0) => mouse('mouseWheel', middle.x, middle.y, { deltaX, deltaY, modifiers });
  const key = async (code, shift) => { const extra = { code, key: code === 'Digit1' ? '!' : ')', modifiers: shift ? 8 : 0, windowsVirtualKeyCode: code === 'Digit1' ? 49 : 48 }; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...extra }); await delay(500); };
  const pixels = () => evaluate(`(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); const c = document.querySelector('canvas[aria-label="Design canvas"]'); return c.toDataURL('image/png').split(',')[1]; })()`);

  const compare = (first, second, profile) => evaluate(`(async () => {
    const load = async (data) => createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob()${profile ? '' : ", { colorSpaceConversion: 'none' }"});
    const [a, b] = await Promise.all([load(${JSON.stringify(first.toString('base64'))}), load(${JSON.stringify(second.toString('base64'))})]);
    const [width, height] = [a.width, a.height];
    const read = (image) => { const c = new OffscreenCanvas(width, height); const g = c.getContext('2d'); g.drawImage(image, 0, 0, width, height); return g.getImageData(0, 0, width, height).data; };
    const [x, y] = [read(a), read(b)]; let sum = 0, different = 0;
    for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); sum += d; if (d > 40) different++; }
    return { width, height, otherSize: [b.width, b.height], meanDifference: +(sum / (x.length / 4)).toFixed(3), visiblyDifferentPct: +(100 * different / (x.length / 4)).toFixed(3) }; })()`);
  const block = (await saved()).nodes['board-0'];
  const run = async (mode) => {
    const result = {};
    await evaluate(`document.activeElement?.blur()`);
    await key('Digit1', true); // the whole design in view
    result.panWholeScene = await measure(`${mode}, pan, every layer in view`, () => pace(120, (index) => wheel(index % 40 < 20 ? 6 : -6, 4 * Math.sign(index % 40 - 20))));
    result.zoom = await measure(`${mode}, zoom in and out`, () => pace(120, (index) => wheel(0, index < 60 ? -12 : 12, 2)));
    await key('Digit0', true);
    await key('Digit1', true);
    // The first board, dragged as a whole with its 49 children, found where the fitted view draws it.
    const spot = await evaluate(`(() => { const c = document.querySelector('canvas[aria-label="Design canvas"]').getBoundingClientRect(); const [w, h] = [${420 * 9 + 375}, ${760 * Math.floor((Math.ceil(wanted / 50) - 1) / 10) + 700}]; const scale = Math.min(8, (c.width - 80) / w, (c.height - 80) / h); return { scale, x: c.x + c.width / 2 - w / 2 * scale + 187 * scale, y: c.y + c.height / 2 - h / 2 * scale + 5 * scale }; })()`);
    await calls();
    result.pressLayer = await measure(`${mode}, press a frame to select it`, async () => { await mouse('mousePressed', spot.x, spot.y, { button: 'left', buttons: 1, clickCount: 1 }); await delay(1000); });
    result.dragFrame = await measure(`${mode}, drag a frame of 50 layers`, () => pace(120, (index) => mouse('mouseMoved', spot.x + Math.round(index / 2), spot.y + Math.round(index / 3), { button: 'left', buttons: 1 })));
    const during = await calls();
    const dragged = Buffer.from(await pixels(), 'base64');
    await mouse('mouseReleased', spot.x + 60, spot.y + 40, { button: 'left', clickCount: 1 });
    for (const started = Date.now(); Date.now() - started < 20000; await delay(50)) { const now = (await saved().catch(() => undefined))?.nodes['board-0']; if (now && now.x !== block.x) break; }
    const moved = (await saved()).nodes['board-0'];
    assert.notEqual(moved.x, block.x, 'the dragged frame was saved');
    await waitFor(`document.body.innerText.includes('Saved')`, 'saved', 20000);
    const dropped = await compare(dragged, Buffer.from(await pixels(), 'base64'));
    console.log(`  ${mode}, picture while dragging against the saved design: ${JSON.stringify(dropped)}`);
    assert.ok(dropped.visiblyDifferentPct < 0.3, 'the canvas shows during the drag what is saved after it');
    const commit = (await calls()).filter((call) => call.action === 'apply');
    assert.deepEqual(during.filter((call) => call.action !== 'remember-page'), [], 'nothing crosses the bridge while dragging');
    assert.equal(commit.length, 1, 'one request when the drag ends');
    report.bridge[`${mode}Drag`] = { requestsWhileDragging: 0, commit: commit[0] };
    console.log(`  ${mode}, bridge: ${JSON.stringify(report.bridge[`${mode}Drag`])}`);
    await evaluate(`document.activeElement?.blur()`);
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: process.platform === 'darwin' ? 4 : 2, commands: [] });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90 });
    for (const started = Date.now(); Date.now() - started < 20000; await delay(50)) if ((await saved().catch(() => undefined))?.nodes['board-0'].x === block.x) break;
    await waitFor(`document.body.innerText.includes('Saved')`, 'saved', 20000);
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseMoved', canvas.x + 5, canvas.y + canvas.height - 5);
    await key('Digit1', true);
    report.modes[mode] = result;
    report.memoryMB[mode] = await memory();
  };

  await run('gpu');
  await screenshot('scene-gpu');
  const gpuPicture = Buffer.from(await pixels(), 'base64');
  await evaluate(`document.querySelector('canvas[aria-label="Design canvas"]').dispatchEvent(new Event('contextlost'))`);
  await waitFor(`document.querySelector('canvas[aria-label="Design canvas"]').dataset.renderMode === 'software'`, 'software drawing', 8000);
  await delay(500);
  await run('software');
  await screenshot('scene-software');
  const softwarePicture = Buffer.from(await pixels(), 'base64');
  pass(`a scene of ${report.scene.layers} layers is panned, zoomed and edited with the graphics card and without it; nothing crosses the bridge during a drag, and one request when it ends (CORE-REN-0002)`);

  // --- The same picture from every renderer ----------------------------------------------------------------
  report.accuracy.gpuAgainstSoftware = await compare(gpuPicture, softwarePicture);
  await click(await center('[data-layer-id="board-0"] button.flex-1').catch(async () => { await evaluate(`document.querySelector('[data-layer-id]').closest('[role="tree"], ul, div').scrollTo(0, 1e7)`); await delay(500); return center('[data-layer-id="board-0"] button.flex-1'); }));
  const menu = async (selector, label) => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`); await click(await center(selector)); await delay(300); await click(await centerOfText('[role="menuitem"], [role="menuitemradio"], [role="option"]', label)); await delay(200); };
  const exported = async (name, format) => {
    if (format) await menu('button[aria-label^="Export format"]', format);
    await click(await centerOfText('[aria-label="Export"] button', 'Export Board 1'));
    for (const started = Date.now(); Date.now() - started < 20000; await delay(100)) if ((await fs.readFile(path.join(downloads, name)).catch(() => undefined))?.length) { await delay(300); return path.join(downloads, name); }
    throw new Error(`${name} was not exported: ${await fs.readdir(downloads)}`);
  };
  await waitFor(`[...document.querySelectorAll('[aria-label="Export"] button')].some((entry) => entry.textContent.includes('Export Board 1'))`, 'the export section');
  const png = await fs.readFile(await exported('Board 1@2x.png'));
  if (process.platform === 'darwin') {
    // The exported PDF drawn by macOS (Quartz), which shares no code with the canvas.
    const pdf = await exported('Board 1.pdf', 'PDF');
    const drawn = path.join(downloads, 'quartz.png');
    await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'png', '--resampleHeightWidth', '1400', '750', pdf, '--out', drawn]);
    report.accuracy.canvasAgainstQuartz = await compare(png, await fs.readFile(drawn), true);
    // The soft shadow 8 points under the first card: as wide in the file as on the canvas.
    const under = (file) => evaluate(`(async () => { const image = await createImageBitmap(await (await fetch('data:image/png;base64,${file.toString('base64')}')).blob()); const g = new OffscreenCanvas(image.width, image.height).getContext('2d'); g.drawImage(image, 0, 0); return [...g.getImageData(380, 216, 1, 1).data]; })()`);
    const [onCanvas, inFile] = [await under(png), await under(await fs.readFile(drawn))];
    report.accuracy.shadowUnderCard = { onCanvas, inFile };
    assert.ok(onCanvas.every((value, channel) => Math.abs(value - inFile[channel]) <= 4), `the shadow is ${inFile} in the PDF and ${onCanvas} on the canvas`);
    if (out) { await fs.copyFile(drawn, path.join(out, 'board-quartz.png')); await fs.writeFile(path.join(out, 'board-canvas.png'), png); }
  }
  console.log(`  accuracy: ${JSON.stringify(report.accuracy)}`);
  assert.ok(report.accuracy.gpuAgainstSoftware.visiblyDifferentPct < 0.5, 'software drawing shows the same picture');
  pass('the graphics card, the software fallback and the exports show the same scene, measured (CORE-REN-0001)');
  report.machine.loadAfter = os.loadavg().map((n) => +n.toFixed(1));
  console.log(JSON.stringify({ scene: report.scene, memoryMB: report.memoryMB, machine: report.machine }, null, 1));
  if (out) await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
}, () => fs.rm(project, { recursive: true, force: true }));
