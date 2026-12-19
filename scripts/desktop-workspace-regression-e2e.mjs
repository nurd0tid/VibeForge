// Code Workspace regression, ledger rows IDE-0002..IDE-0019, through the real Electron window and real input.
// Usage: start `pnpm dev` (shared server on 127.0.0.1:3456), then
//   node scripts/desktop-workspace-regression-e2e.mjs [screenshot-directory]
//
// - Projects are temporary folders under the OS temp directory, each with its own `git init`. The repository's own Git
//   state, the user's projects and settings are never touched.
// - The agent talks to a deterministic OpenAI-compatible fixture served by this script. It is added to the dev server's
//   local provider file as "vibeforge-test-workspace-fixture" for the run and removed afterwards. No real model is called
//   and no credential is used. The fixture records each request (mode, project root, memory, prompt) for the assertions.
// - The shared dev server is used as it runs. When it has NocoDB configured, every workspace agent turn writes one
//   `agent_runs` log record there (the chat route does that for every run); the count is printed at the end.
//   Provider *saving* is not driven through the UI in that case, because it would create a provider record in that
//   NocoDB base (see IDE-0003). IDE-0019 simulates the disconnected task service at the renderer boundary.
// Rows proven elsewhere are referenced, not repeated: see `covered` below.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchWorkspace, PRIMARY } from './electron-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shotsRoot = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ws-regression-')));
const projectA = path.join(temp, 'project-alpha');
const projectB = path.join(temp, 'project-beta');
const projectC = path.join(temp, 'project-offline');
const profile = path.join(temp, 'profile');
const memoryMarker = `MEMORY_MARKER_${randomUUID().slice(0, 8)}`;
const FIXTURE_NAME = 'vibeforge-test-workspace-fixture';
const FIXTURE_MODEL = 'workspace-regression-fixture';
const PROC_SLEEP = 'sleep 7.31';
const STREAM_COMMAND = process.platform === 'win32' ? 'Start-Sleep -Seconds 1.5; Write-Output stream-tool-ok' : 'sleep 1.5 && printf stream-tool-ok';
const PROC_COMMAND = process.platform === 'win32' ? 'sleep 7.31; New-Item -ItemType File proc-marker.txt' : 'sleep 7.31 && touch proc-marker.txt';

const results = [];
const defects = [];
const trace = [];

// ---------- temporary projects ----------
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const files = {
  'fixture.ts': "export const greeting = 'before';\n",
  'unrelated.ts': '// This file must never change.\nexport const keep = [1, 2, 3];\n',
  'ask.ts': "export const ask = 'unchanged';\n",
  'plan.ts': "export const planValue = 'before';\n",
  'approve.ts': '// approval fixture\nexport const status = "before";\nexport const untouched = 1;\n',
  'git-a.ts': "export const a = 'head';\n",
  'git-b.ts': "export const b = 'head';\n",
  'messy.ts': 'const a={a:1}\n',
  'data.unknownext': 'x={y}\n',
  'sub/inner.txt': 'inside sub\n',
  '.vibeforge/memory-bank.md': `# Memory bank\n\nProject alpha. ${memoryMarker}: the greeting constant lives in fixture.ts.\n`,
};
for (const [name, content] of Object.entries(files)) {
  await fs.mkdir(path.dirname(path.join(projectA, name)), { recursive: true });
  await fs.writeFile(path.join(projectA, name), content);
}
git(projectA, 'init', '-q');
git(projectA, 'config', 'core.autocrlf', 'false');
git(projectA, 'add', '-A');
git(projectA, 'commit', '-qm', 'Baseline');
await fs.mkdir(projectB, { recursive: true });
await fs.writeFile(path.join(projectB, 'b-only.txt'), 'only in beta\n');
git(projectB, 'init', '-q');
git(projectB, 'config', 'core.autocrlf', 'false');
git(projectB, 'add', '-A');
git(projectB, 'commit', '-qm', 'Baseline');
await fs.mkdir(projectC, { recursive: true });
await fs.writeFile(path.join(projectC, 'offline.md'), '# Offline\n');
git(projectC, 'init', '-q');
git(projectC, 'config', 'core.autocrlf', 'false');
git(projectC, 'add', '-A');
git(projectC, 'commit', '-qm', 'Baseline');
await fs.mkdir(profile);

const read = (name, dir = projectA) => fs.readFile(path.join(dir, name), 'utf8');
const exists = (name, dir = projectA) => fs.stat(path.join(dir, name)).then(() => true, () => false);
async function snapshot(dir = projectA) {
  const out = {};
  const walk = async (rel) => {
    for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const next = path.join(rel, entry.name);
      if (entry.isDirectory()) await walk(next);
      else out[next] = createHash('sha256').update(await fs.readFile(path.join(dir, next))).digest('hex');
    }
  };
  await walk('');
  return out;
}
async function untilDisk(check, label, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) { if (await check().catch(() => false)) return; await delay(150); }
  throw new Error(`Timed out: ${label}`);
}
const processes = (pattern) => {
  if (process.platform !== 'win32') return execFileSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(pattern) && !line.includes('ps -A'));
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8' }).trim();
  if (!raw) return [];
  const rows = JSON.parse(raw);
  return (Array.isArray(rows) ? rows : [rows]).filter((row) => String(row.CommandLine ?? '').includes(pattern))
    .map((row) => `${row.ProcessId} ${row.CommandLine ?? ''}`);
};

// ---------- fixture provider ----------
const tool = (name, args) => `<tool_use><name>${name}</name><args>${JSON.stringify(args)}</args></tool_use>`;
const calls = {};
function script(scenario, iteration, prompt) {
  switch (scenario) {
    case 'STREAM':
      if (iteration === 0) return ['Streaming text before the tool. ', 1200, tool('run_command', { command: STREAM_COMMAND })];
      // Four chunks 500 ms apart: the UI must show them as they arrive, not all at once at the end.
      return ['Final answer after ', 500, 'the tool ', 500, 'reported ', 500, 'stream-tool-ok.'];
    case 'ASK':
      if (iteration === 0) return [tool('read_file', { path: 'ask.ts' }) + tool('edit_file', { path: 'ask.ts', old_string: "'unchanged'", new_string: "'ask-wrote'" }) + tool('run_command', { command: 'printf ran > ask-ran.txt' })];
      return ['Ask answered from ask.ts without changing anything.'];
    case 'PLAN':
      if (iteration === 0) return [tool('read_file', { path: 'plan.ts' }) + tool('write_file', { path: 'plan-must-not-write.txt', content: 'blocked' })];
      return ['## Plan\n1. Set planValue in plan.ts.\n\nPLAN_VALUE=original-value\n'];
    case 'BUILD': {
      if (iteration > 0) return ['Build applied the plan.'];
      const value = prompt.match(/PLAN_VALUE=([\w-]+)/)?.[1] ?? 'no-value';
      return ['Applying the plan. ', tool('edit_file', { path: 'plan.ts', old_string: "'before'", new_string: `'${value}'` })];
    }
    case 'MANUAL':
      if (iteration === 0) return [tool('edit_file', { path: 'approve.ts', old_string: 'status = "before"', new_string: 'status = "approved"' }) + tool('write_file', { path: 'manual-skip.ts', content: 'must stay absent\n' })];
      return ['Manual run finished after Allow and Skip.'];
    case 'STOP':
    case 'SWITCH':
      return [`${scenario} partial words.`, 4000, ` ${scenario}_LATE_CONTENT`];
    case 'PROC':
      if (iteration === 0) return [tool('run_command', { command: PROC_COMMAND })];
      return ['PROC_SHOULD_NOT_FINISH'];
    case 'INTERRUPT':
      return (calls.INTERRUPT ?? 0) <= 1 ? ['INTERRUPT partial words.', 25000, ' INTERRUPT_LATE'] : ['Resumed answer for the interrupted prompt.'];
    case 'ROOT':
      return ['Root reply from the fixture.'];
    case 'TASKPLAY':
      if (iteration === 0) return ['Playing the task. ', 3000, tool('write_file', { path: 'task-played.txt', content: 'played by the task\n' })];
      return ['Task finished: wrote task-played.txt.'];
    default:
      return ['Fixture reply.'];
  }
}
const fixture = http.createServer(async (request, response) => {
  if (request.url === '/v1/models') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: [{ id: FIXTURE_MODEL }] }));
    return;
  }
  if (request.url !== '/v1/chat/completions' || request.method !== 'POST') { response.writeHead(404).end(); return; }
  let body = '';
  for await (const chunk of request) body += chunk;
  const parsed = JSON.parse(body);
  // Content with attachments arrives as parts ([{ type: 'text' }, { type: 'image_url' }]): keep the text, count the images.
  const images = { count: 0 };
  const messages = parsed.messages.map((message) => Array.isArray(message.content)
    ? { ...message, content: message.content.map((part) => { if (part?.type === 'image_url') images.count++; return part?.type === 'text' ? part.text : ''; }).join('') }
    : message);
  const system = messages[0]?.content ?? '';
  const users = messages.filter((message) => message.role === 'user');
  const user = users.findLast((message) => !message.content.startsWith('<tool_result>'));
  const iteration = users.length - users.indexOf(user) - 1;
  const prompt = user?.content ?? '';
  const scenario = prompt.startsWith('Implement this plan.') ? 'BUILD' : prompt.match(/WSR_([A-Z]+)/)?.[1] ?? 'CHAT';
  if (iteration === 0) calls[scenario] = (calls[scenario] ?? 0) + 1;
  const entry = {
    scenario, iteration, call: calls[scenario], mode: system.match(/## MODE: ([A-Z]+)/)?.[1] ?? 'AGENT',
    root: system.match(/PROJECT ROOT: (.+)/)?.[1]?.trim(), memory: system.includes(memoryMarker), prompt: prompt.slice(0, 2000),
    images: images.count,
    results: users.slice(users.indexOf(user) + 1).map((message) => message.content.slice(0, 500)), started: Date.now(), closed: null,
  };
  trace.push(entry);
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const closed = new AbortController();
  response.once('close', () => { closed.abort(); if (!response.writableEnded) entry.closed = Date.now(); });
  try {
    for (const part of script(scenario, iteration, prompt)) {
      if (typeof part === 'number') await delay(part, undefined, { signal: closed.signal });
      else response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      await delay(60, undefined, { signal: closed.signal });
    }
    response.end('data: [DONE]\n\n');
  } catch { /* The workspace stopped the turn. */ }
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
const fixturePort = fixture.address().port;

// A local site for the workspace browser (IDE-0016): it reports what it can reach from inside the preview.
const site = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(`<!doctype html><title>pending</title><h1 id="headline">VibeForge regression site</h1>
<script>document.title = ['bridge=' + typeof window.vibeforgeDesktop, 'require=' + typeof window.require, 'process=' + typeof window.process].join(',');</script>`);
});
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
const siteUrl = `http://127.0.0.1:${site.address().port}/`;

// ---------- fixture registration in the dev server's local provider file ----------
// The isolated server (scripts/e2e-server.mjs) names its throwaway provider file; the environment variable still wins.
const isolation = await fetch('http://127.0.0.1:3456/api/system/e2e-isolation', { signal: AbortSignal.timeout(60000) }).then((response) => response.json()).catch(() => ({}));
const providerFile = process.env.VIBEFORGE_PROVIDER_CONFIG_FILE || isolation.providerConfigFile || path.join(root, '.vibeforge', 'providers.local.json');
const providerId = String(-(Date.now()));
async function writeProviders(change) {
  const current = await fs.readFile(providerFile, 'utf8').then(JSON.parse, (error) => { if (error.code === 'ENOENT') return {}; throw error; });
  change(current);
  const temporary = `${providerFile}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(providerFile), { recursive: true, mode: 0o700 });
  await fs.writeFile(temporary, JSON.stringify(current, null, 2), { mode: 0o600, flag: 'wx' });
  await fs.rename(temporary, providerFile);
}
const now = new Date().toISOString();
await writeProviders((config) => {
  config[providerId] = {
    apiKeyMode: 'none',
    provider: { Id: Number(providerId), name: FIXTURE_NAME, type: 'openai-compatible', base_url: `http://127.0.0.1:${fixturePort}/v1`, default_model: FIXTURE_MODEL, is_active: true, supports_tools: true, supports_reasoning: false, CreatedAt: now, UpdatedAt: now },
  };
});
let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  await writeProviders((config) => { delete config[providerId]; }).catch((error) => console.error('Could not remove the fixture provider:', error.message));
  fixture.close();
  site.close();
}
process.once('SIGINT', () => { void cleanup().finally(() => process.exit(130)); });

