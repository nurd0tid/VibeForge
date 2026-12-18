'use client';

// Track F — streamed setup actions (flutter doctor, vendor installers, engine start) with logs and cancel.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Capability, SetupJob } from '@/lib/environment-readiness';
import { cancelJob, jobStatus, recheckAll, startJob } from './client';

const affects: Record<string, Capability[]> = {
  'flutter-config-android-sdk': ['android'],
  'xcode-select-install': ['ios', 'git'],
  'ios-download-platform': ['ios'],
  'docker-start': ['docker'],
};

/** Start a catalog action, poll its output until it ends, then re-check the capabilities it changes. */
export function useSetupJob() {
  const queryClient = useQueryClient();
  const [job, setJob] = useState<SetupJob | null>(null);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (timer.current) clearTimeout(timer.current); };
  }, []);

  const follow = useCallback(async (first: SetupJob) => {
    let current = first;
    try {
      while (current.state === 'running') {
        await new Promise((resolve) => { timer.current = setTimeout(resolve, 400); });
        if (!mounted.current) return;
        const next = await jobStatus(current.id, current.cursor);
        current = { ...next, lines: [...current.lines, ...next.lines].slice(-2000) };
        if (!mounted.current) return;
        setJob(current);
      }
      if (affects[current.key]) void recheckAll(queryClient, affects[current.key]);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'The action status could not be read.');
    }
  }, [queryClient]);

  const start = useCallback(async (key: string) => {
    setError('');
    try {
      const started = await startJob(key);
      setJob(started);
      void follow(started);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The action could not start.');
    }
  }, [follow]);

  const cancel = useCallback(async () => {
    if (job?.state === 'running') await cancelJob(job.id).catch(() => {});
  }, [job]);

  return { job, error, start, cancel, running: job?.state === 'running' };
}

export function JobLog({ job, onCancel, label }: { job: SetupJob; onCancel: () => void; label: string }) {
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [job.lines.length]);
  const status = job.state === 'running' ? 'Running…' : job.state === 'done' ? 'Finished' : job.state === 'cancelled' ? 'Cancelled' : job.error ?? 'Failed';
  return (
    <div className="space-y-1.5" data-setup-job={job.key} data-job-state={job.state}>
      <div className="flex items-center gap-2 text-xs">
        {job.state === 'running' && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
        <span role="status" className={job.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{label}: {status}</span>
        <span className="flex-1" />
        {job.state === 'running' && (
          <Button type="button" size="xs" variant="outline" onClick={onCancel} aria-label={`Cancel ${label}`}><Square className="size-3" />Cancel</Button>
        )}
      </div>
      <pre ref={log} role="log" aria-label={`${label} output`} tabIndex={0}
        className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
        {job.lines.join('\n') || ' '}
      </pre>
    </div>
  );
}
