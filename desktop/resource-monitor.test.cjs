const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { cpuPercent, observeResources } = require('./resource-monitor.cjs');

test('CPU uses the measured interval and omits first or stale samples', () => {
  const baseline = { sampledAt: 400, cpuSeconds: 1 };
  assert.equal(cpuPercent(baseline, { sampledAt: 1400, cpuSeconds: 1.5 }), 50);
  assert.equal(cpuPercent(undefined, baseline), null);
  assert.equal(cpuPercent(baseline, { sampledAt: 450, cpuSeconds: 1.5 }), null);
  assert.equal(cpuPercent(baseline, { sampledAt: 12000, cpuSeconds: 2 }), null);
  assert.equal(cpuPercent(baseline, { sampledAt: 1400, cpuSeconds: 0.5 }), null);
});

test('resource monitor obtains RSS and CPU from its owned server process over the child IPC channel', async (t) => {
  const sampler = require.resolve('./server-resource-sampler.cjs');
  const child = spawn(process.execPath, ['--require', sampler, '-e', 'process.send("ready"); setInterval(() => {}, 1000)'], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  });
  const [ready] = await once(child, 'message');
  assert.equal(ready, 'ready');
  const sample = observeResources(() => [], () => child);
  const first = await sample();
  assert.equal(first.serverAvailable, true);
  assert.equal(first.processes[0].pid, child.pid);
  assert.equal(first.processes[0].cpuPercent, null);
  assert.ok(first.processes[0].workingSetKiB > 0);
  assert.equal(child.listenerCount('message'), 0);
  assert.equal(await sample(), first);
  await delay(700);
  const next = await sample();
  assert.ok(Number.isFinite(next.processes[0].cpuPercent));
  child.disconnect();
  await delay(700);
  const disconnected = await sample();
  assert.equal(disconnected.serverAvailable, false);
  assert.equal(disconnected.processes[0].workingSetKiB, null);
});
