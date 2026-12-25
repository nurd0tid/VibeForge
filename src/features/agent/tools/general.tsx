'use client';

import { z } from 'zod';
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
import { normalizeWorkbenchId, workbenchRoutes } from '../workbenches';

/** Tools every workbench shares: moving between workbenches. */
export function GlobalAgent() {
  const openedFolder = useUiStore((state) => state.openedFolder?.path ?? '');
  const workspaceRequest = async <T,>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> => {
    const response = await fetch(url, {
      ...init,
      signal,
      headers: { ...(init?.headers ?? {}), 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
    });
    const data = await response.json().catch(() => ({})) as T & { error?: string };
    if (!response.ok) throw new Error(data.error ?? `The workspace request failed (${response.status}).`);
    return data;
  };
  const attachedRoot = (requested?: string) => {
    const state = useUiStore.getState();
    const roots = state.workspaceFolders.map((folder) => folder.path);
    const active = state.openedFolder?.path || openedFolder;
    if (!requested) {
      if (!active) throw new Error('Create or open a project folder in Workspace first.');
      return active;
    }
    const found = roots.find((root) => root.replace(/[\\/]+$/, '').toLowerCase() === requested.replace(/[\\/]+$/, '').toLowerCase());
    if (!found) throw new Error('That folder is not attached to this Workspace. Use workspace_create_project or open it in the Explorer first.');
    return found;
  };
  const open: AgentTool<{ workbench: string; instruction?: string }> = {
    name: 'app_open_workbench', risk: 'read',
    description: `Open another VibeForge workbench and continue the user's request there: ${workbenchRoutes.map((entry) => entry.id).join(', ')}. The conversation is shared. When the next workbench must continue immediately, include a concise instruction in instruction.`,
    input: z.object({ workbench: z.preprocess((value) => typeof value === 'string' ? normalizeWorkbenchId(value) : value, z.enum(workbenchRoutes.map((entry) => entry.id) as [string, ...string[]])), instruction: z.string().trim().max(4000).optional() }),
    run: async ({ workbench, instruction }) => {
      const entry = workbenchRoutes.find((candidate) => candidate.id === workbench)!;
      const query = instruction ? `?agentPrompt=${encodeURIComponent(instruction)}` : '';
      // A full same-origin navigation is intentional here: it also crosses the
      // Workspace's separate page shell and guarantees the destination consumes
      // agentPrompt after all source-workbench React state has been persisted.
      window.location.assign(`${entry.route}${query}`);
      return { output: { opened: entry.label, continued: Boolean(instruction), note: instruction ? 'The destination workbench will continue this instruction with its own tools.' : 'The destination workbench is open; the shared conversation is ready.' } };
    },
  };
  const createProject: AgentTool<{ name: string; base?: string }> = {
    name: 'workspace_create_project', risk: 'write',
    description: 'Create a new project folder in Downloads or Documents, attach it to the Workspace, and make it the active project. Use this before writing a project when no folder is open; do not ask the user to open a folder manually.',
    input: z.object({ name: z.string().trim().min(1).max(80), base: z.string().trim().max(4096).optional() }),
    preview: ({ name }) => `Create Workspace project folder ${name}`,
    run: async ({ name, base }, { signal }) => {
      const data = await workspaceRequest<{ path: string; name: string }>('/api/workspace/project', signal, { method: 'POST', body: JSON.stringify({ name, base }) });
      useUiStore.getState().openFolder({ path: data.path, name: data.name });
      return { output: { created: true, path: data.path, activeProject: data.name, next: 'Write files with workspace_write_file, then call app_open_workbench with workbench="workspace" so the user can see and run the project in Code Workspace.' } };
    },
  };
  const listFiles: AgentTool<{ depth?: number; root?: string }> = {
    name: 'workspace_list_files', risk: 'read',
    description: 'List files and folders in the currently open Workspace project. Paths stay inside that project; hidden environment files are not returned.',
    input: z.object({ depth: z.number().int().min(1).max(12).optional(), root: z.string().trim().max(4096).optional() }),
    run: async ({ depth, root: requestedRoot }, { signal }) => {
      const root = attachedRoot(requestedRoot);
      return { output: await workspaceRequest(`/api/workspace/tree?path=${encodeURIComponent(root)}&depth=${depth ?? 8}`, signal) };
    },
  };
  const readFile: AgentTool<{ path: string; root?: string }> = {
    name: 'workspace_read_file', risk: 'read',
    description: 'Read a text file from the currently open Workspace project. Use the relative path returned by workspace_list_files.',
    input: z.object({ path: z.string().trim().min(1).max(4096), root: z.string().trim().max(4096).optional() }),
    run: async ({ path: filePath, root: requestedRoot }, { signal }) => {
      const root = attachedRoot(requestedRoot);
      return { output: await workspaceRequest(`/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(filePath)}`, signal) };
    },
  };
  const writeFile: AgentTool<{ path: string; content: string; root?: string }> = {
    name: 'workspace_write_file', risk: 'write',
    description: 'Create or update a text file inside the currently open Workspace project. Parent folders are created automatically; never write outside the project.',
    input: z.object({ path: z.string().trim().min(1).max(4096), content: z.string().max(1_000_000), root: z.string().trim().max(4096).optional() }),
    preview: ({ path: filePath }) => `Write ${filePath} in the open Workspace project`,
    run: async ({ path: filePath, content, root: requestedRoot }, { signal }) => {
      const root = attachedRoot(requestedRoot);
      return { output: await workspaceRequest('/api/workspace/file', signal, { method: 'PUT', body: JSON.stringify({ root, path: filePath, content }) }) };
    },
  };
  useAgentWorkbench('global', { label: 'VibeForge', context: () => ({ openProject: useUiStore.getState().openedFolder?.path || openedFolder || null, workspaceProjects: useUiStore.getState().workspaceFolders.map((folder) => ({ name: folder.name, path: folder.path })), note: 'Global tools can hand work between workbenches and access any attached Workspace root. Use app_open_workbench for the next area when the user asks for a cross-area workflow.' }), tools: [open, createProject, listFiles, readFile, writeFile] });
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

function boundedText(value: unknown, limit = 12000) {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…[truncated]`;
}

function databaseTools(): AgentTool[] {
  const profileId = z.uuid();
  const schemas: AgentTool<{ profileId: string }> = {
    name: 'database_list_schemas', risk: 'read',
    description: 'List the user-visible schemas on a saved database connection. Call database_list_connections first to obtain profileId.',
    input: z.object({ profileId }),
    run: async ({ profileId: id }, { signal }) => ({ output: await workbenchRequest('/api/remote/database', { action: 'connect', id }, signal) }),
  };
  const objects: AgentTool<{ profileId: string; schema: string }> = {
    name: 'database_list_objects', risk: 'read',
    description: 'List tables, views, sequences, functions and procedures in one database schema.',
    input: z.object({ profileId, schema: z.string().trim().min(1).max(255) }),
    run: async ({ profileId: id, schema }, { signal }) => ({ output: await workbenchRequest('/api/remote/database', { action: 'objects', id, schema }, signal) }),
  };
  const describe: AgentTool<{ profileId: string; schema: string; name: string; type: string; key?: string }> = {
    name: 'database_describe_object', risk: 'read',
    description: 'Read columns, indexes, constraints and the definition of one database object. Use the exact type returned by database_list_objects.',
    input: z.object({ profileId, schema: z.string().trim().min(1).max(255), name: z.string().trim().min(1).max(255), type: z.enum(['table', 'view', 'materialized view', 'sequence', 'function', 'procedure']), key: z.string().regex(/^\d+$/).optional() }),
    run: async ({ profileId: id, ...input }, { signal }) => {
      const data = await workbenchRequest<{ columns?: unknown[]; metadata?: unknown[]; definition?: string; preview?: string }>('/api/remote/database', { action: 'describe', id, ...input }, signal);
      return { output: { ...data, definition: boundedText(data.definition, 16000) } };
    },
  };
  const explain: AgentTool<{ profileId: string; sql: string }> = {
    name: 'database_explain_query', risk: 'read',
    description: 'Get the database execution plan for a query without changing data. Use this before optimizing a slow query.',
    input: z.object({ profileId, sql: z.string().trim().min(1).max(65536) }),
    run: async ({ profileId: id, sql }, { signal }) => ({ output: await workbenchRequest('/api/remote/database', { action: 'explain', id, sql }, signal) }),
  };
  const query: AgentTool<{ profileId: string; sql: string; page?: number; pageSize?: number; requestId?: string; sessionId?: string }> = {
    name: 'database_query', risk: 'write',
    description: 'Run one SQL statement through the Database workbench. The profile readOnly setting is enforced by the server; write-risk approval is required because SQL may mutate data. Use page/pageSize for SELECT results.',
    input: z.object({ profileId, sql: z.string().trim().min(1).max(65536), page: z.number().int().min(0).max(10000000).optional(), pageSize: z.number().int().min(1).max(500).optional(), requestId: z.uuid().optional(), sessionId: z.uuid().optional() }),
    preview: ({ profileId: id, sql }) => `Run SQL on database ${id}: ${sql.slice(0, 160)}`,
    run: async ({ profileId: id, ...input }, { signal }) => {
      const data = await workbenchRequest<Record<string, unknown>>('/api/remote/database', { action: 'query', id, ...input }, signal);
      return { output: { ...data, rows: Array.isArray(data.rows) ? data.rows.slice(0, 100) : data.rows, note: Array.isArray(data.rows) && data.rows.length > 100 ? 'Only the first 100 rows are shown to the agent.' : undefined } };
    },
  };
  return [schemas, objects, describe, explain, query];
}

function vpsTools(): AgentTool[] {
  const profileId = z.uuid();
  const metrics: AgentTool<{ profileId: string }> = {
    name: 'vps_read_metrics', risk: 'read',
    description: 'Read operating-system metrics from a saved VPS connection: host, OS, uptime, CPU, memory, disk and load.',
    input: z.object({ profileId }),
    run: async ({ profileId: id }, { signal }) => ({ output: await workbenchRequest('/api/remote/vps', { action: 'metrics', id }, signal) }),
  };
  const processes: AgentTool<{ profileId: string }> = {
    name: 'vps_list_processes', risk: 'read',
    description: 'List processes on a saved VPS connection, including PID, user, CPU, memory and command.',
    input: z.object({ profileId }),
    run: async ({ profileId: id }, { signal }) => ({ output: await workbenchRequest('/api/remote/vps', { action: 'processes', id }, signal) }),
  };
  const files: AgentTool<{ profileId: string; path?: string }> = {
    name: 'vps_list_files', risk: 'read',
    description: 'List a remote VPS directory through SFTP. Use an empty path for the login home directory.',
    input: z.object({ profileId, path: z.string().max(4096).optional() }),
    run: async ({ profileId: id, path }, { signal }) => ({ output: await workbenchRequest('/api/remote/sftp', { action: 'list', id, path }, signal) }),
  };
  const readFile: AgentTool<{ profileId: string; path: string }> = {
    name: 'vps_read_file', risk: 'read',
    description: 'Read a remote text file through SFTP. Files larger than 512 KiB are refused to keep chat responsive.',
    input: z.object({ profileId, path: z.string().trim().min(1).max(4096) }),
    run: async ({ profileId: id, path }, { signal }) => ({ output: await workbenchRequest('/api/remote/sftp', { action: 'read', id, path }, signal) }),
  };
  const command: AgentTool<{ profileId: string; command: string }> = {
    name: 'vps_run_command', risk: 'destructive',
    description: 'Run one non-interactive shell command as the saved VPS user. This is full server control and always requires explicit approval; output is bounded.',
    input: z.object({ profileId, command: z.string().trim().min(1).max(4000) }),
    preview: ({ profileId: id, command: value }) => `Run command on VPS ${id}: ${value.slice(0, 160)}`,
    run: async ({ profileId: id, command: value }, { signal }) => ({ output: await workbenchRequest('/api/remote/vps', { action: 'command', id, command: value }, signal) }),
  };
  const signal: AgentTool<{ profileId: string; pid: number; signal: string }> = {
    name: 'vps_signal_process', risk: 'destructive',
    description: 'Send a validated process signal on a VPS as the saved SSH user. This always requires explicit approval.',
    input: z.object({ profileId, pid: z.number().int().min(2), signal: z.enum(['TERM', 'INT', 'HUP', 'KILL', 'STOP', 'CONT', 'USR1', 'USR2']) }),
    preview: ({ profileId: id, pid, signal: name }) => `Send ${name} to PID ${pid} on VPS ${id}`,
    run: async ({ profileId: id, pid, signal: name }, { signal }) => ({ output: await workbenchRequest('/api/remote/vps', { action: 'signal', id, pid, signal: name }, signal) }),
  };
  return [metrics, processes, files, readFile, command, signal];
}

export function DatabaseAgent() {
  useAgentWorkbench('database', { label: 'Database', context: () => ({ note: 'Queries run in the Database workbench editor. The saved profile readOnly setting is enforced by the server.' }), tools: [connectionTool('database'), ...databaseTools()] });
  return null;
}

export function VpsAgent() {
  useAgentWorkbench('vps', { label: 'VPS', context: () => ({ note: 'The agent can inspect metrics, processes and SFTP files. Commands and process signals always require approval.' }), tools: [connectionTool('vps'), ...vpsTools()] });
  return null;
}
