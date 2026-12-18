// Local project-management store: one SQLite file (Node's built-in node:sqlite, so nothing is added to the installer)
// under VIBEFORGE_DATA_DIR. Records keep NocoDB's shape (Title-case keys, Id, CreatedAt, UpdatedAt) so callers and
// the getField helpers work the same with either provider. Links (Project ID, Task ID, Plan ID) are real foreign-key
// columns; other fields live in a JSON column so a field added by a caller is kept rather than dropped.
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync, SqlValue } from 'node:sqlite';
import { canonicalField, canonicalFields, MANAGEMENT_TABLES, refValue, SAFE_FIELD, StorageError, TABLE_LABELS, TABLE_REFS, type ManagementTable, type RefSpec } from './storage-tables.ts';

export const DB_FILE = 'vibeforge.db';
const BACKUP_DIR = 'backups';
const KEEP_AUTOMATIC_BACKUPS = 10;

type Row = Record<string, SqlValue>;
export type StoredRecord = Record<string, unknown> & { Id: number; CreatedAt: string; UpdatedAt: string };
export interface ListParams { where?: string; limit?: number; offset?: number; sort?: string; fields?: string }
export interface ListResult<T> { list: T[]; pageInfo: { totalRows: number; page: number; pageSize: number; isFirstPage: boolean; isLastPage: boolean } }

/** Directory that holds the local database and its backups. */
export function dataDir(): string {
  return process.env.VIBEFORGE_DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), '.vibeforge', 'data');
}

function sqlite(): typeof import('node:sqlite') {
  const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  const mod = getBuiltin?.call(process, 'node:sqlite') as typeof import('node:sqlite') | undefined;
  if (!mod?.DatabaseSync) throw new StorageError('This runtime has no built-in SQLite (node:sqlite). Local storage needs Node 22.13 or newer.', 500);
  return mod;
}

const now = () => new Date().toISOString();
const sqlString = (text: string) => `'${text.replace(/'/g, "''")}'`;
const jsonPath = (field: string) => {
  if (!SAFE_FIELD.test(field)) throw new StorageError(`"${field}" is not a field name that can be queried.`, 400);
  return sqlString(`$."${field}"`);
};

// ---------------------------------------------------------------------------------------------------------------
// Schema and versioned migrations. Each step runs in one transaction and raises user_version; a database written by
// a newer VibeForge is refused rather than changed. A copy is taken before an existing database is migrated.

function tableSql(table: ManagementTable): string {
  const refs = TABLE_REFS[table].map((ref) => `${ref.column} INTEGER REFERENCES ${ref.table}(Id) ON DELETE ${ref.onDelete}`);
  return `CREATE TABLE ${table} (
    Id INTEGER PRIMARY KEY AUTOINCREMENT,
    ${refs.map((ref) => `${ref},`).join('\n    ')}
    data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data)),
    CreatedAt TEXT NOT NULL,
    UpdatedAt TEXT NOT NULL
  );`;
}

