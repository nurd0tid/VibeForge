const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { makeFlutterWebPreview } = require('./flutter-web-preview.cjs');

const sdk = { executable: process.execPath, prefix: [] };
const serverScript = `
  const server = require('node:http').createServer((_req, res) => res.end('Flutter runtime fixture'));
  server.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port;
    console.log(JSON.stringify([{ event: 'app.webLaunchUrl', params: { url } }]));
  });
`;

async function projectFolder(t, bridge) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-web-preview-test-'));
  t.after(async () => {
    // A running fixture holds its working directory open on Windows.
    await bridge.handle({ action: 'stop' });
    await fs.rm(folder, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(folder, 'web'));
  await fs.mkdir(path.join(folder, '.dart_tool'));
  await fs.writeFile(path.join(folder, 'pubspec.yaml'), 'name: test\n');
  await fs.writeFile(path.join(folder, 'web', 'index.html'), '<title>Test</title>');
  await fs.writeFile(path.join(folder, '.dart_tool', 'package_config.json'), '{}');
  return folder;
}

async function settled(bridge) {
  for (let i = 0; i < 150; i++) {
    const { data } = await bridge.handle({ action: 'status' });
    if (data.state !== 'starting' && data.state !== 'stopping') return data;
    await delay(20);
  }
  assert.fail('The preview did not settle');
}

test('preview has an owned local origin and stops the preview listener', async (t) => {
  let actual;
  const bridge = makeFlutterWebPreview({
    resolveSdk: async () => sdk,
    launch: (executable, args, options) => {
      actual = { args, options };
      return spawn(executable, ['-e', serverScript], options);
    },
  });
  const projectPath = await projectFolder(t, bridge);
  assert.equal((await bridge.handle({ action: 'start', projectPath })).data.state, 'starting');
  assert.match((await bridge.handle({ action: 'start', projectPath })).error, /Stop the current/);
  const state = await settled(bridge);
  assert.equal(state.state, 'ready');
  assert.ok(actual.args.includes('--web-hostname=127.0.0.1'));
  assert.ok(actual.args.includes('--web-port=0'));
  assert.ok(actual.args.includes('--no-pub'));
  assert.equal(actual.options.cwd, await fs.realpath(projectPath));
  assert.equal(bridge.ownsUrl(state.url), true);
  assert.equal(bridge.ownsUrl(new URL('/another-page', state.url).href), true);
  assert.equal(bridge.ownsUrl('http://127.0.0.1:3456'), false);
  assert.equal(bridge.ownsUrl(state.url.replace('127.0.0.1', 'example.test')), false);
  assert.equal(await (await fetch(state.url)).text(), 'Flutter runtime fixture');
  assert.equal((await bridge.handle({ action: 'stop' })).data.state, 'stopped');
  assert.equal(bridge.ownsUrl(state.url), false);
  await assert.rejects(fetch(state.url));
});

test('missing project prerequisites are visible before invoking Flutter', async (t) => {
  const bridge = makeFlutterWebPreview({ resolveSdk: () => assert.fail('SDK must not start') });
  const projectPath = await projectFolder(t, bridge);
  await fs.rm(path.join(projectPath, 'web', 'index.html'));
  await bridge.handle({ action: 'start', projectPath });
  const state = await settled(bridge);
  assert.equal(state.state, 'failed');
  assert.match(state.message, /web\/index.html/);
});

test('stopping during SDK resolution prevents a late runtime launch', async (t) => {
  let resolved;
  let resolverStarted;
  const waiting = new Promise((resolve) => { resolverStarted = resolve; });
  const bridge = makeFlutterWebPreview({
    resolveSdk: () => new Promise((resolve) => { resolved = resolve; resolverStarted(); }),
    launch: () => assert.fail('Cancelled SDK selection must not launch'),
  });
  const projectPath = await projectFolder(t, bridge);
  await bridge.handle({ action: 'start', projectPath });
  await waiting;
  assert.equal((await bridge.handle({ action: 'stop' })).data.state, 'stopped');
  resolved(sdk);
  await delay(5);
  assert.equal((await bridge.handle({ action: 'status' })).data.state, 'stopped');
});

test('a nonlocal runtime announcement is rejected without sending a probe', async (t) => {
  const bridge = makeFlutterWebPreview({
    resolveSdk: async () => sdk,
    launch: (executable, _args, options) => spawn(executable, [
      '-e', 'console.log(\'[{"event":"app.webLaunchUrl","params":{"url":"http://example.test:49152/"}}]\');setInterval(()=>{},500);',
    ], options),
    probe: () => assert.fail('Nonlocal runtime announcement must not be requested'),
  });
  const projectPath = await projectFolder(t, bridge);
  await bridge.handle({ action: 'start', projectPath });
  const state = await settled(bridge);
  assert.equal(state.state, 'failed');
  assert.match(state.message, /outside the supported local HTTP runtime/);
});

test('a preview can start from another Dart file of the project, never from outside it, and names plugins without web support', async (t) => {
  let args;
  const bridge = makeFlutterWebPreview({ resolveSdk: async () => sdk, launch: (executable, given, options) => { args = given; return spawn(executable, ['-e', serverScript], options); } });
  const projectPath = await projectFolder(t, bridge);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-outside-'));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.writeFile(path.join(outside, 'main.dart'), '');
  await fs.mkdir(path.join(projectPath, 'tool'));
  await fs.writeFile(path.join(projectPath, 'tool', 'one.dart'), '');
  await fs.writeFile(path.join(projectPath, 'tool', 'one.txt'), '');
  await fs.symlink(path.join(outside, 'main.dart'), path.join(projectPath, 'tool', 'linked.dart'));
  await fs.writeFile(path.join(projectPath, '.flutter-plugins-dependencies'), JSON.stringify({
    plugins: { android: [{ name: 'video_player_android' }, { name: 'sqflite_android' }, { name: 'torch' }], web: [{ name: 'video_player_web' }] },
    dependencyGraph: [{ name: 'video_player', dependencies: ['video_player_android', 'video_player_web'] }, { name: 'sqflite', dependencies: ['sqflite_android'] }, { name: 'torch', dependencies: [] }],
  }));
  for (const entry of ['../x.dart', path.join(outside, 'main.dart'), 'tool/linked.dart', 'tool/one.txt', 'tool/missing.dart', 5]) {
    await bridge.handle({ action: 'start', projectPath, entry });
    const refused = await settled(bridge);
    assert.equal(refused.state, 'failed', String(entry));
    assert.equal(args, undefined);
  }
  await bridge.handle({ action: 'start', projectPath, entry: 'tool/one.dart' });
  const state = await settled(bridge);
  assert.equal(state.state, 'ready');
  assert.ok(args.includes(`--target=${path.join('tool', 'one.dart')}`));
  assert.deepEqual(state.pluginsWithoutWeb, ['sqflite', 'torch']);
});
