'use client';

import { memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowUpRight, Blend, Boxes, ChevronDown, ChevronRight, Circle, Component, Diamond, Eye, EyeOff, Group, Hash, Lock, Minus, Plus, Scissors, Square, Spline, SquareDashedTopSolid, Star, Triangle, Type, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DesignNode } from './client';
import type { DropPosition } from '@/lib/design-selection';
import { DesignMenu, type MenuEntry } from './DesignMenu';
import { inputStyle } from './Inspector';

const kindIcon = {
  frame: Hash, section: SquareDashedTopSolid, slice: Scissors, group: Group, rectangle: Square, line: Minus, ellipse: Circle, polygon: Triangle, star: Star, vector: Spline, text: Type,
  component: Component, instance: Diamond, boolean: Blend, componentSet: Boxes,
} as const;

/** Inline text field used for page and layer renaming. Enter commits; Escape cancels. */
function RenameField({ value, label, onDone }: { value: string; label: string; onDone: (name?: string) => void }) {
  return (
    <input autoFocus aria-label={label} defaultValue={value} maxLength={128} className={`${inputStyle} h-7 w-full`}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') { event.currentTarget.value = value; event.currentTarget.blur(); }
      }}
      onBlur={(event) => {
        const name = event.currentTarget.value.trim();
        onDone(name && name !== value ? name : undefined);
      }} />
  );
}

export function PageList({ pages, activeId, busy, onSelect, onAdd, onRename, onRemove, onMove }: {
  pages: { id: string; name: string }[];
  activeId?: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, index: number) => void;
}) {
  const [renaming, setRenaming] = useState<string>();
  return (
    <section aria-label="Pages">
      <div className="flex items-center justify-between gap-1">
        <h2 className="px-1 text-xs font-semibold">Pages</h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Add page" disabled={busy} onClick={onAdd}><Plus className="size-4" /></Button>
      </div>
      <ul className="space-y-0.5">{pages.map((page, index) => {
        const entries: MenuEntry[] = [
          { kind: 'item', label: 'Rename page', disabled: busy, onSelect: () => setRenaming(page.id) },
          { kind: 'item', label: 'Move page up', disabled: busy || index === 0, onSelect: () => onMove(page.id, index - 1) },
          { kind: 'item', label: 'Move page down', disabled: busy || index === pages.length - 1, onSelect: () => onMove(page.id, index + 1) },
          { kind: 'separator' },
          { kind: 'item', label: 'Delete page', disabled: busy || pages.length === 1, onSelect: () => onRemove(page.id) },
        ];
        return (
          <li key={page.id}>
            {renaming === page.id
              ? <RenameField value={page.name} label="Page name" onDone={(name) => { setRenaming(undefined); if (name) onRename(page.id, name); }} />
              : (
                <DesignMenu label={`${page.name} page actions`} entries={entries}>
                  <button type="button" aria-pressed={page.id === activeId} disabled={busy}
                    className="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                    onClick={() => onSelect(page.id)} onDoubleClick={() => setRenaming(page.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'F2') { event.preventDefault(); setRenaming(page.id); }
                      if (event.altKey && event.key === 'ArrowUp' && index > 0) { event.preventDefault(); onMove(page.id, index - 1); }
                      if (event.altKey && event.key === 'ArrowDown' && index < pages.length - 1) { event.preventDefault(); onMove(page.id, index + 1); }
                    }}>
                    {page.name}
                  </button>
                </DesignMenu>
              )}
          </li>
        );
      })}</ul>
    </section>
  );
}

type Row = { node: DesignNode; depth: number; hasChildren: boolean };

