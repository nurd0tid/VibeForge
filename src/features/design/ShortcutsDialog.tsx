'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { shortcuts } from '@/lib/design-shortcuts';
import { inputStyle } from './Inspector';

/** Every keyboard action of the editor, for this platform, with a search. */
export function ShortcutsDialog({ mac, onClose }: { mac: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const shown = shortcuts.filter((entry) => !term || `${entry.label} ${entry.group} ${mac ? entry.mac : entry.other}`.toLowerCase().includes(term));
  const groups = [...new Set(shown.map((entry) => entry.group))];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl" aria-label="Keyboard shortcuts">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Keys work while the canvas or a panel has the focus, not while typing in a field.</DialogDescription>
        </DialogHeader>
        <input className={`${inputStyle} w-full`} aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        <div className="max-h-[60vh] gap-x-6 overflow-y-auto sm:columns-2">
          {!shown.length && <p className="text-sm text-muted-foreground">No shortcut matches “{query}”.</p>}
          {groups.map((group) => (
            <section key={group} aria-label={group} className="mb-4">
              <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{group}</h3>
              <ul>
                {shown.filter((entry) => entry.group === group).map((entry) => (
                  <li key={`${entry.label}:${entry.when ?? ''}`} className="flex break-inside-avoid items-baseline justify-between gap-3 py-1 text-sm">
                    <span className="min-w-0">{entry.label}{entry.when && <span className="block text-xs text-muted-foreground">{entry.when}</span>}</span>
                    <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{mac ? entry.mac : entry.other}</kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
