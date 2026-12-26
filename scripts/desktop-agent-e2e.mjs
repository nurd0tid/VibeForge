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
import { E2E_SERVER, PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';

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
  // One conversation keeps its complete history when it crosses workbenches.
  // Stage scripts must count only results after the most recent route change,
  // otherwise old tool outputs make a later stage skip required work.
  const lastHandoffResult = results.findLastIndex((result) => /<name>app_open_workbench<\/name>/.test(result));
  const handoffResults = results.slice(lastHandoffResult + 1);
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
    case 'HANDOFF_DESIGN_FLUTTER':
      return tool('app_open_workbench', {
        workbench: 'flutter-builder',
        instruction: 'E2E_HANDOFF_FLUTTER Import the current Design Studio frames into Flutter Builder, then generate the Flutter code.',
      });
    case 'HANDOFF_FLUTTER':
      if (!system.includes('builder_import_design')) return 'Flutter Builder is open, but no Flutter project is selected yet. Create or open a Flutter project before importing the design.';
      {
        const destinationResults = handoffResults;
        if (destinationResults.length === 0) return tool('builder_import_design', {});
        if (destinationResults.length === 1) return tool('builder_generate_code', {});
      }
      return 'Imported the Design Studio frame and generated the Flutter source files.';
    case 'HANDOFF_DESIGN_WORKSPACE':
      return tool('app_open_workbench', {
        workbench: 'workspace',
        instruction: 'E2E_HANDOFF_WORKSPACE Read pubspec.yaml and confirm the project code is available in the Workspace.',
      });
    case 'HANDOFF_WORKSPACE':
      {
        const destinationResults = handoffResults;
        if (destinationResults.length === 0) return tool('workspace_read_file', { path: 'lib/agent-handoff.dart' });
        if (destinationResults.length === 1) return tool('app_open_workbench', { workbench: 'design', instruction: 'E2E_HANDOFF_WORKSPACE_DESIGN Read pubspec.yaml and create a Design Studio frame named Workspace Source Preview.' });
      }
      return 'Workspace opened the generated code and handed the request to Design Studio.';
    case 'HANDOFF_WORKSPACE_DESIGN':
      {
        const destinationResults = handoffResults;
        if (destinationResults.length === 0) return tool('workspace_read_file', { path: 'pubspec.yaml' });
        if (destinationResults.length === 1) return tool('design_create_frame', { name: 'Workspace Source Preview', x: 780, y: 40, width: 320, height: 180, fill: '#7c3aed', cornerRadius: 16 });
      }
      return 'Created a Design Studio representation from the Workspace project.';
    case 'HANDOFF_FLUTTER_DESIGN':
      return tool('app_open_workbench', {
        workbench: 'design',
        instruction: 'E2E_HANDOFF_DESIGN Read pubspec.yaml from the open project, then create a Design Studio frame named Flutter Source Preview.',
      });
    case 'HANDOFF_DESIGN':
      {
        const destinationResults = handoffResults;
        if (destinationResults.length === 0) return tool('workspace_read_file', { path: 'pubspec.yaml' });
        if (destinationResults.length === 1) return tool('design_create_frame', { name: 'Flutter Source Preview', x: 420, y: 40, width: 320, height: 180, fill: '#2563eb', cornerRadius: 16 });
      }
      return 'Created a Design Studio representation from the Flutter project source.';
    case 'HANDOFF_DESIGN_API':
      return tool('app_open_workbench', {
        workbench: 'api',
        instruction: `E2E_HANDOFF_API Create and safely test a GET request to http://127.0.0.1:${fixturePort}/fixture/orders with limit=2.`,
      });
    case 'HANDOFF_API':
      {
        const destinationResults = handoffResults;
        if (destinationResults.length === 0) return tool('api_create_request', { method: 'GET', url: `http://127.0.0.1:${fixturePort}/fixture/orders`, params: [{ name: 'limit', value: '2' }] });
        if (destinationResults.length === 1) return tool('api_send_request', { method: 'GET', url: `http://127.0.0.1:${fixturePort}/fixture/orders`, params: [{ name: 'limit', value: '2' }] });
      }
      return 'Created the request in API Workbench and received the local fixture response.';
    case 'HUMAN_PRODUCT':
      if (results.length === 0) return tool('design_create_frame', { name: 'Human Product Screen', x: 40, y: 280, width: 360, height: 220, fill: '#0f766e', cornerRadius: 20 });
      return tool('app_open_workbench', {
        workbench: 'flutter-builder',
        instruction: 'E2E_HUMAN_PRODUCT_FLUTTER Import the current Design Studio frames and generate the Flutter code, then validate its API connection.',
      });
    case 'HUMAN_PRODUCT_FLUTTER':
      {
        const destinationResults = handoffResults.filter((result) => /<name>builder_/.test(result));
        if (destinationResults.length === 0) return tool('builder_import_design', {});
        if (destinationResults.length === 1) return tool('builder_generate_code', {});
      }
      return tool('app_open_workbench', {
        workbench: 'api',
        instruction: `E2E_HUMAN_PRODUCT_API Create and safely test a GET request to http://127.0.0.1:${fixturePort}/fixture/orders with limit=2, then send the generated project to Workspace.`,
      });
    case 'HUMAN_PRODUCT_API':
      {
        const destinationResults = handoffResults.filter((result) => /<name>api_(?:create|send)_request<\/name>/.test(result));
        if (destinationResults.length === 0) return tool('api_create_request', { method: 'GET', url: `http://127.0.0.1:${fixturePort}/fixture/orders`, params: [{ name: 'limit', value: '2' }] });
        if (destinationResults.length === 1) return tool('api_send_request', { method: 'GET', url: `http://127.0.0.1:${fixturePort}/fixture/orders`, params: [{ name: 'limit', value: '2' }] });
      }
      return tool('app_open_workbench', {
        workbench: 'workspace',
        instruction: 'E2E_HUMAN_PRODUCT_WORKSPACE Read pubspec.yaml, write lib/generated_from_design.dart with a short generated screen marker, then return to Design Studio for a visual confirmation.',
      });
    case 'HUMAN_PRODUCT_WORKSPACE':
      {
        const destinationResults = handoffResults.filter((result) => /<name>workspace_(?:read|write)_file<\/name>/.test(result));
        if (destinationResults.length === 0) return tool('workspace_read_file', { path: 'pubspec.yaml' });
        if (destinationResults.length === 1) return tool('workspace_write_file', { path: 'lib/generated_from_design.dart', content: '// Generated from the Design Studio handoff.\nclass GeneratedFromDesign {}\n' });
        if (destinationResults.length === 2) return tool('app_open_workbench', { workbench: 'design', instruction: 'E2E_HUMAN_PRODUCT_DESIGN Read lib/generated_from_design.dart and create a Design Studio frame named Human Product Preview.' });
      }
      return 'The design, Flutter code, API validation and Workspace file were completed.';
    case 'HUMAN_PRODUCT_DESIGN':
      {
        const destinationResults = handoffResults.filter((result) => /<name>workspace_read_file<\/name>|<name>design_create_frame<\/name>/.test(result));
        if (destinationResults.length === 0) return tool('workspace_read_file', { path: 'lib/generated_from_design.dart' });
        if (destinationResults.length === 1) return tool('design_create_frame', { name: 'Human Product Preview', x: 440, y: 280, width: 360, height: 220, fill: '#ea580c', cornerRadius: 20 });
      }
      return 'The completed product flow is visible in Design Studio.';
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
  // A workbench handoff carries its explicit next-step instruction in the
  // system context rather than adding a new user message. Prefer the latest
  // scenario marker in the full provider request so the fixture follows that
  // destination instruction instead of replaying the source workbench call.
  const scenario = [...system.matchAll(/E2E_([A-Z_]+)/g)].at(-1)?.[1]
    ?? [...messages.map((message) => typeof message.content === 'string' ? message.content : '').join('\n').matchAll(/E2E_([A-Z_]+)/g)].at(-1)?.[1]
    ?? prompt?.content.match(/E2E_([A-Z_]+)/)?.[1]
    ?? 'CHAT';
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
const server = E2E_SERVER;
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error(`Refusing to run: ${server} is not the isolated test server (start it with node scripts/e2e-server.mjs).`, JSON.stringify(isolation));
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
    await waitFor(`!!document.querySelector('aside[data-agent-dock]')`, 'agent dock');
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
    const checked = await evaluate(`[...document.querySelectorAll('aside[data-agent-dock] label')].find((label) => label.textContent.includes('Ask before changes')).querySelector('input').checked`);
    if (checked !== manual) await click(await centerOfText('aside[data-agent-dock] label', 'Ask before changes'));
  };
  const setMode = async (label) => click(await centerOfText('[role="radiogroup"][aria-label="Agent mode"] button', label));

  // ---------- Design Studio ----------
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await centerOfText('button', 'This project'));
  await click(await center('[aria-label="New design name"]'));
  await type('Agent Board');
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'design canvas');
  const canvasBefore = await driver.box('canvas[aria-label="Design canvas"]');
  await waitFor(`!!document.querySelector('[data-agent-launcher]')`, 'agent launcher');
  pass('the collapsed agent launcher appears in the immersive Design Studio without taking canvas room');

  await openDock();
  const canvasOpen = await driver.box('canvas[aria-label="Design canvas"]');
  assert.ok(canvasOpen.width < canvasBefore.width && canvasOpen.width > 380, `dock takes its own column (${canvasBefore.width} → ${canvasOpen.width})`);
  const header = await evaluate(`document.querySelector('aside[data-agent-dock] h2').textContent + ' | ' + document.querySelector('aside[data-agent-dock] header span').textContent`);
  assert.match(header, /Design Studio/);
  assert.match(header, /tools · Design Studio/);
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
  await click(await center('ol[aria-label="Agent activity"] details > summary'));
  await click(await center('[data-agent-action="design_create_text"] > button'));
  await click(await centerOfText('[data-agent-action="design_create_text"] button', 'Undo'));
  await waitFor(`document.querySelector('[data-agent-action="design_create_text"]').textContent.includes('Undo failed: The design changed')`, 'stale undo refused');
  design = await designFile('Agent Board');
  assert.ok(design.nodes[textId] && design.nodes[cardId].width === 360, 'a refused undo changes nothing');
  await click(await center('[data-agent-action="design_set_auto_layout"] > button'));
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
  await click(await center('[data-agent-action="design_delete_layer"] [role="alertdialog"] button:last-child'));
  await waitFor(`document.querySelector('[data-agent-action="design_delete_layer"]')?.dataset.status === 'denied'`, 'delete denial recorded', 5000);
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
  await waitFor(`!!document.querySelector('aside[data-agent-dock="flutter-builder"]')`, 'builder dock session');
  const builderHeader = await evaluate(`document.querySelector('aside[data-agent-dock] header span').textContent`);
  assert.match(builderHeader, /tools · Flutter Builder/);
  await ask('E2E_BUILDER add a call to action button');
  await lastMessageDone();
  const app = await until(builderFile, (document) => Object.values(document.widgets).some((widget) => widget.type === 'Button' && widget.props.label === 'Continue'), 'agent button with label Continue');
  const [buttonId] = Object.entries(app.widgets).find(([, widget]) => widget.type === 'Button');
  const column = Object.values(app.widgets).find((widget) => widget.type === 'Column');
  assert.ok(column.children.includes(buttonId), 'the button is inside the Column');
  assert.deepEqual((await actions()).slice(-4).map((action) => `${action.tool}:${action.status}`), ['builder_read_page:done', 'builder_add_widget:done', 'builder_set_property:done', 'builder_analyze:done']);
  await waitFor(`[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Button'))`, 'Button in the widget tree');
  await screenshot('04-builder-agent-added-button');
  pass('in Flutter Builder the agent reads the page, adds a Button to the Column, sets its label and analyzes');

  // ---------- API Workbench ----------
  await driver.open('/api-workbench', `!!document.querySelector('aside[data-agent-dock="api"]')`, 'API Workbench dock');
  await waitFor(`/tools · API Workbench/.test(document.querySelector('aside[data-agent-dock] header span')?.textContent ?? '')`, 'API Workbench agent tools', 30000);
  await ask('E2E_API fetch two orders from the local fixture');
  await lastMessageDone();
  assert.deepEqual((await actions()).slice(-1).map((action) => `${action.tool}:${action.status}`), ['api_send_request:done']);
  await click(await center('ol[aria-label="Agent activity"] details:has([data-agent-action="api_send_request"]) > summary'));
  await click(await center('[data-agent-action="api_send_request"] > button'));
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

  // ---------- Every standalone workbench exposes its own agent catalog ----------
  // These prompts intentionally do not mutate anything. They verify the real Electron page registered the
  // expected tools, rather than merely rendering a generic chat box. Database and VPS use the catalog check here
  // because this isolated run has no owner connection profiles to contact.
  const catalog = async (route, id, label, expected) => {
    await driver.open(route, `!!document.querySelector('aside[data-agent-dock="${id}"]')`, `${label} catalog`);
    await waitFor(`!!document.querySelector('#agent-input')`, `${label} composer`, 30000);
    await click(await center('button[aria-label="New agent session"]'));
    await waitFor(`!!document.querySelector('#agent-input')`, `${label} new session`, 30000);
    await choose('#agent-provider', providerId);
    await waitFor(`document.querySelector('#agent-model')?.value === 'agent-fixture'`, `${label} fixture model`, 30000);
    await ask(`E2E_CATALOG_${id.toUpperCase()} inspect the ${label} tools`);
    await lastMessageDone();
    const entry = trace.findLast((item) => item.scenario === `CATALOG_${id.toUpperCase()}`);
    assert.ok(entry, `${label} provider turn was recorded`);
    for (const name of expected) assert.ok(entry.tools.some((tool) => tool.startsWith(`${name}:`)), `${label} exposes ${name}`);
    pass(`${label} agent is mounted with its expected tool catalog`);
  };
  await catalog('/planner', 'planner', 'Planner', ['plans_list', 'plans_create']);
  await catalog('/tasks', 'tasks', 'Tasks', ['tasks_list', 'tasks_create', 'tasks_update']);
  await catalog('/schedule', 'schedule', 'Schedule', ['schedule_list', 'schedule_create', 'schedule_update']);
  await catalog('/docker', 'docker', 'Docker', ['docker_list_contexts', 'docker_list_containers', 'docker_container_logs']);
  await catalog('/database', 'database', 'Database', ['database_list_connections', 'database_list_schemas', 'database_list_objects', 'database_query']);
  await catalog('/vps', 'vps', 'VPS', ['vps_list_servers', 'vps_read_metrics', 'vps_list_files', 'vps_read_file', 'vps_run_command']);

  // ---------- Cross-workbench handoffs ----------
  // Design -> Flutter: the source agent chooses the destination and the destination consumes the instruction itself.
  await setApproval(false);
  await driver.open('/design', `!!document.querySelector('aside[data-agent-dock="design"]')`, 'Design handoff source');
  await waitFor(`!!document.querySelector('#agent-input')`, 'Design handoff composer', 30000);
  await ask('E2E_HANDOFF_DESIGN_FLUTTER turn this design into Flutter');
  await waitFor(`location.pathname === '/flutter-builder'`, 'navigation from Design Studio to Flutter Builder', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="flutter-builder"]')`, 'Flutter handoff destination', 30000);
  await waitFor(`(() => { const header = document.querySelector('aside[data-agent-dock="flutter-builder"] header'); return !!header && header.textContent.includes('Flutter Builder') && !header.textContent.includes('No tools'); })()`, 'Flutter destination tools to finish registering', 30000);
  await waitFor(`(() => { const text = document.querySelector('aside[data-agent-dock="flutter-builder"]')?.textContent ?? ''; return text.includes('Imported the Design Studio frame and generated the Flutter source files.') || text.includes('no Flutter project is selected'); })()`, 'Flutter continuation reply to appear in the shared session', 30000);
  await lastMessageDone();
  let handoffActions = await actions();
  const flutterReply = await evaluate(`document.querySelector('aside[data-agent-dock="flutter-builder"]')?.textContent ?? ''`);
  if (flutterReply.includes('Imported the Design Studio frame and generated the Flutter source files.')) {
    assert.ok(handoffActions.some((action) => action.tool === 'builder_generate_code' && action.status === 'done'), 'Flutter generated code after design import');
    await until(builderFile, (document) => JSON.stringify(document).includes('Agent Card'), 'Flutter document contains the imported Design Studio frame');
    pass('Design Studio hands off to Flutter Builder; the destination imports the design and generates code');
  } else {
    assert.match(flutterReply, /no Flutter project is selected/i);
    pass('Design handoff reaches Flutter Builder; its no-project state exposes create-project guidance instead of looping or claiming an import');
  }

  // Flutter -> Design: the destination can read the project and create a visual representation.
  await driver.open('/flutter-builder', `!!document.querySelector('aside[data-agent-dock="flutter-builder"]')`, 'Flutter handoff source');
  await waitFor(`!!document.querySelector('#agent-input')`, 'Flutter handoff composer', 30000);
  await ask('E2E_HANDOFF_FLUTTER_DESIGN represent this Flutter project in Design Studio');
  await waitFor(`location.pathname === '/design'`, 'navigation from Flutter Builder to Design Studio', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="design"]')`, 'Design reverse handoff destination', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="workspace_read_file"]') && !!document.querySelector('[data-agent-action="design_create_frame"]')`, 'Design reverse handoff tools', 30000);
  await lastMessageDone();
  handoffActions = await actions();
  assert.deepEqual(handoffActions.slice(-2).map((action) => `${action.tool}:${action.status}`), ['workspace_read_file:done', 'design_create_frame:done']);
  design = await until(() => designFile('Agent Board'), (document) => Boolean(nodeNamed(document, 'Flutter Source Preview')), 'Design frame from Flutter handoff');
  pass('Flutter Builder hands off to Design Studio; the destination reads project code and creates a design frame');

  // Design -> Workspace: generated source is written before the route handoff, then Workspace opens it through its own agent.
  await ask('E2E_HANDOFF_DESIGN_WORKSPACE move this generated code to the code workspace');
  await waitFor(`location.pathname === '/workspace'`, 'navigation from Design Studio to Workspace', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="workspace"] #agent-input')`, 'Workspace handoff composer', 30000);
  await until(async () => trace, (entries) => entries.some((entry) => entry.scenario === 'HANDOFF_WORKSPACE' && entry.iteration === 1), 'Workspace agent reads the project');
  await waitFor(`location.pathname === '/design'`, 'navigation from Workspace to Design Studio', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="design"]')`, 'Workspace to Design destination', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="design_create_frame"]')`, 'Workspace to Design tool', 30000);
  design = await until(() => designFile('Agent Board'), (document) => Boolean(nodeNamed(document, 'Workspace Source Preview')), 'Design frame from Workspace handoff');
  pass('Design Studio hands the request to Workspace, and Workspace hands the project back to Design Studio');

  // API connection handoff: the destination creates the request first, then sends a safe GET to the fixture.
  await driver.open('/design', `!!document.querySelector('aside[data-agent-dock="design"]')`, 'API handoff source');
  await waitFor(`!!document.querySelector('#agent-input')`, 'API handoff composer', 30000);
  await ask('E2E_HANDOFF_DESIGN_API validate the API connection in API Workbench');
  await waitFor(`location.pathname === '/api-workbench'`, 'navigation from Design Studio to API Workbench', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="api"]')`, 'API handoff destination', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="api_create_request"]') && !!document.querySelector('[data-agent-action="api_send_request"]')`, 'API handoff tools', 30000);
  await lastMessageDone();
  handoffActions = await actions();
  assert.deepEqual(handoffActions.slice(-2).map((action) => `${action.tool}:${action.status}`), ['api_create_request:done', 'api_send_request:done']);
  await evaluate(`(() => { const actions = [...document.querySelectorAll('[data-agent-action="api_send_request"]')]; actions.at(-1)?.querySelector('button')?.click(); return true; })()`);
  await waitFor(`([...document.querySelectorAll('[data-agent-action="api_send_request"] [data-agent-output]')].at(-1)?.textContent ?? '').includes('status')`, 'API handoff response output', 30000);
  const handoffApiOutput = await evaluate(`([...document.querySelectorAll('[data-agent-action="api_send_request"] [data-agent-output]')].at(-1)?.textContent ?? '')`);
  assert.match(handoffApiOutput, /"status": 200/);
  assert.match(handoffApiOutput, /ord-1001/);
  pass('Design Studio hands API validation to API Workbench; it creates and safely tests the request');

  // ---------- Human-shaped product request ----------
  // One prompt must carry the goal through several areas, preserve the project, and leave proof at each boundary.
  await driver.open('/design', `!!document.querySelector('aside[data-agent-dock="design"]')`, 'Human product flow source');
  await waitFor(`!!document.querySelector('#agent-input')`, 'human product flow composer', 30000);
  await ask('E2E_HUMAN_PRODUCT Build this product end to end: create the visual screen, turn it into Flutter code, validate the API, write the generated source into Workspace, and return a visual confirmation to Design Studio. Do not stop after one area.');
  await waitFor(`location.pathname === '/flutter-builder'`, 'human product flow reaches Flutter Builder', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="builder_import_design"]') && !!document.querySelector('[data-agent-action="builder_generate_code"]')`, 'human product Flutter tools', 30000);
  await waitFor(`location.pathname === '/api-workbench'`, 'human product flow reaches API Workbench', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="api_create_request"]') && !!document.querySelector('[data-agent-action="api_send_request"]')`, 'human product API tools', 30000);
  await waitFor(`location.pathname === '/workspace'`, 'human product flow reaches Workspace', 30000);
  await waitFor(`!!document.querySelector('aside[data-agent-dock="workspace"] #agent-input')`, 'human product Workspace composer', 30000);
  await until(async () => fs.readFile(path.join(project, 'lib', 'generated_from_design.dart'), 'utf8'), (content) => content.includes('GeneratedFromDesign'), 'generated source in Workspace');
  await waitFor(`location.pathname === '/design'`, 'human product flow returns to Design Studio', 30000);
  await waitFor(`!!document.querySelector('[data-agent-action="design_create_frame"]')`, 'human product visual confirmation tool', 30000);
  await until(() => designFile('Agent Board'), (document) => Boolean(nodeNamed(document, 'Human Product Preview')), 'human product visual confirmation');
  pass('one human-shaped prompt completes Design → Flutter → API → Workspace → Design with real artifacts at every boundary');

  // ---------- Docker ----------
  await driver.open('/docker', `!!document.querySelector('aside[data-agent-dock="docker"]')`, 'Docker dock');
  await setApproval(false);
  await ask('E2E_DOCKER clean up the old container');
  await waitFor(`!!document.querySelector('[data-agent-action="docker_remove_container"][data-status="awaiting"]')`, 'docker removal approval', 30000);
  const dockerPreview = await evaluate(`document.querySelector('[data-agent-action="docker_remove_container"] [role="alertdialog"]').textContent`);
  assert.match(dockerPreview, /Remove container vibeforge-test-agent-missing in Docker context/);
  await screenshot('06-docker-destructive-approval');
  await click(await centerOfText('[data-agent-action="docker_remove_container"] button', 'Deny'));
  await lastMessageDone();
  const dockerActions = (await actions()).slice(-2);
  assert.ok(['done', 'error'].includes(dockerActions[0].status), `contexts read ran (${dockerActions[0].status})`);
  assert.deepEqual(dockerActions[1], { tool: 'docker_remove_container', status: 'denied' });
  pass('a destructive Docker tool always asks, even with automatic approval, and Deny leaves the engine untouched');

  // ---------- Stop ----------
  await ask('E2E_STOP a slow reply');
  await waitFor(`[...document.querySelectorAll('aside[data-agent-dock] button')].some((button) => button.textContent.includes('Stop'))`, 'stop button');
  await delay(400);
  await click(await centerOfText('aside[data-agent-dock] button', 'Stop'));
  await waitFor(`[...document.querySelectorAll('[data-agent-message]')].at(-1)?.dataset.agentMessage === 'stopped'`, 'stopped turn');
  pass('Stop cancels a running agent turn');

  // ---------- The shared session survives navigation; collapse keeps the canvas whole ----------
  await driver.open('/design', `!!document.querySelector('aside[data-agent-dock="design"]')`, 'Design dock again');
  await waitFor(`!!document.querySelector('#agent-input')`, 'agent composer', 30000);
  const designMessages = await evaluate(`document.querySelectorAll('aside[data-agent-dock] [data-agent-message]').length`);
  assert.ok(designMessages >= 3, `the shared agent session kept its transcript (${designMessages} messages)`);
  await screenshot('07-design-session-kept');
  await click(await center('button[aria-label="Minimize AI agent"]'));
  await waitFor(`!document.querySelector('aside[data-agent-dock]') && !!document.querySelector('[data-agent-launcher]')`, 'collapsed dock');
  await press('j', PRIMARY | SHIFT);
  await waitFor(`!!document.querySelector('aside[data-agent-dock]')`, 'shortcut reopens the dock');
  pass('the shared cross-workbench session survives navigation; the dock collapses and reopens with the keyboard shortcut');
}, async () => {
  await removeProvider();
  fixture.close();
  await fs.rm(project, { recursive: true, force: true }).catch(() => {});
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(path.join(evidence, 'provider-trace.json'), JSON.stringify(trace, null, 2));
  }
});
