'use client';

// The app's pages with the real connections between them. Choosing a page or a connection opens it in the editor.
import { ArrowRight, CircleAlert, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LayoutPreview } from '@/features/flutter-builder/LayoutPreview';
import type { Issue } from '@/lib/flutter-builder/diagnostics';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { storyboard, type PageLink } from '@/lib/flutter-builder/storyboard';
import { cn } from '@/lib/utils';

const card = { width: 168, height: 330, gapX: 112, gapY: 28, pad: 20 } as const;
const screen = { width: 375, height: 620 } as const;
const scale = (card.width - 2) / screen.width;

export function StoryboardDialog({ document, issues, assets, onOpen, onClose }: {
  document: BuilderDocument; issues: readonly Issue[]; assets?: ReadonlyMap<string, string>;
  /** Opens a page or component in the editor, with a widget selected when one is given. */
  onOpen: (ownerId: string, widgetId?: string) => void; onClose: () => void;
}) {
  const board = useMemo(() => storyboard(document), [document]);
  const [focus, setFocus] = useState<PageLink>();
  const spots = new Map(board.columns.flatMap((column, x) => column.map((id, y) => [id, { x: card.pad + x * (card.width + card.gapX), y: card.pad + y * (card.height + card.gapY) }] as const)));
  const size = {
    // Connections within the last column bend out to its right.
    width: card.pad * 2 + 36 + board.columns.length * card.width + (board.columns.length - 1) * card.gapX,
    height: card.pad * 2 + Math.max(...board.columns.map((column) => column.length)) * (card.height + card.gapY) - card.gapY,
  };
  const names = new Map(document.pages.map((page) => [page.id, page.name]));
  const pairs = [...new Map(board.links.map((link) => [`${link.from}>${link.to}`, link])).values()].filter((link) => link.from !== link.to);
  const curve = ({ from, to }: PageLink) => {
    const [a, b] = [spots.get(from)!, spots.get(to)!];
    // Ways back leave and arrive a little lower, so the two directions between a pair stay apart.
    const back = b.x <= a.x;
    const y1 = a.y + card.height * (back ? 0.62 : 0.4), y2 = b.y + card.height * (back ? 0.62 : 0.4);
    if (a.x === b.x) return `M${a.x + card.width} ${y1} C${a.x + card.width + 48} ${y1} ${a.x + card.width + 48} ${y2} ${b.x + card.width + 6} ${y2}`;
    const [x1, x2] = back ? [a.x, b.x + card.width + 6] : [a.x + card.width, b.x - 6];
    const middle = (x1 + x2) / 2;
    return `M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex h-[85vh] flex-col sm:max-w-[min(92vw,78rem)]">
        <DialogHeader>
          <DialogTitle>Storyboard</DialogTitle>
          <DialogDescription>{document.pages.length} page{document.pages.length === 1 ? '' : 's'} and {board.links.length} connection{board.links.length === 1 ? '' : 's'}, read from the app&apos;s actions. Choose a page or a connection to open it.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_12rem] gap-3 md:grid-cols-[minmax(0,1fr)_17rem] md:grid-rows-1">
          <div role="region" aria-label="Page map" tabIndex={0} className="min-h-0 overflow-auto rounded-md border border-border bg-muted/30 focus-visible:outline-2 focus-visible:outline-primary">
            <div className="relative" style={size}>
              <svg aria-hidden width={size.width} height={size.height} className="absolute inset-0 text-muted-foreground">
                <defs><marker id="storyboard-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="context-stroke" /></marker></defs>
                {pairs.map((link) => {
                  const active = focus && focus.from === link.from && focus.to === link.to;
                  return <path key={`${link.from}>${link.to}`} data-link={`${names.get(link.from)} > ${names.get(link.to)}`} d={curve(link)} fill="none" stroke="currentColor" strokeWidth={active ? 2.5 : 1.5} markerEnd="url(#storyboard-arrow)" className={cn(active && 'text-primary')} />;
                })}
              </svg>
              {document.pages.map((page) => {
                const problems = issues.filter((issue) => issue.pageId === page.id).length;
                const spot = spots.get(page.id)!;
                return (
                  <button key={page.id} type="button" aria-label={`Open ${page.name}`} onClick={() => onOpen(page.id)} style={{ left: spot.x, top: spot.y, width: card.width, height: card.height }}
                    className="absolute flex flex-col overflow-hidden rounded-lg border border-border bg-card text-left shadow-sm hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
                    <span className="flex h-8 w-full shrink-0 items-center gap-1.5 px-2 text-xs font-medium">
                      <span className="truncate">{page.name}</span>
                      {page.id === document.startPageId && <Star className="size-3 shrink-0 fill-current text-amber-400" aria-label="Start page" />}
                      {problems > 0 && <span className="ml-auto flex shrink-0 items-center gap-0.5 text-destructive"><CircleAlert className="size-3" aria-hidden />{problems}<span className="sr-only"> issues</span></span>}
                    </span>
                    <span inert className="pointer-events-none relative block min-h-0 w-full flex-1 overflow-hidden border-t border-border bg-white">
                      <span className="absolute left-0 top-0 block origin-top-left" style={{ width: screen.width, height: screen.height, transform: `scale(${scale})` }}>
                        <LayoutPreview document={document} page={page} onSelect={() => {}} viewport={screen} assets={assets} />
                      </span>
                    </span>
                    <span className="flex h-6 w-full shrink-0 items-center truncate border-t border-border px-2 font-mono text-[10px] text-muted-foreground">{!board.unreached.includes(page.id) ? page.route : board.links.some((link) => link.to === page.id && link.from !== page.id) ? 'Not reached from start' : 'Nothing opens this page'}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <section aria-label="Connections" className="flex min-h-0 flex-col">
            <h3 className="pb-1.5 text-[13px] font-medium">Connections</h3>
            {board.links.length ? (
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                {board.links.map((link, index) => (
                  <li key={index}>
                    <button type="button" onMouseEnter={() => setFocus(link)} onMouseLeave={() => setFocus(undefined)} onFocus={() => setFocus(link)} onBlur={() => setFocus(undefined)} onClick={() => onOpen(link.ownerId, link.widgetId)}
                      className="w-full rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted">
                      <span className="flex min-w-0 items-center gap-1 text-[13px]"><span className="truncate">{names.get(link.from)}</span><ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-label="to" /><span className="truncate">{names.get(link.to)}</span></span>
                      <span className="block truncate text-[11px] text-muted-foreground">{link.label}{link.replaces ? ' · no way back' : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-muted-foreground">No page opens another yet. Give a widget a Navigate to page action in the Actions tab.</p>}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
