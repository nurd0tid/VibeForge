import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project, NocoDBListResponse } from '@/types';
import { responseError } from '@/lib/response-error';

export function useProjects() {
  return useQuery({
    queryKey: ['projects'],
    queryFn: async () => {
      const res = await fetch('/api/projects?limit=200');
      if (!res.ok) throw await responseError(res, 'Failed to fetch projects');
      return res.json() as Promise<NocoDBListResponse<Project>>;
    },
  });
}

export function useProject(id: string | null) {
  return useQuery({
    queryKey: ['projects', id],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${id}`);
      if (!res.ok) throw await responseError(res, 'Failed to fetch project');
      return res.json() as Promise<Project>;
    },
    enabled: !!id,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Partial<Project>) => {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to create project');
      return res.json() as Promise<Project>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: Partial<Project> & { id: number }) => {
      const res = await fetch(`/api/projects/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw await responseError(res, 'Failed to update project');
      return res.json() as Promise<Project>;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['projects', String(variables.id)] });
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/projects/${id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
      return data as { removed?: Record<string, number> };
    },
    onSuccess: () => {
      // The project's own records went with it.
      for (const key of ['projects', 'tasks', 'plans', 'schedules', 'logs', 'agents']) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}
