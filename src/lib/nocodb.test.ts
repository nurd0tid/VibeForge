import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deleteProjectWithRecords, forgetNocoTables, listRecords, projectRecordIds, nocodbTableId, nocoStatusMessage, normalizeTableName, parseNocoIds, tableIdsFromMeta } from './nocodb.ts';

// No saved storage choice in a fresh folder: with NocoDB credentials set, the NocoDB provider is used (existing installs).
process.env.VIBEFORGE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-nocodb-test-'));

test('pasted NocoDB IDs and URLs are read for what they are', () => {
  assert.deepEqual(parseNocoIds('p1a2b3c4d5e6f7g'), { baseId: 'p1a2b3c4d5e6f7g' });
  assert.deepEqual(parseNocoIds('https://app.nocodb.com/#/w8k2j4h1/p1a2b3c4d5e6f7g/m60tk0eupxox7bo'), { baseId: 'p1a2b3c4d5e6f7g', workspaceId: 'w8k2j4h1' });
  assert.deepEqual(parseNocoIds('https://noco.example.test/#/nc/p1a2b3c4d5e6f7g'), { baseId: 'p1a2b3c4d5e6f7g' });
  assert.match(parseNocoIds('w8k2j4h1').problem!, /workspace ID \(it starts with w\)/);
  assert.match(parseNocoIds('m60tk0eupxox7bo').problem!, /table ID/);
  assert.match(parseNocoIds('my base!').problem!, /not a NocoDB base ID/);
  assert.deepEqual(parseNocoIds(''), {});
});

test('table IDs come from the base table list, matched by name in any common spelling', () => {
  assert.equal(normalizeTableName('Daily Logs'), 'daily_logs');
  assert.equal(normalizeTableName('nc_x1y2___agent_runs'), 'agent_runs');
  const ids = tableIdsFromMeta({ list: [
    { id: 'mA', title: 'Projects', table_name: 'nc_ab12___projects' },
    { id: 'mB', title: 'Tasks' },
    { id: 'mC', title: 'Daily Logs' },
    { id: 'mD', title: 'Unrelated' },
  ] });
  assert.deepEqual(ids, { projects: 'mA', tasks: 'mB', daily_logs: 'mC' });
  assert.throws(() => tableIdsFromMeta({ data: [] }), /unexpected shape/);
});

test('failed responses say what to change', () => {
  assert.match(nocoStatusMessage(401), /refused the API token/);
  assert.match(nocoStatusMessage(404), /starts with p, not w/);
  assert.match(nocoStatusMessage(503, 'Service Unavailable'), /server error \(503 Service Unavailable\)/);
});

