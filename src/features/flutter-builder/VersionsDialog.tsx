'use client';

// Versions and branches of the app: keep one, look at it, restore it, and merge a branch after reviewing every change.
import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch, GitMerge, History, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LayoutPreview } from '@/features/flutter-builder/LayoutPreview';
import { asPage, type BuilderDocument } from '@/lib/flutter-builder/model';
import { describeValue, mergeDocuments, type MergeChange, type MergeChoices, type MergeSide } from '@/lib/flutter-builder/merge';
import { cn } from '@/lib/utils';
import { builderRequest, type Branch, type BuilderView, type MergeSource, type VersionChange, type VersionList } from './client';
import { Select } from './Select';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const screen = { width: 375, height: 700 } as const;
const scale = 0.62;
const count = (number: number, what: string) => `${number} ${what}${number === 1 ? '' : 's'}`;

/** One page of an app, as the canvas draws it. */
function PagePreview({ document, owner, onOwner, selected, assets }: { document: BuilderDocument; owner?: string; onOwner: (id: string) => void; selected?: string; assets?: ReadonlyMap<string, string> }) {
  const owners = [...document.pages, ...(document.components ?? []).map(asPage)];
  const page = owners.find((entry) => entry.id === owner) ?? owners.find((entry) => entry.id === document.startPageId) ?? owners[0];
  return (
    <section aria-label="Preview" className="flex min-h-0 flex-col gap-2">
      <Select aria-label="Page to preview" className={inputStyle} value={page.id} onChange={(event) => onOwner(event.currentTarget.value)}>
        {owners.map((entry) => <option key={entry.id} value={entry.id}>{entry.component ? `Component ${entry.name}` : entry.name}</option>)}
      </Select>
      <div tabIndex={0} role="region" aria-label={`${page.name} in this version`} className="min-h-0 overflow-auto rounded-md border border-border bg-white focus-visible:outline-2 focus-visible:outline-primary">
        <div inert className="pointer-events-none relative overflow-hidden" style={{ width: screen.width * scale, height: screen.height * scale }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ ...screen, transform: `scale(${scale})` }}>
            <LayoutPreview document={document} page={page} selected={selected} onSelect={() => {}} viewport={screen} assets={assets} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Change({ change, ours, theirs, branch, choices, choose, onShow }: {
  change: MergeChange; ours: BuilderDocument; theirs: BuilderDocument; branch: string; choices: MergeChoices; choose: (key: string, side: MergeSide | undefined) => void; onShow: () => void;
}) {
  const left = choices[`skip:${change.entity}`] === 'ours';
  const conflict = change.fields.some((field) => field.conflict);
  return (
    <li data-merge-change={change.entity} className={cn('space-y-1.5 rounded-md border border-border p-2', conflict && !left && 'border-amber-500/60')}>
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" onClick={onShow} disabled={!change.pageId} className="min-w-0 flex-1 truncate text-left text-[13px] font-medium enabled:hover:underline">
          {change.name}<span className="font-normal text-muted-foreground"> · {change.kind.toLowerCase()}{change.where ? ` on ${change.where}` : ''} · {change.change}</span>
        </button>
        <label className="flex shrink-0 items-center gap-1.5 text-xs"><input type="checkbox" checked={!left} onChange={(event) => choose(`skip:${change.entity}`, event.currentTarget.checked ? undefined : 'ours')} aria-label={`Merge ${change.name}`} />Merge</label>
      </div>
      {!left && change.fields.map((field) => field.conflict ? (
        <fieldset key={field.key} data-merge-conflict={field.key} className="space-y-1 rounded-md bg-muted/40 p-2">
          <legend className="sr-only">{field.label}: both changed it</legend>
          <p aria-hidden className="text-xs font-medium">{field.label}</p>
          {(['ours', 'theirs'] as const).map((side) => (
            <label key={side} className="flex min-w-0 items-start gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted">
              <input type="radio" name={field.key} className="mt-0.5" checked={choices[field.key] === side} onChange={() => choose(field.key, side)} />
              <span className="w-20 shrink-0 truncate text-muted-foreground" title={side === 'ours' ? 'This branch' : branch}>{side === 'ours' ? 'This branch' : branch}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{field.key.endsWith('/removed') ? (field[side] === undefined ? 'Deleted' : 'Kept with its changes') : describeValue(field[side], ours, theirs)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p key={field.key} className="break-words text-xs"><span className="text-muted-foreground">{field.label}: </span><span className="line-through opacity-70">{describeValue(field.ours, ours, theirs)}</span> → <span className="whitespace-pre-wrap">{describeValue(field.theirs, ours, theirs)}</span></p>
      ))}
    </li>
  );
}

function MergeReview({ source, document, into, assets, busy, error, onMerge, onBack }: {
  source: MergeSource; document: BuilderDocument; into: string; assets?: ReadonlyMap<string, string>; busy: boolean; error?: string;
  onMerge: (merged: BuilderDocument, summary: string[]) => void; onBack: () => void;
}) {
  const [choices, setChoices] = useState<MergeChoices>({});
  const [shown, setShown] = useState<{ owner?: string; widget?: string }>({});
  const merged = useMemo(() => mergeDocuments(source.base, document, source.theirs, choices), [source, document, choices]);
  const conflicts = merged.changes.flatMap((change) => (choices[`skip:${change.entity}`] ? [] : change.fields.filter((field) => field.conflict)));
  const choose = (key: string, side: MergeSide | undefined) => setChoices(({ [key]: _old, ...rest }) => { void _old; return side ? { ...rest, [key]: side } : rest; });
  const summary = merged.changes.map((change) => {
    const about = `${change.kind} ${change.name}${change.where ? ` on ${change.where}` : ''}`;
    if (choices[`skip:${change.entity}`]) return `${about}: left out`;
    const chosen = change.fields.filter((field) => field.conflict).map((field) => `${field.label} from ${choices[field.key] === 'theirs' ? source.name : into}`);
    return `${about}: ${change.change}${chosen.length ? ` (${chosen.join('; ')})` : ''}`;
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>Merge {source.name} into {into}</DialogTitle>
        <DialogDescription>
          {merged.changes.length ? `${count(merged.changes.length, 'change')}${conflicts.length ? `, ${count(conflicts.length, 'conflict')}` : ', no conflicts'}. The app as it is now is kept as a version first, and the merge can be undone.` : `${into} already has everything from ${source.name}.`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="flex min-h-0 flex-col gap-2">
          {merged.problem && <p role="alert" className="text-[13px] text-destructive">Together these changes do not work: {merged.problem} Leave out the change that causes it, or choose the other version.</p>}
          <ul aria-label="Changes to merge" className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {merged.changes.map((change) => (
              <Change key={change.entity} change={change} ours={document} theirs={source.theirs} branch={source.name} choices={choices} choose={choose}
                onShow={() => setShown({ owner: change.pageId, widget: change.widgetId })} />
            ))}
          </ul>
        </div>
        <div className="hidden min-h-0 md:block"><PagePreview document={merged.problem ? document : merged.document} owner={shown.owner} selected={shown.widget} onOwner={(owner) => setShown({ owner })} assets={assets} /></div>
      </div>
      {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
      <DialogFooter className="items-center">
        <p role="status" className="mr-auto text-xs text-muted-foreground">{merged.unresolved.length ? `${count(merged.unresolved.length, 'conflict')} left to choose` : ''}</p>
        <Button type="button" variant="outline" onClick={onBack}>Back</Button>
        <Button type="button" disabled={busy || !merged.changes.length || merged.unresolved.length > 0 || Boolean(merged.problem)} onClick={() => onMerge(merged.document, summary)}><GitMerge className="size-3.5" />Merge</Button>
      </DialogFooter>
    </>
  );
}

export function VersionsDialog({ projectPath, document, assets, onView, onClose }: {
  projectPath: string; document: BuilderDocument; assets?: ReadonlyMap<string, string>; onView: (view: BuilderView) => void; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ['flutter-builder-versions', projectPath];
  const list = useQuery({ queryKey: key, retry: false, queryFn: () => builderRequest<VersionList>({ action: 'versions', projectPath }) });
  const [chosen, setChosen] = useState<string>();
  const [owner, setOwner] = useState<string>();
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState<string>();
  const [merge, setMerge] = useState<{ id: string; source: MergeSource }>();
  const version = list.data?.versions.find((entry) => entry.id === chosen);
  const opened = useQuery({
    queryKey: ['flutter-builder-version', projectPath, chosen], enabled: Boolean(version && !version.damaged), retry: false,
    queryFn: () => builderRequest<{ document: BuilderDocument }>({ action: 'readVersion', projectPath, id: chosen! }),
  });
  const change = useMutation({
    mutationFn: (request: VersionChange) => builderRequest<BuilderView>({ ...request, projectPath, revision: document.revision }),
    onSuccess: (view) => { onView(view); setName(''); setDeleting(undefined); setMerge(undefined); void queryClient.invalidateQueries({ queryKey: key }); },
  });
  const compare = useMutation({
    mutationFn: (id: string) => builderRequest<MergeSource>({ action: 'mergeSource', projectPath, id }),
    onSuccess: (source, id) => setMerge({ id, source }),
  });
  const busy = change.isPending || compare.isPending;
  const error = (change.error ?? compare.error ?? list.error ?? opened.error)?.message;
  const current = list.data?.branches.find((branch) => branch.id === list.data.current);
  const related = (branch: Branch) => branch.from === current?.id || current?.from === branch.id;
  const shown = version ? opened.data?.document : document;
  /** Deleting asks once more on the same button. */
  const deleteButton = (id: string, label: string, action: 'deleteVersion' | 'deleteBranch') => deleting === id
    ? <Button type="button" size="xs" variant="destructive" disabled={busy} onClick={() => change.mutate({ action, id })} onBlur={() => setDeleting(undefined)}>Delete?</Button>
    : <Button type="button" size="icon-xs" variant="ghost" aria-label={`Delete ${label}`} title="Delete" disabled={busy} onClick={() => setDeleting(id)}><Trash2 className="size-3.5" /></Button>;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex h-[min(85vh,44rem)] flex-col sm:max-w-4xl">
        {merge && current ? (
          <MergeReview source={merge.source} document={document} into={current.name} assets={assets} busy={busy} error={change.error?.message} onBack={() => { change.reset(); setMerge(undefined); }}
            onMerge={(merged, summary) => change.mutate({ action: 'applyMerge', id: merge.id, theirsDigest: merge.source.theirsDigest, document: merged, summary })} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Versions and branches</DialogTitle>
              <DialogDescription>You are on {current?.name ?? 'Main'}. Restoring and merging change the app in the Builder; generated Dart changes only when you generate again, and your own edits there are merged as usual.</DialogDescription>
            </DialogHeader>
            <form className="flex flex-wrap gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); if (name.trim()) change.mutate({ action: 'saveVersion', name }); }}>
              <input className={cn(inputStyle, 'w-auto flex-1')} aria-label="Version or branch name" placeholder="Name, such as Checkout done" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
              <Button type="submit" size="sm" disabled={busy || !name.trim()}><History className="size-3.5" />Save version</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy || !name.trim()} onClick={() => change.mutate({ action: 'createBranch', name })}><GitBranch className="size-3.5" />New branch</Button>
            </form>
            {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
            <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
                <section aria-label="Branches">
                  <h3 className="pb-1 text-[13px] font-medium">Branches</h3>
                  <ul className="space-y-0.5">{list.data?.branches.map((branch) => (
                    <li key={branch.id} data-branch={branch.name} className={cn('flex min-h-9 min-w-0 items-center gap-1 rounded-md px-2', branch.id === current?.id && 'bg-primary/10')}>
                      <GitBranch aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-[13px]">{branch.name}{branch.id === current?.id && <span className="text-muted-foreground"> · open</span>}</span>
                      {branch.id !== current?.id && <>
                        {related(branch) && <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => compare.mutate(branch.id)}>Merge…</Button>}
                        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => change.mutate({ action: 'switchBranch', id: branch.id })}>Open</Button>
                        {branch.id !== 'main' && deleteButton(branch.id, branch.name, 'deleteBranch')}
                      </>}
                    </li>
                  ))}</ul>
                </section>
                <section aria-label="Versions">
                  <h3 className="pb-1 text-[13px] font-medium">Versions</h3>
                  {list.data?.versions.length === 0 && <p className="text-xs text-muted-foreground">No version kept yet. Name one above, for example before a larger change.</p>}
                  <ul className="space-y-0.5">{list.data?.versions.map((entry) => (
                    <li key={entry.id} data-version={entry.name} className={cn('rounded-md px-2 py-1', entry.id === chosen && 'bg-primary/10')}>
                      <div className="flex min-w-0 items-center gap-1">
                        <button type="button" aria-pressed={entry.id === chosen} onClick={() => setChosen(entry.id === chosen ? undefined : entry.id)} className="min-w-0 flex-1 text-left">
                          <span className="block truncate text-[13px]">{entry.name}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">{new Date(entry.created).toLocaleString()} · {entry.branch}{entry.auto ? ' · automatic' : ''}{entry.widgets ? ` · ${count(entry.widgets, 'widget')}` : ''}</span>
                        </button>
                        {entry.id === chosen && !entry.damaged && <Button type="button" size="xs" disabled={busy} onClick={() => change.mutate({ action: 'restoreVersion', id: entry.id })}>Restore</Button>}
                        {deleteButton(entry.id, entry.name, 'deleteVersion')}
                      </div>
                      {entry.id === chosen && entry.merge && (
                        <ul aria-label={`What was merged from ${entry.merge.from}`} className="mt-1 space-y-0.5 border-l-2 border-border pl-2 text-xs text-muted-foreground">
                          {entry.merge.summary.map((line, index) => <li key={index} className="break-words">{line}</li>)}
                        </ul>
                      )}
                    </li>
                  ))}</ul>
                </section>
              </div>
              <div className="hidden min-h-0 md:block">{shown && <PagePreview document={shown} owner={owner} onOwner={setOwner} assets={assets} />}</div>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
