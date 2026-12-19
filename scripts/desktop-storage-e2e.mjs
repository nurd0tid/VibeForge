// Data Storage end-to-end in Electron, against the isolated test server (node scripts/e2e-server.mjs) and an in-process
// fake NocoDB (scripts/fake-nocodb.mjs). Never a real NocoDB.
// Journey: local storage on first run without NocoDB → create a project → tasks → Kanban drag between columns and
// reorder → reopen the app and the board is the same → connect the fake NocoDB → preview → migrate → verify →
// Keep Local Backup → the app reads NocoDB. Cleanup returns the shared test server to local storage, restores the
// local records from the migration backup, removes the test project and disconnects the fake NocoDB.
// Usage: node scripts/desktop-storage-e2e.mjs [screenshot-dir]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { startFakeNocoDB } from './fake-nocodb.mjs';

const BASE = 'http://127.0.0.1:3456';
const shots = process.argv[2];
const api = async (route, init) => {
  const res = await fetch(`${BASE}${route}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers }, signal: AbortSignal.timeout(60000) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${route} answered ${res.status}: ${JSON.stringify(body)}`);
  return body;
};
const post = (route, body) => api(route, { method: 'POST', body: JSON.stringify(body) });

const before = await api('/api/system/storage?probe=0');
if (before.mode !== 'local' || before.nocodb.configured || before.migrating) {
  throw new Error(`The isolated server must be in local storage mode without NocoDB (mode ${before.mode}, NocoDB ${before.nocodb.configured ? 'configured' : 'not configured'}). Nothing was changed.`);
}
// Projects a stopped earlier run of this test left behind.
for (const project of (await api('/api/projects?limit=200')).list) {
  if (/^Storage E2E [a-z0-9]+$/.test(project.name ?? project.Name ?? '')) await api(`/api/projects/${project.Id}`, { method: 'DELETE' });
}
const stamp = Date.now().toString(36);
const projectName = `Storage E2E ${stamp}`;
const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-storage-e2e-'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-storage-profile-'));
let fake;
let projectId;
let migrationBackup;

async function fill(driver, selector, text) {
  await driver.click(await driver.center(selector));
  await driver.evaluate(`document.querySelector(${JSON.stringify(selector)}).select?.(); true`);
  await driver.type(text);
}
const clickText = async (driver, selector, text) => driver.click(await driver.centerOfText(selector, text));
/** Card titles per Kanban column, top to bottom, as shown. */
const board = (driver) => driver.evaluate(`Object.fromEntries([...document.querySelectorAll('[data-kanban-column]')].map((column) => [column.dataset.kanbanColumn, [...column.querySelectorAll('[data-task-id] p.text-sm')].map((p) => p.textContent.trim())]))`);
const cardSelector = (title) => `[data-task-id="${title}"]`;
async function taskIds() {
  const list = (await api(`/api/tasks?project_id=${projectId}&limit=100`)).list;
  return Object.fromEntries(list.map((task) => [task.title ?? task.Title, task]));
}

async function openBoard(driver, id = projectId) {
  await driver.open(`/projects?project=${id}`, `document.querySelector('main')?.textContent.includes(${JSON.stringify(projectName)})`, 'project list');
  await driver.open('/tasks', `document.querySelectorAll('[data-kanban-column]').length === 7`, 'Kanban board');
}

