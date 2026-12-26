'use client';

import { z } from 'zod';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useProject } from '@/features/projects/hooks';
import { workbenchRequest, type Connection } from '@/features/remote/client';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SCHEDULE_STATUSES, TASK_STATUSES } from '@/lib/work-records';
import { browserAddress } from '@/lib/browser-address';
import { openInWorkspaceBrowser } from '@/lib/open-in-browser';
import { replaceWorkspaceText } from '@/lib/workspace-text-edit';
import { useAgentWorkbench, type AgentTool } from '../registry';
import { designExportImagesInput, exportActiveDesignImages, hasDesignImageExporter } from '../design-export-bridge';

async function api<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `The request failed (${response.status}).`);
  return data;
}
import { attachedProjectByName, nextWorkbenchHandoff, normalizeWorkbenchId, resolveAttachedProjectRoot, workbenchFor, workbenchOpenToolDescription, workbenchRoutes, workspaceProjectRoots } from '../workbenches';

/** Tools every workbench shares: moving between workbenches. */
export function GlobalAgent() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const openedFolder = useUiStore((state) => state.openedFolder?.path ?? '');
  const activeProjectId = useUiStore((state) => state.activeProjectId);
  const { data: activeProject } = useProject(activeProjectId);
  const projectPath = activeProject?.local_path || (activeProject as unknown as Record<string, string> | undefined)?.['Local Path'] || '';
  const projectName = activeProject?.name || (activeProject as unknown as Record<string, string> | undefined)?.Name || '';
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
    const active = state.openedFolder?.path || openedFolder || state.workspaceFolders[0]?.path || projectPath || '';
    // Persisted project metadata is a fallback only when Explorer has no attached
    // folders; it can otherwise point at an unrelated, previously active project.
    const projectFolder = !state.openedFolder && !openedFolder && state.workspaceFolders.length === 0 && projectPath ? { path: projectPath, name: projectName || projectPath.split(/[\\/]/).pop() || 'Project' } : null;
    const capturedFolder = openedFolder ? { path: openedFolder, name: openedFolder.split(/[\\/]/).pop() || 'Project' } : null;
    const roots = workspaceProjectRoots(state.openedFolder, projectFolder, [...(capturedFolder ? [capturedFolder] : []), ...state.workspaceFolders]);
    const found = resolveAttachedProjectRoot(requested, active || undefined, roots);
    if (found) return found;
    throw new Error('That folder is not attached to this Workspace. Use workspace_create_project or open it in the Explorer first.');
  };
  const open: AgentTool<{ workbench: string; instruction?: string }> = {
    name: 'app_open_workbench', risk: 'read',
    description: workbenchOpenToolDescription,
    input: z.object({ workbench: z.preprocess((value) => typeof value === 'string' ? normalizeWorkbenchId(value) : value, z.enum(workbenchRoutes.map((entry) => entry.id) as [string, ...string[]])), instruction: z.string().trim().max(4000).optional() }),
    run: async ({ workbench, instruction }) => {
      const entry = workbenchRoutes.find((candidate) => candidate.id === workbench)!;
      const handoff = nextWorkbenchHandoff(window.location.pathname, workbench);
      if (!handoff.ok) {
        const current = workbenchFor(window.location.pathname);
        const active = current?.label ?? entry.label;
        return {
          output: { alreadyActive: current?.id === workbench, workbench: active, alreadyOpen: true, note: handoff.reason },
        };
      }
      const params = new URLSearchParams();
      if (instruction) {
        params.set('agentPrompt', instruction);
        params.set('agentHandoffId', crypto.randomUUID());
        params.set('agentHandoffFrom', workbenchFor(window.location.pathname)?.id ?? '');
      }
      const query = params.size ? `?${params.toString()}` : '';
      // Keep the shared AgentDock mounted while changing workbenches. Its session
      // store already holds the source workbench's tool results, and the route
      // handoff effect consumes agentPrompt in the destination. A document reload
      // would abort this run before the destination can continue it.
      router.push(`${entry.route}${query}`);
      return { output: { opened: entry.label, continued: Boolean(instruction), note: instruction ? `Opening ${entry.label}. The shared conversation will continue there with the tools for that workbench.` : `${entry.label} is open; the shared conversation is ready.` } };
    },
  };
  const openBrowser: AgentTool<{ path?: string; url?: string; root?: string }> = {
    name: 'app_open_browser', risk: 'read',
    description: 'Open any file:/// local URL or HTTP(S) website in the built-in browser. A path argument is limited to an attached Workspace project; a url argument can be any file:/// URL or web URL. For plain static HTML, open index.html directly and do not start a server. For a framework project inspect package.json, start its documented dev server only when needed, then open that server URL.',
    input: z.object({ path: z.string().trim().min(1).max(4096).optional(), url: z.string().trim().url().max(4096).optional(), root: z.string().trim().max(4096).optional() })
      .refine((input) => Boolean(input.path || input.url), 'Provide a project file path or HTTP(S) URL.'),
    run: async ({ path, url: requestedUrl, root: requestedRoot }, { signal }) => {
      if (requestedUrl) {
        const url = new URL(requestedUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'file:') throw new Error('The Workspace browser accepts file, HTTP, and HTTPS URLs.');
        if (url.username || url.password) throw new Error('URLs with embedded credentials cannot be opened in the Workspace browser.');
        openInWorkspaceBrowser(url.toString(), { navigate: (route) => router.push(route) });
        return { output: { opened: url.toString(), workbench: 'Workspace Browser' } };
      }
      if (!path) throw new Error('Choose a project file or server URL to open.');
      const root = attachedRoot(requestedRoot);
      await workspaceRequest(`/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`, signal);
      const url = browserAddress(path, root);
      openInWorkspaceBrowser(url, { navigate: (route) => router.push(route) });
      return { output: { opened: path, root, workbench: 'Workspace Browser' } };
    },
  };
  const createProject: AgentTool<{ name: string; base?: string }> = {
    name: 'workspace_create_project', risk: 'write',
    description: 'Create a new project folder in Downloads or Documents, attach it to the Workspace, and make it the active project. Use this only when the requested project does not already exist in workspaceProjects and no matching attached project is open; otherwise continue in the existing folder. Do not ask the user to open a folder manually.',
    input: z.object({ name: z.string().trim().min(1).max(80), base: z.string().trim().max(4096).optional() }),
    preview: ({ name }) => `Create Workspace project folder ${name}`,
    run: async ({ name, base }, { signal }) => {
      const state = useUiStore.getState();
      const projectFolder = state.workspaceFolders.length === 0 && !state.openedFolder && !openedFolder && projectPath ? { path: projectPath, name: projectName || projectPath.split(/[\\/]/).pop() || 'Project' } : null;
      const attached = attachedProjectByName(workspaceProjectRoots(state.openedFolder, projectFolder, state.workspaceFolders), name);
      if (attached) {
        state.openFolder(attached);
        return { output: { created: false, reused: true, path: attached.path, activeProject: attached.name, next: 'The requested project already exists and is active. Write and preview files in this folder; do not create another project.' } };
      }
      const data = await workspaceRequest<{ path: string; name: string }>('/api/workspace/project', signal, { method: 'POST', body: JSON.stringify({ name, base }) });
      useUiStore.getState().openFolder({ path: data.path, name: data.name });
      return { output: { created: true, path: data.path, activeProject: data.name, next: 'Write the requested files in this new folder using the shared Workspace tools. After the deliverable exists, open its preview with app_open_browser.' } };
    },
  };
  const exportDesignImages: AgentTool = {
    name: 'design_export_images', risk: 'write',
    description: 'Export embedded image assets from the currently open Design Studio document into the active attached Workspace project. Use after workspace_create_project when building a project from a Figma design. Defaults to the current design page and assets/; accepts a frameName to export only that frame. Saves original image bytes, not screenshots.',
    input: designExportImagesInput,
    preview: ({ frameName, folder }) => `Export Figma image assets${frameName ? ` from ${frameName}` : ''} to ${folder || 'assets'}/`,
    run: async (input, context) => exportActiveDesignImages(input, context),
  };
  const listFiles: AgentTool<{ depth?: number; root?: string }> = {
    name: 'workspace_list_files', risk: 'read',
    description: 'List files and folders in the currently open Workspace project. Paths stay inside that project; hidden environment files are not returned.',
    input: z.object({ depth: z.number().int().min(1).max(12).optional(), root: z.string().trim().max(4096).optional() }),
    run: async ({ depth, root: requestedRoot }, { signal }) => {
      const root = attachedRoot(requestedRoot);
      const files = await workspaceRequest<unknown>(`/api/workspace/tree?path=${encodeURIComponent(root)}&depth=${depth ?? 8}`, signal);
      const empty = Array.isArray(files) ? files.length === 0 : Boolean(files && typeof files === 'object' && 'children' in files && Array.isArray((files as { children?: unknown[] }).children) && (files as { children: unknown[] }).children.length === 0);
      return { output: { projectRoot: root, files, empty, ...(empty ? { next: 'This project folder is empty. Create the requested deliverable with workspace_write_file; do not repeat this listing.' } : {}) } };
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
      const beforeResponse = await fetch(`/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(filePath)}`, {
        signal, headers: { 'X-VibeForge-Client': 'workbench' },
      });
      let before: string | null = null;
      if (beforeResponse.ok) {
        const existing = await beforeResponse.json() as { content?: string };
        before = typeof existing.content === 'string' ? existing.content : '';
      } else if (beforeResponse.status !== 404) {
        const detail = await beforeResponse.json().catch(() => ({})) as { error?: string };
        throw new Error(detail.error ?? `Could not read the existing file (${beforeResponse.status}).`);
      }
      const path = `${root.replace(/[\\/]+$/, '')}${root.includes('\\') ? '\\' : '/'}${filePath.replace(/^[\\/]+/, '')}`;
      const current = useWorkspaceStore.getState().openFiles.find((file) => file.path.replaceAll('\\', '/').toLowerCase() === path.replaceAll('\\', '/').toLowerCase());
      if (current?.isDirty) throw new Error(`Save or close the unsaved editor changes in ${filePath} before the agent replaces it.`);
      const formattedExtensions = new Set(['.html', '.css', '.scss', '.js', '.jsx', '.ts', '.tsx', '.json', '.jsonc', '.md', '.mdx', '.yaml', '.yml', '.graphql']);
      const extension = filePath.match(/\.[^.\\/]+$/)?.[0]?.toLowerCase();
      let outputContent = content;
      if (extension && formattedExtensions.has(extension)) {
        const formatted = await fetch('/api/workspace/format', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath, content }),
          signal,
        });
        const result = await formatted.json().catch(() => ({})) as { content?: string; error?: string };
        if (!formatted.ok || typeof result.content !== 'string') throw new Error(result.error || `Prettier could not format ${filePath}.`);
        outputContent = result.content;
      }
      if (before === outputContent) {
        useWorkspaceStore.getState().openFile(path, filePath.split(/[\\/]/).pop() || 'file', outputContent);
        await queryClient.invalidateQueries({ queryKey: ['workspace-tree'] });
        router.push('/workspace');
        return { output: { changed: false, path, next: 'The file already matched the requested content; it was opened in Code Workspace.' } };
      }
      await workspaceRequest('/api/workspace/file', signal, { method: 'PUT', body: JSON.stringify({ root, path: filePath, content: outputContent }) });
      await queryClient.invalidateQueries({ queryKey: ['workspace-tree'] });
      const state = useUiStore.getState();
      const folder = state.workspaceFolders.find((item) => item.path === root) || (state.openedFolder?.path === root ? state.openedFolder : null);
      if (folder && state.openedFolder?.path !== root) state.openFolder(folder);
      useWorkspaceStore.getState().recordAgentToolChange({ id: crypto.randomUUID(), root, path, before, after: outputContent });
      router.push('/workspace');
      return { output: { changed: true, path, next: 'Opened the edited file in Code Workspace with a before/after diff for review.' } };
    },
  };
  const editFile: AgentTool<{ path: string; old_text: string; new_text: string; replace_all?: boolean; root?: string }> = {
    name: 'workspace_edit_file', risk: 'write',
    description: 'Edit part of an existing text file in the open Workspace project by replacing an exact snippet. The rest of the file is preserved. Use a unique snippet; set replace_all only when every match should change.',
    input: z.object({
      path: z.string().trim().min(1).max(4096),
      old_text: z.string().min(1).max(1_000_000),
      new_text: z.string().max(1_000_000),
      replace_all: z.boolean().optional(),
      root: z.string().trim().max(4096).optional(),
    }),
    preview: ({ path: filePath }) => `Edit part of ${filePath} in the open Workspace project`,
    run: async ({ path: filePath, old_text, new_text, replace_all = false, root: requestedRoot }, { signal }) => {
      const root = attachedRoot(requestedRoot);
      const response = await fetch(`/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(filePath)}`, {
        signal, headers: { 'X-VibeForge-Client': 'workbench' },
      });
      const existing = await response.json().catch(() => ({})) as { content?: string; isBinary?: boolean; error?: string };
      if (!response.ok) throw new Error(existing.error ?? `Could not read ${filePath} (${response.status}).`);
      if (existing.isBinary || typeof existing.content !== 'string') throw new Error(`${filePath} is not a text file and cannot be edited as source.`);

      const path = `${root.replace(/[\\/]+$/, '')}${root.includes('\\') ? '\\' : '/'}${filePath.replace(/^[\\/]+/, '')}`;
      const current = useWorkspaceStore.getState().openFiles.find((file) => file.path.replaceAll('\\', '/').toLowerCase() === path.replaceAll('\\', '/').toLowerCase());
      if (current?.isDirty) throw new Error(`Save or close the unsaved editor changes in ${filePath} before the agent edits it.`);

      const edit = replaceWorkspaceText(existing.content, old_text, new_text, replace_all);
      const formattedExtensions = new Set(['.html', '.css', '.scss', '.js', '.jsx', '.ts', '.tsx', '.json', '.jsonc', '.md', '.mdx', '.yaml', '.yml', '.graphql']);
      const extension = filePath.match(/\.[^.\\/]+$/)?.[0]?.toLowerCase();
      let outputContent = edit.content;
      if (extension && formattedExtensions.has(extension)) {
        const formatted = await fetch('/api/workspace/format', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath, content: edit.content }), signal,
        });
        const result = await formatted.json().catch(() => ({})) as { content?: string; error?: string };
        if (!formatted.ok || typeof result.content !== 'string') throw new Error(result.error || `Prettier could not format ${filePath}.`);
        outputContent = result.content;
      }

      await workspaceRequest('/api/workspace/file', signal, { method: 'PATCH', body: JSON.stringify({
        action: 'edit-content', root, path: filePath, expectedContent: existing.content, content: outputContent,
      }) });
      await queryClient.invalidateQueries({ queryKey: ['workspace-tree'] });
      const state = useUiStore.getState();
      const folder = state.workspaceFolders.find((item) => item.path === root) || (state.openedFolder?.path === root ? state.openedFolder : null);
      if (folder && state.openedFolder?.path !== root) state.openFolder(folder);
      useWorkspaceStore.getState().recordAgentToolChange({ id: crypto.randomUUID(), root, path, before: existing.content, after: outputContent });
      router.push('/workspace');
      return { output: { changed: true, path, matches: edit.matches, next: 'Edited only the requested snippet, preserved the surrounding file, formatted it, and opened the before/after diff in Code Workspace.' } };
    },
  };
  useAgentWorkbench('global', { label: 'VibeForge', context: () => {
    const state = useUiStore.getState();
    const activePath = state.openedFolder?.path || openedFolder || state.workspaceFolders[0]?.path || projectPath || null;
    const persistedProject = !state.openedFolder && !openedFolder && state.workspaceFolders.length === 0 && projectPath ? { name: projectName || projectPath.split(/[\\/]/).pop() || 'Project', path: projectPath } : null;
    const projects = workspaceProjectRoots(state.openedFolder, persistedProject, state.workspaceFolders);
    return { activeWorkbench: workbenchFor(window.location.pathname)?.id ?? null, openProject: activePath, workspaceProjects: projects, designImageExportAvailable: hasDesignImageExporter(), note: 'The Workspace browser accepts any file:/// URL or HTTP(S) web URL. For a local static HTML file, open its file:/// URL directly; do not start a server. For an attached project, app_open_browser path is also available. For framework projects, inspect package.json, start the server only when its documented dev script is needed, and open the resulting HTTP(S) URL. workspace_create_project is available from every workbench and creates/attaches the requested folder without asking the user to open it manually. When continuing a Figma-to-code request, use design_export_images after project creation to save real embedded assets into that project; it remains available after opening Workspace. Use app_open_workbench only when the requested next area is different from activeWorkbench; otherwise use the tools available here.' };
  }, tools: [open, openBrowser, createProject, exportDesignImages, listFiles, readFile, writeFile, editFile] });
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
