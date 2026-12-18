'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Folder, FolderOpen, Library, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { Collection, TreeNode } from '@/lib/api-workbench-model';
import { requestBadge } from './RequestEditor';

export type TreeAction =
  | 'add-request' | 'add-folder' | 'run' | 'variables' | 'rename' | 'duplicate' | 'export' | 'delete' | 'move-up' | 'move-down' | 'curl';

type Item = { label: string; action: TreeAction; destructive?: boolean; separator?: boolean };
const containerItems: Item[] = [
  { label: 'Add request', action: 'add-request' }, { label: 'Add folder', action: 'add-folder' }, { label: 'Run', action: 'run' },
];
const collectionItems: Item[] = [
  ...containerItems, { label: 'Variables…', action: 'variables' }, { label: 'Rename…', action: 'rename', separator: true },
  { label: 'Duplicate', action: 'duplicate' }, { label: 'Export as Postman v2.1…', action: 'export' }, { label: 'Delete…', action: 'delete', destructive: true, separator: true },
];
const folderItems: Item[] = [
  ...containerItems, { label: 'Rename…', action: 'rename', separator: true }, { label: 'Duplicate', action: 'duplicate' },
  { label: 'Move up', action: 'move-up' }, { label: 'Move down', action: 'move-down' }, { label: 'Delete…', action: 'delete', destructive: true, separator: true },
];
const requestItems: Item[] = [
  { label: 'Rename…', action: 'rename' }, { label: 'Duplicate', action: 'duplicate' }, { label: 'Copy as cURL…', action: 'curl' },
  { label: 'Move up', action: 'move-up', separator: true }, { label: 'Move down', action: 'move-down' }, { label: 'Delete…', action: 'delete', destructive: true, separator: true },
];

function Menu({ name, items, onAction }: { name: string; items: Item[]; onAction: (action: TreeAction) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" size="icon-xs" variant="ghost" aria-label={`Actions for ${name}`} className="opacity-60 hover:opacity-100 focus-visible:opacity-100" />}>
        <MoreHorizontal className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {items.map((item) => [
          item.separator ? <DropdownMenuSeparator key={`${item.action}-separator`} /> : null,
          <DropdownMenuItem key={item.action} variant={item.destructive ? 'destructive' : 'default'} onClick={() => onAction(item.action)}>{item.label}</DropdownMenuItem>,
        ])}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const methodColor: Record<string, string> = {
  GQL: 'text-pink-700 dark:text-pink-400', WS: 'text-cyan-700 dark:text-cyan-400', GET: 'text-emerald-700 dark:text-emerald-400', POST: 'text-amber-700 dark:text-amber-400', PUT: 'text-sky-700 dark:text-sky-400', PATCH: 'text-violet-700 dark:text-violet-400', DELETE: 'text-destructive', HEAD: 'text-muted-foreground', OPTIONS: 'text-muted-foreground',
};

export function CollectionTree({ collections, activeRequestId, onOpen, onAction }: {
  collections: Collection[];
  activeRequestId: string | null;
  onOpen: (collection: Collection, requestId: string) => void;
  onAction: (collection: Collection, node: TreeNode | null, action: TreeAction) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const renderNodes = (collection: Collection, nodes: TreeNode[], depth: number): React.ReactNode => nodes.map((node) => {
    const indent = { paddingLeft: `${depth * 12 + 4}px` };
    if (node.type === 'folder') {
      const open = !collapsed.has(node.id);
      return (
        <li key={node.id} role="treeitem" aria-expanded={open} aria-selected={false} aria-label={node.name}>
          <div className="group flex h-7 items-center gap-1 rounded pr-1 hover:bg-muted" style={indent}>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs" data-tree-folder={node.name} title={node.name} onClick={() => toggle(node.id)}>
              {open ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
              {open ? <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" /> : <Folder className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">{node.name}</span>
            </button>
            <Menu name={node.name} items={folderItems} onAction={(action) => onAction(collection, node, action)} />
          </div>
          {open && <ul role="group">{node.items.length ? renderNodes(collection, node.items, depth + 1) : <li className="py-1 text-xs text-muted-foreground" style={{ paddingLeft: `${(depth + 1) * 12 + 20}px` }}>Empty folder</li>}</ul>}
        </li>
      );
    }
    const active = node.id === activeRequestId;
    return (
      <li key={node.id} role="treeitem" aria-selected={active} aria-label={`${requestBadge(node)} ${node.name}`}>
        <div className={`group flex h-7 items-center gap-1 rounded pr-1 hover:bg-muted ${active ? 'bg-muted' : ''}`} style={indent}>
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 pl-4 text-left text-xs" data-tree-request={node.name} data-tree-kind={node.kind} aria-current={active ? 'true' : undefined} title={`${requestBadge(node)} ${node.name}`} onClick={() => onOpen(collection, node.id)}>
            <span className={`w-12 shrink-0 font-mono text-[10px] font-semibold ${methodColor[requestBadge(node)]}`}>{requestBadge(node)}</span>
            <span className="truncate">{node.name}</span>
          </button>
          <Menu name={node.name} items={node.kind === 'websocket' ? requestItems.filter(({ action }) => action !== 'curl') : requestItems} onAction={(action) => onAction(collection, node, action)} />
        </div>
      </li>
    );
  });
  return (
    <ul role="tree" aria-label="Collections" className="grid gap-0.5">
      {collections.map((collection) => {
        const open = !collapsed.has(collection.id);
        return (
          <li key={collection.id} role="treeitem" aria-expanded={open} aria-selected={false} aria-label={collection.name}>
            <div className="group flex h-8 items-center gap-1 rounded pr-1 hover:bg-muted">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-1 pl-1 text-left text-sm font-medium" data-tree-collection={collection.name} title={collection.name} onClick={() => toggle(collection.id)}>
                {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                <Library className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{collection.name}</span>
              </button>
              <Menu name={collection.name} items={collectionItems} onAction={(action) => onAction(collection, null, action)} />
            </div>
            {open && (
              <ul role="group">
                {collection.items.length ? renderNodes(collection, collection.items, 1) : <li className="py-1 pl-8 text-xs text-muted-foreground">No requests yet. Use the actions menu to add one.</li>}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