await journeys('Data storage', launchWorkspace({ project: projectDir, shots, profile }), async (driver, pass) => {
  // 1. First run without NocoDB: local storage is active and shows where data lives.
  await driver.open('/settings', `document.querySelector('[data-testid="storage-mode"]')?.textContent.includes('Local storage')`, 'Data Storage section');
  const location = await driver.evaluate(`document.querySelector('[data-testid="storage-location"]').textContent`);
  assert.equal(location, before.local.file);
  const banner = await driver.evaluate(`document.body.textContent.includes('Connect NocoDB to sync')`);
  assert.equal(banner, false, 'no "connect NocoDB" banner when local storage is used');
  await driver.screenshot('01-local-storage');
  pass('local storage is the active provider without NocoDB, and Settings shows the database file');

  // 2. Create a project through the Projects page.
  await driver.open('/projects', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('New Project'))`, 'Projects page');
  // The button may be clicked before the page has hydrated; click again until the dialog opens.
  for (let attempt = 0; attempt < 5 && !(await driver.evaluate(`!!document.querySelector('#name')`)); attempt++) {
    await clickText(driver, 'button', 'New Project');
    await driver.waitFor(`!!document.querySelector('#name')`, 'project dialog', 3000).catch(() => {});
  }
  await driver.waitFor(`!!document.querySelector('#name')`, 'project dialog');
  await fill(driver, '#local_path', projectDir);
  await fill(driver, '#name', projectName);
  await fill(driver, '#slug', `storage-e2e-${stamp}`);
  await clickText(driver, 'button[type="submit"]', 'Create Project');
  await driver.waitFor(`document.querySelector('main')?.textContent.includes(${JSON.stringify(projectName)}) && !document.querySelector('#name')`, 'created project', 30000);
  const projects = (await api('/api/projects?limit=200')).list;
  projectId = projects.find((project) => project.name === projectName || project.Name === projectName)?.Id;
  assert.ok(projectId, 'the project was saved in local storage');
  pass('a project is created and saved locally');

  // 3. Tasks through the column + buttons; each lands in that column.
  await openBoard(driver);
  for (const title of ['Alpha task', 'Beta task', 'Gamma task']) {
    await driver.click(await driver.center('[data-kanban-column="todo"] button[title="Add task to To Do"]'));
    await driver.waitFor(`!!document.querySelector('#task-title')`, 'task drawer');
    await fill(driver, '#task-title', title);
    await clickText(driver, 'button[type="submit"]', 'Create Task');
    await driver.waitFor(`[...document.querySelectorAll('[data-kanban-column="todo"] [data-task-id]')].some((card) => card.textContent.includes(${JSON.stringify(title)}))`, `${title} card`, 30000);
    await driver.waitFor(`!document.querySelector('#task-title')`, 'drawer closed', 15000).catch(() => driver.press('Escape'));
  }
  assert.deepEqual((await board(driver)).todo, ['Alpha task', 'Beta task', 'Gamma task']);
  pass('three tasks are created in the To Do column');

  // 4. Kanban: drag Gamma to In Progress, then Beta above Alpha.
  const ids = await taskIds();
  await driver.drag(await driver.center(cardSelector(ids['Gamma task'].Id)), await driver.center('[data-kanban-column="in_progress"] .overflow-y-auto'));
  await driver.waitFor(`[...document.querySelectorAll('[data-kanban-column="in_progress"] [data-task-id]')].some((card) => card.textContent.includes('Gamma task'))`, 'Gamma in In Progress', 15000);
  await delay(600);
  const alpha = await driver.center(cardSelector(ids['Alpha task'].Id));
  await driver.drag(await driver.center(cardSelector(ids['Beta task'].Id)), { x: alpha.x, y: alpha.y - 8 });
  await driver.waitFor(`(() => { const t = [...document.querySelectorAll('[data-kanban-column="todo"] [data-task-id] p.text-sm')].map((p) => p.textContent.trim()); return t[0] === 'Beta task' && t[1] === 'Alpha task'; })()`, 'Beta above Alpha', 15000);
  await delay(1500);
  const saved = await taskIds();
  assert.equal(saved['Gamma task'].status, 'in_progress');
  assert.ok(saved['Beta task'].sort_order < (saved['Alpha task'].sort_order ?? saved['Alpha task'].Id * 1024), 'the new order is saved');
  await driver.screenshot('02-kanban-after-drag');
  pass('dragging a card to another column changes its status, and reordering within a column is saved');

  // 5. Reopen the app: the board is the same.
  await driver.close();
  const reopened = await launchWorkspace({ project: projectDir, shots, profile });
  Object.assign(driver, reopened);
  await openBoard(driver);
  await driver.waitFor(`document.querySelectorAll('[data-kanban-column="todo"] [data-task-id]').length === 2`, 'reloaded board', 30000);
  const after = await board(driver);
  assert.deepEqual(after.todo, ['Beta task', 'Alpha task']);
  assert.deepEqual(after.in_progress, ['Gamma task']);
  pass('after reopening VibeForge the tasks, statuses and card order are unchanged');

  // 6. Connect the fake NocoDB in Settings.
  fake = await startFakeNocoDB();
  await driver.open('/settings', `!!document.querySelector('#noco-token')`, 'NocoDB form');
  await fill(driver, '#noco-url', fake.url);
  await fill(driver, '#noco-base', fake.baseId);
  await fill(driver, '#noco-token', fake.token);
  await clickText(driver, 'button', 'Save and test');
  await driver.waitFor(`[...document.querySelectorAll('[data-testid="data-storage"] [data-slot="badge"], [data-testid="data-storage"] span')].some((e) => e.textContent.trim() === 'Connected')`, 'connected badge', 30000);
  assert.equal(await driver.evaluate(`document.querySelector('[data-testid="storage-mode"]').textContent.includes('Local storage')`), true, 'saving a connection does not switch the provider');
  pass('the NocoDB connection is verified and the provider stays local until the user moves data');

  // 7. Preview, migrate, verify.
  await driver.waitFor(`[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === 'Check and preview')`, 'preview button', 30000);
  await driver.evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Check and preview'); if (!button) throw new Error('Check and preview button is missing'); button.click(); return true; })()`);
  await driver.waitFor(`!!document.querySelector('[data-testid="migration-preview"] table')`, 'preview', 60000);
  const previewText = await driver.evaluate(`document.querySelector('[data-testid="migration-preview"]').textContent`);
  assert.match(previewText, /records will be copied/);
  await driver.screenshot('03-migration-preview');
  await driver.evaluate(`(() => { const button = [...document.querySelectorAll('[data-testid="migration-preview"] button')].find((item) => item.textContent.trim() === 'Start moving to NocoDB'); if (!button) throw new Error('Start moving to NocoDB button is missing'); button.click(); return true; })()`);
  await driver.waitFor(`!!document.querySelector('[data-testid="migration-verified"]')`, 'verified migration', 120000);
  await driver.screenshot('04-migration-verified');
  const remoteTasks = fake.rows('tasks').filter((task) => ['Alpha task', 'Beta task', 'Gamma task'].includes(task.Title));
  assert.equal(remoteTasks.length, 3);
  const remoteProject = fake.rows('projects').find((project) => project.Name === projectName);
  assert.ok(remoteProject);
  assert.ok(remoteTasks.every((task) => task['Project ID'] === remoteProject.Id), 'links point at the NocoDB project');
  assert.equal(remoteTasks.find((task) => task.Title === 'Gamma task').Status, 'in_progress');
  pass('the migration previews, copies and verifies every record with links, statuses and order');

  // 8. Keep Local Backup: NocoDB becomes the provider and a read-only backup remains.
  await driver.waitFor(`[...document.querySelectorAll('button')].some((item) => item.textContent.includes('Keep Local Backup'))`, 'Keep Local Backup button', 30000);
  await driver.evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('Keep Local Backup')); if (!button) throw new Error('Keep Local Backup button is missing'); button.click(); return true; })()`);
  await driver.waitFor(`document.querySelector('[data-testid="storage-mode"]')?.textContent.includes('NocoDB')`, 'NocoDB provider', 30000);
  const status = await api('/api/system/storage?probe=0');
  migrationBackup = status.backups.find((item) => item.kind === 'migration')?.name;
  assert.ok(migrationBackup, 'a migration backup is listed');
  const backupFile = path.join(status.dataDir, 'backups', migrationBackup);
  assert.equal((await fs.stat(backupFile)).mode & 0o222, 0, 'the backup is read-only');
  assert.equal(Object.values(status.local.counts).reduce((sum, n) => sum + n, 0), 0, 'local storage is not a second writable copy');
  await driver.waitFor(`!!document.querySelector('[data-testid="storage-backups"]')?.textContent.includes(${JSON.stringify(migrationBackup)})`, 'backup listed', 15000);
  await driver.screenshot('05-keep-backup');
  await openBoard(driver, remoteProject.Id);
  await driver.waitFor(`document.querySelectorAll('[data-kanban-column="todo"] [data-task-id]').length === 2`, 'board from NocoDB', 30000);
  const fromNoco = await board(driver);
  assert.deepEqual(fromNoco.todo, ['Beta task', 'Alpha task']);
  assert.deepEqual(fromNoco.in_progress, ['Gamma task']);
  pass('Keep Local Backup switches to NocoDB, keeps a read-only backup, and the board reads NocoDB with the same order');

  // 9. IDE-0019: with the task service gone, coding goes on and the task panel says why it has no tasks.
  const panel = `document.querySelector('[data-task-panel]')`;
  const openWorkspace = async () => {
    await driver.open(`/projects?project=${encodeURIComponent(String(remoteProject.Id))}`, `document.body.innerText.includes(${JSON.stringify(projectName)})`, 'the migrated project');
    await driver.waitFor(`JSON.parse(sessionStorage.getItem('vibeforge-ui-storage') || '{}').state?.activeProjectId === ${JSON.stringify(String(remoteProject.Id))}`, 'migrated project selection', 60000);
    await driver.open('/workspace', `[...document.querySelectorAll('[data-tree-path]')].some((row) => row.dataset.treePath.replaceAll('\\\\', '/').endsWith('/offline.ts'))`, 'Workspace file tree');
    await driver.click(await driver.evaluate(`(() => { const r = [...document.querySelectorAll('button[title="Tasks"]')].find((b) => b.getClientRects().length).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  };
  await fs.writeFile(path.join(projectDir, 'offline.ts'), "export const local = 'here';\n");
  fake.setDown(true);
  await openWorkspace();
  await driver.waitFor(`!!${panel}?.querySelector('[role="alert"]')`, 'the panel says the tasks could not be loaded', 30000);
  const reason = await driver.evaluate(`${panel}.innerText`);
  assert.match(reason, /Tasks could not be loaded/);
  assert.doesNotMatch(reason, /No tasks in this project/, 'an unreachable service is not an empty project');
  await driver.screenshot('06-service-down');
  await driver.click(await driver.evaluate(`(() => { const r = [...document.querySelectorAll('button[title="Explorer"]')].find((b) => b.getClientRects().length).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  await driver.waitFor(`[...document.querySelectorAll('[data-tree-path]')].some((row) => row.dataset.treePath.replaceAll('\\\\', '/').endsWith('/offline.ts') && row.getClientRects().length)`, 'Explorer');
  await driver.click(await driver.evaluate(`(() => { const r = [...document.querySelectorAll('[data-tree-path]')].find((row) => row.dataset.treePath.replaceAll('\\\\', '/').endsWith('/offline.ts')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  await driver.waitFor(`monaco.editor.getEditors().some((e) => e.getModel()?.getValue() === ${JSON.stringify("export const local = 'here';\n")})`, 'the file in the editor', 60000);
  pass('with the task service down the Workspace opens and edits local files, and the task panel gives the reason instead of an empty list');

  fake.setDown(false);
  await driver.click(await driver.evaluate(`(() => { const r = [...document.querySelectorAll('button[title="Tasks"]')].find((b) => b.getClientRects().length).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`));
  await driver.waitFor(`!!${panel}`, 'Tasks panel');
  if (await driver.evaluate(`!!${panel}.querySelector('[role="alert"] button')`)) await clickText(driver, '[data-task-panel] [role="alert"] button', 'Try again');
  await driver.waitFor(`${panel}.querySelectorAll('button[title="Play task"]').length === 3 && ['Alpha task', 'Beta task', 'Gamma task'].every((title) => ${panel}.innerText.includes(title))`, 'the tasks are back and can be played', 30000);
  await openBoard(driver, remoteProject.Id);
  await driver.waitFor(`document.querySelectorAll('[data-kanban-column="todo"] [data-task-id]').length === 2`, 'board again', 30000);
  pass('when the service answers again the same tasks are back in the panel and on the board, without signing in again');
}, async () => {
  // Return the shared isolated server to local storage with its records, and remove what this test added.
  try {
    const status = await api('/api/system/storage?probe=0');
    if (status.migrating) await post('/api/system/storage/migration', { action: 'cancel', runId: status.migrating.runId }).catch(() => {});
    if (status.mode !== 'local') await post('/api/system/storage', { action: 'set-mode', mode: 'local' });
    if (migrationBackup) await post('/api/system/storage', { action: 'restore-backup', name: migrationBackup, confirm: true });
    if (projectId) await api(`/api/projects/${projectId}`, { method: 'DELETE' }).catch(() => {});
    const after = await api('/api/system/storage?probe=0');
    if (after.nocodb.configured) await api('/api/system/nocodb', { method: 'DELETE' });
  } catch (error) {
    console.error('Cleanup failed; check Settings → Data Storage on the test server:', error);
    process.exitCode = 1;
  }
  await fake?.close();
  await fs.rm(projectDir, { recursive: true, force: true });
  await fs.rm(profile, { recursive: true, force: true });
});
