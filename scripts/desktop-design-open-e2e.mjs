// Opening a given design from elsewhere in the app, in a real Electron window: from another workbench through a link, onto
// a page and layer, while another design is open, with unfinished work in it, and when the design does not exist.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-open-e2e.mjs [screenshot-directory]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-open-e2e-'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-open-profile-'));
const folder = path.join(project, '.vibeforge', 'design');

await journeys('Design open', launchWorkspace({ project, shots, profile }), async (driver, pass) => {
  const { send, evaluate, waitFor, box, center, centerOfText, click, drag, press, screenshot } = driver;
  const idle = () => waitFor(`document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'save to finish');
  const button = async (label) => click(await center(`button[aria-label=${JSON.stringify(label)}]`));
  const title = (name) => waitFor(`document.querySelector('header h1')?.textContent === ${JSON.stringify(name)} && !!document.querySelector('canvas[aria-label="Design canvas"]')`, `${name} open`, 20000);
  const read = async (name) => {
    const file = (await fs.readdir(folder)).find((entry) => entry.endsWith(`--${name}.vfdesign.json`));
    return { id: file, doc: JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')) };
  };
  /** A move inside the app, as another workbench makes it: the page is not loaded again. */
  const go = (route) => evaluate(`window.next.router.push(${JSON.stringify(route)}), true`);
  const link = (design, extra = {}) => `/design?${new URLSearchParams({ open: design.id, in: 'project', ...extra })}`;
  const question = `document.querySelector('[role="dialog"][aria-label="Open another design"]')`;
  const answer = async (text) => { await click(await centerOfText('[role="dialog"] button', text)); await waitFor(`!${question}`, 'question closed'); };

  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  for (const name of ['First', 'Second']) {
    await click(await center('[aria-label="New design name"]'));
    await send('Input.insertText', { text: name });
    await button('Create design');
    await title(name);
    const canvas = await box('canvas[aria-label="Design canvas"]');
    if (name === 'Second') { await button('Add page'); await waitFor(`document.querySelectorAll('[aria-label="Pages"] li').length === 2`, 'second page'); await idle(); await click(await center('[aria-label="Pages"] li:nth-child(2) button')); await delay(300); }
    await press('r');
    await drag({ x: canvas.x + 150, y: canvas.y + 150 }, { x: canvas.x + 260, y: canvas.y + 230 });
    await waitFor(`document.querySelectorAll('[data-layer-id]').length === 1`, 'layer drawn');
    await idle();
    if (name === 'Second') await click(await center('[aria-label="Pages"] li:nth-child(1) button'));
    await delay(300);
    await button('Close design');
    await waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'home');
  }
  const first = await read('First');
  const second = await read('Second');
  const layer = Object.keys(second.doc.nodes)[0];
  const pageTwo = second.doc.pages.find((page) => page.children.includes(layer)).id;

  await go('/dashboard');
  await waitFor(`location.pathname === '/dashboard' && !document.querySelector('[aria-label="New design name"]')`, 'dashboard');
  await go(link(first));
  await title('First');
  assert.equal(await evaluate('location.search'), '', 'the address keeps no request');
  pass('a design opens from another workbench without choosing it in Design Studio');

  await go(link(second, { page: pageTwo, layer }));
  await title('Second');
  await waitFor(`document.querySelector('[data-layer-id="${layer}"]')?.getAttribute('aria-selected') === 'true'`, 'the layer is selected on its page');
  assert.equal(await evaluate(`!!${question}`), false, 'saved work is left without a question');
  pass('with everything saved, another design replaces the open one on the asked page with the asked layer selected');

  await click(await centerOfText('[role="tab"]', 'Comments'));
  await click(await center('[aria-label="New comment"]'));
  await send('Input.insertText', { text: 'Not sent yet' });
  await go(link(first));
  await waitFor(`!!${question}`, 'question');
  await delay(300);
  assert.match(await evaluate(`${question}.textContent`), /an unsent comment/);
  await screenshot('open-01-question');
  await answer('Keep working here');
  await title('Second');
  assert.equal(await evaluate(`document.querySelector('[aria-label="New comment"]').value`), 'Not sent yet');
  pass('unfinished work stays on screen until you decide; keeping it loses nothing');

  await go(link({ id: '00000000-0000-4000-8000-000000000000--Gone.vfdesign.json' }));
  await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((entry) => entry.textContent.includes('Dismiss'))`, 'reason');
  await title('Second');
  assert.equal(await evaluate(`document.querySelector('[aria-label="New comment"]').value`), 'Not sent yet');
  await screenshot('open-02-missing');
  pass('a design that does not exist is reported and the open design stays');

  await go(link(first));
  await waitFor(`!!${question}`, 'question again');
  await delay(300);
  await answer('Leave it and open');
  await title('First');
  assert.equal(await evaluate(`document.querySelector('[aria-label="New comment"]').value`), '', 'the comment draft does not move to the other design');
  await click(await centerOfText('[role="tab"]', 'Layers'));
  pass('after you agree, the other design opens');

  // A name typed into the inspector is saved when the question takes the focus, so nothing is lost either way.
  await waitFor(`document.querySelectorAll('[data-layer-id]').length === 1`, 'layers');
  await click(await center('[data-layer-id] button.flex-1'));
  await waitFor(`!!document.querySelector('input[aria-label="Layer name"]')`, 'inspector');
  await click(await center('input[aria-label="Layer name"]'));
  await driver.replaceFocused('Typed name');
  await go(link(second));
  await waitFor(`!!${question}`, 'question for a typed value');
  await delay(300);
  await answer('Leave it and open');
  await title('Second');
  assert.equal(Object.values((await read('First')).doc.nodes)[0].name, 'Typed name');
  pass('a value still being typed is asked about and saved, not dropped');
});
await fs.rm(profile, { recursive: true, force: true });
await fs.rm(project, { recursive: true, force: true });
