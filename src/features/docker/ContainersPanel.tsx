'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ExternalLink, Pause, Play, Plus, RefreshCw, RotateCw, Square, Trash2, X } from 'lucide-react';
import { docker, useLineStream, usePageVisible } from './client';
import { buttonClass, inputClass, LogView, Notice, useConfirm } from './ui';
import { CreateContainerDialog } from './CreateContainerDialog';
import { FilesTab, ShellTab } from './ContainerFiles';
import { looksLikeDatabase, OpenInDatabase } from './OpenInDatabase';
import { LogShare } from './LogShare';
import { useRouter } from 'next/navigation';
import { openInWorkspaceBrowser } from '@/lib/open-in-browser';

type ComposeIdentity = { project: string; service: string | null };
type PortBinding = { address: string; port: number | null };
export type ContainerRow = { id: string; name: string; image: string; state: string; status: string; ports: string; compose: ComposeIdentity | null };
type ContainerDetails = {
  id: string; name: string; image: string; state: string; health?: string; created?: string; started?: string; restarts?: number;
  compose: ComposeIdentity | null;
  ports: { containerPort: number; protocol: string; hosts: PortBinding[]; configuredHosts: PortBinding[] }[];
  usesHostNetwork: boolean; networks: string[];
  mounts: { type: string; destination: string; writable: boolean }[];
};
type Environment = { env: { key: string; value: string; masked: boolean }[]; command: string; restartPolicy: string };
type Stats = { CPUPerc: string; MemUsage: string; MemPerc: string; NetIO: string; BlockIO: string; PIDs: string };
type DesktopWindow = Window & { vibeforgeDesktop?: { dockerInventory?: (query: Record<string, unknown>) => Promise<{ data: unknown } | { error: string }> } };

const pageSize = 100;
const maxSavedGroups = 128;

async function inventory<T>(query: Record<string, unknown>) {
  const request = (window as DesktopWindow).vibeforgeDesktop?.dockerInventory;
  if (!request) throw new Error('Open VibeForge Desktop to inspect a Docker engine.');
  const result = await request(query);
  if ('error' in result) throw new Error(result.error);
  return result.data as T;
}

function collapsedKey(context: string) {
  return `vibeforge-docker-collapsed:${context}`;
}

function loadCollapsedGroups(context: string) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(collapsedKey(context)) ?? '[]');
    if (Array.isArray(saved)) return new Set<string>(saved.slice(0, maxSavedGroups).filter((group) => typeof group === 'string' && group.length <= 255));
  } catch {
    // The inventory remains usable when storage is disabled.
  }
  return new Set<string>();
}

export function groupContainers(rows: ContainerRow[]) {
  const groups = new Map<string | null, ContainerRow[]>();
  for (const row of rows) {
    const project = row.compose?.project ?? null;
    const group = groups.get(project);
    if (group) group.push(row); else groups.set(project, [row]);
  }
  return [...groups].sort(([left], [right]) => left === null ? 1 : right === null ? -1 : left.localeCompare(right));
}

function publishedAddress({ address, port }: PortBinding) {
  const host = address.includes(':') ? `[${address}]` : address;
  if (host && port !== null) return `${host}:${port}`;
  return `${host || 'Default interface'} · ${port ?? 'Automatic port'}`;
}

/** A browser URL for a published TCP port bound on a loopback or wildcard address. */
function browserUrl({ address, port }: PortBinding) {
  if (port === null) return null;
  if (['0.0.0.0', '::', '', '127.0.0.1', '::1'].includes(address)) return `http://localhost:${port}`;
  return null;
}

function stateDot(state: string) {
  if (state === 'running') return 'bg-emerald-400';
  if (state === 'paused') return 'bg-amber-400';
  if (state === 'restarting') return 'bg-sky-400';
  return 'bg-muted-foreground';
}

const pastTense = { start: 'Started', stop: 'Stopped', restart: 'Restarted', pause: 'Paused', unpause: 'Resumed', remove: 'Removed' } as const;

