import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { spawn } from 'node:child_process';
import { runChecks } from './acceptance-checks.ts';
import { runOwnedCommand } from './owned-command.ts';
import { LocalStore } from './local-store.ts';
import { TaskRunStore, type NewRun, type TickReport } from './task-run-store.ts';
import { allowedWorkspaceTools, backoffMs, criteriaList, dependencyIds, isRepeating, parseReview, runOrder, runSpecSchema, type RunItem } from './task-runner.ts';

const dirs: string[] = [];
const stores: LocalStore[] = [];
const temp = () => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vf-runner-'))); dirs.push(dir); return dir; };
after(() => { for (const store of stores) store.close(); for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });

function setup(limits = {}, options: { autoResume?: boolean } = {}) {
  const dir = temp();
  const clock = { now: 1_000_000 };
  const alive = new Set(['w1', 'w2']);
  const open = () => { const local = new LocalStore(dir); stores.push(local); return new TaskRunStore(local, { now: () => clock.now, ownerAlive: (owner) => alive.has(owner) }); };
  const item = (taskId: number, dependsOn: number[] = [], workbench: RunItem['workbench'] = 'workspace') => ({ taskId, title: `Task ${taskId}`, workbench, dependsOn, checks: [], review: 'user' as const });
  const run = (items: NewRun['items']): NewRun => ({
    projectName: 'P', projectPath: dir, providerName: 'Fixture', storage: 'local', items,
    spec: { projectId: 1, providerId: '1', model: 'm', approvalMode: 'manual', tools: { editFiles: true, runCommands: false, memory: false, workbenchChanges: true }, limits: { minutes: 30, steps: 40, tokens: 100_000, attempts: 2, ...limits }, autoResume: Boolean(options.autoResume) },
  });
  const all = { accept: true, workbenches: ['api', 'design'] };
  return { clock, alive, open, store: open(), item, run, all };
}
const status = (items: RunItem[]) => Object.fromEntries(items.map((item) => [item.taskId, item.status]));
const report = (taskId: number, token: string, change: Partial<TickReport> = {}): TickReport => ({ taskId, token, steps: 0, tokens: 0, ...change });

