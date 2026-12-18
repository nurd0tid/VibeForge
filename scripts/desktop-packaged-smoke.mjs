import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);
const origin = process.argv[2] ?? 'http://127.0.0.1:38456';
const providerUrl = process.argv[3] ?? 'http://127.0.0.1:39875/v1';
const extraPtyCycles = Number(process.env.VIBEFORGE_SMOKE_PTY_CYCLES ?? '0');
if (!Number.isInteger(extraPtyCycles) || extraPtyCycles < 0 || extraPtyCycles > 40) {
  throw new Error('VIBEFORGE_SMOKE_PTY_CYCLES must be an integer between 0 and 40.');
}
const workspace = await mkdtemp(path.join(tmpdir(), 'vibeforge-smoke-project-'));
const source = path.join(workspace, 'fixture.ts');
const baseline = "export const greeting = 'before';\n";
const headers = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };

async function request(url, data, signal = AbortSignal.timeout(20000)) {
  return fetch(origin + url, { headers, ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }), signal });
}

async function json(url, data) {
  const response = await request(url, data);
  const result = await response.json();
  assert.ok(response.ok, `${url}: ${result.error ?? response.status}`);
  return result;
}

async function* packets(response) {
  assert.ok(response.ok, `Stream returned ${response.status}`);
  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const event of events) {
      const name = event.match(/^event: (.+)$/m)?.[1];
      const data = event.match(/^data: (.+)$/m)?.[1];
      if (name && data) yield { name, data: JSON.parse(data) };
    }
  }
}

await writeFile(source, baseline);
await run('git', ['init', '-q'], { cwd: workspace });
await run('git', ['add', '--', 'fixture.ts'], { cwd: workspace });
await run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Baseline'], { cwd: workspace });

const docs = (await json('/api/docs')).categories;
assert.ok(docs.includes('setup') && !docs.includes('agent'), 'the app ships its guides and not the internal project records');
assert.match((await json('/api/workspace/format', { path: source, content: 'const a={a:1}' })).content, /const a = \{ a: 1 \};/);
// Images are served unoptimized (next.config images.unoptimized, no sharp in the package): the sidebar loads /icon.png itself.
const logo = await request('/icon.png');
assert.ok(logo.ok && logo.headers.get('content-type')?.startsWith('image/'));
assert.equal((await json('/api/system/nocodb')).configured, false);
console.log('PASS packaged docs, Prettier, sidebar image and NocoDB-off state');

const provider = await json('/api/providers', { name: 'Packaged verification fixture', type: 'openai', base_url: providerUrl, default_model: 'desktop-agent-fixture', apiKeyMode: 'direct-local', directApiKey: 'fixture-only', supports_tools: true });
assert.ok(provider.Id < 0);
const chat = (mode, prompt, approval = 'auto', signal) => request('/api/ai/chat', {
  providerId: provider.Id, model: 'desktop-agent-fixture', projectPath: workspace, mode, approval,
  messages: [{ role: 'user', content: prompt }],
}, signal);

async function finishChat(mode, prompt, approval, visit) {
  let combined = '';
  let finished = false;
  for await (const entry of packets(await chat(mode, prompt, approval))) {
    combined += JSON.stringify(entry) + '\n';
    if (entry.name === 'done') finished = true;
    if (visit) await visit(entry);
  }
  assert.ok(finished, 'Chat stream did not finish');
  return combined;
}

