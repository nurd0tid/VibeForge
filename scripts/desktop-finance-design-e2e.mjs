// Stage 2 acceptance (ACC-0001): recreate the three-screen finance reference in Design Studio from a blank
// document, through the editor's own controls only. Every layer is drawn with a toolbar tool (frame, rectangle,
// ellipse, text, line, pen) by mouse on the canvas, then styled in the inspector with typed values, menus and
// the image file chooser. Nothing writes the document directly: assertions only read the saved file.
//
// Usage: start `pnpm dev`, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-finance-design-e2e.mjs <evidence-directory>
// The evidence directory receives intermediate and final screenshots, the saved design document and its images.
// Reference: docs/overview/evidence/acceptance/reference/finance-app-reference.png (owner-supplied).
// Coordinates were measured from that reference at 0.744 design px per image px (a 504 px screen = 375 pt).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ALT, journeys, launchWorkspace, PRIMARY, SHIFT } from './electron-cdp.mjs';
import { menuItemPoint } from './design-menu.mjs';

const root = path.resolve(import.meta.dirname, '..');
const evidence = path.resolve(process.argv[2] ?? path.join(root, 'docs/overview/evidence/acceptance/design-finance-components'));
// The first accepted run is preserved as recorded; reruns write to their own directory.
if (evidence === path.join(root, 'docs/overview/evidence/acceptance/design-finance')) throw new Error('Choose a separate evidence directory: the first finance run is kept unchanged.');
const shots = path.join(evidence, 'screenshots');
const avatar = path.join(root, 'docs/overview/evidence/acceptance/fixtures/avatar-illustration.png');
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-finance-design-'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-finance-profile-'));
const folder = path.join(project, '.vibeforge', 'design');

// Palette measured from the reference.
const C = {
  ink: '#0b0b0f', grey: '#6b6e73', faint: '#a0a6ac', blue: '#0038ff', card: '#f5f7f9', tint: '#eef0ff',
  green: '#16a34a', red: '#e5533d', navGrey: '#a1afba', chip: '#2b2d2e', tabText: '#1236c4', border: '#4160d7',
};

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
  throw new Error(`The saved design did not reach: ${label} (revision ${last?.revision})`);
}