// ---------- driver helpers ----------
function helpers(driver) {
  // Monaco 0.55 reports a harmless internal "Canceled" when a tab's model switches right after an edit (see desktop-ide-e2e).
  driver.page.listeners.push({ method: 'Runtime.exceptionThrown', handle: ({ exceptionDetails }) => {
    const frames = exceptionDetails.stackTrace?.callFrames ?? [];
    if (/Canceled/.test(exceptionDetails.text + (exceptionDetails.exception?.description ?? '')) && frames.some((frame) => /cancel|restoreViewState|Delayer/.test(frame.functionName))) {
      const index = driver.page.exceptions.findLastIndex((entry) => /Canceled/.test(entry));
      if (index >= 0) driver.page.exceptions.splice(index, 1);
    }
  } });
  const ev = (expression) => driver.evaluate(expression);
  const at = async (expression, label, timeout = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const point = await ev(`(() => { const el = ${expression}; if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`).catch(() => null);
      if (point) return point;
      await delay(150);
    }
    throw new Error(`Not on the page: ${label}`);
  };
  const click = async (expression, label, options) => driver.click(await at(expression, label), options);
  const visible = `.filter((el) => el.getClientRects().length)`;
  const button = (text, scope = 'document') => `(() => { const all = [...${scope}.querySelectorAll('button')]${visible}; const label = (b) => (b.innerText.trim() || b.title || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' '); return all.find((b) => label(b) === ${JSON.stringify(text)}) ?? all.find((b) => label(b).startsWith(${JSON.stringify(text)})); })()`;
  const titled = (title) => `[...document.querySelectorAll('button[title=${JSON.stringify(title)}]')]${visible}[0]`;
  const row = (name) => `[...document.querySelectorAll('button span')].find((el) => el.innerText.trim() === ${JSON.stringify(name)} && el.getClientRects().length)?.closest('button')`;
  const pane = `document.getElementById('agent-chat-pane-v2')`;
  const paneText = () => ev(`${pane}?.innerText ?? ''`);
  const input = `${pane}?.querySelector('textarea[placeholder]')`;
  const stopButton = `${pane}?.querySelector('button[title="Stop"]')`;
  const store = () => ev(`JSON.parse(localStorage.getItem('vibeforge-workspace') || '{}').state ?? {}`);
  const bodyHas = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  const editorJs = `monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly))`;
  const editorValue = () => ev(`(${editorJs})?.getModel().getValue() ?? null`);
  const editorPath = () => ev(`(${editorJs})?.getModel().uri.path ?? ''`);
  const diffModels = () => ev(`(monaco.editor.getDiffEditors?.() ?? []).filter((d) => d.getContainerDomNode()?.getClientRects().length).map((d) => ({ original: d.getModel()?.original.getValue(), modified: d.getModel()?.modified.getValue() }))`);

  async function showPanel(title) {
    const active = `(() => { const b = ${titled(title)}; return !!b && b.className.includes('bg-ws-ink/10 text-ws-ink'); })()`;
    if (!(await ev(active))) await click(titled(title), title);
    await driver.waitFor(active, `${title} panel active`);
  }
  const messagesText = () => ev(`(() => { const box = ${pane}?.querySelector('.absolute.inset-0.flex.flex-col'); return box ? [...box.children].slice(1).map((e) => e.innerText).join('\\n') : ''; })()`);
  async function openWorkspace(project) {
    await driver.open('/workspace', `document.body.innerText.includes(${JSON.stringify(path.basename(project) === 'project-alpha' ? 'fixture.ts' : path.basename(project) === 'project-beta' ? 'b-only.txt' : 'offline.md')})`, 'workspace explorer');
  }
  async function ensureChat() {
    if (!(await ev(`(${pane}?.getBoundingClientRect().width ?? 0) > 200`))) await click(titled('Show agents'), 'Show agents');
    await driver.waitFor(`!!(${input})`, 'agent composer', 20000);
  }
  async function chooseFixtureModel() {
    await ensureChat();
    const label = await ev(`[...${pane}.querySelectorAll('button[title]')].find((b) => b.title && b.innerText.trim() === b.title && b.querySelector('svg'))?.title ?? ''`);
    if (label === FIXTURE_MODEL) return;
    await click(`[...${pane}.querySelectorAll('button[title]')].find((b) => b.title && b.innerText.trim() === b.title && b.querySelector('svg'))`, 'model picker');
    await click(`[...document.querySelectorAll('button')]${visible}.find((b) => !${pane}.contains(b) && b.innerText.trim() === ${JSON.stringify(FIXTURE_MODEL)} && b.parentElement?.innerText.includes(${JSON.stringify(FIXTURE_NAME)}))`, 'fixture model in the picker');
    await driver.waitFor(`[...${pane}.querySelectorAll('button[title]')].some((b) => b.title === ${JSON.stringify(FIXTURE_MODEL)})`, 'fixture model selected');
  }
  async function setMode(label) {
    const hints = { Agent: 'Edits the project and runs commands.', Plan: 'Writes a plan before any edits.', Ask: 'Answers from the project, read only.', Debug: 'Finds a failure and checks the fix.' };
    const trigger = `[...${pane}.querySelectorAll('button')].find((b) => /^[∞≡?◎]\\s*(Agent|Plan|Ask|Debug)$/.test(b.innerText.trim()))`;
    if ((await ev(`${trigger}?.innerText.trim() ?? ''`)).endsWith(label)) return;
    await click(trigger, 'mode menu');
    await click(`document.querySelector('button[title=${JSON.stringify(hints[label])}]')`, `${label} mode`);
    await driver.waitFor(`(${trigger})?.innerText.trim().endsWith(${JSON.stringify(label)})`, `${label} mode selected`);
  }
  async function setApproval(label) {
    const trigger = `[...${pane}.querySelectorAll('button')].find((b) => ['Auto', 'Approve'].includes(b.innerText.trim()) && b.querySelector('svg'))`;
    const current = await ev(`${trigger}?.innerText.trim() ?? ''`);
    if (current === label) return;
    await click(trigger, 'approval menu');
    await click(`[...document.querySelectorAll('button')]${visible}.find((b) => !${pane}.contains(b) && b.innerText.trim() === ${JSON.stringify(label)})`, `${label} option`);
    await driver.waitFor(`(${trigger})?.innerText.trim() === ${JSON.stringify(label)}`, `${label} selected`);
  }
  async function send(text) {
    await driver.waitFor(`!!(${input}) && !(${stopButton})`, 'idle composer', 30000);
    // The composer accepts a prompt before the provider list loads (see the IDE-0006 note); wait for the fixture model.
    await driver.waitFor(`[...${pane}.querySelectorAll('button[title]')].some((b) => b.title === ${JSON.stringify(FIXTURE_MODEL)})`, 'fixture model resolved', 20000);
    await delay(300);
    await click(input, 'agent composer');
    await driver.type(text);
    await driver.press('Enter');
    await driver.waitFor(`!!(${stopButton}) || ${pane}.innerText.includes(${JSON.stringify(text.slice(0, 30))})`, 'turn started', 15000);
  }
  const waitIdle = (timeout = 40000) => driver.waitFor(`!(${stopButton}) && !!(${input})`, 'agent turn finished', timeout);
  const lastAssistant = async () => (await store()).aiMessages?.findLast((message) => message.role === 'assistant');
  async function newAgent() {
    await click(`${pane}.querySelector('button[title="New agent"]')`, 'New agent');
    await driver.waitFor(`[...${pane}.querySelectorAll('[data-active-agent="true"]')].some((tab) => tab.innerText.includes('New Agent'))`, 'empty new agent');
  }
  async function selectSession(text) {
    await click(`[...${pane}.querySelectorAll('[data-active-agent] button')].find((b) => b.innerText.includes(${JSON.stringify(text)}))`, `agent tab ${text}`);
    await driver.waitFor(`[...${pane}.querySelectorAll('[data-active-agent="true"]')].some((tab) => tab.innerText.includes(${JSON.stringify(text)}))`, `agent tab ${text} active`);
  }
  async function showBottom(tab) {
    const tabButton = `[...document.querySelectorAll('#agent-terminal-pane-v2 button, button')]${visible}.find((b) => b.innerText.trim().startsWith(${JSON.stringify(tab)}) && b.closest('.relative.z-20'))`;
    if (!(await ev(`!!(${tabButton}) && (document.getElementById('agent-terminal-pane-v2')?.getBoundingClientRect().height ?? 0) > 60`))) await click(titled('Terminal'), 'Terminal activity button');
    await click(tabButton, `${tab} tab`);
  }
  const visibleXterm = `[...document.querySelectorAll('.xterm')].find((x) => x.getClientRects().length && x.getBoundingClientRect().height > 20)`;
  const terminalText = () => ev(`(${visibleXterm})?.querySelector('.xterm-rows')?.innerText ?? ''`);
  async function terminalRun(command, expect, label, timeout = 20000) {
    await click(visibleXterm, 'terminal');
    await driver.type(command);
    await driver.press('Enter');
    await driver.waitFor(`(${visibleXterm})?.querySelector('.xterm-rows')?.innerText.match(${expect}) != null`, label, timeout);
  }
  return { showPanel, messagesText, ev, at, click, button, titled, row, pane, paneText, input, stopButton, store, bodyHas, editorValue, editorPath, editorJs, diffModels, openWorkspace, ensureChat, chooseFixtureModel, setMode, setApproval, send, waitIdle, lastAssistant, newAgent, selectSession, showBottom, visibleXterm, terminalText, terminalRun };
}

const onlyRows = process.env.WSR_ONLY ? new Set(process.env.WSR_ONLY.split(',')) : null;
/** Rows left out of this run (reported as skipped, never as passed), e.g. WSR_SKIP=IDE-0001,IDE-0015 while no current package exists. */
const skipRows = new Set((process.env.WSR_SKIP ?? '').split(',').filter(Boolean));
async function runRow(driver, id, journey, body) {
  if ((onlyRows && !onlyRows.has(id)) || skipRows.has(id)) return;
  const before = driver.page.exceptions.length;
  try {
    const outcome = await body();
    // Known app exceptions are recorded as defects rather than failing an otherwise proven behaviour.
    const known = [
      [/TextModel got disposed before DiffEditorWidget model got reset/, 'Uncaught page exception "TextModel got disposed before DiffEditorWidget model got reset" when an open diff (Git staged diff or agent review diff) is replaced: during Source Control Discard (IDE-0012) or New agent after a review diff (IDE-0008). Source: src/app/(app)/workspace/page.tsx MonacoDiffEditor (~line 1868) is re-rendered with new models while the old ones are disposed (gitComparison / pendingDiffs change).'],
      [/Matching panels not found/, 'Uncaught page exception "Error: Matching panels not found" (react-resizable-panels) when the editor/terminal separator is focused and resized with ArrowUp. Steps: show the Terminal panel, focus the separator above it, press ArrowUp. Source: the separator at src/app/(app)/workspace/page.tsx ~line 2009 (ResizableHandle between agent-main-pane-v2 and agent-terminal-pane-v2, src/components/ui/resizable.tsx).'],
    ];
    for (const [pattern, text] of known) {
      if (!driver.page.exceptions.slice(before).some((entry) => pattern.test(entry))) continue;
      defect(id, text);
      for (let i = driver.page.exceptions.length - 1; i >= before; i--) if (pattern.test(driver.page.exceptions[i])) driver.page.exceptions.splice(i, 1);
    }
    const fresh = driver.page.exceptions.slice(before);
    if (fresh.length) throw new Error(`Uncaught page exception:\n${fresh.join('\n')}`);
    results.push({ id, journey, status: outcome?.status ?? 'pass', detail: outcome?.detail ?? '' });
    console.log(`${(outcome?.status ?? 'pass').toUpperCase()} ${id} ${journey}${outcome?.detail ? ` — ${outcome.detail}` : ''}`);
  } catch (error) {
    results.push({ id, journey, status: 'fail', detail: error.message.split('\n').slice(0, 6).join(' | ') });
    console.log(`FAIL ${id} ${journey}: ${error.message}`);
    await driver.screenshot(`fail-${id}`).catch(() => {});
    // Leave the window usable for the next row: stop a running turn and close dialogs.
    await driver.press('Escape').catch(() => {});
    await driver.evaluate(`document.querySelector('#agent-chat-pane-v2 button[title="Stop"]')?.click(); true`).catch(() => {});
    await delay(500);
  }
}
const defect = (id, text) => { defects.push({ id, text }); console.log(`DEFECT ${id}: ${text}`); };

