'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SYMBOL_KIND_NAMES } from '@/lib/lsp-edits';
import { FileTypeIcon } from './FileTreeNode';

export type QuickOpenSymbol = { name: string; kind: number; path: string; line: number; column: number; containerName?: string };
export type OutlineItem = { label: string; line: number; depth: number; kind: number };
type Item =
  | { type: 'file'; path: string; label: string; detail: string; score: number; highlights: number[] }
  | { type: 'line'; line: number; column?: number; label: string }
  | { type: 'symbol'; path: string; line: number; column?: number; label: string; detail: string; kind: number };

/**
 * Fuzzy score of `query` in `target` (higher is better), or -1 when the letters do not appear in order. Matches at
 * word starts, after separators and consecutive matches count more; the file name counts more than its folder.
 */
export function fuzzyScore(query: string, target: string): { score: number; positions: number[] } | null {
  if (!query) return { score: 0, positions: [] };
  const q = query.toLowerCase().replace(/\s+/g, '');
  const t = target.toLowerCase();
  const nameStart = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1;
  let score = 0;
  let from = 0;
  let previous = -2;
  const positions: number[] = [];
  for (const char of q) {
    const index = t.indexOf(char, from);
    if (index < 0) return null;
    const before = target[index - 1];
    score += 1;
    if (index === previous + 1) score += 4;
    if (index === 0 || before === '/' || before === '\\' || before === '.' || before === '_' || before === '-' || (before && before === before.toLowerCase() && target[index] !== target[index].toLowerCase())) score += 3;
    if (index >= nameStart) score += 2;
    positions.push(index);
    previous = index;
    from = index + 1;
  }
  // Shorter names and a full-name match first.
  score -= target.length * 0.01;
  if (t.slice(nameStart) === q) score += 10;
  return { score, positions };
}

const relative = (root: string, file: string) => {
  const base = root.replace(/[\\/]+$/, '');
  return file.startsWith(base) ? file.slice(base.length).replace(/^[\\/]/, '') : file;
};

/**
 * Quick Open (Cmd/Ctrl+P): files of the project by fuzzy name. Prefixes switch the mode, as in other editors:
 * ":" goes to a line (":12" or ":12:5"), "@" lists symbols of the active file, "#" searches symbols in the workspace.
 */
