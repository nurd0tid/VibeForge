'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
import { confirmDelete } from '@/lib/confirm-delete';
import { processSignals, type ProcessSignal, type RemoteProcess } from '@/lib/remote/remote-parse';
import { workbenchRequest, type VpsConnection } from './client';

const action = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50';
const signalHelp: Record<ProcessSignal, string> = {
  TERM: 'asks the process to exit', INT: 'interrupts it like Ctrl+C', HUP: 'tells it the terminal hung up (many daemons reload)',
  KILL: 'stops it immediately without cleanup', STOP: 'pauses it', CONT: 'resumes a paused process', USR1: 'sends user signal 1', USR2: 'sends user signal 2',
};

/** Full remote process list with search, and a confirmed signal for the selected process. */
export function VpsProcesses({ profile }: { profile: VpsConnection }) {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<number>();
  const [signal, setSignal] = useState<ProcessSignal>('TERM');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [failure, setFailure] = useState('');
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['vps-processes', profile.id], retry: false, staleTime: 0,
    queryFn: ({ signal: abort }) => workbenchRequest<{ processes: RemoteProcess[]; truncated: boolean }>('/api/remote/vps', { action: 'processes', id: profile.id }, abort),
  });
  const rows = useMemo(() => {
    const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.processes ?? []).filter((row) => terms.every((term) => `${row.pid} ${row.user} ${row.command}`.toLowerCase().includes(term)));
  }, [data, filter]);
  const target = data?.processes.find((row) => row.pid === selected);

  async function send() {
    if (!target) return;
    const { isConfirmed } = await confirmDelete(
      `Send ${signal} to process ${target.pid}?`,
      `${signal} ${signalHelp[signal]}. Process ${target.pid} (${target.command.slice(0, 160)}) owned by ${target.user} on ${profile.username}@${profile.host}:${profile.port}.`,
      `Send ${signal}`,
    );
    if (!isConfirmed) return;
    setBusy(true);
    setFailure('');
    setStatus('');
    try {
      await workbenchRequest('/api/remote/vps', { action: 'signal', id: profile.id, pid: target.pid, signal });
      setStatus(`Sent ${signal} to process ${target.pid}.`);
      await refetch();
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The signal could not be sent.');
    } finally { setBusy(false); }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Filter processes" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter by PID, user or command"
          className="h-8 min-w-48 flex-1 rounded-md border border-border bg-background px-2.5 text-sm outline-none focus:border-amber-500/70" />
        <button type="button" className={action} onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}Refresh</button>
        <select aria-label="Signal" value={signal} onChange={(event) => setSignal(event.target.value as ProcessSignal)} className="h-8 rounded-md border border-border bg-background px-2 text-sm">
          {processSignals.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button type="button" className={action} disabled={!target || busy} title={target ? undefined : 'Select a process first'} onClick={() => void send()}>{busy ? 'Sending…' : 'Send signal'}</button>
      </div>
      <p className="text-xs text-muted-foreground">{target ? `Selected ${target.pid}: ${target.command}` : 'Select a process to send it a signal. The server decides what this login may signal.'}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {status && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{status}</p>}
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <table className="w-full text-left font-mono text-xs" aria-label="Remote processes">
          <thead className="sticky top-0 bg-muted text-muted-foreground"><tr><th className="px-2 py-1">PID</th><th className="px-2 py-1">User</th><th className="px-2 py-1">CPU %</th><th className="px-2 py-1">MEM %</th><th className="px-2 py-1">Time</th><th className="px-2 py-1">Command</th></tr></thead>
          <tbody>
            {rows.slice(0, 500).map((row) => (
              <tr key={row.pid} data-pid={row.pid} aria-selected={row.pid === selected} onClick={() => setSelected(row.pid)}
                className={`cursor-pointer border-t border-border/50 ${row.pid === selected ? 'bg-amber-400/15' : 'hover:bg-muted/60'}`}>
                <td className="px-2 py-1"><button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelected(row.pid)}>{row.pid}</button></td>
                <td className="px-2 py-1">{row.user}</td><td className="px-2 py-1">{row.cpu}</td><td className="px-2 py-1">{row.memory}</td>
                <td className="px-2 py-1">{row.elapsed}</td><td className="max-w-0 truncate px-2 py-1" title={row.command}>{row.command}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data && !error && <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Reading processes…</p>}
        {data && !rows.length && <p className="p-3 text-sm text-muted-foreground">No process matches the filter.</p>}
        {rows.length > 500 && <p className="p-2 text-xs text-muted-foreground">Showing 500 of {rows.length}. Narrow the filter to see the rest.</p>}
      </div>
    </div>
  );
}