// =====================================================================================================================
// Launch 1 — project alpha: terminals, Git, diagnostics, formatter, icons, browser, agent rows, interruption, switching
// =====================================================================================================================
let driver;
try {
  driver = await launchWorkspace({ project: projectA, profile, mainProcess: true, shots: shotsRoot && path.join(shotsRoot, 'launch-1') });
  await driver.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const h = helpers(driver);
  await h.openWorkspace(projectA);

  // ---------- IDE-0015 file icons ----------
  // The packaged run below proves this row without the checkout; the dev-server variant runs only without a built app.
  if (process.platform !== 'darwin' || !(await newestPackagedApp())) await runRow(driver, 'IDE-0015', 'Explorer rows resolve Material Icon Theme assets and an unknown type falls back to the generic file icon', async () => {
    const icon = (name) => h.ev(`(() => { const img = (${h.row(name)})?.querySelector('img'); return img ? { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 } : null; })()`);
    await driver.waitFor(`!!(${h.row('fixture.ts')})?.querySelector('img[src^="/api/icons/"]')`, 'icon on fixture.ts');
    await driver.waitFor(`(() => { const img = (${h.row('fixture.ts')})?.querySelector('img'); return img?.complete && img.naturalWidth > 0; })()`, 'TypeScript icon loaded');
    const ts = await icon('fixture.ts');
    assert.equal(ts.src, '/api/icons/typescript.svg');
    await driver.waitFor(`(() => { const img = (${h.row('data.unknownext')})?.querySelector('img'); return img?.complete && img.naturalWidth > 0; })()`, 'fallback icon loaded');
    const unknown = await icon('data.unknownext');
    assert.equal(unknown.src, '/api/icons/file.svg', 'unknown extension uses the theme default file icon');
    const folder = await h.ev(`(${h.row('sub')})?.querySelector('img')?.getAttribute('src')`);
    assert.match(folder, /^\/api\/icons\/folder/);
    const missing = await h.ev(`fetch('/api/icons/vibeforge-no-such-icon.svg').then((r) => r.status)`);
    assert.notEqual(missing, 200, 'an unknown icon id is not served');
    return { status: 'partial', detail: 'dev server only: typescript.svg, file.svg fallback and folder icon load from material-icon-theme; a missing id answers ' + missing + ' without a crash. The packaged no-checkout launch is not run here (desktop-packaged-smoke.mjs does not check icons yet).' };
  });

  // ---------- IDE-0010 PTY sessions ----------
  let ptyResize = '';
  let resizePartial = false;
  await runRow(driver, 'IDE-0010', 'Two native PTY tabs keep separate cwd, env and Ctrl+C; a resize reaches the PTY; hiding the panel keeps the session', async () => {
    await h.showBottom('Terminal');
    await driver.waitFor(`!!(${h.visibleXterm})`, 'first terminal', 20000);
    await driver.waitFor(`((${h.visibleXterm})?.querySelector('.xterm-rows')?.innerText ?? '').trim().length > 0`, 'shell prompt', 20000);
    const tabs = () => h.ev(`[...document.querySelectorAll('[role=tablist][aria-label="Terminal tabs"] [role=tab]')].map((t) => t.innerText.trim())`);
    const firstTab = (await tabs()).at(-1);
    const windows = process.platform === 'win32';
    const subPath = windows ? /T1-42[\s\S]*project-alpha[\\/]sub/i : /T1-42[\s\S]*project-alpha\/sub/;
    await h.terminalRun(windows ? "Set-Location sub; $env:VF_T='one'; Write-Output 'T1-42'; (Get-Location).Path" : 'cd sub && export VF_T=one && echo T1-$((40+2)) && pwd', subPath, 'terminal 1 in sub with VF_T');
    await h.click(`document.querySelector('#agent-terminal-pane-v2 button[title="New Terminal"]') ?? ${h.titled('New Terminal')}`, 'New Terminal');
    await driver.waitFor(`document.querySelectorAll('[role=tablist][aria-label="Terminal tabs"] [role=tab]').length >= 2`, 'second tab');
    await driver.waitFor(`((${h.visibleXterm})?.querySelector('.xterm-rows')?.innerText ?? '').trim().length > 0 && !((${h.visibleXterm})?.querySelector('.xterm-rows')?.innerText ?? '').includes('T1-42')`, 'second shell prompt', 20000);
    await h.terminalRun(windows ? "Write-Output ('T2-10 VF_T=<' + $env:VF_T + '>'); (Get-Location).Path" : 'echo "T2-$((5+5)) VF_T=<$VF_T>" && pwd', /T2-10 VF_T=<>[\s\S]*project-alpha[\\/\s]/i, 'terminal 2 has its own env and cwd');
    // A long command in tab 2, interrupted with Ctrl+C there only.
    await h.terminalRun(windows ? 'ping.exe -t 127.0.0.1' : 'sleep 30; echo T2-SLEEP-DONE', windows ? /ping(?:\.exe)? -t/i : /sleep 30/, 'long command typed');
    await delay(500);
    await driver.press('c', 2 /* Ctrl */);
    await h.terminalRun(windows ? "Write-Output 'T2-AFTER-2'" : 'echo T2-AFTER-$((1+1))', /T2-AFTER-2/, 'tab 2 prompt back after Ctrl+C', 10000);
    assert.ok(!/^T2-SLEEP-DONE\s*$/m.test(await h.terminalText()), 'the interrupted command did not finish');
    // Back in tab 1: its state survived the other tab's signal.
    await h.click(`[...document.querySelectorAll('[role=tablist][aria-label="Terminal tabs"] [role=tab]')].find((t) => t.innerText.trim() === ${JSON.stringify(firstTab)})`, 'first terminal tab');
    await h.terminalRun(windows ? "Write-Output ('T1-STILL-<' + $env:VF_T + '>-' + (Split-Path -Leaf (Get-Location)))" : 'echo "T1-STILL-<$VF_T>-$(basename $PWD)"', /T1-STILL-<one>-sub/i, 'tab 1 env and cwd intact');
    // Resize: drag the separator above the bottom panel; the PTY must report the new row count.
    let sizeRun = 0; // Each measurement has its own label, so an older answer still on screen is never read again.
    const size = async () => {
      const label = `SZ${++sizeRun}`;
      const sizeCommand = windows
        ? `$s=$Host.UI.RawUI.WindowSize; Write-Output \"${label}=$($s.Height)x$($s.Width)\"`
        : `echo SZ$((${sizeRun}+0))=$(stty size | tr ' ' x)`;
      await h.terminalRun(sizeCommand, new RegExp(`${label}=\\d+x\\d+`), 'terminal size');
      return new RegExp(`${label}=(\\d+)x(\\d+)`).exec(await h.terminalText()).slice(1).map(Number);
    };
    const [rowsBefore] = await size();
    const handle = await h.ev(`(() => { const s = document.getElementById('agent-terminal-pane-v2').previousElementSibling; const r = s?.getBoundingClientRect(); return s ? { role: s.getAttribute('role'), orientation: s.getAttribute('aria-orientation'), width: r.width, height: r.height } : null; })()`);
    if (handle && handle.width < 100) defect('IDE-0010', `The editor/terminal resize handle is a ${handle.width}x${handle.height} px element at the left edge (aria-orientation=${handle.orientation}), not a full-width bar, so the terminal panel can only be resized by hitting a ~1 px spot. Expected: a full-width horizontal handle. Cause: src/components/ui/resizable.tsx ResizableHandle styles the horizontal case with data-[orientation=vertical]:h-px/w-full, but react-resizable-panels v4 Separator sets aria-orientation, not data-orientation, so the base w-px applies (page.tsx ~line 2009 adds only h-px).`);
    const separator = await h.at(`document.getElementById('agent-terminal-pane-v2').previousElementSibling`, 'panel separator');
    await driver.drag(separator, { x: separator.x, y: separator.y - 160 });
    await delay(800);
    // The drag leaves the focus on the separator; without this click the next command never reaches the shell and the
    // old size is read again.
    await h.click(`${h.visibleXterm}`, 'focus the terminal after the drag');
    await h.terminalRun(windows ? 'Clear-Host' : 'clear', /\$|%|#|>/, 'cleared');
    let [rowsAfter] = await size();
    let resizeHow = 'mouse drag on the separator';
    if (rowsAfter <= rowsBefore + 3) {
      // The mouse cannot reach the 1 px handle reliably; use the separator's keyboard control instead (focus + ArrowUp).
      await h.ev(`document.getElementById('agent-terminal-pane-v2').previousElementSibling.focus()`);
      for (let i = 0; i < 8; i++) await driver.press('ArrowUp');
      await delay(800);
      await h.click(`${h.visibleXterm}`, 'focus the terminal');
      await h.terminalRun(windows ? 'Clear-Host' : 'clear', /\$|%|#|>/, 'cleared');
      [rowsAfter] = await size();
      resizeHow = 'keyboard (ArrowUp on the focused separator); mouse drag on the 1 px handle did nothing';
      resizePartial = true;
    }
    assert.ok(rowsAfter > rowsBefore + 3, `PTY rows grew after the resize (${rowsBefore} -> ${rowsAfter}, ${resizeHow})`);
    ptyResize = `${rowsBefore} -> ${rowsAfter} rows via ${resizeHow}`;
    // Hide and show the panel: the shell session (env, cwd) is kept.
    await h.click(h.titled('Terminal'), 'hide terminal panel');
    await driver.waitFor(`!(${h.visibleXterm})`, 'terminal hidden');
    await h.click(h.titled('Terminal'), 'show terminal panel');
    await driver.waitFor(`!!(${h.visibleXterm})`, 'terminal shown');
    await h.terminalRun(windows ? "Write-Output ('KEPT-<' + $env:VF_T + '>-' + (Split-Path -Leaf (Get-Location)))" : 'echo "KEPT-<$VF_T>-$(basename $PWD)"', /KEPT-<one>-sub/i, 'session kept after hiding the panel');
    await driver.evaluate(`(async () => { for (let i = 0; i < 8; i++) { const button = document.querySelector('button[aria-label^="Close Shell"]'); if (!button) break; button.click(); await new Promise((resolve) => setTimeout(resolve, 60)); } })()`);
    await driver.waitFor(`!document.querySelector('button[aria-label^="Close Shell"]')`, 'terminal session closed', 10000);
    await driver.screenshot('ide-0010-terminals');
    return { status: resizePartial ? 'partial' : 'pass', detail: `${ptyResize}${resizePartial ? ' — the mouse cannot resize the panel (see defects)' : ''}` };
  });

  // ---------- IDE-0011 stage and staged diff ----------
  const gitA = "export const a = 'staged-change';\n";
  const gitB = "export const b = 'working-change';\n";
  await runRow(driver, 'IDE-0011', 'Source Control stages one file; the index holds exact bytes; the staged diff shows HEAD vs index; reopening shows real Git state', async () => {
    await fs.writeFile(path.join(projectA, 'git-a.ts'), gitA);
    await fs.writeFile(path.join(projectA, 'git-b.ts'), gitB);
    await fs.writeFile(path.join(projectA, 'u1.txt'), 'untracked\n');
    await h.showPanel('Source Control');
    await h.click(h.titled('Refresh Git'), 'Refresh Git');
    await driver.waitFor(`!!document.querySelector('button[aria-label="Stage git-a.ts"]')`, 'git-a.ts under Changes', 20000);
    await h.click(`document.querySelector('button[aria-label="Stage git-a.ts"]')`, 'Stage git-a.ts');
    await driver.waitFor(`!!document.querySelector('button[aria-label="Unstage git-a.ts"]')`, 'git-a.ts staged');
    assert.equal(git(projectA, 'diff', '--cached', '--name-only').trim(), 'git-a.ts');
    assert.equal(git(projectA, 'show', ':git-a.ts'), gitA, 'index holds the exact staged bytes');
    await h.click(`document.querySelector('button[aria-label="Unstage git-a.ts"]').parentElement.querySelector('button[title="git-a.ts"]')`, 'staged git-a.ts row');
    await driver.waitFor(`(monaco.editor.getDiffEditors?.() ?? []).some((d) => d.getContainerDomNode()?.getClientRects().length && d.getModel()?.modified.getValue() === ${JSON.stringify(gitA)})`, 'staged diff open', 15000);
    const [diff] = (await h.diffModels()).filter((model) => model.modified === gitA);
    assert.equal(diff.original, "export const a = 'head';\n", 'original pane is HEAD');
    await driver.screenshot('ide-0011-staged-diff');
    // Close the view, reopen it: the counts come from Git again.
    await h.showPanel('Explorer');
    await h.showPanel('Source Control');
    await h.click(h.titled('Refresh Git'), 'Refresh Git');
    await driver.waitFor(`!!document.querySelector('button[aria-label="Unstage git-a.ts"]') && !!document.querySelector('button[aria-label="Stage git-b.ts"]') && !!document.querySelector('button[aria-label="Stage u1.txt"]')`, 'reopened Source Control matches Git');
    const porcelain = git(projectA, 'status', '--porcelain').split('\n').filter(Boolean).sort();
    assert.deepEqual(porcelain, ['?? u1.txt', 'M  git-a.ts', ' M git-b.ts'].sort());
  });

  // ---------- IDE-0012 discard with stash ----------
  await runRow(driver, 'IDE-0012', 'Discard all saves working changes to a stash, keeps staged work and unapproved untracked files; applying the stash from Source Control restores the bytes', async () => {
   try {
    await h.click(`[...document.querySelectorAll('button[aria-label="Discard all"]')].find((b) => b.closest('section')?.innerText.trim().startsWith('Changes'))`, 'Discard all in Changes');
    await driver.waitFor(`document.querySelector('[role=dialog]')?.innerText.includes('Discard working changes?')`, 'discard dialog');
    const untrackedBox = await h.ev(`document.querySelector('[role=dialog] input[type=checkbox]')?.checked ?? null`);
    assert.equal(untrackedBox, false, 'untracked files are not included unless chosen');
    await h.click(h.button('Discard changes', `document.querySelector('[role=dialog]')`), 'Discard changes');
    await untilDisk(async () => (await read('git-b.ts')) === files['git-b.ts'], 'git-b.ts back at HEAD');
    // `git stash push --keep-index` resets the index and work tree to HEAD before it restores the index: git-b.ts is
    // back at HEAD a moment before git-a.ts is staged again. Wait for the action to finish (the dialog closes and the
    // stash exists), never for an intermediate state.
    await driver.waitFor(`!document.querySelector('[role=dialog]')?.innerText.includes('Discard working changes?')`, 'discard finished', 20000);
    await untilDisk(async () => git(projectA, 'stash', 'list').trim() !== '' && !(await exists('.git/index.lock')), 'stash written and the index unlocked');
    assert.equal(git(projectA, 'diff', '--cached', '--name-only').trim(), 'git-a.ts', 'staged work kept');
    assert.equal(git(projectA, 'show', ':git-a.ts'), gitA);
    assert.ok(await exists('u1.txt'), 'untracked file outside the approved scope stays');
    const stashes = git(projectA, 'stash', 'list').trim().split('\n').filter(Boolean);
    assert.equal(stashes.length, 1, 'one recovery stash');
    const stashed = git(projectA, 'stash', 'show', '--name-only', '--include-untracked', 'stash@{0}').split('\n').filter(Boolean);
    assert.ok(stashed.includes('git-b.ts') && !stashed.includes('u1.txt'), `stash scope: ${stashed.join(', ')}`);
    await driver.waitFor(`!document.querySelector('button[aria-label="Stage git-b.ts"]')`, 'Changes list updated');
    // Recovery in the same panel: Stashes lists it; a file changed since then is not overwritten; Apply keeps the stash.
    await h.click(`[...document.querySelectorAll('button[aria-expanded]')].find((b) => b.innerText.trim().startsWith('Stashes'))`, 'Stashes');
    const apply = `document.querySelector('[data-git-stash] button[title="Apply stash"]')`;
    await driver.waitFor(`!!(${apply}) && /discarded working changes[\\s\\S]*2 files/.test(document.querySelector('[data-git-stash]').innerText)`, 'stash listed', 20000);
    await fs.writeFile(path.join(projectA, 'git-b.ts'), 'changed since\n');
    await h.click(apply, 'Apply stash');
    await driver.waitFor(`/git-b\\.ts would be overwritten/.test(document.body.innerText)`, 'refused over a newer change', 20000);
    assert.equal(await read('git-b.ts'), 'changed since\n');
    await fs.writeFile(path.join(projectA, 'git-b.ts'), files['git-b.ts']);
    await driver.waitFor(`!(${apply}).disabled`, 'idle again', 20000);
    await h.click(apply, 'Apply stash');
    await untilDisk(async () => (await read('git-b.ts')) === gitB, 'recovery restores the original bytes');
    await driver.waitFor(`!!document.querySelector('button[aria-label="Stage git-b.ts"]') && !!document.querySelector('button[aria-label="Unstage git-a.ts"]') && !(${apply}).disabled`, 'both changes listed again', 20000);
    assert.equal(git(projectA, 'show', ':git-a.ts'), gitA, 'staged work still staged');
    assert.equal(git(projectA, 'stash', 'list').trim().split('\n').length, 1, 'the stash is kept');
    await driver.screenshot('ide-0012-stash');
    await h.click(`document.querySelector('[data-git-stash] button[title="Delete stash"]')`, 'Delete stash');
    const stashConfirm = `document.querySelector('[role="alertdialog"]')`;
    await driver.waitFor(`/Delete this stash\\?/.test(${stashConfirm}?.innerText ?? '')`, 'stash deletion asks first');
    await h.click(h.button('Delete', stashConfirm), 'Delete');
    await untilDisk(async () => git(projectA, 'stash', 'list').trim() === '', 'stash deleted');
    assert.equal(await read('git-b.ts'), gitB, 'deleting the stash leaves the files alone');
    return { detail: 'the stash is listed, refused over a newer change, applied with staged work kept, and deleted after a confirmation, all in Source Control' };
   } finally {
    // Leave the repository clean for the following rows, also when an assertion above failed.
    git(projectA, 'reset', '-q', '--hard');
    await fs.rm(path.join(projectA, 'u1.txt'), { force: true });
    git(projectA, 'stash', 'clear');
   }
  });

  // ---------- IDE-0013 diagnostic to source ----------
  await runRow(driver, 'IDE-0013', 'A real tsc diagnostic from the Output runner opens the exact location; a problem whose file is gone does not open other content', async () => {
    await fs.writeFile(path.join(projectA, 'diag.ts'), "export const ok = 1;\n\nconst total: number = 'text';\nexport { total };\n");
    await fs.writeFile(path.join(projectA, 'gone.ts'), "const lost: number = 'gone';\nexport { lost };\n");
    await h.showBottom('Output');
    await h.click(`document.querySelector('input[aria-label="Workspace command"]')`, 'workspace command');
    await driver.replaceFocused(`node ${JSON.stringify(path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'))} --noEmit --pretty false diag.ts gone.ts`);
    await h.click(`document.querySelector('#agent-terminal-pane-v2 button[title="Run"]') ?? ${h.titled('Run')}`, 'Run');
    await driver.waitFor(`(document.querySelector('pre[aria-label="Command output"]')?.innerText ?? '').includes('[Process exited with code')`, 'tsc finished', 60000);
    const output = await h.ev(`document.querySelector('pre[aria-label="Command output"]').innerText`);
    assert.match(output, /diag\.ts\(3,7\): error TS2322/);
    await fs.rm(path.join(projectA, 'gone.ts'));
    await h.showBottom('Problems');
    const problem = (file) => `[...document.querySelectorAll('li')].find((li) => li.querySelector('button span')?.innerText.trim() === ${JSON.stringify(file)})?.querySelectorAll('button')[1]`;
    await driver.waitFor(`!!(${problem('diag.ts')}) && !!(${problem('gone.ts')})`, 'both problems listed', 15000);
    await h.click(problem('diag.ts'), 'diag.ts problem');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('/diag.ts')`, 'diag.ts opened', 15000);
    await driver.waitFor(`/Ln 3, Col 7/.test(document.body.innerText)`, 'cursor at Ln 3, Col 7', 15000);
    await driver.screenshot('ide-0013-diagnostic');
    const beforePath = await h.editorPath();
    const toasts = () => h.ev(`document.querySelector('[data-sonner-toaster]')?.innerText ?? ''`);
    await h.click(problem('gone.ts'), 'problem of a deleted file');
    await delay(1500);
    const afterPath = await h.editorPath();
    assert.ok(!afterPath.endsWith('/gone.ts'), 'no editor opened for a missing source');
    assert.equal(afterPath, beforePath, 'the active editor stays on the previous file');
    const message = await toasts();
    if (!/gone|not found|could not|missing|no longer/i.test(message)) defect('IDE-0013', 'Activating a problem whose source file no longer exists does nothing visible: no editor opens (correct) but no message explains it. Steps: run tsc on a file, delete it, click its problem. Expected: an error such as "gone.ts no longer exists". Actual: silent no-op. Source: src/app/(app)/workspace/page.tsx handleFileClick (`if (!res.ok) return;`, ~line 580) called from openProblem (~line 1420).');
    return { detail: 'LSP diagnostics (TS and Dart) are proven separately in scripts/desktop-ide-e2e.mjs' };
  });

  // ---------- IDE-0014 formatter ----------
  await runRow(driver, 'IDE-0014', 'Format runs the bundled Prettier on the active file only; unsupported input changes nothing', async () => {
    const before = await snapshot();
    const models = () => h.ev(`Object.fromEntries(monaco.editor.getModels().map((m) => [m.uri.path.split('/').pop(), m.getValue()]))`);
    // Start from an empty editor so the Monaco instance mounts on messy.ts.
    const tab = `[...document.querySelectorAll('div.min-w-max.cursor-pointer')][0]`;
    if (await h.ev(`!!(${tab})`)) {
      await h.click(tab, 'an editor tab', { button: 'right' });
      await h.click(h.button('Close All'), 'Close All');
      await driver.waitFor(`!document.querySelector('div.min-w-max.cursor-pointer')`, 'no editor tabs');
    }
    await h.showPanel('Explorer');
    await h.click(h.row('messy.ts'), 'messy.ts');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('messy.ts')`, 'messy.ts in the editor');
    await h.click(h.titled('Format Document with Prettier'), 'Format');
    await driver.waitFor(`(${h.editorJs})?.getModel().getValue() === 'const a = { a: 1 };\\n'`, 'Prettier output in the editor', 20000);
    assert.equal(await read('messy.ts'), files['messy.ts'], 'format edits the buffer, not the disk');
    await driver.press('s', PRIMARY);
    await untilDisk(async () => (await read('messy.ts')) === 'const a = { a: 1 };\n', 'formatted file saved');
    // Second file in the same editor: an unsupported type must change nothing anywhere.
    await h.click(h.row('data.unknownext'), 'data.unknownext');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('data.unknownext')`, 'unsupported file in the editor');
    await h.click(h.titled('Format Document with Prettier'), 'Format unsupported');
    await delay(2500);
    const unknownBuffer = await h.editorValue();
    const unknownChanged = unknownBuffer !== files['data.unknownext'];
    // Show messy.ts again: its buffer must still be the saved, formatted text.
    await h.click(h.row('messy.ts'), 'messy.ts again');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('messy.ts')`, 'messy.ts shown again');
    await delay(500);
    const messyBuffer = await h.editorValue();
    const after = { 'data.unknownext': unknownBuffer };
    const disk = await snapshot();
    const changed = Object.keys({ ...before, ...disk }).filter((name) => before[name] !== disk[name]);
    assert.deepEqual(changed, ['messy.ts'], `only the formatted file changed on disk (${changed.join(', ')})`);
    if (unknownChanged || messyBuffer !== 'const a = { a: 1 };\n') {
      defect('IDE-0014', `Format uses the file the editor was first mounted with, not the active file. Steps: open messy.ts, Format, save, open data.unknownext in the same editor, Format. Expected: data.unknownext unchanged (unsupported) and messy.ts untouched. Actual: data.unknownext buffer ${JSON.stringify(after['data.unknownext'])}; messy.ts buffer ${JSON.stringify(messyBuffer)} (now dirty, not on disk). Source: src/app/(app)/workspace/page.tsx onMount → editor.addAction('vibeforge.format') (~line 1925) closes over the mount-time activeFile: it posts activeFile.path and writes updateFileContent(activeFile.path, …), so the result lands in another file's buffer.`);
      throw new Error('Format on a second file wrote into the first file\'s buffer (see defect)');
    }
    return { detail: 'dev server Prettier; the packaged /api/workspace/format path is covered by desktop-packaged-smoke.mjs' };
  });

  // ---------- IDE-0016 workspace browser ----------
  await runRow(driver, 'IDE-0016', 'A local site renders in the workspace browser without the desktop bridge; closing it leaves the service running', async () => {
    await h.ensureChat();
    for (let attempt = 0; attempt < 3 && !(await h.ev(`!!document.querySelector('input[placeholder="https://example.com"]')`)); attempt++) {
      if (!(await h.ev(`!!(${h.button('Open browser')})`))) await h.click(`${h.pane}.querySelector('button[title="Agent menu"]')`, 'Agent menu');
      await delay(500);
      await h.click(h.button('Open browser'), 'Open browser');
      await delay(800);
    }
    await driver.waitFor(`!!document.querySelector('input[placeholder="https://example.com"]')`, 'address bar');
    await h.click(`document.querySelector('input[placeholder="https://example.com"]')`, 'address bar');
    await driver.replaceFocused(siteUrl);
    // A real Return key (keyDown carrying "\r") so the address form submits implicitly.
    await driver.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
    await driver.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    const guest = await driver.attach((target) => target.type === 'webview' || target.url.startsWith(siteUrl), 30000);
    await guest.send('Runtime.enable');
    await guest.waitFor(`document.readyState === 'complete' && document.getElementById('headline')?.textContent === 'VibeForge regression site'`, 'site rendered', 20000);
    assert.equal(await guest.evaluate('document.title'), 'bridge=undefined,require=undefined,process=undefined', 'no privileged bridge in the preview');
    const box = await driver.box('webview');
    assert.ok(box && box.width > 200 && box.height > 200, 'preview is visible');
    await driver.screenshot('ide-0016-browser');
    guest.close();
    await h.click(`[...document.querySelectorAll('div')].find((d) => d.innerText.trim() === 'Browser' && d.className.includes('cursor-pointer'))?.querySelector('button')`, 'close Browser tab');
    await driver.waitFor(`!document.querySelector('webview')`, 'preview closed');
    const status = await fetch(siteUrl).then((response) => response.status);
    assert.equal(status, 200, 'the user-owned service still answers');
  });

  // ---------- agent rows: fixture model, Agent mode, Auto ----------
  try {
    await h.ensureChat();
    await h.newAgent().catch(() => {});
    await h.chooseFixtureModel();
    await h.setMode('Agent');
    await h.setApproval('Auto');
  } catch (error) {
    console.log(`FAIL agent setup (fixture model, Agent mode, Auto): ${error.message}`);
    await driver.screenshot('fail-agent-setup').catch(() => {});
  }

  await runRow(driver, 'IDE-0004', 'Streamed content, tool start, tool result and final content arrive in order and stay in history after a reload', async () => {
    await driver.evaluate(`(() => {
      const marks = window.__vfMarks = {};
      const checks = { text: (t) => t.includes('Streaming text before the tool.'), start: (t) => /Running\\s*(?:sleep 1\\.5|Start-Sleep)/.test(t), result: (t) => t.includes('stream-tool-ok') && /Ran\\s*(?:Start-Sleep|sleep 1\\.5)/.test(t), partial: (t) => t.includes('Final answer after'), final: (t) => t.includes('the tool reported stream-tool-ok.') };
      // Each distinct visible stage of the final answer, with the time it first appeared.
      const stages = window.__vfStages = [];
      const observe = () => {
        const t = document.getElementById('agent-chat-pane-v2')?.innerText ?? '';
        for (const [k, f] of Object.entries(checks)) if (!marks[k] && f(t)) marks[k] = performance.now();
        const stage = /Final answer after[^\\n]*/.exec(t)?.[0];
        if (stage && stages.at(-1)?.text !== stage) stages.push({ text: stage, at: performance.now() });
      };
      window.__vfObserver?.disconnect();
      window.__vfObserver = new MutationObserver(observe);
      window.__vfObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
      return true;
    })()`);
    await h.send('WSR_STREAM show me streamed events');
    await h.waitIdle();
    const marks = await driver.evaluate('window.__vfMarks');
    for (const key of ['text', 'start', 'result', 'partial', 'final']) assert.ok(marks[key], `observed ${key}: ${JSON.stringify(marks)}\n${(await h.paneText()).slice(-1600)}`);
    assert.ok(marks.text < marks.start && marks.start < marks.result && marks.result <= marks.partial && marks.partial < marks.final, `order text < tool start < tool result <= partial < final: ${JSON.stringify(marks)}`);
    // Incremental streaming: at least three visible stages of the answer, each longer than the last, at increasing times
    // (the fixture sends four chunks 500 ms apart). A renderer that only showed the finished text would have one stage.
    const stages = await driver.evaluate('window.__vfStages');
    assert.ok(stages.length >= 3, `content arrived incrementally: ${JSON.stringify(stages)}`);
    for (let index = 1; index < stages.length; index++) {
      assert.ok(stages[index].text.startsWith(stages[index - 1].text.replace(/\s+$/, '')) && stages[index].at > stages[index - 1].at, `stages grow in order: ${JSON.stringify(stages)}`);
    }
    const reply = await h.lastAssistant();
    assert.equal(reply.status, 'completed');
    assert.equal(reply.mode, 'agent');
    const step = reply.steps.find((entry) => entry.toolName === 'run_command');
    assert.match(step.toolOutput, /stream-tool-ok/);
    await driver.send('Page.reload');
    await driver.waitFor(`location.pathname === '/workspace' && document.readyState === 'complete'`, 'reloaded', 60000);
    await h.ensureChat();
    await driver.waitFor(`${h.pane}.innerText.includes('the tool reported stream-tool-ok.') && /Ran\\s*(?:Start-Sleep|sleep 1\\.5)/.test(${h.pane}.innerText) && ${h.pane}.innerText.includes('WSR_STREAM')`, 'history after reload', 20000);
    const roles = (await h.store()).aiMessages.map((message) => message.role);
    assert.deepEqual(roles.slice(-2), ['user', 'assistant']);
    const stream = trace.filter((entry) => entry.scenario === 'STREAM');
    assert.ok(stream.every((entry) => entry.memory), 'memory bank in the system prompt');
    return { detail: `ms after send: text ${Math.round(marks.text)}, start ${Math.round(marks.start)}, result ${Math.round(marks.result)}, final ${Math.round(marks.final)}; ${stages.length} visible stages of the final answer` };
  });

  await runRow(driver, 'IDE-CHAT-ATTACH-0001', 'An image attached in the agent composer shows as a thumbnail under the sent prompt, and still does after a reload', async () => {
    // A real 32x32 PNG made here (no binary fixture checked in).
    const png = path.join(temp, 'attach-shot.png');
    const zlib = await import('node:zlib');
    const crc = (buffer) => { let c = ~0; for (const byte of buffer) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type), data]))); return Buffer.concat([head, data, tail]); };
    const header = Buffer.alloc(13); header.writeUInt32BE(32, 0); header.writeUInt32BE(32, 4); header[8] = 8; header[9] = 2;
    const rows = Buffer.concat(Array.from({ length: 32 }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 32 }, (_, x) => [x * 8, y * 8, 160]).flat())])));
    await fs.writeFile(png, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
    await h.newAgent();
    await driver.chooseFiles(() => h.click(`${h.pane}.querySelector('button[aria-label="Attach files"]')`, 'Attach files'), [png]);
    await driver.waitFor(`${h.pane}.innerText.includes('attach-shot.png')`, 'attachment in the composer', 20000);
    // A provider whose image support is not confirmed asks once for consent to send media.
    const consent = `[...${h.pane}.querySelectorAll('button')].find((b) => /allow|send anyway|consent/i.test(b.innerText) && b.getClientRects().length)`;
    if (await h.ev(`!!(${consent})`)) await h.click(consent, 'media consent');
    await h.send('WSR_ATTACH describe the picture');
    await h.waitIdle(120000);
    const thumbnail = `${h.pane}.querySelector('[data-message-attachments] img[data-attachment-thumbnail]')`;
    await driver.waitFor(`!!(${thumbnail})?.complete && (${thumbnail}).naturalWidth > 0`, 'thumbnail under the sent prompt', 20000);
    const before = await h.ev(`(${thumbnail}).getAttribute('src').slice(0, 40)`);
    assert.match(before, /^data:image\/jpeg;base64,/);
    await driver.send('Page.reload');
    await driver.waitFor(`location.pathname === '/workspace' && document.readyState === 'complete'`, 'reloaded', 60000);
    await h.ensureChat();
    await driver.waitFor(`${h.pane}.innerText.includes('WSR_ATTACH')`, 'chat history after reload', 30000);
    await driver.waitFor(`!!(${thumbnail})?.complete && (${thumbnail}).naturalWidth > 0`, 'thumbnail after reload', 20000);
    const prompt = (await h.store()).aiMessages.find((message) => message.role === 'user' && message.content.includes('WSR_ATTACH'));
    assert.ok(trace.some((entry) => entry.scenario === 'ATTACH' && entry.images >= 1), 'the image reached the provider as an image part');
    assert.equal(prompt?.attachments?.[0]?.name, 'attach-shot.png');
    assert.ok(prompt.attachments[0].thumbnail?.length < 24 * 1024 * 1.4, 'the stored thumbnail stays small');
    await driver.screenshot('ide-chat-attach-reload');
    return { detail: `thumbnail ${prompt.attachments[0].thumbnail?.length ?? 0} chars persisted with the chat` };
  });

  await runRow(driver, 'IDE-COMPOSER-OVERFLOW-0001', 'In a narrow agent pane the composer toolbar moves its controls into a "…" menu: approval mode, capability chip, add context and screenshot all work from there', async () => {
    await h.newAgent();
    await h.chooseFixtureModel();
    await h.setMode('Agent');
    const bar = `${h.pane}.querySelector('[data-composer-toolbar]')`;
    const more = `${bar}?.querySelector('[data-toolbar-overflow]')`;
    const menu = `document.querySelector('[data-composer-overflow]')`;
    const layout = () => h.ev(`(() => {
      const bar = ${bar}; const box = bar.getBoundingClientRect();
      const items = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({ name: el.getAttribute('aria-label') || el.innerText.trim().slice(0, 20), left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
      return { pane: ${h.pane}.getBoundingClientRect().width, overlaps: items.slice(1).flatMap((item, i) => item.left < items[i].right - 0.5 ? [items[i].name + ' / ' + item.name] : []), outside: items.filter((item) => item.right > box.right + 0.5 || item.left < box.left - 0.5).map((item) => item.name) };
    })()`);
    // Make the pane as narrow as it goes, with the mouse, as a user does.
    const wide = await layout();
    const edge = await h.ev(`(() => { const r = ${h.pane}.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
    await driver.drag(edge, { x: edge.x + 700, y: edge.y });
    await delay(600);
    const narrow = await layout();
    assert.ok(narrow.pane > 150, `the pane is still open (${Math.round(narrow.pane)} px)`);
    assert.ok(narrow.pane < wide.pane, `the pane got narrower (${Math.round(wide.pane)} -> ${Math.round(narrow.pane)} px)`);
    assert.deepEqual([narrow.overlaps, narrow.outside], [[], []], 'no toolbar control overlaps another or leaves the row');
    const openMenu = async () => {
      await driver.waitFor(`!!(${more})`, 'the "…" button', 10000);
      if (!(await h.ev(`!!${menu}`))) await h.click(more, 'More composer options');
      await driver.waitFor(`!!${menu}`, 'the "…" menu', 10000);
      await delay(250);
    };
    const closeMenu = async () => { for (let i = 0; i < 3 && await h.ev(`!!${menu}`); i++) { await driver.press('Escape'); await delay(300); } };
    await openMenu();
    const menuText = await h.ev(`${menu}.innerText.replace(/\\s+/g, ' ')`);
    await driver.screenshot('composer-overflow');
    const inMenu = (selector) => `${menu}?.querySelector(${JSON.stringify(selector)})`;

    // Approval mode: the other mode, seen in the menu and in the stored setting, then back.
    const approval = () => h.ev(`[...${menu}.querySelectorAll('[aria-label="Approval"] button')].find((b) => b.getAttribute('aria-pressed') === 'true')?.innerText.trim()`);
    assert.ok(await h.ev(`!!${inMenu('[aria-label="Approval"]')}`), `approval is in the menu (${menuText})`);
    const first = await approval();
    const other = first === 'Auto' ? 'Approve' : 'Auto';
    await h.click(h.button(other, menu), other);
    await driver.waitFor(`[...${menu}.querySelectorAll('[aria-label="Approval"] button')].find((b) => b.innerText.trim() === ${JSON.stringify(other)})?.getAttribute('aria-pressed') === 'true'`, 'approval mode changed', 5000);
    assert.equal((await h.store()).approvalMode, other === 'Auto' ? 'auto' : 'manual', 'the setting is stored');
    await h.click(h.button(first, menu), first);

    // Capability chip: opens its table from inside the menu.
    assert.ok(await h.ev(`!!${inMenu('[data-capability-badges]')}`), `the capability chip is in the menu (${menuText})`);
    await h.click(inMenu('[data-capability-badges]'), 'capability chip');
    await driver.waitFor(`[...document.querySelectorAll('[data-slot="popover-content"]')].some((p) => p !== ${menu} && p.innerText.includes(${JSON.stringify(FIXTURE_MODEL)}) && p.getClientRects().length)`, 'capability details', 10000);
    const details = await h.ev(`(() => { const r = [...document.querySelectorAll('[data-slot="popover-content"]')].find((p) => p !== ${menu} && p.innerText.includes(${JSON.stringify(FIXTURE_MODEL)})).getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; })()`);
    assert.ok(details, 'the capability details fit in the window');
    await driver.screenshot('composer-overflow-capabilities');
    await closeMenu();

    // Add context: "@" goes into the prompt and its list opens.
    await openMenu();
    await h.click(h.button('@ Add context', menu), 'Add context');
    await driver.waitFor(`(${h.input})?.value.endsWith('@') && document.activeElement === (${h.input})`, '"@" typed in the prompt', 5000);
    await driver.waitFor(`/SKILLS/i.test(document.body.innerText)`, 'context list', 5000);
    await driver.press('Escape');
    await h.click(h.input, 'prompt');
    await driver.replaceFocused('');

    // Screenshot: attached, and taken without the menu in the way.
    await openMenu();
    await h.click(h.button('Attach a screenshot', menu), 'Attach a screenshot');
    const shot = `${h.pane}.querySelector('[data-attachment="image"]')`;
    await driver.waitFor(`!!(${shot})`, 'screenshot attached', 20000);
    const after = await layout();
    assert.deepEqual([after.overlaps, after.outside], [[], []], 'still no overlap with an attachment');
    await driver.screenshot('composer-overflow-attached');
    await h.ev(`(${shot}).querySelector('button[aria-label^="Remove"]')?.click()`);
    await driver.waitFor(`!(${shot})`, 'attachment removed', 5000);
    // Back to the old width for the rows that follow.
    const now = await h.ev(`(() => { const r = ${h.pane}.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
    await driver.drag(now, { x: now.x - (wide.pane - narrow.pane), y: now.y });
    return { detail: `pane ${Math.round(wide.pane)} -> ${Math.round(narrow.pane)} px; menu: ${menuText}; approval ${first} -> ${other} -> ${first}` };
  });

  await runRow(driver, 'IDE-0006', 'Ask mode reads, while the edit and the command are refused with a visible Blocked reason and no side effect', async () => {
    await h.newAgent();
    await h.setMode('Ask');
    const before = await snapshot();
    const statusBefore = git(projectA, 'status', '--porcelain');
    await h.send('WSR_ASK what does ask.ts export?');
    await h.waitIdle();
    await driver.waitFor(`${h.pane}.innerText.includes('Ask answered from ask.ts')`, 'Ask answer');
    const text = await h.paneText();
    assert.match(text, /Blocked: edit_file is disabled in ask mode\./, 'edit refusal visible');
    assert.match(text, /ask\.ts\s*Blocked/, 'edit card labelled Blocked');
    const reply = await h.lastAssistant();
    const byName = Object.fromEntries(reply.steps.filter((s) => s.type === 'tool_call').map((s) => [s.toolName, s]));
    assert.ok(!byName.read_file.isError && byName.read_file.toolOutput.includes("'unchanged'"), 'read succeeded');
    assert.equal(byName.edit_file.toolOutput, 'Blocked: edit_file is disabled in ask mode.');
    assert.equal(byName.run_command.toolOutput, 'Blocked: run_command is disabled in ask mode.');
    // The command card shows Failed; its expanded output names the mode.
    await h.click(`[...${h.pane}.querySelectorAll('button')].find((b) => b.innerText.includes('printf ran > ask-ran.txt'))`, 'command card');
    await driver.waitFor(`${h.pane}.innerText.includes('Blocked: run_command is disabled in ask mode.')`, 'command refusal visible');
    assert.deepEqual(await snapshot(), before, 'no file changed');
    assert.ok(!(await exists('ask-ran.txt')));
    assert.equal(git(projectA, 'status', '--porcelain'), statusBefore, 'Git state unchanged by the Ask turn');
    assert.ok(trace.filter((entry) => entry.scenario === 'ASK').every((entry) => entry.mode === 'ASK'));
    await driver.screenshot('ide-0006-ask');
  });

  await runRow(driver, 'IDE-0005', 'Plan writes a draft; the edited draft survives a chat switch and its exact text reaches Build', async () => {
    await h.newAgent();
    await h.setMode('Plan');
    await h.send('WSR_PLAN plan the planValue change');
    await h.waitIdle();
    await driver.waitFor(`document.querySelector('textarea[aria-label="Plan draft"]')?.value.includes('PLAN_VALUE=original-value')`, 'plan draft', 15000);
    assert.ok(!(await exists('plan-must-not-write.txt')), 'Plan mode did not write');
    assert.match(await h.paneText(), /Blocked: write_file is disabled in plan mode\./);
    const edited = '## Plan (edited)\n1. Set planValue in plan.ts.\n\nPLAN_VALUE=edited-draft-value\nWSR_EDITED_NOTE keep unrelated lines.';
    await h.click(`document.querySelector('textarea[aria-label="Plan draft"]')`, 'plan draft');
    await driver.replaceFocused(edited);
    await driver.waitFor(`document.querySelector('textarea[aria-label="Plan draft"]')?.value === ${JSON.stringify(edited)}`, 'draft edited');
    await h.newAgent();
    const leaked = await h.ev(`document.querySelector('textarea[aria-label="Plan draft"]')?.value ?? ''`);
    if (leaked) defect('IDE-0005', `The plan draft of one agent chat stays visible in a new chat (${JSON.stringify(leaked.slice(0, 40))}).`);
    await h.selectSession('WSR_PLAN');
    let recovered = await h.ev(`document.querySelector('textarea[aria-label="Plan draft"]')?.value ?? ''`);
    if (recovered !== edited) {
      defect('IDE-0005', `Switching to another agent chat and back loses the edited plan draft. Steps: Plan mode, get a draft, edit it, New agent (+), select the plan chat tab. Expected the edited draft; actual ${JSON.stringify(recovered.slice(0, 60))}. Likely source: src/stores/workspace.store.ts newChatSession/loadChatSession (planDraft reset to '' ~line 256, saved per session ~line 274).`);
      throw new Error('edited plan draft not recovered after switching chats');
    }
    await h.click(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Build' && b.closest('div.rounded-xl')?.querySelector('textarea[aria-label="Plan draft"]'))`, 'Build');
    await h.waitIdle();
    await untilDisk(async () => (await read('plan.ts')) === "export const planValue = 'edited-draft-value';\n", 'Build applied the edited plan');
    const build = trace.find((entry) => entry.scenario === 'BUILD' && entry.iteration === 0);
    assert.equal(build.mode, 'AGENT', 'Build runs in Agent mode');
    assert.ok(build.prompt.endsWith(edited), 'the exact edited draft reached Build');
    assert.ok(!build.prompt.includes('original-value'));
    recovered = await h.ev(`document.querySelector('textarea[aria-label="Plan draft"]')?.value ?? ''`);
    assert.equal(recovered, '', 'the draft is consumed by Build');
    git(projectA, 'checkout', '-q', '--', 'plan.ts');
  });

  await runRow(driver, 'IDE-0007', 'Approve mode: nothing is written before Allow; Allow applies exactly the shown edit, Skip writes nothing; the review diff matches', async () => {
    await h.newAgent();
    await h.setMode('Agent');
    await h.setApproval('Approve');
    const unrelated = await read('unrelated.ts');
    await h.send('WSR_MANUAL change the status and add a file');
    await driver.waitFor(`[...${h.pane}.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Allow')`, 'approval request', 20000);
    await driver.waitFor(`${h.pane}.innerText.includes('Awaiting approval')`, 'awaiting label');
    assert.equal(await read('approve.ts'), files['approve.ts'], 'nothing written before approval');
    assert.ok(!(await exists('manual-skip.ts')));
    const preview = await h.paneText();
    assert.match(preview, /-\s*status = "before"/);
    assert.match(preview, /\+\s*status = "approved"/);
    await driver.screenshot('ide-0007-awaiting');
    await h.click(h.button('Allow', h.pane), 'Allow');
    await untilDisk(async () => (await read('approve.ts')) === files['approve.ts'].replace('status = "before"', 'status = "approved"'), 'approved edit written');
    await driver.waitFor(`[...${h.pane}.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Skip') && ${h.pane}.innerText.includes('manual-skip.ts')`, 'second approval', 20000);
    await h.click(h.button('Skip', h.pane), 'Skip');
    await h.waitIdle();
    await driver.waitFor(`${h.pane}.innerText.includes('Manual run finished after Allow and Skip.')`, 'final answer');
    assert.ok(!(await exists('manual-skip.ts')), 'skipped file never written');
    assert.equal(await read('approve.ts'), '// approval fixture\nexport const status = "approved";\nexport const untouched = 1;\n', 'exact bytes');
    assert.equal(await read('unrelated.ts'), unrelated, 'unrelated file stable');
    const toolResults = trace.find((entry) => entry.scenario === 'MANUAL' && entry.iteration === 1)?.results.join('\n') ?? '';
    assert.match(toolResults, /Skipped by the user/);
    // Review: the edited card opens the exact before/after diff.
    await h.click(`[...${h.pane}.querySelectorAll('button')].find((b) => b.innerText.includes('approve.ts') && b.innerText.includes('Edited'))`, 'edited card');
    await driver.waitFor(`(monaco.editor.getDiffEditors?.() ?? []).some((d) => d.getContainerDomNode()?.getClientRects().length && d.getModel()?.modified.getValue().includes('"approved"'))`, 'review diff', 15000);
    const diff = (await h.diffModels()).find((model) => model.modified.includes('"approved"'));
    assert.equal(diff.original, files['approve.ts']);
    assert.equal(diff.modified, await read('approve.ts'));
    await driver.screenshot('ide-0007-review');
    await h.setApproval('Auto');
    git(projectA, 'checkout', '-q', '--', 'approve.ts');
  });

  await runRow(driver, 'IDE-0008', 'Stop closes the stream; the partial reply stays; switching chats mid-stream keeps late content out of every session', async () => {
    await h.newAgent();
    await h.send('WSR_STOP slow reply');
    await driver.waitFor(`${h.pane}.innerText.includes('STOP partial words.')`, 'partial content', 15000);
    const started = Date.now();
    await h.click(h.stopButton, 'Stop');
    await h.waitIdle(10000);
    const stop = trace.find((entry) => entry.scenario === 'STOP');
    await untilDisk(async () => stop.closed, 'provider stream closed', 5000);
    const stoppedAfter = stop.closed - started;
    await delay(4500);
    const reply = await h.lastAssistant();
    assert.equal(reply.status, 'stopped');
    assert.match(reply.content, /STOP partial words\./);
    assert.ok(!(await h.paneText()).includes('STOP_LATE_CONTENT') && !JSON.stringify(await h.store()).includes('STOP_LATE_CONTENT'), 'no late content');
    // Switch chats while streaming.
    await h.newAgent();
    await h.send('WSR_SWITCH slow reply');
    await driver.waitFor(`${h.pane}.innerText.includes('SWITCH partial words.')`, 'switch partial content', 15000);
    await h.newAgent();
    const sw = trace.find((entry) => entry.scenario === 'SWITCH');
    await untilDisk(async () => sw.closed, 'switch stream closed', 5000);
    await delay(4500);
    assert.ok(!(await h.messagesText()).includes('SWITCH'), 'the new chat shows nothing from the old stream');
    await h.selectSession('WSR_SWITCH');
    await driver.waitFor(`${h.pane}.innerText.includes('SWITCH partial words.')`, 'partial kept in the original chat');
    assert.ok(!(await h.paneText()).includes('SWITCH_LATE_CONTENT'));
    const switched = (await h.store()).aiMessages.findLast((message) => message.role === 'assistant');
    assert.equal(switched.status, 'stopped');
    return { detail: `provider disconnected ${stoppedAfter} ms after Stop` };
  });

  await runRow(driver, 'IDE-0009', 'Stop during an agent command kills it before its marker deadline, leaves no process, and records no success', async () => {
    await h.newAgent();
    await h.send('WSR_PROC run the slow command');
    await driver.waitFor(`/Running\\s*sleep 7\\.31/.test(${h.pane}.innerText)`, 'command running', 20000);
    const started = Date.now();
    await untilDisk(async () => processes(PROC_SLEEP).length > 0, 'sleep process exists', 5000);
    await h.click(h.stopButton, 'Stop');
    await h.waitIdle(10000);
    await delay(Math.max(0, 9000 - (Date.now() - started)));
    assert.ok(!(await exists('proc-marker.txt')), 'marker never written');
    assert.deepEqual(processes(PROC_SLEEP), [], 'no orphan command process');
    const reply = await h.lastAssistant();
    assert.equal(reply.status, 'stopped');
    const step = reply.steps.find((entry) => entry.toolName === 'run_command');
    assert.ok(!step.toolOutput || step.isError, `no successful tool result recorded (${JSON.stringify(step.toolOutput)})`);
    assert.match(await h.paneText(), /Stopped\s*sleep 7\.31/, 'the command card says Stopped');
    assert.ok(!trace.some((entry) => entry.scenario === 'PROC' && entry.iteration > 0), 'the model never received a tool result');
    await h.showBottom('Problems');
    await h.click(h.titled('Views and more actions'), 'more views');
    await h.click(h.button('Agent Logs'), 'Agent Logs');
    const summary = `[...document.querySelectorAll('details summary')].find((s) => s.innerText.includes('WSR_PROC'))`;
    await driver.waitFor(`(${summary})?.innerText.startsWith('stopped')`, 'Agent Logs lists the run as stopped');
    await h.click(summary, 'expand the stopped run');
    await driver.waitFor(`(${summary})?.parentElement.innerText.includes('sleep 7.31')`, 'run_command entry in the log');
    const log = await h.ev(`(${summary}).parentElement.innerText`);
    assert.match(log, /run_command\s*Started/, `log entry: ${log}`);
    assert.ok(!/Finished/.test(log), `Agent Logs claims the command finished: ${log}`);
    await driver.screenshot('ide-0009-stopped');
  });

  await runRow(driver, 'IDE-0018', 'Project memory reaches every agent turn; an interrupted reply resumes the same prompt in the same mode without touching files', async () => {
    assert.ok(trace.filter((entry) => entry.root === projectA).every((entry) => entry.memory), 'every alpha request carried the memory bank');
    await h.newAgent();
    const before = await snapshot();
    await h.send('WSR_INTERRUPT answer slowly');
    await driver.waitFor(`${h.pane}.innerText.includes('INTERRUPT partial words.')`, 'interrupt partial', 15000);
    await driver.send('Page.reload');
    await driver.waitFor(`location.pathname === '/workspace' && document.readyState === 'complete'`, 'reloaded', 60000);
    await h.ensureChat();
    try {
      await driver.waitFor(`${h.pane}.innerText.includes('Task Interrupted') && ${h.pane}.innerText.includes('WSR_INTERRUPT answer slowly')`, 'interrupted banner', 20000);
    } catch (error) {
      const last = await h.lastAssistant();
      defect('IDE-0018', `After the window reloads during a streamed reply, no "Task Interrupted" banner (Resume Task) appears, so the interrupted prompt cannot be resumed. Persisted reply after reload: status=${JSON.stringify(last?.status)}, content=${JSON.stringify(last?.content?.slice(0, 40))}, steps=${last?.steps?.length ?? 0}. Expected the banner. Cause: when the page unloads, the stream fetch rejects without controller.signal.aborted, so runAgent's catch/finally (src/app/(app)/workspace/page.tsx ~lines 725 and 899-915) persists status 'failed' before unload; the mount effect (~line 298) only treats status 'running' as interrupted.`);
      throw error;
    }
    await driver.screenshot('ide-0018-interrupted');
    await h.click(h.button('Resume Task', h.pane), 'Resume Task');
    // Late in a full run the dev server answers a turn slowly (IDE-0004 records ~50 s to the first text): allow for it.
    try {
      await h.waitIdle(120000);
      await driver.waitFor(`${h.pane}.innerText.includes('Resumed answer for the interrupted prompt.')`, 'resumed answer', 30000);
    } catch (error) {
      const last = await h.lastAssistant();
      throw new Error(`${error.message}; provider calls for the prompt: ${trace.filter((entry) => entry.scenario === 'INTERRUPT').length}; last reply status=${JSON.stringify(last?.status)} content=${JSON.stringify(last?.content?.slice(0, 80))}`);
    }
    const runs = trace.filter((entry) => entry.scenario === 'INTERRUPT');
    assert.equal(runs.length, 2);
    assert.ok(runs[0].closed, 'the interrupted provider stream was closed');
    assert.equal(runs[1].prompt, runs[0].prompt, 'same prompt');
    assert.equal(runs[1].mode, runs[0].mode, 'same mode');
    assert.ok(runs[1].memory, 'memory available to the resumed run');
    const messages = (await h.store()).aiMessages;
    // A new agent chat opens with the static greeting; count only the replies to the interrupted prompt.
    const prompt = messages.findIndex((message) => message.role === 'user' && message.content.includes('WSR_INTERRUPT'));
    assert.ok(prompt >= 0 && messages.filter((message) => message.role === 'user').length === 1, 'one prompt, sent once');
    assert.equal(messages.slice(prompt + 1).filter((message) => message.role === 'assistant').length, 1, 'the interrupted reply was replaced, not duplicated');
    assert.equal(messages.at(-1).status, 'completed');
    assert.deepEqual(await snapshot(), before, 'no file changed');
  });

  async function openFolderFromPalette() {
    await driver.press('p', PRIMARY | 8 /* Shift */);
    await driver.waitFor(`document.activeElement === document.querySelector('[cmdk-input]')`, 'command palette');
    await driver.type('Open Folder');
    await driver.waitFor(`document.querySelector('[cmdk-item][data-selected=true]')?.innerText.trim().startsWith('Open Folder')`, 'Open Folder highlighted');
    await driver.press('Enter');
    await driver.waitFor(`!!(${h.button('Open project')})`, 'project home');
    // The closing palette's overlay would take the next click.
    await driver.waitFor(`!document.querySelector('[cmdk-input], [data-slot=dialog-overlay]')`, 'palette closed');
    await delay(300);
  }
  await runRow(driver, 'IDE-0002', 'Switching to another project shows only its files and root; the unsaved edit of the first project is recoverable', async () => {
    await h.showPanel('Explorer');
    await h.click(h.row('fixture.ts'), 'fixture.ts');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('fixture.ts')`, 'fixture.ts open');
    const point = await h.at(`(${h.editorJs})?.getDomNode()?.querySelector('.view-lines')`, 'editor text');
    await driver.click(point);
    await driver.press('ArrowDown', PRIMARY);
    await driver.type('// unsaved-alpha-edit\n');
    await driver.waitFor(`(${h.editorJs})?.getModel().getValue().includes('unsaved-alpha-edit')`, 'unsaved edit');
    // Open Folder → project home → Open project (native picker answered with beta).
    await openFolderFromPalette();
    await driver.answerNextOpenDialog([projectB]);
    await h.click(h.button('Open project'), 'Open project');
    try {
      await driver.waitFor(`${h.bodyHas('b-only.txt')}`, 'beta explorer', 20000);
    } catch (error) {
      const asked = await driver.lastOpenDialogOptions().catch((e) => `main unavailable: ${e.message}`);
      const state = await h.ev(`({ home: document.body.innerText.includes('Open project'), bridge: typeof window.vibeforgeDesktop?.openFolder, url: location.pathname })`);
      throw new Error(`${error.message}; dialog options seen by main: ${JSON.stringify(asked)}; page: ${JSON.stringify(state)}`);
    }
    await delay(800);
    const leak = await h.ev(`({ tree: document.body.innerText.includes('unrelated.ts'), tabs: [...document.querySelectorAll('div.min-w-max.cursor-pointer span')].map((s) => s.innerText.trim()).filter((t) => /\\.(ts|md|txt)$/.test(t)), editor: (${h.editorJs})?.getModel().uri.path ?? '' })`);
    assert.ok(!leak.tree, 'alpha files are not in the beta explorer');
    const leaked = leak.tabs.includes('fixture.ts') || /project-alpha[\\/]/.test(leak.editor);
    if (leaked) defect('IDE-0002', `After switching from project-alpha to project-beta, the editor still shows alpha's tabs (${leak.tabs.join(', ')}; active model ${leak.editor}). Expected: beta opens with its own editor state. Source: src/app/(app)/workspace/page.tsx — openFiles (workspace.store) are not scoped to projectPath when openFolder changes.`);
    // WSR_NO_CHAT=1 skips the agent turn: with NocoDB connected, every chat turn records an agent run there.
    if (!process.env.WSR_NO_CHAT) {
      await h.ensureChat();
      await h.newAgent();
      await h.send('WSR_ROOT which project is this?');
      await h.waitIdle();
      const rootCall = trace.findLast((entry) => entry.scenario === 'ROOT');
      assert.equal(rootCall.root, projectB, 'the agent works in the beta root');
      assert.equal(rootCall.memory, false, 'alpha memory does not leak into beta');
    }
    await driver.screenshot('ide-0002-beta');
    // Back to alpha: the unsaved edit must still be recoverable.
    await openFolderFromPalette();
    await driver.answerNextOpenDialog([projectA]);
    await h.click(h.button('Open project'), 'Open project');
    await driver.waitFor(`${h.bodyHas('unrelated.ts')}`, 'alpha explorer', 20000);
    assert.equal(await read('fixture.ts'), files['fixture.ts'], 'nothing saved to disk by switching');
    const tabOpen = await h.ev(`[...document.querySelectorAll('div.min-w-max.cursor-pointer span')].some((s) => s.innerText.trim() === 'fixture.ts')`);
    if (tabOpen) await h.click(`[...document.querySelectorAll('div.min-w-max.cursor-pointer')].find((d) => d.querySelector('span')?.innerText.trim() === 'fixture.ts')`, 'fixture.ts tab');
    else await h.click(h.row('fixture.ts'), 'fixture.ts row');
    await driver.waitFor(`(${h.editorJs})?.getModel().uri.path.endsWith('fixture.ts')`, 'fixture.ts back');
    const value = await h.editorValue();
    if (!value.includes('unsaved-alpha-edit')) {
      defect('IDE-0002', 'The unsaved edit in project-alpha is lost after switching to project-beta and back (no recovery prompt, no dirty tab).');
      throw new Error('unsaved edit not recoverable after a project switch');
    }
    await driver.screenshot('ide-0002-alpha-again');
    if (leaked) throw new Error(`editor leakage: project-beta opened with project-alpha's tab(s) ${leak.tabs.join(', ')} and active model ${leak.editor} (agent root, memory, explorer and the unsaved edit were correct)`);
    return { detail: 'beta opened with no alpha tabs; agent root and memory scoped to beta; alpha unsaved edit recoverable' };
  });
} catch (error) {
  results.push({ id: 'LAUNCH', journey: 'launch or setup outside a row', status: 'fail', detail: error.message.split('\n')[0] });
  console.log('FAIL launch or setup:', error);
} finally {
  await driver?.close().catch(() => {});
}

let taskPlay;
// Unique names: records an interrupted run left in the isolated store are never opened instead of these.
const TASK_PROJECT = `WSR task project ${randomUUID().slice(0, 6)}`;
const TASK_TITLE = `WSR_TASKPLAY write the marker ${randomUUID().slice(0, 6)}`;
// =====================================================================================================================
// Launch 2 — restart with the same profile: provider from persisted settings, memory, sessions
// =====================================================================================================================
driver = undefined;
try {
  driver = await launchWorkspace({ project: projectA, profile, shots: shotsRoot && path.join(shotsRoot, 'launch-2') });
  await driver.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const h = helpers(driver);
  await runRow(driver, 'IDE-0003', 'After a restart the local fixture provider tests by its exact name and completes a streamed exchange from persisted settings', async () => {
    const nocodb = await h.ev(`fetch('/api/system/nocodb').then((r) => r.json())`);
    await driver.open('/providers', h.bodyHas(FIXTURE_NAME), 'providers page');
    await h.click(`[...document.querySelectorAll('tr')].find((tr) => tr.innerText.includes(${JSON.stringify(FIXTURE_NAME)}))?.querySelector('button[title="Test Connection"]')`, 'Test Connection');
    await driver.waitFor(`(document.querySelector('[data-sonner-toaster]')?.innerText ?? '').includes(${JSON.stringify(`${FIXTURE_NAME}: Connection successful`)})`, 'exact display name in the test result', 15000);
    await h.openWorkspace(projectA);
    await h.ensureChat();
    await h.newAgent();
    await h.chooseFixtureModel();
    await h.setMode('Agent');
    await h.send('WSR_ROOT after restart');
    await h.waitIdle();
    await driver.waitFor(`${h.pane}.innerText.includes('Root reply from the fixture.')`, 'streamed reply after restart');
    const call = trace.findLast((entry) => entry.scenario === 'ROOT');
    assert.equal(call.root, projectA);
    assert.ok(call.memory, 'memory bank loaded again after the restart (IDE-0018 reload)');
    await h.click(`${h.pane}.querySelector('button[title="Agent history"]')`, 'Agent history');
    await driver.waitFor(`[...document.querySelectorAll('button')].some((b) => b.innerText.includes('WSR_STREAM'))`, 'earlier sessions listed after restart');
    await driver.press('Escape');
    return {
      status: nocodb.configured ? 'partial' : 'pass',
      detail: nocodb.configured
        ? 'BLOCKED part: the shared dev server has NocoDB configured and reachable, so "NocoDB disconnected" cannot be produced without restarting it, and Save Provider would create a record in that NocoDB base; the fixture was saved to the local provider file instead. Test Connection (exact name), streamed exchange and restart verified.'
        : 'NocoDB off: Test Connection, streamed exchange and restart verified (provider saved to the local file by the script).',
    };
  });

  // IDE-0017 part 1: a saved task in the isolated server's local task store (SQLite in its throwaway data folder) is
  // played from the Tasks page; the fixture agent writes a file; the task has no acceptance criteria, so it
  // ends in Review with the report. Part 2 rereads it
  // after the next restart (Launch 3).
  if (!onlyRows || onlyRows.has('IDE-0017')) {
    try {
      const storage = await h.ev(`fetch('/api/system/storage').then((r) => r.ok ? r.json() : null).catch(() => null)`);
      await h.openWorkspace(projectA);
      await h.ensureChat();
      await h.chooseFixtureModel();
      await h.setMode('Agent');
      const post = (url, body) => h.ev(`fetch(${JSON.stringify(url)}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json() }))`);
      const project = await post('/api/projects', { name: TASK_PROJECT, local_path: projectA, status: 'active' });
      assert.equal(project.status, 201, `project saved: ${JSON.stringify(project.body).slice(0, 200)}`);
      const task = await post('/api/tasks', { title: TASK_TITLE, project_id: project.body.Id, status: 'todo', priority: 'medium', type: 'feature' });
      assert.equal(task.status, 201, `task saved: ${JSON.stringify(task.body).slice(0, 200)}`);
      const taskId = task.body.Id;
      taskPlay = { taskId, projectId: project.body.Id };
      // The Tasks page lists the chosen project: open it from Projects, as a user does.
      await driver.open('/projects', h.bodyHas(TASK_PROJECT), 'projects page', 60000);
      await h.click(`[...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === 'Open' && b.getClientRects().length).find((b) => { for (let el = b, i = 0; el && i < 8; el = el.parentElement, i++) if (el.innerText.includes(${JSON.stringify(TASK_PROJECT)})) return true; return false; })`, 'Open WSR task project');
      await driver.waitFor(`location.pathname === '/workspace'`, 'workspace for the task project', 20000);
      await driver.open('/tasks', h.bodyHas(TASK_TITLE), 'tasks page', 60000);
      await h.click(`[...document.querySelectorAll('button[title="Play Task in Workspace"]')].find((b) => b.closest('div')?.parentElement?.innerText.includes(${JSON.stringify(TASK_TITLE)}))`, 'Play Task in Workspace');
      await driver.waitFor(`location.pathname === '/workspace'`, 'workspace opened by Play', 20000);
      const states = [];
      const started = Date.now();
      let record;
      while (Date.now() - started < 90000) {
        record = await h.ev(`fetch('/api/tasks/${taskId}').then((r) => r.json())`);
        if (states.at(-1) !== record.status) states.push(record.status);
        if (record.status === 'review') break;
        await delay(400);
      }
      if (record.status !== 'review') {
        await driver.screenshot('fail-ide-0017-play');
        throw new Error(`task states seen: ${states.join(' -> ')}; chat: ${(await h.paneText()).slice(-200).replace(/\s+/g, ' ')}; store: ${JSON.stringify(await h.ev(`({ handOff: sessionStorage.getItem('vibeforge.play-task'), url: location.href })`))}; provider calls: ${trace.filter((entry) => entry.scenario === 'TASKPLAY').length}`);
      }
      assert.ok(states.includes('in_progress'), `the task was active while the agent worked (${states.join(' -> ')})`);
      assert.equal(await read('task-played.txt'), 'played by the task\n', 'the agent tool action ran in the project');
      assert.match(String(record.related_docs ?? ''), /Task finished: wrote task-played.txt/, 'the report is saved on the task');
      await driver.screenshot('ide-0017-played');
      taskPlay = { taskId, projectId: project.body.Id, states, storage: storage?.mode ?? 'local' };
      await fs.rm(path.join(projectA, 'task-played.txt'), { force: true });
    } catch (error) {
      taskPlay = { ...taskPlay, error: error.message.split('\n')[0] };
    }
  }
} catch (error) {
  results.push({ id: 'LAUNCH', journey: 'launch or setup outside a row', status: 'fail', detail: error.message.split('\n')[0] });
  console.log('FAIL launch or setup:', error);
} finally {
  await driver?.close().catch(() => {});
}

// =====================================================================================================================
// Launch 3 — IDE-0019 task service disconnected, simulated at the renderer boundary (DevTools Fetch)
// =====================================================================================================================
driver = undefined;
try {
  driver = await launchWorkspace({ project: projectC, shots: shotsRoot && path.join(shotsRoot, 'launch-3') });
  await driver.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const h = helpers(driver);
  let serviceUp = false;
  const PROJECT = 77;
  const t = new Date(Date.now() - 3_600_000).toISOString();
  const restored = {
    projects: [{ Id: PROJECT, name: 'Restored fixture project', status: 'active', local_path: projectC, CreatedAt: t, UpdatedAt: t }],
    tasks: [
      { Id: 901, project_id: PROJECT, title: 'Fixture task one', status: 'todo', priority: 'medium', type: 'feature', CreatedAt: t, UpdatedAt: t },
      { Id: 902, project_id: PROJECT, title: 'Fixture task two', status: 'backlog', priority: 'low', type: 'chore', CreatedAt: t, UpdatedAt: t },
    ],
  };
  const list = (items) => ({ list: items, pageInfo: { totalRows: items.length, page: 1, pageSize: 100, isFirstPage: true, isLastPage: true } });
  const answer = (method, url) => {
    const { pathname } = new URL(url);
    if (pathname === '/api/system/nocodb') return serviceUp ? { configured: true, reachable: true, missing: [], baseUrl: 'http://127.0.0.1:1', baseId: 'pfixture' } : { configured: false, reachable: false, missing: ['NOCODB_BASE_URL', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN'], baseUrl: '' };
    if (method !== 'GET') return undefined;
    const match = pathname.match(/^\/api\/(projects|tasks|schedules|plans|logs|agents)(?:\/(\d+))?(\/records)?$/);
    if (!match) return undefined;
    const [, table, id, records] = match;
    if (records) return { counts: { tasks: serviceUp ? 2 : 0, schedules: 0 } };
    const items = serviceUp ? restored[table] ?? [] : [];
    if (id) return items.find((item) => item.Id === Number(id)) ?? null;
    return list(items);
  };
  // IDE-0017 part 2: after the restart the same record reads back in Review, once, with no duplicate task.
  await runRow(driver, 'IDE-0017', 'Play a saved task: active, agent tool action, in Review with the report (it has no acceptance criteria); after a restart the record reads back once', async () => {
    if (!taskPlay) throw new Error('part 1 (Launch 2) did not run');
    if (taskPlay.error) {
      if (taskPlay.taskId) await h.ev(`Promise.all([fetch('/api/tasks/${taskPlay.taskId}', { method: 'DELETE' })]).then(() => fetch('/api/projects/${taskPlay.projectId}', { method: 'DELETE' })).then((r) => r.status)`).catch(() => {});
      throw new Error(`part 1: ${taskPlay.error}`);
    }
    const again = await h.ev(`fetch('/api/tasks/${taskPlay.taskId}').then((r) => r.json())`);
    assert.equal(again.status, 'review', 'still in Review after the restart');
    assert.match(String(again.related_docs ?? ''), /Task finished/, 'report kept');
    const all = await h.ev(`fetch('/api/tasks?project_id=${taskPlay.projectId}&limit=100').then((r) => r.json())`);
    const same = (all.list ?? []).filter((entry) => entry.title === TASK_TITLE);
    assert.equal(same.length, 1, `exactly one record (${same.length})`);
    await h.ev(`fetch('/api/tasks/${taskPlay.taskId}', { method: 'DELETE' }).then((r) => r.status)`);
    await h.ev(`fetch('/api/projects/${taskPlay.projectId}', { method: 'DELETE' }).then((r) => r.status)`);
    return { detail: `local task store of the isolated server (${taskPlay.storage}); states ${taskPlay.states.join(' -> ')}; tool action wrote task-played.txt; report saved; after restart 1 record, in Review; fixture task and project deleted` };
  });

  const intercepted = [];
  await driver.page.send('Fetch.enable', { patterns: [{ urlPattern: '*127.0.0.1:3456/api/*', requestStage: 'Request' }] });
  driver.page.listeners.push({ method: 'Fetch.requestPaused', handle: ({ requestId, request }) => {
    const body = answer(request.method, request.url);
    if (body === undefined) { driver.page.send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
    intercepted.push(`${request.method} ${new URL(request.url).pathname}`);
    const status = body === null ? 404 : 200;
    driver.page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body ?? { error: 'Not found' })).toString('base64') }).catch(() => {});
  } });
  await runRow(driver, 'IDE-0019', 'Simulated disconnected task service: the workspace opens with honest task states; restoring a local test service makes the task flow reachable', async () => {
    await h.openWorkspace(projectC);
    await driver.waitFor(`/Storage: Local/.test(document.body.innerText)`, 'footer says Storage: Local', 20000);
    await h.showPanel('Tasks');
    await driver.waitFor(h.bodyHas('Save this folder on the Projects page to attach tasks.'), 'honest task state for an unsaved folder');
    await driver.open('/projects', `location.pathname === '/projects' && !document.querySelector('.animate-spin')`, 'projects page');
    await delay(800);
    const projectsText = await h.ev('document.body.innerText');
    assert.ok(!projectsText.includes('Restored fixture project'), 'no fake projects while disconnected');
    await driver.screenshot('ide-0019-disconnected');
    // Restore the (fixture) service and use the existing project → workspace → task flow.
    serviceUp = true;
    await driver.open('/projects', h.bodyHas('Restored fixture project'), 'restored projects', );
    await h.click(`[...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === 'Open' && b.getClientRects().length).find((b) => { for (let el = b, i = 0; el && i < 8; el = el.parentElement, i++) if (el.innerText.includes('Restored fixture project')) return true; return false; })`, 'Open project in workspace');
    await driver.waitFor(`location.pathname === '/workspace' && ${h.bodyHas('offline.md')}`, 'workspace for the restored project', 20000);
    await driver.waitFor(`/Storage: NocoDB/.test(document.body.innerText)`, 'footer says Storage: NocoDB', 20000);
    await h.showPanel('Tasks');
    await driver.waitFor(`${h.bodyHas('Fixture task one')} && ${h.bodyHas('Fixture task two')}`, 'tasks listed', 20000);
    const playable = await h.ev(`document.querySelectorAll('button[title="Play task"]').length`);
    assert.equal(playable, 2, 'both open tasks can be played');
    await driver.screenshot('ide-0019-restored');
    assert.ok(intercepted.some((line) => line.startsWith('GET /api/tasks')), 'the task list came from the restored fixture service');
    return { status: 'partial', detail: 'renderer-boundary simulation (DevTools Fetch answers /api/system/nocodb, projects, tasks); the shared dev server itself has NocoDB connected and was not restarted. Play itself: desktop-side-effects-e2e.mjs.' };
  });
} catch (error) {
  results.push({ id: 'LAUNCH', journey: 'launch or setup outside a row', status: 'fail', detail: error.message.split('\n')[0] });
  console.log('FAIL launch or setup:', error);
} finally {
  await driver?.close().catch(() => {});
}

// ============================================ remote development (IDE-REMOTE-0001) ==================================
// A folder on a VPS profile opened in the Code Workspace over the existing SSH/SFTP modules, against the disposable
// local sshd (scripts/ssh-fixture.mjs, throwaway keys, nothing under ~/.ssh). The profile is saved to the isolated
// server's connection file and removed afterwards.
if (!onlyRows || onlyRows.has('IDE-REMOTE-0001')) {
  const { sshdBinary, startSshFixture } = await import('./ssh-fixture.mjs');
  let sshd;
  let rdriver;
  let savedProfileId;
  try {
    if (!sshdBinary) {
      results.push({ id: 'IDE-REMOTE-0001', journey: 'remote development over SSH', status: 'needs-fixture', detail: 'OpenSSH server (sshd) is not installed on this machine.' });
    } else {
      sshd = await startSshFixture();
      const remoteRoot = path.join(temp, 'remote-project');
      await fs.mkdir(path.join(remoteRoot, 'src'), { recursive: true });
      await fs.writeFile(path.join(remoteRoot, 'src', 'server.ts'), 'export const port = 8080;\n');
      await fs.writeFile(path.join(remoteRoot, 'README.md'), '# remote\n');
      rdriver = await launchWorkspace({ project: null, shots: shotsRoot && path.join(shotsRoot, 'remote') });
      await rdriver.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      const r = helpers(rdriver);
      await runRow(rdriver, 'IDE-REMOTE-0001', 'Open a folder on a saved SSH server in the Code Workspace: tree, open, edit, save to the server, conflict refused, SSH terminal in the folder', async () => {
        await rdriver.open('/workspace', `!!(${r.button('Open a folder on a server (SSH)')})`, 'project home', 60000);
        const profileBody = { kind: 'vps', name: 'Remote fixture', host: '127.0.0.1', port: sshd.port, username: sshd.username, fingerprint: sshd.hostFingerprint, privateKey: await fs.readFile(sshd.keys.ed25519, 'utf8') };
        savedProfileId = await r.ev(`fetch('/api/remote/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: ${JSON.stringify(JSON.stringify(profileBody))} }).then((res) => res.json()).then((d) => d.profile?.id ?? '')`);
        assert.ok(savedProfileId, 'fixture profile saved to the isolated connection file');
        await r.click(r.button('Open a folder on a server (SSH)'), 'Open a folder on a server (SSH)');
        await rdriver.waitFor(`[...document.querySelectorAll('select[aria-label="Server"] option')].some((o) => o.value === ${JSON.stringify(savedProfileId)})`, 'server list', 20000);
        await r.ev(`(() => { const select = document.querySelector('select[aria-label="Server"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(select, ${JSON.stringify(savedProfileId)}); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await r.click(`document.querySelector('input[aria-label="Folder on the server"]')`, 'folder field');
        await rdriver.type(remoteRoot);
        await r.click(r.button('Open remote folder'), 'Open remote folder');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-workspace]') && !!document.querySelector('[data-remote-path$="/src"]')`, 'remote explorer', 30000);
        await r.click(`document.querySelector('[data-remote-path$="/src"]')`, 'src folder');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-path$="/src/server.ts"]')`, 'server.ts in the tree', 20000);
        await r.click(`document.querySelector('[data-remote-path$="/src/server.ts"]')`, 'server.ts');
        await rdriver.waitFor(`(${r.editorJs})?.getModel()?.getValue() === 'export const port = 8080;\\n'`, 'remote file in the editor', 60000);
        // Edit with the keyboard and save with the button; the server copy changes.
        await r.click(`document.querySelector('[data-remote-workspace] .monaco-editor .view-lines')`, 'editor text');
        await r.ev(`(() => { const e = ${r.editorJs}; const m = e.getModel(); e.setPosition({ lineNumber: m.getLineCount(), column: 1 }); e.focus(); })()`);
        await rdriver.type('// edited over SSH\n');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-workspace] [aria-label="Unsaved changes"]')`, 'unsaved marker', 10000);
        await r.click(r.button('Save to server'), 'Save to server');
        await rdriver.waitFor(`/Saved .*server\\.ts on Remote fixture/.test(document.body.innerText)`, 'saved notice', 30000);
        assert.equal(await fs.readFile(path.join(remoteRoot, 'src', 'server.ts'), 'utf8'), 'export const port = 8080;\n// edited over SSH\n', 'the server copy has the edit');
        assert.deepEqual((await fs.readdir(path.join(remoteRoot, 'src'))).sort(), ['server.ts'], 'no temporary file left');
        // Another user changes the file: the next save is refused and the server copy is kept.
        await fs.writeFile(path.join(remoteRoot, 'src', 'server.ts'), 'changed by someone else\n');
        await r.ev(`(() => { const e = ${r.editorJs}; e.focus(); })()`); // Save moved the focus to its button.
        await rdriver.type('// second edit\n');
        await r.click(r.button('Save to server'), 'Save to server (conflict)');
        await rdriver.waitFor(`/changed on the server since it was opened/.test(document.querySelector('[data-remote-workspace] [role="alert"]')?.innerText ?? '')`, 'conflict refused', 30000);
        assert.equal(await fs.readFile(path.join(remoteRoot, 'src', 'server.ts'), 'utf8'), 'changed by someone else\n');
        await r.click(r.button('Reload'), 'Reload');
        await rdriver.waitFor(`(${r.editorJs})?.getModel()?.getValue() === 'changed by someone else\\n'`, 'reloaded from the server', 30000);
        // Create, rename and delete from the tree, each checked on the server.
        const onDisk = (name) => fs.stat(path.join(remoteRoot, name)).then(() => true, () => false);
        const askField = `document.querySelector('[role="dialog"] input')`;
        const answer = async (name, confirmLabel) => {
          await rdriver.waitFor(`!!(${askField})`, `${confirmLabel} dialog`, 10000);
          await r.click(askField, 'name field');
          await rdriver.replaceFocused(name);
          await r.click(r.button(confirmLabel), confirmLabel);
          await rdriver.waitFor(`!(${askField})`, `${confirmLabel} dialog closed`, 10000);
        };
        // A row's buttons take no room until the row is hovered or focused: focus first, then click where it is.
        const rowButton = async (label) => {
          const button = `document.querySelector('[aria-label="${label}"]')`;
          await r.ev(`${button}.focus()`);
          await r.click(button, label);
        };
        await r.click(`document.querySelector('[aria-label="New folder in the remote project"]')`, 'New Folder');
        await answer('made here', 'Create');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-path$="/made here"]')`, 'new folder in the tree', 20000);
        await rowButton('New file in made here');
        await answer('note.txt', 'Create');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-path$="/made here/note.txt"]') && (${r.editorJs})?.getModel()?.getValue() === ''`, 'new file in the tree and the editor', 30000);
        assert.ok(await onDisk('made here/note.txt'), 'the file exists on the server');
        assert.ok(await r.ev(`!!document.querySelector('[data-remote-path$="/src/server.ts"]')`), 'the other folder stays expanded');
        await rowButton('Rename made here');
        await answer('renamed', 'Rename');
        await rdriver.waitFor(`!!document.querySelector('[data-remote-path$="/renamed"]') && !!document.querySelector('[role="tab"][title$="/renamed/note.txt"]')`, 'renamed in the tree, and the open tab followed', 20000);
        assert.ok(await onDisk('renamed/note.txt') && !(await onDisk('made here')), 'renamed on the server');
        await rowButton('Delete renamed');
        const confirmBox = `document.querySelector('[role="alertdialog"]')`;
        await rdriver.waitFor(`/^Delete renamed\\?[\\s\\S]*and the 1 entry inside it will be deleted from the server/.test(${confirmBox}?.innerText ?? '')`, 'the confirmation names what goes', 20000);
        await rdriver.screenshot('ide-remote-delete-confirm');
        await r.click(r.button('Cancel', confirmBox), 'Cancel');
        await rdriver.waitFor(`!${confirmBox}`, 'confirmation closed');
        assert.ok(await onDisk('renamed/note.txt'), 'Cancel deletes nothing');
        await rowButton('Delete renamed');
        await rdriver.waitFor(`!!${confirmBox}`, 'confirmation again', 20000);
        await r.click(r.button('Delete', confirmBox), 'Delete');
        await rdriver.waitFor(`!document.querySelector('[data-remote-path$="/renamed"]') && !document.querySelector('[role="tab"][title$="/renamed/note.txt"]')`, 'gone from the tree and the tabs', 30000);
        assert.ok(!(await onDisk('renamed')), 'deleted on the server');
        assert.ok(await onDisk('src/server.ts'), 'the rest of the project is kept');
        // F2 renames the focused entry; Move… and dragging change its folder; the open tab follows each time.
        const at = (name) => `document.querySelector('[data-remote-path$="/${name}"]')`;
        const tab = (name) => `!!document.querySelector('[role="tab"][title$="/${name}"]')`;
        await r.click(`document.querySelector('[aria-label="New file in the remote project"]')`, 'New File');
        await answer('loose.txt', 'Create');
        await rdriver.waitFor(`!!${at('loose.txt')} && ${tab('loose.txt')}`, 'loose.txt created', 30000);
        await r.ev(`${at('loose.txt')}.focus()`);
        await rdriver.press('F2');
        await rdriver.waitFor(`${askField}?.value === 'loose.txt'`, 'F2 asks for the new name', 10000);
        await answer('named.txt', 'Rename');
        await rdriver.waitFor(`!!${at('named.txt')} && ${tab('named.txt')}`, 'renamed with F2', 20000);
        await rowButton('Move named.txt');
        await answer('src', 'Move');
        await rdriver.waitFor(`!!${at('src/named.txt')} && ${tab('src/named.txt')}`, 'moved into src', 20000);
        assert.deepEqual([await onDisk('src/named.txt'), await onDisk('named.txt')], [true, false], 'moved on the server');
        await r.ev(`(() => {
          const data = new DataTransfer();
          const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
          fire(${at('src/named.txt')}, 'dragstart');
          const tree = document.querySelector('[data-remote-tree]');
          fire(tree, 'dragover'); fire(tree, 'drop');
        })()`);
        await rdriver.waitFor(`!${at('src/named.txt')} && !!${at('named.txt')} && ${tab(`${path.basename(remoteRoot)}/named.txt`)}`, 'dragged back to the project folder', 20000);
        assert.deepEqual([await onDisk('src/named.txt'), await onDisk('named.txt')], [false, true], 'dragging moved it on the server');
        await rdriver.screenshot('ide-remote-tree');
        await r.ev(`${at('named.txt')}.focus()`);
        await rdriver.press('Delete');
        await rdriver.waitFor(`/^Delete named\\.txt\\?/.test(${confirmBox}?.innerText ?? '')`, 'the Delete key asks first', 20000);
        await r.click(r.button('Delete', confirmBox), 'Delete');
        await rdriver.waitFor(`!${at('named.txt')} && !${tab('named.txt')}`, 'deleted with the key', 30000);
        assert.equal(await onDisk('named.txt'), false);
        // Search on the server; a result opens the file at its line.
        await fs.writeFile(path.join(remoteRoot, 'src', 'find.ts'), 'one\ntwo\n  const Needle = 3;\nfour\n');
        await r.click(`document.querySelector('[aria-label="Search in the remote project"]')`, 'Search');
        await r.click(`document.querySelector('[aria-label="Search text on the server"]')`, 'search field');
        await rdriver.type('needle');
        const submitSearch = r.button('Search', `document.querySelector('[aria-label="Search text on the server"]').form`);
        await r.click(submitSearch, 'Search');
        const hit = `document.querySelector('[data-remote-match$="/src/find.ts:3"]')`;
        await rdriver.waitFor(`!!${hit} && /1 result in 1 file/.test(document.body.innerText)`, 'search result', 30000);
        await r.click(hit, 'search result');
        await rdriver.waitFor(`(() => { const e = ${r.editorJs}; return e?.getModel()?.uri.path.endsWith('/src/find.ts') && e.getPosition().lineNumber === 3; })()`, 'opened at line 3', 30000);
        await rdriver.screenshot('ide-remote-search');
        await r.click(`document.querySelector('[aria-label="Match Case"]')`, 'Match Case');
        await r.click(submitSearch, 'Search again');
        await rdriver.waitFor(`/No results\\./.test(document.querySelector('[aria-label="Remote search results"]').innerText)`, 'case is respected', 30000);
        await r.click(`document.querySelector('[aria-label="Search in the remote project"]')`, 'back to the explorer');
        assert.ok(await r.ev(`${at('src/server.ts')}.getClientRects().length > 0`), 'the tree is back with its folders open');
        // The SSH terminal starts in the project folder and runs commands there.
        await rdriver.waitFor(`/\\$|%|#/.test(document.querySelector('[aria-label="Remote terminal"] .xterm-rows')?.innerText ?? '')`, 'remote shell prompt', 30000);
        await r.click(`document.querySelector('[aria-label="Remote terminal"] .xterm-screen')`, 'remote terminal');
        await rdriver.type('pwd > .vf-remote-pwd');
        await rdriver.press('Enter');
        const started = Date.now();
        let pwd = '';
        while (Date.now() - started < 20000 && !pwd) { pwd = (await fs.readFile(path.join(remoteRoot, '.vf-remote-pwd'), 'utf8').catch(() => '')).trim(); if (!pwd) await delay(250); }
        assert.ok(pwd, 'the remote shell ran the command');
        assert.equal(await fs.realpath(pwd), remoteRoot, 'the terminal runs in the remote project folder');
        await rdriver.screenshot('ide-remote-0001');
        await r.click(r.button('Close remote project'), 'Close remote project');
        await rdriver.waitFor(`!!(${r.button('Open a folder on a server (SSH)')})`, 'back at the project home', 20000);
        return { detail: `sshd fixture on 127.0.0.1:${sshd.port}; tree, open, keyboard edit, Save to server (atomic rename, no temp left), conflict refused then Reload, create/rename/move/delete from the tree with F2, Delete and dragging, text search opens the line (delete names the count and asks first), SSH terminal ran pwd in ${path.basename(remoteRoot)}` };
      });
    }
  } catch (error) {
    results.push({ id: 'IDE-REMOTE-0001', journey: 'remote development launch', status: 'fail', detail: error.message.split('\n')[0] });
  } finally {
    if (savedProfileId && rdriver) await rdriver.evaluate(`fetch('/api/remote/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ action: 'remove', id: ${JSON.stringify(savedProfileId)} }) }).then((r) => r.ok)`).catch(() => {});
    await rdriver?.close().catch(() => {});
    await sshd?.stop().catch(() => {});
  }
}

