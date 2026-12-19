import { childEnvironment } from './child-env.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findDart, searchPath } from './language-server.ts';
import {
  countTests, DartEventParser, escapeRegExp, NODE_REPORTER_SOURCE, NodeReporterParser, parseJestReport, parseTestSource,
  type TestFile, type TestFramework, type TestKind, type TestResult,
} from './test-runner-parse.ts';

// Test discovery and runs for the Code Workspace. Discovery reads the project's manifests and statically parses test
// files; a run starts the project's own test tool (node --test, Vitest, Jest, flutter test, dart test) with machine
// output, maps it to results while it runs, and can be cancelled. Commands are argument arrays (never a shell string),
// the working folder is the project, and nothing is downloaded: a missing local tool is reported instead.

export type { TestFile, TestFramework, TestItem, TestResult, TestStatus } from './test-runner-parse.ts';

export type Detection = { frameworks: TestFramework[]; missing: { framework: TestFramework; reason: string }[] };
export type Discovery = Detection & { files: TestFile[]; tests: number; truncated: boolean };
export type RunRequest = { framework?: TestFramework; file?: string; path?: string[]; kind?: TestKind; timeoutMs?: number };
export type RunEvent =
  | { type: 'start'; framework: TestFramework; command: string }
  | { type: 'result'; result: TestResult }
  | { type: 'output'; text: string }
  | { type: 'error'; framework?: TestFramework; message: string }
  | { type: 'done'; summary: RunSummary };
export type RunSummary = { passed: number; failed: number; skipped: number; durationMs: number; cancelled: boolean; exitCode: number | null; error?: string };

const SKIP_DIRS = new Set(['node_modules', '.git', 'build', '.dart_tool', 'dist', '.next', 'out', 'coverage', '.turbo', '.fvm', 'Pods', '.gradle', '.idea', '.vscode', 'release']);
const MAX_ENTRIES = 20000;
const MAX_FILES = 500;
const MAX_SOURCE = 1024 * 1024;
const MAX_OUTPUT = 512 * 1024;
const JS_TEST = /(?:\.|_|-)(?:test|spec)\.[cm]?[jt]sx?$/i;
const JS_SOURCE = /\.[cm]?[jt]sx?$/i;
const windows = process.platform === 'win32';

const exists = (file: string) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const readJson = (file: string) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { return null; } };

function which(name: string) {
  const names = windows ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name];
  for (const dir of searchPath()) for (const file of names) if (exists(path.join(dir, file))) return path.join(dir, file);
  return undefined;
}

// ------------------------------------------------------------------------------------------------ tools

/** A package's own executable script (from its package.json `bin`), run with Node: works the same on every OS. */
export function localPackageBin(root: string, pkg: string, bin = pkg) {
  const dir = path.join(root, 'node_modules', pkg);
  const manifest = readJson(path.join(dir, 'package.json'));
  if (!manifest) return undefined;
  const field = manifest.bin;
  const relative = typeof field === 'string' ? field : field && typeof field === 'object' ? (field as Record<string, string>)[bin] : undefined;
  const file = relative ? path.join(dir, relative) : undefined;
  return file && exists(file) ? file : undefined;
}

