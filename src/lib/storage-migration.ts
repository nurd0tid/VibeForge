// Moves project-management records between the local database and NocoDB, in either direction, as one explicit
// operation (there is no two-way sync). Steps: validate the connection and destination schema, inventory both sides,
// preview conflicts and duplicates, migrate idempotently, verify, report. Each source record's destination Id is saved
// as soon as it is written, so a failed or interrupted run resumes where it stopped, and a record created just before
// a crash is recognised by its fingerprint instead of being written twice. Links (Project, Task, Plan) are translated
// to the destination's Ids. Records are read a page at a time.
import { createHash } from 'node:crypto';
import { localStore, type LocalStore } from './local-store.ts';
import { forgetNocoTables, isNocoDBConfigured, nocoPeerKey, nocoTableColumns, remoteCreateRecord, remoteGetRecord, remoteListRecords, tableIdsFromMeta } from './nocodb.ts';
import { readStorageSettings, setStorageMode, writeStorageSettings } from './storage-mode.ts';
import { canonicalFields, comparable, fingerprint, FINGERPRINT_FIELDS, MANAGEMENT_TABLES, REQUIRED_COLUMNS, StorageError, SYSTEM_KEYS, TABLE_LABELS, TABLE_REFS, type ManagementTable } from './storage-tables.ts';
import { envSecret } from './secret-box.ts';

export type Direction = 'local-to-nocodb' | 'nocodb-to-local';
type Rec = Record<string, unknown> & { Id: number };

interface Side {
  name: 'Local storage' | 'NocoDB';
  pages(table: ManagementTable): AsyncGenerator<Rec[]>;
  count(table: ManagementTable): Promise<number>;
  get(table: ManagementTable, id: number): Promise<Rec | null>;
  create(table: ManagementTable, fields: Record<string, unknown>, times: { createdAt?: string; updatedAt?: string }): Promise<number>;
  /** Field names the table accepts; null when any field is kept. */
  columns(table: ManagementTable): Promise<Set<string> | null>;
}

const PAGE = 100;

function localSide(store: LocalStore): Side {
  return {
    name: 'Local storage',
    async *pages(table) { for (const page of store.pages(table, PAGE)) yield page as Rec[]; },
    async count(table) { return store.counts()[table] ?? 0; },
    async get(table, id) { try { return store.get(table, id) as Rec; } catch (error) { if (error instanceof StorageError && error.status === 404) return null; throw error; } },
    async create(table, fields, times) { return store.create(table, fields, times).Id; },
    async columns() { return null; },
  };
}

function nocoSide(): Side {
  return {
    name: 'NocoDB',
    async *pages(table) {
      for (let offset = 0; ; offset += PAGE) {
        const page = await remoteListRecords<Rec>(table, { limit: PAGE, offset });
        if (page.list.length) yield page.list;
        if (page.list.length < PAGE || page.pageInfo?.isLastPage) return;
      }
    },
    async count(table) { return (await remoteListRecords<Rec>(table, { limit: 1, fields: 'Id' })).pageInfo?.totalRows ?? 0; },
    async get(table, id) {
      try { return await remoteGetRecord<Rec>(table, id); } catch (error) { if (error instanceof StorageError && error.status === 404) return null; throw error; }
    },
    async create(table, fields) {
      const record = await remoteCreateRecord<Rec>(table, fields);
      const id = Number(record?.Id);
      if (!Number.isInteger(id) || id <= 0) throw new StorageError(`NocoDB accepted a ${TABLE_LABELS[table]} record but returned no Id.`, 502);
      return id;
    },
    async columns(table) {
      const columns = await nocoTableColumns(table);
      return new Set(columns.filter((column) => !column.system && !column.pk).map((column) => column.title));
    },
  };
}

function sides(direction: Direction): { source: Side; dest: Side } {
  const local = localSide(localStore());
  return direction === 'local-to-nocodb' ? { source: local, dest: nocoSide() } : { source: nocoSide(), dest: local };
}

const createdAtOf = (record: Rec) => String(record.CreatedAt ?? record['Created At'] ?? record.created_at ?? '') || undefined;
const updatedAtOf = (record: Rec) => String(record.UpdatedAt ?? record['Updated At'] ?? record.updated_at ?? '') || undefined;

