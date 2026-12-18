// Track F — Setup / Environment Center probe tests. Every tool is simulated with an isolated PATH/HOME fixture and fake
// command output; nothing here runs or changes a real SDK.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { makeContext, probes, parseDoctor, compareVersions, parseFlutterVersion } = require('./environment-probes.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-envprobe-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  const touch = (file, executable = false, text = '') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text || '#!/bin/sh\nexit 1\n');
    if (executable) fs.chmodSync(file, 0o755);
    return file;
  };
  const flutterSdk = (location) => {
    touch(path.join(location, 'bin', 'flutter'), true);
    touch(path.join(location, 'packages', 'flutter_tools', 'pubspec.yaml'));
    touch(path.join(location, 'bin', 'cache', 'dart-sdk', 'bin', 'dart'), true);
    return location;
  };
  return { root, home, bin, touch, flutterSdk, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A fake runner: `responses` maps "<basename> <args>" prefixes to results or errors. Calls are recorded. */
function fakeRun(responses) {
  const calls = [];
  const run = async (file, args) => {
    const key = `${path.basename(file)} ${args.join(' ')}`;
    calls.push(key);
    const match = Object.keys(responses).filter((prefix) => key.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
    if (!match) return { code: 127, stdout: '', stderr: `unexpected ${key}` };
    const response = responses[match];
    if (response instanceof Error) throw response;
    return { code: 0, stdout: '', stderr: '', ...response };
  };
  run.calls = calls;
  return run;
}

const flutterJson = (version) => ({ stdout: JSON.stringify({ frameworkVersion: version, channel: 'stable', dartSdkVersion: '3.13.3', flutterRoot: '/x' }) });
const context = (f, run, extra = {}) => makeContext({ platform: 'darwin', isolated: true, env: { PATH: f.bin, ...extra.env }, home: f.home, run, settings: extra.settings ?? {} });

test('flutter: not installed, not detected, broken, permission denied, incompatible and ready', async () => {
  const f = fixture();
  try {
    assert.equal((await probes.flutter(context(f, fakeRun({})))).state, 'not-installed');
    // A configured FLUTTER_ROOT that does not hold an SDK is "installed but not detected".
    const bad = await probes.flutter(context(f, fakeRun({}), { env: { FLUTTER_ROOT: f.root } }));
    assert.equal(bad.state, 'not-detected');
    assert.match(bad.summary, /does not contain a Flutter SDK/);
    // FVM versions without a global default are also not detected.
    fs.mkdirSync(path.join(f.home, 'fvm', 'versions', '3.24.0'), { recursive: true });
    const fvm = await probes.flutter(context(f, fakeRun({})));
    assert.equal(fvm.state, 'not-detected');
    assert.equal(fvm.remediation.commands[0].text, 'fvm global 3.24.0');

    const sdk = f.flutterSdk(path.join(f.root, 'sdk'));
    fs.symlinkSync(path.join(sdk, 'bin', 'flutter'), path.join(f.bin, 'flutter'));
    const broken = await probes.flutter(context(f, fakeRun({ 'flutter --suppress-analytics --version': { code: 1, stderr: 'Error: Unable to find git in your PATH.' } })));
    assert.equal(broken.state, 'broken');
    assert.match(broken.summary, /Unable to find git/);
    const denied = await probes.flutter(context(f, fakeRun({ 'flutter --suppress-analytics --version': Object.assign(new Error('denied'), { code: 'EACCES' }) })));
    assert.equal(denied.state, 'permission-denied');
    const old = await probes.flutter(context(f, fakeRun({ 'flutter --suppress-analytics --version': flutterJson('3.10.6') })));
    assert.equal(old.state, 'incompatible');
    assert.equal(old.remediation.commands[0].text, 'flutter upgrade');
    const ready = await probes.flutter(context(f, fakeRun({ 'flutter --suppress-analytics --version': flutterJson('3.47.4') })));
    assert.equal(ready.state, 'ready');
    assert.equal(ready.version, '3.47.4');
    assert.equal(ready.path, fs.realpathSync(sdk));
    assert.equal(ready.items.find((entry) => entry.id === 'path').state, 'ready');
  } finally { f.cleanup(); }
});

test('flutter: a manually selected SDK that is not on PATH is ready, with a PATH hint', async () => {
  const f = fixture();
  try {
    const sdk = f.flutterSdk(path.join(f.root, 'manual'));
    const result = await probes.flutter(context(f, fakeRun({ 'flutter --suppress-analytics --version': flutterJson('3.47.4') }), { settings: { flutterSdk: sdk } }));
    assert.equal(result.state, 'ready');
    const hint = result.items.find((entry) => entry.id === 'path');
    assert.equal(hint.state, 'not-detected');
    assert.equal(hint.required, false);
    assert.match(hint.remediation.commands[0].text, /export PATH=/);
    assert.deepEqual(result.details.find((entry) => entry.label === 'Found via'), { label: 'Found via', value: 'selected' });
  } finally { f.cleanup(); }
});

test('dart: requires Flutter, reports a missing cache and the bundled version', async () => {
  const f = fixture();
  try {
    assert.equal((await probes.dart(context(f, fakeRun({})), { state: 'not-installed' })).state, 'missing-dependency');
    const sdk = path.join(f.root, 'sdk');
    fs.mkdirSync(sdk);
    assert.equal((await probes.dart(context(f, fakeRun({})), { state: 'ready', path: sdk })).state, 'broken');
    f.flutterSdk(sdk);
    const ready = await probes.dart(context(f, fakeRun({ 'dart --version': { stdout: 'Dart SDK version: 3.13.3 (stable) on "macos_x64"' } })), { state: 'ready', path: sdk });
    assert.equal(ready.state, 'ready');
    assert.equal(ready.version, '3.13.3');
  } finally { f.cleanup(); }
});

function androidSdk(f, root, { licenses = true, emulator = true } = {}) {
  f.touch(path.join(root, 'cmdline-tools', 'latest', 'bin', 'sdkmanager'), true);
  f.touch(path.join(root, 'platform-tools', 'adb'), true);
  fs.mkdirSync(path.join(root, 'platforms', 'android-35'), { recursive: true });
  fs.mkdirSync(path.join(root, 'platforms', 'android-36'), { recursive: true });
  fs.mkdirSync(path.join(root, 'build-tools', '36.0.0'), { recursive: true });
  if (licenses) f.touch(path.join(root, 'licenses', 'android-sdk-license'));
  if (emulator) f.touch(path.join(root, 'emulator', 'emulator'), true);
  return root;
}

const androidResponses = (licenseOutput, java = 'openjdk version "17.0.19" 2026-07-15') => ({
  'adb version': { stdout: 'Android Debug Bridge version 1.0.41\nVersion 36.0.0' },
  'java -version': { stderr: java },
  'sdkmanager --licenses': { stdout: licenseOutput },
  'emulator -list-avds': { stdout: 'INFO    | Storing crashdata\nPixel_8_API_36\n' },
});

test('android: not installed, Studio without SDK, misconfigured, unlicensed, old JDK and ready', async () => {
  const f = fixture();
  try {
    assert.equal((await probes.android(context(f, fakeRun({})), { state: 'ready' })).state, 'not-installed');
    fs.mkdirSync(path.join(f.home, 'Applications', 'Android Studio.app'), { recursive: true });
    const studio = await probes.android(context(f, fakeRun({})), { state: 'ready' });
    assert.equal(studio.state, 'missing-dependency');
    assert.match(studio.summary, /Android Studio is installed/);
    const wrong = await probes.android(context(f, fakeRun({}), { env: { ANDROID_HOME: path.join(f.root, 'nowhere') } }), { state: 'ready' });
    assert.equal(wrong.state, 'not-detected');

    // A JDK configured for Flutter, read from the isolated HOME's Flutter settings.
    const jdk = path.join(f.root, 'jdk');
    f.touch(path.join(jdk, 'bin', 'java'), true);
    const sdk = androidSdk(f, path.join(f.home, 'Library', 'Android', 'sdk'));
    f.touch(path.join(f.home, '.config', 'flutter', 'settings'), false, JSON.stringify({ 'jdk-dir': jdk }));
    const unlicensed = await probes.android(context(f, fakeRun(androidResponses('1 of 8 SDK package licenses not accepted.\nReview licenses that have not been accepted (y/N)?'))), { state: 'ready' });
    assert.equal(unlicensed.state, 'license');
    assert.equal(unlicensed.path, sdk);
    assert.deepEqual(unlicensed.remediation.actions.map((action) => action.id), ['android-licenses']);
    assert.equal(unlicensed.items.find((entry) => entry.id === 'emulator').avds[0], 'Pixel_8_API_36');

    const oldJdk = await probes.android(context(f, fakeRun(androidResponses('All SDK package licenses accepted.', 'java version "11.0.2"'))), { state: 'ready' });
    assert.equal(oldJdk.state, 'incompatible');
    assert.match(oldJdk.summary, /older than JDK 17/);

    const ready = await probes.android(context(f, fakeRun(androidResponses('All SDK package licenses accepted.'))), { state: 'ready' });
    assert.equal(ready.state, 'ready');
    assert.equal(ready.version, 'android-36');
    assert.equal(ready.items.find((entry) => entry.id === 'platform-tools').version, '1.0.41');
  } finally { f.cleanup(); }
});

test('android: missing command-line tools block license checks; no AVDs is optional', async () => {
  const f = fixture();
  try {
    const sdk = path.join(f.root, 'sdk');
    f.touch(path.join(sdk, 'platform-tools', 'adb'), true);
    f.touch(path.join(sdk, 'emulator', 'emulator'), true);
    const result = await probes.android(context(f, fakeRun({ 'adb version': { stdout: 'Android Debug Bridge version 1.0.41' }, 'emulator -list-avds': { stdout: '' } }), { env: { ANDROID_HOME: sdk } }), { state: 'ready' });
    assert.equal(result.state, 'missing-dependency');
    assert.match(result.summary, /Command-line Tools are missing/);
    const emulator = result.items.find((entry) => entry.id === 'emulator');
    assert.equal(emulator.state, 'not-installed');
    assert.equal(emulator.required, false);
  } finally { f.cleanup(); }
});

test('ios: not required off macOS, missing, CLT only, unlicensed and ready', async () => {
  const f = fixture();
  try {
    const linux = await probes.ios(makeContext({ platform: 'linux', isolated: true, env: { PATH: f.bin }, home: f.home, run: fakeRun({}) }));
    assert.equal(linux.state, 'not-required');
    assert.match(linux.summary, /only be built on a Mac/);
    assert.equal((await probes.ios(context(f, fakeRun({})))).state, 'not-installed');

    f.touch(path.join(f.bin, 'xcode-select'), true);
    f.touch(path.join(f.bin, 'xcodebuild'), true);
    f.touch(path.join(f.bin, 'xcrun'), true);
    const clt = await probes.ios(context(f, fakeRun({ 'xcode-select -p': { stdout: '/Library/Developer/CommandLineTools\n' } })));
    assert.equal(clt.state, 'missing-dependency');
    fs.mkdirSync(path.join(f.home, 'Applications', 'Xcode.app'), { recursive: true });
    const switchable = await probes.ios(context(f, fakeRun({ 'xcode-select -p': { stdout: '/Library/Developer/CommandLineTools\n' } })));
    assert.equal(switchable.state, 'not-detected');
    assert.equal(switchable.remediation.actions[0].kind, 'terminal');

    const developer = { 'xcode-select -p': { stdout: '/Applications/Xcode.app/Contents/Developer\n' } };
    const unlicensed = await probes.ios(context(f, fakeRun({ ...developer, 'xcodebuild -version': { code: 69, stderr: 'You have not agreed to the Xcode license agreements.' } })));
    assert.equal(unlicensed.state, 'license');
    assert.equal(unlicensed.remediation.actions[0].id, 'xcode-license');

    const runtimes = JSON.stringify({ runtimes: [{ platform: 'iOS', isAvailable: true, name: 'iOS 18.3' }, { platform: 'watchOS', isAvailable: true, name: 'watchOS 11' }] });
    const ready = await probes.ios(context(f, fakeRun({ ...developer, 'xcodebuild -version': { stdout: 'Xcode 16.2\nBuild version 16C5032a' }, 'xcrun simctl': { stdout: runtimes } })));
    assert.equal(ready.state, 'ready');
    assert.equal(ready.version, '16.2');
    assert.equal(ready.items.find((entry) => entry.id === 'simulator').detail, 'Installed: iOS 18.3');
    // CocoaPods is optional: missing pods do not block readiness but are reported.
    assert.equal(ready.items.find((entry) => entry.id === 'cocoapods').state, 'missing-dependency');
  } finally { f.cleanup(); }
});

test('docker: not installed, provider without CLI, stopped, denied, offline remote and ready', async () => {
  const f = fixture();
  try {
    assert.equal((await probes.docker(context(f, fakeRun({})))).state, 'not-installed');
    fs.mkdirSync(path.join(f.home, 'Applications', 'OrbStack.app'), { recursive: true });
    const noCli = await probes.docker(context(f, fakeRun({})));
    assert.equal(noCli.state, 'not-detected');
    assert.equal(noCli.remediation.actions[0].id, 'docker-start');

    f.touch(path.join(f.bin, 'docker'), true);
    const client = JSON.stringify({ Client: { Version: '29.8.2', Context: 'orbstack' }, Server: null });
    const local = { 'docker context ls': { stdout: '{"Current":true,"Name":"orbstack","DockerEndpoint":"unix:///Users/x/.orbstack/run/docker.sock"}\n' } };
    const stopped = await probes.docker(context(f, fakeRun({ ...local, 'docker version': { code: 1, stdout: client, stderr: 'Cannot connect to the Docker daemon at unix:///Users/x/.orbstack/run/docker.sock. Is the docker daemon running?' } })));
    assert.equal(stopped.state, 'not-running');
    assert.equal(stopped.provider, 'orbstack');
    assert.equal(stopped.remediation.actions[0].label, 'Start OrbStack');
    const denied = await probes.docker(context(f, fakeRun({ ...local, 'docker version': { code: 1, stdout: client, stderr: 'permission denied while trying to connect to the Docker daemon socket' } })));
    assert.equal(denied.state, 'permission-denied');
    const remote = { 'docker context ls': { stdout: '{"Current":true,"Name":"vps","DockerEndpoint":"ssh://deploy@example.test"}\n' } };
    const offline = await probes.docker(context(f, fakeRun({ ...remote, 'docker version': { code: 1, stdout: client, stderr: 'error during connect: ssh: connect to host example.test port 22: Connection refused' } })));
    assert.equal(offline.state, 'offline');
    const server = JSON.stringify({ Client: { Version: '29.8.2' }, Server: { Version: '29.8.2' } });
    const ready = await probes.docker(context(f, fakeRun({ ...local, 'docker version': { stdout: server }, 'docker compose version': { stdout: '5.5.0\n' } })));
    assert.equal(ready.state, 'ready');
    assert.equal(ready.items.find((entry) => entry.id === 'compose').version, '5.5.0');
    assert.ok(ready.details.some((entry) => entry.value.startsWith('orbstack (unix://')));
  } finally { f.cleanup(); }
});

test('docker: Colima, Podman and Linux Docker Engine get provider-specific remediation without OrbStack', async () => {
  const f = fixture();
  try {
    const client = JSON.stringify({ Client: { Version: '29.8.2' }, Server: null });
    const down = (endpoint) => ({ 'docker version': { code: 1, stdout: client, stderr: `Cannot connect to the Docker daemon at ${endpoint}. Is the docker daemon running?` } });
    f.touch(path.join(f.bin, 'docker'), true);
    f.touch(path.join(f.bin, 'colima'), true);
    const colimaSock = `unix://${f.home}/.colima/default/docker.sock`;
    const colima = await probes.docker(context(f, fakeRun({ 'docker context ls': { stdout: JSON.stringify({ Current: true, Name: 'colima', DockerEndpoint: colimaSock }) + '\n' }, ...down(colimaSock) })));
    assert.equal(colima.state, 'not-running');
    assert.equal(colima.provider, 'colima');
    assert.equal(colima.remediation.actions[0].id, 'docker-start');
    assert.equal(colima.remediation.commands[0].text, 'colima start');
    assert.deepEqual(colima.meta, { target: { profile: 'default' } });

    const linux = (run) => makeContext({ platform: 'linux', isolated: true, env: { PATH: f.bin }, home: f.home, run });
    f.touch(path.join(f.bin, 'dockerd'), true);
    const engine = await probes.docker(linux(fakeRun({ 'docker context ls': { stdout: '{"Current":true,"Name":"default","DockerEndpoint":"unix:///var/run/docker.sock"}\n' }, ...down('unix:///var/run/docker.sock') })));
    assert.equal(engine.provider, 'docker-engine');
    assert.equal(engine.remediation.actions[0].id, 'docker-linux-start');
    assert.equal(engine.remediation.commands[0].text, 'sudo systemctl start docker');
    assert.ok(!engine.remediation.actions.some((action) => action.id === 'docker-start'), 'A root-only start is never offered as a job.');

    // Podman installed without the docker CLI: guidance names the CLI install instead of a dead end.
    fs.rmSync(path.join(f.bin, 'docker'));
    fs.rmSync(path.join(f.bin, 'dockerd'));
    f.touch(path.join(f.bin, 'podman'), true);
    const podman = await probes.docker(linux(fakeRun({})));
    assert.equal(podman.state, 'not-detected');
    assert.match(podman.summary, /Podman is installed/);
    assert.match(podman.remediation.commands[0].text, /docker-ce-cli/);
    assert.ok(podman.remediation.actions.every((action) => action.kind === 'url'));
  } finally { f.cleanup(); }
});

test('git, node and chrome report presence, versions and absence', async () => {
  const f = fixture();
  try {
    assert.equal((await probes.git(context(f, fakeRun({})))).state, 'not-installed');
    assert.equal((await probes.node(context(f, fakeRun({})))).state, 'not-installed');
    assert.equal((await probes.chrome(context(f, fakeRun({})))).state, 'not-installed');
    f.touch(path.join(f.bin, 'git'), true);
    f.touch(path.join(f.bin, 'node'), true);
    assert.equal((await probes.git(context(f, fakeRun({ 'git --version': { code: 1, stderr: 'xcrun: error' } })))).state, 'broken');
    const git = await probes.git(context(f, fakeRun({ 'git --version': { stdout: 'git version 2.53.0' } })));
    assert.equal(git.version, '2.53.0');
    const node = await probes.node(context(f, fakeRun({ 'node --version': { stdout: 'v24.14.1\n' } })));
    assert.equal(node.state, 'ready');
    assert.equal(node.items.find((entry) => entry.id === 'pnpm').state, 'not-installed');
    const chromeApp = path.join(f.home, 'Applications', 'Google Chrome.app', 'Contents');
    f.touch(path.join(chromeApp, 'MacOS', 'Google Chrome'), true);
    f.touch(path.join(chromeApp, 'Info.plist'), false, '<key>CFBundleShortVersionString</key>\n<string>158.0.1</string>');
    const chrome = await probes.chrome(context(f, fakeRun({})));
    assert.equal(chrome.state, 'ready');
    assert.equal(chrome.version, '158.0.1');
  } finally { f.cleanup(); }
});

test('flutter doctor output is parsed into categories with actionable states', () => {
  const output = `[!] Flutter (Channel stable, 3.47.4, on macOS 15.8.3 24H241 darwin-x64, locale en-ID) [932ms]
    ! Flutter is deprecating support for Intel-based Macs.
    • Flutter version 3.47.4 on channel stable at /usr/local/share/flutter

[!] Android toolchain - develop for Android devices (Android SDK version 36.0.0) [5.2s]
    • Android SDK at /usr/local/share/android-commandlinetools
    ! Some Android licenses not accepted. To resolve this, run: flutter doctor --android-licenses

[✓] Xcode - develop for iOS and macOS (Xcode 16.2) [2.2s]
    • Xcode at /Applications/Xcode.app/Contents/Developer

[✗] Chrome - develop for the web
    ✗ Cannot find Chrome executable at google-chrome
      (Cannot find Chrome. Try setting CHROME_EXECUTABLE to a Chrome executable.)

[✗] Network resources [1,226ms]
    ✗ A network error occurred while checking "https://pub.dev/": Connection failed

! Doctor found issues in 4 categories.`;
  const doctor = parseDoctor(output);
  assert.equal(doctor.issueCount, 4);
  const byCapability = Object.fromEntries(doctor.sections.map((section) => [section.capability, section]));
  assert.equal(byCapability.flutter.state, 'ready');
  assert.equal(byCapability.android.state, 'license');
  assert.equal(byCapability.android.issues[0].action, 'android-licenses');
  assert.equal(byCapability.ios.state, 'ready');
  assert.equal(byCapability.chrome.state, 'not-installed');
  assert.match(byCapability.chrome.issues[0].text, /CHROME_EXECUTABLE/);
  assert.equal(byCapability.network.state, 'offline');
  const verbose = parseDoctor('[  +26 ms] [!] Android toolchain - develop for Android devices [5.0s]\n[        ]     ! Some Android licenses not accepted.\n[        ] ! Doctor found issues in 1 category.');
  assert.equal(verbose.sections[0].state, 'license');
  // Windows doctor marks use √ and X.
  const windows = parseDoctor('[√] Flutter (Channel stable, 3.47.4)\n[X] Visual Studio - develop Windows apps\n    X Visual Studio not installed; this is necessary to develop Windows apps.\n\n! Doctor found issues in 1 category.');
  assert.equal(windows.sections[1].capability, 'desktop');
  assert.equal(windows.sections[1].state, 'not-installed');
});

test('version helpers', () => {
  assert.equal(compareVersions('3.47.4', '3.16.0'), 1);
  assert.equal(compareVersions('3.16.0', '3.16'), 0);
  assert.equal(compareVersions('3.10.6', '3.16.0'), -1);
  assert.equal(parseFlutterVersion('Downloading Dart…\n{"frameworkVersion":"3.47.4","channel":"stable"}').flutter, '3.47.4');
  assert.equal(parseFlutterVersion('garbage'), null);
});
