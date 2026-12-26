// Shared driver for Electron end-to-end checks through the Chrome DevTools Protocol.
// Launches the workspace with an isolated profile, then sends real mouse and keyboard input.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.resolve(import.meta.dirname, '..');
export const E2E_PORT = Number(process.env.VIBEFORGE_E2E_PORT || 3456);
if (!Number.isInteger(E2E_PORT) || E2E_PORT < 1024 || E2E_PORT > 65535) throw new Error('VIBEFORGE_E2E_PORT must be an integer between 1024 and 65535.');
export const E2E_SERVER = `http://127.0.0.1:${E2E_PORT}`;
export const mac = process.platform === 'darwin';
export const PRIMARY = mac ? 4 : 2;
export const SHIFT = 8;
export const ALT = 1;
const keyCodes = { Tab: 9, Enter: 13, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, F1: 112 };

/**
 * Tests write projects, tasks and agent runs. Refuse to drive a server that is connected to a real NocoDB base or that
 * was not started by scripts/e2e-server.mjs, so a test can never write into the owner's data by accident.
 * VIBEFORGE_E2E_ALLOW_REAL_DATA=1 is for an explicitly authorized environment only.
 */
async function refuseOwnerData() {
  if (process.env.VIBEFORGE_E2E_ALLOW_REAL_DATA === '1') return;
  let status;
  // The development server restarts itself when its configuration changes, so it may refuse a request for a moment.
  for (let attempt = 0; attempt < 10 && !status; attempt++) {
    try {
      status = await (await fetch(`${E2E_SERVER}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) })).json();
    } catch { await delay(2000); }
  }
  if (!status) {
    throw new Error(`No isolated test server at ${E2E_SERVER}. Start one with: node scripts/e2e-server.mjs`);
  }
  if (!status.isolated || status.nocodbConfigured) {
    throw new Error(`The server at ${E2E_SERVER} is not the isolated test server (it may use real NocoDB or provider data). Stop it and run: node scripts/e2e-server.mjs`);
  }
}

class Session {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    this.consoleErrors = [];
    this.eventWaiters = [];
    this.listeners = [];
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => { this.socket.onopen = resolve; this.socket.onerror = reject; });
    // Without this, a window that closes unexpectedly leaves the script waiting forever for its answer.
    this.socket.onclose = () => {
      for (const { reject } of this.pending.values()) reject(new Error('The test window closed before it answered.'));
      this.pending.clear();
    };
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        this.exceptions.push(details.exception?.description ?? details.text);
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        const text = message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ');
        // React puts the component and the differing attributes of a hydration mismatch far below its advice.
        const differences = /hydrat/i.test(text) ? text.split('\n').filter((line) => /^\s*[+-]\s|<[A-Z]\w+/.test(line) && !/^- (A |Variable|Date|External|Invalid)/.test(line)).slice(-16).join('\n') : '';
        this.consoleErrors.push(differences ? `${text.slice(0, 120)}\n${differences}` : text.slice(0, 400));
      }
      if (message.method) {
        for (const listener of this.listeners) if (listener.method === message.method) listener.handle(message.params);
        for (const waiter of this.eventWaiters.filter((entry) => entry.method === message.method)) {
          this.eventWaiters.splice(this.eventWaiters.indexOf(waiter), 1);
          waiter.resolve(message.params);
        }
      }
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message)); else waiter.resolve(message.result);
    };
  }
  send(method, params = {}) {
    if (this.socket.readyState > WebSocket.OPEN) return Promise.reject(new Error(`The test window has closed (${method}).`));
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluation failed');
    return result.result.value;
  }
  async waitFor(expression, label, timeout = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await this.evaluate(expression).catch(() => false)) return;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  /** Resolve with the parameters of the next `method` event. */
  nextEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const entry = { method, resolve: (params) => { clearTimeout(timer); resolve(params); } };
      const timer = setTimeout(() => {
        this.eventWaiters.splice(this.eventWaiters.indexOf(entry), 1);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeout);
      this.eventWaiters.push(entry);
    });
  }
  close() { this.socket.close(); }
}

/** Launch Electron for `project` and return a driver for the workspace page. */
/**
 * mainProcess: also start Electron's main process with its Node inspector and return `driver.main(expression)`,
 * which evaluates in the main process with `require` available. Tests use it to answer native pickers
 * (dialog.showOpenDialog) the way a user would, without a test hook in the app.
 */
// At most GUI_SLOTS test windows at a time across every script and agent on this machine: more Electron runs overload it
// and make steps time out. Each slot is a folder holding its owner's pid; a dead owner's slot is taken over.
// VIBEFORGE_E2E_GUI_SLOTS=1 runs one at a time (use it for timing measurements). VIBEFORGE_E2E_NO_GUI_LOCK=1 opts out
// (for example on a CI runner that has the machine to itself).
const GUI_SLOTS = Math.min(4, Math.max(1, Number(process.env.VIBEFORGE_E2E_GUI_SLOTS) || 4));
const guiSlot = (index) => path.join(os.tmpdir(), index ? `vibeforge-gui-e2e-${index}.lock` : 'vibeforge-gui-e2e.lock');
let heldSlot = null;
let guiLockDepth = 0;
function releaseGuiLock() {
  if (guiLockDepth === 0) return;
  guiLockDepth -= 1;
  if (guiLockDepth === 0) { fsSync.rmSync(heldSlot, { recursive: true, force: true }); heldSlot = null; }
}
/** Take the slot if it is free or its owner is gone; otherwise return the owner's pid. */
async function tryGuiSlot(slot) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.mkdir(slot);
      await fs.writeFile(path.join(slot, 'pid'), String(process.pid));
      return 0;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const holder = Number(await fs.readFile(path.join(slot, 'pid'), 'utf8').catch(() => '0'));
    if (holder) { try { process.kill(holder, 0); return holder; } catch {} }
    const age = Date.now() - ((await fs.stat(slot).catch(() => null))?.mtimeMs ?? 0);
    if (!holder && age <= 10_000) return -1;
    await fs.rm(slot, { recursive: true, force: true });
  }
  return -1;
}
async function acquireGuiLock() {
  if (process.env.VIBEFORGE_E2E_NO_GUI_LOCK === '1') return () => {};
  // A script that opens a second window keeps its slot: such windows are rare and short-lived.
  if (guiLockDepth > 0) { guiLockDepth += 1; return releaseGuiLock; }
  for (let waited = 0; ; waited++) {
    const holders = [];
    for (let index = 0; index < GUI_SLOTS; index++) {
      const holder = await tryGuiSlot(guiSlot(index));
      if (holder === 0) { heldSlot = guiSlot(index); guiLockDepth = 1; return releaseGuiLock; }
      holders.push(holder);
    }
    if (waited % 60 === 0) console.log(`Waiting for a free test window; in use by pid ${holders.filter((pid) => pid > 0).join(', ') || '?'}…`);
    await delay(1000 + Math.random() * 500);
  }
}

/** Free ports from the system: a guessed one could belong to another test's window, which this test would then drive. */
async function freePorts(count) {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  })));
  const ports = servers.map((server) => server.address().port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}

export async function launchWorkspace({ project, shots, profile: keptProfile, mainProcess = false, packagedApp }) {
  // packagedApp: a built VibeForge.app run as a user would, with its own server on its own port and a throwaway profile
  // (the caller's temp folder). It never touches the dev server, so the isolation check does not apply.
  if (!packagedApp) await refuseOwnerData();
  else if (!keptProfile || ![os.tmpdir(), await fs.realpath(os.tmpdir()), '/private/tmp', '/tmp'].some((base) => keptProfile.startsWith(`${base.replace(/\/$/, '')}/`))) {
    throw new Error('A packaged app runs only with a throwaway profile under the temp folder.');
  }
  const releaseLock = await acquireGuiLock();
  let released = false;
  const release = () => { if (!released) { released = true; releaseLock(); } };
  const [debugPort, inspectPort] = await freePorts(2);
  // A caller-owned profile survives close(), so a later launch can test a restart.
  const profile = keptProfile ?? await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-e2e-profile-'));
  const electronBin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
  // A test window covered by other windows must keep animating: Chromium otherwise throttles its frames, and dialogs
  // that close after an exit animation stay mounted, which made unattended runs time out at random steps.
  const unthrottled = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
  const inspect = mainProcess ? [`--inspect=127.0.0.1:${inspectPort}`] : [];
  const executable = packagedApp && path.join(packagedApp, 'Contents', 'MacOS', path.basename(packagedApp, '.app'));
  const app = packagedApp
    ? spawn(executable, [...inspect, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, ...unthrottled], { cwd: os.tmpdir(), stdio: 'ignore' })
    : spawn(electronBin, ['.', ...inspect, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, ...unthrottled], {
      cwd: root, stdio: 'ignore', shell: process.platform === 'win32' && electronBin.endsWith('.cmd'),
    });
  // A test script that crashes must not leave its window open: kill it and release the lock when the script exits.
  const killOnExit = () => { try { app.kill(); } catch {} release(); };
  process.once('exit', killOnExit);
  // The lock is for the window, not for the script: once the window is gone, the next test may start.
  app.once('exit', release);
  app.once('error', release);
  let origin = E2E_SERVER;
  const targets = async () => (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
  let page;
  for (let attempt = 0; attempt < (packagedApp ? 240 : 120) && !page; attempt++) {
    try {
      const found = (await targets()).find((target) => target.type === 'page' && (packagedApp ? /^http:\/\/127\.0\.0\.1:\d+\//.test(target.url) : target.url.startsWith(`${E2E_SERVER}/`)));
      if (found) { origin = new URL(found.url).origin; page = new Session(found.webSocketDebuggerUrl); await page.ready; }
    } catch {}
    if (!page) await delay(500);
  }
  if (!page) { app.kill(); throw new Error('The Electron workspace window did not become available.'); }
  let mainSession;
  if (mainProcess) {
    const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json();
    mainSession = new Session(target.webSocketDebuggerUrl);
    await mainSession.ready;
    await mainSession.send('Runtime.enable');
  }
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  // Shell guard: the window, body and app shell must never scroll. A script-driven scroll of an
  // overflow-hidden shell (focus or scrollIntoView reaching past its scroll region) lifts the title bar
  // and leaves a blank band at the bottom. Each journey fails if this is reported.
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    document.addEventListener('scroll', (event) => {
      const target = event.target === document ? document.scrollingElement : event.target;
      if (!(target instanceof Element)) return;
      const shell = target === document.documentElement || target === document.body || target.hasAttribute('data-app-shell');
      if (shell && (target.scrollTop || target.scrollLeft)) console.error('[shell-scroll] ' + target.tagName + ' scrolled to ' + target.scrollLeft + ',' + target.scrollTop);
    }, true);` });
  // The first load can redirect; wait until the app origin itself has finished loading.
  await page.waitFor(`location.origin === ${JSON.stringify(origin)} && document.readyState === "complete"`, 'initial load', 60000).catch((error) => { app.kill(); throw error; });
  const state = project && JSON.stringify({ state: { openedFolder: { path: project, name: path.basename(project) }, recentFolders: [] }, version: 0 });
  // project: null starts as a new user would, with no folder chosen.
  // Retried: on a busy machine the first load can still be redirecting, when storage is briefly unavailable.
  if (project) {
    await page.waitFor(`(() => { sessionStorage.setItem('vibeforge-ui-storage', ${JSON.stringify(state)}); localStorage.setItem('vibeforge-ui-storage', ${JSON.stringify(state)}); return true; })()`, 'the project selection to be stored', 30000);
    // Zustand has already hydrated on the first page. Reload so the isolated
    // temp project is the actual runtime project, rather than only a storage
    // value that the mounted store has not observed yet.
    await page.send('Page.reload', { ignoreCache: true });
    await page.waitFor(`location.origin === ${JSON.stringify(origin)} && document.readyState === "complete"`, 'the isolated project reload', 60000);
  }
  if (shots) await fs.mkdir(shots, { recursive: true });
  // Optional screen recording (VF_RECORD=<dir>): every screencast frame is kept as a JPEG with its capture time.
  const recordDir = process.env.VF_RECORD;
  let recording;
  if (recordDir) {
    await fs.mkdir(path.join(recordDir, 'frames'), { recursive: true });
    const existing = await fs.readFile(path.join(recordDir, 'frames.json'), 'utf8').then(JSON.parse, () => []);
    recording = { frames: existing, writes: [] };
    page.listeners.push({ method: 'Page.screencastFrame', handle: ({ data, metadata, sessionId }) => {
      const file = `frame-${String(recording.frames.length).padStart(6, '0')}.jpg`;
      recording.frames.push({ file, time: metadata.timestamp, width: metadata.deviceWidth, height: metadata.deviceHeight });
      recording.writes.push(fs.writeFile(path.join(recordDir, 'frames', file), Buffer.from(data, 'base64')));
      page.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    } });
    await page.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
  }
  const stopRecording = async () => {
    if (!recording) return;
    await page.send('Page.stopScreencast').catch(() => {});
    await Promise.all(recording.writes);
    await fs.writeFile(path.join(recordDir, 'frames.json'), JSON.stringify(recording.frames));
    recording = undefined;
  };

  const driver = {
    page, targets, origin: () => origin,
    send: (method, params) => page.send(method, params),
    evaluate: (expression) => page.evaluate(expression),
    waitFor: (expression, label, timeout) => page.waitFor(expression, label, timeout),
    nextEvent: (method, timeout) => page.nextEvent(method, timeout),
    /**
     * Answer the file chooser that `open` triggers with `files`, as a user picking them in the dialog would.
     * The page's own control opens the chooser; only the native dialog is replaced.
     */
    /** Evaluate in Electron's main process (needs `mainProcess: true`); `require` is available. */
    async main(expression) {
      if (!mainSession) throw new Error('launchWorkspace({ mainProcess: true }) is needed for driver.main');
      const result = await mainSession.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'main-process evaluation failed');
      return result.result.value;
    },
    /**
     * Answer the next native open dialog (Electron dialog.showOpenDialog) with `paths`, or cancel it when `paths` is
     * null. The app's own control opens it; only the operating system's window is replaced, once.
     */
    async answerNextOpenDialog(paths) {
      await driver.main(`(() => {
        const { dialog } = require('electron');
        const original = dialog.__vfOriginalShowOpenDialog ?? dialog.showOpenDialog;
        dialog.__vfOriginalShowOpenDialog = original;
        globalThis.__vfDialogOptions = null;
        dialog.showOpenDialog = async (...args) => {
          dialog.showOpenDialog = original;
          globalThis.__vfDialogOptions = args.find((arg) => arg && typeof arg === 'object' && 'properties' in arg) ?? null;
          return ${paths ? `{ canceled: false, filePaths: ${JSON.stringify(paths)} }` : '{ canceled: true, filePaths: [] }'};
        };
        return true;
      })()`);
    },
    /** The options the last answered open dialog was shown with (title, properties, filters). */
    lastOpenDialogOptions: () => driver.main('globalThis.__vfDialogOptions'),
    async chooseFiles(open, files) {
      await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
      try {
        const opened = page.nextEvent('Page.fileChooserOpened');
        await open();
        const { backendNodeId } = await opened;
        await page.send('DOM.setFileInputFiles', { files, backendNodeId });
      } finally {
        await page.send('Page.setInterceptFileChooserDialog', { enabled: false });
      }
    },
    async open(route, readyExpression, label) {
      await page.send('Page.navigate', { url: `${origin}${route}` });
      await page.waitFor(readyExpression, label, 120000);
    },
    box: (selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height }; })()`),
    /**
     * Editors keep panels mounted behind tabs (a rail panel, an inspector tab). Before measuring an element, open each hidden
     * panel around it by clicking its tab, as a user would. Returns true when a tab was clicked.
     */
    async reveal(expression) {
      const clicked = await page.evaluate(`(() => {
        const el = ${expression};
        if (!el) return false;
        const chain = [];
        for (let panel = el.closest('[data-reveal-panel]'); panel; panel = panel.parentElement?.closest('[data-reveal-panel]')) chain.unshift(panel);
        let clicked = false;
        for (const panel of chain) {
          if (!panel.hidden) continue;
          const tab = document.querySelector('[data-reveal-tab="' + panel.dataset.revealPanel + '"]');
          if (tab) { tab.click(); clicked = true; }
        }
        return clicked;
      })()`);
      if (clicked) await delay(120);
      return clicked;
    },
    async center(selector) {
      await driver.reveal(`document.querySelector(${JSON.stringify(selector)})`);
      // A control clipped by a scroll container (or within 16 px of its edge, where overlay scrollbars take clicks) is centered first.
      // Covered or visible elements never move, so canvas positions and drags stay stable.
      await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return;
        const r = el.getBoundingClientRect();
        const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
        let clipped = cy < 0 || cy > innerHeight || cx < 0 || cx > innerWidth;
        for (let node = el.parentElement; node && !clipped; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (!/(auto|scroll)/.test(style.overflowY + style.overflowX)) continue;
          const box = node.getBoundingClientRect();
          clipped = cy < box.top || cy > box.bottom - 16 || cx < box.left || cx > box.right - 16;
        }
        if (clipped) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      })()`);
      const rect = await driver.box(selector);
      assert.ok(rect, `Missing element ${selector}`);
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    },
    /** Center of the first element matching `selector` whose text includes `text`. */
    async centerOfText(selector, text) {
      await driver.reveal(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`);
      const point = await page.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)})); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      assert.ok(point, `Missing ${selector} containing ${text}`);
      return point;
    },
    async mouse(type, point, { button = 'left', modifiers = 0, clickCount = 1 } = {}) {
      await page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, buttons: type === 'mouseReleased' ? 0 : button === 'none' ? 0 : button === 'left' ? 1 : 2, modifiers, clickCount });
    },
    async click(point, options = {}) {
      await driver.mouse('mouseMoved', point, { ...options, button: 'none' });
      await driver.mouse('mousePressed', point, options);
      await driver.mouse('mouseReleased', point, options);
    },
    async doubleClick(point) {
      await driver.click(point, { clickCount: 1 });
      await driver.mouse('mousePressed', point, { clickCount: 2 });
      await driver.mouse('mouseReleased', point, { clickCount: 2 });
    },
    async drag(from, to, modifiers = 0) {
      await driver.mouse('mouseMoved', from, { button: 'none', modifiers });
      await driver.mouse('mousePressed', from, { modifiers });
      for (let step = 1; step <= 8; step++) {
        await driver.mouse('mouseMoved', { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 }, { modifiers });
      }
      await driver.mouse('mouseReleased', to, { modifiers });
    },
    async press(key, modifiers = 0, code) {
      const windowsVirtualKeyCode = keyCodes[key] ?? key.toUpperCase().charCodeAt(0);
      const resolvedCode = code ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key);
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: resolvedCode, windowsVirtualKeyCode, modifiers });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: resolvedCode, windowsVirtualKeyCode, modifiers });
    },
    type: (text) => page.send('Input.insertText', { text }),
    async replaceFocused(text) {
      await page.evaluate('document.activeElement.select()');
      await page.send('Input.insertText', { text });
    },
    async screenshot(name, session = page) {
      if (!shots) return;
      const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    },
    /** Attach to another target, such as an embedded webview guest. */
    async attach(predicate, timeout = 30000) {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        const target = (await targets()).find(predicate);
        if (target) {
          const session = new Session(target.webSocketDebuggerUrl);
          await session.ready;
          return session;
        }
        await delay(250);
      }
      throw new Error('The requested DevTools target did not appear.');
    },
    stopRecording,
    async close() {
      await stopRecording();
      page.close();
      mainSession?.close();
      if (process.platform === 'win32' && app.pid) {
        await new Promise((resolve) => {
          const killer = spawn('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
          killer.once('exit', resolve);
          killer.once('error', resolve);
        });
      } else app.kill();
      // A busy machine (or an app that is still quitting) can take longer than a moment: wait for the exit, then force it.
      const exited = app.exitCode !== null || app.signalCode !== null || await Promise.race([
        new Promise((resolve) => app.once('exit', () => resolve(true))), delay(10000).then(() => false),
      ]);
      if (!exited) app.kill('SIGKILL');
      process.removeListener('exit', killOnExit);
      release();
      await delay(500);
      if (!keptProfile) await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
  return driver;
}

/** Run named steps, printing PASS lines, a screenshot on failure, and cleanup. */
export async function journeys(name, driverPromise, body, cleanup) {
  const steps = [];
  let driver;
  try {
    driver = await driverPromise;
    await body(driver, (label) => {
      if (driver.page.exceptions.length) throw new Error(`Uncaught page exception before "${label}":\n${driver.page.exceptions.join('\n')}`);
      const shifted = driver.page.consoleErrors.filter((line) => line.startsWith('[shell-scroll]'));
      if (shifted.length) throw new Error(`The app shell scrolled before "${label}":\n${shifted.join('\n')}`);
      steps.push(label);
      console.log(`PASS ${label}`);
    });
    if (driver.page.consoleErrors.length) console.log(`\nConsole errors during the run:\n- ${driver.page.consoleErrors.join('\n- ')}`);
    console.log(`\n${steps.length} ${name} journeys passed in Electron (${process.platform} ${process.arch}).`);
  } catch (error) {
    await driver?.screenshot(`${name.toLowerCase().replace(/\W+/g, '-')}-failure`).catch(() => {});
    console.error(error);
    process.exitCode = 1;
  } finally {
    await driver?.close();
    await cleanup?.();
  }
}