function session(driver) {
  const { send, evaluate, waitFor, box, center, click, drag, press, replaceFocused, chooseFiles } = driver;
  let canvas;
  const pan = { x: 0, y: 0 };
  let doc;
  const state = {
    async refresh() { doc = await saved(); return doc; },
    get doc() { return doc; },
  };
  const screen = (x, y) => ({ x: canvas.x + 44 + x + pan.x, y: canvas.y + 44 + y + pan.y });
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  const commit = async (label) => {
    const revision = doc.revision;
    doc = await until((d) => d.revision > revision, label);
    await idle();
  };

  /** Pan with the hand tool so a scene rectangle is on screen with a margin. */
  async function show(x, y, w, h) {
    const margin = 24;
    const top = screen(x, y);
    const bottom = screen(x + w, y + h);
    let dx = 0;
    let dy = 0;
    // The floating toolbar covers the bottom of the canvas, so keep clear of it.
    const floor = canvas.y + canvas.height - 96;
    if (bottom.y > floor) dy = floor - bottom.y - 40;
    if (top.y + dy < canvas.y + margin) dy = canvas.y + margin - top.y + 20;
    if (bottom.x > canvas.x + canvas.width - margin) dx = canvas.x + canvas.width - margin - bottom.x - 60;
    if (top.x + dx < canvas.x + margin) dx = canvas.x + margin - top.x + 20;
    if (!dx && !dy) return;
    dx = Math.round(dx);
    dy = Math.round(dy);
    await press('h');
    await waitFor(`document.querySelector('[aria-label="Hand"]')?.getAttribute('aria-pressed') === 'true'`, 'hand tool');
    const from = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
    await drag(from, { x: from.x + dx, y: from.y + dy });
    pan.x += dx;
    pan.y += dy;
    await press('v');
  }

  async function field(label, value) {
    const selector = `input[aria-label=${JSON.stringify(label)}]`;
    const current = await evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`);
    if (current === undefined) throw new Error(`Missing inspector field ${label}`);
    if (String(current).toLowerCase() === String(value).toLowerCase()) return;
    await click(await center(selector));
    await replaceFocused(String(value));
    await press('Enter');
    await commit(`${label} = ${value}`);
  }
  async function textArea(label, value) {
    const selector = `textarea[aria-label=${JSON.stringify(label)}]`;
    if (await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`) === value) return;
    await click(await center(selector));
    await replaceFocused(value);
    // Leaving the field commits it.
    await leave();
    await commit(`${label} = ${value}`);
  }
  async function menu(trigger, item) {
    await click(await center(trigger));
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((entry) => entry.textContent.trim() === ${JSON.stringify(item)})`, `${item} menu item`);
    const point = await menuItemPoint(driver, item);
    await click(point);
  }
  /** Click the properties panel's header, which is not focusable, so the field being edited loses focus and commits. */
  async function leave() {
    const header = await box('aside[aria-label="Design properties"] > div');
    await click({ x: header.x + 40, y: header.y + header.height / 2 });
  }
  const hex = (color) => color.slice(1, 7);
  const alpha = (color) => (color.length === 9 ? Math.round((parseInt(color.slice(7), 16) / 255) * 100) : 100);

  /** Style the selected layer in the inspector. */
  async function style(id, props) {
    const node = () => doc.nodes[id];
    if (props.name && node().name !== props.name) {
      await click(await center('input[aria-label="Layer name"]'));
      await replaceFocused(props.name);
      await leave();
      await commit(`name ${props.name}`);
    }
    if (props.text !== undefined) await textArea('Layer text', props.text);
    if (props.weight && (node().fontWeight ?? 400) !== props.weight) {
      const names = { 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold' };
      await menu('button[aria-label^="Font weight"]', names[props.weight]);
      await commit(`weight ${props.weight}`);
    }
    if (props.family && node().fontFamily !== props.family) {
      await menu('button[aria-label^="Font family"]', props.family);
      await commit(`font ${props.family}`);
    }
    if (props.size) await field('Font size', props.size);
    if (props.lineHeight) await field('Line height', props.lineHeight);
    if (props.align && (node().textAlign ?? 'left') !== props.align) {
      await click(await center(`[aria-label="Align text ${props.align}"]`));
      await commit(`align ${props.align}`);
    }
    if (props.radius !== undefined) await field('Corner radius', props.radius);
    if (props.fill !== undefined) {
      if (props.fill === null) {
        if (node().fill) { await click(await center('[aria-label="Remove fill"]')); await commit('remove fill'); }
      } else {
        await field('Fill hex', hex(props.fill).toUpperCase());
        if (alpha(props.fill) !== 100) await field('Fill opacity %', alpha(props.fill));
      }
    }
    if (props.gradient) {
      await menu('button[aria-label^="Fill type"]', 'Linear gradient');
      await commit('linear gradient');
      await field('Gradient angle', props.gradient.angle);
      // A stop is a color, or { color, position } (percent) for a stop between the ends.
      for (let extra = 2; extra < props.gradient.stops.length; extra++) {
        await click(await center('[aria-label="Add gradient stop"]'));
        await commit('add gradient stop');
      }
      for (const [index, entry] of props.gradient.stops.entries()) {
        const stop = typeof entry === 'string' ? entry : entry.color;
        await field(`Stop ${index + 1} color hex`, hex(stop).toUpperCase());
        await field(`Stop ${index + 1} color opacity %`, alpha(stop));
        if (typeof entry !== 'string') await field(`Stop ${index + 1} position %`, entry.position);
      }
    }
    if (props.image) {
      await chooseFiles(() => menu('button[aria-label^="Fill type"]', 'Image…'), [props.image]);
      doc = await until((d) => d.nodes[id].assetId, 'image fill');
      await idle();
    }
    if (props.stroke) {
      await field('Stroke hex', hex(props.stroke).toUpperCase());
      if (props.strokeWidth) await field('Stroke width', props.strokeWidth);
    }
    if (props.dash) {
      await click(await center('input[aria-label="Dashed stroke"]'));
      await commit('dashed stroke');
      await field('Dash length', props.dash[0]);
      await field('Dash gap', props.dash[1]);
    }
    if (props.closed !== undefined && node().closed !== props.closed) {
      await click(await center('input[aria-label="Closed path"]'));
      await commit('closed path');
    }
    for (const [index, shadow] of (props.shadows ?? []).entries()) {
      await click(await center('[aria-label="Add drop shadow"]'));
      await commit('add shadow');
      await field(`Shadow ${index + 1} X`, shadow.x);
      await field(`Shadow ${index + 1} Y`, shadow.y);
      await field(`Shadow ${index + 1} blur`, shadow.blur);
      await field(`Shadow ${index + 1} color hex`, hex(shadow.color).toUpperCase());
      await field(`Shadow ${index + 1} color opacity %`, alpha(shadow.color));
    }
    if (props.opacity !== undefined) await field('Opacity %', props.opacity);
  }

  /** Set exact geometry in the inspector when the drawn box differs (positions are relative to the parent). */
  async function place(id, [x, y, w, h], parent) {
    const node = doc.nodes[id];
    const px = parent?.x ?? 0;
    const py = parent?.y ?? 0;
    if (node.kind !== 'line') {
      if (Math.abs(node.width - w) > 0.01) await field('Width', w);
      if (Math.abs(doc.nodes[id].height - h) > 0.01) await field('Height', h);
    } else if (Math.abs(node.width - w) > 0.01) await field('Length', w);
    if (Math.abs(doc.nodes[id].x - (x - px)) > 0.01) await field('X', x - px);
    if (Math.abs(doc.nodes[id].y - (y - py)) > 0.01) await field('Y', y - py);
  }

  const tools = { frame: 'f', rectangle: 'r', ellipse: 'o', text: 't', line: 'l' };
  /** Draw a layer by dragging with a tool, inside `parent` (absolute scene box), then place and style it. */
  async function draw(kind, box, props = {}, parent) {
    const [x, y, w, h] = box;
    // The drag stays inside the parent and on screen: at least 8 px (smaller would be a click) and at most 280 px.
    // The inspector then sets the exact box.
    let [dx, dy] = [x, y];
    let [dw, dh] = [Math.min(Math.max(w, 8), 280), Math.min(Math.max(h, 8), 280)];
    if (parent) {
      // The new layer joins the frame under the drag's start, so the drag starts at the layer's own corner
      // and is shortened to stay in the parent; it moves back only when too little room is left.
      const fit = (start, size, low, extent) => {
        let from = Math.max(start, low + 1);
        let length = Math.min(size, low + extent - 1 - from);
        if (length < 8) { length = Math.min(size, extent - 2); from = low + extent - 1 - length; }
        return [from, length];
      };
      [dx, dw] = fit(x, dw, parent.x, parent.w);
      [dy, dh] = fit(y, dh, parent.y, parent.h);
    }
    await show(dx, dy, dw, kind === 'line' ? Math.max(h, 1) : dh);
    const before = new Set(Object.keys(doc.nodes));
    await press(tools[kind]);
    // A line is drawn from its start to its end; Shift keeps it at a multiple of 45°.
    const end = kind === 'line' ? screen(x + w, y + h) : screen(dx + dw, dy + dh);
    await drag(kind === 'line' ? screen(x, y) : screen(dx, dy), end, kind === 'line' ? SHIFT : 0);
    doc = await until((d) => Object.keys(d.nodes).length > before.size, `${kind} ${props.name}`);
    const id = Object.keys(doc.nodes).find((key) => !before.has(key));
    await idle();
    const parentId = doc.nodes[id] && Object.entries(doc.nodes).find(([, node]) => node.children?.includes(id))?.[0];
    if (parent?.id) assert.equal(parentId, parent.id, `${props.name} should be inside ${parent.name}`);
    if (kind !== 'line') await place(id, box, parent);
    await style(id, props);
    return { id, x, y, w, h, name: props.name };
  }

  /**
   * Trace a path with the pen tool: click each anchor, then click the first anchor to close it or press Enter.
   * Small icons are drawn enlarged inside their parent, then sized exactly in the inspector (the path scales).
   */
  async function pen(points, { closed = false, parent, name, ...props }) {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
    const [w, h] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
    const room = parent ? [parent.w - 8, parent.h - 8] : [200, 200];
    const k = Math.max(1, Math.min(4, room[0] / Math.max(w, 1), room[1] / Math.max(h, 1)));
    let [ox, oy] = [minX, minY];
    if (parent) {
      ox = Math.min(Math.max(minX, parent.x + 4), parent.x + parent.w - 4 - w * k);
      oy = Math.min(Math.max(minY, parent.y + 4), parent.y + parent.h - 4 - h * k);
    }
    await show(ox, oy, w * k, h * k);
    const before = new Set(Object.keys(doc.nodes));
    await press('p');
    const at = ([x, y]) => screen(ox + (x - minX) * k, oy + (y - minY) * k);
    for (const point of points) await click(at(point));
    if (closed) await click(at(points[0]));
    else await press('Enter');
    doc = await until((d) => Object.keys(d.nodes).length > before.size, `path ${name}`);
    const id = Object.keys(doc.nodes).find((key) => !before.has(key));
    await idle();
    if (parent?.id) assert.equal(Object.entries(doc.nodes).find(([, node]) => node.children?.includes(id))?.[0], parent.id, `${name} should be inside ${parent.name}`);
    assert.equal(doc.nodes[id].kind, 'vector');
    assert.equal(doc.nodes[id].path.length, points.length);
    await place(id, [minX, minY, w, h], parent);
    if (!props.stroke && props.fill) {
      await click(await center('[aria-label="Remove stroke"]'));
      await commit('remove stroke');
    }
    await style(id, { name, ...props });
    return { id, name };
  }

  /** Select a layer from the layers panel; `add` extends the selection as Cmd/Ctrl-click does. */
  async function select(id, add = false) {
    await tab('Layers');
    await click(await center(`[data-layer-id="${id}"] button.flex-1`), add ? { modifiers: PRIMARY } : {});
    await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, `select ${id}`);
  }
  async function tab(label) {
    if (await evaluate(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === ${JSON.stringify(label)})?.getAttribute('aria-selected') === 'true'`)) return;
    await click(await driver.centerOfText('[role="tab"]', label));
    await waitFor(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === ${JSON.stringify(label)})?.getAttribute('aria-selected') === 'true'`, `${label} tab`);
  }
  /** Shift+A: auto layout on the selected container, or a new auto layout frame around the selection. Returns the container. */
  async function autoLayout(ids, name) {
    await select(ids[0]);
    for (const id of ids.slice(1)) await select(id, true);
    const before = new Set(Object.keys(doc.nodes));
    await press('A', SHIFT, 'KeyA');
    await commit('auto layout');
    const created = Object.keys(doc.nodes).find((key) => !before.has(key));
    const container = created ?? ids[0];
    assert.ok(doc.nodes[container].layout, 'auto layout added');
    if (name) { await select(container); await style(container, { name }); }
    return container;
  }
  async function sizing(axis, option) {
    await menu(`button[aria-label^="${axis} sizing"]`, option);
    await commit(`${axis} ${option}`);
  }
  async function check(label) {
    await click(await center(`input[aria-label=${JSON.stringify(label)}]`));
    await commit(label);
  }
  async function align(name) {
    await click(await center(`[aria-label="Align ${name}"]`));
    await commit(`align ${name}`);
  }
  async function makeComponent(id) {
    await select(id);
    await press('k', PRIMARY | ALT, 'KeyK');
    doc = await until((d) => d.nodes[id].kind === 'component', 'component');
    await idle();
  }
  /** Assets › Insert: an instance inside `parent`, then placed at an absolute position. */
  async function insert(name, parent, x, y) {
    await select(parent.id);
    await tab('Assets');
    const before = new Set(Object.keys(doc.nodes));
    await click(await center(`[aria-label=${JSON.stringify(`Insert ${name}`)}]`));
    doc = await until((d) => Object.entries(d.nodes).some(([key, node]) => !before.has(key) && node.kind === 'instance'), `insert ${name}`);
    await idle();
    const id = Object.keys(doc.nodes).find((key) => !before.has(key) && doc.nodes[key].kind === 'instance');
    assert.equal(Object.entries(doc.nodes).find(([, node]) => node.children?.includes(id))?.[0], parent.id);
    await tab('Layers');
    await waitFor(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute('aria-selected') === 'true'`, 'instance selected');
    if (doc.nodes[id].x !== x - parent.x) await field('X', x - parent.x);
    if (doc.nodes[id].y !== y - parent.y) await field('Y', y - parent.y);
    return { id, x, y, w: doc.nodes[id].width, h: doc.nodes[id].height, name };
  }
  /** The layer inside an instance that reproduces a main-component layer. */
  function copyOf(root, mainId) {
    const pending = [...doc.nodes[root].children];
    while (pending.length) {
      const id = pending.shift();
      if (doc.nodes[id].mainId === mainId) return id;
      pending.push(...(doc.nodes[id].children ?? []));
    }
    throw new Error(`No copy of ${mainId} in ${root}`);
  }
  /** Override properties of one instance layer through the inspector. */
  async function override(root, mainId, props) {
    const id = copyOf(root, mainId);
    await select(id);
    await style(id, props);
    return id;
  }
  async function page(name, create = false) {
    if (create) {
      await click(await center('[aria-label="Add page"]'));
      await commit('add page');
      const id = doc.pages.at(-1).id;
      await driver.doubleClick(await driver.centerOfText('[aria-label="Pages"] li button', doc.pages.at(-1).name));
      await waitFor(`!!document.querySelector('input[aria-label="Page name"]')`, 'page rename');
      await replaceFocused(name);
      await press('Enter');
      doc = await until((d) => d.pages.find((p) => p.id === id)?.name === name, 'page renamed');
      await idle();
    } else {
      await click(await driver.centerOfText('[aria-label="Pages"] li button', name));
      await waitFor(`[...document.querySelectorAll('[aria-label="Pages"] li button')].find((b) => b.textContent === ${JSON.stringify(name)})?.getAttribute('aria-pressed') === 'true'`, `page ${name}`);
    }
    await delay(300);
    canvas = await box('canvas[aria-label="Design canvas"]');
    pan.x = 0;
    pan.y = 0;
  }

  return {
    state, show, field, style, draw, pen, idle, commit, menu, click, center,
    /** Clear the selection (Escape climbs to the page) and zoom to fit the page with Shift+1. */
    async fit() {
      for (let step = 0; step < 8 && !(await evaluate(`!!document.querySelector('[aria-label="Page properties"]')`)); step++) {
        await press('Escape');
        await delay(120);
      }
      await press('!', SHIFT, 'Digit1');
      await delay(400);
    },
    screenshot: (name) => driver.screenshot(name),
    select, tab, autoLayout, sizing, check, align, makeComponent, insert, copyOf, override, page,
    async start() {
      canvas = await box('canvas[aria-label="Design canvas"]');
      pan.x = 0;
      pan.y = 0;
      doc = await saved();
    },
    resetPan() { pan.x = 0; pan.y = 0; },
    get pan() { return pan; },
  };
}