// ---------------------------------------------------------------------------------------------------------------
// Bookkeeping in the local database.

interface MapApi { get(table: ManagementTable, sourceId: number): number | undefined; claimed(table: ManagementTable): Set<number>; save(table: ManagementTable, sourceId: number, destId: number, how: 'created' | 'linked', runId: number): void }

function mapApi(store: LocalStore, direction: Direction, peer: string): MapApi {
  const getStatement = store.db.prepare('SELECT dest_id FROM storage_migration_map WHERE direction = ? AND peer = ? AND table_name = ? AND source_id = ?');
  const saveStatement = store.db.prepare('INSERT OR REPLACE INTO storage_migration_map (direction, peer, table_name, source_id, dest_id, how, run_id, migrated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  return {
    get: (table, sourceId) => { const row = getStatement.get(direction, peer, table, sourceId); return row ? Number(row.dest_id) : undefined; },
    claimed: (table) => new Set(store.db.prepare('SELECT dest_id FROM storage_migration_map WHERE direction = ? AND peer = ? AND table_name = ?').all(direction, peer, table).map((row) => Number(row.dest_id))),
    save: (table, sourceId, destId, how, runId) => { saveStatement.run(direction, peer, table, sourceId, destId, how, runId, new Date().toISOString()); },
  };
}

export interface TableProgress { table: ManagementTable; label: string; source: number; done: number; created: number; linked: number; orphanLinks: number; droppedFields: string[]; conflicts: number; verified?: number; mismatches?: number }
export interface MigrationRun {
  id: number; direction: Direction; peer: string; status: 'running' | 'failed' | 'interrupted' | 'verified' | 'verify_failed' | 'finalized' | 'cancelled';
  phase: string; startedAt: string; updatedAt: string; finishedAt?: string | null; progress: Record<string, TableProgress>; report?: MigrationReport | null; error?: string | null; choice?: string | null;
}
export interface MigrationReport { ok: boolean; tables: TableProgress[]; problems: string[]; notes: string[] }

function rowToRun(row: Record<string, unknown>): MigrationRun {
  const parse = (text: unknown) => { try { return text ? JSON.parse(String(text)) : null; } catch { return null; } };
  return {
    id: Number(row.id), direction: row.direction as Direction, peer: String(row.peer), status: row.status as MigrationRun['status'], phase: String(row.phase),
    startedAt: String(row.started_at), updatedAt: String(row.updated_at), finishedAt: (row.finished_at as string) ?? null,
    progress: parse(row.progress) ?? {}, report: parse(row.report), error: (row.error as string) ?? null, choice: (row.choice as string) ?? null,
  };
}

const active = globalThis as unknown as { __vibeforgeMigration?: { runId: number; promise: Promise<MigrationRun> } };

export function getRun(id: number): MigrationRun | null {
  const row = localStore().db.prepare('SELECT * FROM storage_migration_runs WHERE id = ?').get(id);
  return row ? withLiveness(rowToRun(row)) : null;
}

export function latestRun(): MigrationRun | null {
  const row = localStore().db.prepare('SELECT * FROM storage_migration_runs ORDER BY id DESC LIMIT 1').get();
  return row ? withLiveness(rowToRun(row)) : null;
}

/** A run marked running that no code in this process is executing was interrupted (the app quit or crashed). */
function withLiveness(run: MigrationRun): MigrationRun {
  if (run.status === 'running' && active.__vibeforgeMigration?.runId !== run.id) return { ...run, status: 'interrupted' };
  return run;
}

function saveRun(run: MigrationRun) {
  run.updatedAt = new Date().toISOString();
  localStore().db.prepare('UPDATE storage_migration_runs SET status = ?, phase = ?, updated_at = ?, finished_at = ?, progress = ?, report = ?, error = ?, choice = ? WHERE id = ?')
    .run(run.status, run.phase, run.updatedAt, run.finishedAt ?? null, JSON.stringify(run.progress), run.report ? JSON.stringify(run.report) : null, run.error ?? null, run.choice ?? null, run.id);
}


// ---------------------------------------------------------------------------------------------------------------
// Step 1: validate connection and schema.

export interface Validation { ok: boolean; problems: string[]; warnings: string[]; missingTables: string[]; missingColumns: Record<string, string[]>; timestampColumns: Record<string, boolean> }

