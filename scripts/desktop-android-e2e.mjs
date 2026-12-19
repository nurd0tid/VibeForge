// FL-DEV-0005 and Android runs: start an Android virtual device from Devices & SDK, leave the page, run a Flutter app on it
// from Run and Debug, tap it, hot reload, and stop. The device stays on until this script turns it off.
//
// It uses only a virtual device made for tests: ANDROID_AVD_HOME and ANDROID_USER_HOME must be temp folders and
// ANDROID_ADB_SERVER_PORT must not be the normal 5037, so the developer's own devices and adb server are left alone.
// It accepts no license: run flutter doctor --android-licenses yourself first.
// ANDROID_ONLY=close (with ANDROID_SERIAL) closes VibeForge during a run instead.
// ANDROID_ONLY=start stops after the device was started and stayed on. ANDROID_SERIAL=<serial> runs on that real phone instead
// (normal adb server, every adb call with -s, only the test app dev.vibeforge.e2e.android_probe is installed and, at the end,
// removed; no phone screenshots, uiautomator only while the test app is in front; never kill-server).
// Usage: node scripts/desktop-android-e2e.mjs <avd-name> [screenshot-directory] [VibeForge.app]
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { isolateThisProcess } from './credential-guard.mjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { connectVm } from './flutter-vm.mjs';

const [avd, shotsArg, packagedApp] = process.argv.slice(2);
const serial = process.env.ANDROID_SERIAL;
const phone = Boolean(serial);
const testPackage = 'dev.vibeforge.e2e.android_probe';
const { ANDROID_AVD_HOME, ANDROID_USER_HOME, ANDROID_ADB_SERVER_PORT, ANDROID_HOME } = process.env;
const temporary = (folder) => {
  if (!folder) return false;
  const normalized = path.resolve(folder).toLowerCase();
  const tempRoot = path.resolve(os.tmpdir()).toLowerCase();
  return normalized === tempRoot || normalized.startsWith(`${tempRoot}${path.sep}`) || normalized.startsWith('/private/tmp/') || normalized.startsWith('/tmp/');
};
if (phone ? !/^[\w.:-]{4,64}$/.test(serial) : !avd || !temporary(ANDROID_AVD_HOME) || !temporary(ANDROID_USER_HOME) || !ANDROID_HOME || !Number(ANDROID_ADB_SERVER_PORT) || ANDROID_ADB_SERVER_PORT === '5037') {
  throw new Error('This test needs its own virtual device and adb server; see the top of the file.');
}
process.on('exit', isolateThisProcess());
const shots = shotsArg && path.resolve(shotsArg);
const adbPath = ANDROID_HOME ? path.join(ANDROID_HOME, 'platform-tools', 'adb') : 'adb';
const adb = async (...args) => (await promisify(execFile)(adbPath, phone ? ['-s', serial, ...args] : args, { encoding: 'utf8', timeout: 30000, maxBuffer: 1e7 })).stdout;
const q = JSON.stringify;
const until = async (check, label, timeout = 60000) => { for (const end = Date.now() + timeout; Date.now() < end; await delay(500)) { const value = await check().catch(() => null); if (value) return value; } throw new Error(`Timed out: ${label}`); };
// Only the SDK's own emulator program running this virtual device: its path starts the command line.
const emulatorFolder = path.join(ANDROID_HOME ? await fs.realpath(ANDROID_HOME) : '/nonexistent', 'emulator') + path.sep;
const processRows = () => {
  if (process.platform === 'win32') {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 1e8 });
    const parsed = JSON.parse(output || '[]');
    return (Array.isArray(parsed) ? parsed : [parsed]).map((row) => [Number(row.ProcessId), row.CommandLine ?? '']);
  }
  return execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n')
    .map((line) => { const row = /^\s*(\d+) (.*)$/.exec(line); return row ? [Number(row[1]), row[2]] : null; }).filter(Boolean);
};
const emulators = () => processRows().filter((row) => (row[1].startsWith(emulatorFolder) || row[1].startsWith(path.join(ANDROID_HOME, 'emulator') + path.sep)) && row[1].split(' ').some((word) => word === avd || word === `@${avd}`)).map((row) => row[0]);