test('records are read from the table IDs of the configured base, not fixed IDs', async () => {
  const seen: string[] = [];
  const server = http.createServer((request, response) => {
    seen.push(request.url!);
    if (request.headers['xc-token'] !== 'fixture-token') { response.writeHead(401).end('{}'); return; }
    response.writeHead(200, { 'content-type': 'application/json' });
    if (request.url === '/api/v1/db/meta/projects/pFixtureBase1/tables') response.end(JSON.stringify({ list: [{ id: 'mTasksOfFixture', title: 'Tasks' }] }));
    else if (request.url!.startsWith('/api/v1/db/data/noco/pFixtureBase1/mTasksOfFixture')) response.end(JSON.stringify({ list: [{ Id: 1, Title: 'Fixture task' }], pageInfo: { totalRows: 1 } }));
    else response.writeHead(404).end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const saved = { ...process.env };
  try {
    process.env.NOCODB_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.NOCODB_BASE_ID = 'pFixtureBase1';
    process.env.NOCODB_API_TOKEN = 'fixture-token';
    forgetNocoTables();
    assert.equal(await nocodbTableId('tasks'), 'mTasksOfFixture');
    const tasks = await listRecords<{ Title: string }>('tasks', { where: '(Project ID,eq,7)' });
    assert.equal(tasks.list[0].Title, 'Fixture task');
    assert.ok(seen.some((url) => url.includes('where=%28Project+ID%2Ceq%2C7%29')), 'the project filter is sent');
    // A table the base lacks is reported by name instead of calling a wrong ID.
    await assert.rejects(nocodbTableId('schedules'), /no "schedules" table/);
    // The table list was fetched once and reused.
    assert.equal(seen.filter((url) => url.endsWith('/tables')).length, 1);
    // A refused token surfaces as a token problem.
    process.env.NOCODB_API_TOKEN = 'wrong-token';
    forgetNocoTables();
    await assert.rejects(listRecords('projects'), /refused the API token/);
  } finally {
    for (const key of ['NOCODB_BASE_URL', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN']) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    server.close();
  }
});

test('deleting a project removes its own records first and nothing of other projects', async () => {
  const rows: Record<string, { Id: number; 'Project ID': number | null }[]> = {
    mProjects: [{ Id: 1, 'Project ID': null }, { Id: 2, 'Project ID': null }],
    mTasks: [{ Id: 10, 'Project ID': 1 }, { Id: 11, 'Project ID': 2 }, { Id: 12, 'Project ID': 1 }],
    mPlans: [{ Id: 20, 'Project ID': 1 }],
    mSchedules: [{ Id: 30, 'Project ID': 2 }],
    mRuns: [], mDaily: [], mWeekly: [],
  };
  const deletes: string[] = [];
  let failOn: string | undefined;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url!, 'http://x');
    response.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/tables')) {
      response.end(JSON.stringify({ list: [['mProjects', 'Projects'], ['mTasks', 'Tasks'], ['mPlans', 'Task Plans'], ['mSchedules', 'Schedules'], ['mRuns', 'Agent Runs'], ['mDaily', 'Daily Logs'], ['mWeekly', 'Weekly Logs']].map(([id, title]) => ({ id, title })) }));
      return;
    }
    const [, table, record] = url.pathname.match(/\/api\/v1\/db\/data\/noco\/pBase0001\/(\w+)(?:\/(\d+))?$/) ?? [];
    if (!table) { response.writeHead(404).end('{}'); return; }
    if (request.method === 'DELETE') {
      if (`${table}/${record}` === failOn) { response.writeHead(503).end('{}'); return; }
      deletes.push(`${table}/${record}`);
      rows[table] = rows[table].filter((row) => row.Id !== Number(record));
      response.writeHead(204).end();
      return;
    }
    const project = Number(url.searchParams.get('where')?.match(/\(Project ID,eq,(\d+)\)/)?.[1]);
    const list = rows[table].filter((row) => row['Project ID'] === project);
    response.end(JSON.stringify({ list, pageInfo: { totalRows: list.length } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const saved = { ...process.env };
  try {
    process.env.NOCODB_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.NOCODB_BASE_ID = 'pBase0001';
    process.env.NOCODB_API_TOKEN = 'fixture-token';
    forgetNocoTables();
    const owned = await projectRecordIds(1);
    assert.deepEqual(owned.tasks, [10, 12]);
    assert.deepEqual(owned.task_plans, [20]);
    assert.deepEqual(owned.schedules, []);
    // A failure part way keeps the project and says how far it got.
    failOn = 'mTasks/12';
    await assert.rejects(deleteProjectWithRecords(1), /stopped at tasks record 12[\s\S]*Removed so far: 1 task_plans, 1 tasks\. The project itself is kept/);
    assert.ok(rows.mProjects.some((row) => row.Id === 1));
    failOn = undefined;
    assert.deepEqual(await deleteProjectWithRecords(1), { schedules: 0, task_plans: 0, agent_runs: 0, daily_logs: 0, weekly_logs: 0, tasks: 1 });
    assert.deepEqual(deletes, ['mPlans/20', 'mTasks/10', 'mTasks/12', 'mProjects/1']);
    // Project 2 and its records are untouched.
    assert.deepEqual(rows.mTasks.map((row) => row.Id), [11]);
    assert.deepEqual(rows.mSchedules.map((row) => row.Id), [30]);
    assert.deepEqual(rows.mProjects.map((row) => row.Id), [2]);
    await assert.rejects(projectRecordIds(0), /not a project ID/);
  } finally {
    for (const key of ['NOCODB_BASE_URL', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN']) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    server.close();
  }
});
