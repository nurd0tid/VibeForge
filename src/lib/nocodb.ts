import type { NocoDBListResponse } from '@/types';
import { closeLocalStore, localStore } from './local-store.ts';
import { assertNotMigrating, storageMode } from './storage-mode.ts';
import { isManagementTable, StorageError, type ManagementTable } from './storage-tables.ts';
import { envSecret } from './secret-box.ts';

// Every export below keeps its signature. Project-management tables (projects, tasks, task_plans, schedules,
// agent_runs, daily_logs, weekly_logs) go to the active storage provider: the local database by default, or NocoDB
// when that mode is chosen (Settings → Data Storage). The providers table and anything else always uses NocoDB.
// A failing NocoDB never falls back to local storage: the error reaches the caller.
export { StorageError } from './storage-tables.ts';

function envConfig() {
  return {
    baseUrl: process.env.NOCODB_BASE_URL || 'https://app.nocodb.com',
    baseId: process.env.NOCODB_BASE_ID || '',
    token: envSecret('NOCODB_API_TOKEN'),
  };
}

/** NocoDB credentials are saved (the providers table and NocoDB storage mode use them). */
export function isNocoDBConfigured() {
  const { baseId, token } = envConfig();
  return Boolean(baseId && token);
}

/** The active provider for project-management tables. */
export const activeStorageMode = () => storageMode();

/**
 * Whether project-management records can be written now: always in local mode, and in NocoDB mode once credentials
 * are saved. Use this, not isNocoDBConfigured(), to decide whether to record agent runs.
 */
export function managementStorageReady() {
  return storageMode() === 'local' || isNocoDBConfigured();
}

const isLocalTable = (table: string) => isManagementTable(table) && storageMode() === 'local';
const beforeWrite = (table: string) => { if (isManagementTable(table)) assertNotMigrating(); };

/** Identifies the configured NocoDB base, so migration bookkeeping never mixes two bases. */
export function nocoPeerKey() {
  const { baseUrl, baseId } = envConfig();
  return `${baseUrl.replace(/\/+$/, '')}|${baseId}`;
}

/**
 * Table IDs of the base the project was first built against. Every NocoDB base has its own table IDs, so these are
 * only a fallback for when the base's table list cannot be read; normally IDs are looked up by table name.
 */
const KNOWN_TABLE_IDS: Record<string, string> = {
  projects: 'm60tk0eupxox7bo',
  tasks: 'mljtyn1lootaqns',
  providers: 'mb1650d1ihl86dr',
  daily_logs: 'm0eiddvlieknwnx',
  weekly_logs: 'mpvjymjqq029oh5',
  agent_runs: 'mqgvyv51krl5njq',
  task_plans: 'mkzb27es0emxknl',
  schedules: 'mlgp226e472phi4',
};
// project_context_updates, agent_logs, skills, decisions and blockers are described in docs/database/nocodb-schema.md
// as planned tables. Nothing reads or writes them yet, so a base without them is complete.
/** The tables VibeForge reads and writes, by their names in docs/database/nocodb-schema.md. */
export const nocodbTables = Object.keys(KNOWN_TABLE_IDS);

/** A table name as people write it ("Daily Logs", "daily-logs", "nc_x1___daily_logs") reduced to daily_logs. */
export const normalizeTableName = (name: string) => name.trim().toLowerCase().replace(/^nc_[a-z0-9]+___/, '').replace(/[\s-]+/g, '_');

/** Map of table name → table ID from a base's table list ({ list: [{ id, title, table_name }] }). */
export function tableIdsFromMeta(meta: unknown): Record<string, string> {
  const list = (meta as { list?: { id?: unknown; title?: unknown; table_name?: unknown }[] } | null)?.list;
  if (!Array.isArray(list)) throw new Error('The base table list has an unexpected shape.');
  const ids: Record<string, string> = {};
  for (const table of list) {
    if (typeof table.id !== 'string') continue;
    for (const name of [table.title, table.table_name]) if (typeof name === 'string' && nocodbTables.includes(normalizeTableName(name))) ids[normalizeTableName(name)] ??= table.id;
  }
  return ids;
}

