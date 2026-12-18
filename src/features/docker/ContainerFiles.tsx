'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, File, Folder, Link2, RefreshCw } from 'lucide-react';
import { TerminalView } from '@/features/terminal/TerminalView';
import { chooseFolder, docker } from './client';
import { buttonClass, inputClass } from './ui';
import type { ContainerRow } from './ContainersPanel';

type Entry = { name: string; kind: string; size: number; permissions: string; owner: string; modified: string; link?: string };
const shells = ['sh', 'bash', 'ash', 'zsh'];

/** An interactive TTY in the container (docker exec -it) in the workspace terminal. Closing it leaves the container running. */
export function ShellTab({ context, row }: { context: string; row: ContainerRow }) {
  const [shell, setShell] = useState('sh');
  const [open, setOpen] = useState<{ endpoint: string; id: string; shell: string } | null>(null);
  const [error, setError] = useState('');
  const spec = useMemo(() => (open ? { docker: { endpoint: open.endpoint, container: open.id, shell: open.shell } } : null), [open]);
  if (row.state !== 'running') return <p className="text-sm text-muted-foreground">Start the container to open a shell in it.</p>;
  async function start() {
    setError('');
    try {
      const target = await docker<{ endpoint: string; id: string }>({ action: 'exec-target', context, id: row.id });
      setOpen({ endpoint: target.endpoint, id: target.id, shell });
    } catch (failure) { setError((failure as Error).message); }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-muted-foreground">Shell
          <select aria-label="Container shell" className="rounded border border-border bg-background px-1 py-1 text-xs" value={shell} disabled={Boolean(open)} title={open ? 'Close the shell to choose another one' : undefined} onChange={(event) => setShell(event.target.value)}>
            {shells.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
        {open ? <button type="button" className={buttonClass} onClick={() => setOpen(null)}>Close shell</button>
          : <button type="button" className={buttonClass} onClick={() => void start()}>Open shell</button>}
      </div>
      <p className="text-xs text-muted-foreground">Opens <code>docker exec -it</code> on context <strong className="font-mono">{context}</strong>. Closing the shell ends only this session; the container keeps running.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {spec && <div className="relative min-h-64 flex-1 overflow-hidden rounded-md border border-border" data-docker-shell><TerminalView spec={spec} visible /></div>}
    </div>
  );
}

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

/** Browse a running container's folders (ls in the container) and copy a file or folder to this computer. */
export function FilesTab({ context, row }: { context: string; row: ContainerRow }) {
  const [folder, setFolder] = useState('/');
  const [typed, setTyped] = useState('/');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const listing = useQuery({
    queryKey: ['docker-files', context, row.id, folder], retry: false, enabled: row.state === 'running',
    queryFn: () => docker<{ path: string; entries: Entry[] }>({ action: 'container-files', context, id: row.id, path: folder }),
  });
  if (row.state !== 'running') return <p className="text-sm text-muted-foreground">Start the container to browse its files.</p>;
  const go = (next: string) => { setFolder(next); setTyped(next); setStatus(''); };
  const join = (name: string) => (folder === '/' ? `/${name}` : `${folder}/${name}`);
  async function copy(source: string) {
    const target = await chooseFolder();
    if (!target) return;
    setBusy(source);
    setStatus('');
    try {
      const done = await docker<{ path: string; kind: string; bytes: number; sha256?: string; files?: number }>({ action: 'container-copy', context, id: row.id, source, folder: target });
      setStatus(`Copied ${source} to ${done.path} · ${done.kind === 'file' ? `${done.bytes} bytes · sha256 ${done.sha256?.slice(0, 12)}…` : `${done.files} files, ${done.bytes} bytes`}`);
    } catch (failure) { setStatus((failure as Error).message); } finally { setBusy(''); }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); const next = typed.trim() || '/'; if (next === folder) void listing.refetch(); go(next); }}>
        <input aria-label="Container folder" className={`${inputClass} font-mono text-xs`} value={typed} onChange={(event) => setTyped(event.target.value)} />
        <button type="submit" className={buttonClass}>Open</button>
        <button type="button" aria-label="Refresh files" className={buttonClass} onClick={() => void listing.refetch()}><RefreshCw className="size-3" /></button>
      </form>
      {folder !== '/' && <button type="button" className={`${buttonClass} self-start`} onClick={() => go(folder.split('/').slice(0, -1).join('/') || '/')}>Up one folder</button>}
      {status && <p role="status" className="break-all text-xs text-muted-foreground">{status}</p>}
      {listing.isFetching && <p className="text-xs text-muted-foreground">Listing {folder}…</p>}
      {listing.error && <p role="alert" className="text-xs text-destructive">{(listing.error as Error).message}</p>}
      {listing.data && listing.data.entries.length === 0 && <p className="text-xs text-muted-foreground">This folder is empty.</p>}
      {listing.data && listing.data.entries.length > 0 && (
        <ul aria-label={`Files in ${folder}`} className="min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-md border border-border font-mono text-xs">
          {listing.data.entries.map((entry) => {
            const Icon = entry.kind === 'directory' ? Folder : entry.kind === 'symlink' ? Link2 : File;
            return (
              <li key={entry.name} className="flex items-center gap-2 px-2 py-1">
                <Icon className="size-3 shrink-0 text-muted-foreground" />
                {entry.kind === 'directory'
                  ? <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => go(join(entry.name))}>{entry.name}/</button>
                  : <span className="min-w-0 flex-1 truncate" title={entry.link ? `${entry.name} → ${entry.link}` : entry.name}>{entry.name}{entry.link ? ` → ${entry.link}` : ''}</span>}
                <span className="shrink-0 text-muted-foreground">{entry.kind === 'directory' ? 'folder' : size(entry.size)}</span>
                <span className="hidden shrink-0 text-muted-foreground md:inline">{entry.permissions}</span>
                <button type="button" aria-label={`Copy ${entry.name} to this computer`} className="shrink-0 rounded p-1 hover:bg-muted disabled:opacity-40" disabled={Boolean(busy)} onClick={() => void copy(join(entry.name))}><Download className="size-3" /></button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
