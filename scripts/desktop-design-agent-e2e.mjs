// Design Studio agent tools for text boxes, styles, guides, grids, extra fills, image crop and handoff, end to end in a
// real Electron window. A scripted OpenAI-compatible fixture (this file) emits the tool calls; no real model is called.
// Usage: start the isolated dev server, build the engine (`pnpm visual:build`), then
//   node scripts/desktop-design-agent-e2e.mjs [screenshot-directory]
// Assertions read the saved document and what the tools answered to the model.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (shots) await fs.mkdir(shots, { recursive: true });
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-agent-e2e-'));
const folder = path.join(project, '.vibeforge', 'design');

// Each scenario answers with one round of tool calls, then a closing message. `plan` is filled in by the journeys.
const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const plan = {};
const answers = {};
const bodies = [];
const fixture = http.createServer(async (request, response) => {
  if (request.url !== '/v1/chat/completions' || request.method !== 'POST') { response.writeHead(404).end(); return; }
  let body = '';
  for await (const chunk of request) body += chunk;
  bodies.push(body);
  const users = JSON.parse(body).messages.filter((message) => message.role === 'user');
  const prompt = users.findLast((message) => !message.content.startsWith('<tool_result>'));
  const results = users.slice(users.indexOf(prompt) + 1).map((message) => message.content);
  const scenario = prompt?.content.match(/E2E_([A-Z]+)/)?.[1];
  if (results.length) answers[scenario] = results.join('\n');
  const text = results.length ? 'Done.' : (plan[scenario] ?? []).map(([name, args]) => tool(name, args)).join('') || 'Nothing to do.';
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
  response.end('data: [DONE]\n\n');
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));

// The provider is registered on the isolated server only, which keeps its provider file in a throwaway folder.
const server = 'http://127.0.0.1:3456';
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((r) => r.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error('Refusing to run: the server on port 3456 is not the isolated test server.', JSON.stringify(isolation));
  fixture.close();
  process.exit(1);
}
const registered = await fetch(`${server}/api/providers`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'vibeforge-test-design-agent', type: 'openai-compatible', base_url: `http://127.0.0.1:${fixture.address().port}/v1`, default_model: 'agent-fixture', apiKeyMode: 'none', is_active: true, supports_tools: true }),
});
assert.equal(registered.status, 201);
const providerId = String((await registered.json()).Id);
// The same fixture under an address VibeForge does not count as this computer, so it behaves like a cloud provider.
const cloud = await fetch(`${server}/api/providers`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'vibeforge-test-design-cloud', type: 'openai-compatible', base_url: `http://0.0.0.0:${fixture.address().port}/v1`, default_model: 'agent-cloud', apiKeyMode: 'none', is_active: true, supports_tools: true }),
});
assert.equal(cloud.status, 201);
const cloudId = String((await cloud.json()).Id);

async function saved() {
  const [file] = (await fs.readdir(folder).catch(() => [])).filter((name) => name.endsWith('.vfdesign.json'));
  return file ? JSON.parse(await fs.readFile(path.join(folder, file), 'utf8')) : undefined;
}
const named = (document, name) => Object.keys(document.nodes).find((id) => document.nodes[id].name === name);

