// Real Flutter checks for what surrounds an app: generated tests that pass and fail for the right reason, and builds
// for two environments that each talk only to their own server. Uses the local pub cache and stand-in servers.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { generate } from '../src/lib/flutter-builder/dart.ts';
import { testFiles } from '../src/lib/flutter-builder/app-tests.ts';

const { makeDartFormatter, makeFlutterBuilder } = createRequire(import.meta.url)('../desktop/flutter-builder.cjs');
const { makeFlutterBuild } = createRequire(import.meta.url)('../desktop/flutter-build.cjs');
const { makeFlutterTests } = createRequire(import.meta.url)('../desktop/flutter-tests.cjs');
const flutter = await fs.realpath(process.env.FLUTTER ?? spawnSync('which', ['flutter'], { encoding: 'utf8' }).stdout.trim());
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-delivery-')));
const project = path.join(workspace, 'orders');
const pass = (text) => console.log(`PASS ${text}`);
const run = (command, args, cwd = project) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed\n${`${result.stdout}\n${result.stderr}`.slice(-6000)}`);
  return result.stdout;
};
const servers = [];
/** A stand-in shop that answers the list of orders and counts its requests. */
async function shop(order) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url} ${request.headers['x-key'] ?? ''}`);
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' });
    response.end(JSON.stringify({ title: order }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

try {
  run(flutter, ['create', '--offline', '--no-pub', '--platforms=web', '--project-name', 'orders', project], workspace);
  const [dev, stage] = [await shop('Dev order'), await shop('Staging order')];
  const sdk = { executable: flutter, prefix: [], root: path.dirname(path.dirname(flutter)) };
  const builder = makeFlutterBuilder({
    formatter: makeDartFormatter(async () => path.join(path.dirname(flutter), 'cache', 'dart-sdk', 'bin', 'dart')),
    pubAdd: { resolveSdk: async () => sdk }, tests: makeFlutterTests({ resolveSdk: async () => sdk }), build: makeFlutterBuild({ resolveSdk: async () => sdk }),
  });
  const send = async (request) => { const { data, error } = await builder.handle({ projectPath: project, ...request }); if (error) throw new Error(error); return data; };
  let count = 0;
  let { document } = await send({ action: 'create', document: createDocument('Orders', () => `w${++count}`) });
  const edit = async (...operations) => { ({ document } = await send({ action: 'save', revision: document.revision, document: { ...applyOperations(document, operations), revision: document.revision + 1 } })); };
  const write = async () => { const result = await send({ action: 'generate', files: generate(document) }); assert.deepEqual([result.conflicts, result.missingDependencies], [[], []]); return result; };
  await edit(
    { type: 'setEnvironments', value: {
      active: 'dev', variables: [{ name: 'apiBase' }, { name: 'apiKey', private: true }],
      environments: [{ id: 'dev', name: 'Development', values: { apiBase: dev.url } }, { id: 'stage', name: 'Staging', values: { apiBase: stage.url } }],
    } },
    { type: 'setApiCall', call: { id: 'load', name: 'Load order', method: 'GET', url: '[env:apiBase]/orders/[id]', headers: [{ name: 'x-key', value: '[env:apiKey]' }], params: [{ name: 'full', value: 'true' }], body: '', variables: [{ name: 'id', type: 'int', initial: 7 }], paths: [{ name: 'title', path: '$.title', type: 'String' }] } },
    { type: 'addVariable', scope: 'page', pageId: 'w1', variable: { name: 'title', type: 'String', initial: 'No order yet' } },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: 'w3' },
    { type: 'setBinding', id: 'title', prop: 'text', ref: { scope: 'page', name: 'title' } },
    { type: 'addWidget', id: 'note', widgetType: 'TextField', parentId: 'w3' },
    { type: 'addWidget', id: 'load', widgetType: 'Button', parentId: 'w3', props: { label: 'Load the order that a customer placed' } },
    { type: 'setActions', id: 'load', trigger: 'onTap', actions: [
      { type: 'apiCall', call: 'load', args: {}, output: 'answer' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'answer', field: 'succeeded' }, op: '==', right: { literal: true } }] },
        then: [{ type: 'updateState', target: { scope: 'page', name: 'title' }, operation: 'set', value: { output: 'answer', field: 'title' } }],
        else: [{ type: 'snackBar', message: { output: 'answer', field: 'errorMessage' } }] },
    ] },
    { type: 'addPage', id: 'done', rootId: 'doneRoot', name: 'Done', route: '/done' },
    { type: 'addWidget', id: 'thanks', widgetType: 'Text', parentId: 'doneRoot', props: { text: 'Thank you' } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: 'w3', props: { label: 'Finish' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'done' }] },
    ...[
      { id: 't1', name: 'Loads an order', page: 'w1', answers: [{ call: 'load', status: 200, body: '{"title": "Two lamps"}' }], steps: [
        { type: 'seeText', text: 'No order yet', shown: true }, { type: 'enterText', widget: 'note', text: 'Ring twice' }, { type: 'tap', widget: 'load' }, { type: 'seeText', text: 'Two lamps', shown: true }, { type: 'seeText', text: 'No order yet', shown: false },
        { type: 'tap', widget: 'go' }, { type: 'seeText', text: 'Thank you', shown: true }] },
      { id: 't2', name: 'Shows why the server failed', page: 'w1', answers: [{ call: 'load', status: 503, body: '' }], steps: [{ type: 'tap', widget: 'load' }, { type: 'seeText', text: 'status 503', shown: true }, { type: 'seeText', text: 'No order yet', shown: true }] },
      { id: 't3', name: 'No connection', page: 'w1', answers: [{ call: 'load', status: 0, body: '' }], steps: [{ type: 'tap', widget: 'load' }, { type: 'wait', milliseconds: 100 }, { type: 'seeText', text: 'Could not reach the server', shown: true }] },
      { id: 't4', name: 'Starts on another page', page: 'done', steps: [{ type: 'seeWidget', widget: 'thanks', shown: true }] },
    ].map((test) => ({ type: 'setTest', test })),
  );
  run(flutter, ['pub', 'add', 'http', '--offline']);
  await write();
  await fs.writeFile(path.join(project, 'lib/main.dart'), "import 'package:flutter/widgets.dart';\n\nimport 'vibeforge/app.dart';\n\nvoid main() => runApp(const VibeForgeApp());\n");
  await fs.rm(path.join(project, 'test/widget_test.dart'), { force: true });
  run(flutter, ['analyze', '--no-pub']);
  pass('the app, its tests and the environment file are clean for flutter analyze');

  const files = () => testFiles(document.tests);
  const runTests = async (ids) => {
    await send({ action: 'runTests', files: ids.map((id) => files().get(id)) });
    for (;;) {
      const status = await send({ action: 'testStatus' });
      if (status.state !== 'running') return status;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  };
  let status = await runTests(['t1', 't2', 't3', 't4']);
  assert.equal(status.state, 'done', JSON.stringify(status, null, 2));
  for (const id of ['t1', 't2', 't3', 't4']) assert.equal(status.results[files().get(id)].passed, true, JSON.stringify(status.results, null, 2));
  assert.deepEqual([dev.requests, stage.requests], [[], []], 'A test sent a real request');
  pass('four generated tests pass: an order, a server error, no connection, and another start page, without any request');

  await edit(
    { type: 'setTest', test: { ...document.tests[0], id: 'bad', name: 'Expects the wrong order', steps: [{ type: 'tap', widget: 'load' }, { type: 'seeText', text: 'Three lamps', shown: true }] } },
    { type: 'setTest', test: { id: 'open', name: 'Forgets the answer', page: 'w1', steps: [{ type: 'tap', widget: 'load' }] } },
    { type: 'setTest', test: { id: 'gone', name: 'Uses a deleted widget', page: 'w1', steps: [{ type: 'tap', widget: 'old' }] } },
  );
  await write();
  for (let round = 0; round < 2; round++) {
    status = await runTests(['bad', 'open', 'gone']);
    const message = (id) => status.results[files().get(id)].message;
    assert.match(message('bad'), /Step 2, "Three lamps" shows failed[\s\S]*not on the page/);
    assert.match(message('open'), /GET http:\/\/127[\s\S]*no answer for/);
    assert.match(message('gone'), /Step 1: the widget is no longer in the app/);
  }
  const reopened = makeFlutterTests({ resolveSdk: async () => sdk });
  const again = await reopened.handle({ action: 'testStatus' }, project);
  assert.deepEqual([again.results[files().get('t1')].passed, again.results[files().get('bad')].passed], [true, false]);
  pass('three wrong tests fail twice with the step and the reason, and the results are there after reopening');

  // From a widget to its code and back, with hand edits in between.
  const home = path.join(project, 'lib/vibeforge/pages/home_page.dart');
  const source = (id) => send({ action: 'findSource', id, files: generate(document) });
  const lineOf = async (place) => (await fs.readFile(place.file, 'utf8')).split('\n')[place.line - 1].slice(place.column - 1);
  const first = await source('note');
  assert.equal(first.state, 'current');
  assert.match(await lineOf(first.places[0]), /^TextF/);
  await fs.writeFile(home, (await fs.readFile(home, 'utf8')).replace('\nclass ', '\n// A note of mine,\n// in two lines.\nclass ').replace(/(?:const )?Text\('Finish'/, 'Text(finishLabel'));
  const moved = await source('note');
  assert.deepEqual([moved.state, moved.places[0].line], ['current', first.places[0].line + 2]);
  const { problems } = await send({ action: 'analyze' });
  assert.deepEqual(problems.filter((problem) => problem.severity === 'error').map((problem) => [problem.code, problem.widget]), [['undefined_identifier', 'go']], JSON.stringify(problems, null, 2));
  await fs.writeFile(home, (await fs.readFile(home, 'utf8')).replace('Text(finishLabel', "Text('Finish'"));
  await edit({ type: 'addWidget', id: 'fresh', widgetType: 'Text', parentId: 'w3', index: 0, props: { text: 'Fresh' } });
  assert.deepEqual([(await source('fresh')).state, (await source('note')).state], ['notGenerated', 'outdated']);
  await write();
  const after = await source('note');
  assert.equal(after.state, 'current');
  assert.ok(after.places[0].line > moved.places[0].line && (await fs.readFile(home, 'utf8')).includes('// A note of mine,'));
  await fs.writeFile(home, (await fs.readFile(home, 'utf8')).replace(/key: (?:const )?ValueKey\('vf:fresh'\),\s*/, ''));
  assert.equal((await source('fresh')).state, 'removed');
  pass('a widget leads to its real line after hand edits and a new generation, an analyzer error leads back to its widget, and old or missing code says so');

  // The generated app as one local commit, next to the developer's own changes.
  const git = (...args) => run('git', ['-c', 'core.hooksPath=/dev/null', ...args]);
  git('init', '-q', '-b', 'work');
  for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) git('config', key, value);
  git('add', '-A'); git('commit', '-qm', 'Start');
  await edit({ type: 'updateProps', id: 'thanks', props: { text: 'Thank you very much' } });
  await write();
  await fs.appendFile(path.join(project, 'lib/main.dart'), '// my own change\n');
  const reviewed = await send({ action: 'gitReview' });
  const chosen = reviewed.files.filter((file) => file.generated).map((file) => file.path).toSorted();
  assert.ok(chosen.includes('lib/vibeforge/pages/done_page.dart') && !chosen.includes('lib/main.dart') && reviewed.files.some((file) => file.path === 'lib/main.dart'));
  const committed = await send({ action: 'gitCommit', files: chosen, message: 'Thank people more' });
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').toSorted(), chosen);
  await send({ action: 'gitRevert', hash: committed.last.hash });
  assert.match(await fs.readFile(path.join(project, 'lib/vibeforge/pages/done_page.dart'), 'utf8'), /'Thank you'/);
  assert.match(await fs.readFile(path.join(project, 'lib/main.dart'), 'utf8'), /my own change/);
  assert.match(git('show', `${committed.last.hash}:lib/vibeforge/pages/done_page.dart`), /Thank you very much/);
  assert.equal(git('remote').trim(), '');
  ({ document } = await send({ action: 'open' }));
  pass('an export commits only the generated files, a revert brings the old code and app back, and the developer\'s own change stays');

  await send({ action: 'privateValues', set: { environment: 'dev', name: 'apiKey', value: 'dev-fixture' } });
  await send({ action: 'privateValues', set: { environment: 'stage', name: 'apiKey', value: 'stage-fixture' } });
  const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await edit({ type: 'setPageActions', pageId: 'w1', trigger: 'onLoad', actions: [{ type: 'apiCall', call: 'load', args: {}, output: 'answer' }] });
  await write();
  const browser = await fs.access(chrome).then(() => true, () => false);
  for (const [id, own, other, key, otherKey] of [['dev', dev, stage, 'dev-fixture', 'stage-fixture'], ['stage', stage, dev, 'stage-fixture', 'dev-fixture']]) {
    await send({ action: 'startBuild', target: 'web', environment: id });
    let build;
    do { await new Promise((resolve) => setTimeout(resolve, 500)); build = await send({ action: 'buildStatus' }); } while (build.state === 'building');
    assert.equal(build.state, 'done', build.logs.join('\n'));
    assert.equal(build.artifact.environment, id === 'dev' ? 'Development' : 'Staging');
    const main = await fs.readFile(path.join(project, build.artifact.path, 'main.dart.js'), 'utf8');
    assert.ok(main.includes(own.url) && main.includes(key), `The ${id} build lacks its own values`);
    assert.ok(!main.includes(other.url) && !main.includes(otherKey), `The ${id} build contains the other environment`);
    if (browser) {
      dev.requests.length = stage.requests.length = 0;
      await visit(path.join(project, build.artifact.path), chrome, () => own.requests.length > 0);
      assert.match(own.requests.find((line) => line.startsWith('GET')) ?? '', new RegExp(`^GET /orders/7\\?full=true ${key}$`));
      assert.deepEqual(other.requests, []);
    }
  }
  assert.equal(await fs.access(path.join(project, '.vibeforge/builder/build.defines.json')).then(() => true, () => false), false);
  const sources = (await Promise.all((await fs.readdir(path.join(project, 'lib'), { recursive: true })).filter((name) => name.endsWith('.dart')).map((name) => fs.readFile(path.join(project, 'lib', name), 'utf8')))).join('\n');
  assert.ok(!sources.includes('fixture') && !JSON.stringify(document).includes('-fixture') && !sources.includes(stage.url));
  pass(`two web builds hold only their own environment${browser ? ', and in Chrome each asks only its own server' : ' (no Chrome: requests not checked)'}; private values are in neither the sources nor the app file`);
} finally {
  for (const server of servers) server.close();
  if (!process.env.KEEP) await fs.rm(workspace, { recursive: true, force: true });
  else console.log(workspace);
}

/** Open a built web app in a headless Chrome with a profile of its own until `done`. */
async function visit(folder, chrome, done) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
  const server = http.createServer(async (request, response) => {
    const file = path.join(folder, decodeURIComponent(request.url.split('?')[0]).replace(/\/$/, '/index.html'));
    const body = file.startsWith(folder) ? await fs.readFile(file).catch(() => null) : null;
    response.writeHead(body ? 200 : 404, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body ?? '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const profile = await fs.mkdtemp(path.join(workspace, 'chrome-'));
  const child = execFile(chrome, ['--headless=new', '--use-mock-keychain', '--no-first-run', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--user-data-dir=${profile}`, '--remote-debugging-port=0', `http://127.0.0.1:${server.address().port}/`]);
  try {
    for (let tries = 0; tries < 120 && !done(); tries++) await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(done(), 'The built app sent no request');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  } finally {
    const closed = new Promise((resolve) => child.once('close', resolve));
    child.kill();
    await closed;
    server.close();
  }
}
