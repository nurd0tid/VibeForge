'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Cloud, GitBranch, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { gitRequest, query } from './api';

type Branch = { name: string; remote: boolean; current: boolean; upstream: string; hash: string; date: string; subject: string };

/**
 * Branch quick pick: filter, switch to a local or remote branch, or create a new branch (from the current one or a
 * chosen ref) and switch to it. Git's own error (for example a checkout that would overwrite changes) is shown as is.
 */
export function GitBranchPicker({ projectPath, current, onClose, onChanged, placement = 'above' }: {
  projectPath: string; current: string; onClose: () => void; onChanged: () => void;
  /** Above the anchor (status bar) or below it (a panel header). */
  placement?: 'above' | 'below';
}) {
  const [filter, setFilter] = useState('');
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [from, setFrom] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    gitRequest<{ branches: Branch[] }>(query('branches', { path: projectPath }), { signal: controller.signal })
      .then((data) => setBranches(data.branches))
      .catch((failure: Error) => { if (!controller.signal.aborted) { setBranches([]); setError(failure.message); } });
    return () => controller.abort();
  }, [projectPath]);

  useEffect(() => {
    input.current?.focus();
    const away = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) onClose(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [onClose]);

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (branches ?? []).filter((branch) => !needle || branch.name.toLowerCase().includes(needle));
  }, [branches, filter]);

  async function act(action: 'create' | 'switch', name: string) {
    if (busy || !name.trim()) return;
    if (action === 'switch' && name === current) { onClose(); return; }
    setBusy(true);
    setError('');
    try {
      await gitRequest(`/api/workspace/git/branches`, { method: 'POST', body: { path: projectPath, action, name: name.trim(), from: action === 'create' ? from.trim() || undefined : undefined } });
      const target = action === 'switch' && name.includes('/') && shown.find((branch) => branch.name === name)?.remote ? name.slice(name.indexOf('/') + 1) : name.trim();
      toast.success(action === 'create' ? `Created and switched to ${target}` : `On ${target}`);
      onChanged();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Git could not change the branch.');
    } finally { setBusy(false); }
  }

  const local = shown.filter((branch) => !branch.remote);
  const remote = shown.filter((branch) => branch.remote);
  const row = (branch: Branch) => (
    <button key={`${branch.remote ? 'r' : 'l'}:${branch.name}`} type="button" data-git-branch={branch.name} disabled={busy}
      onClick={() => void act('switch', branch.name)} title={branch.subject || branch.name}
      className="flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-ws-ink/10 disabled:opacity-50">
      {branch.remote ? <Cloud className="size-3.5 shrink-0 text-[var(--ws-a3a3a3)]" /> : <GitBranch className="size-3.5 shrink-0 text-[var(--ws-a3a3a3)]" />}
      <span className={`min-w-0 flex-1 truncate ${branch.current ? 'text-ws-ink' : 'text-[var(--ws-c8c8c8)]'}`}>{branch.name}</span>
      {branch.current ? <Check className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-label="Current branch" /> : <span className="shrink-0 text-[10px] text-[var(--ws-8a8a8a)]">{branch.hash} · {branch.date}</span>}
    </button>
  );

  return (
    <div ref={root} role="dialog" aria-label="Switch branch" data-git-branch-picker
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
      className={`absolute ${placement === 'above' ? 'bottom-6' : 'top-full mt-1'} left-1 z-50 flex max-h-80 w-80 flex-col overflow-hidden rounded-md border border-black/20 bg-[var(--ws-1c1c1c)] text-[var(--ws-e8e8e8)] shadow-xl`}>
      <form className="border-b border-ws-ink/10 p-1.5" onSubmit={(event) => {
        event.preventDefault();
        if (creating) void act('create', filter);
        else if (shown.length === 1) void act('switch', shown[0].name);
      }}>
        <input ref={input} value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={creating ? 'New branch name' : 'Filter branches'}
          placeholder={creating ? 'New branch name (Enter to create)' : 'Select a branch or create one'}
          className="w-full rounded border border-ws-ink/10 bg-[var(--ws-242424)] px-2 py-1 text-[12px] outline-none focus:border-sky-400/60" />
        {creating && (
          <input value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Create from" placeholder={`From ${current || 'HEAD'} (or a branch, tag or commit)`}
            className="mt-1 w-full rounded border border-ws-ink/10 bg-[var(--ws-242424)] px-2 py-1 text-[12px] outline-none focus:border-sky-400/60" />
        )}
        {creating && <button type="submit" data-git-action="confirm-create-branch" disabled={busy || !filter.trim()} title={filter.trim() ? undefined : 'Enter a branch name first'} className="mt-1 w-full rounded bg-sky-700 px-2 py-1 text-[12px] text-white disabled:opacity-40">Create branch</button>}
      </form>
      {error && <p role="alert" className="whitespace-pre-wrap border-b border-ws-ink/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {!creating && (
          <button type="button" data-git-action="create-branch" disabled={busy} onClick={() => { setCreating(true); setError(''); input.current?.focus(); }}
            className="flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-ws-ink/10">
            <Plus className="size-3.5" /> Create new branch…
          </button>
        )}
        {branches === null && <p className="flex items-center gap-2 px-3 py-1 text-[12px] text-[var(--ws-a3a3a3)]"><Loader2 className="size-3 animate-spin" />Loading branches…</p>}
        {!creating && local.length > 0 && <p className="px-3 pt-1 text-[10px] uppercase tracking-wide text-[var(--ws-8a8a8a)]">Branches</p>}
        {!creating && local.map(row)}
        {!creating && remote.length > 0 && <p className="px-3 pt-1 text-[10px] uppercase tracking-wide text-[var(--ws-8a8a8a)]">Remote branches</p>}
        {!creating && remote.map(row)}
        {!creating && branches !== null && !shown.length && <p className="px-3 py-1 text-[12px] text-[var(--ws-a3a3a3)]">No branch matches.</p>}
      </div>
    </div>
  );
}
