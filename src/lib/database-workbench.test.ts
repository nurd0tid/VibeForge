// Database Workbench server paths against a protocol-level PostgreSQL fixture (scripts/postgres-fixture.mjs) — NOT a real
// PostgreSQL server; none is installed on the test machine. The `pg` client, TLS verification, the Unix socket path,
// CancelRequest and the SSH tunnel (through the disposable sshd in scripts/ssh-fixture.mjs) are the real code paths.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertReadOnlyQuery, explainQuery, hasMultipleStatements, pageableStatement, pagedQuery, parseCsv, planTree, toCsv, toJsonExport,
} from './database-read-only.ts';
import { startPostgresFixture } from '../../scripts/postgres-fixture.mjs';
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';

const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-db-test-'));
process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(work, 'connections.json');
const profiles = await import('./remote/profiles.ts');
const db = await import('./remote/database.ts');

type Fixture = Awaited<ReturnType<typeof startPostgresFixture>>;
let fixture: Fixture;
let tlsFixture: Fixture;
let ca = '';
let otherCa = '';
const socketDir = process.platform === 'win32' ? undefined : await fs.mkdtemp(path.join(os.tmpdir(), 'vf-pgsock-'));
const signal = () => AbortSignal.timeout(20000);

function certificate(name: string) {
  const key = path.join(work, `${name}.key`);
  const cert = path.join(work, `${name}.crt`);
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', key, '-out', cert], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
}

before(async () => {
  fixture = await startPostgresFixture({ socketDir });
  if (process.platform === 'win32') return;
  const tls = certificate('server');
  ca = tls.cert;
  otherCa = certificate('other').cert;
  tlsFixture = await startPostgresFixture({ tls: { ...tls, required: true } });
});
after(async () => {
  await fixture?.stop();
  await tlsFixture?.stop();
  await fs.rm(work, { recursive: true, force: true });
  if (socketDir) await fs.rm(socketDir, { recursive: true, force: true });
});

function save(fields: Record<string, unknown>, target = fixture) {
  const saved = profiles.saveProfile({
    kind: 'database', name: `Fixture ${Math.random()}`, host: '127.0.0.1', port: target.port, username: target.user, password: target.password,
    engine: 'postgres', database: target.database, tls: false, readOnly: true, ...fields,
  });
  return profiles.getProfile('database', saved.id);
}

test('SQL helpers: paging only wraps single row-returning statements', () => {
  assert.equal(pageableStatement('SELECT * FROM items;', false), true);
  assert.equal(pageableStatement('with t as (select 1) select * from t', false), true);
  assert.equal(pageableStatement('SELECT 1; DELETE FROM items', false), false);
  assert.equal(pageableStatement('SELECT * FROM items FOR UPDATE', false), false);
  assert.equal(pageableStatement('SELECT 1 INTO OUTFILE "/tmp/x"', true), false);
  assert.equal(pageableStatement('SHOW tables', true), false);
  assert.equal(pageableStatement("SELECT ';' AS semicolon", false), true);
  assert.equal(hasMultipleStatements('SELECT 1;;  ', false), false);
  const page = pagedQuery('SELECT * FROM items ORDER BY id;', false, 3, 5000);
  assert.equal(page.size, 1000);
  assert.equal(page.offset, 3000);
  assert.equal(page.sql, 'SELECT * FROM (SELECT * FROM items ORDER BY id) AS vf_page LIMIT 1001 OFFSET 3000');
});

test('SQL helpers: explain never analyzes and read-only blocks EXPLAIN ANALYZE of writes', () => {
  assert.equal(explainQuery('SELECT 1;', false), 'EXPLAIN (FORMAT JSON) SELECT 1');
  assert.equal(explainQuery('SELECT 1', true), 'EXPLAIN FORMAT=JSON SELECT 1');
  assert.throws(() => explainQuery('EXPLAIN SELECT 1', false), /Remove EXPLAIN/);
  assert.throws(() => explainQuery('SELECT 1; SELECT 2', false), /one statement/);
  assert.throws(() => assertReadOnlyQuery('EXPLAIN (ANALYZE, FORMAT JSON) DELETE FROM items', false), /EXPLAIN ANALYZE/);
  assert.throws(() => assertReadOnlyQuery('EXPLAIN ANALYZE UPDATE items SET name = 1', true), /EXPLAIN ANALYZE/);
  assert.doesNotThrow(() => assertReadOnlyQuery('EXPLAIN ANALYZE SELECT * FROM items', false));
  const tree = planTree([{ Plan: { 'Node Type': 'Limit', 'Total Cost': 4, Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'items', 'Plan Rows': 9, 'Total Cost': 3 }] } }]);
  assert.equal(tree[0].label, 'Limit');
  assert.deepEqual([tree[0].children[0].label, tree[0].children[0].relation, tree[0].children[0].rows], ['Seq Scan', 'items', 9]);
  const mysqlTree = planTree({ query_block: { select_id: 1, cost_info: { query_cost: '1.20' }, table: { table_name: 'items', access_type: 'ALL', rows_examined_per_scan: 12 } } });
  assert.deepEqual([mysqlTree[0].label, mysqlTree[0].relation, mysqlTree[0].rows], ['ALL scan', 'items', 12]);
});

