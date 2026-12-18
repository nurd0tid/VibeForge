'use client';

// The generated app as one local commit: review every changed file, choose what goes in, and take it back when needed.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { diffFile } from '@/lib/flutter-builder/diff';
import { cn } from '@/lib/utils';
import { inputStyle } from './ApiFields';
import { builderRequest, type GitReview } from './client';
import { DiffTable } from './ReviewChanges';

export function GitExportDialog({ projectPath, appName, onClose }: { projectPath: string; appName: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const key = ['flutter-builder-git', projectPath];
  const review = useQuery({ queryKey: key, retry: false, gcTime: 0, refetchOnWindowFocus: false, queryFn: () => builderRequest<GitReview>({ action: 'gitReview', projectPath }) });
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [path, setPath] = useState('');
  const [message, setMessage] = useState(`Update the generated ${appName} app`);
  const [reverting, setReverting] = useState(false);
  const done = (data: GitReview) => { queryClient.setQueryData(key, data); setChosen({}); setReverting(false); };
  const commit = useMutation({ mutationFn: (files: string[]) => builderRequest<GitReview>({ action: 'gitCommit', projectPath, files, message }), onSuccess: done });
  const revert = useMutation({ mutationFn: (hash: string) => builderRequest<GitReview>({ action: 'gitRevert', projectPath, hash }), onSuccess: done });
  const state = review.data?.repository ? review.data : undefined;
  const files = useMemo(() => state?.files ?? [], [state]);
  // Files the Builder wrote are chosen from the start; the rest is the developer's and joins only when ticked.
  const included = (file: (typeof files)[number]) => chosen[file.path] ?? file.generated;
  const selection = files.filter(included);
  const shown = files.find((file) => file.path === path) ?? files[0];
  const diff = useMemo(() => (shown && !shown.binary ? diffFile(shown.before ?? null, shown.after ?? null) : undefined), [shown]);
  const busy = commit.isPending || revert.isPending || review.isFetching;
  const error = commit.error ?? revert.error ?? review.error;
  const group = (title: string, entries: typeof files) => entries.length > 0 && (
    <fieldset className="min-w-0 space-y-0.5">
      <legend className="px-1 pb-1 text-xs font-medium">{title}</legend>
      {entries.map((file) => (
        <div key={file.path} className={cn('flex items-center gap-1.5 rounded-md px-1 hover:bg-muted', file === shown && 'bg-primary/15')}>
          <input type="checkbox" aria-label={`Include ${file.path}`} checked={included(file)} disabled={busy} onChange={(event) => { const on = event.target.checked; setChosen((all) => ({ ...all, [file.path]: on })); }} />
          <button type="button" aria-current={file === shown} title={file.path} onClick={() => setPath(file.path)} className="min-w-0 flex-1 truncate py-1 text-left font-mono text-xs">{file.path.replace('lib/vibeforge/', '')}</button>
          <span className="shrink-0 text-[11px] text-muted-foreground">{file.conflicted ? 'Conflict' : file.before === null ? 'New' : file.after === null ? 'Deleted' : 'Changed'}</span>
        </div>
      ))}
    </fieldset>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Commit the generated app</DialogTitle>
          <DialogDescription>{state ? `A local commit on ${state.branch} with only the files you tick. Nothing is pushed.` : 'A local Git commit of the generated files. Nothing is pushed.'}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="max-h-32 overflow-y-auto whitespace-pre-wrap text-[13px] text-destructive [overflow-wrap:anywhere]">{error.message}</p>}
        {review.isPending && <p className="text-sm text-muted-foreground">Reading the repository…</p>}
        {review.data?.repository === false && <p className="text-sm text-muted-foreground">This project is not in a Git repository. Create one with <code className="font-mono text-xs">git init</code>, then open this again.</p>}
        {state?.last && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs">
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">Last export: {state.last.subject}</span><span className="text-muted-foreground"><span className="font-mono">{state.last.short}</span> · {new Date(state.last.date).toLocaleString()}</span></span>
            {reverting
              ? <><span>Add a commit that undoes it? The export stays in the history.</span><Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => revert.mutate(state.last!.hash)}>Revert</Button><Button type="button" size="xs" variant="ghost" onClick={() => setReverting(false)}>Keep it</Button></>
              : <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setReverting(true)}><RotateCcw className="size-3" />Revert…</Button>}
          </div>
        )}
        {state && !files.length && <p role="status" className="text-sm text-muted-foreground">There is nothing to commit.</p>}
        {shown && (
          <div className="grid min-h-0 flex-1 gap-3 sm:grid-cols-[17rem_minmax(0,1fr)]">
            <div className="max-h-40 space-y-3 overflow-y-auto sm:max-h-none">
              {group('From the Builder', files.filter((file) => file.generated))}
              {group('Your other changes', files.filter((file) => !file.generated))}
            </div>
            <div role="region" aria-label={`Changes in ${shown.path}`} tabIndex={0} className="min-h-48 overflow-auto rounded-md border border-border bg-background font-mono text-xs leading-5 focus-visible:outline-2 focus-visible:outline-primary">
              {diff ? <DiffTable diff={diff} /> : <p className="p-3 font-sans text-muted-foreground">This file is not text or is too large to show.</p>}
            </div>
          </div>
        )}
        {files.length > 0 && <label className="grid gap-1 text-xs">Commit message<input className={inputStyle} value={message} maxLength={5000} onChange={(event) => setMessage(event.target.value)} /></label>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          {files.length > 0 && <Button type="button" disabled={busy || !selection.length || !message.trim()} onClick={() => commit.mutate(selection.map((file) => file.path))}>{commit.isPending && <LoaderCircle className="size-3.5 animate-spin" />}Commit {selection.length} {selection.length === 1 ? 'file' : 'files'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