await journeys('Design agent tools', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, centerOfText, click, press, type, screenshot, send } = driver;
  await driver.open('/design', `!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio');
  await click(await center('[aria-label="New design name"]'));
  await type('Agent tools');
  await click(await center('[aria-label="Create design"]'));
  await waitFor(`!!document.querySelector('[data-agent-launcher]')`, 'agent launcher');
  await click(await center('[data-agent-launcher]'));
  await waitFor(`!!document.querySelector('#agent-provider')`, 'provider select');
  await evaluate(`(() => { const s = document.querySelector('#agent-provider'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(providerId)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`document.querySelector('#agent-model')?.value === 'agent-fixture'`, 'fixture model');
  const manual = await evaluate(`[...document.querySelectorAll('aside[aria-label="AI agent"] label')].find((l) => l.textContent.includes('Ask before changes')).querySelector('input').checked`);
  if (manual) await click(await centerOfText('aside[aria-label="AI agent"] label', 'Ask before changes'));
  /** Run one scripted round of tool calls; returns the saved document and each action's status. */
  const run = async (scenario, calls) => {
    plan[scenario] = calls;
    const before = await evaluate(`document.querySelectorAll('[data-agent-action]').length`);
    await click(await center('#agent-input'));
    await type(`E2E_${scenario} go`);
    await press('Enter');
    for (const started = Date.now(); !answers[scenario]; await delay(100)) if (Date.now() - started > 30000) throw new Error(`No tool results for ${scenario}`);
    await waitFor(`(() => { const all = document.querySelectorAll('[data-agent-message]'); const last = all[all.length - 1]; return last && last.dataset.agentMessage !== 'running'; })()`, 'agent turn to finish', 30000);
    const statuses = await evaluate(`[...document.querySelectorAll('[data-agent-action]')].slice(${before}).map((e) => e.dataset.status)`);
    return { doc: await saved(), statuses, answer: answers[scenario] };
  };

  const sentence = 'The quick brown fox jumps over the lazy dog';
  let { doc, statuses, answer } = await run('CREATE', [
    ['design_create_frame', { name: 'Grid', x: 40, y: 40, width: 400, height: 300, autoLayout: { direction: 'horizontal', columns: 2, gap: 10, counterGap: 14, padding: 10 } }],
    ['design_create_rectangle', { name: 'Tile', x: 40, y: 400, width: 100, height: 60, fill: '#112233' }],
    ['design_create_text', { name: 'Line', text: sentence, x: 40, y: 500 }],
    ['design_create_text', { name: 'Paragraph', text: sentence, x: 40, y: 540, width: 120 }],
    ['design_set_style', { name: 'Accent', paint: { fill: '#22aa66' } }],
    ['design_set_style', { name: 'Heading', text: { fontSize: 24, fontWeight: 700 } }],
    ['design_set_guides', { guides: [{ axis: 'x', position: 40 }, { axis: 'y', position: 120 }] }],
  ]);
  assert.deepEqual(statuses, Array(7).fill('done'), answer);
  const at = (name) => doc.nodes[named(doc, name)];
  assert.deepEqual({ columns: at('Grid').layout.columns, counterGap: at('Grid').layout.counterGap }, { columns: 2, counterGap: 14 });
  assert.equal(at('Line').textResize, 'autoWidth');
  assert.ok(Math.abs(at('Line').height - 19.2) < 0.05 && at('Line').width > 250, `one measured line: ${JSON.stringify(at('Line'))}`);
  assert.equal(at('Paragraph').textResize, 'autoHeight');
  assert.ok(at('Paragraph').width === 120 && at('Paragraph').height > 50, `wrapped and measured: ${JSON.stringify(at('Paragraph'))}`);
  assert.deepEqual(doc.pages[0].guides, [{ axis: 'x', position: 40 }, { axis: 'y', position: 120 }]);
  const style = (name) => Object.keys(doc.styles).find((id) => doc.styles[id].name === name);
  const [accent, heading] = [style('Accent'), style('Heading')];
  pass('the agent creates a two-column grid, a one-line and a wrapped text with measured boxes, paint and text styles, and ruler guides (AI-TOOL-DESIGN-0002)');

  ({ doc, statuses, answer } = await run('UPDATE', [
    ['design_update_layer', { id: named(doc, 'Tile'), fillStyle: accent, extraFills: [{ gradient: { kind: 'radial', stops: [{ color: '#ffffff80', position: 0 }, { color: '#ffffff00', position: 1 }] } }] }],
    ['design_update_layer', { id: named(doc, 'Paragraph'), textStyle: heading }],
    ['design_update_layer', { id: named(doc, 'Line'), textResize: 'fixed', width: 200, height: 60 }],
    ['design_update_layer', { id: named(doc, 'Grid'), devStatus: 'ready', annotations: ['Two equal columns at every width'] }],
    ['design_set_auto_layout', { id: named(doc, 'Grid'), autoLayout: { direction: 'horizontal', counterAlign: 'baseline', gap: 6 } }],
  ]));
  assert.deepEqual(statuses, Array(5).fill('done'), answer);
  assert.equal(at('Tile').fillStyle, accent);
  assert.ok(at('Tile').fill.startsWith('#22aa66') && at('Tile').extraFills[0].gradient.kind === 'radial');
  assert.ok(at('Paragraph').fontSize === 24 && at('Paragraph').height >= 24 * 1.2 * 3 - 0.1, `the style's larger text is measured again: ${JSON.stringify(at('Paragraph'))}`);
  assert.ok(!at('Line').textResize && at('Line').width === 200 && at('Line').height === 60);
  assert.deepEqual([at('Grid').devStatus, at('Grid').annotations, at('Grid').layout.counterAlign, at('Grid').layout.columns], ['ready', ['Two equal columns at every width'], 'baseline', undefined]);
  await screenshot('agent-01-updated');
  pass('it links styles, stacks a gradient fill, fixes a text box, marks a frame ready with a note, and switches the grid to baseline alignment (AI-TOOL-DESIGN-0002)');

  const revision = doc.revision;
  ({ doc, statuses, answer } = await run('REFUSE', [
    ['design_update_layer', { id: named(doc, 'Tile'), imageCrop: { zoom: 2, x: 0, y: 0 } }],
    ['design_update_layer', { id: named(doc, 'Tile'), textResize: 'autoWidth' }],
    ['design_update_layer', { id: named(doc, 'Tile'), textStyle: accent }],
    ['design_set_auto_layout', { id: named(doc, 'Grid'), autoLayout: { direction: 'vertical', columns: 3 } }],
    ['design_list_styles', {}],
  ]));
  assert.equal(doc.revision, revision, 'refused calls change nothing');
  for (const reason of [/has no image to crop/, /not a text layer, so textResize/, /not a text layer, so textStyle/, /columns: Needs direction/]) assert.match(answer, reason);
  assert.match(answer, /"name": "Accent"/);
  assert.match(answer, /"position": 120/);
  pass('calls that do not apply to a layer are refused with the reason and change nothing; styles and guides can be read (AI-TOOL-DESIGN-0002)');

  ({ doc, statuses, answer } = await run('RESTYLE', [['design_set_style', { id: accent, paint: { fill: '#cc3300' } }]]));
  assert.ok(at('Tile').fill.startsWith('#cc3300'), 'linked layers follow the changed style');
  await evaluate('document.activeElement?.blur()');
  await press('z', PRIMARY, 'KeyZ');
  for (const started = Date.now(); !(await saved()).styles[accent].value.fill.startsWith('#22aa66'); await delay(100)) if (Date.now() - started > 10000) throw new Error('undo did not restore the style');
  pass('changing a style through the agent updates its linked layer, and the editor undoes it in one step (AI-TOOL-DESIGN-0002)');

  // An image placed by the user, cropped by the agent.
  const image = path.join(project, 'halves.png');
  const base64 = await evaluate(`(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; const g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 100, 100); g.fillStyle = '#0000ff'; g.fillRect(100, 0, 100, 100); return c.toDataURL('image/png').split(',')[1]; })()`);
  await fs.writeFile(image, Buffer.from(base64, 'base64'));
  const tile = named(doc, 'Tile');
  await click(await center(`[data-layer-id="${tile}"] button.flex-1`));
  await waitFor(`document.querySelector('[data-layer-id="${tile}"]')?.getAttribute('aria-selected') === 'true'`, 'selected tile');
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  await click(await center('button[aria-label^="Fill type"]'));
  await delay(300);
  await click(await centerOfText('[role="menuitem"]', 'Image…'));
  const { root } = await send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[aria-label="Choose image file"]' });
  await send('DOM.setFileInputFiles', { nodeId, files: [image] });
  for (const started = Date.now(); !(await saved()).nodes[tile].assetId; await delay(100)) if (Date.now() - started > 10000) throw new Error('the image was not placed');
  ({ doc, statuses, answer } = await run('CROP', [['design_update_layer', { id: tile, imageCrop: { zoom: 2, x: 1, y: 0.5 } }]]));
  assert.deepEqual(statuses, ['done'], answer);
  assert.deepEqual(doc.nodes[tile].imageCrop, { zoom: 2, x: 1, y: 0.5 });
  await screenshot('agent-02-crop');
  pass('it crops a placed image (AI-TOOL-DESIGN-0002)');

  // --- A provider outside this computer -----------------------------------------------------------------------
  // The chat held with the local fixture describes the design: switching to the cloud provider asks before any of it goes.
  const choose = (id, model) => evaluate(`(() => { const s = document.querySelector('#agent-provider'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${id}'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`).then(() => waitFor(`document.querySelector('#agent-model')?.value === '${model}'`, `${model} chosen`));
  const earlier = `document.querySelector('[role="alertdialog"][aria-label="Share this design with the agent"]')`;
  const say = async (text) => { await click(await center('#agent-input')); await type(text); await press('Enter'); };
  const replied = () => waitFor(`(() => { const last = [...document.querySelectorAll('[data-agent-message]')].at(-1); return last && last.dataset.agentMessage !== 'running'; })()`, 'the reply', 30000);
  const described = ['quick brown fox', 'Accent', 'Two equal columns', 'Paragraph'];
  await choose(cloudId, 'agent-cloud');
  bodies.length = 0;
  await say('Hello without history');
  await waitFor(`!!${earlier}`, 'the question about earlier messages');
  assert.match(await evaluate(`${earlier}.textContent`), /Send the earlier messages of this chat to vibeforge-test-design-cloud\?.*leave this computer/);
  await delay(500);
  assert.equal(bodies.length, 0, 'nothing is sent while the question is open');
  await screenshot('agent-03-earlier-messages');
  await click(await centerOfText('[role="alertdialog"] button', 'Don’t allow'));
  await replied();
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /Earlier messages of this chat are left out.*Hello without history/);
  for (const secret of described) assert.ok(!bodies[0].includes(secret), `“${secret}” from the earlier chat left the app`);
  await say('Second hello');
  await replied();
  assert.equal(bodies.length, 2, 'the same chat is not asked about again');
  for (const secret of described) assert.ok(!bodies[1].includes(secret), `“${secret}” left the app later`);
  assert.match(bodies[1], /Hello without history.*Second hello/, 'what the provider was told itself stays in the chat');
  // New replies of the local provider are asked about again, and Stop sends nothing.
  await choose(providerId, 'agent-fixture');
  await run('AGAIN', [['design_list_layers', {}]]);
  await choose(cloudId, 'agent-cloud');
  bodies.length = 0;
  await say('Third hello');
  await waitFor(`!!${earlier}`, 'asked about the new replies');
  await click(await centerOfText('aside[aria-label="AI agent"] button', 'Stop'));
  await replied();
  assert.equal(bodies.length, 0, 'Stop sends nothing');
  await say('Fourth hello');
  await waitFor(`!!${earlier}`, 'asked after Stop');
  await click(await centerOfText('[role="alertdialog"] button', 'Allow'));
  await replied();
  assert.ok(bodies[0].includes('quick brown fox') && !bodies[0].includes('withheldFrom') && !bodies[0].includes('left out'), 'with permission the chat goes along');
  // Take the permission back for the next part, which starts a new chat.
  await click(await center('button[aria-label="File menu"]'));
  await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some((entry) => entry.textContent.includes('Stop sharing designs'))`, 'the permission in the File menu');
  await delay(200);
  await click(await centerOfText('[role=menuitem]', 'Stop sharing designs'));
  pass('switching a chat from a local to a cloud provider asks before its earlier messages are sent; Don’t allow starts the provider from the new message and is remembered, Stop sends nothing, Allow sends the chat (AI-CONSENT-0001)');
  await click(await center('button[aria-label^="Clear this workbench"]'));
  await evaluate(`(() => { const s = document.querySelector('#agent-provider'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(cloudId)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`document.querySelector('#agent-model')?.value === 'agent-cloud'`, 'cloud model');
  await click(await centerOfText('aside[aria-label="AI agent"] label', 'Ask before changes'));
  const prompt = `document.querySelector('[role="alertdialog"][aria-label="Share this design with the agent"]')`;
  const ask = async (scenario, calls) => {
    plan[scenario] = calls;
    await click(await center('#agent-input'));
    await type(`E2E_${scenario} go`);
    await press('Enter');
  };
  const finished = () => waitFor(`(() => { const last = [...document.querySelectorAll('[data-agent-message]')].at(-1); return last && last.dataset.agentMessage !== 'running'; })()`, 'agent turn to finish', 30000);
  const status = () => evaluate(`[...document.querySelectorAll('[data-agent-action]')].at(-1)?.dataset.status`);
  const secrets = ['Agent tools', 'Paragraph', 'quick brown fox', 'Two equal columns', 'Accent'];
  bodies.length = 0;
  const untouched = (await saved()).revision;

  await ask('SHARE', [['design_list_layers', {}]]);
  await waitFor(`!!${prompt}`, 'the question');
  assert.match(await evaluate(`${prompt}.textContent`), /Send this design to vibeforge-test-design-cloud\?.*leave this computer/);
  await screenshot('agent-04-consent');
  await click(await centerOfText('[role="alertdialog"] button', 'Don’t allow'));
  await finished();
  assert.equal(await status(), 'error');
  assert.ok(bodies.length >= 2, 'the provider was asked');
  for (const secret of secrets) assert.ok(!bodies.join('').includes(secret), `“${secret}” left the app without permission`);

  await ask('STOP', [['design_list_layers', {}]]);
  await waitFor(`!!${prompt}`, 'asked again');
  await click(await centerOfText('aside[aria-label="AI agent"] button', 'Stop'));
  await finished();
  await waitFor(`!${prompt}`, 'the question is gone');
  for (const secret of secrets) assert.ok(!bodies.join('').includes(secret), `“${secret}” left the app after Stop`);
  assert.equal((await saved()).revision, untouched, 'nothing changed');

  // A proposed edit waits twice: for the change itself, then for the design to leave. Each can be turned down.
  const awaiting = () => waitFor(`!!document.querySelector('[data-agent-action="design_update_layer"][data-status="awaiting"] [role="alertdialog"]')`, 'the proposed edit');
  const edit = [['design_update_layer', { id: tile, name: 'Renamed by agent' }]];
  await ask('EDITDENY', edit);
  await awaiting();
  await click(await centerOfText('[data-agent-action][data-status="awaiting"] button', 'Deny'));
  await finished();
  await ask('EDITSTOP', edit);
  await awaiting();
  await click(await centerOfText('aside[aria-label="AI agent"] button', 'Stop'));
  await finished();
  assert.equal((await saved()).revision, untouched, 'a denied and a stopped edit leave the design as it was');

  await ask('EDIT', edit);
  await awaiting();
  await click(await centerOfText('[data-agent-action][data-status="awaiting"] button', 'Allow'));
  await waitFor(`!!${prompt}`, 'permission for the design');
  await click(await centerOfText('[aria-label="Share this design with the agent"] button', 'Allow'));
  await finished();
  assert.equal((await saved()).nodes[tile].name, 'Renamed by agent');
  await ask('READ', [['design_list_layers', {}]]);
  await finished();
  assert.equal(await status(), 'done');
  assert.ok(bodies.at(-1).includes('quick brown fox'), 'with permission the design is described');
  pass('with a provider outside this computer, no layer name, text or style is sent before the user allows it; an edit is proposed as a typed call and waits for approval; Don’t allow, Deny and Stop leave the design unchanged (FD-EXT-0002)');
}, async () => {
  await fetch(`${server}/api/providers/${cloudId}`, { method: 'DELETE' }).catch(() => {});
  await fetch(`${server}/api/providers/${providerId}`, { method: 'DELETE' }).catch((error) => console.error('Could not remove the fixture provider:', error.message));
  fixture.close();
  await fs.rm(project, { recursive: true, force: true }).catch(() => {});
});
if (process.exitCode) process.exit(process.exitCode);
