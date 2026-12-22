'use client';

import { z } from 'zod';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { workbenchRequest, type Connection } from '@/features/remote/client';
import { useUiStore } from '@/stores/ui.store';
import { SCHEDULE_STATUSES, TASK_STATUSES } from '@/lib/work-records';
import { useAgentWorkbench, type AgentTool } from '../registry';

async function api<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `The request failed (${response.status}).`);
  return data;
}
import { workbenchRoutes } from '../workbenches';

/** Tools every workbench shares: moving between workbenches. */
export function GlobalAgent() {
  const router = useRouter();
  const open: AgentTool<{ workbench: string }> = {
    name: 'app_open_workbench', risk: 'read',
    description: `Open another VibeForge workbench so the user can continue there: ${workbenchRoutes.map((entry) => entry.id).join(', ')}. The agent there has its own tools and session.`,
    input: z.object({ workbench: z.enum(workbenchRoutes.map((entry) => entry.id) as [string, ...string[]]) }),
    run: async ({ workbench }) => {
      const entry = workbenchRoutes.find((candidate) => candidate.id === workbench)!;
      router.push(entry.route);
      return { output: { opened: entry.label, note: 'Tools of that workbench become available when the user sends the next message there.' } };
    },
  };
  useAgentWorkbench('global', { label: 'VibeForge', context: () => ({}), tools: [open] });
  return null;
}

type TaskRow = { Id?: number; id?: number; title?: string; status?: string; priority?: string; type?: string; description?: string; acceptance_criteria?: string };
type ScheduleRow = { Id?: number; id?: number; title?: string; status?: string; scheduled_date?: string; day_index?: number; description?: string; expected_output?: string; task_id?: number; plan_id?: number };

/** Project tasks through the same /api/tasks endpoint the Kanban board uses. */
export function TasksAgent() {
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const list: AgentTool<{ limit?: number }> = {
    name: 'tasks_list', risk: 'read',
    description: 'List tasks of the active project (or all tasks when none is active): id, title, status, priority, type.',
    input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
    run: async ({ limit }, { signal }) => {
      const query = new URLSearchParams({ limit: String(limit ?? 50), ...(projectId ? { project_id: projectId } : {}) });
      const response = await fetch(`/api/tasks?${query}`, { signal });
      const data = await response.json() as { list?: TaskRow[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? 'Tasks could not be read.');
      return { output: { project: projectId ?? 'all', tasks: (data.list ?? []).map((task) => ({ id: task.Id ?? task.id, title: task.title, status: task.status, priority: task.priority, type: task.type })) } };
    },
  };
  const create: AgentTool<{ title: string; description?: string; priority?: string; type?: string; acceptance_criteria?: string }> = {
    name: 'tasks_create', risk: 'write',
    description: 'Create a task in the active project, status todo, as the Kanban board does.',
    input: z.object({ title: z.string().min(1).max(200), description: z.string().max(4000).optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), type: z.enum(['feature', 'bug', 'chore']).optional(), acceptance_criteria: z.string().max(4000).optional() }),
    preview: (input) => `Create task "${input.title}"${projectId ? ` in project ${projectId}` : ''}`,
    run: async (input, { signal }) => {
      if (!projectId) throw new Error('Select a project first; tasks belong to a project.');
      const response = await fetch('/api/tasks', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, project_id: Number(projectId), status: 'todo' }) });
      const data = await response.json() as TaskRow & { error?: string };
      if (!response.ok) throw new Error(data.error ?? 'The task could not be created.');
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      return { output: { created: { id: data.Id ?? data.id, title: data.title } } };
    },
  };
  const read: AgentTool<{ id: number }> = {
    name: 'tasks_read', risk: 'read',
    description: 'Read one task from the active project by id, including its current Kanban status and acceptance criteria.',
    input: z.object({ id: z.number().int().positive() }),
    run: async ({ id }, { signal }) => {
      const data = await api<TaskRow>(`/api/tasks/${id}`, signal);
      return { output: { task: { id: data.Id ?? data.id, title: data.title, status: data.status, priority: data.priority, type: data.type, description: data.description, acceptance_criteria: data.acceptance_criteria } } };
    },
  };
  const update: AgentTool<{ id: number; title?: string; description?: string; status?: (typeof TASK_STATUSES)[number]; priority?: string; type?: string; acceptance_criteria?: string }> = {
    name: 'tasks_update', risk: 'write',
    description: 'Update a task through the Kanban API. Use this for status transitions such as todo, in_progress, review, testing, done or blocked.',
    input: z.object({ id: z.number().int().positive(), title: z.string().min(1).max(200).optional(), description: z.string().max(4000).optional(), status: z.enum(TASK_STATUSES).optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), type: z.enum(['feature', 'bug', 'chore', 'refactor', 'docs']).optional(), acceptance_criteria: z.string().max(4000).optional() }),
    preview: ({ id, status, title }) => `Update task ${id}${title ? ` to "${title}"` : ''}${status ? ` (${status})` : ''}`,
    run: async ({ id, ...patch }, { signal }) => {
      const data = await api<TaskRow>(`/api/tasks/${id}`, signal, { method: 'PATCH', body: JSON.stringify(patch) });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      return { output: { updated: { id: data.Id ?? data.id, title: data.title, status: data.status, priority: data.priority, type: data.type } } };
    },
  };
  useAgentWorkbench('tasks', { label: 'Tasks', context: () => ({ activeProject: projectId }), tools: [list, create, read, update] });
  return null;
}

