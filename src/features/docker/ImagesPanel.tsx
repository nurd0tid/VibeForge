'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Hammer, History, KeyRound, Play, RefreshCw, Tag, Trash2, Upload, X } from 'lucide-react';
import { docker, type StreamRequest, useLineStream } from './client';
import { buttonClass, inputClass, LogView, Notice, useConfirm } from './ui';
import { CreateContainerDialog } from './CreateContainerDialog';
import { BuildForm, RegistryPanel, registryOf, StreamPanel } from './ImageTools';

type ImageRow = { id: string; repository: string; tag: string; ref: string; size: string; created: string; containers: string };
type Layer = { id: string; created: string; createdBy: string; size: string; comment: string };

function PullPanel({ request, onDone }: { request: StreamRequest; onDone: () => void }) {
  const stream = useLineStream(request, 400);
  return (
    <section aria-label="Image pull" className="flex max-h-72 min-h-40 flex-col gap-2 border-b border-border px-4 py-3" data-docker-pull>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium">Pull {'ref' in request ? request.ref : ''}{stream.running ? ' · in progress' : stream.exitCode === 0 ? ' · complete' : stream.error ? ' · failed' : ''}</h3>
        <button type="button" className={buttonClass} onClick={onDone}>{stream.running ? 'Cancel' : 'Close'}</button>
      </div>
      <LogView label="Pull progress" {...stream} />
    </section>
  );
}

