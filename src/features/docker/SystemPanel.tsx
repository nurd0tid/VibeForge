'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, Search, Trash2 } from 'lucide-react';
import { docker, useLineStream, usePageVisible } from './client';
import { buttonClass, inputClass, Notice, useConfirm } from './ui';

type Usage = { type: string; total: number; active: number; size: string; reclaimable: string };
type Candidate = { id: string; name: string; detail: string };
type Candidates = { containers: Candidate[]; images: Candidate[]; volumes: Candidate[]; networks: Candidate[] };
type Event = { Type?: string; Action?: string; Actor?: { ID?: string; Attributes?: { name?: string; image?: string } }; time?: number; timeNano?: number };
const kinds = [['containers', 'container', 'Stopped containers'], ['images', 'image', 'Dangling images'], ['volumes', 'volume', 'Unused volumes'], ['networks', 'network', 'Unused networks']] as const;

function Events({ context }: { context: string }) {
  const [running, setRunning] = useState(false);
  const visible = usePageVisible();
  const stream = useLineStream(running && visible ? { kind: 'events', context } : null, 500);
  const events = useMemo(() => stream.lines.flatMap((line) => {
    try { return [JSON.parse(line) as Event]; } catch { return []; }
  }).reverse(), [stream.lines]);
  return (
    <section aria-label="Engine events" className="space-y-2" data-docker-events>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Events</h3>
        <button type="button" className={buttonClass} aria-pressed={running} onClick={() => setRunning(!running)}><Activity className="size-3.5" />{running ? 'Stop events' : 'Watch events'}</button>
        <span className="text-xs text-muted-foreground">{running ? (visible ? 'Live from the last 10 minutes · newest 500 kept' : 'Paused while hidden') : 'Not subscribed'}</span>
      </div>
      {stream.error && <p role="alert" className="text-xs text-destructive">{stream.error}</p>}
      {running && (
        <ol className="max-h-72 space-y-0.5 overflow-y-auto rounded-md border border-border p-2 font-mono text-[11px]">
          {events.length === 0 && <li className="text-muted-foreground">No events yet.</li>}
          {events.map((event, index) => (
            <li key={`${event.timeNano}-${index}`} className="flex gap-2">
              <span className="text-muted-foreground">{event.time ? new Date(event.time * 1000).toLocaleTimeString() : ''}</span>
              <span className="w-20 shrink-0">{event.Type}</span>
              <span className="w-28 shrink-0 truncate" title={event.Action}>{event.Action?.split(':')[0]}</span>
              <span className="truncate">{event.Actor?.Attributes?.name ?? event.Actor?.ID?.slice(0, 12)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function SystemPanel({ context }: { context: string }) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const usage = useQuery({ queryKey: ['docker', 'disk-usage', context], queryFn: () => docker<Usage[]>({ action: 'disk-usage', context }), retry: false, refetchOnWindowFocus: false });
  const candidates = useQuery({
    queryKey: ['docker', 'cleanup', context, filter],
    queryFn: () => docker<Candidates>({ action: 'cleanup-candidates', context, label: filter || undefined }),
    retry: false, refetchOnWindowFocus: false,
  });
  const toggle = (key: string) => setChosen((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const removeSelected = async () => {
    const data = candidates.data;
    if (!data) return;
    const selected = kinds.flatMap(([group, kind]) => data[group].filter((item) => chosen.has(`${kind}:${item.id}`)).map((item) => ({ kind, item })));
    if (!selected.length) return;
    const answer = await confirm({
      title: `Remove ${selected.length} unused resource${selected.length === 1 ? '' : 's'}?`, context,
      resources: selected.map(({ kind, item }) => `${kind} ${item.name}`),
      description: 'Only the resources listed below are removed. Deleted volumes lose their data.', confirmLabel: 'Remove selected',
    });
    if (!answer.confirmed) return;
    setBusy(true);
    const failures: string[] = [];
    for (const kind of ['container', 'network', 'volume', 'image'] as const) {
      const ids = selected.filter((entry) => entry.kind === kind).map((entry) => entry.item.id);
      if (!ids.length) continue;
      const results = await docker<{ id: string; removed: boolean; error?: string }[]>({ action: 'remove', context, kind, ids }).catch((error: Error) => ids.map((id) => ({ id, removed: false, error: error.message })));
      failures.push(...results.filter((result) => !result.removed).map((result) => `${kind} ${result.id}: ${result.error}`));
    }
    setBusy(false);
    setChosen(new Set());
    setMessage(failures.length ? { tone: 'error', text: failures.join('\n') } : { tone: 'success', text: `Removed ${selected.length} resource${selected.length === 1 ? '' : 's'}.` });
    await Promise.all([candidates.refetch(), usage.refetch()]);
    await queryClient.invalidateQueries({ queryKey: ['docker'] });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="space-y-6 p-4">
        <section aria-label="Disk usage" className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">Disk usage</h3>
            <button type="button" className={buttonClass} disabled={usage.isFetching} onClick={() => void usage.refetch()}><RefreshCw className={`size-3.5 ${usage.isFetching ? 'animate-spin' : ''}`} />Refresh</button>
          </div>
          {usage.error && <p role="alert" className="text-xs text-destructive">{usage.error.message}</p>}
          {usage.isPending && <p role="status" className="text-xs text-muted-foreground">Measuring with docker system df…</p>}
          {usage.data && (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" data-docker-disk-usage>
              {usage.data.map((row) => (
                <div key={row.type} className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">{row.type}</p>
                  <p className="text-lg font-semibold">{row.size}</p>
                  <p className="text-xs text-muted-foreground">{row.total} total · {row.active} active · {row.reclaimable} reclaimable</p>
                </div>
              ))}
            </div>
          )}
        </section>
        <section aria-label="Selective cleanup" className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">Selective cleanup</h3>
            <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); setChosen(new Set()); setFilter(label.trim()); }}>
              <input aria-label="Label filter for cleanup" placeholder="Optional label filter, e.g. com.example=dev" className={`${inputClass} h-7 w-72 font-mono text-xs`} value={label} onChange={(event) => setLabel(event.target.value)} />
              <button type="submit" className={buttonClass}><Search className="size-3.5" />Find unused</button>
            </form>
            <button type="button" className={`${buttonClass} text-destructive`} disabled={busy || chosen.size === 0} title={chosen.size ? undefined : 'Select what to remove first'} onClick={() => void removeSelected()}><Trash2 className="size-3.5" />Remove selected ({chosen.size})</button>
          </div>
          <p className="text-xs text-muted-foreground">Nothing is pruned in bulk: tick the exact items to remove. {filter ? `Showing resources labelled ${filter}.` : 'Showing all unused resources.'}</p>
          {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`whitespace-pre-wrap text-xs ${message.tone === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{message.text}</p>}
          {candidates.error && <p role="alert" className="text-xs text-destructive">{candidates.error.message}</p>}
          {candidates.isFetching && <p role="status" className="text-xs text-muted-foreground">Finding unused resources…</p>}
          {candidates.data && (
            <div className="grid gap-3 lg:grid-cols-2" data-docker-cleanup>
              {kinds.map(([group, kind, title]) => (
                <fieldset key={group} className="rounded-md border border-border p-2">
                  <legend className="px-1 text-xs font-medium">{title} ({candidates.data[group].length})</legend>
                  {candidates.data[group].length === 0 ? <p className="text-xs text-muted-foreground">None</p> : (
                    <ul className="max-h-48 space-y-0.5 overflow-y-auto">
                      {candidates.data[group].map((item) => (
                        <li key={item.id}>
                          <label className="flex items-center gap-2 text-xs">
                            <input type="checkbox" checked={chosen.has(`${kind}:${item.id}`)} onChange={() => toggle(`${kind}:${item.id}`)} aria-label={`Select ${kind} ${item.name}`} />
                            <span className="truncate font-mono" title={item.name}>{item.name}</span>
                            <span className="truncate text-muted-foreground">{item.detail}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
              ))}
            </div>
          )}
        </section>
        <Events context={context} />
      </div>
      {!usage.data && !usage.isPending && !usage.error && <Notice>No data.</Notice>}
    </div>
  );
}