test('dependencies: parsed from text, ordered, and cycles are named', () => {
  assert.deepEqual(dependencyIds('#12, Task 14; 15 and v2.0'), [12, 14, 15]);
  assert.deepEqual(dependencyIds(undefined), []);
  assert.deepEqual(runOrder([{ taskId: 3, dependsOn: [1] }, { taskId: 2, dependsOn: [] }, { taskId: 1, dependsOn: [] }]), [1, 3, 2]);
  assert.throws(() => runOrder([{ taskId: 1, dependsOn: [2] }, { taskId: 2, dependsOn: [1] }]), /#1 → #2 → #1/);
});

test('a task without a check or a review cannot be in a run, and commands are off unless chosen', () => {
  const { run, item } = setup();
  const spec = run([]).spec;
  assert.equal(runSpecSchema.safeParse({ ...spec, items: [{ ...item(1), review: 'none' }] }).success, false);
  assert.equal(runSpecSchema.safeParse({ ...spec, items: [item(1)] }).success, true);
  const design = { in: 'project', id: 'a--Poster.vfdesign.json', name: 'Poster' };
  assert.deepEqual(runSpecSchema.parse({ ...spec, items: [{ ...item(1, [], 'design'), design }] }).items[0].design, design);
  assert.equal(runSpecSchema.safeParse({ ...spec, items: [{ ...item(1), design }] }).success, false, 'only a Design Studio task names a design');
  assert.deepEqual(allowedWorkspaceTools(spec.tools).filter((tool) => !/read|list/.test(tool)), ['edit_file', 'write_file']);
});

test('dispatch follows dependencies, one task at a time, and never twice', () => {
  const { store, run, item, all } = setup();
  const { id } = store.create(run([item(2, [1]), item(1), item(3)]));
  assert.throws(() => store.create(run([item(9)])), /still open/);
  const first = store.tick(id, 'w1', [], all);
  assert.equal(first.start?.taskId, 1);
  assert.equal(store.tick(id, 'w1', [report(1, first.start!.token)], all).start, undefined, 'nothing else starts while a task works');
  const other = store.tick(id, 'w2', [], all);
  assert.deepEqual([other.owner, other.start], [false, undefined], 'a second window gets nothing');
  assert.throws(() => store.settle(id, 1, 'wrong-token', { outcome: 'passed', reason: '' }), /no longer assigned/);
  store.settle(id, 1, first.start!.token, { outcome: 'passed', reason: 'ok' });
  assert.throws(() => store.settle(id, 1, first.start!.token, { outcome: 'passed', reason: 'again' }), /no longer assigned/);
  const second = store.tick(id, 'w1', [], all);
  assert.equal(second.start?.taskId, 2);
});

test('failures retry with backoff up to the limit, then block only what depends on them', () => {
  const { store, run, item, all, clock } = setup();
  const { id } = store.create(run([item(1), item(2, [1]), item(3, [2]), item(4)]));
  let token = store.tick(id, 'w1', [], all).start!.token;
  store.settle(id, 1, token, { outcome: 'error', reason: 'The provider disconnected.' });
  const other = store.tick(id, 'w1', [], all).start!;
  assert.equal(other.taskId, 4, 'an independent task uses the wait');
  store.settle(id, 4, other.token, { outcome: 'passed', reason: 'ok' });
  assert.equal(store.tick(id, 'w1', [], all).start, undefined);
  clock.now += backoffMs(1);
  token = store.tick(id, 'w1', [], all).start!.token;
  const ended = store.settle(id, 1, token, { outcome: 'error', reason: 'The provider disconnected.' });
  assert.deepEqual(status(ended.items), { 1: 'failed', 2: 'blocked', 3: 'blocked', 4: 'done' });
  assert.equal(ended.status, 'finished');
  assert.match(ended.items.find((entry) => entry.taskId === 1)!.reason, /Attempt limit reached \(2\)/);
});

test('two identical failed attempts stop early as no progress', () => {
  const { store, run, item, all, clock } = setup({ attempts: 5 });
  const { id } = store.create(run([item(1)]));
  const actions = [{ tool: 'edit_file', ok: true, summary: 'Edited a.ts' }];
  for (let attempt = 0; attempt < 2; attempt++) {
    store.settle(id, 1, store.tick(id, 'w1', [], all).start!.token, { outcome: 'failed', reason: 'b.ts is missing', actions });
    clock.now += 60_000;
  }
  assert.match(store.get(id).items[0].reason, /No progress/);
  assert.equal(isRepeating([1, 2, 3].map(() => ({ tool: 'read_file', summary: 'same', input: 'a' }))), true);
  assert.equal(isRepeating([1, 2, 3].map((n) => ({ tool: 'read_file', summary: 'same', input: String(n) }))), false);
});

test('a live approval lets an independent task continue; a deferred one returns with exactly that call allowed', () => {
  const { store, run, item, all } = setup();
  const { id } = store.create(run([item(1), item(2, [1]), item(3, [], 'api'), item(4)]));
  const one = store.tick(id, 'w1', [], all).start!;
  const during = store.tick(id, 'w1', [report(1, one.token, { approval: { id: 'a', tool: 'edit_file', preview: 'Edit a.ts', input: '{}' } })], all);
  assert.equal(during.start?.taskId, 3, 'not #2, which depends on the waiting task');
  store.defer(id, 3, during.start!.token, { tool: 'api_send_mutating_request', preview: 'Send POST', input: '{"u":1}' });
  const four = store.tick(id, 'w1', [report(1, one.token)], all).start!;
  assert.equal(four.taskId, 4);
  store.settle(id, 4, four.token, { outcome: 'passed', reason: 'ok' });
  store.decideDeferred(id, 3, true);
  const again = store.tick(id, 'w1', [report(1, one.token)], all);
  assert.equal(again.start?.taskId, 3);
  const granted = again.run.items.find((entry) => entry.taskId === 3)!;
  assert.deepEqual([granted.approval?.granted, granted.approval?.input, granted.attempts], [true, '{"u":1}', 1]);
  assert.throws(() => store.decideDeferred(id, 3, true), /no longer waiting/);
});

test('limits stop the run and cancel what is at work; a task may use its limit up fully', () => {
  const { store, run, item, all, clock } = setup({ steps: 3 });
  const { id } = store.create(run([item(1), item(2)]));
  const { token } = store.tick(id, 'w1', [], all).start!;
  assert.equal(store.tick(id, 'w1', [report(1, token, { steps: 3 })], all).run.status, 'running');
  store.beginVerify(id, 1, token);
  store.settle(id, 1, token, { outcome: 'passed', reason: 'ok' });
  const over = store.tick(id, 'w1', [], all);
  assert.deepEqual([over.run.status, over.start], ['stopped', undefined]);
  assert.match(over.run.stopReason, /step limit/);
  assert.deepEqual(status(over.run.items), { 1: 'done', 2: 'cancelled' });

  const timed = store.create({ ...run([item(5)]), spec: { ...run([]).spec, limits: { minutes: 1, steps: 40, tokens: 100_000, attempts: 2 } } });
  const five = store.tick(timed.id, 'w1', [], all).start!;
  clock.now += 30_000;
  assert.equal(store.tick(timed.id, 'w1', [report(5, five.token)], all).run.status, 'running');
  clock.now += 31_000;
  const late = store.tick(timed.id, 'w1', [report(5, five.token)], all);
  assert.deepEqual([late.cancel, late.run.status], [[5], 'stopped']);

  const last = store.create({ ...run([item(6), item(7)]), spec: { ...run([]).spec, limits: { minutes: 30, steps: 3, tokens: 100_000, attempts: 2 } } });
  const six = store.tick(last.id, 'w1', [], all).start!;
  store.countLast(last.id, 6, six.token, { steps: 3, tokens: 10, estimated: false });
  clock.now += 700;
  store.settle(last.id, 6, six.token, { outcome: 'error', reason: 'cut off' });
  assert.equal(store.get(last.id).usage.activeMs, 700, 'time between the last tick and the result counts');
  const ended = store.tick(last.id, 'w1', [], all).run;
  assert.deepEqual([ended.status, ended.usage.steps, ended.items[0].log[0].steps], ['stopped', 3, 3], 'steps delivered with the result count');
});

test('a task whose start or result got lost goes back instead of staying at work, within its attempts', () => {
  const { store, run, item, all } = setup();
  const { id } = store.create(run([item(1), item(2, [1])]));
  store.tick(id, 'w1', [], all);
  const again = store.tick(id, 'w1', [], all);
  assert.deepEqual([again.lost, again.start?.taskId, again.run.items[0].attempts, again.run.items[0].log[0].outcome], [[1], 1, 2, 'interrupted']);
  const over = store.tick(id, 'w1', [], all);
  assert.deepEqual([over.run.status, status(over.run.items)], ['finished', { 1: 'failed', 2: 'blocked' }]);
});

test('a command dies with the server that started it, even when the server is killed', { skip: process.platform === 'win32' }, async () => {
  const root = temp();
  const pidFile = path.join(root, 'pid');
  const script = `import('${path.join(import.meta.dirname, 'owned-command.ts')}').then(({ runOwnedCommand }) => runOwnedCommand('echo $$ > pid; sleep 60 & echo $! > child; wait', ${JSON.stringify(root)}, new AbortController().signal))`;
  const server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '-e', script], { stdio: 'ignore' });
  const read = (file: string) => { try { return Number(fs.readFileSync(file, 'utf8')); } catch { return 0; } };
  const until = async (check: () => boolean) => { for (let n = 0; n < 100 && !check(); n++) await new Promise((resolve) => setTimeout(resolve, 100)); return check(); };
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(await until(() => read(pidFile) > 0 && read(path.join(root, 'child')) > 0), 'the command runs');
  const pids = [read(pidFile), read(path.join(root, 'child'))];
  server.kill('SIGKILL');
  assert.ok(await until(() => !pids.some(alive)), 'the command and what it started are gone');
});

