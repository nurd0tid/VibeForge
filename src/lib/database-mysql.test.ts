// Database Workbench MySQL paths against a protocol-level MySQL fixture (scripts/mysql-fixture.mjs) — NOT a real MySQL
// server; none is installed on the test machine. The `mysql2` client the app ships, prepared statements, KILL QUERY from a
// second connection, the Unix socket path and the SSH tunnel (disposable sshd in scripts/ssh-fixture.mjs) are the real
// code paths. Mirrors database-workbench.test.ts (PostgreSQL).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsv, planTree } from './database-read-only.ts';
import { startMysqlFixture } from '../../scripts/mysql-fixture.mjs';
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';
import { isolateCredentials } from '../../scripts/credential-guard.mjs';

const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-mysql-test-'));
process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(work, 'connections.json');
const profiles = await import('./remote/profiles.ts');
const db = await import('./remote/database.ts');

type Fixture = Awaited<ReturnType<typeof startMysqlFixture>>;
let fixture: Fixture;
let restoreEnv = () => {};
const socketPath = process.platform === 'win32' ? undefined : path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-mysock-')), 'mysqld.sock');
const signal = () => AbortSignal.timeout(20000);
const log = () => fixture.state.log as { thread: number; sql: string; params: unknown[] }[];

before(async () => {
  // Standing rule: no SSH agent, credential helper or real git/docker config is reachable from tests.
  const saved = { ...process.env };
  const isolated = isolateCredentials(process.env);
  for (const key of Object.keys(process.env)) if (!(key in isolated.env)) delete process.env[key];
  Object.assign(process.env, isolated.env);
  restoreEnv = () => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); isolated.cleanup(); };
  fixture = await startMysqlFixture({ socketPath });
});
after(async () => {
  await fixture?.stop();
  restoreEnv();
  await fs.rm(work, { recursive: true, force: true });
  if (socketPath) await fs.rm(path.dirname(socketPath), { recursive: true, force: true });
});

function save(fields: Record<string, unknown>) {
  const saved = profiles.saveProfile({
    kind: 'database', name: `MySQL fixture ${Math.random()}`, host: '127.0.0.1', port: fixture.port, username: fixture.user, password: fixture.password,
    engine: 'mysql', database: fixture.database, tls: false, readOnly: true, ...fields,
  });
  return profiles.getProfile('database', saved.id);
}
const settle = async () => { for (let wait = 0; wait < 40 && fixture.connectionCount(); wait++) await new Promise((resolve) => setTimeout(resolve, 25)); };

test('MySQL: connect, version, schema and object browsing, and definitions', async () => {
  const profile = save({});
  assert.match((await db.testDatabaseConnection(profile, signal())).version, /protocol-fixture/);
  assert.deepEqual((await db.listDatabaseSchemas(profile, signal())).schemas, ['fixture', 'sales']);
  const { objects } = await db.databaseObjects(profile, 'fixture', signal());
  assert.deepEqual(objects.map((entry) => `${entry.type}:${entry.name}`), ['view:item_summary', 'table:items', 'procedure:refresh_items']);
  const table = await db.describeDatabaseObject(profile, { schema: 'fixture', name: 'items', type: 'table' }, signal());
  assert.deepEqual(table.columns.map((column) => `${column.name}:${column.type}`), ['id:int', 'name:varchar(64)', 'note:text', 'amount:decimal(10,2)']);
  assert.match(table.definition ?? '', /CREATE TABLE `items`/);
  assert.equal(table.preview, 'SELECT * FROM `fixture`.`items` LIMIT 100');
  assert.ok(log().some((entry) => /^SHOW CREATE TABLE `fixture`\.`items`$/.test(entry.sql)), 'identifiers are quoted with backticks');
  await settle();
  assert.equal(fixture.connectionCount(), 0, 'each request closes its connection');
});

