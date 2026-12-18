'use client';

import { useCallback, useEffect, useState } from 'react';
import { Component, Palette, SlidersHorizontal, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { designRequest, type DesignLibrary, type DesignLocation, type DesignView, type LibraryItem, type LibraryReview, type PublishReview } from './client';
import { Preview } from './Branches';
import { inputStyle } from './Inspector';

const icons = { component: Component, componentSet: Component, paintStyle: Palette, textStyle: Type, collection: SlidersHorizontal };
const kinds = { component: 'Component', componentSet: 'Component set', paintStyle: 'Color style', textStyle: 'Text style', collection: 'Variables', style: 'Style' } as const;
const message = (reason: unknown) => (reason instanceof Error ? reason.message : 'The library action failed.');

/** What publishing this design as a library would add, change or remove, and the button that does it. */
function PublishDialog({ location, id, onClose, onPublished }: { location: DesignLocation; id: string; onClose: () => void; onPublished: (name: string, version: number) => void }) {
  const [plan, setPlan] = useState<PublishReview>();
  const [description, setDescription] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  useEffect(() => { designRequest<PublishReview>({ action: 'publish-review', location, id }).then(setPlan, (reason) => setState({ error: message(reason) })); }, [location, id]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md" aria-label="Publish library">
        <DialogHeader>
          <DialogTitle>Publish library</DialogTitle>
          <DialogDescription>{plan?.version ? `Version ${plan.version + 1} of ${plan.name}. ` : ''}Other designs on this computer can use it. Nothing is uploaded.</DialogDescription>
        </DialogHeader>
        {state.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
        {plan && !plan.items && <p className="text-sm text-muted-foreground">Create a component, a style or a variable collection first.</p>}
        {plan && plan.items > 0 && !plan.changes.length && <p className="text-sm text-muted-foreground">Nothing changed since version {plan.version}.</p>}
        {plan && plan.changes.length > 0 && (
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            setState({ busy: true });
            designRequest<{ name: string; version: number }>({ action: 'publish-library', location, id, revision: plan.revision, description })
              .then((done) => { onPublished(done.name, done.version); onClose(); }, (reason) => setState({ error: message(reason) }));
          }}>
            <ul aria-label="Changes to publish" className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border text-xs">
              {plan.changes.map((change) => (
                <li key={change.key} className="flex items-center gap-2 px-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate" title={change.name}>{change.name}</span>
                  <span className="shrink-0 text-muted-foreground">{kinds[change.kind]} · {change.change}</span>
                </li>
              ))}
            </ul>
            <input className={`${inputStyle} w-full`} aria-label="Version description" data-unsaved={description.trim() ? 'a version description' : undefined} placeholder="What changed (optional)" maxLength={500} value={description} onChange={(event) => setDescription(event.currentTarget.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" size="sm" disabled={state.busy}>Publish {plan.changes.length} {plan.changes.length === 1 ? 'change' : 'changes'}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Taking a library back: what other designs took stays with them, and publishing again brings it back. */
function UnpublishDialog({ location, id, onClose, onDone }: { location: DesignLocation; id: string; onClose: () => void; onDone: (name: string) => void }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md" aria-label="Unpublish library">
        <DialogHeader>
          <DialogTitle>Unpublish this library?</DialogTitle>
          <DialogDescription>Other designs can no longer take items or updates from it. What they already took keeps working. You can publish it again later.</DialogDescription>
        </DialogHeader>
        {state.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" variant="destructive" disabled={state.busy} onClick={() => {
            setState({ busy: true });
            designRequest<{ name: string }>({ action: 'unpublish-library', location, id }).then((done) => { onDone(done.name); onClose(); }, (reason) => setState({ error: message(reason) }));
          }}>Unpublish</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The update of one library for this design: what changed, a before and after, and which changes to take. */
function UpdateDialog({ location, id, libraryId, images, onClose, onUpdated }: {
  location: DesignLocation; id: string; libraryId: string; images: ReadonlyMap<string, HTMLImageElement>; onClose: () => void; onUpdated: (view: DesignView, count: number, name: string) => void;
}) {
  const [review, setReview] = useState<LibraryReview>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [picked, setPicked] = useState<string>();
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  useEffect(() => { designRequest<LibraryReview>({ action: 'library-review', location, id, libraryId }).then(setReview, (reason) => setState({ error: message(reason) })); }, [location, id, libraryId]);
  const keys = review?.changes.filter((change) => change.change === 'changed' && !skipped.includes(change.key)).map((change) => change.key) ?? [];
  const shown = review?.changes.find((change) => change.key === picked) ?? review?.changes.find((change) => change.kind.startsWith('component'));
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-3xl" aria-label="Library update">
        <DialogHeader>
          <DialogTitle>{review ? `Update from ${review.name}` : 'Library update'}</DialogTitle>
          <DialogDescription>{review ? `Version ${review.version}${review.description ? `: ${review.description}` : ''}. ` : ''}Changes you made to instances are kept.</DialogDescription>
        </DialogHeader>
        {state.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
        {review && !review.changes.length && <p className="text-sm text-muted-foreground">Everything this design uses is up to date.</p>}
        {review && review.changes.length > 0 && (<>
          <div className="flex min-h-0 flex-col gap-3 sm:flex-row">
            <ul aria-label="Library changes" className="max-h-80 min-w-0 flex-1 space-y-1 overflow-y-auto text-xs">
              {review.changes.map((change) => (
                <li key={change.key} className={`flex items-start gap-2 rounded-md border p-2 ${shown?.key === change.key ? 'border-primary' : 'border-border'}`}>
                  <input type="checkbox" className="mt-0.5" aria-label={`Take ${change.name}`} disabled={change.change === 'removed'} checked={change.change === 'changed' && !skipped.includes(change.key)}
                    onChange={(event) => { const take = event.currentTarget.checked; setSkipped((current) => take ? current.filter((key) => key !== change.key) : [...current, change.key]); }} />
                  <button type="button" className="min-w-0 flex-1 text-left" aria-pressed={shown?.key === change.key} onClick={() => setPicked(change.key)}>
                    <span className="block truncate font-medium text-foreground">{change.name}</span>
                    <span className="block text-muted-foreground">
                      {kinds[change.kind]} · {change.change === 'removed' ? 'removed from the library; your copy stays' : `from version ${change.version}`}
                      {change.edited ? ' · replaces your edit' : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {shown?.kind.startsWith('component') && (
              <div className="flex min-w-0 flex-1 gap-2 sm:flex-col">
                <Preview label="Now" nodes={review.before} layerId={shown.id} images={images} />
                <Preview label="After" nodes={shown.change === 'removed' ? review.before : review.after} layerId={shown.id} images={images} />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>Not now</Button>
            <Button type="button" size="sm" disabled={state.busy || !keys.length} onClick={() => {
              setState({ busy: true });
              designRequest<DesignView>({ action: 'library-update', location, id, libraryId, version: review.version, keys, revision: review.revision })
                .then((view) => { onUpdated(view, keys.length, review.name); onClose(); }, (reason) => setState({ error: message(reason) }));
            }}>Update {keys.length} {keys.length === 1 ? 'item' : 'items'}</Button>
          </div>
        </>)}
      </DialogContent>
    </Dialog>
  );
}

/** Local libraries in the Assets panel: publish this design, take items from others, and accept their updates. */
export function LibrariesPanel({ location, id, revision, busy, images, onTake, onUpdated, onNotice }: {
  location: DesignLocation; id: string; revision: number; busy: boolean; images: ReadonlyMap<string, HTMLImageElement>;
  onTake: (library: DesignLibrary, item: LibraryItem) => void; onUpdated: (view: DesignView) => void; onNotice: (text: string) => void;
}) {
  const [loaded, setLoaded] = useState<{ rows?: DesignLibrary[]; error?: string }>({});
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [updating, setUpdating] = useState<string>();
  const refresh = useCallback(() => designRequest<DesignLibrary[]>({ action: 'libraries', location, id }).then((rows) => setLoaded({ rows }), (reason) => setLoaded({ error: message(reason) })), [location, id]);
  useEffect(() => { void refresh(); }, [refresh, revision]);
  const rows = loaded.rows?.filter((library) => !library.own);
  const own = loaded.rows?.find((library) => library.own);
  return (
    <section aria-label="Libraries" className="mt-3 space-y-2 border-t border-border pt-2 text-xs">
      <div className="flex items-center justify-between gap-2 px-1">
        <h3 className="font-semibold">Libraries</h3>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setPublishing(true)}>Publish…</Button>
      </div>
      {loaded.error && <p role="alert" className="px-1 text-destructive">{loaded.error}</p>}
      {own && (
        <div className="flex items-center justify-between gap-2 px-1 text-muted-foreground">
          <p>Published as version {own.version}</p>
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setUnpublishing(true)}>Unpublish…</Button>
        </div>
      )}
      {rows && !rows.length && <p className="px-1 text-muted-foreground">No other library yet. Publish a design to use its components, styles and variables here.</p>}
      {rows?.map((library) => (
        <details key={library.id} open className="rounded-md border border-border" data-library={library.name}>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate font-medium" title={library.description || library.name}>{library.name}</span>
            <span className="shrink-0 text-muted-foreground">{library.unpublished ? 'Unpublished' : library.missing ? 'Missing' : `v${library.version}`}</span>
          </summary>
          <div className="space-y-1 px-1 pb-1">
            {library.missing && <p className="px-1 text-muted-foreground">{library.unpublished ? 'This library was unpublished.' : 'This library is no longer on this computer.'} What this design took from it keeps working.</p>}
            {library.updates > 0 && <Button type="button" size="xs" variant="secondary" className="w-full" disabled={busy} onClick={() => setUpdating(library.id)}>Review {library.updates} {library.updates === 1 ? 'update' : 'updates'}</Button>}
            <ul aria-label={`Items of ${library.name}`}>
              {library.items.map((item) => {
                const Icon = icons[item.kind];
                const placeable = item.kind === 'component' || item.kind === 'componentSet';
                const taken = Boolean(library.installed[item.key]);
                const action = placeable ? `Insert ${item.name}` : taken ? `${item.name} is in this design` : `Add ${item.name}`;
                return (
                  <li key={item.key}>
                    <button type="button" aria-label={action} title={action} disabled={busy || (!placeable && taken)} onClick={() => onTake(library, item)}
                      className="flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-1 text-left hover:bg-muted disabled:opacity-60">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      {taken && <span className="shrink-0 text-muted-foreground">In use</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      ))}
      {publishing && <PublishDialog location={location} id={id} onClose={() => setPublishing(false)} onPublished={(name, version) => { onNotice(`Published ${name}, version ${version}.`); void refresh(); }} />}
      {unpublishing && <UnpublishDialog location={location} id={id} onClose={() => setUnpublishing(false)} onDone={(name) => { onNotice(`Unpublished ${name}.`); void refresh(); }} />}
      {updating && <UpdateDialog location={location} id={id} libraryId={updating} images={images} onClose={() => setUpdating(undefined)}
        onUpdated={(view, count, name) => { onUpdated(view); onNotice(`Updated ${count} ${count === 1 ? 'item' : 'items'} from ${name}. Undo returns to the state before it.`); }} />}
    </section>
  );
}