/** A frame with children: `children` receives the frame's absolute box to place its own layers. */
async function frame(s, box, props, children) {
  const parent = await s.draw('frame', box, props, children?.parent);
  const self = { id: parent.id, name: props.name, x: box[0], y: box[1], w: box[2], h: box[3] };
  if (children?.build) await children.build(self);
  return self;
}

// The reference uses a geometric sans; the closest installed family is chosen from the font menu at run time.
let FONT;
async function text(s, parent, box, value, props) {
  return s.draw('text', box, { text: value, fill: C.ink, ...(FONT ? { family: FONT } : {}), ...props }, parent);
}

/**
 * Main components, drawn on their own "Components" page as a designer would, each with auto layout where the
 * reference layout is a stack. Returns the IDs of the layers instances override.
 */
const parts = {};
async function buildComponents(s) {
  await s.page('Components', true);
  await s.field('Page background hex', 'EEF0F4');

  // Status bar.
  const bar = await frame(s, [0, 0, 375, 44], { name: 'Status bar', fill: null }, { build: async (f) => {
    await text(s, f, [22, 14, 50, 20], '9:41', { name: 'Time', size: 15, weight: 600 });
    await s.pen([[312, 21], [319, 14], [326, 21], [319, 28]], { closed: true, parent: f, name: 'Wi-Fi', fill: C.ink });
    await s.draw('rectangle', [332, 16, 24, 12], { name: 'Battery', fill: C.ink, radius: 3 }, f);
  } });
  await s.makeComponent(bar.id);

  // Back header with an overridable title.
  const header = await frame(s, [0, 80, 375, 40], { name: 'Header', fill: null }, { build: async (f) => {
    await s.pen([[38, 90], [28, 100], [38, 110]], { parent: f, name: 'Back', stroke: C.ink, strokeWidth: 2 });
    parts.headerTitle = (await text(s, f, [100, 88, 175, 26], 'Title', { name: 'Title', size: 19, weight: 600, align: 'center' })).id;
  } });
  await s.makeComponent(header.id);

  // Stock row: logo, a name stack that fills, and a right-aligned quote stack, in horizontal auto layout.
  const row = await frame(s, [0, 160, 338, 70], { name: 'Stock row', fill: C.card, radius: 10 }, { build: async (f) => {
    parts.logo = (await text(s, f, [14, 180, 30, 30], 'A', { name: 'Logo', size: 24, weight: 800, align: 'center' })).id;
    parts.ticker = (await text(s, f, [60, 173, 70, 22], 'AAPL', { name: 'Ticker', size: 16, weight: 700 })).id;
    parts.company = (await text(s, f, [60, 198, 80, 16], 'Apple Inc', { name: 'Company', size: 11, fill: C.grey })).id;
    parts.price = (await text(s, f, [225, 173, 90, 22], '$152.87', { name: 'Price', size: 15, weight: 600, align: 'right' })).id;
    parts.change = (await text(s, f, [235, 198, 80, 16], '+1.45%', { name: 'Change', size: 11, fill: C.green, align: 'right' })).id;
  } });
  const info = await s.autoLayout([parts.ticker, parts.company], 'Name');
  const quote = await s.autoLayout([parts.price, parts.change], 'Quote');
  await s.align('top right');
  await s.autoLayout([row.id]);
  await s.field('Gap between items', 16);
  await s.align('middle left');
  await s.select(info);
  await s.sizing('Width', 'Fill container');
  assert.equal(s.state.doc.nodes[quote].x, 225, 'the quote stack ends at the right padding');
  await s.makeComponent(row.id);

  // Market index card.
  const index = await frame(s, [0, 260, 165, 70], { name: 'Index card', fill: C.card, radius: 10 }, { build: async (f) => {
    parts.indexName = (await text(s, f, [11, 271, 90, 16], 'Dow Jones', { name: 'Index', size: 11, weight: 500 })).id;
    parts.indexChange = (await text(s, f, [90, 271, 64, 16], '+156.78', { name: 'Change', size: 11, fill: C.green, align: 'right' })).id;
    parts.indexValue = (await text(s, f, [11, 292, 110, 26], '34,877.98', { name: 'Value', size: 19, weight: 700 })).id;
    await s.pen([[130, 310], [137, 303], [142, 307], [151, 298]], { parent: f, name: 'Trend', stroke: C.green, strokeWidth: 2 });
  } });
  await s.makeComponent(index.id);

  // Bottom navigation: four items spaced by horizontal auto layout; instances highlight their own item.
  const nav = await frame(s, [0, 360, 375, 70], { name: 'Bottom navigation', fill: '#ffffff', shadows: [{ x: 0, y: -2, blur: 12, color: '#0000000f' }] }, { build: async (f) => {
    for (const [label, cx] of [['Home', 40], ['Chart', 140], ['Wallet', 240], ['Profile', 339]]) {
      await frame(s, [cx - 30, 372, 60, 48], { name: `${label} item`, fill: null }, { parent: f, build: async (item) => {
        const [x, y] = [cx - 11, 374];
        const color = C.navGrey;
        if (label === 'Home') parts.homeIcon = (await s.pen([[x, y + 9], [x + 11, y], [x + 22, y + 9], [x + 22, y + 22], [x, y + 22]], { closed: true, parent: item, name: 'Icon', fill: color })).id;
        if (label === 'Chart') {
          await s.draw('rectangle', [x, y + 1, 22, 20], { name: 'Icon', fill: color, radius: 4 }, item);
          await s.pen([[x + 4, y + 15], [x + 9, y + 9], [x + 13, y + 12], [x + 18, y + 6]], { parent: item, name: 'Icon line', stroke: '#ffffff', strokeWidth: 2 });
        }
        if (label === 'Wallet') {
          parts.walletIcon = (await s.draw('rectangle', [x, y + 2, 22, 19], { name: 'Icon', fill: color, radius: 4 }, item)).id;
          await s.draw('rectangle', [x + 13, y + 9, 9, 6], { name: 'Clasp', fill: '#ffffff', radius: 2 }, item);
        }
        if (label === 'Profile') {
          await s.draw('ellipse', [x + 5, y, 12, 12], { name: 'Head', fill: color }, item);
          await s.pen([[x, y + 22], [x + 3, y + 15], [x + 11, y + 13], [x + 19, y + 15], [x + 22, y + 22]], { closed: true, parent: item, name: 'Body', fill: color });
        }
        parts[`${label}Label`] = (await text(s, item, [item.x, 404, 60, 14], label, { name: 'Label', size: 10, weight: 500, fill: color, align: 'center' })).id;
      } });
    }
  } });
  await s.autoLayout([nav.id]);
  await s.check('Space between');
  assert.equal(Math.round(s.state.doc.nodes[s.state.doc.nodes[nav.id].children.at(-1)].x), 309, 'the last item ends at the right padding');
  await s.makeComponent(nav.id);

  // Deposit method card: a badge, a text stack that fills, and a chevron positioned absolutely.
  const card = await frame(s, [0, 460, 333, 111], { name: 'Method card', fill: '#ffffff', radius: 12, shadows: [{ x: 0, y: 4, blur: 16, color: '#0000000d' }] }, { build: async (f) => {
    const badge = await frame(s, [15, 476, 42, 42], { name: 'Badge', fill: C.tint, radius: 21 }, { parent: f, build: async (b) => {
      parts.glyph = (await text(s, b, [15, 486, 42, 22], '⌂', { name: 'Glyph', size: 18, weight: 800, fill: C.tabText, align: 'center' })).id;
    } });
    parts.badge = badge.id;
    parts.methodTitle = (await text(s, f, [71, 475, 220, 22], 'Bank Transfer', { name: 'Title', size: 15, weight: 600 })).id;
    parts.description = (await text(s, f, [71, 500, 170, 32], 'Manually transfer the money to\nFastrade from your bank', { name: 'Description', size: 11, fill: C.grey, lineHeight: 16 })).id;
    parts.speed = (await text(s, f, [71, 543, 120, 16], '⚡ Instan | Free', { name: 'Speed', size: 10, fill: C.faint })).id;
    parts.chevron = (await s.pen([[296, 505], [306, 515], [296, 525]], { parent: f, name: 'Chevron', stroke: '#1131a3', strokeWidth: 2 })).id;
  } });
  const stack = await s.autoLayout([parts.methodTitle, parts.description, parts.speed], 'Text');
  await s.autoLayout([card.id]);
  await s.select(parts.chevron);
  await s.check('Absolute position');
  await s.field('X', 296);
  await s.field('Y', 45);
  await s.select(card.id);
  await s.field('Gap between items', 14);
  for (const [side, value] of [['top', 15], ['right', 48], ['bottom', 15], ['left', 15]]) await s.field(`Padding ${side}`, value);
  await s.select(stack);
  await s.sizing('Width', 'Fill container');
  await s.makeComponent(card.id);

  // Chart tab: the label fills the tab, so instances can be resized.
  const tabFrame = await frame(s, [0, 600, 106, 37], { name: 'Tab', fill: C.card, radius: 8 }, { build: async (f) => {
    parts.tabLabel = (await text(s, f, [0, 609, 106, 20], 'Tab', { name: 'Label', size: 14, weight: 500, fill: '#9da3a8', align: 'center' })).id;
  } });
  await s.autoLayout([tabFrame.id]);
  await s.select(parts.tabLabel);
  await s.sizing('Width', 'Fill container');
  await s.makeComponent(tabFrame.id);
  await s.fit();
  await s.screenshot('finance-02a-components');
  await s.page('Page 1');
  await s.start();
}

