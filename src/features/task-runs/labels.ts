import type { ItemStatus, RunRecord } from '@/lib/task-runner';

export const itemStatusLabel: Record<ItemStatus, string> = {
  pending: 'Waiting to start', running: 'Working', waiting_approval: 'Waiting for your approval', verifying: 'Checking the result', retry_wait: 'Waiting to retry',
  needs_review: 'Needs your review', done: 'Done', failed: 'Failed', blocked: 'Blocked', cancelled: 'Cancelled',
};
export function runStatusLabel(run: Pick<RunRecord, 'status' | 'items'>) {
  if (run.status === 'paused') return run.items.some((item) => item.status === 'running' || item.status === 'verifying') ? 'Pausing after this task' : 'Paused';
  return { running: 'Running', interrupted: 'Interrupted', stopped: 'Stopped', finished: 'Finished' }[run.status];
}
export function usageText(run: Pick<RunRecord, 'usage' | 'spec'>) {
  const { usage, spec } = run;
  return `${(usage.activeMs / 60_000).toFixed(1)} of ${spec.limits.minutes} min · ${usage.steps} of ${spec.limits.steps} steps · ${usage.tokens.toLocaleString('en-US')} of ${spec.limits.tokens.toLocaleString('en-US')} tokens${usage.tokensEstimated ? ' (partly estimated)' : ''} · cost unknown`;
}
