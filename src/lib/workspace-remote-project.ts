// The remote project open in this window (Code Workspace remote development). Kept in sessionStorage so a reload
// returns to it; a new window starts at the project home. Only the profile ID, its name and the folder are stored.
export type RemoteProjectRef = { profileId: string; profileName: string; root: string };

const KEY = 'vibeforge.remote-project';
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: RemoteProjectRef | null } = { raw: null, value: null };

function storage(): Storage | undefined {
  try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage; } catch { return undefined; }
}

export function remoteProjectSnapshot(): RemoteProjectRef | null {
  const raw = storage()?.getItem(KEY) ?? null;
  if (raw === cached.raw) return cached.value;
  let value: RemoteProjectRef | null = null;
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.profileId === 'string' && typeof parsed.root === 'string' && parsed.root.startsWith('/')) {
      value = { profileId: parsed.profileId, profileName: String(parsed.profileName ?? 'Server'), root: parsed.root };
    }
  } catch {}
  cached = { raw, value };
  return value;
}

export function setRemoteProject(project: RemoteProjectRef | null) {
  const store = storage();
  if (project) store?.setItem(KEY, JSON.stringify(project));
  else store?.removeItem(KEY);
  for (const listener of listeners) listener();
}

export function subscribeRemoteProject(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