async function statusBar(s, screen) {
  await s.insert('Status bar', screen, screen.x, screen.y);
}

async function navBar(s, screen, active) {
  const nav = await s.insert('Bottom navigation', screen, screen.x, screen.y + 742);
  if (active === 'Home') await s.override(nav.id, parts.homeIcon, { fill: C.blue });
  if (active === 'Wallet') await s.override(nav.id, parts.walletIcon, { fill: C.blue });
  await s.override(nav.id, parts[`${active}Label`], { fill: C.blue, weight: 600 });
}

async function backHeader(s, screen, title) {
  const header = await s.insert('Header', screen, screen.x, screen.y + 60);
  await s.override(header.id, parts.headerTitle, { text: title });
}

async function buildHome(s, origin) {
  return frame(s, [origin, 0, 375, 812], { name: 'Home', fill: '#ffffff' }, { build: async (screen) => {
    const x0 = screen.x;
    await statusBar(s, screen);
    await s.pen([[x0 + 30, 94], [x0 + 30, 84], [x0 + 32, 78], [x0 + 37, 75], [x0 + 42, 78], [x0 + 44, 84], [x0 + 44, 94], [x0 + 47, 97], [x0 + 27, 97]], { closed: true, parent: screen, name: 'Bell', stroke: C.ink, strokeWidth: 2 });
    await s.draw('ellipse', [x0 + 41, 72, 7, 7], { name: 'Unread dot', fill: '#ef4444' }, screen);
    await text(s, screen, [x0 + 96, 76, 184, 24], 'Welcome Yunus 👋', { name: 'Greeting', size: 17, weight: 600, align: 'center' });
    await s.draw('ellipse', [x0 + 309, 64, 45, 45], { name: 'Avatar', image: avatar }, screen);
    await frame(s, [x0 + 19, 126, 338, 181], { name: 'Investment card', fill: C.blue, radius: 16 }, { parent: screen, build: async (card) => {
      await text(s, card, [x0 + 47, 148, 200, 20], 'Total investment', { name: 'Label', size: 14, fill: '#ffffff', opacity: 80 });
      await text(s, card, [x0 + 47, 172, 280, 44], '$89,589.00', { name: 'Total', size: 36, weight: 700, fill: '#ffffff' });
      for (const [label, value, dx, color, up] of [['Total Gain', '$568 (+3%)', 0, '#22c55e', true], ['Total Loss', '$168 (-1%)', 156, '#ef4444', false]]) {
        await s.draw('rectangle', [x0 + 50 + dx, 250, 33, 32], { name: `${label} badge`, fill: '#020202', radius: 8 }, card);
        const [ax, ay] = [x0 + 57 + dx, 257];
        await s.pen(up ? [[ax, ay + 16], [ax + 7, ay + 8], [ax + 11, ay + 12], [ax + 19, ay + 3]] : [[ax, ay + 3], [ax + 7, ay + 10], [ax + 11, ay + 7], [ax + 19, ay + 16]],
          { parent: card, name: `${label} trend`, stroke: color, strokeWidth: 2 });
        await text(s, card, [x0 + 94 + dx, 252, 100, 16], label, { name: `${label} label`, size: 11, fill: '#ffffff', opacity: 75 });
        await text(s, card, [x0 + 94 + dx, 268, 110, 20], value, { name: `${label} value`, size: 14, weight: 600, fill: '#ffffff' });
      }
    } });
    await text(s, screen, [x0 + 19, 343, 200, 24], 'Today’s Market', { name: 'Market heading', size: 17, weight: 700 });
    for (const [name, value, change, dx] of [['Dow Jones', '34,877.98', '+156.78', 0], ['Nasdaq', '16,456.90', '+178.76', 173]]) {
      const card = await s.insert('Index card', screen, x0 + 19 + dx, 378);
      if (name !== 'Dow Jones') {
        await s.override(card.id, parts.indexName, { text: name });
        await s.override(card.id, parts.indexValue, { text: value });
        await s.override(card.id, parts.indexChange, { text: change });
      }
    }
    await text(s, screen, [x0 + 19, 485, 220, 24], 'Top Trending Stocks', { name: 'Trending heading', size: 17, weight: 700 });
    const stocks = [
      ['AAPL', 'Apple Inc', '$152.87', '+1.45%', 'A', C.green, [[161, 558], [170, 553.5], [175, 555], [184, 549], [188, 546], [197, 547], [202, 544.6], [206, 541], [211, 539.4], [215, 541], [220, 541.6], [224, 538.7], [233, 531]]],
      ['GOOG', 'Google Inc', '$2,899.34', '+0.78%', 'G', C.green, [[153, 629.4], [162, 633], [167, 633], [171, 636], [176, 635.4], [180, 633], [185, 631], [194, 631], [202, 628], [207, 625.7], [216, 626.4], [220, 625.7], [225, 622.7], [229, 619.8]]],
      ['AMZN', 'Amazon', '$3,245.12', '-0.34%', 'a', C.red, [[158, 700], [162, 702.3], [171, 701.6], [176, 704.6], [185, 704.6], [189, 708.3], [193, 712.8], [202, 712.8], [207, 715], [216, 715.7], [220, 718]]],
    ];
    for (const [index, [ticker, company, price, change, glyph, color, line]] of stocks.entries()) {
      const y = 513 + index * 80.5;
      const row = await s.insert('Stock row', screen, x0 + 19, y);
      if (ticker !== 'AAPL') {
        await s.override(row.id, parts.logo, { text: glyph });
        await s.override(row.id, parts.ticker, { text: ticker });
        await s.override(row.id, parts.company, { text: company });
        await s.override(row.id, parts.price, { text: price });
        await s.override(row.id, parts.change, { text: change, fill: color });
      }
      // The sparkline is drawn over the instance; it belongs to the screen, as each stock has its own.
      await s.pen(line.map(([lx, ly]) => [x0 + lx, ly]), { parent: screen, name: `${ticker} sparkline`, stroke: color, strokeWidth: 2 });
    }
    await navBar(s, screen, 'Home');
  } });
}

