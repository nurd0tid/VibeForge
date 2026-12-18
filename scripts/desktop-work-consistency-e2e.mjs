// Tasks, Kanban, Planner, Schedule and Dashboard agree on the same records, in the Electron GUI.
// Usage: start `pnpm dev`, then
//   node scripts/desktop-work-consistency-e2e.mjs [screenshot-directory]
//
// The app's /api/projects, /api/tasks, /api/schedules, /api/plans, /api/providers and /api/ai/chat requests are
// answered by an in-memory fixture through the DevTools Fetch domain, so no NocoDB base and no AI provider is touched.
// Everything else (the pages, their caches, client-side navigation through the sidebar) is the real app.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-work-consistency-'));
await fs.writeFile(path.join(folder, 'README.md'), '# Disposable folder for the work consistency check\n');

// Fixture data. Project 41 also has a task with Id 41: before the fix, the task drawer and the project's
// task list shared the cache key ['tasks', '41'].
const PROJECT = 41;
// Fixture times are in the past, so records the run creates are the newest, as they would be for a user.
const now = Date.now() - 3_600_000;
const project = { Id: PROJECT, name: 'Fixture Finance', Name: 'Fixture Finance', status: 'active', CreatedAt: new Date(now).toISOString(), UpdatedAt: new Date(now).toISOString() };
const statuses = ['backlog', 'todo', 'todo', 'review', 'testing', 'done'];
const tasks = [];
for (let id = 30; id < 60; id++) {
  // 30 tasks: more than one 24-record page. 50-51 blocked, 52-54 in progress.
  const status = id === 50 || id === 51 ? 'blocked' : id >= 52 && id <= 54 ? 'in_progress' : statuses[id % statuses.length];
  tasks.push({ Id: id, project_id: PROJECT, title: `Fixture task ${id}`, description: '', status, priority: 'medium', type: 'feature', UpdatedAt: new Date(now - (60 - id) * 60_000).toISOString(), CreatedAt: new Date(now - 86_400_000).toISOString() });
}
const schedules = [];
for (let id = 1; id <= 26; id++) schedules.push({ Id: id, project_id: PROJECT, title: `Fixture day ${id}`, day_index: id, description: '', expected_output: '', status: id < 5 ? 'done' : 'planned', UpdatedAt: new Date(now).toISOString() });
const plan = {
  objective: 'Fixture objective',
  phases: [
    { name: 'Phase A', tasks: [{ title: 'Plan task one', description: 'x', type: 'feature', priority: 'high', estimate_hours: 2 }, { title: 'Fail me', description: 'refused by the fixture', type: 'bug', priority: 'low', estimate_hours: 1 }] },
    { name: 'Phase B', tasks: [{ title: 'Plan task two', description: 'y', type: 'chore', priority: 'medium', estimate_hours: 3 }] },
  ],
  risks: 'none', dependencies: 'none', estimated_effort: '1 day',
};
const requests = [];

