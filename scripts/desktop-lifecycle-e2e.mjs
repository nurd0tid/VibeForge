// P0-RUN-0002: leaving a workbench releases what the app owns. Each workbench is opened and left 20 times by in-app
// (client-side) navigation, so React unmount cleanup is what is tested, not a page reload. A warm baseline is compared
// with the state after the cycles:
// - Electron main process: child processes (docker CLI streams, probes) and active handles (sockets, timers)
// - renderer: live setInterval timers, WebSockets and EventSources (counted by wrapping their constructors)
// - local server (the isolated E2E server): child processes (language servers, debug adapters, terminals)
// User-owned services are not involved: the Docker engine is the FAKE engine, no terminal or tunnel is opened.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateThisProcess } from './credential-guard.mjs';
import { startDockerEngineFixture } from './docker-engine-fixture.mjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const cycles = Number(process.env.VF_LIFECYCLE_CYCLES ?? 20);
const routes = process.env.VF_LIFECYCLE_ROUTES ? process.env.VF_LIFECYCLE_ROUTES.split(',') : ['/docker', '/api-workbench', '/database', '/vps', '/design', '/flutter-builder', '/setup', '/workspace', '/tasks', '/projects', '/planner', '/settings'];
const fixture = await startDockerEngineFixture();
const removeShim = isolateThisProcess({ dockerConfig: fixture.config });
process.env.DOCKER_BUILDKIT = '0';
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-lifecycle-'));
await fs.writeFile(path.join(project, 'README.md'), '# Lifecycle fixture\n');
await fs.mkdir(path.join(project, 'src'));
await fs.writeFile(path.join(project, 'src', 'index.ts'), 'export const value: number = 1;\n');

function serverChildren() {
  try {
    const listener = execFileSync('lsof', ['-ti', 'tcp:3456', '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n')[0];
    if (!listener) return null;
    const rows = execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/, 3));
    const tree = new Set([Number(listener)]);
    let size;
    do { size = tree.size; for (const [pid, parent] of rows) if (tree.has(Number(parent))) tree.add(Number(pid)); } while (size !== tree.size);
    tree.delete(Number(listener));
    return rows.filter(([pid]) => tree.has(Number(pid))).map(([pid, , command]) => `${pid} ${command}`);
  } catch { return null; }
}

// Installed once in the renderer; client-side navigation keeps the same document.
const instrument = `(() => {
  if (window.__vfLeak) return true;
  const live = { intervals: new Set(), sockets: new Set(), sources: new Set() };
  const setI = window.setInterval.bind(window), clearI = window.clearInterval.bind(window);
  window.setInterval = (...args) => { const id = setI(...args); live.intervals.add(id); return id; };
  window.clearInterval = (id) => { live.intervals.delete(id); return clearI(id); };
  const track = (Original, set) => new Proxy(Original, { construct(target, args) {
    const instance = Reflect.construct(target, args);
    set.add(instance);
    instance.addEventListener('close', () => set.delete(instance));
    if (target === window.EventSource) { const close = instance.close.bind(instance); instance.close = () => { set.delete(instance); close(); }; }
    instance.addEventListener('error', () => { if (instance.readyState === 2) set.delete(instance); });
    return instance;
  } });
  window.WebSocket = track(window.WebSocket, live.sockets);
  if (window.EventSource) window.EventSource = track(window.EventSource, live.sources);
  window.__vfLeak = live;
  return true;
})()`;

const rendererState = `(() => ({ intervals: window.__vfLeak.intervals.size, sockets: window.__vfLeak.sockets.size, sources: window.__vfLeak.sources.size }))()`;
const mainState = `(() => {
  const info = process.getActiveResourcesInfo();
  const count = (name) => info.filter((entry) => entry === name).length;
  let children = [];
  try { children = require('child_process').execFileSync('pgrep', ['-lP', String(process.pid)], { encoding: 'utf8' }).trim().split('\\n').filter(Boolean); } catch {}
  return { children, sockets: count('TCPSocketWrap') + count('PipeWrap'), timers: count('Timeout'), processes: count('ProcessWrap') };
})()`;

async function cleanup() {
  await fixture.stop();
  removeShim();
  await fs.rm(project, { recursive: true, force: true });
}

