'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { batchRename } from '@/lib/design-properties';
import { inputStyle } from './Inspector';

/**
 * Rename several layers at once, as in the reference editor: replace each name, or only a matched part of it,
 * with text that can include the current name and an ascending or descending number. The preview shows the result.
 */
export function BatchRenameDialog({ names, onRename, onClose }: { names: string[]; onRename: (names: string[]) => void; onClose: () => void }) {
  const [match, setMatch] = useState('');
  const [renameTo, setRenameTo] = useState('$&');
  const [start, setStart] = useState(1);
  const result = batchRename(names, { renameTo, match: match || undefined, start });
  const changed = result.some((name, index) => name !== names[index]);
  const insert = (token: string) => setRenameTo((value) => value + token);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename {names.length} layers</DialogTitle>
          <DialogDescription>Use the current name and numbers in the new names.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (changed) onRename(result); }}>
          <label className="grid gap-1 text-xs text-muted-foreground">Match (optional)
            <input className={inputStyle} aria-label="Match" value={match} maxLength={128} onChange={(event) => setMatch(event.currentTarget.value)} placeholder="Replace the whole name" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Rename to
            <input className={inputStyle} aria-label="Rename to" value={renameTo} maxLength={256} autoFocus onChange={(event) => setRenameTo(event.currentTarget.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-1">
            <Button type="button" variant="outline" size="xs" onClick={() => insert('$&')}>Current name</Button>
            <Button type="button" variant="outline" size="xs" onClick={() => insert('$n')}>Number ↑</Button>
            <Button type="button" variant="outline" size="xs" onClick={() => insert('$N')}>Number ↓</Button>
            <label className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">Start at
              <input className={`${inputStyle} w-16`} aria-label="Start number" type="number" min={0} max={100000} step={1} value={start}
                onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isInteger(value) && value >= 0) setStart(value); }} />
            </label>
          </div>
          <ol aria-label="Rename preview" className="max-h-40 overflow-y-auto rounded-md border border-border p-2 text-xs">
            {result.map((name, index) => (
              <li key={index} className="flex gap-2 truncate"><span className="truncate text-muted-foreground">{names[index]}</span><span aria-hidden>→</span><span className="truncate">{name}</span></li>
            ))}
          </ol>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!changed}>Rename</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
