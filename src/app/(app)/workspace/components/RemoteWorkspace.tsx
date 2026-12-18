'use client';

// Remote development: a project folder on a saved VPS profile, opened in the Code Workspace. Folders list on demand
// over SFTP, a text file opens in the editor, Save writes it back (refused when the file changed on the server since
// it was read), entries are created, renamed, moved (by dragging or Move…) and (after a confirmation that names the count) deleted from the tree,
// Search runs the server's own find and grep, and the terminal is an SSH shell that starts in the project folder. Everything goes through
// /api/workspace/remote (src/lib/workspace-remote.ts) and the existing SSH terminal; credentials never reach the page.
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { OnMount } from '@monaco-editor/react';
import { ChevronDown, ChevronRight, Circle, FileInput, FilePlus, FolderPlus, FolderTree, Pencil, RefreshCw, Save, Search, Server, TerminalSquare, Trash2, X } from 'lucide-react';
import { useTheme } from 'next-themes';
import { workbenchRequest } from '@/features/remote/client';
import { askText, checkEntryName } from '@/lib/ask-text';
import { confirmDelete } from '@/lib/confirm-delete';
import { getLanguage } from './FileTreeNode';

const MonacoEditor = dynamic(() => import('@/components/common/monaco').then((m) => m.Editor), { ssr: false });
const TerminalView = dynamic(() => import('@/features/terminal/TerminalView').then((m) => m.TerminalView), { ssr: false });

export type RemoteProject = { profileId: string; profileName: string; root: string };
type Entry = { name: string; path: string; type: 'directory' | 'file' | 'link' | 'other'; size: number };
type OpenRemoteFile = { path: string; content: string; saved: string; hash: string };
const endpoint = '/api/workspace/remote';
const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

const rowAction = 'shrink-0 rounded p-0.5 hover:bg-ws-ink/10';
const DRAG_TYPE = 'application/x-vibeforge-remote-path';
type Match = { path: string; line: number; text: string };
/** One name in one folder: the shared rules, and no "/" (the server route takes a single name). */
const checkRemoteName = (value: string) => checkEntryName(value) ?? (value.includes('/') ? 'A name cannot contain "/".' : null);

type TreeProps = {
  project: RemoteProject; path: string; depth: number; active: string;
  /** Raised per folder after a change in it, so only that folder is listed again and the others stay expanded. */
  revisions: Record<string, number>;
  onOpen: (path: string) => void;
  onCreate: (parent: string, kind: 'file' | 'directory') => void;
  onRename: (entry: Entry, parent: string) => void;
  onDelete: (entry: Entry, parent: string) => void;
  /** Without a folder it asks for one. */
  onMove: (entry: Pick<Entry, 'name' | 'path'>, folder?: string) => void;
};

