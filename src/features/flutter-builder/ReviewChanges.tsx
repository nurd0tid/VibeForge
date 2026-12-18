'use client';

// The Dart changes a generation would make, shown before anything is written. Cancel writes nothing.
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { GenerateResult } from '@/features/flutter-builder/client';
import { diffFile } from '@/lib/flutter-builder/diff';
import { cn } from '@/lib/utils';

/** The changed lines of one file, with both line numbers. */
export function DiffTable({ diff }: { diff: ReturnType<typeof diffFile> }) {
  return (
    <table className="w-full border-collapse">
      {diff.hunks.map((hunk, index) => (
        <tbody key={index} className="border-t border-border first:border-t-0">
          {hunk.map((line, row) => (
            <tr key={row} data-diff={line.type} className={cn(line.type === 'add' && 'bg-emerald-500/15', line.type === 'remove' && 'bg-red-500/15')}>
              <td className="w-10 select-none px-2 text-right align-top text-muted-foreground">{line.before ?? ''}</td>
              <td className="w-10 select-none px-2 text-right align-top text-muted-foreground">{line.after ?? ''}</td>
              <td className="w-4 select-none align-top"><span aria-hidden>{line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ''}</span>{line.type !== 'same' && <span className="sr-only">{line.type === 'add' ? 'Added' : 'Removed'}</span>}</td>
              <td className="whitespace-pre pr-3">{line.text}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

export function ReviewChanges({ plan, title = 'Review Dart changes', busy, onWrite, onClose }: { plan: Pick<GenerateResult, 'changes' | 'conflicts' | 'missingDependencies'>; title?: string; busy: boolean; onWrite: () => void; onClose: () => void }) {
  const files = useMemo(() => (plan.changes ?? []).map((change) => ({
    ...change, kind: change.current === null ? 'New' : change.next === null ? 'Removed' : 'merged' in change && change.merged ? 'Merged with your edits' : 'Changed', diff: diffFile(change.current, change.next),
  })), [plan]);
  const [path, setPath] = useState(files[0]?.path);
  const file = files.find((entry) => entry.path === path) ?? files[0];
  const blocked = plan.conflicts.length > 0 || Boolean(plan.missingDependencies?.length);
  const total = files.reduce((sum, entry) => ({ added: sum.added + entry.diff.added, removed: sum.removed + entry.diff.removed }), { added: 0, removed: 0 });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {files.length
              ? `${files.length} file${files.length === 1 ? '' : 's'}${files.every((entry) => entry.path.startsWith('lib/vibeforge/')) ? ' in lib/vibeforge' : ''}, ${total.added} line${total.added === 1 ? '' : 's'} added and ${total.removed} removed. Nothing is written until you choose Write.`
              : 'The files already match, so there is nothing to write.'}
          </DialogDescription>
        </DialogHeader>
        {blocked && (
          <p role="alert" className="text-[13px] text-destructive">
            {plan.conflicts.length ? `${plan.conflicts.length} file${plan.conflicts.length === 1 ? ' was' : 's were'} edited by hand in places the app changed too, so writing asks what to keep: ${plan.conflicts.map((conflict) => conflict.path).join(', ')}.` : `pubspec.yaml needs ${plan.missingDependencies!.join(', ')} first. Writing offers to add it.`}
          </p>
        )}
        {file && (
          <div className="grid min-h-0 flex-1 gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <ul aria-label="Changed files" className="max-h-40 space-y-0.5 overflow-y-auto sm:max-h-none">
              {files.map((entry) => (
                <li key={entry.path}>
                  <button type="button" aria-current={entry === file} onClick={() => setPath(entry.path)} title={entry.path}
                    className={cn('w-full rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted', entry === file && 'bg-primary/15')}>
                    <span className="block truncate font-mono text-xs">{entry.path.replace('lib/vibeforge/', '')}</span>
                    <span className="text-[11px] text-muted-foreground">{entry.kind} · +{entry.diff.added} −{entry.diff.removed}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div role="region" aria-label={`Changes in ${file.path}`} tabIndex={0} className="min-h-48 overflow-auto rounded-md border border-border bg-background font-mono text-xs leading-5 focus-visible:outline-2 focus-visible:outline-primary">
              <DiffTable diff={file.diff} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{files.length ? 'Cancel' : 'Close'}</Button>
          {files.length > 0 && <Button type="button" disabled={busy} onClick={onWrite}>{busy && <Loader2 className="size-3.5 animate-spin" />}Write {files.length} file{files.length === 1 ? '' : 's'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
