'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export type StreamEvent = { id: number; type: 'data'; text: string } | { id: number; type: 'exit'; code: number | null; stopped?: boolean; error?: string | null };
export type StreamRequest =
  | { kind: 'logs'; context: string; id: string; tail?: number | 'all'; follow?: boolean }
  | { kind: 'stats'; context: string; id: string }
  | { kind: 'events'; context: string }
  | { kind: 'pull'; context: string; ref: string }
  | { kind: 'build'; context: string; root: string; dockerfile: string; tag: string; buildArgs?: { key: string; value: string }[] }
  | { kind: 'push'; context: string; ref: string; registry: string }
  | { kind: 'compose-build'; context: string; file: string; project?: string; profiles?: string[]; services?: string[] }
  | { kind: 'compose-up'; context: string; file: string; project?: string; profiles?: string[]; services?: string[] }
  | { kind: 'compose-logs'; context: string; file: string; project?: string; profiles?: string[]; service?: string; follow?: boolean };

type Bridge = {
  dockerWorkbench?: (request: Record<string, unknown>) => Promise<{ data: unknown } | { error: string; state?: string }>;
  dockerStream?: (request: Record<string, unknown>) => Promise<{ data: { id: number } } | { error: string }>;
  onDockerStream?: (callback: (event: StreamEvent) => void) => () => void;
  openFolder?: () => Promise<string | null>;
};

export class DockerError extends Error {
  constructor(message: string, readonly state?: string) {
    super(message);
  }
}

function bridge() {
  return (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop;
}

const subscribe = () => () => {};
export function useHasDockerBridge() {
  return useSyncExternalStore(subscribe, () => Boolean(bridge()?.dockerWorkbench), () => false);
}

export async function docker<T>(request: Record<string, unknown>): Promise<T> {
  const call = bridge()?.dockerWorkbench;
  if (!call) throw new DockerError('Open VibeForge Desktop to manage a Docker engine.');
  const result = await call(request);
  if ('error' in result) throw new DockerError(result.error, result.state);
  return result.data as T;
}

export async function chooseFolder() {
  return bridge()?.openFolder?.() ?? null;
}

// Stream events arrive on one channel; route them to the stream that owns each id.
const handlers = new Map<number, (event: StreamEvent) => void>();
const early = new Map<number, StreamEvent[]>();
let unsubscribe: (() => void) | null = null;
function listen() {
  if (unsubscribe || !bridge()?.onDockerStream) return;
  unsubscribe = bridge()!.onDockerStream!((event) => {
    const handler = handlers.get(event.id);
    if (handler) handler(event);
    else {
      // An event can arrive before startStream resolves; hold a few until the owner registers.
      const pending = early.get(event.id) ?? [];
      if (pending.length < 50) pending.push(event);
      early.set(event.id, pending);
    }
  });
}

/** Start a stream and return a stop function. */
export async function startStream(request: StreamRequest, onEvent: (event: StreamEvent) => void) {
  const start = bridge()?.dockerStream;
  if (!start) throw new DockerError('Open VibeForge Desktop to manage a Docker engine.');
  listen();
  const result = await start(request as unknown as Record<string, unknown>);
  if ('error' in result) throw new DockerError(result.error);
  const { id } = result.data;
  handlers.set(id, (event) => {
    if (event.type === 'exit') handlers.delete(id);
    onEvent(event);
  });
  for (const event of early.get(id) ?? []) handlers.get(id)?.(event);
  early.delete(id);
  return () => {
    if (!handlers.has(id)) return;
    handlers.delete(id);
    void start({ action: 'stop', id });
  };
}

const maxLines = 5000;

/** Append streamed text to a bounded line buffer, keeping a partial last line. */
export function appendLines(lines: string[], partial: string, text: string, limit = maxLines) {
  const combined = partial + text;
  const parts = combined.split('\n');
  const rest = parts.pop() ?? '';
  const next = lines.concat(parts.filter((line) => line.length > 0));
  return { lines: next.length > limit ? next.slice(next.length - limit) : next, partial: rest };
}

export function usePageVisible() {
  return useSyncExternalStore(
    (callback) => { document.addEventListener('visibilitychange', callback); return () => document.removeEventListener('visibilitychange', callback); },
    () => document.visibilityState === 'visible',
    () => true,
  );
}

/**
 * Run a line stream while `request` is non-null. The stream stops when the component unmounts or the request changes.
 * Lines are bounded to `limit`.
 */
export function useLineStream(request: StreamRequest | null, limit = maxLines) {
  const [state, setState] = useState<{ lines: string[]; running: boolean; error: string | null; exitCode: number | null }>({ lines: [], running: false, error: null, exitCode: null });
  const partial = useRef('');
  const key = request ? JSON.stringify(request) : '';
  useEffect(() => {
    if (!key) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    partial.current = '';
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new stream starts with an empty buffer.
    setState({ lines: [], running: true, error: null, exitCode: null });
    startStream(JSON.parse(key) as StreamRequest, (event) => {
      if (cancelled) return;
      if (event.type === 'data') {
        setState((current) => {
          const next = appendLines(current.lines, partial.current, event.text, limit);
          partial.current = next.partial;
          return { ...current, lines: next.lines };
        });
      } else {
        setState((current) => ({
          ...current,
          lines: partial.current ? appendLines(current.lines, partial.current, '\n', limit).lines : current.lines,
          running: false, error: event.error ?? null, exitCode: event.code,
        }));
        partial.current = '';
      }
    }).then((stopper) => {
      if (cancelled) stopper(); else stop = stopper;
    }, (error: Error) => {
      if (!cancelled) setState((current) => ({ ...current, running: false, error: error.message }));
    });
    return () => { cancelled = true; stop?.(); };
  }, [key, limit]);
  return state;
}