test('MySQL: wrong password, unknown database and SQL errors are reported with the server message', async () => {
  await assert.rejects(db.testDatabaseConnection(save({ password: 'wrong' }), signal()), /Access denied for user 'fixture'/);
  await assert.rejects(db.testDatabaseConnection(save({ database: 'missing' }), signal()), /Unknown database 'missing'/);
  await assert.rejects(db.runDatabaseQuery(save({}), 'SELECT * FROM nowhere', signal()), /Table 'nowhere' doesn't exist/);
  await settle();
  assert.equal(fixture.connectionCount(), 0);
});

test('MySQL: read-only mode blocks writes locally and runs SELECTs in a READ ONLY transaction', async () => {
  const profile = save({ readOnly: true });
  const before = log().length;
  for (const sql of ["INSERT INTO items (id, name) VALUES (1, 'x')", 'DROP TABLE items', "SELECT * FROM items INTO OUTFILE '/tmp/x'", 'LOAD DATA INFILE \'x\' INTO TABLE items']) {
    await assert.rejects(db.runDatabaseQuery(profile, sql, signal()), /read-only/, sql);
  }
  assert.equal(log().slice(before).filter((entry) => /insert|drop|outfile|load data/i.test(entry.sql)).length, 0);
  const selected = await db.runDatabaseQuery(profile, 'SELECT * FROM items WHERE id <= 3 ORDER BY id;', signal());
  assert.deepEqual(selected.rows.map((row) => row.id), [1, 2, 3]);
  assert.equal(selected.rows[3 - 1].note, '=SUM(A1:A2)');
  assert.deepEqual(log().slice(-3).map((entry) => entry.sql), ['START TRANSACTION READ ONLY', 'SELECT * FROM items WHERE id <= 3 ORDER BY id', 'ROLLBACK']);
});

test('MySQL: paging returns every row once, in order, one page plus one row at a time', async () => {
  const profile = save({});
  const ids: number[] = [];
  let page = 0;
  let last;
  do {
    last = await db.runDatabaseQuery(profile, 'SELECT * FROM items ORDER BY id', signal(), { page, pageSize: 250 });
    assert.ok(last.rows.length <= 250);
    ids.push(...last.rows.map((row) => Number(row.id)));
    page++;
  } while (last.page?.hasMore);
  assert.equal(page, 11);
  assert.deepEqual(ids, Array.from({ length: 2503 }, (_, index) => index + 1));
  assert.ok(log().some((entry) => entry.sql.endsWith('LIMIT 251 OFFSET 2500')));
  const unpaged = await db.runDatabaseQuery(profile, 'SELECT * FROM items', signal());
  assert.equal(unpaged.rows.length, db.unpagedRowLimit);
  assert.equal(unpaged.truncated, true);
});

test('MySQL: cancel sends KILL QUERY for the running thread from a second connection', async () => {
  const profile = save({});
  const requestId = crypto.randomUUID();
  const started = Date.now();
  const running = db.runDatabaseQuery(profile, 'SELECT SLEEP(30)', signal(), { requestId });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(await db.cancelDatabaseRequest(requestId), { cancelled: true });
  await assert.rejects(running, /Query cancelled|interrupted/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(fixture.state.killed.length, 1, 'KILL QUERY reached the server');
  const sleeping = log().find((entry) => entry.sql === 'SELECT SLEEP(30)');
  assert.equal(fixture.state.killed[0], sleeping?.thread, 'the kill targets the thread running the statement');
  assert.deepEqual(await db.cancelDatabaseRequest(requestId), { cancelled: false });
  const controller = new AbortController();
  const aborted = db.runDatabaseQuery(profile, 'SELECT SLEEP(30)', controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 400));
  controller.abort();
  await assert.rejects(aborted, /Query cancelled|interrupted/);
  assert.equal(fixture.state.killed.length, 2);
  await settle();
  assert.equal(fixture.connectionCount(), 0);
});

test('MySQL: EXPLAIN uses FORMAT=JSON without ANALYZE and the plan tree is read', async () => {
  const profile = save({});
  const plan = await db.explainDatabaseQuery(profile, 'SELECT * FROM items WHERE id = 3', signal());
  assert.ok(log().some((entry) => /^EXPLAIN FORMAT=JSON SELECT \* FROM items WHERE id = 3$/i.test(entry.sql)));
  assert.ok(!log().some((entry) => /EXPLAIN ANALYZE/i.test(entry.sql)));
  const tree = planTree(plan.plan);
  assert.deepEqual([tree[0].label, tree[0].relation, tree[0].rows, tree[0].cost], ['ALL scan', 'items', 2503, '254.55']);
});

test('MySQL: transactions commit, roll back, see a duplicate key error and survive a lost connection precisely', async () => {
  const profile = save({ readOnly: false });
  const count = async () => Number((await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n);
  const base = await count();
  const rolled = await db.beginTransaction(profile, signal());
  await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90001, 'rolled back')", signal(), { sessionId: rolled.sessionId });
  assert.equal(await count(), base);
  await db.endTransaction(profile, rolled.sessionId, 'rollback');
  assert.equal(await count(), base);
  const committed = await db.beginTransaction(profile, signal());
  await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90002, 'committed')", signal(), { sessionId: committed.sessionId });
  await assert.rejects(db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90002, 'again')", signal(), { sessionId: committed.sessionId }), /Duplicate entry '90002'/);
  await db.endTransaction(profile, committed.sessionId, 'commit');
  assert.equal(await count(), base + 1);
  const lost = await db.beginTransaction(profile, signal());
  await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90003, 'lost')", signal(), { sessionId: lost.sessionId });
  fixture.dropConnections();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await assert.rejects(db.endTransaction(profile, lost.sessionId, 'commit'), /closed while the transaction was open/);
  assert.equal(await count(), base + 1);
  assert.equal(db.openSessionCount(), 0);
});

