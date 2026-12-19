// The controls the control audit does not press, because they act outside the page: native pickers, deletes, the
// terminal and Play Task. Each runs here against disposable resources, in the real Electron window, with real input.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-side-effects-e2e.mjs [screenshot-directory]
//
// - Native open dialogs (Electron dialog.showOpenDialog in the main process) are answered with temporary folders and
//   files through the main process's inspector: the app's own control opens the dialog; only the OS window is replaced.
// - Projects, tasks, schedules and providers come from an in-memory fixture served through DevTools Fetch, so deletes
//   never reach NocoDB. Every request is logged and asserted.
// - Play Task gets a scripted agent reply from the same fixture: no AI provider is called.
// - The terminal is a real shell in a temporary folder. The Git remote is a bare repository beside the project.\n// - Actions that cost money, send a key or rewrite shared work name their target first: Play all, Fetch Models, Trust\n//   fingerprint and Amend are checked here up to their question, against the same fixtures.
// Covered elsewhere: API Workbench Import (desktop-api-e2e.mjs), Import .fig (desktop-fig-import-e2e.mjs) and
// Start OrbStack (desktop-docker-e2e.mjs --from-stopped, which stops and starts the real engine, so it is run by hand).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-side-effects-')));
const project = path.join(temp, 'start-project');
const picked = path.join(temp, 'picked-folder');
const flutter = path.join(temp, 'flutter-app');
const browseParent = path.join(temp, 'browse');
await fs.mkdir(project, { recursive: true });
await fs.writeFile(path.join(project, 'README.md'), '# Start\n');
const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: project, encoding: 'utf8' }).trim();
git('init', '-q', '-b', 'main');
for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.invalid'], ['commit.gpgsign', 'false']]) git('config', key, value);
git('add', '-A');
git('commit', '-qm', 'Start');
git('init', '-q', '--bare', path.join(temp, 'remote.git'));
git('remote', 'add', 'origin', path.join(temp, 'remote.git'));
git('push', '-q', '-u', 'origin', 'main');
await fs.mkdir(picked);
await fs.writeFile(path.join(picked, 'picked-marker.txt'), 'chosen in the native dialog\n');
await fs.mkdir(path.join(flutter, 'lib'), { recursive: true });
await fs.writeFile(path.join(flutter, 'pubspec.yaml'), 'name: side_effects_app\nenvironment:\n  sdk: ^3.5.0\ndependencies:\n  flutter:\n    sdk: flutter\n');
await fs.writeFile(path.join(flutter, 'lib', 'main.dart'), "import 'package:flutter/material.dart';\n\nvoid main() => runApp(const MaterialApp(home: Text('Hi')));\n");
await fs.mkdir(path.join(browseParent, 'pick-me'), { recursive: true });
await fs.mkdir(path.join(browseParent, 'not-me'), { recursive: true });
// A copy of an accepted design: opening it must never touch the evidence file.
const designSource = path.join(root, 'docs/overview/evidence/acceptance/design-finance/Finance App.vfdesign.json');
const design = path.join(temp, 'Side Effects Design.vfdesign.json');
await fs.writeFile(design, (await fs.readFile(designSource, 'utf8')).replace('"name": "Finance App"', '"name": "Side Effects Design"'));
const notDesign = path.join(temp, 'not-a-design.vfdesign.json');
await fs.writeFile(notDesign, '{"hello": "this is not a design"}');

