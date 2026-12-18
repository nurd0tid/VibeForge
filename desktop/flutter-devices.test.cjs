const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const test = require('node:test');
const { makeFlutterDevices } = require('./flutter-devices.cjs');

const version = { frameworkVersion: '3.47.4', dartSdkVersion: '3.13.3', channel: 'stable' };
const simulatorId = 'ABCD1234-ABCD-ABCD-ABCD-ABCDEF123456';
const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-18-3';
const request = (action, props) => ({ id: randomUUID(), action, ...props });
const output = (value) => ({ stdout: JSON.stringify(value), code: 0 });
const makeSimulator = (id = simulatorId) => ({ name: 'iPhone test', udid: id, isAvailable: true, state: 'Shutdown' });

function testDirectories(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-flutter-devices-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const profile = fs.realpathSync(temporary);
  const projectRoot = path.join(profile, 'project');
  const sdk = path.join(profile, 'external sdk');
  const windows = process.platform === 'win32';
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(path.join(sdk, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(sdk, 'packages', 'flutter_tools'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'pubspec.yaml'), 'name: flutter_fixture\n');
  fs.writeFileSync(path.join(sdk, 'bin', windows ? 'flutter.bat' : 'flutter'), '#!/bin/sh\n', { mode: 0o700 });
  fs.writeFileSync(path.join(sdk, 'packages', 'flutter_tools', 'pubspec.yaml'), 'name: flutter_tools\n');
  if (windows) {
    fs.mkdirSync(path.join(sdk, 'bin', 'cache', 'dart-sdk', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(sdk, 'bin', 'cache', 'dart-sdk', 'bin', 'dart.exe'), '');
    fs.writeFileSync(path.join(sdk, 'bin', 'cache', 'flutter_tools.snapshot'), '');
  }
  return { profile, projectRoot, sdk };
}

function readOnlyFixture(args, opts) {
  if (args.includes('--version')) return output(version);
  if (args.includes('simctl')) return output({ devices: {
    [runtime]: [makeSimulator(), { ...makeSimulator(), isAvailable: false }],
    'com.apple.CoreSimulator.SimRuntime.tvOS-18-3': [makeSimulator()],
  } });
  if (args.includes('devices')) return output([
    { id: 'chrome', name: 'Chrome', isSupported: true, targetPlatform: 'web-javascript', capabilities: { hotReload: true } },
    null,
  ]);
  if (opts.rpc?.method === 'emulator.getEmulators') return { result: [
    { id: 'pixel', name: 'Pixel test', platformType: 'android' },
    { id: 'apple_ios_simulator', name: 'Generic iOS Simulator', platformType: 'ios' },
  ] };
  throw new Error(`Unexpected fixed command: ${args.join(' ')}`);
}

test('a selected project SDK persists locally and source-specific device data is mapped', async (t) => {
  const { profile, projectRoot, sdk } = testDirectories(t);
  const calls = [];
  const options = {
    getUserData: () => profile,
    chooseDirectory: async () => sdk,
    platform: 'darwin',
    invoke: async (executable, args, flags) => {
      calls.push({ executable, args, flags });
      return readOnlyFixture(args, flags);
    },
  };
  const first = makeFlutterDevices(options);
  assert.deepEqual(await first.handle(request('choose-sdk', { projectRoot, scope: 'project' })), { data: { changed: true } });
  const restarted = makeFlutterDevices(options);
  const result = await restarted.handle(request('discover', { projectRoot }));
  assert.equal(result.data.sdk.flutter, '3.47.4');
  assert.equal(result.data.sdk.dart, '3.13.3');
  assert.equal(result.data.sdk.source, 'project');
  assert.deepEqual(result.data.devices.map(({ id, hotReload }) => ({ id, hotReload })), [{ id: 'chrome', hotReload: true }]);
  assert.deepEqual(result.data.emulators.map(({ platform }) => platform), ['android', 'ios']);
  assert.ok(calls.filter(({ args }) => !args.includes('simctl')).every(({ args }) => args.includes('--suppress-analytics')));
  assert.ok(!fs.existsSync(path.join(projectRoot, '.vibeforge')));
  assert.deepEqual(await restarted.handle(request('reset-sdk', { projectRoot, scope: 'project' })), { data: { changed: true } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'flutter-devices.json'), 'utf8')).projects, {});
});

