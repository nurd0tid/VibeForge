// XWB-0010: core local work keeps working with the network blocked and no account.
// Electron's sessions get a proxy that points at a closed port (only loopback bypasses it), and every non-local
// request is recorded and stopped (cancelled in the window, refused by the closed proxy in an embedded preview). Proxy variables for child processes point
// at the same closed port. Then: local projects, Design Studio, Flutter Builder, Code Workspace, local storage and
// docs are used; anything that needs the network must show a clear offline or not-configured state, not a broken page.
// A Flutter project is also worked on: a file edited in the Code Workspace, a design drawn, a Builder page edited, all read
// back after a reload, and its Dart generated and analyzed with the installed SDK.
// Limit: the isolated local server (port 3456) is started by the E2E harness, so its own outbound calls are not blocked.
// With VF_PACKAGED_APP=<VibeForge.app> the built app runs instead, with a throwaway profile; the server it starts inherits
// the closed proxy, which is then proven with a connection test.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { spawnSync } from 'node:child_process';
import { builderGui } from './builder-gui.mjs';
import { isolateThisProcess } from './credential-guard.mjs';
import { journeys, launchWorkspace, PRIMARY } from './electron-cdp.mjs';

const closed = 'http://127.0.0.1:9';
for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) process.env[name] = closed;
process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1,localhost,::1';
process.env.NODE_USE_ENV_PROXY = '1';
const toolPath = process.env.PATH; // The isolation below drops folders with credential helpers, where Flutter may be too.
process.on('exit', isolateThisProcess());
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-offline-'));
await fs.writeFile(path.join(project, 'README.md'), '# Offline fixture\n\nLocal notes.\n');
const flutterCommand = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutterCommand) ? { shell: true } : {};
const flutter = (args, cwd) => {
  const result = spawnSync(flutterCommand, ['--suppress-analytics', ...args], { cwd, encoding: 'utf8', env: { ...process.env, PATH: toolPath }, ...flutterOptions });
  if (result.status !== 0) throw new Error(`flutter ${args[0]} failed\n${`${result.stdout}\n${result.stderr}`.slice(-4000)}`);
  return result.stdout;
};
flutter(['create', '--offline', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--project-name', 'offline_app', project], project);
await fs.writeFile(path.join(project, 'README.md'), '# Offline fixture\n\nLocal notes.\n');
const packagedApp = process.env.VF_PACKAGED_APP && path.resolve(process.env.VF_PACKAGED_APP);
const profile = packagedApp ? await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-offline-profile-')) : undefined;

const block = `(async () => {
  const { session } = require('electron');
  const local = /^(?:https?|wss?):\\/\\/(?:127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?\\//i;
  globalThis.__vfOffline = [];
  // A cancelled request reports no failure to the page, unlike a real outage, so previews are only recorded here and
  // fail at the closed proxy (a single proxy rule has no direct fallback).
  const apply = async (target, cancel) => {
    await target.setProxy({ proxyRules: '${closed}', proxyBypassRules: '127.0.0.1;localhost;[::1]' });
    target.webRequest.onBeforeRequest((details, callback) => {
      const external = /^(?:https?|wss?|ftp):/i.test(details.url) && !local.test(details.url);
      if (external) globalThis.__vfOffline.push(details.url.replace(/\\?.*$/, ''));
      callback({ cancel: external && cancel });
    });
  };
  await apply(session.defaultSession, true);
  for (const partition of ['persist:vibeforge-preview', 'persist:vibeforge-flutter-web-preview']) await apply(session.fromPartition(partition), false);
  return true;
})()`;

await journeys('Offline (network blocked, no account)', launchWorkspace({ project, packagedApp, profile, mainProcess: true, shots: process.env.VF_SHOTS }), async (driver, pass) => {
  await driver.main(block);
  const healthy = async (route, ready, label) => {
    await driver.open(route, ready, label);
    await delay(1500);
    const broken = await driver.evaluate(`document.body.innerText.match(/Application error|Unhandled Runtime Error|This page could not be found|Internal Server Error/)?.[0] ?? ''`);
    assert.equal(broken, '', `${route} shows an error page while offline`);
  };

  await healthy('/projects', 'Boolean(document.querySelector("main"))', 'Projects');
  pass('Projects (local storage) open offline with no account');

  await healthy('/workspace', `document.body.innerText.includes('README.md')`, 'Code Workspace file tree');
  pass('Code Workspace opens the local project offline');

  await healthy('/design', 'Boolean(document.querySelector(\'[aria-label="Design canvas"]\')) || /New design|Recent|Open a design|Create/i.test(document.querySelector("main")?.innerText ?? "")', 'Design Studio');
  pass('Design Studio opens offline');

  await healthy('/flutter-builder', 'document.readyState === "complete" && Boolean(document.querySelector("main"))', 'Flutter Builder');
  pass('Flutter Builder opens offline');

  await healthy('/tasks', 'Boolean(document.querySelector("main"))', 'Tasks');
  await healthy('/docs', 'Boolean(document.querySelector("main")) && document.body.innerText.length > 200', 'Docs');
  pass('Tasks (local storage) and the bundled docs open offline');

  // Real work, read back after a reload. Nothing here signs in anywhere.
  const editor = `monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.endsWith('pubspec.yaml') && e.getDomNode()?.getClientRects().length)`;
  const openPubspec = async () => {
    await healthy('/workspace', `document.body.innerText.includes('README.md')`, 'Code Workspace');
    await driver.click(await driver.evaluate(`(() => { const el = [...document.querySelectorAll('[data-tree-path]')].find((item) => item.dataset.treePath.endsWith('pubspec.yaml')); if (!el) throw new Error('pubspec.yaml is not present in the file tree'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
    await driver.waitFor(`!!(${editor})`, 'pubspec.yaml in the editor', 60000);
  };
  await openPubspec();
  await driver.evaluate(`(() => { const e = ${editor}; e.setPosition(e.getModel().getPositionAt(1e6)); e.focus(); return true; })()`);
  const pubspec = path.join(project, 'pubspec.yaml');
  const notes = `${await fs.readFile(pubspec, 'utf8')}# Written offline.`;
  await driver.type('# Written offline.');
  await driver.press('s', PRIMARY);
  for (let wait = 0; wait < 60 && (await fs.readFile(pubspec, 'utf8')).trimEnd() !== notes; wait++) await delay(200);
  await openPubspec();
  assert.equal((await driver.evaluate(`(${editor}).getModel().getValue()`)).trimEnd(), notes);
  pass('a file edited and saved offline reads back after a reload');

  const designName = `[aria-label="New design name"]`;
  await healthy('/design', `!!document.querySelector('${designName}')`, 'Design Studio');
  await driver.click(await driver.center(designName));
  await driver.type('Offline poster');
  await driver.click(await driver.center('button[aria-label="Create design"]'));
  const canvas = 'canvas[aria-label="Design canvas"]';
  await driver.waitFor(`!!document.querySelector('${canvas}')`, 'the design canvas', 60000);
  const area = await driver.box(canvas);
  await driver.press('r');
  await driver.drag({ x: area.x + 150, y: area.y + 150 }, { x: area.x + 260, y: area.y + 230 });
  await driver.waitFor(`document.querySelectorAll('[data-layer-id]').length === 1 && document.querySelector('[aria-live="polite"]')?.textContent === 'Saved'`, 'a drawn, saved layer', 20000);
  const opened = `!!document.querySelector('${canvas}') && document.querySelectorAll('[data-layer-id]').length === 1`;
  await healthy('/design', `(${opened}) || [...document.querySelectorAll('main button')].some((b) => b.textContent.includes('Offline poster'))`, 'the saved design');
  if (!(await driver.evaluate(opened))) await driver.click(await driver.centerOfText('main button', 'Offline poster'));
  await driver.waitFor(opened, 'the layer after a reload', 30000);
  pass('a design drawn offline opens again with its layer after a reload');

  let app;
  const gui = builderGui(driver, project, (next) => { app = next; });
  await gui.createApp('Offline app');
  const label = await gui.add(Object.keys(app.widgets).find((id) => app.widgets[id].type === 'Column'), 'text', 'Text', 'Text');
  await gui.fill('Text', 'Made offline', (next) => next.widgets[label].props.text === 'Made offline');
  await healthy('/flutter-builder', `!!document.querySelector('[data-widget-row="${label}"]')`, 'the saved page');
  await gui.writeDart('lib/vibeforge/pages/home_page.dart');
  assert.match(await fs.readFile(path.join(project, 'lib/vibeforge/pages/home_page.dart'), 'utf8'), /Made offline/);
  await fs.writeFile(path.join(project, 'lib/main.dart'), "import 'package:flutter/material.dart';\n\nimport 'vibeforge/app.dart';\n\nvoid main() => runApp(const VibeForgeApp());\n");
  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  assert.match(flutter(['analyze', '--no-pub'], project), /No issues found/);
  pass('a Builder page edited offline opens again after a reload; its Dart is generated and analyzes clean with the installed SDK');

  // A model service that cannot be reached answers with an error, and the project is still there to work on.
  const address = packagedApp ? 'http://example.com/v1' : `${closed}/v1`;
  const service = await driver.evaluate(`fetch('/api/providers/test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: JSON.stringify({ type: 'openai-compatible', baseUrl: ${JSON.stringify(address)}, apiKeyMode: 'none' }) }).then(async (r) => ({ status: r.status, body: await r.text() }))`);
  assert.ok(service.status >= 500 && JSON.parse(service.body).success === false, `an unreachable service is reported: ${JSON.stringify(service).slice(0, 300)}`);
  await openPubspec();
  pass(`an unreachable model service is reported (${service.status}) and the project still opens`);

  // Network features: an embedded page of an external site cannot load, and the app says so instead of hanging.
  await driver.evaluate(`(sessionStorage.setItem('vibeforge.open-browser', JSON.stringify({ url: 'https://example.com/', confirmed: true })), true)`);
  await healthy('/workspace', `Boolean(document.querySelector('webview'))`, 'Workspace browser with an external page');
  // Scoped to the browser pane: the workspace page can show other alerts.
  const alert = `(document.querySelector('webview')?.parentElement.querySelector('[role="alert"]')?.innerText ?? '')`;
  await driver.evaluate(`(() => { globalThis.__vfEvents = []; const view = document.querySelector('webview'); for (const type of ['did-start-navigation', 'did-fail-load', 'did-finish-load', 'dom-ready']) view.addEventListener(type, (event) => globalThis.__vfEvents.push([type, event.errorCode, event.isMainFrame, event.url ?? event.validatedURL])); return true; })()`);
  await driver.waitFor(`/example\\.com/.test(${alert}) && /keep working/.test(${alert})`, 'the offline explanation', 30000).catch(async (error) => {
    throw new Error(`${error.message}; pane: ${await driver.evaluate(`document.querySelector('webview')?.parentElement.innerText`)}; alerts: ${await driver.evaluate(`JSON.stringify([...document.querySelectorAll('[role="alert"]')].map((el) => el.innerText))`)}; events: ${await driver.evaluate('JSON.stringify(globalThis.__vfEvents)')}`);
  });
  // Retrying while still offline explains it again; a local page in the same browser then opens.
  const requests = () => driver.main(`globalThis.__vfOffline.filter((url) => url.startsWith('https://example.com')).length`);
  const before = await requests();
  await driver.click(await driver.centerOfText('[role="alert"] button', 'Try again'));
  for (let wait = 0; wait < 50 && await requests() === before; wait++) await delay(100);
  assert.ok(await requests() > before, 'Try again requested the page again');
  await driver.waitFor(`/example\\.com/.test(${alert})`, 'the explanation after a failed retry', 30000);
  const explained = await driver.evaluate(alert);
  await driver.screenshot('offline-browser');
  const web = http.createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<h1>vf-local-page</h1>'); });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const port = web.address().port;
  try {
    await driver.evaluate(`(sessionStorage.setItem('vibeforge.open-browser', JSON.stringify({ url: 'http://127.0.0.1:${port}/' })), true)`);
    await healthy('/workspace', `Boolean(document.querySelector('webview'))`, 'Workspace browser with a local page');
    const guest = await driver.attach((target) => target.url.startsWith(`http://127.0.0.1:${port}/`));
    await guest.waitFor(`document.body.innerText.includes('vf-local-page')`, 'the local page');
    guest.close();
    assert.equal(await driver.evaluate(alert), '', 'a working local page shows no error');
  } finally { web.closeAllConnections(); web.close(); }
  pass(`Workspace browser explains a blocked page ("${explained.split('\n')[0]}"), retries on request, and opens a local page offline`);
  const attempted = await driver.main('globalThis.__vfOffline');
  assert.ok(attempted.some((url) => url.startsWith('https://example.com')), 'the external page request was blocked');
  pass(`Network blocked: ${attempted.length} external request(s) cancelled (${[...new Set(attempted.map((url) => new URL(url).host))].join(', ') || 'none'}); local work unaffected`);
}, async () => {
  await fs.rm(project, { recursive: true, force: true });
  if (profile) await fs.rm(profile, { recursive: true, force: true });
});
