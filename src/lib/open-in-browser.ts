// "Open in Workspace Browser": other workbenches (Docker, API, ...) hand a URL to the Code Workspace's built-in browser.
// The URL travels in sessionStorage (like `vibeforge.play-task`); the workspace opens a local address directly and asks
// before opening any other address unless the caller says the user already confirmed it. Safe for the browser bundle.

export const OPEN_BROWSER_KEY = 'vibeforge.open-browser';
export const OPEN_BROWSER_EVENT = 'vibeforge:open-browser';

export type BrowserHandOff = { url: string; confirmed?: boolean };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** A handed-off URL the workspace may open: http(s) only; `local` when it points at this machine. Null otherwise. */
export function workspaceBrowserTarget(value: unknown): { url: string; local: boolean; confirmed: boolean } | null {
  const handOff = (typeof value === 'string' ? safeParse(value) : value) as BrowserHandOff | null;
  if (!handOff || typeof handOff.url !== 'string' || handOff.url.length > 4096) return null;
  let parsed: URL;
  try { parsed = new URL(handOff.url); } catch { return null; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  const local = LOCAL_HOSTS.has(host) || host.endsWith('.localhost');
  return { url: parsed.href, local, confirmed: handOff.confirmed === true };
}

function safeParse(text: string) {
  try { return JSON.parse(text); } catch { return { url: text }; }
}

/**
 * Opens `url` in the Code Workspace browser: stores the hand-off and goes to /workspace (`navigate` is the caller's
 * router push; without one the page location changes). An open workspace also picks it up through an event.
 * Pass `confirmed: true` only when the user explicitly chose this non-local address.
 */
export function openInWorkspaceBrowser(url: string, { confirmed = false, navigate }: { confirmed?: boolean; navigate?: (path: string) => void } = {}) {
  if (!workspaceBrowserTarget({ url, confirmed })) throw new Error('Only http and https addresses open in the workspace browser.');
  sessionStorage.setItem(OPEN_BROWSER_KEY, JSON.stringify({ url, confirmed } satisfies BrowserHandOff));
  if (typeof window !== 'undefined' && window.location.pathname === '/workspace') {
    window.dispatchEvent(new Event(OPEN_BROWSER_EVENT));
    return;
  }
  if (navigate) navigate('/workspace'); else window.location.assign('/workspace');
}

/** Reads and clears the pending hand-off. */
export function takeBrowserHandOff(storage: Pick<Storage, 'getItem' | 'removeItem'>) {
  const raw = storage.getItem(OPEN_BROWSER_KEY);
  if (raw === null) return null;
  storage.removeItem(OPEN_BROWSER_KEY);
  return workspaceBrowserTarget(raw);
}
