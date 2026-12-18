'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { confirmDelete } from '@/lib/confirm-delete';
import { isActiveRun, runSummary, workbenchLabel } from '@/lib/task-runner';
import { act, attachTaskRuns, openWanted, useTaskRuns, workbenchNeed } from './controller';
import { workbenchRoutes } from '@/features/agent/workbenches';
import { runStatusLabel } from './labels';

const PreflightDialog = dynamic(() => import('./PreflightDialog'), { ssr: false });
const RunDetails = dynamic(() => import('./RunDetails'), { ssr: false });
const RunHistory = dynamic(() => import('./RunHistory'), { ssr: false });

/** The slim bar of an open task run, on every page, and its dialogs. */
export default function TaskRunHost() {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { run, problem, wantsWorkbench, preflight, detailsId, dismissedId, historyOpen } = useTaskRuns();
  useEffect(() => { void attachTaskRuns((route) => router.push(route)); }, [router]);

  // The board follows the run.
  const statuses = run?.items.map((item) => item.status).join();
  useEffect(() => { if (statuses) void queryClient.invalidateQueries({ queryKey: ['tasks'] }); }, [statuses, queryClient]);

  const current = run?.items.find((item) => item.status === 'running' || item.status === 'verifying');
  const waiting = run?.items.filter((item) => item.status === 'waiting_approval' || item.status === 'needs_review') ?? [];
  const active = Boolean(run && isActiveRun(run.status));
  const stop = async () => {
    const { isConfirmed } = await confirmDelete('Stop this task run?', 'The current task and the commands it started end now. Changes already made stay. Tasks that did not start go back to where they were.', 'Stop run');
    if (isConfirmed) await act('stop');
  };
  return (
    <>
      {run && (active || dismissedId !== run.id) && (
        <div role="region" aria-label="Task run" data-run-status={run.status} className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-muted px-4 text-[13px] text-foreground">
          <span className="shrink-0 font-medium">Task run: {runStatusLabel(run)}</span>
          <span className="shrink-0 text-muted-foreground">{runSummary(run.items)}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground" title={problem || undefined} role="status">
            {problem ? <span className="text-destructive">{problem}</span>
              : wantsWorkbench ? workbenchNeed(wantsWorkbench, run)
                : waiting.length && !current ? `“${waiting[0].title}” waits for you.`
                  : current ? `“${current.title}” · ${current.lastAction}` : run.stopReason}
          </span>
          {wantsWorkbench && !pathname.startsWith(workbenchRoutes.find((entry) => entry.id === wantsWorkbench)?.route ?? ' ') && <Button size="sm" variant="outline" className="h-6" onClick={openWanted}>Open {workbenchLabel(wantsWorkbench)}</Button>}
          <Button size="sm" variant={waiting.length ? 'default' : 'ghost'} className="h-6" onClick={() => useTaskRuns.setState({ detailsId: run.id })}>{waiting.length ? `Review (${waiting.length})` : 'Details'}</Button>
          {run.status === 'running' && <Button size="sm" variant="ghost" className="h-6" title="The current task finishes; nothing new starts" onClick={() => void act('pause')}>Pause</Button>}
          {(run.status === 'paused' || run.status === 'interrupted') && <Button size="sm" variant="outline" className="h-6" onClick={() => void act('resume')}>Resume</Button>}
          {active ? <Button size="sm" variant="ghost" className="h-6" onClick={() => void stop()}>Stop</Button>
            : <Button size="sm" variant="ghost" className="h-6" onClick={() => useTaskRuns.setState({ dismissedId: run.id })}>Dismiss</Button>}
        </div>
      )}
      {preflight && <PreflightDialog key={preflight.taskIds.join()} projectId={preflight.projectId} taskIds={preflight.taskIds} />}
      {detailsId !== null && <RunDetails id={detailsId} />}
      {historyOpen && detailsId === null && <RunHistory />}
    </>
  );
}
