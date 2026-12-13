import { Client } from 'pg';
import { checkServerIdentity } from 'node:tls';
import { createConnection as connectSocket } from 'node:net';
import { getProfile, type DatabaseProfile } from './profiles';
import { openSshTunnel } from './ssh';
import { assertReadOnlyQuery } from '../database-read-only';

type Rows = Record<string, unknown>[];
export interface DatabaseResult { rows: Rows; columns: string[]; affected: number; truncated: boolean }
type Query = (sql: string, values?: string[]) => Promise<DatabaseResult>;
export const databaseObjectTypes = ['table', 'view', 'materialized view', 'sequence', 'function', 'procedure'] as const;
export type ObjectType = typeof databaseObjectTypes[number];
type ObjectRef = { schema: string; name: string; type: ObjectType; key?: string };

function result(rows: Rows, columns: string[], affected: number): DatabaseResult {
  return { rows: rows.slice(0, 500), columns, affected, truncated: rows.length > 500 };
}

function identifier(engine: DatabaseProfile['engine'], value: string) {
  const quote = engine === 'postgres' ? '"' : '`';
  return quote + value.split(quote).join(quote + quote) + quote;
}

async function withDatabase<T>(profile: DatabaseProfile, inputSignal: AbortSignal, work: (query: Query) => Promise<T>) {
  const signal = AbortSignal.any([inputSignal, AbortSignal.timeout(22000)]);
  const tunnel = profile.vpsId ? await openSshTunnel(getProfile('vps', profile.vpsId), profile, signal) : undefined;
  const config = {
    host: tunnel ? '127.0.0.1' : profile.host, port: tunnel?.port ?? profile.port,
    user: profile.username, password: profile.password, database: profile.database,
  };
  try {
    signal.throwIfAborted();
    if (profile.engine === 'postgres') {
      const client = new Client({
        ...config, host: profile.socketPath || config.host, connectionTimeoutMillis: 8000, statement_timeout: 12000, query_timeout: 14000,
        ssl: profile.tls ? { rejectUnauthorized: true, ca: profile.tlsCa, servername: profile.host, checkServerIdentity: (_host, cert) => checkServerIdentity(profile.host, cert) } : undefined,
      });
      const stop = () => { void client.end().catch(() => {}); };
      client.on('error', stop);
      signal.addEventListener('abort', stop, { once: true });
      try {
        await client.connect();
        return await work(async (text, values = []) => {
          signal.throwIfAborted();
          const options = { text, values, queryMode: 'extended' as const };
          const data = await client.query(options);
          return result(data.rows, data.fields.map((field) => field.name), data.rowCount ?? data.rows.length);
        });
      } finally {
        signal.removeEventListener('abort', stop);
        await client.end().catch(() => {});
      }
    }
    const { createConnection } = await import('mysql2/promise');
    const client = await createConnection({
      ...config, socketPath: profile.socketPath, connectTimeout: 8000, multipleStatements: false,
      ...(tunnel && { host: profile.host, stream: () => connectSocket(tunnel.port, '127.0.0.1') }),
      serverPublicKey: profile.mysqlPublicKey,
      ssl: profile.tls ? { rejectUnauthorized: true, verifyIdentity: true, ca: profile.tlsCa } : undefined,
    });
    const stop = () => client.destroy();
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await work(async (sql, values = []) => {
        signal.throwIfAborted();
        const options = { sql, timeout: 12000 };
        const [data, fields] = values.length ? await client.execute(options, values) : await client.query(options);
        if (Array.isArray(data)) return result(data as Rows, fields?.map((field) => field.name) ?? [], data.length);
        return result([], [], 'affectedRows' in data ? data.affectedRows : 0);
      });
    } finally {
      signal.removeEventListener('abort', stop);
      client.destroy();
    }
  } finally {
    tunnel?.close();
  }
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
    const relations = await query(pg
      ? `SELECT c.relname AS name, CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence' ELSE 'table' END AS type
           FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relkind IN ('r','p','f','v','m','S') ORDER BY 1`
      : `SELECT table_name AS name, CASE WHEN table_type = 'VIEW' THEN 'view' WHEN table_type = 'SEQUENCE' THEN 'sequence' ELSE 'table' END AS type
           FROM information_schema.tables WHERE table_schema = ${marker} ORDER BY 1`, [schema]);
    const routines = await query(pg
      ? `SELECT p.proname AS name, p.oid::text AS key, pg_get_function_identity_arguments(p.oid) AS arguments,
           CASE WHEN p.prokind = 'p' THEN 'procedure' ELSE 'function' END AS type
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = $1 AND p.prokind IN ('f','p') ORDER BY p.proname, p.oid`
      : 'SELECT ROUTINE_NAME AS name, LOWER(ROUTINE_TYPE) AS type FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1', [schema]);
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

export function runDatabaseQuery(profile: DatabaseProfile, sql: string, signal: AbortSignal) {
  return withDatabase(profile, signal, async (query) => {
    if (!profile.readOnly) return query(sql);
    assertReadOnlyQuery(sql, profile.engine === 'mysql');
    await query(profile.engine === 'postgres' ? 'BEGIN READ ONLY' : 'START TRANSACTION READ ONLY');
    try { return await query(sql); }
    finally { await query('ROLLBACK').catch(() => {}); }
  });
}
