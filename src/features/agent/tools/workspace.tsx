'use client';

import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { capabilityIds, type Capability, type ReadinessResult } from '@/lib/environment-readiness';
import { environmentRequest } from '@/features/setup/client';
import { useUiStore } from '@/stores/ui.store';
import { useAgentWorkbench, type AgentTool } from '../registry';
import { fetchAllApiPages } from '@/lib/api-pagination';

type Row = Record<string, unknown>;

async function api<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `The request failed (${response.status}).`);
  return data;
}

const pick = (row: Row, keys: string[]) => Object.fromEntries(keys.filter((key) => row[key] !== undefined && row[key] !== null && row[key] !== '').map((key) => [key, row[key]]));

/** Projects through the same /api/projects endpoint the Projects page uses. */
export function ProjectsAgent() {
  const queryClient = useQueryClient();
  const list: AgentTool<{ limit?: number }> = {
    name: 'projects_list', risk: 'read',
    description: 'List all projects by default: id, name, status, local path and tech stack. Pass limit only when you explicitly want a shorter list.',
    input: z.object({ limit: z.number().int().min(1).optional() }),
    run: async ({ limit }, { signal }) => {
      const rows = limit === undefined ? await fetchAllApiPages<Row>('/api/projects', signal) : (await api<{ list?: Row[] }>(`/api/projects?limit=${limit}`, signal)).list ?? [];
      return { output: rows.map((row) => pick(row, ['Id', 'name', 'status', 'local_path', 'tech_stack', 'description'])) };
    },
  };
  const create: AgentTool<{ name: string; description?: string; local_path?: string; tech_stack?: string }> = {
    name: 'projects_create', risk: 'write',
    description: 'Create a project record (name, optional description, local folder path and tech stack). It does not create or change files.',
    input: z.object({ name: z.string().trim().min(1), description: z.string().optional(), local_path: z.string().optional(), tech_stack: z.string().optional() }),
    preview: (input) => `Create project "${input.name}"${input.local_path ? ` for ${input.local_path}` : ''}`,
    run: async (input, { signal }) => {
      const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
      const record = await api<Row>('/api/projects', signal, { method: 'POST', body: JSON.stringify({ ...input, slug, status: 'active' }) });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      return { output: { created: pick(record, ['Id', 'name', 'slug', 'local_path']) } };
    },
  };
  useAgentWorkbench('projects', { label: 'Projects', context: () => ({ activeProject: useUiStore.getState().activeProjectId }), tools: [list, create] });
  return null;
}

/** Task plans through the same /api/plans endpoint the Planner uses. */
export function PlannerAgent() {
  const queryClient = useQueryClient();
  const projectId = useUiStore((state) => state.activeProjectId);
  const list: AgentTool<{ limit?: number }> = {
    name: 'plans_list', risk: 'read',
    description: 'List all task plans of the active project (or all) by default: id, title, objective, task id and effort. Pass limit only when you explicitly want a shorter list.',
    input: z.object({ limit: z.number().int().min(1).optional() }),
    run: async ({ limit }, { signal }) => {
      const query = new URLSearchParams(projectId ? { project_id: projectId } : {});
      const path = `/api/plans${query.size ? `?${query}` : ''}`;
      const rows = limit === undefined ? await fetchAllApiPages<Row>(path, signal) : (await api<{ list?: Row[] }>(`${path}${query.size ? '&' : '?'}limit=${limit}`, signal)).list ?? [];
      return { output: { project: projectId ?? 'all', plans: rows.map((row) => pick(row, ['Id', 'title', 'objective', 'task_id', 'estimated_effort'])) } };
    },
  };
  const create: AgentTool<{ title: string; objective?: string; plan_steps?: string; risks?: string; task_id?: number; estimated_effort?: string }> = {
    name: 'plans_create', risk: 'write',
    description: 'Create a task plan in the active project: title, objective, numbered steps, risks, optional task id and effort.',
    input: z.object({ title: z.string().trim().min(1), objective: z.string().optional(), plan_steps: z.string().optional(), risks: z.string().optional(), task_id: z.number().int().positive().optional(), estimated_effort: z.string().optional() }),
    preview: (input) => `Create plan "${input.title}"${projectId ? ` in project ${projectId}` : ''}`,
    run: async (input, { signal }) => {
      if (!projectId) throw new Error('Select a project first; plans belong to a project.');
      const record = await api<Row>('/api/plans', signal, { method: 'POST', body: JSON.stringify({ ...input, project_id: Number(projectId), created_by_agent: 'VibeForge agent' }) });
      void queryClient.invalidateQueries({ queryKey: ['plans'] });
      return { output: { created: pick(record, ['Id', 'title']) } };
    },
  };
  useAgentWorkbench('planner', { label: 'Planner', context: () => ({ activeProject: projectId }), tools: [list, create] });
  return null;
}

/**
 * Setup / Environment Center: read-only readiness checks through the same desktop probes as the readiness cards.
 * Installing or changing tools stays a user action in the Setup page; the agent explains what to do.
 */
export function SetupAgent() {
  const check: AgentTool<{ capability: Capability; refresh?: boolean }> = {
    name: 'setup_check_readiness', risk: 'read',
    description: `Check whether a developer tool is ready on this computer: ${capabilityIds.join(', ')}. Returns state, version, path and the suggested fix.`,
    input: z.object({ capability: z.enum(capabilityIds), refresh: z.boolean().optional() }),
    run: async ({ capability, refresh }, { signal }) => {
      const result = await environmentRequest<ReadinessResult>({ action: 'probe', capability, refresh }, signal);
      return { output: { capability, state: result.state, summary: result.summary, version: result.version, path: result.path, provider: result.provider, fix: result.remediation ? { ...result.remediation } : null } };
    },
  };
  useAgentWorkbench('setup', { label: 'Setup', context: () => ({ note: 'Installation, SDK paths and license prompts stay with the user in the Setup page.' }), tools: [check] });
  useAgentWorkbench('settings', { label: 'Settings', context: () => ({ note: 'Credentials and settings are changed by the user in Settings; the agent only reads tool readiness.' }), tools: [check] });
  return null;
}
