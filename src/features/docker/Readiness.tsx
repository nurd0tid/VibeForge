'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, Power, RefreshCw, Square } from 'lucide-react';
import { docker } from './client';
import { buttonClass } from './ui';

export type Command = { text: string; description: string; privileged?: boolean };
export type StartPlan =
  | { kind: 'run'; label: string; launchesApp: boolean; note: string | null }
  | { kind: 'manual'; reason: string; commands: Command[]; link: string | null };
export type InstallOption = { id: string; label: string; link: string | null; memory: string };
export type Guidance = {
  platform: string;
  alternatives: { name: string; providerLabel: string | null; source: 'context' | 'detected'; endpoint: string }[];
  installed: { id: string; label: string; start: StartPlan | null; link: string | null }[];
  install: InstallOption[];
  cliInstall: { link: string; commands: Command[] };
  wsl: { name: string; state: string; version: number; default: boolean }[] | null;
};

export type Readiness = {
  state: 'ready' | 'cli-missing' | 'no-engine' | 'engine-stopped' | 'permission-denied' | 'context-unavailable' | 'timeout' | 'engine-error' | 'failed';
  message: string;
  cli: { path: string; version: string | null } | null;
  context?: string; endpoint?: string; provider?: string; providerLabel?: string; source?: 'context' | 'detected';
  start?: StartPlan | null; startSupported?: boolean; startLabel?: string | null;
  server?: { version: string | null; apiVersion: string | null; os: string | null; arch: string | null; platform: string | null };
  guidance?: Guidance | null;
};

type StartJob = {
  id: number; context: string; providerLabel: string; command: string;
  state: 'running' | 'ready' | 'failed' | 'cancelled' | 'timeout'; phase: 'launching' | 'waiting';
  message: string; lines: string[]; cursor: number; elapsedMs: number; timeoutMs: number;
};

const titles: Record<Readiness['state'], string> = {
  ready: 'Engine ready',
  'cli-missing': 'Docker CLI not found',
  'no-engine': 'No Docker engine found',
  'engine-stopped': 'Engine stopped',
  'permission-denied': 'Permission denied',
  'context-unavailable': 'Context unavailable',
  timeout: 'Engine not responding',
  'engine-error': 'Engine error',
  failed: 'Docker check failed',
};

/** Compact status line shown when the engine is ready. */
export function ReadyBadge({ readiness }: { readiness: Readiness }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-docker-readiness="ready">
      <span aria-hidden className="size-1.5 rounded-full bg-emerald-400" />
      {readiness.providerLabel} · Engine {readiness.server?.version} ({readiness.server?.os}/{readiness.server?.arch})
    </p>
  );
}

