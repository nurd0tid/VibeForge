import { useEffect } from 'react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { Task, NocoDBListResponse } from '@/types';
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

// Keys: ['tasks', 'project', id] for a project's list and ['tasks', 'item', id] for one record.
// They used to be ['tasks', id] for both, so a record and a project with the same number shared one cache entry.
// Invalidating ['tasks'] still refreshes both.

/**
 * A project's tasks. With `all`, every page is loaded, so counts, board columns and filters see the whole set
 * instead of only the first {PAGE} records.
 */
export function useTasks(projectId?: string | null, options: { all?: boolean } = {}) {
  const query = useInfiniteQuery({
    queryKey: ['tasks', 'project', projectId],
    enabled: !!projectId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE), offset: String(pageParam) });
      if (projectId) params.set('project_id', projectId);
      const res = await fetch(`/api/tasks?${params}`);
      if (!res.ok) throw await responseError(res, 'Failed to fetch tasks');
      return res.json() as Promise<NocoDBListResponse<Task>>;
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

export function useTask(id: string | null) {
  return useQuery({
    queryKey: ['tasks', 'item', id],
    queryFn: async () => {
      const res = await fetch(`/api/tasks/${id}`);
      if (!res.ok) throw await responseError(res, 'Failed to fetch task');
      return res.json() as Promise<Task>;
    },
    enabled: !!id,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Task>) => {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to create task');
      return res.json() as Promise<Task>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: Partial<Task> & { id: number }) => {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to update task');
      return res.json() as Promise<Task>;
    },
    // The board shows the change at once (a dragged card stays where it was dropped); a failed save puts it back.
    onMutate: async ({ id, ...data }) => {
      await queryClient.cancelQueries({ queryKey: ['tasks', 'project'] });
      const previous = queryClient.getQueriesData<TaskPages>({ queryKey: ['tasks', 'project'] });
      queryClient.setQueriesData<TaskPages>({ queryKey: ['tasks', 'project'] }, (pages) => pages && {
        ...pages,
        pages: pages.pages.map((page) => ({ ...page, list: page.list.map((task) => (task.Id === id ? { ...task, ...data } : task)) })),
      });
      return { previous };
    },
    onError: (_error, _variables, context) => {
      for (const [key, value] of context?.previous ?? []) queryClient.setQueryData(key, value);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

type TaskPages = InfiniteData<NocoDBListResponse<Task>, number>;

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw await responseError(res, 'Failed to delete task');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
