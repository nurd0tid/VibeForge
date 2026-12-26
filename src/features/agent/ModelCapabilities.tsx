'use client';

import { useState } from 'react';
import { CircleAlert, Gauge, LoaderCircle, ShieldCheck } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { STATUS_LABELS, type CapabilityStatus } from '@/lib/ai/capabilities';
import type { CapabilityKey } from '@/lib/ai/model-catalog';
import { describeSetting, openAiCompatibleReasoningOverride, reasoningOptions, sameSetting, type ReasoningRequest } from '@/lib/ai/reasoning';
import { modelKey, useModelCapabilities, useModelSettings, type CapabilitiesView, type CapabilityView } from './model-settings';

const statusTone: Record<CapabilityStatus, string> = {
  supported: 'text-emerald-700 dark:text-emerald-400 border-emerald-500/40',
  unsupported: 'text-rose-700 dark:text-rose-300 border-rose-500/40 line-through decoration-rose-400/70',
  'adapter-limitation': 'text-amber-700 dark:text-amber-300 border-amber-500/40',
  'permission-required': 'text-sky-700 dark:text-sky-300 border-sky-500/40',
  unknown: 'text-muted-foreground border-border',
};
const dimensionTone = { yes: 'text-emerald-700 dark:text-emerald-400', no: 'text-rose-700 dark:text-rose-300', unknown: 'text-muted-foreground' } as const;

const compactNumber = (value: number) => value >= 1_000_000 ? `${Math.round(value / 100_000) / 10}M` : value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);

function Dim({ label, value, source }: { label: string; value: string; source: string }) {
  const tone = value === 'yes' || value === 'verified' || value === 'granted' || value === 'not-needed' ? dimensionTone.yes : value === 'no' || value === 'failed' || value === 'required' ? dimensionTone.no : dimensionTone.unknown;
  return <span title={source} className="whitespace-nowrap"><span className="text-muted-foreground">{label}</span> <span className={tone}>{value}</span></span>;
}