export async function validateNocoDB(): Promise<Validation> {
  const result: Validation = { ok: false, problems: [], warnings: [], missingTables: [], missingColumns: {}, timestampColumns: {} };
  if (!isNocoDBConfigured()) { result.problems.push('NocoDB is not configured: save the server URL, base ID and API token first.'); return result; }
  forgetNocoTables();
  const baseUrl = process.env.NOCODB_BASE_URL || 'https://app.nocodb.com';
  try {
    const res = await fetch(`${baseUrl}/api/v1/db/meta/projects/${process.env.NOCODB_BASE_ID}/tables`, { headers: { 'xc-token': envSecret('NOCODB_API_TOKEN') }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
      const { nocoStatusMessage } = await import('./nocodb.ts');
      result.problems.push(nocoStatusMessage(res.status, res.statusText));
      return result;
    }
    const ids = tableIdsFromMeta(await res.json());
    result.missingTables = MANAGEMENT_TABLES.filter((table) => !ids[table]);
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    result.problems.push(timeout ? `${baseUrl} did not answer within 10 seconds.` : `Could not reach ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`);
    return result;
  }
  if (result.missingTables.length) result.problems.push(`The base has no ${result.missingTables.join(', ')} table${result.missingTables.length > 1 ? 's' : ''}. Create ${result.missingTables.length > 1 ? 'them' : 'it'} as described in docs/database/nocodb-schema.md.`);
  for (const table of MANAGEMENT_TABLES) {
    if (result.missingTables.includes(table)) continue;
    try {
      const titles = new Set((await nocoTableColumns(table)).map((column) => column.title));
      const missing = REQUIRED_COLUMNS[table].filter((name) => !titles.has(name));
      if (missing.length) {
        result.missingColumns[table] = missing;
        result.problems.push(`The ${table} table is missing the column${missing.length > 1 ? 's' : ''} ${missing.map((name) => `"${name}"`).join(', ')}.`);
      }
      result.timestampColumns[table] = titles.has('Created At');
      if (table === 'tasks' && !titles.has('Sort Order')) result.warnings.push('The tasks table has no "Sort Order" (Number) column, so the order of cards inside a Kanban column is not kept in NocoDB. Status changes are kept.');
    } catch (error) {
      result.problems.push(`Could not read the columns of ${table}: ${error instanceof Error ? error.message : String(error)} (the API token needs read access to the base schema).`);
    }
  }
  result.ok = result.problems.length === 0;
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Translating one record for the destination.

interface Prepared { fields: Record<string, unknown>; times: { createdAt?: string; updatedAt?: string }; orphans: string[]; dropped: string[] }

function prepare(table: ManagementTable, record: Rec, map: MapApi, destColumns: Set<string> | null): Prepared {
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) if (value !== null && value !== undefined && !SYSTEM_KEYS.has(key)) raw[key] = value;
  const fields = canonicalFields(table, raw);
  const orphans: string[] = [];
  for (const ref of TABLE_REFS[table]) {
    const value = fields[ref.field];
    if (value === undefined || value === null || value === '' || Number(value) === 0) { delete fields[ref.field]; continue; }
    const mapped = map.get(ref.table, Number(value));
    if (mapped === undefined) { orphans.push(`${ref.field} ${value}`); delete fields[ref.field]; } else fields[ref.field] = mapped;
  }
  const times = { createdAt: createdAtOf(record), updatedAt: updatedAtOf(record) };
  const dropped: string[] = [];
  if (destColumns) {
    if (destColumns.has('Created At') && times.createdAt && fields['Created At'] === undefined) fields['Created At'] = times.createdAt;
    if (destColumns.has('Updated At') && times.updatedAt && fields['Updated At'] === undefined) fields['Updated At'] = times.updatedAt;
    for (const key of Object.keys(fields)) if (!destColumns.has(key)) { dropped.push(key); delete fields[key]; }
  }
  return { fields, times, orphans, dropped };
}

const shortHash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 20);

/** A record is only matched as a duplicate when it has an identifying value besides its links (a name or title). */
function identity(table: ManagementTable, fields: Record<string, unknown>): string | null {
  const own = FINGERPRINT_FIELDS[table].filter((name) => !TABLE_REFS[table].some((ref) => ref.field === name));
  if (own.every((name) => comparable(fields[name]) === null)) return null;
  return shortHash(fingerprint(table, fields));
}

