import type { NocoDBListResponse } from '@/types';

function envConfig() {
  return {
    baseUrl: process.env.NOCODB_BASE_URL || 'https://app.nocodb.com',
    baseId: process.env.NOCODB_BASE_ID || '',
    token: process.env.NOCODB_API_TOKEN || '',
  };
}

export function isNocoDBConfigured() {
  const { baseId, token } = envConfig();
  return Boolean(baseId && token);
}

const TABLE_IDS: Record<string, string> = {
  projects: 'm60tk0eupxox7bo',
  tasks: 'mljtyn1lootaqns',
  providers: 'mb1650d1ihl86dr',
  daily_logs: 'm0eiddvlieknwnx',
  weekly_logs: 'mpvjymjqq029oh5',
  agent_runs: 'mqgvyv51krl5njq',
  task_plans: 'mkzb27es0emxknl',
  schedules: 'mlgp226e472phi4',
  project_context_updates: 'm84n6muf62dlvqz',
  agent_logs: 'm33hd9gy4znn2ls',
  skills: 'mlv4a734zhd7qwo',
  decisions: 'mjxivjy2obtx307',
  blockers: 'mxgew9h6xn5vu4g',
};

export function nocodbTableId(tableName: string): string {
  const id = TABLE_IDS[tableName];
  if (!id) throw new Error(`Unknown table: ${tableName}. Add it to TABLE_IDS in nocodb.ts`);
  return id;
}

function buildUrl(tableName: string, recordId?: number): string {
  const { baseUrl, baseId, token } = envConfig();
  if (!baseId || !token) {
    throw new NocoDBError('NocoDB is not configured. Open Settings and save the base URL, base ID, and API token.', 0);
  }
  const tableId = nocodbTableId(tableName);
  const base = `${baseUrl}/api/v1/db/data/noco/${baseId}/${tableId}`;
  return recordId ? `${base}/${recordId}` : base;
}

export class NocoDBError extends Error {
  constructor(
    message: string,
    public status: number,
    public body?: unknown,
  ) {
    super(message);
    this.name = 'NocoDBError';
  }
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
      `NocoDB request failed: ${res.status} ${res.statusText}`,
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

export async function listRecords<T>(
  table: string,
  params?: ListParams,
): Promise<NocoDBListResponse<T>> {
  const url = new URL(buildUrl(table));
  if (params?.where) url.searchParams.set('where', params.where);
  if (params?.limit) url.searchParams.set('limit', String(params.limit));
  if (params?.offset) url.searchParams.set('offset', String(params.offset));
  if (params?.sort) url.searchParams.set('sort', params.sort);
  if (params?.fields) url.searchParams.set('fields', params.fields);

  return nocodbFetch<NocoDBListResponse<T>>(url.toString());
}

export async function getRecord<T>(
  table: string,
  id: number,
): Promise<T> {
  return nocodbFetch<T>(buildUrl(table, id));
}

export async function createRecord<T>(
  table: string,
  data: Partial<T>,
  signal?: AbortSignal,
): Promise<T> {
  return nocodbFetch<T>(buildUrl(table), {
    method: 'POST',
    body: JSON.stringify(data),
    signal,
  });
}

export async function updateRecord<T>(
  table: string,
  id: number,
  data: Partial<T>,
): Promise<T> {
  return nocodbFetch<T>(buildUrl(table, id), {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteRecord(
  table: string,
  id: number,
): Promise<void> {
  await nocodbFetch(buildUrl(table, id), { method: 'DELETE' });
}
