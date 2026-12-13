'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { BookOpen, ChevronDown, ChevronRight, ChevronsDownUp, CircleSlash, File, ListTree, RefreshCw, Replace, Settings } from 'lucide-react';

type Match = { file: string; line: number; text: string; start: number; end: number };
type Flags = { matchCase: boolean; wholeWord: boolean; regex: boolean; preserveCase: boolean };

const toggle = 'flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[11px] leading-none text-[#c5c5c5] hover:bg-white/10';
const pressed = 'bg-white/15 text-white';

function Field({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[26px] w-full min-w-0 items-center overflow-hidden rounded-[2px] border border-transparent bg-[#3c3c3c] focus-within:border-[#007fd4]">
      {children}
    </div>
  );
}

export function WorkspaceSearch({ projectPath, openFiles = [], onOpen }: { projectPath: string; openFiles?: string[]; onOpen: (file: string, line: number) => void }) {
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
  const [matches, setMatches] = useState<Match[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [flat, setFlat] = useState(false);
  const editors = openFiles.join('\0');

  useEffect(() => {
    if (!projectPath || !query.trim()) { setMatches([]); setTruncated(false); setMessage(''); setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      void fetch('/api/workspace/search', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: projectPath, query, include, exclude, ...flags, useExcludeSettings, onlyOpenEditors, files: editors ? editors.split('\0') : [] }),
      }).then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Search failed.');
        setMatches(data.matches || []);
        setTruncated(Boolean(data.truncated));
        setMessage('');
      }).catch((error) => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Search failed.');
      }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, 250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [projectPath, query, include, exclude, flags, useExcludeSettings, onlyOpenEditors, editors, revision]);

  async function replaceAll() {
    if (!projectPath || !query.trim()) return;
    setBusy(true);
    try {
      const response = await fetch('/api/workspace/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: projectPath, query, replace, include, exclude, ...flags, useExcludeSettings, onlyOpenEditors, files: editors ? editors.split('\0') : [], replaceAll: true }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Replace failed.');
      setNotice(data.replaced ? `Replaced text in ${data.replaced} files.` : 'No matches to replace.');
      setRevision((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Replace failed.');
    } finally { setBusy(false); }
  }

  const groups = new Map<string, Match[]>();
  for (const match of matches) {
    const list = groups.get(match.file) || [];
    list.push(match);
    groups.set(match.file, list);
  }
  const input = 'h-full min-w-0 flex-1 bg-transparent text-[13px] text-[#cccccc] outline-none placeholder:text-[#989898]';

  function resultLine(entry: Match) {
    const start = Math.max(0, Math.min(entry.start, entry.text.length));
    const end = Math.max(start, Math.min(entry.end, entry.text.length));
    return (
      <button key={`${entry.file}:${entry.line}:${start}`} type="button" onClick={() => onOpen(entry.file, entry.line)} className="flex h-[22px] w-full items-center gap-2 pl-7 pr-2 text-left text-[13px] hover:bg-white/[0.08]">
        <span className="w-8 shrink-0 text-right text-[#858585]">{entry.line}</span>
        <span className="truncate text-[#cccccc]">{entry.text.slice(0, start)}<span className="rounded-[2px] bg-[#515c6a] text-white">{entry.text.slice(start, end)}</span>{entry.text.slice(end)}</span>
      </button>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#181818] text-[#cccccc]">
      <div className="flex h-[35px] shrink-0 items-center justify-between px-3">
        <span className="text-[11px] font-medium tracking-wide">SEARCH</span>
        <div className="flex items-center text-[#c5c5c5]">
          <button type="button" title="Refresh" onClick={() => setRevision((value) => value + 1)} className="rounded p-1 hover:bg-white/10"><RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} /></button>
          <button type="button" title="Clear Search Results" onClick={() => { setQuery(''); setMatches([]); setNotice(''); }} className="rounded p-1 hover:bg-white/10"><CircleSlash className="size-4" /></button>
          <button type="button" title={flat ? 'View as Tree' : 'View as List'} aria-pressed={!flat} onClick={() => setFlat((value) => !value)} className={`rounded p-1 hover:bg-white/10 ${flat ? '' : 'text-white'}`}><ListTree className="size-4" /></button>
          <button type="button" title="Collapse All" onClick={() => setCollapsed(new Set(groups.keys()))} className="rounded p-1 hover:bg-white/10"><ChevronsDownUp className="size-4" /></button>
        </div>
      </div>
      <div className="px-2 pb-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <button type="button" title="Toggle Replace" aria-expanded={replaceOpen} onClick={() => setReplaceOpen((value) => !value)} className="mt-[5px] shrink-0 rounded p-0.5 text-[#c5c5c5] hover:bg-white/10">
            {replaceOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          <div className="min-w-0 flex-1 space-y-[1px]">
            <Field>
              <div className="flex h-full w-full min-w-0 items-center">
                <input aria-label="Search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" className={`${input} px-2`} />
                {([['matchCase', 'Aa', 'Match Case', false], ['wholeWord', 'ab', 'Match Whole Word', true], ['regex', '.*', 'Use Regular Expression', false]] as const).map(([key, mark, title, underline]) => (
                  <button key={key} type="button" title={title} aria-pressed={flags[key]} onClick={() => setFlags((value) => ({ ...value, [key]: !value[key] }))} className={`${toggle} ${underline ? 'underline decoration-1 underline-offset-2' : ''} ${flags[key] ? pressed : ''}`}>{mark}</button>
                ))}
              </div>
            </Field>
            {replaceOpen && (
              <Field>
                <div className="flex h-full w-full min-w-0 items-center">
                  <input aria-label="Replace" value={replace} onChange={(event) => setReplace(event.target.value)} placeholder="Replace" className={`${input} px-2`} />
                  <button type="button" title="Preserve Case" aria-pressed={flags.preserveCase} onClick={() => setFlags((value) => ({ ...value, preserveCase: !value.preserveCase }))} className={`${toggle} ${flags.preserveCase ? pressed : ''}`}>AB</button>
                  <button type="button" title="Replace All" disabled={busy || !query.trim()} onClick={() => void replaceAll()} className={`${toggle} disabled:opacity-40`}><Replace className="size-3.5" /></button>
                </div>
              </Field>
            )}
            {detailsOpen && (
              <div className="space-y-1 pt-1.5">
                <div>
                  <div className="mb-0.5 text-[13px]">files to include</div>
                  <Field>
                    <div className="flex h-full w-full min-w-0 items-center">
                      <input aria-label="Files to include" value={include} onChange={(event) => setInclude(event.target.value)} className={`${input} px-2`} />
                      <button type="button" title="Search only in Open Editors" aria-pressed={onlyOpenEditors} onClick={() => setOnlyOpenEditors((value) => !value)} className={`${toggle} ${onlyOpenEditors ? 'text-white' : 'text-[#cccccc]'}`}><BookOpen className="size-4" strokeWidth={1.75} /></button>
                    </div>
                  </Field>
                </div>
                <div>
                  <div className="mb-0.5 text-[13px]">files to exclude</div>
                  <Field>
                    <div className="flex h-full w-full min-w-0 items-center">
                      <input aria-label="Files to exclude" value={exclude} onChange={(event) => setExclude(event.target.value)} className={`${input} px-2`} />
                      <button type="button" title="Use Exclude Settings and Ignore Files" aria-pressed={useExcludeSettings} onClick={() => setUseExcludeSettings((value) => !value)} className={`${toggle} ${useExcludeSettings ? 'text-white' : 'opacity-40'}`}><Settings className="size-4" strokeWidth={1.75} /></button>
                    </div>
                  </Field>
                </div>
              </div>
            )}
          </div>
          <button type="button" title="Toggle Search Details" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((value) => !value)} className={`${replaceOpen ? 'mt-[28px]' : 'mt-[5px]'} h-[22px] w-4 shrink-0 rounded text-[12px] leading-none text-[#c5c5c5] hover:bg-white/10`}>···</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!projectPath && <p className="px-4 py-1 text-[13px] text-[#9a9a9a]">Open a folder to search.</p>}
        {busy && <p className="px-4 py-1 text-[12px] text-[#8a8a8a]">Searching…</p>}
        {notice && <p className="px-4 py-1 text-[12px]">{notice}</p>}
        {message && <p className="px-4 py-1 text-[12px] text-[#f48771]">{message}</p>}
        {query.trim() && !busy && !matches.length && !message && <p className="px-4 py-1 text-[13px] text-[#9a9a9a]">No results found.</p>}
        {truncated && <p className="px-4 py-1 text-[11px] text-[#8a8a8a]">Showing the first 200 matches.</p>}
        {flat ? matches.map(resultLine) : [...groups].map(([file, entries]) => {
          const relative = projectPath && file.startsWith(projectPath) ? file.slice(projectPath.length).replace(/^[/\\]/, '') : file;
          const name = relative.split(/[/\\]/).pop() || relative;
          const dir = relative.slice(0, Math.max(0, relative.length - name.length)).replace(/[/\\]$/, '');
          const closed = collapsed.has(file);
          return (
            <section key={file}>
              <button type="button" onClick={() => setCollapsed((value) => { const next = new Set(value); if (next.has(file)) next.delete(file); else next.add(file); return next; })} className="flex h-[22px] w-full items-center gap-1 px-2 text-left text-[13px] hover:bg-white/[0.08]">
                {closed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                <File className="size-3.5 shrink-0 text-[#75beff]" />
                <span className="truncate">{name}</span>
                <span className="truncate text-[12px] text-[#8a8a8a]">{dir}</span>
                <span className="ml-auto shrink-0 text-[11px] text-[#8a8a8a]">{entries.length}</span>
              </button>
              {!closed && entries.map(resultLine)}
            </section>
          );
        })}
      </div>
    </div>
  );
}
