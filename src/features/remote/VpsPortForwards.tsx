'use client';

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { workbenchRequest, type VpsConnection } from './client';

const control = 'h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm outline-none focus:border-amber-500/70';
const action = 'rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50';
type Forward = {
  id: string; vpsId: string; localPort: number; remoteHost: string; remotePort: number; started: number;
  stats: { connections: number; active: number; failures: number; lastError?: string };
};

/** Local port forwards (ssh -L): reach a service that listens only on the server, such as a database or admin UI. */
export function VpsPortForwards({ profile }: { profile: VpsConnection }) {
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState('');
  const [localPort, setLocalPort] = useState('');
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const { data, refetch } = useQuery({
    queryKey: ['vps-forwards', profile.id], refetchInterval: 4000,
    queryFn: ({ signal }) => workbenchRequest<{ forwards: Forward[] }>('/api/remote/tunnels', { action: 'list', id: profile.id }, signal),
  });

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy('start');
    setFailure('');
    try {
      await workbenchRequest('/api/remote/tunnels', {
        action: 'start', id: profile.id,
        forward: { remoteHost: remoteHost.trim(), remotePort: Number(remotePort), localPort: localPort ? Number(localPort) : 0 },
      });
      await refetch();
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The port forward could not start.');
    } finally { setBusy(''); }
  }

  async function stop(id: string) {
    setBusy(id);
    setFailure('');
    try {
      await workbenchRequest('/api/remote/tunnels', { action: 'stop', forwardId: id });
      await refetch();
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The port forward could not stop.');
    } finally { setBusy(''); }
  }

  return (
    <div className="space-y-3 text-sm">
      <form onSubmit={start} className="grid grid-cols-[1fr_7rem_7rem_auto] items-end gap-2">
        <label className="grid gap-1">Destination host (as seen from the server)<input className={control} required value={remoteHost} onChange={(event) => setRemoteHost(event.target.value)} /></label>
        <label className="grid gap-1">Port<input className={control} required type="number" min={1} max={65535} value={remotePort} onChange={(event) => setRemotePort(event.target.value)} /></label>
        <label className="grid gap-1">Local port<input className={control} type="number" min={1024} max={65535} placeholder="Any" value={localPort} onChange={(event) => setLocalPort(event.target.value)} /></label>
        <button type="submit" className={action} disabled={busy === 'start'}>{busy === 'start' ? 'Starting…' : 'Start forward'}</button>
      </form>
      <p className="text-xs text-muted-foreground">Listens on 127.0.0.1 of this computer only. A forward keeps running when you leave this screen, until you stop it or quit VibeForge.</p>
      {failure && <p role="alert" className="text-destructive">{failure}</p>}
      <ul aria-label="Active port forwards" className="space-y-2">
        {data?.forwards.map((forward) => (
          <li key={forward.id} data-forward-port={forward.localPort} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
            <div className="min-w-0">
              <p className="font-mono text-xs">127.0.0.1:<strong>{forward.localPort}</strong> → {forward.remoteHost}:{forward.remotePort} via {profile.host}</p>
              <p className="text-xs text-muted-foreground">{forward.stats.connections} connection{forward.stats.connections === 1 ? '' : 's'}, {forward.stats.active} open{forward.stats.failures ? `, ${forward.stats.failures} failed` : ''}</p>
              {forward.stats.lastError && <p className="text-xs text-destructive">{forward.stats.lastError}</p>}
            </div>
            <button type="button" className={action} disabled={busy === forward.id} onClick={() => void stop(forward.id)}>{busy === forward.id ? 'Stopping…' : 'Stop'}</button>
          </li>
        ))}
      </ul>
      {!data && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading port forwards…</p>}
      {data && !data.forwards.length && <p className="text-muted-foreground">No port forwards are running for this server.</p>}
    </div>
  );
}
