'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Info, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/api-workbench-model';
import type { SocketEvent, SocketPoll } from './client';
import { inputClass } from './fields';

export const maxSocketLog = 500;
export type SocketView = {
  connId: string; status: SocketPoll['state']; events: SocketEvent[]; error: string;
  closeCode: number | null; closeReason: string; wasClean: boolean; protocol: string; dropped: number;
};

const statusLabel: Record<SocketView['status'], string> = { connecting: 'Connecting…', open: 'Connected', closing: 'Closing…', closed: 'Disconnected' };
const statusColor: Record<SocketView['status'], string> = {
  connecting: 'text-amber-700 dark:text-amber-400', open: 'text-emerald-700 dark:text-emerald-400', closing: 'text-amber-700 dark:text-amber-400', closed: 'text-muted-foreground',
};

function time(at: number) {
  const date = new Date(at);
  return `${date.toLocaleTimeString([], { hour12: false })}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}

/** The live, bounded message log of a WebSocket connection with its status, close code and errors. */
export function WebSocketPanel({ state, onClear }: { state?: SocketView; onClear: () => void }) {
  const [filter, setFilter] = useState('');
  const [direction, setDirection] = useState<'all' | 'sent' | 'received'>('all');
  const log = useRef<HTMLDivElement>(null);
  const events = useMemo(() => (state?.events ?? []).filter((event) => (direction === 'all' || event.direction === direction)
    && (!filter || event.data.toLowerCase().includes(filter.toLowerCase()))), [state?.events, direction, filter]);
  const last = state?.events.at(-1)?.seq;
  // Follow new messages by scrolling only the log itself (never its ancestors).
  useEffect(() => { const element = log.current; if (element) element.scrollTop = element.scrollHeight; }, [last]);

  if (!state) return <p className="p-3 text-sm text-muted-foreground">Connect to open the WebSocket. Messages you send and receive appear here.</p>;
  const counts = { sent: state.events.filter((event) => event.direction === 'sent').length, received: state.events.filter((event) => event.direction === 'received').length };
  return (
    <section aria-label="WebSocket messages" className="flex size-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2 font-mono text-xs">
        <span className={`font-semibold ${statusColor[state.status]}`} data-socket-status={state.status}>{statusLabel[state.status]}</span>
        {state.protocol && <span className="text-muted-foreground" data-socket-protocol={state.protocol}>Subprotocol {state.protocol}</span>}
        {state.status === 'closed' && state.closeCode !== null && (
          <span data-socket-close={state.closeCode} className={state.closeCode === 1000 || state.closeCode === 1005 ? 'text-muted-foreground' : 'text-destructive'}>
            Close code {state.closeCode}{state.closeReason ? ` · ${state.closeReason}` : ''}{state.wasClean ? '' : ' · not clean'}
          </span>
        )}
        <span className="text-muted-foreground">{counts.sent} sent · {counts.received} received</span>
        {state.dropped > 0 && <span className="text-amber-700 dark:text-amber-400">Oldest {state.dropped} messages dropped (log keeps {maxSocketLog})</span>}
      </div>
      {state.error && <p role="alert" data-socket-error className="border-b px-3 py-1.5 text-xs text-destructive">{state.error}</p>}
      <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1">
        <select className={`${inputClass} h-7 text-xs`} aria-label="Message direction" value={direction} onChange={(event) => setDirection(event.target.value as typeof direction)}>
          <option value="all">All messages</option><option value="sent">Sent</option><option value="received">Received</option>
        </select>
        <input className={`${inputClass} h-7 w-40 text-xs`} aria-label="Filter messages" placeholder="Filter messages" value={filter} onChange={(event) => setFilter(event.target.value)} />
        <Button type="button" size="sm" variant="ghost" className="ml-auto" disabled={!state.events.length} title={state.events.length ? undefined : 'There are no messages'} onClick={onClear}><Trash2 className="size-3.5" /> Clear</Button>
      </div>
      <div ref={log} className="min-h-0 flex-1 overflow-auto p-2" data-socket-log={state.events.length}>
        {events.length === 0 && <p className="p-1 text-xs text-muted-foreground">{state.events.length ? 'No messages match the filter.' : 'No messages yet.'}</p>}
        <ol className="grid gap-1">
          {events.map((event) => (
            <li key={event.seq} data-socket-message={event.direction} data-socket-kind={event.kind}
              className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 rounded px-2 py-1 text-xs ${event.direction === 'sent' ? 'bg-sky-500/10' : event.direction === 'received' ? 'bg-emerald-500/10' : 'bg-muted/40'}`}>
              {event.direction === 'sent' ? <ArrowUpRight className="mt-0.5 size-3.5 text-sky-700 dark:text-sky-400" aria-label="Sent" />
                : event.direction === 'received' ? <ArrowDownLeft className="mt-0.5 size-3.5 text-emerald-700 dark:text-emerald-400" aria-label="Received" />
                  : event.kind === 'error' ? <TriangleAlert className="mt-0.5 size-3.5 text-destructive" aria-label="Error" /> : <Info className="mt-0.5 size-3.5 text-muted-foreground" aria-label="Connection event" />}
              <pre className={`whitespace-pre-wrap break-all font-mono ${event.kind === 'error' ? 'text-destructive' : ''}`}>
                {event.kind === 'binary' ? `Binary: ${event.data}${event.truncated ? ' …' : ''}` : event.data}{event.kind === 'text' && event.truncated ? ' … (truncated)' : ''}
              </pre>
              <span className="text-right font-mono text-[10px] text-muted-foreground">
                {time(event.at)}{typeof event.bytes === 'number' ? <><br />{formatBytes(event.bytes)}</> : null}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