function CommandList({ commands }: { commands: Command[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  if (!commands.length) return null;
  return (
    <ul className="space-y-1.5" data-docker-commands>
      {commands.map((command) => (
        <li key={command.text} className="space-y-0.5">
          <p className="text-muted-foreground">{command.description}{command.privileged ? ' (needs administrator rights; VibeForge never runs it for you)' : ''}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded border border-border bg-muted px-2 py-1 font-mono">{command.text}</code>
            <button
              type="button" className={buttonClass} aria-label={`Copy ${command.text}`}
              onClick={() => { void navigator.clipboard?.writeText(command.text).then(() => setCopied(command.text), () => setCopied(null)); }}
            >
              <Copy className="size-3.5" />{copied === command.text ? 'Copied' : 'Copy'}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function StartProgress({ job, onCancel, cancelling }: { job: StartJob; onCancel: () => void; cancelling: boolean }) {
  const seconds = Math.round(job.elapsedMs / 1000);
  return (
    <div className="space-y-2 rounded-md border border-border bg-background/60 p-2 text-xs" data-docker-start-job={job.state} aria-live="polite">
      <div className="flex items-center gap-2">
        <p className="flex-1">
          {job.state === 'running'
            ? `${job.phase === 'launching' ? `Running ${job.command}` : `Waiting for ${job.providerLabel} to answer`} · ${seconds}s of up to ${Math.round(job.timeoutMs / 1000)}s`
            : job.message}
        </p>
        {job.state === 'running' && (
          <button type="button" className={buttonClass} onClick={onCancel} disabled={cancelling} data-docker-start-cancel>
            <Square className="size-3.5" />{cancelling ? 'Cancelling…' : 'Cancel'}
          </button>
        )}
      </div>
      {job.state === 'running' && <progress className="h-1 w-full" aria-label={`Starting ${job.providerLabel}`} />}
      {job.lines.length > 1 && (
        <pre className="max-h-36 overflow-auto rounded border border-border bg-muted/60 p-2 font-mono text-[11px] whitespace-pre-wrap break-all" data-docker-start-log>
          {job.lines.slice(-40).join('\n')}
        </pre>
      )}
    </div>
  );
}

function GuidancePanel({ guidance, readiness, onUse }: { guidance: Guidance; readiness: Readiness; onUse: (name: string) => void }) {
  const others = guidance.alternatives;
  const noCli = readiness.state === 'cli-missing';
  const cliEngines = guidance.installed.filter((entry) => ['colima', 'podman', 'docker-engine'].includes(entry.id));
  return (
    <div className="space-y-3 border-t border-border pt-3 text-xs" data-docker-guidance>
      {others.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-medium">Other engines on this computer</h3>
          <ul className="space-y-1">
            {others.map((entry) => (
              <li key={entry.name} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-all"><span className="font-mono">{entry.name}</span>{entry.providerLabel ? ` · ${entry.providerLabel}` : ''} <span className="text-muted-foreground">({entry.endpoint})</span></span>
                <button type="button" className={buttonClass} onClick={() => onUse(entry.name)} data-docker-use-target={entry.name}>Use in VibeForge</button>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">Switching here only changes the engine this workbench uses. Your global Docker context stays as it is.</p>
        </div>
      )}
      {guidance.installed.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium">Installed providers</h3>
          <ul className="list-inside list-disc">
            {guidance.installed.map((entry) => (
              <li key={entry.id}>{entry.label}{entry.start?.kind === 'run' ? ` · start with ${entry.start.label}` : entry.start?.kind === 'manual' && entry.start.commands[0] ? ` · start with ${entry.start.commands[0].text}` : ''}</li>
            ))}
          </ul>
        </div>
      )}
      {noCli && cliEngines.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-muted-foreground">{cliEngines.map((entry) => entry.label).join(' and ')} {cliEngines.length > 1 ? 'are' : 'is'} installed, but this workbench talks to engines through the docker CLI. Install the CLI only:</p>
          <CommandList commands={guidance.cliInstall.commands} />
          <a className="text-primary hover:underline" href={guidance.cliInstall.link} target="_blank" rel="noreferrer">Docker CLI install guide</a>
        </div>
      )}
      {guidance.wsl && guidance.wsl.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium">WSL distributions</h3>
          <p className="text-muted-foreground">Docker Engine inside WSL is reachable from Windows apps when Docker Desktop or Rancher Desktop provides WSL integration. An engine you installed yourself inside a distribution is not reachable through a named pipe by default.</p>
          <ul className="list-inside list-disc">{guidance.wsl.map((distro) => <li key={distro.name}>{distro.name} · {distro.state} · WSL {distro.version}{distro.default ? ' · default' : ''}</li>)}</ul>
        </div>
      )}
      {(noCli || readiness.state === 'no-engine' || guidance.installed.length === 0) && (
        <div className="space-y-1.5">
          <h3 className="font-medium">{guidance.installed.length ? 'Other options' : 'Choose an engine to install'}</h3>
          <p className="text-muted-foreground">VibeForge does not bundle or install a VM or daemon. Each option below is installed from its official site; memory notes are the vendor defaults.</p>
          <ul className="space-y-1.5" data-docker-install-options>
            {guidance.install.map((option) => (
              <li key={option.id}>
                {option.link ? <a className="font-medium text-primary hover:underline" href={option.link} target="_blank" rel="noreferrer">{option.label}</a> : <span className="font-medium">{option.label}</span>}
                <span className="text-muted-foreground"> — {option.memory}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Actionable card for every state other than ready. */
export function ReadinessCard({ readiness, onChanged, onUse, refreshing }: { readiness: Readiness; onChanged: () => void; onUse: (name: string) => void; refreshing: boolean }) {
  const [jobId, setJobId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => docker<StartJob>({ action: 'start-engine', context: readiness.context }),
    onSuccess: (job) => setJobId(job.id),
    onError: (failure: Error) => setError(failure.message),
  });
  const job = useQuery({
    queryKey: ['docker-start-job', jobId],
    queryFn: () => docker<StartJob>({ action: 'start-status', id: jobId }),
    enabled: jobId !== null,
    refetchInterval: (query) => (query.state.data && query.state.data.state !== 'running' ? false : 1000),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const cancel = useMutation({
    mutationFn: () => docker<StartJob>({ action: 'start-cancel', id: jobId }),
    onSuccess: () => void job.refetch(),
    onError: (failure: Error) => setError(failure.message),
  });
  // Re-check readiness once when a start finishes successfully.
  const announced = useRef<number | null>(null);
  const done = job.data?.state === 'ready' ? job.data.id : null;
  useEffect(() => {
    if (done === null || announced.current === done) return;
    announced.current = done;
    onChanged();
  }, [done, onChanged]);
  const running = start.isPending || job.data?.state === 'running';
  const plan = readiness.start;
  const startable = readiness.state === 'engine-stopped' || readiness.state === 'timeout';

  return (
    <section aria-label="Docker readiness" data-docker-readiness={readiness.state} className="m-4 max-w-2xl space-y-3 rounded-xl border border-border bg-muted/20 p-4 text-sm">
      <h2 className="font-semibold">{titles[readiness.state]}</h2>
      <p className="text-muted-foreground">{readiness.message}</p>
      {readiness.context && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs [&_dd]:break-all [&_dt]:text-muted-foreground">
          <dt>{readiness.source === 'detected' ? 'Engine' : 'Context'}</dt><dd className="font-mono">{readiness.context}</dd>
          {readiness.providerLabel && <><dt>Provider</dt><dd>{readiness.providerLabel}</dd></>}
          {readiness.endpoint && <><dt>Endpoint</dt><dd className="font-mono">{readiness.endpoint}</dd></>}
          {readiness.cli && <><dt>CLI</dt><dd className="font-mono">{readiness.cli.path} {readiness.cli.version && `(${readiness.cli.version})`}</dd></>}
        </dl>
      )}
      {startable && plan?.kind === 'run' && (
        <p className="text-xs text-muted-foreground">
          VibeForge can start {readiness.providerLabel} with <code>{plan.label}</code>. It runs as your user, without a shell or administrator rights, and does not change your global Docker context.
          {plan.note ? ` ${plan.note}` : ''}
        </p>
      )}
      {startable && plan?.kind === 'manual' && (
        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground">{plan.reason}</p>
          <CommandList commands={plan.commands} />
          {plan.link && <a className="text-primary hover:underline" href={plan.link} target="_blank" rel="noreferrer">Install {readiness.providerLabel}</a>}
        </div>
      )}
      {readiness.state === 'permission-denied' && (
        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground">On Linux, add your account to the <code>docker</code> group (then sign out and in) or use rootless Docker. Docker group membership is equivalent to root access. On macOS and Windows, make sure the provider app runs as your user.</p>
          {readiness.provider === 'docker-engine' && <CommandList commands={[{ text: 'sudo usermod -aG docker "$USER"', description: 'Add yourself to the docker group', privileged: true }]} />}
          <a className="text-primary hover:underline" href="https://docs.docker.com/engine/install/linux-postinstall/" target="_blank" rel="noreferrer">Linux post-install steps</a>
          {' · '}
          <a className="text-primary hover:underline" href="https://docs.docker.com/engine/security/rootless/" target="_blank" rel="noreferrer">Rootless mode</a>
        </div>
      )}
      {job.data && <StartProgress job={job.data} onCancel={() => cancel.mutate()} cancelling={cancel.isPending} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {startable && plan?.kind === 'run' && (
          <button type="button" className={`${buttonClass} bg-primary text-primary-foreground hover:bg-primary/90`} disabled={running} onClick={() => { setError(null); setJobId(null); start.mutate(); }} data-docker-start-engine>
            <Power className="size-3.5" />{running ? `Starting ${readiness.providerLabel}…` : `Start ${readiness.providerLabel}`}
          </button>
        )}
        <button type="button" className={buttonClass} disabled={refreshing || running} onClick={onChanged}><RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />Check again</button>
      </div>
      {readiness.guidance && <GuidancePanel guidance={readiness.guidance} readiness={readiness} onUse={onUse} />}
    </section>
  );
}
