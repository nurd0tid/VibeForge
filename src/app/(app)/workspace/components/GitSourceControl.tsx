'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, FileCode, GitCommit, Minus, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { GitChange, GitGraphRow } from '@/lib/git-parse';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { GitHistory } from './GitHistory';

type Section = 'staged' | 'modified' | 'untracked';
type Status = { isRepo: boolean; branch: string; remote?: string; changes: GitChange[]; error?: string; ahead?: number; behind?: number };
type Action = 'pull' | 'push' | 'sync' | 'commit' | 'stage' | 'unstage' | 'stage-all' | 'unstage-all' | 'discard-all';

function Fold({ label, count, open, toggle, actions, children }: { label: string; count?: number; open: boolean; toggle: () => void; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-white/10">
      <div className="flex items-center hover:bg-white/5">
        <button type="button" aria-expanded={open} onClick={toggle} className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-left text-xs text-neutral-300">
          <ChevronRight className={`size-3.5 shrink-0 ${open ? 'rotate-90' : ''}`} />
          <span className="truncate">{label}</span>
          {count !== undefined && <span className="ml-auto rounded bg-white/10 px-1.5 text-[10px]">{count}</span>}
        </button>
        {actions && <div className="flex shrink-0 items-center pr-1">{actions}</div>}
      </div>
      {open && children}
    </section>
  );
}

const labels = { staged: 'Staged Changes', modified: 'Changes', untracked: 'Untracked' } as const;
const sections = Object.keys(labels) as Section[];

