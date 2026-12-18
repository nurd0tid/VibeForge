'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { workbenchRequest } from './client';
import type { CiRun, CiWorkflow } from '@/lib/remote/ci';
import type { CheckState, ReleaseReport } from '@/lib/remote/release-prep';

const endpoint = '/api/remote/deploy';
const button = 'rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-45';
const input = 'rounded-md border border-border bg-background px-2 py-1 text-xs';
type Ci = { repository: string | null; connected: boolean; source: { revision: string } | null; workflows: CiWorkflow[]; runs: CiRun[] };

const outcome = (run: CiRun) => run.status === 'waiting' ? 'waiting for approval on GitHub' : run.conclusion ? run.conclusion.replaceAll('_', ' ') : run.status.replaceAll('_', ' ');
const tone = (run: CiRun) => run.conclusion === 'success' ? 'text-emerald-700 dark:text-emerald-400' : ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion ?? '') ? 'text-destructive' : 'text-muted-foreground';

/** DEP-0005: the project's GitHub Actions, read only when asked. Starting one needs its own confirmation. */
export function DeployCi({ targetId, revision }: { targetId: string; revision?: string }) {
  const [shown, setShown] = useState(false);
  const [workflow, setWorkflow] = useState('');
  const [ref, setRef] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const ci = useQuery({ queryKey: ['deploy-ci', targetId], enabled: shown, retry: false, queryFn: () => workbenchRequest<Ci>(endpoint, { action: 'ci', id: targetId }) });
  const chosen = ci.data?.workflows.find((entry) => String(entry.id) === workflow);
  const phrase = chosen && ci.data?.repository ? `${ci.data.repository} ${chosen.path} ${ref.trim()}` : '';

  async function start() {
    setConfirming(false);
    setMessage(null);
    try {
      const { started } = await workbenchRequest<{ started: string }>(endpoint, { action: 'ci-dispatch', id: targetId, workflow: chosen!.id, ref: ref.trim(), confirmed: phrase });
      setMessage({ error: false, text: `GitHub accepted the request to start ${started}. Refresh to see the run; its result decides success, not this message.` });
    } catch (failure) { setMessage({ error: true, text: (failure as Error).message }); }
  }

  return (
    <section aria-label="GitHub Actions" className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-medium">GitHub Actions</h4>
        <button type="button" className={button} disabled={ci.isFetching} onClick={() => { if (shown) void ci.refetch(); else setShown(true); }}>{ci.isFetching ? 'Checking…' : shown ? 'Refresh' : 'Check status'}</button>
        {ci.data?.repository && <a className="text-xs underline" target="_blank" rel="noreferrer" href={`https://github.com/${ci.data.repository}/actions`}>Open {ci.data.repository} on GitHub</a>}
      </div>
      {!shown && <p className="text-xs text-muted-foreground">Shows the runs of this project&apos;s existing workflows. GitHub is contacted only when you ask.</p>}
      {ci.error && <p role="alert" className="text-xs text-destructive">{(ci.error as Error).message}</p>}
      {ci.data && !ci.data.repository && <p className="text-xs text-muted-foreground">The project has no GitHub remote named origin, so there are no runs to show.</p>}
      {ci.data?.repository && (
        <>
          {ci.data.runs.length === 0 ? <p className="text-xs text-muted-foreground">No workflow runs yet.</p> : (
            <ul aria-label="Workflow runs" className="max-h-56 divide-y divide-border overflow-auto rounded border border-border text-xs">
              {ci.data.runs.map((run) => (
                <li key={run.id} className="flex flex-wrap items-center gap-x-2 px-2 py-1" data-ci-run={run.id}>
                  <span className={`font-medium ${tone(run)}`}>{outcome(run)}</span>
                  <span className="min-w-0 truncate">{run.name}: {run.title}</span>
                  <span className="font-mono text-muted-foreground">{run.branch} {run.revision.slice(0, 7)}</span>
                  {revision && run.revision === revision && <span className="rounded bg-muted px-1">same commit as the selected build</span>}
                  <a className="ml-auto underline" target="_blank" rel="noreferrer" href={run.url}>Open run</a>
                </li>
              ))}
            </ul>
          )}
          <details className="text-xs">
            <summary className="cursor-pointer">Start a workflow…</summary>
            {!ci.data.connected ? <p className="mt-2 text-muted-foreground">Connect GitHub from the Code Workspace first.</p> : (
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1">Workflow<select aria-label="Workflow" className={input} value={workflow} onChange={(event) => { setWorkflow(event.target.value); setConfirming(false); }}>
                    <option value="">Choose…</option>{ci.data.workflows.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
                  <label className="grid gap-1">Branch or tag<input aria-label="Branch or tag" className={input} value={ref} onChange={(event) => { setRef(event.target.value); setConfirming(false); }} /></label>
                  <button type="button" className={button} disabled={!chosen || !ref.trim()} title={chosen && ref.trim() ? undefined : 'Choose a workflow and a branch or tag first'} onClick={() => setConfirming(true)}>Review…</button>
                </div>
                {confirming && chosen && (
                  <div role="alertdialog" aria-label="Start this workflow on GitHub?" data-ci-confirm className="space-y-2 rounded-md border border-destructive/50 bg-destructive/5 p-3">
                    <p>Start <strong>{chosen.name}</strong> (<span className="font-mono">{chosen.path}</span>) on <strong>{ref.trim()}</strong> in <strong>{ci.data.repository}</strong>?</p>
                    <p className="text-muted-foreground">It runs on GitHub with that repository&apos;s own secrets and can publish or deploy. Branch rules and approvals set on GitHub still apply.</p>
                    <div className="flex justify-end gap-2">
                      <button type="button" className={button} autoFocus onClick={() => setConfirming(false)}>Cancel</button>
                      <button type="button" data-ci-confirm-accept className="rounded-md bg-destructive px-2.5 py-1.5 text-white" onClick={() => void start()}>Start on GitHub</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </details>
          {message && <p role={message.error ? 'alert' : 'status'} className={`text-xs ${message.error ? 'text-destructive' : ''}`}>{message.text}</p>}
        </>
      )}
    </section>
  );
}

const states: Record<CheckState, { label: string; className: string }> = {
  ok: { label: 'Set', className: 'text-emerald-700 dark:text-emerald-400' },
  todo: { label: 'To do', className: 'text-amber-700 dark:text-amber-400' },
  info: { label: 'Note', className: 'text-muted-foreground' },
};
const names = { web: 'Web', android: 'Android', ios: 'iOS' } as const;

/** DEP-0006..0008: release prerequisites of a Flutter project, from its own configuration. */
export function FlutterRelease({ folder, refreshKey }: { folder: string; refreshKey?: string }) {
  const report = useQuery({ queryKey: ['flutter-release', folder, refreshKey], retry: false, queryFn: () => workbenchRequest<{ release: ReleaseReport }>(endpoint, { action: 'inspect', folder }) });
  const release = report.data?.release;
  if (!release?.flutter) return null;
  return (
    <section aria-label="Flutter release checks" className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-medium">Flutter release checks</h4>
        <button type="button" className={button} disabled={report.isFetching} onClick={() => void report.refetch()}>Check again</button>
      </div>
      <p className="text-xs text-muted-foreground">Read from the project&apos;s files. VibeForge does not open keys, certificates or passwords, and does not sign or upload anything to a store.</p>
      {release.platforms.map((platform) => {
        const todo = platform.checks.filter((entry) => entry.state === 'todo').length;
        return (
          <details key={platform.platform} data-release-platform={platform.platform} className="rounded border border-border px-2 py-1 text-xs">
            <summary className="cursor-pointer">{names[platform.platform]} · {!platform.present ? 'not in this project' : todo ? `${todo} to do` : 'configuration looks complete'}</summary>
            <dl className="mt-1 space-y-1">
              {platform.checks.map((entry) => (
                <div key={entry.id} data-release-check={entry.id} data-state={entry.state}>
                  <dt><span className={`font-medium ${states[entry.state].className}`}>{states[entry.state].label}</span> · {entry.title}</dt>
                  <dd className="break-words text-muted-foreground">{entry.detail}</dd>
                </div>
              ))}
            </dl>
            <a className="mt-1 inline-block underline" target="_blank" rel="noreferrer" href={platform.docs}>Official Flutter guide</a>
          </details>
        );
      })}
    </section>
  );
}
