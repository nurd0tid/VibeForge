'use client';

import { useId, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type ResourceSample = {
  sampledAt: number;
  serverAvailable: boolean;
  processes: { pid: number; name: string; workingSetKiB: number | null; cpuPercent: number | null }[];
};
type ResourceBridge = { sampleResources?: () => Promise<{ data: ResourceSample } | { error: string }> };
const subscribe = () => () => {};
const bridge = () => (window as Window & { vibeforgeDesktop?: ResourceBridge }).vibeforgeDesktop?.sampleResources;
const available = () => Boolean(bridge());
const serverSnapshot = () => false;

function ProcessTable({ id }: { id: string }) {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['desktop-resources'],
    queryFn: async () => {
      const read = bridge();
      if (!read) throw new Error('Resource usage is available in VibeForge Desktop.');
      const sample = await read();
      if ('error' in sample) throw new Error(sample.error);
      return sample.data;
    },
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  return (
    <CardContent id={id} className="space-y-3">
      {isPending && <p role="status" className="text-sm text-muted-foreground">Reading desktop processes…</p>}
      {error && (
        <div className="flex items-center gap-3">
          <p role="alert" className="text-sm text-destructive">{error.message}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>Retry</Button>
        </div>
      )}
      {data && (
        <>
          <p className="text-xs text-muted-foreground">
            Last sampled {new Date(data.sampledAt).toLocaleTimeString()}. CPU is measured per core. Resident memory can include shared pages.
          </p>
          {!data.serverAvailable && <p className="text-xs text-muted-foreground">Workspace server measurements are unavailable.</p>}
          {data.processes.length === 0 ? <p className="text-sm text-muted-foreground">The desktop reported no process measurements.</p> : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full whitespace-nowrap text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2">Process</th>
                    <th scope="col" className="px-3 py-2">PID</th>
                    <th scope="col" className="px-3 py-2">CPU</th>
                    <th scope="col" className="px-3 py-2">Resident memory</th>
                  </tr>
                </thead>
                <tbody>
                  {data.processes.map((row) => (
                    <tr key={row.pid} className="border-t border-border tabular-nums">
                      <th scope="row" className="px-3 py-2 font-medium">{row.name}</th>
                      <td className="px-3 py-2">{row.pid}</td>
                      <td className="px-3 py-2">{row.cpuPercent === null ? '—' : `${row.cpuPercent.toFixed(1)}%`}</td>
                      <td className="px-3 py-2">{row.workingSetKiB === null ? '—' : `${(row.workingSetKiB / 1024).toFixed(1)} MiB`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </CardContent>
  );
}

export function DesktopResourceUsage() {
  const enabled = useSyncExternalStore(subscribe, available, serverSnapshot);
  const [open, setOpen] = useState(false);
  const contentId = useId();
  if (!enabled) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Activity className="size-5" /></div>
          <div>
            <CardTitle>Desktop resource usage</CardTitle>
            <CardDescription>CPU and memory for the desktop and workspace server. Updates while open.</CardDescription>
          </div>
        </div>
        <Button size="sm" variant="outline" aria-expanded={open} aria-controls={open ? contentId : undefined} onClick={() => setOpen((value) => !value)}>
          {open ? 'Close resource usage' : 'Show resource usage'}
        </Button>
      </CardHeader>
      {open && <ProcessTable id={contentId} />}
    </Card>
  );
}
