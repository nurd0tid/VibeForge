// Native runs of a Builder app on this Mac in a real Electron window: one widget alone in real Flutter, release builds, and
// Run and Debug with hot reload, hot restart, DevTools, errors that open their source, stopping, attaching and detaching.
// The app is driven through its own VM service, so taps go through Flutter's hit testing.
//
// It never looks at signing identities: the project has only the macos and web platforms, signing is off, and FLUTTER_ROOT
// must name an SDK whose bin/flutter is a wrapper that runs Flutter without access to the Keychain. VF_RUN_WITH is the
// command that runs the built app the same way.
// NATIVE_ONLY=debug runs only the Run and Debug part.
// Usage: FLUTTER_ROOT=<sdk> VF_RUN_WITH="sandbox-exec -f <profile>" node scripts/desktop-builder-native-e2e.mjs [screenshot-directory]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui } from './builder-gui.mjs';
import { connectVm } from './flutter-vm.mjs';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';

const sdk = process.env.FLUTTER_ROOT;
const runWith = process.env.VF_RUN_WITH?.split(' ').filter(Boolean);
if (process.platform !== 'darwin' || !sdk || !runWith?.length) throw new Error('This test runs on a Mac with FLUTTER_ROOT and VF_RUN_WITH set; see the top of the file.');
const flutter = path.join(sdk, 'bin', 'flutter');
const shots = process.argv[2] && path.resolve(process.argv[2]);
const q = JSON.stringify;
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-native-')));
const project = path.join(workspace, 'native_probe');
const main = path.join(project, 'lib', 'main.dart');
const homePage = path.join(project, 'lib', 'vibeforge', 'pages', 'home_page.dart');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const processes = (text) => execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((line) => line.includes(text)).map((line) => Number(line.trim().split(' ')[0]));
const until = async (check, label, timeout = 30000) => { for (const end = Date.now() + timeout; Date.now() < end; await delay(150)) { const value = await check(); if (value) return value; } throw new Error(`Timed out: ${label}`); };

// The app tells this server when its first frame is on screen.
const reports = [];
const server = http.createServer((request, response) => { reports.push(request.url); response.end('ok'); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

execFileSync(flutter, ['create', '--suppress-analytics', '--offline', '--platforms', 'macos,web', '--org', 'dev.vibeforge.e2e', '--project-name', 'native_probe', project], { stdio: 'ignore' });
await fs.rm(path.join(project, 'test'), { recursive: true });

let count = 0;
const base = createDocument('Native probe', () => `w${++count}`);
const column = base.widgets[base.pages[0].rootId].children[0];
const add = (id, widgetType, parentId, props = {}) => ({ type: 'addWidget', id, widgetType, parentId, props });
const document = applyOperations(base, [
  { type: 'addVariable', scope: 'app', variable: { name: 'taps', type: 'int', initial: 0 } },
  add('elsewhere', 'Text', column, { text: 'Outside the card' }),
  add('card', 'Container', column, { width: 240, height: 120, color: '#e8eaf6', padding: 12 }), add('stack', 'Column', 'card'),
  add('number', 'Text', 'stack', { text: '-' }), add('count', 'Button', 'stack', { label: 'Count up' }),
  { type: 'renameWidget', id: 'card', name: 'CounterCard' },
  { type: 'setBinding', id: 'number', prop: 'text', ref: { scope: 'app', name: 'taps' } },
  { type: 'setActions', id: 'count', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'taps' }, operation: 'increment' }] },
]);
await fs.mkdir(path.join(project, '.vibeforge', 'builder'), { recursive: true });
await fs.writeFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), JSON.stringify({ ...document, revision: 0 }));

