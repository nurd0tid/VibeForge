import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { isIP } from 'node:net';
import { createConnection as connectSocket, type Socket } from 'node:net';
import { getProfile, type DatabaseProfile } from './profiles.ts';
import { openSshTunnel } from './ssh.ts';
import { assertReadOnlyQuery, explainQuery, pageableStatement, pagedQuery } from '../database-read-only.ts';

type Rows = Record<string, unknown>[];
export interface DatabaseResult {
  rows: Rows; columns: string[]; affected: number; truncated: boolean;
  /** Present when the statement was read one page at a time. */
  page?: { index: number; size: number; offset: number; hasMore: boolean };
}
type Query = (sql: string, values?: unknown[]) => Promise<DatabaseResult>;
export const databaseObjectTypes = ['table', 'view', 'materialized view', 'sequence', 'function', 'procedure'] as const;
export type ObjectType = typeof databaseObjectTypes[number];
type ObjectRef = { schema: string; name: string; type: ObjectType; key?: string };

/** Rows a single unpaged statement may return to the app. */
export const unpagedRowLimit = 500;

function result(rows: Rows, columns: string[], affected: number, limit = unpagedRowLimit): DatabaseResult {
  return { rows: rows.slice(0, limit), columns, affected, truncated: rows.length > limit };
}

function identifier(engine: DatabaseProfile['engine'], value: string) {
  const quote = engine === 'postgres' ? '"' : '`';
  return quote + value.split(quote).join(quote + quote) + quote;
}

interface Connection {
  query: Query;
  /** Ask the server to stop the running statement (PostgreSQL CancelRequest / MySQL KILL QUERY). */
  cancel: () => Promise<void>;
  close: () => Promise<void>;
  closed: () => boolean;
}

/** Opens one database connection, through the saved SSH tunnel when the profile has one. `signal` covers connecting. */
async function openConnection(profile: DatabaseProfile, signal: AbortSignal, onClose?: () => void): Promise<Connection> {
  const connectSignal = AbortSignal.any([signal, AbortSignal.timeout(22000)]);
  const tunnel = profile.vpsId ? await openSshTunnel(getProfile('vps', profile.vpsId), profile, connectSignal) : undefined;
  const config = {
    host: tunnel ? '127.0.0.1' : profile.host, port: tunnel?.port ?? profile.port,
    user: profile.username, password: profile.password, database: profile.database,
  };
  let ended = false;
  const finish = () => { if (ended) return; ended = true; tunnel?.close(); onClose?.(); };
  try {
    connectSignal.throwIfAborted();
    if (profile.engine === 'postgres') {
      const client = new Client({
        ...config, host: profile.socketPath || config.host, connectionTimeoutMillis: 8000, statement_timeout: 120000, query_timeout: 125000,
        ssl: profile.tls ? { rejectUnauthorized: true, ca: profile.tlsCa, servername: isIP(profile.host) ? undefined : profile.host, checkServerIdentity: (_host, cert) => checkServerIdentity(profile.host, cert) } : undefined,
      });
      client.on('error', () => { void client.end().catch(() => {}); });
      client.on('end', finish);
      const stop = () => { void client.end().catch(() => {}); };
      connectSignal.addEventListener('abort', stop, { once: true });
      try { await client.connect(); } finally { connectSignal.removeEventListener('abort', stop); }
      const keys = client as unknown as { processID: number; secretKey: number };
      return {
        query: async (text, values = []) => {
          const options = { text, values, queryMode: 'extended' as const };
          const data = await client.query(options);
          return result(data.rows, (data.fields ?? []).map((field) => field.name), data.rowCount ?? data.rows.length, Number.MAX_SAFE_INTEGER);
        },
        cancel: () => new Promise<void>((resolve) => {
          // CancelRequest: a fresh plain connection carrying the backend pid and key (the server answers by closing it).
          const packet = Buffer.alloc(16);
          packet.writeInt32BE(16, 0);
          packet.writeInt32BE(80877102, 4);
          packet.writeInt32BE(keys.processID, 8);
          packet.writeInt32BE(keys.secretKey, 12);
          const socket: Socket = profile.socketPath
            ? connectSocket(`${profile.socketPath.replace(/\/$/, '')}/.s.PGSQL.${config.port}`)
            : connectSocket(config.port, config.host);
          const done = () => { socket.destroy(); resolve(); };
          socket.setTimeout(5000, done);
          socket.once('connect', () => socket.end(packet));
          socket.once('close', done);
          socket.once('error', done);
        }),
        close: async () => { await client.end().catch(() => {}); finish(); },
        closed: () => ended,
      };
    }
    const { createConnection } = await import('mysql2/promise');
    const options = {
      ...config, socketPath: profile.socketPath, connectTimeout: 8000, multipleStatements: false,
      ...(tunnel && { host: profile.host, stream: () => connectSocket(tunnel.port, '127.0.0.1') }),
      serverPublicKey: profile.mysqlPublicKey,
      ssl: profile.tls ? { rejectUnauthorized: true, verifyIdentity: true, ca: profile.tlsCa } : undefined,
    };
    const client = await createConnection(options);
    client.on('end', finish);
    client.on('error', finish);
    return {
      query: async (sql, values = []) => {
        const request = { sql, timeout: 120000 };
        const [data, fields] = values.length ? await client.execute(request, values as never[]) : await client.query(request);
        if (Array.isArray(data)) return result(data as Rows, fields?.map((field) => field.name) ?? [], data.length, Number.MAX_SAFE_INTEGER);
        return result([], [], 'affectedRows' in data ? data.affectedRows : 0);
      },
      cancel: async () => {
        // KILL QUERY needs its own connection; it stops the statement and keeps the session.
        const killer = await createConnection(options).catch(() => null);
        if (!killer) return;
        try { await killer.query(`KILL QUERY ${Number(client.threadId)}`); } catch { /* finished already */ } finally { killer.destroy(); }
      },
      close: async () => { client.destroy(); finish(); },
      closed: () => ended,
    };
  } catch (error) {
    finish();
    throw error;
  }
}