test('MySQL: CSV import uses prepared statements in one transaction and rolls back on a failing row', async () => {
  const profile = save({ readOnly: false });
  const csv = parseCsv('id,name,note\r\n95001,imported-a,"line one\nline two"\r\n95002,imported-b,"it\'s ""quoted"""\r\n');
  assert.deepEqual(await db.importDatabaseRows(profile, { schema: 'fixture', table: 'items' }, csv.columns, csv.rows, signal()), { inserted: 2, target: 'fixture.items' });
  const insert = log().find((entry) => /^INSERT INTO `fixture`\.`items` \(`id`, `name`, `note`\) VALUES \(\?, \?, \?\)$/.test(entry.sql));
  assert.ok(insert, 'the import binds values instead of splicing them into SQL');
  const rows = (await db.runDatabaseQuery(profile, 'SELECT * FROM items WHERE id >= 95001 ORDER BY id', signal())).rows;
  assert.deepEqual(rows.map((row) => row.note), ['line one\nline two', 'it\'s "quoted"']);
  const before = (await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n;
  await assert.rejects(db.importDatabaseRows(profile, { schema: 'fixture', table: 'items' }, ['id', 'name'], [['96001', 'fine'], ['1', 'duplicate']], signal()), /Row 2 failed.*no rows were added/);
  assert.equal((await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n, before);
});

test('MySQL: a Unix socket profile connects', { skip: process.platform === 'win32' ? 'Unix domain sockets are not supported by the Windows fixture host.' : false }, async () => {
  const profile = save({ socketPath, host: 'localhost' });
  assert.deepEqual((await db.runDatabaseQuery(profile, 'SELECT 1 AS connection_ok', signal())).rows, [{ connection_ok: 1 }]);
});

test('MySQL: an SSH-tunnelled profile reaches the server through the saved VPS', { skip: process.env.VIBEFORGE_RELEASE_CI === '1' ? 'External SSH fixtures are not provisioned on GitHub-hosted runners' : sshdBinary ? false : 'OpenSSH server (sshd) is not installed' }, async () => {
  const ssh = await startSshFixture();
  try {
    const vps = profiles.saveProfile({
      kind: 'vps', name: 'MySQL tunnel fixture', host: '127.0.0.1', port: ssh.port, username: ssh.username,
      privateKey: readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
    });
    const profile = save({ vpsId: vps.id });
    const page = await db.runDatabaseQuery(profile, 'SELECT * FROM items ORDER BY id', signal(), { page: 2, pageSize: 5 });
    assert.deepEqual(page.rows.map((row) => row.id), [11, 12, 13, 14, 15]);
    assert.match(ssh.log, /Accepted publickey/);
  } finally {
    await ssh.stop();
  }
});
