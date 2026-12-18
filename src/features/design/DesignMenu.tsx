'use client';

import type { ReactElement } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

export type MenuEntry =
  | { kind: 'item'; label: string; shortcut?: string; disabled?: boolean; onSelect: () => void }
  | { kind: 'submenu'; label: string; disabled?: boolean; items: { label: string; onSelect: () => void }[] }
  | { kind: 'separator' };

type Listed = MenuEntry[] | (() => MenuEntry[]);

/** Rendered only while the menu is open, so a function is not called before. */
function Entries({ entries }: { entries: Listed }) {
  return (typeof entries === 'function' ? entries() : entries).map((entry, index) => {
    if (entry.kind === 'separator') return <ContextMenuSeparator key={index} />;
    if (entry.kind === 'submenu') {
      return (
        <ContextMenuSub key={index} disabled={entry.disabled || !entry.items.length}>
          <ContextMenuSubTrigger>{entry.label}</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {entry.items.map((item) => <ContextMenuItem key={item.label} onClick={item.onSelect}>{item.label}</ContextMenuItem>)}
          </ContextMenuSubContent>
        </ContextMenuSub>
      );
    }
    return (
      <ContextMenuItem key={index} disabled={entry.disabled} onClick={entry.onSelect}>
        <span>{entry.label}</span>
        {entry.shortcut && <ContextMenuShortcut>{entry.shortcut}</ContextMenuShortcut>}
      </ContextMenuItem>
    );
  });
}

/** Right-click menu for the canvas, layer rows and page rows. */
export function DesignMenu({ entries, children, label }: { entries: Listed; children: ReactElement; label: string }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent aria-label={label}>
        <Entries entries={entries} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
