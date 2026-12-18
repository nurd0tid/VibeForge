'use client';

// Track F — Setup / Environment Center renderer client: the desktop bridge plus react-query hooks shared by the
// Setup page and every embedded <ReadinessCard />.
import { useCallback } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Capability, HostInfo, ReadinessResult, SetupJob } from '@/lib/environment-readiness';

type Request =
  | { action: 'host' }
  | { action: 'probe'; capability: Capability; refresh?: boolean; id?: string }
  | { action: 'cancel'; id: string }
  | { action: 'job-start'; job: string }
  | { action: 'job-status'; jobId: string; cursor?: number }
  | { action: 'job-cancel'; jobId: string }
  | { action: 'open-terminal'; terminal: string }
  | { action: 'open-url'; link: string }
  | { action: 'set-flutter-sdk'; path: string }
  | { action: 'clear-flutter-sdk' }
  | { action: 'project'; path: string };

type Bridge = { environment?: (request: Request) => Promise<{ data: unknown } | { error: string }> };

export function environmentBridge() {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop?.environment;
}

export async function environmentRequest<T>(request: Request, signal?: AbortSignal): Promise<T> {
  const invoke = environmentBridge();
  if (!invoke) throw new Error('Open VibeForge Desktop to check the tools on this computer.');
  signal?.throwIfAborted();
  const id = request.action === 'probe' ? request.id ?? crypto.randomUUID() : undefined;
  const cancel = () => { if (id) void invoke({ action: 'cancel', id }).catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await invoke(request.action === 'probe' ? { ...request, id } : request);
    signal?.throwIfAborted();
    if ('error' in result) throw new Error(result.error);
    return result.data as T;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export const readinessKey = (capability: Capability) => ['environment', capability] as const;
const refreshNext = new Set<Capability>();

const readinessQuery = (capability: Capability) => ({
  queryKey: readinessKey(capability),
  retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: 10 * 60_000,
  queryFn: ({ signal }: { signal: AbortSignal }) => {
    const refresh = refreshNext.delete(capability);
    return environmentRequest<ReadinessResult>({ action: 'probe', capability, refresh }, signal);
  },
});

/** One capability's readiness. The first read uses the desktop cache; `recheck` forces a fresh probe. */
export function useReadiness(capability: Capability) {
  const queryClient = useQueryClient();
  const query = useQuery(readinessQuery(capability));
  // Dart and the Android check depend on the Flutter result, so a Flutter re-check refreshes them too.
  const recheck = useCallback(() => recheckAll(queryClient, capability === 'flutter' ? ['flutter', 'dart', 'android'] : [capability]), [queryClient, capability]);
  const cancel = useCallback(() => queryClient.cancelQueries({ queryKey: readinessKey(capability) }), [queryClient, capability]);
  return { ...query, recheck, cancel };
}

/** Several capabilities at once, sharing the cache with their cards. */
export function useReadinessMany(capabilities: readonly Capability[]) {
  const results = useQueries({ queries: capabilities.map(readinessQuery) });
  return Object.fromEntries(capabilities.flatMap((capability, index) => (results[index]?.data ? [[capability, results[index].data]] : []))) as Partial<Record<Capability, ReadinessResult>>;
}

export function recheckAll(queryClient: ReturnType<typeof useQueryClient>, capabilities: readonly Capability[]) {
  for (const capability of capabilities) refreshNext.add(capability);
  return Promise.all(capabilities.map((capability) => queryClient.refetchQueries({ queryKey: readinessKey(capability) }, { cancelRefetch: true })));
}

export function useHostInfo() {
  return useQuery({
    queryKey: ['environment', 'host'], retry: false, refetchOnWindowFocus: false, staleTime: Infinity,
    queryFn: () => environmentRequest<HostInfo>({ action: 'host' }),
  });
}

export function startJob(job: string) {
  return environmentRequest<SetupJob>({ action: 'job-start', job });
}

export function jobStatus(jobId: string, cursor: number) {
  return environmentRequest<SetupJob>({ action: 'job-status', jobId, cursor });
}

export function cancelJob(jobId: string) {
  return environmentRequest<null>({ action: 'job-cancel', jobId });
}