/** Node for the user's tests: the one on PATH, else this app's runtime (Electron's, as plain Node). */
function nodeCommand(): { command: string; env: Record<string, string> } {
  const found = which('node');
  if (found) return { command: found, env: {} };
  return { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

/** Flutter: the project's FVM SDK, FLUTTER_ROOT, or flutter on PATH. On Windows the tool snapshot runs with Flutter's Dart. */
export function findFlutter(root: string, env: NodeJS.ProcessEnv = process.env): { command: string; prefix: string[] } | undefined {
  const roots: string[] = [path.join(root, '.fvm', 'flutter_sdk')];
  if (env.FLUTTER_ROOT) roots.push(env.FLUTTER_ROOT);
  const onPath = which('flutter');
  if (onPath) { try { roots.push(path.dirname(path.dirname(fs.realpathSync(onPath)))); } catch { /* broken link */ } }
  for (const sdk of roots) {
    if (windows) {
      const dart = path.join(sdk, 'bin', 'cache', 'dart-sdk', 'bin', 'dart.exe');
      const snapshot = path.join(sdk, 'bin', 'cache', 'flutter_tools.snapshot');
      if (exists(dart) && exists(snapshot)) return { command: dart, prefix: [snapshot] };
    } else if (exists(path.join(sdk, 'bin', 'flutter'))) return { command: path.join(sdk, 'bin', 'flutter'), prefix: [] };
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------ detection

export function detectFrameworks(root: string): Detection {
  const frameworks = new Set<TestFramework>();
  const missing: Detection['missing'] = [];
  const pkg = readJson(path.join(root, 'package.json'));
  if (pkg) {
    const deps = { ...(pkg.dependencies as object ?? {}), ...(pkg.devDependencies as object ?? {}) } as Record<string, string>;
    const scripts = Object.values((pkg.scripts as Record<string, string>) ?? {}).join('\n');
    if ('vitest' in deps || /\bvitest\b/.test(scripts)) frameworks.add('vitest');
    if ('jest' in deps || /\bjest\b/.test(scripts)) frameworks.add('jest');
    if (/\bnode\b[^\n]*--test\b/.test(scripts)) frameworks.add('node');
    if (frameworks.has('vitest') && !localPackageBin(root, 'vitest')) missing.push({ framework: 'vitest', reason: 'Vitest is listed but not installed. Install the project dependencies (for example npm install), then refresh.' });
    if (frameworks.has('jest') && !localPackageBin(root, 'jest')) missing.push({ framework: 'jest', reason: 'Jest is listed but not installed. Install the project dependencies (for example npm install), then refresh.' });
  }
  let pubspec = '';
  try { pubspec = fs.readFileSync(path.join(root, 'pubspec.yaml'), 'utf8'); } catch { /* not a Dart project */ }
  if (pubspec) {
    if (/^\s+flutter_test\s*:/m.test(pubspec) || /^\s+flutter\s*:\s*\n\s+sdk\s*:\s*flutter/m.test(pubspec)) {
      frameworks.add('flutter');
      if (!findFlutter(root)) missing.push({ framework: 'flutter', reason: 'Flutter tests need the Flutter SDK. Install Flutter, or open Setup to locate it.' });
    } else {
      frameworks.add('dart');
      if (!findDart(root)) missing.push({ framework: 'dart', reason: 'Dart tests need the Dart or Flutter SDK. Install it, or open Setup to locate it.' });
      if (!/^\s+test\s*:/m.test(pubspec)) missing.push({ framework: 'dart', reason: 'Add the "test" package to dev_dependencies to run Dart tests.' });
    }
  }
  return { frameworks: [...frameworks], missing };
}

/** Which tool runs a JavaScript or TypeScript test file: its imports decide, then the project's configured runner. */
function jsFramework(source: string, detected: TestFramework[]): TestFramework {
  if (/from\s+['"]vitest['"]|require\(['"]vitest['"]\)/.test(source)) return 'vitest';
  if (/['"]node:test['"]/.test(source)) return 'node';
  if (/['"]@jest\/globals['"]/.test(source)) return 'jest';
  if (detected.includes('vitest')) return 'vitest';
  if (detected.includes('jest')) return 'jest';
  return 'node';
}

/** Test files with their suites and tests (parsed from source, nothing is run). `clientRoot` names files as the client knows them. */
export async function discoverTests(root: string, clientRoot = root): Promise<Discovery> {
  const detection = detectFrameworks(root);
  const files: TestFile[] = [];
  let visited = 0;
  let truncated = false;
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift()!;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++visited > MAX_ENTRIES || files.length >= MAX_FILES) { truncated = true; break; }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) queue.push(full); continue; }
      if (!entry.isFile()) continue;
      const relative = path.relative(root, full).split(path.sep).join('/');
      const dart = entry.name.endsWith('_test.dart') && /^(?:test|integration_test)\//.test(relative);
      const js = JS_SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')
        && (JS_TEST.test(entry.name) || relative.includes('__tests__/') || /^test\/.+\.[cm]?js$/.test(relative));
      if (!dart && !js) continue;
      const info = await fsp.stat(full).catch(() => null);
      if (!info || info.size > MAX_SOURCE) continue;
      const source = await fsp.readFile(full, 'utf8').catch(() => '');
      const items = parseTestSource(source, relative, dart ? 'dart' : 'js');
      if (!items.length) continue;
      const framework = dart ? (detection.frameworks.includes('flutter') ? 'flutter' : 'dart') : jsFramework(source, detection.frameworks);
      files.push({ file: path.join(clientRoot, ...relative.split('/')), relative, framework, items });
    }
    if (truncated) break;
  }
  const frameworks = [...new Set([...detection.frameworks, ...files.map((file) => file.framework)])];
  return { frameworks, missing: detection.missing, files, tests: files.reduce((sum, file) => sum + countTests(file.items), 0), truncated };
}

// ------------------------------------------------------------------------------------------------ runs

type Plan = { command: string; args: string[]; env: Record<string, string>; report?: string; parse: 'node' | 'jest' | 'dart'; cleanup?: string };

/** A name filter for frameworks that match the full name (ancestors joined by spaces) against a regular expression. */
const namePattern = (names: string[], kind: TestKind | undefined) => `^${escapeRegExp(names.join(' '))}${kind === 'suite' ? '(?: |$)' : '$'}`;

async function plan(root: string, framework: TestFramework, request: RunRequest): Promise<Plan> {
  const file = request.file;
  const names = request.path?.length ? request.path.map((name) => name.replace(/ #\d+$/, '')) : undefined;
  switch (framework) {
    case 'node': {
      const node = nodeCommand();
      const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'vibeforge-tests-'));
      const reporter = path.join(temp, 'reporter.mjs');
      await fsp.writeFile(reporter, NODE_REPORTER_SOURCE);
      const reporterSpecifier = windows ? pathToFileURL(reporter).href : reporter;
      const args = ['--test', `--test-reporter=${reporterSpecifier}`, '--test-reporter-destination=stdout'];
      const major = Number(/^v(\d+)/.exec(process.version)?.[1] ?? 0);
      if (node.command === process.execPath && major < 23 && (!file || /\.[cm]?tsx?$/.test(file))) args.push('--experimental-strip-types');
      if (names) args.push(`--test-name-pattern=${namePattern(names, request.kind)}`);
      if (file) args.push(file);
      return { command: node.command, args, env: node.env, parse: 'node', cleanup: temp };
    }
    case 'vitest':
    case 'jest': {
      const bin = localPackageBin(root, framework);
      if (!bin) throw new Error(`${framework === 'vitest' ? 'Vitest' : 'Jest'} is not installed in this project. Install the project dependencies (for example npm install), then run the tests again.`);
      const node = nodeCommand();
      const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'vibeforge-tests-'));
      const report = path.join(temp, 'report.json');
      const args = framework === 'vitest'
        ? [bin, 'run', '--reporter=json', `--outputFile=${report}`, ...(file ? [file] : []), ...(names ? ['-t', namePattern(names, request.kind)] : [])]
        : [bin, '--json', '--testLocationInResults', `--outputFile=${report}`, '--ci', ...(file ? ['--runTestsByPath', file] : []), ...(names ? ['-t', namePattern(names, request.kind)] : [])];
      return { command: node.command, args, env: { ...node.env, CI: '1', FORCE_COLOR: '0' }, report, parse: 'jest', cleanup: temp };
    }
    case 'flutter': {
      const flutter = findFlutter(root);
      if (!flutter) throw new Error('Flutter tests need the Flutter SDK. Install Flutter, or open Setup to locate it.');
      const args = [...flutter.prefix, 'test', '--machine', ...(file ? [file] : []), ...(names ? ['--name', namePattern(names, request.kind)] : [])];
      return { command: flutter.command, args, env: {}, parse: 'dart' };
    }
    case 'dart': {
      const dart = findDart(root);
      if (!dart) throw new Error('Dart tests need the Dart or Flutter SDK. Install it, or open Setup to locate it.');
      const args = ['test', '--reporter', 'json', ...(file ? [file] : []), ...(names ? ['--name', namePattern(names, request.kind)] : [])];
      return { command: dart, args, env: {}, parse: 'dart' };
    }
  }
}

function stopTree(child: ChildProcess, force: boolean) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    return;
  }
  // The whole process group: a tool that already exited can leave workers (one per test file) holding the output open.
  try { process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { if (child.exitCode === null) child.kill(force ? 'SIGKILL' : 'SIGTERM'); }
}

/** Runs one framework's tests in `root`, reporting results as they arrive. Resolves when the tool has exited. */
async function runFramework(root: string, clientRoot: string, framework: TestFramework, request: RunRequest, emit: (event: RunEvent) => void, signal: AbortSignal) {
  const relative = (file: string) => path.relative(root, path.isAbsolute(file) ? realFile(file) : path.join(root, file)).split(path.sep).join('/');
  const display = (file: string) => path.join(clientRoot, ...relative(file).split('/'));
  const steps = await plan(root, framework, request);
  emit({ type: 'start', framework, command: [path.basename(steps.command), ...steps.args.map((arg) => (arg.length > 120 ? `${arg.slice(0, 117)}…` : arg))].join(' ') });
  const nodeParser = new NodeReporterParser(relative, display);
  const dartParser = new DartEventParser(relative, display);
  let outputBytes = 0;
  const output = (text: string) => {
    if (!text || outputBytes > MAX_OUTPUT) return;
    outputBytes += text.length;
    emit({ type: 'output', text: outputBytes > MAX_OUTPUT ? `${text}\n… output truncated` : text });
  };
  const onLine = (line: string) => {
    const parsed = steps.parse === 'node' ? nodeParser.line(line) : steps.parse === 'dart' ? dartParser.line(line) : { output: line };
    if (parsed.result) emit({ type: 'result', result: parsed.result });
    if (parsed.output !== undefined) output(parsed.output);
  };
  // A runner started from inside another node:test run must not think it is that run's child.
  const env = childEnvironment({ ...steps.env, NO_COLOR: '1' });
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(steps.command, steps.args, {
    cwd: root, env, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const collect = (stream: NodeJS.ReadableStream | null, handle: (line: string) => void) => {
    let pending = '';
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk: string) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop()!.slice(-65536);
      for (const line of lines) handle(line.replace(/\r$/, ''));
    });
    stream?.on('end', () => { if (pending) handle(pending); });
  };
  collect(child.stdout, onLine);
  collect(child.stderr, output);
  const abort = () => { stopTree(child, false); setTimeout(() => stopTree(child, true), 2000).unref?.(); };
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { emit({ type: 'error', framework, message: `The ${framework} run took longer than ${Math.round((request.timeoutMs ?? 600000) / 1000)} s and was stopped.` }); abort(); }, request.timeoutMs ?? 600000);
  const exitCode = await new Promise<number | null>((resolve) => {
    child.once('error', (error) => { emit({ type: 'error', framework, message: `Could not start ${path.basename(steps.command)}: ${error.message}` }); resolve(null); });
    child.once('close', (code) => resolve(code));
  });
  clearTimeout(timer);
  signal.removeEventListener('abort', abort);
  if (steps.report && !signal.aborted) {
    const report = await fsp.readFile(steps.report, 'utf8').then(JSON.parse, () => null);
    if (report) for (const result of parseJestReport(report, relative, display)) emit({ type: 'result', result });
    else if (exitCode !== 0) emit({ type: 'error', framework, message: `${framework === 'vitest' ? 'Vitest' : 'Jest'} exited without a report. See the output for details.` });
  }
  if (steps.cleanup) await fsp.rm(steps.cleanup, { recursive: true, force: true }).catch(() => undefined);
  return exitCode;
}

