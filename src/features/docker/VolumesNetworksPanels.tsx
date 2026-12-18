'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { docker } from './client';
import { buttonClass, inputClass, Notice, useConfirm } from './ui';
import { VolumeTools } from './VolumeTools';

type Volume = { name: string; driver: string; scope: string; labels: Record<string, string> };
type VolumeDetails = { name: string; driver: string; scope: string; created: string; mountpoint: string; labels: Record<string, string>; options: Record<string, string>; containers: { id: string; name: string; state: string }[] };
type Network = { id: string; name: string; driver: string; scope: string; internal: boolean; labels: Record<string, string> };
type NetworkDetails = { id: string; name: string; driver: string; scope: string; internal: boolean; created: string; labels: Record<string, string>; subnets: { subnet: string | null; gateway: string | null }[]; containers: { id: string; name: string }[] };
type Message = { tone: 'error' | 'success'; text: string } | null;
const builtIn = new Set(['bridge', 'host', 'none']);

function Toolbar({ title, count, filter, setFilter, fetching, refresh, children }: { title: string; count?: number; filter: string; setFilter: (value: string) => void; fetching: boolean; refresh: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <h2 className="text-sm font-medium">{title} {count !== undefined && <span className="ml-1 text-muted-foreground">{count}</span>}</h2>
      <input aria-label={`Filter ${title.toLowerCase()}`} placeholder={`Filter ${title.toLowerCase()}`} className={`${inputClass} h-7 max-w-56 text-xs`} value={filter} onChange={(event) => setFilter(event.target.value)} />
      <span className="flex-1" />
      {children}
      <button type="button" className={buttonClass} disabled={fetching} onClick={refresh}><RefreshCw className={`size-3.5 ${fetching ? 'animate-spin' : ''}`} />Refresh</button>
    </div>
  );
}

function Labels({ labels }: { labels: Record<string, string> }) {
  const entries = Object.entries(labels ?? {});
  if (!entries.length) return <span className="text-muted-foreground">None</span>;
  return <ul className="space-y-0.5">{entries.map(([key, value]) => <li key={key} className="break-all font-mono text-[11px]">{key}={value}</li>)}</ul>;
}

function DetailsAside({ title, onClose, children, label }: { title: string; onClose: () => void; children: ReactNode; label: string }) {
  return (
    <aside aria-label={label} className="min-h-0 space-y-3 overflow-y-auto border-t border-border p-4 text-sm xl:w-96 xl:shrink-0 xl:border-l xl:border-t-0">
      <header className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-all font-medium">{title}</h2>
        <button type="button" aria-label={`Close ${label.toLowerCase()}`} className="rounded p-1 hover:bg-muted" onClick={onClose}><X className="size-4" /></button>
      </header>
      {children}
    </aside>
  );
}

function VolumeInspector({ context, name, onClose }: { context: string; name: string; onClose: () => void }) {
  const { data, error, isPending } = useQuery({ queryKey: ['docker', 'volume', context, name], queryFn: () => docker<VolumeDetails>({ action: 'volume-inspect', context, name }), retry: false, refetchOnWindowFocus: false });
  return (
    <DetailsAside title={name} onClose={onClose} label="Volume inspector">
      {isPending && <p role="status" className="text-xs text-muted-foreground">Reading volume…</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error.message}</p>}
      {data && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs [&_dd]:min-w-0 [&_dd]:break-all [&_dt]:text-muted-foreground" data-docker-volume-details>
          <dt>Driver</dt><dd>{data.driver}</dd>
          <dt>Scope</dt><dd>{data.scope}</dd>
          <dt>Created</dt><dd>{data.created ? new Date(data.created).toLocaleString() : '—'}</dd>
          <dt>Mountpoint</dt><dd className="font-mono">{data.mountpoint}</dd>
          <dt>Labels</dt><dd><Labels labels={data.labels} /></dd>
          <dt>Used by</dt><dd>{data.containers.length ? data.containers.map((entry) => `${entry.name} (${entry.state})`).join(', ') : 'No containers'}</dd>
        </dl>
      )}
      <VolumeTools context={context} name={name} />
    </DetailsAside>
  );
}