test('CSV round trip keeps quotes, commas, line breaks, NULL and neutralises formulas', () => {
  const rows = [{ id: 2, note: 'comma, "double quote" and\nsecond line' }, { id: 3, note: '=SUM(A1:A2)' }, { id: 4, note: null }];
  const csv = toCsv(['id', 'note'], rows);
  const parsed = parseCsv(csv);
  assert.deepEqual(parsed.columns, ['id', 'note']);
  assert.deepEqual(parsed.rows, [['2', 'comma, "double quote" and\nsecond line'], ['3', "'=SUM(A1:A2)"], ['4', '']]);
  assert.deepEqual(JSON.parse(toJsonExport(['id', 'note'], rows)), rows);
  assert.throws(() => parseCsv('a,b\n1\n'), /Row 2 has 1 values/);
  assert.throws(() => parseCsv('a\n"open'), /ends inside a quoted value/);
});

test('schema browsing and a read query over a direct connection', async () => {
  const profile = save({});
  assert.deepEqual((await db.listDatabaseSchemas(profile, signal())).schemas, ['public', 'sales']);
  const { objects } = await db.databaseObjects(profile, 'public', signal());
  assert.deepEqual(objects.map((entry) => `${entry.type}:${entry.name}`), ['view:item_summary', 'table:items', 'function:refresh_items']);
  const description = await db.describeDatabaseObject(profile, { schema: 'public', name: 'items', type: 'table' }, signal());
  assert.deepEqual(description.columns.map((column) => column.name), ['id', 'name', 'note', 'amount']);
  assert.equal(description.preview, 'SELECT * FROM "public"."items" LIMIT 100');
  const version = await db.testDatabaseConnection(profile, signal());
  assert.match(version.version, /protocol fixture/);
  for (let wait = 0; wait < 20 && fixture.connectionCount; wait++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(fixture.connectionCount, 0, 'each request closes its connection');
});

test('read-only mode rejects writes before they reach the server and still runs the trimmed SELECT', async () => {
  const profile = save({ readOnly: true });
  const before = fixture.state.log.length;
  for (const sql of ['INSERT INTO items (id, name) VALUES (1, \'x\')', 'DROP TABLE items', 'CREATE TABLE x (id int)', 'COPY items TO PROGRAM \'id\'']) {
    await assert.rejects(db.runDatabaseQuery(profile, sql, signal()), /read-only/);
  }
  assert.equal(fixture.state.log.slice(before).filter((entry: { sql: string }) => /insert|drop|create|copy/i.test(entry.sql)).length, 0);
  const selected = await db.runDatabaseQuery(profile, '   SELECT * FROM items WHERE id <= 3 ORDER BY id;  ', signal());
  assert.deepEqual(selected.rows.map((row) => row.id), [1, 2, 3]);
  const statements = fixture.state.log.slice(before).map((entry: { sql: string }) => entry.sql);
  assert.deepEqual(statements.slice(-3), ['BEGIN READ ONLY', 'SELECT * FROM items WHERE id <= 3 ORDER BY id', 'ROLLBACK']);
});

test('pages of a large result are complete, ordered, bounded and without duplicates', async () => {
  const profile = save({});
  const ids: number[] = [];
  let page = 0;
  let last;
  do {
    last = await db.runDatabaseQuery(profile, 'SELECT * FROM items ORDER BY id', signal(), { page, pageSize: 100 });
    assert.ok(last.rows.length <= 100);
    ids.push(...last.rows.map((row) => Number(row.id)));
    page++;
  } while (last.page?.hasMore);
  assert.equal(page, 26);
  assert.equal(ids.length, 2503);
  assert.deepEqual(ids, Array.from({ length: 2503 }, (_, index) => index + 1));
  assert.deepEqual(last.page, { index: 25, size: 100, offset: 2500, hasMore: false });
  assert.ok(fixture.state.log.some((entry: { sql: string }) => entry.sql.endsWith('LIMIT 101 OFFSET 2500')), 'the server is asked for one page plus one row');
  const unpaged = await db.runDatabaseQuery(profile, 'SELECT * FROM items', signal());
  assert.equal(unpaged.rows.length, db.unpagedRowLimit);
  assert.equal(unpaged.truncated, true);
});

test('cancel stops the running statement on the server and closes the connection', async () => {
  const profile = save({});
  const requestId = crypto.randomUUID();
  const started = Date.now();
  const running = db.runDatabaseQuery(profile, 'SELECT pg_sleep(30)', signal(), { requestId });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(await db.cancelDatabaseRequest(requestId), { cancelled: true });
  await assert.rejects(running, /Query cancelled/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(fixture.state.cancelled.length, 1, 'a protocol CancelRequest reached the server');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fixture.connectionCount, 0);
  assert.deepEqual(await db.cancelDatabaseRequest(requestId), { cancelled: false });
  // An aborted HTTP request (page closed) cancels the same way.
  const controller = new AbortController();
  const aborted = db.runDatabaseQuery(profile, 'SELECT pg_sleep(30)', controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 400));
  controller.abort();
  await assert.rejects(aborted, /Query cancelled/);
  assert.equal(fixture.state.cancelled.length, 2);
});