// ============================================ packaged app (IDE-0001, IDE-0015) =====================================
// The newest built app under release/ (or WSR_PACKAGED_APP), run as a new user would: its own server, a throwaway
// profile, no checkout on its path, no provider and no task service.
async function newestPackagedApp() {
  if (process.env.WSR_PACKAGED_APP) return process.env.WSR_PACKAGED_APP;
  const releases = path.join(root, 'release');
  const candidates = [];
  for (const name of await fs.readdir(releases).catch(() => [])) {
    for (const app of [path.join(releases, name, 'VibeForge.app'), path.join(releases, name, 'mac', 'VibeForge.app')]) {
      const stat = await fs.stat(app).catch(() => null);
      if (stat) candidates.push({ app, time: stat.mtimeMs });
    }
  }
  return candidates.sort((a, b) => b.time - a.time)[0]?.app;
}
const packagedApp = process.platform === 'darwin' && (!onlyRows || onlyRows.has('IDE-0001') || onlyRows.has('IDE-0015')) && !(skipRows.has('IDE-0001') && skipRows.has('IDE-0015')) ? await newestPackagedApp() : undefined;
if (packagedApp) {
  const built = new Date((await fs.stat(packagedApp)).mtimeMs).toISOString();
  const projectP = path.join(temp, 'project-packaged');
  await fs.mkdir(path.join(projectP, 'sub'), { recursive: true });
  const packagedSource = "export const packaged = 'opened from a clean profile';\n";
  await fs.writeFile(path.join(projectP, 'packaged.ts'), packagedSource);
  await fs.writeFile(path.join(projectP, 'data.unknownext'), 'x\n');
  await fs.writeFile(path.join(projectP, 'sub', 'inner.md'), '# inner\n');
  const packagedProfile = path.join(temp, 'packaged-profile');
  let pdriver;
  try {
    pdriver = await launchWorkspace({ project: null, packagedApp, profile: packagedProfile, mainProcess: true });
    const p = helpers(pdriver);
    const origin = pdriver.origin();
    assert.notEqual(new URL(origin).port, '3456', 'the packaged app serves itself');
    await runRow(pdriver, 'IDE-0001', 'A clean packaged profile opens a local project and shows a file\'s exact contents without provider or task service; after a restart the project is chosen again', async () => {
      await pdriver.open('/workspace', `!!(${p.button('Open project')})`, 'project home in a clean profile', 120000);
      const providers = await p.ev(`fetch('/api/providers', { headers: { 'X-VibeForge-Client': 'workbench' } }).then((r) => r.json()).then((d) => (Array.isArray(d) ? d : d.providers ?? d.list ?? []).length).catch(() => -1)`);
      assert.ok(providers === 0 || providers === -1, `no provider configured in the clean profile (${providers})`);
      await pdriver.answerNextOpenDialog([projectP]);
      await p.click(p.button('Open project'), 'Open project');
      await pdriver.waitFor(`${p.bodyHas('packaged.ts')}`, 'packaged project explorer', 30000);
      await p.click(p.row('packaged.ts'), 'packaged.ts row');
      await pdriver.waitFor(`(${p.editorJs})?.getModel()?.uri.path.endsWith('/project-packaged/packaged.ts')`, 'packaged.ts in the editor', 60000);
      assert.equal(await p.editorValue(), packagedSource, 'the editor shows the exact file contents');
      await pdriver.screenshot('ide-0001-packaged-open');
      await pdriver.close();
      pdriver = undefined;
      // Restart with the same profile: the project is chosen again from Recent projects.
      pdriver = await launchWorkspace({ project: null, packagedApp, profile: packagedProfile, mainProcess: true });
      const q = helpers(pdriver);
      // The app opens the last folder by itself; while its files load, only the project's name is on the page.
      const recent = `[...document.querySelectorAll('button')].find((b) => b.innerText.includes('project-packaged') && b.getClientRects().length)`;
      await pdriver.open('/workspace', `${q.bodyHas('packaged.ts')} || !!(${recent})`, 'after restart', 120000);
      if (!(await q.ev(`${q.bodyHas('packaged.ts')}`))) await q.click(recent, 'recent project-packaged');
      await pdriver.waitFor(`${q.bodyHas('packaged.ts')}`, 'project chosen again after restart', 30000);
      await q.click(q.row('packaged.ts'), 'packaged.ts row');
      await pdriver.waitFor(`(${q.editorJs})?.getModel()?.getValue() === ${JSON.stringify(packagedSource)}`, 'contents after restart', 60000);
      return { detail: `packaged ${path.relative(root, packagedApp)} (built ${built}), own server ${origin}, fresh profile, no provider or NocoDB; reopened after restart` };
    });
    await runRow(pdriver, 'IDE-0015', 'Explorer rows resolve Material Icon Theme assets and an unknown type falls back to the generic file icon', async () => {
      const q = helpers(pdriver);
      if (!(await q.ev(`${q.bodyHas('packaged.ts')}`))) {
        await pdriver.answerNextOpenDialog([projectP]);
        await pdriver.open('/workspace', `!!(${q.button('Open project')}) || ${q.bodyHas('packaged.ts')}`, 'workspace', 120000);
        if (!(await q.ev(`${q.bodyHas('packaged.ts')}`))) await q.click(q.button('Open project'), 'Open project');
      }
      const loaded = (name) => `(() => { const img = (${q.row(name)})?.querySelector('img'); return !!img && img.complete && img.naturalWidth > 0; })()`;
      await pdriver.waitFor(loaded('packaged.ts'), 'TypeScript icon (packaged)', 30000);
      await pdriver.waitFor(loaded('data.unknownext'), 'fallback icon (packaged)', 30000);
      const src = (name) => q.ev(`(${q.row(name)})?.querySelector('img')?.getAttribute('src')`);
      assert.equal(await src('packaged.ts'), '/api/icons/typescript.svg');
      assert.equal(await src('data.unknownext'), '/api/icons/file.svg');
      assert.match(await src('sub'), /^\/api\/icons\/folder/);
      const missing = await q.ev(`fetch('/api/icons/vibeforge-no-such-icon.svg').then((r) => r.status)`);
      assert.notEqual(missing, 200);
      const served = await q.ev(`fetch('/api/icons/typescript.svg').then(async (r) => ({ status: r.status, type: r.headers.get('content-type'), svg: (await r.text()).trimStart().startsWith('<svg') }))`);
      assert.ok(served.status === 200 && served.svg, `the packaged server serves the theme SVG: ${JSON.stringify(served)}`);
      await pdriver.screenshot('ide-0015-packaged-icons');
      return { detail: `packaged ${path.relative(root, packagedApp)} (built ${built}) without the checkout: typescript.svg, file.svg fallback and folder icon load; a missing id answers ${missing}` };
    });
  } catch (error) {
    results.push({ id: 'PACKAGED', journey: 'packaged app launch outside a row', status: 'fail', detail: error.message.split('\n')[0] });
  } finally {
    await pdriver?.close().catch(() => {});
  }
}

