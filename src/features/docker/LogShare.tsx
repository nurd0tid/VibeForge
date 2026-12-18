'use client';

import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { ChatAttachment } from '@/lib/ai/attachments';
import { useAttachmentHandoff } from '@/features/agent/attachments-client';
import { useAgentDock } from '@/features/agent/store';
import { docker } from './client';
import { buttonClass, inputClass, useConfirm } from './ui';

type Excerpt = {
  container: { id: string; name: string; image: string };
  text: string; lines: number; matched: number; read: number; truncated: boolean; bytes: number;
  redactions: Record<string, number>; tail: number; filter: string; since: string | null;
};

/**
 * XWB-0004: choose a log selection, review exactly what would be shared (secrets already redacted in the main process,
 * capped at 64 KB), then attach it to the Docker agent's message draft. Nothing is sent to a provider until the user
 * presses Send in the agent panel, where the chosen provider and model are shown.
 */
export function LogShare({ context, containerId, name }: { context: string; containerId: string; name: string }) {
  const confirm = useConfirm();
  const [tail, setTail] = useState(500);
  const [filter, setFilter] = useState('');
  const [since, setSince] = useState('');
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  async function prepare() {
    setBusy(true); setMessage(null); setExcerpt(null);
    try { setExcerpt(await docker<Excerpt>({ action: 'log-excerpt', context, id: containerId, tail, filter, since: since || undefined })); }
    catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(false); }
  }

  async function attach() {
    if (!excerpt) return;
    const redacted = Object.entries(excerpt.redactions).map(([kind, count]) => `${count} × ${kind}`).join(', ') || 'nothing matched the secret patterns';
    const answer = await confirm({
      title: 'Attach these logs to the agent message?', context,
      resources: [`${excerpt.container.name}: ${excerpt.lines} lines, ${Math.ceil(excerpt.bytes / 1024)} KB${excerpt.truncated ? ' (newest lines only)' : ''}`, `Redacted: ${redacted}`],
      description: 'The reviewed excerpt is added to the Docker agent draft. It is sent to the provider and model shown in the agent panel only when you press Send, and you can remove it before that.',
      confirmLabel: 'Attach to message', destructive: false,
    });
    if (!answer.confirmed) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const header = `# Container ${excerpt.container.name} (${excerpt.container.image}), context ${context}\n# Last ${excerpt.tail} lines${excerpt.since ? ` within ${excerpt.since}` : ''}${excerpt.filter ? `, lines containing "${excerpt.filter}"` : ''}; secrets redacted by VibeForge.\n`;
    const text = `${header}${excerpt.text}\n`;
    const attachment: ChatAttachment = {
      id: crypto.randomUUID(), kind: 'text', name: `${excerpt.container.name.replace(/[^A-Za-z0-9_.-]+/g, '-')}-logs-${stamp}.log`,
      mimeType: 'text/plain', size: new TextEncoder().encode(text).length, text, source: 'paste',
    };
    useAttachmentHandoff.getState().offer('docker', attachment);
    useAgentDock.getState().setOpen(true);
    setExcerpt(null);
    setMessage({ tone: 'ok', text: `Attached ${attachment.name} to the Docker agent draft. Write your question and press Send, or remove the attachment.` });
  }

  return (
    <details className="shrink-0 rounded-md border border-border p-2 text-xs" data-docker-log-share>
      <summary className="cursor-pointer text-muted-foreground"><Sparkles className="mr-1 inline size-3.5" />Ask the agent about these logs…</summary>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void prepare(); }}>
        <label>Last lines<select aria-label="Log lines to share" className={`${inputClass} block h-7 text-xs`} value={tail} onChange={(event) => setTail(Number(event.target.value))}>
          {[100, 500, 2000, 5000].map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label>Within<select aria-label="Log time window" className={`${inputClass} block h-7 text-xs`} value={since} onChange={(event) => setSince(event.target.value)}>
          <option value="">Any time</option><option value="15m">15 minutes</option><option value="1h">1 hour</option><option value="24h">24 hours</option>
        </select></label>
        <label>Only lines containing<input aria-label="Log line filter" className={`${inputClass} block h-7 w-44 text-xs`} placeholder="error" value={filter} maxLength={200} onChange={(event) => setFilter(event.target.value)} /></label>
        <button type="submit" className={buttonClass} disabled={busy}>{busy ? 'Reading…' : 'Review excerpt'}</button>
      </form>
      {excerpt && (
        <div className="mt-2 space-y-1" data-docker-log-excerpt>
          <p className="text-muted-foreground">
            {excerpt.lines} of {excerpt.matched} matching lines ({excerpt.read} read), {Math.ceil(excerpt.bytes / 1024)} KB{excerpt.truncated ? ', trimmed to the newest 64 KB' : ''}.
            {' '}Redacted: <span data-docker-log-redactions>{Object.entries(excerpt.redactions).map(([kind, count]) => `${count} × ${kind}`).join(', ') || 'none found'}</span>.
          </p>
          <pre aria-label={`Log excerpt from ${name}`} className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px]">{excerpt.text || '(no matching lines)'}</pre>
          <div className="flex gap-2">
            <button type="button" className={buttonClass} disabled={!excerpt.text} title={excerpt.text ? undefined : 'There are no log lines to attach'} onClick={() => void attach()}>Attach to agent message…</button>
            <button type="button" className={buttonClass} onClick={() => setExcerpt(null)}>Discard</button>
          </div>
        </div>
      )}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-1 ${message.tone === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{message.text}</p>}
    </details>
  );
}
