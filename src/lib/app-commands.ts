/**
 * App-wide commands: the desktop menu, keyboard shortcuts and the command palette all send the same commands.
 * A page that can carry one out registers a handler while it is open; otherwise the command's default runs
 * (see AppCommandRouter), so no menu item or shortcut silently does nothing on another page.
 */
export type AppCommand = { action?: string; path?: string; name?: string };
type Handler = (command: AppCommand) => void;

const handlers = new Map<string, Handler[]>();

/** Handle `action` while the caller is mounted. The most recent registration wins. */
export function onAppCommand(action: string, handler: Handler): () => void {
  const list = handlers.get(action) ?? [];
  list.push(handler);
  handlers.set(action, list);
  return () => {
    const current = handlers.get(action) ?? [];
    const index = current.lastIndexOf(handler);
    if (index >= 0) current.splice(index, 1);
  };
}

/** Run the open page's handler for the command. Returns false when no page handles it. */
export function runPageCommand(command: AppCommand): boolean {
  const list = command.action ? handlers.get(command.action) : undefined;
  const handler = list?.[list.length - 1];
  if (!handler) return false;
  handler(command);
  return true;
}

/** Commands the Workspace carries out: from another page they open the Workspace first. */
export const WORKSPACE_COMMANDS = new Set([
  'new-agent', 'open-folder', 'open-path', 'close-project', 'show-files', 'show-editor', 'show-browser', 'show-terminal', 'go-to-file',
]);

const PENDING = 'vibeforge.pending-command';

export function queueCommand(command: AppCommand, storage: Pick<Storage, 'setItem'> = sessionStorage) {
  storage.setItem(PENDING, JSON.stringify(command));
}

/** The command queued for the page that is opening, at most once. */
export function takeQueuedCommand(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): AppCommand | null {
  const raw = storage.getItem(PENDING);
  if (!raw) return null;
  storage.removeItem(PENDING);
  try {
    const command = JSON.parse(raw) as AppCommand;
    return typeof command?.action === 'string' ? command : null;
  } catch {
    return null;
  }
}
