import { spawn, execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);
const [location, output, count = '3'] = process.argv.slice(2);
const supportedPlatform = platform() === 'darwin' || platform() === 'win32';
if (!supportedPlatform || !location || !output || !/^([1-9]|1[0-9]|20)$/.test(count)) {
  throw new Error('Usage on macOS or Windows: node scripts/desktop-runtime-benchmark.mjs <VibeForge.app|win-unpacked> <results.json> [runs, 1–20]');
}
const executable = platform() === 'darwin'
  ? path.resolve(location, 'Contents', 'MacOS', 'VibeForge')
  : path.resolve(location, 'VibeForge.exe');
const origin = 'http://127.0.0.1:38456';
const startupRoute = '/api/system/nocodb';
const settleMs = 3000;
// Startup is sampled 3 s after the first page; idle is sampled once the app has settled (no user input), which is what
// the contract's idle budget means. Both are reported, so a startup peak is never presented as idle memory.
const idleAfterMs = 45000;
const samplesPerRun = 7;
const intervalMs = 1000;

function seconds(time) {
  return time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

async function macProcesses(root) {
  const { stdout } = await run('/bin/ps', ['-ax', '-o', 'pid=,ppid=,rss=,time=']);
  const rows = stdout.trim().split('\n').map((line) => {
    const [pid, parent, rss, time] = line.trim().split(/\s+/);
    return { pid: Number(pid), parent: Number(parent), rssKiB: Number(rss), cpuSeconds: seconds(time) };
  });
  const owned = new Set([root]);
  let size;
  do {
    size = owned.size;
    for (const row of rows) if (owned.has(row.parent)) owned.add(row.pid);
  } while (size !== owned.size);
  return rows.filter((row) => owned.has(row.pid));
}

async function windowsProcesses(root) {
  const script = [
    '$items = Get-CimInstance Win32_Process | ForEach-Object {',
    '  try {',
    '    $process = Get-Process -Id $_.ProcessId -ErrorAction Stop',
    '    $cpu = 0; if ($null -ne $process.CPU) { $cpu = [double]$process.CPU }',
    '    [pscustomobject]@{ pid = [int]$_.ProcessId; parent = [int]$_.ParentProcessId; rssKiB = [math]::Round($process.WorkingSet64 / 1KB); cpuSeconds = [math]::Round($cpu, 3) }',
    '  } catch {}',
    '}',
    '$items | ConvertTo-Json -Compress',
  ].join('\n');
  const { stdout } = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script]);
  const parsed = JSON.parse(stdout.trim() || '[]');
  const rows = (Array.isArray(parsed) ? parsed : [parsed]).map((row) => ({
    pid: Number(row.pid),
    parent: Number(row.parent),
    rssKiB: Number(row.rssKiB),
    cpuSeconds: Number(row.cpuSeconds),
  }));
  const owned = new Set([root]);
  let size;
  do {
    size = owned.size;
    for (const row of rows) if (owned.has(row.parent)) owned.add(row.pid);
  } while (size !== owned.size);
  return rows.filter((row) => owned.has(row.pid));
}

async function processes(root) {
  return platform() === 'darwin' ? macProcesses(root) : windowsProcesses(root);
}

async function directoryBytes(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) bytes += await directoryBytes(file);
    else if (entry.isFile()) bytes += await stat(file).then((value) => value.size).catch(() => 0);
  }
  return bytes;
}

async function occupied() {
  try { await fetch(origin, { signal: AbortSignal.timeout(400), redirect: 'manual' }); return true; }
  catch { return false; }
}

