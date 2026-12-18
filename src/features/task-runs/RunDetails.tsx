'use client';

import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { workbenchRequest } from '@/features/remote/client';
import { OPEN_DESIGN, describeCheck, isActiveRun, workbenchLabel, type RunItem, type RunRecord } from '@/lib/task-runner';
import { decide, review, useTaskRuns } from './controller';
import { itemStatusLabel, runStatusLabel, usageText } from './labels';

const time = (value?: string) => (value ? new Date(value).toLocaleTimeString() : '');

function Item({ item, live }: { item: RunItem; live: boolean }) {
  const { checks, review: verdict, report, actions } = item.evidence;
  return (
    <li data-run-task={item.taskId} data-status={item.status} className="space-y-1.5 px-1 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">#{item.taskId} {item.title}</span>
        <span className={item.status === 'failed' || item.status === 'blocked' ? 'text-destructive' : 'text-muted-foreground'}>{itemStatusLabel[item.status]}</span>
        <span className="ml-auto text-xs text-muted-foreground">{workbenchLabel(item.workbench)} · {item.attempts} attempt{item.attempts === 1 ? '' : 's'}{item.dependsOn.length ? ` · after ${item.dependsOn.map((id) => `#${id}`).join(', ')}` : ''}</span>
      </div>
      {item.reason && <p className="text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{item.reason}</p>}
      {live && item.status === 'running' && item.lastAction && <p className="text-xs text-muted-foreground">Last action: {item.lastAction}</p>}
      {live && item.status === 'waiting_approval' && item.approval && (
        <div className="space-y-2 rounded-md border border-border bg-muted/50 p-2">
          <p className="[overflow-wrap:anywhere]">{item.approval.preview}</p>
          {item.approval.tool !== OPEN_DESIGN && <details><summary className="cursor-pointer text-xs text-muted-foreground">Exact call: {item.approval.tool}</summary><pre className="mt-1 max-h-48 overflow-auto text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{item.approval.input}</pre></details>}
          <div className="flex gap-2"><Button size="sm" onClick={() => void decide(item, true)}>{item.approval.tool === OPEN_DESIGN ? 'Open it now' : 'Allow once'}</Button><Button size="sm" variant="outline" onClick={() => void decide(item, false)}>{item.approval.tool === OPEN_DESIGN ? 'Skip this task' : 'Deny'}</Button></div>
        </div>
      )}
      {live && item.status === 'needs_review' && (
        <div className="flex gap-2"><Button size="sm" onClick={() => void review(item, true)}>Accept as done</Button><Button size="sm" variant="outline" onClick={() => void review(item, false)}>Not done</Button></div>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Attempts and evidence</summary>
        <div className="mt-1 space-y-2 text-xs [overflow-wrap:anywhere]">
          {item.log.length ? <ul className="space-y-0.5">{item.log.map((entry, index) => <li key={index}>Attempt {entry.n} · {time(entry.startedAt)}{entry.endedAt ? `–${time(entry.endedAt)}` : ''} · {entry.outcome ?? 'working'} · {entry.steps} steps, {entry.tokens.toLocaleString('en-US')} tokens{entry.reason ? ` · ${entry.reason}` : ''}</li>)}</ul> : <p>Not started.</p>}
          {checks?.length ? <ul>{checks.map((check, index) => <li key={index}><span className={check.passed ? '' : 'text-destructive'}>{check.passed ? 'Passed' : 'Failed'}</span>: {check.label}<pre className="max-h-32 overflow-auto whitespace-pre-wrap text-muted-foreground">{check.detail}</pre></li>)}</ul>
            : item.checks.length ? <ul>{item.checks.map((check, index) => <li key={index}>Will check: {describeCheck(check)}</li>)}</ul> : null}
          {verdict && <div><p>Reviewed by {verdict.by}</p><ul>{verdict.criteria.map((entry, index) => <li key={index}>{entry.met ? 'Met' : 'Not met'}: {entry.criterion}{entry.evidence ? ` — “${entry.evidence}”` : ''}</li>)}</ul></div>}
          {actions?.length ? <p>Tools used: {actions.map((action) => `${action.tool}${action.path ? ` ${action.path}` : ''}${action.ok ? '' : ' (failed)'}`).join(', ')}</p> : null}
          {report && <div><p>Agent’s report (not proof):</p><p className="whitespace-pre-wrap text-muted-foreground">{report}</p></div>}
        </div>
      </details>
    </li>
  );
}

export default function RunDetails({ id }: { id: number }) {
  const { run: open, problem } = useTaskRuns();
  const live = open?.id === id;
  // Events only come with the full record; the live run in the store carries them already.
  const stored = useQuery({ queryKey: ['task-run', id], enabled: !live, queryFn: ({ signal }) => workbenchRequest<{ run: RunRecord }>(`/api/task-runs?id=${id}`, undefined, signal) });
  const run = live ? open : stored.data?.run;
  return (
    <Dialog open onOpenChange={(next) => { if (!next) useTaskRuns.setState({ detailsId: null }); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Task run {id}{run ? `: ${runStatusLabel(run)}` : ''}</DialogTitle>
          <DialogDescription>{run ? `${run.projectName} · ${run.providerName}${run.spec.model ? ` · ${run.spec.model}` : ''} · ${run.spec.approvalMode === 'manual' ? 'asks before changes' : 'works without asking'}` : stored.error ? stored.error.message : 'Loading…'}</DialogDescription>
        </DialogHeader>
        {run && (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="text-xs text-muted-foreground">{usageText(run)}</p>
            {run.stopReason && <p data-stop-reason className="mt-1">{run.stopReason}</p>}
            {live && problem && <p role="alert" className="mt-1 text-destructive">{problem}</p>}
            <ul aria-label="Tasks in this run" className="mt-2 divide-y divide-border border-y border-border">{run.items.map((item) => <Item key={item.taskId} item={item} live={live && isActiveRun(run.status)} />)}</ul>
            <details className="mt-2"><summary className="cursor-pointer text-xs text-muted-foreground">Log ({run.events.length})</summary>
              <ul className="mt-1 space-y-0.5 text-xs [overflow-wrap:anywhere]">{run.events.map((event) => <li key={event.id}><span className="text-muted-foreground">{time(event.at)}{event.taskId ? ` #${event.taskId}` : ''}</span> {event.text}</li>)}</ul>
            </details>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
