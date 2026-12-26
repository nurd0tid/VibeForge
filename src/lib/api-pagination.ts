import type { NocoDBListResponse } from '@/types';

/** Read every page from a paginated VibeForge API without silently stopping at its first page. */
export async function fetchAllApiPages<T>(path: string, signal: AbortSignal, pageSize = 500): Promise<T[]> {
  const url = new URL(path, window.location.origin);
  const rows: T[] = [];
  let offset = 0;
  while (true) {
    url.searchParams.set('limit', String(pageSize));
    url.searchParams.set('offset', String(offset));
    const response = await fetch(url, { signal });
    const data = await response.json().catch(() => ({})) as Partial<NocoDBListResponse<T>> & { error?: string };
    if (!response.ok) throw new Error(data.error ?? `The request failed (${response.status}).`);
    const page = data.list ?? [];
    rows.push(...page);
    if (!page.length || data.pageInfo?.isLastPage) return rows;
    offset += page.length;
  }
}
