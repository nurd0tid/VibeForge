'use strict';
// Runs the tests the Builder generated (test/vibeforge) with `flutter test --machine` and keeps the last result of each
// file in the project, so it is still there when the app is opened again.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { environmentDefines } = require('./flutter-environments.cjs');
const { projectEnvironment, stopProcessTree } = require('./flutter-web-preview.cjs');

const testFile = /^test\/vibeforge\/[a-z0-9_]{1,80}_test\.dart$/;
const resultFile = path.join('.vibeforge', 'builder', 'test-results.json');
const maximumLogs = 200;

/** One line of --machine output, added to the results by file. */
function readEvent(line, run) {
  let event;
  try { event = JSON.parse(line); } catch { return false; }
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') return false;
  if (event.type === 'suite') run.suites.set(event.suite.id, event.suite.path);
  if (event.type === 'testStart') run.tests.set(event.test.id, { suite: event.test.suiteID, name: String(event.test.name), started: event.time, errors: [] });
  if (event.type === 'error') run.tests.get(event.testID)?.errors.push(String(event.error));
  if (event.type === 'print') {
    // The framework prints the failure of a widget test; the error event only says that there was one.
    const test = run.tests.get(event.testID);
    if (test) test.printed = `${test.printed ?? ''}${event.message}\n`.slice(0, 20_000);
  }
  if (event.type === 'testDone') {
    const test = run.tests.get(event.testID);
    const file = test && run.files.find((entry) => String(run.suites.get(test.suite)).split(path.sep).join('/').endsWith(entry));
    if (!file || (event.hidden && event.result === 'success')) return true;
    const passed = event.result === 'success' && !event.skipped;
    run.results[file] = { name: test.name, passed, milliseconds: event.time - test.started, ranAt: Date.now(), ...(!passed && { message: failure(test) }) };
  }
  return true;
}

/** The reason in a failed widget test's output, without the framework's frames and stack traces. */
function failure(test) {
  const printed = test.printed ?? '';
  const start = printed.search(/The following [^\n]* (?:was thrown|running a test)[^\n]*:\n/);
  if (start < 0) return (test.errors.join('\n') || printed || 'The test failed.').trim().slice(0, 4000);
  const body = printed.slice(printed.indexOf('\n', start) + 1);
  const end = body.search(/\n(?:When the exception was thrown|The relevant error-causing|The test description|This was caught|═{5})/);
  return (end < 0 ? body : body.slice(0, end)).trim().slice(0, 4000);
}

function makeFlutterTests({ resolveSdk, launch = spawn } = {}) {
  const runs = new Map();
  process.once('exit', () => { for (const run of runs.values()) if (run.child) stopProcessTree(run.child, true); });

  const kept = async (root) => {
    try {
      const value = JSON.parse(await fs.readFile(path.join(root, resultFile), 'utf8'));
      return Object.fromEntries(Object.entries(value).filter(([file, result]) => testFile.test(file) && typeof result?.passed === 'boolean'));
    } catch { return {}; }
  };
  async function status(root) {
    const run = runs.get(root);
    return { state: run?.state ?? 'idle', message: run?.message, files: run?.files ?? [], logs: run?.logs ?? [], results: { ...await kept(root), ...run?.results } };
  }

  async function start(root, run) {
    const finish = (state, message) => Object.assign(run, { state, message, child: undefined });
    let defines;
    try {
      const sdk = await resolveSdk(root);
      if (!sdk?.executable || !path.isAbsolute(sdk.executable) || !Array.isArray(sdk.prefix)) throw new Error('Choose an installed Flutter SDK in Flutter Devices.');
      defines = await environmentDefines(root, { privateOnly: true });
      if (run.cancelled) { finish('cancelled', 'The tests were stopped.'); return; }
      const code = await new Promise((resolve, reject) => {
        const child = launch(sdk.executable, [...sdk.prefix, '--suppress-analytics', 'test', '--machine', '--no-pub', ...(defines ? [`--dart-define-from-file=${defines.file}`] : []), ...run.files], {
          cwd: root, env: projectEnvironment(), detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        });
        run.child = child;
        for (const stream of [child.stdout, child.stderr]) {
          let pending = '';
          const add = (line) => {
            if (!line.trim() || readEvent(line, run) || /^\[\{"event":/.test(line)) return;
            run.logs.push(line.slice(0, 2000));
            if (run.logs.length > maximumLogs) run.logs.shift();
          };
          stream.setEncoding('utf8');
          stream.on('data', (chunk) => { const lines = (pending + chunk).split('\n'); pending = lines.pop().slice(-1024 * 1024); lines.forEach(add); });
          stream.once('end', () => add(pending));
        }
        child.once('error', reject);
        child.once('close', resolve);
      });
      if (run.cancelled) { finish('cancelled', 'The tests were stopped.'); return; }
      const missing = run.files.filter((file) => !run.results[file]);
      await fs.writeFile(path.join(root, resultFile), JSON.stringify({ ...await kept(root), ...run.results }, null, 2));
      if (missing.length) finish('failed', `${missing.length === run.files.length ? 'The tests' : missing.join(', ')} could not run. The output below says why.`);
      else finish('done', code === 0 || Object.values(run.results).some((result) => !result.passed) ? undefined : 'Flutter reported a problem after the tests.');
    } catch (error) {
      finish('failed', error?.code ? 'The tests could not be started. Check the Flutter SDK in Devices and SDK.' : error.message);
    } finally {
      await defines?.remove().catch(() => {});
    }
  }

  return {
    async handle(request, root) {
      const run = runs.get(root);
      if (request.action === 'cancelTests' && run?.state === 'running') {
        run.cancelled = true;
        if (run.child) {
          const { child } = run;
          stopProcessTree(child, false);
          setTimeout(() => { if (run.child === child) stopProcessTree(child, true); }, 3000).unref();
        }
      }
      if (request.action !== 'runTests') return status(root);
      const files = request.files;
      if (!Array.isArray(files) || !files.length || files.length > 100 || !files.every((file) => typeof file === 'string' && testFile.test(file))) throw new Error('Choose a test to run.');
      if (run?.state === 'running') throw new Error('Tests are running. Wait for them or stop them.');
      for (const file of files) if (!(await fs.lstat(path.join(root, file)).catch(() => null))?.isFile()) throw new Error(`${file} is not there. Generate Dart first.`);
      const next = { state: 'running', files: [...new Set(files)], results: {}, suites: new Map(), tests: new Map(), logs: [] };
      runs.set(root, next);
      void start(root, next);
      return status(root);
    },
  };
}

module.exports = { makeFlutterTests, readEvent };