function useContainerActions(context: string, refresh: () => Promise<unknown>) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const run = async (row: ContainerRow, op: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove') => {
    let force = false;
    if (op === 'stop' || op === 'remove' || op === 'restart') {
      const verb = op === 'remove' ? 'Remove' : op === 'stop' ? 'Stop' : 'Restart';
      const answer = await confirm({
        title: `${verb} container?`, context, resources: [`${row.name} (${row.id.slice(0, 12)})`],
        description: op === 'remove' ? 'The container and its writable layer are deleted. Named volumes are kept.'
          : op === 'stop' ? 'Processes in the container receive SIGTERM and stop.' : 'The container stops and starts again.',
        confirmLabel: verb, destructive: op !== 'restart',
        option: op === 'remove' && row.state === 'running' ? 'Force-remove the running container' : undefined,
      });
      if (!answer.confirmed) return;
      force = answer.option;
      if (op === 'remove' && row.state === 'running' && !force) {
        setMessage({ tone: 'error', text: `Stop ${row.name} first, or choose force-remove.` });
        return;
      }
    }
    setBusy(`${row.id}:${op}`);
    setMessage(null);
    try {
      await docker({ action: 'container', context, id: row.id, op, force });
      setMessage({ tone: 'success', text: `${pastTense[op]} ${row.name}.` });
      await refresh();
    } catch (error) {
      setMessage({ tone: 'error', text: `${row.name}: ${(error as Error).message}` });
    } finally {
      setBusy(null);
    }
  };
  return { run, busy, message };
}

