import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cancelRun, claimRun, detectFrameworks, discoverTests, findFlutter, runTests, type RunEvent, type TestFile } from './test-runner.ts';

async function project(files: Record<string, string>) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-test-runner-')));
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

async function run(root: string, request: Parameters<typeof runTests>[2]) {
  const events: RunEvent[] = [];
  const summary = await runTests(root, root, request, (event) => events.push(event), new AbortController().signal);
  const final = new Map<string, { status: string; message?: string; expected?: string; actual?: string; line?: number; kind: string }>();
  for (const event of events) if (event.type === 'result' && event.result.status !== 'running') final.set(event.result.id, event.result);
  return { summary, events, final };
}

const NODE_TEST = [
  "import test, { describe, it } from 'node:test';",
  "import assert from 'node:assert/strict';",
  '',
  "test('adds numbers', () => {",
  '  assert.equal(1 + 1, 2);',
  '});',
  '',
  "describe('math', () => {",
  "  it('fails on purpose', () => {",
  '    assert.equal(1 + 1, 3);',
  '  });',
  '});',
  '',
].join('\n');

test('node:test project: discovery finds both tests with lines; run all, run one by name', async () => {
  const root = await project({ 'package.json': JSON.stringify({ name: 'probe', type: 'module', scripts: { test: 'node --test' } }), 'math.test.mjs': NODE_TEST, 'lib.mjs': 'export const x = 1;\n' });
  try {
    assert.deepEqual(detectFrameworks(root).frameworks, ['node']);
    const found = await discoverTests(root, '/client/project');
    assert.equal(found.tests, 2);
    const file = found.files[0] as TestFile;
    assert.equal(file.file, path.join('/client/project', 'math.test.mjs'));
    assert.equal(file.framework, 'node');
    assert.deepEqual(file.items.map((item) => [item.id, item.line]), [['math.test.mjs::adds numbers', 4], ['math.test.mjs::math', 8]]);
    assert.deepEqual(file.items[1].children.map((item) => [item.id, item.line]), [['math.test.mjs::math > fails on purpose', 9]]);

    const all = await run(root, {});
    assert.equal(all.summary.passed, 1);
    assert.equal(all.summary.failed, 1);
    assert.equal(all.summary.cancelled, false);
    assert.equal(all.final.get('math.test.mjs::adds numbers')?.status, 'passed');
    const failure = all.final.get('math.test.mjs::math > fails on purpose');
    assert.equal(failure?.status, 'failed');
    assert.equal(failure?.line, 9);
    assert.match(failure?.message ?? '', /strictly equal/);
    assert.equal(failure?.expected, '3');
    assert.equal(failure?.actual, '2');
    assert.ok(all.events.some((event) => event.type === 'start' && event.framework === 'node'));

    const one = await run(root, { framework: 'node', file: path.join(root, 'math.test.mjs'), path: ['adds numbers'], kind: 'test' });
    assert.deepEqual([...one.final.keys()], ['math.test.mjs::adds numbers']);
    assert.equal(one.summary.passed, 1);
    assert.equal(one.summary.failed, 0);

    const suite = await run(root, { framework: 'node', file: path.join(root, 'math.test.mjs'), path: ['math'], kind: 'suite' });
    assert.deepEqual([...suite.final.keys()].sort(), ['math.test.mjs::math', 'math.test.mjs::math > fails on purpose']);
    assert.equal(suite.summary.failed, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('project tests do not see VibeForge settings or its stored token', async () => {
  const root = await project({ 'env.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('clean', () => { assert.deepEqual([process.env.NOCODB_API_TOKEN, process.env.VIBEFORGE_DATA_DIR], [undefined, undefined]); assert.ok(process.env.PATH ?? process.env.Path); });\n" });
  const before = { token: process.env.NOCODB_API_TOKEN, dir: process.env.VIBEFORGE_DATA_DIR };
  Object.assign(process.env, { NOCODB_API_TOKEN: 'fixture', VIBEFORGE_DATA_DIR: '/fixture' });
  try { assert.equal((await run(root, {})).summary.passed, 1); } finally {
    if (before.token === undefined) delete process.env.NOCODB_API_TOKEN; else process.env.NOCODB_API_TOKEN = before.token;
    if (before.dir === undefined) delete process.env.VIBEFORGE_DATA_DIR; else process.env.VIBEFORGE_DATA_DIR = before.dir;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a run can be cancelled and only one run per project is allowed at a time', async () => {
  const root = await project({ 'slow.test.mjs': "import test from 'node:test';\ntest('waits', async () => { await new Promise((resolve) => setTimeout(resolve, 60000)); });\n" });
  try {
    const claim = claimRun(root);
    assert.ok(claim);
    assert.equal(claimRun(root), null);
    const events: RunEvent[] = [];
    const started = Date.now();
    const running = runTests(root, root, { framework: 'node' }, (event) => events.push(event), claim.signal);
    // node --test reports a file's events when that file finishes, so wait for the process start instead of a result.
    while (!events.some((event) => event.type === 'start')) await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(cancelRun(root), true);
    const summary = await running;
    claim.release();
    assert.equal(summary.cancelled, true);
    assert.ok(Date.now() - started < 20000, 'the test process was stopped');
    assert.ok(claimRun(root), 'a new run can start after the first one ended');
    cancelRun(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Vitest and Jest run through the project-local package binary with report file, file and name filters', async () => {
  // No network here, so the real packages cannot be installed; these stand-ins check the arguments VibeForge passes and
  // write a report in the documented JSON shape. Report parsing itself is covered in test-runner-parse.test.ts.
  const fake = (name: string) => `const fs = require('node:fs');
const args = process.argv.slice(2);
const out = args.find((arg) => arg.startsWith('--outputFile=')).slice('--outputFile='.length);
const file = ${name === 'jest' ? "args[args.indexOf('--runTestsByPath') + 1]" : "args.find((arg) => arg.endsWith('.test.js'))"};
const filter = args[args.indexOf('-t') + 1];
fs.writeFileSync(out, JSON.stringify({ testResults: [{ name: file, status: 'passed', assertionResults: [
  { ancestorTitles: ['suite'], title: 'case', status: 'passed', duration: 2, failureMessages: [], location: { line: 2, column: 3 } },
  { ancestorTitles: [], title: JSON.stringify(args.filter((arg) => !arg.startsWith('--outputFile') && !arg.includes('${name}'))), status: 'pending', failureMessages: [] },
] }] }));
console.log('filter', filter);
`;
  for (const name of ['vitest', 'jest'] as const) {
    const root = await project({
      'package.json': JSON.stringify({ devDependencies: { [name]: '*' } }),
      [`node_modules/${name}/package.json`]: JSON.stringify({ name, bin: { [name]: `bin/${name}.js` } }),
      [`node_modules/${name}/bin/${name}.js`]: fake(name),
      'a.test.js': "describe('suite', () => {\n  it('case', () => {});\n});\n",
    });
    try {
      assert.deepEqual(detectFrameworks(root), { frameworks: [name], missing: [] });
      const { final, summary, events } = await run(root, { framework: name, file: path.join(root, 'a.test.js'), path: ['suite', 'case'], kind: 'test' });
      assert.equal(final.get('a.test.js::suite > case')?.status, 'passed');
      assert.equal(final.get('a.test.js::suite > case')?.line, 2);
      const echoed = [...final.keys()].find((key) => key.startsWith('a.test.js::['))!;
      const args = JSON.parse(echoed.slice('a.test.js::'.length)) as string[];
      assert.ok(args.includes('-t') && args.includes('^suite case$'), `${name} name filter: ${args}`);
      if (name === 'jest') assert.ok(args.includes('--json') && args.includes('--testLocationInResults') && args.includes('--runTestsByPath'));
      else assert.ok(args.includes('run') && args.includes('--reporter=json'));
      assert.equal(summary.passed, 1);
      assert.equal(summary.skipped, 1);
      assert.ok(events.some((event) => event.type === 'output' && event.text.includes('filter ^suite case$')));
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
  const missing = await project({ 'package.json': JSON.stringify({ devDependencies: { vitest: '*' } }), 'b.test.js': "test('x', () => {});\n" });
  try {
    assert.match(detectFrameworks(missing).missing[0]?.reason ?? '', /not installed/);
    const { summary, events } = await run(missing, { framework: 'vitest' });
    assert.match(summary.error ?? '', /Vitest is not installed/);
    assert.ok(events.some((event) => event.type === 'error'));
  } finally {
    await fs.rm(missing, { recursive: true, force: true });
  }
});

const FLUTTER_TEST = [
  "import 'package:flutter_test/flutter_test.dart';",
  '',
  'void main() {',
  "  test('adds', () {",
  '    expect(1 + 1, 2);',
  '  });',
  "  group('math', () {",
  "    test('fails here', () {",
  '      expect(1 + 1, 3);',
  '    });',
  "    test('skipped', () {}, skip: true);",
  '  });',
  '}',
  '',
].join('\n');

test('Flutter project: flutter test --machine results map to the discovered tests', { timeout: 300000 }, async (t) => {
  const root = await project({
    'pubspec.yaml': 'name: runner_probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\ndev_dependencies:\n  flutter_test:\n    sdk: flutter\n',
    'test/math_test.dart': FLUTTER_TEST,
  });
  try {
    const flutter = findFlutter(root);
    if (!flutter) { t.skip('The Flutter SDK is not installed on this machine.'); return; }
    const { execFileSync } = await import('node:child_process');
    execFileSync(flutter.command, [...flutter.prefix, 'pub', 'get', '--offline'], { cwd: root, stdio: 'ignore' });
    const found = await discoverTests(root);
    assert.deepEqual(found.frameworks, ['flutter']);
    assert.equal(found.tests, 3);
    assert.deepEqual(found.files[0].items[1].children.map((item) => [item.id, item.line, item.modifier]), [['test/math_test.dart::math > fails here', 8, undefined], ['test/math_test.dart::math > skipped', 11, 'skip']]);

    const all = await run(root, {});
    assert.equal(all.final.get('test/math_test.dart::adds')?.status, 'passed');
    const failure = all.final.get('test/math_test.dart::math > fails here');
    assert.equal(failure?.status, 'failed');
    assert.equal(failure?.line, 8);
    assert.equal(failure?.expected, '<3>');
    assert.equal(failure?.actual, '<2>');
    assert.equal(all.final.get('test/math_test.dart::math > skipped')?.status, 'skipped');
    assert.deepEqual([all.summary.passed, all.summary.failed, all.summary.skipped], [1, 1, 1]);

    const one = await run(root, { framework: 'flutter', file: path.join(root, 'test', 'math_test.dart'), path: ['math', 'fails here'], kind: 'test' });
    assert.deepEqual([...one.final.keys()], ['test/math_test.dart::math > fails here']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Dart package: dart test --reporter json results map to the discovered tests (real SDK, offline pub cache)', { timeout: 300000 }, async (t) => {
  const { findDart } = await import('./language-server.ts');
  const root = await project({
    'pubspec.yaml': 'name: dart_runner_probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\ndev_dependencies:\n  test: any\n',
    'test/calc_test.dart': [
      "import 'package:test/test.dart';",
      '',
      'int add(int a, int b) => a + b;',
      '',
      'void main() {',
      "  test('adds', () {",
      '    expect(add(2, 3), 5);',
      '  });',
      "  group('calc', () {",
      "    test('fails here', () {",
      '      expect(add(1, 1), 3);',
      '    });',
      "    test('skipped', () {}, skip: 'not now');",
      '  });',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const dart = findDart(root);
    if (!dart) { t.skip('The Dart SDK is not installed on this machine.'); return; }
    const { execFileSync } = await import('node:child_process');
    try {
      execFileSync(dart, ['pub', 'get', '--offline'], { cwd: root, stdio: 'ignore' });
    } catch {
      t.skip('package:test is not in the local pub cache (no network in tests).');
      return;
    }
    const found = await discoverTests(root);
    assert.deepEqual(found.frameworks, ['dart']);
    assert.equal(found.tests, 3);
    const all = await run(root, {});
    assert.equal(all.final.get('test/calc_test.dart::adds')?.status, 'passed');
    const failure = all.final.get('test/calc_test.dart::calc > fails here');
    assert.equal(failure?.status, 'failed');
    assert.equal(failure?.line, 10);
    assert.equal(failure?.expected, '<3>');
    assert.equal(failure?.actual, '<2>');
    assert.equal(all.final.get('test/calc_test.dart::calc > skipped')?.status, 'skipped');
    assert.deepEqual([all.summary.passed, all.summary.failed, all.summary.skipped], [1, 1, 1]);
    const one = await run(root, { framework: 'dart', file: path.join(root, 'test', 'calc_test.dart'), path: ['adds'], kind: 'test' });
    assert.deepEqual([...one.final.keys()], ['test/calc_test.dart::adds']);
    assert.equal(one.summary.passed, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
