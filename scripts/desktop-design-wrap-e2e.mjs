// Design Studio text wrapping journeys in a real Electron window: auto width, auto height and fixed boxes, the live
// text editor, long words, explicit line breaks, mixed sizes, right-to-left text, fill and hug auto layout with one
// undo step, and the same lines in SVG, PNG and PDF exports.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-wrap-e2e.mjs [screenshot-directory]
// Assertions read the saved document, canvas pixels and the exported files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-wrap-e2e-'));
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

await journeys('Design text wrap', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Wrap E2E' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const canvas = await box('canvas[aria-label="Design canvas"]');
  const at = (x, y) => ({ x: canvas.x + 44 + x, y: canvas.y + 44 + y });
  let doc = await until(() => true, 'created');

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

  const edit = async (point, value) => {
    await driver.doubleClick(point);
    await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Edit text layer'`, 'inline text editor');
    await replaceFocused(value);
  };
  const finish = async (id, value) => {
    await press('Escape');
    await commit(`text ${value}`, (d) => d.nodes[id].text === value);
  };
  /** Painted rows of text in a scene rectangle: each with its top, bottom and horizontal ink extent. */
  const rows = (x, y, w, h) => evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.querySelector('canvas[aria-label="Design canvas"]');
    const r = c.width / c.getBoundingClientRect().width;
    const d = c.getContext('2d').getImageData(Math.round((44 + ${x}) * r), Math.round((44 + ${y}) * r), Math.round(${w} * r), Math.round(${h} * r));
    const out = [];
    for (let row = 0; row < d.height; row++) {
      let min = Infinity, max = -1;
      for (let col = 0; col < d.width; col++) { const i = (row * d.width + col) * 4; if (d.data[i] > 140 && d.data[i + 1] > 140 && d.data[i + 2] > 140) { min = Math.min(min, col); max = Math.max(max, col); } }
      if (max < 0) continue;
      const last = out.at(-1);
      if (last && last.bottom * r >= row - 1) { last.bottom = row / r; last.min = Math.min(last.min, min / r); last.max = Math.max(last.max, max / r); }
      else out.push({ top: row / r, bottom: row / r, min: min / r, max: max / r });
    }
    resolve(out);
  })))`);
  const create = async (label, act) => {
    const before = doc;
    await press('t');
    await act();
    await commit(label, (d) => added(before, d).length === 1);
    return added(before, doc)[0];
  };
  const LINE = 19.2; // 16 px text at the default line height of 1.2

  // Clicked text grows sideways; a new width makes it wrap, as one undo step.
  const quick = 'The quick brown fox jumps over the lazy dog';
  const grown = await create('clicked text', () => click(at(40, 40)));
  assert.equal(doc.nodes[grown].textResize, 'autoWidth', 'clicked text follows its content');
  assert.ok(doc.nodes[grown].width < 60, 'its box fits the placeholder');
  await edit(at(50, 48), quick);
  await finish(grown, quick);
  close(doc.nodes[grown].height, LINE, 'auto width stays on one line');
  const one = doc.nodes[grown].width;
  assert.ok(one > 250, `one long line: ${one}`);
  await field('Width', 120, (d) => d.nodes[grown].width === 120 && d.nodes[grown].height > LINE * 2);
  assert.equal(doc.nodes[grown].textResize, 'autoHeight', 'a typed width keeps the width and lets the height follow');
  const lines = Math.round(doc.nodes[grown].height / LINE);
  close(doc.nodes[grown].height, lines * LINE, 'the height is whole lines');
  await unselect();
  // A grapheme at each line is inked inside the box and nowhere beside it.
  const { x: gx, y: gy, height: gh } = doc.nodes[grown];
  assert.ok((await rows(gx, gy, 122, gh)).length >= lines - 1, 'every line is painted');
  assert.equal((await rows(gx + 122, gy, 250, gh)).length, 0, 'nothing is painted past the width');
  await screenshot('wrap-01-width');
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo width', (d) => Math.abs(d.nodes[grown].width - one) < 0.02);
  close(doc.nodes[grown].height, LINE, 'one undo restores the width and the height');
  assert.equal(doc.nodes[grown].textResize, 'autoWidth');
  await press('z', PRIMARY | SHIFT, 'KeyZ');
  await commit('redo width', (d) => d.nodes[grown].width === 120 && d.nodes[grown].height > LINE * 2);
  pass('clicked text grows on one line; giving it a width wraps it between words and fits the height; one undo restores both and one redo wraps again (FD-TEXT-WRAP-0001)');

  // A dragged box is fixed: long words, explicit breaks, and the same lines while typing.
  const fixed = await create('dragged text', () => drag(at(240, 40), at(400, 200)));
  assert.ok(!doc.nodes[fixed].textResize, 'a dragged text box keeps its size');
  const mixed = 'Alpha beta gamma delta\n\nSupercalifragilisticexpialidocious end';
  await edit(at(250, 48), mixed);
  const typing = await rows(240, 40, 160, 220);
  const field1 = await evaluate(`(() => { const t = document.querySelector('[aria-label="Edit text layer"]'); return { scroll: t.scrollHeight, client: t.clientHeight }; })()`);
  await screenshot('wrap-02-editing');
  await finish(fixed, mixed);
  await unselect();
  const still = await rows(240, 40, 160, 220);
  assert.equal(typing.length, still.length, `the editor shows the same lines: ${JSON.stringify([typing, still])}`);
  typing.forEach((line, index) => { close(line.top, still[index].top, `line ${index} top`, 0.6); close(line.max, still[index].max, `line ${index} width`, 0.6); });
  assert.ok(still.every((line) => line.max <= 160.5), 'long words stay inside the box');
  assert.ok(still.length >= 4, `two lines, a blank one and two of the long word: ${JSON.stringify(still)}`);
  assert.ok(field1.scroll <= field1.client + 1, `the field breaks its lines at the same words: ${JSON.stringify(field1)}`);
  assert.equal(doc.nodes[fixed].height, 160, 'a fixed box keeps its height');
  pass('a dragged text box wraps words, breaks a word longer than the line, keeps explicit and blank lines, and paints the same lines while typing as after (FD-TEXT-WRAP-0001)');

  // Exports draw the lines of the canvas.
  await selectRow(fixed);
  const name = doc.nodes[fixed].name;
  await exportAs('SVG', `Export ${name}`);
  const svg = (await downloaded(`${name}.svg`)).toString();
  const drawn = [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>|<text[^>]*>([^<]+)<\/text>/g)].map((match) => match[1] ?? match[2]).filter(Boolean);
  assert.equal(drawn.join('').replace(/\s/g, ''), mixed.replace(/\s/g, ''), `all of the text is in the SVG: ${JSON.stringify(drawn)}`);
  assert.equal(drawn.length, still.length, `one SVG line per canvas line: ${JSON.stringify(drawn)}`);
  await exportAs('PDF', `Export ${name}`);
  const raw = (await downloaded(`${name}.pdf`)).toString('latin1');
  // Page content is compressed; join every stream that inflates.
  const pdf = raw + [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((match) => { try { return inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { return ''; } }).join('\n');
  assert.equal((pdf.match(/ Tj ET/g) ?? []).length - (pdf.match(/\(\) Tj ET|<> Tj ET/g) ?? []).length, still.length, `one PDF line per canvas line: ${pdf.slice(0, 1500)}`);
  await exportAs('PNG', `Export ${name}`);
  const png = (await fs.readdir(downloads)).length && await (async () => {
    for (const started = Date.now(); Date.now() - started < 20000; await delay(100)) {
      const file = (await fs.readdir(downloads)).find((entry) => entry.endsWith('.png'));
      if (file) { await delay(250); return fs.readFile(path.join(downloads, file)); }
    }
    throw new Error('no PNG');
  })();
  const pngRows = await evaluate(`(async () => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,${png.toString('base64')}')).blob());
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const g = c.getContext('2d'); g.drawImage(image, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let count = 0, inside = false;
    for (let y = 0; y < c.height; y++) { let ink = false; for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 120) { ink = true; break; } if (ink && !inside) count++; inside = ink; }
    return count;
  })()`);
  assert.equal(pngRows, still.length, 'one PNG line per canvas line');
  pass('SVG, PDF and PNG exports draw the same wrapped lines as the canvas (FD-TEXT-WRAP-0001)');

  // Mixed sizes: part of an auto-height text in a larger size moves the breaks and the height.
  await selectRow(grown);
  const plainHeight = doc.nodes[grown].height;
  await driver.doubleClick(at(50, 48));
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Edit text layer'`, 'inline text editor');
  await evaluate(`document.activeElement.setSelectionRange(4, 8)`);
  await press('ArrowRight', SHIFT);
  await waitFor(`!!document.querySelector('input[aria-label="Selection font size"]')`, 'selection toolbar');
  await click(await center('input[aria-label="Selection font size"]'));
  await replaceFocused('40');
  await press('Enter');
  await commit('larger word', (d) => d.nodes[grown].textRanges?.some((range) => range.fontSize === 40) && d.nodes[grown].height > plainHeight + 20);
  await click(await center('textarea[aria-label="Edit text layer"]'));
  await press('Escape');
  await unselect();
  const big = await rows(doc.nodes[grown].x, doc.nodes[grown].y, 122, doc.nodes[grown].height);
  assert.ok(big.some((line) => line.bottom - line.top > 24), `a tall line: ${JSON.stringify(big)}`);
  await screenshot('wrap-03-mixed');
  pass('a larger word inside wrapped text takes a taller line and the height follows (FD-TEXT-WRAP-0001)');

  // Right-to-left text wraps from the right edge.
  const hebrew = 'שלום עולם זהו טקסט ארוך שנשבר לשורות';
  const rtl = await create('right-to-left box', () => drag(at(440, 40), at(560, 160)));
  await edit(at(450, 48), hebrew);
  await finish(rtl, hebrew);
  await button('Align text right');
  await commit('right aligned', (d) => d.nodes[rtl].textAlign === 'right');
  await unselect();
  const hebrewRows = await rows(440, 40, 122, 120);
  assert.ok(hebrewRows.length >= 2, `wrapped: ${JSON.stringify(hebrewRows)}`);
  assert.ok(hebrewRows.every((line) => line.max > 114 && line.min >= 0), `every line ends at the right edge: ${JSON.stringify(hebrewRows)}`);
  await screenshot('wrap-04-rtl');
  pass('right-to-left text wraps and its lines keep to the right edge (FD-TEXT-WRAP-0001)');

  // Auto layout: text that fills its container wraps to it, and the hugging container grows, in one undo step.
  const other = await create('second paragraph', () => click(at(60, 320)));
  await edit(at(70, 328), 'Short label');
  await finish(other, 'Short label');
  const flow = await create('flow text', () => click(at(60, 300 + 60)));
  await edit(at(70, 368), quick);
  await finish(flow, quick);
  const stack = await wrap([other, flow]);
  await selectRow(stack);
  assert.equal(doc.nodes[stack].layout.direction, 'vertical');
  await selectRow(flow);
  await menu('button[aria-label^="Width sizing"]', 'Fill container');
  await commit('fill', (d) => d.nodes[flow].horizontalSizing === 'fill' && d.nodes[flow].textResize === 'autoHeight');
  await selectRow(stack);
  const tall = doc.nodes[stack].height;
  await menu('button[aria-label^="Width sizing"]', 'Fixed');
  await commit('fixed stack', (d) => (d.nodes[stack].horizontalSizing ?? 'fixed') === 'fixed');
  const wide = doc.nodes[stack].width;
  await field('Width', 180, (d) => d.nodes[stack].width === 180 && d.nodes[flow].height > LINE * 1.5);
  const inner = 180 - doc.nodes[stack].layout.padding[1] - doc.nodes[stack].layout.padding[3];
  close(doc.nodes[flow].width, inner, 'the text takes the container width');
  const flowLines = Math.round(doc.nodes[flow].height / LINE);
  close(doc.nodes[flow].height, flowLines * LINE, 'whole lines');
  close(doc.nodes[stack].height - tall, (flowLines - 1) * LINE, 'the hugging container grows by the added lines', 0.1);
  await screenshot('wrap-05-layout');
  await press('z', PRIMARY, 'KeyZ');
  await commit('undo container width', (d) => Math.abs(d.nodes[stack].width - wide) < 0.02);
  close(doc.nodes[flow].height, LINE, 'one undo restores the container and the text');
  close(doc.nodes[stack].height, tall, 'and the container height');
  pass('text set to Fill container wraps to a resized container, its height follows, the hugging container grows, and one undo restores all of it (FD-TEXT-WRAP-0001)');

  // Text on a path: the Text tool on a vector's outline, typing, moving along it, the other side, exports, removal.
  const beforePath = doc;
  await press('p');
  for (const [x, y] of [[300, 480], [400, 400], [500, 480]]) await click(at(x, y));
  await press('Enter');
  await commit('vector', (d) => added(beforePath, d).length === 1);
  const vector = added(beforePath, doc)[0];
  await press('t');
  await click(at(350, 440));
  await commit('text on path', (d) => !d.nodes[vector] && Object.values(d.nodes).some((node) => node.textPath));
  const curved = Object.keys(doc.nodes).find((id) => doc.nodes[id].textPath);
  close(doc.nodes[curved].textPath.start, 0.25, 'the text starts where the path was clicked', 0.02);
  assert.equal(doc.nodes[curved].path.length, 3);
  await waitFor(`!!document.querySelector('input[aria-label="Path start"]')`, 'path controls');
  await field('Path start', 0, (d) => d.nodes[curved].textPath.start === 0);
  await edit(at(400, 440), 'Up the hill and down again');
  const live = await rows(290, 380, 220, 110);
  assert.ok(live.length >= 1 && live[0].top < 19, `typing shows on the path: ${JSON.stringify(live)}`);
  await finish(curved, 'Up the hill and down again');
  await unselect();
  // Ink on the left slope above the line from (300, 480) to (400, 400), and none well below it.
  const ink = (x, y, w, h) => rows(x, y, w, h).then((found) => found.length);
  assert.ok(await ink(330, 425, 20, 20), 'letters stand on the rising side');
  assert.ok(await ink(450, 415, 25, 25), 'and continue on the falling side');
  assert.equal(await ink(360, 462, 80, 18), 0, 'none lie under the path');
  await screenshot('wrap-06-path');
  await selectRow(curved);
  await exportAs('SVG', 'Export Text on path');
  const pathSvg = (await downloaded('Text on path.svg')).toString();
  const turned = [...pathSvg.matchAll(/<text transform="matrix\(([^)]*)\)"[^>]*>([^<]*)<\/text>/g)];
  assert.equal(turned.map((match) => match[2]).join(''), 'Up the hill and down again');
  assert.ok(Number(turned[0][1].split(' ')[1]) < -0.5 && Number(turned.at(-1)[1].split(' ')[1]) > 0.5, 'SVG letters turn with the path');
  await exportAs('PDF', 'Export Text on path');
  const rawPath = (await downloaded('Text on path.pdf')).toString('latin1');
  const pathPdf = [...rawPath.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((match) => { try { return inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { return ''; } }).join('\n');
  assert.equal((pathPdf.match(/ Tj ET/g) ?? []).length, 26, 'PDF places each character');
  await click(await driver.centerOfText('aside[aria-label="Design properties"] button', 'Flip side'));
  await commit('flipped', (d) => d.nodes[curved].textPath.flip === true);
  await unselect();
  await screenshot('wrap-07-flipped');
  assert.ok(await ink(432, 442, 25, 20), 'flipped text hangs under the path');
  await selectRow(curved);
  await field('Width', 300, (d) => Math.abs(Math.max(...d.nodes[curved].path.map((point) => point.x)) - 300) < 0.01);
  // The properties are drawn again for the new revision before the button is ready.
  await waitFor(`document.querySelector('input[aria-label="Width"]')?.value === '300' && document.querySelector('header [aria-live]')?.textContent === 'Saved'`, 'saved width');
  // Away from the panel's bottom edge, where a click can land on an overlay scrollbar.
  await evaluate(`[...document.querySelectorAll('aside[aria-label="Design properties"] button')].find((entry) => entry.textContent === 'Remove from path').scrollIntoView({ block: 'center' })`);
  await delay(200);
  await click(await driver.centerOfText('aside[aria-label="Design properties"] button', 'Remove from path'));
  await commit('removed', (d) => !d.nodes[curved].textPath && !d.nodes[curved].path?.length);
  pass('the Text tool puts text on a vector path from the clicked point; it follows the path while typing, in SVG and PDF, flips sides, scales with its box and comes off the path (FD-TEXT-0013)');

  // Reopen: the saved boxes stay as they are.
  const { revision } = doc;
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await driver.centerOfText('aside button', 'Wrap E2E'));
  await waitFor(`!!document.querySelector('[data-layer-id="${grown}"]')`, 'reopened layers');
  await delay(500);
  assert.equal((await saved()).revision, revision, 'opening a design does not change it');
  pass('reopening keeps the saved text boxes without an edit (FD-TEXT-WRAP-0001)');
});
if (process.exitCode) process.exit(process.exitCode);