assert.match(await finishChat('plan', 'E2E_PLAN'), /write_file is disabled in plan mode/);
const ask = await finishChat('ask', 'E2E_ASK');
assert.match(ask, /edit_file is disabled in ask mode/);
assert.match(ask, /run_command is disabled in ask mode/);
assert.equal(await readFile(source, 'utf8'), baseline);
assert.match(await finishChat('agent', 'Implement this plan.\n\nE2E_EDITED_DRAFT'), /Build finished/);
assert.match(await readFile(source, 'utf8'), /'built'/);
await writeFile(source, baseline);
assert.match(await finishChat('debug', 'E2E_DEBUG'), /fixture failure/);
assert.match(await readFile(source, 'utf8'), /'debugged'/);
await writeFile(source, baseline);
let approvals = 0;
const manual = await finishChat('agent', 'E2E_MANUAL', 'manual', async ({ name, data }) => {
  if (name === 'tool_call' && data.approvalId) {
    if (!approvals) assert.equal(await readFile(source, 'utf8'), baseline);
    await json('/api/workspace/apply-tool', { approvalId: data.approvalId, allow: approvals++ === 0 });
  }
});
assert.equal(approvals, 2);
assert.match(manual, /Skipped by the user/);
const abort = new AbortController();
for await (const entry of packets(await chat('agent', 'E2E_STOP', 'auto', abort.signal))) {
  if (!entry.name.startsWith('content')) continue;
  abort.abort();
  break;
}
assert.ok(abort.signal.aborted);
console.log('PASS local provider, Plan, Ask, Build, Debug, approval, cancellation');

await json('/api/workspace/git/action', { action: 'stage-all', path: workspace });
const gitStatus = await json(`/api/workspace/git/status?path=${encodeURIComponent(workspace)}`);
assert.ok(gitStatus.changes.some((item) => item.file === 'fixture.ts' && item.status[0] === 'M'));
const diff = await json(`/api/workspace/git/diff?${new URLSearchParams({ path: workspace, file: 'fixture.ts', section: 'staged' })}`);
assert.match(diff.modified, /approved/);
await writeFile(source, baseline);
await json('/api/workspace/git/action', { action: 'discard-all', path: workspace, confirmed: true });
assert.match(await readFile(source, 'utf8'), /approved/);
console.log('PASS packaged Git staging, comparison and stash-backed discard');

const terminal = '/api/workspace/terminal/session';
async function shell(cwd, result) {
  const { id } = await json(terminal, { action: 'open', cwd });
  const stream = new AbortController();
  const deadline = setTimeout(() => stream.abort(), 9000);
  try {
    const response = await request(`${terminal}?id=${id}`, undefined, stream.signal);
    assert.equal(response.status, 200);
    await json(terminal, { action: 'resize', id, rows: 29, cols: 104 });
    await json(terminal, { action: 'write', id, data: `pwd\rprintf '%s\\n' "$(( ${result} + 1 ))"\r` });
    let output = '';
    let partial = '';
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (partial + text).split('\n');
      partial = lines.pop();
      for (const line of lines) output += JSON.parse(line);
      if (output.includes(`\r\n${result + 1}\r\n`)) break;
    }
    assert.ok(output.includes(cwd));
    assert.ok(output.includes(`\r\n${result + 1}\r\n`));
  } finally {
    clearTimeout(deadline);
    stream.abort();
    await json(terminal, { action: 'close', id });
    assert.equal((await request(`${terminal}?id=${id}`)).status, 404, 'Closed PTY must release its stream');
  }
}

await Promise.all([shell(workspace, 40), shell(path.dirname(workspace), 80)]);
console.log('PASS independent packaged PTYs and native helper');

if (extraPtyCycles) {
  const start = performance.now();
  for (let cycle = 0; cycle < extraPtyCycles; cycle++) await shell(workspace, 100 + cycle);
  console.log(`PASS ${extraPtyCycles} sequential packaged PTY lifecycles in ${Math.round(performance.now() - start)} ms`);
}

const transient = createServer();
await new Promise((resolve) => transient.listen(0, '127.0.0.1', resolve));
const { port } = transient.address();
await new Promise((resolve) => transient.close(resolve));
for (const engine of ['postgres', 'mysql']) {
  const attempt = await request('/api/remote/database', { action: 'test', profile: {
    kind: 'database', engine, name: 'Driver smoke', host: '127.0.0.1', port, database: 'fixture', username: 'fixture', tls: false, readOnly: true,
  } });
  assert.equal(attempt.status, 400);
  assert.match((await attempt.json()).error, /ECONNREFUSED|refused the connection/i);
}
await delay(20);
console.log('PASS PostgreSQL and MySQL driver startup reached the socket; fixture intentionally offline');
