// Control audit (UI-AUD-0001): opens each page in the real Electron window, lists every control, uses it, and checks how
// each state looks in both themes. Exits 1 when there are findings.
// Usage: start the isolated server (`node scripts/e2e-server.mjs`), then
//   node scripts/desktop-control-audit.mjs <out-dir> [--skip=/design,/flutter-builder] [--layout-only] [route ...]
//
// Walk: from a page's first view, every control is used once. When that brings up controls not seen before (a dialog,
// a menu, a tab, a panel), the view becomes a new state, reached again by the same clicks, whose controls are used too.
// Findings:
// - unnamed: a control without an accessible name;
// - disabled: a disabled control with no reason the user can see (a tooltip that really shows, a described-by text, or
//   text marked data-disabled-reason);
// - no effect / error / silent failure / covered: nothing observable happened, an exception was raised, a refused save
//   said nothing, or another element sits on top of the control;
// - in every state, dark and light, at 1280x800 and 1440x900: overlap, text-overflow, clipped, border-escape,
//   clipped-descenders, invisible-text (see desktop-overlap-audit.mjs) and popups past the window edge.
// Safety, because clicks are real:
// - a disposable profile and project folder, and test databases, an SSH server and a FAKE Docker engine started here. The
//   `docker` command the app finds only answers for the fake engine's context; every other engine is refused;
// - project, task, plan, schedule, log and agent requests are answered by an in-memory fixture, and every other request
//   that would change something is answered with 409, so nothing reaches NocoDB, an AI provider or a real server;
// - native dialogs are cancelled and links, files and folders are not opened; that they were asked for counts as the effect;
// - controls that delete, send, publish, install or start something are never used. They are listed as skipped.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateThisProcess } from './credential-guard.mjs';
import { startDockerEngineFixture } from './docker-engine-fixture.mjs';
import { launchWorkspace } from './electron-cdp.mjs';
import { startPostgresFixture } from './postgres-fixture.mjs';
import { sshdBinary, startSshFixture } from './ssh-fixture.mjs';
import { layoutFindings } from './ui-measure.mjs';

const args = process.argv.slice(2);
const [outArg, ...only] = args.filter((arg) => !arg.startsWith('--'));
if (!outArg) { console.error('Usage: node scripts/desktop-control-audit.mjs <out-dir> [--skip=/a,/b] [--layout-only] [route ...]'); process.exit(2); }
const layoutOnly = args.includes('--layout-only');
const skipped = (args.find((arg) => arg.startsWith('--skip='))?.slice(7) ?? '').split(',');
const out = path.resolve(outArg);
await fs.mkdir(out, { recursive: true });
const appDir = path.resolve('src/app/(app)');
const found = [];
for (const entry of await fs.readdir(appDir, { withFileTypes: true, recursive: true })) {
  if (entry.name !== 'page.tsx') continue;
  const route = '/' + path.relative(appDir, entry.parentPath ?? entry.path).split(path.sep).join('/');
  if (!route.includes('[')) found.push(route.replace(/\/$/, ''));
}
// Dashboard first: the sidebar, status bar and agent dock are shared by every page and are used only there.
const routes = (only.length ? only : found.filter((route) => !skipped.includes(route))).sort((a, b) => (a === '/dashboard' ? -1 : b === '/dashboard' ? 1 : a.localeCompare(b)));
const COMBOS = [['dark', 1440, 900], ['dark', 1280, 800], ['light', 1280, 800], ['light', 1440, 900]];
const MAX_STATES = 45; // per page
const MAX_ALIKE = 8; // controls of one kind in one view (rows, cards, options); the rest are listed as alike