/** Destination records of a table by fingerprint (several records may share one), skipping already-claimed Ids. */
async function destIndex(table: ManagementTable, dest: Side): Promise<Map<string, number[]>> {
  const index = new Map<string, number[]>();
  for await (const page of dest.pages(table)) {
    for (const record of page) {
      const key = identity(table, canonicalFields(table, record));
      if (!key) continue;
      const list = index.get(key);
      if (list) list.push(record.Id); else index.set(key, [record.Id]);
    }
  }
  return index;
}

function differences(prepared: Record<string, unknown>, existing: Rec): string[] {
  return Object.keys(prepared).filter((key) => key !== 'Created At' && key !== 'Updated At' && JSON.stringify(comparable(prepared[key])) !== JSON.stringify(comparable(existing[key])));
}

// ---------------------------------------------------------------------------------------------------------------
// Steps 2 and 3: inventory and preview.

export interface PreviewTable { table: ManagementTable; label: string; source: number; destination: number; toCreate: number; duplicates: number; alreadyMigrated: number; conflicts: { sourceId: number; destId: number; fields: string[] }[]; conflictCount: number; orphanLinks: number; droppedFields: string[] }
export interface Preview { direction: Direction; source: string; destination: string; ok: boolean; blocking: string[]; warnings: string[]; tables: PreviewTable[]; totals: { source: number; toCreate: number; duplicates: number; conflicts: number } }

export async function previewMigration(direction: Direction): Promise<Preview> {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const validation = await validateNocoDB();
  blocking.push(...validation.problems);
  warnings.push(...validation.warnings);
  const store = localStore();
  const integrity = store.integrity();
  if (integrity.length) blocking.push(`The local database has problems: ${integrity.join('; ')}. Use the recovery actions below first.`);
  const lock = readStorageSettings().migrating;
  if (lock && active.__vibeforgeMigration) blocking.push(`Migration run ${lock.runId} is still running.`);
  const { source, dest } = sides(direction);
  const empty: Preview = { direction, source: source.name, destination: dest.name, ok: false, blocking, warnings, tables: [], totals: { source: 0, toCreate: 0, duplicates: 0, conflicts: 0 } };
  if (blocking.length) return empty;

  const peer = nocoPeerKey();
  const realMap = mapApi(store, direction, peer);
  // Planned translation of source Ids to destination Ids, so children of a duplicate parent are compared correctly.
  const planned = new Map<string, number>();
  const plannedMap: MapApi = { ...realMap, get: (table, id) => realMap.get(table, id) ?? planned.get(`${table}:${id}`) };
  const tables: PreviewTable[] = [];
  let fakeId = -1;
  for (const table of MANAGEMENT_TABLES) {
    const columns = await dest.columns(table);
    const index = await destIndex(table, dest);
    const claimed = realMap.claimed(table);
    const row: PreviewTable = { table, label: TABLE_LABELS[table], source: await source.count(table), destination: await dest.count(table), toCreate: 0, duplicates: 0, alreadyMigrated: 0, conflicts: [], conflictCount: 0, orphanLinks: 0, droppedFields: [] };
    const dropped = new Set<string>();
    for await (const page of source.pages(table)) {
      for (const record of page) {
        if (realMap.get(table, record.Id) !== undefined) { row.alreadyMigrated++; continue; }
        const prepared = prepare(table, record, plannedMap, columns);
        row.orphanLinks += prepared.orphans.length;
        for (const name of prepared.dropped) dropped.add(name);
        const key = identity(table, prepared.fields);
        const candidates = (key ? index.get(key) ?? [] : []).filter((id) => !claimed.has(id));
        if (candidates.length) {
          const destId = candidates[0];
          claimed.add(destId);
          planned.set(`${table}:${record.Id}`, destId);
          row.duplicates++;
          const existing = await dest.get(table, destId);
          const fields = existing ? differences(prepared.fields, existing) : [];
          if (fields.length) { row.conflictCount++; if (row.conflicts.length < 20) row.conflicts.push({ sourceId: record.Id, destId, fields }); }
        } else {
          planned.set(`${table}:${record.Id}`, fakeId--);
          row.toCreate++;
        }
      }
    }
    row.droppedFields = [...dropped].sort();
    if (row.droppedFields.length) warnings.push(`${TABLE_LABELS[table]}: the NocoDB table has no column for ${row.droppedFields.map((name) => `"${name}"`).join(', ')}; ${row.droppedFields.length > 1 ? 'these values are' : 'this value is'} not copied. Add the column${row.droppedFields.length > 1 ? 's' : ''} to keep ${row.droppedFields.length > 1 ? 'them' : 'it'}.`);
    if (row.orphanLinks) warnings.push(`${TABLE_LABELS[table]}: ${row.orphanLinks} link${row.orphanLinks > 1 ? 's point' : ' points'} to a record that does not exist in the source; ${row.orphanLinks > 1 ? 'they are' : 'it is'} left empty.`);
    if (row.conflictCount) warnings.push(`${TABLE_LABELS[table]}: ${row.conflictCount} duplicate${row.conflictCount > 1 ? 's differ' : ' differs'} from the record already in ${dest.name}. The ${dest.name} version is kept and linked; nothing there is overwritten.`);
    tables.push(row);
  }
  if (direction === 'local-to-nocodb' && Object.values(validation.timestampColumns).some((has) => !has)) {
    const without = MANAGEMENT_TABLES.filter((table) => !validation.timestampColumns[table]);
    warnings.push(`${without.join(', ')} ha${without.length > 1 ? 've' : 's'} no "Created At" column, so NocoDB records there get the migration time as their creation time.`);
  }
  const totals = tables.reduce((sum, row) => ({ source: sum.source + row.source, toCreate: sum.toCreate + row.toCreate, duplicates: sum.duplicates + row.duplicates, conflicts: sum.conflicts + row.conflictCount }), { source: 0, toCreate: 0, duplicates: 0, conflicts: 0 });
  return { direction, source: source.name, destination: dest.name, ok: true, blocking, warnings, tables, totals };
}

