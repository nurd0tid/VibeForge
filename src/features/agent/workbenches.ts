/** Which agent session and tool set belongs to which route. Every route uses the same AgentDock surface and session store. */
export const workbenchRoutes = [
  { id: 'workspace', label: 'Code Workspace', route: '/workspace' },
  { id: 'design', label: 'Design Studio', route: '/design' },
  { id: 'flutter-builder', label: 'Flutter Builder', route: '/flutter-builder' },
  { id: 'api', label: 'API Workbench', route: '/api-workbench' },
  { id: 'docker', label: 'Docker', route: '/docker' },
  { id: 'database', label: 'Database', route: '/database' },
  { id: 'vps', label: 'VPS', route: '/vps' },
  { id: 'tasks', label: 'Tasks', route: '/tasks' },
  { id: 'projects', label: 'Projects', route: '/projects' },
  { id: 'planner', label: 'Planner', route: '/planner' },
  { id: 'schedule', label: 'Schedule', route: '/schedule' },
  { id: 'settings', label: 'Settings', route: '/settings' },
  { id: 'setup', label: 'Setup', route: '/setup' },
  { id: 'dashboard', label: 'Dashboard', route: '/dashboard' },
] as const;

export type WorkbenchRoute = { id: string; label: string; route: string };

export const workbenchOpenToolDescription = `Open a VibeForge workbench: ${workbenchRoutes.map((entry) => entry.id).join(', ')}. The full conversation remains saved and shared across areas. Use this only for the next concrete action that needs another area's controls. In instruction, carry the user's actual task plus a concise but complete working brief: verified design/project facts, exact section order and measurements needed next, and the real asset-to-file mapping. Do not paste raw full tool output; it remains available in the local chat and the destination can re-read exact details with its tools. After opening the destination, continue there and re-evaluate using its live context before requesting another move. If the requested area is already active, continue using its tools. For navigation only, omit instruction.`;

/** Models sometimes return a human label instead of the stable route id. */
export function normalizeWorkbenchId(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/[._\s]+/g, '-');
  const aliases: Record<string, string> = {
    'code-workspace': 'workspace', workspace: 'workspace', design: 'design', 'design-studio': 'design',
    flutter: 'flutter-builder', 'flutter-builder': 'flutter-builder', api: 'api', 'api-workbench': 'api',
    docker: 'docker', database: 'database', vps: 'vps',
  };
  return aliases[normalized] ?? normalized;
}

/** Resolve the active workbench. Code Workspace is a normal AgentDock host too. */
export function workbenchFor(pathname: string): WorkbenchRoute | null {
  const match = workbenchRoutes.find((entry) => pathname === entry.route || pathname.startsWith(`${entry.route}/`));
  if (match) return match;
  const segment = pathname.split('/').filter(Boolean)[0];
  if (!segment) return { id: 'dashboard', label: 'Dashboard', route: '/' };
  return { id: segment.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'general', label: segment.replace(/-/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase()), route: `/${segment}` };
}

/** A handoff to the already active workbench must continue in place, not reload and enqueue itself. */
export function isActiveWorkbench(pathname: string, requested: string): boolean {
  return workbenchFor(pathname)?.id === normalizeWorkbenchId(requested);
}

/** Resolve an attached project by its visible workspace name, ignoring Windows case. */
export function attachedProjectByName<T extends { name: string }>(projects: readonly T[], name: string): T | undefined {
  const normalized = name.trim().toLocaleLowerCase();
  return projects.find((project) => project.name.trim().toLocaleLowerCase() === normalized);
}

/**
 * Build the roots exposed to shared agent tools. The open Explorer folder is
 * authoritative; a persisted project record can lag behind it during folder
 * switches and must not become a competing default target.
 */
export function workspaceProjectRoots<T extends { name: string; path: string }>(
  opened: T | null | undefined,
  persistedProject: T | null | undefined,
  attached: readonly T[],
): T[] {
  // Persisted project metadata is only a bootstrap fallback. Once Explorer has
  // attached any folder, it must never introduce a competing stale root.
  const candidates = [opened, ...attached, ...(!opened && attached.length === 0 ? [persistedProject] : [])]
    .filter((project): project is T => Boolean(project?.path));
  return [...new Map(candidates.map((project) => [project.path.replace(/[\\/]+$/, '').toLocaleLowerCase(), project])).values()];
}

/** Resolve a requested root only to an attached folder; stale or invented roots fall back to the active attached folder. */
export function resolveAttachedProjectRoot(
  requested: string | undefined,
  active: string | undefined,
  projects: readonly { name: string; path: string }[],
): string | undefined {
  const value = requested?.trim();
  if (!value || value === '.' || value === './') {
    const activePath = active?.replace(/[\\/]+$/, '').toLocaleLowerCase();
    return projects.find((project) => project.path.replace(/[\\/]+$/, '').toLocaleLowerCase() === activePath)?.path
      ?? projects[0]?.path;
  }
  const normalized = value.replace(/[\\/]+$/, '').toLocaleLowerCase();
  const requestedProject = projects.find((project) => {
    const path = project.path.replace(/[\\/]+$/, '').toLocaleLowerCase();
    const name = project.name.trim().toLocaleLowerCase();
    const basename = path.split(/[\\/]/).at(-1);
    return path === normalized || name === normalized || basename === normalized;
  });
  if (requestedProject) return requestedProject.path;
  const activePath = active?.replace(/[\\/]+$/, '').toLocaleLowerCase();
  return projects.find((project) => project.path.replace(/[\\/]+$/, '').toLocaleLowerCase() === activePath)?.path
    ?? projects[0]?.path;
}

/** Allow returning to any workbench; only avoid reloading the currently active route. */
export function nextWorkbenchHandoff(pathname: string, requested: string):
  | { ok: true }
  | { ok: false; reason: string } {
  const target = normalizeWorkbenchId(requested);
  const active = workbenchFor(pathname)?.id;
  if (active === target) return { ok: false, reason: 'That workbench is already active. Continue with its available tools.' };
  return { ok: true };
}
