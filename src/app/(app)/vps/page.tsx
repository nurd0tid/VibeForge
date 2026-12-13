'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Cpu, HardDrive, Loader2, MemoryStick, Server } from 'lucide-react';
import { ConnectionEditor, ConnectionList } from '@/features/remote/ConnectionProfiles';
import { useConnectionProfiles, useRememberedSelection, workbenchRequest, type VpsConnection } from '@/features/remote/client';
import { TerminalWorkbench } from '@/features/terminal/TerminalWorkbench';
import type { getVpsMetrics } from '@/lib/remote/vps';

type Metrics = Awaited<ReturnType<typeof getVpsMetrics>> & { cpuPercent?: number };
const action = 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted';

function bytes(kib: number) {
  if (kib >= 1024 ** 2) return `${(kib / 1024 ** 2).toFixed(1)} GiB`;
  return `${Math.round(kib / 1024)} MiB`;
}

function Gauge({ label, value, detail, icon: Icon }: {
  label: string; value?: number; detail: string; icon: typeof Cpu;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border p-3">
      <div className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4 text-amber-400" />{label}</div>
      <div className="mt-2 flex items-baseline justify-between gap-2"><strong className="text-lg tabular-nums">{value === undefined ? '—' : `${Math.round(value)}%`}</strong><span className="truncate text-xs text-muted-foreground" title={detail}>{detail}</span></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value ?? 0)} className="mt-1 h-1.5 overflow-hidden rounded bg-muted"><div className="h-full rounded bg-amber-400 transition-[width]" style={{ width: `${value ?? 0}%` }} /></div>
    </div>
  );
}

function VpsDetails({ profile, onEdit }: { profile: VpsConnection; onEdit: () => void }) {
  const [monitoring, setMonitoring] = useState(true);
  const queryClient = useQueryClient();
  const queryKey = ['vps-metrics', profile.id];
  const { data, error, isFetching, isPending } = useQuery({
    queryKey, enabled: monitoring, refetchInterval: monitoring ? 5000 : false, retry: false,
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<Metrics>(queryKey);
      const current = await workbenchRequest<Metrics>('/api/remote/vps', { id: profile.id }, signal);
      const total = current.cpuTotal - (previous?.cpuTotal ?? current.cpuTotal);
      const idle = current.cpuIdle - (previous?.cpuIdle ?? current.cpuIdle);
      return { ...current, cpuPercent: total > 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : undefined };
    },
  });
  const usage = (metric: { total: number; available: number }) => metric.total > 0 ? (1 - metric.available / metric.total) * 100 : undefined;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
        <div className="flex min-w-0 items-baseline gap-3"><h1 className="truncate text-sm font-semibold">{profile.name}</h1><p className="truncate font-mono text-xs text-muted-foreground">{profile.username}@{profile.host}:{profile.port}</p></div>
        <div className="flex shrink-0 gap-2"><button type="button" className={action} onClick={onEdit}>Edit</button>
          <button type="button" className={action} onClick={() => setMonitoring((value) => !value)}>{monitoring ? 'Pause monitor' : 'Resume'}</button></div>
      </header>
      <div className="h-1/2 shrink-0 overflow-y-auto p-4">
        {error && <p role="alert" className="mb-3 text-sm text-destructive">{error.message}</p>}
        {monitoring && !data && !error && (isPending || isFetching) && (
          <div className="flex h-full min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />Connecting to {profile.name}…
          </div>
        )}
        {!monitoring && !data && <p className="text-sm text-muted-foreground">Monitoring is paused. Resume to read specifications and live resource usage.</p>}
        {data && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{data.hostname}</span><span>{data.os}</span><span>{data.kernel}</span><span>Up {Math.floor(data.uptime / 3600)}h</span>
              <span>{monitoring ? (isFetching ? 'Refreshing…' : 'Refreshes every 5s') : 'Paused'}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              <Gauge label="CPU" value={data.cpuPercent} detail={`${data.cores} cores · ${data.cpuModel ?? ''}`} icon={Cpu} />
              <Gauge label="Memory" value={usage(data.memory)} detail={bytes(data.memory.total)} icon={MemoryStick} />
              <Gauge label="Disk /" value={usage(data.disk)} detail={bytes(data.disk.total)} icon={HardDrive} />
              <Gauge label="Swap" value={usage(data.swap)} detail={bytes(data.swap.total)} icon={Activity} />
            </div>
            <div className="overflow-hidden rounded-md border border-border">
              <div className="flex items-center justify-between border-b border-border px-3 py-2 text-sm"><span>Processes</span><span className="font-mono text-xs text-muted-foreground">Load {data.load.join(' / ')}</span></div>
              <table className="w-full text-left font-mono text-xs"><thead className="bg-muted/40 text-muted-foreground"><tr><th className="px-3 py-1">PID</th><th className="px-3 py-1">CPU %</th><th className="px-3 py-1">MEM %</th><th className="px-3 py-1">Command</th></tr></thead>
                <tbody>{data.processes.map((process) => <tr key={process.pid} className="border-t border-border/50"><td className="px-3 py-1">{process.pid}</td><td className="px-3 py-1">{process.cpu}</td><td className="px-3 py-1">{process.memory}</td><td className="px-3 py-1">{process.name}</td></tr>)}</tbody></table>
            </div>
          </div>
        )}
      </div>
      <div className="h-1/2 min-h-48 border-t border-border"><TerminalWorkbench vpsId={profile.id} active /></div>
    </section>
  );
}

export default function VpsPage() {
  const { data, isPending, error } = useConnectionProfiles();
  const profiles = (data ?? []).filter((profile): profile is VpsConnection => profile.kind === 'vps');
  const { selected, choose, ready } = useRememberedSelection('vps', profiles.map((profile) => profile.id), isPending);
  const [editor, setEditor] = useState<'new' | 'edit'>();
  const profile = profiles.find((entry) => entry.id === selected);
  const onSaved = (id?: string) => { choose(id); setEditor(undefined); };
  return (
    <div className="flex h-full min-h-0 flex-1">
      <ConnectionList kind="vps" profiles={profiles} loading={isPending} error={error?.message} selected={selected} onSelect={(id) => { choose(id); setEditor(undefined); }} onCreate={() => setEditor('new')} />
      {editor ? <ConnectionEditor key={editor === 'new' ? 'new' : selected} kind="vps" initial={editor === 'edit' ? profile : undefined} vpsProfiles={[]} onSaved={onSaved} onCancel={() => setEditor(undefined)} />
        : profile ? <VpsDetails key={profile.id} profile={profile} onEdit={() => setEditor('edit')} />
          : !ready || isPending ? <div className="grid min-w-0 flex-1 place-content-center gap-2 p-4 text-center text-sm text-muted-foreground"><Loader2 className="mx-auto size-5 animate-spin" />Opening the saved connection…</div>
          : <div className="grid min-w-0 flex-1 place-content-center gap-3 p-4 text-center text-sm text-muted-foreground"><Server className="mx-auto size-7" />Select a VPS or add an SSH connection.</div>}
    </div>
  );
}