const started = [];
async function body(driver, pass) {
  const { evaluate, waitFor, click, center, screenshot } = driver;
  const { tap, writeDart, select } = builderGui(driver, project, () => {});
  const heading = `document.querySelector('#flutter-surface-web h2')?.textContent`;

  await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]') || !!document.querySelector('[aria-label="Widget tree panel"]')`, 'the Builder');
  await writeDart('lib/vibeforge/pages/home_page.dart');
  await tap('header button', 'Use as app entry');
  await waitFor(`document.body.textContent.includes('lib/main.dart now starts the Builder app')`, 'app entry', 30000);
  // The developer's own start file: it reports the first frame and prints a line.
  const entry = `import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'vibeforge/app.dart';

void main() {
  runApp(const VibeForgeApp());
  if (kIsWeb) return;
  WidgetsBinding.instance.addPostFrameCallback((_) async {
    debugPrint('native probe started');
    final texts = find('Outside the card');
    final request = await HttpClient().getUrl(Uri.parse('http://127.0.0.1:${server.address().port}/?release=$kReleaseMode&shown=$texts'));
    await (await request.close()).drain<void>();
  });
}

/// How many Text widgets with this text are laid out with a size.
int find(String text) {
  var count = 0;
  void visit(Element element) {
    final widget = element.widget;
    if (widget is Text && widget.data == text && (element.renderObject! as RenderBox).size.height > 0) count++;
    element.visitChildren(visit);
  }

  WidgetsBinding.instance.rootElement!.visitChildren(visit);
  return count;
}
`;
  await fs.writeFile(main, entry);

  let release;
  if (process.env.NATIVE_ONLY !== 'debug') {
  // ---- One widget alone, in real Flutter
  if (!(await evaluate(`!!document.querySelector('[data-widget-row="card"]')`))) await click(await center('[aria-label="Widget tree panel"]'));
  await select('card');
  await click(await center('[aria-label="Preview selected widget in Flutter"]'));
  await waitFor(`${heading} === 'Widget preview: CounterCard'`, 'the web preview of the card', 30000);
  const guest = await driver.attach((target) => target.type === 'webview' && target.url.startsWith('http://127.0.0.1:'), 150000);
  await guest.send('Runtime.enable');
  await guest.waitFor(`!!document.querySelector('flt-semantics-placeholder, flutter-view')`, 'Flutter in the preview', 90000);
  await guest.waitFor(`(() => { const p = document.querySelector('flt-semantics-placeholder') ?? document.querySelector('flutter-view')?.shadowRoot?.querySelector('flt-semantics-placeholder'); p?.click(); return document.body.innerText.includes('Count up') || !!document.querySelector('flt-semantics [aria-label="Count up"], flt-semantics'); })()`, 'the accessibility tree', 60000);
  const semantics = `[...document.querySelectorAll('flt-semantics')].map((e) => (e.getAttribute('aria-label') ?? '') + ' ' + [...e.childNodes].filter((n) => n.nodeType === 3 || n.tagName === 'SPAN').map((n) => n.textContent).join('')).join('|')`;
  await guest.waitFor(`${semantics}.includes('Count up')`, 'the button');
  assert.doesNotMatch(await guest.evaluate(semantics), /Outside the card/, 'only the selected widget is shown');
  const button = await guest.evaluate(`(() => { const r = [...document.querySelectorAll('flt-semantics[role="button"]')].find((e) => /Count up/.test(e.textContent + e.getAttribute('aria-label'))).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await guest.send('Input.dispatchMouseEvent', { type, x: button.x, y: button.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  await guest.waitFor(`/(^|[| ])1([| ]|$)/.test(${semantics})`, 'the count after a tap');
  await delay(300);
  await screenshot('1-widget-preview');
  await assert.rejects(fs.stat(path.join(project, 'lib', 'preview')));
  pass(`Preview in Flutter runs only CounterCard in real Flutter (button ${Math.round(button.width)} x ${Math.round(button.height)}), its tap counts to 1, and the app's lib/ is untouched`);
  guest.close();

  await tap('#flutter-surface-web button', 'Run the whole app');
  await waitFor(`${heading} === 'Flutter Web preview' && [...document.querySelectorAll('#flutter-surface-web p')].some((p) => p.textContent.includes('Starting'))`, 'the whole app starting', 20000);
  await delay(1500);
  await tap('#flutter-surface-web button', 'Stop preview');
  await waitFor(`[...document.querySelectorAll('#flutter-surface-web p')].some((p) => p.textContent === 'Flutter preview stopped.')`, 'the start cancelled', 15000);
  await until(() => !processes(`${project}`).some((pid) => pid !== process.pid && alive(pid)) || !processes('web-server').length, 'the preview process gone', 10000);
  pass('A preview can be cancelled while it starts; its process ends');

  // ---- Release builds
  await tap('[role="tab"]', 'Build');
  await click(await center('[aria-label="Project settings panel"], [aria-label="Settings panel"]'));
  await tap('button', 'Build release…');
  const dialog = '[role="dialog"]';
  const artifactText = `document.querySelector('[data-build-artifact]')?.innerText ?? ''`;
  const buildTarget = async (label) => {
    await waitFor(`[...document.querySelectorAll('${dialog} [role="radio"]')].some((r) => r.textContent === ${q(label)} && !r.disabled)`, `${label} offered`);
    await tap(`${dialog} [role="radio"]`, label);
    await tap(`${dialog} button`, `Build ${label}`);
    await waitFor(`document.querySelector('[data-build-state]')?.dataset.buildState === 'building'`, 'building', 15000);
    await waitFor(`['done', 'failed'].includes(document.querySelector('[data-build-state]')?.dataset.buildState)`, `${label} built`, 400000);
    return evaluate(`document.querySelector('[data-build-state]').dataset.buildState`);
  };
  assert.equal(await buildTarget('macOS app'), 'done', await evaluate(`document.querySelector('[aria-label="Build output"]')?.textContent.slice(-2000)`));
  await waitFor(`!!document.querySelector('[data-build-artifact="macos"]')`, 'the artifact');
  const text = await evaluate(artifactText);
  const bundle = path.join(project, 'build', 'vibeforge', 'macos', 'native_probe.app');
  const program = path.join(bundle, 'Contents', 'MacOS', 'native_probe');
  assert.match(text, /build\/vibeforge\/macos\/native_probe\.app/);
  assert.match(text, /not signed/);
  const archs = execFileSync('/usr/bin/lipo', ['-archs', program], { encoding: 'utf8' }).trim().split(/\s+/).map((name) => (name === 'x86_64' ? 'x64' : name));
  for (const arch of archs) assert.ok(text.includes(arch), `${arch} in ${text}`);
  await screenshot('2-release-build');
  const hash = async () => createHash('sha256').update(await fs.readFile(program)).digest('hex');
  const good = await hash();
  reports.length = 0;
  release = spawn(runWith[0], [...runWith.slice(1), program], { stdio: 'ignore' });
  started.push(release);
  await until(() => reports.find((url) => url.includes('release=true')), 'the release app reports its first frame', 30000);
  assert.ok(reports.includes('/?release=true&shown=1'), reports.join(' '));
  assert.equal(release.exitCode, null);
  pass(`Build release makes an unsigned macOS app and shows its path and architecture (${archs.join(', ')}, the same as lipo); the app runs and lays out its page`);

  await fs.writeFile(main, `${entry}\nint broken() => notDefined;\n`);
  assert.equal(await buildTarget('macOS app'), 'failed');
  assert.match(await evaluate(`document.querySelector('[aria-label="Build output"]').textContent`), /notDefined/);
  assert.match(await evaluate(`document.querySelector('[data-build-state]').textContent`), /previous build is unchanged/);
  assert.equal(await hash(), good);
  assert.ok(await evaluate(`!!document.querySelector('[data-build-artifact="macos"]')`), 'the previous build is still offered');
  await screenshot('3-release-build-failed');
  await fs.writeFile(main, entry);
  pass('A build with a compile error fails with Flutter\'s message and leaves the previous app as it was');
  assert.equal(await buildTarget('Web app'), 'done', await evaluate(`document.querySelector('[aria-label="Build output"]')?.textContent.slice(-2000)`));
  await waitFor(`!!document.querySelector('[data-build-artifact="web"]')`, 'the web artifact');
  const web = path.join(project, 'build', 'vibeforge', 'web', 'web');
  assert.match(await evaluate(`document.querySelector('[data-build-artifact="web"]').innerText`), /build\/vibeforge\/web\/web/);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
  const site = http.createServer(async (request, response) => {
    const file = path.join(web, request.url === '/' ? 'index.html' : decodeURIComponent(new URL(request.url, 'http://x').pathname));
    try { const data = await fs.readFile(file); response.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' }); response.end(data); } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  try {
    const address = `http://127.0.0.1:${site.address().port}/`;
    await driver.main(`(async () => { const { BrowserWindow } = require('electron'); globalThis.__vfSite = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { offscreen: true } }); globalThis.__vfFetched = []; globalThis.__vfSite.webContents.session.webRequest.onBeforeRequest((details, done) => { globalThis.__vfFetched.push(details.url); done({}); }); await globalThis.__vfSite.loadURL(${q('ADDRESS')}); return true; })()`.replace('ADDRESS', address));
    const built = await driver.attach((target) => target.url.startsWith(address), 30000);
    await built.send('Runtime.enable');
    await built.waitFor(`(() => { document.querySelector('flt-semantics-placeholder')?.click(); return ${semantics}.includes('Outside the card') && ${semantics}.includes('Count up'); })()`, 'the built web app', 60000);
    built.close();
    assert.deepEqual((await driver.main('globalThis.__vfFetched')).filter((url) => /canvaskit/.test(url) && !url.startsWith(address)), [], 'the drawing engine comes from the build itself');
  } finally {
    await driver.main('globalThis.__vfSite?.webContents.session.webRequest.onBeforeRequest(null), globalThis.__vfSite?.destroy(), true');
    site.close();
  }
  pass('Build release makes the web app; served from a plain file server it shows the page');
  await tap(`${dialog} button`, 'Close');
  }

  // ---- Run and Debug on this Mac. The debugger takes its SDK from the project.
  await fs.mkdir(path.join(project, '.fvm'));
  await fs.symlink(sdk, path.join(project, '.fvm', 'flutter_sdk'));
  await driver.open('/workspace', `!!document.querySelector('[aria-label="Run and Debug"],[title="Run and Debug"]')`, 'the Code Workspace');
  const status = `document.querySelector('[data-debug-status]')?.dataset.debugStatus`;
  const lines = `[...document.querySelectorAll('[data-debug-line]')].map((l) => l.innerText).join('\\n')`;
  const act = async (name) => { await waitFor(`!!document.querySelector('[data-debug-action="${name}"]:not([disabled])')`, name, 20000); await click(await center(`[data-debug-action="${name}"]`)); };
  const setValue = (css, value) => evaluate(`(() => { const e = document.querySelector(${q(css)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${q(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  await click(await center('[aria-label="Run and Debug"],[title="Run and Debug"]'));
  await waitFor(`!!document.querySelector('[data-debug-sidebar]')`, 'Run and Debug');
  await click(await center('[data-debug-kind="flutter"]'));
  await waitFor(`[...(document.querySelector('select[aria-label="Device"]')?.options ?? [])].some((o) => o.value === 'macos')`, 'the Mac as a device', 60000);
  await setValue('select[aria-label="Device"]', 'macos');
  await setValue('input[aria-label="Program"]', 'lib/main.dart');

  // A project without the platform says what is missing.
  await fs.rename(path.join(project, 'macos'), path.join(workspace, 'macos'));
  await act('start');
  await waitFor(`${status} === 'ended'`, 'the refused start', 120000);
  const consoleTab = `[...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('Debug Console') && (() => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })())`;
  const showConsole = async () => {
    if (!(await evaluate(`!!${consoleTab}`))) await click(await center('button[title="Terminal"]'));
    await waitFor(`!!${consoleTab}`, 'the bottom panel');
    await evaluate(`${consoleTab}.click()`);
    await waitFor(`!!document.querySelector('[data-debug-console]')?.getClientRects().length`, 'Debug Console');
  };
  await showConsole();
  await waitFor(`/macos|desktop/i.test(${lines}) && /No .*project|not (?:configured|supported)|create/i.test(${lines})`, 'why it cannot run', 10000).catch(async (error) => { throw new Error(`${error.message}: ${await evaluate(lines)}`); });
  await fs.rename(path.join(workspace, 'macos'), path.join(project, 'macos'));
  pass(`Starting a project without the macOS platform ends with Flutter's reason: ${(await evaluate(lines)).split('\n').find((line) => /No .*project|not (?:configured|supported)/i.test(line))}`);

  const debugProgram = path.join(project, 'build', 'macos', 'Build', 'Products', 'Debug', 'native_probe.app', 'Contents', 'MacOS', 'native_probe');
  await act('start');
  await waitFor(`${lines}.includes('The app started')`, 'the app on this Mac', 240000);
  assert.equal(await evaluate(status), 'running');
  const [pid] = await until(() => { const found = processes(debugProgram); return found.length && found; }, 'the app process');
  await act('devtools');
  await waitFor(`!!document.querySelector('[data-debug-devtools]')`, 'DevTools address', 60000);
  const devTools = (await evaluate(`document.querySelector('[data-debug-devtools]').title`));
  const address = new URL(devTools).searchParams.get('uri');
  let vm = await connectVm(address);
  assert.equal((await vm.call('getVM')).pid, pid, 'DevTools is for this app');
  assert.doesNotMatch(await evaluate(lines), /Could not read the call stack/);
  await vm.waitForText('Outside the card');
  await vm.waitForText('0');
  await vm.tap('Text("Count up"');
  await vm.waitForText('1');
  if (shots) await vm.screenshot(path.join(shots, '4-app-on-macos.png'));
  await screenshot('5-running');
  pass(`Run and Debug starts the app on this Mac (process ${pid}); a tap counts to 1; DevTools opens for that process`);

  const page = await fs.readFile(homePage, 'utf8');
  const reload = async (source, done, action = 'hotReload') => {
    await fs.writeFile(homePage, source);
    const before = await evaluate(`${lines}.split(${q(done)}).length`);
    await act(action);
    await waitFor(`${lines}.split(${q(done)}).length > ${before}`, done, 60000);
  };
  await reload(page.replace('Count up', 'Add one'), 'Hot reload finished.');
  await vm.waitForText('Add one');
  assert.ok((await vm.texts()).includes('1'), 'the count is kept');
  pass('Hot reload shows the edited label and keeps the count at 1');

  // DevTools is a tab of the workspace.
  const tools = await driver.attach((target) => target.url.startsWith(devTools.split('?')[0]), 30000);
  await tools.send('Runtime.enable');
  const toolText = `[...document.querySelectorAll('flt-semantics')].map((e) => (e.getAttribute('aria-label') ?? '') + e.innerText).join('|')`;
  await tools.waitFor(`(() => { document.querySelector('flt-semantics-placeholder')?.click(); return /Flutter native \\(debug build\\)/.test(${toolText}) && /macos/.test(${toolText}); })()`, 'DevTools connected to the app', 60000).catch(async (error) => { throw new Error(`${error.message}: ${await tools.evaluate(toolText)}`); });
  await screenshot('5b-devtools', tools);
  tools.close();
  await evaluate(`[...document.querySelectorAll('button, [role="tab"], div')].filter((e) => e.innerText?.trim() === 'Browser' && e.querySelector('button')).at(-1).querySelector('button:last-child').click()`);
  await waitFor(`!document.querySelector('webview[src*="devtools"]')`, 'the DevTools tab closed', 10000);
  await delay(1500);
  assert.ok(alive(pid));
  assert.equal(await evaluate(status), 'running');
  await vm.tap('Text("Add one"');
  await vm.waitForText('2');
  pass('DevTools loads, connects to the running app, and closing it leaves the app running and working');

  // ---- An edit that does not compile, and an error while the app runs: both lead to their line.
  const openError = async (file, line, label) => {
    const css = `[data-debug-location][title=${q(`Open ${path.basename(file)} at line ${line}`)}]`;
    await waitFor(`!!document.querySelector(${q(css)})`, `${label} link`, 15000).catch(async (error) => { throw new Error(`${error.message}: ${await evaluate(lines)}`); });
    // From the keyboard: the link takes the focus and Enter opens it.
    await evaluate(`(() => { const all = document.querySelectorAll(${q(css)}); all[all.length - 1].focus(); return true; })()`);
    await driver.press('Enter');
    await driver.page.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
    await waitFor(`(() => { const e = window.monaco?.editor.getEditors().find((x) => x.getModel()?.uri.path.endsWith(${q(`/${path.basename(file)}`)})); return e?.getPosition()?.lineNumber === ${line} && e.getModel().getLineContent(${line}) === ${q((await fs.readFile(file, 'utf8')).split('\n')[line - 1])}; })()`, `${label} opened at line ${line}`, 20000);
  };
  const wrong = page.replace('Count up', 'Add one').replace('  @override\n  Widget build', '  final int wrong = notDefined;\n\n  @override\n  Widget build');
  assert.notEqual(wrong, page.replace('Count up', 'Add one'));
  await reload(wrong, 'Hot reload did not change the app');
  assert.ok((await vm.texts()).includes('Add one'), 'the app still runs the previous code');
  await openError(homePage, wrong.split('\n').findIndex((text) => text.includes('notDefined')) + 1, 'the compile error');
  await screenshot('6-compile-error');
  pass('An edit that does not compile is reported as not applied; the app keeps running and the error opens its line');

  // In a file that is not open yet: the workspace does not refresh an open file that another program changed.
  await fs.writeFile(homePage, page);
  const appFile = path.join(project, 'lib', 'vibeforge', 'app.dart');
  const app = await fs.readFile(appFile, 'utf8');
  const throwing = app.replace(/(Widget build\(BuildContext context\) \{\n)/, "$1    if (DateTime.now().year > 2000) throw StateError('fixture failure');\n");
  assert.notEqual(throwing, app);
  await fs.writeFile(appFile, throwing);
  await act('hotReload');
  await waitFor(`${lines}.includes('Bad state: fixture failure')`, 'the runtime error', 60000);
  const thrownAt = throwing.split('\n').findIndex((text) => text.includes('fixture failure')) + 1;
  await openError(appFile, thrownAt, 'the runtime error');
  await fs.writeFile(appFile, app);
  await screenshot('7-runtime-error');
  // Closing the panel only hides it.
  const closePanel = `document.querySelector('button[title="Close panel"]')`;
  await evaluate(`${closePanel}.click()`);
  await waitFor(`!document.querySelector('[data-debug-console]')?.getClientRects().length`, 'panel closed');
  await delay(800);
  assert.ok(alive(pid));
  assert.equal(await evaluate(status), 'running');
  await showConsole();
  assert.match(await evaluate(lines), /fixture failure/);
  pass(`An error while the app runs shows Flutter's message and opens app.dart at line ${thrownAt}; closing the panel leaves the app running`);

  const printed = await evaluate(`${lines}.split('native probe started').length`);
  await reload(page, 'Hot restart finished.', 'hotRestart');
  await vm.waitForText('0');
  await vm.waitForText('Count up');
  await waitFor(`${lines}.split('native probe started').length > ${printed}`, 'output after the restart', 15000);
  assert.ok(alive(pid), 'the same process');
  pass('Hot restart runs the saved code from the start: the count is 0 again, and output of the same process still arrives');
  vm.close();

  await act('stop');
  await until(() => !alive(pid), 'the app stopped', 15000);
  if (release) assert.ok(release.exitCode === null && alive(release.pid), 'another app of the same project is not touched');
  // Stop waits for Flutter to finish its own last lines, so the quiet period starts when the session shows it has ended.
  await waitFor(`document.querySelector('[data-debug-status]')?.dataset.debugStatus === 'ended'`, 'the session to end', 20000);
  const ended = await evaluate(lines);
  await delay(1500);
  assert.equal(await evaluate(lines), ended, 'no more output');
  pass(`Stop ends the app VibeForge started${release ? '; the release app started elsewhere keeps running' : ''}`);

  // ---- Attach to an app VibeForge did not start
  const outside = spawn(flutter, ['--suppress-analytics', 'run', '--machine', '--no-pub', '-d', 'macos'], { cwd: project, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
  started.push(outside);
  let output = '';
  outside.stdout.on('data', (chunk) => { output += chunk; });
  await until(() => output.includes('"app.started"'), 'the app started from a terminal', 240000);
  const own = /"wsUri":"([^"]+)"/.exec(output)[1];
  const token = new URL(own).pathname.split('/')[1];
  const [outsidePid] = processes(debugProgram);
  const attach = async (value) => { await click(await center('input[aria-label="VM service address"]')); await driver.replaceFocused(value); await act('attach'); };
  await attach('http://example.com:5000/token=/');
  await waitFor(`document.querySelector('[data-debug-sidebar] [role="alert"]')?.textContent.includes('on this computer')`, 'another computer refused');
  const startsBefore = await evaluate(`${lines}.split('The app started').length`);
  await attach(own);
  await waitFor(`${status} === 'running' && document.querySelector('[data-debug-action="stop"]')?.getAttribute('aria-label') === 'Detach'`, 'attached', 90000);
  await waitFor(`document.querySelector('input[aria-label="VM service address"]')?.value !== ${q(own)}`, 'the address cleared');
  // Flutter compares edits with the code it read while attaching.
  await waitFor(`${lines}.split('The app started').length > ${startsBefore}`, 'attached to the code', 60000);
  vm = await connectVm(own);
  await reload(page.replace('Count up', 'Attached'), 'Hot reload finished.');
  await vm.waitForText('Attached');
  const kept = await evaluate(`JSON.stringify([document.documentElement.outerHTML.includes(${q(token)}), ...[localStorage, sessionStorage].map((s) => JSON.stringify(s).includes(${q(token)}))])`);
  assert.equal(kept, '[false,false,false]', 'the access token is neither shown nor stored');
  assert.ok(!(await evaluate(`!!document.querySelector('[data-debug-action="restart"]')`)), 'an attached app cannot be started again');
  await screenshot('8-attached');
  await act('stop');
  await waitFor(`${lines}.includes('Detached. The app was not stopped.')`, 'detached', 20000);
  await delay(3000);
  assert.ok(alive(outsidePid) && outside.exitCode === null, 'the app and its terminal still run');
  await vm.tap('Text("Attached"');
  await vm.waitForText('1');
  vm.close();
  pass('Attach takes the address of an app started elsewhere, reloads it and hides its access token; Detach leaves the app running and working');
}

const stopStarted = async () => {
  for (const child of started) { try { if (child.spawnargs.includes('--machine')) process.kill(-child.pid, 'SIGTERM'); else child.kill(); } catch { /* gone */ } }
  await delay(2500);
  for (const pid of processes(`${project}/build/`)) { try { process.kill(pid); } catch { /* gone */ } }
  server.close();
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
};
await journeys('Builder native', launchWorkspace({ project, shots, mainProcess: true }), body, stopStarted);