function Folder({ project, path, depth, active, revisions, onOpen, onCreate, onRename, onDelete, onMove }: TreeProps) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [revision, setRevision] = useState(0);
  const [dropTarget, setDropTarget] = useState('');
  const changed = revisions[path] ?? 0;
  useEffect(() => {
    const controller = new AbortController();
    workbenchRequest<{ entries: Entry[] }>(endpoint, { action: 'list', id: project.profileId, root: project.root, path }, controller.signal)
      .then((reply) => { setEntries(reply.entries); setError(''); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [project.profileId, project.root, path, revision, changed]);
  if (error) return <p className="px-2 py-1 text-[12px] text-[var(--ws-f0a0a0)]" style={{ paddingLeft: 8 + depth * 12 }}>{error} <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>;
  if (!entries) return <p className="px-2 py-1 text-[12px] text-[var(--ws-8a8a8a)]" style={{ paddingLeft: 8 + depth * 12 }}>Loading…</p>;
  if (!entries.length && depth === 0) return <p className="px-2 py-1 text-[12px] text-[var(--ws-8a8a8a)]">This folder is empty.</p>;
  return (
    <div role={depth === 0 ? 'tree' : 'group'} aria-label={depth === 0 ? 'Remote files' : undefined}>
      {entries.map((entry) => {
        const folder = entry.type === 'directory';
        const expanded = folder && open[entry.path];
        return (
          <div key={entry.path}>
            <div className={`group/row flex w-full min-w-0 items-center pr-1 hover:bg-ws-ink/[0.06] ${dropTarget === entry.path ? 'bg-sky-400/20' : entry.path === active ? 'bg-ws-ink/[0.08]' : ''}`}
              onDragOver={folder ? (event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); event.stopPropagation(); setDropTarget(entry.path); } } : undefined}
              onDragLeave={folder ? () => setDropTarget('') : undefined}
              onDrop={folder ? (event) => { const path = event.dataTransfer.getData(DRAG_TYPE); setDropTarget(''); if (path) { event.preventDefault(); event.stopPropagation(); onMove({ path, name: path.split('/').pop() ?? path }, entry.path); } } : undefined}>
              <button
                type="button" role="treeitem" aria-expanded={folder ? Boolean(expanded) : undefined} aria-selected={entry.path === active}
                data-remote-path={entry.path} title={entry.path} draggable
                onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, entry.path); event.dataTransfer.effectAllowed = 'move'; }}
                onClick={() => { if (folder) setOpen((state) => ({ ...state, [entry.path]: !state[entry.path] })); else if (entry.type === 'file' || entry.type === 'link') onOpen(entry.path); }}
                onKeyDown={(event) => {
                  if (event.key === 'F2') { event.preventDefault(); onRename(entry, path); }
                  if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) { event.preventDefault(); onDelete(entry, path); }
                }}
                className="flex min-w-0 flex-1 items-center gap-1 py-[3px] pr-1 text-left text-[13px]"
                style={{ paddingLeft: 8 + depth * 12 }}
              >
                {folder ? (expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />) : <span className="w-3.5 shrink-0" />}
                <span className="truncate">{entry.name}</span>
              </button>
              {/* Takes no room until the row is hovered or holds the focus, so names are not cut off. */}
              <div className="flex w-0 shrink-0 overflow-hidden group-focus-within/row:w-auto group-hover/row:w-auto">
              {folder && <button type="button" aria-label={`New file in ${entry.name}`} title="New File" onClick={() => { setOpen((state) => ({ ...state, [entry.path]: true })); onCreate(entry.path, 'file'); }} className={rowAction}><FilePlus className="size-3.5" /></button>}
              {folder && <button type="button" aria-label={`New folder in ${entry.name}`} title="New Folder" onClick={() => { setOpen((state) => ({ ...state, [entry.path]: true })); onCreate(entry.path, 'directory'); }} className={rowAction}><FolderPlus className="size-3.5" /></button>}
              <button type="button" aria-label={`Rename ${entry.name}`} title="Rename (F2)" onClick={() => onRename(entry, path)} className={rowAction}><Pencil className="size-3.5" /></button>
              <button type="button" aria-label={`Move ${entry.name}`} title="Move to Folder" onClick={() => onMove(entry)} className={rowAction}><FileInput className="size-3.5" /></button>
              <button type="button" aria-label={`Delete ${entry.name}`} title="Delete" onClick={() => onDelete(entry, path)} className={rowAction}><Trash2 className="size-3.5" /></button>
              </div>
            </div>
            {expanded && <Folder project={project} path={entry.path} depth={depth + 1} active={active} revisions={revisions} onOpen={onOpen} onCreate={onCreate} onRename={onRename} onDelete={onDelete} onMove={onMove} />}
          </div>
        );
      })}
    </div>
  );
}

