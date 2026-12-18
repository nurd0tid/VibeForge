'use client';

import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { workbenchRequest } from '@/features/remote/client';
import type { RunRecord } from '@/lib/task-runner';
import { useTaskRuns } from './controller';
import { runStatusLabel } from './labels';

export default function RunHistory() {
  const history = useQuery({ queryKey: ['task-run-history'], staleTime: 0, queryFn: ({ signal }) => workbenchRequest<{ runs: (RunRecord & { summary: string })[] }>('/api/task-runs?history=1', undefined, signal) });
  const runs = history.data?.runs ?? [];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) useTaskRuns.setState({ historyOpen: false }); }}>
      <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Task runs</DialogTitle>
          <DialogDescription>Unattended runs on this computer, newest first.</DialogDescription>
        </DialogHeader>
        {history.isLoading && <p className="text-muted-foreground">Loading…</p>}
        {history.error && <p role="alert" className="text-destructive">{history.error.message}</p>}
        {history.data && !runs.length && <p className="text-muted-foreground">No runs yet. Select tasks on the board and choose “Run unattended…”.</p>}
        <ul aria-label="Task run history" className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {runs.map((run) => (
            <li key={run.id}>
              <button type="button" onClick={() => useTaskRuns.setState({ detailsId: run.id })} className="flex w-full flex-col gap-0.5 rounded px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <span className="flex gap-2"><span className="font-medium">{runStatusLabel(run)}</span><span className="text-muted-foreground">{run.summary}</span><span className="ml-auto text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</span></span>
                <span className="truncate text-xs text-muted-foreground">{run.projectName} · {run.stopReason || run.items.map((item) => item.title).join(', ')}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
