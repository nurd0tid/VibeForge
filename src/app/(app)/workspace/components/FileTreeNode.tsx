'use client';

import { memo, useEffect, useState } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { fileIconId, folderIconId, MaterialIcon, useMaterialIcons } from './MaterialIcon';

export interface FileNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileNode[];
}

export function getLanguage(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    mts: 'typescript',
    cts: 'typescript',
    dart: 'dart',
    json: 'json',
    md: 'markdown',
    css: 'css',
    scss: 'scss',
    html: 'html',
    py: 'python',
    rs: 'rust',
    go: 'go',
    sql: 'sql',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
    sh: 'shell',
    bash: 'shell',
    env: 'plaintext',
    txt: 'plaintext',
  };
  return map[ext] || 'plaintext';
}

export function flattenTree(nodes: FileNode[]): FileNode[] {
  const result: FileNode[] = [];
  for (const n of nodes) {
    if (!n.isDirectory) result.push(n);
    if (n.children) result.push(...flattenTree(n.children));
  }
  return result;
}

export function flattenTreePaths(nodes: FileNode[], prefix = ''): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    const fullPath = prefix ? `${prefix}/${node.name}` : node.name;
    result.push(fullPath);
    if (node.isDirectory && node.children) {
      result.push(...flattenTreePaths(node.children, fullPath));
    }
  }
  return result;
}

export function FileTypeIcon({ name, className: extraClass }: { name: string; className?: string }) {
  const map = useMaterialIcons();
  if (!map) return <span className={`inline-block size-4 shrink-0 ${extraClass || ''}`} />;
  return <MaterialIcon id={fileIconId(map, name)} className={`size-4 shrink-0 ${extraClass || ''}`} />;
}

function gitBadge(root: string, nodePath: string, isDirectory: boolean, changes: { status: string; file: string }[]) {
  if (!root) return '';
  const rel = nodePath.startsWith(root) ? nodePath.slice(root.length).replace(/^[/\\]/, '') : nodePath;
  const exact = changes.find((change) => change.file === rel);
  if (exact) {
    const code = exact.status.replace(/\s/g, '');
    if (code.includes('D')) return 'D';
    if (code.includes('?') || code.includes('A')) return 'U';
    return 'M';
  }
  if (isDirectory && changes.some((change) => change.file.startsWith(`${rel}/`))) return '•';
  return '';
}

function IndentGuides({ depth }: { depth: number }) {
  if (depth < 1) return null;
  return (
    <>
      {Array.from({ length: depth }, (_, index) => (
        <span
          key={index}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-px bg-ws-ink/10"
          style={{ left: `${index * 8 + 15}px` }}
        />
      ))}
    </>
  );
}

