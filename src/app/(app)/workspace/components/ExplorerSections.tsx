'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useWorkspaceStore } from '@/stores/workspace.store';

function symbolsOf(name: string, content: string) {
  const lines = content.split('\n');
  if (/\.(md|mdx)$/i.test(name)) {
    return lines.flatMap((line, index) => {
      const match = /^(#{1,6})\s+(.+)/.exec(line);
      return match ? [{ line: index + 1, label: match[2].trim(), depth: match[1].length }] : [];
    }).slice(0, 80);
  }
  return lines.flatMap((line, index) => {
    const match = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum)\s+([A-Za-z0-9_]+)/.exec(line)
      || /^\s*(?:export\s+)?(?:const|let|function)\s+([A-Za-z0-9_]+)\s*=/.exec(line);
    return match ? [{ line: index + 1, label: match[1], depth: 1 }] : [];
  }).slice(0, 80);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="shrink-0 border-t border-ws-ink/[0.06]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-[22px] w-full items-center gap-1 px-1 text-left text-[11px] font-medium uppercase tracking-wide text-[var(--ws-bbbbbb)] hover:bg-[var(--ws-2a2d2e)]"
      >
        {open ? <ChevronDown className="size-4 text-[var(--ws-c5c5c5)]" /> : <ChevronRight className="size-4 text-[var(--ws-c5c5c5)]" />}
        {title}
      </button>
      {open && <div className="max-h-48 overflow-y-auto pb-1">{children}</div>}
    </section>
  );
}

/** `symbols` comes from the file's language server when one runs; otherwise the outline is read from the text. */
export function ExplorerSections({ projectPath, onReveal, symbols: serverSymbols }: {
  projectPath: string; onReveal: (line: number) => void; symbols?: { label: string; line: number; depth: number }[] | null;
}) {
  const activeFilePath = useWorkspaceStore((state) => state.activeFilePath);
  const content = useWorkspaceStore((state) => state.openFiles.find((file) => file.path === activeFilePath)?.content || '');
  const name = activeFilePath?.split(/[/\\]/).pop() || '';
  const symbols = !activeFilePath ? [] : serverSymbols ?? symbolsOf(name, content);
  const relative = activeFilePath && projectPath && activeFilePath.startsWith(projectPath)
    ? activeFilePath.slice(projectPath.length).replace(/^[/\\]/, '')
    : '';
  const { data } = useQuery<{ entries: { hash: string; author: string; when: string; subject: string }[] }>({
    queryKey: ['file-timeline', projectPath, relative],
    queryFn: async () => {
      const res = await fetch(`/api/workspace/git/timeline?path=${encodeURIComponent(projectPath)}&file=${encodeURIComponent(relative)}`);
      if (!res.ok) return { entries: [] };
      return res.json();
    },
    enabled: Boolean(projectPath && relative),
  });

  return (
    <>
      <Section title="Outline">
        {!activeFilePath ? (
          <p className="px-5 py-1 text-[12px] text-[var(--ws-6e6e6e)]">Open a file to see its outline.</p>
        ) : symbols.length === 0 ? (
          <p className="px-5 py-1 text-[12px] text-[var(--ws-6e6e6e)]">No symbols in this file.</p>
        ) : symbols.map((symbol) => (
          <button
            key={`${symbol.line}-${symbol.label}`}
            type="button"
            onClick={() => onReveal(symbol.line)}
            className="flex h-[22px] w-full items-center truncate pr-2 text-left text-[13px] text-[var(--ws-cccccc)] hover:bg-[var(--ws-2a2d2e)]"
            style={{ paddingLeft: `${symbol.depth * 12 + 8}px` }}
          >
            {symbol.label}
          </button>
        ))}
      </Section>
      <Section title="Timeline">
        {!relative ? (
          <p className="px-5 py-1 text-[12px] text-[var(--ws-6e6e6e)]">Open a file to see its history.</p>
        ) : (data?.entries.length ?? 0) === 0 ? (
          <p className="px-5 py-1 text-[12px] text-[var(--ws-6e6e6e)]">No Git history for this file.</p>
        ) : data?.entries.map((entry) => (
          <div key={entry.hash} className="px-5 py-1 text-[12px] leading-5 text-[var(--ws-cccccc)]">
            <p className="truncate">{entry.subject}</p>
            <p className="truncate text-[var(--ws-6e6e6e)]">{entry.author} · {entry.when}</p>
          </div>
        ))}
      </Section>
    </>
  );
}