// ---------------------------------------------------------------------------------------------------------------
// Steps 4 to 6: migrate, verify, report.

/** Starts a run (or resumes one) in the background and returns it at once. */
export function startMigration(direction: Direction, options: { resume?: number } = {}): MigrationRun {
  if (active.__vibeforgeMigration) throw new StorageError(`Migration run ${active.__vibeforgeMigration.runId} is already running.`, 409);
  const run = openRun(direction, options.resume);
  const promise = execute(run).finally(() => { if (active.__vibeforgeMigration?.runId === run.id) active.__vibeforgeMigration = undefined; });
  active.__vibeforgeMigration = { runId: run.id, promise };
  return run;
}

/** Runs a migration to the end (tests and scripts). */
export async function runMigration(direction: Direction, options: { resume?: number } = {}): Promise<MigrationRun> {
  startMigration(direction, options);
  return active.__vibeforgeMigration!.promise;
}

export function waitForActiveMigration() { return active.__vibeforgeMigration?.promise; }

function openRun(direction: Direction, resume?: number): MigrationRun {
  const store = localStore();
  const peer = nocoPeerKey();
  if (resume) {
    const run = getRun(resume);
    if (!run) throw new StorageError(`Migration run ${resume} was not found.`, 404);
    if (run.direction !== direction) throw new StorageError(`Run ${resume} moved data ${run.direction}, not ${direction}.`, 400);
    if (run.peer !== peer) throw new StorageError(`Run ${resume} used a different NocoDB base (${run.peer.split('|')[1]}). Reconnect that base, or start a new migration.`, 409);
    if (!['failed', 'interrupted', 'verify_failed'].includes(run.status)) throw new StorageError(`Run ${resume} is ${run.status}; only a failed or interrupted run can be resumed.`, 409);
    return { ...run, status: 'running', error: null, phase: 'migrate' };
  }
  const started = new Date().toISOString();
  const result = store.db.prepare("INSERT INTO storage_migration_runs (direction, peer, status, phase, started_at, updated_at) VALUES (?, ?, 'running', 'validate', ?, ?)").run(direction, peer, started, started);
  return { id: Number(result.lastInsertRowid), direction, peer, status: 'running', phase: 'validate', startedAt: started, updatedAt: started, progress: {} };
}

