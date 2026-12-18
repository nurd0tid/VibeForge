// Migration between local storage and a fake NocoDB (scripts/fake-nocodb.mjs). Never a real NocoDB.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeLocalStore, listBackups, localStore } from './local-store.ts';
import { createRecord, forgetNocoTables, listRecords } from './nocodb.ts';
import { readStorageSettings, setStorageMode, storageMode } from './storage-mode.ts';
import { cancelMigration, DELETE_CONFIRMATION, finalizeMigration, previewMigration, runMigration, validateNocoDB } from './storage-migration.ts';
// @ts-expect-error -- plain JavaScript test fixture
import { startFakeNocoDB } from '../../scripts/fake-nocodb.mjs';

type Fake = Awaited<ReturnType<typeof startFakeNocoDB>>;
type Row = Record<string, unknown> & { Id: number };

async function setup(options: Record<string, unknown> = {}): Promise<Fake> {
  closeLocalStore();
  process.env.VIBEFORGE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-migration-'));
  const fake = await startFakeNocoDB(options);
  process.env.NOCODB_BASE_URL = fake.url;
  process.env.NOCODB_BASE_ID = fake.baseId;
  process.env.NOCODB_API_TOKEN = fake.token;
  forgetNocoTables();
  setStorageMode('local');
  return fake;
}

/** Two projects with tasks, a plan with schedule items, logs and agent runs, written through the storage interface. */
async function populateLocal() {
  const alpha = await createRecord<Row>('projects', { Name: 'Alpha', Slug: 'alpha', Status: 'active' });
  const beta = await createRecord<Row>('projects', { Name: 'Beta', Slug: 'beta', Status: 'paused' });
  const tasks: Row[] = [];
  for (let i = 1; i <= 6; i++) tasks.push(await createRecord<Row>('tasks', { 'Project ID': i <= 4 ? alpha.Id : beta.Id, Title: `Task ${i}`, Status: ['todo', 'in_progress', 'done'][i % 3], Priority: 'high', 'Sort Order': i * 1000 }));
  const plan = await createRecord<Row>('task_plans', { 'Project ID': alpha.Id, 'Task ID': tasks[0].Id, Title: 'Plan A', Objective: 'Ship' });
  await createRecord('schedules', { 'Project ID': alpha.Id, 'Task ID': tasks[0].Id, 'Plan ID': plan.Id, 'Day Index': 1, Title: 'Day 1', Status: 'done' });
  await createRecord('schedules', { 'Project ID': alpha.Id, 'Plan ID': plan.Id, 'Day Index': 2, Title: 'Day 2', Status: 'pending' });
  await createRecord('daily_logs', { 'Project ID': beta.Id, Date: '2026-12-14', Summary: 'Beta day' });
  await createRecord('weekly_logs', { 'Project ID': alpha.Id, 'Week Start': '2026-12-07', Summary: 'Week' });
  await createRecord('agent_runs', { 'Project ID': alpha.Id, 'Task ID': tasks[1].Id, 'Agent Name': 'VibeForge AI', Status: 'completed', 'Started At': '2026-12-15T01:00:00.000Z', 'Input Summary': 'do it', 'Reviewer Notes': 'only local' });
  return { alpha, beta, tasks, plan };
}

const byName = (rows: Row[], field: string, value: unknown) => rows.find((row) => row[field] === value)!;

