// XWB-0006 — the optional Creator and Developer menu views for one project, in the real Electron window.
// Usage: with the isolated server (scripts/e2e-server.mjs) running,
//   node scripts/desktop-menu-view-e2e.mjs [screenshot-directory]
// Switching the view only reorders the menu: the unsaved file, the terminal's shell, the active task and the stored
// project and data stay the same ones.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PRIMARY, SHIFT, journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const server = 'http://127.0.0.1:3456';
const isolation = await fetch(`${server}/api/system/e2e-isolation`, { signal: AbortSignal.timeout(30000) }).then((response) => response.json(), () => null);
if (!isolation?.isolated || isolation.nocodbConfigured) { console.error('Refusing to run: the server on port 3456 is not the isolated test server.'); process.exit(1); }
const call = async (method, route, body) => (await fetch(`${server}${route}`, { method, headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, body: body && JSON.stringify(body) })).json();

const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-menu-view-')));
await fs.writeFile(path.join(project, 'notes.txt'), 'saved text\n');
const projectId = (await call('POST', '/api/projects', { name: 'vibeforge-test-menu-view', local_path: project, status: 'active' })).Id;
const taskId = (await call('POST', '/api/tasks', { title: 'Menu view task', project_id: projectId, status: 'in_progress', priority: 'medium', type: 'feature' })).Id;
const removeTree = async (root) => {
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(root, { recursive: true, force: true }); return; }
    catch (error) {
      if (process.platform !== 'win32' || attempt >= 120 || error?.code !== 'EBUSY') throw error;
      await delay(100);
    }
  }
};
const read = async (name) => {
  for (let tries = 0; tries < 100; tries++) { const text = (await fs.readFile(path.join(project, name), 'utf8').catch(() => '')).trim(); if (text) return text; await delay(200); }
  throw new Error(`${name} was never written`);
};

