'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import type { GitChange } from '@/lib/git-parse';
import { getLanguage } from './FileTreeNode';
import { useTheme } from 'next-themes';

const DiffEditor = dynamic(() => import('@/components/common/monaco').then((module) => module.DiffEditor), { ssr: false });
const groups = { staged: 'Staged', modified: 'Working tree', untracked: 'Untracked' } as const;
type Section = keyof typeof groups;

export function GitDiffPanel({ projectPath, activePath }: { projectPath: string; activePath?: string | null }) {
  const { resolvedTheme } = useTheme();
  const [selection, setSelection] = useState('');
  const status = useQuery<{ isRepo: boolean; changes: GitChange[]; error?: string }>({
    queryKey: ['git-status', projectPath], enabled: !!projectPath, staleTime: 10000,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/workspace/git/status?path=${encodeURIComponent(projectPath)}`, { signal });
      if (!response.ok) throw new Error('Could not read Git status.');
      return response.json();
    },
  });
  const changes = (status.data?.changes ?? []).flatMap((change) => {
    const sections: Section[] = [];
    if (change.status === '??') sections.push('untracked');
    else {
      if (change.status[0] !== ' ') sections.push('staged');
      if (change.status[1] !== ' ') sections.push('modified');
    }
    return sections.map((section) => ({ ...change, section, key: `${section}:${change.file}` }));
  });
  const selected = changes.find((item) => item.key === selection)
    || changes.find((item) => `${projectPath}/${item.file}` === activePath)
    || changes[0];
  const diff = useQuery<{ original: string; modified: string }>({
    queryKey: ['git-file-diff', projectPath, selected?.key, status.dataUpdatedAt], enabled: Boolean(selected),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ path: projectPath, file: selected.file, section: selected.section });
      if (selected.originalFile && selected.section === 'staged') params.set('originalFile', selected.originalFile);
      const response = await fetch(`/api/workspace/git/diff?${params}`, { signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not read this diff.');
      return data;
    },
  });
  const error = status.error?.message || status.data?.error || diff.error?.message;
  if (!projectPath || status.isPending || error || !selected) return <p className={`p-3 text-xs ${error ? 'text-rose-700 dark:text-rose-300' : 'text-[var(--ws-a3a3a3)]'}`}>
    {error || (!projectPath ? 'Open a project to inspect its changes.' : status.isPending ? 'Loading Git status…' : status.data?.isRepo ? 'Working tree clean.' : 'This folder is outside a Git repository.')}
  </p>;

  return <div className="flex h-full min-h-0 flex-col">
    <label className="flex shrink-0 items-center gap-2 border-b border-ws-ink/10 px-3 py-1.5 text-xs text-[var(--ws-d4d4d4)]">Changed file
      <select value={selected.key} onChange={(event) => setSelection(event.target.value)} className="min-w-0 max-w-[70%] rounded border border-ws-ink/10 bg-neutral-900 px-2 py-1">
        {(Object.keys(groups) as Section[]).map((section) => {
          const entries = changes.filter((item) => item.section === section);
          return entries.length ? <optgroup key={section} label={groups[section]}>{entries.map((item) => <option key={item.key} value={item.key}>{item.file}</option>)}</optgroup> : null;
        })}
      </select>
      <span className="text-[var(--ws-a3a3a3)]">{groups[selected.section]}</span>
    </label>
    <div className="min-h-0 flex-1">
      {diff.isPending ? <p className="p-3 text-xs text-[var(--ws-a3a3a3)]">Loading diff…</p> : diff.data && <DiffEditor
        height="100%" language={getLanguage(selected.file)} theme={resolvedTheme === 'light' ? 'vs' : 'vs-dark'} original={diff.data.original} modified={diff.data.modified}
        originalModelPath={`inmemory://vibeforge-git-diff/${selected.section}/original/${selected.file}`} modifiedModelPath={`inmemory://vibeforge-git-diff/${selected.section}/modified/${selected.file}`}
        keepCurrentOriginalModel keepCurrentModifiedModel
        options={{ readOnly: true, minimap: { enabled: false }, fontSize: 12, scrollBeyondLastLine: false, automaticLayout: true }} />}
    </div>
  </div>;
}