async function verifyRendererNetwork(log, started) {
  const source = await readFile(log, 'utf8');
  const boundary = /,\s*"events"\s*:\s*\[/.exec(source);
  if (!boundary) throw new Error('Chromium NetLog did not contain events.');
  const { constants } = JSON.parse(source.slice(0, boundary.index) + '}');
  const events = source.slice(boundary.index + boundary[0].length).split('\n').flatMap((line) => {
    try { return [JSON.parse(line.trim().replace(/,$/, ''))]; }
    catch { return []; }
  });
  const eventType = constants.logEventTypes.URL_REQUEST_START_JOB;
  const match = events.find((event) => event.type === eventType && event.params?.url === origin + startupRoute);
  if (!match) throw new Error('Chromium did not request the workspace status route.');
  const elapsed = Number(constants.timeTickOffset) + Number(match.time) - started;
  if (elapsed < 0 || elapsed > 60000) throw new Error(`Invalid Chromium startup clock delta: ${elapsed} ms.`);
  return elapsed;
}

async function measure(index) {
  if (await occupied()) throw new Error('Port 38456 is already occupied. Quit the installed VibeForge before running the isolated benchmark.');
  const profile = await mkdtemp(path.join(tmpdir(), 'vibeforge-desktop-benchmark-'));
  const netLog = path.join(profile, 'net-log.json');
  const start = Date.now();
  const child = spawn(executable, [`--user-data-dir=${profile}`, `--log-net-log=${netLog}`], {
    env: { ...process.env, NOCODB_BASE_ID: '', NOCODB_API_TOKEN: '' },
    stdio: 'ignore',
  });
  const exited = once(child, 'exit');
  exited.catch(() => {});
  let owned = [];
  let optionalNetLogError;
  let firstHttpMs;
  let afterIdleBytes;
  const idle = [];
  const startup = [];
  let footprintMB;
  try {
    for (let attempt = 0; attempt < 600 && !firstHttpMs; attempt++) {
      if (child.exitCode !== null) throw new Error('The benchmark app exited during startup.');
      try {
        const response = await fetch(`${origin}/workspace`, { signal: AbortSignal.timeout(400) });
        if (response.ok) { await response.arrayBuffer(); firstHttpMs = Date.now() - start; }
      } catch {}
      if (!firstHttpMs) await delay(50);
    }
    if (!firstHttpMs) throw new Error('The benchmark app did not serve the workspace.');
    await delay(settleMs);
    const sampleInto = async (list) => {
      for (let sample = 0; sample < samplesPerRun; sample++) {
        if (sample) await delay(intervalMs);
        owned = await processes(child.pid);
        list.push({
          elapsedMs: Date.now() - start,
          rssKiB: owned.reduce((sum, row) => sum + row.rssKiB, 0),
          cpuSeconds: Number(owned.reduce((sum, row) => sum + row.cpuSeconds, 0).toFixed(3)),
          processCount: owned.length,
        });
      }
    };
    await sampleInto(startup);
    await delay(Math.max(0, idleAfterMs - (Date.now() - start)));
    for (let sample = 0; sample < samplesPerRun; sample++) {
      if (sample) await delay(intervalMs);
      owned = await processes(child.pid);
      idle.push({
        elapsedMs: Date.now() - start,
        rssKiB: owned.reduce((sum, row) => sum + row.rssKiB, 0),
        cpuSeconds: Number(owned.reduce((sum, row) => sum + row.cpuSeconds, 0).toFixed(3)),
        processCount: owned.length,
      });
    }
    // Physical footprint of the whole tree (what Activity Monitor shows as Memory): shared framework pages count once,
    // where summed RSS counts them in every helper process.
    try {
      if (platform() === 'darwin') {
        const { stdout } = await run('/usr/bin/footprint', owned.flatMap((row) => ['-p', String(row.pid)]));
        const match = stdout.match(/Summary Footprint:\s*([\d.]+)\s*(KB|MB|GB)/) ?? stdout.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
        if (match) footprintMB = Number(match[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[match[2]];
      } else {
        // Windows has no Activity Monitor-style physical footprint command. The settled
        // owned process-tree RSS is the documented comparable proxy for this platform.
        footprintMB = idle.at(-1)?.rssKiB / 1024;
      }
    } catch {}
    afterIdleBytes = await directoryBytes(profile);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await Promise.race([exited.catch(() => {}), delay(1500)]);
    if (platform() === 'win32') {
      try { await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']); } catch {}
    }
    for (const row of owned) { try { if (row.pid !== child.pid) process.kill(row.pid, 'SIGTERM'); } catch {} }
    for (let attempt = 0; attempt < 15 && await occupied(); attempt++) await delay(100);
  }
  let rendererRequestMs;
  try { rendererRequestMs = await verifyRendererNetwork(netLog, start); }
  catch (error) { optionalNetLogError = error.message; }
  return { run: index, profile: path.basename(profile), firstHttpMs, rendererRequestMs, optionalNetLogError, afterIdleBytes, footprintMB, startup, idle };
}

function percentile(values, rank) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * rank) - 1] ?? null;
}

const samples = [];
for (let index = 1; index <= Number(count); index++) {
  const result = await measure(index);
  samples.push(result);
  console.error(`Measured run ${index}: workspace HTTP ${result.firstHttpMs} ms, renderer ${result.rendererRequestMs ?? result.optionalNetLogError}`);
}
const rss = samples.flatMap(({ idle }) => idle.map((sample) => sample.rssKiB));
const startupRss = samples.flatMap(({ startup }) => startup.map((sample) => sample.rssKiB));
const cpu = samples.map(({ idle }) => {
  const first = idle[0], last = idle.at(-1);
  return 100 * Math.max(0, last.cpuSeconds - first.cpuSeconds) / ((last.elapsedMs - first.elapsedMs) / 1000) / cpus().length;
});
const renderer = samples.flatMap(({ rendererRequestMs }) => rendererRequestMs === undefined ? [] : [rendererRequestMs]);
const summary = {
  firstHttpMs: { p50: percentile(samples.map((sample) => sample.firstHttpMs), 0.5), p95: percentile(samples.map((sample) => sample.firstHttpMs), 0.95) },
  rendererRequestMs: { p50: percentile(renderer, 0.5), p95: percentile(renderer, 0.95) },
  idleFootprintMB: { p50: percentile(samples.map((sample) => sample.footprintMB).filter(Number.isFinite), 0.5), p95: percentile(samples.map((sample) => sample.footprintMB).filter(Number.isFinite), 0.95) },
  startupProcessTreeRssKiB: { p50: percentile(startupRss, 0.5), p95: percentile(startupRss, 0.95) },
  processTreeRssKiB: { p50: percentile(rss, 0.5), p95: percentile(rss, 0.95) },
  totalMachineCpuPercent: { p50: percentile(cpu, 0.5), p95: percentile(cpu, 0.95) },
};
await writeFile(output, JSON.stringify({ machine: { arch: arch(), os: release(), logicalCpus: cpus().length, ramBytes: totalmem() }, settleMs, intervalMs, samplesPerRun, summary, samples }, null, 2) + '\n');
