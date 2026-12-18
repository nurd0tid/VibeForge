'use client';

import { z } from 'zod';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { workbenchRequest, type Connection } from '@/features/remote/client';
import { useUiStore } from '@/stores/ui.store';
import { useAgentWorkbench, type AgentTool } from '../registry';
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

type TaskRow = { Id?: number; id?: number; title?: string; status?: string; priority?: string; type?: string };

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
  useAgentWorkbench('tasks', { label: 'Tasks', context: () => ({ activeProject: projectId }), tools: [list, create] });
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