async function execute(run: MigrationRun): Promise<MigrationRun> {
  const store = localStore();
  saveRun(run);
  writeStorageSettings({ migrating: { runId: run.id, direction: run.direction, since: new Date().toISOString() } });
  try {
    const validation = await validateNocoDB();
    if (!validation.ok) throw new StorageError(validation.problems.join(' '), 400);
    const { source, dest } = sides(run.direction);
    const map = mapApi(store, run.direction, run.peer);
    run.phase = 'migrate';
    for (const table of MANAGEMENT_TABLES) {
      const columns = await dest.columns(table);
      const previous = run.progress[table];
      const progress: TableProgress = { table, label: TABLE_LABELS[table], source: await source.count(table), done: 0, created: previous?.created ?? 0, linked: previous?.linked ?? 0, orphanLinks: 0, droppedFields: [], conflicts: previous?.conflicts ?? 0 };
      run.progress[table] = progress;
      saveRun(run);
      let index: Map<string, number[]> | null = null;
      let claimed: Set<number> | null = null;
      const dropped = new Set<string>();
      for await (const page of source.pages(table)) {
        for (const record of page) {
          progress.done++;
          if (map.get(table, record.Id) !== undefined) continue;
          const prepared = prepare(table, record, map, columns);
          progress.orphanLinks += prepared.orphans.length;
          for (const name of prepared.dropped) dropped.add(name);
          // Built only when something is left to copy, so an already finished table costs no destination scan.
          index ??= await destIndex(table, dest);
          claimed ??= map.claimed(table);
          const key = identity(table, prepared.fields);
        const candidates = (key ? index.get(key) ?? [] : []).filter((id) => !claimed!.has(id));
          let destId: number;
          if (candidates.length) {
            destId = candidates[0];
            const existing = await dest.get(table, destId);
            if (existing && differences(prepared.fields, existing).length) progress.conflicts++;
            map.save(table, record.Id, destId, 'linked', run.id);
            progress.linked++;
          } else {
            destId = await dest.create(table, prepared.fields, prepared.times);
            map.save(table, record.Id, destId, 'created', run.id);
            progress.created++;
          }
          claimed.add(destId);
          if (progress.done % 25 === 0) saveRun(run);
        }
      }
      progress.droppedFields = [...dropped].sort();
      saveRun(run);
    }

    run.phase = 'verify';
    saveRun(run);
    const problems: string[] = [];
    for (const table of MANAGEMENT_TABLES) {
      const progress = run.progress[table];
      const columns = await dest.columns(table);
      progress.verified = 0;
      progress.mismatches = 0;
      let seen = 0;
      for await (const page of source.pages(table)) {
        for (const record of page) {
          seen++;
          const destId = map.get(table, record.Id);
          if (destId === undefined) { problems.push(`${TABLE_LABELS[table]} ${record.Id} was not copied.`); progress.mismatches++; continue; }
          const existing = await dest.get(table, destId);
          if (!existing) { problems.push(`${TABLE_LABELS[table]} ${record.Id} was copied as ${destId}, which no longer exists in ${dest.name}.`); progress.mismatches++; continue; }
          const prepared = prepare(table, record, map, columns);
          const how = store.db.prepare('SELECT how FROM storage_migration_map WHERE direction = ? AND peer = ? AND table_name = ? AND source_id = ?').get(run.direction, run.peer, table, record.Id)?.how;
          const diff = differences(prepared.fields, existing);
          // A linked duplicate may differ on purpose (the destination copy was kept); a created record must match.
          if (diff.length && how === 'created') { progress.mismatches++; if (problems.length < 50) problems.push(`${TABLE_LABELS[table]} ${record.Id}: ${diff.join(', ')} differ${diff.length === 1 ? 's' : ''} in ${dest.name} record ${destId}.`); }
          else progress.verified++;
        }
      }
      progress.source = seen;
    }
    const notes: string[] = [];
    for (const progress of Object.values(run.progress)) {
      if (progress.droppedFields.length) notes.push(`${progress.label}: not copied (no NocoDB column): ${progress.droppedFields.join(', ')}.`);
      if (progress.orphanLinks) notes.push(`${progress.label}: ${progress.orphanLinks} link(s) to missing records left empty.`);
      if (progress.conflicts) notes.push(`${progress.label}: ${progress.conflicts} duplicate(s) differed; the ${dest.name} version was kept.`);
    }
    run.report = { ok: problems.length === 0, tables: Object.values(run.progress), problems, notes };
    run.status = problems.length ? 'verify_failed' : 'verified';
    run.phase = 'report';
    run.finishedAt = new Date().toISOString();
  } catch (error) {
    run.status = 'failed';
    run.error = error instanceof Error ? error.message : String(error);
  } finally {
    writeStorageSettings({ migrating: null });
    saveRun(run);
  }
  return run;
}