/** Statements the user asked to stop, by the request id the page sent with them. */
const running = new Map<string, { cancel: () => Promise<void>; cancelled: boolean }>();

/** One connection for one request; `signal` aborting (page navigated away or Cancel) stops the statement and closes it. */
async function withDatabase<T>(profile: DatabaseProfile, inputSignal: AbortSignal, work: (query: Query, connection: Connection) => Promise<T>, requestId?: string) {
  const connection = await openConnection(profile, inputSignal);
  // Cancel can arrive twice (the Cancel action and the aborted request); only the first sends a CancelRequest.
  const entry = { cancelled: false, cancel: async () => { if (entry.cancelled) return; entry.cancelled = true; await connection.cancel(); await connection.close(); } };
  const stop = () => { void entry.cancel(); };
  inputSignal.addEventListener('abort', stop, { once: true });
  if (requestId) running.set(requestId, entry);
  try {
    return await work(connection.query, connection);
  } catch (error) {
    if (entry.cancelled) throw new Error('Query cancelled.');
    throw error;
  } finally {
    inputSignal.removeEventListener('abort', stop);
    if (requestId) running.delete(requestId);
    await connection.close();
  }
}

/** Stops the statement started with `requestId`, here or in a transaction session. */
export async function cancelDatabaseRequest(requestId: string) {
  const entry = running.get(requestId);
  if (!entry) return { cancelled: false };
  await entry.cancel();
  return { cancelled: true };
}

// Transaction sessions: one held connection per explicit transaction, closed (rolled back) when idle or released.
interface Session { id: string; profileId: string; connection: Connection; statements: number; timer: NodeJS.Timeout; busy: boolean; endedBy?: string }
const sessions = new Map<string, Session>();
export const sessionIdleMs = 10 * 60 * 1000;

function touch(session: Session) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => { void releaseSession(session.id, 'idle'); }, sessionIdleMs);
  session.timer.unref?.();
}

function session(id: string, profileId: string) {
  const entry = sessions.get(id);
  if (!entry || entry.profileId !== profileId) throw new Error('The transaction is no longer open. Its changes were rolled back; start a new transaction.');
  if (entry.connection.closed()) {
    sessions.delete(id);
    throw new Error('The database connection closed while the transaction was open. The server rolls back uncommitted changes, so none of them were saved.');
  }
  return entry;
}

export async function beginTransaction(profile: DatabaseProfile, signal: AbortSignal) {
  if (profile.readOnly) throw new Error('This profile is read-only. Each read-only query already runs in its own read-only transaction that is rolled back.');
  if ([...sessions.values()].filter((entry) => entry.profileId === profile.id).length >= 3) throw new Error('Three transactions are already open for this connection. Commit or roll one back first.');
  const id = randomUUID();
  const connection = await openConnection(profile, signal, () => {
    const entry = sessions.get(id);
    if (entry) entry.endedBy = 'disconnect';
  });
  try {
    await connection.query(profile.engine === 'postgres' ? 'BEGIN' : 'START TRANSACTION');
  } catch (error) {
    await connection.close();
    throw error;
  }
  const entry: Session = { id, profileId: profile.id, connection, statements: 0, busy: false, timer: setTimeout(() => {}, 0) };
  sessions.set(id, entry);
  touch(entry);
  return { sessionId: id };
}

