'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export const buttonClass = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-ring';
export const dangerButtonClass = `${buttonClass} text-destructive hover:bg-destructive/10`;
export const inputClass = 'w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-2 focus-visible:outline-ring';

export type ConfirmRequest = {
  title: string;
  /** The exact Docker context the action targets. */
  context: string;
  /** Exact resource names the action affects. */
  resources: string[];
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  /** Optional opt-in, e.g. "Also remove named volumes". Its value is returned. */
  option?: string;
};

type Pending = ConfirmRequest & { resolve: (result: { confirmed: boolean; option: boolean }) => void };
const ConfirmContext = createContext<((request: ConfirmRequest) => Promise<{ confirmed: boolean; option: boolean }>) | null>(null);

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm must be used inside DockerConfirmProvider.');
  return confirm;
}

export function DockerConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [option, setOption] = useState(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const confirm = useCallback((request: ConfirmRequest) => new Promise<{ confirmed: boolean; option: boolean }>((resolve) => {
    setOption(false);
    setPending({ ...request, resolve });
  }), []);
  const finish = (confirmed: boolean) => {
    pending?.resolve({ confirmed, option: confirmed && option });
    setPending(null);
  };
  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); pending.resolve({ confirmed: false, option: false }); setPending(null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pending]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4" onMouseDown={() => finish(false)}>
          <div
            role="alertdialog" aria-modal="true" aria-labelledby="docker-confirm-title" aria-describedby="docker-confirm-text"
            data-docker-confirm
            className="w-full max-w-md rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="docker-confirm-title" className="text-sm font-semibold">{pending.title}</h2>
            <div id="docker-confirm-text" className="mt-2 space-y-2 text-sm text-muted-foreground">
              <p>{pending.description}</p>
              <p>Context: <strong className="font-mono text-foreground">{pending.context}</strong></p>
              <ul className="max-h-40 overflow-y-auto rounded-md border border-border bg-muted/30 p-2 font-mono text-xs text-foreground">
                {pending.resources.map((name) => <li key={name} className="break-all">{name}</li>)}
              </ul>
            </div>
            {pending.option && (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option} onChange={(event) => setOption(event.target.checked)} />{pending.option}
              </label>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={buttonClass} autoFocus onClick={() => finish(false)}>Cancel</button>
              <button
                ref={confirmButton} type="button" data-docker-confirm-accept
                className={pending.destructive === false ? `${buttonClass} bg-primary text-primary-foreground hover:bg-primary/90` : 'inline-flex items-center rounded-md bg-destructive px-2.5 py-1.5 text-xs text-white hover:bg-destructive/90'}
                onClick={() => finish(true)}
              >
                {pending.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'success'; children: ReactNode }) {
  const color = tone === 'error' ? 'text-destructive' : tone === 'success' ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground';
  return <p role={tone === 'error' ? 'alert' : 'status'} className={`px-4 py-2 text-xs ${color}`}>{children}</p>;
}

/** Filterable, bounded log viewer with follow-to-bottom. */
export function LogView({ lines, running, error, label, emptyText = 'No output yet.' }: { lines: string[]; running: boolean; error: string | null; label: string; emptyText?: string }) {
  const [search, setSearch] = useState('');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLPreElement>(null);
  const needle = search.trim().toLowerCase();
  const shown = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown.length, follow]);
  return (
    <div className="flex min-h-60 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <input aria-label={`Search ${label}`} placeholder="Search output" className={`${inputClass} h-7 text-xs`} value={search} onChange={(event) => setSearch(event.target.value)} />
        <label className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} />Follow
        </label>
      </div>
      <p className="text-[11px] text-muted-foreground" aria-live="polite">
        {running ? 'Streaming' : 'Stopped'} · {needle ? `${shown.length} of ${lines.length} lines match` : `${lines.length} lines (newest 5,000 kept)`}
      </p>
      {error && <p role="alert" className="whitespace-pre-wrap text-xs text-destructive">{error}</p>}
      <pre ref={box} aria-label={label} data-docker-log className="min-h-40 flex-1 overflow-auto rounded-md border border-border bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
        {shown.length ? shown.join('\n') : emptyText}
      </pre>
    </div>
  );
}
