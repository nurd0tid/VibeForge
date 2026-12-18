// P0-RUN-0005: the perf:check comparison fails on a >10% regression or a cap, and passes within budget.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain ESM script without types
import { compare, metricsOf } from '../../scripts/perf-check.mjs';

const budget = JSON.parse(readFileSync(new URL('../../perf/budget.json', import.meta.url), 'utf8'));
const base = budget.platforms['darwin-x64'].baseline;

test('within 10% passes, more than 10% fails, CPU above its cap fails, unknown platforms are refused', () => {
  const within = compare(budget, 'darwin-x64', { installerBytes: Math.round(base.installerBytes * 1.09), idleFootprintMB: base.idleFootprintMB * 0.8 });
  assert.equal(within.ok, true);
  const regressed = compare(budget, 'darwin-x64', { idleProcessTreeRssKiB: Math.round(base.idleProcessTreeRssKiB * 1.11) });
  assert.equal(regressed.ok, false);
  assert.equal(regressed.rows[0].fail, true);
  assert.equal(compare(budget, 'darwin-x64', { idleCpuPercent: 2.5 }).ok, false);
  assert.throws(() => compare(budget, 'linux-riscv64', {}), /no baseline/);
});

test('metrics are read from footprint and runtime reports', () => {
  const metrics = metricsOf(
    { regularFileBytes: 10, allocatedBytes: 12, artifacts: [{ name: 'VibeForge-0.1.18-mac-x64.dmg', bytes: 5 }] },
    { summary: { idleFootprintMB: { p50: 200 }, processTreeRssKiB: { p50: 1 }, startupProcessTreeRssKiB: { p50: 2 }, firstHttpMs: { p50: 3 }, totalMachineCpuPercent: { p50: 0.1 } } },
  );
  assert.deepEqual(metrics, { appRegularFileBytes: 10, appAllocatedBytes: 12, installerBytes: 5, idleFootprintMB: 200, idleProcessTreeRssKiB: 1, startupProcessTreeRssKiB: 2, firstHttpMs: 3, idleCpuPercent: 0.1 });
});