const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-android-')));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-android-profile-'));
const project = path.join(workspace, 'android_probe');
const main = path.join(project, 'lib', 'main.dart');
const flutterBin = process.env.FLUTTER_ROOT ? path.join(process.env.FLUTTER_ROOT, 'bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter') : (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterArgs = ['create', '--suppress-analytics', '--offline', '--platforms', 'android', '--org', 'dev.vibeforge.e2e', '--project-name', 'android_probe', project];
execFileSync(process.platform === 'win32' ? 'cmd.exe' : flutterBin, process.platform === 'win32' ? ['/d', '/c', flutterBin, ...flutterArgs] : flutterArgs, { stdio: 'ignore' });
// Gradle uses only what is already on this computer; a missing package fails the build instead of being downloaded.
const settings = path.join(project, 'android', 'settings.gradle.kts');
await fs.writeFile(settings, `gradle.startParameter.isOffline = true\n${await fs.readFile(settings, 'utf8')}`);

/** What the screen says: text and descriptions of every element, with the middle of each. */
async function screen() {
  if (phone) {
    const focus = await adb('shell', 'dumpsys', 'window').then((out) => /mCurrentFocus=.*/.exec(out)?.[0] ?? '');
    if (!focus.includes(testPackage)) return [];
  }
  await adb('shell', 'uiautomator', 'dump', '/sdcard/vf.xml');
  const xml = await adb('shell', 'cat', '/sdcard/vf.xml');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
    const value = (name) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
    const [x1, y1, x2, y2] = (value('bounds').match(/\d+/g) ?? []).map(Number);
    return { label: value('content-desc') || value('text'), x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }).filter((node) => node.label);
}
// Set while a debug session is expected to run: when it ends, waiting for the app is pointless, so fail at once with its output.
let endedReason = async () => null;
const shown = async (text, timeout = 60000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await delay(500)) {
    const found = (await screen().catch(() => [])).find((node) => node.label.split('&#10;').some((line) => line === text));
    if (found) return found;
    const reason = await endedReason();
    if (reason) throw new Error(`The debug session ended while waiting for "${text}" on the device:\n${reason}`);
  }
  throw new Error(`Timed out waiting for "${text}" on the device`);
};
const devicePicture = async (name) => { if (shots && !phone) await fs.writeFile(path.join(shots, `${name}.png`), execFileSync(adbPath, ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 })); };

