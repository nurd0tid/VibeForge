'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { File, Folder } from 'lucide-react';
import { chooseFolder, docker } from './client';
import { buttonClass, inputClass, useConfirm } from './ui';

type Entry = { name: string; kind: string; size: number; items: number };
type Job = { id: string; kind: 'backup' | 'restore'; state: 'running' | 'done' | 'failed' | 'cancelled'; message: string; bytes: number; result: Record<string, unknown> | null };

function useJob(context: string) {
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => {
    if (!job || job.state !== 'running') return;
    const timer = setTimeout(async () => {
      try { setJob(await docker<Job>({ action: 'job-status', context, id: job.id })); } catch (failure) { setJob({ ...job, state: 'failed', message: (failure as Error).message }); }
    }, 400);
    return () => clearTimeout(timer);
  }, [job, context]);
  return [job, setJob] as const;
}

/** Browse, back up and restore a volume through a stopped helper container that VibeForge removes afterwards. */
export function VolumeTools({ context, name }: { context: string; name: string }) {
  const confirm = useConfirm();
  const [folder, setFolder] = useState('');
  const [job, setJob] = useJob(context);
  const [backupName, setBackupName] = useState('');
  const [restoreFolder, setRestoreFolder] = useState('');
  const [restoreFile, setRestoreFile] = useState('');
  const [error, setError] = useState('');
  const listing = useQuery({
    queryKey: ['docker-volume-files', context, name, folder], retry: false, refetchOnWindowFocus: false,
    queryFn: () => docker<{ entries: Entry[]; helperImage: string; truncated: boolean }>({ action: 'volume-browse', context, name, path: folder }),
  });
  const running = job?.state === 'running';

  async function backup() {
    setError('');
    const target = await chooseFolder();
    if (!target) return;
    try { setJob(await docker<Job>({ action: 'volume-backup', context, name, folder: target, fileName: backupName.trim() || undefined })); } catch (failure) { setError((failure as Error).message); }
  }

  async function restore(overwrite = false): Promise<void> {
    setError('');
    const archive = `${restoreFolder.replace(/[\\/]+$/, '')}/${restoreFile.trim()}`;
    if (!overwrite) {
      const { confirmed } = await confirm({ title: 'Restore into this volume?', context, resources: [`volume ${name}`, `from ${archive}`], description: 'The backup is checked against its manifest first. Files from the backup are written into the volume, then every file is verified.', confirmLabel: 'Restore', destructive: false });
      if (!confirmed) return;
    }
    try {
      setJob(await docker<Job>({ action: 'volume-restore', context, name, archive, overwrite }));
    } catch (failure) {
      const message = (failure as Error).message;
      if (/Confirm overwriting/.test(message) && !overwrite) {
        const { confirmed } = await confirm({ title: 'Overwrite existing volume content?', context, resources: [`volume ${name}`, `from ${archive}`], description: message, confirmLabel: 'Overwrite and restore' });
        if (confirmed) return restore(true);
        setError('Restore cancelled. The volume was not changed.');
      } else setError(message);
    }
  }

  return (
    <section aria-label="Volume files and backups" className="space-y-3 border-t border-border pt-3 text-xs">
      <div className="flex items-center justify-between"><h3 className="font-medium">Files {folder && <span className="font-mono text-muted-foreground">/{folder}</span>}</h3>
        {folder && <button type="button" className={buttonClass} onClick={() => setFolder(folder.split('/').slice(0, -1).join('/'))}>Up</button>}</div>
      {listing.isFetching && <p role="status" className="text-muted-foreground">Reading the volume through a stopped helper container…</p>}
      {listing.error && <p role="alert" className="text-destructive">{(listing.error as Error).message}</p>}
      {listing.data && <>
        <p className="text-muted-foreground">Helper image {listing.data.helperImage} (not started, removed after reading).{listing.data.truncated ? ' Listing stopped early: the volume is very large.' : ''}</p>
        {listing.data.entries.length === 0 ? <p className="text-muted-foreground">Empty.</p> : (
          <ul aria-label={`Volume ${name} files`} className="divide-y divide-border rounded-md border border-border font-mono">
            {listing.data.entries.map((entry) => (
              <li key={entry.name} className="flex items-center gap-2 px-2 py-1">
                {entry.kind === 'directory' ? <Folder className="size-3" /> : <File className="size-3" />}
                {entry.kind === 'directory'
                  ? <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => setFolder(folder ? `${folder}/${entry.name}` : entry.name)}>{entry.name}/</button>
                  : <span className="min-w-0 flex-1 truncate">{entry.name}</span>}
                <span className="text-muted-foreground">{entry.kind === 'directory' ? `${entry.items} items` : `${entry.size} B`}</span>
              </li>
            ))}
          </ul>
        )}
      </>}
      <div className="space-y-2 rounded-md border border-border p-2">
        <h3 className="font-medium">Back up</h3>
        <input aria-label="Backup name" placeholder={`${name}-date (optional)`} className={`${inputClass} text-xs`} value={backupName} onChange={(event) => setBackupName(event.target.value)} />
        <button type="button" className={buttonClass} disabled={running} onClick={() => void backup()}>Back up to folder…</button>
        <p className="text-muted-foreground">Writes NAME.tar and NAME.tar.manifest.json (sha256 of the archive and of every file). Existing backups are never replaced.</p>
      </div>
      <div className="space-y-2 rounded-md border border-border p-2">
        <h3 className="font-medium">Restore</h3>
        <div className="flex gap-2"><button type="button" className={buttonClass} onClick={async () => setRestoreFolder((await chooseFolder()) ?? restoreFolder)}>{restoreFolder ? 'Change folder' : 'Choose backup folder'}</button>
          <input aria-label="Backup file" placeholder="backup.tar" className={`${inputClass} text-xs`} value={restoreFile} onChange={(event) => setRestoreFile(event.target.value)} /></div>
        {restoreFolder && <p className="break-all font-mono text-muted-foreground">{restoreFolder}</p>}
        <button type="button" className={buttonClass} disabled={running || !restoreFolder || !/\.tar$/.test(restoreFile.trim())} title={restoreFolder && /\.tar$/.test(restoreFile.trim()) ? undefined : 'Choose the folder and name the .tar backup first'} onClick={() => void restore()}>Restore into {name}</button>
      </div>
      {job && (
        <div role="status" aria-label="Volume job" className="space-y-1 rounded-md border border-border p-2">
          <p><strong className="capitalize">{job.kind}</strong> · {job.state} · {job.bytes} bytes</p>
          <p className="break-all">{job.message}</p>
          {job.result && typeof job.result.archive === 'string' && <p className="break-all font-mono text-muted-foreground">{job.result.archive} · sha256 {String(job.result.sha256).slice(0, 16)}…</p>}
          {running && <button type="button" className={buttonClass} onClick={async () => setJob(await docker<Job>({ action: 'job-cancel', context, id: job.id }))}>Cancel</button>}
        </div>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  );
}
