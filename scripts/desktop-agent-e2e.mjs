// Track E — Universal agent dock, end to end against the real Electron app.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-agent-e2e.mjs [evidence-directory]
// A deterministic OpenAI-compatible fixture provider (this file) emits scripted tool calls. The fixture is added to the
// local provider file as "vibeforge-test-agent-fixture" for the run and removed afterwards; no real provider is called.
// All input goes through real mouse and keyboard events; assertions read the saved design and Builder files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const shots = evidence ? path.join(evidence, 'screenshots') : undefined;
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-agent-e2e-project-'));
const trace = [];
// The Builder opens a folder with a pubspec.yaml; a minimal one is enough because this run generates no code.
await fs.writeFile(path.join(project, 'pubspec.yaml'), 'name: agent_e2e\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');

// ---------- fixture provider ----------
const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const idAfter = (text, pattern) => text.match(pattern)?.[1];
let fixturePort = 0;

function reply(scenario, results, system) {
  const all = results.join('\n');
  switch (scenario) {
    case 'DESIGN':
      if (results.length === 0) return 'Creating a card frame.\n' + tool('design_create_frame', { name: 'Agent Card', x: 40, y: 40, width: 320, height: 200, fill: '#1f2937', cornerRadius: 12 });
      if (results.length === 1) {
        const frame = idAfter(all, /"id": "([0-9a-f-]{36})"/);
        return tool('design_create_text', { text: 'Hello from the agent', parentId: frame, x: 16, y: 16, fontSize: 20, fill: '#ffffff' });
      }
      if (results.length === 2) {
        const frame = idAfter(results[0], /"id": "([0-9a-f-]{36})"/);
        return tool('design_set_auto_layout', { id: frame, autoLayout: { direction: 'vertical', gap: 12, padding: 24 } });
      }
      return 'Created the Agent Card frame with a text layer and vertical auto layout.';
    case 'ASKWRITE':
      return results.length ? 'Ask mode refused the change, so nothing was created.' : tool('design_create_rectangle', { name: 'Should not exist', x: 0, y: 0, width: 10, height: 10 });
    case 'DELETE':
      if (results.length === 0) return tool('design_list_layers', {});
      if (results.length === 1) {
        const frame = idAfter(all, /"id": "([0-9a-f-]{36})",\s*"name": "Agent Card"/);
        return tool('design_delete_layer', { id: frame });
      }
      return 'The delete was denied, so the card stays.';
    case 'BUILDER':
      if (results.length === 0) return tool('builder_read_page', {});
      if (results.length === 1) {
        const column = idAfter(all, /"id": "([0-9a-f-]{36})",\s*"type": "Column"/);
        return tool('builder_add_widget', { widgetType: 'Button', parentId: column, props: { label: 'Agent button' } });
      }
      if (results.length === 2) {
        const button = idAfter(results[1], /"id": "([0-9a-f-]{36})"/);
        return tool('builder_set_property', { id: button, props: { label: 'Continue' } }) + tool('builder_analyze', {});
      }
      return 'Added a Button to the Column and set its label to Continue. No layout issues.';
    case 'API':
      if (results.length === 0) return tool('api_send_request', { method: 'GET', url: `http://127.0.0.1:${fixturePort}/fixture/orders`, params: [{ name: 'limit', value: '2' }] });
      return 'The local orders endpoint answered 200 with two orders.';
    case 'APIBLOCKED':
      return results.length ? 'That host is not allowed.' : tool('api_send_request', { method: 'GET', url: 'https://example.invalid/steal' });
    case 'DOCKER':
      if (results.length === 0) return tool('docker_list_contexts', {}) + tool('docker_remove_container', { container: 'vibeforge-test-agent-missing' });
      return 'Removal was denied; nothing changed.';
    case 'STOP':
      return 'STOP partial response that never finishes.';
    default:
      return `Fixture reply for ${scenario}. ${system.includes('TOOLS:') ? 'Tools received.' : ''}`;
  }
}

