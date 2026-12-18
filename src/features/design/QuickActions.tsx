'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { commandLabels, shortcutLabel, type DesignCommand } from '@/lib/design-commands';
import { inputStyle } from './Inspector';

/**
 * Quick actions (Cmd/Ctrl+/): search the editor commands that apply to the current selection and run one, with
 * its shortcut shown. Arrow keys move the highlight; Enter runs it.
 */
export function QuickActions({ commands, mac, onRun, onClose }: { commands: DesignCommand[]; mac: boolean; onRun: (command: DesignCommand) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = commands.filter((command) => terms.every((term) => commandLabels[command].toLowerCase().includes(term)));
  const highlighted = Math.min(active, Math.max(0, matches.length - 1));
  const run = (command?: DesignCommand) => {
    if (!command) return;
    onClose();
    onRun(command);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="top-24 translate-y-0 p-3 sm:max-w-md" aria-label="Quick actions">
        <DialogHeader className="sr-only">
          <DialogTitle>Quick actions</DialogTitle>
          <DialogDescription>Search for a command that applies to the selection.</DialogDescription>
        </DialogHeader>
        <input className={`${inputStyle} w-full`} aria-label="Search commands" placeholder="Search actions" autoFocus value={query}
          role="combobox" aria-expanded aria-controls="quick-actions-list" aria-activedescendant={matches.length ? `quick-action-${matches[highlighted]}` : undefined}
          onChange={(event) => { setQuery(event.currentTarget.value); setActive(0); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, matches.length - 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
            else if (event.key === 'Enter') { event.preventDefault(); run(matches[highlighted]); }
          }} />
        <ul id="quick-actions-list" role="listbox" aria-label="Actions" className="max-h-72 overflow-y-auto">
          {!matches.length && <li className="px-2 py-1.5 text-xs text-muted-foreground">No action matches “{query}” for this selection.</li>}
          {matches.map((command, index) => (
            <li key={command} id={`quick-action-${command}`} role="option" aria-selected={index === highlighted}
              className="flex cursor-default items-center justify-between rounded px-2 py-1.5 text-sm aria-selected:bg-muted"
              onMouseEnter={() => setActive(index)} onClick={() => run(command)}>
              <span>{commandLabels[command]}</span>
              <span className="text-xs text-muted-foreground">{shortcutLabel(command, mac) ?? ''}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
