'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, FileCode, ArchiveRestore, FileWarning, GitCommit, Minus, Plus, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { confirmDelete } from '@/lib/confirm-delete';
import { CONFLICT_STATUSES, type GitChange, type GitGraphRow } from '@/lib/git-parse';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { GitHistory } from './GitHistory';
import { GitBranchPicker } from './git/GitBranchPicker';
import { FileHistoryPanel, type HistoryDiff } from './git/FileHistoryPanel';
import { MergeConflictView } from './git/MergeConflictView';

type Section = 'staged' | 'modified' | 'untracked';
type Status = { isRepo: boolean; branch: string; remote?: string; changes: GitChange[]; error?: string; ahead?: number; behind?: number };
type Stash = { hash: string; message: string; date: string; files: string[] };
type Action = 'pull' | 'push' | 'sync' | 'commit' | 'stage' | 'unstage' | 'stage-all' | 'unstage-all' | 'discard-all';

function Fold({ label, count, open, toggle, actions, children }: { label: string; count?: number; open: boolean; toggle: () => void; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-ws-ink/10">
      <div className="flex items-center hover:bg-ws-ink/5">
        <button type="button" aria-expanded={open} onClick={toggle} className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-left text-xs text-[var(--ws-d4d4d4)]">
          <ChevronRight className={`size-3.5 shrink-0 ${open ? 'rotate-90' : ''}`} />
          <span className="truncate">{label}</span>
          {count !== undefined && <span className="ml-auto rounded bg-ws-ink/10 px-1.5 text-[10px]">{count}</span>}
        </button>
        {actions && <div className="flex shrink-0 items-center pr-1">{actions}</div>}
      </div>
      {open && children}
    </section>
  );
}

const labels = { staged: 'Staged Changes', modified: 'Changes', untracked: 'Untracked' } as const;
const sections = Object.keys(labels) as Section[];

