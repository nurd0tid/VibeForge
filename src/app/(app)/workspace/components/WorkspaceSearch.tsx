'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BookOpen, ChevronDown, ChevronRight, ChevronsDownUp, CircleSlash, File, ListTree, RefreshCw, Replace, ReplaceAll, Settings, Undo2, X } from 'lucide-react';
import { confirmDelete } from '@/lib/confirm-delete';
import { createSearchStream, type SearchFileResult, type SearchMatch } from '@/lib/workspace-search-stream';

type Match = SearchMatch;
type FileResult = SearchFileResult;
type Flags = { matchCase: boolean; wholeWord: boolean; regex: boolean; preserveCase: boolean };

const headers = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };
const toggle = 'flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[11px] leading-none text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10';
const pressed = 'bg-ws-ink/15 text-ws-ink';

function Field({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[26px] w-full min-w-0 items-center overflow-hidden rounded-[2px] border border-transparent bg-[var(--ws-3c3c3c)] focus-within:border-[var(--ws-007fd4)]">
      {children}
    </div>
  );
}

/**
 * Search view: workspace-wide search with match case, whole word, regular expressions and include/exclude globs.
 * Results stream in per file. With a replacement, every match shows its result; matches and files can be dismissed
 * before Replace All, which writes only what the preview showed and can be undone.
 */