/** The full five-dimension table: model, API, adapter, permission, verified, and the combined status. */
export function CapabilityTable({ view }: { view: CapabilitiesView }) {
  return (
    <div className="space-y-2 text-xs">
      <table className="w-full border-collapse" aria-label={`Capabilities of ${view.model}`}>
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="py-1 pr-2 font-medium">Capability</th>
            <th className="py-1 pr-2 font-medium">Status</th>
            <th className="py-1 font-medium">Model · API · Adapter · Permission · Verified</th>
          </tr>
        </thead>
        <tbody>
          {view.capabilities.map((capability) => (
            <tr key={capability.key} data-capability={capability.key} data-status={capability.status} className="border-t border-border/60 align-top">
              <td className="py-1 pr-2">{capability.label}</td>
              <td className="py-1 pr-2"><span className={`rounded border px-1 text-[10px] ${statusTone[capability.status]}`}>{STATUS_LABELS[capability.status]}</span></td>
              <td className="py-1">
                <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                  <Dim label="model" value={capability.model.value} source={capability.model.source} />
                  <Dim label="api" value={capability.api.value} source={capability.api.source} />
                  <Dim label="adapter" value={capability.adapter.value} source={capability.adapter.source} />
                  <Dim label="permission" value={capability.permission.value} source={capability.permission.note} />
                  <Dim label="verified" value={capability.verified.value} source={capability.verified.detail ?? (capability.verified.at ? `Checked ${capability.verified.at}` : 'No real request checked this yet.')} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11px] text-muted-foreground">
        Context window: {view.contextWindow ? `${view.contextWindow.value.toLocaleString('en-US')} tokens (${view.contextWindow.source})` : 'unknown'} ·
        Max output: {view.maxOutputTokens ? `${view.maxOutputTokens.value.toLocaleString('en-US')} tokens (${view.maxOutputTokens.source})` : 'unknown'}
      </p>
      {view.supportedParameters && <p className="text-[11px] text-muted-foreground">Supported parameters ({view.supportedParameters.source}): {view.supportedParameters.values.join(', ') || 'none listed'}</p>}
      <p className="text-[11px] text-muted-foreground">
        API family: {view.family} ({view.protocol}) · Table {view.tableVersion}{view.curatedMatch ? ` · matched ${view.curatedMatch}` : ' · no table entry'} ·
        Metadata: {view.metadata ? (view.metadata.fetched ? view.metadata.source : `not read (${view.metadata.error})`) : 'not exposed by this API'}
      </p>
    </div>
  );
}

/** Media consent for a cloud provider: the user's explicit permission, revocable here. */
export function MediaConsentToggle({ view }: { view: CapabilitiesView }) {
  const allowed = useModelSettings((state) => Boolean(state.mediaConsent[view.providerId]));
  const setConsent = useModelSettings((state) => state.setMediaConsent);
  if (view.local) return <p className="text-[11px] text-muted-foreground">This provider runs on this computer; attachments do not leave it.</p>;
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <input type="checkbox" checked={allowed} onChange={(event) => setConsent(view.providerId, event.target.checked)} />
      Allow sending images and files I attach to {view.providerName}
    </label>
  );
}

/** Optional real-request verification. It discloses that the checks are small billable requests and asks first. */
export function VerifyCapabilitiesButton({ view, size = 'xs' }: { view: CapabilitiesView; size?: 'xs' | 'sm' }) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const record = useModelSettings((state) => state.recordVerification);
  const reasoning = useModelSettings((state) => state.reasoning[modelKey(view.providerId, view.model)]);
  const checks = ['streaming', 'tools', ...(view.byKey.vision.status !== 'unsupported' ? ['vision'] : []), ...(reasoning && reasoning.mode !== 'default' ? ['reasoning'] : [])] as const;
  const run = async () => {
    setRunning(true);
    setMessage('');
    try {
      const response = await fetch('/api/providers/capabilities/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: view.providerId, model: view.model, checks, reasoning, confirmBillable: true }),
      });
      const data = await response.json() as { error?: string; results?: { check: CapabilityKey; ok: boolean; detail: string; at: string; skipped?: boolean }[] };
      if (!response.ok) throw new Error(data.error ?? 'Verification failed.');
      for (const result of data.results ?? []) {
        if (!result.skipped) record(view.providerId, view.model, result.check, { value: result.ok ? 'verified' : 'failed', at: result.at, detail: result.detail });
      }
      setMessage((data.results ?? []).map((result) => `${result.check}: ${result.skipped ? 'skipped' : result.ok ? 'verified' : 'failed'} — ${result.detail}`).join('\n'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setRunning(false);
    }
  };
  return (
    <>
      <Button type="button" size={size} variant="outline" onClick={() => { setMessage(''); setOpen(true); }}><ShieldCheck />Verify capabilities</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!running) setOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify capabilities of {view.model}</DialogTitle>
            <DialogDescription>
              VibeForge will send {checks.length} small request{checks.length === 1 ? '' : 's'} to {view.providerName} ({checks.join(', ')}){checks.includes('vision') ? ', including a 2×2 test image' : ''}.
              The provider may bill these requests. Nothing from your project is sent.
            </DialogDescription>
          </DialogHeader>
          {message && <pre role="status" data-verify-result className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{message}</pre>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={running} onClick={() => setOpen(false)}>{message ? 'Close' : 'Cancel'}</Button>
            <Button type="button" loading={running} onClick={() => void run()}>{!running && <ShieldCheck />}Send {checks.length} billable request{checks.length === 1 ? '' : 's'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Reasoning picker: only the settings this model accepts on this provider, saved per provider and model. */
export function ReasoningPicker({ providerId, view, disabled, className = '' }: { providerId: string; view: CapabilitiesView | undefined; disabled?: boolean; className?: string }) {
  const model = view?.model ?? '';
  const saved = useModelSettings((state) => state.reasoning[modelKey(providerId, model)]);
  const setReasoning = useModelSettings((state) => state.setReasoning);
  const compatibleOverride = view?.family === 'custom';
  const control = view?.reasoningControl ?? (compatibleOverride ? openAiCompatibleReasoningOverride() : null);
  const options = reasoningOptions(control);
  if (!view || options.length < 2) {
    const note = control?.style === 'fixed' ? control.note : 'This model has no reasoning setting VibeForge can send here.';
    return <span className={`whitespace-nowrap text-[11px] text-muted-foreground ${className}`} title={note}>Reasoning: default</span>;
  }
  const current: ReasoningRequest = saved ?? { mode: 'default' };
  const found = options.findIndex((option) => sameSetting(option.setting, stripFormat(current)));
  // A saved setting this model does not accept stays visible (and is refused on send) instead of silently becoming Default.
  const index = found >= 0 ? found : options.length;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${className}`}>
      <label className="sr-only" htmlFor={`reasoning-${providerId}`}>Reasoning</label>
      <select id={`reasoning-${providerId}`} data-reasoning-picker aria-label="Reasoning" disabled={disabled} title={control?.note ?? `Sent as ${control?.style}`}
        className="h-6 max-w-[9.5rem] rounded border border-border bg-background px-1 text-[11px]" value={String(index)}
        onChange={(event) => {
          const next = options[Number(event.target.value)]?.setting;
          if (!next) return;
          setReasoning(providerId, model, control?.style === 'groq' && current.format ? { ...next, format: current.format } : next);
        }}>
        {options.map((option, position) => <option key={option.label} value={position}>{position === 0 ? `Reasoning: ${option.label}` : option.label}</option>)}
        {found < 0 && <option value={options.length} disabled>{describeSetting(current)} (not accepted by this model)</option>}
      </select>
      {control?.style === 'groq' && control.formats && (
        <select aria-label="Reasoning format" disabled={disabled} className="h-6 rounded border border-border bg-background px-1 text-[11px]" value={current.format ?? ''}
          onChange={(event) => setReasoning(providerId, model, { ...stripFormat(current), ...(event.target.value ? { format: event.target.value as 'parsed' } : {}) })}>
          <option value="">format: default</option>
          {control.formats.map((format) => <option key={format} value={format}>{format}</option>)}
        </select>
      )}
    </span>
  );
}

function stripFormat(setting: ReasoningRequest) {
  const copy = { ...setting } as ReasoningRequest;
  delete copy.format;
  return copy;
}

const dotTone: Record<CapabilityStatus, string> = {
  supported: 'bg-emerald-400',
  unsupported: 'bg-transparent ring-1 ring-inset ring-rose-400',
  'adapter-limitation': 'bg-amber-400',
  'permission-required': 'bg-sky-400',
  unknown: 'bg-muted-foreground/50',
};
const chipKeys = ['tools', 'vision', 'files', 'reasoning'] as const;
const chip = 'inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border/70 px-1.5 text-[11px] leading-none text-muted-foreground';

/** One status dot per headline capability; the dot carries the status for tests and the chip's label for people. */
function Dot({ capability }: { capability: CapabilityView }) {
  return <span data-capability-badge={capability.key} data-status={capability.status} aria-hidden className={`size-1.5 shrink-0 rounded-full ${dotTone[capability.status]}`} />;
}

/**
 * One compact chip next to a model picker: a status dot per headline capability (tools, vision, files, reasoning) and
 * how many are supported. It never wraps or grows with the number of capabilities, so it cannot spill over a toolbar.
 * Click it for the five-dimension table, media consent, the reasoning setting and the optional verification.
 */
export function CapabilityBadges({ providerId, model, className = '' }: { providerId: string; model: string; className?: string }) {
  const { view, isPending, error } = useModelCapabilities(providerId || undefined, model || undefined);
  const saved = useModelSettings((state) => state.reasoning[modelKey(providerId, view?.model ?? model)]);
  if (!providerId) return null;
  if (isPending) return <span role="status" aria-label="Checking model capabilities" title="Checking model capabilities" className={`${chip} ${className}`}><LoaderCircle className="size-3 animate-spin" aria-hidden />Model</span>;
  if (error || !view) return <span role="alert" aria-label="Capabilities unavailable" className={`${chip} text-destructive ${className}`} title={error?.message ?? 'Capabilities unavailable'}><CircleAlert className="size-3" aria-hidden />Caps</span>;
  const items = chipKeys.map((key) => view.byKey[key]);
  const supported = items.filter((item) => item.status === 'supported').length;
  const summary = items.map((item) => `${item.label}: ${STATUS_LABELS[item.status]}`).join(', ');
  const extras = [view.contextWindow ? `${compactNumber(view.contextWindow.value)} context` : '', saved && saved.mode !== 'default' ? `reasoning ${describeSetting(saved)}` : ''].filter(Boolean).join(' · ');
  const label = `Capabilities of ${view.model}: ${summary}${extras ? ` · ${extras}` : ''}`;
  return (
    <Popover>
      <PopoverTrigger render={
        <button type="button" data-capability-badges aria-label={label} title={label} className={`${chip} hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${className}`}>
          <Gauge className="size-3" aria-hidden />
          <span className="flex items-center gap-0.5">{items.map((item) => <Dot key={item.key} capability={item} />)}</span>
          <span className="tabular-nums">{supported}/{items.length}</span>
        </button>
      } />
      <PopoverContent side="top" align="start" className="z-[90] w-[30rem] max-w-[calc(100vw-2rem)] space-y-2 p-3">
        <p className="text-sm font-medium">{view.providerName} · {view.model}</p>
        <CapabilityTable view={view} />
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <ReasoningPicker providerId={providerId} view={view} />
          <VerifyCapabilitiesButton view={view} />
        </div>
        <MediaConsentToggle view={view} />
      </PopoverContent>
    </Popover>
  );
}

/** Providers page: the full evidence for a provider's default model, with reasoning, consent and verification. */
export function ProviderCapabilityDetails({ providerId, model }: { providerId: string; model: string }) {
  const { view, isPending, error, refetch, isFetching } = useModelCapabilities(providerId, model || undefined);
  if (isPending) return <p className="text-xs text-muted-foreground">Reading model capabilities…</p>;
  if (error || !view) return <p role="alert" className="text-xs text-destructive">{error?.message ?? 'Capabilities could not be read.'}</p>;
  return (
    <div className="space-y-2" data-provider-capabilities={providerId}>
      <CapabilityTable view={view} />
      <div className="flex flex-wrap items-center gap-2">
        <ReasoningPicker providerId={providerId} view={view} />
        <VerifyCapabilitiesButton view={view} size="sm" />
        <Button type="button" size="sm" variant="outline" loading={isFetching} onClick={() => void refetch()}>Re-read metadata</Button>
      </div>
      <MediaConsentToggle view={view} />
    </div>
  );
}