export async function endTransaction(profile: DatabaseProfile, sessionId: string, op: 'commit' | 'rollback') {
  const entry = session(sessionId, profile.id);
  if (entry.busy) throw new Error('A statement is still running in this transaction. Cancel it first.');
  try {
    await entry.connection.query(op === 'commit' ? 'COMMIT' : 'ROLLBACK');
  } catch (error) {
    await releaseSession(sessionId, 'error');
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(op === 'commit'
      ? `The commit failed, so the transaction was rolled back: ${message}`
      : `The rollback did not complete: ${message}. The connection was closed, which makes the server discard the transaction.`);
  }
  await releaseSession(sessionId, op);
  return { done: op, statements: entry.statements };
}

/** Closes a session; a server rolls back whatever was not committed. */
export async function releaseSession(sessionId: string, reason = 'released') {
  const entry = sessions.get(sessionId);
  if (!entry) return { released: false };
  sessions.delete(sessionId);
  clearTimeout(entry.timer);
  entry.endedBy = reason;
  await entry.connection.close();
  return { released: true };
}

export function openSessionCount() {
  return sessions.size;
}

export function listDatabaseSchemas(profile: DatabaseProfile, signal: AbortSignal) {
  return withDatabase(profile, signal, async (query) => {
    const response = await query(profile.engine === 'postgres'
      ? "SELECT schema_name AS name FROM information_schema.schemata WHERE schema_name !~ '^pg_' AND schema_name <> 'information_schema' ORDER BY 1"
      : "SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN ('information_schema','performance_schema','mysql','sys') ORDER BY 1");
    return { schemas: response.rows.map(({ name }) => String(name)), engine: profile.engine };
  });
}

export function testDatabaseConnection(profile: DatabaseProfile, signal: AbortSignal) {
  return withDatabase(profile, signal, async (query) => {
    const { rows } = await query('SELECT VERSION() AS version');
    return { version: String(rows[0]?.version ?? 'Server connected') };
  });
}

export function databaseObjects(profile: DatabaseProfile, schema: string, signal: AbortSignal) {
  return withDatabase(profile, signal, async (query) => {
    const pg = profile.engine === 'postgres';
    const marker = pg ? '$1' : '?';
    const relations = result((await query(pg
      ? `SELECT c.relname AS name, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence' ELSE 'table' END AS type
           FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relkind IN ('r','p','f','v','m','S') ORDER BY 1`
      : `SELECT table_name AS name, CASE WHEN table_type = 'VIEW' THEN 'view' WHEN table_type = 'SEQUENCE' THEN 'sequence' ELSE 'table' END AS type
           FROM information_schema.tables WHERE table_schema = ${marker} ORDER BY 1`, [schema])).rows, ['name', 'type'], 0);
    const routines = result((await query(pg
      ? `SELECT p.proname AS name, p.oid::text AS key, pg_get_function_identity_arguments(p.oid) AS arguments,
           CASE WHEN p.prokind = 'p' THEN 'procedure' ELSE 'function' END AS type
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = $1 AND p.prokind IN ('f','p') ORDER BY p.proname, p.oid`
      : 'SELECT ROUTINE_NAME AS name, LOWER(ROUTINE_TYPE) AS type FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1', [schema])).rows, ['name', 'type'], 0);
    return { objects: [...relations.rows, ...routines.rows], truncated: relations.truncated || routines.truncated };
  });
}

