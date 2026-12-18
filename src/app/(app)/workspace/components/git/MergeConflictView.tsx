'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { hasConflictMarkers, hunkText, parseConflicts, resolveConflicts, type ConflictChoice } from '@/lib/git-conflicts';
import { gitRequest, query } from './api';

type Loaded = { file: string; status: string | null; content: string | null };

const choiceLabel: Record<ConflictChoice, string> = { ours: 'Accepted Current', theirs: 'Accepted Incoming', both: 'Accepted Both' };
const pane = 'max-h-56 overflow-auto whitespace-pre px-2 py-1 font-mono text-[12px] leading-[18px]';

/**
 * Resolves one conflicted file: each hunk takes the current (ours), incoming (theirs) or both sides, with undo of the
 * last choice. Saving writes the file and stages it (marks it resolved); it is refused while markers remain.
 */
type Props = { projectPath: string; file: string; onClose: () => void; onResolved: () => void };

export function MergeConflictView(props: Props) {
  // A different file starts from a clean state (no carried-over choices).
  return <ConflictResolver key={`${props.projectPath}\0${props.file}`} {...props} />;
}

function ConflictResolver({ projectPath, file, onClose, onResolved }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [choices, setChoices] = useState<(ConflictChoice | null)[]>([]);
  const [history, setHistory] = useState<{ index: number; previous: ConflictChoice | null }[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    gitRequest<Loaded>(query('conflict', { path: projectPath, file }), { signal: controller.signal })
      .then(setLoaded)
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [projectPath, file]);

  const parsed = useMemo(() => (loaded?.content == null ? null : parseConflicts(loaded.content)), [loaded]);
  const hunks = parsed?.hunks ?? [];
  const remaining = hunks.filter((hunk) => !choices[hunk.index]).length;
  const name = file.split(/[/\\]/).pop() || file;

  function choose(index: number, choice: ConflictChoice) {
    setHistory((items) => [...items, { index, previous: choices[index] ?? null }]);
    setChoices((items) => { const next = [...items]; next[index] = choice; return next; });
  }

  function undo() {
    const last = history.at(-1);
    if (!last) return;
    setHistory((items) => items.slice(0, -1));
    setChoices((items) => { const next = [...items]; next[last.index] = last.previous; return next; });
  }

  async function save(content: string | null) {
    if (saving) return;
    if (content !== null && hasConflictMarkers(content)) { setError('Resolve every conflict before marking the file resolved: conflict markers remain.'); return; }
    setSaving(true);
    setError('');
    try {
      await gitRequest('/api/workspace/git/conflict', { method: 'POST', body: { path: projectPath, file, content } });
      toast.success(content === null ? `Deleted ${name} and marked it resolved` : `Resolved ${name}`);
      onResolved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not mark the file resolved.');
    } finally { setSaving(false); }
  }

  const resolved = parsed && loaded?.content != null ? resolveConflicts(parsed, choices, loaded.content) : null;
  return (
    <div data-merge-conflict-view={file} className="flex h-full min-h-0 flex-col bg-[var(--ws-1e1e1e)] text-[var(--ws-cccccc)]">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-ws-ink/10 px-3 text-[12px]">
        <span className="truncate font-medium text-ws-ink">Merge conflicts: {name}</span>
        {loaded?.status && <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-200">{loaded.status}</span>}
        {hunks.length > 0 && <span className="text-[var(--ws-a3a3a3)]">{remaining ? `${remaining} of ${hunks.length} unresolved` : 'All conflicts resolved'}</span>}
        <div className="ml-auto flex items-center gap-1">
          <button type="button" data-conflict-action="undo" disabled={!history.length || saving} title={history.length ? 'Undo last choice' : 'Nothing to undo'} onClick={undo} className="flex items-center gap-1 rounded px-2 py-1 hover:bg-ws-ink/10 disabled:opacity-35"><Undo2 className="size-3.5" />Undo</button>
          {loaded?.content != null && (
            <button type="button" data-conflict-action="save" disabled={saving || !resolved || hasConflictMarkers(resolved) || Boolean(parsed?.malformed)} title={!resolved || hasConflictMarkers(resolved) || parsed?.malformed ? 'Resolve every conflict first' : undefined} onClick={() => resolved !== null && void save(resolved)}
              className="rounded bg-sky-700 px-2 py-1 text-white disabled:opacity-40">{saving ? 'Saving…' : 'Save & Mark Resolved'}</button>
          )}
          <button type="button" title="Close" onClick={onClose} className="rounded p-1 hover:bg-ws-ink/10"><X className="size-3.5" /></button>
        </div>
      </header>
      {error && <p role="alert" className="whitespace-pre-wrap border-b border-ws-ink/10 px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">{error}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {!loaded && !error && <p className="flex items-center gap-2 text-[12px] text-[var(--ws-a3a3a3)]"><Loader2 className="size-3.5 animate-spin" />Loading {name}…</p>}
        {loaded && loaded.content === null && (
          <div className="space-y-2 text-[12px]">
            <p>One side of the merge deleted {name}; the working tree has no copy.</p>
            <button type="button" data-conflict-action="delete" disabled={saving} onClick={() => void save(null)} className="rounded bg-rose-700 px-2 py-1 text-white disabled:opacity-40">Delete file and mark resolved</button>
          </div>
        )}
        {parsed?.malformed && <p role="alert" className="text-[12px] text-rose-700 dark:text-rose-300">{parsed.malformed} Edit the file by hand, then save it here.</p>}
        {loaded?.content != null && parsed && !parsed.malformed && !hunks.length && (
          <div className="space-y-2 text-[12px]">
            <p>{name} has no conflict markers left{loaded.status === 'UD' || loaded.status === 'DU' ? ', but one side deleted it' : ''}.</p>
            <div className="flex gap-2">
              <button type="button" data-conflict-action="keep" disabled={saving} onClick={() => void save(loaded.content!)} className="rounded bg-sky-700 px-2 py-1 text-white disabled:opacity-40">Keep file and mark resolved</button>
              {(loaded.status === 'UD' || loaded.status === 'DU') && <button type="button" data-conflict-action="delete" disabled={saving} onClick={() => void save(null)} className="rounded bg-rose-700 px-2 py-1 text-white disabled:opacity-40">Delete file</button>}
            </div>
          </div>
        )}
        {parsed && !parsed.malformed && parsed.segments.map((segment, key) => {
          if (segment.type === 'text') {
            const rows = segment.text.split('\n');
            const short = rows.length > 8 ? [...rows.slice(0, 3), `… ${rows.length - 6} unchanged lines …`, ...rows.slice(-3)] : rows;
            return <pre key={key} className="whitespace-pre px-2 font-mono text-[12px] leading-[18px] text-[var(--ws-8a8a8a)]">{short.join('\n')}</pre>;
          }
          const choice = choices[segment.index];
          return (
            <section key={key} data-conflict-hunk={segment.index} data-conflict-choice={choice ?? ''} className="my-2 overflow-hidden rounded border border-amber-500/30">
              <div className="flex flex-wrap items-center gap-1 bg-ws-ink/5 px-2 py-1 text-[11px]">
                <span className="mr-auto text-[var(--ws-a3a3a3)]">Conflict {segment.index + 1} · line {segment.line}{choice ? ` · ${choiceLabel[choice]}` : ''}</span>
                {(['ours', 'theirs', 'both'] as const).map((option) => (
                  <button key={option} type="button" data-conflict-action={option} data-conflict-hunk={segment.index} aria-pressed={choice === option} disabled={saving}
                    onClick={() => choose(segment.index, option)}
                    className={`rounded px-2 py-0.5 hover:bg-ws-ink/15 ${choice === option ? 'bg-sky-700 text-white' : 'text-sky-700 dark:text-sky-300'}`}>
                    {option === 'ours' ? 'Accept Current' : option === 'theirs' ? 'Accept Incoming' : 'Accept Both'}
                  </button>
                ))}
              </div>
              {choice ? (
                <pre className={`${pane} bg-emerald-500/10`}>{hunkText(segment, choice) || '(empty)'}</pre>
              ) : (
                <>
                  <p className="bg-emerald-500/15 px-2 text-[10px] text-emerald-700 dark:text-emerald-200">Current change{segment.oursLabel ? ` (${segment.oursLabel})` : ''}</p>
                  <pre className={`${pane} bg-emerald-500/5`}>{segment.ours || '(empty)'}</pre>
                  {segment.base !== null && (
                    <details className="bg-ws-ink/5">
                      <summary className="cursor-pointer px-2 text-[10px] text-[var(--ws-a3a3a3)]">Common ancestor{segment.baseLabel ? ` (${segment.baseLabel})` : ''}</summary>
                      <pre className={pane}>{segment.base || '(empty)'}</pre>
                    </details>
                  )}
                  <p className="bg-sky-500/15 px-2 text-[10px] text-sky-700 dark:text-sky-200">Incoming change{segment.theirsLabel ? ` (${segment.theirsLabel})` : ''}</p>
                  <pre className={`${pane} bg-sky-500/5`}>{segment.theirs || '(empty)'}</pre>
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
