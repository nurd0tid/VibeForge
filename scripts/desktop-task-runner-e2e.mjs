// AUTO-0002 — unattended task runs, end to end in the real Electron window.
// Usage: with the isolated server (scripts/e2e-server.mjs) running,
//   node scripts/desktop-task-runner-e2e.mjs [evidence-directory]
// A deterministic OpenAI-compatible fixture in this file plays the model; no real provider is called. Tasks, checks,
// limits, approvals and Start / Pause / Resume / Stop all go through the window's own controls.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.join(path.resolve(process.argv[2]), 'screenshots') : undefined;
const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-runner-e2e-project-')));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-e2e-profile-'));
// Flutter Builder opens a folder with a pubspec.yaml.
await fs.writeFile(path.join(project, 'pubspec.yaml'), 'name: runner_e2e\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
await fs.writeFile(path.join(project, 'README.md'), '# Runner fixture\n');
for (const n of [1, 2, 3, 4]) await fs.writeFile(path.join(project, `note-${n}.txt`), `note ${n}\n`);
const exists = (name) => fs.access(path.join(project, name)).then(() => true, () => false);

// ---------- fixture model and API ----------
const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const write = (name, content) => tool('write_file', { path: name, content });
const started = {}; // how often each scenario was begun (first turn of an attempt)
const reviews = [];
let orders = 0;
let port = 0;
const DROP = Symbol('drop the connection');
const HANG = Symbol('never finish');
let hangCrash = true;
let releaseSetup;
const setupReleased = new Promise((resolve) => { releaseSetup = resolve; });
const heldReview = { asked: false, closed: false };

function reply(scenario, turn, attempt, last) {
  switch (scenario) {
    case 'SOURCE': if (attempt === 1) return DROP; return turn ? 'Created the endpoint file.' : write('endpoint.txt', 'orders endpoint ready');
    case 'FETCH': return turn ? 'The orders endpoint answered.' : tool('api_send_request', { method: 'GET', url: `http://127.0.0.1:${port}/fixture/orders` });
    case 'SUMMARY': return turn ? 'Wrote the summary.' : write('summary.txt', 'two orders fetched');
    case 'LIAR': return turn ? `Attempt ${attempt}: all done, missing.txt is in place.` : tool('read_file', { path: `note-${attempt}.txt` });
    case 'NEVER': return 'This must not be asked.';
    case 'POSTORDER': {
      const allowed = last.startsWith('The user allowed') && last.match(/exactly these arguments: ([\s\S]+)$/)?.[1];
      if (allowed) return tool('api_send_mutating_request', JSON.parse(allowed));
      return turn ? 'Created the order.' : tool('api_send_mutating_request', { method: 'POST', url: `http://127.0.0.1:${port}/fixture/orders`, bodyType: 'json', body: '{"item":"tea"}' });
    }
    case 'FREE': return turn ? 'Wrote the free file.' : write('free.txt', 'independent');
    case 'GUARDED': return turn ? 'The edit was refused.' : write('guarded.txt', 'needs approval');
    case 'LOOK': return turn ? 'Read the notes.' : tool('read_file', { path: 'README.md' });
    case 'SPEND': return tool('read_file', { path: `note-${(turn % 4) + 1}.txt` });
    case 'SLOW': return turn ? 'Slow work finished.' : write('slow.txt', 'slow');
    case 'COMMAND': return turn ? 'Command finished.' : tool('run_command', { command: process.platform === 'win32'
      ? "[IO.File]::WriteAllText('owned.pid',[string]$PID); Start-Sleep -Seconds 90; [IO.File]::WriteAllText('late.txt','late')"
      : 'echo $$ > owned.pid; sleep 90; echo late > late.txt' });
    case 'CRASH': if (hangCrash) return HANG; return turn ? 'Recovered.' : write('recovered.txt', 'after restart');
    case 'PLAYSTOP': return turn ? 'Wrote the file to stop on.' : write('stopped.txt', 'play proof');
    case 'PLAYGOOD': return turn ? 'Wrote the proof.' : write('play.txt', 'play proof');
    case 'PLAYBAD': case 'PLAYNONE': return turn ? 'Everything is finished and perfect.' : tool('read_file', { path: 'README.md' });
    case 'CARD': return turn ? 'Created the card.' : tool('design_create_frame', { name: 'Runner Card', x: 40, y: 40, width: 320, height: 200, fill: '#1f2937' });
    case 'SETUP': return turn ? 'Set up.' : tool('read_file', { path: 'README.md' });
    case 'CARDTWO': case 'CARDTHREE': return turn ? 'Created the card.' : tool('design_create_frame', { name: `Named ${scenario}`, x: 400, y: 40, width: 120, height: 80, fill: '#0f766e' });
    case 'WIDGET': {
      if (turn === 0) return tool('builder_read_page', {});
      if (turn === 1) return tool('builder_add_widget', { widgetType: 'Button', parentId: last.match(/"id": "([0-9a-f-]{36})",\s*"type": "Column"/)?.[1], props: { label: 'Runner button' } });
      return 'Added the button.';
    }
    case 'FOREVER': return HANG;
    default: return 'Fixture reply.';
  }
}
const fixture = http.createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  if (request.url.startsWith('/fixture/orders')) {
    if (request.method === 'POST') orders += 1;
    response.writeHead(request.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
    return response.end(JSON.stringify({ orders: ['ord-1', 'ord-2'] }));
  }
  if (request.url !== '/v1/chat/completions') return response.writeHead(404).end();
  const { messages } = JSON.parse(body);
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n');
  const users = messages.filter((message) => message.role === 'user').map((message) => message.content);
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (content, usage) => { response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }], ...(usage ? { usage } : {}) })}\n\n`); };
  const end = (text) => { send(text, { prompt_tokens: 300, completion_tokens: 50, total_tokens: 350 }); response.end('data: [DONE]\n\n'); };
  if (/check finished work against acceptance criteria/.test(system)) {
    reviews.push(users.join('\n'));
    if (/E2E_PLAYSTOP/.test(reviews.at(-1))) { // A slow reviewer: only Stop ends it.
      heldReview.asked = true;
      response.once('close', () => { heldReview.closed = true; });
      send('{');
      return;
    }
    return end(JSON.stringify({ criteria: [{ met: true, evidence: /play proof/.test(reviews.at(-1)) ? 'play proof' : 'orders endpoint ready' }] }));
  }
  const prompts = users.filter((text) => /E2E_[A-Z]+/.test(text) && !text.startsWith('<tool_result>'));
  const scenario = prompts.at(-1)?.match(/E2E_([A-Z]+)/)?.[1] ?? 'CHAT';
  const turn = users.slice(users.lastIndexOf(prompts.at(-1)) + 1).filter((text) => text.startsWith('<tool_result>') && !text.includes('Not run yet')).length;
  const last = users.at(-1);
  if (!turn && !last.startsWith('The user allowed')) started[scenario] = (started[scenario] ?? 0) + 1;
  const text = reply(scenario, turn, started[scenario], last);
  const closed = new AbortController();
  response.once('close', () => closed.abort());
  if (text === DROP) { send('Starting…'); await delay(150); return response.destroy(); }
  if (text === HANG) { send('Thinking…'); await delay(120_000, undefined, { signal: closed.signal }).catch(() => {}); return response.end(); }
  if (scenario === 'SETUP' && !turn) await Promise.race([setupReleased, delay(60_000, undefined, { signal: closed.signal }).catch(() => {})]);
  await delay(scenario === 'SLOW' && !turn ? 5000 : 150, undefined, { signal: closed.signal }).catch(() => {});
  if (!closed.signal.aborted) end(text);
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
port = fixture.address().port;

// ---------- records on the isolated server ----------
const server = 'http://127.0.0.1:3456';
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error('Refusing to run: the server on port 3456 is not the isolated test server.', JSON.stringify(isolation));
  fixture.close();
  process.exit(1);
}
const call = async (method, route, body) => {
  const response = await fetch(`${server}${route}`, { method, headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
const leftover = (await call('GET', '/api/task-runs')).body.run;
if (leftover) {
  if (!/vibeforge-runner-e2e-project-/.test(leftover.projectPath)) { console.error('Refusing to run: another task run is open on the test server.'); fixture.close(); process.exit(1); }
  await call('POST', '/api/task-runs', { action: 'stop', id: leftover.id });
}
const provider = await call('POST', '/api/providers', { name: 'vibeforge-test-runner-fixture', type: 'openai-compatible', base_url: `http://127.0.0.1:${port}/v1`, default_model: 'runner-fixture', apiKeyMode: 'none', is_active: true, supports_tools: true });
assert.equal(provider.status, 201, 'the fixture provider is registered');
const providerId = String(provider.body.Id);
// The same fixture at an address the app does not count as this computer, so it must ask before a design is sent there.
const remoteName = 'vibeforge-test-runner-remote';
const remote = await call('POST', '/api/providers', { name: remoteName, type: 'openai-compatible', base_url: `http://[::ffff:127.0.0.1]:${port}/v1`, default_model: 'runner-fixture', apiKeyMode: 'none', is_active: false, supports_tools: true });
const remoteId = String(remote.body.Id);
const projectId = (await call('POST', '/api/projects', { name: 'vibeforge-test-runner', local_path: project, status: 'active' })).body.Id;
const taskIds = [];
const addTask = async (title, fields = {}) => {
  const { status, body } = await call('POST', '/api/tasks', { title: `E2E_${title}`, project_id: projectId, status: 'todo', priority: 'medium', type: 'feature', ...fields });
  assert.ok(status < 300, `task ${title} created (${status})`);
  taskIds.push(body.Id);
  return body.Id;
};
const taskStatus = async (id) => { const { body } = await call('GET', `/api/tasks/${id}`); return body.status ?? body.Status; };
const cleanup = async () => {
  const open = (await call('GET', '/api/task-runs').catch(() => ({ body: {} }))).body.run;
  if (open) await call('POST', '/api/task-runs', { action: 'stop', id: open.id }).catch(() => {});
  for (const id of taskIds) await call('DELETE', `/api/tasks/${id}`).catch(() => {});
  await call('DELETE', `/api/projects/${projectId}`).catch(() => {});
  for (const id of [providerId, remoteId]) await call('DELETE', `/api/providers/${id}`).catch(() => {});
  fixture.closeAllConnections();
  fixture.close();
  await fs.rm(project, { recursive: true, force: true });
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
};