const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  // 1: management tables, their link and lookup indexes, and the bookkeeping for moving data between providers.
  (db) => {
    for (const table of MANAGEMENT_TABLES) db.exec(tableSql(table));
    db.exec(`
      CREATE INDEX tasks_project ON tasks(project_id, json_extract(data, '$."Status"'));
      CREATE INDEX task_plans_project ON task_plans(project_id);
      CREATE INDEX task_plans_task ON task_plans(task_id);
      CREATE INDEX schedules_project ON schedules(project_id, json_extract(data, '$."Scheduled Date"'));
      CREATE INDEX schedules_task ON schedules(task_id);
      CREATE INDEX schedules_plan ON schedules(plan_id);
      CREATE INDEX daily_logs_project ON daily_logs(project_id, json_extract(data, '$."Date"'));
      CREATE INDEX daily_logs_task ON daily_logs(task_id);
      CREATE INDEX weekly_logs_project ON weekly_logs(project_id, json_extract(data, '$."Week Start"'));
      CREATE INDEX agent_runs_project ON agent_runs(project_id, CreatedAt);
      CREATE INDEX agent_runs_task ON agent_runs(task_id);
      CREATE TABLE storage_migration_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        direction TEXT NOT NULL CHECK (direction IN ('local-to-nocodb', 'nocodb-to-local')),
        peer TEXT NOT NULL,
        status TEXT NOT NULL,
        phase TEXT NOT NULL,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT,
        progress TEXT NOT NULL DEFAULT '{}',
        report TEXT,
        error TEXT,
        choice TEXT
      );
      CREATE TABLE storage_migration_map (
        direction TEXT NOT NULL,
        peer TEXT NOT NULL,
        table_name TEXT NOT NULL,
        source_id INTEGER NOT NULL,
        dest_id INTEGER NOT NULL,
        how TEXT NOT NULL,
        run_id INTEGER NOT NULL,
        migrated_at TEXT NOT NULL,
        PRIMARY KEY (direction, peer, table_name, source_id)
      );
      CREATE INDEX storage_migration_map_dest ON storage_migration_map(direction, peer, table_name, dest_id);
    `);
  },
  // 2: unattended task runs (src/lib/task-run-store.ts). Run state always lives here, whichever provider holds the tasks,
  // so task IDs are plain numbers. The partial index allows one active run.
  (db) => db.exec(`
    CREATE TABLE task_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL,
      data TEXT NOT NULL CHECK (json_valid(data)),
      usage TEXT NOT NULL CHECK (json_valid(usage)),
      stop_reason TEXT NOT NULL DEFAULT '',
      owner TEXT,
      owner_seen INTEGER,
      auto_resumes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE UNIQUE INDEX task_runs_one_active ON task_runs((1)) WHERE status IN ('running', 'paused', 'interrupted');
    CREATE TABLE task_run_items (
      run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      status TEXT NOT NULL,
      token TEXT,
      data TEXT NOT NULL CHECK (json_valid(data)),
      PRIMARY KEY (run_id, task_id)
    );
    CREATE INDEX task_run_items_task ON task_run_items(task_id);
    CREATE TABLE task_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
      task_id INTEGER,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX task_run_events_run ON task_run_events(run_id, id);
  `),
];
export const SCHEMA_VERSION = MIGRATIONS.length;

function userVersion(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
}