/** Schedule records through the same endpoint and project scope as the Schedule board. */
export function ScheduleAgent() {
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const list: AgentTool<{ limit?: number }> = {
    name: 'schedule_list', risk: 'read',
    description: 'List schedule items of the active project (or all): id, title, date, day, status and linked task/plan.',
    input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
    run: async ({ limit }, { signal }) => {
      const query = new URLSearchParams({ limit: String(limit ?? 50), ...(projectId ? { project_id: projectId } : {}) });
      const data = await api<{ list?: ScheduleRow[] }>(`/api/schedules?${query}`, signal);
      return { output: { project: projectId ?? 'all', items: (data.list ?? []).map((item) => ({ id: item.Id ?? item.id, title: item.title, scheduled_date: item.scheduled_date, day_index: item.day_index, status: item.status, task_id: item.task_id, plan_id: item.plan_id })) } };
    },
  };
  const read: AgentTool<{ id: number }> = {
    name: 'schedule_read', risk: 'read',
    description: 'Read one schedule item by id, including date, status, description and expected output.',
    input: z.object({ id: z.number().int().positive() }),
    run: async ({ id }, { signal }) => {
      const data = await api<ScheduleRow>(`/api/schedules/${id}`, signal);
      return { output: { item: { id: data.Id ?? data.id, title: data.title, scheduled_date: data.scheduled_date, day_index: data.day_index, status: data.status, description: data.description, expected_output: data.expected_output, task_id: data.task_id, plan_id: data.plan_id } } };
    },
  };
  const create: AgentTool<{ title: string; scheduled_date?: string; day_index?: number; description?: string; expected_output?: string; status?: (typeof SCHEDULE_STATUSES)[number]; task_id?: number; plan_id?: number }> = {
    name: 'schedule_create', risk: 'write',
    description: 'Create a schedule item in the active project for the Schedule board.',
    input: z.object({ title: z.string().trim().min(1).max(200), scheduled_date: z.string().max(30).optional(), day_index: z.number().int().min(1).max(7).optional(), description: z.string().max(4000).optional(), expected_output: z.string().max(4000).optional(), status: z.enum(SCHEDULE_STATUSES).optional(), task_id: z.number().int().positive().optional(), plan_id: z.number().int().positive().optional() }),
    preview: ({ title, scheduled_date }) => `Create schedule item "${title}"${scheduled_date ? ` on ${scheduled_date}` : ''}${projectId ? ` in project ${projectId}` : ''}`,
    run: async (input, { signal }) => {
      if (!projectId) throw new Error('Select a project first; schedule items belong to a project.');
      const data = await api<ScheduleRow>('/api/schedules', signal, { method: 'POST', body: JSON.stringify({ ...input, project_id: Number(projectId), status: input.status ?? 'planned' }) });
      void queryClient.invalidateQueries({ queryKey: ['schedules'] });
      return { output: { created: { id: data.Id ?? data.id, title: data.title, scheduled_date: data.scheduled_date, status: data.status } } };
    },
  };
  const update: AgentTool<{ id: number; title?: string; scheduled_date?: string; day_index?: number; description?: string; expected_output?: string; status?: (typeof SCHEDULE_STATUSES)[number]; task_id?: number; plan_id?: number }> = {
    name: 'schedule_update', risk: 'write',
    description: 'Update a Schedule item through the same API used by the Schedule editor.',
    input: z.object({ id: z.number().int().positive(), title: z.string().trim().min(1).max(200).optional(), scheduled_date: z.string().max(30).optional(), day_index: z.number().int().min(1).max(7).optional(), description: z.string().max(4000).optional(), expected_output: z.string().max(4000).optional(), status: z.enum(SCHEDULE_STATUSES).optional(), task_id: z.number().int().positive().optional(), plan_id: z.number().int().positive().optional() }),
    preview: ({ id, status, title }) => `Update schedule item ${id}${title ? ` to "${title}"` : ''}${status ? ` (${status})` : ''}`,
    run: async ({ id, ...patch }, { signal }) => {
      const data = await api<ScheduleRow>(`/api/schedules/${id}`, signal, { method: 'PATCH', body: JSON.stringify(patch) });
      void queryClient.invalidateQueries({ queryKey: ['schedules'] });
      return { output: { updated: { id: data.Id ?? data.id, title: data.title, scheduled_date: data.scheduled_date, status: data.status } } };
    },
  };
  useAgentWorkbench('schedule', { label: 'Schedule', context: () => ({ activeProject: projectId }), tools: [list, create, read, update] });
  return null;
}

