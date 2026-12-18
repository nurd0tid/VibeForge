import { workbenchRequest } from '@/features/remote/client';

// Shells of the Code Workspace belong to the user: opening another page or project in this window leaves them running,
// and coming back shows the same tabs with their output. Closing a tab, or the app, ends them. The server drops a
// session nobody reads after ten minutes (a closed window), so this window asks for the ones it still holds.
export type TerminalTabs<Tab> = { tabs: Tab[]; activeId: string; sequence: number; open: boolean };
const projects = new Map<string, TerminalTabs<unknown>>();
const sessions = new Map<string, { id: string; attached: boolean }>();
let timer: ReturnType<typeof setInterval> | undefined;

export const terminalTabs = <Tab>(project: string) => projects.get(project) as TerminalTabs<Tab> | undefined;
export function rememberTerminalTabs<Tab>(project: string, state: Partial<TerminalTabs<Tab>>) {
  projects.set(project, { tabs: [], activeId: '', sequence: 0, open: false, ...projects.get(project), ...state });
}

/** The running session of a tab, if it has one. */
export const keptSession = (tab: string) => sessions.get(tab)?.id;

export function attachSession(tab: string, id: string) {
  sessions.set(tab, { id, attached: true });
}

/** The tab is off the page. True: its shell goes on; false: the tab was closed, so the caller ends the session. */
export function detachSession(tab: string) {
  const session = sessions.get(tab);
  if (!session) return false;
  session.attached = false;
  timer ??= setInterval(() => {
    const waiting = [...sessions].filter(([, entry]) => !entry.attached);
    if (!waiting.length) { clearInterval(timer); timer = undefined; return; }
    // A write without data only renews the session's lease.
    for (const [key, entry] of waiting) {
      void workbenchRequest('/api/workspace/terminal/session', { action: 'write', id: entry.id }).catch(() => { if (sessions.get(key) === entry && !entry.attached) sessions.delete(key); });
    }
  }, 240_000);
  return true;
}

export function forgetSession(tab: string) { sessions.delete(tab); }
