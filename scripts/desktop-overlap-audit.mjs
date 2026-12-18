// Overlap and clipping guard (UI-AUD-0002): finds controls and text that overlap each other, text that runs out of its
// box with no ellipsis, and content that escapes a bordered container, in the real Electron window.
// Usage: start the isolated server (`node scripts/e2e-server.mjs`), then
//   node scripts/desktop-overlap-audit.mjs <out-dir> [--scenarios=routes,workspace,editors,dock] [route ...]
//
// Scenarios:
// - routes: every app route, dark and light theme, window widths 1440, 1100 and 900.
// - workspace: the Workspace with the agent chat pane open at narrow, normal and wide pane sizes, at each window width.
// - editors: the Design Studio and Flutter Builder editors with a document open, at each window width.
// - dock: the AgentDock opened in several workbenches, at each window width.
// The deterministic fixture provider (scripts/desktop-agent-fixture.mjs) is registered through the isolated server's
// Providers API for this run only (and deleted afterwards), so the composers show a real model, capability chip and
// reasoning setting. Uses a disposable profile and a disposable project folder.
//
// Findings (each with a precise CSS selector and the element's text):
// - overlap: two visible controls or text elements, neither containing the other, whose boxes intersect by more than
//   2 px in both directions, within the same layer (the page, or one open popup/dialog/menu).
// - text-overflow: text wider than its box (scrollWidth > clientWidth) that neither ends in an ellipsis nor scrolls.
// - border-escape: a control or text that sticks out of an ancestor that draws a visible border.
// - clipped: a control or text partly cut off by the nearest ancestor that hides overflow without scrolling.
// - clipped-descenders: text in a clipping box whose line height is too tight for g, j, p and y.
// - invisible-text: enabled text, or an icon-only control's icon, below 1.5:1 contrast with the composited background
//   behind it (for example black on black when a theme token inverts), in either theme.
// Ignored on purpose: open popups and tooltips against the page beneath, anything inside or marked [data-overlay],
// canvases, code editors and terminals (.monaco-editor, .xterm), iframes, screen-reader-only text, and elements that are
// fully covered (not hit-testable at any of five sample points). Writes report.json and one screenshot per pass, and
// exits 1 when there are findings.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchWorkspace } from './electron-cdp.mjs';
import { layoutFindings as measure } from './ui-measure.mjs';

const args = process.argv.slice(2);
const [outArg, ...only] = args.filter((arg) => !arg.startsWith('--'));
if (!outArg) { console.error('Usage: node scripts/desktop-overlap-audit.mjs <out-dir> [--scenarios=routes,workspace,editors,dock] [/route ...]'); process.exit(2); }
const scenarios = new Set((args.find((arg) => arg.startsWith('--scenarios='))?.split('=')[1] ?? 'routes,workspace,editors,dock').split(','));
const out = path.resolve(outArg);
const expectedOnly = scenarios.size === 1 && scenarios.has('reproduce');
const shots = path.join(out, 'screenshots');
await fs.mkdir(shots, { recursive: true });
const root = path.resolve(import.meta.dirname, '..');
const server = 'http://127.0.0.1:3456';

const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) {
  console.error('Refusing to run: the server on port 3456 is not the isolated test server (start it with node scripts/e2e-server.mjs).', JSON.stringify(isolation));
  process.exit(1);
}

const appDir = path.join(root, 'src/app/(app)');
const found = [];
for (const entry of await fs.readdir(appDir, { withFileTypes: true, recursive: true })) {
  if (entry.name !== 'page.tsx') continue;
  const route = '/' + path.relative(appDir, entry.parentPath ?? entry.path).split(path.sep).join('/');
  if (!route.includes('[')) found.push(route === '/' ? '/' : route.replace(/\/$/, ''));
}
const routes = (only.length ? only : found).sort();
const sizes = [[1440, 900], [1100, 800], [900, 700]];

const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-overlap-audit-'));
const project = path.join(work, 'project');
await fs.mkdir(project);
await fs.writeFile(path.join(project, 'README.md'), '# Overlap audit fixture\n');
await fs.writeFile(path.join(project, 'package.json'), '{ "name": "overlap-audit", "private": true }\n');
await fs.writeFile(path.join(project, 'pubspec.yaml'), 'name: overlap_audit\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');