export function WorkspaceSearch({ projectPath, openFiles = [], unsaved = {}, focusRequest = 0, onOpen, onReplaced }: {
  projectPath: string;
  openFiles?: string[];
  /** Unsaved editor text by path: searched instead of the disk. Replace skips those files. */
  unsaved?: Record<string, string>;
  focusRequest?: number;
  onOpen: (file: string, line: number, column?: number) => void;
  onReplaced?: (files: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [replace, setReplace] = useState('');
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [onlyOpenEditors, setOnlyOpenEditors] = useState(false);
  const [useExcludeSettings, setUseExcludeSettings] = useState(true);
  const [revision, setRevision] = useState(0);
  const [flags, setFlags] = useState<Flags>({ matchCase: false, wholeWord: false, regex: false, preserveCase: false });
  // The streamed search lives in an external store; replace and undo have their own busy flag.
  const [search] = useState(() => createSearchStream());
  const { results, summary, message, busy: searching, generation } = useSyncExternalStore(search.subscribe, search.getSnapshot, search.getServerSnapshot);
  const [notice, setNotice] = useState('');
  const [acting, setBusy] = useState(false);
  const busy = searching || acting;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [flat, setFlat] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const editors = openFiles.join('\0');
  const unsavedKey = Object.entries(unsaved).map(([file, text]) => `${file}:${text.length}:${text.slice(0, 64)}`).join('\0');
  const unsavedRef = useRef(unsaved);
  useEffect(() => { unsavedRef.current = unsaved; });

  useEffect(() => { if (focusRequest) { input.current?.focus(); input.current?.select(); } }, [focusRequest]);

  const showReplace = replaceOpen;
  useEffect(() => {
    // revision and unsavedKey (dependencies only) re-run the search after a replace and when unsaved editor text changes.
    search.request(projectPath && query ? {
      action: 'search', path: projectPath, query, include, exclude, ...flags, useExcludeSettings, files: onlyOpenEditors ? (editors ? editors.split('\0') : []) : null,
      buffers: unsavedRef.current, ...(showReplace ? { replace } : {}),
    } : null);
  }, [search, projectPath, query, include, exclude, flags, useExcludeSettings, onlyOpenEditors, editors, revision, showReplace, replace, unsavedKey]);
  useEffect(() => () => search.cancel(), [search]);
  // New results start with nothing dismissed (adjusted while rendering).
  const [dismissedFor, setDismissedFor] = useState(generation);
  if (dismissedFor !== generation) { setDismissedFor(generation); setDismissed(new Set()); }

  const key = (file: string, offset?: number) => (offset === undefined ? file : `${file}\0${offset}`);
  const visible = results.filter((result) => !dismissed.has(key(result.file)));
  const matchCount = visible.reduce((sum, result) => sum + result.matches.filter((match) => !dismissed.has(key(result.file, match.offset))).length, 0);

  async function runReplace(targets: FileResult[]) {
    const writable = targets.filter((result) => !result.unsaved && result.matches.some((match) => !dismissed.has(key(result.file, match.offset))));
    const skippedUnsaved = targets.filter((result) => result.unsaved).length;
    if (!writable.length) { setNotice(skippedUnsaved ? 'Save the files with unsaved changes before replacing in them.' : 'No matches to replace.'); return; }
    const count = writable.reduce((sum, result) => sum + result.matches.filter((match) => !dismissed.has(key(result.file, match.offset))).length, 0);
    if (writable.length > 1) {
      const { isConfirmed } = await confirmDelete(`Replace ${count} occurrence${count === 1 ? '' : 's'} across ${writable.length} files?`, `Each match is replaced with "${replace}". You can undo this from the Search view.`, 'Replace');
      if (!isConfirmed) return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/workspace/search', {
        method: 'POST', headers,
        body: JSON.stringify({
          action: 'replace', path: projectPath, query, replace, ...flags,
          files: writable.map((result) => ({ file: result.file, hash: result.hash, skip: result.matches.filter((match) => dismissed.has(key(result.file, match.offset))).map((match) => match.offset) })),
        }),
      });
      const data = await response.json() as { error?: string; undoId?: string | null; outcomes?: { file: string; replaced: number; status: string }[] };
      if (!response.ok) throw new Error(data.error || 'Replace failed.');
      const done = data.outcomes?.filter((item) => item.status === 'replaced') ?? [];
      const changed = data.outcomes?.filter((item) => item.status === 'changed').length ?? 0;
      const total = done.reduce((sum, item) => sum + item.replaced, 0);
      setNotice([`Replaced ${total} occurrence${total === 1 ? '' : 's'} in ${done.length} file${done.length === 1 ? '' : 's'}.`,
        changed ? `${changed} file${changed === 1 ? '' : 's'} changed since the search and ${changed === 1 ? 'was' : 'were'} left alone.` : '',
        skippedUnsaved ? `${skippedUnsaved} file${skippedUnsaved === 1 ? '' : 's'} with unsaved changes skipped.` : ''].filter(Boolean).join(' '));
      setUndoId(data.undoId ?? null);
      onReplaced?.(done.map((item) => item.file));
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Replace failed.');
    } finally { setBusy(false); }
  }

  async function undo() {
    if (!undoId) return;
    setBusy(true);
    try {
      const response = await fetch('/api/workspace/search', { method: 'POST', headers, body: JSON.stringify({ action: 'undo', path: projectPath, id: undoId }) });
      const data = await response.json() as { error?: string; restored?: string[]; changed?: string[] };
      if (!response.ok) throw new Error(data.error || 'Undo failed.');
      setUndoId(null);
      setNotice(`Restored ${data.restored?.length ?? 0} file${data.restored?.length === 1 ? '' : 's'}.${data.changed?.length ? ` ${data.changed.length} changed again since the replace and were kept.` : ''}`);
      onReplaced?.(data.restored ?? []);
      setRevision((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Undo failed.');
    } finally { setBusy(false); }
  }

  const field = 'h-full min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ws-cccccc)] outline-none placeholder:text-[var(--ws-989898)]';
  const relative = (file: string) => (projectPath && file.startsWith(projectPath) ? file.slice(projectPath.length).replace(/^[/\\]/, '') : file);

  function resultLine(result: FileResult, entry: Match) {
    if (dismissed.has(key(result.file, entry.offset))) return null;
    const start = Math.max(0, Math.min(entry.start, entry.text.length));
    const end = Math.max(start, Math.min(entry.end, entry.text.length));
    const replacing = showReplace && entry.replacement !== undefined;
    return (
      <div key={`${result.file}:${entry.offset}`} data-search-match={`${relative(result.file)}:${entry.line}`} className="group flex h-[22px] items-center hover:bg-ws-ink/[0.08]">
        <button type="button" onClick={() => onOpen(result.file, entry.line, entry.column)} className="flex min-w-0 flex-1 items-center gap-2 pl-7 pr-1 text-left text-[13px]">
          <span className="w-8 shrink-0 text-right text-[var(--ws-858585)]">{entry.line}</span>
          <span className="truncate whitespace-pre text-[var(--ws-cccccc)]">
            {entry.text.slice(0, start).trimStart()}
            <span className={replacing ? 'bg-[var(--ws-5a1d1d,#5a1d1d)] text-[var(--ws-f48771)] line-through' : 'rounded-[2px] bg-[var(--ws-515c6a)] text-white'}>{entry.text.slice(start, end)}</span>
            {replacing && <span data-search-replacement className="bg-[var(--ws-1d3b1d,#1d3b1d)] text-[var(--ws-89d185,#89d185)]">{entry.replacement}</span>}
            {entry.text.slice(end)}
          </span>
        </button>
        <span className="hidden shrink-0 items-center pr-1 group-hover:flex">
          {showReplace && !result.unsaved && <button type="button" title="Replace" aria-label={`Replace match on line ${entry.line}`} onClick={() => void runReplace([{ ...result, matches: result.matches.filter((match) => match.offset === entry.offset) }])} className={toggle}><Replace className="size-3.5" /></button>}
          <button type="button" title="Dismiss" aria-label={`Dismiss match on line ${entry.line}`} onClick={() => setDismissed((value) => new Set(value).add(key(result.file, entry.offset)))} className={toggle}><X className="size-3.5" /></button>
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--ws-181818)] text-[var(--ws-cccccc)]" data-search-view>
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium tracking-wide">SEARCH</span>
        <div className="flex items-center text-[var(--ws-c5c5c5)]">
          <button type="button" title="Refresh" onClick={() => setRevision((value) => value + 1)} className="rounded p-1 hover:bg-ws-ink/10"><RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} /></button>
          <button type="button" title={query ? 'Clear Search Results' : 'There is nothing to clear'} aria-label="Clear Search Results" disabled={!query} onClick={() => { setQuery(''); setNotice(''); }} className="rounded p-1 hover:bg-ws-ink/10 disabled:opacity-40"><CircleSlash className="size-4" /></button>
          <button type="button" title={flat ? 'View as Tree' : 'View as List'} aria-pressed={!flat} onClick={() => setFlat((value) => !value)} className={`rounded p-1 hover:bg-ws-ink/10 ${flat ? '' : 'text-ws-ink'}`}><ListTree className="size-4" /></button>
          <button type="button" title="Collapse All" onClick={() => setCollapsed(new Set(results.map((result) => result.file)))} className="rounded p-1 hover:bg-ws-ink/10"><ChevronsDownUp className="size-4" /></button>
        </div>
      </div>
      <div className="px-2 pb-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <button type="button" title="Toggle Replace" aria-expanded={replaceOpen} onClick={() => setReplaceOpen((value) => !value)} className="mt-[5px] shrink-0 rounded p-0.5 text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10">
            {replaceOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          <div className="min-w-0 flex-1 space-y-[1px]">
            <Field>
              <div className="flex h-full w-full min-w-0 items-center">
                <input ref={input} aria-label="Search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" className={`${field} px-2`} />
                {([['matchCase', 'Aa', 'Match Case', false], ['wholeWord', 'ab', 'Match Whole Word', true], ['regex', '.*', 'Use Regular Expression', false]] as const).map(([name, mark, title, underline]) => (
                  <button key={name} type="button" title={title} aria-pressed={flags[name]} onClick={() => setFlags((value) => ({ ...value, [name]: !value[name] }))} className={`${toggle} ${underline ? 'underline decoration-1 underline-offset-2' : ''} ${flags[name] ? pressed : ''}`}>{mark}</button>
                ))}
              </div>
            </Field>
            {replaceOpen && (
              <Field>
                <div className="flex h-full w-full min-w-0 items-center">
                  <input aria-label="Replace" value={replace} onChange={(event) => setReplace(event.target.value)} placeholder="Replace" className={`${field} px-2`} />
                  <button type="button" title="Preserve Case" aria-pressed={flags.preserveCase} onClick={() => setFlags((value) => ({ ...value, preserveCase: !value.preserveCase }))} className={`${toggle} ${flags.preserveCase ? pressed : ''}`}>AB</button>
                  <button type="button" data-search-action="replace-all" aria-label="Replace All" disabled={busy || !query || !matchCount} title={query && matchCount ? 'Replace All' : 'Search for something first'} onClick={() => void runReplace(visible)} className={`${toggle} disabled:opacity-40`}><ReplaceAll className="size-3.5" /></button>
                </div>
              </Field>
            )}
            {detailsOpen && (
              <div className="space-y-1 pt-1.5">
                <div>
                  <div className="mb-0.5 text-[13px]">files to include</div>
                  <Field>
                    <div className="flex h-full w-full min-w-0 items-center">
                      <input aria-label="Files to include" value={include} onChange={(event) => setInclude(event.target.value)} placeholder="e.g. *.ts, src/**/include" className={`${field} px-2`} />
                      <button type="button" title="Search only in Open Editors" aria-pressed={onlyOpenEditors} onClick={() => setOnlyOpenEditors((value) => !value)} className={`${toggle} ${onlyOpenEditors ? 'text-ws-ink' : 'text-[var(--ws-cccccc)]'}`}><BookOpen className="size-4" strokeWidth={1.75} /></button>
                    </div>
                  </Field>
                </div>
                <div>
                  <div className="mb-0.5 text-[13px]">files to exclude</div>
                  <Field>
                    <div className="flex h-full w-full min-w-0 items-center">
                      <input aria-label="Files to exclude" value={exclude} onChange={(event) => setExclude(event.target.value)} placeholder="e.g. *.test.ts, dist/" className={`${field} px-2`} />
                      <button type="button" title="Use Exclude Settings and Ignore Files" aria-pressed={useExcludeSettings} onClick={() => setUseExcludeSettings((value) => !value)} className={`${toggle} ${useExcludeSettings ? 'text-ws-ink' : 'opacity-40'}`}><Settings className="size-4" strokeWidth={1.75} /></button>
                    </div>
                  </Field>
                </div>
              </div>
            )}
          </div>
          <button type="button" title="Toggle Search Details" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((value) => !value)} className={`${replaceOpen ? 'mt-[28px]' : 'mt-[5px]'} h-[22px] w-4 shrink-0 rounded text-[12px] leading-none text-[var(--ws-c5c5c5)] hover:bg-ws-ink/10`}>···</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!projectPath && <p className="px-4 py-1 text-[13px] text-[var(--ws-9a9a9a)]">Open a folder to search.</p>}
        {query && (summary || results.length > 0) && (
          <p data-search-summary className="px-4 py-1 text-[12px] text-[var(--ws-8a8a8a)]">
            {matchCount} result{matchCount === 1 ? '' : 's'} in {visible.length} file{visible.length === 1 ? '' : 's'}{busy ? ' (searching…)' : ''}
            {summary?.truncated ? ' · the result limit was reached; narrow the search to see more' : ''}
          </p>
        )}
        {busy && !results.length && <p className="px-4 py-1 text-[12px] text-[var(--ws-8a8a8a)]">Searching…</p>}
        {notice && (
          <p data-search-notice className="flex items-center gap-2 px-4 py-1 text-[12px]">
            <span className="min-w-0 flex-1">{notice}</span>
            {undoId && <button type="button" data-search-action="undo" onClick={() => void undo()} className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[var(--ws-3794ff)] hover:bg-ws-ink/10"><Undo2 className="size-3" />Undo</button>}
          </p>
        )}
        {message && <p role="alert" className="px-4 py-1 text-[12px] text-[var(--ws-f48771)]">{message}</p>}
        {query && !busy && summary && !results.length && !message && <p className="px-4 py-1 text-[13px] text-[var(--ws-9a9a9a)]">No results found.</p>}
        {flat ? visible.flatMap((result) => result.matches.map((match) => resultLine(result, match))) : visible.map((result) => {
          const rel = relative(result.file);
          const name = rel.split(/[/\\]/).pop() || rel;
          const dir = rel.slice(0, Math.max(0, rel.length - name.length)).replace(/[/\\]$/, '');
          const closed = collapsed.has(result.file);
          const count = result.matches.filter((match) => !dismissed.has(key(result.file, match.offset))).length;
          if (!count) return null;
          return (
            <section key={result.file} data-search-file={rel}>
              <div className="group flex h-[22px] items-center hover:bg-ws-ink/[0.08]">
                <button type="button" onClick={() => setCollapsed((value) => { const next = new Set(value); if (next.has(result.file)) next.delete(result.file); else next.add(result.file); return next; })} className="flex min-w-0 flex-1 items-center gap-1 px-2 text-left text-[13px]">
                  {closed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                  <File className="size-3.5 shrink-0 text-[var(--ws-75beff)]" />
                  <span className="truncate">{name}</span>
                  <span className="truncate text-[12px] text-[var(--ws-8a8a8a)]">{dir}</span>
                  {result.unsaved && <span title="Unsaved changes: searched in the editor, not replaced" className="shrink-0 text-[11px] text-[var(--ws-c8a15a)]">●</span>}
                </button>
                <span className="hidden shrink-0 items-center group-hover:flex">
                  {showReplace && !result.unsaved && <button type="button" title="Replace All in File" aria-label={`Replace all in ${name}`} onClick={() => void runReplace([result])} className={toggle}><ReplaceAll className="size-3.5" /></button>}
                  <button type="button" title="Dismiss" aria-label={`Dismiss ${name}`} onClick={() => setDismissed((value) => new Set(value).add(key(result.file)))} className={toggle}><X className="size-3.5" /></button>
                </span>
                <span className="shrink-0 px-2 text-[11px] text-[var(--ws-8a8a8a)] group-hover:hidden">{count}</span>
              </div>
              {!closed && result.matches.map((match) => resultLine(result, match))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