/**
 * Reads what people paste for the base: a base ID, or a NocoDB URL such as app.nocodb.com/#/WORKSPACE/BASE/TABLE
 * (or the older #/nc/BASE). Workspace IDs start with w, base IDs with p (or b), table IDs with m.
 */
export function parseNocoIds(input: string): { workspaceId?: string; baseId?: string; problem?: string } {
  const text = input.trim();
  if (!text) return {};
  const parts = text.split(/[/#?&=]+/).filter((part) => /^[a-z][a-z0-9]{6,}$/i.test(part));
  const workspaceId = parts.find((part) => /^w[a-z0-9]{6,}$/i.test(part));
  const baseId = parts.find((part) => /^[pb][a-z0-9]{6,}$/i.test(part));
  if (baseId) return { baseId, ...(workspaceId ? { workspaceId } : {}) };
  if (workspaceId) return { workspaceId, problem: `${workspaceId} is a workspace ID (it starts with w). The base ID starts with p: open the base in NocoDB and copy the part of the URL after the workspace ID, or paste the whole URL.` };
  if (/^m[a-z0-9]{6,}$/i.test(text)) return { problem: `${text} is a table ID (it starts with m). VibeForge needs the base ID, which starts with p: paste the base URL instead.` };
  if (!/^[a-z0-9_-]+$/i.test(text)) return { problem: 'This is not a NocoDB base ID or base URL. A base ID looks like p1a2b3c4d5e6f7g.' };
  return { baseId: text };
}

const tableCache = new Map<string, Promise<Record<string, string>>>();
/** Clears looked-up table IDs, after the connection settings change. */
export function forgetNocoTables() { tableCache.clear(); columnCache.clear(); }
const columnCache = new Map<string, Promise<NocoColumn[]>>();

async function tableIds(): Promise<Record<string, string>> {
  const { baseUrl, baseId, token } = envConfig();
  const key = `${baseUrl}|${baseId}|${token.slice(-6)}`;
  let pending = tableCache.get(key);
  if (!pending) {
    pending = fetch(`${baseUrl}/api/v1/db/meta/projects/${baseId}/tables`, { headers: { 'xc-token': token }, signal: AbortSignal.timeout(15000) })
      .then(async (res) => (res.ok ? tableIdsFromMeta(await res.json()) : KNOWN_TABLE_IDS))
      .catch(() => KNOWN_TABLE_IDS);
    tableCache.set(key, pending);
    // A failed lookup is not kept: the next request tries again.
    pending.then((ids) => { if (ids === KNOWN_TABLE_IDS) tableCache.delete(key); }, () => tableCache.delete(key));
  }
  return pending;
}

export async function nocodbTableId(tableName: string): Promise<string> {
  if (!nocodbTables.includes(tableName)) throw new Error(`Unknown table: ${tableName}. Add it to KNOWN_TABLE_IDS in nocodb.ts`);
  const id = (await tableIds())[tableName];
  if (!id) throw new NocoDBError(`The NocoDB base has no "${tableName}" table. Create it as described in docs/database/nocodb-schema.md, or check the base ID in Settings.`, 404);
  return id;
}

async function buildUrl(tableName: string, recordId?: number): Promise<string> {
  const { baseUrl, baseId, token } = envConfig();
  if (!baseId || !token) {
    throw new NocoDBError('NocoDB is the storage provider, but it is not configured. Open Settings → Data Storage and save the base URL, base ID, and API token, or switch to local storage.', 0);
  }
  const tableId = await nocodbTableId(tableName);
  const base = `${baseUrl}/api/v1/db/data/noco/${baseId}/${tableId}`;
  return recordId ? `${base}/${recordId}` : base;
}

/** What a failed NocoDB response means for the user, and what to change. */
export function nocoStatusMessage(status: number, statusText = ''): string {
  if (status === 401 || status === 403) return `NocoDB refused the API token (${status}). Create a new token under Team & Settings → Tokens and save it in Settings.`;
  if (status === 404) return 'NocoDB could not find the base or table (404). Check the base ID in Settings; it starts with p, not w (that is the workspace).';
  if (status === 429) return 'NocoDB is rate limiting requests (429). Wait a moment and try again.';
  if (status >= 500) return `NocoDB had a server error (${status}${statusText ? ` ${statusText}` : ''}). Try again; if it continues, check the NocoDB server.`;
  return `NocoDB request failed: ${status}${statusText ? ` ${statusText}` : ''}`;
}

export class NocoDBError extends StorageError {
  constructor(message: string, status: number, body?: unknown) {
    super(message, status, body);
    this.name = 'NocoDBError';
  }
}

export interface NocoColumn { title: string; columnName?: string; uidt?: string; system?: boolean; pk?: boolean }

/** The columns of a NocoDB table (title, name and type), from the table's meta. */
export async function nocoTableColumns(tableName: string): Promise<NocoColumn[]> {
  const { baseUrl, baseId, token } = envConfig();
  if (!baseId || !token) throw new NocoDBError('NocoDB is not configured. Open Settings → Data Storage and save the base URL, base ID, and API token.', 0);
  const tableId = await nocodbTableId(tableName);
  const key = `${baseUrl}|${baseId}|${tableId}`;
  let pending = columnCache.get(key);
  if (!pending) {
    pending = nocodbFetch<{ columns?: { title?: string; column_name?: string; uidt?: string; system?: boolean | number; pk?: boolean | number }[] }>(`${baseUrl}/api/v1/db/meta/tables/${tableId}`)
      .then((meta) => {
        if (!Array.isArray(meta?.columns)) throw new NocoDBError(`NocoDB returned no column list for the ${tableName} table.`, 502);
        return meta.columns.filter((column) => typeof column.title === 'string').map((column) => ({ title: column.title!, columnName: column.column_name, uidt: column.uidt, system: Boolean(column.system), pk: Boolean(column.pk) }));
      });
    columnCache.set(key, pending);
    pending.catch(() => columnCache.delete(key));
  }
  return pending;
}

async function nocodbFetch<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      'xc-token': envConfig().token,
      ...options.headers,
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => null);
    throw new NocoDBError(
      nocoStatusMessage(res.status, res.statusText),
      res.status,
      body,
    );
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface ListParams {
  where?: string;
  limit?: number;
  offset?: number;
  sort?: string;
  fields?: string;
}

export async function remoteListRecords<T>(
  table: string,
  params?: ListParams,
): Promise<NocoDBListResponse<T>> {
  const url = new URL(await buildUrl(table));
  if (params?.where) url.searchParams.set('where', params.where);
  if (params?.limit) url.searchParams.set('limit', String(params.limit));
  if (params?.offset) url.searchParams.set('offset', String(params.offset));
  if (params?.sort) url.searchParams.set('sort', params.sort);
  if (params?.fields) url.searchParams.set('fields', params.fields);

  return nocodbFetch<NocoDBListResponse<T>>(url.toString());
}

export async function remoteGetRecord<T>(
  table: string,
  id: number,
): Promise<T> {
  return nocodbFetch<T>(await buildUrl(table, id));
}

export async function remoteCreateRecord<T>(
  table: string,
  data: Partial<T>,
  signal?: AbortSignal,
): Promise<T> {
  return nocodbFetch<T>(await buildUrl(table), {
    method: 'POST',
    body: JSON.stringify(data),
    signal,
  });
}

export async function remoteUpdateRecord<T>(
  table: string,
  id: number,
  data: Partial<T>,
): Promise<T> {
  return nocodbFetch<T>(await buildUrl(table, id), {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function remoteDeleteRecord(
  table: string,
  id: number,
): Promise<void> {
  await nocodbFetch(await buildUrl(table, id), { method: 'DELETE' });
}

// ---------------------------------------------------------------------------------------------------------------
// The storage interface every caller uses.

export async function listRecords<T>(table: string, params?: ListParams): Promise<NocoDBListResponse<T>> {
  if (isLocalTable(table)) return localStore().list(table as ManagementTable, params) as unknown as NocoDBListResponse<T>;
  return remoteListRecords<T>(table, params);
}

export async function getRecord<T>(table: string, id: number): Promise<T> {
  if (isLocalTable(table)) return localStore().get(table as ManagementTable, id) as unknown as T;
  return remoteGetRecord<T>(table, id);
}

export async function createRecord<T>(table: string, data: Partial<T>, signal?: AbortSignal): Promise<T> {
  beforeWrite(table);
  if (isLocalTable(table)) {
    signal?.throwIfAborted();
    return localStore().create(table as ManagementTable, data as Record<string, unknown>) as unknown as T;
  }
  return remoteCreateRecord<T>(table, data, signal);
}

export async function updateRecord<T>(table: string, id: number, data: Partial<T>): Promise<T> {
  beforeWrite(table);
  if (isLocalTable(table)) return localStore().update(table as ManagementTable, id, data as Record<string, unknown>) as unknown as T;
  return remoteUpdateRecord<T>(table, id, data);
}

export async function deleteRecord(table: string, id: number): Promise<void> {
  beforeWrite(table);
  if (isLocalTable(table)) return localStore().delete(table as ManagementTable, id);
  return remoteDeleteRecord(table, id);
}

/** HTTP status for a storage error: its own 4xx status, 503 when the provider is unreachable or unconfigured, else 500. */
export function storageErrorStatus(error: unknown): number {
  const status = error instanceof StorageError ? error.status : 500;
  if (status >= 400 && status < 600) return status;
  return status === 0 ? 503 : 500;
}

/** Closes the local database (tests and restore use this). */
export const closeLocalStorage = closeLocalStore;

/** Tables whose records belong to a project through their Project ID, in the order they are removed with it. */
export const projectChildTables = ['schedules', 'task_plans', 'agent_runs', 'daily_logs', 'weekly_logs', 'tasks'] as const;

/** Record IDs, per table, that belong to a project. */
export async function projectRecordIds(projectId: number): Promise<Record<(typeof projectChildTables)[number], number[]>> {
  if (!Number.isInteger(projectId) || projectId <= 0) throw new NocoDBError(`${projectId} is not a project ID.`, 400);
  if (isLocalTable('projects')) return localStore().projectRecordIds(projectId) as Record<(typeof projectChildTables)[number], number[]>;
  const entries = await Promise.all(projectChildTables.map(async (table) => {
    const ids: number[] = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await remoteListRecords<{ Id?: number }>(table, { where: `(Project ID,eq,${projectId})`, limit: 1000, offset, fields: 'Id' });
      ids.push(...page.list.map((row) => Number(row.Id)).filter((id) => Number.isInteger(id)));
      if (page.list.length < 1000) break;
    }
    return [table, ids] as const;
  }));
  return Object.fromEntries(entries) as Record<(typeof projectChildTables)[number], number[]>;
}

/**
 * Deletes a project with its tasks, plans, schedules, logs and agent runs, so none are left pointing at a missing
 * project. Locally this is one transaction. In NocoDB children go first; if one fails, the project stays and the error
 * says how far it got, so a retry finishes.
 */
export async function deleteProjectWithRecords(projectId: number): Promise<Record<string, number>> {
  beforeWrite('projects');
  if (!Number.isInteger(projectId) || projectId <= 0) throw new NocoDBError(`${projectId} is not a project ID.`, 400);
  if (isLocalTable('projects')) return localStore().deleteProjectWithRecords(projectId, projectChildTables);
  const owned = await projectRecordIds(projectId);
  const removed: Record<string, number> = {};
  for (const table of projectChildTables) {
    removed[table] = 0;
    for (const id of owned[table]) {
      try { await remoteDeleteRecord(table, id); } catch (error) {
        const done = Object.entries(removed).filter(([, count]) => count).map(([name, count]) => `${count} ${name}`).join(', ') || 'nothing';
        throw new NocoDBError(`Deleting the project stopped at ${table} record ${id}: ${error instanceof Error ? error.message : String(error)} Removed so far: ${done}. The project itself is kept; try again to finish.`, error instanceof StorageError ? error.status : 500);
      }
      removed[table]++;
    }
  }
  await remoteDeleteRecord('projects', projectId);
  return removed;
}
