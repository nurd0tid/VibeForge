// Track F — Setup / Environment Center GUI acceptance in the real Electron app with real mouse and keyboard input.
// Run A probes this computer's real tools. Run B simulates a machine without Flutter, Android, Xcode and Docker through
// an isolated PATH/HOME fixture (VF_SETUP_PATH_OVERRIDE), so nothing on the real system is uninstalled or changed.
// Usage: node scripts/desktop-setup-e2e.mjs   (needs the dev server on 127.0.0.1:3456)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

// Standing rule: the real-tools probe keeps every tool on PATH except credential helpers (linked through the guard's
// shim), with no SSH agent, a throwaway DOCKER_CONFIG, git's global config disabled and no OS keychain secret key.
process.on('exit', isolateThisProcess({ keepAll: true }));

const root = path.resolve(import.meta.dirname, '..');
// Screenshots and the results file go to a scratch folder only (VF_SHOTS or a new temporary folder), never into docs.
const shots = process.env.VF_SHOTS ? path.resolve(process.env.VF_SHOTS) : await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-setup-shots-'));
if (shots.startsWith(path.join(root, 'docs'))) throw new Error('VF_SHOTS must be a scratch folder outside docs/.');
const flutterOnPath = process.platform === 'win32'
  ? (process.env.FLUTTER ?? 'flutter.bat')
  : (['/usr/local/bin/flutter', '/opt/homebrew/bin/flutter'].find((entry) => existsSync(entry)) ?? 'flutter');
const flutterRoot = process.platform === 'win32'
  ? (process.env.FLUTTER_ROOT ?? 'C:\\flutter')
  : path.dirname(path.dirname(realpathSync(flutterOnPath)));
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-setup-e2e-'));
const project = path.join(workspace, 'setup_first_app');
const fixture = path.join(workspace, 'isolated');
const fixtureBin = path.join(fixture, 'bin');
const fixtureTools = path.join(fixture, 'tools');
const fixtureHome = path.join(fixture, 'home');
const home = os.homedir();
const redact = (value) => JSON.parse(JSON.stringify(value).replaceAll(home, '~'));

