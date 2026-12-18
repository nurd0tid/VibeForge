// Design Studio advanced journeys in a real Electron window: boolean operations (subtract, union, undo/redo,
// flatten), outline stroke, masks, variables with collections and modes, styled text ranges, component variants and
// component properties with instance values, prototype connections presented with a working player, conditional
// actions, Change to with smart animate, multi-page presentation, constraints, layout grids, letter case, luminance
// masks, background blur, inline text styling, PDF font embedding, Dev Mode code, SVG/PDF export of booleans and
// masks, and reopening the saved document.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-advanced-e2e.mjs [screenshot-directory]
// Uses a disposable project and an isolated profile. Input is mouse and keyboard through Chrome DevTools Protocol,
// except native <select> popups, which CDP cannot drive on macOS: those are set through the element's value setter
// plus a change event, exactly what a choice dispatches. Assertions read the saved document, canvas pixels and files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, PRIMARY, SHIFT, journeys, launchWorkspace, mac } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const CTRL = 2;
const META = 4;
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-advanced-e2e-'));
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

await journeys('Design advanced', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, screenshot } = driver;
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Advanced E2E' });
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
  const fillColor = [0x85, 0x9a, 0xff];
  const red = [255, 0, 0];
  const green = [0, 255, 0];
  const exported = async (name, format) => {
    const file = `${name}.${format.toLowerCase()}`;
    await fs.rm(path.join(downloads, file), { force: true });
    await click(await center('button[aria-label^="Export format"]'));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(format)})`, `${format} item`);
    await click(await menuItemPoint(driver, format));
    await click(await driver.centerOfText('[aria-label="Export"] button', `Export ${name}`));
    const started = Date.now();
    while (Date.now() - started < 30000) {
      const bytes = await fs.readFile(path.join(downloads, file)).catch(() => undefined);
      if (bytes?.length) { await delay(200); return fs.readFile(path.join(downloads, file)); }
      await delay(100);
    }
    throw new Error(`${file} was not downloaded`);
  };
  const pdfContent = (pdf) => {
    const text = pdf.toString('latin1');
    const streams = [...text.matchAll(/stream\n/g)].map((match) => match.index + 7);
    return streams.map((start) => { try { return zlib.inflateSync(pdf.subarray(start, pdf.indexOf('\nendstream', start))).toString('latin1'); } catch { return ''; } }).find((body) => / cm\n/.test(body)) ?? '';
  };

  // Boolean operations: subtract with the keyboard, switch to union in the inspector, undo and redo, then flatten.
  const a = await draw('r', { x: 40, y: 40 }, { x: 140, y: 140 }, 'rectangle A');
  const b = await draw('r', { x: 90, y: 90 }, { x: 190, y: 190 }, 'rectangle B');
  await selectRow(a);
  await selectRow(b, PRIMARY);
  await press('S', ALT | SHIFT, 'KeyS');
  await commit('subtract', (d) => Object.values(d.nodes).some((node) => node.booleanOperation === 'subtract'));
  const bool = Object.keys(doc.nodes).find((id) => doc.nodes[id].booleanOperation === 'subtract');
  assert.deepEqual(doc.nodes[bool].children, [a, b]);
  assert.equal(doc.nodes[bool].kind, 'boolean');
  await paints(60, 60, fillColor, true, 'subtract keeps the uncovered part of A');
  await paints(120, 120, fillColor, false, 'subtract removes the overlap');
  await paints(170, 170, fillColor, false, 'subtract does not paint B');
  await choose('Boolean operation', 'union', (d) => d.nodes[bool].booleanOperation === 'union');
  await paints(120, 120, fillColor, true, 'union paints the overlap');
  await paints(170, 170, fillColor, true, 'union paints B');
  await press('z', PRIMARY);
  await commit('undo union', (d) => d.nodes[bool].booleanOperation === 'subtract');
  await paints(170, 170, fillColor, false, 'undo restores subtract');
  await press('z', PRIMARY | SHIFT);
  await commit('redo union', (d) => d.nodes[bool].booleanOperation === 'union');
  await screenshot('advanced-01-union');
  pass('Alt+Shift+S subtracts two rectangles into an editable boolean layer; the inspector switches it to union; undo and redo restore each result');
  await selectRow(a);
  await field('X', 60, (d) => d.nodes[bool].x >= 90);
  await paints(45, 60, fillColor, false, 'moving an operand recomputes the boolean');
  await selectRow(bool);
  await press('e', PRIMARY);
  await commit('flatten', (d) => d.nodes[bool]?.kind === 'vector' && !d.nodes[a]);
  assert.equal(doc.nodes[bool].closed, true);
  assert.ok(doc.nodes[bool].path.length >= 6, 'the union outline has the corners of both squares');
  await paints(120, 120, fillColor, true, 'the flattened vector paints the union');
  pass('moving an operand recomputes the boolean result; Cmd/Ctrl+E flattens it into one closed vector of the union');

  // Outline stroke of a line.
  const line = await draw('l', { x: 40, y: 260 }, { x: 200, y: 260 }, 'line');
  await field('Stroke width', 6, (d) => d.nodes[line].strokeWidth === 6);
  await press('o', PRIMARY | ALT, 'KeyO');
  await commit('outline stroke', (d) => !d.nodes[line] && Object.values(d.nodes).some((node) => node.name?.endsWith('stroke')));
  const outlined = Object.keys(doc.nodes).find((id) => doc.nodes[id].name?.endsWith('stroke'));
  assert.equal(doc.nodes[outlined].kind, 'vector');
  assert.equal(doc.nodes[outlined].fill, '#e8eaf2');
  assert.equal(doc.nodes[outlined].height, 6);
  pass('Alt+Cmd/Ctrl+O outlines a 6 px line into a filled vector of the stroke');

  // Mask: an ellipse below a red rectangle clips it.
  const ellipse = await draw('o', { x: 260, y: 40 }, { x: 360, y: 140 }, 'mask ellipse');
  const cover = await draw('r', { x: 240, y: 20 }, { x: 380, y: 160 }, 'covered rectangle');
  await field('Fill hex', 'ff0000', (d) => d.nodes[cover].fill === '#ff0000');
  await selectRow(ellipse);
  await selectRow(cover, PRIMARY);
  await press('m', mac ? META | CTRL : CTRL | ALT, 'KeyM');
  await commit('mask', (d) => d.nodes[ellipse].isMask === true);
  const maskGroup = Object.keys(doc.nodes).find((id) => doc.nodes[id].children?.includes(ellipse));
  assert.equal(doc.nodes[maskGroup].name, 'Mask group');
  await paints(310, 90, red, true, 'inside the mask the rectangle shows');
  await paints(250, 30, red, false, 'outside the ellipse the rectangle is clipped');
  await screenshot('advanced-02-mask');
  pass('Use as mask groups the selection and the bottom ellipse clips the rectangle above it');
  await selectRow(maskGroup);
  const maskSvg = (await exported('Mask group', 'SVG')).toString();
  assert.match(maskSvg, /<clipPath id="mask\d+"><path [^>]*d="M100 50C/, 'the ellipse becomes an SVG clip path');
  assert.match(maskSvg, /clip-path="url\(#mask\d+\)"/);
  const maskPdf = await exported('Mask group', 'PDF');
  assert.match(pdfContent(maskPdf), / c\n[\s\S]*W n/, 'the ellipse clips in the PDF');
  pass('SVG and PDF exports clip masked layers with the mask shape');

  // Variables: a collection with two modes, a color variable bound to a fill, and the page switched to the second mode.
  await tab('Variables');
  await button('Create variable collection');
  await commit('collection', (d) => Object.keys(d.variables?.collections ?? {}).length === 1);
  await button('Add mode');
  await commit('second mode', (d) => Object.values(d.variables.collections)[0].modes.length === 2);
  await button('Create variable');
  await commit('variable', (d) => Object.keys(d.variables.variables ?? {}).length === 1);
  const variableId = Object.keys(doc.variables.variables)[0];
  const variableName = doc.variables.variables[variableId].name;
  // Values are keyed by mode ID; look the modes up by name.
  const [mode1, mode2] = Object.values(doc.variables.collections)[0].modes.map((mode) => mode.id);
  await field(`${variableName} in Mode 1 hex`, 'ff0000', (d) => d.variables.variables[variableId].values[mode1] === '#ff0000');
  await field(`${variableName} in Mode 2 hex`, '00ff00', (d) => d.variables.variables[variableId].values[mode2] === '#00ff00');
  await tab('Layers');
  const swatch = await draw('r', { x: 420, y: 40 }, { x: 520, y: 140 }, 'swatch');
  await choose('Property to bind', 'fill');
  await choose('Variable to bind', variableId);
  await buttonText('[aria-label="Variables"]', 'Bind');
  await commit('bound fill', (d) => d.nodes[swatch].bindings?.fill === variableId && d.nodes[swatch].fill === '#ff0000');
  await paints(470, 90, red, true, 'the bound fill paints the first mode');
  await tab('Variables');
  const pageMode = await evaluate(`[...document.querySelectorAll('select')].find((el) => el.getAttribute('aria-label')?.startsWith('Page mode for'))?.getAttribute('aria-label')`);
  await choose(pageMode, 'Mode 2', (d) => d.nodes[swatch].fill === '#00ff00');
  await paints(470, 90, green, true, 'switching the page mode repaints the bound fill');
  await field(`${variableName} in Mode 2 hex`, '0000ff', (d) => d.nodes[swatch].fill === '#0000ff');
  await tab('Layers');
  await selectRow(swatch);
  await field('Fill hex', '123456', (d) => d.nodes[swatch].fill === '#123456' && !d.nodes[swatch].bindings?.fill);
  await press('z', PRIMARY);
  await commit('undo detach', (d) => d.nodes[swatch].bindings?.fill === variableId);
  await screenshot('advanced-03-variables');
  pass('a color variable with two modes binds to a fill; the page mode and value edits repaint it; a literal edit detaches it and undo restores the binding');

  // Mixed text styles.
  const text = await draw('t', { x: 40, y: 320 }, { x: 220, y: 350 }, 'text');
  await button('Add styled range');
  await commit('range', (d) => d.nodes[text].textRanges?.length === 1);
  await field('Range 1 end', 2, (d) => d.nodes[text].textRanges[0].end === 2);
  await field('Range 1 size', 24, (d) => d.nodes[text].textRanges[0].fontSize === 24);
  await choose('Range 1 decoration', 'underline', (d) => d.nodes[text].textRanges[0].decoration === 'underline');
  await field('Range 1 color hex', 'ff0000', (d) => d.nodes[text].textRanges[0].fill === '#ff0000');
  assert.deepEqual(doc.nodes[text].textRanges[0], { start: 0, end: 2, fill: '#ff0000', fontWeight: 700, fontSize: 24, decoration: 'underline' });
  pass('a text layer gets a styled range (characters 0-2: bold, 24 px, underlined, red)');

  // Variants and component properties.
  const small = await draw('f', { x: 40, y: 420 }, { x: 140, y: 470 }, 'frame small');
  const icon = await draw('r', { x: 50, y: 430 }, { x: 80, y: 460 }, 'icon in small');
  assert.equal(doc.nodes[icon].parentId ?? Object.keys(doc.nodes).find((id) => doc.nodes[id].children?.includes(icon)), small);
  await selectRow(small);
  await press('k', PRIMARY | ALT, 'KeyK');
  await commit('small component', (d) => d.nodes[small].kind === 'component');
  const large = await draw('f', { x: 160, y: 420 }, { x: 300, y: 480 }, 'frame large');
  await selectRow(large);
  await press('k', PRIMARY | ALT, 'KeyK');
  await commit('large component', (d) => d.nodes[large].kind === 'component');
  await selectRow(small, PRIMARY);
  await buttonText('[aria-label="Selection"]', 'Combine as variants');
  await commit('variant set', (d) => Object.values(d.nodes).some((node) => node.kind === 'componentSet'));
  const set = Object.keys(doc.nodes).find((id) => doc.nodes[id].kind === 'componentSet');
  assert.deepEqual(doc.nodes[set].children.sort(), [small, large].sort());
  await selectRow(small);
  await field('Property 1 value', 'Small', (d) => d.nodes[small].variant?.['Property 1'] === 'Small');
  await selectRow(large);
  await field('Property 1 value', 'Large', (d) => d.nodes[large].variant?.['Property 1'] === 'Large');
  assert.equal(doc.nodes[large].name, 'Property 1=Large', 'a variant is named after its values');
  await selectRow(small);
  await click(await center('input[aria-label="New component property name"]'));
  await driver.type('Show icon');
  await button('Add component property');
  await commit('boolean property', (d) => d.nodes[small].componentProperties?.['Show icon']?.defaultValue === true);
  await selectRow(icon);
  await choose('Visibility property', 'Show icon', (d) => d.nodes[icon].propertyRefs?.visible === 'Show icon');
  await tab('Assets');
  await click(await center(`button[aria-label="Insert ${doc.nodes[small].name}"]`));
  await commit('instance', (d) => Object.values(d.nodes).some((node) => node.kind === 'instance' && node.componentId === small));
  const instance = Object.keys(doc.nodes).find((id) => doc.nodes[id].kind === 'instance' && doc.nodes[id].componentId === small);
  await tab('Layers');
  await waitFor(`!!document.querySelector('[aria-label="Instance properties"]')`, 'instance properties');
  await click(await center('[aria-label="Instance properties"] input[aria-label="Show icon"]'));
  await commit('instance value', (d) => d.nodes[instance].propertyValues?.['Show icon'] === false && d.nodes[d.nodes[instance].children[0]].visible === false);
  await choose('Variant Property 1', 'Large', (d) => d.nodes[instance].componentId === large && d.nodes[instance].width === 140);
  await choose('Variant Property 1', 'Small', (d) => d.nodes[instance].componentId === small && d.nodes[instance].width === 100);
  await screenshot('advanced-04-variants');
  pass('two components combine into a variant set; a boolean component property hides the icon in one instance; the instance switches variants and back');

  // Prototype: a button on one screen navigates to another; the flow is presented and the click is followed.
  const home = await draw('f', { x: 600, y: 40 }, { x: 700, y: 240 }, 'home screen');
  const cta = await draw('r', { x: 620, y: 60 }, { x: 680, y: 100 }, 'button');
  const detail = await draw('f', { x: 720, y: 40 }, { x: 820, y: 240 }, 'detail screen');
  await selectRow(detail);
  await field('Layer name', 'Detail', (d) => d.nodes[detail].name === 'Detail');
  await selectRow(home);
  await field('Layer name', 'Home', (d) => d.nodes[home].name === 'Home');
  await tab('Prototype');
  await button('Add flow starting point');
  await commit('flow', (d) => d.pages[0].flows?.[0]?.startId === home);
  await selectRow(cta);
  await button('Add interaction');
  await commit('interaction', (d) => d.nodes[cta].reactions?.length === 1);
  await choose('Interaction 1 action 1 destination', detail, (d) => d.nodes[cta].reactions[0].actions[0].destination === detail);
  await choose('Interaction 1 action 1 animation', 'push', (d) => d.nodes[cta].reactions[0].actions[0].transition.kind === 'push');
  await selectRow(detail);
  await button('Add interaction');
  await commit('back interaction', (d) => d.nodes[detail].reactions?.length === 1);
  await choose('Interaction 1 action 1 type', 'back', (d) => d.nodes[detail].reactions[0].actions[0].type === 'back');
  await button('Present Flow 1');
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(home)}`, 'presentation of Home');
  await screenshot('advanced-05-present-home');
  const screenBox = await box('[data-current] [data-screen]');
  const scale = screenBox.width / 100;
  await click({ x: screenBox.x + 50 * scale, y: screenBox.y + 40 * scale });
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(detail)}`, 'navigated to Detail', 5000);
  await delay(400);
  await screenshot('advanced-06-present-detail');
  const detailBox = await box('[data-current] [data-screen]');
  await click({ x: detailBox.x + 10, y: detailBox.y + 10 });
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(home)}`, 'back to Home', 5000);
  await press('Escape');
  await waitFor(`!document.querySelector('[aria-label="Prototype presentation"]')`, 'presentation closed');
  pass('a click interaction with a push transition and a Back interaction are presented: clicking the button opens Detail, clicking Detail returns Home, Esc closes');

  /** Open a dropdown by its trigger and pick an item by its text. */
  const menu = async (trigger, item) => {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} item`);
    await click(await menuItemPoint(driver, item));
  };
  const parentOf = (id) => Object.keys(doc.nodes).find((key) => doc.nodes[key].children?.includes(id));

  // Conditional actions: a second interaction on the button branches on the color variable, with nested actions.
  await tab('Prototype');
  await selectRow(cta);
  await button('Add interaction');
  await commit('second interaction', (d) => d.nodes[cta].reactions?.length === 2);
  await choose('Interaction 2 action 1 type', 'conditional', (d) => d.nodes[cta].reactions[1].actions[0].type === 'conditional');
  await choose('Interaction 2 action 1 then action 1 type', 'navigate', (d) => d.nodes[cta].reactions[1].actions[0].then[0].type === 'navigate');
  await choose('Interaction 2 action 1 then action 1 destination', detail, (d) => d.nodes[cta].reactions[1].actions[0].then[0].destination === detail);
  await button('Add Interaction 2 action 1 otherwise action');
  await commit('otherwise action', (d) => d.nodes[cta].reactions[1].actions[0].otherwise?.length === 1);
  await choose('Interaction 2 action 1 otherwise action 1 type', 'openUrl', (d) => d.nodes[cta].reactions[1].actions[0].otherwise[0].type === 'openUrl');
  assert.equal(doc.nodes[cta].reactions[1].actions[0].variableId, variableId);
  await button('Remove Interaction 2');
  await commit('remove conditional', (d) => d.nodes[cta].reactions.length === 1);
  pass('the conditional action editor edits nested Then and Otherwise actions (navigate, open link) on a variable condition');

  // Interactive component: the Small variant changes to Large in place with smart animate when presented.
  await selectRow(small);
  await button('Add interaction');
  await commit('variant interaction', (d) => d.nodes[small].reactions?.length === 1);
  await choose('Interaction 1 action 1 type', 'changeTo', (d) => d.nodes[small].reactions[0].actions[0].type === 'changeTo');
  await choose('Interaction 1 action 1 destination', large, (d) => d.nodes[small].reactions[0].actions[0].destination === large);
  assert.equal(doc.nodes[small].reactions[0].actions[0].transition.kind, 'smartAnimate');
  assert.equal(doc.nodes[instance].reactions?.[0]?.actions[0].destination, large, 'the instance carries the interaction');
  assert.equal(parentOf(instance), undefined, 'the instance is a top-level screen');
  await selectRow(instance);
  await button('Present prototype');
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(instance)}`, 'presentation of the instance');
  const before = await box('[data-current] [data-screen]');
  assert.ok(Math.abs(before.width - 100) < 2, `the Small variant is 100 px wide (${before.width})`);
  await click({ x: before.x + 20, y: before.y + 20 });
  await waitFor(`Math.abs(document.querySelector('[data-current] [data-screen]').getBoundingClientRect().width - 140) < 2`, 'the instance changed to Large', 5000);
  await delay(500);
  await screenshot('advanced-08-change-to');
  // Restart (R) shows the saved variant again.
  await press('r', 0, 'KeyR');
  await waitFor(`Math.abs(document.querySelector('[data-current] [data-screen]').getBoundingClientRect().width - 100) < 2`, 'restart restores Small', 5000);
  await press('Escape');
  await waitFor(`!document.querySelector('[aria-label="Prototype presentation"]')`, 'presentation closed');
  pass('a Change to interaction on a variant swaps the presented instance to the Large variant in place (smart animate); Restart restores Small');

  // Multi-page presentation: a second page with a frame; the player switches between the pages' flows.
  const firstPage = doc.pages[0].id;
  await button('Add page');
  await commit('second page', (d) => d.pages.length === 2);
  await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"]')?.textContent.trim() === ${JSON.stringify(doc.pages[1].name)}`, 'second page active');
  const other = await draw('f', { x: 40, y: 40 }, { x: 140, y: 200 }, 'frame on page 2');
  await button('Present prototype');
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(other)}`, 'presentation of page 2');
  const flows = await evaluate(`[...document.querySelector('select[aria-label="Flow"]').options].map((option) => option.textContent)`);
  assert.ok(flows.some((label) => label.endsWith('Flow 1')) && flows.includes(doc.pages[1].name), `flows of both pages: ${flows}`);
  await choose('Flow', `${firstPage}:${doc.pages[0].flows[0].id}`);
  await waitFor(`document.querySelector('[data-current] [data-screen]')?.dataset.screen === ${JSON.stringify(home)}`, 'presentation switched to page 1');
  await press('Escape');
  await waitFor(`!document.querySelector('[aria-label="Prototype presentation"]')`, 'presentation closed');
  await click(await driver.centerOfText('[aria-label="Pages"] button', doc.pages[0].name));
  await waitFor(`document.querySelector('[aria-label="Pages"] button[aria-pressed="true"]')?.textContent.trim() === ${JSON.stringify(doc.pages[0].name)}`, 'first page active');
  pass('presenting lists the flows of every page; choosing Page 1 — Flow 1 switches the player from page 2 to Home');
  await tab('Design');

  // Constraints and layout grids: a child pinned right follows its frame's resize; a column grid is added.
  const pinFrame = await draw('f', { x: 330, y: 500 }, { x: 450, y: 580 }, 'constraint frame');
  const pinned = await draw('r', { x: 400, y: 520 }, { x: 440, y: 560 }, 'pinned child');
  assert.equal(parentOf(pinned), pinFrame);
  await choose('Horizontal constraint', 'max', (d) => d.nodes[pinned].constraints?.horizontal === 'max');
  const pinnedX = doc.nodes[pinned].x;
  await selectRow(pinFrame);
  await field('Width', 160, (d) => d.nodes[pinFrame].width === 160 && d.nodes[pinned].x === pinnedX + 40);
  await button('Add layout grid');
  await commit('layout grid', (d) => d.nodes[pinFrame].layoutGrids?.length === 1);
  await choose('Grid 1 type', 'rows', (d) => d.nodes[pinFrame].layoutGrids[0].pattern === 'rows');
  pass('a child constrained to the right moves 40 px when its frame grows 40 px; the frame gets a layout grid switched to rows');

  // Letter case, mask type and background blur.
  await selectRow(text);
  await choose('Letter case', 'upper', (d) => d.nodes[text].textCase === 'upper');
  await selectRow(ellipse);
  await choose('Mask type', 'luminance', (d) => d.nodes[ellipse].maskType === 'luminance');
  // The mask's fill (#859aff) has a luminance of about 0.6, so the red rectangle shows at about 60 % strength.
  const dimmed = await pixel(310, 90);
  assert.ok(dimmed[0] > 120 && dimmed[0] < 210 && dimmed[1] < 40 && dimmed[2] < 40, `a luminance mask dims the rectangle: ${dimmed}`);
  await paints(250, 30, red, false, 'outside the luminance mask nothing shows');
  await selectRow(maskGroup);
  const softSvg = (await exported('Mask group', 'SVG')).toString();
  assert.match(softSvg, /<mask id="mask\d+" style="mask-type:luminance"/, 'a luminance mask becomes an SVG mask');
  const softPdf = (await exported('Mask group', 'PDF')).toString('latin1');
  assert.match(softPdf, /\/SMask << \/Type \/Mask \/S \/Luminosity/, 'a luminance mask becomes a PDF soft mask');
  await selectRow(swatch);
  await button('Add drop shadow');
  await commit('shadow', (d) => d.nodes[swatch].shadows?.length === 1);
  await menu('button[aria-label^="Shadow 1 type"]', 'Background blur');
  await commit('background blur', (d) => d.nodes[swatch].backgroundBlur > 0 && !d.nodes[swatch].shadows?.length);
  pass('letter case upper, a luminance mask (SVG <mask>, PDF soft mask) and a background blur are set in the inspector');

  // Inline text styling on the canvas: select characters while editing and style them.
  const textBefore = doc.nodes[text].text;
  const length = Array.from(textBefore).length;
  assert.ok(length >= 3, `text "${textBefore}"`);
  await driver.doubleClick(at(60, 335));
  await waitFor(`document.activeElement?.getAttribute('aria-label') === 'Edit text layer'`, 'text editor');
  await evaluate(`(() => { const field = document.activeElement; field.setSelectionRange(${length}, ${length}); })()`);
  await press('ArrowLeft', SHIFT);
  await waitFor(`!!document.querySelector('[aria-label="Selected text style"]')`, 'selection toolbar');
  await press('i', PRIMARY, 'KeyI');
  await commit('italic selection', (d) => d.nodes[text].textRanges?.some((range) => range.start === length - 1 && range.end === length && range.italic));
  await click(await center('button[aria-label="Underline selection"]'));
  await commit('underline selection', (d) => d.nodes[text].textRanges?.some((range) => range.start === length - 1 && range.decoration === 'underline'));
  assert.equal(doc.nodes[text].textRanges[0].end, 2, 'the existing range is kept');
  // Live styles while typing: the editor shows only its caret, and the canvas paints the styled text as it changes.
  assert.equal(await evaluate(`(() => { const field = document.querySelector('[aria-label="Edit text layer"]'); return field.hasAttribute('data-live-styles') && getComputedStyle(field).color === 'rgba(0, 0, 0, 0)'; })()`), true, 'the editor is transparent over styled text');
  const redPixels = () => evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.querySelector('canvas[aria-label="Design canvas"]');
    const box = c.getBoundingClientRect();
    const r = document.querySelector('[aria-label="Edit text layer"]').getBoundingClientRect();
    const ratio = c.width / box.width;
    const x = Math.round((r.x - box.x) * ratio), y = Math.round((r.y - box.y) * ratio);
    const data = c.getContext('2d').getImageData(x, y, Math.round((r.width + 120) * ratio), Math.round(r.height * ratio)).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 180 && data[i + 1] < 70 && data[i + 2] < 70) count++;
    resolve(count);
  })))`);
  const redBefore = await redPixels();
  await evaluate(`document.querySelector('[aria-label="Edit text layer"]').setSelectionRange(1, 1)`);
  await send('Input.insertText', { text: 'WW' });
  await waitFor(`document.querySelector('[aria-label="Edit text layer"]').value.length === ${length + 2}`, 'typed');
  const redAfter = await redPixels();
  assert.ok(redAfter > redBefore * 1.4, `typing inside the red run paints more red while editing (${redBefore} -> ${redAfter})`);
  await press('Backspace');
  await press('Backspace');
  await press('Escape');
  await waitFor(`document.activeElement?.getAttribute('aria-label') !== 'Edit text layer'`, 'text editor closed');
  pass('while editing text on the canvas, Shift+Arrow selects the last character; Cmd/Ctrl+I and the toolbar underline style just that range; typing inside a styled run shows its style live before commit');

  // PDF fonts: the text in Arial is embedded as a TrueType subset, read through local font access.
  await selectRow(text);
  await menu('button[aria-label^="Font family"]', 'Arial');
  await commit('Arial', (d) => d.nodes[text].fontFamily === 'Arial');
  const fontPdf = (await exported(doc.nodes[text].name, 'PDF')).toString('latin1');
  assert.match(fontPdf, /\/FontFile2 \d+ 0 R/, 'Arial is embedded as TrueType');
  assert.match(fontPdf, /\/BaseFont \/[A-Z]{6}\+Arial/, 'a subset of Arial');
  assert.match(fontPdf, /\/ToUnicode \d+ 0 R/, 'the text stays searchable');
  assert.doesNotMatch(fontPdf, /\/BaseFont \/Helvetica/, 'no Helvetica fallback');
  pass('a text layer in Arial exports to PDF with an embedded, subset TrueType font and a ToUnicode map');

  // Dev Mode: code and tokens for the bound swatch.
  await tab('Dev');
  await selectRow(swatch);
  await waitFor(`document.querySelector('pre[aria-label="CSS code"]')?.textContent.includes('width: 100px;')`, 'CSS code');
  const css = await evaluate(`document.querySelector('pre[aria-label="CSS code"]').textContent`);
  assert.match(css, new RegExp(`background: var\\(--${variableName}, #0000ff\\);`));
  const dart = await evaluate(`document.querySelector('pre[aria-label="Flutter code"]').textContent`);
  assert.match(dart, /Container\(\n {2}width: 100,/);
  assert.ok(await evaluate(`document.querySelector('[aria-label="Tokens"]')?.textContent.includes(${JSON.stringify(variableName)})`));
  await screenshot('advanced-07-dev-mode');
  pass('Dev Mode shows the measurements, CSS with the variable as a custom property, Flutter code and the token');
  await tab('Design');

  // Reopen: close the design and open it again from the list; the advanced structures are intact.
  await button('Close design');
  await waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'design home');
  await click(await driver.centerOfText('aside button', 'Advanced E2E'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'reopened canvas');
  await paints(470, 90, [0, 0, 255], true, 'the bound fill in Mode 2 after reopening');
  await paints(250, 30, red, false, 'the mask still clips after reopening');
  const reopened = await saved();
  assert.equal(reopened.nodes[set].kind, 'componentSet');
  assert.equal(reopened.nodes[cta].reactions[0].actions[0].destination, detail);
  pass('closing and reopening keeps booleans, masks, variables and modes, variants, properties and interactions');

});
