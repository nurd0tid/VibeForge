// End-to-end check of the application shell against a real Electron window.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-shell-e2e.mjs [screenshot-directory]
// Covers the grouped navigation, the window frame staying put when content tries to scroll it,
// and Flutter Builder as the single Flutter destination (launcher, Web preview and Devices & SDK surfaces,
// redirects from the former /flutter and /flutter-preview routes). Needs a Flutter SDK for the preview journey.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-shell-e2e-'));
const project = path.join(workspace, 'shell_app');
const flutterCommand = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const create = spawnSync(flutterCommand, ['create', '--suppress-analytics', '--platforms', 'web', '--project-name', 'shell_app', project], {
  encoding: 'utf8', shell: process.platform === 'win32' && /\.bat$/i.test(flutterCommand),
});
if (create.status !== 0) throw new Error(`flutter create failed\n${create.stderr}`);

const expectedNavigation = [
  ['Work', ['Dashboard', 'Projects', 'Tasks', 'Planner', 'Schedule', 'Workspace']],
  ['Design & Build', ['Design Studio', 'Flutter Builder']],
  ['Developer Tools', ['API Workbench']],
  ['Infrastructure', ['Docker', 'Database', 'VPS']],
  ['AI', ['Agents', 'Providers']],
  ['Library', ['Logs', 'Docs']],
  ['System', ['Setup', 'Settings']],
];
// The frame: title bar at the top, status bar flush with the bottom, nothing scrolled.
const frame = `(() => {
  const main = document.querySelector('main').getBoundingClientRect();
  const shell = document.querySelector('[data-app-shell]');
  return { top: Math.round(main.top), bottom: Math.round(main.bottom), shellTop: Math.round(shell.getBoundingClientRect().top),
    scrolled: [document.documentElement.scrollTop, document.body.scrollTop, ...[...document.querySelectorAll('[data-app-shell]')].map((el) => el.scrollTop)].some(Boolean) };
})()`;
const storage = (folder, recent) => `(() => {
  const state = JSON.stringify({ state: { openedFolder: ${JSON.stringify(folder)}, recentFolders: ${JSON.stringify(recent)} }, version: 0 });
  sessionStorage.setItem('vibeforge-ui-storage', state); localStorage.setItem('vibeforge-ui-storage', state); return true;
})()`;
const tab = (label) => `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim() === ${JSON.stringify(label)}`;
const clickTab = (label) => `([...document.querySelectorAll('[role="tab"]')].find((el) => el.textContent.trim() === ${JSON.stringify(label)}).click(), true)`;
const clickButton = (text) => `([...document.querySelectorAll('button')].find((el) => el.textContent.trim().includes(${JSON.stringify(text)})).click(), true)`;
const visible = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && !!el.offsetParent; })()`;

await journeys('Shell', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, open, screenshot } = driver;
  const folder = { path: project, name: 'shell_app' };

  await open('/dashboard', `!!document.querySelector('aside nav a[href="/dashboard"]')`, 'dashboard');
  const navigation = await evaluate(`(() => [...document.querySelectorAll('aside nav > div')].map((group) => [group.querySelector('p')?.textContent.trim(), [...group.querySelectorAll('a')].map((a) => a.textContent.trim())]))()`);
  assert.deepEqual(navigation, expectedNavigation);
  assert.equal(await evaluate(`!!document.querySelector('aside a[href="/flutter"], aside a[href="/flutter-preview"]')`), false);
  // The macOS title-bar spacer mounts after hydration.
  await waitFor(`!/Mac/.test(navigator.platform) || document.querySelector('main').getBoundingClientRect().top >= 44`, 'title bar');
  const home = await evaluate(frame);
  assert.equal(home.scrolled, false);
  pass('the sidebar groups Work, Design & Build, Developer Tools, Infrastructure, AI, Library and System, without separate Flutter Devices or Web Preview entries');

  // Content that reaches past its scroll panel and is then brought into view or focused must not move the frame.
  await open('/flutter-builder', `!!document.querySelector('[role="tablist"][aria-label="Flutter Builder surfaces"]')`, 'builder');
  // With a project open the Builder is immersive: the status bar gives its row to the editor, so compare against its own frame.
  await delay(300);
  const builder = await evaluate(frame);
  assert.deepEqual({ top: builder.top, shellTop: builder.shellTop, scrolled: builder.scrolled }, { top: home.top, shellTop: 0, scrolled: false });
  await evaluate(`(() => {
    const host = document.querySelector('main').firstElementChild;
    const probe = Object.assign(document.createElement('input'), { id: 'shell-probe' });
    probe.style.cssText = 'position:absolute;top:2400px;left:20px';
    host.append(probe);
    const stray = Object.assign(document.createElement('button'), { id: 'shell-stray', textContent: 'stray' });
    stray.style.cssText = 'position:absolute;top:3000px';
    document.querySelector('[data-app-shell]').append(stray);
    probe.focus(); probe.scrollIntoView(); stray.focus(); stray.scrollIntoView({ block: 'end' });
    return true;
  })()`);
  const forced = await evaluate(frame);
  assert.deepEqual({ top: forced.top, bottom: forced.bottom, shellTop: forced.shellTop, scrolled: forced.scrolled }, { top: builder.top, bottom: builder.bottom, shellTop: 0, scrolled: false });
  await evaluate(`document.getElementById('shell-probe')?.remove(); document.getElementById('shell-stray')?.remove(); true`);
  pass('focusing and scrolling to content far below the window keeps the title bar, main area and status bar in place');

  await evaluate(storage(null, [folder]));
  await open('/flutter-builder', `!!document.querySelector('[aria-label="Project name"]')`, 'launcher');
  assert.ok(await evaluate(tab('Build')));
  assert.ok(await evaluate(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Open Flutter project'))`));
  assert.ok(await evaluate(`[...document.querySelectorAll('[aria-label="Recent projects"] button')].some((b) => b.title === ${JSON.stringify(project)})`));
  await screenshot('flutter-launcher');
  await evaluate(clickButton('Set up Flutter SDK and devices'));
  await waitFor(tab('Devices & SDK'), 'devices surface');
  await waitFor(`location.search === '?surface=devices'`, 'devices deep link');
  await waitFor(`/Flutter \\d+\\.\\d+/.test(document.getElementById('flutter-surface-devices')?.textContent ?? '')`, 'detected SDK version', 60000);
  pass('with no project, Flutter Builder shows Create, Open, Recent and SDK setup; setup opens Devices & SDK, which detects the installed SDK');

  await open('/flutter', `location.pathname === '/flutter-builder' && ${tab('Devices & SDK')}`, '/flutter redirect');
  await open('/flutter-preview', `location.pathname === '/flutter-builder' && ${tab('Web preview')}`, '/flutter-preview redirect');
  pass('the former /flutter and /flutter-preview links open the Devices & SDK and Web preview surfaces of Flutter Builder');

  await open('/flutter-builder', `!!document.querySelector('[aria-label="Recent projects"]')`, 'launcher again');
  await evaluate(`([...document.querySelectorAll('[aria-label="Recent projects"] button')].find((b) => b.title === ${JSON.stringify(project)}).click(), true)`);
  await waitFor(`!!document.querySelector('[aria-label="App name"]')`, 'project builder', 30000);
  await evaluate(clickTab('Web preview'));
  await waitFor(visible('#flutter-surface-web button'), 'web surface');
  await evaluate(clickButton('Run web preview'));
  await waitFor(`!!document.querySelector('#flutter-surface-web webview')?.getAttribute('src') || !!document.querySelector('#flutter-surface-web [role="alert"]')`, 'running preview or preview error', 240000);
  const previewFailure = await evaluate(`(() => {
    const panel = document.querySelector('#flutter-surface-web');
    const webview = panel?.querySelector('webview')?.getAttribute('src');
    const alert = panel?.querySelector('[role="alert"]')?.textContent?.trim();
    const status = panel?.querySelector('[role="status"]')?.textContent?.trim();
    return webview ? null : { alert, status };
  })()`);
  if (previewFailure) {
    await evaluate(clickButton('Output')).catch(() => {});
    const logs = await evaluate(`document.querySelector('#flutter-surface-web pre')?.textContent ?? ''`).catch(() => '');
    throw new Error(`Flutter Web preview failed: ${JSON.stringify({ ...previewFailure, logs })}`);
  }
  const source = await evaluate(`document.querySelector('#flutter-surface-web webview').getAttribute('src')`);
  const running = await evaluate(frame);
  assert.deepEqual({ top: running.top, bottom: running.bottom, scrolled: running.scrolled }, { top: home.top, bottom: builder.bottom, scrolled: false });
  await screenshot('flutter-web-surface');
  await evaluate(clickTab('Build'));
  await waitFor(visible('[aria-label="App name"]'), 'build surface');
  await evaluate(`document.querySelector('[aria-label="App name"]').focus(), true`);
  await evaluate(clickTab('Web preview'));
  await waitFor(`document.querySelector('#flutter-surface-web webview')?.getAttribute('src') === ${JSON.stringify(source)}`, 'same preview');
  await evaluate(clickButton('Stop preview'));
  await waitFor(`!document.querySelector('#flutter-surface-web webview') && [...document.querySelectorAll('#flutter-surface-web button')].some((b) => b.textContent.includes('Run web preview'))`, 'stopped', 30000);
  pass('a recent project opens in Build; its real Flutter Web preview runs in the Web preview surface, keeps running across surface switches without moving the frame, and stops');

  await driver.press('p', PRIMARY | SHIFT);
  await waitFor(`[...document.querySelectorAll('[cmdk-item], [role="option"]')].some((el) => el.textContent.includes('Flutter Builder: Devices & SDK'))`, 'palette command');
  await evaluate(`([...document.querySelectorAll('[cmdk-item], [role="option"]')].find((el) => el.textContent.includes('Flutter Builder: Devices & SDK')).click(), true)`);
  await waitFor(tab('Devices & SDK'), 'palette switched surface');
  pass('the command palette opens Flutter Builder surfaces directly');
}, () => fs.rm(workspace, { recursive: true, force: true }));