function answer(method, url, body) {
  const { pathname, searchParams } = new URL(url);
  const list = (records) => {
    const limit = Number(searchParams.get('limit') ?? 25);
    const offset = Number(searchParams.get('offset') ?? 0);
    const own = records.filter((record) => !searchParams.get('project_id') || String(record.project_id) === searchParams.get('project_id'));
    const page = own.slice(offset, offset + limit);
    return [200, { list: page, pageInfo: { totalRows: own.length, page: Math.floor(offset / limit) + 1, pageSize: limit, isFirstPage: offset === 0, isLastPage: offset + limit >= own.length } }];
  };
  const collection = (name, records) => {
    const match = pathname.match(new RegExp(`^/api/${name}(?:/(\\d+))?$`));
    if (!match) return undefined;
    const id = match[1] && Number(match[1]);
    if (!id && method === 'GET') return list(records);
    if (!id && method === 'POST') {
      const data = JSON.parse(body || '{}');
      if (data.title === 'Fail me') return [500, { error: 'The fixture refused this record.' }];
      const record = { ...data, Id: Math.max(0, ...records.map((r) => r.Id)) + 1, UpdatedAt: new Date().toISOString(), CreatedAt: new Date().toISOString() };
      records.push(record);
      return [201, record];
    }
    const record = records.find((r) => r.Id === id);
    if (!record) return [404, { error: 'Not found' }];
    if (method === 'GET') return [200, record];
    if (method === 'PATCH') { Object.assign(record, JSON.parse(body || '{}'), { UpdatedAt: new Date().toISOString() }); return [200, record]; }
    if (method === 'DELETE') { records.splice(records.indexOf(record), 1); return [200, {}]; }
    return [405, { error: 'Method not allowed' }];
  };
  if (pathname === '/api/projects') return [200, { list: [project], pageInfo: { totalRows: 1, page: 1, pageSize: 25, isFirstPage: true, isLastPage: true } }];
  if (pathname === `/api/projects/${PROJECT}`) return [200, project];
  if (pathname === '/api/providers') return [200, { list: [{ Id: 1, name: 'Fixture provider', default_model: 'fixture-model', status: 'active' }], pageInfo: { totalRows: 1 } }];
  if (pathname === '/api/plans') return method === 'POST' ? [201, { Id: 1 }] : [200, { list: [], pageInfo: { totalRows: 0 } }];
  if (pathname === '/api/ai/chat') return [200, `event: content\ndata: ${JSON.stringify({ delta: JSON.stringify(plan) })}\n\nevent: done\ndata: {}\n\n`, 'text/event-stream'];
  return collection('tasks', tasks) ?? collection('schedules', schedules) ?? [404, { error: `No fixture for ${method} ${pathname}` }];
}

