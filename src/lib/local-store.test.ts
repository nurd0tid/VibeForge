import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeLocalStore, LocalStore, listBackups, localStore, parseWhere, restoreBackup, SCHEMA_VERSION, backupCounts } from './local-store.ts';
import { createRecord, deleteProjectWithRecords, deleteRecord, getRecord, listRecords, projectRecordIds, updateRecord, activeStorageMode, forgetNocoTables } from './nocodb.ts';
import { setStorageMode, storageMode, writeStorageSettings } from './storage-mode.ts';
import { toNocoDBFields, TASK_FIELD_MAP } from './nocodb-fields.ts';
// @ts-expect-error -- plain JavaScript test fixture
import { startFakeNocoDB } from '../../scripts/fake-nocodb.mjs';

const NOCO_KEYS = ['NOCODB_BASE_URL', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN'];
function freshDir() {
  closeLocalStore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-local-store-'));
  process.env.VIBEFORGE_DATA_DIR = dir;
  for (const key of NOCO_KEYS) delete process.env[key];
  return dir;
}

test('a new install uses local storage; existing NocoDB credentials keep NocoDB; a saved choice wins', () => {
  freshDir();
  assert.equal(storageMode(), 'local');
  process.env.NOCODB_BASE_ID = 'pFake0001';
  process.env.NOCODB_API_TOKEN = 'fake';
  assert.equal(storageMode(), 'nocodb', 'existing NocoDB users keep NocoDB without doing anything');
  setStorageMode('local');
  assert.equal(activeStorageMode(), 'local');
  for (const key of NOCO_KEYS) delete process.env[key];
});

test('records keep the NocoDB shape: Title keys, Id, CreatedAt, UpdatedAt, and snake_case twins collapse', async () => {
  freshDir();
  const project = await createRecord<Record<string, unknown>>('projects', { Name: 'Alpha', name: 'Alpha', Status: 'active', 'Local Path': '/tmp/alpha' });
  assert.equal(project.Id, 1);
  assert.equal(project.Name, 'Alpha');
  assert.equal(project.name, undefined, 'the snake_case duplicate is not stored');
  assert.match(String(project.CreatedAt), /^\d{4}-\d\d-\d\dT/);
  const task = await createRecord<Record<string, unknown>>('tasks', toNocoDBFields({ project_id: 1, title: 'Write tests', status: 'todo', priority: 'high', estimate_days: 2 }, TASK_FIELD_MAP));
  assert.equal(task['Project ID'], 1);
  assert.equal(task.Title, 'Write tests');
  assert.equal(task['Estimate Days'], 2);
  const updated = await updateRecord<Record<string, unknown>>('tasks', Number(task.Id), { status: 'done', 'Sort Order': 1500 });
  assert.equal(updated.Status, 'done');
  assert.equal(updated.Title, 'Write tests', 'an update keeps fields it does not mention');
  assert.equal(updated['Sort Order'], 1500);
  assert.ok(String(updated.UpdatedAt) >= String(task.UpdatedAt));
  const fetched = await getRecord<Record<string, unknown>>('tasks', Number(task.Id));
  assert.deepEqual(fetched, updated);
  await assert.rejects(getRecord('tasks', 999), (error: Error & { status?: number }) => error.status === 404 && /not found/.test(error.message));
});

test('lists filter, sort and page like NocoDB without reading whole tables', async () => {
  freshDir();
  const a = await createRecord<{ Id: number }>('projects', { Name: 'A' });
  const b = await createRecord<{ Id: number }>('projects', { Name: 'B' });
  for (let i = 1; i <= 30; i++) await createRecord('tasks', { 'Project ID': i % 3 === 0 ? b.Id : a.Id, Title: `Task ${String(i).padStart(2, '0')}`, Status: i % 2 ? 'todo' : 'done' });
  const page = await listRecords<Record<string, unknown>>('tasks', { where: `(Project ID,eq,${a.Id})`, limit: 5, offset: 5 });
  assert.equal(page.pageInfo.totalRows, 20);
  assert.equal(page.list.length, 5);
  assert.equal(page.pageInfo.page, 2);
  assert.equal(page.pageInfo.isLastPage, false);
  assert.ok(page.list.every((task) => task['Project ID'] === a.Id));
  const done = await listRecords<Record<string, unknown>>('tasks', { where: `(Project ID,eq,${a.Id})~and(Status,eq,done)`, limit: 100, sort: '-title' });
  assert.equal(done.pageInfo.totalRows, 10);
  assert.ok(String(done.list[0].Title) > String(done.list[9].Title), 'sorted by a snake_case field name, descending');
  const either = await listRecords('tasks', { where: '(Title,eq,Task 01)~or(Title,eq,Task 02)' });
  assert.equal(either.pageInfo.totalRows, 2);
  const liked = await listRecords('tasks', { where: '(Title,like,Task 1%)', limit: 100 });
  assert.equal(liked.pageInfo.totalRows, 10);
  const ids = await listRecords<Record<string, unknown>>('tasks', { limit: 2, fields: 'Id' });
  assert.deepEqual(Object.keys(ids.list[0]), ['Id']);
  assert.throws(() => parseWhere('(Title,eq,x)~and(Status,eq,y)~or(Id,eq,1)'), /needs parentheses/);
  await assert.rejects(listRecords('tasks', { where: '(Title;drop table tasks,eq,1)' }), /not a field name/);
  await assert.rejects(listRecords('tasks', { where: '(Title,regex,x)' }), /not supported/);
});

test('links are real relationships: missing parents are refused, removed tasks are unlinked, projects take their records', async () => {
  freshDir();
  await assert.rejects(createRecord('tasks', { 'Project ID': 42, Title: 'Orphan' }), /Project ID 42 does not exist/);
  const project = await createRecord<{ Id: number }>('projects', { Name: 'P' });
  const other = await createRecord<{ Id: number }>('projects', { Name: 'Other' });
  const task = await createRecord<{ Id: number }>('tasks', { 'Project ID': project.Id, Title: 'T' });
  const plan = await createRecord<{ Id: number }>('task_plans', { 'Project ID': project.Id, 'Task ID': task.Id, Title: 'Plan' });
  const day = await createRecord<{ Id: number }>('schedules', { project_id: project.Id, task_id: task.Id, plan_id: plan.Id, title: 'Day 1', status: 'pending' });
  await createRecord('daily_logs', { 'Project ID': project.Id, Date: '2026-12-15', Summary: 'Did it' });
  await createRecord('agent_runs', { 'Project ID': project.Id, Status: 'completed' });
  await createRecord('tasks', { 'Project ID': other.Id, Title: 'Keep me' });
  await deleteRecord('tasks', task.Id);
  const unlinked = await getRecord<Record<string, unknown>>('schedules', day.Id);
  assert.equal(unlinked['Task ID'], null, 'a removed task is unlinked, the schedule item stays');
  assert.equal(unlinked['Plan ID'], plan.Id);
  const owned = await projectRecordIds(project.Id);
  assert.deepEqual(owned.schedules, [day.Id]);
  assert.deepEqual(owned.tasks, []);
  const removed = await deleteProjectWithRecords(project.Id);
  assert.deepEqual(removed, { schedules: 1, task_plans: 1, agent_runs: 1, daily_logs: 1, weekly_logs: 0, tasks: 0 });
  assert.equal((await listRecords('tasks')).pageInfo.totalRows, 1, 'the other project keeps its task');
  assert.deepEqual(localStore().integrity(), []);
});

test('the schema is versioned, survives reopening, and a newer database is refused rather than changed', async () => {
  const dir = freshDir();
  await createRecord('projects', { Name: 'Persisted' });
  closeLocalStore();
  const reopened = localStore();
  assert.equal(Number(reopened.db.prepare('PRAGMA user_version').get()?.user_version), SCHEMA_VERSION);
  assert.equal((await listRecords<Record<string, unknown>>('projects')).list[0].Name, 'Persisted');
  reopened.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}`);
  closeLocalStore();
  assert.throws(() => new LocalStore(dir), /newer VibeForge/);
  assert.throws(() => new LocalStore(dir, { readOnly: true, file: path.join(dir, 'vibeforge.db') }), /newer VibeForge/);
  // Put it back for the next tests.
  const { DatabaseSync } = (process as unknown as { getBuiltinModule: (id: string) => typeof import('node:sqlite') }).getBuiltinModule('node:sqlite');
  const raw = new DatabaseSync(path.join(dir, 'vibeforge.db'));
  raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  raw.close();
});

test('backups are read-only copies that can be restored, and restoring saves the current state first', async () => {
  const dir = freshDir();
  await createRecord('projects', { Name: 'Before backup' });
  const backup = localStore().backup('manual');
  assert.equal(fs.statSync(backup.file).mode & 0o222, 0, 'a backup cannot be written');
  assert.deepEqual(backupCounts(backup.name).projects, 1);
  const copy = new LocalStore(dir, { readOnly: true, file: backup.file });
  assert.throws(() => copy.create('projects', { Name: 'x' }), /read-only backup/);
  copy.close();
  await createRecord('projects', { Name: 'After backup' });
  restoreBackup(backup.name);
  const names = (await listRecords<Record<string, unknown>>('projects')).list.map((project) => project.Name);
  assert.deepEqual(names, ['Before backup']);
  assert.ok(listBackups().some((item) => item.kind === 'automatic'), 'the state before the restore was kept');
  await createRecord('projects', { Name: 'Writable again' });
});

test('writes wait while a migration runs, and NocoDB mode never falls back to local storage', async () => {
  freshDir();
  writeStorageSettings({ migrating: { runId: 7, direction: 'local-to-nocodb', since: new Date().toISOString() } });
  await assert.rejects(createRecord('projects', { Name: 'x' }), (error: Error & { status?: number }) => error.status === 423);
  writeStorageSettings({ migrating: null });

  const fake = await startFakeNocoDB();
  try {
    process.env.NOCODB_BASE_URL = fake.url;
    process.env.NOCODB_BASE_ID = fake.baseId;
    process.env.NOCODB_API_TOKEN = fake.token;
    forgetNocoTables();
    setStorageMode('nocodb');
    const created = await createRecord<Record<string, unknown>>('projects', { Name: 'In NocoDB' });
    assert.equal(fake.rows('projects')[0].Name, 'In NocoDB');
    assert.equal(created.Name, 'In NocoDB');
    fake.setDown(true);
    await assert.rejects(listRecords('projects'), /server error \(503/);
    await assert.rejects(createRecord('projects', { Name: 'lost?' }), /503/);
    assert.equal(localStore().counts().projects, 0, 'nothing was written locally instead');
  } finally {
    fake.setDown(false);
    await fake.close();
    for (const key of NOCO_KEYS) delete process.env[key];
  }
});