test('local → NocoDB: preview, migrate with links/statuses/timestamps, verify, keep a read-only backup', async () => {
  const fake = await setup();
  try {
    const { tasks } = await populateLocal();
    const preview = await previewMigration('local-to-nocodb');
    assert.equal(preview.ok, true, preview.blocking.join(' '));
    assert.equal(preview.totals.source, 14);
    assert.equal(preview.totals.toCreate, 14);
    assert.equal(preview.totals.duplicates, 0);
    assert.ok(preview.warnings.some((line) => /Reviewer Notes/.test(line)), 'a field the NocoDB table lacks is named before anything is copied');
    assert.equal(fake.rows('projects').length, 0, 'a preview writes nothing');

    const run = await runMigration('local-to-nocodb');
    assert.equal(run.status, 'verified', run.error ?? JSON.stringify(run.report?.problems));
    const projects = fake.rows('projects') as Row[];
    const alpha = byName(projects, 'Name', 'Alpha');
    const remoteTasks = fake.rows('tasks') as Row[];
    assert.equal(remoteTasks.length, 6);
    const task1 = byName(remoteTasks, 'Title', 'Task 1');
    assert.equal(task1['Project ID'], alpha.Id, 'links point at the new NocoDB Ids');
    assert.equal(task1.Status, tasks[0].Status);
    assert.equal(task1['Sort Order'], 1000);
    assert.equal(task1['Created At'], tasks[0].CreatedAt, 'the original creation time is kept');
    const plan = byName(fake.rows('task_plans'), 'Title', 'Plan A');
    assert.equal(plan['Task ID'], task1.Id);
    const day1 = byName(fake.rows('schedules'), 'Title', 'Day 1');
    assert.equal(day1['Plan ID'], plan.Id);
    assert.equal(byName(fake.rows('schedules'), 'Title', 'Day 2')['Task ID'], null);
    assert.equal(byName(fake.rows('agent_runs'), 'Agent Name', 'VibeForge AI')['Task ID'], byName(remoteTasks, 'Title', 'Task 2').Id);
    assert.ok(run.report?.notes.some((line) => /Reviewer Notes/.test(line)));
    assert.equal(storageMode(), 'local', 'the provider changes only when the user chooses');

    // A local record added after verification must reach NocoDB before local records are removed.
    await createRecord('tasks', { 'Project ID': 1, Title: 'Late task' });
    await assert.rejects(finalizeMigration(run.id, 'keep-backup'), /added or changed after the migration/);
    const again = await runMigration('local-to-nocodb');
    assert.equal(again.status, 'verified');
    assert.equal(fake.rows('tasks').length, 7, 'rerunning copies only the new record');

    const done = await finalizeMigration(again.id, 'keep-backup');
    assert.ok(done.backup);
    const backup = listBackups().find((item) => item.name === done.backup)!;
    assert.equal(fs.statSync(backup.file).mode & 0o222, 0, 'the backup is read-only');
    assert.deepEqual(Object.values(localStore().counts()), [0, 0, 0, 0, 0, 0, 0], 'the local store is not a second writable copy');
    assert.equal(storageMode(), 'nocodb');
    const visible = await listRecords<Row>('tasks', { limit: 100 });
    assert.equal(visible.pageInfo.totalRows, 7, 'the app now reads NocoDB');
  } finally { await fake.close(); }
});

test('duplicates already in NocoDB are linked, not copied twice; differing ones are reported and NocoDB is not overwritten', async () => {
  const fake = await setup();
  try {
    await populateLocal();
    const existing = fake.insert('projects', { Name: 'Alpha', Slug: 'alpha', Status: 'archived' });
    fake.insert('tasks', { 'Project ID': existing.Id, Title: 'Task 1', Status: 'blocked' });
    const preview = await previewMigration('local-to-nocodb');
    const projects = preview.tables.find((row) => row.table === 'projects')!;
    const tasks = preview.tables.find((row) => row.table === 'tasks')!;
    assert.equal(projects.duplicates, 1);
    assert.equal(projects.conflictCount, 1);
    assert.deepEqual(projects.conflicts[0].fields, ['Status']);
    assert.equal(tasks.duplicates, 1, 'a child of a duplicate parent is matched through the translated link');
    assert.equal(tasks.toCreate, 5);
    const run = await runMigration('local-to-nocodb');
    assert.equal(run.status, 'verified');
    assert.equal(fake.rows('projects').length, 2);
    assert.equal(fake.rows('tasks').length, 6);
    assert.equal(byName(fake.rows('projects'), 'Name', 'Alpha').Status, 'archived', 'the NocoDB version is kept');
    assert.equal(run.progress.projects.linked, 1);
  } finally { await fake.close(); }
});