const fixture = http.createServer(async (request, response) => {
  if (request.url.startsWith('/fixture/orders')) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ orders: [{ id: 'ord-1001', total: 42.5 }, { id: 'ord-1002', total: 17 }], limit: new URL(request.url, 'http://x').searchParams.get('limit') }));
    return;
  }
  if (request.url !== '/v1/chat/completions' || request.method !== 'POST') { response.writeHead(404).end(); return; }
  let body = '';
  for await (const chunk of request) body += chunk;
  const { messages, model } = JSON.parse(body);
  const system = messages[0]?.content ?? '';
  const users = messages.filter((message) => message.role === 'user');
  const prompt = users.findLast((message) => !message.content.startsWith('<tool_result>'));
  const results = users.slice(users.indexOf(prompt) + 1).map((message) => message.content);
  const scenario = prompt?.content.match(/E2E_([A-Z]+)/)?.[1] ?? 'CHAT';
  const tools = [...system.matchAll(/^\d+\. ([a-z_]+) \[(read|write|destructive)\]/gm)].map((match) => `${match[1]}:${match[2]}`);
  trace.push({ at: new Date().toISOString(), model, scenario, iteration: results.length, mode: system.match(/MODE: ([A-Z]+)/)?.[1], tools, results: results.map((text) => text.slice(0, 600)) });
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const emit = (content) => response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  const text = reply(scenario, results, system);
  emit(text.slice(0, 12));
  const closed = new AbortController();
  response.once('close', () => closed.abort());
  try {
    await delay(scenario === 'STOP' ? 20000 : 200, undefined, { signal: closed.signal });
    emit(text.slice(12));
    response.end('data: [DONE]\n\n');
  } catch { /* The client stopped the turn. */ }
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
fixturePort = fixture.address().port;

// ---------- fixture provider registration ----------
// Through the Providers API of the isolated server (scripts/e2e-server.mjs keeps its provider file in a throwaway
// folder), so this run never writes the owner's provider file. Refuse first if the server is not the isolated one.
const server = 'http://127.0.0.1:3456';
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error('Refusing to run: the server on port 3456 is not the isolated test server (start it with node scripts/e2e-server.mjs).', JSON.stringify(isolation));
  fixture.close();
  process.exit(1);
}
const registered = await fetch(`${server}/api/providers`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'vibeforge-test-agent-fixture', type: 'openai-compatible', base_url: `http://127.0.0.1:${fixturePort}/v1`, default_model: 'agent-fixture', apiKeyMode: 'none', is_active: true, supports_tools: true }),
});
assert.equal(registered.status, 201, `the fixture provider is registered (${registered.status})`);
const providerId = String((await registered.json()).Id);
const removeProvider = () => fetch(`${server}/api/providers/${providerId}`, { method: 'DELETE' }).catch((error) => console.error('Could not remove the fixture provider:', error.message));

const designFile = async (name) => {
  const folder = path.join(project, '.vibeforge', 'design');
  for (const file of (await fs.readdir(folder)).filter((entry) => entry.endsWith('.vfdesign.json'))) {
    const document = JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
    if (document.name === name) return document;
  }
};
async function until(read, predicate, label, timeout = 15000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await read().catch(() => undefined);
    if (last && predicate(last)) return last;
    await delay(120);
  }
  throw new Error(`Timed out: ${label}\n${JSON.stringify(last)?.slice(0, 2000)}`);
}
const nodeNamed = (document, name) => Object.entries(document.nodes).find(([, node]) => node.name === name);
const builderFile = () => fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8').then(JSON.parse);