test('a repository-controlled FVM target never executes a binary inside the project', async (t) => {
  const { profile, projectRoot, sdk } = testDirectories(t);
  const fvmRoot = path.join(projectRoot, '.fvm');
  fs.mkdirSync(fvmRoot);
  fs.renameSync(sdk, path.join(fvmRoot, 'flutter_sdk'));
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => null, platform: 'linux',
    invoke: async () => { assert.fail('Project-controlled SDK reached child process'); },
  });
  const result = await service.handle(request('discover', { projectRoot }));
  assert.equal(result.data.unavailable, 'fvm');
  assert.equal(result.data.sdk, null);
});

test('iOS starts only an exact available simulator and waits for boot readiness', async (t) => {
  const { profile } = testDirectories(t);
  const calls = [];
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => null, platform: 'darwin',
    invoke: async (executable, args) => {
      calls.push([executable, args]);
      return args.includes('list') ? output({ devices: { [runtime]: [makeSimulator()] } }) : output({});
    },
  });
  assert.ok((await service.handle(request('start-emulator', { platform: 'ios', target: randomUUID() }))).error);
  assert.equal(calls.length, 1);
  calls.length = 0;
  assert.deepEqual(await service.handle(request('start-emulator', { platform: 'ios', target: simulatorId })), { data: { name: 'iPhone test' } });
  assert.deepEqual(calls, [
    ['/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '--json']],
    ['/usr/bin/xcrun', ['simctl', 'boot', simulatorId]],
    ['/usr/bin/xcrun', ['simctl', 'bootstatus', simulatorId]],
    ['/usr/bin/open', ['-a', 'Simulator']],
  ]);
});

function fakeAndroidSdk(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-android-sdk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'emulator'));
  fs.writeFileSync(path.join(root, 'emulator', 'emulator'), '');
  return root;
}

test('Android starts only a discovered AVD with the SDK emulator program itself, detached, and waits for its exact Flutter device identity', async (t) => {
  const { profile, sdk } = testDirectories(t);
  const androidRoot = fakeAndroidSdk(t);
  const calls = [];
  const started = [];
  let ready = false;
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => sdk, platform: 'linux', environment: { ANDROID_HOME: androidRoot },
    startProgram: (program, args, env) => { started.push({ program, args, env }); ready = true; return { failure: () => null }; },
    invoke: async (executable, args, flags) => {
      if (!flags.rpc) return readOnlyFixture(args, flags);
      calls.push(flags.rpc);
      if (flags.rpc.method === 'device.discoverDevices') return { result: [{ emulatorId: ready ? 'pixel' : 'another_emulator', emulator: true }] };
      if (flags.rpc.method === 'emulator.launch') throw new Error('The Flutter daemon must not start the emulator: it ends with the daemon.');
      return readOnlyFixture(args, flags);
    },
  });
  assert.ok((await service.handle(request('choose-sdk', { scope: 'default' }))).data.changed);
  assert.ok((await service.handle(request('start-emulator', { platform: 'android', target: 'pix' }))).error);
  calls.length = 0;
  assert.deepEqual(await service.handle(request('start-emulator', { platform: 'android', target: 'pixel' })), { data: { name: 'Pixel test' } });
  assert.deepEqual(calls.map(({ method }) => method), ['emulator.getEmulators', 'device.discoverDevices', 'device.discoverDevices']);
  assert.equal(started.length, 1);
  assert.equal(started[0].program, path.join(androidRoot, 'emulator', 'emulator'));
  assert.deepEqual(started[0].args, ['-avd', 'pixel']);
  assert.equal(started[0].env.ANDROID_HOME, androidRoot);
});

