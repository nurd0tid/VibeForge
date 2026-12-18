'use client';

// Track F — reusable readiness card. Any workbench can embed <ReadinessCard capability="flutter" /> to show a real,
// on-demand check with guided remediation instead of a dead-end "SDK missing" page.
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleMinus, CircleX, Copy, ExternalLink, FolderOpen,
  LoaderCircle, Play, RefreshCw, Square, SquareTerminal, Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { flutterBridge, flutterRequest } from '@/features/flutter/devices';
import {
  capabilityTitles, stateMeta, type Capability, type ReadinessItem, type ReadinessResult, type ReadinessState,
  type Remediation, type RemediationAction,
} from '@/lib/environment-readiness';
import { environmentRequest, recheckAll, useReadiness } from './client';
import { JobLog, useSetupJob } from './jobs';

const toneStyle = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warn: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  error: 'border-destructive/30 bg-destructive/10 text-destructive',
  muted: 'border-border bg-muted text-muted-foreground',
};

export function StateBadge({ state }: { state: ReadinessState }) {
  const meta = stateMeta[state];
  const Icon = meta.tone === 'ok' ? CircleCheck : meta.tone === 'muted' ? CircleMinus : meta.tone === 'error' ? CircleX : CircleAlert;
  return (
    <span data-state={state} className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${toneStyle[meta.tone]}`}>
      <Icon className="size-3" aria-hidden />{meta.label}
    </span>
  );
}

function CommandRow({ text, description }: { text: string; description?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="space-y-1">
      {description && <div className="text-xs text-muted-foreground">{description}</div>}
      <div className="flex items-start gap-1.5">
        <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-[11px]">{text}</code>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={`Copy command: ${text}`} title={copied ? 'Copied' : 'Copy'}
          onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>
          {copied ? <CircleCheck className="size-3 text-emerald-700 dark:text-emerald-400" /> : <Copy className="size-3" />}
        </Button>
      </div>
    </li>
  );
}

/** Enter or browse for a Flutter SDK root; saved where the Flutter Builder and Devices read it. */
export function SdkPathForm({ onSaved }: { onSaved?: () => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inputId = useId();
  const saved = async (text: string) => {
    setMessage(text);
    await recheckAll(queryClient, ['flutter', 'dart', 'android']);
    onSaved?.();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await environmentRequest<{ root: string; version: string }>({ action: 'set-flutter-sdk', path: value.trim() });
      await saved(`Using Flutter ${result.version} at ${result.root}.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The SDK could not be used.');
    } finally { setBusy(false); }
  };
  const browse = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await flutterRequest<{ changed: boolean }>({ action: 'choose-sdk', scope: 'default', projectRoot: null });
      if (result.changed) await saved('Saved the chosen SDK folder.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The SDK could not be used.');
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-1.5" aria-label="Flutter SDK folder">
      <label htmlFor={inputId} className="text-xs font-medium">Flutter SDK folder</label>
      <div className="flex gap-1.5">
        <input id={inputId} data-setup-sdk-path value={value} onChange={(event) => setValue(event.target.value)} placeholder="/path/to/flutter" spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
        <Button type="submit" size="sm" disabled={busy || !value.trim()} title={value.trim() ? undefined : 'Enter the folder first'}>{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : null}Use this folder</Button>
        {flutterBridge() && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void browse()}><FolderOpen className="size-3.5" />Browse…</Button>}
      </div>
      <p className="text-[11px] text-muted-foreground">The folder that contains <code>bin/flutter</code>. VibeForge verifies it runs before saving.</p>
      {message && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{message}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  );
}