await journeys('Agent dock', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, replaceFocused, screenshot } = driver;
  const choose = (selector, value) => evaluate(`(() => {
    const select = document.querySelector(${JSON.stringify(selector)});
    if (!select) throw new Error('missing select ${selector}');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const actions = () => evaluate(`[...document.querySelectorAll('[data-agent-action]')].map((element) => ({ tool: element.dataset.agentAction, status: element.dataset.status }))`);
  const lastMessageDone = () => waitFor(`(() => { const all = document.querySelectorAll('[data-agent-message]'); const last = all[all.length - 1]; return last && last.dataset.agentMessage !== 'running'; })()`, 'agent turn to finish', 30000);
  const openDock = async () => {
    await click(await center('[data-agent-launcher]'));
    await waitFor(`!!document.querySelector('aside[aria-label="AI agent"]')`, 'agent dock');
    await waitFor(`!!document.querySelector('#agent-provider')`, 'provider select');
    await choose('#agent-provider', providerId);
    await waitFor(`document.querySelector('#agent-model')?.value === 'agent-fixture'`, 'fixture model');
  };
  const ask = async (text) => {
    await waitFor(`!!document.querySelector('#agent-input') && document.querySelector('#agent-model')?.value === 'agent-fixture'`, 'agent composer', 30000);
    await click(await center('#agent-input'));
    await type(text);
    await press('Enter');
  };
  const setApproval = async (manual) => {
    await waitFor(`!!document.querySelector('#agent-input')`, 'agent composer', 30000);
    const checked = await evaluate(`[...document.querySelectorAll('aside[aria-label="AI agent"] label')].find((label) => label.textContent.includes('Ask before changes')).querySelector('input').checked`);
    if (checked !== manual) await click(await centerOfText('aside[aria-label="AI agent"] label', 'Ask before changes'));
  };
  const setMode = async (label) => click(await centerOfText('[role="radiogroup"][aria-label="Agent mode"] button', label));

  // ---------- Design Studio ----------
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await type('Agent Board');
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'design canvas');
  const canvasBefore = await driver.box('canvas[aria-label="Design canvas"]');
  await waitFor(`!!document.querySelector('[data-agent-launcher]')`, 'agent launcher');
  pass('the collapsed agent launcher appears in the immersive Design Studio without taking canvas room');

  await openDock();
  const canvasOpen = await driver.box('canvas[aria-label="Design canvas"]');
  assert.ok(canvasOpen.width < canvasBefore.width && canvasOpen.width > canvasBefore.width - 400, `dock takes its own column (${canvasBefore.width} → ${canvasOpen.width})`);
  const header = await evaluate(`document.querySelector('aside[aria-label="AI agent"] h2').textContent + ' | ' + document.querySelector('aside[aria-label="AI agent"] header p').textContent`);
  assert.match(header, /Agent · Design Studio/);
  assert.match(header, /13 tools/);
  pass('the dock opens beside the canvas with the Design Studio session, provider select and fixture model');

  await ask('E2E_DESIGN Create a card with a greeting');
  await lastMessageDone();
  let design = await until(() => designFile('Agent Board'), (document) => {
    const card = nodeNamed(document, 'Agent Card');
    return card && card[1].layout && (card[1].children ?? []).some((id) => document.nodes[id]?.kind === 'text');
  }, 'agent card, text and auto layout');
  const [cardId, card] = nodeNamed(design, 'Agent Card');
  const textId = card.children.find((id) => design.nodes[id]?.kind === 'text');
  const text = design.nodes[textId];
  assert.equal(card.kind, 'frame');
  assert.equal(text.text, 'Hello from the agent');
  assert.equal(card.layout.direction, 'vertical');
  assert.deepEqual((await actions()).map((action) => `${action.tool}:${action.status}`), ['design_create_frame:done', 'design_create_text:done', 'design_set_auto_layout:done']);
  await waitFor(`[...document.querySelectorAll('[role="treeitem"], [data-layer-row], li')].some((row) => row.textContent.includes('Agent Card'))`, 'Agent Card in layers');
  await screenshot('01-design-agent-created-card');
  pass('the agent creates an editable frame, a text layer inside it and auto layout through design commands');

  // The user undoes the last agent change from the editor, then edits the frame in the inspector.
  await click(await center('button[aria-label="Undo"]'));
  design = await until(() => designFile('Agent Board'), (document) => !document.nodes[cardId].layout, 'auto layout undone in the editor');
  assert.ok(design.nodes[textId], 'the text stays after one undo');
  await click(await center('button[aria-label="Redo"]'));
  design = await until(() => designFile('Agent Board'), (document) => document.nodes[cardId].layout, 'auto layout redone');
  await click(await center('input[aria-label="Width"]'));
  await replaceFocused('360');
  await press('Enter');
  design = await until(() => designFile('Agent Board'), (document) => document.nodes[cardId].width === 360, 'user edits the frame width');
  pass('the user undoes and redoes the agent change in the editor and edits the frame in the inspector');

  // Undo from the action history checks that nothing changed since; the user edit makes it refuse safely.
  await click(await centerOfText('[data-agent-action="design_create_text"] button', 'design_create_text'));
  await click(await centerOfText('[data-agent-action="design_create_text"] button', 'Undo'));
  await waitFor(`document.querySelector('[data-agent-action="design_create_text"]').textContent.includes('Undo failed: The design changed')`, 'stale undo refused');
  design = await designFile('Agent Board');
  assert.ok(design.nodes[textId] && design.nodes[cardId].width === 360, 'a refused undo changes nothing');
  await click(await centerOfText('[data-agent-action="design_set_auto_layout"] button', 'design_set_auto_layout'));
  pass('undo from the action history refuses when the design changed after the agent action');

  // Ask mode refuses a write.
  await setMode('Ask');
  await ask('E2E_ASKWRITE add a rectangle');
  await lastMessageDone();
  const blocked = (await actions()).at(-1);
  assert.deepEqual(blocked, { tool: 'design_create_rectangle', status: 'blocked' });
  design = await designFile('Agent Board');
  assert.ok(!nodeNamed(design, 'Should not exist'));
  await screenshot('02-design-ask-mode-blocked');
  pass('Ask mode refuses a write tool and the design stays unchanged');

  // A destructive tool waits for approval; Deny keeps the layer.
  await setMode('Agent');
  await ask('E2E_DELETE remove the card');
  await waitFor(`!!document.querySelector('[data-agent-action="design_delete_layer"][data-status="awaiting"] [role="alertdialog"]')`, 'delete approval request', 20000);
  const preview = await evaluate(`document.querySelector('[data-agent-action="design_delete_layer"] [role="alertdialog"]').textContent`);
  assert.match(preview, /Delete frame "Agent Card"/);
  await screenshot('03-design-destructive-approval');
  await click(await centerOfText('[data-agent-action="design_delete_layer"] button', 'Deny'));
  await lastMessageDone();
  assert.deepEqual((await actions()).at(-1), { tool: 'design_delete_layer', status: 'denied' });
  design = await designFile('Agent Board');
  assert.ok(design.nodes[cardId], 'the denied delete keeps the frame');
  pass('a destructive tool shows its exact target and is denied without changing the design');

  // ---------- Flutter Builder ----------
  await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
  await click(await center('[aria-label="App name"]'));
  await replaceFocused('Agent App');
  await click(await centerOfText('button', 'Create app'));
  await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree');
  await waitFor(`!!document.querySelector('aside[aria-label="AI agent"][data-agent-dock="flutter-builder"]')`, 'builder dock session');
  const builderHeader = await evaluate(`document.querySelector('aside[aria-label="AI agent"] header p').textContent`);
  assert.match(builderHeader, /8 tools/);
  await ask('E2E_BUILDER add a call to action button');
  await lastMessageDone();
  const app = await until(builderFile, (document) => Object.values(document.widgets).some((widget) => widget.type === 'Button' && widget.props.label === 'Continue'), 'agent button with label Continue');
  const [buttonId] = Object.entries(app.widgets).find(([, widget]) => widget.type === 'Button');
  const column = Object.values(app.widgets).find((widget) => widget.type === 'Column');
  assert.ok(column.children.includes(buttonId), 'the button is inside the Column');
  assert.deepEqual((await actions()).map((action) => `${action.tool}:${action.status}`), ['builder_read_page:done', 'builder_add_widget:done', 'builder_set_property:done', 'builder_analyze:done']);
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Button'))`, 'Button in the widget tree');
  await screenshot('04-builder-agent-added-button');
  pass('in Flutter Builder the agent reads the page, adds a Button to the Column, sets its label and analyzes');

  // ---------- API Workbench ----------
  await driver.open('/api-workbench', `!!document.querySelector('aside[aria-label="AI agent"][data-agent-dock="api"]')`, 'API Workbench dock');
  await waitFor(`/4 tools/.test(document.querySelector('aside[aria-label="AI agent"] header p')?.textContent ?? '')`, 'API Workbench agent tools', 30000);
  await ask('E2E_API fetch two orders from the local fixture');
  await lastMessageDone();
  assert.deepEqual((await actions()).map((action) => `${action.tool}:${action.status}`), ['api_send_request:done']);
  const apiOutput = await evaluate(`document.querySelector('[data-agent-action="api_send_request"] [data-agent-output]')?.textContent ?? ''`);
  if (!apiOutput) await click(await centerOfText('[data-agent-action="api_send_request"] button', 'api_send_request'));
  const output = await evaluate(`document.querySelector('[data-agent-action="api_send_request"] [data-agent-output]').textContent`);
  assert.match(output, /"status": 200/);
  assert.match(output, /ord-1001/);
  await waitFor(`[...document.querySelectorAll('input')].some((input) => input.value.includes('/fixture/orders'))`, 'request URL in the editor');
  await screenshot('05-api-agent-sent-request');
  await ask('E2E_APIBLOCKED send to another host');
  await lastMessageDone();
  const refused = (await actions()).at(-1);
  assert.deepEqual(refused, { tool: 'api_send_request', status: 'error' });
  pass('in API Workbench the agent opens and sends a request to a local fixture; a host the user never used is refused');

  // ---------- Docker ----------
  await driver.open('/docker', `!!document.querySelector('aside[aria-label="AI agent"][data-agent-dock="docker"]')`, 'Docker dock');
  await setApproval(false);
  await ask('E2E_DOCKER clean up the old container');
  await waitFor(`!!document.querySelector('[data-agent-action="docker_remove_container"][data-status="awaiting"]')`, 'docker removal approval', 30000);
  const dockerPreview = await evaluate(`document.querySelector('[data-agent-action="docker_remove_container"] [role="alertdialog"]').textContent`);
  assert.match(dockerPreview, /Remove container vibeforge-test-agent-missing in Docker context/);
  await screenshot('06-docker-destructive-approval');
  await click(await centerOfText('[data-agent-action="docker_remove_container"] button', 'Deny'));
  await lastMessageDone();
  const dockerActions = await actions();
  assert.ok(['done', 'error'].includes(dockerActions[0].status), `contexts read ran (${dockerActions[0].status})`);
  assert.deepEqual(dockerActions[1], { tool: 'docker_remove_container', status: 'denied' });
  pass('a destructive Docker tool always asks, even with automatic approval, and Deny leaves the engine untouched');

  // ---------- Stop ----------
  await ask('E2E_STOP a slow reply');
  await waitFor(`[...document.querySelectorAll('aside[aria-label="AI agent"] button')].some((button) => button.textContent.includes('Stop'))`, 'stop button');
  await delay(400);
  await click(await centerOfText('aside[aria-label="AI agent"] button', 'Stop'));
  await waitFor(`[...document.querySelectorAll('[data-agent-message]')].at(-1)?.dataset.agentMessage === 'stopped'`, 'stopped turn');
  pass('Stop cancels a running agent turn');

  // ---------- Sessions are per workbench and survive navigation; collapse keeps the canvas whole ----------
  await driver.open('/design', `!!document.querySelector('aside[aria-label="AI agent"][data-agent-dock="design"]')`, 'Design dock again');
  await waitFor(`!!document.querySelector('#agent-input')`, 'agent composer', 30000);
  const designMessages = await evaluate(`document.querySelectorAll('aside[aria-label="AI agent"] [data-agent-message]').length`);
  assert.equal(designMessages, 3, 'the Design Studio session kept its three agent replies');
  await screenshot('07-design-session-kept');
  await click(await center('button[aria-label="Collapse AI agent"]'));
  await waitFor(`!document.querySelector('aside[aria-label="AI agent"]') && !!document.querySelector('[data-agent-launcher]')`, 'collapsed dock');
  await press('j', PRIMARY | SHIFT);
  await waitFor(`!!document.querySelector('aside[aria-label="AI agent"]')`, 'shortcut reopens the dock');
  pass('each workbench keeps its own session; the dock collapses and reopens with the keyboard shortcut');
}, async () => {
  await removeProvider();
  fixture.close();
  await fs.rm(project, { recursive: true, force: true }).catch(() => {});
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(path.join(evidence, 'provider-trace.json'), JSON.stringify(trace, null, 2));
  }
});