test('a slow Android start is reported as starting, not as failed; an emulator that ends at once is reported with its reason', async (t) => {
  const { profile, sdk } = testDirectories(t);
  const androidRoot = fakeAndroidSdk(t);
  let ended = null;
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => sdk, platform: 'linux', emulatorWaitMs: 2500, environment: { ANDROID_HOME: androidRoot },
    startProgram: () => ({ failure: () => ended }),
    invoke: async (executable, args, flags) => {
      if (flags.rpc?.method === 'device.discoverDevices') return { result: [] };
      return readOnlyFixture(args, flags);
    },
  });
  assert.ok((await service.handle(request('choose-sdk', { scope: 'default' }))).data.changed);
  assert.deepEqual(await service.handle(request('start-emulator', { platform: 'android', target: 'pixel' })), { data: { name: 'Pixel test', starting: true } });
  ended = 'The Android emulator ended right after starting (exit code 1).';
  assert.match((await service.handle(request('start-emulator', { platform: 'android', target: 'pixel' }))).error, /ended right after starting/);
});

test('a missing emulator program is reported', async (t) => {
  const { profile, sdk } = testDirectories(t);
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => sdk, platform: 'linux', environment: { ANDROID_HOME: path.join(os.tmpdir(), 'vf-no-such-sdk') },
    startProgram: () => { throw new Error('must not start'); },
    invoke: async (executable, args, flags) => (flags.rpc?.method === 'device.discoverDevices' ? { result: [] } : readOnlyFixture(args, flags)),
  });
  assert.ok((await service.handle(request('choose-sdk', { scope: 'default' }))).data.changed);
  const { error } = await service.handle(request('start-emulator', { platform: 'android', target: 'pixel' }));
  assert.ok(error, 'an error is returned');
});

test('cancelling a doctor operation releases the single worker for a subsequent request', async (t) => {
  const { profile, sdk } = testDirectories(t);
  let firstDoctor = true;
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => sdk, platform: 'linux',
    invoke: async (executable, args, flags) => {
      if (args.includes('doctor')) {
        if (firstDoctor) {
          firstDoctor = false;
          await wait(5000, undefined, { signal: flags.signal });
        }
        return { stdout: '[!] Android toolchain\n', stderr: '', code: 1 };
      }
      return readOnlyFixture(args, flags);
    },
  });
  assert.ok((await service.handle(request('choose-sdk', { scope: 'default' }))).data.changed);
  const first = request('doctor');
  const running = service.handle(first);
  assert.match((await service.handle(request('doctor'))).error, /another operation/);
  await service.handle({ id: first.id, action: 'cancel' });
  const next = service.handle(request('doctor'));
  assert.match((await running).error, /cancelled/);
  assert.deepEqual(await next, { data: { output: '[!] Android toolchain', code: 1 } });
});

test('create-project validates input, runs flutter create in the chosen folder and refuses an existing target', async (t) => {
  const { profile, sdk } = testDirectories(t);
  const parent = path.join(profile, 'apps');
  fs.mkdirSync(parent);
  let chosen = sdk;
  const calls = [];
  const service = makeFlutterDevices({
    getUserData: () => profile, chooseDirectory: async () => chosen, platform: 'linux',
    invoke: async (executable, args, flags) => {
      if (args.includes('create')) {
        calls.push(args);
        const target = args.at(-1);
        fs.mkdirSync(target);
        fs.writeFileSync(path.join(target, 'pubspec.yaml'), 'name: finance_app\n');
        return { stdout: 'All done!', stderr: '', code: 0 };
      }
      return readOnlyFixture(args, flags);
    },
  });
  const create = (props) => service.handle(request('create-project', { name: 'finance_app', org: 'com.example', platforms: ['android', 'web'], ...props }));
  assert.ok((await service.handle(request('choose-sdk', { scope: 'default' }))).data.changed);
  assert.match((await create({ name: 'Finance' })).error, /lowercase/);
  assert.match((await create({ name: 'class' })).error, /keyword/);
  assert.match((await create({ org: 'example' })).error, /reverse-domain/);
  assert.match((await create({ platforms: ['tvos'] })).error, /platform/);
  chosen = null;
  assert.deepEqual(await create(), { data: { path: null } });
  chosen = parent;
  const made = await create();
  assert.equal(made.data.path, path.join(parent, 'finance_app'));
  assert.deepEqual(calls[0].slice(-8), ['create', '--org', 'com.example', '--platforms', 'android,web', '--project-name', 'finance_app', path.join(parent, 'finance_app')]);
  assert.match((await create()).error, /already exists/);
  assert.equal(calls.length, 1);
});