// =====================================================================================================================
const covered = [
];
for (const entry of covered) results.push(entry);
await cleanup();
const leftovers = processes(PROC_SLEEP).concat(processes(profile));
await fs.rm(temp, { recursive: true, force: true }).catch(() => {});

const agentRuns = trace.filter((entry) => entry.iteration === 0).length;
console.log('\n================ Code Workspace regression (IDE-0002..IDE-0019) ================');
if (skipRows.size) console.log(`Not run (WSR_SKIP): ${[...skipRows].join(', ')}`);
for (const row of [...results].sort((a, b) => a.id.localeCompare(b.id))) console.log(`${row.status.toUpperCase().padEnd(13)} ${row.id}  ${row.journey}${row.detail ? `\n              ${row.detail}` : ''}`);
if (defects.length) console.log(`\nDefects:\n${defects.map((entry) => `- ${entry.id}: ${entry.text}`).join('\n')}`);
const counts = results.reduce((all, row) => ({ ...all, [row.status]: (all[row.status] ?? 0) + 1 }), {});
console.log(`\nCounts: ${Object.entries(counts).map(([key, value]) => `${key} ${value}`).join(', ')} (of ${results.length} rows)`);
console.log(`Fixture provider requests: ${trace.length} (${agentRuns} agent turns; with NocoDB configured on the dev server each turn logs one agent_runs record)`);
console.log(`Leftover processes from this run: ${leftovers.length ? leftovers.join('; ') : 'none'}`);
if (results.some((row) => row.status === 'fail') || leftovers.length) process.exitCode = 1;