export function describeDatabaseObject(profile: DatabaseProfile, object: ObjectRef, signal: AbortSignal) {
  return withDatabase(profile, signal, async (query) => {
    const pg = profile.engine === 'postgres';
    const marker = pg ? ['$1', '$2'] : ['?', '?'];
    const relation = ['table', 'view', 'materialized view'].includes(object.type);
    const columns = relation ? (await query(pg
      ? `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable,
            pg_get_expr(d.adbin, d.adrelid) AS default_value FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
            WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`
      : `SELECT column_name AS name, column_type AS type, is_nullable AS nullable, column_default AS default_value
          FROM information_schema.columns WHERE table_schema = ${marker[0]} AND table_name = ${marker[1]} ORDER BY ordinal_position`,
    [object.schema, object.name])).rows : [];
    const qualified = [object.schema, object.name].map((name) => identifier(profile.engine, name)).join('.');
    let definition = '';
    if (pg && (object.type === 'function' || object.type === 'procedure') && object.key) {
      const { rows } = await query(`SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.oid = $1::oid AND n.nspname = $2 AND p.proname = $3 AND p.prokind IN ('f', 'p')`, [object.key, object.schema, object.name]);
      definition = String(rows[0]?.definition ?? '');
    } else if (pg && (object.type === 'view' || object.type === 'materialized view')) {
      const { rows } = await query('SELECT pg_get_viewdef(to_regclass($1), true) AS definition', [qualified]);
      definition = String(rows[0]?.definition ?? '');
    } else if (pg && object.type === 'sequence') {
      const { rows } = await query(`SELECT data_type, start_value, min_value, max_value, increment_by, cycle, cache_size FROM pg_sequences WHERE schemaname = $1 AND sequencename = $2`, [object.schema, object.name]);
      definition = Object.entries(rows[0] ?? {}).map(([name, value]) => `${name} = ${value}`).join('\n');
    } else if (!pg && object.type !== 'materialized view') {
      const { rows } = await query(`SHOW CREATE ${object.type.toUpperCase()} ${qualified}`);
      definition = String(Object.entries(rows[0] ?? {}).find(([name]) => /^Create /i.test(name))?.[1] ?? '');
    }
    const metadata = object.type === 'table' || object.type === 'materialized view' ? (await query(pg
      ? `SELECT 'Index' AS kind, indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = $1 AND tablename = $2
         UNION ALL SELECT 'Constraint', co.conname, pg_get_constraintdef(co.oid) FROM pg_constraint co JOIN pg_class c ON c.oid = co.conrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2
         UNION ALL SELECT 'Trigger', t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND NOT t.tgisinternal ORDER BY 1, 2`
      : `SELECT 'Index' AS kind, index_name AS name, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ', ') AS definition
           FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? GROUP BY index_name
         UNION ALL SELECT 'Constraint', constraint_name, constraint_type FROM information_schema.table_constraints WHERE table_schema = ? AND table_name = ?
         UNION ALL SELECT 'Trigger', trigger_name, CONCAT(action_timing, ' ', event_manipulation, ' ', action_statement) FROM information_schema.triggers
           WHERE event_object_schema = ? AND event_object_table = ? ORDER BY 1, 2`,
    pg ? [object.schema, object.name] : [object.schema, object.name, object.schema, object.name, object.schema, object.name])).rows : [];
    return { columns, definition, metadata, preview: relation ? `SELECT * FROM ${qualified} LIMIT 100` : undefined };
  });
}

export interface QueryOptions { requestId?: string; sessionId?: string; page?: number; pageSize?: number }

/**
 * Runs one statement. Row-returning statements are read one page at a time (LIMIT/OFFSET around the statement), so
 * at most `pageSize + 1` rows cross the connection. Read-only profiles run inside a read-only transaction that is
 * always rolled back, after the statement passes the read-only filter.
 */
async function runStatement(profile: DatabaseProfile, query: Query, sql: string, options: QueryOptions, inTransaction: boolean) {
  const mysql = profile.engine === 'mysql';
  if (profile.readOnly) assertReadOnlyQuery(sql, mysql);
  const paging = options.page !== undefined && pageableStatement(sql, mysql) ? pagedQuery(sql, mysql, options.page, options.pageSize ?? 100) : null;
  const statement = paging?.sql ?? sql;
  const execute = async () => {
    const data = await query(statement);
    if (!paging) return result(data.rows, data.columns, data.affected);
    return {
      rows: data.rows.slice(0, paging.size), columns: data.columns, affected: Math.min(data.rows.length, paging.size), truncated: false,
      page: { index: Math.trunc(paging.offset / paging.size), size: paging.size, offset: paging.offset, hasMore: data.rows.length > paging.size },
    };
  };
  if (!profile.readOnly || inTransaction) return execute();
  await query(mysql ? 'START TRANSACTION READ ONLY' : 'BEGIN READ ONLY');
  try { return await execute(); }
  finally { await query('ROLLBACK').catch(() => {}); }
}

export async function runDatabaseQuery(profile: DatabaseProfile, sql: string, signal: AbortSignal, options: QueryOptions = {}) {
  if (!options.sessionId) return withDatabase(profile, signal, (query) => runStatement(profile, query, sql, options, false), options.requestId);
  const entry = session(options.sessionId, profile.id);
  if (entry.busy) throw new Error('A statement is already running in this transaction.');
  entry.busy = true;
  let cancelled = false;
  const cancel = async () => { if (cancelled) return; cancelled = true; await entry.connection.cancel(); };
  const stop = () => { void cancel(); };
  signal.addEventListener('abort', stop, { once: true });
  if (options.requestId) running.set(options.requestId, { cancel, cancelled: false });
  try {
    const data = await runStatement(profile, entry.connection.query, sql, options, true);
    entry.statements++;
    return { ...data, transaction: { sessionId: entry.id, statements: entry.statements } };
  } catch (error) {
    // PostgreSQL marks the transaction failed after an error; it can only be rolled back now.
    const message = cancelled ? 'Query cancelled.' : error instanceof Error ? error.message : String(error);
    throw new Error(profile.engine === 'postgres' ? `${message} The transaction can now only be rolled back.` : message);
  } finally {
    entry.busy = false;
    signal.removeEventListener('abort', stop);
    if (options.requestId) running.delete(options.requestId);
    if (!entry.connection.closed()) touch(entry);
  }
}