function migrate(db: DatabaseSync, file: string) {
  const version = userVersion(db);
  if (version > SCHEMA_VERSION) {
    throw new StorageError(`The local database (${file}) was written by a newer VibeForge (schema ${version}; this version reads up to ${SCHEMA_VERSION}). Update VibeForge, or restore an older backup from Settings → Data Storage.`, 409);
  }
  if (version === SCHEMA_VERSION) return;
  if (version > 0) backupTo(db, path.join(path.dirname(file), BACKUP_DIR, `before-schema-${version + 1}-${stamp()}.db`));
  for (let next = version; next < SCHEMA_VERSION; next++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      MIGRATIONS[next](db);
      db.exec(`PRAGMA user_version = ${next + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new StorageError(`Updating the local database to schema ${next + 1} failed and was rolled back: ${error instanceof Error ? error.message : String(error)}`, 500);
    }
  }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function backupTo(db: DatabaseSync, target: string) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) throw new StorageError(`${target} already exists.`, 409);
  db.exec(`VACUUM INTO ${sqlString(target)}`);
  // Backups are copies to read or restore, never a second place to write.
  fs.chmodSync(target, 0o444);
  return target;
}

// ---------------------------------------------------------------------------------------------------------------
// NocoDB v1 where clauses: (Field,op,value) joined with ~and / ~or, groups in parentheses, ~not before a group.

type WhereNode = { kind: 'cond'; field: string; op: string; value: string } | { kind: 'group'; join: 'and' | 'or'; items: WhereNode[]; not?: boolean[] };

export function parseWhere(input: string): WhereNode {
  let index = 0;
  const text = input.trim();
  const fail = (why: string): never => { throw new StorageError(`The filter "${input}" could not be read: ${why}.`, 400); };
  function group(): WhereNode {
    const items: WhereNode[] = [];
    const nots: boolean[] = [];
    let join: 'and' | 'or' | undefined;
    for (;;) {
      let not = false;
      if (text.startsWith('~not', index)) { not = true; index += 4; }
      if (text[index] !== '(') fail(`expected "(" at ${index}`);
      items.push(term());
      nots.push(not);
      if (index >= text.length || text[index] === ')') break;
      const match = /^~(and|or)/.exec(text.slice(index));
      if (!match) fail(`expected ~and or ~or at ${index}`);
      const next = match![1] as 'and' | 'or';
      if (join && join !== next) fail('mixing ~and and ~or needs parentheses');
      join = next;
      index += match![0].length;
    }
    return items.length === 1 && !nots[0] ? items[0] : { kind: 'group', join: join ?? 'and', items, not: nots };
  }
  function term(): WhereNode {
    index++; // (
    if (text[index] === '(' || text.startsWith('~not', index)) {
      const inner = group();
      if (text[index] !== ')') fail('unclosed group');
      index++;
      return inner;
    }
    let depth = 0;
    const start = index;
    for (; index < text.length; index++) {
      if (text[index] === '(') depth++;
      else if (text[index] === ')') { if (depth === 0) break; depth--; }
    }
    if (index >= text.length) fail('missing ")"');
    const body = text.slice(start, index);
    index++;
    const first = body.indexOf(',');
    const second = first < 0 ? -1 : body.indexOf(',', first + 1);
    if (first < 0) fail(`"${body}" needs a field and an operator`);
    const field = body.slice(0, first).trim();
    const op = (second < 0 ? body.slice(first + 1) : body.slice(first + 1, second)).trim().toLowerCase();
    const value = second < 0 ? '' : body.slice(second + 1);
    return { kind: 'cond', field, op, value };
  }
  if (!text) return { kind: 'group', join: 'and', items: [] };
  const node = group();
  if (index < text.length) fail(`unexpected "${text.slice(index)}"`);
  return node;
}

function fieldExpr(table: ManagementTable, raw: string): { sql: string; numeric: boolean } {
  const field = canonicalField(table, raw.trim());
  if (field === 'Id') return { sql: 'Id', numeric: true };
  if (field === 'CreatedAt' || field === 'UpdatedAt' || field === 'created_at' || field === 'updated_at') return { sql: field.startsWith('C') || field.startsWith('c') ? 'CreatedAt' : 'UpdatedAt', numeric: false };
  const ref = TABLE_REFS[table].find((spec) => spec.field === field);
  if (ref) return { sql: ref.column, numeric: true };
  return { sql: `json_extract(data, ${jsonPath(field)})`, numeric: false };
}

function whereSql(table: ManagementTable, node: WhereNode, params: SqlValue[]): string {
  if (node.kind === 'group') {
    if (!node.items.length) return '1';
    return `(${node.items.map((item, i) => `${node.not?.[i] ? 'NOT ' : ''}${whereSql(table, item, params)}`).join(node.join === 'and' ? ' AND ' : ' OR ')})`;
  }
  const { sql, numeric } = fieldExpr(table, node.field);
  const value = node.value;
  const asNumber = /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value.trim()) : null;
  const compare = (operator: string) => {
    if (numeric) {
      if (asNumber === null) return '0';
      params.push(asNumber);
      return `${sql} ${operator} ?`;
    }
    if (asNumber !== null && operator !== '=' && operator !== '!=') { params.push(asNumber); return `${sql} ${operator} ?`; }
    params.push(value);
    // Values written as text or as numbers compare the same way NocoDB shows them.
    return `CAST(${sql} AS TEXT) ${operator} ?`;
  };
  switch (node.op) {
    case 'eq': return compare('=');
    case 'neq': case 'ne': return `(${sql} IS NULL OR ${compare('!=')})`;
    case 'gt': return compare('>');
    case 'lt': return compare('<');
    case 'ge': case 'gte': return compare('>=');
    case 'le': case 'lte': return compare('<=');
    case 'like': params.push(value.includes('%') ? value : `%${value}%`); return `CAST(${sql} AS TEXT) LIKE ?`;
    case 'nlike': params.push(value.includes('%') ? value : `%${value}%`); return `(${sql} IS NULL OR CAST(${sql} AS TEXT) NOT LIKE ?)`;
    case 'blank': case 'empty': return `(${sql} IS NULL OR CAST(${sql} AS TEXT) = '')`;
    case 'notblank': case 'notempty': return `(${sql} IS NOT NULL AND CAST(${sql} AS TEXT) != '')`;
    case 'is': return /^not ?null$/i.test(value.trim()) ? `${sql} IS NOT NULL` : `${sql} IS NULL`;
    case 'isnot': return /^null$/i.test(value.trim()) ? `${sql} IS NOT NULL` : `${sql} IS NULL`;
    case 'in': case 'anyof': {
      const values = value.split(',').map((item) => item.trim()).filter(Boolean);
      if (!values.length) return '0';
      params.push(...values);
      return `CAST(${sql} AS TEXT) IN (${values.map(() => '?').join(', ')})`;
    }
    default: throw new StorageError(`The filter operator "${node.op}" is not supported by local storage.`, 400);
  }
}

function orderSql(table: ManagementTable, sort?: string): string {
  const parts = (sort ?? '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const desc = part.startsWith('-');
    const { sql } = fieldExpr(table, part.replace(/^[-+]/, ''));
    return `${sql} ${desc ? 'DESC' : 'ASC'}`;
  });
  return [...parts, 'Id ASC'].join(', ');
}

// ---------------------------------------------------------------------------------------------------------------

export interface LocalCounts { [table: string]: number }
export interface BackupInfo { file: string; name: string; bytes: number; createdAt: string; kind: 'automatic' | 'migration' | 'manual' | 'import' }

export class LocalStore {
  readonly dir: string;
  readonly file: string;
  readonly db: DatabaseSync;
  readOnly: boolean;

  constructor(dir: string, options: { readOnly?: boolean; file?: string } = {}) {
    this.dir = dir;
    this.file = options.file ?? path.join(dir, DB_FILE);
    this.readOnly = Boolean(options.readOnly);
    if (!this.readOnly) fs.mkdirSync(dir, { recursive: true });
    const { DatabaseSync } = sqlite();
    try {
      this.db = new DatabaseSync(this.file, { readOnly: this.readOnly, enableForeignKeyConstraints: true, timeout: 5000 });
    } catch (error) {
      throw new StorageError(`The local database ${this.file} could not be opened: ${error instanceof Error ? error.message : String(error)}`, 500);
    }
    try {
      this.db.exec('PRAGMA foreign_keys = ON');
      if (!this.readOnly) {
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
        migrate(this.db, this.file);
      } else if (userVersion(this.db) > SCHEMA_VERSION) {
        throw new StorageError(`${this.file} was written by a newer VibeForge.`, 409);
      }
    } catch (error) {
      this.db.close();
      throw error instanceof StorageError ? error : new StorageError(`The local database ${this.file} could not be prepared: ${error instanceof Error ? error.message : String(error)}`, 500);
    }
  }

  close() { if (this.db.isOpen) this.db.close(); }

  private writable() {
    if (this.readOnly) throw new StorageError('This is a read-only backup. Restore it from Settings → Data Storage to work with it.', 409);
  }

  /** Runs fn in one transaction; nested calls join the outer one. */
  transaction<T>(fn: () => T): T {
    this.writable();
    if (this.depth++ > 0) { try { return fn(); } finally { this.depth--; } }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.depth--;
    }
  }
  private depth = 0;

  private toRecord(table: ManagementTable, row: Row): StoredRecord {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(String(row.data ?? '{}')); } catch { /* the CHECK constraint keeps this valid */ }
    const record: StoredRecord = { Id: Number(row.Id), ...data, CreatedAt: String(row.CreatedAt), UpdatedAt: String(row.UpdatedAt) };
    for (const ref of TABLE_REFS[table]) record[ref.field] = row[ref.column] === null || row[ref.column] === undefined ? null : Number(row[ref.column]);
    return record;
  }

  private columns(table: ManagementTable) {
    return ['Id', ...TABLE_REFS[table].map((ref) => ref.column), 'data', 'CreatedAt', 'UpdatedAt'].join(', ');
  }

  list(table: ManagementTable, params: ListParams = {}): ListResult<StoredRecord> {
    const limit = Math.min(Math.max(Math.trunc(Number(params.limit) || 25), 1), 1000);
    const offset = Math.max(Math.trunc(Number(params.offset) || 0), 0);
    const values: SqlValue[] = [];
    const where = params.where ? whereSql(table, parseWhere(params.where), values) : '1';
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...values)?.n ?? 0);
    const rows = this.db.prepare(`SELECT ${this.columns(table)} FROM ${table} WHERE ${where} ORDER BY ${orderSql(table, params.sort)} LIMIT ? OFFSET ?`).all(...values, limit, offset);
    let list = rows.map((row) => this.toRecord(table, row));
    if (params.fields) {
      const wanted = new Set(['Id', ...params.fields.split(',').map((name) => canonicalField(table, name.trim()))]);
      list = list.map((record) => Object.fromEntries(Object.entries(record).filter(([key]) => wanted.has(key))) as StoredRecord);
    }
    return { list, pageInfo: { totalRows: total, page: Math.floor(offset / limit) + 1, pageSize: limit, isFirstPage: offset === 0, isLastPage: offset + rows.length >= total } };
  }

  get(table: ManagementTable, id: number): StoredRecord {
    const row = Number.isInteger(id) && id > 0 ? this.db.prepare(`SELECT ${this.columns(table)} FROM ${table} WHERE Id = ?`).get(id) : undefined;
    if (!row) throw new StorageError(`${TABLE_LABELS[table].replace(/s$/, '')} ${id} was not found.`, 404);
    return this.toRecord(table, row);
  }

  private refColumns(table: ManagementTable, fields: Record<string, unknown>): Map<RefSpec, number | null> {
    const refs = new Map<RefSpec, number | null>();
    for (const ref of TABLE_REFS[table]) {
      if (!(ref.field in fields)) continue;
      const raw = fields[ref.field];
      const id = refValue(raw);
      // 0 means "no link" (the planner saves plans with Task ID 0).
      if (raw !== null && raw !== '' && raw !== undefined && Number(raw) !== 0 && id === null) throw new StorageError(`${ref.field} must be a record number, not "${String(raw)}".`, 400);
      refs.set(ref, id);
      delete fields[ref.field];
    }
    return refs;
  }

  private explainConstraint(table: ManagementTable, refs: Map<RefSpec, number | null>, error: unknown): never {
    const message = error instanceof Error ? error.message : String(error);
    if (/FOREIGN KEY/i.test(message)) {
      const missing = [...refs].find(([ref, id]) => id !== null && !this.db.prepare(`SELECT 1 FROM ${ref.table} WHERE Id = ?`).get(id));
      if (missing) throw new StorageError(`${missing[0].field} ${missing[1]} does not exist, so this ${TABLE_LABELS[table].toLowerCase().replace(/s$/, '')} cannot link to it.`, 400);
    }
    throw new StorageError(`Local storage refused the change: ${message}`, 500);
  }

  create(table: ManagementTable, data: Record<string, unknown>, options: { createdAt?: string; updatedAt?: string } = {}): StoredRecord {
    this.writable();
    const fields = canonicalFields(table, data);
    const refs = this.refColumns(table, fields);
    const created = options.createdAt || now();
    const columns = [...[...refs.keys()].map((ref) => ref.column), 'data', 'CreatedAt', 'UpdatedAt'];
    const values: SqlValue[] = [...refs.values(), JSON.stringify(fields), created, options.updatedAt || created];
    try {
      const result = this.db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values);
      return this.get(table, Number(result.lastInsertRowid));
    } catch (error) {
      if (error instanceof StorageError) throw error;
      return this.explainConstraint(table, refs, error);
    }
  }

  update(table: ManagementTable, id: number, data: Record<string, unknown>): StoredRecord {
    this.writable();
    return this.transaction(() => {
      const current = this.get(table, id);
      const fields = canonicalFields(table, data);
      const refs = this.refColumns(table, fields);
      const stored = Object.fromEntries(Object.entries(current).filter(([key]) => !['Id', 'CreatedAt', 'UpdatedAt'].includes(key) && !TABLE_REFS[table].some((ref) => ref.field === key)));
      const sets = [...[...refs.keys()].map((ref) => `${ref.column} = ?`), 'data = ?', 'UpdatedAt = ?'];
      try {
        this.db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE Id = ?`).run(...refs.values(), JSON.stringify({ ...stored, ...fields }), now(), id);
      } catch (error) {
        return this.explainConstraint(table, refs, error);
      }
      return this.get(table, id);
    });
  }

  delete(table: ManagementTable, id: number) {
    this.writable();
    const result = this.db.prepare(`DELETE FROM ${table} WHERE Id = ?`).run(id);
    if (Number(result.changes) === 0) throw new StorageError(`${TABLE_LABELS[table].replace(/s$/, '')} ${id} was not found.`, 404);
  }

  /** Record IDs, per table, that belong to a project. */
  projectRecordIds(projectId: number): Record<string, number[]> {
    const owned: Record<string, number[]> = {};
    for (const table of MANAGEMENT_TABLES) {
      if (!TABLE_REFS[table].some((ref) => ref.column === 'project_id')) continue;
      owned[table] = this.db.prepare(`SELECT Id FROM ${table} WHERE project_id = ? ORDER BY Id`).all(projectId).map((row) => Number(row.Id));
    }
    return owned;
  }

  /** Deletes a project and everything it owns in one transaction. */
  deleteProjectWithRecords(projectId: number, childOrder: readonly string[]): Record<string, number> {
    return this.transaction(() => {
      this.get('projects', projectId);
      const removed: Record<string, number> = {};
      for (const table of childOrder) removed[table] = Number(this.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(projectId).changes);
      this.delete('projects', projectId);
      return removed;
    });
  }

  counts(): LocalCounts {
    return Object.fromEntries(MANAGEMENT_TABLES.map((table) => [table, Number(this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0)]));
  }

  /** Records of a table in Id order, one page at a time, so a whole table is never held in memory. */
  *pages(table: ManagementTable, pageSize = 200): Generator<StoredRecord[]> {
    let after = 0;
    for (;;) {
      const rows = this.db.prepare(`SELECT ${this.columns(table)} FROM ${table} WHERE Id > ? ORDER BY Id LIMIT ?`).all(after, pageSize);
      if (!rows.length) return;
      yield rows.map((row) => this.toRecord(table, row));
      after = Number(rows[rows.length - 1].Id);
    }
  }

  integrity(): string[] {
    const problems = this.db.prepare('PRAGMA quick_check').all().map((row) => String(Object.values(row)[0])).filter((line) => line !== 'ok');
    const fk = this.db.prepare('PRAGMA foreign_key_check').all();
    if (fk.length) problems.push(`${fk.length} record${fk.length > 1 ? 's' : ''} link to missing records.`);
    return problems;
  }

  backupDir() { return path.join(this.dir, BACKUP_DIR); }

  /** A consistent read-only copy of the database. */
  backup(kind: BackupInfo['kind'] = 'manual'): BackupInfo {
    const target = backupTo(this.db, path.join(this.backupDir(), `${kind}-${stamp()}.db`));
    if (kind === 'automatic') pruneBackups(this.backupDir(), 'automatic', KEEP_AUTOMATIC_BACKUPS);
    return describeBackup(target);
  }
}