/** Layers are listed top-most first, as in the reference editor, with children nested under their frame. */
export function layerRows(nodes: DesignNode[], collapsed: Set<string>): Row[] {
  const children = new Map<string | null, DesignNode[]>();
  for (const node of nodes) {
    const key = node.parentId ?? null;
    const known = children.get(key);
    if (known) known.push(node); else children.set(key, [node]);
  }
  const rows: Row[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const node of [...(children.get(parent) ?? [])].reverse()) {
      const hasChildren = Boolean(children.get(node.id)?.length);
      rows.push({ node, depth, hasChildren });
      if (hasChildren && !collapsed.has(node.id)) visit(node.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/**
 * One row. Clicks are handled by the list, so a row has no handlers of its own and is drawn again only when its layer
 * or its own state changes: a page can have thousands of them.
 */
const LayerRow = memo(function LayerRow({ node, depth, hasChildren, open, selected, long, drop, onRenamed }: Row & {
  open: boolean; selected: boolean; long: boolean; drop?: DropPosition; onRenamed?: (name?: string) => void;
}) {
  const Icon = node.kind === 'line' && node.endArrow ? ArrowUpRight : kindIcon[node.kind];
  return (
    <li role="treeitem" aria-level={depth + 1} aria-selected={selected} aria-expanded={hasChildren ? open : undefined}
      data-layer-id={node.id} title={node.name}
      className={`group relative flex w-max min-w-full items-center rounded text-sm ${selected ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-muted'} ${node.alpha <= 0 ? 'opacity-50' : ''} ${drop === 'inside' ? 'ring-1 ring-inset ring-primary' : ''}`}
      // Rows out of sight of a long list are not laid out or painted; the one with the drop line stays whole.
      style={{ paddingLeft: depth * 12, ...(long && !drop ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 0px auto 1.75rem' } : {}) }}>
      {drop && drop !== 'inside' && (
        <span aria-hidden className={`pointer-events-none absolute inset-x-0 h-0.5 bg-primary ${drop === 'above' ? '-top-px' : '-bottom-px'}`} style={{ left: depth * 12 }} />
      )}
      <button type="button" tabIndex={-1} aria-hidden={!hasChildren} data-act="fold" className={`grid size-5 place-items-center ${hasChildren ? '' : 'invisible'}`}>
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {onRenamed
        ? <RenameField value={node.name} label="Layer name" onDone={onRenamed} />
        : (
          <button type="button" data-act="pick" className="flex flex-1 items-center gap-1.5 whitespace-nowrap py-1 pr-1 text-left">
            <Icon className={`size-3.5 shrink-0 ${node.kind === 'component' || node.kind === 'instance' || node.mainId ? 'text-violet-600 dark:text-violet-400' : 'text-muted-foreground'}`} aria-hidden />
            <span className={`${node.kind === 'component' || node.kind === 'instance' ? 'text-violet-700 dark:text-violet-300' : ''}`}>{node.name}</span>
            {node.overrides?.length ? <span className="sr-only">, overridden</span> : null}
          </button>
        )}
      <span className={`sticky right-0 flex shrink-0 rounded-r ${selected ? 'bg-[color-mix(in_oklch,var(--primary)_15%,var(--card))] group-hover:bg-[color-mix(in_oklch,var(--primary)_20%,var(--card))]' : 'bg-card group-hover:bg-muted'}`}>
        <button type="button" aria-label={node.locked ? `Unlock ${node.name}` : `Lock ${node.name}`} aria-pressed={node.locked} data-act="locked"
          className={`grid size-6 shrink-0 place-items-center text-muted-foreground hover:text-foreground ${node.locked ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}>
          {node.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
        </button>
        <button type="button" aria-label={node.visible ? `Hide ${node.name}` : `Show ${node.name}`} aria-pressed={!node.visible} data-act="visible"
          className={`grid size-6 shrink-0 place-items-center text-muted-foreground hover:text-foreground ${node.visible ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100' : ''}`}>
          {node.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
        </button>
      </span>
    </li>
  );
});

export function LayerTree({ nodes, selection, renaming, onRenaming, onSelect, onRename, onToggle, menu, onDrop }: {
  nodes: DesignNode[];
  selection: string[];
  renaming?: string;
  onRenaming: (id?: string) => void;
  /** `range` (Shift) extends from the primary layer over visible rows; `toggle` (Cmd/Ctrl) adds or removes. */
  onSelect: (id: string, mode: { range: boolean; toggle: boolean; rows: string[] }) => void;
  onRename: (id: string, name: string) => void;
  onToggle: (node: DesignNode, field: 'visible' | 'locked') => void;
  menu: (node: DesignNode) => MenuEntry[];
  /** Drop dragged layers relative to a row; omitted when editing is unavailable. */
  onDrop?: (ids: string[], targetId: string, position: DropPosition) => void;
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const tree = useRef<HTMLUListElement>(null);
  const [drop, setDrop] = useState<{ ids: string[]; targetId?: string; position?: DropPosition }>();
  const press = useRef<{ id: string; y: number; dragging: boolean }>(undefined);
  const justDropped = useRef(false);
  // A drop made while the document is saving or refreshing waits for it instead of being lost.
  const waiting = useRef<{ ids: string[]; targetId: string; position: DropPosition }>(undefined);
  useEffect(() => {
    const next = waiting.current;
    if (!next || !onDrop) return;
    waiting.current = undefined;
    onDrop(next.ids, next.targetId, next.position);
  }, [onDrop]);
  const rows = useMemo(() => layerRows(nodes, collapsed), [nodes, collapsed]);
  const [menuFor, setMenuFor] = useState<DesignNode>();
  const chosen = useMemo(() => new Set(selection), [selection]);

  // Canvas selection can target a layer nested under a collapsed frame. Reveal its path,
  // then move only the layer-tree scroller enough to bring the selected row into view.
  useEffect(() => {
    const selectedId = selection.at(-1);
    if (!selectedId) return;
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const selected = byId.get(selectedId);
    if (!selected) return;
    const ancestors: string[] = [];
    let parentId = selected.parentId;
    while (parentId) {
      ancestors.push(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
    if (ancestors.some((id) => collapsed.has(id))) {
      const frame = requestAnimationFrame(() => setCollapsed((current) => {
        const next = new Set(current);
        ancestors.forEach((id) => next.delete(id));
        return next;
      }));
      return () => cancelAnimationFrame(frame);
    }

    const frame = requestAnimationFrame(() => {
      const row = tree.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(selectedId)}"]`);
      // The panel and its parent both clip this tree, so let the browser reveal
      // the row through every scroll container without moving the canvas.
      row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [collapsed, nodes, selection]);

  if (!nodes.length) return <p className="px-1 text-xs text-muted-foreground">This page has no layers.</p>;
  const rowIds = rows.map((row) => row.node.id);

  // Pointer-driven drag: rows report a drop above, below or inside (frames and groups).
  const locate = (event: ReactPointerEvent) => {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-layer-id]');
    const target = row && nodes.find((node) => node.id === row.dataset.layerId);
    if (!row || !target) return {};
    const box = row.getBoundingClientRect();
    const ratio = (event.clientY - box.top) / box.height;
    const container = (target.kind === 'frame' || target.kind === 'component' || target.kind === 'group') && !target.mainId;
    const position: DropPosition = container && ratio > 0.3 && ratio < 0.7 ? 'inside' : ratio < 0.5 ? 'above' : 'below';
    return { targetId: target.id, position };
  };
  const startPress = (event: ReactPointerEvent) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-layer-id]')?.dataset.layerId;
    if (event.button !== 0 || !id) return;
    press.current = { id, y: event.clientY, dragging: false };
  };
  const movePress = (event: ReactPointerEvent) => {
    const current = press.current;
    if (!current) return;
    if (!current.dragging && Math.abs(event.clientY - current.y) < 4) return;
    if (!current.dragging) {
      current.dragging = true;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    const ids = selection.includes(current.id) ? selection : [current.id];
    setDrop({ ids, ...locate(event) });
  };
  const endPress = (event: ReactPointerEvent) => {
    const current = press.current;
    press.current = undefined;
    if (current?.dragging) {
      // The click that follows a drag must not change the selection.
      justDropped.current = true;
      setTimeout(() => { justDropped.current = false; }, 0);
      // Resolved from the release itself: the last move may not have rendered yet.
      const { targetId, position } = locate(event);
      if (targetId && position) {
        const ids = selection.includes(current.id) ? selection : [current.id];
        if (onDrop) onDrop(ids, targetId, position);
        else waiting.current = { ids, targetId, position };
      }
    }
    setDrop(undefined);
  };

  /** The layer and the part of its row an event is about. */
  const hit = (event: ReactMouseEvent) => {
    const target = event.target as HTMLElement;
    const id = target.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId;
    return { node: id === undefined ? undefined : nodes.find((node) => node.id === id), act: target.closest<HTMLElement>('[data-act]')?.dataset.act };
  };
  const fold = (id: string) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <DesignMenu label={`${menuFor?.name ?? ''} layer actions`} entries={() => (menuFor ? menu(menuFor) : [])}>
      <ul ref={tree} role="tree" aria-label="Layers" aria-multiselectable className="space-y-0.5"
        onPointerDown={startPress} onPointerMove={movePress} onPointerUp={endPress} onPointerCancel={() => { press.current = undefined; setDrop(undefined); }}
        onClickCapture={(event) => { if (justDropped.current) { event.stopPropagation(); event.preventDefault(); } }}
        onClick={(event) => {
          const { node, act } = hit(event);
          if (!node || !act) return;
          if (act === 'fold') fold(node.id);
          else if (act === 'pick') onSelect(node.id, { range: event.shiftKey, toggle: event.metaKey || event.ctrlKey, rows: rowIds });
          else onToggle(node, act as 'visible' | 'locked');
        }}
        onDoubleClick={(event) => { const { node, act } = hit(event); if (node && act === 'pick') onRenaming(node.id); }}
        onContextMenuCapture={(event) => {
          const { node, act } = hit(event);
          // The menu belongs to a layer; the gap between rows and the name being typed have none.
          if (!node || !act) { event.stopPropagation(); return; }
          setMenuFor(node);
          if (!chosen.has(node.id)) onSelect(node.id, { range: false, toggle: false, rows: rowIds });
        }}>
        {rows.map(({ node, depth, hasChildren }) => (
          <LayerRow key={node.id} node={node} depth={depth} hasChildren={hasChildren} open={!collapsed.has(node.id)} selected={chosen.has(node.id)} long={rows.length > 150}
            drop={drop?.targetId === node.id ? drop.position : undefined}
            onRenamed={renaming === node.id ? (name) => { onRenaming(undefined); if (name) onRename(node.id, name); } : undefined} />
        ))}
      </ul>
    </DesignMenu>
  );
}

/** Local components of this document. Choosing one places an instance; the arrow shows the main component. */
export function AssetList({ components, pages, busy, onInsert, onReveal }: {
  components: DesignNode[]; pages: { id: string; name: string }[]; busy: boolean;
  onInsert: (main: DesignNode) => void; onReveal: (main: DesignNode) => void;
}) {
  if (!components.length) return <p className="px-1 text-xs text-muted-foreground">No components yet. Select a frame and choose Create component.</p>;
  return (
    <ul className="space-y-0.5" aria-label="Local components">
      {components.map((main) => (
        <li key={main.id} className="group flex items-center rounded hover:bg-muted">
          <button type="button" disabled={busy} aria-label={`Insert ${main.name}`} title="Insert an instance (inside the selected frame, if any)"
            className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-1 text-left text-sm" onClick={() => onInsert(main)}>
            <Component className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" aria-hidden />
            <span className="truncate">{main.name}</span>
            <span className="ml-auto shrink-0 truncate text-[11px] text-muted-foreground">{pages.find((page) => page.id === main.pageId)?.name}</span>
          </button>
          <button type="button" aria-label={`Go to ${main.name} main component`} title="Go to main component"
            className="grid size-6 shrink-0 place-items-center text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
            onClick={() => onReveal(main)}><ArrowUpRight className="size-3.5" /></button>
        </li>
      ))}
    </ul>
  );
}