function RowActions({ row, busy, run }: { row: ContainerRow; busy: string | null; run: (row: ContainerRow, op: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove') => void }) {
  const disabled = busy?.startsWith(row.id) ?? false;
  const icon = 'rounded p-1 hover:bg-muted disabled:opacity-40';
  const running = row.state === 'running';
  const paused = row.state === 'paused';
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label={`Actions for ${row.name}`}>
      {!running && !paused && <button type="button" className={icon} disabled={disabled} aria-label={`Start ${row.name}`} title="Start" onClick={() => run(row, 'start')}><Play className="size-3.5" /></button>}
      {running && <button type="button" className={icon} disabled={disabled} aria-label={`Stop ${row.name}`} title="Stop" onClick={() => run(row, 'stop')}><Square className="size-3.5" /></button>}
      {running && <button type="button" className={icon} disabled={disabled} aria-label={`Pause ${row.name}`} title="Pause" onClick={() => run(row, 'pause')}><Pause className="size-3.5" /></button>}
      {paused && <button type="button" className={icon} disabled={disabled} aria-label={`Resume ${row.name}`} title="Resume" onClick={() => run(row, 'unpause')}><Play className="size-3.5" /></button>}
      {(running || paused) && <button type="button" className={icon} disabled={disabled} aria-label={`Restart ${row.name}`} title="Restart" onClick={() => run(row, 'restart')}><RotateCw className="size-3.5" /></button>}
      <button type="button" className={`${icon} text-destructive`} disabled={disabled} aria-label={`Remove ${row.name}`} title="Remove" onClick={() => run(row, 'remove')}><Trash2 className="size-3.5" /></button>
    </div>
  );
}

function Overview({ context, row }: { context: string; row: ContainerRow }) {
  const router = useRouter();
  const { data, isPending, error } = useQuery({
    queryKey: ['docker', 'inspect', context, row.id, row.state],
    queryFn: () => inventory<ContainerDetails>({ action: 'inspect', context, id: row.id }),
    retry: false, refetchOnWindowFocus: false,
  });
  if (isPending) return <p role="status" className="text-sm text-muted-foreground">Reading container…</p>;
  if (error) return <p role="alert" className="text-sm text-destructive">{error.message}</p>;
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
        <dt>Image</dt><dd>{data.image}</dd>
        {data.compose && <><dt>Compose project</dt><dd>{data.compose.project}</dd></>}
        {data.compose?.service && <><dt>Service</dt><dd>{data.compose.service}</dd></>}
        <dt>State</dt><dd>{data.state}</dd>
        <dt>Health</dt><dd>{data.health || 'No health check'}</dd>
        <dt>Restarts</dt><dd>{data.restarts ?? 'Unavailable'}</dd>
        <dt>Created</dt><dd>{data.created ? new Date(data.created).toLocaleString() : 'Unavailable'}</dd>
        <dt>Networks</dt><dd>{data.networks.join(', ') || 'None'}</dd>
      </dl>
      {looksLikeDatabase(data.image, data.ports.map((port) => port.containerPort)) && <OpenInDatabase context={context} containerId={row.id} />}
      <section aria-label="Ports">
        <h3 className="mb-2 font-medium">Ports</h3>
        {data.ports.length === 0 ? <p className="text-muted-foreground">No exposed ports.</p> : (
          <dl className="space-y-2">
            {data.ports.map(({ containerPort, protocol, hosts, configuredHosts }) => (
              <div key={`${containerPort}/${protocol}`} className="rounded-md border border-border px-2 py-1.5">
                <dt className="font-mono text-xs">{containerPort}/{protocol}</dt>
                <dd className="mt-1 break-words text-xs text-muted-foreground">
                  {hosts.length ? hosts.map(publishedAddress).join(', ')
                    : data.usesHostNetwork ? 'Host network'
                      : configuredHosts.length ? `Configured · ${configuredHosts.map(publishedAddress).join(', ')}` : 'Internal only'}
                </dd>
                {protocol === 'tcp' && [...new Set(hosts.map(browserUrl).filter(Boolean) as string[])].map((url) => (
                  <dd key={url}>
                    {/* XWB-0003: opens in the Code Workspace browser. The address comes from the engine, not from the
                        user, so a non-local one is confirmed by the workspace before it loads. */}
                    <button type="button" data-docker-open-port={url} className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      onClick={() => openInWorkspaceBrowser(url, { navigate: router.push })}>
                      <ExternalLink className="size-3" />Open {url} in the workspace browser
                    </button>
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        )}
      </section>
      <section aria-label="Mounts">
        <h3 className="mb-2 font-medium">Mount destinations</h3>
        {data.mounts.length === 0 ? <p className="text-muted-foreground">None</p> : (
          <ul className="space-y-1">
            {data.mounts.map((mount) => (
              <li key={mount.destination} className="break-all">
                <code className="text-xs">{mount.destination}</code>
                <span className="ml-2 text-xs text-muted-foreground">{mount.type} · {mount.writable ? 'read/write' : 'read-only'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function EnvironmentTab({ context, row }: { context: string; row: ContainerRow }) {
  const { data, isPending, error } = useQuery({
    queryKey: ['docker', 'environment', context, row.id],
    queryFn: () => docker<Environment>({ action: 'environment', context, id: row.id }),
    retry: false, refetchOnWindowFocus: false,
  });
  if (isPending) return <p role="status" className="text-sm text-muted-foreground">Reading environment…</p>;
  if (error) return <p role="alert" className="text-sm text-destructive">{error.message}</p>;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">Values whose names look secret (password, token, key…) and passwords inside URLs are masked. VibeForge never reads them into this view.</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs [&_dd]:break-all [&_dd]:font-mono [&_dt]:font-mono [&_dt]:text-muted-foreground" aria-label="Environment variables" data-docker-env>
        {data.env.map((entry) => (
          <div key={entry.key} className="contents">
            <dt>{entry.key}</dt>
            <dd>{entry.value || <span className="text-muted-foreground">(empty)</span>}{entry.masked && <span className="ml-1 rounded bg-muted px-1 font-sans text-[10px] text-muted-foreground">masked</span>}</dd>
          </div>
        ))}
      </dl>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs [&_dt]:text-muted-foreground">
        <dt>Command</dt><dd className="break-all font-mono">{data.command || '—'}</dd>
        <dt>Restart policy</dt><dd>{data.restartPolicy}</dd>
      </dl>
    </div>
  );
}

function LogsTab({ context, row }: { context: string; row: ContainerRow }) {
  const [tail, setTail] = useState(500);
  const stream = useLineStream({ kind: 'logs', context, id: row.id, tail, follow: true });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Initial lines
        <select className="rounded border border-border bg-background px-1 py-0.5 text-xs text-foreground" value={tail} onChange={(event) => setTail(Number(event.target.value))}>
          {[100, 500, 2000, 5000].map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <LogView label={`${row.name} logs`} {...stream} emptyText="The container has not written any log output." />
      <LogShare context={context} containerId={row.id} name={row.name} />
    </div>
  );
}

function StatsTab({ context, row }: { context: string; row: ContainerRow }) {
  const visible = usePageVisible();
  const stream = useLineStream(visible && row.state === 'running' ? { kind: 'stats', context, id: row.id } : null, 20);
  const latest = useMemo(() => {
    for (let index = stream.lines.length - 1; index >= 0; index--) {
      try { return JSON.parse(stream.lines[index]) as Stats; } catch { /* partial or non-JSON line */ }
    }
    return null;
  }, [stream.lines]);
  if (row.state !== 'running') return <p className="text-sm text-muted-foreground">Live counters are available while the container is running.</p>;
  return (
    <div className="space-y-2 text-sm" data-docker-stats>
      <p className="text-xs text-muted-foreground">{visible ? 'Sampling from the engine about every two seconds while this tab is open.' : 'Paused while VibeForge is hidden.'}</p>
      {stream.error && <p role="alert" className="text-xs text-destructive">{stream.error}</p>}
      {!latest ? <p role="status" className="text-muted-foreground">Waiting for the first sample…</p> : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 [&_dt]:text-muted-foreground">
          <dt>CPU</dt><dd data-docker-cpu>{latest.CPUPerc}</dd>
          <dt>Memory</dt><dd>{latest.MemUsage} ({latest.MemPerc})</dd>
          <dt>Network I/O</dt><dd>{latest.NetIO}</dd>
          <dt>Block I/O</dt><dd>{latest.BlockIO}</dd>
          <dt>Processes</dt><dd>{latest.PIDs}</dd>
        </dl>
      )}
    </div>
  );
}

function ExecTab({ context, row }: { context: string; row: ContainerRow }) {
  const [command, setCommand] = useState('');
  const [history, setHistory] = useState<{ command: string; exitCode: number; output: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (row.state !== 'running') return <p className="text-sm text-muted-foreground">Start the container to run commands in it.</p>;
  const submit = async () => {
    if (!command.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await docker<{ exitCode: number; output: string }>({ action: 'exec', context, id: row.id, command });
      setHistory((current) => [...current.slice(-19), { command, ...result }]);
      setCommand('');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
      <p className="text-xs text-muted-foreground">Runs one command with <code>docker exec</code> (no TTY, 30 second limit). Quote arguments as in a shell; use <code>sh -c &quot;…&quot;</code> for pipes.</p>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <input aria-label="Command to run in the container" className={`${inputClass} font-mono text-xs`} placeholder="ls -la /" value={command} onChange={(event) => setCommand(event.target.value)} />
        <button type="submit" className={buttonClass} disabled={busy || !command.trim()} title={command.trim() ? undefined : 'Enter a command first'}>{busy ? 'Running…' : 'Run'}</button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto" data-docker-exec-output>
        {history.map((entry, index) => (
          <div key={index} className="rounded-md border border-border">
            <p className="flex justify-between border-b border-border px-2 py-1 font-mono text-xs"><span>$ {entry.command}</span><span className={entry.exitCode ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}>exit {entry.exitCode}</span></p>
            <pre className="max-h-64 overflow-auto p-2 font-mono text-[11px] whitespace-pre-wrap break-all">{entry.output || '(no output)'}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}

const tabs = ['Overview', 'Environment', 'Logs', 'Stats', 'Exec', 'Shell', 'Files'] as const;

function Inspector({ context, row, onClose }: { context: string; row: ContainerRow; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('Overview');
  return (
    <aside aria-label="Container inspector" className="flex min-h-0 min-w-0 flex-col gap-3 border-t border-border p-4 xl:w-[28rem] xl:shrink-0 xl:border-l xl:border-t-0">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-medium" title={row.name}>{row.name}</h2>
          <p className="break-all font-mono text-xs text-muted-foreground">{row.id}</p>
        </div>
        <button type="button" aria-label="Close inspector" className="rounded p-1 hover:bg-muted" onClick={onClose}><X className="size-4" /></button>
      </header>
      <div role="tablist" aria-label="Container details" className="flex gap-1 border-b border-border">
        {tabs.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} data-docker-inspector-tab={name}
            className={`border-b-2 px-2 py-1 text-xs ${tab === name ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            onClick={() => setTab(name)}>{name}</button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tab} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {tab === 'Overview' && <Overview context={context} row={row} />}
        {tab === 'Environment' && <EnvironmentTab context={context} row={row} />}
        {tab === 'Logs' && <LogsTab context={context} row={row} />}
        {tab === 'Stats' && <StatsTab context={context} row={row} />}
        {tab === 'Exec' && <ExecTab context={context} row={row} />}
        {tab === 'Shell' && <ShellTab context={context} row={row} />}
        {tab === 'Files' && <FilesTab context={context} row={row} />}
      </div>
    </aside>
  );
}

export function ContainersPanel({ context }: { context: string }) {
  const [selectedId, setSelectedId] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [collapsed, setCollapsed] = useState(() => loadCollapsedGroups(context));
  const results = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['docker', 'containers', context],
    queryFn: () => inventory<ContainerRow[]>({ action: 'containers', context }),
    retry: false, refetchOnWindowFocus: false,
  });
  const refresh = async () => {
    await query.refetch();
    await queryClient.invalidateQueries({ queryKey: ['docker', 'inspect', context] });
  };
  const actions = useContainerActions(context, refresh);
  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => (query.data ?? []).filter((row) => !needle || `${row.name} ${row.image} ${row.compose?.project ?? ''}`.toLowerCase().includes(needle)), [query.data, needle]);
  const selected = (query.data ?? []).find((row) => row.id === selectedId);
  const groups = useMemo(() => groupContainers(rows), [rows]);
  const { sections, entryCount } = useMemo(() => {
    let entryCount = 0;
    const sections = [];
    for (const [project, containers] of groups) {
      const expanded = project === null || !collapsed.has(project);
      const first = entryCount;
      entryCount += 1 + (expanded ? containers.length : 0);
      sections.push({ project, containers, expanded, first, end: entryCount });
    }
    return { sections, entryCount };
  }, [groups, collapsed]);
  const pageCount = Math.max(1, Math.ceil(entryCount / pageSize));
  const currentPage = Math.min(pageIndex, pageCount - 1);
  const firstEntry = currentPage * pageSize;
  const lastEntry = firstEntry + pageSize;
  const visible = [];
  for (const section of sections) {
    if (section.end <= firstEntry) continue;
    if (section.first >= lastEntry) break;
    const rowStart = section.first + 1;
    const displayed = section.expanded ? section.containers.slice(Math.max(0, firstEntry - rowStart), lastEntry - rowStart) : [];
    visible.push({ ...section, displayed });
  }
  const toggleGroup = (project: string, first: number) => {
    const next = new Set(collapsed);
    if (!next.delete(project)) next.add(project);
    const retained = [...next].slice(-maxSavedGroups);
    setCollapsed(new Set(retained));
    setPageIndex(Math.floor(first / pageSize));
    try { localStorage.setItem(collapsedKey(context), JSON.stringify(retained)); } catch { /* keep the preference in this view */ }
  };
  const goToPage = (page: number) => {
    setPageIndex(page);
    if (results.current) results.current.scrollTop = 0;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <h2 className="text-sm font-medium">Containers {query.data && <span className="ml-1 text-muted-foreground">{query.data.length}</span>}</h2>
        <input aria-label="Filter containers" placeholder="Filter by name, image or project" className={`${inputClass} h-7 max-w-64 text-xs`} value={filter} onChange={(event) => { setFilter(event.target.value); setPageIndex(0); }} />
        <span className="flex-1" />
        <button type="button" className={buttonClass} onClick={() => setCreating(true)} data-docker-new-container><Plus className="size-3.5" />New container</button>
        <button type="button" className={buttonClass} disabled={query.isFetching} onClick={() => void refresh()}><RefreshCw className={`size-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />Refresh</button>
      </div>
      {actions.message && <Notice tone={actions.message.tone}>{actions.message.text}</Notice>}
      {query.error && <Notice tone="error">{query.error.message}{query.data && ' Showing the last successful list.'}</Notice>}
      {query.isPending && <Notice>Reading containers…</Notice>}
      {query.isSuccess && query.data.length === 0 && <Notice>This engine has no containers. Use New container or start a Compose stack.</Notice>}
      {query.isSuccess && query.data.length > 0 && rows.length === 0 && <Notice>No containers match “{filter}”.</Notice>}
      {pageCount > 1 && (
        <nav aria-label="Container pages" className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
          <button type="button" className={buttonClass} disabled={currentPage === 0} title={currentPage === 0 ? 'This is the first page' : undefined} onClick={() => goToPage(currentPage - 1)}>Previous</button>
          <span aria-live="polite" className="text-xs text-muted-foreground">Page {currentPage + 1} of {pageCount}</span>
          <button type="button" className={buttonClass} disabled={currentPage + 1 === pageCount} title={currentPage + 1 === pageCount ? 'This is the last page' : undefined} onClick={() => goToPage(currentPage + 1)}>Next</button>
        </nav>
      )}
      <div ref={results} className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        {rows.length > 0 && (
          <div className="min-w-0 flex-1 overflow-x-auto xl:overflow-y-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>{['Name', 'Image', 'Status', 'Ports', 'Actions'].map((label) => <th scope="col" key={label} className="px-3 py-2">{label}</th>)}</tr>
              </thead>
              {visible.map(({ project, containers, expanded, displayed, first }) => (
                <tbody key={project ?? 'standalone:'}>
                  <tr className="border-b border-border bg-muted/40">
                    <th colSpan={5} scope="rowgroup" className="text-xs font-medium">
                      {project !== null ? (
                        <button type="button" aria-expanded={expanded} aria-label={`Compose project ${project}, ${containers.length} containers`} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted" onClick={() => toggleGroup(project, first)}>
                          {expanded ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
                          <span className="min-w-0 truncate">{project}</span>
                          <span className="text-muted-foreground">Compose · {containers.filter((row) => row.state === 'running').length}/{containers.length} running</span>
                        </button>
                      ) : <span className="block px-3 py-2">Standalone <span className="ml-1 text-muted-foreground">{containers.length}</span></span>}
                    </th>
                  </tr>
                  {displayed.map((row) => (
                    <tr key={row.id} className={`border-b border-border/60 ${selectedId === row.id ? 'bg-primary/5' : ''}`} data-docker-container={row.name}>
                      <td className="px-3 py-2">
                        <button type="button" className="text-left font-medium hover:underline" aria-pressed={selectedId === row.id} onClick={() => setSelectedId(row.id)}>{row.name}</button>
                        {row.compose?.service && <p className="text-xs text-muted-foreground">{row.compose.service}</p>}
                      </td>
                      <td className="max-w-48 truncate px-3 py-2 font-mono text-xs" title={row.image}>{row.image}</td>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1.5" data-docker-state={row.state}><span aria-hidden className={`size-1.5 shrink-0 rounded-full ${stateDot(row.state)}`} />{row.status || row.state}</span>
                      </td>
                      <td className="max-w-48 truncate px-3 py-2 font-mono text-xs text-muted-foreground" title={row.ports}>{row.ports || '—'}</td>
                      <td className="px-3 py-1"><RowActions row={row} busy={actions.busy} run={(target, op) => void actions.run(target, op)} /></td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
        {selected && <Inspector key={selected.id} context={context} row={selected} onClose={() => setSelectedId('')} />}
      </div>
      {creating && (
        <CreateContainerDialog context={context} onClose={() => setCreating(false)} onCreated={async (id) => {
          setCreating(false);
          await refresh();
          setSelectedId(id);
        }} />
      )}
    </div>
  );
}