function describeBackup(file: string): BackupInfo {
  const stat = fs.statSync(file);
  const name = path.basename(file);
  const kind = (['automatic', 'migration', 'manual', 'import'] as const).find((prefix) => name.startsWith(prefix)) ?? 'automatic';
  return { file, name, bytes: stat.size, createdAt: stat.mtime.toISOString(), kind };
}

function pruneBackups(dir: string, kind: string, keep: number) {
  const files = fs.readdirSync(dir).filter((name) => name.startsWith(`${kind}-`) && name.endsWith('.db')).sort();
  for (const name of files.slice(0, Math.max(files.length - keep, 0))) {
    const file = path.join(dir, name);
    fs.chmodSync(file, 0o644);
    fs.rmSync(file);
  }
}

export function listBackups(dir = dataDir()): BackupInfo[] {
  const folder = path.join(dir, BACKUP_DIR);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter((name) => name.endsWith('.db')).map((name) => describeBackup(path.join(folder, name))).sort((a, b) => b.name.localeCompare(a.name));
}

/** Resolves a backup name to its file, refusing anything outside the backup folder. */
export function backupFile(name: string, dir = dataDir()): string {
  if (!/^[\w.-]+\.db$/.test(name)) throw new StorageError(`${name} is not a backup name.`, 400);
  const file = path.join(dir, BACKUP_DIR, name);
  if (!fs.existsSync(file)) throw new StorageError(`The backup ${name} no longer exists.`, 404);
  return file;
}

