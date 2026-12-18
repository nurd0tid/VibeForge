'use client';

import { useEffect, useRef, useState } from 'react';
import { SYMBOL_KIND_NAMES } from '@/lib/lsp-edits';
import type { RenamePlan, WorkspaceSymbol } from './useCodeIntelligence';

const relative = (root: string, file: string) => {
  const base = root.replace(/[\\/]+$/, '');
  return file.startsWith(base) ? file.slice(base.length).replace(/^[\\/]/, '') : file;
};

/** The edits a rename will make, file by file, before anything is written. */
export function RenamePreviewDialog({ plan, root, applying, onApply, onCancel }: {
  plan: RenamePlan; root: string; applying: boolean; onApply: () => void; onCancel: () => void;
}) {
  const apply = useRef<HTMLButtonElement>(null);
  const edits = plan.files.reduce((sum, file) => sum + file.edits.length, 0);
  useEffect(() => {
    apply.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onMouseDown={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="vf-rename-title" data-rename-preview
        className="flex max-h-[80vh] w-[min(760px,100%)] flex-col rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] text-[13px] text-[var(--ws-cccccc)] shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}>
        <div className="border-b border-ws-ink/10 px-4 py-3">
          <h2 id="vf-rename-title" className="text-[14px] font-medium text-ws-ink">Rename {plan.from} to {plan.to}</h2>
          <p className="mt-0.5 text-[12px] text-[var(--ws-8a8a8a)]">{edits} change{edits === 1 ? '' : 's'} in {plan.files.length} file{plan.files.length === 1 ? '' : 's'}. Nothing is written until you apply.</p>
        </div>
        <ul className="min-h-0 flex-1 overflow-auto px-2 py-2 font-mono text-[12px]">
          {plan.files.map((file) => (
            <li key={file.path} className="mb-2">
              <p className="px-2 py-1 font-sans text-[12px] text-[var(--ws-d6d6d6)]" data-rename-file>{relative(root, file.path)} <span className="text-[var(--ws-8a8a8a)]">({file.edits.length})</span></p>
              {file.lines.map((line) => (
                <div key={line.line} className="px-2">
                  <div className="flex gap-2 text-[var(--ws-e07a6a)]"><span className="w-10 shrink-0 text-right text-[var(--ws-6e6e6e)]">{line.line}</span><span className="whitespace-pre-wrap break-all">- {line.before}</span></div>
                  <div className="flex gap-2 text-[var(--ws-89d185,#89d185)]"><span className="w-10 shrink-0" /><span className="whitespace-pre-wrap break-all">+ {line.after}</span></div>
                </div>
              ))}
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2 border-t border-ws-ink/10 px-4 py-3">
          <button type="button" onClick={onCancel} className="rounded px-3 py-1.5 text-[12px] hover:bg-ws-ink/10">Cancel</button>
          <button ref={apply} type="button" disabled={applying} onClick={onApply} className="rounded bg-[var(--ws-007acc)] px-3 py-1.5 text-[12px] text-white hover:opacity-90 disabled:opacity-50">
            {applying ? 'Applying…' : 'Apply Rename'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Go to Symbol in Workspace: symbols from the running language servers, filtered as you type. */
export function SymbolPalette({ root, search, onPick, onClose }: {
  root: string; search: (query: string) => Promise<WorkspaceSymbol[]>; onPick: (symbol: WorkspaceSymbol) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<WorkspaceSymbol[]>([]);
  const [loading, setLoading] = useState(false);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      void search(query).then((found) => { if (!cancelled) { setItems(found); setIndex(0); } }).finally(() => { if (!cancelled) setLoading(false); });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, search]);
  const pick = (symbol?: WorkspaceSymbol) => { if (symbol) { onPick(symbol); onClose(); } };
  return (
    <div className="fixed inset-0 z-[80] flex justify-center bg-black/30 pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label="Go to Symbol in Workspace" className="h-fit w-[min(620px,92vw)] rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] text-[13px] text-[var(--ws-cccccc)] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <input
          autoFocus value={query} placeholder="Go to symbol in workspace (type a name)" aria-label="Symbol name" id="vf-symbol-query"
          className="h-9 w-full rounded-t-lg border-b border-ws-ink/10 bg-transparent px-3 outline-none placeholder:text-[var(--ws-8b8b8b)]"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            else if (event.key === 'ArrowDown') { event.preventDefault(); setIndex((value) => Math.min(items.length - 1, value + 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setIndex((value) => Math.max(0, value - 1)); }
            else if (event.key === 'Enter') { event.preventDefault(); pick(items[index]); }
          }}
        />
        <ul role="listbox" className="max-h-[50vh] overflow-auto py-1">
          {items.map((item, position) => (
            <li key={`${item.path}:${item.line}:${item.name}:${position}`}>
              <button type="button" role="option" aria-selected={position === index} data-symbol={item.name}
                onMouseEnter={() => setIndex(position)} onClick={() => pick(item)}
                className={`flex w-full items-center gap-2 px-3 py-1 text-left ${position === index ? 'bg-[var(--ws-04395e,#04395e)] text-white' : 'hover:bg-ws-ink/5'}`}>
                <span className="w-20 shrink-0 text-[11px] text-[var(--ws-8a8a8a)]">{SYMBOL_KIND_NAMES[item.kind] ?? 'symbol'}</span>
                <span className="truncate">{item.name}</span>
                {item.containerName && <span className="truncate text-[11px] text-[var(--ws-8a8a8a)]">{item.containerName}</span>}
                <span className="ml-auto shrink-0 truncate text-[11px] text-[var(--ws-8a8a8a)]">{relative(root, item.path)}:{item.line}</span>
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-2 text-[12px] text-[var(--ws-8a8a8a)]">{loading ? 'Searching…' : query ? 'No matching symbols.' : 'Type to search symbols in open languages.'}</li>}
        </ul>
      </div>
    </div>
  );
}