export function explainDatabaseQuery(profile: DatabaseProfile, sql: string, signal: AbortSignal, requestId?: string) {
  const statement = explainQuery(sql, profile.engine === 'mysql');
  return withDatabase(profile, signal, async (query) => {
    const data = await runStatement(profile, query, statement, {}, false);
    const value = data.rows[0] ? Object.values(data.rows[0])[0] : null;
    return { plan: value, raw: data.rows };
  }, requestId);
}

/**
 * Inserts parsed CSV rows into one table inside a single transaction. Any failing row rolls back the whole import and
 * names the row; nothing is partially written.
 */
export async function importDatabaseRows(profile: DatabaseProfile, target: { schema: string; table: string }, columns: string[], rows: (string | null)[][], signal: AbortSignal) {
  if (profile.readOnly) throw new Error('This profile is read-only. Edit the connection and allow writes to import rows.');
  if (!columns.length || columns.length > 200) throw new Error('Map at least one column.');
  if (!rows.length) throw new Error('The file has no data rows.');
  if (rows.length > 50000) throw new Error('Import at most 50,000 rows at a time.');
  const pg = profile.engine === 'postgres';
  const qualified = [target.schema, target.table].map((name) => identifier(profile.engine, name)).join('.');
  const columnList = columns.map((name) => identifier(profile.engine, name)).join(', ');
  const markers = columns.map((_, index) => (pg ? `$${index + 1}` : '?')).join(', ');
  const statement = `INSERT INTO ${qualified} (${columnList}) VALUES (${markers})`;
  return withDatabase(profile, signal, async (query) => {
    await query(pg ? 'BEGIN' : 'START TRANSACTION');
    let index = 0;
    try {
      for (; index < rows.length; index++) {
        signal.throwIfAborted();
        await query(statement, rows[index]);
      }
      await query('COMMIT');
    } catch (error) {
      await query('ROLLBACK').catch(() => {});
      const message = signal.aborted ? 'The import was cancelled' : error instanceof Error ? error.message : String(error);
      throw new Error(`${message}. Row ${index + 1} failed and the import was rolled back; no rows were added.`);
    }
    return { inserted: rows.length, target: `${target.schema}.${target.table}` };
  });
}

/**
 * Writes an export into a folder the user picked. The file appears complete or not at all (temporary file, then
 * rename), and an existing file is replaced only when `overwrite` is set.
 */
export async function writeDatabaseExport(folder: string, name: string, content: string, overwrite: boolean) {
  const { mkdtemp, rename, rm, stat, writeFile } = await import('node:fs/promises');
  const path = await import('node:path');
  if (!path.isAbsolute(folder)) throw new Error('Choose a folder for the export.');
  if (!/^[^/\\:*?"<>|\0]{1,180}\.(csv|json)$/i.test(name) || name.startsWith('.')) throw new Error('Use a file name like results.csv or results.json without folders.');
  const folderStat = await stat(folder).catch(() => null);
  if (!folderStat?.isDirectory()) throw new Error('The export folder no longer exists. Choose another folder.');
  const target = path.join(folder, name);
  if (!overwrite && await stat(target).then(() => true, () => false)) {
    const error = new Error(`${name} already exists in that folder. Confirm replacing it or choose another name.`);
    (error as Error & { code?: string }).code = 'EEXIST';
    throw error;
  }
  let scratch = '';
  try {
    scratch = await mkdtemp(path.join(folder, '.vibeforge-export-'));
    const temporary = path.join(scratch, name);
    await writeFile(temporary, content, { flag: 'wx', mode: 0o644 });
    await rename(temporary, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(code === 'EACCES' || code === 'EPERM' ? 'VibeForge cannot write to that folder. Choose a folder you can write to; nothing was written.'
      : code === 'ENOSPC' ? 'The disk is full; nothing was written.' : `The export was not written: ${(error as Error).message}`);
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
  return { path: target, bytes: Buffer.byteLength(content) };
}