const BASE = 'http://127.0.0.1:3456';
const workbench = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-control-audit-'));
const project = path.join(work, 'project');
await fs.mkdir(path.join(project, 'src'), { recursive: true });
await fs.writeFile(path.join(project, 'README.md'), '# Control audit fixture\n\nA page to preview.\n');
await fs.writeFile(path.join(project, 'src', 'prices.ts'), 'export const price = 12;\nexport function total(count: number) {\n  return count * price;\n}\n');
await fs.writeFile(path.join(project, 'package.json'), '{ "name": "control-audit", "private": true }\n');
const git = (...command) => execFileSync('git', ['-C', project, '-c', 'user.name=Audit', '-c', 'user.email=audit@example.test', '-c', 'commit.gpgsign=false', ...command], { stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
git('init', '-b', 'main'); git('add', '.'); git('commit', '-m', 'Fixture');
await fs.writeFile(path.join(project, 'src', 'prices.ts'), 'export const price = 14;\nexport function total(count: number) {\n  return count * price;\n}\n');

// ---------- fixtures ----------
const engine = await startDockerEngineFixture();
const realDocker = process.env.PATH.split(path.delimiter).map((dir) => path.join(dir, 'docker')).find((file) => existsSync(file));
const configFile = path.join(engine.config, 'config.json');
await fs.writeFile(configFile, JSON.stringify({ ...JSON.parse(await fs.readFile(configFile, 'utf8').catch(() => '{}')), currentContext: engine.context }));
const removeShim = isolateThisProcess({ dockerConfig: engine.config });
// First on PATH: a docker that only serves the fake engine, and no other engine's command line tool.
const bin = path.join(work, 'bin');
await fs.mkdir(bin);
await fs.writeFile(path.join(bin, 'docker'), `#!/bin/sh
case "$1 $2" in
  "context ls"|"context inspect"|"context show"|"--version "|"version --client"|"--context ${engine.context}"|"--host unix://${engine.socket}") exec "${realDocker}" "$@" ;;
esac
echo "Cannot connect to the Docker daemon (the control audit allows only its fake engine)" >&2
exit 1
`, { mode: 0o755 });
for (const name of ['orb', 'orbctl', 'colima', 'podman', 'limactl', 'rdctl']) await fs.writeFile(path.join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
const pg = await startPostgresFixture({ rowCount: 60 });
const ssh = sshdBinary ? await startSshFixture() : null;
const profiles = [];
let driver;
let cleaned;
const cleanup = () => (cleaned ??= (async () => {
  await driver?.close().catch(() => {});
  for (const profile of [...profiles].reverse()) await fetch(`${BASE}/api/remote/profiles`, { method: 'POST', headers: workbench, body: JSON.stringify({ action: 'remove', id: profile.id }) }).catch(() => console.error(`The test profile ${profile.name} was not removed.`));
  await pg.stop(); await ssh?.stop(); await engine.stop();
  removeShim();
  await fs.rm(work, { recursive: true, force: true });
})());
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.once(signal, () => { void cleanup().finally(() => process.exit(code)); });

const saveProfile = async (body) => { const reply = await (await fetch(`${BASE}/api/remote/profiles`, { method: 'POST', headers: workbench, body: JSON.stringify(body) })).json(); if (!reply.profile) throw new Error(reply.error); return reply.profile; };
try {
  profiles.push(await saveProfile({ kind: 'database', name: 'Audit database', host: '127.0.0.1', port: pg.port, username: pg.user, password: pg.password, engine: 'postgres', database: pg.database, tls: false, readOnly: true }));
  if (ssh) profiles.push(await saveProfile({ kind: 'vps', name: 'Audit server', host: '127.0.0.1', port: ssh.port, username: os.userInfo().username, fingerprint: ssh.hostFingerprint, privateKey: await fs.readFile(ssh.keys.ed25519, 'utf8') }));
} catch (error) { await cleanup(); throw error; }

// Never used, matched against the control's name: it deletes, sends, publishes, installs or starts something.
const RISKY = /\b(delete|remove|uninstall|install|update now|download|upgrade|start|stop|restart|pause|resume|kill|end process|prune|purge|clean ?up|reset|restore|discard|stash|commit|push|pull|sync|fetch|publish|deploy|release|roll ?back|send|run|play|launch|boot|connect|disconnect|sign (in|out)|log ?out|quit|exit|fix|repair|clone|approve|accept|reject|deny|record|capture|undo all|terminal|use in vibeforge|allow|trust)\b/i;
// Connecting reaches only the test servers started above (the fixture lists no other profile).
const harmless = (control) => (/^\/(database|vps)$/.test(control.route ?? '') && /^(Connect|Reconnect|Disconnect)$/.test(control.label)) || /^(tab|option|menuitemradio|radio|select)$/.test(control.role) || (control.role === 'input:checkbox' && control.region === 'overlay')
  || /^(How to fix|Hide fix|Run a container from .*|Remove .* row \d+|Remove build argument \d+)$/.test(control.label) || // form rows and forms that only open
   (control.href && control.href.startsWith('/')) || control.field;

// Project records, so lists and cards have content.
const PROJECT = 7;
const t = new Date(Date.now() - 3_600_000).toISOString();
const store = {
  projects: [{ Id: PROJECT, name: 'Audit project', Name: 'Audit project', status: 'active', path: project, CreatedAt: t, UpdatedAt: t }],
  tasks: [['backlog', 'Write the brief'], ['todo', 'Draw the home screen'], ['in_progress', 'Bind the price list'], ['review', 'Check the chart colours'], ['blocked', 'Wait for the API key'], ['done', 'Set up the repository']].map(([status, title], i) => ({ Id: i + 1, project_id: PROJECT, title, description: 'Fixture task', status, priority: ['low', 'medium', 'high', 'critical'][i % 4], type: 'feature', UpdatedAt: t, CreatedAt: t })),
  schedules: [1, 2, 3].map((day) => ({ Id: day, project_id: PROJECT, title: `Day ${day} milestone`, day_index: day, description: 'Fixture', expected_output: 'Fixture', status: day === 1 ? 'done' : 'planned', scheduled_date: new Date(Date.now() + (day - 1) * 86_400_000).toISOString().slice(0, 10), UpdatedAt: t })),
  plans: [{ Id: 1, project_id: PROJECT, title: 'Plan: Fixture objective', objective: 'Fixture objective', plan_steps: JSON.stringify([{ name: 'Phase 1', tasks: [{ title: 'Fixture step', description: '', type: 'feature', priority: 'medium', estimate_hours: 1 }] }]), UpdatedAt: t }],
  daily: [{ Id: 1, project_id: PROJECT, date: t.slice(0, 10), summary: 'Fixture log', blockers: 'Waiting for a key', next_steps: 'Draw the chart', UpdatedAt: t, CreatedAt: t }],
  weekly: [{ Id: 1, project_id: PROJECT, week_start: t.slice(0, 10), week_end: t.slice(0, 10), summary: 'Fixture week', completed_tasks: 'Brief', pending_tasks: 'Chart', UpdatedAt: t, CreatedAt: t }],
  agents: [1, 2].map((id) => ({ Id: id, project_id: PROJECT, agent_name: `Run ${id}`, model: 'fixture', status: id === 1 ? 'completed' : 'failed', input_summary: 'Fixture prompt', output_summary: 'Fixture answer', input_tokens: 10, output_tokens: 5, started_at: t, finished_at: t, error_message: id === 1 ? '' : 'Fixture error', UpdatedAt: t, CreatedAt: t })),
};
function fixture(method, url, body) {
  const { pathname, searchParams } = new URL(url);
  const match = pathname.match(/^\/api\/(projects|tasks|schedules|plans|logs|agents)(?:\/(\d+|daily|weekly))?$/);
  if (match && method === 'GET') {
    const records = store[/^(daily|weekly)$/.test(match[2] ?? '') ? match[2] : match[1]] ?? [];
    if (/^\d+$/.test(match[2] ?? '')) { const record = records.find((r) => r.Id === Number(match[2])); return record ? [200, record] : [404, { error: 'Not found' }]; }
    const own = records.filter((r) => !searchParams.get('project_id') || String(r.project_id) === searchParams.get('project_id'));
    return [200, { list: own, pageInfo: { totalRows: own.length, page: 1, pageSize: 25, isFirstPage: true, isLastPage: true } }];
  }
  // Choosing a folder starts in the project folder instead of this user's home folder.
  if (pathname === '/api/workspace/browse' && !(searchParams.get('path') ?? '').startsWith(work)) return 'browse project';
  if (method === 'GET') return pathname === '/api/remote/profiles' ? 'own profiles' : null; // other reads go to the isolated server
  // Reads that are sent as POST. The model list carries provider settings; it is answered without the provider.
  if (pathname === '/api/providers/models') return [200, { models: [] }];
  let action = ''; try { action = JSON.parse(body ?? '{}').action ?? ''; } catch {}
  const reads = { '/api/providers/capabilities': null, '/api/remote/database': ['connect', 'objects', 'describe', 'cancel', 'release'], '/api/remote/vps': ['', 'metrics', 'processes'], '/api/remote/sftp': ['list'], '/api/remote/tunnels': ['list'], '/api/remote/deploy': ['list'], '/api/remote/docker': ['list'], '/api/workspace/search': null, '/api/workspace/tests': ['discover'], '/api/workspace/lsp': null, '/api/task-runs/presence': null };
  if (pathname in reads && (reads[pathname] === null || reads[pathname].includes(action))) return null;
  return [409, { error: 'Blocked by the control audit: this run does not change data.' }];
}

// ---------- in the page ----------
// Every control with a stable key (role, name, occurrence), its region, and why it is disabled.
const LIST = `(() => {
  const visible = (el) => { if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false; const s = getComputedStyle(el); if (s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  // The accessible name, in the order assistive technology uses: aria-labelledby, aria-label, a <label>, then text and title.
  const name = (el) => {
    const by = el.getAttribute('aria-labelledby');
    const labelled = by && by.split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ');
    const forLabel = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.innerText;
    const label = el.closest('label')?.cloneNode(true); label?.querySelectorAll('input,select,textarea,option').forEach((n) => n.remove());
    const text = el.matches('input,select,textarea') ? (/^(submit|button|reset)$/.test(el.type) ? el.value : '') : el.innerText || el.querySelector('img[alt]')?.alt || el.querySelector('svg title')?.textContent;
    return (labelled || el.getAttribute('aria-label') || forLabel || label?.textContent || text || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  };
  // A title on an element that ignores the pointer never shows; one on a wrapper does.
  const reason = (el) => {
    const same = (text) => text.trim().toLowerCase().replace(/\\s+/g, ' ') === name(el).toLowerCase(); // a title that only repeats the name explains nothing
    for (let a = el, i = 0; a && i < 4; a = a.parentElement, i++) {
      if (a.dataset.disabledReason !== undefined) return a.dataset.disabledReason || 'marked';
      if (a.title && !same(a.title) && getComputedStyle(a).pointerEvents !== 'none') return a.title;
    }
    const described = (el.getAttribute('aria-describedby') || '').split(' ').map((id) => id && document.getElementById(id)).find((d) => d && visible(d) && d.innerText.trim());
    if (described) return described.innerText.trim();
    if (el.getAttribute('aria-busy') === 'true' || el.querySelector('.animate-spin') || /(ing|ing\\u2026)$/.test((el.innerText || '').trim().split(' ')[0])) return 'busy';
    return '';
  };
  const selector = 'button, a[href], [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=combobox], [role=slider], [role=spinbutton], [role=treeitem], input:not([type=hidden]), textarea, select, summary';
  const seen = {};
  const list = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!visible(el) || el.closest('[aria-hidden=true],[inert],[data-sonner-toaster],nextjs-portal,.monaco-editor,.xterm')) continue;
    const role = el.getAttribute('role') || (el.tagName === 'INPUT' ? 'input:' + el.type : el.tagName.toLowerCase());
    // A tree row whose own button opens it, and Markdown's links into the same page, are not controls themselves.
    if (role === 'treeitem' && el.querySelector('button')) continue;
    const label = name(el);
    const region = el.closest('[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-slot=popover-content]') ? 'overlay' : el.closest('aside')?.querySelector('nav[aria-label="Main menu"]') ? 'sidebar' : el.closest('[data-status-bar],footer') ? 'status bar' : el.closest('[data-agent-dock],aside[aria-label="AI agent"],[data-agent-launcher]') ? 'agent' : 'page';
    // Controls in a dialog or menu are numbered apart from the page behind it, whose numbering shifts while it is inert.
    const key = (region === 'overlay' ? 'overlay|' : '') + role + '|' + label;
    seen[key] = (seen[key] || 0) + 1;
    const id = key + '|' + seen[key];
    el.setAttribute('data-audit-key', id);
    const href = el.getAttribute('href');
    const selected = /^(tab|radio|option|menuitemradio|input:radio)$/.test(role) && (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || el.checked === true || el.hasAttribute('data-checked') || el.getAttribute('data-state') === 'active') || el.getAttribute('aria-current') === 'page' || el.getAttribute('aria-current') === 'true' || (el.getAttribute('aria-pressed') === 'true') || (el.tagName === 'SELECT' && el.options.length < 2) || el.parentElement?.closest('[role=treeitem]')?.getAttribute('aria-selected') === 'true';
    const disabled = el.matches(':disabled,[aria-disabled=true],[data-disabled]:not([data-disabled=false])');
    const kind = role + '|' + el.className + '|' + (el.parentElement?.parentElement?.className ?? '');
    const field = el.matches('textarea,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button]):not([type=submit]):not([type=color])') && role !== 'combobox';
    list.push({ id, role, label, region, href, selected, disabled, kind, field, readonly: !!el.readOnly, reason: disabled ? reason(el).slice(0, 160) : undefined, html: label ? undefined : el.outerHTML.slice(0, 200), external: !!href && /^(https?:|mailto:)/.test(href) && !href.startsWith(location.origin) });
  }
  return list;
})()`;

const SIGNATURE = `(() => {
  const text = document.body.innerText.replace(/\\d+/g, '#');
  let hash = 0; for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  const overlays = document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-slot=popover-content],[data-slot=tooltip-content],[data-open]:not([data-slot=tooltip-trigger])').length + [...document.querySelectorAll('select')].filter((el) => { try { return el.matches(':open'); } catch { return false; } }).length;
  const controls = [...document.querySelectorAll('input,select,textarea,[aria-pressed],[aria-checked],[aria-selected],[aria-expanded]')].map((el) => [el.value, el.checked, el.getAttribute('aria-pressed'), el.getAttribute('aria-checked'), el.getAttribute('aria-selected'), el.getAttribute('aria-expanded')].join()).join(';');
  for (let i = 0; i < controls.length; i++) hash = (hash * 31 + controls.charCodeAt(i)) | 0;
  return { url: location.pathname + location.search + location.hash, hash, nodes: document.querySelectorAll('body *').length, overlays, focus: document.activeElement?.getAttribute('data-audit-key') ?? document.activeElement?.tagName ?? '' };
})()`;
const STATE = (id) => `(() => { const el = document.querySelector('[data-audit-key="' + CSS.escape(${JSON.stringify(id)}) + '"]'); if (!el) return null; return ['aria-expanded','aria-pressed','aria-checked','aria-selected','data-state','data-checked','data-pressed','data-selected','data-active','checked','value'].map((a) => a + '=' + (a === 'checked' || a === 'value' ? el[a] : el.getAttribute(a))).join(';') + ';cls=' + el.className; })()`;
const POINT = (id) => `(() => { const el = document.querySelector('[data-audit-key="' + CSS.escape(${JSON.stringify(id)}) + '"]'); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); /* A link that wraps has a box whose middle can lie outside its words. */ const r = [...el.getClientRects()].find((box) => box.width > 2 && box.height > 2) ?? el.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const hit = document.elementFromPoint(x, y); const covered = !!hit && !el.contains(hit) && !hit.contains(el); return { x, y, covered, by: covered ? (hit.getAttribute('aria-label') || hit.innerText || hit.className || hit.tagName).toString().trim().slice(0, 60) : '', invalidForm: el.type === 'submit' && (el.form ?? document.getElementById(el.getAttribute('form') || ''))?.checkValidity?.() === false }; })()`;

// Where the popup a control opened sits relative to it: the popup must not cover the trigger and must stay inside the window.
// A native <select> list is measured through its options (the picker itself is a pseudo-element).
const POPUP = (id) => `(() => {
  const el = document.querySelector('[data-audit-key="' + CSS.escape(${JSON.stringify(id)}) + '"]');
  if (!el) return null;
  const t = el.getBoundingClientRect();
  const rects = [];
  let open = false; try { open = el.matches('select:open'); } catch {}
  if (open) {
    const options = [...el.querySelectorAll('option')].map((o) => o.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (options.length) rects.push({ kind: 'select list', left: Math.min(...options.map((r) => r.left)), right: Math.max(...options.map((r) => r.right)), top: Math.min(...options.map((r) => r.top)), bottom: Math.max(...options.map((r) => r.bottom)) });
  }
  const controls = el.getAttribute('aria-controls');
  const owned = controls ? document.getElementById(controls) : null;
  for (const popup of document.querySelectorAll('[role=menu],[role=listbox],[data-slot=popover-content],[data-slot=select-content],[data-slot=dropdown-menu-content],[data-slot=context-menu-content]')) {
    if (el.contains(popup) || popup.contains(el)) continue;
    if (owned && owned !== popup && !owned.contains(popup) && !popup.contains(owned)) continue;
    const r = popup.getBoundingClientRect();
    if (r.width && r.height && getComputedStyle(popup).visibility !== 'hidden') rects.push({ kind: popup.getAttribute('data-slot') || popup.getAttribute('role'), left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  const problems = [];
  for (const r of rects) {
    const overlapX = Math.min(r.right, t.right) - Math.max(r.left, t.left), overlapY = Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top);
    if (overlapX > 2 && overlapY > 2) problems.push(r.kind + ' covers its trigger (' + Math.round(overlapY) + ' px)');
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) problems.push(r.kind + ' reaches past the window edge');
  }
  return { measured: rects.length, problems };
})()`;


const results = [];
const layout = [];
const loadIssues = {};
let failed = false;
try {
  driver = await launchWorkspace({ project, shots: path.join(out, 'screenshots'), mainProcess: true });
  const { page } = driver;
  // Native dialogs are cancelled and nothing outside the window is opened. Asking for either is recorded as an effect.
  await driver.main(`(() => {
    const { dialog, shell, session, webContents } = require('electron');
    globalThis.__audit = [];
    // Nothing is saved to the Downloads folder: a download is cancelled and counts as the effect.
    for (const s of new Set([session.defaultSession, ...webContents.getAllWebContents().map((w) => w.session)])) s.on('will-download', (event, item) => { event.preventDefault(); globalThis.__audit.push('download ' + item.getFilename()); });
    for (const name of ['showOpenDialog', 'showSaveDialog', 'showMessageBox']) dialog[name] = async () => { globalThis.__audit.push('native dialog'); return { canceled: true, filePaths: [], response: 1, checkboxChecked: false }; };
    for (const name of ['openExternal', 'openPath', 'showItemInFolder', 'trashItem']) { try { shell[name] = async () => { globalThis.__audit.push('asked the system to open something'); return ''; }; } catch {} }
    return true;
  })()`);
  const native = () => driver.main('globalThis.__audit.splice(0)').catch(() => []);
  const size = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  let requests = [];
  let blocked = 0;
  await page.send('Network.enable');
  page.listeners.push({ method: 'Network.requestWillBeSent', handle: (p) => { if (!/\/_next\/|__nextjs|webpack|hot-update|favicon/.test(p.request.url)) requests.push(`${p.request.method} ${p.request.url.replace(BASE, '')}`); } });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*127.0.0.1:3456/api/*', requestStage: 'Request' }] });
  page.listeners.push({ method: 'Fetch.requestPaused', handle: ({ requestId, request }) => {
    let answer = fixture(request.method, request.url, request.postData);
    // The test SSH server runs as this user: its file view starts in the project folder, not in the home folder.
    if (request.url.endsWith('/api/remote/sftp') && request.postData?.includes('"list"')) {
      const list = JSON.parse(request.postData);
      if (!list.path?.startsWith(project)) { page.send('Fetch.continueRequest', { requestId, postData: Buffer.from(JSON.stringify({ ...list, path: project })).toString('base64') }).catch(() => {}); return; }
    }
    if (!answer) { page.send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
    if (answer === 'browse project') { page.send('Fetch.continueRequest', { requestId, url: `${BASE}/api/workspace/browse?path=${encodeURIComponent(project)}` }).catch(() => {}); return; }
    if (answer === 'own profiles') answer = [200, { profiles: profiles.map(({ password, privateKey, passphrase, ...profile }) => ({ ...profile, hasPassword: !!password, hasPrivateKey: !!privateKey || profile.kind === 'vps', hasPassphrase: !!passphrase })) }];
    const [status, body] = answer;
    if (status === 409 && !request.url.includes('/api/workspace/terminal/')) blocked += 1; // the terminal writes its errors in its own screen
    page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {});
  } });
  let chooser = false;
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
  page.listeners.push({ method: 'Page.fileChooserOpened', handle: () => { chooser = true; } });
  // Clipboard writes, downloads and new windows count as effects; they are recorded, not performed.
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__auditEffects = [];
    addEventListener('invalid', () => window.__auditEffects.push('refused by required fields (browser message)'), true);
    try { navigator.clipboard.writeText = () => { window.__auditEffects.push('clipboard'); return Promise.resolve(); }; } catch {}
    const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__auditEffects.push('download ' + this.download); return; } return click.call(this); };
    window.open = (url) => { window.__auditEffects.push('window.open ' + url); return null; };` });
  // Using a control may change saved UI state (the sidebar, recent requests). Every load starts from the state saved here.
  await page.evaluate(`(() => { const key = 'vibeforge-ui-storage'; const value = JSON.parse(localStorage.getItem(key)); value.state.activeProjectId = '${PROJECT}'; localStorage.setItem(key, JSON.stringify(value)); sessionStorage.setItem(key, JSON.stringify(value)); return true; })()`);
  const savedUi = await page.evaluate(`localStorage.getItem('vibeforge-ui-storage')`);
  let theme = 'dark';
  const settle = async () => {
    let last = '';
    for (let i = 0; i < 20; i++) {
      await delay(i < 2 ? 200 : 300);
      const now = await page.evaluate('document.body.innerText.length + ":" + document.querySelectorAll("*").length').catch(() => '');
      if (now === last && i >= 1) return;
      last = now;
    }
  };
  const load = async (route) => {
    await page.evaluate(`(() => { const value = ${JSON.stringify(savedUi)}; localStorage.clear(); localStorage.setItem('theme', ${JSON.stringify(theme)}); localStorage.setItem('vibeforge-ui-storage', value); sessionStorage.clear(); sessionStorage.setItem('vibeforge-ui-storage', value); return true; })()`).catch(() => {});
    await page.send('Page.navigate', { url: `${BASE}${route}` });
    await page.waitFor('document.readyState === "complete"', `${route} loaded`, 120000);
    await delay(700);
    await page.waitFor(`!/\\b(Loading|Reading|Checking|Connecting)\\b.*(…|\\.\\.\\.)/.test(document.querySelector('main')?.innerText ?? '')`, `${route} data`, 15000).catch(() => {});
    await settle();
  };
  const use = async (control) => {
    const point = await page.evaluate(POINT(control.id));
    if (!point || point.covered) return point;
    await driver.click(point);
    await delay(250);
    if (control.field && !control.readonly) {
      const type = control.role.split(':')[1];
      if (/^(date|time|datetime-local|month|week)$/.test(type ?? '')) { await driver.press('Escape').catch(() => {}); await driver.press('ArrowUp'); }
      else await page.send('Input.insertText', { text: type === 'number' ? '1' : 'a' });
    }
    const value = () => page.evaluate(STATE(control.id));
    if (control.role === 'select') { const first = await value(); await driver.press('ArrowDown'); await driver.press('Enter'); await delay(150); if (await value() === first) { await driver.click(point); await delay(150); await driver.press('ArrowUp'); await driver.press('Enter'); } }
    await settle();
    return point;
  };
  /** Opens a state: the page, then the clicks that lead to it. False when a step is no longer there. */
  const enter = async (route, steps) => {
    await load(route);
    for (const step of steps) {
      await page.evaluate(LIST);
      const point = await use(step).catch(() => null);
      if (!point || point.covered) return false;
    }
    return true;
  };
  // Visible feedback: a toast, an alert or an inline error. A change the server refused must produce one.
  const FEEDBACK = `(document.querySelector('[data-sonner-toaster]')?.innerText ?? '') + '|' + [...document.querySelectorAll('[role=alert],[role=status],[aria-invalid=true],[data-slot=form-message],.text-destructive')].filter((el) => el.getClientRects().length).map((el) => el.innerText || el.getAttribute('aria-invalid')).join('|')`;
  const IGNORED = (line) => line.startsWith('[HMR]') || line.includes('Blocked by the control audit') || /409 \(Conflict\)/.test(line);
  const shot = (name) => driver.screenshot(name.replace(/[^\w.-]+/g, '-').slice(0, 100)).catch(() => {});

  /** Uses one control and records what it observably did. Returns whether the view is unchanged. */
  const press = async (control, entry) => {
    let before = await page.evaluate(SIGNATURE);
    const stateBefore = await page.evaluate(STATE(control.id));
    const feedbackBefore = await page.evaluate(FEEDBACK).catch(() => '');
    requests = []; blocked = 0; chooser = false;
    const exceptions = page.exceptions.length, errors = page.consoleErrors.length;
    await native();
    await page.evaluate(`window.__auditEffects = []; window.__auditMutations = 0; window.__auditObserver?.disconnect(); window.__auditObserver = new MutationObserver((list) => { window.__auditMutations += list.length; }); window.__auditObserver.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); true`);
    let point = await use(control);
    if (point?.covered) { await delay(700); point = await use(control); }
    // Outside an open menu: the first click only closes the menu, as everywhere; the control is used after that.
    if (point?.covered && control.region !== 'overlay' && before.overlays) { await driver.press('Escape'); await delay(300); before = await page.evaluate(SIGNATURE); point = await use(control); }
    if (!point) { entry.outcome = 'gone'; return true; }
    if (point.covered) { entry.outcome = 'covered'; entry.coveredBy = point.by; await shot(`covered-${entry.route}-${control.label}`); return true; }
    const after = await page.evaluate(SIGNATURE).catch(() => null);
    const stateAfter = await page.evaluate(STATE(control.id)).catch(() => null);
    const extra = [...await page.evaluate('window.__auditEffects || []').catch(() => []), ...await native()];
    const mutations = await page.evaluate('window.__auditObserver?.disconnect(), window.__auditMutations || 0').catch(() => 0);
    const feedbackAfter = await page.evaluate(FEEDBACK).catch(() => '');
    const effects = [];
    if (!after) effects.push('page reloaded');
    else {
      if (after.url !== before.url) effects.push(`navigated to ${after.url}`);
      if (after.overlays > before.overlays) effects.push('opened an overlay');
      if (after.overlays < before.overlays) effects.push('closed an overlay');
      if (stateBefore !== null && stateAfter !== null && stateAfter !== stateBefore) effects.push('changed its state');
      if (after.hash !== before.hash || Math.abs(after.nodes - before.nodes) > 2) effects.push('changed the page');
      // Every click focuses what was clicked, which shows nothing.
      if (after.focus !== before.focus && (control.field || ![control.id, 'BODY', 'MAIN', 'DIV'].includes(after.focus))) effects.push('moved focus');
      // A spinner or a busy state that came and went still shows the click was handled.
      if (!effects.length && mutations > 2) effects.push('changed the page briefly');
    }
    const apiCalls = requests.filter((line) => line.includes('/api/'));
    if (apiCalls.length) effects.push(`requests: ${[...new Set(apiCalls)].slice(0, 3).join(', ')}`);
    if (chooser) effects.push('file chooser');
    // Empty required fields: the browser's own "Please fill out this field" bubble is outside the page and cannot be read.
    if (point.invalidForm && !apiCalls.length) effects.push('refused by required fields (browser message)');
    if (control.readonly) effects.push('read-only text');
    effects.push(...extra);
    entry.effects = effects;
    if (after && after.overlays > before.overlays) {
      const placement = await page.evaluate(POPUP(control.id)).catch(() => null);
      if (placement?.problems.length) { entry.popupProblems = placement.problems; await shot(`popup-${entry.route}-${control.label}`); }
    }
    entry.exceptions = page.exceptions.slice(exceptions);
    entry.consoleErrors = page.consoleErrors.slice(errors).filter((line) => !IGNORED(line));
    const silent = blocked > 0 && feedbackAfter === feedbackBefore && !!after && after.url === before.url;
    // An earlier press on this visit can have used up a limit, which disables the control and says why.
    if (!entry.exceptions.length && !silent && !effects.length && !control.selected) {
      if (control.field && before.focus === control.id) { entry.outcome = 'already selected'; return true; }
      const limit = await page.evaluate(`(() => { const el = document.querySelector('[data-audit-key="' + CSS.escape(${JSON.stringify(control.id)}) + '"]'); return el?.disabled ? el.title || '' : null; })()`);
      if (limit) { entry.outcome = 'disabled'; entry.reason = limit; return true; }
    }
    entry.outcome = entry.exceptions.length ? 'error' : silent ? 'silent failure' : effects.length ? 'works' : control.selected ? 'already selected' : 'no effect';
    if (silent || !effects.length || entry.exceptions.length) await shot(`${entry.outcome}-${entry.route}-${control.label}`);
    return !!after && after.url === before.url && after.hash === before.hash && after.overlays === before.overlays;
  };

  const usedShared = new Set();
  for (const route of routes) {
    const started = Date.now();
    const states = [{ steps: [], name: 'first view' }];
    const seen = new Set();
    const steps = (state) => state.steps.map((step) => step.label || step.role).join(' › ');
    for (let index = 0; index < states.length; index++) {
      const state = states[index];
      const exceptionsBefore = page.exceptions.length, errorsBefore = page.consoleErrors.length;
      theme = 'dark';
      await size(1440, 900);
      if (!await enter(route, state.steps)) { state.lost = true; continue; }
      if (!index) {
        loadIssues[route] = [...page.exceptions.slice(exceptionsBefore), ...page.consoleErrors.slice(errorsBefore).filter((line) => !IGNORED(line))];
      }
      const controls = await page.evaluate(LIST);
      // The state in both themes and sizes, switched live as the user would; the walk goes on in the dark at 1440x900.
      const open = (await page.evaluate(SIGNATURE)).overlays;
      for (const [mode, width, height] of [...COMBOS.slice(1), COMBOS[0]]) {
        await size(width, height);
        if (mode !== theme) { theme = mode; await page.evaluate(`localStorage.setItem('theme', ${JSON.stringify(mode)}); dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: ${JSON.stringify(mode)} })); true`); }
        await delay(450);
        await page.waitFor(`document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)`, 'transitions', 3000).catch(() => {});
        // A popup that closes when the window changes size is measured only as it was opened.
        if ((await page.evaluate(SIGNATURE)).overlays < open) continue;
        const { findings } = await page.evaluate(layoutFindings);
        const name = `${route.slice(1)}-${String(index).padStart(2, '0')}-${mode}-${width}`;
        await shot(name);
        for (const finding of findings) layout.push({ route, state: steps(state), mode, width, screenshot: name, ...finding });
      }
      if (open && !await page.evaluate(`(${SIGNATURE}).overlays`)) { if (!await enter(route, state.steps)) { state.lost = true; continue; } }
      await page.evaluate(LIST);
      if (process.env.VF_VERBOSE) console.log(`  ${route} ${index}/${states.length} [${steps(state)}] ${controls.length} controls`);
      const alike = {};
      // Controls that close or hide part of the view go last, so they cannot hide the ones still to be used.
      const hides = (control) => /\b(close|collapse|hide|minimi[sz]e|dismiss|cancel)\b/i.test(control.label);
      const own = [];
      for (const control of controls) {
        const key = control.region === 'page' || control.region === 'overlay' ? control.id : `shared|${control.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (key.startsWith('shared')) { if (usedShared.has(control.id)) continue; usedShared.add(control.id); }
        const entry = { route, state: steps(state), ...control };
        results.push(entry);
        if (!control.label) entry.unnamed = true;
        if (control.disabled) { entry.outcome = 'disabled'; continue; }
        if (control.external) { entry.outcome = 'skipped'; entry.why = `external link ${control.href}`; continue; }
        if (RISKY.test(control.label) && !harmless(entry)) { entry.outcome = 'skipped'; entry.why = 'deletes, sends, installs, starts or changes something real'; continue; }
        if (!control.label) { entry.outcome = 'skipped'; entry.why = 'no name, so it cannot be judged safe'; continue; }
        alike[control.kind] = (alike[control.kind] ?? 0) + 1;
        if (alike[control.kind] > (control.href ? 30 : MAX_ALIKE)) { entry.outcome = 'alike'; continue; }
        own.push({ control, entry });
      }
      if (layoutOnly) continue;
      own.sort((a, b) => Number(hides(a.control)) - Number(hides(b.control)));
      const known = new Set(controls.map((control) => control.id));
      let clean = true;
      for (const { control, entry } of own) {
        if (!clean) {
          if (!await enter(route, state.steps)) { entry.outcome = 'gone'; continue; }
          await page.evaluate(LIST);
        }
        clean = await press(control, entry).catch((error) => { entry.outcome = 'error'; entry.exceptions = [error.message]; return false; });
        if (clean || entry.effects?.some((effect) => effect.startsWith('navigated to') && !effect.includes(route))) continue;
        // New controls: a state of its own, unless the same set was already found another way.
        const next = await page.evaluate(LIST).catch(() => []);
        const fresh = next.filter((c) => !known.has(c.id) && !seen.has(c.id) && (c.region === 'page' || c.region === 'overlay'));
        const identity = createHash('sha1').update(fresh.map((c) => c.role + c.label).sort().join()).digest('hex');
        if (!fresh.length || states.some((other) => other.identity === identity) || control.field || state.steps.length >= 4) continue;
        if (states.length >= MAX_STATES) { state.capped = true; continue; }
        states.push({ steps: [...state.steps, control], identity });
      }
    }
    const list = results.filter((entry) => entry.route === route);
    const count = (outcome) => list.filter((entry) => entry.outcome === outcome).length;
    const lost = states.filter((state) => state.lost).length;
    console.log(`${route}: ${list.length} controls in ${states.length} states${lost ? ` (${lost} not reached again)` : ''}${states.some((s) => s.capped) ? ' (state limit reached)' : ''}; works ${count('works')}, already selected ${count('already selected')}, alike ${count('alike')}, skipped ${count('skipped')}, disabled ${count('disabled')}, gone ${count('gone')}; layout findings ${layout.filter((f) => f.route === route).length}; ${Math.round((Date.now() - started) / 1000)} s`);
    await fs.writeFile(path.join(out, 'report.json'), JSON.stringify({ loadIssues, results, layout }, null, 1));
  }
} finally { await cleanup(); }

// ---------- findings ----------
const findings = [];
for (const [route, issues] of Object.entries(loadIssues)) for (const issue of issues) findings.push(`${route} · error while loading · ${issue.slice(0, 220)}`);
for (const entry of results) {
  const where = `${entry.route}${entry.state ? ` [${entry.state}]` : ''} · `;
  const what = `${entry.role} "${entry.label}"`;
  if (entry.unnamed) findings.push(`${where}no accessible name · ${entry.html}`);
  if (entry.outcome === 'disabled' && !entry.reason && !/^(option|menuitem)/.test(entry.role)) findings.push(`${where}disabled without a visible reason · ${what}`);
  if (['no effect', 'error', 'silent failure', 'covered'].includes(entry.outcome)) findings.push(`${where}${entry.outcome} · ${what}${entry.coveredBy ? ` by "${entry.coveredBy}"` : ''}${entry.exceptions?.length ? ` · ${entry.exceptions[0].slice(0, 160)}` : ''}`);
  if (entry.popupProblems?.length) findings.push(`${where}popup · ${what}: ${entry.popupProblems.join('; ')}`);
  if (entry.consoleErrors?.length) findings.push(`${where}console error · ${what}: ${entry.consoleErrors[0].slice(0, 200)}`);
}
const distinct = new Map();
for (const item of layout) {
  const key = `${item.route} · ${item.kind} · ${item.a} "${item.aText}"${item.b ? ` <> ${item.b} "${item.bText ?? ''}"` : ''}`;
  distinct.set(key, { ...item, times: (distinct.get(key)?.times ?? 0) + 1 });
}
for (const [key, item] of distinct) findings.push(`${key} · ${item.area ?? item.detail ?? ''} · ${item.times}×, e.g. ${item.screenshot}`);
failed = findings.length > 0;
const skippedControls = [...new Set(results.filter((entry) => entry.outcome === 'skipped').map((entry) => `${entry.route}${entry.state ? ` [${entry.state}]` : ''} · ${entry.role} "${entry.label}"${entry.external ? ` (${entry.why})` : ''}`))];
await fs.writeFile(path.join(out, 'findings.txt'), findings.join('\n') + '\n');
await fs.writeFile(path.join(out, 'not-used.txt'), skippedControls.join('\n') + '\n');
for (const line of findings) console.log(`- ${line}`);
console.log(`\n${results.length} controls on ${routes.length} pages, ${skippedControls.length} never used, ${findings.length} findings. ${out}`);
process.exit(failed ? 1 : 0);
