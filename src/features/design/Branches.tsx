'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { designRequest, type BranchChange, type BranchReview, type DesignLocation, type DesignNode, type DesignView } from './client';
import { renderLayer } from './DesignCanvas';

const entities: Record<BranchChange['entity'], string> = { layer: 'Layer', page: 'Page', style: 'Style', variable: 'Variable', collection: 'Collection' };
const changeNames = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;
/** `cornerRadius` as “corner radius”. */
const words = (property: string) => property.replace(/([A-Z])/g, ' $1').toLowerCase();

/** The top-level layer around a change, drawn as it is before or after the merge. */
export function Preview({ label, nodes, layerId, images }: { label: string; nodes: DesignNode[]; layerId?: string; images: ReadonlyMap<string, HTMLImageElement> }) {
  const holder = useRef<HTMLDivElement>(null);
  let root = nodes.find((node) => node.id === layerId);
  while (root?.parentId) { const parent = nodes.find((node) => node.id === root!.parentId); if (!parent) break; root = parent; }
  const rootId = root?.id;
  useEffect(() => {
    const target = holder.current;
    const layer = nodes.find((node) => node.id === rootId);
    if (!target || !layer) return;
    const fit = Math.min(1, target.clientWidth / layer.width, 180 / layer.height);
    const canvas = renderLayer(nodes, layer.id, fit * (window.devicePixelRatio || 1), images);
    canvas.style.width = `${layer.width * fit}px`;
    canvas.style.height = `${layer.height * fit}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${label}: ${layer.name}`);
    target.replaceChildren(canvas);
    return () => target.replaceChildren();
  }, [nodes, rootId, images, label]);
  return (
    <figure className="min-w-0 flex-1">
      <figcaption className="mb-1 text-xs text-muted-foreground">{label}</figcaption>
      <div className="grid h-48 place-items-center overflow-hidden rounded-md border border-border bg-muted/40 p-1.5">
        {rootId ? <div ref={holder} className="grid w-full place-items-center" /> : <p className="text-xs text-muted-foreground">Not here</p>}
      </div>
    </figure>
  );
}

/**
 * Review a local branch against the design it came from: every change with a before and after, and a choice wherever
 * both designs changed the same thing. Merging writes the other design; updating brings its changes into the branch.
 */