/** Counts in a backup, opened read-only. */
export function backupCounts(name: string, dir = dataDir()): LocalCounts {
  const store = new LocalStore(dir, { readOnly: true, file: backupFile(name, dir) });
  try { return store.counts(); } finally { store.close(); }
}

// ---------------------------------------------------------------------------------------------------------------
// One open connection per data directory, kept across hot reloads.

const holder = globalThis as unknown as { __vibeforgeLocalStore?: LocalStore; __vibeforgeLocalSchema?: number };

export function localStore(): LocalStore {
  const dir = dataDir();
  const open = holder.__vibeforgeLocalStore;
  // A connection opened before a hot reload raised the schema is reopened, so the new migration runs.
  if (open && open.dir === dir && open.db.isOpen && (holder.__vibeforgeLocalSchema ?? 1) >= SCHEMA_VERSION) return open;
  open?.close();
  holder.__vibeforgeLocalStore = new LocalStore(dir);
  holder.__vibeforgeLocalSchema = SCHEMA_VERSION;
  return holder.__vibeforgeLocalStore;
}

export function closeLocalStore() {
  holder.__vibeforgeLocalStore?.close();
  holder.__vibeforgeLocalStore = undefined;
}

/** Whether a local database file exists yet (opening one creates it). */
export const localDatabaseExists = (dir = dataDir()) => fs.existsSync(path.join(dir, DB_FILE));