test('explicit transactions commit, roll back, and report a lost connection precisely', async () => {
  const profile = save({ readOnly: false });
  const count = async () => Number((await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n);
  const base = await count();
  const rolled = await db.beginTransaction(profile, signal());
  await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90001, 'rolled back')", signal(), { sessionId: rolled.sessionId });
  assert.equal(await count(), base, 'other connections do not see uncommitted rows');
  assert.equal((await db.endTransaction(profile, rolled.sessionId, 'rollback')).done, 'rollback');
  assert.equal(await count(), base);
  const committed = await db.beginTransaction(profile, signal());
  const inside = await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90002, 'committed')", signal(), { sessionId: committed.sessionId });
  assert.deepEqual(inside.transaction, { sessionId: committed.sessionId, statements: 1 });
  await db.endTransaction(profile, committed.sessionId, 'commit');
  assert.equal(await count(), base + 1);
  await assert.rejects(db.endTransaction(profile, committed.sessionId, 'commit'), /no longer open/);
  const lost = await db.beginTransaction(profile, signal());
  await db.runDatabaseQuery(profile, "INSERT INTO items (id, name) VALUES (90003, 'lost')", signal(), { sessionId: lost.sessionId });
  fixture.dropConnections();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await assert.rejects(db.endTransaction(profile, lost.sessionId, 'commit'), /closed while the transaction was open.*none of them were saved/);
  assert.equal(await count(), base + 1);
  await assert.rejects(db.beginTransaction(save({ readOnly: true }), signal()), /read-only/);
  assert.equal(db.openSessionCount(), 0);
});