export const FileTreeNode = memo(function FileTreeNode({
  node,
  depth,
  onFileClick,
  onContextMenu: onCtxMenu,
  projectRoot = '',
  changes = [],
}: {
  node: FileNode;
  depth: number;
  onFileClick: (path: string, name: string) => void;
  onContextMenu?: (e: React.MouseEvent, path: string, isDir: boolean) => void;
  projectRoot?: string;
  changes?: { status: string; file: string }[];
}) {
  const { expandedFolders, toggleFolder, activeFilePath, collapseAllTrigger } = useWorkspaceStore();
  
  // Default rule: root folder is NOT expanded automatically unless it's in the state explicitly.
  // The user wanted folders to be default closed: "defaultnya di explorer setiap folder tuh jangan langsung kebuka itu ketutup".
  const isExpanded = expandedFolders[node.path] ?? false;

  const isActive = !node.isDirectory && activeFilePath === node.path;

  const IGNORED_NAMES = ['node_modules', '.git', '.next', 'dist', 'build', '.cache', '.turbo', '__pycache__', '.DS_Store', 'coverage'];
  const isIgnored = node.name.startsWith('.') || IGNORED_NAMES.includes(node.name);
  const icons = useMaterialIcons();
  const badge = gitBadge(projectRoot, node.path, node.isDirectory, changes);

  useEffect(() => {
    if (collapseAllTrigger > 0 && isExpanded) {
      toggleFolder(node.path, false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseAllTrigger]);

  const rowClass = `relative flex h-[22px] w-full items-center gap-1 pr-2 text-left leading-[18px] ${
    isActive ? 'bg-[var(--ws-04395e)] text-white' : `hover:bg-[var(--ws-2a2d2e)] ${isIgnored ? 'text-[var(--ws-8c8c8c)]' : 'text-[var(--ws-cccccc)]'}`
  }`;

  // The full path from the project root, shown when the name is cut off.
  const relativeTitle = projectRoot && node.path.startsWith(projectRoot) ? node.path.slice(projectRoot.length).replace(/^[\\/]/, '') : node.path;

  if (node.isDirectory) {
    return (
      <div>
        <button
          className={rowClass}
          style={{ paddingLeft: `${depth * 8 + 4}px` }}
          title={relativeTitle}
          aria-expanded={isExpanded}
          onClick={() => toggleFolder(node.path, !isExpanded)}
          data-tree-path={node.path}
          data-tree-dir="true"
          onContextMenu={onCtxMenu ? (e) => onCtxMenu(e, node.path, true) : undefined}
        >
          <IndentGuides depth={depth} />
          {isExpanded ? (
            <ChevronDown className="size-4 shrink-0 text-[var(--ws-c5c5c5)]" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-[var(--ws-c5c5c5)]" />
          )}
          {icons ? (
            <MaterialIcon id={folderIconId(icons, node.name, isExpanded)} />
          ) : (
            <span className="inline-block size-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate text-[13px]">{node.name}</span>
          {badge && <span className={`pr-1 text-[11px] ${badge === '•' ? 'text-[var(--ws-e2c08d)]' : badge === 'U' ? 'text-[var(--ws-73c991)]' : badge === 'D' ? 'text-[var(--ws-f14c4c)]' : 'text-[var(--ws-e2c08d)]'}`}>{badge}</span>}
        </button>
        {isExpanded && node.children && (
          <div>
            {node.children.map((child) => (
              <FileTreeNode
                key={child.path}
                node={child}
                depth={depth + 1}
                onFileClick={onFileClick}
                onContextMenu={onCtxMenu}
                projectRoot={projectRoot}
                changes={changes}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      className={rowClass}
      style={{ paddingLeft: `${depth * 8 + 4}px` }}
      title={relativeTitle}
      onClick={() => onFileClick(node.path, node.name)}
      data-tree-path={node.path}
      onContextMenu={onCtxMenu ? (e) => onCtxMenu(e, node.path, false) : undefined}
    >
      <IndentGuides depth={depth} />
      <span className="inline-block w-4 shrink-0" />
      <FileTypeIcon name={node.name} />
      <span className="min-w-0 flex-1 truncate text-[13px]">{node.name}</span>
      {badge && <span className={`pr-1 text-[11px] ${badge === 'U' ? 'text-[var(--ws-73c991)]' : badge === 'D' ? 'text-[var(--ws-f14c4c)]' : 'text-[var(--ws-e2c08d)]'}`}>{badge}</span>}
    </button>
  );
});

export type FileTreeMenuActions = {
  newEntry: (folder: string, kind: 'file' | 'folder') => void;
  rename: (path: string) => void;
  remove: (path: string) => void;
  removeRoot?: (path: string) => void;
  copyPath: (path: string) => void;
  reveal?: (path: string) => void;
};

/**
 * The Explorer's right-click menu (shared ContextMenu: portalled, keyboard navigable, kept in the viewport). One menu
 * serves the whole tree: it acts on the row that was right-clicked, or on the project folder for the empty area.
 */
export function FileTreeContextMenu({ root, rootForPath, actions, className, children }: { root: string; rootForPath?: (path: string) => string; actions: FileTreeMenuActions; className?: string; children: React.ReactNode }) {
  const resolveRoot = (path: string) => rootForPath?.(path) || root;
  const [target, setTarget] = useState<{ path: string; root: string; isDir: boolean; isRoot: boolean }>({ path: root, root, isDir: true, isRoot: true });
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<div className={className} data-explorer-tree />}
        onKeyDown={(event: React.KeyboardEvent) => {
          const path = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-path]')?.dataset.treePath;
          if (!path) return;
          if (event.key === 'F2') { event.preventDefault(); actions.rename(path); }
          if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) { event.preventDefault(); actions.remove(path); }
        }}
        onContextMenu={(event: React.MouseEvent) => {
          const row = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-path]');
          const path = row?.dataset.treePath;
          if (!path) { setTarget({ path: root, root, isDir: true, isRoot: true }); return; }
          const targetRoot = resolveRoot(path);
          setTarget({ path, root: targetRoot, isDir: row?.dataset.treeDir === 'true', isRoot: path === targetRoot });
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-explorer-menu className="min-w-52 text-[13px]">
        {target.isDir && <ContextMenuItem onClick={() => actions.newEntry(target.path, 'file')}>New File…</ContextMenuItem>}
        {target.isDir && <ContextMenuItem onClick={() => actions.newEntry(target.path, 'folder')}>New Folder…</ContextMenuItem>}
        {target.isDir && <ContextMenuSeparator />}
        {target.isRoot && actions.removeRoot && <ContextMenuItem onClick={() => actions.removeRoot?.(target.path)}>Remove Folder from Workspace</ContextMenuItem>}
        {target.isRoot && actions.removeRoot && <ContextMenuSeparator />}
        <ContextMenuItem onClick={() => actions.copyPath(target.path)}>Copy Path</ContextMenuItem>
        {!target.isRoot && <ContextMenuItem onClick={() => actions.copyPath(target.path.startsWith(target.root) ? target.path.slice(target.root.length).replace(/^[\\/]/, '') : target.path)}>Copy Relative Path</ContextMenuItem>}
        {!target.isRoot && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => actions.rename(target.path)}>Rename…</ContextMenuItem>
            <ContextMenuItem variant="destructive" onClick={() => actions.remove(target.path)}>Delete</ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
