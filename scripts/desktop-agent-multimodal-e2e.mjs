// Universal agent — model capabilities, reasoning, image attachments and tool execution, end to end in Electron.
// Usage: start the isolated server (`node scripts/e2e-server.mjs`), then
//   node scripts/desktop-agent-multimodal-e2e.mjs [screenshot-directory]
// The deterministic fixture provider (scripts/desktop-agent-fixture.mjs) runs on a free local port and is registered
// through the Providers API of the isolated server for this run only, then deleted. No real provider is called.
// Input goes through real mouse, keyboard and file-chooser events; assertions read the saved design and Builder files and
// the request log of the fixture, which records exactly what reached the "model".
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { E2E_SERVER, journeys, launchWorkspace } from './electron-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const server = E2E_SERVER;
// Refuse before writing anything: the provider is registered through this server, so it must be the isolated one.
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error(`Refusing to run: ${server} is not the isolated test server (start it with node scripts/e2e-server.mjs).`, JSON.stringify(isolation));
  process.exit(1);
}
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-agent-multimodal-'));
const project = path.join(work, 'project');
await fs.mkdir(project);
await fs.writeFile(path.join(project, 'pubspec.yaml'), 'name: agent_multimodal\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
// A 2x2 red PNG, 73 bytes: the fixture reports the type and size it received.
const image = path.join(work, 'red-swatch.png');
await fs.writeFile(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64'));

// ---------- fixture provider ----------
const port = await new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); }); });
const providerName = `vibeforge-test-multimodal-fixture-${port}`;
const fixture = spawn(process.execPath, [path.join(root, 'scripts', 'desktop-agent-fixture.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
const requests = [];
let buffered = '';
fixture.stdout.on('data', (chunk) => {
  buffered += chunk;
  const lines = buffered.split('\n');
  buffered = lines.pop();
  for (const line of lines) { try { requests.push(JSON.parse(line)); } catch { /* the listening line */ } }
});
for (let attempt = 0; attempt < 50; attempt++) {
  if (await fetch(`http://127.0.0.1:${port}/v1/models`).then((response) => response.ok, () => false)) break;
  await delay(100);
}

const created = await fetch(`${server}/api/providers`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: providerName, type: 'openai-compatible', base_url: `http://127.0.0.1:${port}/v1`, default_model: 'desktop-agent-fixture', apiKeyMode: 'none', is_active: true }),
});
assert.equal(created.status, 201, `the fixture provider is registered (${created.status})`);
const providerId = String((await created.json()).Id);

async function until(read, predicate, label, timeout = 20000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await read().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(150);
  }
  throw new Error(`Timed out: ${label}\n${JSON.stringify(last)?.slice(0, 1500)}`);
}
const designFile = async (name) => {
  const folder = path.join(project, '.vibeforge', 'design');
  for (const file of (await fs.readdir(folder)).filter((entry) => entry.endsWith('.vfdesign.json'))) {
    const document = JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
    if (document.name === name) return document;
  }
};
const nodeNamed = (document, name) => Object.values(document.nodes).find((node) => node.name === name);
const builderFile = () => fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8').then(JSON.parse);
const lastRequest = (scenario) => requests.findLast((entry) => entry.scenario === scenario && entry.iteration !== undefined);