export function VolumesPanel({ context }: { context: string }) {
  const confirm = useConfirm();
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const query = useQuery({ queryKey: ['docker', 'volumes', context], queryFn: () => docker<Volume[]>({ action: 'volumes', context }), retry: false, refetchOnWindowFocus: false });
  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => (query.data ?? []).filter((row) => !needle || row.name.toLowerCase().includes(needle)), [query.data, needle]);
  const create = async () => {
    try {
      await docker({ action: 'volume-create', context, name: name.trim() });
      setMessage({ tone: 'success', text: `Created volume ${name.trim()}.` });
      setName('');
      await query.refetch();
    } catch (error) { setMessage({ tone: 'error', text: (error as Error).message }); }
  };
  const remove = async (volume: Volume) => {
    const answer = await confirm({ title: 'Delete volume?', context, resources: [volume.name], description: 'All data stored in this volume is permanently deleted. Docker refuses while a container uses it.', confirmLabel: 'Delete volume' });
    if (!answer.confirmed) return;
    const [result] = await docker<{ removed: boolean; error?: string }[]>({ action: 'remove', context, kind: 'volume', ids: [volume.name] }).catch((error: Error) => [{ removed: false, error: error.message }]);
    setMessage(result.removed ? { tone: 'success', text: `Deleted volume ${volume.name}.` } : { tone: 'error', text: `${volume.name}: ${result.error}` });
    if (result.removed && selected === volume.name) setSelected(null);
    await query.refetch();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar title="Volumes" count={query.data?.length} filter={filter} setFilter={setFilter} fetching={query.isFetching} refresh={() => void query.refetch()}>
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <input aria-label="New volume name" placeholder="new-volume-name" className={`${inputClass} h-7 w-48 font-mono text-xs`} value={name} onChange={(event) => setName(event.target.value)} />
          <button type="submit" className={buttonClass} disabled={!name.trim()} title={name.trim() ? undefined : 'Enter a volume name first'}><Plus className="size-3.5" />Create volume</button>
        </form>
      </Toolbar>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {query.error && <Notice tone="error">{query.error.message}</Notice>}
      {query.isPending && <Notice>Reading volumes…</Notice>}
      {query.isSuccess && rows.length === 0 && <Notice>{query.data.length ? 'No volumes match the filter.' : 'This engine has no volumes.'}</Notice>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        {rows.length > 0 && (
          <div className="min-w-0 flex-1 overflow-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="sticky top-0 bg-muted/80 text-xs text-muted-foreground backdrop-blur"><tr>{['Name', 'Driver', 'Compose project', 'Actions'].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.name} className={`border-b border-border/60 ${selected === row.name ? 'bg-primary/5' : ''}`} data-docker-volume={row.name}>
                    <td className="max-w-80 truncate px-3 py-1.5 font-mono text-xs"><button type="button" className="hover:underline" title={row.name} aria-pressed={selected === row.name} onClick={() => setSelected(row.name)}>{row.name}</button></td>
                    <td className="px-3 py-1.5 text-xs">{row.driver}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{row.labels['com.docker.compose.project'] ?? '—'}</td>
                    <td className="px-3 py-1"><button type="button" className="rounded p-1 text-destructive hover:bg-muted" aria-label={`Delete volume ${row.name}`} onClick={() => void remove(row)}><Trash2 className="size-3.5" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {selected && <VolumeInspector key={selected} context={context} name={selected} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

function NetworkInspector({ context, name, onClose, onChanged }: { context: string; name: string; onClose: () => void; onChanged: (message: Message) => void }) {
  const confirm = useConfirm();
  const [container, setContainer] = useState('');
  const query = useQuery({ queryKey: ['docker', 'network', context, name], queryFn: () => docker<NetworkDetails>({ action: 'network-inspect', context, name }), retry: false, refetchOnWindowFocus: false });
  const containers = useQuery({ queryKey: ['docker', 'containers', context], queryFn: async () => {
    const request = (window as Window & { vibeforgeDesktop?: { dockerInventory?: (query: Record<string, unknown>) => Promise<{ data: unknown } | { error: string }> } }).vibeforgeDesktop?.dockerInventory;
    const result = await request?.({ action: 'containers', context });
    if (!result || 'error' in result) throw new Error(result?.error ?? 'Docker is unavailable.');
    return result.data as { id: string; name: string }[];
  }, retry: false, refetchOnWindowFocus: false });
  const membership = async (op: 'connect' | 'disconnect', target: string) => {
    if (op === 'disconnect') {
      const answer = await confirm({ title: 'Disconnect container?', context, resources: [`${target} from ${name}`], description: 'The container loses its address on this network.', confirmLabel: 'Disconnect' });
      if (!answer.confirmed) return;
    }
    try {
      await docker({ action: 'network-membership', context, op, network: name, container: target });
      onChanged({ tone: 'success', text: `${op === 'connect' ? 'Connected' : 'Disconnected'} ${target} ${op === 'connect' ? 'to' : 'from'} ${name}.` });
      setContainer('');
      await query.refetch();
    } catch (error) { onChanged({ tone: 'error', text: (error as Error).message }); }
  };
  const data = query.data;
  const attached = new Set(data?.containers.map((entry) => entry.name));
  return (
    <DetailsAside title={name} onClose={onClose} label="Network inspector">
      {query.isPending && <p role="status" className="text-xs text-muted-foreground">Reading network…</p>}
      {query.error && <p role="alert" className="text-xs text-destructive">{query.error.message}</p>}
      {data && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs [&_dd]:min-w-0 [&_dd]:break-all [&_dt]:text-muted-foreground" data-docker-network-details>
            <dt>Driver</dt><dd>{data.driver}{data.internal ? ' · internal' : ''}</dd>
            <dt>Scope</dt><dd>{data.scope}</dd>
            <dt>Subnets</dt><dd>{data.subnets.length ? data.subnets.map((entry) => `${entry.subnet ?? '?'}${entry.gateway ? ` via ${entry.gateway}` : ''}`).join(', ') : '—'}</dd>
            <dt>Labels</dt><dd><Labels labels={data.labels} /></dd>
          </dl>
          <section aria-label="Attached containers" className="space-y-1.5">
            <h3 className="text-xs font-medium">Attached containers</h3>
            {data.containers.length === 0 && <p className="text-xs text-muted-foreground">None</p>}
            <ul className="space-y-1">
              {data.containers.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-2 text-xs" data-docker-network-member={entry.name}>
                  <span className="truncate font-mono">{entry.name}</span>
                  {!builtIn.has(name) && <button type="button" className={buttonClass} onClick={() => void membership('disconnect', entry.name)}>Disconnect</button>}
                </li>
              ))}
            </ul>
            {!builtIn.has(name) && (
              <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (container) void membership('connect', container); }}>
                <select aria-label="Container to connect" className={`${inputClass} h-7 text-xs`} value={container} onChange={(event) => setContainer(event.target.value)}>
                  <option value="">Choose a container…</option>
                  {containers.data?.filter((entry) => !attached.has(entry.name)).map((entry) => <option key={entry.id} value={entry.name}>{entry.name}</option>)}
                </select>
                <button type="submit" className={buttonClass} disabled={!container} title={container ? undefined : 'Choose a container first'}>Connect</button>
              </form>
            )}
          </section>
        </>
      )}
    </DetailsAside>
  );
}