async function phoneBody(driver, pass) {
  const { evaluate, waitFor, click, center, screenshot } = driver;
  endedReason = () => evaluate(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'ended' ? (document.querySelector('[data-debug-console]')?.innerText || document.querySelector('[data-debug-sidebar]')?.innerText || 'ended').slice(-2500) : null`);
  const setValue = (css, value) => evaluate(`(() => { const e = document.querySelector(${q(css)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${q(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
  await driver.open('/flutter-builder?surface=devices', `!!document.querySelector('[aria-labelledby="connected-flutter"]')`, 'Devices & SDK', 120000);
  await until(async () => {
    if (await evaluate(`document.querySelector('[aria-labelledby="connected-flutter"]')?.textContent.includes(${q(serial)})`)) return true;
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Refresh' && !b.disabled)?.click()`);
    await delay(4000);
    return false;
  }, 'the phone in the connected list', 120000);
  await screenshot('1-phone-listed');
  pass(`Devices & SDK lists the connected phone (${serial})`);

  await driver.open('/workspace', `!!document.querySelector('[aria-label="Run and Debug"],[title="Run and Debug"]')`, 'the Code Workspace');
  await click(await center('[aria-label="Run and Debug"],[title="Run and Debug"]'));
  await waitFor(`!!document.querySelector('[data-debug-sidebar]')`, 'Run and Debug');
  await click(await center('[data-debug-kind="flutter"]'));
  await waitFor(`[...(document.querySelector('select[aria-label="Device"]')?.options ?? [])].some((o) => o.value === ${q(serial)})`, 'the phone in Run and Debug', 120000);
  await setValue('select[aria-label="Device"]', serial);
  await setValue('input[aria-label="Program"]', 'lib/main.dart');
  await delay(300);
  await click(await center('[data-debug-action="start"]'));
  await shown('Flutter Demo Home Page', 900000);
  await shown('0');
  const plus = await shown('Increment');
  // Xiaomi refuses taps by adb without its "Security settings" switch; then the tap goes through the app's own hit testing.
  const tapped = await adb('shell', 'input', 'tap', String(plus.x), String(plus.y)).then(() => 'adb', async () => {
    await click(await center('[data-debug-action="devtools"]:not([disabled])'));
    await waitFor(`!!document.querySelector('[data-debug-devtools]')`, 'the DevTools address', 60000);
    const address = new URL(await evaluate(`document.querySelector('[data-debug-devtools]').title`)).searchParams.get('uri');
    const vm = await connectVm(address);
    await vm.tap('FloatingActionButton');
    return 'the Flutter VM service';
  });
  await shown('1');
  await screenshot('2-debugging');
  pass(`Run and Debug builds and starts the Flutter app on the phone; a tap (through ${tapped}) counts to 1`);

  await fs.writeFile(main, (await fs.readFile(main, 'utf8')).replace("title: 'Flutter Demo Home Page'", "title: 'Reloaded on Android'"));
  await click(await center('[data-debug-action="hotReload"]:not([disabled])'));
  await shown('Reloaded on Android');
  await shown('1');
  pass('Hot reload shows the edit on the phone and keeps the count at 1');

  await click(await center('[data-debug-action="hotRestart"]:not([disabled])'));
  await shown('0');
  pass('Hot restart sets the count back to 0');

  await click(await center('[data-debug-action="stop"]'));
  await until(async () => !(await adb('shell', 'pidof', testPackage).catch(() => '')).trim(), 'the app to end');
  pass('Stop ends the app');
}

/** Opens the project in Run and Debug with the phone selected. */
async function openDebug({ open, evaluate, waitFor, click, center }) {
  endedReason = () => evaluate(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'ended' ? (document.querySelector('[data-debug-console]')?.innerText || document.querySelector('[data-debug-sidebar]')?.innerText || 'ended').slice(-2500) : null`);
  await open('/workspace', `!!document.querySelector('[aria-label="Run and Debug"],[title="Run and Debug"]')`, 'the Code Workspace');
  // Loading the project shows its files; a click before that is undone.
  await waitFor(`document.body.innerText.includes('pubspec.yaml') || !!document.querySelector('[data-debug-sidebar]')`, 'the project files', 60000);
  await delay(1000);
  if (!await evaluate(`!!document.querySelector('[data-debug-sidebar]')`)) await click(await center('[aria-label="Run and Debug"],[title="Run and Debug"]'));
  await waitFor(`!!document.querySelector('[data-debug-sidebar]')`, 'Run and Debug');
  await click(await center('[data-debug-kind="flutter"]'));
  await waitFor(`[...(document.querySelector('select[aria-label="Device"]')?.options ?? [])].some((o) => o.value === ${q(serial)})`, 'the phone in Run and Debug', 120000);
  await evaluate(`for (const [css, value] of [['select[aria-label="Device"]', ${q(serial)}], ['input[aria-label="Program"]', 'lib/main.dart']]) { const e = document.querySelector(css); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, value); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }`);
  await delay(300);
}

const phonePid = async () => (await adb('shell', 'pidof', testPackage).catch(() => '')).trim();
// Every process of this run carries its own profile folder in the command line; the local server is a child of the first.
const ownProcesses = () => {
  const rows = process.platform === 'win32'
    ? processRows().map(([pid, command]) => [String(pid), '0', command])
    : execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').map((line) => /^\s*(\d+)\s+(\d+) (.*)$/.exec(line)).filter(Boolean);
  const found = new Set(rows.filter((row) => row[3].includes(`--user-data-dir=${profile}`)).map((row) => row[1]));
  for (let size = -1; size !== found.size;) { size = found.size; for (const row of rows) if (found.has(row[2])) found.add(row[1]); }
  return [...found].map(Number);
};
const running = (pids) => pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });

/** ANDROID_ONLY=close: what happens to the app on the phone when VibeForge itself is closed during a run. */
async function closeBody(first, pass) {
  const again = () => launchWorkspace({ project, shots, packagedApp, profile });
  const closed = async (how) => {
    const before = await phonePid();
    assert.ok(before, 'the app runs on the phone before VibeForge closes');
    const own = ownProcesses();
    assert.ok(own.length > 2, 'the processes of VibeForge were found');
    const started = Date.now();
    await how();
    await until(async () => !running(own).length, 'VibeForge and everything it started to end', 30000).catch(async (error) => { throw new Error(`${error.message}; the app on the phone: ${await phonePid() || 'ended'}; left: ${execFileSync('/bin/ps', ['-o', 'pid=,command=', '-p', running(own).join(',')], { encoding: 'utf8' }).slice(0, 1500)}`); });
    return { before, seconds: ((Date.now() - started) / 1000).toFixed(1) };
  };
  const start = async (driver) => { await openDebug(driver); await driver.click(await driver.center('[data-debug-action="start"]')); await shown('Flutter Demo Home Page', 900000); };

  await start(first);
  let result = await closed(() => first.page.send('Page.close').catch(() => {}));
  assert.equal(await phonePid(), '', 'the app on the phone ended with VibeForge');
  pass(`Closing the window during a run stops the app on the phone, then VibeForge (${result.seconds} s)`);

  const second = await again();
  try {
    await start(second);
    const [main] = ownProcesses();
    result = await closed(async () => process.kill(main, 'SIGTERM'));
  } finally { await second.close(); }
  assert.equal(await phonePid(), '', 'the app on the phone ended with VibeForge');
  pass(`Quitting VibeForge during a run stops the app on the phone, then VibeForge (${result.seconds} s)`);

  // An app the developer started in a terminal.
  const flutter = process.platform === 'win32'
    ? spawn('cmd.exe', ['/d', '/c', flutterBin, '--suppress-analytics', 'run', '-d', serial, '--debug'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    : spawn(flutterBin, ['--suppress-analytics', 'run', '-d', serial, '--debug'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    let output = '';
    for (const stream of [flutter.stdout, flutter.stderr]) stream.on('data', (data) => { output += data; });
    const address = await until(async () => /VM Service[^\n]*available at: (http:\S+)/.exec(output)?.[1], 'flutter run to start the app', 300000).catch((error) => { throw new Error(`${error.message}\n${output.slice(-1500)}`); });
    const third = await again();
    try {
      await openDebug(third);
      await third.click(await third.center('input[aria-label="VM service address"]'));
      await third.replaceFocused(address);
      await third.click(await third.center('[data-debug-action="attach"]'));
      await third.waitFor(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'running' && document.querySelector('[data-debug-action="stop"]')?.getAttribute('aria-label') === 'Detach'`, 'attached', 90000);
      result = await closed(() => third.page.send('Page.close').catch(() => {}));
    } finally { await third.close(); }
    await delay(3000);
    assert.equal(await phonePid(), result.before, 'the app VibeForge did not start keeps running');
    assert.equal(flutter.exitCode, null, 'flutter run keeps running');
    pass(`Closing VibeForge leaves an app it only attached to running (${result.seconds} s)`);
  } finally {
    flutter.stdin.write('q');
    await Promise.race([new Promise((resolve) => flutter.once('exit', resolve)), delay(15000)]);
    flutter.kill();
  }
}

async function body(driver, pass) {
  if (phone && process.env.ANDROID_ONLY === 'close') return closeBody(driver, pass);
  if (phone) return phoneBody(driver, pass);
  const { evaluate, waitFor, click, center, screenshot } = driver;
  endedReason = () => evaluate(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'ended' ? (document.querySelector('[data-debug-console]')?.innerText || 'ended').slice(-2500) : null`);
  assert.deepEqual(emulators(), [], 'the test device is off at the start');

  await driver.open('/flutter-builder?surface=devices', `!!document.querySelector('[aria-label="Start ${avd.replaceAll('_', ' ')}"], [aria-label="Start ${avd}"]')`, 'the virtual device in Devices & SDK', 120000);
  await screenshot('1-virtual-device');
  await click(await center(`[aria-label="Start ${avd.replaceAll('_', ' ')}"], [aria-label="Start ${avd}"]`));
  await waitFor(`[...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].some((b) => b.textContent.trim() === 'Start device')`, 'the question before starting');
  const confirm = await evaluate(`(() => { const r = [...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent.trim() === 'Start device').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const started = Date.now();
  await click(confirm);
  const serial = await until(async () => /^(emulator-\d+)\s+device$/m.exec(await adb('devices'))?.[1], 'the device in adb', 240000);
  await until(async () => (await adb('shell', 'getprop', 'sys.boot_completed')).trim() === '1', 'Android to finish starting', 300000);
  const bootSeconds = Math.round((Date.now() - started) / 1000);
  await until(async () => {
    if (await evaluate(`document.querySelector('[aria-labelledby="connected-flutter"]')?.textContent.includes('${serial}') || document.querySelector('[aria-labelledby="connected-flutter"]')?.textContent.includes('virtual')`)) return true;
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Refresh' && !b.disabled)?.click()`);
    await delay(4000);
    return false;
  }, 'the running device in the connected list', 120000);
  await screenshot('2-connected');
  pass(`Devices & SDK asks, then starts the Android virtual device; Android was ready after ${bootSeconds} s and the device is listed as connected (${serial})`);

  const [emulator] = emulators();
  await driver.open('/workspace', `!!document.querySelector('[aria-label="Run and Debug"],[title="Run and Debug"]')`, 'the Code Workspace');
  assert.ok(emulators().includes(emulator));
  pass('The device stays on after leaving the page');
  if (process.env.ANDROID_ONLY === 'start') return; // the first journeys only; running an app is for a real phone

  await click(await center('[aria-label="Run and Debug"],[title="Run and Debug"]'));
  await waitFor(`!!document.querySelector('[data-debug-sidebar]')`, 'Run and Debug');
  await click(await center('[data-debug-kind="flutter"]'));
  await waitFor(`[...(document.querySelector('select[aria-label="Device"]')?.options ?? [])].some((o) => o.value === ${q(serial)})`, 'the device in Run and Debug', 120000);
  const setValue = (css, value) => evaluate(`(() => { const e = document.querySelector(${q(css)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${q(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
  await setValue('select[aria-label="Device"]', serial);
  await setValue('input[aria-label="Program"]', 'lib/main.dart');
  await delay(300);
  await screenshot('3-run-and-debug');
  await click(await center('[data-debug-action="start"]'));
  await shown('Flutter Demo Home Page', 900000);
  await shown('0');
  const plus = await shown('Increment');
  await adb('shell', 'input', 'tap', String(plus.x), String(plus.y));
  await shown('1');
  await devicePicture('4-on-android');
  await screenshot('4-debugging');
  pass('Run and Debug builds and starts the Flutter app on the device; a tap counts to 1');

  await fs.writeFile(main, (await fs.readFile(main, 'utf8')).replace("title: 'Flutter Demo Home Page'", "title: 'Reloaded on Android'"));
  await click(await center('[data-debug-action="hotReload"]:not([disabled])'));
  await shown('Reloaded on Android');
  await shown('1');
  await devicePicture('5-reloaded');
  pass('Hot reload shows the edit on the device and keeps the count at 1');

  await click(await center('[data-debug-action="stop"]'));
  await until(async () => !(await adb('shell', 'pidof', 'dev.vibeforge.e2e.android_probe').catch(() => '')).trim(), 'the app to end');
  assert.ok(emulators().includes(emulator));
  pass('Stop ends the app and leaves the device on');
}

async function cleanup() {
  if (phone) {
    await adb('uninstall', testPackage).catch(() => {});
    await fs.rm(workspace, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
    return;
  }
  await adb('emu', 'kill').catch(() => {});
  await until(async () => !emulators().length, 'the test device to turn off', 30000).catch(() => { for (const pid of emulators()) try { process.kill(pid); } catch {} });
  await adb('kill-server').catch(() => {});
  await fs.rm(workspace, { recursive: true, force: true });
  await fs.rm(profile, { recursive: true, force: true });
}

if (shots) await fs.mkdir(shots, { recursive: true });
await journeys('Android device', launchWorkspace(packagedApp ? { project, shots, packagedApp, profile } : { project, shots }), body, cleanup);