const shown = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length)`;
const text = () => 'document.querySelector("main")?.innerText ?? document.body.innerText';

await journeys('Work consistency', launchWorkspace({ project: folder, shots }), async (driver, pass) => {
  const { page } = driver;
  await driver.send('Fetch.enable', { patterns: ['projects', 'tasks', 'schedules', 'plans', 'providers', 'ai/chat'].map((name) => ({ urlPattern: `*127.0.0.1:3456/api/${name}*`, requestStage: 'Request' })) });
  page.listeners.push({ method: 'Fetch.requestPaused', handle: ({ requestId, request }) => {
    const [status, payload, type = 'application/json'] = answer(request.method, request.url, request.postData);
    requests.push(`${request.method} ${new URL(request.url).pathname}${new URL(request.url).search} -> ${status}`);
    const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)).toString('base64');
    page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body }).catch(() => {});
  } });
  // Select the fixture project, as the Projects page would, then load the app once.
  await driver.evaluate(`(() => { const key = 'vibeforge-ui-storage'; const value = JSON.parse(localStorage.getItem(key)); value.state.activeProjectId = '${PROJECT}'; localStorage.setItem(key, JSON.stringify(value)); sessionStorage.setItem(key, JSON.stringify(value)); return true; })()`);
  await driver.open('/dashboard', `document.body.innerText.includes('Overview for Fixture Finance')`, 'dashboard with the fixture project');

  // Moving between pages the way a user does keeps the query cache, which is where stale data would show.
  const go = async (href, ready, label) => {
    const point = await driver.evaluate(`(() => { const r = document.querySelector('aside a[href="${href}"], nav a[href="${href}"]')?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(point, `sidebar link ${href}`);
    await driver.click(point);
    await driver.waitFor(`location.pathname === '${href}' && (${ready})`, label, 20000);
  };
  const card = (title) => driver.evaluate(`(() => { const cards = [...document.querySelectorAll('[data-slot=card]')]; const c = cards.find((el) => el.querySelector('[data-slot=card-title]')?.innerText.trim() === ${JSON.stringify(title)}); return c?.querySelector('.text-2xl')?.innerText.trim(); })()`);
  const clickText = async (selector, label) => {
    const find = `${shown(selector)}.find((node) => node.innerText.trim().startsWith(${JSON.stringify(label)}))`;
    // Scroll first and measure after the (possibly smooth) scroll has settled.
    await driver.evaluate(`(() => { const el = ${find}; el?.scrollIntoView({ block: 'center', behavior: 'instant' }); return true; })()`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const point = await driver.evaluate(`(() => { const el = ${find}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(point, `control "${label}"`);
    await driver.click(point);
  };

  await driver.waitFor(`[...document.querySelectorAll('[data-slot=card-title]')].some((el) => el.innerText.trim() === 'Total Tasks') && document.body.innerText.includes('Fixture task 59')`, 'dashboard counts', 20000);
  await driver.waitFor(`(${JSON.stringify(await card('Total Tasks'))}) !== null`, 'card read');
  for (let i = 0; i < 40 && (await card('Total Tasks')) !== '30'; i++) await new Promise((r) => setTimeout(r, 250));
  assert.equal(await card('Total Tasks'), '30', 'Dashboard counts every task, not the first page of 24');
  assert.equal(await card('Blocked Tasks'), '2');
  assert.equal(await card('In Progress'), '3');
  assert.equal(await card('Total Projects'), '1');
  assert.ok((await driver.evaluate(text())).includes('Fixture task 59'), 'Recent Tasks lists the newest task, which is on the second page');
  await driver.screenshot('1-dashboard');
  pass('Dashboard counts all 30 tasks across two pages: 2 blocked, 3 in progress, newest task in Recent');

  await go('/tasks', `document.querySelectorAll('[data-task-id]').length === 30`, 'every task on the board');
  assert.match(await driver.evaluate(text()), /30 tasks/);
  await driver.screenshot('2-kanban');
  pass('Kanban shows all 30 tasks and says 30');

  // Open task 41 in the drawer: its number equals the project's, the case that shared one cache entry.
  await driver.center('[data-task-id="41"]');
  const box = await driver.box('[data-task-id="41"]');
  await driver.click({ x: box.x + box.width - 40, y: box.y + box.height - 12 });
  await driver.waitFor(`document.querySelector('#task-title')?.value === 'Fixture task 41'`, 'drawer shows task 41', 15000);
  assert.equal(await driver.evaluate(`document.querySelectorAll('[data-task-id]').length`), 30, 'the board keeps its 30 tasks while task 41 is open');
  assert.equal(await driver.evaluate(`document.querySelectorAll('#task-drawer-form').length`), 1, 'one task drawer is open, not two stacked copies');
  await clickText('[role=dialog] button', 'Mark');
  await driver.waitFor(`document.activeElement?.tagName === 'TEXTAREA'`, 'blocked reason focused');
  await driver.type('Waiting on the fixture API');
  assert.ok(await driver.evaluate(`[...document.querySelectorAll('[role=dialog] [data-slot=select-trigger], [role=dialog] [role=combobox]')].some((el) => el.innerText.trim() === 'Blocked')`), 'the Status field shows the label Blocked, not the value');
  assert.ok(await driver.evaluate(`(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((n) => n.innerText.includes('Update Task')); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`), 'nothing covers the Update Task button');
  await clickText('[role=dialog] button', 'Update Task');
  await driver.waitFor(`!document.querySelector('#task-title')`, 'drawer closed after saving', 15000);
  assert.equal(tasks.find((t) => t.Id === 41).status, 'blocked', 'the update reached the API');
  await driver.screenshot('3-task-41-blocked');
  pass('Task 41 opens with its own data although project 41 has the same number, and is saved as blocked');

  await go('/dashboard', `document.body.innerText.includes('Overview for Fixture Finance')`, 'dashboard again');
  for (let i = 0; i < 40 && (await card('Blocked Tasks')) !== '3'; i++) await new Promise((r) => setTimeout(r, 250));
  assert.equal(await card('Blocked Tasks'), '3', 'the Dashboard shows the new blocked task without a reload');
  assert.equal(await card('Total Tasks'), '30');
  pass('Dashboard shows 3 blocked right after the drawer change, without a reload');

  await go('/schedule', `/26 items/.test(document.body.innerText)`, 'schedule lists every item');
  await driver.screenshot('4-schedule-before');
  pass('Schedule loads all 26 items, more than one page');

  // A day's + button: it used to open the form as an edit without an Id, so Update sent PATCH /api/schedules/undefined.
  const plus = await driver.evaluate(`(() => { const b = [...document.querySelectorAll('button[title^="Add item to "]')].find((el) => el.getClientRects().length); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, day: b.title.replace('Add item to ', '') }; })()`);
  assert.ok(plus, 'a day has a + button');
  await driver.click(plus);
  await driver.waitFor(`document.querySelector('[role=dialog]')?.innerText.includes('Add Schedule Item')`, 'the + opens a new item, not an edit');
  const titleField = await driver.evaluate(`(() => { const el = [...document.querySelectorAll('[role=dialog] input')].find((i) => i.type === 'text' || !i.type); const r = el.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
  await driver.click(titleField);
  await driver.type('Day plus check');
  await clickText('[role=dialog] button', 'Create');
  await driver.waitFor(`/27 items/.test(document.body.innerText)`, 'the new item is listed', 15000);
  const added = schedules.find((item) => item.title === 'Day plus check');
  assert.ok(added?.scheduled_date, 'created with the day\'s date');
  assert.ok(!requests.some((line) => line.includes('/api/schedules/undefined')), 'no request to /api/schedules/undefined');
  pass(`Schedule's + on ${plus.day} opens "Add Schedule Item" and creates the item on that date (${added.scheduled_date})`);

  await go('/planner', `[...document.querySelectorAll('textarea')].some((el) => el.getClientRects().length)`, 'planner');
  const objective = await driver.evaluate(`(() => { const el = ${shown('textarea')}[0]; const r = el.getBoundingClientRect(); return { x: r.x + 20, y: r.y + 15 }; })()`);
  await driver.click(objective);
  await driver.type('Fixture objective');
  await clickText('button', 'Generate');
  await driver.waitFor(`document.body.innerText.includes('Plan task one')`, 'plan generated', 20000);
  await clickText('button', 'Convert to Tasks');
  await driver.waitFor(`document.body.innerText.includes('Created 2 of 3 tasks')`, 'partial failure reported', 20000);
  assert.ok((await driver.evaluate('document.body.innerText')).includes('The fixture refused this record.'), 'the toast names the failure');
  await driver.waitFor(`${shown('button')}.some((el) => el.innerText.includes('Added to Tasks') && el.disabled)`, 'convert disabled after use');
  await clickText('button', 'Convert to Schedule');
  await driver.waitFor(`document.body.innerText.includes('Created 2 schedule items in Fixture Finance')`, 'schedule conversion reported', 20000);
  assert.ok(await driver.evaluate(`${shown('button')}.some((el) => el.innerText.includes('Added to Schedule') && el.disabled)`), 'second conversion blocked');
  await driver.screenshot('5-planner-converted');
  pass('Planner reports "Created 2 of 3 tasks" with the reason, then blocks a second conversion');

  await go('/tasks', `document.querySelectorAll('[data-task-id]').length === 32`, 'board shows the converted tasks at once');
  assert.ok((await driver.evaluate(text())).includes('Plan task two'));
  await go('/schedule', `/29 items/.test(document.body.innerText)`, 'schedule shows the converted phases at once');
  assert.ok((await driver.evaluate(text())).includes('Phase B'));
  await go('/dashboard', `document.body.innerText.includes('Overview for Fixture Finance')`, 'dashboard after conversion');
  for (let i = 0; i < 40 && (await card('Total Tasks')) !== '32'; i++) await new Promise((r) => setTimeout(r, 250));
  assert.equal(await card('Total Tasks'), '32');
  assert.match(await driver.evaluate(text()), /Plan task two[\s\S]*To Do/, 'Recent Tasks lists the new Planner task with its status label');
  await driver.screenshot('6-dashboard-after');
  pass('Tasks (32), Schedule (29 items) and Dashboard (32, newest in Recent with its label) show the Planner records at once');
}, async () => {
  if (shots) await fs.writeFile(path.join(shots, 'fixture-requests.log'), `${requests.join('\n')}\n`);
  await fs.rm(folder, { recursive: true, force: true });
});
