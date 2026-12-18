'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, Download, File, Folder, Home, Loader2, RefreshCw, Upload } from 'lucide-react';
import { confirmDelete } from '@/lib/confirm-delete';
import type { RemoteEntry } from '@/lib/remote/sftp';
import { workbenchHeaders, workbenchRequest, type VpsConnection } from './client';

const action = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50';
type Listing = { path: string; parent: string; entries: RemoteEntry[]; truncated: boolean };

function size(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / 1024 ** 3).toFixed(2)} GiB`;
}

async function upload(profile: VpsConnection, directory: string, file: globalThis.File, overwrite: boolean) {
  const response = await fetch('/api/remote/sftp', {
    method: 'PUT', body: file,
    headers: {
      ...workbenchHeaders, 'Content-Type': 'application/octet-stream',
      'X-VibeForge-Upload': encodeURIComponent(JSON.stringify({ id: profile.id, directory, name: file.name, overwrite })),
    },
  });
  const payload = await response.json().catch(() => ({ error: `The upload stopped (HTTP ${response.status}).` }));
  return { status: response.status, payload: payload as { error?: string; path?: string; size?: number } };
}

/** SFTP file browser: navigate folders, upload files from this computer and download remote files. */
export function VpsFiles({ profile }: { profile: VpsConnection }) {
  const [path, setPath] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [failure, setFailure] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['vps-files', profile.id, path], retry: false,
    queryFn: ({ signal }) => workbenchRequest<Listing>('/api/remote/sftp', { action: 'list', id: profile.id, path: path || undefined }, signal),
  });
  const directory = data?.path;
  const address = draft ?? directory ?? '';

  function go(next: string) {
    setStatus('');
    setFailure('');
    setDraft(null);
    if (next === path) void refetch(); else setPath(next);
  }

  function submitAddress(event: FormEvent) {
    event.preventDefault();
    if (address.trim()) go(address.trim());
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length || !directory) return;
    setFailure('');
    setStatus('');
    const done: string[] = [];
    try {
      for (const file of Array.from(files)) {
        setBusy(`Uploading ${file.name}…`);
        let result = await upload(profile, directory, file, false);
        if (result.status === 409) {
          const { isConfirmed } = await confirmDelete('Replace the remote file?',
            `${file.name} already exists in ${directory} on ${profile.username}@${profile.host}:${profile.port}. Replacing it overwrites the remote copy.`, 'Replace');
          if (!isConfirmed) continue;
          setBusy(`Uploading ${file.name}…`);
          result = await upload(profile, directory, file, true);
        }
        if (result.status !== 200) throw new Error(result.payload.error || 'The upload failed.');
        done.push(`${file.name} (${size(result.payload.size ?? file.size)})`);
      }
      if (done.length) setStatus(`Uploaded ${done.join(', ')} to ${directory}.`);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The upload failed.');
    } finally {
      setBusy('');
      if (picker.current) picker.current.value = '';
      void refetch();
    }
  }

  async function download(entry: RemoteEntry) {
    setFailure('');
    setStatus('');
    try {
      const { url } = await workbenchRequest<{ url: string }>('/api/remote/sftp', { action: 'download', id: profile.id, path: entry.path });
      const link = document.createElement('a');
      link.href = url;
      link.download = entry.name;
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
      setStatus(`Downloading ${entry.name} (${size(entry.size)}).`);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'The download could not start.');
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <form onSubmit={submitAddress} className="flex flex-wrap items-center gap-2">
        <button type="button" className={action} aria-label="Parent folder" disabled={!data || data.path === '/'} title={data?.path === '/' ? 'This is the top folder' : 'Parent folder'} onClick={() => data && go(data.parent)}><ArrowUp className="size-3.5" /></button>
        <button type="button" className={action} aria-label="Home folder" onClick={() => go('')}><Home className="size-3.5" /></button>
        <input aria-label="Remote path" value={address} onChange={(event) => setDraft(event.target.value)} spellCheck={false}
          className="h-8 min-w-48 flex-1 rounded-md border border-border bg-background px-2.5 font-mono text-xs outline-none focus:border-amber-500/70" />
        <button type="submit" className={action}>Open</button>
        <button type="button" className={action} onClick={() => go(path)} disabled={isFetching}>
          {isFetching ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}Refresh</button>
        <button type="button" className={action} disabled={!directory || Boolean(busy)} title={directory ? undefined : 'Open a remote folder first'} onClick={() => picker.current?.click()}><Upload className="size-3.5" />Upload</button>
        <input ref={picker} type="file" multiple hidden aria-label="Files to upload" onChange={(event) => void uploadFiles(event.target.files)} />
      </form>
      {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{busy}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {status && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{status}</p>}
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <table className="w-full min-w-[34rem] text-left text-xs" aria-label="Remote files">
          <thead className="sticky top-0 bg-muted text-muted-foreground"><tr><th className="px-2 py-1">Name</th><th className="px-2 py-1">Size</th><th className="px-2 py-1">Modified</th><th className="px-2 py-1">Mode</th><th className="px-2 py-1"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {data?.entries.map((entry) => (
              <tr key={entry.path} data-remote-name={entry.name} className="border-t border-border/50 hover:bg-muted/50">
                <td className="w-full max-w-0 truncate px-2 py-1" title={entry.name}>
                  {entry.type === 'directory'
                    ? <button type="button" className="inline-flex items-center gap-1.5 hover:underline" onClick={() => go(entry.path)}><Folder className="size-3.5 text-amber-700 dark:text-amber-400" />{entry.name}</button>
                    : <span className="inline-flex items-center gap-1.5" title={entry.path}><File className="size-3.5 text-muted-foreground" />{entry.name}</span>}
                </td>
                <td className="whitespace-nowrap px-2 py-1 tabular-nums">{entry.type === 'file' ? size(entry.size) : ''}</td>
                <td className="whitespace-nowrap px-2 py-1">{new Date(entry.modified).toLocaleString()}</td>
                <td className="px-2 py-1 font-mono">{entry.mode}</td>
                <td className="px-2 py-1 text-right">{entry.type === 'file' && <button type="button" className={action} aria-label={`Download ${entry.name}`} onClick={() => void download(entry)}><Download className="size-3.5" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data && !error && <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Opening SFTP…</p>}
        {data && !data.entries.length && <p className="p-3 text-sm text-muted-foreground">This folder is empty.</p>}
        {data?.truncated && <p className="p-2 text-xs text-muted-foreground">Only the first 5000 entries are shown.</p>}
      </div>
    </div>
  );
}
