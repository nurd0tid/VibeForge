#!/usr/bin/env node
// P0-RUN-0005: compare a packaged build's size and runtime measurements with the committed budget (perf/budget.json)
// and fail on a regression above the allowed percentage. Local and offline; it never builds, publishes or uploads.
//
//   pnpm run perf:check -- --bytes <footprint.json> [--runtime <runtime.json>] [--platform darwin-x64]
//   pnpm run perf:check -- --app <VibeForge.app> --installer <file.dmg> [--runtime-runs 3]   (macOS: measures first)
//
// <footprint.json> is the output of scripts/desktop-footprint.mjs; <runtime.json> of scripts/desktop-runtime-benchmark.mjs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The comparable metrics of a footprint report and a runtime report (missing ones are left out). */
export function metricsOf(bytes, runtime) {
  const metrics = {};
  if (bytes) {
    metrics.appRegularFileBytes = bytes.regularFileBytes;
    metrics.appAllocatedBytes = bytes.allocatedBytes;
    const installer = bytes.artifacts?.find((artifact) => /\.(dmg|exe|zip|appimage|deb)$/i.test(artifact.name));
    if (installer) metrics.installerBytes = installer.bytes;
  }
  const summary = runtime?.summary;
  if (summary) {
    metrics.idleFootprintMB = summary.idleFootprintMB?.p50;
    metrics.idleProcessTreeRssKiB = summary.processTreeRssKiB?.p50;
    metrics.startupProcessTreeRssKiB = summary.startupProcessTreeRssKiB?.p50;
    metrics.firstHttpMs = summary.firstHttpMs?.p50;
    metrics.idleCpuPercent = summary.totalMachineCpuPercent?.p50;
  }
  return Object.fromEntries(Object.entries(metrics).filter(([, value]) => Number.isFinite(value)));
}

/** Rows per metric: regressions over the budget fail; contract targets are reported as met or missed. */
export function compare(budget, platform, measured) {
  const entry = budget.platforms?.[platform];
  if (!entry) throw new Error(`perf/budget.json has no baseline for ${platform}. Record one (with the reason) before checking this platform.`);
  const limit = budget.maxRegressionPercent ?? 10;
  const rows = [];
  for (const [metric, value] of Object.entries(measured)) {
    const baseline = entry.baseline?.[metric];
    const cap = budget.absoluteCaps?.[metric];
    const change = Number.isFinite(baseline) && baseline > 0 ? (value - baseline) / baseline * 100 : null;
    const regression = change !== null && change > limit;
    const overCap = Number.isFinite(cap) && value > cap;
    const target = budget.targets?.[metric];
    rows.push({ metric, value, baseline: baseline ?? null, changePercent: change === null ? null : Math.round(change * 10) / 10, cap: cap ?? null, target: target ?? null, targetMet: Number.isFinite(target) ? value <= target : null, fail: regression || overCap });
  }
  const missing = Object.keys(entry.baseline ?? {}).filter((metric) => !(metric in measured));
  return { platform, limit, rows, missing, ok: rows.every((row) => !row.fail) };
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function main() {
  const budget = JSON.parse(readFileSync(path.join(root, 'perf', 'budget.json'), 'utf8'));
  const platform = argument('--platform') ?? `${process.platform}-${process.arch}`;
  let bytesFile = argument('--bytes');
  let runtimeFile = argument('--runtime');
  const app = argument('--app');
  const scratch = app ? mkdtempSync(path.join(os.tmpdir(), 'vibeforge-perf-')) : null;
  try {
    if (app) {
      const installer = argument('--installer');
      bytesFile = path.join(scratch, 'bytes.json');
      writeFileSync(bytesFile, execFileSync(process.execPath, [path.join(root, 'scripts', 'desktop-footprint.mjs'), app, ...(installer ? [installer] : [])], { maxBuffer: 64 << 20 }));
      runtimeFile = path.join(scratch, 'runtime.json');
      execFileSync(process.execPath, [path.join(root, 'scripts', 'desktop-runtime-benchmark.mjs'), app, runtimeFile, argument('--runtime-runs') ?? '3'], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
    if (!bytesFile && !runtimeFile) throw new Error('Usage: pnpm run perf:check -- --bytes <footprint.json> [--runtime <runtime.json>] | --app <VibeForge.app> [--installer <file>]');
    const measured = metricsOf(bytesFile && JSON.parse(readFileSync(bytesFile, 'utf8')), runtimeFile && JSON.parse(readFileSync(runtimeFile, 'utf8')));
    const result = compare(budget, platform, measured);
    for (const row of result.rows) {
      const change = row.changePercent === null ? 'no baseline' : `${row.changePercent > 0 ? '+' : ''}${row.changePercent}% vs ${row.baseline}`;
      const target = row.targetMet === null ? '' : row.targetMet ? `, target ${row.target} met` : `, target ${row.target} NOT met (tracked gap)`;
      console.log(`${row.fail ? 'FAIL' : 'ok  '} ${row.metric}: ${row.value} (${change}${row.cap !== null ? `, cap ${row.cap}` : ''}${target})`);
    }
    if (result.missing.length) console.log(`not measured: ${result.missing.join(', ')}`);
    console.log(result.ok ? `perf:check passed for ${platform} (regression limit ${result.limit}%).` : `perf:check FAILED for ${platform}: a metric regressed more than ${result.limit}% or exceeded its cap.`);
    process.exitCode = result.ok ? 0 : 1;
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
