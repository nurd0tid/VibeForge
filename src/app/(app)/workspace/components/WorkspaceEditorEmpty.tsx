'use client';

import { useEffect, useState } from 'react';
import { FolderOpen, MessageSquare, Search, Terminal } from 'lucide-react';

export function WorkspaceEditorEmpty({
  folderName,
  onNewAgent,
  onTerminal,
  onSearch,
  onOpenFolder,
}: {
  folderName: string;
  onNewAgent: () => void;
  onTerminal: () => void;
  onSearch: () => void;
  onOpenFolder: () => void;
}) {
  const [mod, setMod] = useState('Ctrl');
  useEffect(() => {
    setMod(/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl');
  }, []);

  const items = [
    { label: 'New Agent', hint: `${mod} N`, icon: MessageSquare, onClick: onNewAgent },
    { label: 'Show Terminal', hint: `${mod} J`, icon: Terminal, onClick: onTerminal },
    { label: 'Search Files', hint: `${mod} P`, icon: Search, onClick: onSearch },
    { label: 'Open Folder', hint: `${mod} O`, icon: FolderOpen, onClick: onOpenFolder },
  ];

  return (
    <div className="flex h-full items-center justify-center bg-[#1e1e1e]">
      <div className="w-[280px]">
        <p className="mb-8 truncate text-center text-[13px] text-[#6a6a6a]">{folderName}</p>
        <div className="flex flex-col">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex h-8 items-center gap-3 rounded-md px-2 text-left text-[13px] text-[#cccccc] hover:bg-white/[0.06]"
            >
              <item.icon className="size-4 shrink-0 text-[#8a8a8a]" />
              <span className="flex-1">{item.label}</span>
              <span className="text-[12px] text-[#6a6a6a]">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
