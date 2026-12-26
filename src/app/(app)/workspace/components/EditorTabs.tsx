'use client';

import { Pin, X } from 'lucide-react';
import type { OpenFile } from '@/stores/workspace.store';
import { FileTypeIcon } from './FileTreeNode';

/** The tabs of one editor group. Pinned tabs come first and show a pin; clicking it unpins. */
export function EditorTabs({ group, files, activePath, focused, marked, onSelect, onClose, onContextMenu, onTogglePin }: {
  group: 'primary' | 'secondary';
  files: OpenFile[];
  activePath: string | null;
  focused: boolean;
  marked: (file: OpenFile) => boolean;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onContextMenu: (path: string, x: number, y: number) => void;
  onTogglePin: (path: string) => void;
}) {
  return (
    <>
      {files.map((file) => {
        const active = focused && file.path === activePath;
        const changed = marked(file);
        return (
          <div
            key={file.path}
            data-editor-tab={file.name}
            data-editor-group={group}
            data-pinned={file.pinned ? 'true' : undefined}
            aria-selected={file.path === activePath}
            draggable
            title={file.path}
            className={`group flex h-full min-w-max cursor-pointer items-center gap-1.5 border-r border-ws-ink/[0.06] px-3 text-[13px] ${active ? 'bg-[var(--ws-1e1e1e)] text-[var(--ws-e8e8e8)]' : file.path === activePath ? 'bg-[var(--ws-1e1e1e)] text-[var(--ws-a8a8a8)]' : 'text-[var(--ws-858585)] hover:text-[var(--ws-cccccc)]'}`}
            onClick={() => onSelect(file.path)}
            onDragStart={(event) => { event.dataTransfer.setData('application/x-vibeforge-editor-tab', file.path); event.dataTransfer.effectAllowed = 'move'; }}
            onAuxClick={(event) => { if (event.button === 1 && !file.pinned) { event.preventDefault(); onClose(file.path); } }}
            onContextMenu={(event) => { event.preventDefault(); onContextMenu(file.path, event.clientX, event.clientY); }}
          >
            <FileTypeIcon name={file.name} className="!size-3.5" />
            <span>{file.name}</span>
            {changed && <span className="text-[11px] text-[var(--ws-c8a15a)] group-hover:hidden">M</span>}
            {file.pinned ? (
              <button type="button" title="Unpin" aria-label={`Unpin ${file.name}`} className="rounded p-0.5 hover:bg-ws-ink/10" onClick={(event) => { event.stopPropagation(); onTogglePin(file.path); }}>
                <Pin className="size-3 rotate-45" />
              </button>
            ) : (
              <button type="button" title="Close" aria-label={`Close ${file.name}`}
                className={`rounded p-0.5 hover:bg-ws-ink/10 ${changed ? 'hidden group-hover:block' : 'opacity-0 group-hover:opacity-100'}`}
                onClick={(event) => { event.stopPropagation(); onClose(file.path); }}
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
