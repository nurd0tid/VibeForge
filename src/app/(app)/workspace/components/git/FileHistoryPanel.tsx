'use client';

import { useEffect, useState } from 'react';
import { GitCommit, Loader2 } from 'lucide-react';
import { relativeTime } from '@/lib/git-blame';
import type { FileHistoryEntry } from '@/lib/git-parse';
import { gitRequest, query } from './api';

export type HistoryDiff = { path: string; before: string | null; after: string; title: string };

/** Commits that changed the active file, across renames; a click opens that commit's change as a diff. */
type Props = { projectPath: string; file: string | null; onOpenDiff: (change: HistoryDiff) => void };

export function FileHistoryPanel(props: Props) {
  return <FileHistoryList key={`${props.projectPath}\0${props.file ?? ''}`} {...props} />;
}

function FileHistoryList({ projectPath, file, onOpenDiff }: Props) {
  const [entries, setEntries] = useState<FileHistoryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState('');

  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    gitRequest<{ entries: FileHistoryEntry[] }>(query('history', { path: projectPath, file }), { signal: controller.signal })
      .then((data) => setEntries(data.entries))
      .catch((failure: Error) => { if (!controller.signal.aborted) { setEntries([]); setError(failure.message); } });
    return () => controller.abort();
  }, [projectPath, file]);

  async function open(entry: FileHistoryEntry) {
    if (!file || opening) return;
    setOpening(entry.hash);
    setError('');
    try {
      const data = await gitRequest<{ before: string | null; after: string }>(query('history', { path: projectPath, file, commit: entry.hash }));
      onOpenDiff({ path: file, before: data.before, after: data.after, title: `${entry.shortHash} ${entry.subject}` });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not open that commit.');
    } finally { setOpening(''); }
  }

  if (!file) return <p className="px-3 py-2 text-xs text-[var(--ws-a3a3a3)]">Open a file to see its history.</p>;
  return (
    <div data-file-history={file} className="text-xs">
      {entries === null && !error && <p className="flex items-center gap-2 px-3 py-2 text-[var(--ws-a3a3a3)]"><Loader2 className="size-3 animate-spin" />Loading history…</p>}
      {error && <p role="alert" className="px-3 py-2 text-rose-700 dark:text-rose-300">{error}</p>}
      {entries && !entries.length && !error && <p className="px-3 py-2 text-[var(--ws-a3a3a3)]">No commits changed this file yet.</p>}
      <ol aria-label="File history">
        {entries?.map((entry) => (
          <li key={entry.hash}>
            <button type="button" data-file-history-commit={entry.shortHash} disabled={Boolean(opening)} onClick={() => void open(entry)}
              title={`${entry.hash}\n${entry.author} <${entry.authorMail}>\n${new Date(entry.authorTime * 1000).toLocaleString()}${entry.previousPath ? `\nRenamed from ${entry.previousPath}` : ''}`}
              className="flex w-full items-start gap-1.5 px-3 py-1 text-left hover:bg-ws-ink/5 disabled:opacity-60">
              {opening === entry.hash ? <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" /> : <GitCommit className="mt-0.5 size-3.5 shrink-0 text-[var(--ws-a3a3a3)]" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[var(--ws-e6e6e6)]">{entry.subject}</span>
                <span className="block truncate text-[10px] text-[var(--ws-a3a3a3)]">
                  <code className="text-teal-700 dark:text-teal-300/80">{entry.shortHash}</code> · {entry.author} · {relativeTime(entry.authorTime)}{entry.change === 'R' ? ' · renamed' : entry.change === 'A' ? ' · added' : entry.change === 'D' ? ' · deleted' : ''}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