function realFile(file: string) { try { return fs.realpathSync(file); } catch { return file; } }

/**
 * Runs tests: one framework (with an optional file and test/suite name path), or every framework found in the project.
 * Emits progress events and a final `done` with the counts.
 */
export async function runTests(root: string, clientRoot: string, request: RunRequest, emit: (event: RunEvent) => void, signal: AbortSignal): Promise<RunSummary> {
  const started = Date.now();
  const summary: RunSummary = { passed: 0, failed: 0, skipped: 0, durationMs: 0, cancelled: false, exitCode: 0 };
  const final = new Map<string, TestResult['status']>();
  const track = (event: RunEvent) => {
    if (event.type === 'result' && event.result.kind !== 'suite' && event.result.status !== 'running') final.set(event.result.id, event.result.status);
    emit(event);
  };
  let frameworks: TestFramework[];
  if (request.framework) frameworks = [request.framework];
  else {
    const found = await discoverTests(root, clientRoot);
    frameworks = found.frameworks.filter((framework) => found.files.some((file) => file.framework === framework));
    if (!frameworks.length) summary.error = 'No tests were found in this project.';
  }
  try {
    for (const framework of frameworks) {
      if (signal.aborted) break;
      try {
        const code = await runFramework(root, clientRoot, framework, { ...request, framework }, track, signal);
        if (code !== 0 && summary.exitCode === 0) summary.exitCode = code;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The tests could not run.';
        emit({ type: 'error', framework, message });
        summary.error = summary.error ? `${summary.error}\n${message}` : message;
        summary.exitCode = null;
      }
    }
  } finally {
    for (const status of final.values()) if (status === 'passed') summary.passed++; else if (status === 'failed') summary.failed++; else if (status === 'skipped') summary.skipped++;
    summary.cancelled = signal.aborted;
    summary.durationMs = Date.now() - started;
    emit({ type: 'done', summary });
  }
  return summary;
}

// ------------------------------------------------------------------------------------------------ one run per project

const runtime = globalThis as typeof globalThis & { vibeForgeTestRuns?: Map<string, AbortController> };
const runs = runtime.vibeForgeTestRuns ??= new Map<string, AbortController>();

/** Starts a run for the project, refusing a second one while the first is still going. */
export function claimRun(root: string) {
  if (runs.has(root)) return null;
  const controller = new AbortController();
  runs.set(root, controller);
  return { signal: controller.signal, release: () => { if (runs.get(root) === controller) runs.delete(root); } };
}

export function cancelRun(root: string) {
  const controller = runs.get(root);
  controller?.abort();
  return Boolean(controller);
}
