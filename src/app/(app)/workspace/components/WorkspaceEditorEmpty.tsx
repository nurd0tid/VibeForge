'use client';

import { useSyncExternalStore } from 'react';
import { FolderOpen, MessageSquare, Search, Terminal } from 'lucide-react';

const subscribeNever = () => () => {};

export function WorkspaceEditorEmpty({
  onNewAgent,
  onTerminal,
  onSearch,
  onOpenFolder,
}: {
  onNewAgent: () => void;
  onTerminal: () => void;
  onSearch: () => void;
  onOpenFolder: () => void;
}) {
  // The platform never changes while the page is open; the server render (no navigator) says Ctrl.
  const mod = useSyncExternalStore(subscribeNever, () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'), () => 'Ctrl');

  const items = [
    { label: 'New Agent', hint: `${mod} N`, icon: MessageSquare, onClick: onNewAgent },
    { label: 'Show Terminal', hint: `${mod} J`, icon: Terminal, onClick: onTerminal },
    { label: 'Search Files', hint: `${mod} P`, icon: Search, onClick: onSearch },
    { label: 'Open Folder', hint: `${mod} O`, icon: FolderOpen, onClick: onOpenFolder },
  ];

  return (
    <div className="flex h-full items-center justify-center bg-[var(--ws-1e1e1e)]">
      <div className="w-full max-w-[280px] px-3">
        <p className="mb-2 text-center text-sm font-medium text-[var(--ws-c5c5c5)]">Workspace</p>
        <p className="mb-6 text-center text-xs text-[var(--ws-8a8a8a)]">Open a file from Explorer, or choose an action.</p>
        <div className="flex flex-col">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex h-8 items-center gap-3 rounded-md px-2 text-left text-[13px] text-[var(--ws-cccccc)] hover:bg-ws-ink/[0.06]"
            >
              <item.icon className="size-4 shrink-0 text-[var(--ws-8a8a8a)]" />
              <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
              <span className="shrink-0 whitespace-nowrap text-[12px] text-[var(--ws-6a6a6a)]">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