// ---------- fixture provider, registered for this run only (after the window opens, see below) ----------
const fixtureName = 'vibeforge-test-overlap-fixture';
let fixture;
let providerId;
let driver;
const removeProvider = (id) => fetch(`${server}/api/providers/${id}`, { method: 'DELETE', signal: AbortSignal.timeout(10000) }).catch((error) => console.error(`Could not remove ${fixtureName}:`, error.message));
let cleaned;
const cleanup = () => (cleaned ??= (async () => {
  fixture?.kill();
  if (providerId) await removeProvider(providerId);
  await driver?.close().catch(() => {});
  await fs.rm(work, { recursive: true, force: true });
})());
// An interrupted run (Ctrl+C, a killed task, a closed terminal) must not leave its provider in the shared test server.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.once(signal, () => { void cleanup().finally(() => process.exit(code)); });
async function registerFixture() {
  // SIGKILL cannot be handled: remove what such a run left behind. The GUI lock means no other audit is using it.
  const { list = [] } = await (await fetch(`${server}/api/providers?limit=100`)).json();
  for (const provider of list) if (provider.name === fixtureName) await removeProvider(provider.Id);
  const port = await new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); }); });
  fixture = spawn(process.execPath, [path.join(root, 'scripts', 'desktop-agent-fixture.mjs'), String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
  process.once('exit', () => fixture.kill());
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fetch(`http://127.0.0.1:${port}/v1/models`).then((response) => response.ok, () => false)) break;
    await delay(100);
  }
  const created = await fetch(`${server}/api/providers`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: fixtureName, type: 'openai-compatible', base_url: `http://127.0.0.1:${port}/v1`, default_model: 'desktop-agent-fixture', apiKeyMode: 'none', is_active: true }),
  });
  assert.equal(created.status, 201, `the fixture provider is registered (${created.status})`);
  providerId = String((await created.json()).Id);
}


