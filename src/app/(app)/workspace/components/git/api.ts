'use client';

// Requests to the workspace Git routes, which only answer the app's own window.
export const gitHeaders = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };

export async function gitRequest<T>(url: string, init?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await fetch(url, {
    method: init?.method ?? 'GET', headers: gitHeaders, signal: init?.signal,
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Git answered ${response.status}.`);
  return data;
}

export const query = (route: string, params: Record<string, string>) => `/api/workspace/git/${route}?${new URLSearchParams(params)}`;