const chartLine = [[5, 449], [16, 417], [26, 419], [37, 378], [47, 352], [57, 346], [68, 340], [78, 329], [89, 311], [99, 311], [109, 327], [120, 331], [130, 340], [141, 366], [151, 369], [161, 379], [172, 377], [182, 371], [193, 362], [203, 353], [214, 344], [224, 319], [234, 318], [245, 323], [255, 296], [266, 282], [276, 283], [286, 275], [297, 286], [307, 292], [318, 292], [328, 301], [339, 284], [349, 272], [359, 272], [370, 257]];

async function buildChart(s, origin) {
  return frame(s, [origin, 0, 375, 812], { name: 'Live Chart', fill: '#ffffff' }, { build: async (screen) => {
    const x0 = screen.x;
    await statusBar(s, screen);
    await backHeader(s, screen, 'Live Chart');
    await frame(s, [x0 + 24, 122, 338, 71], { name: 'Stock card', fill: C.card, radius: 10 }, { parent: screen, build: async (card) => {
      await text(s, card, [x0 + 38, 142, 30, 30], 'A', { name: 'Logo', size: 24, weight: 800, align: 'center' });
      await text(s, card, [x0 + 86, 138, 150, 22], 'Apple Inc', { name: 'Company', size: 15, weight: 600 });
      await text(s, card, [x0 + 86, 162, 80, 16], 'AAPL', { name: 'Ticker', size: 11, fill: C.grey });
      await text(s, card, [x0 + 262, 138, 82, 16], 'Last close', { name: 'Last close label', size: 11, fill: C.grey, align: 'right' });
      await text(s, card, [x0 + 262, 160, 82, 16], '$147.27', { name: 'Last close', size: 11, weight: 500, fill: C.grey, align: 'right' });
    } });
    const area = [...chartLine, [370, 465], [5, 465]];
    await s.pen(area.map(([x, y]) => [x0 + x, y]), { closed: true, parent: screen, name: 'Chart area', fill: C.green, gradient: { angle: 90, stops: [`${C.green}d9`, { color: `${C.green}47`, position: 45 }, `${C.green}00`] } });
    await s.pen(chartLine.map(([x, y]) => [x0 + x, y]), { parent: screen, name: 'Chart line', stroke: C.green, strokeWidth: 2 });
    await s.draw('line', [x0 + 190, 308, 0, 40], { name: 'Marker line', stroke: '#555a60', strokeWidth: 1, dash: [6, 3] }, screen);
    await s.draw('ellipse', [x0 + 184, 341, 13, 13], { name: 'Marker', fill: C.chip, stroke: '#ffffff', strokeWidth: 2 }, screen);
    await frame(s, [x0 + 156, 271, 70, 36], { name: 'Tooltip', fill: '#232526', radius: 6 }, { parent: screen, build: async (tip) => {
      await text(s, tip, [tip.x, tip.y + 4, 70, 16], '$128.89', { name: 'Price', size: 11, weight: 600, fill: '#ffffff', align: 'center' });
      await text(s, tip, [tip.x, tip.y + 20, 70, 12], '+0.24%', { name: 'Change', size: 9, weight: 500, fill: '#22c55e', align: 'center' });
    } });
    await frame(s, [x0 + 19, 481, 338, 50], { name: 'Period selector', fill: C.card, radius: 10 }, { parent: screen, build: async (bar) => {
      await frame(s, [x0 + 29, 491, 31, 30], { name: '1D selected', fill: C.chip, radius: 6 }, { parent: bar, build: async (chip) => {
        await text(s, chip, [chip.x, chip.y + 6, 31, 18], '1D', { name: 'Label', size: 13, weight: 600, fill: '#ffffff', align: 'center' });
      } });
      for (const [label, cx] of [['5D', 98], ['1M', 154], ['6M', 211], ['YTD', 273], ['1Y', 332]]) {
        await text(s, bar, [x0 + cx - 20, 497, 40, 18], label, { name: label, size: 13, weight: 600, align: 'center' });
      }
    } });
    for (const [label, x, w, selected] of [['Statistics', 19, 106, true], ['News', 135, 92, false], ['Risk', 236, 93, false], ['Exchange', 337, 93, false]]) {
      const tab = await s.insert('Tab', screen, x0 + x, 551);
      if (w !== 106) await s.field('Width', w);
      if (selected) await s.style(tab.id, { fill: C.tint });
      await s.override(tab.id, parts.tabLabel, { text: label, ...(selected ? { fill: C.tabText, weight: 600 } : {}) });
    }
    await text(s, screen, [x0 + 19, 607, 200, 26], 'Statistics', { name: 'Statistics heading', size: 17, weight: 700 });
    for (const [index, [label, value, glyph]] of [['Market Cap', '$2,304.40B', '⌂'], ['Price-earnings Ratio', '23.14', '$']].entries()) {
      const y = 650 + index * 52;
      await s.draw('ellipse', [x0 + 26, y, 28, 28], { name: `${label} icon`, fill: C.tint }, screen);
      await text(s, screen, [x0 + 26, y + 5, 28, 18], glyph, { name: `${label} glyph`, size: 14, weight: 700, fill: C.tabText, align: 'center' });
      await text(s, screen, [x0 + 66, y + 6, 160, 18], label, { name: `${label} label`, size: 12, weight: 500 });
      await text(s, screen, [x0 + 237, y + 5, 120, 20], value, { name: `${label} value`, size: 13, weight: 600, align: 'right' });
      await s.draw('rectangle', [x0 + 19, y + 37, 338, 1], { name: 'Divider', fill: '#eef0f3' }, screen);
    }
    await frame(s, [x0 + 19, 751, 338, 50], { name: 'Buy Stock button', fill: C.blue, radius: 10 }, { parent: screen, build: async (button) => {
      await text(s, button, [button.x, button.y + 14, 338, 22], 'Buy Stock', { name: 'Label', size: 15, weight: 600, fill: '#ffffff', align: 'center' });
    } });
  } });
}

