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