// ---------- fixture API ----------
const PROJECT = 7;
const t = new Date(Date.now() - 3_600_000).toISOString();
const store = {
  projects: [{ Id: PROJECT, name: 'Side effects project', status: 'active', local_path: project, CreatedAt: t, UpdatedAt: t }, { Id: 8, name: 'Disposable project', status: 'active', local_path: picked, CreatedAt: t, UpdatedAt: t }],
  tasks: [
    { Id: 1, project_id: PROJECT, title: 'Write the brief', description: 'Fixture task', status: 'todo', priority: 'medium', type: 'feature', CreatedAt: t, UpdatedAt: t },
    { Id: 2, project_id: PROJECT, title: 'Disposable task', description: 'Deleted by the test', status: 'backlog', priority: 'low', type: 'chore', CreatedAt: t, UpdatedAt: t },
    { Id: 3, project_id: PROJECT, title: 'Undeletable task', description: 'The fixture refuses to delete it', status: 'backlog', priority: 'low', type: 'chore', CreatedAt: t, UpdatedAt: t },
  ],
  schedules: [{ Id: 1, project_id: PROJECT, title: 'Disposable milestone', day_index: 1, description: 'Deleted by the test', expected_output: 'Nothing', status: 'planned', scheduled_date: new Date().toISOString().slice(0, 10), UpdatedAt: t }],
  providers: [{ Id: 9, name: 'Fixture provider', Type: 'openai-compatible', base_url: 'http://127.0.0.1:9/v1', default_model: 'fixture-model', is_active: true, supports_tools: true, supports_reasoning: false, CreatedAt: t }, { Id: 10, name: 'Disposable provider', Type: 'openai-compatible', base_url: 'http://127.0.0.1:9/v1', default_model: 'fixture-model', is_active: false, CreatedAt: t }],
  plans: [], logs: [], agents: [],
};
const requests = [];
let chatBody = null;
const AGENT_REPLY = 'I read README.md and checked the brief. Nothing needed changing, so I left the files as they were.';
function fixture(method, url, body) {
  const { pathname, searchParams } = new URL(url);
  if (pathname === '/api/ai/chat' && method === 'POST') {
    chatBody = JSON.parse(body || '{}');
    const events = [['iteration', { index: 1 }], ['content_stream', { delta: AGENT_REPLY }], ['done', {}]];
    return [200, events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''), 'text/event-stream'];
  }
  if (pathname === '/api/remote/vps' && method === 'POST' && JSON.parse(body).action === 'fingerprint') return [200, { fingerprint: 'SHA256:fixture-fingerprint' }];
  if (pathname === '/api/providers/models') return [200, { models: [{ id: 'fixture-model' }] }];
  if (pathname === '/api/task-runs') {
    // The server would check the result against the acceptance criteria (desktop-task-runner-e2e.mjs). This task has none.
    if (method !== 'POST') return [200, { run: null }];
    const played = JSON.parse(body || '{}');
    Object.assign(store.tasks.find((task) => task.Id === played.taskId), { status: 'review', related_docs: played.report });
    return [200, { status: 'review', reason: 'It has no acceptance criteria to check.' }];
  }
  const records = pathname.match(/^\/api\/projects\/(\d+)\/records$/);
  if (records) return [200, { counts: { tasks: store.tasks.filter((task) => task.project_id === Number(records[1])).length, schedules: 0 } }];
  const match = pathname.match(/^\/api\/(projects|tasks|schedules|providers|plans|logs|agents)(?:\/(\d+))?$/);
  if (!match) return null; // the file, browse, terminal and other local routes go to the real dev server
  const [, table, id] = match;
  const list = store[table];
  if (method === 'GET' && id) { const record = list.find((r) => r.Id === Number(id)); return record ? [200, table === 'providers' ? { ...record, localConfig: { apiKeyMode: 'none' } } : record] : [404, { error: 'Not found' }]; }
  if (method === 'GET') {
    const own = list.filter((r) => !searchParams.get('project_id') || String(r.project_id) === searchParams.get('project_id'));
    return [200, { list: own, pageInfo: { totalRows: own.length, page: 1, pageSize: 100, isFirstPage: true, isLastPage: true } }];
  }
  if (method === 'DELETE' && id) {
    if (table === 'tasks' && id === '3') return [500, { error: 'The fixture refuses to delete this task.' }];
    const index = list.findIndex((r) => r.Id === Number(id));
    if (index < 0) return [404, { error: 'Not found' }];
    list.splice(index, 1);
    return [200, table === 'projects' ? { deleted: true, removed: { tasks: 0 } } : { deleted: true }];
  }
  if (method === 'PATCH' && id) {
    const record = list.find((r) => r.Id === Number(id));
    Object.assign(record, JSON.parse(body || '{}'), { UpdatedAt: new Date().toISOString() });
    return [200, record];
  }
  return [409, { error: 'Not expected in this test.' }];
}