async function buildDeposit(s, origin) {
  return frame(s, [origin, 0, 375, 812], { name: 'Deposit', fill: '#ffffff' }, { build: async (screen) => {
    const x0 = screen.x;
    await statusBar(s, screen);
    await backHeader(s, screen, 'Deposit');
    const methods = [['Bank Transfer', '⌂', C.tint, C.tabText, true], ['BNI Virtual Account', 'B', '#f15a24', '#ffffff', false], ['Mandiri Virtual Account', 'M', '#1e2f62', '#f7c600', false], ['Mandiri Virtual Account', 'M', '#1e327b', '#ffffff', false]];
    for (const [index, [title, glyph, badge, glyphColor, selected]] of methods.entries()) {
      const y = 127 + index * 131.5;
      const card = await s.insert('Method card', screen, x0 + 22, y);
      if (selected) {
        await s.style(card.id, { stroke: C.border, strokeWidth: 2 });
        await s.click(await s.center('[aria-label="Remove drop shadow 1"]'));
        await s.commit('remove shadow');
      } else {
        await s.override(card.id, parts.badge, { fill: badge });
        await s.override(card.id, parts.glyph, { text: glyph, fill: glyphColor });
        await s.override(card.id, parts.methodTitle, { text: title });
      }
    }
    await navBar(s, screen, 'Wallet');
  } });
}