console.log(`Creating a disposable Flutter project with ${flutterOnPath}…`);
const created = spawnSync(flutterOnPath, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--project-name', 'setup_first_app', project], { encoding: 'utf8', shell: process.platform === 'win32' });
assert.equal(created.status, 0, created.stderr);

// Isolated fixture: basic utilities and git (Flutter's own launcher needs them), but no Flutter, Android, Xcode or Docker.
await fs.mkdir(fixtureBin, { recursive: true });
await fs.mkdir(fixtureTools, { recursive: true });
await fs.mkdir(fixtureHome, { recursive: true });
for (const tool of ['uname', 'dirname', 'basename', 'readlink', 'env', 'sed', 'grep', 'awk', 'tr', 'cut', 'head', 'tail', 'wc', 'mktemp', 'date', 'sleep', 'find', 'xargs', 'touch', 'chmod', 'which', 'file', 'sw_vers', 'id', 'whoami', 'tput', 'stat', 'cmp', 'diff', 'tee']) {
  if (existsSync(`/usr/bin/${tool}`)) await fs.symlink(`/usr/bin/${tool}`, path.join(fixtureTools, tool));
}
const git = ['/usr/local/bin/git', '/opt/homebrew/bin/git'].find((entry) => existsSync(entry));
if (git) await fs.symlink(git, path.join(fixtureTools, 'git'));
const isolatedPath = [fixtureBin, fixtureTools, process.platform === 'win32' ? `${process.env.SystemRoot}\\System32` : '/bin'].join(path.delimiter);

await fs.mkdir(shots, { recursive: true });
const record = { date: new Date().toISOString(), platform: `${process.platform} ${process.arch}`, flutterRoot: flutterRoot.replaceAll(home, '~'), runs: {} };

function helpers(driver) {
  const click = async (selector) => driver.click(await driver.center(selector));
  const state = (capability) => driver.evaluate(`document.querySelector('[data-readiness="${capability}"]')?.dataset.state ?? null`);
  const settled = (capabilities, label, timeout = 120000) => driver.waitFor(
    `${JSON.stringify(capabilities)}.every((c) => { const el = document.querySelector('[data-readiness="' + c + '"]'); return el && el.getAttribute('aria-busy') === 'false' && !['checking', 'unknown'].includes(el.dataset.state); })`,
    label, timeout);
  const results = (capabilities) => driver.evaluate(`Promise.all(${JSON.stringify(capabilities)}.map((capability) => window.vibeforgeDesktop.environment({ action: 'probe', capability }).then((r) => r.data)))`);
  const text = (selector) => driver.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  return { click, state, settled, results, text };
}

const all = ['flutter', 'dart', 'android', 'ios', 'docker', 'git', 'node', 'chrome'];

await journeys('Setup (real tools)', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { click, state, settled, results, text } = helpers(driver);
  // No probe runs at application start: the desktop cache is empty until Setup asks.
  await driver.waitFor('!!window.vibeforgeDesktop?.environment', 'environment bridge');
  const host = await driver.evaluate(`window.vibeforgeDesktop.environment({ action: 'host' }).then((r) => r.data)`);
  assert.deepEqual(host.checked, []);
  assert.equal(host.isolated, false);
  pass('No environment probe runs at app startup');

  await driver.open('/setup', `!!document.querySelector('[data-setup-target="android"]')`, 'Setup');
  await click('[data-setup-target="android"]');
  await settled(['flutter', 'dart', 'android'], 'Android prerequisites');
  assert.equal(await state('flutter'), 'ready');
  assert.equal(await state('dart'), 'ready');
  await delay(300);
  await driver.screenshot('real-01-guided-android');
  pass(`Guided Android path shows real states (flutter ${await state('flutter')}, dart ${await state('dart')}, android ${await state('android')})`);

  const android = (await results(['android']))[0];
  if (android.state !== 'ready') {
    // Required tools that are not ready show their fix by default.
    await driver.waitFor(`!!document.querySelector('[data-setup-remediation="android"]')`, 'Android remediation');
    const remediation = await text('[data-setup-remediation="android"]');
    assert.match(remediation, /Why it’s needed/);
    if (android.state === 'license') {
      assert.match(remediation, /flutter doctor --android-licenses/);
      assert.ok(await driver.evaluate(`!!document.querySelector('[data-setup-action="android-licenses"]')`));
    }
    await driver.screenshot('real-02-android-remediation');
    pass(`Android remediation for "${android.state}" shows why, command and actions`);
  }

  await click('[data-setup-tab="tools"]');
  await settled(all, 'all tools', 180000);
  const real = await results(all);
  for (const result of real) assert.ok(result.state && result.checkedAt, result.capability);
  const versionProbe = spawnSync(flutterOnPath, ['--version', '--machine'], { encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(versionProbe.status, 0, versionProbe.stderr || 'Flutter version probe failed');
  assert.equal(real[0].version, JSON.parse(versionProbe.stdout).frameworkVersion);
  record.runs.real = redact(real.map(({ capability, state, version, path: location, summary, items, durationMs }) => ({ capability, state, version, path: location, summary, durationMs, items: items.map(({ id, state: itemState, required, version: itemVersion, detail }) => ({ id, state: itemState, required, version: itemVersion ?? null, detail })) })));
  await driver.screenshot('real-03-all-tools');
  pass(`All tools checked: ${real.map((result) => `${result.capability}=${result.state}`).join(', ')}`);

  await click('[data-setup-details="android"]');
  await driver.waitFor(`!!document.querySelector('[data-readiness="android"] [data-setup-item="licenses"]')`, 'Android details');
  await driver.evaluate(`document.querySelector('[data-readiness="android"]').scrollIntoView({ block: 'start' })`);
  await delay(200);
  await driver.screenshot('real-04-android-details');
  pass('Details list each Android component with paths and versions');

  const gitCheckedAt = (await results(['git']))[0].checkedAt;
  await click('[data-setup-recheck="git"]');
  await driver.waitFor(`window.vibeforgeDesktop.environment({ action: 'probe', capability: 'git' }).then((r) => r.data.checkedAt !== ${JSON.stringify(gitCheckedAt)})`, 'fresh git probe');
  await settled(['git'], 'git re-check');
  pass('Re-check runs a fresh probe');

  await click('[data-setup-recheck="android"]');
  await driver.waitFor(`document.querySelector('[data-readiness="android"]').getAttribute('aria-busy') === 'true'`, 'android checking');
  await click('[data-readiness="android"] button[aria-label="Cancel Android toolchain check"]');
  await driver.waitFor(`document.querySelector('[data-readiness="android"]').getAttribute('aria-busy') === 'false'`, 'android check cancelled');
  assert.equal(await state('android'), android.state, 'the previous result stays after cancel');
  pass('A running check can be cancelled and keeps the previous result');

  await click('[data-setup-run-doctor]');
  await driver.waitFor(`!!document.querySelector('[data-doctor-summary]')`, 'flutter doctor result', 240000);
  const doctor = await driver.evaluate(`[...document.querySelectorAll('[data-doctor-section]')].map((el) => ({ capability: el.dataset.doctorSection, state: el.dataset.state, title: el.querySelector('span').textContent }))`);
  assert.ok(doctor.some((section) => section.capability === 'flutter'));
  record.runs.doctor = { summary: await text('[data-doctor-summary]'), sections: doctor };
  await driver.evaluate(`document.querySelector('[data-setup-doctor]').scrollIntoView({ block: 'start' })`);
  await delay(200);
  await driver.screenshot('real-05-flutter-doctor');
  pass(`flutter doctor streamed and parsed into ${doctor.length} categories`);
});

process.env.VF_SETUP_PATH_OVERRIDE = isolatedPath;
process.env.VF_SETUP_HOME_OVERRIDE = fixtureHome;
await journeys('Setup (isolated missing tools)', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { click, state, settled, results, text } = helpers(driver);
  await driver.open('/setup', `!!document.querySelector('[data-setup-isolated]')`, 'Setup in isolated mode');
  await click('[data-setup-target="web"]');
  await settled(['flutter', 'dart'], 'web prerequisites');
  assert.equal(await state('flutter'), 'not-installed');
  assert.equal(await state('dart'), 'missing-dependency');
  assert.match(await text('[data-setup-progress]'), /0 of 2 required tools ready/);
  await driver.screenshot('isolated-01-flutter-missing');
  pass('Isolated PATH: Flutter not installed, Dart missing its dependency');

  const remediation = await text('[data-setup-remediation="flutter"]');
  assert.match(remediation, /never bundles one/);
  assert.ok(await driver.evaluate(`!!document.querySelector('[data-setup-action="open-flutter-install"]')`));
  assert.ok(await driver.evaluate(`!!document.querySelector('[data-setup-action="set-flutter-sdk"]')`));
  pass('Remediation offers the official guide and a manual SDK folder');

  // The user installs Flutter (simulated by linking the real SDK into the isolated PATH), then re-checks.
  await fs.symlink(path.join(flutterRoot, 'bin', 'flutter'), path.join(fixtureBin, 'flutter'));
  await click('[data-setup-recheck="flutter"]');
  await settled(['flutter', 'dart'], 'flutter re-check');
  await driver.waitFor(`document.querySelector('[data-readiness="dart"]').dataset.state === 'ready'`, 'dart ready after flutter re-check', 60000);
  assert.equal(await state('flutter'), 'ready');
  assert.match(await text('[data-setup-progress]'), /2 of 2 required tools ready/);
  await driver.screenshot('isolated-02-recheck-ready');
  pass('After installing, Re-check finds Flutter and Dart (2 of 2 ready)');

  await fs.rm(path.join(fixtureBin, 'flutter'));
  await click('[data-setup-recheck="flutter"]');
  await driver.waitFor(`document.querySelector('[data-readiness="flutter"]').dataset.state === 'not-installed'`, 'flutter missing again', 60000);
  await settled(['flutter'], 'flutter settled');
  await click('[data-readiness="flutter"] [data-setup-action="set-flutter-sdk"]');
  await click('[data-readiness="flutter"] [data-setup-sdk-path]');
  await driver.type(flutterRoot);
  await driver.click(await driver.centerOfText('[data-readiness="flutter"] button', 'Use this folder'));
  await driver.waitFor(`document.querySelector('[data-readiness="flutter"]')?.dataset.state === 'ready' && document.querySelector('[data-readiness="dart"]')?.dataset.state === 'ready'`, 'manual SDK ready', 120000);
  const flutter = (await results(['flutter']))[0];
  assert.equal(flutter.details.find((entry) => entry.label === 'Found via').value, 'selected');
  assert.equal(flutter.items.find((entry) => entry.id === 'path').state, 'not-detected');
  await driver.screenshot('isolated-03-manual-sdk');
  pass('A manual SDK folder is verified, saved and used (PATH hint stays optional)');

  await click('[data-setup-tab="tools"]');
  await settled(all, 'isolated all tools', 120000);
  const isolated = await results(all);
  record.runs.isolated = redact(isolated.map(({ capability, state: value, summary }) => ({ capability, state: value, summary })));
  for (const capability of (process.platform === 'win32' ? ['android', 'docker', 'node', 'chrome'] : ['android', 'ios', 'docker', 'node', 'chrome'])) assert.ok(['not-installed', 'not-detected'].includes(isolated.find((entry) => entry.capability === capability).state), capability);
  await click('[data-setup-fix="docker"]');
  await driver.waitFor(`!!document.querySelector('[data-setup-remediation="docker"]')`, 'Docker remediation');
  assert.match(await text('[data-setup-remediation="docker"]'), /never bundles a VM or daemon/);
  await driver.screenshot('isolated-04-all-tools-missing');
  pass(`Isolated tools: ${isolated.map((entry) => `${entry.capability}=${entry.state}`).join(', ')}`);

  await click('[data-setup-tab="guided"]');
  await driver.waitFor(`document.querySelector('[data-setup-target="web"]')?.getAttribute('aria-checked') === 'true'`, 'target remembered');
  await driver.waitFor(`!!document.querySelector('[data-setup-open-builder]')`, 'project step recognises the Flutter project', 30000);
  await driver.evaluate(`document.querySelector('[data-setup-step="4"]').scrollIntoView({ block: 'start' })`);
  await delay(200);
  await driver.screenshot('isolated-05-project-step');
  await click('[data-setup-open-builder]');
  await driver.waitFor(`location.pathname === '/flutter-builder' && !!document.querySelector('[aria-label="App name"]')`, 'Flutter Builder with the project', 120000);
  await driver.screenshot('isolated-06-flutter-builder');
  pass('Beginner path opens the project in the Flutter Builder');

  await driver.open('/setup', `!!document.querySelector('[data-setup-run]')`, 'Setup again');
  await driver.waitFor(`!document.querySelector('[data-setup-run]').disabled`, 'run enabled', 60000);
  await click('[data-setup-run]');
  await driver.waitFor(`location.pathname === '/flutter-builder' && location.search.includes('surface=web')`, 'web preview surface', 60000);
  await delay(1500);
  await driver.screenshot('isolated-07-run-web-preview');
  pass('Run step opens the Flutter studio web preview');
}, async () => {
  delete process.env.VF_SETUP_PATH_OVERRIDE;
  delete process.env.VF_SETUP_HOME_OVERRIDE;
});

await fs.writeFile(path.join(shots, 'e2e-results.json'), JSON.stringify(record, null, 2) + '\n');
await fs.rm(workspace, { recursive: true, force: true });
console.log(`Screenshots and results written to ${shots}`);
