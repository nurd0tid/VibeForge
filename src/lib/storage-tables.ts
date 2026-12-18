// Project-management tables shared by both storage providers (local SQLite and NocoDB): names, links between them,
// field names and how a record is recognised as a duplicate. Source code, designs, Flutter projects and app settings
// never go into these tables.
import { AGENT_RUN_FIELD_MAP, DAILY_LOG_FIELD_MAP, PROJECT_FIELD_MAP, SCHEDULE_FIELD_MAP, TASK_FIELD_MAP, TASK_PLAN_FIELD_MAP, WEEKLY_LOG_FIELD_MAP } from './nocodb-fields.ts';

/** A storage failure with an HTTP-like status (0 = not configured or unreachable). */
export class StorageError extends Error {
  status: number;
  body?: unknown;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.status = status;
    this.body = body;
  }
}

/** Management tables in dependency order: a table only links to tables before it. */
export const MANAGEMENT_TABLES = ['projects', 'tasks', 'task_plans', 'schedules', 'daily_logs', 'weekly_logs', 'agent_runs'] as const;
export type ManagementTable = (typeof MANAGEMENT_TABLES)[number];
export const isManagementTable = (name: string): name is ManagementTable => (MANAGEMENT_TABLES as readonly string[]).includes(name);

export const TABLE_LABELS: Record<ManagementTable, string> = {
  projects: 'Projects', tasks: 'Tasks', task_plans: 'Plans', schedules: 'Schedule items', daily_logs: 'Daily logs', weekly_logs: 'Weekly logs', agent_runs: 'Agent runs',
};

export type RefField = 'Project ID' | 'Task ID' | 'Plan ID';
export interface RefSpec { field: RefField; column: 'project_id' | 'task_id' | 'plan_id'; table: ManagementTable; onDelete: 'CASCADE' | 'SET NULL' }
const project: RefSpec = { field: 'Project ID', column: 'project_id', table: 'projects', onDelete: 'CASCADE' };
const task: RefSpec = { field: 'Task ID', column: 'task_id', table: 'tasks', onDelete: 'SET NULL' };
const plan: RefSpec = { field: 'Plan ID', column: 'plan_id', table: 'task_plans', onDelete: 'SET NULL' };

/** Links each table keeps to earlier tables. A project's records go with it; a removed task or plan is unlinked. */
export const TABLE_REFS: Record<ManagementTable, RefSpec[]> = {
  projects: [],
  tasks: [project],
  task_plans: [project, task],
  schedules: [project, task, plan],
  daily_logs: [project, task],
  weekly_logs: [project],
  agent_runs: [project, task],
};

export const FIELD_MAPS: Record<ManagementTable, Record<string, string>> = {
  projects: PROJECT_FIELD_MAP, tasks: TASK_FIELD_MAP, task_plans: TASK_PLAN_FIELD_MAP, schedules: SCHEDULE_FIELD_MAP,
  daily_logs: DAILY_LOG_FIELD_MAP, weekly_logs: WEEKLY_LOG_FIELD_MAP, agent_runs: AGENT_RUN_FIELD_MAP,
};

/** Fields that identify the same record in two stores (after links are translated), used to find duplicates. */
export const FINGERPRINT_FIELDS: Record<ManagementTable, string[]> = {
  projects: ['Name', 'Slug'],
  tasks: ['Project ID', 'Title'],
  task_plans: ['Project ID', 'Task ID', 'Title'],
  schedules: ['Project ID', 'Plan ID', 'Day Index', 'Title'],
  daily_logs: ['Project ID', 'Date', 'Summary'],
  weekly_logs: ['Project ID', 'Week Start'],
  agent_runs: ['Agent Name', 'Started At', 'Input Summary'],
};

/** Columns a NocoDB table must have before records can be moved into it without losing what VibeForge relies on. */
export const REQUIRED_COLUMNS: Record<ManagementTable, string[]> = {
  projects: ['Name'],
  tasks: ['Project ID', 'Title', 'Status'],
  task_plans: ['Project ID', 'Title'],
  schedules: ['Project ID', 'Title', 'Status'],
  daily_logs: ['Project ID', 'Date'],
  weekly_logs: ['Project ID', 'Week Start'],
  agent_runs: ['Status'],
};

/** Keys NocoDB manages itself; they are never written as fields. */
export const SYSTEM_KEYS = new Set(['Id', 'id', 'CreatedAt', 'UpdatedAt', 'created_at', 'updated_at', 'nc_order', 'ncRecordId', 'ncRecordPk']);

const squash = (key: string) => key.toLowerCase().replace(/[\s_-]+/g, '');
const REF_ALIASES: Record<string, RefField> = { projectid: 'Project ID', taskid: 'Task ID', planid: 'Plan ID' };

/** The Title-case field name a key stands for: snake_case keys of the table's field map and link aliases are translated. */
export function canonicalField(table: ManagementTable, key: string): string {
  const ref = REF_ALIASES[squash(key)];
  if (ref) return ref;
  return FIELD_MAPS[table][key] ?? key;
}

/** Field names safe to use in a local query (they become a JSON path). */
export const SAFE_FIELD = /^[\p{L}\p{N} _.\-()/]+$/u;

/** A record's own fields in Title case, without system keys; snake_case duplicates written by toNocoDBFields collapse. */
export function canonicalFields(table: ManagementTable, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || SYSTEM_KEYS.has(key)) continue;
    const name = canonicalField(table, key);
    // A Title-case key wins over its snake_case twin when both are given.
    if (name !== key && name in data && data[name] !== undefined) continue;
    out[name] = value;
  }
  return out;
}

/** A positive integer link value, or null. */
export function refValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isInteger(number) && number > 0 ? number : null;
}

/** Comparable form of a value: trimmed text, numbers as numbers, empty as null. */
export function comparable(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return null;
    return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  return JSON.stringify(value);
}

/** Identity of a record across stores, from its fingerprint fields (links already translated to the same store). */
export function fingerprint(table: ManagementTable, fields: Record<string, unknown>): string {
  return JSON.stringify(FINGERPRINT_FIELDS[table].map((name) => comparable(fields[name])));
}