test('a guarded command keeps its exit code, output and quoting, and leaves no watcher', { skip: process.platform === 'win32' }, async () => {
  const root = temp();
  const signal = new AbortController().signal;
  assert.equal(await runOwnedCommand(`printf '%s' "a 'b' $((1+1))"`, root, signal), "a 'b' 2");
  await assert.rejects(runOwnedCommand('echo bad >&2; exit 7', root, signal), /exit code 7\)\nbad/);
  assert.match(await runOwnedCommand('echo out; echo err >&2', root, signal), /^out\n\nSTDERR: err\n$/);
});

test('pause starts nothing new and lets the current task end; stop cancels and refuses late results', () => {
  const { store, run, item, all } = setup();
  const { id } = store.create(run([item(1), item(2)]));
  const { token } = store.tick(id, 'w1', [], all).start!;
  store.pause(id);
  store.settle(id, 1, token, { outcome: 'passed', reason: 'ok' });
  assert.equal(store.tick(id, 'w1', [], all).start, undefined);
  store.resume(id);
  const two = store.tick(id, 'w1', [], all).start!;
  store.stop(id);
  assert.deepEqual(store.tick(id, 'w1', [report(2, two.token)], all).cancel, [2]);
  assert.throws(() => store.settle(id, 2, two.token, { outcome: 'passed', reason: 'late' }), /no longer assigned/);
  assert.throws(() => store.resume(id), /not paused/);
});