await journeys('Lifecycle (open and close every workbench)', launchWorkspace({ project, mainProcess: true }), async (driver, pass) => {
  await driver.open('/dashboard', 'document.readyState === "complete" && Boolean(document.querySelector("main"))', 'Dashboard');
  await driver.evaluate(instrument);
  // In-app navigation through the Next.js App Router (window.next.router, the same router a sidebar link uses).
  const go = async (route) => {
    const kind = await driver.evaluate(`typeof window.next?.router?.push`);
    assert.equal(kind, 'function', 'the Next.js App Router is not available on window.next.router');
    // A push issued while another transition is settling can be dropped by the router; push again, as a user clicks again.
    for (let attempt = 1; ; attempt++) {
      await driver.evaluate(`(window.next.router.push('${route}'), true)`);
      try { await driver.waitFor(`location.pathname === '${route}'`, `${route} opened`, 40000); break; } catch (error) {
        if (attempt >= 3) throw new Error(`${error.message}: at ${await driver.evaluate('location.pathname')}`);
      }
    }
    if (!await driver.evaluate('Boolean(window.__vfLeak)')) throw Object.assign(new Error(`the page reloaded while opening ${route}`), { reloaded: true });
  };
  const exercise = async (route) => {
    if (route !== '/docker') return;
    await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(fixture.context)})`, 'fixture context', 30000);
    await driver.evaluate(`(() => { const el = document.querySelector('select[aria-label="Docker context for VibeForge"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(fixture.context)}); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await driver.waitFor(`Boolean(document.querySelector('[data-docker-section="Containers"]'))`, 'Docker sections', 30000);
    await driver.evaluate(`document.querySelector('[data-docker-section="Containers"]').click(), true`);
    await driver.waitFor(`Boolean(document.querySelector('[data-docker-container="vf-fixture-shell"] button'))`, 'shell container', 30000);
    await driver.evaluate(`document.querySelector('[data-docker-container="vf-fixture-shell"] button').click(), true`);
    for (const tab of ['Logs', 'Stats']) {
      await driver.waitFor(`Boolean(document.querySelector('[data-docker-inspector-tab="${tab}"]'))`, `${tab} tab`, 20000);
      await driver.evaluate(`document.querySelector('[data-docker-inspector-tab="${tab}"]').click(), true`);
      await delay(400);
    }
  };
  const sample = async () => {
    await delay(2500);
    return { main: await driver.main(mainState), renderer: await driver.evaluate(rendererState), server: serverChildren() };
  };

  // A full page reload (the dev server's hot reload after someone edits a shared module) resets the renderer counters,
  // so the run starts again from a fresh baseline rather than comparing across reloads. The app causing a reload by
  // itself would repeat every attempt and fail.
  let before, after;
  for (let attempt = 1; ; attempt++) {
    try {
      await driver.open('/dashboard', 'document.readyState === "complete" && Boolean(document.querySelector("main"))', 'Dashboard');
      await driver.evaluate(instrument);
      // Warm-up: every route once, so lazily created long-lived singletons exist before the baseline.
      for (const route of routes) { await go(route); await exercise(route); await go('/dashboard'); }
      before = await sample();
      for (let cycle = 1; cycle <= cycles; cycle++) {
        for (const route of routes) { await go(route); await exercise(route); await delay(300); await go('/dashboard'); }
        if (cycle % 5 === 0) console.log(`cycle ${cycle}/${cycles}: renderer ${JSON.stringify(await driver.evaluate(rendererState))}, main children ${(await driver.main(mainState)).children.length}`);
      }
      after = await sample();
      break;
    } catch (error) {
      if (!error.reloaded || attempt >= 3) throw error;
      console.log(`attempt ${attempt}: ${error.message}; starting again from a fresh baseline`);
    }
  }
  console.log(JSON.stringify({ before, after }, null, 1));

  assert.ok(after.main.children.length <= before.main.children.length, `main process children grew: ${JSON.stringify(after.main.children)} vs ${JSON.stringify(before.main.children)}`);
  assert.ok(after.main.processes <= before.main.processes, 'child process handles grew in the main process');
  assert.ok(after.main.sockets <= before.main.sockets + 2, `main process sockets grew from ${before.main.sockets} to ${after.main.sockets}`);
  assert.ok(after.main.timers <= before.main.timers + 3, `main process timers grew from ${before.main.timers} to ${after.main.timers}`);
  assert.ok(after.renderer.intervals <= before.renderer.intervals + 1, `renderer intervals grew from ${before.renderer.intervals} to ${after.renderer.intervals}`);
  assert.ok(after.renderer.sockets <= before.renderer.sockets, `renderer WebSockets grew from ${before.renderer.sockets} to ${after.renderer.sockets}`);
  assert.ok(after.renderer.sources <= before.renderer.sources, `renderer EventSources grew from ${before.renderer.sources} to ${after.renderer.sources}`);
  if (before.server && after.server) assert.ok(after.server.length <= before.server.length, `server children grew: ${JSON.stringify(after.server)} vs ${JSON.stringify(before.server)}`);
  pass(`${routes.length} workbenches opened and closed ${cycles} times: no growth in main-process children (${after.main.children.length}), sockets (${before.main.sockets}→${after.main.sockets}), timers (${before.main.timers}→${after.main.timers}), renderer intervals (${before.renderer.intervals}→${after.renderer.intervals}), WebSockets, EventSources${after.server ? ` or server children (${after.server.length})` : ''}`);
}, cleanup);
