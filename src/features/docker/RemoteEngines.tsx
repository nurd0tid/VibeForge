'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Server } from 'lucide-react';
import { useConnectionProfiles, workbenchRequest } from '@/features/remote/client';
import { buttonClass, inputClass } from './ui';

type Tunnel = { vpsId: string; remoteSocket: string; socket: string; started: number; connections: number; lastError?: string };
const endpoint = '/api/remote/docker';

/**
 * DK-CTX-0005: connect the Docker Workbench to a saved VPS's engine through VibeForge's own SSH connection (pinned host
 * key, the profile's key or password). The system ssh client, ~/.ssh config and the global Docker context are not used.
 */
export function RemoteEngines({ onConnected, current }: { onConnected: (context: string | null) => void; current: string | null }) {
  const profiles = useConnectionProfiles();
  const servers = (profiles.data ?? []).filter((profile) => profile.kind === 'vps');
  const tunnels = useQuery({ queryKey: ['docker', 'vps-tunnels'], queryFn: async () => (await workbenchRequest<{ tunnels: Tunnel[] }>(endpoint, { action: 'list' })).tunnels, refetchOnWindowFocus: false });
  const [vpsId, setVpsId] = useState('');
  const [remoteSocket, setRemoteSocket] = useState('/var/run/docker.sock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosen = vpsId || servers[0]?.id || '';
  const open = tunnels.data?.find((tunnel) => tunnel.vpsId === chosen);

  async function connect() {
    setBusy(true); setError('');
    try {
      await workbenchRequest(endpoint, { action: 'open', id: chosen, remoteSocket });
      await tunnels.refetch();
      onConnected(`vps:${chosen}`);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError('');
    try {
      await workbenchRequest(endpoint, { action: 'close', id: chosen });
      await tunnels.refetch();
      onConnected(current === `vps:${chosen}` ? null : current);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }

  return (
    <details className="border-b border-border px-4 py-2 text-xs" data-docker-remote>
      <summary className="cursor-pointer text-muted-foreground"><Server className="mr-1 inline size-3.5" />Docker on a VPS over SSH{tunnels.data?.length ? ` · ${tunnels.data.length} connected` : ''}</summary>
      {servers.length === 0 ? <p className="mt-2 text-muted-foreground">Add a VPS under VPS / SSH first; VibeForge uses its verified host key and login.</p> : (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void (open ? disconnect() : connect()); }}>
          <label>Server<select aria-label="VPS for Docker" className={`${inputClass} block h-7 text-xs`} value={chosen} onChange={(event) => setVpsId(event.target.value)}>
            {servers.map((server) => <option key={server.id} value={server.id}>{server.name} ({server.username}@{server.host})</option>)}
          </select></label>
          <label>Engine socket on the server<input aria-label="Remote Docker socket" className={`${inputClass} block h-7 w-64 font-mono text-xs`} value={open?.remoteSocket ?? remoteSocket} disabled={Boolean(open)} onChange={(event) => setRemoteSocket(event.target.value)} /></label>
          <button type="submit" className={buttonClass} disabled={busy || !chosen} title={chosen ? undefined : 'Choose a server first'}>{busy ? 'Working…' : open ? 'Disconnect' : 'Connect'}</button>
          {open && <span data-docker-remote-state="connected" className="text-muted-foreground">Connected · context vps:{chosen.slice(0, 8)}… · {open.connections} engine requests</span>}
        </form>
      )}
      {error && <p role="alert" className="mt-1 text-destructive">{error}</p>}
    </details>
  );
}