const report = [];
let total = 0;
try {
  driver = await launchWorkspace({ project, shots });
  await registerFixture();
} catch (error) {
  await cleanup();
  throw error;
}
const { page, evaluate, waitFor, click, center } = driver;
const settle = async () => {
  let last = '';
  for (let i = 0; i < 20; i++) {
    await delay(400);
    const now = await evaluate('document.body.innerText.length + ":" + document.querySelectorAll("*").length');
    if (now === last && i >= 3) break;
    last = now;
  }
};
const audit = async (scenario, name) => {
  if (scenario === 'reproduce') return;
  const result = await evaluate(measure);
  await driver.screenshot(name.replace(/[^\w.-]+/g, '_'));
  report.push({ scenario, name, ...result, screenshot: `screenshots/${name.replace(/[^\w.-]+/g, '_')}.png` });
  total += result.findings.length;
  console.log(`${result.findings.length ? 'FINDINGS' : 'clean   '} ${name}: ${result.findings.length} (${result.candidates} elements)`);
  for (const finding of result.findings.slice(0, 8)) console.log(`   - ${finding.kind}: ${finding.a} "${finding.aText}"${finding.b ? ` <> ${finding.b} "${finding.bText ?? ''}"` : ''} ${finding.area ?? finding.detail ?? ''}`);
};
const setSize = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const setTheme = async (theme) => { await evaluate(`localStorage.setItem('theme', ${JSON.stringify(theme)}); true`); };
const go = async (route, ready = 'true') => {
  await page.send('Page.navigate', { url: `${server}${route}` });
  await waitFor(`document.readyState === "complete" && (${ready})`, `${route} loaded`, 120000);
  await settle();
};
// The dock's open state is the user's choice: set it through its own launcher and collapse button.
const setDock = async (open) => {
  if (open && await evaluate(`!!document.querySelector('[data-agent-launcher]')`)) await click(await center('[data-agent-launcher]'));
  if (!open && await evaluate(`!!document.querySelector('[aria-label="Collapse AI agent"]')`)) await click(await center('[aria-label="Collapse AI agent"]'));
  if (open) await waitFor(`!!document.querySelector('aside[aria-label="AI agent"]')`, 'dock open');
  await delay(200);
};
const chooseFixtureInDock = async () => {
  await waitFor(`!!document.querySelector('#agent-provider')`, 'dock provider select', 30000);
  await evaluate(`(() => { const select = document.querySelector('#agent-provider'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(providerId)}); select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await waitFor(`!!document.querySelector('aside[aria-label="AI agent"] [data-capability-badges]')`, 'dock capability chip', 30000);
};

try {
  // ---------- every route, both themes, three widths ----------
  if (scenarios.has('routes')) {
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [width, height] of sizes) {
        await setSize(width, height);
        for (const route of routes) {
          await go(route);
          await setDock(false);
          await audit('routes', `${theme}-${width}-${route.slice(1).replace(/\//g, '_') || 'root'}`);
        }
      }
    }
  }

  // ---------- Workspace with the agent chat pane, narrow / normal / wide ----------
  if (scenarios.has('workspace')) {
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [width, height] of sizes) {
        await setSize(width, height);
        await go('/workspace', `!!document.querySelector('[title="Show agents"],[title="Hide agents"]')`);
        await setDock(false);
        if (!await evaluate(`!!document.getElementById('agent-chat-pane-v2')`)) await click(await center('[title="Show agents"]'));
        await waitFor(`!!document.querySelector('#agent-chat-pane-v2 [data-composer-toolbar]')`, 'chat composer');
        // Choose this run's fixture provider in the composer's own model menu (other fixtures may be registered).
        await click(await center('#agent-chat-pane-v2 [aria-label^="Model:"]'));
        await waitFor(`[...document.querySelectorAll('p')].some((p) => p.textContent === 'vibeforge-test-overlap-fixture')`, 'model menu');
        const option = await evaluate(`(() => { const label = [...document.querySelectorAll('p')].filter((p) => p.textContent === 'vibeforge-test-overlap-fixture').at(-1); const r = label.parentElement.querySelector('button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await click(option);
        await waitFor(`!!document.querySelector('#agent-chat-pane-v2 [data-capability-badges],#agent-chat-pane-v2 [data-toolbar-overflow]')`, 'composer capability chip or overflow menu', 30000);
        // With a message typed, Send is enabled, so its colours are checked too.
        await click(await center('#agent-chat-pane-v2 [data-workspace-composer] textarea'));
        await driver.type('Check package.json');
        await waitFor(`document.querySelector('#agent-chat-pane-v2 button[aria-label="Send"]')?.disabled === false`, 'Send enabled');
        for (const [label, target] of [['narrow', 280], ['normal', 420], ['wide', 640]]) {
          const box = await evaluate(`(() => { const pane = document.getElementById('agent-chat-pane-v2'); const handle = pane.previousElementSibling; const p = pane.getBoundingClientRect(); const h = handle.getBoundingClientRect(); return { handleX: h.left + h.width / 2, handleY: h.top + h.height / 2, right: p.right }; })()`);
          await driver.drag({ x: box.handleX, y: box.handleY }, { x: box.right - target, y: box.handleY });
          await delay(400);
          const actual = await evaluate(`Math.round(document.getElementById('agent-chat-pane-v2').getBoundingClientRect().width)`);
          await audit('workspace', `workspace-${theme}-${width}-${label}-${actual}px`);
          // Items that did not fit are in the overflow menu: audit the open menu as well.
          if (await evaluate(`!!document.querySelector('#agent-chat-pane-v2 [data-toolbar-overflow]')`)) {
            await click(await center('#agent-chat-pane-v2 [data-toolbar-overflow]'));
            await waitFor(`!!document.querySelector('[data-composer-overflow]')`, 'composer overflow menu');
            await delay(300);
            await audit('workspace', `workspace-${theme}-${width}-${label}-${actual}px-overflow-menu`);
            await driver.press('Escape');
            await waitFor(`!document.querySelector('[data-composer-overflow]')`, 'overflow menu closed');
          }
        }
      }
    }
  }

  // ---------- detector check: the pre-fix composer layout must be reported ----------
  // Rebuilds the toolbar as it was before the fix (four inline capability badges in a shrinkable, wrapping button, and a
  // right-hand group that never shrinks) with inline styles, at a narrow pane, and requires overlap findings. This proves
  // the guard catches the owner-reported defect; the real toolbar is restored by reloading.
  if (scenarios.has('reproduce')) {
    await setTheme('dark');
    await setSize(1100, 800);
    await go('/workspace', `!!document.querySelector('[title="Show agents"],[title="Hide agents"]')`);
    await setDock(false);
    if (!await evaluate(`!!document.getElementById('agent-chat-pane-v2')`)) await click(await center('[title="Show agents"]'));
    await waitFor(`!!document.querySelector('#agent-chat-pane-v2 [data-composer-toolbar]')`, 'chat composer');
    const box = await evaluate(`(() => { const pane = document.getElementById('agent-chat-pane-v2'); const h = pane.previousElementSibling.getBoundingClientRect(); const p = pane.getBoundingClientRect(); return { x: h.left + h.width / 2, y: h.top + h.height / 2, right: p.right }; })()`);
    await driver.drag({ x: box.x, y: box.y }, { x: box.right - 300, y: box.y });
    await delay(400);
    await evaluate(`(() => {
      const row = document.querySelector('#agent-chat-pane-v2 [data-composer-toolbar]');
      const model = row.querySelector('[aria-label^="Model:"]');
      const badges = document.createElement('button');
      badges.setAttribute('aria-label', 'Capabilities (pre-fix layout)');
      badges.style.cssText = 'display:inline-flex;min-width:0;flex-wrap:wrap;align-items:center;gap:2px;padding:0 2px;background:none;border:0;color:inherit';
      for (const name of ['Tools', 'Vision', 'Files', 'Reasoning']) { const badge = document.createElement('span'); badge.textContent = name; badge.style.cssText = 'display:inline-flex;align-items:center;border:1px solid #10b98166;border-radius:4px;padding:0 4px;font-size:10px;line-height:16px;color:#34d399'; badges.append(badge); }
      model.after(badges);
      const right = document.createElement('div');
      right.style.cssText = 'margin-left:auto;display:flex;flex-shrink:0;align-items:center';
      const reasoning = document.createElement('span');
      reasoning.textContent = 'Reasoning: default';
      reasoning.style.cssText = 'font-size:11px;margin-right:2px;white-space:nowrap';
      right.append(reasoning);
      for (const el of [...row.children].filter((child) => child !== badges && !child.contains(model) && child !== model && !child.matches('[aria-label^="Agent mode"],[data-toolbar-item="approval"]'))) right.append(el);
      row.append(right);
      // The light-theme send button before its fix: an ink background and black icon that both resolve to black.
      const send = document.createElement('button');
      send.setAttribute('aria-label', 'Send (pre-fix colours)');
      send.style.cssText = 'width:28px;height:28px;border-radius:9999px;background:#0a0a0a;color:#000;display:grid;place-items:center;border:0;position:absolute;left:4px;top:-40px';
      send.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m5 12 7-7 7 7"/></svg>';
      row.parentElement.append(send);
      return true;
    })()`);
    const before = await evaluate(measure);
    await driver.screenshot('reproduce-pre-fix-composer');
    const hits = before.findings.filter((finding) => finding.kind === 'overlap' && /Tools|Vision|Files|Reasoning/.test(finding.aText + ' ' + (finding.bText ?? '')));
    report.push({ scenario: 'reproduce', name: 'pre-fix composer (expected findings)', ...before, screenshot: 'screenshots/reproduce-pre-fix-composer.png' });
    console.log(`reproduce: the pre-fix composer layout gives ${before.findings.length} findings (${hits.length} overlaps of the badges)`);
    for (const finding of before.findings.slice(0, 14)) console.log(`   - ${finding.kind}: ${finding.a} "${finding.aText}"${finding.b ? ` <> ${finding.b} "${finding.bText ?? ''}"` : ''} ${finding.area ?? finding.detail ?? ''}`);
    assert.ok(hits.length > 0, 'the guard reports the pre-fix composer overlap');
    assert.ok(before.findings.some((finding) => finding.kind === 'invisible-text' && /pre-fix colours/.test(finding.aText)), 'the guard reports a black-on-black button');
  }

  // ---------- Design Studio and Flutter Builder editors ----------
  if (scenarios.has('editors')) {
    await setTheme('dark');
    await setSize(1440, 900);
    await go('/design', `!!document.querySelector('[aria-label="New design name"]') || !!document.querySelector('canvas[aria-label="Design canvas"]')`);
    if (!await evaluate(`!!document.querySelector('canvas[aria-label="Design canvas"]')`)) {
      await click(await center('[aria-label="New design name"]'));
      await driver.type('Overlap Audit');
      await click(await center('[aria-label="Create design"]'));
      await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'design canvas', 30000);
    }
    await go('/flutter-builder', `!!document.querySelector('[aria-label="App name"]') || !!document.querySelector('[role="tree"][aria-label="Widget tree"]')`);
    if (!await evaluate(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`)) {
      await click(await center('[aria-label="App name"]'));
      await driver.replaceFocused('Overlap Audit');
      await click(await driver.centerOfText('button', 'Create app'));
      await waitFor(`!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'widget tree', 30000);
    }
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [width, height] of sizes) {
        await setSize(width, height);
        await go('/design', `!!document.querySelector('canvas[aria-label="Design canvas"]') || !!document.querySelector('[aria-label="New design name"]')`);
        // Reopen the design document when the page starts on its file list.
        if (!await evaluate(`!!document.querySelector('canvas[aria-label="Design canvas"]')`)) {
          const opened = await evaluate(`(() => { const item = [...document.querySelectorAll('button,a,[role=button]')].find((el) => el.innerText.trim().startsWith('Overlap Audit')); if (!item) return false; item.click(); return true; })()`);
          if (opened) await waitFor(`!!document.querySelector('canvas[aria-label="Design canvas"]')`, 'design canvas', 30000).catch(() => {});
          await settle();
        }
        await setDock(false);
        await audit('editors', `design-${theme}-${width}`);
        await go('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]') || !!document.querySelector('[aria-label="App name"]')`);
        await setDock(false);
        await audit('editors', `flutter-builder-${theme}-${width}`);
      }
    }
  }

  // ---------- AgentDock opened in several workbenches ----------
  if (scenarios.has('dock')) {
    const workbenches = [
      ['/design', `!!document.querySelector('canvas[aria-label="Design canvas"]') || !!document.querySelector('[aria-label="New design name"]')`],
      ['/flutter-builder', `!!document.querySelector('[role="tree"]') || !!document.querySelector('[aria-label="App name"]')`],
      ['/api-workbench', 'true'], ['/docker', 'true'], ['/database', 'true'], ['/tasks', 'true'], ['/settings', 'true'],
    ];
    let chosen = false;
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [width, height] of sizes) {
        await setSize(width, height);
        for (const [route, ready] of workbenches) {
          await go(route, ready);
          await waitFor(`!!document.querySelector('[data-agent-launcher]') || !!document.querySelector('#agent-provider')`, 'agent dock', 30000);
          await setDock(true);
          if (!chosen) { await chooseFixtureInDock(); chosen = true; }
          await waitFor(`!!document.querySelector('aside[aria-label="AI agent"] [data-capability-badges]')`, 'dock capability chip', 30000);
          await settle();
          await audit('dock', `dock-${theme}-${width}-${route.slice(1)}`);
        }
      }
    }
    await setDock(false);
  }
} catch (error) {
  await driver.screenshot('failure').catch(() => {});
  console.error('Composer toolbar at failure:', await evaluate(`document.querySelector('[data-composer-toolbar]')?.outerHTML.slice(0, 3000) ?? 'none'`).catch(() => 'n/a'));
  throw error;
} finally {
  await cleanup();
}
await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
const distinct = new Map();
for (const entry of report) for (const finding of entry.findings) {
  const key = `${finding.kind} ${finding.a} ${finding.b ?? ''}`;
  if (!distinct.has(key)) distinct.set(key, { ...finding, passes: [] });
  distinct.get(key).passes.push(entry.name);
}
console.log(`\n${report.length} passes, ${total} findings, ${distinct.size} distinct. Report: ${path.join(out, 'report.json')}`);
for (const [key, value] of distinct) console.log(`${key} "${value.aText}"${value.bText ? ` / "${value.bText}"` : ''} ${value.area ?? value.detail ?? ''} [${value.passes.length} passes, e.g. ${value.passes[0]}]`);
process.exit(total && !expectedOnly ? 1 : 0);