function HistoryPanel({ context, image, onClose }: { context: string; image: ImageRow; onClose: () => void }) {
  const { data, error, isPending } = useQuery({ queryKey: ['docker', 'image-history', context, image.ref], queryFn: () => docker<Layer[]>({ action: 'image-history', context, ref: image.ref }), retry: false, refetchOnWindowFocus: false });
  return (
    <aside aria-label="Image history" className="flex min-h-0 flex-col gap-2 border-t border-border p-4 xl:w-[30rem] xl:shrink-0 xl:border-l xl:border-t-0" data-docker-image-history>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0"><h2 className="truncate text-sm font-medium">{image.ref}</h2><p className="font-mono text-xs text-muted-foreground">{image.id}</p></div>
        <button type="button" aria-label="Close history" className="rounded p-1 hover:bg-muted" onClick={onClose}><X className="size-4" /></button>
      </header>
      {isPending && <p role="status" className="text-xs text-muted-foreground">Reading layers…</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error.message}</p>}
      {data && (
        <ol className="min-h-0 space-y-1.5 overflow-y-auto text-xs">
          {data.map((layer, index) => (
            <li key={index} className="rounded-md border border-border p-2">
              <p className="flex justify-between text-muted-foreground"><span>{layer.created}</span><span>{layer.size}</span></p>
              <code className="mt-1 block break-all">{layer.createdBy || '(no command)'}</code>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

export function ImagesPanel({ context }: { context: string }) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [ref, setRef] = useState('');
  const [pull, setPull] = useState<StreamRequest | null>(null);
  const [filter, setFilter] = useState('');
  const [history, setHistory] = useState<ImageRow | null>(null);
  const [tagging, setTagging] = useState<ImageRow | null>(null);
  const [tagTarget, setTagTarget] = useState('');
  const [runImage, setRunImage] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [registries, setRegistries] = useState(false);
  const [job, setJob] = useState<{ title: string; request: StreamRequest } | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const query = useQuery({ queryKey: ['docker', 'images', context], queryFn: () => docker<ImageRow[]>({ action: 'images', context }), retry: false, refetchOnWindowFocus: false });
  const needle = filter.trim().toLowerCase();
  const rows = useMemo(() => (query.data ?? []).filter((row) => !needle || `${row.ref} ${row.id}`.toLowerCase().includes(needle)), [query.data, needle]);

  const remove = async (row: ImageRow) => {
    const answer = await confirm({
      title: 'Remove image?', context, resources: [`${row.ref} (${row.id})`],
      description: 'The tag is removed; layers are deleted when no other tag or container uses them.', confirmLabel: 'Remove image',
      option: 'Force (also untag when other tags reference the same image)',
    });
    if (!answer.confirmed) return;
    const [result] = await docker<{ removed: boolean; error?: string }[]>({ action: 'remove', context, kind: 'image', ids: [row.ref], force: answer.option }).catch((error: Error) => [{ removed: false, error: error.message }]);
    setMessage(result.removed ? { tone: 'success', text: `Removed ${row.ref}.` } : { tone: 'error', text: `${row.ref}: ${result.error}` });
    await query.refetch();
  };

  const push = async (row: ImageRow) => {
    const registry = registryOf(row.ref);
    const answer = await confirm({
      title: 'Push image?', context, resources: [row.ref, `registry ${registry}`],
      description: `Uploads ${row.ref} to ${registry} using the credentials saved in VibeForge. Anyone with access to that repository can pull it.`,
      confirmLabel: 'Push', destructive: false,
    });
    if (answer.confirmed) setJob({ title: `Push ${row.ref}`, request: { kind: 'push', context, ref: row.ref, registry } });
  };

  const tag = async () => {
    if (!tagging) return;
    try {
      await docker({ action: 'image-tag', context, source: tagging.ref, target: tagTarget.trim() });
      setMessage({ tone: 'success', text: `Tagged ${tagging.ref} as ${tagTarget.trim()}.` });
      setTagging(null);
      setTagTarget('');
      await query.refetch();
    } catch (error) {
      setMessage({ tone: 'error', text: (error as Error).message });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <h2 className="text-sm font-medium">Images {query.data && <span className="ml-1 text-muted-foreground">{query.data.length}</span>}</h2>
        <input aria-label="Filter images" placeholder="Filter images" className={`${inputClass} h-7 max-w-56 text-xs`} value={filter} onChange={(event) => setFilter(event.target.value)} />
        <span className="flex-1" />
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); if (ref.trim()) setPull({ kind: 'pull', context, ref: ref.trim() }); }}>
          <input aria-label="Image to pull" placeholder="nginx:alpine" className={`${inputClass} h-7 w-48 font-mono text-xs`} value={ref} onChange={(event) => setRef(event.target.value)} />
          <button type="submit" className={buttonClass} disabled={!ref.trim() || Boolean(pull)} title={pull ? 'Another image is being pulled' : ref.trim() ? undefined : 'Enter an image name first'}><Download className="size-3.5" />Pull</button>
        </form>
        <button type="button" className={buttonClass} disabled={Boolean(job)} title={job ? 'Wait for the running image job' : undefined} onClick={() => setBuilding(true)}><Hammer className="size-3.5" />Build…</button>
        <button type="button" className={buttonClass} onClick={() => setRegistries((value) => !value)}><KeyRound className="size-3.5" />Registries</button>
        <button type="button" className={buttonClass} disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw className={`size-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />Refresh</button>
      </div>
      {registries && <RegistryPanel context={context} onClose={() => setRegistries(false)} />}
      {building && !job && <BuildForm context={context} onCancel={() => setBuilding(false)} onStart={(request) => { setBuilding(false); setJob({ title: `Build ${'tag' in request ? request.tag : ''}`, request }); }} />}
      {job && <StreamPanel key={JSON.stringify(job.request)} title={job.title} request={job.request} onDone={() => { setJob(null); void query.refetch(); }} />}
      {pull && <PullPanel key={JSON.stringify(pull)} request={pull} onDone={() => { setPull(null); void query.refetch(); }} />}
      {tagging && (
        <form className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs" onSubmit={(event) => { event.preventDefault(); void tag(); }}>
          <span>Tag <code>{tagging.ref}</code> as</span>
          <input autoFocus aria-label="New tag" className={`${inputClass} h-7 w-56 font-mono text-xs`} placeholder="my-app:1.0" value={tagTarget} onChange={(event) => setTagTarget(event.target.value)} />
          <button type="submit" className={buttonClass} disabled={!tagTarget.trim()} title={tagTarget.trim() ? undefined : 'Enter the new tag first'}>Create tag</button>
          <button type="button" className={buttonClass} onClick={() => setTagging(null)}>Cancel</button>
        </form>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {query.error && <Notice tone="error">{query.error.message}</Notice>}
      {query.isPending && <Notice>Reading images…</Notice>}
      {query.isSuccess && rows.length === 0 && <Notice>{query.data.length ? 'No images match the filter.' : 'No images yet. Pull one by name.'}</Notice>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
        {rows.length > 0 && (
          <div className="min-w-0 flex-1 overflow-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="sticky top-0 bg-muted/80 text-xs text-muted-foreground backdrop-blur">
                <tr>{['Repository:tag', 'ID', 'Size', 'Created', 'Actions'].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.ref}-${row.id}`} className="border-b border-border/60" data-docker-image={row.ref}>
                    <td className="max-w-72 truncate px-3 py-1.5 font-mono text-xs" title={row.ref}>{row.ref}</td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">{row.id}</td>
                    <td className="px-3 py-1.5 text-xs">{row.size}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{row.created}</td>
                    <td className="px-3 py-1">
                      <div className="flex gap-0.5" role="group" aria-label={`Actions for ${row.ref}`}>
                        <button type="button" className="rounded p-1 hover:bg-muted" aria-label={`Run a container from ${row.ref}`} title="Run" onClick={() => setRunImage(row.ref)}><Play className="size-3.5" /></button>
                        <button type="button" className="rounded p-1 hover:bg-muted" aria-label={`History of ${row.ref}`} title="Layer history" onClick={() => setHistory(row)}><History className="size-3.5" /></button>
                        <button type="button" className="rounded p-1 hover:bg-muted" aria-label={`Tag ${row.ref}`} title="Tag" onClick={() => { setTagging(row); setTagTarget(''); }}><Tag className="size-3.5" /></button>
                        <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-40" aria-label={`Push ${row.ref}`} disabled={Boolean(job) || row.tag === '<none>'} title={row.tag === '<none>' ? 'Give this image a tag before pushing it' : job ? 'Wait for the running image job' : 'Push'} onClick={() => void push(row)}><Upload className="size-3.5" /></button>
                        <button type="button" className="rounded p-1 text-destructive hover:bg-muted" aria-label={`Remove ${row.ref}`} title="Remove" onClick={() => void remove(row)}><Trash2 className="size-3.5" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history && <HistoryPanel key={history.ref} context={context} image={history} onClose={() => setHistory(null)} />}
      </div>
      {runImage && <CreateContainerDialog context={context} initialImage={runImage} onClose={() => setRunImage(null)} onCreated={() => {
        setRunImage(null);
        setMessage({ tone: 'success', text: 'Container created. Open Containers to manage it.' });
        void queryClient.invalidateQueries({ queryKey: ['docker', 'containers', context] });
      }} />}
    </div>
  );
}