/** Connection profiles without secrets (the API already removes them), for Database and VPS. */
function connectionTool(kind: 'database' | 'vps'): AgentTool<Record<string, never>> {
  return {
    name: kind === 'database' ? 'database_list_connections' : 'vps_list_servers', risk: 'read',
    description: kind === 'database' ? 'List saved database connections (name, engine, host, port, SSH route). No passwords.' : 'List saved VPS servers (name, host, port, user). No keys or passwords.',
    input: z.object({}),
    run: async (_input, { signal }) => {
      const { profiles } = await workbenchRequest<{ profiles: Connection[] }>('/api/remote/profiles', undefined, signal);
      return {
        output: profiles.filter((profile) => profile.kind === kind).map((profile) => {
          const row = profile as unknown as Record<string, unknown>;
          const pick = ['id', 'name', 'engine', 'host', 'port', 'username', 'database', 'vpsId', 'socketPath'];
          return Object.fromEntries(pick.filter((key) => row[key] !== undefined && row[key] !== '').map((key) => [key, row[key]]));
        }),
      };
    },
  };
}

export function DatabaseAgent() {
  useAgentWorkbench('database', { label: 'Database', context: () => ({ note: 'Queries run in the Database workbench editor, read only unless the user enables writes there.' }), tools: [connectionTool('database')] });
  return null;
}

export function VpsAgent() {
  useAgentWorkbench('vps', { label: 'VPS', context: () => ({ note: 'Terminal sessions and file changes on servers stay with the user.' }), tools: [connectionTool('vps')] });
  return null;
}