function SearchPanel({ project, onOpen }: { project: RemoteProject; onOpen: (path: string, line: number) => void }) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState({ caseSensitive: false, wholeWord: false, regex: false });
  const [result, setResult] = useState<{ root: string; matches: Match[]; truncated: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const search = async () => {
    running.current?.abort();
    if (!query) return;
    const controller = running.current = new AbortController();
    setBusy(true); setError('');
    try {
      const reply = await workbenchRequest<{ root: string; matches: Match[]; truncated: boolean }>(endpoint, { action: 'search', id: project.profileId, root: project.root, query, ...options }, controller.signal);
      if (running.current === controller) setResult(reply);
    } catch (failure) {
      if (running.current === controller && !controller.signal.aborted) { setError((failure as Error).message); setResult(null); }
    } finally { if (running.current === controller) { running.current = null; setBusy(false); } }
  };
  const groups = new Map<string, Match[]>();
  for (const match of result?.matches ?? []) groups.set(match.path, [...(groups.get(match.path) ?? []), match]);
  const toggle = (key: keyof typeof options, label: string, text: string) => (
    <button type="button" aria-label={label} title={label} aria-pressed={options[key]} onClick={() => setOptions((value) => ({ ...value, [key]: !value[key] }))}
      className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${options[key] ? 'bg-ws-ink/15' : 'text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10'}`}>{text}</button>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form className="space-y-1 px-2 pb-2" onSubmit={(event) => { event.preventDefault(); void search(); }}>
        <input autoFocus value={query} maxLength={500} onChange={(event) => setQuery(event.target.value)} aria-label="Search text on the server" placeholder="Search, then press Enter"
          className="w-full rounded border border-ws-ink/15 bg-transparent px-2 py-1 text-[12px] outline-none focus:border-sky-400/60" />
        <div className="flex items-center gap-1">
          {toggle('caseSensitive', 'Match Case', 'Aa')}{toggle('wholeWord', 'Match Whole Word', 'ab')}{toggle('regex', 'Use Regular Expression', '.*')}
          {busy ? <button type="button" onClick={() => { running.current?.abort(); running.current = null; setBusy(false); }} className="ml-auto rounded px-2 py-0.5 text-[12px] hover:bg-ws-ink/10">Cancel</button>
            : <button type="submit" disabled={!query} className="ml-auto rounded px-2 py-0.5 text-[12px] hover:bg-ws-ink/10 disabled:opacity-40">Search</button>}
        </div>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 text-[12px]" aria-label="Remote search results" role="region">
        <p role={error ? 'alert' : 'status'} className={`px-2 pb-1 ${error ? 'text-[var(--ws-f0a0a0)]' : 'text-[var(--ws-8a8a8a)]'}`}>
          {busy ? 'Searching on the server…' : error || (result ? (result.matches.length ? `${result.truncated ? 'The first ' : ''}${result.matches.length} ${result.matches.length === 1 ? 'result' : 'results'} in ${groups.size} ${groups.size === 1 ? 'file' : 'files'}` : 'No results.') : 'Dependencies, build output, binary files and files over 2 MB are left out.')}
        </p>
        {[...groups].map(([path, matches]) => (
          <section key={path}>
            <p className="truncate px-2 pt-1 font-medium" title={path}>{path.slice(result!.root.length).replace(/^\//, '')}</p>
            {matches.map((match) => (
              <button key={match.line} type="button" data-remote-match={`${match.path}:${match.line}`} onClick={() => onOpen(match.path, match.line)} className="flex w-full min-w-0 gap-2 py-0.5 pl-4 pr-2 text-left hover:bg-ws-ink/[0.06]">
                <span className="shrink-0 text-[var(--ws-8a8a8a)]">{match.line}</span><span className="truncate font-mono">{match.text.trim()}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

export function RemoteWorkspace({ project, onClose }: { project: RemoteProject; onClose: () => void }) {
  const [files, setFiles] = useState<OpenRemoteFile[]>([]);
  const [active, setActive] = useState('');
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [treeKey, setTreeKey] = useState(0);
  const [searching, setSearching] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const reveal = useRef<{ path: string; line: number } | null>(null);
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const { resolvedTheme } = useTheme();
  const current = files.find((file) => file.path === active);
  const filesRef = useRef(files);
  useEffect(() => { filesRef.current = files; });
  const dirty = files.filter((file) => file.content !== file.saved).length;

  const openFile = async (path: string) => {
    setActive(path);
    if (filesRef.current.some((file) => file.path === path)) return;
    try {
      const reply = await workbenchRequest<{ path: string; content: string; hash: string }>(endpoint, { action: 'read', id: project.profileId, root: project.root, path });
      setFiles((list) => (list.some((file) => file.path === path) ? list : [...list, { path, content: reply.content, saved: reply.content, hash: reply.hash }]));
      setNotice(null);
    } catch (error) {
      setNotice({ text: (error as Error).message, tone: 'error' });
      setActive((value) => (value === path ? '' : value));
    }
  };

  // A search result opens at its line: at once in the editor on screen, otherwise when the editor of that file mounts.
  const showLine = () => {
    const target = reveal.current;
    const editor = editorRef.current;
    if (!target || !editor?.getModel()?.uri.path.endsWith(`vfs-remote/${project.profileId}${target.path}`)) return;
    reveal.current = null;
    const lineNumber = Math.min(target.line, editor.getModel()!.getLineCount());
    editor.setPosition({ lineNumber, column: 1 });
    editor.revealLineInCenter(lineNumber);
    editor.focus();
  };
  const openMatch = async (path: string, line: number) => {
    reveal.current = { path, line };
    await openFile(path);
    showLine();
  };

  const save = async (path = active) => {
    const file = filesRef.current.find((item) => item.path === path);
    if (!file || saving) return;
    setSaving(true);
    try {
      const reply = await workbenchRequest<{ hash: string }>(endpoint, { action: 'write', id: project.profileId, root: project.root, path, content: file.content, expectedHash: file.hash });
      setFiles((list) => list.map((item) => (item.path === path ? { ...item, saved: file.content, hash: reply.hash } : item)));
      setNotice({ text: `Saved ${path} on ${project.profileName}.`, tone: 'info' });
    } catch (error) {
      setNotice({ text: (error as Error).message, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const reload = async (path = active) => {
    try {
      const reply = await workbenchRequest<{ path: string; content: string; hash: string }>(endpoint, { action: 'read', id: project.profileId, root: project.root, path });
      setFiles((list) => list.map((item) => (item.path === path ? { path, content: reply.content, saved: reply.content, hash: reply.hash } : item)));
      setNotice({ text: `Reloaded ${path} from the server.`, tone: 'info' });
    } catch (error) {
      setNotice({ text: (error as Error).message, tone: 'error' });
    }
  };

  const request = <T,>(body: Record<string, unknown>) => workbenchRequest<T>(endpoint, { id: project.profileId, root: project.root, ...body });
  const relist = (folder: string) => setRevisions((value) => ({ ...value, [folder]: (value[folder] ?? 0) + 1 }));
  const fail = (error: unknown) => setNotice({ text: (error as Error).message, tone: 'error' });

  const createEntry = async (parent: string, kind: 'file' | 'directory') => {
    const what = kind === 'file' ? 'file' : 'folder';
    const name = await askText(`New ${what} on ${project.profileName}`, { label: `Name in ${parent}`, confirm: 'Create', check: checkRemoteName });
    if (!name) return;
    try {
      const reply = await request<{ path: string }>({ action: 'create', parent, name, kind });
      relist(parent);
      setNotice({ text: `Created ${reply.path}.`, tone: 'info' });
      if (kind === 'file') await openFile(`${parent === '/' ? '' : parent}/${name}`);
    } catch (error) { fail(error); }
  };

  // Open tabs follow a renamed or moved entry and keep their unsaved text.
  const follow = (from: string, to: string) => {
    const moved = (path: string) => (path === from ? to : path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path);
    setFiles((list) => list.map((file) => ({ ...file, path: moved(file.path) })));
    setActive(moved);
  };

  const moveEntry = async (entry: Pick<Entry, 'name' | 'path'>, folder?: string) => {
    const parent = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/';
    const relative = parent === project.root ? '' : parent.slice(project.root === '/' ? 1 : project.root.length + 1);
    const to = folder ?? await askText(`Move ${entry.name}`, { label: 'Folder in the project (. is the project folder)', value: relative || '.', confirm: 'Move', check: (value) => ((value.trim().replace(/\/+$/, '') || '.') === (relative || '.') ? 'Enter a different folder.' : null) });
    if (!to || to === parent) return;
    try {
      const { path: target } = await request<{ path: string }>({ action: 'move', path: entry.path, folder: to });
      follow(entry.path, target);
      relist(parent);
      relist(target.slice(0, target.lastIndexOf('/')) || '/');
      setNotice({ text: `Moved to ${target}.`, tone: 'info' });
    } catch (error) { fail(error); }
  };

  const renameEntry = async (entry: Entry, parent: string) => {
    const name = await askText(`Rename ${entry.name}`, { label: `New name in ${parent}`, value: entry.name, confirm: 'Rename', check: (value) => checkRemoteName(value) ?? (value === entry.name ? 'Enter a different name.' : null) });
    if (!name) return;
    try {
      await request({ action: 'rename', path: entry.path, name });
      const target = `${parent === '/' ? '' : parent}/${name}`;
      follow(entry.path, target);
      relist(parent);
      setNotice({ text: `Renamed to ${target}.`, tone: 'info' });
    } catch (error) { fail(error); }
  };

  const deleteEntry = async (entry: Entry, parent: string) => {
    try {
      const plan = await request<{ path: string; directory: boolean; entries: number }>({ action: 'describe-delete', path: entry.path });
      const inside = (path: string) => path === entry.path || path.startsWith(`${entry.path}/`);
      const unsaved = filesRef.current.filter((file) => inside(file.path) && file.content !== file.saved).length;
      const inner = plan.entries - 1;
      const { isConfirmed } = await confirmDelete(`Delete ${entry.name}?`, [
        // Short path: the dialog does not break a long unbroken one.
        `“${plan.path.startsWith(`${project.root}/`) ? plan.path.slice(project.root.length + 1) : entry.name}” on ${project.profileName}${inner ? ` and the ${inner} ${inner === 1 ? 'entry' : 'entries'} inside it` : ''} will be deleted from the server. This cannot be undone.`,
        unsaved ? `${unsaved} open ${unsaved === 1 ? 'file has' : 'files have'} unsaved changes that will be lost.` : '',
      ].filter(Boolean).join(' '));
      if (!isConfirmed) return;
      try {
        await request({ action: 'delete', path: entry.path, entries: plan.entries });
      } finally {
        relist(parent); // A delete that stopped half-way removed something too.
      }
      const rest = filesRef.current.filter((file) => !inside(file.path));
      setFiles(rest);
      setActive((value) => (inside(value) ? rest.at(-1)?.path ?? '' : value));
      setNotice({ text: `Deleted ${plan.path} from ${project.profileName}.`, tone: 'info' });
    } catch (error) { fail(error); }
  };

  const closeFile = (path: string) => {
    const file = filesRef.current.find((item) => item.path === path);
    if (file && file.content !== file.saved && !window.confirm(`${path} has unsaved changes. Close it without saving?`)) return;
    const rest = filesRef.current.filter((item) => item.path !== path);
    setFiles(rest);
    if (active === path) setActive(rest.at(-1)?.path ?? '');
  };

  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.onDidDispose(() => { if (editorRef.current === editor) editorRef.current = null; });
    showLine();
    editor.addAction({ id: 'vibeforge.remote.save', label: 'Save to Server', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS], run: () => { void saveRef.current(); } });
  };

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (filesRef.current.some((file) => file.content !== file.saved)) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const leave = () => {
    if (dirty && !window.confirm(`${dirty} remote file${dirty === 1 ? ' has' : 's have'} unsaved changes. Close the remote project anyway?`)) return;
    onClose();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--ws-141414)] text-ws-ink" data-remote-workspace>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-ws-ink/10 px-3 text-[12px]">
        <Server className="size-3.5 shrink-0 text-[var(--ws-b5b5b5)]" />
        <span className="max-w-48 shrink-0 truncate font-medium" title={project.profileName}>{project.profileName}</span>
        <span className="min-w-0 truncate font-mono text-[var(--ws-8d8d8d)]" title={project.root}>{project.root}</span>
        <span className="ml-auto" />
        {notice && <span role={notice.tone === 'error' ? 'alert' : 'status'} className={`min-w-0 max-w-[50%] truncate ${notice.tone === 'error' ? 'text-[var(--ws-f0a0a0)]' : 'text-[var(--ws-8d8d8d)]'}`} title={notice.text}>{notice.text}</span>}
        <button type="button" aria-label="Toggle remote terminal" aria-pressed={terminalOpen} onClick={() => setTerminalOpen((value) => !value)} className="shrink-0 rounded p-1 hover:bg-ws-ink/10"><TerminalSquare className="size-4" /></button>
        <button type="button" onClick={leave} className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 hover:bg-ws-ink/10">Close remote project</button>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col border-r border-ws-ink/10">
          <div className="flex h-8 items-center gap-1 px-2 text-[11px] uppercase tracking-wide text-[var(--ws-8a8a8a)]">
            {searching ? <Search className="size-3.5 shrink-0" /> : <FolderTree className="size-3.5 shrink-0" />} <span className="mr-auto truncate">{searching ? 'Search' : 'Remote explorer'}</span>
            <button type="button" aria-label="Search in the remote project" title="Search" aria-pressed={searching} onClick={() => setSearching((value) => !value)} className={`rounded p-1 hover:bg-ws-ink/10 ${searching ? 'bg-ws-ink/15' : ''}`}><Search className="size-3.5" /></button>
            <button type="button" aria-label="New file in the remote project" title="New File" onClick={() => void createEntry(project.root, 'file')} className="rounded p-1 hover:bg-ws-ink/10"><FilePlus className="size-3.5" /></button>
            <button type="button" aria-label="New folder in the remote project" title="New Folder" onClick={() => void createEntry(project.root, 'directory')} className="rounded p-1 hover:bg-ws-ink/10"><FolderPlus className="size-3.5" /></button>
            <button type="button" aria-label="Refresh remote explorer" title="Refresh" onClick={() => setTreeKey((value) => value + 1)} className="rounded p-1 hover:bg-ws-ink/10"><RefreshCw className="size-3.5" /></button>
          </div>
          {searching && <SearchPanel project={project} onOpen={(path, line) => void openMatch(path, line)} />}
          {/* Kept while searching, so the folders stay open. Dropping on the empty area moves to the project folder. */}
          <div className={`min-h-0 flex-1 overflow-y-auto pb-2 ${searching ? 'hidden' : ''}`} data-remote-tree
            onDragOver={(event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); }}
            onDrop={(event) => { const path = event.dataTransfer.getData(DRAG_TYPE); if (path) { event.preventDefault(); void moveEntry({ path, name: path.split('/').pop() ?? path }, project.root); } }}>
            <Folder key={treeKey} project={project} path={project.root} depth={0} active={active} revisions={revisions} onOpen={(path) => void openFile(path)}
              onCreate={(parent, kind) => void createEntry(parent, kind)} onRename={(entry, parent) => void renameEntry(entry, parent)} onDelete={(entry, parent) => void deleteEntry(entry, parent)} onMove={(entry, folder) => void moveEntry(entry, folder)} />
          </div>
        </aside>
        <section className="flex min-w-0 flex-1 flex-col">
          <div role="tablist" aria-label="Open remote files" className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-ws-ink/10">
            {files.map((file) => {
              const changed = file.content !== file.saved;
              const name = file.path.split('/').pop();
              return (
                <div key={file.path} role="tab" aria-selected={file.path === active} title={file.path} className={`group flex items-center gap-1 border-r border-ws-ink/10 px-3 text-[12px] ${file.path === active ? 'bg-ws-ink/[0.07]' : ''}`}>
                  <button type="button" onClick={() => setActive(file.path)}>{name}</button>
                  {changed ? <Circle aria-label="Unsaved changes" className="size-2.5 fill-current" /> : null}
                  <button type="button" aria-label={`Close ${name}`} onClick={() => closeFile(file.path)} className="rounded p-0.5 opacity-60 hover:bg-ws-ink/10 hover:opacity-100"><X className="size-3" /></button>
                </div>
              );
            })}
            {current && (
              <div className="ml-auto flex items-center gap-1 px-2">
                <button type="button" onClick={() => void reload()} className="rounded px-2 py-0.5 text-[12px] hover:bg-ws-ink/10">Reload</button>
                <button type="button" disabled={saving || current.content === current.saved} onClick={() => void save()} className="flex items-center gap-1 rounded px-2 py-0.5 text-[12px] hover:bg-ws-ink/10 disabled:opacity-40"><Save className="size-3.5" />{saving ? 'Saving…' : 'Save to server'}</button>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1">
            {current ? (
              <MonacoEditor
                key={current.path}
                path={`vfs-remote/${project.profileId}${current.path}`}
                language={getLanguage(current.path.split('/').pop() ?? '')}
                value={current.content}
                theme={resolvedTheme === 'light' ? 'vs' : 'vs-dark'}
                onMount={onMount}
                onChange={(value) => setFiles((list) => list.map((item) => (item.path === current.path ? { ...item, content: value ?? '' } : item)))}
                options={{ fontSize: 13, minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false }}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-[13px] text-[var(--ws-8a8a8a)]">Choose a file in the remote explorer to open it.</div>
            )}
          </div>
          {terminalOpen && (
            <div className="relative h-56 shrink-0 overflow-hidden border-t border-ws-ink/10" role="region" aria-label="Remote terminal">
              <TerminalView spec={{ vpsId: project.profileId, startup: `cd ${shellQuote(project.root)}` }} visible />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