/**
 * Replaces the live database with a backup. The current database is first saved as a backup itself, so a restore can
 * be undone. The live file is closed while it is swapped.
 */
export function restoreBackup(name: string, dir = dataDir()): BackupInfo {
  const source = backupFile(name, dir);
  const check = new LocalStore(dir, { readOnly: true, file: source });
  const problems = check.integrity();
  check.close();
  if (problems.length) throw new StorageError(`The backup ${name} is damaged (${problems.join('; ')}); choose another.`, 422);
  let saved: BackupInfo | undefined;
  if (localDatabaseExists(dir)) {
    const current = localStore();
    if (current.dir === dir) saved = current.backup('automatic');
  }
  closeLocalStore();
  const live = path.join(dir, DB_FILE);
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(live + suffix, { force: true });
  fs.copyFileSync(source, live);
  fs.chmodSync(live, 0o644);
  // A backup taken while a migration waited for its final choice still says so; that choice no longer applies.
  localStore().db.prepare("UPDATE storage_migration_runs SET status = 'cancelled', updated_at = ? WHERE status IN ('running', 'verified')").run(now());
  return saved ?? describeBackup(source);
}

/**
 * Moves a damaged database aside (kept, renamed) and starts an empty one. Used only from an explicit recovery action.
 */
export function setAsideDatabase(dir = dataDir()): string {
  closeLocalStore();
  const live = path.join(dir, DB_FILE);
  const aside = path.join(dir, BACKUP_DIR, `damaged-${stamp()}.db.broken`);
  fs.mkdirSync(path.dirname(aside), { recursive: true });
  if (fs.existsSync(live)) fs.renameSync(live, aside);
  for (const suffix of ['-wal', '-shm']) fs.rmSync(live + suffix, { force: true });
  localStore();
  return aside;
}