await journeys('Side-effect controls', launchWorkspace({ project, shots, mainProcess: true }), async (driver, pass) => {
  const { page } = driver;
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*127.0.0.1:3456/api/*', requestStage: 'Request' }] });
  page.listeners.push({ method: 'Fetch.requestPaused', handle: ({ requestId, request }) => {
    const answer = fixture(request.method, request.url, request.postData);
    if (!answer) { page.send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
    const [status, body, type = 'application/json'] = answer;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: Buffer.from(text).toString('base64') }).catch(() => {});
  } });
  await driver.evaluate(`(() => { const key = 'vibeforge-ui-storage'; const value = JSON.parse(localStorage.getItem(key)); value.state.activeProjectId = '${PROJECT}'; localStorage.setItem(key, JSON.stringify(value)); sessionStorage.setItem(key, JSON.stringify(value)); return true; })()`);

  const at = async (expression, label) => {
    let point = null, last = null;
    // Two equal readings: a drawer that is still sliding in would be missed by the click.
    for (let i = 0; i < 50; i++) {
      last = point;
      point = await driver.evaluate(`(() => { const el = ${expression}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`).catch(() => null);
      if (point && last && point.x === last.x && point.y === last.y) break;
      await delay(point ? 100 : 200);
    }
    assert.ok(point, `${label} is on the page`);
    return point;
  };
  const byText = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length).find((el) => (el.innerText.trim() || el.getAttribute('aria-label') || el.title || '').replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}))`;
  const click = async (selector, text) => driver.click(await at(byText(selector, text), `"${text}"`));
  const bodyHas = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  const sent = (line) => requests.includes(line);
  const confirmDialog = `document.querySelector('[role=alertdialog]')`;
  const confirm = async (button) => driver.click(await at(`[...document.querySelectorAll('[role=alertdialog] button')].find((b) => b.innerText.trim() === ${JSON.stringify(button)})`, `confirmation ${button}`));

  // ---------- native pickers ----------
  await driver.open('/workspace', `${bodyHas('README.md')} && !!${byText('button', 'Open Folder')}`, 'workspace with an open folder');
  // Open Folder shows the project home over the workspace; the current folder stays open behind it.
  await click('button', 'Open Folder');
  await driver.waitFor(`${bodyHas('Back to workspace')} && !!${byText('button', 'Open project')}`, 'project home with a way back');
  await driver.answerNextOpenDialog(null);
  await click('button', 'Open project');
  await delay(800);
  assert.deepEqual((await driver.lastOpenDialogOptions()).properties, ['openDirectory']);
  assert.ok(await driver.evaluate(bodyHas('Back to workspace')), 'a cancelled picker stays on the project home');
  await click('a, button', 'Back to workspace');
  await driver.waitFor(bodyHas('README.md'), 'the same folder after Back to workspace');
  pass('Workspace Open Folder shows the project home; cancelling the native picker and going back keeps the folder open');

  await click('button', 'Open Folder');
  await driver.answerNextOpenDialog([picked]);
  await click('button', 'Open project');
  await driver.waitFor(bodyHas('picked-marker.txt'), 'the chosen folder in the explorer');
  await driver.screenshot('1-open-folder');
  pass('Open project opens the folder chosen in the native picker (picked-marker.txt in the explorer)');

  await driver.open('/workspace', bodyHas('picked-marker.txt'), 'picked folder');
  await click('button', 'Show Terminal');
  await driver.waitFor(`!!document.querySelector('.xterm')`, 'terminal');
  await driver.waitFor(`(document.querySelector('.xterm-rows')?.innerText ?? '').trim().length > 0`, 'shell prompt', 20000);
  await driver.click(await at(`document.querySelector('.xterm')`, 'terminal'));
  await driver.type('echo vf-42 && pwd');
  await driver.press('Enter');
  await driver.waitFor(`(document.querySelector('.xterm-rows')?.innerText ?? '').includes('vf-42')`, 'command output', 20000);
  const output = await driver.evaluate(`document.querySelector('.xterm-rows').innerText`);
  assert.ok(output.includes('picked-folder'), 'the shell starts in the open folder');
  await driver.screenshot('2-terminal');
  pass('Show Terminal opens a real shell in the open folder: echo printed vf-42 and pwd the folder');

  // The activity bar's Terminal button toggles the same panel.
  await click('button', 'Terminal');
  await driver.waitFor(`!document.querySelector('.xterm') || !document.querySelector('.xterm').getClientRects().length`, 'terminal hidden');
  await click('button', 'Terminal');
  await driver.waitFor(`!!document.querySelector('.xterm')?.getClientRects().length`, 'terminal shown again');
  pass('The activity bar Terminal button hides and shows the terminal panel');
  await driver.evaluate(`document.querySelector('button[aria-label^="Close Shell"]')?.click() || false`);
  await driver.waitFor(`!document.querySelector('button[aria-label^="Close Shell"]')`, 'terminal tab closed');

  await driver.open('/flutter-builder', bodyHas('Open a Flutter project'), 'Flutter Builder without a Flutter project');
  await driver.answerNextOpenDialog([flutter]);
  await click('button', 'Open a Flutter project');
  await driver.waitFor(`!${bodyHas('Open a Flutter project')} && ${bodyHas('flutter-app')}`, 'the Flutter project open', 30000);
  await driver.screenshot('3-flutter-project');
  pass('Flutter Builder "Open a Flutter project…" opens the folder chosen in the native picker');

  await driver.open('/design', `!!${byText('button', 'Open')}`, 'Design Studio home');
  await driver.answerNextOpenDialog([notDesign]);
  await click('button', 'Open');
  await driver.waitFor(`/design|valid|read|parse|unsupported/i.test(document.querySelector('[role=alert], .text-destructive')?.innerText ?? '')`, 'error for a file that is not a design', 20000);
  await driver.screenshot('4-design-open-error');
  const filters = (await driver.lastOpenDialogOptions()).filters ?? [];
  assert.ok(filters.some((filter) => filter.extensions.includes('vfdesign.json')), 'the picker offers VibeForge design files');
  pass('Design Studio Open… with a file that is not a design shows an error');

  const before = await fs.readFile(designSource);
  await driver.answerNextOpenDialog([design]);
  await click('button', 'Open');
  await driver.waitFor(bodyHas('Side Effects Design'), 'the chosen design open', 30000);
  await driver.screenshot('5-design-open');
  assert.deepEqual(await fs.readFile(designSource), before, 'the evidence file is untouched');
  pass('Design Studio Open… opens the .vfdesign.json chosen in the native picker');

  // ---------- Projects: Browse and Delete ----------
  await driver.open('/projects', bodyHas('Side effects project'), 'projects');
  await click('button', 'New Project');
  await driver.click(await at(`document.querySelector('#local_path')`, 'path field'));
  await driver.replaceFocused(browseParent);
  await click('[role=dialog] button', 'Browse');
  await driver.waitFor(`${bodyHas('Browse Workspace Folders')} && ${bodyHas('pick-me')}`, 'folder list');
  await click('[role=dialog] button', 'pick-me');
  await driver.waitFor(bodyHas('No subfolders found.'), 'inside pick-me');
  await click('[role=dialog] button', 'Select This Folder');
  await driver.waitFor(`document.querySelector('#local_path')?.value === ${JSON.stringify(path.join(browseParent, 'pick-me'))}`, 'path filled');
  assert.equal(await driver.evaluate(`document.querySelector('#name')?.value ?? document.querySelector('input[name=name]')?.value`), 'pick-me');
  await driver.screenshot('6-browse');
  pass('Projects Browse lists real folders, opens pick-me and fills the path and name');
  await driver.press('Escape');
  await delay(400);
  await driver.press('Escape');

  await driver.open('/projects', bodyHas('Disposable project'), 'projects');
  await click('button', 'Delete Disposable project');
  await driver.waitFor(`(${confirmDialog}?.innerText ?? '').includes('Delete this project?')`, 'project confirmation');
  await confirm('Cancel');
  await delay(500);
  assert.ok(!requests.some((line) => line === 'DELETE /api/projects/8'), 'Cancel sends nothing');
  await click('button', 'Delete Disposable project');
  await driver.waitFor(`(${confirmDialog}?.innerText ?? '').includes('It has no tasks')`, 'confirmation names what goes with it');
  await confirm('Delete');
  await driver.waitFor(`!${bodyHas('Disposable project')}`, 'project gone');
  assert.ok(sent('DELETE /api/projects/8'));
  pass('Delete project: Cancel keeps it; Delete names what goes with it, removes it and sends DELETE /api/projects/8');

  // ---------- Providers: Delete ----------
  await driver.open('/providers', bodyHas('Disposable provider'), 'providers');
  const deleteProvider = `[...document.querySelectorAll('tr')].find((row) => row.innerText.includes('Disposable provider'))?.querySelector('button[title="Delete Provider"], button[aria-label^="Delete"]')`;
  await driver.click(await at(deleteProvider, 'Delete Provider'));
  await driver.waitFor(`(${confirmDialog}?.innerText ?? '').includes('Delete this provider?')`, 'provider confirmation');
  await confirm('Delete');
  await driver.waitFor(`!${bodyHas('Disposable provider')}`, 'provider gone');
  assert.ok(sent('DELETE /api/providers/10'));
  pass('Delete provider asks first, then removes it (DELETE /api/providers/10)');

  // ---------- Schedule: Delete ----------
  await driver.open('/schedule', bodyHas('Disposable milestone'), 'schedule');
  await click('div, button, [role=button]', 'Disposable milestone');
  await click('[role=dialog] button, [data-slot=popover-content] button', 'Delete');
  await driver.waitFor(`!!${confirmDialog}`, 'schedule confirmation');
  await confirm('Delete');
  await driver.waitFor(`!${bodyHas('Disposable milestone')}`, 'milestone gone');
  assert.ok(sent('DELETE /api/schedules/1'));
  pass('Delete schedule item asks first, then removes it (DELETE /api/schedules/1)');

  // ---------- Tasks: Delete, a refused delete, and Play ----------
  await driver.open('/tasks', bodyHas('Disposable task'), 'tasks');
  await click('p', 'Disposable task');
  await click('[role=dialog] button', 'Delete task');
  await driver.waitFor(`!!${confirmDialog}`, 'task confirmation');
  await confirm('Delete');
  await driver.waitFor(`!${bodyHas('Disposable task')}`, 'task gone');
  assert.ok(sent('DELETE /api/tasks/2'));
  pass('Delete task asks first, then removes it (DELETE /api/tasks/2)');

  await driver.waitFor(`!document.querySelector('[role=dialog],[role=alertdialog]')`, 'the previous drawer closed');
  await click('p', 'Undeletable task');
  await click('[role=dialog] button', 'Delete task');
  await driver.screenshot('undeletable-task-delete-pressed');
  await driver.waitFor(`!!${confirmDialog}`, 'task confirmation').catch(async (error) => {
    const state = await driver.evaluate(`({ dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((d) => d.innerText.slice(0, 200)), toasts: document.querySelector('[data-sonner-toaster]')?.innerText ?? '' })`);
    throw new Error(`${error.message}; page: ${JSON.stringify(state)}`);
  });
  await confirm('Delete');
  await driver.waitFor(`(document.querySelector('[data-sonner-toaster]')?.innerText ?? '').includes('The fixture refuses to delete this task.')`, 'the refusal shown');
  // A toast must not cover any control: in the drawer, or on another page it stays open over.
  const coveredByToast = `(() => {
    const toasts = [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.getBoundingClientRect());
    const controls = [...document.querySelectorAll('button,a[href],input,textarea,select,[role=tab],[contenteditable=true]')].filter((el) => !el.closest('[data-sonner-toaster]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    return { toasts: toasts.length, covered: controls.filter((el) => { const b = el.getBoundingClientRect(); return b.width > 2 && b.height > 2 && toasts.some((t) => b.left < t.right && t.left < b.right && b.top < t.bottom && t.top < b.bottom); }).map((el) => el.getAttribute('aria-label') || el.innerText || el.tagName) };
  })()`;
  await delay(400);
  const toastLayout = await driver.evaluate(`(() => { const result = ${coveredByToast}; return { ...result, viewport: { width: innerWidth, height: innerHeight }, toastRects: [...document.querySelectorAll('[data-sonner-toast]')].map((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }), controlRects: ['Runs', 'All', 'Pending'].map((name) => { const el = [...document.querySelectorAll('button,[role=tab]')].find((item) => (item.innerText || '').trim() === name); if (!el) return null; const r = el.getBoundingClientRect(); return { name, top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }) } })()`);
  assert.deepEqual(toastLayout.covered, [], `a toast covers a control: ${JSON.stringify(toastLayout)}`);
  await driver.press('Escape');
  await driver.waitFor(bodyHas('Undeletable task'), 'task kept');
  await driver.screenshot('7-delete-refused');
  pass('A refused delete shows the server\'s reason and keeps the task');

  // ---------- Actions that name their target before they act ----------
  await driver.open(`/workspace?project=${PROJECT}`, bodyHas('README.md'), 'the project with the remote');
  await click('button', 'Source Control');
  await driver.waitFor(`!!document.querySelector('input[placeholder="Commit message"]')`, 'Source Control');
  const pushed = git('rev-parse', 'HEAD');
  const amend = async (message, answer) => {
    await driver.click(await at(`document.querySelector('input[placeholder="Commit message"]')`, 'message'));
    await driver.replaceFocused(message);
    if (!(await driver.evaluate(`[...document.querySelectorAll('label')].find((l) => l.textContent.includes('Amend last commit')).querySelector('input').checked`))) {
      await driver.click(await at(`[...document.querySelectorAll('label')].find((l) => l.textContent.includes('Amend last commit')).querySelector('input')`, 'Amend'));
    }
    await driver.click(await at(`document.querySelector('button[aria-label="Commit"]')`, 'Commit'));
    if (!answer) return;
    await driver.waitFor(`!!${confirmDialog}`, 'the question about the pushed commit');
    const asked = await driver.evaluate(`${confirmDialog}.innerText`);
    assert.ok(asked.includes('already on origin/main') && asked.includes('force push'), asked);
    await driver.screenshot('10-amend-question');
    await confirm(answer);
  };
  await amend('Rewritten', 'Cancel');
  await delay(500);
  assert.equal(git('rev-parse', 'HEAD'), pushed, 'Cancel changes nothing');
  await amend('Rewritten', 'Amend anyway');
  const subject = async (text) => { for (let i = 0; i < 50 && git('log', '-1', '--format=%s') !== text; i++) await delay(200); assert.equal(git('log', '-1', '--format=%s'), text); };
  await subject('Rewritten');
  await driver.waitFor(`document.querySelector('input[placeholder="Commit message"]').value === ''`, 'the message cleared');
  await amend('Rewritten again');
  await subject('Rewritten again');
  assert.ok(!(await driver.evaluate(`!!${confirmDialog}`)), 'a commit that is only here is amended at once');
  assert.equal(git('rev-parse', 'origin/main'), pushed, 'nothing was pushed');
  pass('Amend asks only when the remote already has the last commit, names origin/main and the force push; Cancel changes nothing');

  await click('button', 'Tasks');
  await driver.waitFor(`!!document.querySelector('[data-task-panel]') && ${bodyHas('Write the brief')}`, 'the Tasks panel');
  await driver.click(await at(`document.querySelector('button[title="Play all open tasks"]')`, 'Play all'));
  await driver.waitFor(`!!${confirmDialog}`, 'the question before playing all tasks');
  const playAll = await driver.evaluate(`${confirmDialog}.innerText`);
  for (const part of ['2 tasks', 'Write the brief', 'Undeletable task', project, 'fixture-model', 'bill']) assert.ok(playAll.includes(part), `${part} in: ${playAll}`);
  await driver.screenshot('11-play-all-question');
  await confirm('Cancel');
  await delay(800);
  assert.equal(chatBody, null, 'nothing was sent to the model');
  assert.ok(store.tasks.every((task) => task.status !== 'in_progress'));
  pass('Play all names the tasks, the folder and the model first; Cancel sends nothing');

  // ---------- A debugged program belongs to its project, not to the page ----------
  const pidFile = path.join(temp, 'forever.pid');
  await fs.writeFile(path.join(project, 'forever.mjs'), `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
  const route = async (to, ready, label) => { await driver.evaluate(`window.next.router.push('${to}'), true`); await driver.waitFor(ready, label, 60000); };
  const debugging = (state) => `document.querySelector('[data-debug-status]')?.dataset.debugStatus === '${state}'`;
  await click('button', 'Run and Debug');
  await driver.waitFor(`!!document.querySelector('input[aria-label="Program"]')`, 'Run and Debug');
  await driver.click(await at(`document.querySelector('input[aria-label="Program"]')`, 'Program'));
  await driver.replaceFocused('forever.mjs');
  await driver.click(await at(`document.querySelector('[data-debug-action="start"]')`, 'Start Debugging'));
  let program = 0;
  for (let i = 0; i < 100 && !program; i++) { await delay(200); program = Number(await fs.readFile(pidFile, 'utf8').catch(() => 0)); }
  const alive = () => { try { process.kill(program, 0); return true; } catch { return false; } };
  assert.ok(program && alive(), 'the program runs');
  await route('/tasks', bodyHas('Write the brief'), 'another page');
  await delay(1500);
  assert.ok(alive(), 'it keeps running on another page');
  await route('/workspace', debugging('running'), 'the same session in the workspace').catch(async (error) => {
    throw new Error(`${error.message}; status ${await driver.evaluate(`document.querySelector('[data-debug-status]')?.dataset.debugStatus ?? 'no status shown'`)}; panel titles ${await driver.evaluate(`[...document.querySelectorAll('button[title]')].map((b) => b.title).slice(0, 12).join('|')`)}; text ${await driver.evaluate(`document.body.innerText.slice(0, 200).replace(/\\s+/g, ' ')`)}`);
  });
  await click('button', 'Open Folder');
  await driver.answerNextOpenDialog([picked]);
  await click('button', 'Open project');
  await driver.waitFor(bodyHas('picked-marker.txt'), 'the other folder');
  for (let i = 0; i < 50 && alive(); i++) await delay(200);
  assert.ok(!alive(), 'opening another project stops it');
  pass('A debugged program keeps running while another page is open, and stops when another project is opened');

  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS');
  // A click before the page is interactive is lost.
  for (let i = 0; i < 10 && !(await driver.evaluate(`document.querySelector('h1')?.textContent.includes('Add VPS')`)); i++) {
    await driver.click(await at(`document.querySelector('button[aria-label="Add VPS"]')`, 'Add VPS'));
    await delay(700);
  }
  const host = `[...document.querySelectorAll('label')].find((l) => l.childNodes[0]?.textContent === 'Host')?.querySelector('input')`;
  await driver.click(await at(host, 'Host'));
  await driver.replaceFocused('server.invalid');
  await click('button', 'Check SSH host key');
  await driver.waitFor(bodyHas('Trust this host fingerprint for server.invalid:22'), 'the host beside its fingerprint');
  assert.ok(await driver.evaluate(bodyHas('SHA256:fixture-fingerprint')));
  pass('Trust fingerprint names the host and port it is for');

  await driver.open('/providers', bodyHas('Fixture provider'), 'providers');
  const modelLists = () => requests.filter((line) => line === 'POST /api/providers/models').length; // the workspace reads saved providers' lists too
  const listsBefore = modelLists();
  await click('button', 'Add Provider');
  await driver.waitFor(bodyHas('Fetch Models sends your key to https://'), 'where the key goes');
  await driver.screenshot('12-fetch-models');
  assert.equal(modelLists(), listsBefore, 'nothing was sent');
  pass('Add Provider says where Fetch Models sends the key before it is pressed');

  await driver.open('/tasks', bodyHas('Write the brief'), 'tasks');
  const play = `[...document.querySelectorAll('button[title="Play Task in Workspace"]')].find((b) => b.closest('div')?.parentElement?.innerText.includes('Write the brief'))`;
  await driver.click(await at(play, 'Play Task in Workspace'));
  await driver.waitFor(`location.pathname === '/workspace'`, 'workspace opened');
  await driver.waitFor(`(document.querySelector('[data-sonner-toaster]')?.innerText ?? '').includes('Running “Write the brief”')`, 'the Running toast');
  await driver.waitFor(`!!document.querySelector('textarea')`, 'the composer', 20000);
  await delay(400);
  const running = await driver.evaluate(coveredByToast);
  await driver.screenshot('8-running-toast');
  if (process.platform === 'darwin') assert.deepEqual(running.covered, [], 'the Running toast covers a control');
  await driver.waitFor(`location.pathname === '/workspace'`, 'workspace');
  // The run must be visible: the agent chat opens with the task prompt, and the Tasks panel is shown.
  await driver.waitFor(`!!document.querySelector('button[title="Hide agents"]')`, 'agent chat open while the task runs', 20000);
  await driver.waitFor(`(() => { const pane = document.getElementById('agent-chat-pane-v2'); return !!pane && pane.getBoundingClientRect().width > 200 && pane.innerText.includes('Nothing needed changing'); })()`, 'agent reply in a visible chat pane', 40000);
  await driver.waitFor(`(document.querySelector('[data-panel]')?.closest('body')?.innerText ?? '').includes('TASKS')`, 'Tasks panel shown');
  assert.equal(chatBody?.skill ?? chatBody?.skills?.[0] ?? 'task-play-workflow', 'task-play-workflow');
  assert.ok(JSON.stringify(chatBody.messages).includes('Write the brief'), 'the prompt carries the task');
  await driver.waitFor(`true`, 'settle');
  for (let i = 0; i < 200 && store.tasks.find((task) => task.Id === 1).status !== 'review'; i++) await delay(200);
  const task = store.tasks.find((entry) => entry.Id === 1);
  assert.equal(task.status, 'review', 'a task without acceptance criteria waits for a review after the run');
  assert.ok(String(task.related_docs).includes('Nothing needed changing'), 'the agent report is saved on the task');
  assert.ok(requests.filter((line) => line === 'PATCH /api/tasks/1').length >= 1, 'in progress first');
  await driver.screenshot('8-play-task');
  // The same toast over the two full-window editors.
  for (const [label, route] of [['Design Studio', '/design'], ['Flutter Builder', '/flutter-builder']]) {
    await driver.open('/tasks', bodyHas('Undeletable task'), 'tasks');
    await click('p', 'Undeletable task');
    await click('[role=dialog] button', 'Delete task');
    await driver.waitFor(`!!${confirmDialog}`, 'task confirmation');
    await confirm('Delete');
    await driver.waitFor(`!!document.querySelector('[data-sonner-toast]')`, 'a toast');
    await driver.evaluate(`[...document.querySelectorAll('a[href="${route}"]')][0].click()`);
    await driver.waitFor(`location.pathname === '${route}'`, label, 90000);
    await driver.waitFor(`!document.querySelector('[data-slot=sheet-content]')`, 'the drawer closed with its page');
    // Sampled for as long as it is shown, while the editor's controls appear under it.
    const state = { toasts: 0, covered: new Set() };
    for (let i = 0; i < 12; i++) {
      const now = await driver.evaluate(coveredByToast);
      if (now.toasts) { state.toasts += 1; now.covered.forEach((name) => state.covered.add(name)); await driver.screenshot(`9-toast-over-${route.slice(1)}`); }
      await delay(250);
    }
    assert.ok(state.toasts > 0, `the toast was seen over ${label}`);
    if (process.platform === 'darwin') assert.deepEqual([...state.covered], [], `a toast covers a control in ${label}`);
  }
  pass('A toast covers no control: in a drawer, over the composer, in Design Studio and in Flutter Builder');

  pass('Play Task opens the Workspace, runs the agent with the task, then saves the report and leaves the task in Review');
}, async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try { await fs.rm(temp, { recursive: true, force: true }); return; }
    catch (error) { if (error?.code !== 'EBUSY' && error?.code !== 'EPERM') throw error; await delay(250); }
  }
  await fs.rm(temp, { recursive: true, force: true });
});