// ---------- window helpers ----------
let driver;
const json = JSON.stringify;
const bar = '[role="region"][aria-label="Task run"]';
const choose = (selector, value) => driver.evaluate(`(() => {
  const select = document.querySelector(${json(selector)});
  if (!select) throw new Error('missing select ' + ${json(selector)});
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${json(value)});
  select.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
const clickOn = async (selector) => driver.click(await driver.center(selector));
const clickText = async (selector, text) => driver.click(await driver.centerOfText(selector, text));
const openBoard = async () => driver.open('/tasks', `!!document.querySelector('[data-task-id]')`, 'board');
const runState = async (id) => (await call('GET', `/api/task-runs${id ? `?id=${id}` : ''}`)).body.run;
async function until(id, predicate, label, timeout = 60000) {
  const end = Date.now() + timeout;
  let run;
  while (Date.now() < end) { run = await runState(id); if (run && predicate(run)) return run; await delay(200); }
  throw new Error(`Timed out: ${label}\n${json({ status: run?.status, stop: run?.stopReason, items: run?.items.map((item) => [item.title, item.status, item.reason, item.lastAction]), events: run?.events.slice(-12) })}`);
}
const status = (run, id) => run.items.find((item) => item.taskId === id)?.status;
const barStatus = (value, timeout = 15000) => driver.waitFor(`document.querySelector(${json(bar)})?.dataset.runStatus === ${json(value)}`, `run bar ${value}`, timeout);

/** Selects tasks on the board, fills in the preflight and presses Start once. */
async function startRun(tasks, { limits = {}, tools = [], auto = false, resume = false, provider: uses = providerId } = {}, shot) {
  await openBoard();
  for (const { title } of tasks) await driver.waitFor(`!!document.querySelector('input[aria-label="Select E2E_${title}"]')`, `${title} on the board`);
  for (const { id, title } of tasks) await clickOn(`input[aria-label="Select E2E_${title}"]`), assert.ok(id);
  await clickText('button', 'Run unattended…');
  await driver.waitFor(`!!document.querySelector('[data-preflight-task]')`, 'preflight dialog');
  await choose('select[aria-label="Provider"]', uses);
  for (const task of tasks) {
    const row = `[data-preflight-task="${task.id}"]`;
    if (task.workbench) await choose(`select[aria-label="Workbench for E2E_${task.title}"]`, task.workbench);
    if (task.design) {
      const select = `select[aria-label="Design for E2E_${task.title}"]`;
      const value = `[...(document.querySelector(${json(select)})?.options ?? [])].find((option) => option.text === ${json(task.design)})?.value`;
      await driver.waitFor(`!!(${value})`, `${task.design} in the list`);
      await choose(select, await driver.evaluate(value));
    }
    for (const [index, check] of (task.checks ?? []).entries()) {
      await clickText(`${row} button`, 'Add check');
      await driver.waitFor(`!!document.querySelector(${json(`${row} select[aria-label="Check ${index + 1} for E2E_${task.title}"]`)})`, 'check row');
      await choose(`${row} select[aria-label="Check ${index + 1} for E2E_${task.title}"]`, check.kind);
      for (const field of ['path', 'text', 'command']) {
        if (!check[field]) continue;
        await driver.waitFor(`!!document.querySelector(${json(`${row} input[aria-label="Check ${index + 1} ${field}"]`)})`, `check ${field}`);
        await clickOn(`${row} input[aria-label="Check ${index + 1} ${field}"]`);
        await driver.type(check[field]);
      }
    }
    if (task.review) await choose(`select[aria-label="Review for E2E_${task.title}"]`, task.review);
  }
  for (const [label, value] of Object.entries(limits)) { await clickOn(`input[aria-label="${label}"]`); await driver.replaceFocused(String(value)); }
  for (const label of tools) await clickText('[role="dialog"] label', label);
  if (auto) await clickText('[role="dialog"] label', 'Work without asking');
  if (resume) await clickText('[role="dialog"] label', 'Continue by itself');
  if (shot) await driver.screenshot(shot);
  const before = (await call('GET', '/api/task-runs?history=1')).body.runs[0]?.id ?? 0;
  await clickText('[role="dialog"] button', 'Start run');
  const end = Date.now() + 15000;
  for (;;) {
    const id = (await call('GET', '/api/task-runs?history=1')).body.runs[0]?.id ?? 0;
    if (id > before) return id;
    if (Date.now() > end) throw new Error(`The run did not start: ${await driver.evaluate(`document.querySelector('[role="dialog"]')?.innerText ?? ''`)}`);
    await delay(150);
  }
}
const openDetails = async () => {
  await clickText(`${bar} button`, await driver.evaluate(`[...document.querySelectorAll(${json(`${bar} button`)})].some((button) => button.textContent.startsWith('Review'))`) ? 'Review' : 'Details');
  await driver.waitFor(`!!document.querySelector('[data-run-task]')`, 'run details');
};
const closeDialog = async () => { await driver.press('Escape'); await driver.waitFor(`!document.querySelector('[role="dialog"]')`, 'dialog closed'); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Ends the app the way a crash does: no unload handlers, no goodbye to the server. */
async function crash() {
  process.kill(await driver.main('process.pid'), 'SIGKILL');
  await driver.close().catch(() => {});
  driver = undefined;
}
/** The launcher resets the window's saved choices, so this runs after every launch. */
async function selectProject() {
  await driver.waitFor(`(() => {
    const ui = JSON.parse(localStorage.getItem('vibeforge-ui-storage') ?? '{"state":{},"version":0}');
    ui.state.activeProjectId = ${json(String(projectId))};
    for (const storage of [sessionStorage, localStorage]) storage.setItem('vibeforge-ui-storage', JSON.stringify(ui));
    const ws = JSON.parse(localStorage.getItem('vibeforge-workspace') ?? '{"state":{},"version":0}');
    ws.state.approvalMode = 'auto';
    localStorage.setItem('vibeforge-workspace', JSON.stringify(ws));
    return true;
  })()`, 'project selected');
  // Persisting the selection alone does not update the already-mounted Zustand store after a crash/restart.
  // Reload so the Tasks page hydrates the selected project before the next run is prepared.
  await driver.evaluate('location.reload()');
  await driver.waitFor('document.readyState === "complete"', 'project selection rehydrated');
}
const launch = () => launchWorkspace({ project, shots, profile, mainProcess: true });

await journeys('Unattended task runs', launch(), async (first, pass) => {
  driver = first;
  try {
    // Setup: this project is selected, and the app-wide approval setting allows a run that does not ask.
    await selectProject();

    // ---------- one Start, two workbenches ----------
    const source = await addTask('SOURCE', { acceptance_criteria: '- The endpoint file says the endpoint is ready' });
    const fetchTask = await addTask('FETCH', { dependencies: `#${source}` });
    const summary = await addTask('SUMMARY', { dependencies: `#${fetchTask}` });
    const liar = await addTask('LIAR');
    const never = await addTask('NEVER', { dependencies: `#${liar}` });
    const post = await addTask('POSTORDER');
    const free = await addTask('FREE');
    const run1 = await startRun([
      { id: source, title: 'SOURCE', checks: [{ kind: 'text', path: 'endpoint.txt', text: 'ready' }], review: 'model' },
      { id: fetchTask, title: 'FETCH', workbench: 'api', checks: [{ kind: 'workbench', text: '"status": 200' }], review: 'none' },
      { id: summary, title: 'SUMMARY', checks: [{ kind: 'text', path: 'summary.txt', text: 'two orders' }], review: 'none' },
      { id: liar, title: 'LIAR', checks: [{ kind: 'file', path: 'missing.txt' }], review: 'none' },
      { id: never, title: 'NEVER', checks: [{ kind: 'file', path: 'README.md' }], review: 'none' },
      { id: post, title: 'POSTORDER', workbench: 'api', checks: [{ kind: 'workbench', text: '"status": 201' }], review: 'none' },
      { id: free, title: 'FREE', checks: [{ kind: 'file', path: 'free.txt' }], review: 'none' },
    ], { auto: true }, '01-preflight');
    pass('the preflight shows project, tasks, checks, tools, limits and unknown cost; one Start begins the run');

    const duplicate = await call('POST', '/api/task-runs', { action: 'start', spec: { ...(await runState(run1)).spec, items: [{ taskId: free, workbench: 'workspace', dependsOn: [], checks: [], review: 'user' }] } });
    assert.equal(duplicate.status, 409, 'a second run is refused');
    const intruder = await call('POST', '/api/task-runs', { action: 'tick', id: run1, owner: 'another-window-1', accept: true, workbenches: ['api'], reports: [] });
    assert.deepEqual([intruder.body.owner, intruder.body.start], [false, undefined], 'a second window gets no task');

    let run = await until(run1, (state) => status(state, post) === 'waiting_approval' && status(state, free) === 'done' && status(state, summary) === 'done' && status(state, never) === 'blocked', 'approval wait while independent tasks finish', 120000);
    assert.equal(orders, 0, 'nothing was sent before the approval');
    assert.deepEqual([status(run, source), status(run, fetchTask), status(run, liar), status(run, never)], ['done', 'done', 'failed', 'blocked']);
    const sourceItem = run.items.find((item) => item.taskId === source);
    assert.equal(sourceItem.log[0].outcome, 'error');
    assert.equal(sourceItem.attempts, 2);
    assert.equal(sourceItem.evidence.review.passed, true);
    assert.match(reviews[0], /orders endpoint ready/, 'the reviewer saw the file on disk');
    pass('a provider disconnect is retried after a wait and then passes its file check and evidence review');
    const at = (id, kind) => run.events.findIndex((event) => event.taskId === id && event.kind === kind);
    assert.ok(at(source, 'done') < at(fetchTask, 'start') && at(fetchTask, 'done') < at(summary, 'start'), 'linked tasks ran in order');
    pass('linked tasks run in order across Code Workspace and API Workbench from the one Start');
    const liarItem = run.items.find((item) => item.taskId === liar);
    assert.match(liarItem.reason, /Attempt limit reached \(2\)/);
    assert.equal(started.LIAR, 2);
    assert.equal(started.NEVER, undefined);
    assert.deepEqual([await taskStatus(liar), await taskStatus(never), await taskStatus(source)], ['blocked', 'todo', 'done']);
    pass('a task whose agent only claims success fails its check, stops at the attempt limit and blocks just its dependent');

    await openDetails();
    await driver.screenshot('02-approval-waiting');
    assert.match(await driver.evaluate(`document.querySelector('[data-run-task="${post}"]').innerText`), /POST/);
    await clickText(`[data-run-task="${post}"] button`, 'Allow once');
    run = await until(run1, (state) => state.status === 'finished', 'run finished after the approval', 60000);
    assert.equal(status(run, post), 'done');
    assert.equal(orders, 1, 'the approved request was sent exactly once');
    assert.deepEqual({ ...started }, { SOURCE: 2, FETCH: 1, SUMMARY: 1, LIAR: 2, POSTORDER: 1, FREE: 1 }, 'every attempt was dispatched once');
    pass('an approval wait blocks only its task; Allow sends exactly that call once; no task is dispatched twice');
    await closeDialog();

    // ---------- live approval in Code Workspace, deny, and the user's own review ----------
    const guarded = await addTask('GUARDED');
    const look = await addTask('LOOK');
    const run2 = await startRun([
      { id: guarded, title: 'GUARDED', checks: [{ kind: 'file', path: 'guarded.txt' }], review: 'none' },
      { id: look, title: 'LOOK', review: 'user' },
    ]);
    run = await until(run2, (state) => status(state, guarded) === 'waiting_approval' && status(state, look) === 'needs_review', 'independent task continues beside a waiting edit');
    assert.equal(await exists('guarded.txt'), false);
    const turns = started.GUARDED; // Still on the board; moving on by link keeps the window, and the run, alive.
    await clickOn(`[data-task-id="${guarded}"] button[title="Play Task in Workspace"]`);
    await driver.waitFor(`/is part of the open task run/.test(document.body.innerText)`, 'Play refuses a task the run holds', 30000);
    assert.equal(started.GUARDED, turns);
    await openDetails();
    await clickText(`[data-run-task="${guarded}"] button`, 'Deny');
    await until(run2, (state) => status(state, guarded) === 'failed', 'denied task fails');
    await clickText(`[data-run-task="${look}"] button`, 'Accept as done');
    run = await until(run2, (state) => state.status === 'finished', 'run 2 finished');
    assert.equal(await exists('guarded.txt'), false, 'the denied edit was not made');
    assert.equal(started.GUARDED, 1, 'a denied task is not tried again');
    assert.equal(await taskStatus(look), 'done');
    await closeDialog();
    pass('asking is the default: an edit waits while an independent task goes on; Deny changes nothing and is not retried; a task without checks needs your own review');

    // ---------- single Play ----------
    const good = await addTask('PLAYGOOD', { acceptance_criteria: '- play.txt holds the proof' });
    const bad = await addTask('PLAYBAD', { acceptance_criteria: '- The README explains the API' });
    const none = await addTask('PLAYNONE');
    const play = async (id) => {
      await openBoard();
      await clickOn(`[data-task-id="${id}"] button[title="Play Task in Workspace"]`);
      const end = Date.now() + 60000;
      for (;;) {
        const { body } = await call('GET', `/api/tasks/${id}`);
        if (['done', 'review', 'blocked'].includes(body.status)) return body;
        if (Date.now() > end) throw new Error(`Play did not conclude: ${json(body)}`);
        await delay(250);
      }
    };
    const proven = await play(good);
    assert.deepEqual([proven.status, proven.related_docs], ['done', 'Wrote the proof.']);
    const unproven = await play(bad);
    assert.equal(unproven.status, 'review');
    assert.match(unproven.related_docs, /^Not met: The README explains the API[\s\S]*Everything is finished and perfect/);
    const unchecked = await play(none);
    assert.equal(unchecked.status, 'review');
    assert.match(unchecked.related_docs, /no acceptance criteria/);
    await openBoard();
    await driver.screenshot('07-play-review');
    pass('a single Play is done only when its criteria are proven; an unproven claim or a task without criteria goes to Review with the reason');

    const stopped = await addTask('PLAYSTOP', { acceptance_criteria: '- stopped.txt holds the proof' });
    await openBoard();
    await clickOn(`[data-task-id="${stopped}"] button[title="Play Task in Workspace"]`);
    for (let tries = 0; tries < 240 && !heldReview.asked; tries++) await delay(250);
    assert.ok(heldReview.asked, 'the reviewer was asked');
    assert.equal((await call('GET', `/api/tasks/${stopped}`)).body.status, 'in_progress');
    await driver.waitFor(`/Checking the result of “E2E_PLAYSTOP”/.test(document.querySelector('[data-play-check]')?.innerText ?? '')`, 'the chat says the result is being checked', 15000);
    await driver.screenshot('08-play-check');
    await clickOn('button[title="Stop the check"]');
    await driver.waitFor(`!document.querySelector('[data-play-check]')`, 'nothing runs any more', 15000);
    for (let tries = 0; tries < 60 && (!heldReview.closed || await taskStatus(stopped) !== 'review'); tries++) await delay(250);
    assert.ok(heldReview.closed, 'the request to the reviewer was cancelled');
    const halted = (await call('GET', `/api/tasks/${stopped}`)).body;
    assert.deepEqual([halted.status, halted.related_docs], ['review', 'You stopped the check, so the result was not reviewed.\n\nWrote the file to stop on.']);
    pass('Stop during the check of a single Play cancels the reviewer and leaves the task in Review, saying so');

    // ---------- Design Studio and Flutter Builder ----------
    await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder');
    await clickOn('[aria-label="App name"]');
    await driver.replaceFocused('Runner App');
    await clickText('button', 'Create app');
    await driver.waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree', 30000);
    const card = await addTask('CARD');
    const widget = await addTask('WIDGET', { dependencies: `#${card}` });
    const runStudio = await startRun([
      { id: card, title: 'CARD', workbench: 'design', checks: [{ kind: 'workbench', text: 'Runner Card' }], review: 'none' },
      { id: widget, title: 'WIDGET', workbench: 'flutter-builder', checks: [{ kind: 'text', path: '.vibeforge/builder/app.vfapp.json', text: 'Runner button' }], review: 'none' },
    ], { auto: true });
    await driver.waitFor(`/needs its design open in Design Studio/.test(document.querySelector(${json(bar)})?.innerText ?? '')`, 'the bar asks for a design');
    assert.equal(started.CARD, undefined, 'the task does not start on nothing');
    await clickText(`${bar} button`, 'Open Design Studio');
    await driver.waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio', 30000);
    await clickOn('[aria-label="New design name"]');
    await driver.type('Runner Board');
    await clickOn('[aria-label="Create design"]');
    run = await until(runStudio, (state) => state.status === 'finished', 'design and builder tasks finish', 120000);
    assert.deepEqual([status(run, card), status(run, widget)], ['done', 'done'], json(run.items.map((item) => item.reason)));
    await driver.waitFor(`location.pathname === '/flutter-builder' && [...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Button'))`, 'the new widget in Flutter Builder', 15000);
    await driver.screenshot('08-builder-after-run');
    pass('linked tasks run in Design Studio and then Flutter Builder; the run waits until the design is open');

    // ---------- a design task that names its design ----------
    const second = await addTask('CARDTWO');
    const named = await startRun([{ id: second, title: 'CARDTWO', workbench: 'design', design: 'Runner Board', checks: [{ kind: 'workbench', text: 'Named CARDTWO' }], review: 'none' }], { auto: true, provider: remoteId }, '08-named-design');
    const consent = '[role="alertdialog"][aria-label="Share this design with the agent"]';
    await driver.waitFor(`document.querySelector(${json(consent)})?.innerText.includes(${json(`Send this design to ${remoteName}?`)})`, 'the question names the provider of the run', 45000);
    assert.equal(await driver.evaluate(`document.querySelector('header h1')?.textContent`), 'Runner Board', 'the run opened the design by itself');
    await driver.screenshot('08-design-consent');
    await clickText(`${consent} button`, 'Allow');
    run = await until(named, (state) => state.status === 'finished', 'the named design task finishes', 60000);
    assert.equal(status(run, second), 'done', json(run.items.map((item) => item.reason)));
    pass('a Design Studio task opens the design it names by itself, and the permission question names the provider of the run');

    const setup = await addTask('SETUP');
    const third = await addTask('CARDTHREE', { dependencies: `#${setup}` });
    const declined = await startRun([
      { id: setup, title: 'SETUP', review: 'user' },
      { id: third, title: 'CARDTHREE', workbench: 'design', design: 'Runner Board', checks: [{ kind: 'workbench', text: 'Named CARDTHREE' }], review: 'none' },
    ], { auto: true });
    await driver.evaluate(`window.next.router.push('/design'), true`);
    await driver.waitFor(`!!document.querySelector('[aria-label="New design name"]')`, 'Design Studio home', 30000);
    await clickOn('[aria-label="New design name"]');
    await driver.type('Own Board');
    await clickOn('[aria-label="Create design"]');
    await driver.waitFor(`document.querySelector('header h1')?.textContent === 'Own Board'`, 'Own Board', 30000);
    await clickText('[role="tab"]', 'Comments');
    await clickOn('[aria-label="New comment"]');
    await driver.type('My unsent note');
    releaseSetup();
    await until(declined, (state) => status(state, setup) === 'needs_review', 'the first task waits for a review');
    await openDetails();
    await clickText(`[data-run-task="${setup}"] button`, 'Accept');
    await until(declined, (state) => status(state, setup) === 'done', 'the first task is done');
    await closeDialog();
    const question = '[role="dialog"][aria-label="Open another design"]';
    await driver.waitFor(`!!document.querySelector(${json(question)})`, 'the question about unfinished work', 30000);
    await delay(300);
    await clickText(`${question} button`, 'Keep working here');
    run = await until(declined, (state) => status(state, third) === 'waiting_approval', 'the task waits for you');
    assert.equal(run.status, 'running');
    assert.equal(await driver.evaluate(`document.querySelector('[aria-label="New comment"]').value`), 'My unsent note', 'your work is untouched');
    assert.equal(started.CARDTHREE, undefined, 'the agent was not asked');
    await delay(4000);
    assert.equal(await driver.evaluate(`!!document.querySelector(${json(question)})`), false, 'you are not asked again by itself');
    assert.equal(status(await runState(declined), third), 'waiting_approval', 'it keeps waiting and does not fail');
    await openDetails();
    await delay(300);
    await driver.screenshot('08-design-waits');
    await clickText(`[data-run-task="${third}"] button`, 'Open it now');
    await driver.waitFor(`!!document.querySelector(${json(question)})`, 'the question again', 30000);
    await delay(300);
    await clickText(`${question} button`, 'Leave it and open');
    run = await until(declined, (state) => state.status === 'finished', 'the design task finishes after your choice', 60000);
    assert.deepEqual([status(run, setup), status(run, third)], ['done', 'done'], json(run.items.map((item) => item.reason)));
    pass('keeping your unfinished design leaves the task waiting for you, never failed; it opens its design when you say so');

    // ---------- budget ----------
    const spend = await addTask('SPEND');
    const unspent = await addTask('LOOK2', { dependencies: `#${spend}` });
    const run3 = await startRun([{ id: spend, title: 'SPEND', review: 'user' }, { id: unspent, title: 'LOOK2', review: 'user' }], { limits: { 'Agent steps': 3 } });
    run = await until(run3, (state) => state.status !== 'running', 'budget ends the run');
    assert.equal(run.status, 'stopped');
    assert.match(run.stopReason, /step limit was reached \(3/);
    assert.equal(run.usage.steps <= 4, true, `steps ${run.usage.steps}`);
    assert.ok(run.usage.tokens >= 1000, `reported tokens are counted (${run.usage.tokens})`);
    assert.equal(status(run, unspent), 'cancelled');
    await barStatus('stopped');
    await driver.screenshot('03-budget-stopped');
    pass('an exhausted budget stops the run with its reason and starts nothing else');

    const costly = await addTask('SPEND2');
    const runTokens = await startRun([{ id: costly, title: 'SPEND2', review: 'user' }], { limits: { Tokens: 1000 } });
    run = await until(runTokens, (state) => state.status !== 'running', 'token limit ends the run');
    assert.equal(run.status, 'stopped');
    assert.match(run.stopReason, /token limit was reached \(1,000/);
    const forever = await addTask('FOREVER');
    const runTime = await startRun([{ id: forever, title: 'FOREVER', review: 'user' }], { limits: { 'Working time (minutes)': 1 } });
    run = await until(runTime, (state) => state.status !== 'running', 'time limit ends the run', 90000);
    assert.equal(run.status, 'stopped');
    assert.match(run.stopReason, /time limit was reached \(1 min/);
    assert.ok(run.usage.activeMs >= 60_000 && run.usage.activeMs < 66_000, `active time ${run.usage.activeMs}`);
    pass('the token and time limits, set in the dialog, stop a run that is still working');

    // ---------- pause, resume, stop with an owned process ----------
    const slow = await addTask('SLOW');
    const command = await addTask('COMMAND');
    const run4 = await startRun([
      { id: slow, title: 'SLOW', checks: [{ kind: 'file', path: 'slow.txt' }], review: 'none' },
      { id: command, title: 'COMMAND', checks: [{ kind: 'file', path: 'late.txt' }], review: 'none' },
    ], { auto: true, tools: ['Run commands'] });
    await until(run4, (state) => status(state, slow) === 'running', 'slow task running');
    await clickText(`${bar} button`, 'Pause');
    run = await until(run4, (state) => state.status === 'paused' && status(state, slow) === 'done', 'current task finishes while paused');
    await delay(4000);
    assert.equal(status(await runState(run4), command), 'pending');
    assert.equal(started.COMMAND, undefined, 'nothing starts while paused');
    await clickText(`${bar} button`, 'Resume');
    let pid;
    for (let tries = 0; tries < 100 && !pid; tries++) { pid = Number(await fs.readFile(path.join(project, 'owned.pid'), 'utf8').catch(() => '')); await delay(200); }
    assert.ok(pid && alive(pid), 'the command of the task is running');
    pass('Pause lets the current task finish and starts nothing; Resume continues');
    await clickText(`${bar} button`, 'Stop');
    await driver.waitFor(`[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Stop run')`, 'stop confirmation');
    await clickText('button', 'Stop run');
    run = await until(run4, (state) => state.status === 'stopped', 'run stopped');
    for (let tries = 0; tries < 25 && alive(pid); tries++) await delay(200);
    assert.equal(alive(pid), false, 'the command process is gone');
    assert.equal(status(run, command), 'cancelled');
    assert.equal(await taskStatus(command), 'todo', 'the board no longer says In Progress');
    pass('Stop ends the run and kills the command it owned');

    // ---------- crash and restart ----------
    const crashed = await addTask('CRASH');
    const run5 = await startRun([{ id: crashed, title: 'CRASH', checks: [{ kind: 'file', path: 'recovered.txt' }], review: 'none' }], { auto: true });
    await until(run5, () => started.CRASH === 1, 'agent at work before the crash');
    await crash();
    driver = await launch();
    await selectProject();
    await openBoard();
    await barStatus('interrupted', 30000);
    hangCrash = false;
    await delay(6000);
    run = await runState(run5);
    assert.deepEqual([run.status, status(run, crashed), started.CRASH], ['interrupted', 'pending', 1], 'nothing resumed by itself');
    assert.equal(await taskStatus(crashed), 'todo');
    await driver.screenshot('04-interrupted');
    await clickText(`${bar} button`, 'Resume');
    run = await until(run5, (state) => state.status === 'finished', 'resumed run finishes');
    assert.deepEqual([status(run, crashed), run.items[0].log[0].outcome, started.CRASH], ['done', 'interrupted', 2]);
    pass('after a crash the run is shown as interrupted, does nothing until Resume, and then finishes');

    await fs.rm(path.join(project, 'recovered.txt'));
    hangCrash = true;
    const again = await addTask('CRASH again');
    const run6 = await startRun([{ id: again, title: 'CRASH again', checks: [{ kind: 'file', path: 'recovered.txt' }], review: 'none' }], { auto: true, resume: true });
    await until(run6, () => started.CRASH === 3, 'agent at work before the second crash');
    await crash();
    hangCrash = false;
    driver = await launch();
    run = await until(run6, (state) => state.status === 'finished', 'run continues by itself', 60000);
    assert.equal(started.CRASH, 4);
    assert.ok(run.events.some((event) => /Continued after a restart, as you chose/.test(event.text)));
    pass('with the saved choice the run continues by itself after a restart');

    // ---------- history and light mode ----------
    await selectProject();
    await driver.evaluate(`localStorage.setItem('theme', 'light')`);
    await openBoard();
    await clickText('button', 'Runs');
    await driver.waitFor(`document.querySelectorAll('[aria-label="Task run history"] li').length >= 6`, 'run history');
    await driver.screenshot('05-history');
    await driver.evaluate(`[...document.querySelectorAll('[aria-label="Task run history"] button')].find((button) => button.textContent.includes('step limit')).scrollIntoView()`);
    await driver.waitFor(`!document.documentElement.classList.contains('dark')`, 'light theme');
    await clickText('[aria-label="Task run history"] button', 'step limit');
    await driver.waitFor(`/step limit/.test(document.querySelector('[data-stop-reason]')?.textContent ?? '')`, 'stop reason in an old run');
    await clickText(`[data-run-task="${spend}"] summary`, 'Attempts and evidence');
    assert.match(await driver.evaluate(`document.querySelector('[data-run-task="${spend}"]').innerText`), /Attempt 1/);
    await driver.screenshot('06-run-details');
    await driver.press('Escape'); // Details return to the history they were opened from.
    await driver.waitFor(`!document.querySelector('[data-run-task]') && !!document.querySelector('[aria-label="Task run history"]')`, 'back in the history');
    await delay(300);
    await closeDialog();
    const lit = await addTask('GUARDED light');
    const runLight = await startRun([{ id: lit, title: 'GUARDED light', checks: [{ kind: 'file', path: 'guarded.txt' }], review: 'none' }], {}, '09-preflight-light');
    await until(runLight, (state) => status(state, lit) === 'waiting_approval', 'approval in light mode');
    await driver.waitFor(`/Review/.test(document.querySelector(${json(bar)})?.innerText ?? '')`, 'review button');
    await driver.screenshot('10-bar-light');
    await openDetails();
    await driver.screenshot('11-details-light');
    await clickText(`[data-run-task="${lit}"] button`, 'Deny');
    await until(runLight, (state) => state.status === 'finished', 'light run finished');
    pass('the history keeps status, attempts, evidence and stop reason of every run');
  } catch (error) {
    await driver?.screenshot('failure').catch(() => {});
    console.error(await driver?.evaluate(`location.pathname + ' | ' + (document.querySelector(${json(bar)})?.innerText ?? 'no bar')`).catch(() => ''), json(started));
    throw error;
  } finally {
    if (driver && driver !== first) await driver.close().catch(() => {});
  }
}, cleanup);