await fs.mkdir(shots, { recursive: true });
let finalDocument;
await journeys('Finance design', launchWorkspace({ project, shots, profile }), async (driver, pass) => {
  const { click, center, press, waitFor, screenshot, evaluate, send } = driver;
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await send('Input.insertText', { text: 'Finance App' });
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const s = session(driver);
  await s.start();
  FONT = await evaluate(`(() => { const c = document.createElement('canvas').getContext('2d'); const w = (f) => { c.font = '72px ' + f; return c.measureText('mmmmmmmmmmlliWW@#0123').width; }; return ['Avenir Next', 'Helvetica Neue', 'Roboto', 'Arial', 'DejaVu Sans'].find((f) => ['monospace', 'serif'].some((g) => w('"' + f + '", ' + g) !== w(g))) ?? null; })()`);
  // Page background, typed into the page's color field.
  await s.field('Page background hex', 'EEF0F4');
  await screenshot('finance-01-blank-document');
  pass('create a blank "Finance App" design and set the page background');

  const started = Date.now();
  await buildComponents(s);
  pass(`build seven main components on a Components page, with nested auto layout in the stock row, navigation and method card (font ${FONT ?? 'system UI'})`);
  const home = await buildHome(s, 0);
  await screenshot('finance-02-home-built');
  pass(`draw the Home screen with frames, shapes, text, pen paths and an image fill (${Object.keys(s.state.doc.nodes).length} layers)`);

  const chart = await buildChart(s, 435);
  await screenshot('finance-03-live-chart-built');
  pass(`draw the Live Chart screen with a traced pen chart and a gradient area (${Object.keys(s.state.doc.nodes).length} layers)`);

  const deposit = await buildDeposit(s, 870);
  await screenshot('finance-04-deposit-built');
  pass(`draw the Deposit screen with stroked and shadowed cards (${Object.keys(s.state.doc.nodes).length} layers)`);

  // Fit all three screens.
  // Escape selects each parent in turn and then clears the selection; with nothing selected Shift+1 fits the page.
  await driver.click(await center('canvas[aria-label="Design canvas"]'));
  for (let step = 0; step < 6 && !(await evaluate(`!!document.querySelector('[aria-label="Page properties"]')`)); step++) {
    await press('Escape');
    await delay(150);
  }
  await waitFor(`!!document.querySelector('[aria-label="Page properties"]')`, 'nothing selected');
  await press('!', SHIFT, 'Digit1');
  await waitFor(`!document.querySelector('[aria-label^="Zoom 100%"]')`, 'zoom to fit');
  await screenshot('finance-05-all-screens');
  const doc = s.state.doc;
  for (const screen of [home, chart, deposit]) {
    assert.equal(doc.nodes[screen.id].kind, 'frame');
    assert.ok(doc.pages[0].children.includes(screen.id), `${screen.name} is a top-level frame`);
  }
  assert.ok(Object.values(doc.nodes).some((node) => node.kind === 'vector' && node.gradient), 'gradient chart area');
  assert.equal(Object.values(doc.nodes).find((node) => node.name === 'Chart area')?.gradient?.stops.length, 3, 'a three-stop chart gradient');
  assert.deepEqual(Object.values(doc.nodes).find((node) => node.name === 'Marker line')?.dash, [6, 3], 'a dashed tooltip connector');
  assert.ok(Object.values(doc.nodes).some((node) => node.assetId), 'image fill');
  assert.ok(Object.values(doc.nodes).some((node) => node.shadows?.length), 'drop shadows');
  pass(`finish all three screens in ${Math.round((Date.now() - started) / 1000)} s and zoom to fit`);
  finalDocument = doc;
});
if (process.exitCode) process.exit(process.exitCode);