await journeys('Menu views', launchWorkspace({ project, shots }), async (driver, pass) => {
  const click = async (expression, label) => {
    await driver.waitFor(`!!(${expression})?.getClientRects().length`, label, 20000);
    await driver.click(await driver.evaluate(`(() => { const el = ${expression}; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  };
  const menu = () => driver.evaluate(`[...document.querySelectorAll('aside nav > div')].map((group) => [(group.querySelector('p') ?? group.querySelector('button'))?.textContent.trim(), [...group.querySelectorAll('a')].map((a) => a.textContent.trim())])`);
  const link = (label) => `[...document.querySelectorAll('aside nav a')].find((a) => a.textContent.trim() === ${JSON.stringify(label)})`;
  const view = (label) => `[...document.querySelectorAll('[aria-label="Menu view"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
  const choose = async (label) => { await click(view(label), `${label} view`); await driver.waitFor(`${view(label)}.getAttribute('aria-pressed') === 'true'`, `${label} chosen`); };
  const editorText = `monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replaceAll('\\\\', '/').endsWith('/notes.txt') && e.getDomNode()?.getClientRects().length)?.getModel().getValue()`;
  const terminal = async (command) => { await click(`document.querySelector('#agent-terminal-pane-v2 .xterm-screen') ?? document.querySelector('.xterm-screen')`, 'terminal'); await driver.type(command); await driver.press('Enter'); };
  const writeMarker = (name) => process.platform === 'win32'
    ? `$MARK='kept'; [System.IO.File]::WriteAllText('${name}', \"$PID $MARK\", [System.Text.UTF8Encoding]::new($false))`
    : `echo \"$$ $MARK\" > ${name}`;
  const openMenu = async () => { if (!(await driver.evaluate(`!!document.querySelector('aside nav')`))) await click(`document.querySelector('button[title="App navigation"]')`, 'App navigation'); await driver.waitFor(`!!document.querySelector('aside nav')`, 'menu'); };

  // launchWorkspace seeds the folder before the app hydrates. Visiting Projects
  // lets the normal project-presence effect attach that folder to the fixture's
  // persisted project id; writing storage after hydration races the Zustand
  // store on Windows and leaves Workspace on its empty-project screen.
  await driver.open(`/projects?project=${encodeURIComponent(String(projectId))}`, `document.body.innerText.includes(${JSON.stringify(path.basename(project))})`, 'the selected project');
  await driver.waitFor(`JSON.parse(sessionStorage.getItem('vibeforge-ui-storage') || '{}').state?.activeProjectId === ${JSON.stringify(String(projectId))}`, 'project selection persisted', 60000);
  await driver.open('/workspace', `document.body.innerText.includes('notes.txt')`, 'workspace');
  await click(`[...document.querySelectorAll('[data-tree-path]')].find((el) => el.dataset.treePath.replaceAll('\\\\', '/').endsWith('/notes.txt'))`, 'notes.txt');
  await driver.waitFor(`(${editorText}) === 'saved text\\n'`, 'notes.txt in the editor', 60000);
  await click(`document.querySelector('.monaco-editor .view-lines')`, 'editor');
  await driver.type('by hand ');
  await driver.waitFor(`(${editorText} ?? '').includes('by hand ')`, 'typed text');
  const edited = await driver.evaluate(editorText);
  await click(`document.querySelector('button[title="Terminal"]')`, 'Terminal');
  await driver.waitFor(`(document.querySelector('.xterm-rows')?.innerText ?? '').trim().length > 0`, 'shell prompt', 40000);
  await terminal(writeMarker('before.out'));
  const shell = await read('before.out');
  assert.match(shell, /^\d+ kept$/);
  const intact = async (name) => {
    assert.equal(await driver.evaluate(editorText), edited, 'the unsaved text is untouched');
    assert.equal(await fs.readFile(path.join(project, 'notes.txt'), 'utf8'), 'saved text\n', 'nothing was written to the file');
    await terminal(writeMarker(name));
    assert.equal(await read(name), shell, 'the same shell answers');
    const task = await call('GET', `/api/tasks/${taskId}`);
    assert.equal(task.status, 'in_progress');
  };
  const records = async () => JSON.stringify([(await call('GET', '/api/projects?limit=100')).list.map((item) => item.Id), (await call('GET', '/api/tasks?limit=200')).list.map((item) => [item.Id, item.status])]);
  const stored = await records();

  await openMenu();
  assert.deepEqual((await menu()).map(([group]) => group), ['Work', 'Design & Build', 'Developer Tools', 'Infrastructure', 'AI', 'Library', 'System'], 'the menu is complete until a view is chosen');
  await choose('Creator');
  const creator = Object.fromEntries(await menu());
  assert.deepEqual(creator['Design & Build'], ['Design Studio', 'Flutter Builder']);
  assert.deepEqual(creator.More, ['Schedule', 'Workspace', 'API Workbench', 'Docker', 'Database', 'VPS', 'Logs'], 'the rest is under More, open because the Workspace is on screen');
  assert.equal(creator['Developer Tools'], undefined);
  await driver.screenshot('1-creator');
  await intact('creator.out');
  pass('Creator puts design and build first and keeps every other workbench under More; the unsaved file, the shell and the task are untouched');

  await choose('Developer');
  const developer = Object.fromEntries(await menu());
  assert.ok(developer.Work.includes('Workspace') && developer.Infrastructure.length === 3 && developer['Design & Build'].join() === 'Flutter Builder');
  assert.deepEqual(developer.More, [], 'More is closed');
  await click(`[...document.querySelectorAll('aside nav button')].find((b) => b.textContent.trim() === 'More')`, 'More');
  assert.deepEqual(Object.fromEntries(await menu()).More, ['Planner', 'Schedule', 'Design Studio', 'Docs']);
  await driver.screenshot('2-developer');
  await intact('developer.out');
  pass('Developer puts code, API, containers, data and servers first; More opens to the rest; file, shell and task are untouched');

  // Through other pages of the same project and back, with the view changed on the way.
  await click(link('Tasks'), 'Tasks');
  await driver.waitFor(`location.pathname === '/tasks' && document.body.innerText.includes('Menu view task')`, 'the task on the board', 60000);
  await choose('Creator');
  await driver.screenshot('3-tasks-creator');
  await click(`[...document.querySelectorAll('aside nav button')].find((b) => b.textContent.trim() === 'More')`, 'More');
  await click(link('Workspace'), 'Workspace');
  await driver.waitFor(`location.pathname === '/workspace' && (${editorText}) === ${JSON.stringify(edited)}`, 'the unsaved file after other pages', 60000);
  await driver.waitFor(`(document.querySelector('.xterm-rows')?.innerText ?? '').trim().length > 0`, 'terminal is back', 40000);
  await intact('back.out');
  assert.equal(await records(), stored, 'no project or task record was added, removed or changed');
  pass('after changing the view on the Tasks page and returning, the same unsaved file and the same shell are there, and no record was duplicated');
  const pid = Number(shell.split(' ')[0]);
  process.kill(pid, 0);
  await click(`document.querySelector('[aria-label="Close Shell 1 tab"]')`, 'Close Shell 1 tab');
  const running = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let tries = 0; tries < 50 && running(); tries++) await delay(200);
  assert.equal(running(), false, 'closing the tab ends its shell');
  pass('closing the terminal tab ends that shell');

  await driver.open('/projects', `!!document.querySelector('[aria-label="Menu view"]')`, 'projects after a reload');
  await driver.waitFor(`${view('Creator')}?.getAttribute('aria-pressed') === 'true'`, 'the choice is remembered');
  await driver.press('p', PRIMARY | SHIFT);
  await driver.waitFor(`document.activeElement?.placeholder?.startsWith('Type a command')`, 'command palette');
  await driver.type('Menu view: All');
  await driver.waitFor(`[...document.querySelectorAll('[cmdk-item]')].length === 1`, 'one command');
  await click(`document.querySelector('[cmdk-item]')`, 'Menu view: All');
  await driver.waitFor(`${view('All')}.getAttribute('aria-pressed') === 'true'`, 'All from the palette');
  assert.equal(Object.fromEntries(await menu()).More, undefined);
  pass('the view is remembered after a reload and can be changed from the command palette');
}, async () => {
  await call('DELETE', `/api/tasks/${taskId}`).catch(() => {});
  await call('DELETE', `/api/projects/${projectId}`).catch(() => {});
  await removeTree(project);
});