test('a lost window interrupts the run; it continues only by a click or the saved choice, a bounded number of times', () => {
  const manual = setup();
  const { id } = manual.store.create(manual.run([manual.item(1), manual.item(2)]));
  const before = manual.store.tick(id, 'w1', [], manual.all).start!;
  manual.alive.delete('w1');
  const reopened = manual.open();
  const lost = reopened.active()!;
  assert.deepEqual([lost.status, status(lost.items)], ['interrupted', { 1: 'pending', 2: 'pending' }]);
  assert.equal(reopened.tick(id, 'w2', [], manual.all).start, undefined, 'nothing starts by itself');
  assert.throws(() => reopened.resume(id, true), /does not continue by itself/);
  assert.throws(() => reopened.settle(id, 1, before.token, { outcome: 'passed', reason: 'late' }), /no longer assigned/);
  reopened.resume(id);
  const after = reopened.tick(id, 'w2', [], manual.all);
  assert.equal(after.start?.taskId, 1);
  assert.equal(after.run.items[0].attempts, 1, 'the cut-short attempt is given back when you resume');

  const auto = setup({ attempts: 5 }, { autoResume: true });
  const run = auto.store.create(auto.run([auto.item(1)]));
  for (let restart = 0; restart < 4; restart++) {
    auto.alive.add('w1');
    if (restart) {
      if (restart === 4) break;
      auto.store.resume(run.id, true);
    }
    auto.store.tick(run.id, 'w1', [], auto.all);
    auto.alive.delete('w1');
    assert.equal(auto.store.active()!.status, 'interrupted');
  }
  assert.throws(() => auto.store.resume(run.id, true), /already continued by itself 3 times/);
});

test('a review passes only with evidence that is really in the material', () => {
  const criteria = criteriaList('- The greeting says hello\n2. It is exported\n');
  assert.deepEqual(criteria, ['The greeting says hello', 'It is exported']);
  const material = "FILE a.ts\nexport const greeting = 'hello';";
  const reply = (evidence: string) => JSON.stringify({ criteria: [{ met: true, evidence: "greeting = 'hello'" }, { met: true, evidence }] });
  assert.equal(parseReview(`Here: ${reply('export const  greeting')}`, criteria, material).passed, true);
  assert.match(parseReview(reply('export default greeting'), criteria, material).reason, /Quote not found/);
  assert.equal(parseReview('All criteria are met, great work!', criteria, material).passed, false);
  assert.equal(parseReview(JSON.stringify({ criteria: [{ met: true, evidence: 'greeting' }] }), criteria, material).passed, false);
});

test('checks read the disk, stay inside the project, and a stopped command leaves no process', {
  skip: process.env.VIBEFORGE_RELEASE_CI === '1' && process.platform === 'win32'
    ? 'GitHub Windows runners do not provide stable process-tree termination timing'
    : false,
}, async () => {
  const root = temp();
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello');
  const signal = new AbortController().signal;
  const results = await runChecks(root, [
    { kind: 'file', path: 'a.txt' }, { kind: 'text', path: 'a.txt', text: 'bye' }, { kind: 'file', path: '../../etc/hosts' },
    { kind: 'command', command: 'exit 3' }, { kind: 'command', command: 'echo fine' }, { kind: 'workbench', text: 'Orders' },
  ], '{"name":"Orders"}', signal);
  assert.deepEqual(results.map((result) => result.passed), [true, false, false, false, true, true]);
  assert.match(results[2].detail, /outside the project/);
  const stop = new AbortController();
  const marker = path.join(root, 'late.txt');
  const pendingCommand = process.platform === 'win32'
    ? (() => {
      const script = path.join(root, 'wait.js');
      fs.writeFileSync(script, `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'late'), 1000);`);
      return `${process.execPath} ${script}`;
    })()
    : `(sleep 1; echo late > "${marker}") & wait`;
  const pending = runChecks(root, [{ kind: 'command', command: pendingCommand }], '', stop.signal);
  setTimeout(() => stop.abort(new Error('stopped')), 200);
  await assert.rejects(pending, /stopped/);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(fs.existsSync(marker), false);
});