// Restart VibeForge with the same profile and project, reopen the design from the list and edit it again.
await journeys('Finance design reopen', launchWorkspace({ project, shots, profile }), async (driver, pass) => {
  const { click, center, press, waitFor, screenshot, centerOfText } = driver;
  await driver.open('/design', `[...document.querySelectorAll('button')].some((button) => button.textContent.includes('Finance App'))`, 'design list');
  await click(await centerOfText('button', 'Finance App'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'canvas');
  const s = session(driver);
  await s.start();
  assert.equal(s.state.doc.revision, finalDocument.revision, 'reopened at the saved revision');
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((item) => item.textContent.includes('Buy Stock button'))`, 'layers after reopen');
  // Edit again: select the Buy Stock button from the layers panel, round it more and rename its label.
  // Center the row first: at the list's bottom edge the horizontal scrollbar overlay takes the click.
  await driver.evaluate(`[...document.querySelectorAll('[role="treeitem"]')].find((item) => item.textContent.includes('Buy Stock button')).scrollIntoView({ block: 'center' })`);
  await click(await centerOfText('[role="treeitem"]', 'Buy Stock button'));
  await waitFor(`document.querySelector('input[aria-label="Layer name"]')?.value === 'Buy Stock button'`, 'button selected');
  await s.field('Corner radius', 25);
  const button = Object.entries(s.state.doc.nodes).find(([, node]) => node.name === 'Buy Stock button');
  assert.equal(button[1].cornerRadius, 25);
  await delay(300);
  await screenshot('finance-06-reopened-and-edited');
  pass('restart VibeForge, reopen Finance App from the design list and edit it again');
  finalDocument = s.state.doc;
});

// Keep the editable result: the design document and its images.
const [file] = (await fs.readdir(folder)).filter((name) => name.endsWith('.vfdesign.json'));
await fs.copyFile(path.join(folder, file), path.join(evidence, 'Finance App.vfdesign.json'));
await fs.cp(path.join(folder, 'assets'), path.join(evidence, 'assets'), { recursive: true }).catch(() => {});
console.log(`Saved the design and screenshots to ${evidence}`);
await fs.rm(project, { recursive: true, force: true });
await fs.rm(profile, { recursive: true, force: true });