export function BranchReviewDialog({ location, id, name, images, onDone, onClose }: {
  location: DesignLocation; id: string; name: string; images: ReadonlyMap<string, HTMLImageElement>;
  onDone: (view: DesignView, direction: 'merge' | 'update', sourceName: string) => void; onClose: () => void;
}) {
  const [direction, setDirection] = useState<'merge' | 'update'>('merge');
  const [choices, setChoices] = useState<Record<string, 'ours' | 'theirs'>>({});
  const [loaded, setLoaded] = useState<{ key: string; review?: BranchReview; error?: string }>();
  const [picked, setPicked] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const key = JSON.stringify([direction, choices, attempt]);
  useEffect(() => {
    let current = true;
    designRequest<BranchReview>({ action: 'branch-review', location, id, direction, choices })
      .then((review) => { if (current) setLoaded({ key, review }); }, (reason: Error) => { if (current) setLoaded({ key, error: reason.message }); });
    return () => { current = false; };
  }, [location, id, direction, choices, key]);
  const review = loaded?.review;
  const pending = loaded?.key !== key;
  const changes = review?.changes ?? [];
  const conflicts = changes.filter((change) => change.conflicts.length);
  const open = conflicts.filter((change) => !choices[change.key]);
  const shown = changes.find((change) => change.key === picked) ?? changes[0];
  const source = review?.source.name ?? 'the original design';
  const [target, origin] = direction === 'merge' ? [source, name] : [name, source];
  const error = state.error ?? loaded?.error ?? review?.problem;
  const finish = async () => {
    if (!review) return;
    setState({ busy: true });
    try {
      const view = await designRequest<DesignView>({ action: 'branch-apply', location, id, direction, choices, revision: review.revision, sourceRevision: review.sourceRevision });
      onDone(view, direction, source);
      onClose();
    } catch (reason) {
      setState({ error: reason instanceof Error ? reason.message : 'The merge failed.' });
    }
  };
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-3xl" aria-label="Review branch">
        <DialogHeader>
          <DialogTitle>Review branch</DialogTitle>
          <DialogDescription>Both designs are on this computer. The replaced state is kept in version history.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Direction" className="grid grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5 text-xs">
          {([['merge', `Merge into ${source}`], ['update', `Update from ${source}`]] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={direction === value} title={label} onClick={() => { setDirection(value); setChoices({}); setPicked(undefined); setState({}); }}
              className="truncate rounded px-2 py-1 text-muted-foreground aria-checked:bg-background aria-checked:text-foreground">{label}</button>
          ))}
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
            <span className="flex-1">{error}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => { setState({}); setAttempt((count) => count + 1); }}>Review again</Button>
          </div>
        )}
        {!review && !error && <p className="text-sm text-muted-foreground">Comparing the designs…</p>}
        {review && !changes.length && <p className="py-6 text-center text-sm text-muted-foreground">{origin} has no changes that {target} does not have.</p>}
        {review && changes.length > 0 && (
          <div className="flex min-h-0 flex-col gap-3 sm:flex-row">
            <ul aria-label="Changes" data-unsaved={Object.keys(choices).length ? 'choices in a branch review' : undefined} className="max-h-80 min-w-0 flex-1 space-y-1 overflow-y-auto">
              {changes.map((change) => {
                const detail = change.properties.filter((property) => !property.startsWith('extensions')).map(words).join(', ');
                return (
                  <li key={change.key} data-change={change.key} data-conflict={change.conflicts.length ? '' : undefined}
                    className={`rounded-md border p-2 text-xs ${shown?.key === change.key ? 'border-primary' : 'border-border'}`}>
                    <button type="button" aria-pressed={shown?.key === change.key} className="block w-full min-w-0 text-left" onClick={() => setPicked(change.key)}>
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{change.name}</span>
                        <span className="shrink-0 text-muted-foreground">{entities[change.entity]} · {changeNames[change.change]}</span>
                      </span>
                      {detail && <span className="block truncate text-muted-foreground" title={detail}>{detail}</span>}
                    </button>
                    {change.conflicts.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        <p className="text-amber-600 dark:text-amber-400">Changed in both: {change.conflicts.map(words).join(', ')}</p>
                        <div role="radiogroup" aria-label={`Version of ${change.name}`} className="flex gap-1">
                          {([['ours', target], ['theirs', origin]] as const).map(([value, label]) => (
                            <Button key={value} type="button" size="xs" role="radio" aria-checked={choices[change.key] === value} title={`Keep the version in ${label}`} variant={choices[change.key] === value ? 'secondary' : 'outline'} className="min-w-0 flex-1"
                              onClick={() => { setPicked(change.key); setChoices((current) => ({ ...current, [change.key]: value })); }}><span className="truncate">{label}</span></Button>
                          ))}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {shown?.entity === 'layer' && (
              <div className="flex min-w-0 flex-1 gap-2 sm:flex-col">
                <Preview label={`${target} now`} nodes={review.before} layerId={shown.id} images={images} />
                <Preview label="After" nodes={review.after} layerId={shown.id} images={images} />
              </div>
            )}
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          {open.length > 0 && <p role="status" className="flex-1 text-xs text-muted-foreground">Choose a version for {open.length} {open.length === 1 ? 'conflict' : 'conflicts'}.</p>}
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" disabled={state.busy || pending || !changes.length || open.length > 0 || Boolean(review?.problem)} onClick={() => void finish()}>
            {direction === 'merge' ? 'Merge' : 'Update'} {changes.length ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : 'branch'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
