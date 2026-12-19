// Track F — Setup / Environment Center handler tests: caching, refresh, cancellation, jobs, links, terminal safety and
// the manual SDK path, all against an isolated PATH/HOME fixture and fake commands.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { makeEnvironmentCenter } = require('./environment-center.cjs');

function setup(responses = {}, { delay = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-envcenter-'));
  const bin = path.join(root, 'bin');
  const home = path.join(root, 'home');
  const userData = path.join(root, 'profile');
  for (const directory of [bin, home, userData]) fs.mkdirSync(directory, { recursive: true });
  const calls = [];
  const opened = [];
  const run = async (file, args, options = {}) => {
    const key = `${path.basename(file)} ${args.join(' ')}`;
    calls.push({ key, env: options.env });
    if (delay) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('Cancelled.'), { code: 'cancelled' })); });
      });
    }
    const normalized = key.replace(/^dart\.exe [^ ]+ /, 'flutter ').replace(/^(git|flutter)\.(exe|cmd)/, '$1');
    const match = Object.keys(responses).filter((prefix) => key.startsWith(prefix) || normalized.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
    const response = match ? responses[match] : { code: 127, stderr: `unexpected ${key}` };
    if (response.stdout) options.onData?.(response.stdout, 'stdout');
    return { code: 0, stdout: '', stderr: '', ...response };
  };
  const center = makeEnvironmentCenter({
    getUserData: () => userData, openExternal: async (href) => { opened.push(href); }, platform: process.platform, run,
    env: { VF_SETUP_PATH_OVERRIDE: bin, VF_SETUP_HOME_OVERRIDE: home, PATH: '/usr/bin', ANDROID_HOME: '/should/be/ignored' },
  });
  const sdk = (location) => {
    const flutterCommand = process.platform === 'win32' ? 'bin/flutter.bat' : 'bin/flutter';
    const dartCommand = process.platform === 'win32' ? 'bin/cache/dart-sdk/bin/dart.exe' : 'bin/cache/dart-sdk/bin/dart';
    const files = [[flutterCommand, 0o755], ['packages/flutter_tools/pubspec.yaml', 0o644], [dartCommand, 0o755]];
    if (process.platform === 'win32') files.push(['bin/cache/flutter_tools.snapshot', 0o644]);
    for (const [file, mode] of files) {
      fs.mkdirSync(path.dirname(path.join(location, file)), { recursive: true });
      fs.writeFileSync(path.join(location, file), '');
      fs.chmodSync(path.join(location, file), mode);
    }
    return fs.realpathSync(location);
  };
  return { root, bin, home, userData, calls, opened, center, sdk, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const version = { stdout: JSON.stringify({ frameworkVersion: '3.47.4', channel: 'stable', dartSdkVersion: '3.13.3' }) };
const id = () => crypto.randomUUID();

async function waitForJob(center, jobId) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { data } = await center.handle({ action: 'job-status', jobId, cursor: 0 });
    if (data.state !== 'running') return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('job did not finish');
}

test('isolated mode ignores the real PATH and environment, and reports itself', async () => {
  const s = setup();
  try {
    const host = (await s.center.handle({ action: 'host' })).data;
    assert.equal(host.isolated, true);
    assert.equal(host.isolatedPath, s.bin);
    assert.deepEqual(host.checked, []);
    const android = (await s.center.handle({ action: 'probe', capability: 'android', id: id() })).data;
    assert.equal(android.state, 'not-installed');
    assert.equal(android.isolated, true);
  } finally { s.cleanup(); }
});

test('probes are cached until an explicit re-check, which picks up a newly installed SDK', async () => {
  const s = setup({ 'flutter --suppress-analytics --version': version });
  try {
    const first = (await s.center.handle({ action: 'probe', capability: 'flutter' })).data;
    assert.equal(first.state, 'not-installed');
    const location = s.sdk(path.join(s.root, 'flutter'));
    fs.symlinkSync(path.join(location, 'bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter'), path.join(s.bin, process.platform === 'win32' ? 'flutter.bat' : 'flutter'));
    assert.equal((await s.center.handle({ action: 'probe', capability: 'flutter' })).data.state, 'not-installed', 'cached result until refresh');
    const refreshed = (await s.center.handle({ action: 'probe', capability: 'flutter', refresh: true })).data;
    assert.equal(refreshed.state, 'ready');
    assert.equal(refreshed.path, location);
    // Commands run with the isolated PATH and HOME only.
    const call = s.calls.find((entry) => entry.key.startsWith('flutter') || entry.key.startsWith('dart.exe'));
    assert.equal(call.env.PATH, s.bin);
    assert.equal(call.env.HOME, s.home);
    assert.equal(call.env.ANDROID_HOME, undefined);
    assert.deepEqual((await s.center.handle({ action: 'host' })).data.checked, ['flutter']);
  } finally { s.cleanup(); }
});

test('a running probe can be cancelled', async () => {
  const s = setup({ 'git --version': { stdout: 'git version 2.53.0' } }, { delay: 2000 });
  try {
    const git = path.join(s.bin, process.platform === 'win32' ? 'git.exe' : 'git');
    fs.writeFileSync(git, '');
    fs.chmodSync(git, 0o755);
    const requestId = id();
    const pending = s.center.handle({ action: 'probe', capability: 'git', id: requestId });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await s.center.handle({ action: 'cancel', id: requestId });
    assert.deepEqual(await pending, { error: 'The check was cancelled.' });
    // A view that remounts cancels its first request and sends a second: the second starts a fresh check.
    const first = id();
    const abandoned = s.center.handle({ action: 'probe', capability: 'git', id: first });
    await s.center.handle({ action: 'cancel', id: first });
    const second = s.center.handle({ action: 'probe', capability: 'git', id: id() });
    assert.deepEqual(await abandoned, { error: 'The check was cancelled.' });
    assert.equal((await second).data.state, 'ready');
    // Cancelling one of two waiters leaves the shared check running for the other.
    const a = id();
    const shared = s.center.handle({ action: 'probe', capability: 'git', id: a, refresh: true });
    const other = s.center.handle({ action: 'probe', capability: 'git', id: id() });
    await s.center.handle({ action: 'cancel', id: a });
    assert.equal((await shared).data.state, 'ready');
    assert.equal((await other).data.state, 'ready');
  } finally { s.cleanup(); }
});