export function QuickOpen({ root, files, recent, initial = '', outline, activeFile, searchSymbols, onOpenFile, onGoToLine, onOpenSymbol, onClose }: {
  root: string;
  files: string[];
  /** Open tabs, most recent first: listed first when the query is empty. */
  recent: string[];
  initial?: string;
  outline: OutlineItem[] | null;
  activeFile: string | null;
  searchSymbols: (query: string) => Promise<QuickOpenSymbol[]>;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onGoToLine: (line: number, column?: number) => void;
  onOpenSymbol: (path: string, line: number, column?: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initial);
  const [index, setIndex] = useState(0);
  const [workspaceSymbols, setWorkspaceSymbols] = useState<QuickOpenSymbol[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mode = query.startsWith(':') ? 'line' : query.startsWith('@') ? 'symbol' : query.startsWith('#') ? 'workspace' : 'file';

  useEffect(() => {
    const input = inputRef.current;
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }, []);

  useEffect(() => {
    if (mode !== 'workspace') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      void searchSymbols(query.slice(1).trim()).then((found) => { if (!cancelled) setWorkspaceSymbols(found); }).finally(() => { if (!cancelled) setLoading(false); });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [mode, query, searchSymbols]);

  const items: Item[] = useMemo(() => {
    if (mode === 'line') {
      const [line, column] = query.slice(1).split(/[:,]/).map((part) => Number(part.trim()));
      if (!activeFile) return [];
      if (!Number.isFinite(line) || line <= 0) return [{ type: 'line', line: 0, label: 'Type a line number to go to (":12" or ":12:5").' }];
      return [{ type: 'line', line, column: Number.isFinite(column) && column > 0 ? column : undefined, label: `Go to line ${line}${Number.isFinite(column) && column > 0 ? `, column ${column}` : ''}` }];
    }
    if (mode === 'symbol') {
      const text = query.slice(1).trim();
      return (outline ?? []).flatMap((symbol) => {
        const match = fuzzyScore(text, symbol.label);
        return match ? [{ type: 'symbol' as const, path: activeFile ?? '', line: symbol.line, label: `${'  '.repeat(symbol.depth)}${symbol.label}`, detail: SYMBOL_KIND_NAMES[symbol.kind] ?? '', kind: symbol.kind, score: match.score }] : [];
      }).sort((a, b) => (text ? b.score - a.score : 0)).slice(0, 200);
    }
    if (mode === 'workspace') {
      return workspaceSymbols.map((symbol) => ({ type: 'symbol' as const, path: symbol.path, line: symbol.line, column: symbol.column, label: symbol.name, detail: `${symbol.containerName ? `${symbol.containerName} · ` : ''}${relative(root, symbol.path)}:${symbol.line}`, kind: symbol.kind }));
    }
    const [text, lineText] = query.split(':');
    const trimmed = text.trim();
    const pool = trimmed ? files : [...recent, ...files.filter((file) => !recent.includes(file))];
    const scored: Item[] = [];
    for (const file of pool) {
      const rel = relative(root, file);
      const match = fuzzyScore(trimmed, rel);
      if (!match) continue;
      const slash = Math.max(rel.lastIndexOf('/'), rel.lastIndexOf('\\'));
      scored.push({ type: 'file', path: file, label: rel.slice(slash + 1), detail: slash > 0 ? rel.slice(0, slash) : '', score: match.score + (recent.includes(file) ? 1 : 0), highlights: match.positions.map((position) => position - slash - 1).filter((position) => position >= 0) });
      if (!trimmed && scored.length >= 100) break;
    }
    if (trimmed) scored.sort((a, b) => (b as { score: number }).score - (a as { score: number }).score);
    void lineText;
    return scored.slice(0, 100);
  }, [mode, query, activeFile, outline, workspaceSymbols, files, recent, root]);

  const pick = (item?: Item) => {
    if (!item) return;
    if (item.type === 'line') { if (item.line > 0) { onGoToLine(item.line, item.column); onClose(); } return; }
    if (item.type === 'symbol') { onOpenSymbol(item.path, item.line, item.column); onClose(); return; }
    const lineSuffix = query.split(':')[1];
    const line = lineSuffix ? Number(lineSuffix) : undefined;
    onOpenFile(item.path, line && line > 0 ? line : undefined);
    onClose();
  };

  const placeholder = 'Search files by name (append :line to go to a line, @ for symbols in this file, # for workspace symbols, : to go to a line)';
  return (
    <div className="fixed inset-0 z-[80] flex justify-center bg-black/30 pt-[10vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label="Quick Open" data-quick-open className="h-fit w-[min(640px,92vw)] rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] text-[13px] text-[var(--ws-cccccc)] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <input
          ref={inputRef} value={query} placeholder={placeholder} aria-label="Quick Open" id="vf-quick-open"
          className="h-9 w-full rounded-t-lg border-b border-ws-ink/10 bg-transparent px-3 outline-none placeholder:text-[var(--ws-8b8b8b)]"
          onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            else if (event.key === 'ArrowDown') { event.preventDefault(); setIndex((value) => Math.min(items.length - 1, value + 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setIndex((value) => Math.max(0, value - 1)); }
            else if (event.key === 'Enter') { event.preventDefault(); pick(items[index]); }
          }}
        />
        <ul role="listbox" className="max-h-[50vh] overflow-auto py-1">
          {items.map((item, position) => {
            const selected = position === index;
            const base = `flex w-full items-center gap-2 px-3 py-1 text-left ${selected ? 'bg-[var(--ws-04395e,#04395e)] text-white' : 'hover:bg-ws-ink/5'}`;
            if (item.type === 'file') {
              return (
                <li key={item.path}>
                  <button type="button" role="option" aria-selected={selected} data-quick-open-file={relative(root, item.path)} onMouseEnter={() => setIndex(position)} onClick={() => pick(item)} className={base}>
                    <FileTypeIcon name={item.label} className="!size-3.5 shrink-0" />
                    <span className="truncate">{[...item.label].map((char, at) => item.highlights.includes(at) ? <b key={at} className="text-[var(--ws-2aaaff,#2aaaff)]">{char}</b> : char)}</span>
                    <span className="truncate text-[11px] text-[var(--ws-8a8a8a)]">{item.detail}</span>
                    {recentLabel(recent, item.path)}
                  </button>
                </li>
              );
            }
            if (item.type === 'line') return <li key="line" className={`${base} cursor-default`}>{item.label}</li>;
            return (
              <li key={`${item.path}:${item.line}:${item.label}:${position}`}>
                <button type="button" role="option" aria-selected={selected} data-quick-open-symbol={item.label.trim()} onMouseEnter={() => setIndex(position)} onClick={() => pick(item)} className={base}>
                  <span className="w-20 shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">{SYMBOL_KIND_NAMES[item.kind] ?? 'symbol'}</span>
                  <span className="truncate whitespace-pre">{item.label}</span>
                  <span className="ml-auto shrink-0 truncate text-[11px] text-[var(--ws-8a8a8a)]">{item.detail || `Ln ${item.line}`}</span>
                </button>
              </li>
            );
          })}
          {!items.length && (
            <li className="px-3 py-2 text-[12px] text-[var(--ws-8a8a8a)]">
              {mode === 'workspace' ? (loading ? 'Searching symbols…' : 'No matching symbols. Symbols come from the running language servers.')
                : mode === 'symbol' ? (outline ? 'No matching symbols in this file.' : 'Symbols appear when the language server for this file is ready.')
                  : mode === 'line' ? 'Open a file to go to a line.' : 'No matching files.'}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}

function recentLabel(recent: string[], path: string) {
  return recent.includes(path) ? <span className="ml-auto shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">open</span> : null;
}
