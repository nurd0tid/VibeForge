import { useEffect } from 'react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Schedule, NocoDBListResponse } from '@/types';
import { responseError } from '@/lib/response-error';

const PAGE = 24;

function nextOffset(last: NocoDBListResponse<unknown>, offset: number) {
  const count = last.list?.length ?? 0;
  if (count < PAGE) return undefined;
  const total = last.pageInfo?.totalRows;
  const next = offset + count;
  if (typeof total === 'number' && next >= total) return undefined;
  return next;
}

// Keys: ['schedules', 'project', id] for a project's list and ['schedules', 'item', id] for one record.
// They used to be ['schedules', id] for both, so a record and a project with the same number shared one cache entry.
// Invalidating ['schedules'] still refreshes both.

/**
 * A project's schedules. With `all`, every page is loaded, so counts, board columns and filters see the whole set
 * instead of only the first {PAGE} records.
 */
export function useSchedules(projectId?: string | null, options: { all?: boolean } = {}) {
  const query = useInfiniteQuery({
    queryKey: ['schedules', 'project', projectId],
    enabled: !!projectId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE), offset: String(pageParam) });
      if (projectId) params.set('project_id', projectId);
      const res = await fetch(`/api/schedules?${params}`);
      if (!res.ok) throw await responseError(res, 'Failed to fetch schedules');
      return res.json() as Promise<NocoDBListResponse<Schedule>>;
    },
    getNextPageParam: (last, _pages, pageParam) => nextOffset(last, pageParam),
  });
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  useEffect(() => {
    if (options.all && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [options.all, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const list = query.data?.pages.flatMap((page) => page.list) ?? [];
  return {
    ...query,
    data: query.data ? { list, pageInfo: query.data.pages.at(-1)?.pageInfo } : undefined,
  };
}

export function useSchedule(id: string | null) {
  return useQuery({
    queryKey: ['schedules', 'item', id],
    queryFn: async () => {
      const res = await fetch(`/api/schedules/${id}`);
      if (!res.ok) throw await responseError(res, 'Failed to fetch schedule');
      return res.json() as Promise<Schedule>;
    },
    enabled: !!id,
  });
}

export function useCreateSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Schedule>) => {
      const res = await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to create schedule');
      return res.json() as Promise<Schedule>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}

export function useUpdateSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: Partial<Schedule> & { id: number }) => {
      const res = await fetch(`/api/schedules/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to update schedule');
      return res.json() as Promise<Schedule>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}

export function useDeleteSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/schedules/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw await responseError(res, 'Failed to delete schedule');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schedules'] });
    },
  });
}
