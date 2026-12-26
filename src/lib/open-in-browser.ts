// "Open in Workspace Browser": other workbenches (Docker, API, ...) hand a URL to the Code Workspace's built-in browser.
// The URL travels in sessionStorage (like `vibeforge.play-task`); the workspace opens a local address directly and asks
// before opening any other address unless the caller says the user already confirmed it. Safe for the browser bundle.

export const OPEN_BROWSER_KEY = 'vibeforge.open-browser';
export const OPEN_BROWSER_EVENT = 'vibeforge:open-browser';

export type BrowserHandOff = { url: string; confirmed?: boolean };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** A handed-off URL the workspace may open: HTTP(S) or a local file explicitly selected inside a Workspace root. */
export function workspaceBrowserTarget(value: unknown, allowedRoots: string[] = []): { url: string; local: boolean; confirmed: boolean } | null {
  const handOff = (typeof value === 'string' ? safeParse(value) : value) as BrowserHandOff | null;
  if (!handOff || typeof handOff.url !== 'string' || handOff.url.length > 4096) return null;
  let parsed: URL;
  try { parsed = new URL(handOff.url); } catch { return null; }
  if (parsed.protocol === 'file:') {
    if (!parsed.pathname || parsed.username || parsed.password) return null;
    let localPath: string;
    try { localPath = decodeURIComponent(parsed.pathname); } catch { return null; }
    if (parsed.hostname) localPath = `//${parsed.hostname}${localPath}`;
    else if (/^\/[a-z]:\//i.test(localPath)) localPath = localPath.slice(1);
    const normalize = (path: string) => {
      const slashes = path.replaceAll('\\', '/');
      const prefix = slashes.startsWith('//') ? '//' : slashes.startsWith('/') ? '/' : '';
      const parts = slashes.slice(prefix.length).split('/');
      const clean: string[] = [];
      for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') clean.pop();
        else clean.push(part);
      }
      return `${prefix}${clean.join('/')}`.replace(/\/+$/, '').toLowerCase();
    };
    const candidate = normalize(localPath);
    if (!allowedRoots.some((root) => candidate.startsWith(`${normalize(root)}/`))) return null;
    return { url: parsed.href, local: true, confirmed: true };
  }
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
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error('The browser address is invalid.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') throw new Error('Only web addresses and local file previews open in the workspace browser.');
  if (parsed.username || parsed.password) throw new Error('Addresses with embedded credentials cannot be opened.');
  sessionStorage.setItem(OPEN_BROWSER_KEY, JSON.stringify({ url, confirmed } satisfies BrowserHandOff));
  if (typeof window !== 'undefined' && window.location.pathname === '/workspace') {
    window.dispatchEvent(new Event(OPEN_BROWSER_EVENT));
    return;
  }
  if (navigate) navigate('/workspace'); else window.location.assign('/workspace');
}

/** Reads and clears the pending hand-off. */
export function takeBrowserHandOff(storage: Pick<Storage, 'getItem' | 'removeItem'>, allowedRoots: string[] = []) {
  const raw = storage.getItem(OPEN_BROWSER_KEY);
  if (raw === null) return null;
  storage.removeItem(OPEN_BROWSER_KEY);
  return workspaceBrowserTarget(raw, allowedRoots);
}