await journeys('Agent capabilities and attachments', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  const dock = 'aside[data-agent-dock]';
  const choose = (selector, value) => evaluate(`(() => {
    const select = document.querySelector(${JSON.stringify(selector)});
    if (!select) throw new Error('missing select ${selector}');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const actions = () => evaluate(`[...document.querySelectorAll('[data-agent-action]')].map((element) => element.dataset.agentAction + ':' + element.dataset.status)`);
  const messages = () => evaluate(`document.querySelectorAll('${dock} [data-agent-message]').length`);
  const lastMessageDone = () => waitFor(`(() => { const all = document.querySelectorAll('[data-agent-message]'); const last = all[all.length - 1]; return last && last.dataset.agentMessage !== 'running'; })()`, 'agent turn to finish', 30000);
  const badge = (key) => evaluate(`document.querySelector('[data-capability-badge="${key}"]')?.dataset.status ?? null`);
  const setModel = async (model) => {
    await click(await center('#agent-model'));
    if (await evaluate(`document.querySelector('#agent-model')?.tagName === 'SELECT'`)) choose('#agent-model', model);
    else await replaceFocused(model);
    await waitFor(`document.querySelector('#agent-model')?.value === ${JSON.stringify(model)}`, `model ${model}`);
  };
  const ask = async (text) => {
    await click(await center('#agent-input'));
    await type(text);
    await press('Enter');
  };
  const attachImage = async () => {
    const before = await evaluate(`document.querySelectorAll('${dock} form [data-attachment]').length`);
    await driver.chooseFiles(async () => click(await center(`${dock} button[aria-label="Attach files"]`)), [image]);
    await waitFor(`document.querySelectorAll('${dock} form [data-attachment]').length === ${before + 1}`, 'attachment preview');
  };

  // ---------- Design Studio: capabilities, screenshot, image attachment, design tools ----------
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await centerOfText('button', 'This project'));
  await click(await center('[aria-label="New design name"]'));
  await type('Vision Board');
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'design canvas');
  await waitFor(`!!document.querySelector('[data-agent-launcher]') || !!document.querySelector('#agent-provider')`, 'agent launcher', 30000);
  if (!await evaluate(`!!document.querySelector('#agent-provider')`)) await click(await center('[data-agent-launcher]'));
  await waitFor(`!!document.querySelector('#agent-provider')`, 'provider select');
  await choose('#agent-provider', providerId);
  await waitFor(`document.querySelector('#agent-model')?.value === 'desktop-agent-fixture'`, 'fixture model');
  try {
    await waitFor(`document.querySelector('[data-capability-badge="vision"]')?.dataset.status === 'supported'`, 'vision badge from endpoint metadata', 30000);
  } catch (error) {
    const state = await evaluate(`({ model: document.querySelector('#agent-model')?.value, label: document.querySelector('[data-capability-badges]')?.getAttribute('aria-label'), capability: document.querySelector('[data-capability-badges], [aria-label="Capabilities unavailable"], [aria-label="Checking model capabilities"]')?.outerHTML, badges: [...document.querySelectorAll('[data-capability-badge]')].map((item) => [item.dataset.capabilityBadge, item.dataset.status]), alerts: [...document.querySelectorAll('[role="alert"]')].map((item) => item.textContent) })`);
    console.error('Capability E2E diagnostics:', JSON.stringify(state));
    throw error;
  }
  assert.equal(await badge('reasoning'), 'unsupported', 'the endpoint metadata lists no reasoning parameter');
  assert.equal(await evaluate(`!!document.querySelector('${dock} [data-reasoning-picker]')`), true, 'custom OpenAI-compatible endpoints retain a user-selected reasoning override even when metadata does not verify it');
  await click(await center('[data-capability-badges]'));
  await waitFor(`!!document.querySelector('table[aria-label="Capabilities of desktop-agent-fixture"]')`, 'capability table');
  const visionRow = await evaluate(`document.querySelector('table[aria-label="Capabilities of desktop-agent-fixture"] [data-capability="vision"]').textContent`);
  assert.match(visionRow, /model\s*yes/);
  assert.match(visionRow, /api\s*yes/);
  assert.match(visionRow, /permission\s*not-needed/);
  await screenshot('01-capability-table-in-dock');
  await press('Escape');
  pass('the dock shows evidence-based capabilities: vision from the endpoint metadata (the model is not in the curated table), no consent needed for a local endpoint');

  await click(await center(`${dock} button[data-attach-screenshot]`));
  await waitFor(`!!document.querySelector('${dock} form [data-attachment-source="screenshot"]')`, 'workbench screenshot preview', 20000);
  const shotName = await evaluate(`document.querySelector('${dock} form [data-attachment-source="screenshot"] [title]').title`);
  assert.match(shotName, /^design-studio-screenshot\.png$/);
  await click(await center(`${dock} form button[aria-label="Remove ${shotName}"]`));
  await waitFor(`!document.querySelector('${dock} form [data-attachment]')`, 'screenshot removed');
  pass('the screenshot button captures the current workbench only when pressed, shows a preview, and the user removes it');

  await attachImage();
  await screenshot('02-image-attached');
  await ask('E2E_VISION Build a card from this image');
  await lastMessageDone();
  const vision = lastRequest('VISION');
  assert.deepEqual(requests.filter((entry) => entry.scenario === 'VISION' && entry.iteration === 0).at(-1).images, [{ mimeType: 'image/png', bytes: 73 }]);
  assert.equal(vision.iteration, 1, 'tool results went back for a second turn');
  const design = await until(() => designFile('Vision Board'), (document) => nodeNamed(document, 'Vision Card') && nodeNamed(document, 'Vision Swatch') && nodeNamed(document, 'Vision Caption'), 'card from the image');
  assert.equal(nodeNamed(design, 'Vision Swatch').fill, '#e11d48');
  assert.equal(nodeNamed(design, 'Vision Caption').text, 'Seen: image/png, 73 bytes');
  assert.deepEqual(await actions(), ['design_create_frame:done', 'design_create_rectangle:done', 'design_create_text:done']);
  await waitFor(`!!document.querySelector('${dock} [data-user-message] [data-attachment="image"] img')`, 'sent image preview in the transcript');
  await screenshot('03-design-objects-from-image');
  pass('an attached image reaches the provider as an OpenAI image_url part and the agent creates editable Design Studio layers through tools');

  // ---------- An unverified model is not blocked by catalog guesses; reasoning levels for a reasoning model ----------
  await setModel('o3-mini');
  await waitFor(`document.querySelector('${dock} [data-capability-badge="vision"]')?.dataset.status === 'unsupported'`, 'o3-mini vision unsupported', 30000);
  await attachImage();
  await waitFor(`!document.querySelector('${dock} [data-attachment-blocked]')`, 'no app-imposed vision block');
  await ask('E2E_UNVERIFIED forward the image to the provider');
  await lastMessageDone();
  await until(async () => requests, (entries) => entries.some((entry) => entry.scenario === 'UNVERIFIED'), 'unverified image request reached provider fixture');
  assert.deepEqual(lastRequest('UNVERIFIED').images, [{ mimeType: 'image/png', bytes: 73 }], 'unverified catalog capability does not prevent provider request');
  await screenshot('04-unverified-vision-forwarded');
  pass('an unverified model capability does not impose an app-side block; the provider receives the image and can report its own limits');

  await waitFor(`!!document.querySelector('${dock} [data-reasoning-picker]')`, 'reasoning picker');
  const levels = await evaluate(`[...document.querySelector('${dock} [data-reasoning-picker]').options].map((option) => option.textContent)`);
  assert.deepEqual(levels, ['Reasoning: Default', 'Low', 'Medium', 'High']);
  await choose(`${dock} [data-reasoning-picker]`, '3');
  await ask('E2E_REASON report the setting');
  await lastMessageDone();
  const reasonRequest = lastRequest('REASON');
  assert.ok(reasonRequest, `the fixture received the turn: ${await evaluate(`[...document.querySelectorAll('${dock} [data-agent-message]')].at(-1)?.textContent`)}`);
  assert.equal(reasonRequest.reasoning, 'high', 'reasoning_effort high in the request body');
  await waitFor(`document.querySelector('${dock} [data-agent-reasoning]')?.textContent.includes('Fixture reasoning stream')`, 'streamed reasoning shown apart from the answer');
  const reply = await evaluate(`[...document.querySelectorAll('${dock} [data-agent-message]')].at(-1).textContent`);
  assert.match(reply, /Reasoning setting received: high\./);
  await screenshot('05-reasoning-high');
  pass('the reasoning picker offers only the documented levels, High is sent as reasoning_effort, and the reasoning stream is shown separately');

  // ---------- Flutter Builder: a widget through tools, then cancel a run ----------
  await setModel('desktop-agent-fixture');
  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Vision App');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
  await waitFor(`!!document.querySelector('${dock}[data-agent-dock="flutter-builder"] #agent-input')`, 'builder dock', 30000);
  await ask('E2E_WIDGET add a text widget');
  await lastMessageDone();
  const builderTurn = `${JSON.stringify(await actions())} ${await evaluate(`[...document.querySelectorAll('${dock} [data-agent-message]')].at(-1)?.textContent`)}`;
  await until(builderFile, (document) => Object.values(document.widgets).some((widget) => widget.type === 'Text' && widget.props.text === 'Added by the fixture agent'), `agent Text widget (${builderTurn})`);
  assert.deepEqual((await actions()).slice(-2), ['builder_read_page:done', 'builder_add_widget:done']);
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Added by the fixture agent') || row.textContent.includes('Text'))`, 'Text in the widget tree');
  await screenshot('06-builder-widget');
  pass('in Flutter Builder the agent adds a Text widget through the builder tool');

  await ask('E2E_SLOW a reply the user cancels');
  await waitFor(`[...document.querySelectorAll('${dock} button')].some((button) => button.textContent.includes('Stop'))`, 'stop button');
  await delay(400);
  await click(await centerOfText(`${dock} button`, 'Stop'));
  await waitFor(`[...document.querySelectorAll('[data-agent-message]')].at(-1)?.dataset.agentMessage === 'stopped'`, 'stopped turn');
  await until(async () => requests, (entries) => entries.some((entry) => entry.scenario === 'SLOW' && entry.closed && !entry.completed), 'the provider request was aborted', 10000);
  pass('Stop cancels the running turn and aborts the provider request');

  // ---------- Providers page: full table and real verification against the fixture ----------
  await driver.open('/providers', `[...document.querySelectorAll('td')].some((cell) => cell.textContent.includes(${JSON.stringify(providerName)}))`, 'Providers page');
  const row = `[...document.querySelectorAll('tr')].find((tr) => tr.textContent.includes(${JSON.stringify(providerName)}))`;
  // The capability badge is also an aria-expanded button (its Popover), so selecting the
  // first aria-expanded button opens the wrong control and makes this journey appear to hang.
  // Target the row's explicit Details action by its visible label instead.
  const detailsButton = `${row}.querySelector('button[aria-expanded]:not([data-capability-badges])')`;
  await evaluate(`${detailsButton}.scrollIntoView({ block: 'center' })`);
  await evaluate(`(${detailsButton}.setAttribute('data-e2e-details', ''), true)`);
  await click(await center('[data-e2e-details]'));
  await waitFor(`${detailsButton}.getAttribute('aria-expanded') === 'true'`, 'provider details expanded');
  await waitFor(`!!document.querySelector('[data-provider-capabilities="${providerId}"] [data-capability="vision"]') || !!document.querySelector('[role="alert"]')`, 'provider capability table or error');
  assert.ok(await evaluate(`!!document.querySelector('[data-provider-capabilities="${providerId}"] [data-capability="vision"]')`), await evaluate(`document.querySelector('[role="alert"]')?.textContent ?? 'capability details did not render'`));
  const details = await evaluate(`document.querySelector('[data-provider-capabilities="${providerId}"]').textContent`);
  assert.match(details, /65,536 tokens/);
  await click(await centerOfText(`[data-provider-capabilities="${providerId}"] button`, 'Verify capabilities'));
  await waitFor(`[...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent.includes('may bill these requests'))`, 'billable disclosure');
  await click(await centerOfText('[role="dialog"] button', 'Send 3 billable requests'));
  await waitFor(`!!document.querySelector('[data-verify-result]')`, 'verification results', 30000);
  const results = await evaluate(`document.querySelector('[data-verify-result]').textContent`);
  assert.match(results, /streaming: verified/);
  assert.match(results, /tools: verified/);
  assert.match(results, /vision: verified/);
  await click(await centerOfText('[role="dialog"] button', 'Close'));
  await waitFor(`document.querySelector('[data-provider-capabilities="${providerId}"] [data-capability="tools"]')?.dataset.status === 'supported'`, 'verified tools now supported');
  await screenshot('07-providers-verified');
  pass('the Providers page shows the five-dimension table; verification discloses billing, asks first, and records real results');
}, async () => {
  await fetch(`${server}/api/providers/${providerId}`, { method: 'DELETE' }).catch((error) => console.error('Could not remove the fixture provider:', error.message));
  fixture.kill();
  await fs.rm(work, { recursive: true, force: true }).catch(() => {});
});