test('CSV import runs in one transaction and rolls back on a failing row', async () => {
  const profile = save({ readOnly: false });
  const csv = parseCsv('id,name,note\r\n95001,imported-a,"line one\nline two"\r\n95002,imported-b,"quote ""x"""\r\n');
  const done = await db.importDatabaseRows(profile, { schema: 'public', table: 'items' }, csv.columns, csv.rows, signal());
  assert.deepEqual(done, { inserted: 2, target: 'public.items' });
  const rows = (await db.runDatabaseQuery(profile, 'SELECT * FROM items WHERE id >= 95001 ORDER BY id', signal())).rows;
  assert.deepEqual(rows.map((row) => row.note), ['line one\nline two', 'quote "x"']);
  const before = (await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n;
  await assert.rejects(db.importDatabaseRows(profile, { schema: 'public', table: 'items' }, ['id', 'name'], [['96001', 'fine'], ['1', 'duplicate']], signal()), /Row 2 failed.*no rows were added/);
  assert.equal((await db.runDatabaseQuery(profile, 'SELECT count(*) AS n FROM items', signal())).rows[0].n, before);
  await assert.rejects(db.importDatabaseRows(save({ readOnly: true }), { schema: 'public', table: 'items' }, ['id'], [['1']], signal()), /read-only/);
});

test('export writes complete files atomically and never replaces one silently', async () => {
  const folder = await fs.mkdtemp(path.join(work, 'export-'));
  const content = toCsv(['id', 'note'], [{ id: 2, note: 'a,b\n"c"' }]);
  const written = await db.writeDatabaseExport(folder, 'selection.csv', content, false);
  assert.equal(await fs.readFile(written.path, 'utf8'), content);
  assert.deepEqual(parseCsv(await fs.readFile(written.path, 'utf8')).rows, [['2', 'a,b\n"c"']]);
  await assert.rejects(db.writeDatabaseExport(folder, 'selection.csv', 'other', false), /already exists/);
  assert.equal(await fs.readFile(written.path, 'utf8'), content);
  await db.writeDatabaseExport(folder, 'selection.csv', 'replaced', true);
  assert.equal(await fs.readFile(written.path, 'utf8'), 'replaced');
  await assert.rejects(db.writeDatabaseExport(folder, '../escape.csv', 'x', false), /without folders/);
  const locked = await fs.mkdtemp(path.join(work, 'locked-'));
  if (process.platform !== 'win32') {
    await fs.chmod(locked, 0o500);
    await assert.rejects(db.writeDatabaseExport(locked, 'x.csv', 'x', false), /cannot write|not written/);
    await fs.chmod(locked, 0o700);
    assert.deepEqual(await fs.readdir(locked), []);
  }
  assert.deepEqual((await fs.readdir(folder)).filter((name) => name.startsWith('.vibeforge-export-')), []);
});

test('a Unix domain socket profile connects, and a missing socket is explained', { skip: process.platform === 'win32' ? 'Unix domain sockets are not supported by the Windows fixture host.' : false }, async () => {
  const profile = save({ socketPath: socketDir, host: 'localhost' });
  const rows = (await db.runDatabaseQuery(profile, 'SELECT 1 AS connection_ok', signal())).rows;
  assert.deepEqual(rows, [{ connection_ok: 1 }]);
  const missing = save({ socketPath: path.join(socketDir, 'missing'), host: 'localhost' });
  await assert.rejects(db.listDatabaseSchemas(missing, signal()), /ENOENT/);
});

test('TLS rejects an untrusted certificate authority and accepts the matching one', { skip: process.platform === 'win32' ? 'OpenSSL fixture certificates are not available in this Windows environment.' : false }, async () => {
  await assert.rejects(db.testDatabaseConnection(save({ tls: true }, tlsFixture), signal()), /self[- ]signed|unable to verify|issuer/i);
  await assert.rejects(db.testDatabaseConnection(save({ tls: true, tlsCa: otherCa }, tlsFixture), signal()), /self[- ]signed|unable to verify|issuer|signature/i);
  await assert.rejects(db.testDatabaseConnection(save({ tls: false }, tlsFixture), signal()), /TLS is required/);
  const trusted = await db.testDatabaseConnection(save({ tls: true, tlsCa: ca }, tlsFixture), signal());
  assert.match(trusted.version, /protocol fixture/);
});

test('an SSH-tunnelled profile reaches the database through the saved VPS', { skip: process.env.VIBEFORGE_RELEASE_CI === '1' ? 'External SSH fixtures are not provisioned on GitHub-hosted runners' : sshdBinary ? false : 'OpenSSH server (sshd) is not installed' }, async () => {
  const ssh = await startSshFixture();
  try {
    const vps = profiles.saveProfile({
      kind: 'vps', name: 'Tunnel fixture', host: '127.0.0.1', port: ssh.port, username: ssh.username,
      privateKey: readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
    });
    const profile = save({ vpsId: vps.id });
    assert.deepEqual((await db.listDatabaseSchemas(profile, signal())).schemas, ['public', 'sales']);
    const page = await db.runDatabaseQuery(profile, 'SELECT * FROM items ORDER BY id', signal(), { page: 1, pageSize: 10 });
    assert.deepEqual(page.rows.map((row) => row.id), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    assert.match(ssh.log, /Accepted publickey/);
    // A changed host key refuses the tunnel without falling back to a direct connection.
    await ssh.rotateHostKey();
    const before = fixture.state.log.length;
    await assert.rejects(db.listDatabaseSchemas(profile, signal()), /host key does not match/);
    assert.equal(fixture.state.log.length, before);
  } finally {
    await ssh.stop();
  }
});