test('a failure part-way stops with the reason, writes resume where they stopped, and a crash between write and bookkeeping is not duplicated', async () => {
  const fake = await setup();
  try {
    await populateLocal();
    fake.failAfter('POST', 4);
    const failed = await runMigration('local-to-nocodb');
    assert.equal(failed.status, 'failed');
    assert.match(failed.error!, /server error \(500/);
    assert.equal(readStorageSettings().migrating, null, 'the write pause is released');
    assert.equal(fake.rows('projects').length + fake.rows('tasks').length, 4);

    // Simulate a crash right after NocoDB stored a record but before its Id was saved locally.
    const store = localStore();
    const lastMapped = store.db.prepare("SELECT source_id FROM storage_migration_map WHERE table_name = 'tasks' ORDER BY source_id DESC LIMIT 1").get();
    store.db.prepare("DELETE FROM storage_migration_map WHERE table_name = 'tasks' AND source_id = ?").run(Number(lastMapped!.source_id));

    const resumed = await runMigration('local-to-nocodb', { resume: failed.id });
    assert.equal(resumed.status, 'verified', resumed.error ?? '');
    assert.equal(resumed.id, failed.id);
    assert.equal(fake.rows('projects').length, 2);
    assert.equal(fake.rows('tasks').length, 6, 'no task was written twice');
    assert.equal(resumed.progress.tasks.linked, 1, 'the record written before the crash was recognised');
    await assert.rejects(runMigration('local-to-nocodb', { resume: failed.id }), /only a failed or interrupted run/);
  } finally { await fake.close(); }
});

test('connection problems are explained and a reconnect works; a missing column blocks the move', async () => {
  const fake = await setup();
  try {
    fake.setDown(true);
    const down = await validateNocoDB();
    assert.equal(down.ok, false);
    assert.match(down.problems[0], /server error \(503/);
    const preview = await previewMigration('local-to-nocodb');
    assert.equal(preview.ok, false);
    fake.setDown(false);
    process.env.NOCODB_API_TOKEN = 'wrong';
    assert.match((await validateNocoDB()).problems[0], /refused the API token/);
    process.env.NOCODB_API_TOKEN = fake.token;
    assert.equal((await validateNocoDB()).ok, true, 'reconnecting with the right token works');
    await fake.close();

    const partial = await startFakeNocoDB({ columns: { projects: ['Slug'], tasks: ['Title', 'Status'], task_plans: ['Project ID', 'Title'], schedules: ['Project ID', 'Title', 'Status'], daily_logs: ['Project ID', 'Date'], weekly_logs: ['Project ID', 'Week Start'], agent_runs: ['Status'] } });
    process.env.NOCODB_BASE_URL = partial.url;
    const missing = await validateNocoDB();
    assert.deepEqual(missing.missingColumns, { projects: ['Name'], tasks: ['Project ID'] });
    assert.ok(missing.warnings.some((line) => /Sort Order/.test(line)));
    const blocked = await runMigration('local-to-nocodb');
    assert.equal(blocked.status, 'failed');
    assert.match(blocked.error!, /missing the column/);
    await partial.close();
  } finally { await fake.close().catch(() => {}); }
});

test('NocoDB → local: links, statuses and timestamps arrive; discard removes only the import; use-local switches the provider', async () => {
  const fake = await setup();
  try {
    const project = fake.insert('projects', { Name: 'Remote', Status: 'active' });
    fake.insert('projects', { Name: 'Other' });
    const task = fake.insert('tasks', { 'Project ID': project.Id, Title: 'Remote task', Status: 'review' });
    fake.insert('tasks', { 'Project ID': 99, Title: 'Orphan task', Status: 'todo' });
    fake.insert('schedules', { 'Project ID': project.Id, 'Task ID': task.Id, Title: 'Remote day', Status: 'pending', 'Day Index': 3 });
    setStorageMode('nocodb');
    const existingLocal = localStore().create('projects', { Name: 'Kept local' });

    const preview = await previewMigration('nocodb-to-local');
    assert.equal(preview.ok, true);
    assert.equal(preview.totals.source, 5);
    assert.ok(preview.warnings.some((line) => /does not exist in the source/.test(line)), 'a link to a missing project is reported');

    const run = await runMigration('nocodb-to-local');
    assert.equal(run.status, 'verified', run.error ?? JSON.stringify(run.report?.problems));
    const store = localStore();
    const local = store.list('tasks', { where: '(Title,eq,Remote task)' }).list[0];
    const localProject = store.list('projects', { where: '(Name,eq,Remote)' }).list[0];
    assert.equal(local['Project ID'], localProject.Id);
    assert.equal(local.Status, 'review');
    assert.equal(local.CreatedAt, task.CreatedAt, 'NocoDB creation time is kept');
    assert.equal(store.list('schedules').list[0]['Task ID'], local.Id);
    assert.equal(store.list('tasks', { where: '(Title,eq,Orphan task)' }).list[0]['Project ID'], null);

    await finalizeMigration(run.id, 'discard-import');
    assert.deepEqual(store.list('projects').list.map((row) => row.Name), ['Kept local'], 'only imported records are removed');
    assert.equal(existingLocal.Name, 'Kept local');
    assert.equal(storageMode(), 'nocodb');

    const again = await runMigration('nocodb-to-local');
    assert.equal(again.status, 'verified');
    assert.equal(store.counts().projects, 3);
    await finalizeMigration(again.id, 'use-local');
    assert.equal(storageMode(), 'local');
    assert.equal((await listRecords('tasks')).pageInfo.totalRows, 2);
    assert.equal(fake.rows('tasks').length, 2, 'NocoDB keeps its records');
  } finally { await fake.close(); }
});

test('deleting local records needs explicit confirmation; a cancelled run releases the pause', async () => {
  const fake = await setup();
  try {
    await populateLocal();
    const run = await runMigration('local-to-nocodb');
    await assert.rejects(finalizeMigration(run.id, 'nocodb-only'), /explicit confirmation/);
    await assert.rejects(finalizeMigration(run.id, 'use-local'), /not a choice/);
    const done = await finalizeMigration(run.id, 'nocodb-only', DELETE_CONFIRMATION);
    assert.equal(done.backup, undefined);
    assert.equal(done.removed?.tasks, 6);
    assert.equal(storageMode(), 'nocodb');

    setStorageMode('local');
    fake.failAfter('POST', 0, { times: 50 });
    await createRecord('projects', { Name: 'New' });
    const failed = await runMigration('local-to-nocodb');
    assert.equal(failed.status, 'failed');
    const cancelled = cancelMigration(failed.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(readStorageSettings().migrating, null);
  } finally { await fake.close(); }
});