// ---------------------------------------------------------------------------------------------------------------
// After verification: the explicit choice.

export type FinalChoice = 'keep-backup' | 'nocodb-only' | 'use-local' | 'discard-import';
export const DELETE_CONFIRMATION = 'delete-local-records';

export async function finalizeMigration(runId: number, choice: FinalChoice, confirm?: string): Promise<{ run: MigrationRun; backup?: string; removed?: Record<string, number> }> {
  const run = getRun(runId);
  if (!run) throw new StorageError(`Migration run ${runId} was not found.`, 404);
  if (run.status !== 'verified') throw new StorageError(`Run ${runId} is ${run.status}. Only a verified migration can be finished.`, 409);
  if (active.__vibeforgeMigration) throw new StorageError('A migration is running.', 409);
  const store = localStore();
  const expected: FinalChoice[] = run.direction === 'local-to-nocodb' ? ['keep-backup', 'nocodb-only'] : ['use-local', 'discard-import'];
  if (!expected.includes(choice)) throw new StorageError(`"${choice}" is not a choice for a ${run.direction} migration (use ${expected.join(' or ')}).`, 400);

  if (run.direction === 'local-to-nocodb') {
    if (choice === 'nocodb-only' && confirm !== DELETE_CONFIRMATION) throw new StorageError('Deleting the local records needs explicit confirmation.', 400);
    // Nothing may be lost: every local record must have been copied, and none changed after it was copied.
    const unmapped: string[] = [];
    for (const table of MANAGEMENT_TABLES) {
      const row = store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM storage_migration_map m WHERE m.direction = ? AND m.peer = ? AND m.table_name = ? AND m.source_id = t.Id AND m.migrated_at >= t.UpdatedAt)`).get(run.direction, run.peer, table);
      const count = Number(row?.n ?? 0);
      if (count) unmapped.push(`${count} ${TABLE_LABELS[table].toLowerCase()}`);
    }
    if (unmapped.length) throw new StorageError(`Local records were added or changed after the migration (${unmapped.join(', ')}). Resume or rerun the migration so NocoDB has them, then finish.`, 409);
    let backup: string | undefined;
    if (choice === 'keep-backup') backup = store.backup('migration').name;
    const removed = store.transaction(() => {
      const counts: Record<string, number> = {};
      for (const table of [...MANAGEMENT_TABLES].reverse()) counts[table] = Number(store.db.prepare(`DELETE FROM ${table}`).run().changes);
      return counts;
    });
    setStorageMode('nocodb');
    run.choice = choice;
    run.status = 'finalized';
    saveRun(run);
    return { run, backup, removed };
  }

  if (choice === 'use-local') {
    setStorageMode('local');
  } else {
    // Removes only records this import created; local records that existed before stay.
    store.transaction(() => {
      for (const table of [...MANAGEMENT_TABLES].reverse()) {
        store.db.prepare(`DELETE FROM ${table} WHERE Id IN (SELECT dest_id FROM storage_migration_map WHERE direction = ? AND peer = ? AND table_name = ? AND how = 'created')`).run(run.direction, run.peer, table);
        store.db.prepare('DELETE FROM storage_migration_map WHERE direction = ? AND peer = ? AND table_name = ?').run(run.direction, run.peer, table);
      }
    });
  }
  run.choice = choice;
  run.status = 'finalized';
  saveRun(run);
  return { run };
}

/** Stops treating an interrupted or failed run as pending, and releases the write pause it may have left. */
export function cancelMigration(runId: number): MigrationRun {
  const run = getRun(runId);
  if (!run) throw new StorageError(`Migration run ${runId} was not found.`, 404);
  if (active.__vibeforgeMigration?.runId === runId) throw new StorageError('This run is still working; wait for it to stop.', 409);
  if (run.status === 'finalized') throw new StorageError('This run is already finished.', 409);
  writeStorageSettings({ migrating: null });
  run.status = 'cancelled';
  saveRun(run);
  return run;
}