test('a manual SDK path is validated, verified and saved in the Flutter Devices settings', async () => {
  const s = setup({ 'flutter --suppress-analytics --version': version });
  try {
    fs.writeFileSync(path.join(s.userData, 'flutter-devices.json'), JSON.stringify({ version: 1, projects: { '/p': '/sdk' } }));
    assert.match((await s.center.handle({ action: 'set-flutter-sdk', path: 'relative/path' })).error, /absolute path/);
    assert.match((await s.center.handle({ action: 'set-flutter-sdk', path: s.home })).error, /not a Flutter SDK root/);
    const location = s.sdk(path.join(s.root, 'manual-sdk'));
    const saved = (await s.center.handle({ action: 'set-flutter-sdk', path: location })).data;
    assert.deepEqual(saved, { root: location, version: '3.47.4' });
    const settings = JSON.parse(fs.readFileSync(path.join(s.userData, 'flutter-devices.json'), 'utf8'));
    assert.deepEqual(settings, { version: 1, projects: { '/p': '/sdk' }, defaultSdk: location });
    const flutter = (await s.center.handle({ action: 'probe', capability: 'flutter' })).data;
    assert.equal(flutter.state, 'ready');
    assert.equal(flutter.items.find((entry) => entry.id === 'path').state, 'not-detected');
    await s.center.handle({ action: 'clear-flutter-sdk' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.userData, 'flutter-devices.json'), 'utf8')).defaultSdk, undefined);
  } finally { s.cleanup(); }
});

test('flutter doctor runs as a streamed job with a parsed result', async () => {
  const doctor = { code: 1, stdout: '[✓] Flutter (Channel stable, 3.47.4)\n[!] Android toolchain - develop for Android devices\n    ! Some Android licenses not accepted. To resolve this, run: flutter doctor --android-licenses\n\n! Doctor found issues in 1 category.\n' };
  const s = setup({ 'flutter --suppress-analytics --version': version, 'flutter doctor -v --suppress-analytics': doctor });
  try {
    const failed = await waitForJob(s.center, (await s.center.handle({ action: 'job-start', job: 'flutter-doctor' })).data.id);
    assert.equal(failed.state, 'failed');
    assert.match(failed.error, /Set up the Flutter SDK first/);

    const location = s.sdk(path.join(s.root, 'flutter'));
    fs.symlinkSync(path.join(location, 'bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter'), path.join(s.bin, process.platform === 'win32' ? 'flutter.bat' : 'flutter'));
    await s.center.handle({ action: 'probe', capability: 'flutter', refresh: true });
    const job = await waitForJob(s.center, (await s.center.handle({ action: 'job-start', job: 'flutter-doctor' })).data.id);
    assert.equal(job.state, 'done');
    assert.ok(job.lines.some((line) => line.includes('Android toolchain')));
    assert.equal(job.result.issueCount, 1);
    assert.equal(job.result.sections[1].state, 'license');
    assert.match((await s.center.handle({ action: 'job-start', job: 'rm -rf /' })).error, /Unknown setup action/);
  } finally { s.cleanup(); }
});

test('links are limited to the official catalog and terminal actions stay out of isolated mode', async () => {
  const s = setup();
  try {
    assert.deepEqual((await s.center.handle({ action: 'open-url', link: 'flutter-install' })).data, { href: 'https://docs.flutter.dev/get-started/install' });
    assert.deepEqual(s.opened, ['https://docs.flutter.dev/get-started/install']);
    assert.match((await s.center.handle({ action: 'open-url', link: 'https://evil.example' })).error, /Unknown link/);
    assert.match((await s.center.handle({ action: 'open-terminal', terminal: 'android-licenses' })).error, /disabled in isolated setup test mode/);
    assert.match((await s.center.handle({ action: 'open-terminal', terminal: 'curl | sh' })).error, /Unknown terminal action/);
    assert.match((await s.center.handle({ action: 'probe', capability: 'kernel' })).error, /Unknown capability/);
  } finally { s.cleanup(); }
});

test('terminal actions write a confirm-first script and open Terminal (non-isolated)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-envterm-'));
  try {
    const calls = [];
    const center = makeEnvironmentCenter({
      getUserData: () => root, openExternal: async () => {}, platform: 'darwin',
      env: { PATH: '/nonexistent', HOME: root },
      run: async (file, args) => { calls.push([file, ...args]); return { code: 0, stdout: '', stderr: '' }; },
    });
    const opened = (await center.handle({ action: 'open-terminal', terminal: 'xcode-license' })).data;
    assert.equal(opened.command, 'sudo xcodebuild -license');
    const script = path.join(root, 'setup-terminal', 'vibeforge-xcode-license.command');
    const text = fs.readFileSync(script, 'utf8');
    assert.match(text, /read -r -p "Press Return to run it/);
    assert.ok(text.indexOf('read -r') < text.indexOf('\nsudo xcodebuild -license\n'), 'the command runs only after the user presses Return');
    assert.deepEqual(calls.at(-1), ['/usr/bin/open', '-a', 'Terminal', script]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
