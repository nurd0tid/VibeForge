'use client';

// Track F — flutter doctor -v as a streamed, cancellable action, parsed into actionable categories.
import { useState } from 'react';
import { Stethoscope } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stateMeta, type DoctorSection } from '@/lib/environment-readiness';
import { environmentRequest } from './client';
import { JobLog, useSetupJob } from './jobs';
import { StateBadge } from './ReadinessCard';

const issueActions: Record<string, { label: string; terminal: string; command: string }> = {
  'android-licenses': { label: 'Review Android licenses in Terminal', terminal: 'android-licenses', command: 'flutter doctor --android-licenses' },
  'xcode-license': { label: 'Review Xcode license in Terminal', terminal: 'xcode-license', command: 'sudo xcodebuild -license' },
  'cocoapods-brew': { label: 'Install CocoaPods in Terminal', terminal: 'cocoapods-brew', command: 'brew install cocoapods' },
};

function Section({ section }: { section: DoctorSection }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const run = async (terminal: string) => {
    setMessage(''); setError('');
    try {
      const { command } = await environmentRequest<{ command: string }>({ action: 'open-terminal', terminal });
      setMessage(`Terminal opened with: ${command}`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The terminal could not be opened.'); }
  };
  const open = async (link: string) => {
    setMessage(''); setError('');
    try { await environmentRequest({ action: 'open-url', link }); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The link could not be opened.'); }
  };
  return (
    <li className="space-y-1 py-2" data-doctor-section={section.capability} data-state={section.state}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{section.title}</span>
        <StateBadge state={section.status === 'ok' ? 'ready' : section.state} />
      </div>
      {section.issues.map((issue, index) => (
        <div key={index} className="space-y-1 pl-3">
          <p className={`whitespace-pre-wrap text-xs ${issue.severity === 'error' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400'}`}>{issue.severity === 'error' ? '✗' : '!'} {issue.text}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {issue.action && issueActions[issue.action] && (
              <>
                <Button type="button" size="xs" variant="outline" onClick={() => void run(issueActions[issue.action!].terminal)}>{issueActions[issue.action].label}</Button>
                <code className="font-mono text-xs text-muted-foreground">{issueActions[issue.action].command}</code>
              </>
            )}
            {issue.link && <Button type="button" size="xs" variant="outline" onClick={() => void open(issue.link!)}>Official guide</Button>}
          </div>
        </div>
      ))}
      {message && <p role="status" className="pl-3 text-xs text-muted-foreground">{message}</p>}
      {error && <p role="alert" className="pl-3 text-xs text-destructive">{error}</p>}
    </li>
  );
}

export function DoctorPanel({ disabledReason }: { disabledReason?: string }) {
  const job = useSetupJob();
  const result = job.job?.state === 'done' ? job.job.result : null;
  return (
    <section aria-labelledby="setup-doctor" className="space-y-3 rounded-lg border border-border bg-card p-4" data-setup-doctor>
      <header className="flex flex-wrap items-center gap-2">
        <h3 id="setup-doctor" className="text-sm font-semibold">Flutter doctor</h3>
        <span className="text-xs text-muted-foreground">Runs <code className="font-mono">flutter doctor -v</code> and turns its findings into fixes.</span>
        <span className="flex-1" />
        <Button type="button" size="sm" disabled={job.running || Boolean(disabledReason)} title={disabledReason || undefined} onClick={() => void job.start('flutter-doctor')} data-setup-run-doctor>
          <Stethoscope className="size-3.5" />{job.running ? 'Running…' : result ? 'Run again' : 'Run flutter doctor'}
        </Button>
      </header>
      {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}
      {job.error && <p role="alert" className="text-xs text-destructive">{job.error}</p>}
      {result && (
        <div className="space-y-1">
          <p role="status" className="text-sm" data-doctor-summary>
            {result.noIssues ? 'No issues found.' : `${result.issueCount} ${result.issueCount === 1 ? 'category needs' : 'categories need'} attention.`}
            {' '}<span className="text-xs text-muted-foreground">{result.sections.filter((section) => section.status === 'ok').length} of {result.sections.length} categories are {stateMeta.ready.label.toLowerCase()}.</span>
          </p>
          <ul className="divide-y divide-border">{result.sections.map((section) => <Section key={section.title} section={section} />)}</ul>
        </div>
      )}
      {job.job && (
        <details open={job.running}>
          <summary className="cursor-pointer text-xs text-muted-foreground">Full output</summary>
          <div className="mt-2"><JobLog job={job.job} label="flutter doctor" onCancel={() => void job.cancel()} /></div>
        </details>
      )}
    </section>
  );
}