export function GitSourceControl({ projectPath, defaultBranch, onOpenChange, onDiscard, onOpenConflict, activeFile, onOpenHistoryDiff }: {
  projectPath: string; defaultBranch: string; onOpenChange: (file: string, section: Section, originalFile?: string) => void;
  onDiscard: (files: string[]) => void;
  /** Opens a conflicted file (repository-relative path) in a resolver; without it the resolver opens in a dialog here. */
  onOpenConflict?: (file: string) => void;
  /** The active editor file (absolute); with onOpenHistoryDiff it adds a File History section. */
  activeFile?: string | null;
  onOpenHistoryDiff?: (change: HistoryDiff) => void;
}) {
  const [commitMessage, setCommitMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [includeUntracked, setIncludeUntracked] = useState(false);
  const [open, setOpen] = useState({ merge: true, staged: true, modified: true, untracked: true, graph: false, stashes: false, history: false });
  const [amend, setAmend] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [branchPicker, setBranchPicker] = useState(false);
  const [conflictFile, setConflictFile] = useState<string | null>(null);
  const [limits, setLimits] = useState({ staged: 75, modified: 75, untracked: 75 });
  const client = useQueryClient();
  const status = useQuery<Status>({
    queryKey: ['git-status', projectPath], enabled: Boolean(projectPath), staleTime: 10000,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/workspace/git/status?path=${encodeURIComponent(projectPath)}`, { signal });
      if (!res.ok) throw new Error('Could not read Git status.');
      return res.json();
    },
  });
  const graph = useQuery<{ rows: GitGraphRow[] }>({
    queryKey: ['git-graph', projectPath], enabled: Boolean(open.graph && status.data?.isRepo), staleTime: 30000,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/workspace/git/status?view=graph&path=${encodeURIComponent(projectPath)}`, { signal });
      if (!res.ok) throw new Error('Could not read Git history.');
      return res.json();
    },
  });
  const stashes = useQuery<{ stashes: Stash[] }>({
    queryKey: ['git-stashes', projectPath], enabled: Boolean(open.stashes && status.data?.isRepo), staleTime: 10000,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/workspace/git/status?view=stashes&path=${encodeURIComponent(projectPath)}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not read the stashes.');
      return data;
    },
  });
  const grouped = useMemo(() => {
    const changes: Record<Section | 'merge', GitChange[]> = { merge: [], staged: [], modified: [], untracked: [] };
    for (const item of status.data?.changes || []) {
      if (CONFLICT_STATUSES.has(item.status)) changes.merge.push(item);
      else if (item.status === '??') changes.untracked.push(item);
      else {
        if (item.status[0] !== ' ') changes.staged.push(item);
        if (item.status[1] !== ' ') changes.modified.push(item);
      }
    }
    return changes;
  }, [status.data?.changes]);

  async function run(action: Action, file?: string) {
    if (busy || !projectPath || (action === 'commit' && !commitMessage.trim())) return;
    if (action === 'commit') setCommitError('');
    const discarded = [...grouped.modified, ...(includeUntracked ? grouped.untracked : [])].map((entry) => entry.file);
    if (action === 'discard-all' && useWorkspaceStore.getState().openFiles.some((entry) => entry.isDirty && discarded.some((name) => entry.path === `${projectPath}/${name}`))) {
      toast.error('Save or close files with unsaved editor changes before discarding.');
      return;
    }
    setBusy(true);
    try {
      const send = (rewritePushed?: boolean) => fetch('/api/workspace/git/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
        body: JSON.stringify({ action, path: projectPath, file, confirmed: discardOpen, includeUntracked, message: action === 'commit' ? commitMessage.trim() : undefined, amend: action === 'commit' ? amend : undefined, rewritePushed }),
      });
      let response = await send();
      let data = await response.json();
      if (response.status === 409 && data.pushedTo) {
        const { isConfirmed } = await confirmDelete('Amend a pushed commit?', `The last commit is already on ${data.pushedTo}. Amending replaces it here only: to update ${data.pushedTo} you will need a force push, and others who have the old commit must reset theirs.`, 'Amend anyway');
        if (!isConfirmed) return;
        response = await send(true);
        data = await response.json();
      }
      if (!response.ok) throw new Error(data.error || 'Git action failed.');
      if (action === 'commit') { setCommitMessage(''); setAmend(false); }
      if (action === 'discard-all') { setDiscardOpen(false); onDiscard(discarded); }
      await Promise.all([
        client.invalidateQueries({ queryKey: ['git-status', projectPath] }),
        client.invalidateQueries({ queryKey: ['git-graph', projectPath] }),
        client.invalidateQueries({ queryKey: ['git-file-diff', projectPath] }),
        client.invalidateQueries({ queryKey: ['git-stashes', projectPath] }),
      ]);
      toast.success(action === 'discard-all' ? 'Working changes saved to a stash. Apply it under Stashes to get them back.'
        : action === 'commit' ? (data.smart ? 'Committed all changes (nothing was staged)' : 'Committed the staged changes')
        : `Git ${action.replaceAll('-', ' ')} completed`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Git action failed.';
      if (action === 'commit') setCommitError(message);
      toast.error(action === 'commit' ? 'Commit failed' : message, action === 'commit' ? { description: message.slice(0, 300) } : undefined);
    } finally { setBusy(false); }
  }

  async function runStash(action: 'stash-apply' | 'stash-drop', stash: Stash) {
    if (busy) return;
    if (action === 'stash-apply' && useWorkspaceStore.getState().openFiles.some((entry) => entry.isDirty && stash.files.some((name) => entry.path === `${projectPath}/${name}`))) {
      toast.error('Save or close the files of this stash that have unsaved editor changes before applying it.');
      return;
    }
    if (action === 'stash-drop' && !(await confirmDelete('Delete this stash?', `“${stash.message}” and the changes it holds in ${stash.files.length} ${stash.files.length === 1 ? 'file' : 'files'} will be deleted. This cannot be undone.`)).isConfirmed) return;
    setBusy(true);
    try {
      const response = await fetch('/api/workspace/git/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
        body: JSON.stringify({ action, path: projectPath, stash: stash.hash, confirmed: action === 'stash-drop' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Git action failed.');
      if (action === 'stash-drop') toast.success('Stash deleted');
      else {
        onDiscard(stash.files); // Reloads the tree and those of these files that are open.
        if (data.conflicts?.length) toast.warning(`Applied with conflicts in ${data.conflicts.length} ${data.conflicts.length === 1 ? 'file' : 'files'}. Resolve them under Merge Changes; the stash is kept.`);
        else toast.success('Stash applied. It stays in the list until you delete it.');
      }
    } catch (error) {
      toast.error(action === 'stash-apply' ? 'The stash was not applied' : 'The stash was not deleted', { description: (error instanceof Error ? error.message : '').slice(0, 300) });
    } finally {
      await refresh();
      void client.invalidateQueries({ queryKey: ['git-file-diff', projectPath] });
      setBusy(false);
    }
  }

  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['git-stashes', projectPath] }),
    client.invalidateQueries({ queryKey: ['git-status', projectPath] }),
    client.invalidateQueries({ queryKey: ['git-graph', projectPath] }),
  ]);
  const openConflict = (file: string) => { if (onOpenConflict) onOpenConflict(file); else setConflictFile(file); };
  const info = status.data;
  const error = status.error?.message || info?.error;
  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--ws-161616)]">
      <header className="flex h-9 shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ws-d4d4d4)]">Source Control</span>
        <div className="flex gap-1 text-[var(--ws-a3a3a3)]">
          {([{ label: 'Pull', icon: ArrowDown, action: 'pull' }, { label: 'Push', icon: ArrowUp, action: 'push' }, { label: 'Sync', icon: ArrowUpDown, action: 'sync' }] as const).map(({ label, icon: Icon, action }) => (
            <button key={action} type="button" aria-label={label} disabled={busy || !info?.isRepo} title={info?.isRepo ? (label) : `${label}: this folder is not a Git repository`} onClick={() => void run(action)} className="rounded p-0.5 hover:bg-ws-ink/10 disabled:opacity-35"><Icon className="size-3.5" /></button>
          ))}
          <button type="button" title="Refresh Git" onClick={() => { void status.refetch(); if (open.graph) void graph.refetch(); if (open.stashes) void stashes.refetch(); }} className="rounded p-0.5 hover:bg-ws-ink/10"><RefreshCw className={`size-3.5 ${status.isFetching ? 'animate-spin' : ''}`} /></button>
        </div>
      </header>
      {info?.isRepo && (
        <div className="space-y-2 border-b border-ws-ink/10 p-2">
          <div className="relative">
            <button type="button" title="Switch or create a branch" aria-expanded={branchPicker} data-git-action="open-branches" onClick={() => setBranchPicker((value) => !value)}
              className="flex max-w-full items-center gap-1 truncate rounded px-1 text-xs text-[var(--ws-d4d4d4)] hover:bg-ws-ink/10">
              <span className="truncate">{info.branch || defaultBranch}</span><ChevronDown className="size-3 shrink-0" /><span className="shrink-0 text-[var(--ws-a3a3a3)]">↑{info.ahead || 0} ↓{info.behind || 0}</span>
            </button>
            {branchPicker && <GitBranchPicker projectPath={projectPath} current={info.branch} placement="below" onClose={() => setBranchPicker(false)} onChanged={() => { void refresh(); }} />}
          </div>
          <div className="flex gap-1">
            <input value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void run('commit'); }}
              placeholder="Commit message" className="min-w-0 flex-1 rounded border border-ws-ink/10 bg-[var(--ws-242424)] px-2 py-1.5 text-xs outline-none focus:border-sky-400/60" />
            <button type="button" aria-label="Commit" disabled={busy || !commitMessage.trim()} title={commitMessage.trim() ? (grouped.staged.length ? 'Commit staged changes' : 'Commit all changes') : 'Enter a commit message first'} onClick={() => void run('commit')} className="rounded bg-ws-ink/10 px-2 text-xs hover:bg-ws-ink/20 disabled:opacity-40"><GitCommit className="size-4" /></button>
          </div>
          <label className="flex items-center gap-1.5 px-1 text-[11px] text-[var(--ws-a3a3a3)]"><input type="checkbox" checked={amend} onChange={(event) => setAmend(event.target.checked)} />Amend last commit</label>
          {commitError && <p role="alert" data-git-commit-error className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-rose-500/10 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300">{commitError}</p>}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {status.isLoading && <p className="p-3 text-xs text-[var(--ws-a3a3a3)]">Loading Git status…</p>}
        {error && <p role="alert" className="p-3 text-xs text-rose-700 dark:text-rose-300">{error}</p>}
        {!status.isLoading && !error && !info?.isRepo && <p className="p-3 text-xs text-[var(--ws-a3a3a3)]">Open a Git repository to view its changes.</p>}
        {info?.isRepo && (
          <>
            {!error && !info.changes.length && <p className="px-3 py-2 text-xs text-[var(--ws-a3a3a3)]">Working tree clean</p>}
            {grouped.merge.length > 0 && (
              <Fold label="Merge Changes" count={grouped.merge.length} open={open.merge} toggle={() => setOpen((value) => ({ ...value, merge: !value.merge }))}>
                {grouped.merge.map((change) => (
                  <button key={change.file} type="button" data-git-conflict={change.file} title={`Resolve conflicts in ${change.file}`} onClick={() => openConflict(change.file)}
                    className="flex w-full min-w-0 items-center gap-1.5 py-1 pl-4 pr-2 text-left text-xs hover:bg-ws-ink/5">
                    <FileWarning className="size-3.5 shrink-0 text-rose-700 dark:text-rose-300" /><span className="truncate">{change.file}</span><span className="ml-auto shrink-0 text-rose-700 dark:text-rose-300">{change.status}</span>
                  </button>
                ))}
              </Fold>
            )}
            {sections.map((section) => (
              <Fold key={section} label={labels[section]} count={grouped[section].length} open={open[section]} toggle={() => setOpen((value) => ({ ...value, [section]: !value[section] }))} actions={
                <>
                  {section === 'staged' && <button type="button" aria-label="Unstage all" disabled={busy || !grouped.staged.length} title={grouped.staged.length ? 'Unstage all' : 'Nothing is staged'} onClick={() => void run('unstage-all')} className="rounded p-1 text-[var(--ws-a3a3a3)] hover:bg-ws-ink/10 disabled:opacity-30"><Minus className="size-3.5" /></button>}
                  {section !== 'staged' && <button type="button" aria-label="Stage all" disabled={busy || (!grouped.modified.length && !grouped.untracked.length)} title={grouped.modified.length || grouped.untracked.length ? 'Stage all' : 'There are no changes'} onClick={() => void run('stage-all')} className="rounded p-1 text-[var(--ws-a3a3a3)] hover:bg-ws-ink/10 disabled:opacity-30"><Plus className="size-3.5" /></button>}
                  {section !== 'staged' && <button type="button" aria-label="Discard all" disabled={busy || (!grouped.modified.length && !grouped.untracked.length)} title={grouped.modified.length || grouped.untracked.length ? 'Discard all' : 'There are no changes'} onClick={() => { setIncludeUntracked(section === 'untracked' || !grouped.modified.length); setDiscardOpen(true); }} className="rounded p-1 text-rose-700 dark:text-rose-300 hover:bg-ws-ink/10 disabled:opacity-30"><Undo2 className="size-3.5" /></button>}
                </>
              }>
                {(open[section] ? grouped[section].slice(0, limits[section]) : []).map((change) => (
                  <div key={change.file} className="flex items-center gap-1 pr-1 hover:bg-ws-ink/5">
                    <button type="button" title={change.file} onClick={() => onOpenChange(change.file, section, change.originalFile)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-4 text-left text-xs">
                      <FileCode className="size-3.5 shrink-0 text-[var(--ws-a3a3a3)]" /><span className="truncate">{change.file}</span><span className="ml-auto shrink-0 text-amber-700 dark:text-amber-300">{section === 'untracked' ? 'U' : section === 'staged' ? change.status[0] : change.status[1]}</span>
                    </button>
                    <button type="button" aria-label={`${section === 'staged' ? 'Unstage' : 'Stage'} ${change.file}`} disabled={busy} onClick={() => void run(section === 'staged' ? 'unstage' : 'stage', change.file)} className="rounded p-1 text-[var(--ws-a3a3a3)] hover:bg-ws-ink/10 disabled:opacity-40">{section === 'staged' ? <Minus className="size-3" /> : <Plus className="size-3" />}</button>
                  </div>
                ))}
                {grouped[section].length > limits[section] && <button type="button" className="px-4 py-1 text-xs text-sky-700 dark:text-sky-300" onClick={() => setLimits((value) => ({ ...value, [section]: value[section] + 75 }))}>Show 75 more</button>}
              </Fold>
            ))}
            <Fold label="Graph" open={open.graph} toggle={() => setOpen((value) => ({ ...value, graph: !value.graph }))}>
              {graph.isFetching && <p className="px-4 py-2 text-xs text-[var(--ws-a3a3a3)]">Loading history…</p>}
              {graph.error && <p role="alert" className="p-3 text-xs text-rose-700 dark:text-rose-300">{graph.error.message}</p>}
              {open.graph && graph.data && <GitHistory rows={graph.data.rows} />}
            </Fold>
            <Fold label="Stashes" count={stashes.data?.stashes.length} open={open.stashes} toggle={() => setOpen((value) => ({ ...value, stashes: !value.stashes }))}>
              {stashes.isLoading && <p className="px-4 py-2 text-xs text-[var(--ws-a3a3a3)]">Loading stashes…</p>}
              {stashes.error && <p role="alert" className="p-3 text-xs text-rose-700 dark:text-rose-300">{stashes.error.message}</p>}
              {stashes.data?.stashes.length === 0 && <p className="px-4 py-2 text-xs text-[var(--ws-a3a3a3)]">No stashes. Discard all saves the changes here.</p>}
              {stashes.data?.stashes.map((stash) => (
                <div key={stash.hash} data-git-stash={stash.hash} className="flex items-center gap-1 py-1 pl-4 pr-1 hover:bg-ws-ink/5">
                  <div className="min-w-0 flex-1 text-xs" title={`${stash.message}\n${stash.files.slice(0, 20).join('\n')}${stash.files.length > 20 ? '\n…' : ''}`}>
                    <p className="truncate">{stash.message}</p>
                    <p className="truncate text-[11px] text-[var(--ws-a3a3a3)]">{stash.date} · {stash.files.length} {stash.files.length === 1 ? 'file' : 'files'}</p>
                  </div>
                  <button type="button" title="Apply stash" aria-label={`Apply stash ${stash.message}`} disabled={busy} onClick={() => void runStash('stash-apply', stash)} className="shrink-0 rounded p-1 text-[var(--ws-a3a3a3)] hover:bg-ws-ink/10 disabled:opacity-30"><ArchiveRestore className="size-3.5" /></button>
                  <button type="button" title="Delete stash" aria-label={`Delete stash ${stash.message}`} disabled={busy} onClick={() => void runStash('stash-drop', stash)} className="shrink-0 rounded p-1 text-[var(--ws-a3a3a3)] hover:bg-ws-ink/10 disabled:opacity-30"><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </Fold>
            {onOpenHistoryDiff && (
              <Fold label="File History" open={open.history} toggle={() => setOpen((value) => ({ ...value, history: !value.history }))}>
                {open.history && <FileHistoryPanel projectPath={projectPath} file={activeFile ?? null} onOpenDiff={onOpenHistoryDiff} />}
              </Fold>
            )}
          </>
        )}
      </div>
      <Dialog open={conflictFile !== null} onOpenChange={(value) => { if (!value) setConflictFile(null); }}>
        <DialogContent showCloseButton={false} className="h-[85vh] max-w-[min(1100px,95vw)] gap-0 overflow-hidden p-0 sm:max-w-[min(1100px,95vw)]">
          <DialogTitle className="sr-only">Resolve merge conflicts</DialogTitle>
          {conflictFile && <MergeConflictView projectPath={projectPath} file={conflictFile} onClose={() => setConflictFile(null)} onResolved={() => { setConflictFile(null); void refresh(); }} />}
        </DialogContent>
      </Dialog>
      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent>
          <DialogTitle>Discard working changes?</DialogTitle>
          <DialogDescription>VibeForge saves the discarded changes to a Git stash, where Stashes can bring them back, and keeps staged work in the index.</DialogDescription>
          {grouped.untracked.length > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeUntracked} onChange={(event) => setIncludeUntracked(event.target.checked)} />Include {grouped.untracked.length} untracked files</label>}
          <DialogFooter>
            <button type="button" className="rounded border px-3 py-1.5" onClick={() => setDiscardOpen(false)}>Cancel</button>
            <button type="button" className="rounded bg-rose-700 px-3 py-1.5 text-white disabled:opacity-40" disabled={busy || (!grouped.modified.length && !includeUntracked)} title={!grouped.modified.length && !includeUntracked ? 'Only untracked files are left; include them to discard' : undefined} onClick={() => void run('discard-all')}>Discard changes</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