export function GitSourceControl({ projectPath, defaultBranch, onOpenChange, onDiscard }: {
  projectPath: string; defaultBranch: string; onOpenChange: (file: string, section: Section, originalFile?: string) => void;
  onDiscard: (files: string[]) => void;
}) {
  const [commitMessage, setCommitMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [includeUntracked, setIncludeUntracked] = useState(false);
  const [open, setOpen] = useState({ staged: true, modified: true, untracked: true, graph: false });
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
  const grouped = useMemo(() => {
    const changes: Record<Section, GitChange[]> = { staged: [], modified: [], untracked: [] };
    for (const item of status.data?.changes || []) {
      if (item.status === '??') changes.untracked.push(item);
      else {
        if (item.status[0] !== ' ') changes.staged.push(item);
        if (item.status[1] !== ' ') changes.modified.push(item);
      }
    }
    return changes;
  }, [status.data?.changes]);

  async function run(action: Action, file?: string) {
    if (busy || !projectPath || (action === 'commit' && !commitMessage.trim())) return;
    const discarded = [...grouped.modified, ...(includeUntracked ? grouped.untracked : [])].map((entry) => entry.file);
    if (action === 'discard-all' && useWorkspaceStore.getState().openFiles.some((entry) => entry.isDirty && discarded.some((name) => entry.path === `${projectPath}/${name}`))) {
      toast.error('Save or close files with unsaved editor changes before discarding.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/workspace/git/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
        body: JSON.stringify({ action, path: projectPath, file, confirmed: discardOpen, includeUntracked, message: action === 'commit' ? commitMessage.trim() : undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Git action failed.');
      if (action === 'commit') setCommitMessage('');
      if (action === 'discard-all') { setDiscardOpen(false); onDiscard(discarded); }
      await Promise.all([
        client.invalidateQueries({ queryKey: ['git-status', projectPath] }),
        client.invalidateQueries({ queryKey: ['git-graph', projectPath] }),
        client.invalidateQueries({ queryKey: ['git-file-diff', projectPath] }),
      ]);
      toast.success(action === 'discard-all' ? 'Working changes saved to Git stash' : `Git ${action.replaceAll('-', ' ')} completed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Git action failed.');
    } finally { setBusy(false); }
  }

  const info = status.data;
  const error = status.error?.message || info?.error;
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#161616]">
      <header className="flex h-9 shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-300">Source Control</span>
        <div className="flex gap-1 text-neutral-400">
          {([{ label: 'Pull', icon: ArrowDown, action: 'pull' }, { label: 'Push', icon: ArrowUp, action: 'push' }, { label: 'Sync', icon: ArrowUpDown, action: 'sync' }] as const).map(({ label, icon: Icon, action }) => (
            <button key={action} type="button" title={label} disabled={busy || !info?.isRepo} onClick={() => void run(action)} className="rounded p-0.5 hover:bg-white/10 disabled:opacity-35"><Icon className="size-3.5" /></button>
          ))}
          <button type="button" title="Refresh Git" onClick={() => { void status.refetch(); if (open.graph) void graph.refetch(); }} className="rounded p-0.5 hover:bg-white/10"><RefreshCw className={`size-3.5 ${status.isFetching ? 'animate-spin' : ''}`} /></button>
        </div>
      </header>
      {info?.isRepo && (
        <div className="space-y-2 border-b border-white/10 p-2">
          <p className="truncate px-1 text-xs text-neutral-300">{info.branch || defaultBranch} · ↑{info.ahead || 0} ↓{info.behind || 0}</p>
          <div className="flex gap-1">
            <input value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void run('commit'); }}
              placeholder="Commit message" className="min-w-0 flex-1 rounded border border-white/10 bg-neutral-800 px-2 py-1.5 text-xs outline-none focus:border-sky-400/60" />
            <button type="button" title="Commit" disabled={busy || !commitMessage.trim()} onClick={() => void run('commit')} className="rounded bg-white/10 px-2 text-xs hover:bg-white/20 disabled:opacity-40"><GitCommit className="size-4" /></button>
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {status.isLoading && <p className="p-3 text-xs text-neutral-400">Loading Git status…</p>}
        {error && <p role="alert" className="p-3 text-xs text-rose-300">{error}</p>}
        {!status.isLoading && !error && !info?.isRepo && <p className="p-3 text-xs text-neutral-400">Open a Git repository to view its changes.</p>}
        {info?.isRepo && (
          <>
            {!error && !info.changes.length && <p className="px-3 py-2 text-xs text-neutral-400">Working tree clean</p>}
            {sections.map((section) => (
              <Fold key={section} label={labels[section]} count={grouped[section].length} open={open[section]} toggle={() => setOpen((value) => ({ ...value, [section]: !value[section] }))} actions={
                <>
                  {section === 'staged' && <button type="button" title="Unstage all" aria-label="Unstage all" disabled={busy || !grouped.staged.length} onClick={() => void run('unstage-all')} className="rounded p-1 text-neutral-400 hover:bg-white/10 disabled:opacity-30"><Minus className="size-3.5" /></button>}
                  {section !== 'staged' && <button type="button" title="Stage all" aria-label="Stage all" disabled={busy || (!grouped.modified.length && !grouped.untracked.length)} onClick={() => void run('stage-all')} className="rounded p-1 text-neutral-400 hover:bg-white/10 disabled:opacity-30"><Plus className="size-3.5" /></button>}
                  {section !== 'staged' && <button type="button" title="Discard all" aria-label="Discard all" disabled={busy || (!grouped.modified.length && !grouped.untracked.length)} onClick={() => { setIncludeUntracked(section === 'untracked' || !grouped.modified.length); setDiscardOpen(true); }} className="rounded p-1 text-rose-300 hover:bg-white/10 disabled:opacity-30"><Undo2 className="size-3.5" /></button>}
                </>
              }>
                {(open[section] ? grouped[section].slice(0, limits[section]) : []).map((change) => (
                  <div key={change.file} className="flex items-center gap-1 pr-1 hover:bg-white/5">
                    <button type="button" title={change.file} onClick={() => onOpenChange(change.file, section, change.originalFile)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-4 text-left text-xs">
                      <FileCode className="size-3.5 shrink-0 text-neutral-400" /><span className="truncate">{change.file}</span><span className="ml-auto shrink-0 text-amber-300">{section === 'untracked' ? 'U' : section === 'staged' ? change.status[0] : change.status[1]}</span>
                    </button>
                    <button type="button" aria-label={`${section === 'staged' ? 'Unstage' : 'Stage'} ${change.file}`} disabled={busy} onClick={() => void run(section === 'staged' ? 'unstage' : 'stage', change.file)} className="rounded p-1 text-neutral-400 hover:bg-white/10 disabled:opacity-40">{section === 'staged' ? <Minus className="size-3" /> : <Plus className="size-3" />}</button>
                  </div>
                ))}
                {grouped[section].length > limits[section] && <button type="button" className="px-4 py-1 text-xs text-sky-300" onClick={() => setLimits((value) => ({ ...value, [section]: value[section] + 75 }))}>Show 75 more</button>}
              </Fold>
            ))}
            <Fold label="Graph" open={open.graph} toggle={() => setOpen((value) => ({ ...value, graph: !value.graph }))}>
              {graph.isFetching && <p className="px-4 py-2 text-xs text-neutral-400">Loading history…</p>}
              {graph.error && <p role="alert" className="p-3 text-xs text-rose-300">{graph.error.message}</p>}
              {open.graph && graph.data && <GitHistory rows={graph.data.rows} />}
            </Fold>
          </>
        )}
      </div>
      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent>
          <DialogTitle>Discard working changes?</DialogTitle>
          <DialogDescription>VibeForge saves the discarded changes to a Git stash and keeps staged work in the index.</DialogDescription>
          {grouped.untracked.length > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeUntracked} onChange={(event) => setIncludeUntracked(event.target.checked)} />Include {grouped.untracked.length} untracked files</label>}
          <DialogFooter>
            <button type="button" className="rounded border px-3 py-1.5" onClick={() => setDiscardOpen(false)}>Cancel</button>
            <button type="button" className="rounded bg-rose-700 px-3 py-1.5 text-white disabled:opacity-40" disabled={busy || (!grouped.modified.length && !includeUntracked)} onClick={() => void run('discard-all')}>Discard changes</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