function RemediationPanel({ remediation, capability }: { remediation: Remediation; capability: Capability }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<RemediationAction | null>(null);
  const [showSdk, setShowSdk] = useState(false);
  const job = useSetupJob();
  const act = async (action: RemediationAction) => {
    setMessage(''); setError('');
    try {
      if (action.kind === 'url' && action.link) {
        const { href } = await environmentRequest<{ href: string }>({ action: 'open-url', link: action.link });
        setMessage(`Opened ${href} in your browser.`);
      } else if (action.kind === 'terminal') {
        const { command } = await environmentRequest<{ command: string }>({ action: 'open-terminal', terminal: action.id });
        setMessage(`Terminal opened with: ${command}. Read the prompt, press Return to run it, then choose Re-check here.`);
      } else if (action.kind === 'job') {
        await job.start(action.id);
      } else if (action.kind === 'set-sdk') {
        setShowSdk(true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The action failed.');
    }
  };
  const choose = (action: RemediationAction) => (action.confirm ? setPending(action) : void act(action));
  const icon = (action: RemediationAction) => action.kind === 'url' ? <ExternalLink className="size-3.5" /> : action.kind === 'terminal' ? <SquareTerminal className="size-3.5" />
    : action.kind === 'set-sdk' ? <FolderOpen className="size-3.5" /> : <Play className="size-3.5" />;
  return (
    <div className="space-y-2.5 rounded-md border border-border bg-background p-3 text-sm" data-setup-remediation={capability}>
      <p><span className="font-medium">Why it’s needed: </span>{remediation.why}</p>
      {remediation.commands.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-medium">Command</div>
          <ul className="space-y-1.5">{remediation.commands.map((command) => <CommandRow key={command.text} {...command} />)}</ul>
        </div>
      )}
      {remediation.note && <p className="text-xs text-muted-foreground">{remediation.note}</p>}
      {remediation.actions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {remediation.actions.map((action) => (
            <Button key={action.id} type="button" size="sm" variant={action.kind === 'url' ? 'outline' : 'default'} data-setup-action={action.id}
              disabled={job.running} onClick={() => choose(action)}>{icon(action)}{action.label}</Button>
          ))}
        </div>
      )}
      {showSdk && <SdkPathForm />}
      {job.job && <JobLog job={job.job} label={job.job.key} onCancel={() => void job.cancel()} />}
      {(error || job.error) && <p role="alert" className="text-xs text-destructive">{error || job.error}</p>}
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      <Dialog open={Boolean(pending)} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.label}</DialogTitle>
            <DialogDescription>{pending?.confirm}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>Cancel</Button>
            <Button type="button" data-setup-confirm onClick={() => { const action = pending; setPending(null); if (action) void act(action); }}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmulatorStarter({ avds }: { avds: string[] }) {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const start = async (avd: string) => {
    setBusy(avd); setMessage(''); setError('');
    try {
      const { name } = await flutterRequest<{ name: string }>({ action: 'start-emulator', platform: 'android', target: avd, projectRoot: null });
      setMessage(`${name} is running.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The emulator could not start.');
    } finally { setBusy(''); }
  };
  if (!flutterBridge()) return null;
  return (
    <div className="mt-1.5 space-y-1">
      <div className="flex flex-wrap gap-1.5">{avds.map((avd) => (
        <Button key={avd} type="button" size="xs" variant="outline" disabled={Boolean(busy)} aria-label={`Start emulator ${avd}`} onClick={() => void start(avd)}>
          {busy === avd ? <LoaderCircle className="size-3 animate-spin" /> : <Play className="size-3" />}Start {avd}
        </Button>
      ))}</div>
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function ItemRow({ item, capability }: { item: ReadinessItem; capability: Capability }) {
  const [open, setOpen] = useState(false);
  const fix = item.remediation && item.state !== 'ready';
  return (
    <li className="space-y-1.5 py-2" data-setup-item={item.id} data-state={item.state}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{item.label}</span>
        <StateBadge state={item.state} />
        {!item.required && <span className="text-[11px] text-muted-foreground">optional</span>}
        {item.version && <span className="font-mono text-[11px] text-muted-foreground">{item.version}</span>}
        <span className="flex-1" />
        {fix && (
          <Button type="button" size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Wrench className="size-3" />{open ? 'Hide fix' : 'How to fix'}
          </Button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.detail}</p>
      {item.path && <p className="truncate font-mono text-[11px] text-muted-foreground" title={item.path}>{item.path}</p>}
      {item.id === 'emulator' && item.avds && item.avds.length > 0 && <EmulatorStarter avds={item.avds} />}
      {fix && open && item.remediation && <RemediationPanel remediation={item.remediation} capability={capability} />}
    </li>
  );
}

export type ReadinessCardProps = {
  capability: Capability;
  /** Whether the surrounding workflow needs this tool; optional tools never block. */
  required?: boolean;
  /** Why the surrounding workflow needs it. */
  reason?: string;
  /** Show the fix panel for a non-ready result without a click. */
  defaultOpen?: boolean;
  children?: ReactNode;
};

/** Live readiness of one tool on this computer, with on-demand re-check, cancel and guided remediation. */
export function ReadinessCard({ capability, required = true, reason, defaultOpen = false, children }: ReadinessCardProps) {
  const readiness = useReadiness(capability);
  const [fixOpen, setFixOpen] = useState<boolean | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // A quick check ends before its spinner is seen, so the time of the last one stays.
  const [checkedAt, setCheckedAt] = useState('');
  const titleId = useId();
  const result: ReadinessResult | undefined = readiness.data;
  const checking = readiness.isFetching;
  const blocking = result && result.state !== 'ready' && result.state !== 'not-required';
  const showFix = Boolean(result?.remediation && blocking && (fixOpen ?? defaultOpen));
  return (
    <section aria-labelledby={titleId} aria-busy={checking} data-readiness={capability} data-state={result?.state ?? (checking ? 'checking' : 'unknown')}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <header className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h3 id={titleId} className="text-sm font-semibold">{result?.title ?? capabilityTitles[capability]}</h3>
          {result ? <StateBadge state={result.state} /> : null}
          {checking && <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" role="status"><LoaderCircle className="size-3 animate-spin" />Checking…</span>}
          {checkedAt && !checking && <span role="status" className="text-[11px] text-muted-foreground">Checked at {checkedAt}</span>}
          {!required && <span className="text-[11px] text-muted-foreground">Optional</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {result?.version && <span className="font-mono text-xs text-muted-foreground">{result.version}</span>}
          {checking ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void readiness.cancel()} aria-label={`Cancel ${capabilityTitles[capability]} check`}>
              <Square className="size-3" />Cancel
            </Button>
          ) : (
            <Button type="button" size="xs" variant="outline" onClick={() => void Promise.resolve(readiness.recheck()).then(() => setCheckedAt(new Date().toLocaleTimeString()))} aria-label={`Re-check ${capabilityTitles[capability]}`} data-setup-recheck={capability}>
              <RefreshCw className="size-3" />Re-check
            </Button>
          )}
        </div>
      </header>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      {readiness.error && !checking && <p role="alert" className="text-sm text-destructive">{readiness.error.message}</p>}
      {!result && !checking && !readiness.error && <p className="text-sm text-muted-foreground">Not checked yet.</p>}
      {result && (
        <>
          <p className="whitespace-pre-wrap text-sm" data-setup-summary>{result.summary}</p>
          {result.path && <p className="truncate font-mono text-[11px] text-muted-foreground" title={result.path}>{result.path}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {blocking && result.remediation && (
              <Button type="button" size="sm" variant={showFix ? 'secondary' : 'default'} aria-expanded={showFix} data-setup-fix={capability} onClick={() => setFixOpen(!showFix)}>
                <Wrench className="size-3.5" />{showFix ? 'Hide fix' : 'How to fix'}
              </Button>
            )}
            {(result.items.length > 0 || result.details.length > 0) && (
              <Button type="button" size="sm" variant="ghost" aria-expanded={detailsOpen} data-setup-details={capability} onClick={() => setDetailsOpen(!detailsOpen)}>
                {detailsOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}Details
              </Button>
            )}
            <span className="flex-1" />
            <span className="text-[11px] text-muted-foreground" title={result.checkedAt}>Checked {new Date(result.checkedAt).toLocaleTimeString()} · {result.durationMs} ms</span>
          </div>
          {showFix && result.remediation && <RemediationPanel remediation={result.remediation} capability={capability} />}
          {detailsOpen && (
            <div className="space-y-2">
              {result.items.length > 0 && <ul className="divide-y divide-border">{result.items.map((item) => <ItemRow key={item.id} item={item} capability={capability} />)}</ul>}
              {result.details.length > 0 && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {result.details.map((detail, index) => (
                    <div key={`${detail.label}-${index}`} className="contents">
                      <dt className="text-muted-foreground">{detail.label}</dt>
                      <dd className="min-w-0 break-all font-mono">{detail.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
        </>
      )}
      {children}
    </section>
  );
}