export function NetworksPanel({ context }: { context: string }) {
  const confirm = useConfirm();
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [internal, setInternal] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const query = useQuery({ queryKey: ['docker', 'networks', context], queryFn: () => docker<Network[]>({ action: 'networks', context }), retry: false, refetchOnWindowFocus: false });
  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => (query.data ?? []).filter((row) => !needle || row.name.toLowerCase().includes(needle)), [query.data, needle]);
  const create = async () => {
    try {
      await docker({ action: 'network-create', context, name: name.trim(), options: { driver: 'bridge', internal } });
      setMessage({ tone: 'success', text: `Created network ${name.trim()}.` });
      setName('');
      await query.refetch();
    } catch (error) { setMessage({ tone: 'error', text: (error as Error).message }); }
  };
  const remove = async (network: Network) => {
    const answer = await confirm({ title: 'Remove network?', context, resources: [network.name], description: 'Docker refuses while containers are attached.', confirmLabel: 'Remove network' });
    if (!answer.confirmed) return;
    const [result] = await docker<{ removed: boolean; error?: string }[]>({ action: 'remove', context, kind: 'network', ids: [network.name] }).catch((error: Error) => [{ removed: false, error: error.message }]);
    setMessage(result.removed ? { tone: 'success', text: `Removed network ${network.name}.` } : { tone: 'error', text: `${network.name}: ${result.error}` });
    if (result.removed && selected === network.name) setSelected(null);
    await query.refetch();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar title="Networks" count={query.data?.length} filter={filter} setFilter={setFilter} fetching={query.isFetching} refresh={() => void query.refetch()}>
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <input aria-label="New network name" placeholder="new-network-name" className={`${inputClass} h-7 w-48 font-mono text-xs`} value={name} onChange={(event) => setName(event.target.value)} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={internal} onChange={(event) => setInternal(event.target.checked)} />Internal</label>
          <button type="submit" className={buttonClass} disabled={!name.trim()} title={name.trim() ? undefined : 'Enter a network name first'}><Plus className="size-3.5" />Create network</button>
        </form>
      </Toolbar>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {query.error && <Notice tone="error">{query.error.message}</Notice>}
      {query.isPending && <Notice>Reading networks…</Notice>}
      {query.isSuccess && rows.length === 0 && <Notice>No networks match the filter.</Notice>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        {rows.length > 0 && (
          <div className="min-w-0 flex-1 overflow-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="sticky top-0 bg-muted/80 text-xs text-muted-foreground backdrop-blur"><tr>{['Name', 'Driver', 'ID', 'Actions'].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={`border-b border-border/60 ${selected === row.name ? 'bg-primary/5' : ''}`} data-docker-network={row.name}>
                    <td className="px-3 py-1.5 font-mono text-xs"><button type="button" className="hover:underline" aria-pressed={selected === row.name} onClick={() => setSelected(row.name)}>{row.name}</button>{row.internal && <span className="ml-1 text-muted-foreground">internal</span>}</td>
                    <td className="px-3 py-1.5 text-xs">{row.driver}</td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">{row.id}</td>
                    <td className="px-3 py-1">{!builtIn.has(row.name) && <button type="button" className="rounded p-1 text-destructive hover:bg-muted" aria-label={`Remove network ${row.name}`} onClick={() => void remove(row)}><Trash2 className="size-3.5" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {selected && <NetworkInspector key={selected} context={context} name={selected} onClose={() => setSelected(null)} onChanged={setMessage} />}
      </div>
    </div>
  );
}
