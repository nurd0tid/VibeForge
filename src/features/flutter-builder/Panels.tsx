'use client';

import { languageNames, translatableProps } from '@/lib/flutter-builder/localization';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns4, Copy, EyeOff, ImagePlus, LayoutGrid, List, Monitor, Palette as PaletteIcon, Plus, Scan, Search, Smartphone, SquarePlus, Tablet, TabletSmartphone, Trash2, X } from 'lucide-react';
import { WidgetIcon } from './widget-icons';
import { Button } from '@/components/ui/button';
import { breakpointsOf, builderMismatch, componentOf, conditionalProps, type ConditionalCase, responsiveLabels, responsiveProps, screenSizeLabels, screenSizes, type Breakpoints, type ResponsiveValues, type ScreenSize, findOwner, gradientProblem, gradientStops, type GradientStop, parentOf, propActive, registry, themeColorName, themeColorRef, type ThemeColor, widgetDef, type BuilderDocument, type Component, type DropPosition, type Page, type PropDef, type PropValue, defaultAnimation, effectCurves, effectLabels, effects, type WidgetAnimation, type WidgetSemantics } from '@/lib/flutter-builder/model';
import type { ItemBinding, VarRef } from '@/lib/flutter-builder/logic';
import type { Issue } from '@/lib/flutter-builder/diagnostics';
import { BindSelect, ConditionalValueEditor, ItemFieldEditor, parseRef, refKey, refLabel, scopedVariables } from './LogicPanels';
import { Select } from './Select';

export type DropHint = { targetId: string; position: DropPosition };

/** The theme's named colors, offered by every color field of the inspector. */
const ThemeColorsContext = createContext<readonly ThemeColor[]>([]);

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';

type PaletteEntry = { key: string; type: string; label: string; description: string; category: string; props?: Record<string, PropValue> };

/** The reference catalog's order: frequently used elements first, then each category. */
const frequentlyUsed = ['Text', 'Column', 'Row', 'Container', 'Image', 'Button'];
const catalogSections: { id: string; title: string; categories: string[] }[] = [
  { id: 'layout', title: 'Layout elements', categories: ['Layout'] },
  { id: 'base', title: 'Base elements', categories: ['Base'] },
  { id: 'form', title: 'Form elements', categories: ['Form'] },
  { id: 'page', title: 'Page elements', categories: ['Navigation'] },
  { id: 'components', title: 'Components', categories: ['Component'] },
];

/**
 * The widget catalog: frequently used widgets, then collapsible categories, as a grid of icon tiles or a list,
 * with the app's components after the built-in widgets. Search flattens the results; arrow keys move through them and Enter adds the highlighted entry.
 */
export function Palette({ disabled, components = [], slots = [], builders = [], onAdd, onDragStart }: {
  /** The child widgets and widget builders of the component being edited, placed as placeholders. */
  disabled: boolean; components?: readonly Component[]; slots?: readonly string[]; builders?: readonly string[]; onAdd: (type: string, props?: Record<string, PropValue>) => void;
  /** Start a drag of a new widget; the page decides whether it becomes a drop. */
  onDragStart?: (type: string, event: React.PointerEvent, props?: Record<string, PropValue>) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const entries = useMemo<PaletteEntry[]>(() => [
    ...registry.filter((def) => def.category !== 'Page' && def.category !== 'Component' && !def.slot).map((def) => ({ key: def.type, type: def.type, label: def.label, description: def.description, category: def.category })),
    ...components.map((component) => ({
      key: `component-${component.id}`, type: 'ComponentInstance', label: component.name, category: 'Component',
      description: `Component ${component.name}${component.params?.length ? ` (${component.params.map((param) => param.name).join(', ')})` : ''}`, props: { component: component.id },
    })),
    ...slots.map((slot) => ({
      key: `slot-${slot}`, type: 'ChildSlot', label: `Child widget ${slot}`, category: 'Component',
      description: `Where each instance shows the widget it supplies for ${slot}.`, props: { slot },
    })),
    ...builders.map((builder) => ({
      key: `builder-${builder}`, type: 'BuilderSlot', label: `Widget builder ${builder}`, category: 'Component',
      description: `Where each instance builds the component it chose for ${builder}.`, props: { builder },
    })),
  ], [components, slots, builders]);
  const term = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!term) return [];
    const matches = entries.filter((entry) => `${entry.label} ${entry.type} ${entry.category} ${entry.description}`.toLowerCase().includes(term));
    // Names that start with the term come first, then names that contain it, then description matches.
    const rank = (entry: PaletteEntry) => {
      const names = [entry.label.toLowerCase(), entry.type.toLowerCase()];
      return names.some((name) => name.startsWith(term)) ? 0 : names.some((name) => name.includes(term)) ? 1 : 2;
    };
    return matches.map((entry, index) => ({ entry, index, rank: rank(entry) })).sort((x, y) => x.rank - y.rank || x.index - y.index).map((item) => item.entry);
  }, [entries, term]);
  // Without a search, the sections show every entry; keyboard navigation follows the visible order.
  const sections = useMemo(() => term ? [{ id: 'results', title: 'Results', entries: results }] : [
    { id: 'frequent', title: 'Frequently used elements', entries: frequentlyUsed.map((type) => entries.find((entry) => entry.key === type)!).filter(Boolean).map((entry) => ({ ...entry, key: `frequent-${entry.key}` })) },
    ...catalogSections.map((section) => ({ id: section.id, title: section.title, entries: entries.filter((entry) => section.categories.includes(entry.category)) })).filter((section) => section.entries.length),
  ], [entries, results, term]);
  const visible = sections.flatMap((section) => (term || !collapsed.has(section.id) ? section.entries : []));
  const current = Math.min(active, Math.max(0, visible.length - 1));
  const toggle = (id: string) => setCollapsed((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const tile = (entry: PaletteEntry) => {
    const index = visible.indexOf(entry);
    const highlighted = index === current && (Boolean(term) || active > 0);
    return (
      <li key={entry.key} id={`palette-${entry.key}`} role="option" aria-selected={index === current}>
        <button type="button" disabled={disabled} title={entry.description} aria-label={entry.props ? `Component ${entry.label}` : undefined} aria-describedby={view === 'list' ? `palette-${entry.key}-description` : undefined}
          className={view === 'grid'
            ? `flex h-[4.5rem] w-full flex-col items-center justify-center gap-1.5 rounded-md border bg-background/40 px-1 text-[11px] text-muted-foreground hover:border-primary/50 hover:bg-muted hover:text-foreground disabled:opacity-50 ${entry.props ? 'border-primary/40' : 'border-border/70'} ${highlighted ? 'border-primary bg-muted text-foreground' : ''}`
            : `flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted disabled:opacity-50 ${highlighted ? 'bg-muted' : ''}`}
          onClick={() => onAdd(entry.type, entry.props)} onPointerDown={(event) => { if (!disabled && event.button === 0) onDragStart?.(entry.type, event, entry.props); }}>
          <WidgetIcon type={entry.type} className={view === 'grid' ? 'size-5 text-foreground/80' : 'size-4 shrink-0 text-muted-foreground'} />
          <span className={view === 'grid' ? 'w-full truncate text-center' : 'truncate'}>{entry.label}</span>
        </button>
        {view === 'list' && <span id={`palette-${entry.key}-description`} className="sr-only">{entry.description}</span>}
      </li>
    );
  };
  return (
    <section aria-label="Widget palette" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 px-3 pb-2 pt-3">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-background px-2 focus-within:border-primary">
          <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <input className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" placeholder="Search widget…" aria-label="Search widgets" value={query}
            role="combobox" aria-expanded aria-controls="builder-palette-results" aria-activedescendant={visible[current] ? `palette-${visible[current].key}` : undefined}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); setActive(Math.min(visible.length - 1, current + (event.key === 'ArrowDown' && view === 'grid' ? 3 : 1))); }
              if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); setActive(Math.max(0, current - (event.key === 'ArrowUp' && view === 'grid' ? 3 : 1))); }
              if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); setActive(0); }
              if (event.key === 'Enter' && visible[current] && !disabled) { event.preventDefault(); onAdd(visible[current].type, visible[current].props); }
            }} />
        </label>
        <div role="group" aria-label="Catalog view" className="flex rounded-md border border-border">
          <Button type="button" variant="ghost" size="icon-sm" aria-pressed={view === 'grid'} aria-label="Grid view" className="aria-pressed:bg-muted" onClick={() => setView('grid')}><LayoutGrid /></Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-pressed={view === 'list'} aria-label="List view" className="aria-pressed:bg-muted" onClick={() => setView('list')}><List /></Button>
        </div>
      </div>
      <ul id="builder-palette-results" role="listbox" aria-label="Widgets" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {sections.map((section) => {
          const open = Boolean(term) || !collapsed.has(section.id);
          return (
            <li key={section.id} role="presentation">
              {!term && (
                <button type="button" aria-expanded={open} onClick={() => toggle(section.id)}
                  className="flex w-full items-center justify-between py-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground">
                  {section.title}<ChevronDown aria-hidden className={`size-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
                </button>
              )}
              {open && <ul role="group" aria-label={section.title} className={view === 'grid' ? 'grid grid-cols-3 gap-1.5' : 'space-y-0.5'}>{section.entries.map(tile)}</ul>}
            </li>
          );
        })}
        {term && !results.length && <li role="presentation" className="px-1 py-6 text-center text-xs text-muted-foreground">No widget matches “{query}”.<br />Try a category such as Layout or Form.</li>}
      </ul>
    </section>
  );
}

type Row = { id: string; depth: number; hasChildren: boolean };
/** Indent per tree level, in px: enough to read nesting, small enough for deep trees. */
const treeIndent = 12;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Tree row text: the editor name or type label, then what the widget shows (its text, label or component). */
export function widgetRowLabel(document: BuilderDocument, id: string): { primary: string; detail?: string } {
  const widget = document.widgets[id];
  const def = widgetDef(widget?.type ?? '');
  const detail = widget.type === 'Text' ? clip(String(widget.props.text ?? ''), 40) : widget.type === 'Button' ? String(widget.props.label ?? '')
    : widget.type === 'ComponentInstance' ? componentOf(document, widget)?.name ?? 'missing'
    : widget.type === 'CustomWidget' ? document.customWidgets?.find((custom) => custom.id === widget.props.custom)?.name ?? 'missing'
    : widget.type === 'SlotFill' || widget.type === 'ChildSlot' ? String(widget.props.slot) : widget.type === 'BuilderSlot' ? String(widget.props.builder) : undefined;
  const typeLabel = widget.type === 'SlotFill' ? 'Child widget' : widget.type === 'ChildSlot' ? 'Child widget placeholder' : widget.type === 'BuilderSlot' ? 'Widget builder placeholder' : widget.type === 'ComponentInstance' ? 'Component' : def?.label ?? widget.type;
  if (widget.name) return { primary: widget.name, detail: detail ? `${typeLabel} · ${detail}` : typeLabel };
  return { primary: typeLabel, detail };
}

export function WidgetTree({ document, page, selected, busy, hint, issues, onSelect, onMove, onRemove, onDuplicate, onDragStart, onAddChild }: {
  document: BuilderDocument; page: Page; selected?: string; busy: boolean; hint?: DropHint; issues?: ReadonlySet<string>;
  onDragStart?: (id: string, event: React.PointerEvent) => void;
  onSelect: (id: string) => void; onMove: (id: string, delta: -1 | 1) => void; onRemove: (id: string) => void; onDuplicate: (id: string) => void;
  /** Select the widget and open the catalog to add a child to it. */
  onAddChild?: (id: string) => void;
}) {
  const tree = useRef<HTMLUListElement>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [query, setQuery] = useState('');
  // Selecting a widget on the canvas expands its ancestors so its row is visible.
  const [shownFor, setShownFor] = useState(selected);
  if (selected !== shownFor) {
    setShownFor(selected);
    if (selected) {
      const ancestors: string[] = [];
      for (let current = parentOf(document, selected); current; current = parentOf(document, current)) ancestors.push(current);
      if (ancestors.some((id) => collapsed.has(id))) setCollapsed(new Set([...collapsed].filter((id) => !ancestors.includes(id))));
    }
  }
  // Keep keyboard focus on the selected row while navigating inside the tree.
  useEffect(() => {
    const list = tree.current;
    if (list?.contains(globalThis.document.activeElement) && !(globalThis.document.activeElement instanceof HTMLInputElement)) list.querySelector<HTMLButtonElement>('[aria-selected="true"] > button[data-row-label]')?.focus();
    // Reveal the selected row, scrolling sideways too so a deep row's label is in view.
    const label = list?.querySelector<HTMLElement>('[aria-selected="true"] > button[data-row-label]');
    if (list && label) {
      const box = list.getBoundingClientRect();
      const vertical = label.getBoundingClientRect();
      if (vertical.top < box.top || vertical.bottom > box.bottom) list.scrollTop += vertical.top < box.top ? vertical.top - box.top - 8 : vertical.bottom - box.bottom + 8;
      // Sideways: keep the row's icon and label start in view; the indent before it scrolls away first.
      const row = label.getBoundingClientRect();
      if (row.left < box.left || row.left > box.left + box.width * 0.6) list.scrollLeft = Math.max(0, Math.min(row.left - box.left + list.scrollLeft - 24, list.scrollWidth - list.clientWidth));
    }
  }, [selected, shownFor]);
  const term = query.trim().toLowerCase();
  const matches = (id: string) => { const label = widgetRowLabel(document, id); return `${label.primary} ${label.detail ?? ''} ${document.widgets[id].type}`.toLowerCase().includes(term); };
  const rows: Row[] = [];
  const visit = (id: string, depth: number): boolean => {
    const children = document.widgets[id]?.children ?? [];
    const at = rows.length;
    rows.push({ id, depth, hasChildren: children.length > 0 });
    let any = !term || matches(id);
    if (term || !collapsed.has(id)) for (const child of children) any = visit(child, depth + 1) || any;
    if (!any) rows.splice(at);
    return any;
  };
  visit(page.rootId, 0);
  const position = rows.findIndex((row) => row.id === selected);
  // Where the selected widget sits: its ancestors from the page root, for orientation when the tree is scrolled sideways.
  const path: string[] = [];
  for (let current = selected && document.widgets[selected] ? selected : undefined; current; current = parentOf(document, current)) path.unshift(current);
  const toggle = (id: string) => setCollapsed((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <section aria-label="Widget tree" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-3 pb-2 pt-3">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-background px-2 focus-within:border-primary">
          <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <input aria-label="Search widget tree" placeholder="Search for widget…" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
        </label>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Collapse all" title="Collapse all" onClick={() => setCollapsed(new Set(Object.keys(document.widgets).filter((id) => document.widgets[id].children.length && id !== page.rootId)))}><ChevronsDownUp /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Expand all" title="Expand all" onClick={() => setCollapsed(new Set())}><ChevronsUpDown /></Button>
      </div>
      {path.length > 1 && (
        <nav aria-label="Selected widget path" className="mx-3 mb-1.5 flex min-w-0 items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-md border border-border/70 px-1 py-0.5 text-[11px] text-muted-foreground [scrollbar-width:none]"
          ref={(element) => { if (element) element.scrollLeft = element.scrollWidth; }}>
          {path.map((id, index) => (
            <span key={id} className="flex items-center gap-0.5">
              {index > 0 && <ChevronRight aria-hidden className="size-3 shrink-0" />}
              <button type="button" aria-current={id === selected ? 'location' : undefined} title={widgetRowLabel(document, id).primary}
                className="rounded px-1 py-0.5 hover:bg-muted hover:text-foreground aria-[current=location]:text-foreground" onClick={() => onSelect(id)}>
                {widgetRowLabel(document, id).primary}
              </button>
            </span>
          ))}
        </nav>
      )}
      <ul ref={tree} role="tree" aria-label="Widget tree" data-tree-scroll className="min-h-0 flex-1 overflow-auto px-1.5 pb-4"
        onKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) return;
          if (event.key === 'ArrowDown' && position < rows.length - 1) { event.preventDefault(); onSelect(rows[position + 1].id); }
          if (event.key === 'ArrowUp' && position > 0) { event.preventDefault(); onSelect(rows[position - 1].id); }
          if (event.key === 'ArrowLeft' && selected && rows[position]?.hasChildren && !collapsed.has(selected)) { event.preventDefault(); toggle(selected); }
          else if (event.key === 'ArrowLeft' && selected) { const parent = parentOf(document, selected); if (parent) { event.preventDefault(); onSelect(parent); } }
          if (event.key === 'ArrowRight' && selected && collapsed.has(selected)) { event.preventDefault(); toggle(selected); }
        }}>
        {rows.map(({ id, depth, hasChildren }) => {
          const widget = document.widgets[id];
          const label = widgetRowLabel(document, id);
          const root = id === page.rootId;
          const open = !collapsed.has(id) || Boolean(term);
          const conditional = Boolean(widget.visibleWhen || widget.hiddenOn?.length);
          const indent = 8 + depth * treeIndent;
          const fullLabel = `${label.primary}${label.detail !== undefined ? ` · ${label.detail}` : ''}`;
          return (
            <li key={id} role="treeitem" aria-level={depth + 1} aria-selected={id === selected} aria-expanded={hasChildren ? open : undefined} data-widget-row={id}
              onPointerDown={(event) => { if (!root && !busy && event.button === 0 && !(event.target as HTMLElement).closest('button[aria-label]')) onDragStart?.(id, event); }}
              title={fullLabel}
              className={`group relative flex h-8 w-max min-w-full items-center rounded-md text-[13px] ${id === selected ? 'bg-primary/15 text-foreground hover:bg-primary/20' : 'text-foreground/90 hover:bg-muted'} ${hint?.targetId === id && hint.position === 'inside' ? 'ring-1 ring-inset ring-primary' : ''}`}>
              {Array.from({ length: depth }, (_, level) => <span key={level} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-border/70" style={{ left: 8 + level * treeIndent + 6 }} />)}
              {hint?.targetId === id && hint.position !== 'inside' && (
                <span aria-hidden className={`pointer-events-none absolute inset-x-0 h-0.5 bg-primary ${hint.position === 'before' ? '-top-px' : '-bottom-px'}`} style={{ left: indent }} />
              )}
              <span className="shrink-0" style={{ width: indent - 2 }} />
              {hasChildren && !root ? (
                <button type="button" tabIndex={-1} aria-label={`${open ? 'Collapse' : 'Expand'} ${label.primary}`} onClick={() => toggle(id)} className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground">
                  <ChevronRight aria-hidden className={`size-3 transition-transform ${open ? 'rotate-90' : ''}`} />
                </button>
              ) : <span className="size-4 shrink-0" />}
              <button type="button" data-row-label tabIndex={id === selected || (!selected && root) ? 0 : -1} className="flex flex-1 items-center gap-1.5 whitespace-nowrap px-1 py-1 pr-2 text-left"
                onClick={() => onSelect(id)}>
                <WidgetIcon type={widget.type} className={`size-3.5 shrink-0 ${id === selected ? 'text-primary' : 'text-muted-foreground'}`} />
                {issues?.has(id) && <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full bg-destructive" />}
                <span>{label.primary}{label.detail !== undefined && <span className="text-muted-foreground"> · {label.detail}</span>}</span>
                {issues?.has(id) && <span className="sr-only"> (layout issue)</span>}
              </button>
              {conditional && <EyeOff aria-label="Conditionally hidden" className="mr-1 size-3.5 shrink-0 text-muted-foreground" />}
              {!root && id === selected ? (
                <span data-row-tools className="sticky right-0 flex shrink-0 rounded-r-md bg-[color-mix(in_oklab,var(--primary)_20%,var(--card))] pr-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Move up" disabled={busy} onClick={() => onMove(id, -1)}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Move down" disabled={busy} onClick={() => onMove(id, 1)}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Duplicate widget" disabled={busy} onClick={() => onDuplicate(id)}><Copy /></Button>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete widget" disabled={busy} onClick={() => onRemove(id)}><Trash2 /></Button>
                </span>
              ) : onAddChild && widgetDef(widget.type)?.children !== 'none' && (
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Add child to ${label.primary}`} title="Add a child widget" disabled={busy}
                  className="sticky right-1 mr-1 bg-card opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onAddChild(id)}><SquarePlus /></Button>
              )}
            </li>
          );
        })}
        {!rows.length && <li role="presentation" className="px-3 py-6 text-center text-xs text-muted-foreground">No widget matches “{query}”.</li>}
      </ul>
    </section>
  );
}

/** A uniform value with a toggle for independent sides or corners, like the reference padding and radius controls: sides edit in a box diagram. */
function EdgeFields({ base, parts, values, pages, onChange }: {
  base: PropDef; parts: PropDef[]; values: Record<string, PropValue>; pages: Page[]; onChange: (props: Record<string, PropValue>) => void;
}) {
  const overridden = parts.some((part) => values[part.name] !== null);
  const [open, setOpen] = useState(overridden);
  const corners = parts.some((part) => /Top(Left|Right)$/.test(part.name));
  const toggle = () => {
    if (open && overridden) onChange(Object.fromEntries(parts.map((part) => [part.name, null])));
    setOpen(!open);
  };
  const field = (part: PropDef) => (
    <Field key={`${part.name}:${String(values[part.name])}:${String(values[base.name])}`} prop={part} value={values[part.name]} pages={pages} short={part.label.slice(base.label.length + 1)} placeholder={String(values[base.name])} compact
      onChange={(value) => onChange({ [part.name]: value })} />
  );
  const side = (suffix: string) => parts.find((part) => part.name.endsWith(suffix));
  return (
    <div className="grid gap-1.5">
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1"><Field prop={base} value={values[base.name]} pages={pages} onChange={(value) => onChange({ [base.name]: value })} /></div>
        <Button type="button" variant={open ? 'secondary' : 'ghost'} size="icon-sm" aria-pressed={open} aria-label={`Edit each ${corners ? 'corner' : 'side'} of ${base.label}`}
          title={open ? `Use one ${base.label.toLowerCase()} value` : `Edit each ${corners ? 'corner' : 'side'}`} onClick={toggle}>
          {corners ? <Scan className="size-4" /> : <Columns4 className="size-4" />}
        </Button>
      </div>
      {open && (corners ? (
        <div className="grid grid-cols-2 gap-1.5 rounded-md border border-dashed border-border p-2">{parts.map(field)}</div>
      ) : (
        <div data-box-editor className="grid grid-cols-[1fr_1.2fr_1fr] grid-rows-3 items-center gap-1 rounded-md border border-border bg-background/50 p-2">
          <div className="col-start-2 row-start-1">{side('Top') && field(side('Top')!)}</div>
          <div className="col-start-1 row-start-2">{side('Left') && field(side('Left')!)}</div>
          <div aria-hidden className="col-start-2 row-start-2 grid h-8 place-items-center rounded border border-dashed border-primary/40 text-[10px] uppercase tracking-wide text-muted-foreground">{base.label}</div>
          <div className="col-start-3 row-start-2">{side('Right') && field(side('Right')!)}</div>
          <div className="col-start-2 row-start-3">{side('Bottom') && field(side('Bottom')!)}</div>
        </div>
      ))}
    </div>
  );
}

/** Ordered gradient colors with optional stops, kept as one line per color in the property. */
function GradientStopsField({ value, onChange }: { value: PropValue; onChange: (value: string) => void }) {
  const stops = gradientStops(value);
  const problem = gradientProblem(value);
  const save = (next: GradientStop[]) => onChange(next.map((entry) => (entry.stop === null ? entry.color : `${entry.color} ${entry.stop}`)).join('\n'));
  const replace = (index: number, entry: GradientStop) => save(stops.map((current, at) => (at === index ? entry : current)));
  return (
    <fieldset className="grid gap-1 text-xs text-muted-foreground">
      <legend className="mb-1">Gradient colors</legend>
      {stops.map((entry, index) => (
        <div key={`${index}:${entry.color}:${entry.stop}`} className="flex items-center gap-1.5">
          <input type="color" aria-label={`Gradient color ${index + 1}`} className="size-7 shrink-0 bg-transparent" defaultValue={/^#[0-9a-fA-F]{6}/.test(entry.color) ? entry.color.slice(0, 7) : '#000000'}
            onBlur={(event) => { const next = event.currentTarget.value.toUpperCase() + entry.color.slice(7); if (next !== entry.color.toUpperCase()) replace(index, { ...entry, color: next }); }} />
          <span className="w-16 font-mono text-[10px]">{entry.color.toUpperCase()}</span>
          <input aria-label={`Gradient stop ${index + 1}`} className={`${inputStyle} h-7 w-16 tabular-nums`} type="number" min={0} max={1} step={0.05} placeholder="auto"
            defaultValue={entry.stop === null ? '' : String(entry.stop)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const raw = event.currentTarget.value.trim();
              const stop = raw === '' ? null : Number(raw);
              if (stop !== entry.stop && (stop === null || Number.isFinite(stop))) replace(index, { ...entry, stop });
            }} />
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove gradient color ${index + 1}`} disabled={stops.length <= 2} onClick={() => save(stops.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="xs" className="justify-self-start" disabled={stops.length >= 10} aria-label="Add gradient color"
        onClick={() => save([...stops, { color: stops.at(-1)?.color ?? '#000000', stop: stops.every((entry) => entry.stop !== null) && stops.length ? 1 : null }])}><Plus className="size-3" />Color</Button>
      {problem && <p role="alert" className="text-[11px] text-destructive">{problem}</p>}
    </fieldset>
  );
}

const rowLabel = 'grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground';

function Field({ prop, value, pages, onChange, short, placeholder, compact }: {
  prop: PropDef; value: PropValue; pages: Page[]; onChange: (value: PropValue) => void; short?: string; placeholder?: string;
  /** Inside a box or corner editor: the label sits above a small field. */
  compact?: boolean;
}) {
  const themeColors = useContext(ThemeColorsContext);
  const label = <span className={short ? 'truncate text-center text-[10px] capitalize' : 'truncate'} title={prop.label}>{short ?? prop.label}</span>;
  const layout = compact ? 'grid gap-0.5 text-xs text-muted-foreground' : rowLabel;
  if (prop.type === 'boolean') {
    return (
      <label className="flex min-h-8 items-center justify-between gap-2 text-xs text-muted-foreground">
        {label}
        <input type="checkbox" aria-label={prop.label} checked={value === true} onChange={(event) => onChange(event.currentTarget.checked)}
          className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-muted-foreground/30 transition-colors before:absolute before:left-0.5 before:top-0.5 before:size-4 before:rounded-full before:bg-white before:shadow before:transition-transform checked:bg-primary checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-primary" />
      </label>
    );
  }
  if (prop.type === 'enum' || prop.type === 'route') {
    const options = prop.type === 'route' ? pages.map((page) => ({ value: page.id, label: `${page.name} (${page.route})` })) : prop.options!.map((option) => ({ value: option, label: option }));
    return (
      <label className={layout}>{label}
        <Select className={inputStyle} aria-label={prop.label} value={value === null ? '' : String(value)} onChange={(event) => onChange(event.currentTarget.value || null)}>
          {prop.nullable && <option value="">None</option>}
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </label>
    );
  }
  if (prop.type === 'color') {
    const token = typeof value === 'string' ? themeColorName(value) : undefined;
    // A theme color: its name and swatch (light value), and a menu to pick another or go back to a fixed color.
    const menu = (className: string) => (
      <Select aria-label={`${prop.label} theme color`} title="Theme color" className={className}
        value={token ?? ''} onChange={(event) => {
          const name = event.currentTarget.value;
          if (name) onChange(themeColorRef(name));
          else onChange(themeColors.find((entry) => entry.name === token)?.light ?? '#000000');
        }}>
        <option value="">{token ? 'Fixed color' : 'Theme…'}</option>
        {themeColors.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
      </Select>
    );
    // Beside a fixed color the menu is a palette icon, so the hex value keeps its room.
    const themeMenu = themeColors.length > 0 && (token !== undefined
      ? menu('h-6 max-w-[6rem] shrink-0 rounded border-0 bg-transparent text-[11px] text-muted-foreground')
      : (
        <span className="relative grid size-5 shrink-0 place-items-center text-muted-foreground hover:text-foreground">
          <PaletteIcon aria-hidden className="size-3.5" />
          {menu('absolute inset-0 cursor-pointer opacity-0')}
        </span>
      ));
    if (token !== undefined) {
      const entry = themeColors.find((color) => color.name === token);
      return (
        <div className={rowLabel}>{label}
          <div className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-primary/50 bg-background px-1.5" aria-label={`${prop.label} uses theme color ${token}`}>
            <span aria-hidden className="size-5 shrink-0 rounded border border-border" style={{ background: entry?.light ?? 'transparent' }} />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">{token}</span>
            {themeMenu}
          </div>
        </div>
      );
    }
    return (
      <div className={rowLabel}>{label}
        <div className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-border bg-background px-1.5">
          <input type="color" aria-label={prop.label} className="size-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" defaultValue={typeof value === 'string' ? value.slice(0, 7) : '#000000'}
            onBlur={(event) => { if (event.currentTarget.value !== (typeof value === 'string' ? value.slice(0, 7) : null)) onChange(event.currentTarget.value); }} />
          {/* The hex value is typed like the reference's color field, including an alpha pair the system picker cannot set. */}
          <input key={String(value)} aria-label={`${prop.label} hex`} title="#RRGGBB or #RRGGBBAA" spellCheck={false} maxLength={9} placeholder="None"
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-foreground outline-none placeholder:text-muted-foreground"
            defaultValue={typeof value === 'string' ? value.toUpperCase() : ''}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') { event.currentTarget.value = typeof value === 'string' ? value.toUpperCase() : ''; event.currentTarget.blur(); }
            }}
            onBlur={(event) => {
              const shown = typeof value === 'string' ? value.toUpperCase() : '';
              const raw = event.currentTarget.value.trim().toUpperCase();
              if (raw === shown) return;
              if (raw === '' && prop.nullable) { onChange(null); return; }
              const hex = raw.startsWith('#') ? raw : `#${raw}`;
              if (/^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/.test(hex)) { if (hex !== shown) onChange(hex); } else event.currentTarget.value = shown;
            }} />
          {themeMenu}
          {value !== null && prop.nullable && <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => onChange(null)} aria-label={`Clear ${prop.label}`}><X className="size-3.5" /></button>}
        </div>
      </div>
    );
  }
  const numeric = prop.type === 'number';
  const shown = value === null ? '' : String(value);
  const commit = (raw: string) => {
    if (!numeric) { if (raw !== shown) onChange(raw); return; }
    if (raw.trim() === '') { if (prop.nullable && value !== null) onChange(null); return; }
    const next = Number(raw);
    if (Number.isFinite(next) && next !== value) onChange(next);
  };
  if (prop.type === 'text') {
    return (
      <label className="grid gap-1 text-xs text-muted-foreground">{label}
        <textarea aria-label={prop.label} className={`${inputStyle} h-auto min-h-16 p-2`} defaultValue={shown} onBlur={(event) => commit(event.currentTarget.value)} />
      </label>
    );
  }
  return (
    <label className={layout}>{label}
      <input aria-label={prop.label} className={`${inputStyle} ${numeric ? 'tabular-nums' : ''} ${compact ? 'h-7 px-1 text-center text-xs' : ''}`} type={numeric ? 'number' : 'text'} step="any"
        placeholder={placeholder ?? (prop.nullable ? 'Auto' : undefined)} min={prop.min} max={prop.max} defaultValue={shown}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => commit(event.currentTarget.value)} />
    </label>
  );
}

/** Item names of the repeating widgets around a widget, outermost first. */
export function itemsAround(document: BuilderDocument, id: string): string[] {
  const items: string[] = [];
  for (let current = parentOf(document, id); current; current = parentOf(document, current)) {
    const item = document.widgets[current]?.query?.item;
    if (item) items.unshift(item);
  }
  return items;
}

/** The reference's Responsive Value: the field above is the Mobile value; Tablet, Desktop and Wide override it. */
function ResponsiveField({ label, min, max, values, onChange }: { label: string; min?: number; max?: number; values?: ResponsiveValues; onChange: (values: ResponsiveValues | null) => void }) {
  const [open, setOpen] = useState(Boolean(values));
  const sizes = ['tablet', 'tabletLandscape', 'desktop'] as const;
  return (
    <div className="grid gap-1 pl-2">
      <button type="button" aria-expanded={open} aria-label={`Responsive ${label}`} onClick={() => setOpen(!open)}
        className="justify-self-start text-[11px] text-muted-foreground underline-offset-2 hover:underline">{values ? `Responsive ${label.toLowerCase()} · ${sizes.filter((size) => values[size] !== undefined).map((size) => responsiveLabels[size]).join(', ')}` : `Make ${label.toLowerCase()} responsive`}</button>
      {open && (
        <div className="grid grid-cols-3 gap-1">
          {sizes.map((size) => (
            <label key={size} className="grid gap-0.5 text-[10px] text-muted-foreground">{responsiveLabels[size]}
              <input aria-label={`${label} on ${responsiveLabels[size]}`} type="number" min={min} max={max} defaultValue={values?.[size] ?? ''} placeholder="same" className={inputStyle}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                onBlur={(event) => {
                  const raw = event.currentTarget.value.trim();
                  const value = raw === '' ? undefined : Number(raw);
                  if (value === values?.[size] || (value !== undefined && !Number.isFinite(value))) return;
                  const next: ResponsiveValues = { ...values };
                  if (value === undefined) delete next[size];
                  else next[size] = value;
                  onChange(Object.keys(next).length ? next : null);
                }} />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** The theme breakpoints: where Tablet, Tablet landscape and Desktop start. */
export function BreakpointsPanel({ document, busy, onChange }: { document: BuilderDocument; busy: boolean; onChange: (breakpoints: Breakpoints | null) => void }) {
  const current = breakpointsOf(document);
  const fields = [['small', 'Breakpoint small', 'Mobile below'], ['medium', 'Breakpoint medium', 'Tablet below'], ['large', 'Breakpoint large', 'Tablet (landscape) below']] as const;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-1.5 border-t border-border p-3">
      <legend className="sr-only">Breakpoints</legend>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">Breakpoints</h3>
        {document.breakpoints && <Button type="button" size="xs" variant="ghost" onClick={() => onChange(null)}>Reset</Button>}
      </div>
      {fields.map(([key, label, hint]) => (
        <label key={`${key}:${current[key]}`} className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">{hint}
          <input aria-label={label} type="number" min={1} max={10_000} step={1} defaultValue={current[key]} className={`${inputStyle} w-20`}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const width = Number(event.currentTarget.value);
              if (width === current[key]) return;
              if (!Number.isSafeInteger(width)) { event.currentTarget.value = String(current[key]); return; }
              onChange({ ...current, [key]: width });
            }} />
        </label>
      ))}
      <p className="text-[11px] text-muted-foreground">Desktop is everything from {current.large} px.</p>
    </fieldset>
  );
}

type SectionId = 'content' | 'typography' | 'size' | 'alignment' | 'spacing' | 'fill' | 'transform' | 'behavior';
const sectionTitles: Record<SectionId, string> = {
  content: 'Content', typography: 'Text style', size: 'Size and expansion', alignment: 'Alignment', spacing: 'Padding and margin', fill: 'Fill, border and shadow', transform: 'Transform and effects', behavior: 'Behavior',
};
const sectionOrder: SectionId[] = ['content', 'typography', 'size', 'alignment', 'spacing', 'fill', 'transform', 'behavior'];

/** Groups a property into the inspector section the reference uses for it. */
export function sectionOf(prop: PropDef): SectionId {
  const name = prop.group ?? prop.name;
  if (/^(fontSize|fontWeight|textAlign|maxLines|overflow|textColor|letterSpacing|lineHeight|fontFamily)$/.test(name)) return 'typography';
  if (/^(padding|margin|iconPadding|indicatorPadding)/.test(name)) return 'spacing';
  if (/^(width|height|size|aspectRatio|childAspectRatio|flex|fit|mainAxisSize|diameter|iconSize|thickness|indent|endIndent|shrinkWrap|tailWidth|tailLength)$/.test(name)) return 'size';
  if (/(alignment|Alignment)$|^(direction|axis|spacing|crossAxisCount|position|location|offset|indicatorX|indicatorY|left|top|right|bottom)$/.test(name)) return 'alignment';
  if (/^(translate|scale|skew|rotate|transformType|sigma|applyBlur|backdrop|startAngle|endRadius|clip)/.test(name)) return 'transform';
  if (/(color|Color|gradient|Gradient|border|Border|radius|Radius|shadow|Shadow|elevation|shape|variant)/.test(name)) return 'fill';
  if (/^(enabled|disabled|required|autovalidate|interactive|animate|opaque|keepAlive|pageSnapping|allowSwipe|flipOnTap|tapHeaderToToggle|tapBodyToToggle|showOnFocus|triggerMode|waitDuration|showDuration|duration|cursor|obscureText|keyboardType|validator|pattern|minLength|maxLength|.*Message)$/.test(name)) return 'behavior';
  return 'content';
}

function InspectorSection({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-border/70">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-center justify-between px-3 py-2.5 text-[13px] font-semibold text-foreground hover:bg-muted/40">
        {title}<ChevronDown aria-hidden className={`size-3.5 text-muted-foreground transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open && <div className="space-y-2.5 px-3 pb-3">{children}</div>}
    </section>
  );
}

const sizeIcon: Record<ScreenSize, typeof Smartphone> = { mobile: Smartphone, tablet: Tablet, tabletLandscape: TabletSmartphone, desktop: Monitor };

/** Copies a chosen image into the project's assets and passes on its asset path. */
function ImageAssetPicker({ onChoose, onPicked }: { onChoose: (file: File) => Promise<string>; onPicked: (path: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <div className="space-y-1">
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Image file"
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          setWorking(true);
          setProblem('');
          try { onPicked(await onChoose(file)); } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); } finally { setWorking(false); }
        }} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>A file from disk, copied into assets/vibeforge/</span>
        <Button type="button" size="xs" variant="outline" disabled={working} onClick={() => input.current?.click()}><ImagePlus aria-hidden className="size-3" />{working ? 'Copying…' : 'Choose image…'}</Button>
      </div>
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </div>
  );
}

export function WidgetInspector({ document, page, id, busy, filter = '', onChange, onBind, onItemBind, onVisibility, onHiddenOn, onResponsive, onConditional, onAddPage, onOpacity, onSemantics, onTranslate, onAnimation, onHeroTag, onChooseAsset }: {
  document: BuilderDocument; page: Page; id: string; busy: boolean; onChange: (props: Record<string, PropValue>) => void;
  /** Only properties whose label includes this text are shown. */
  filter?: string;
  onBind: (prop: string, ref: VarRef | null) => void; onItemBind: (prop: string, binding: ItemBinding | null) => void; onVisibility: (ref: VarRef | null) => void;
  /** Appends a page to the selected Page view and shows it on the canvas. */
  onAddPage?: () => void;
  /** Responsive visibility: the screen sizes the widget is hidden on. */
  onHiddenOn?: (sizes: ScreenSize[]) => void;
  /** Responsive values of a property for Tablet, Desktop and Wide; null makes it fixed. */
  onResponsive?: (prop: string, values: ResponsiveValues | null) => void;
  /** Conditional value cases of a property; null makes it fixed. */
  onConditional?: (prop: string, cases: ConditionalCase[] | null) => void;
  /** Widget opacity from 0 to 1. */
  onOpacity?: (opacity: number) => void;
  onSemantics?: (semantics: WidgetSemantics | null) => void;
  onTranslate?: (prop: string, language: string, text: string) => void;
  onAnimation?: (animation: WidgetAnimation | null) => void;
  /** Hero transition tag; empty removes it. */
  onHeroTag?: (tag: string) => void;
  /** Copies an image file into the project's assets and returns its asset path. */
  onChooseAsset?: (file: File) => Promise<string>;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const widget = document.widgets[id];
  const def = widget && widgetDef(widget.type);
  const variables = scopedVariables(document, page);
  const items = widget ? itemsAround(document, id) : [];
  if (!def) return <p className="p-3 text-xs text-muted-foreground">Select a widget to edit its properties.</p>;
  const values = { ...Object.fromEntries(def.props.map((prop) => [prop.name, prop.default])), ...widget.props };
  const term = filter.trim().toLowerCase();
  const shows = (label: string) => !term || label.toLowerCase().includes(term);
  const toggle = (section: string) => setClosed((previous) => { const next = new Set(previous); if (next.has(section)) next.delete(section); else next.add(section); return next; });
  const isOpen = (section: string) => Boolean(term) || !closed.has(section);
  const visible = def.props.filter((prop) => prop.name !== 'tooltipType' && prop.type !== 'component' && prop.type !== 'slot' && prop.type !== 'customWidget' && propActive(prop, values, widget.conditional) && (!prop.group || prop.group === prop.name) && shows(prop.label));
  // A property that can take conditional values shows their cases under its fixed value.
  const editor = (prop: PropDef) => {
    const field = fieldOf(prop);
    if (!onConditional || !conditionalProps[def.type]?.includes(prop.name) || widget.bindings?.[prop.name] || widget.itemBindings?.[prop.name] || widget.responsive?.[prop.name]) return field;
    return (
      <div key={prop.name} className="grid gap-1">
        {field}
        <ConditionalValueEditor key={JSON.stringify(widget.conditional?.[prop.name] ?? null)} document={document} page={page} items={items} label={prop.label}
          cases={widget.conditional?.[prop.name]} fallback={values[prop.name] ?? prop.default}
          renderValue={(value, change, label) => <Field prop={{ ...prop, label }} value={value} pages={document.pages} onChange={change} />}
          onChange={(cases) => onConditional(prop.name, cases)} />
      </div>
    );
  };
  const fieldOf = (prop: PropDef) => prop.group ? (
    <EdgeFields key={`${id}:${prop.name}`} base={prop} parts={def.props.filter((part) => part.group === prop.name && part !== prop)} values={values} pages={document.pages} onChange={onChange} />
  ) : prop.bindable && widget.itemBindings?.[prop.name] ? (
    <div key={prop.name} className="space-y-1">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{prop.label} · {widget.itemBindings[prop.name].item} field</span>
        <BindSelect prop={prop} bound={widget.bindings?.[prop.name]} itemBound={widget.itemBindings[prop.name]} variables={variables} items={items}
          onBind={(ref) => onBind(prop.name, ref)} onItemBind={(binding) => onItemBind(prop.name, binding)} />
      </div>
      <ItemFieldEditor key={JSON.stringify(widget.itemBindings[prop.name])} prop={prop} binding={widget.itemBindings[prop.name]} onChange={(binding) => onItemBind(prop.name, binding)} />
    </div>
  ) : prop.bindable ? (
    <div key={prop.name} className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        {widget.bindings?.[prop.name] ? (
          <div className={rowLabel}><span className="truncate">{prop.label}</span>
            <span className="truncate rounded-md border border-dashed border-primary/60 px-2 py-1.5 font-mono text-foreground" aria-label={`${prop.label} bound to`}>
              {refLabel(widget.bindings[prop.name])}
            </span>
          </div>
        ) : <Field prop={prop} value={values[prop.name]} pages={document.pages} onChange={(value) => onChange({ [prop.name]: value })} />}
      </div>
      <BindSelect prop={prop} bound={widget.bindings?.[prop.name]} itemBound={widget.itemBindings?.[prop.name]} variables={variables} items={items}
        onBind={(ref) => onBind(prop.name, ref)} onItemBind={(binding) => onItemBind(prop.name, binding)} />
    </div>
  ) : prop.name === 'gradientStops' ? (
    <GradientStopsField key={`${prop.name}:${String(values[prop.name])}`} value={values[prop.name]} onChange={(value) => onChange({ [prop.name]: value })} />
  ) : (
    <div key={prop.name} className="grid gap-1">
      <Field prop={prop} value={values[prop.name]} pages={document.pages} onChange={(value) => onChange({ [prop.name]: value })} />
      {onResponsive && responsiveProps[def.type]?.includes(prop.name) && values[prop.name] !== null && !widget.bindings?.[prop.name] && (
        <ResponsiveField key={`${prop.name}:${JSON.stringify(widget.responsive?.[prop.name] ?? null)}`} label={prop.label} min={prop.min} max={prop.max}
          values={widget.responsive?.[prop.name]} onChange={(next) => onResponsive(prop.name, next)} />
      )}
    </div>
  );
  const wrappable = !def.parents && def.type !== 'Scaffold';
  const conditional = wrappable && (variables.some((variable) => variable.type === 'bool') || widget.visibleWhen) && shows('Visible when conditional');
  const responsive = wrappable && onHiddenOn && shows('Responsive visibility');
  const opacity = wrappable && onOpacity && shows('Opacity');
  const animation = wrappable && onAnimation && onHeroTag && shows('Animation effect hero transition');
  const semantics = wrappable && onSemantics && shows('Accessibility screen reader label hint heading');
  const texts = onTranslate && document.languages ? (translatableProps[def.type] ?? []).filter((name) => values[name]) : [];
  const translations = texts.length > 0 && shows('Translations language');
  // Choosing a file copies it into the project and makes it the image's asset source.
  const imagePicker = def.type === 'Image' && onChooseAsset;
  const special = (def.type === 'PageView' && onAddPage) || def.type === 'ChildSlot' || def.type === 'BuilderSlot' || def.type === 'Tooltip' || imagePicker;
  return (
    <ThemeColorsContext value={document.theme?.colors ?? []}>
    <fieldset disabled={busy} className="min-w-0">
      <legend className="sr-only">{def.label} properties</legend>
      {(conditional || responsive || opacity) && (
        <InspectorSection title="Visibility" open={isOpen('visibility')} onToggle={() => toggle('visibility')}>
          {conditional && (
            <label className={rowLabel}>Visible when
              <Select aria-label="Visible when" className={inputStyle} value={widget.visibleWhen ? refKey(widget.visibleWhen) : ''}
                onChange={(event) => onVisibility(parseRef(event.currentTarget.value))}>
                <option value="">Always</option>
                {variables.filter((variable) => variable.type === 'bool').map((variable) => <option key={`${variable.scope}:${variable.name}`} value={`${variable.scope}:${variable.name}`}>{variable.scope}.{variable.name} is true</option>)}
              </Select>
            </label>
          )}
          {responsive && (
            <div role="group" aria-label="Responsive visibility" className={rowLabel}>
              <span>Responsive</span>
              <div className="flex justify-end gap-1">
                {screenSizes.map((size) => {
                  const shown = !widget.hiddenOn?.includes(size);
                  const Icon = sizeIcon[size];
                  return (
                    <button key={size} type="button" aria-pressed={shown} aria-label={`Show on ${screenSizeLabels[size]}`} title={`${shown ? 'Shown' : 'Hidden'} on ${screenSizeLabels[size]}`}
                      className={`relative grid size-8 place-items-center rounded-md border ${shown ? 'border-border text-foreground' : 'border-dashed border-border text-muted-foreground/50'}`}
                      onClick={() => onHiddenOn!(shown ? [...(widget.hiddenOn ?? []), size] : (widget.hiddenOn ?? []).filter((entry) => entry !== size))}>
                      <Icon className="size-4" />{!shown && <span aria-hidden className="absolute h-px w-5 rotate-45 bg-current" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {opacity && <OpacityField key={`opacity:${widget.opacity ?? 1}`} value={widget.opacity ?? 1} onChange={onOpacity!} />}
        </InspectorSection>
      )}
      {special && (
        <div className="space-y-2 border-b border-border/70 p-3">
          {def.type === 'PageView' && onAddPage && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{widget.children.length} {widget.children.length === 1 ? 'page' : 'pages'}</span>
              <Button type="button" size="xs" variant="outline" onClick={onAddPage}><Plus aria-hidden className="size-3" />Add page</Button>
            </div>
          )}
          {imagePicker && <ImageAssetPicker onChoose={onChooseAsset} onPicked={(asset) => onChange({ source: 'asset', asset })} />}
          {def.type === 'Tooltip' && (
            <>
              <label className={rowLabel}>Tooltip content
                <Select aria-label="Tooltip content" className={inputStyle} value={String(values.tooltipType)} onChange={(event) => onChange({ tooltipType: event.currentTarget.value, component: event.currentTarget.value === 'component' ? values.component : null })}>
                  <option value="text">Text message</option>
                  <option value="component">Custom component</option>
                </Select>
              </label>
              {values.tooltipType === 'component' && (
                <label className={rowLabel}>Custom component
                  <Select aria-label="Custom component" className={inputStyle} value={String(values.component ?? '')} onChange={(event) => onChange({ component: event.currentTarget.value || null })}>
                    <option value="">Choose a component</option>
                    {(document.components ?? []).filter((component) => component.id !== page.id).map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}
                  </Select>
                </label>
              )}
            </>
          )}
          {def.type === 'ChildSlot' && (
            <label className={rowLabel}>Child widget
              <Select aria-label="Child widget" className={inputStyle} value={String(values.slot)} onChange={(event) => onChange({ slot: event.currentTarget.value })}>
                {(document.components?.find((component) => component.id === page.id)?.slots ?? []).map((slot) => <option key={slot}>{slot}</option>)}
              </Select>
            </label>
          )}
          {def.type === 'BuilderSlot' && (() => {
            const owner = document.components?.find((component) => component.id === page.id);
            const builder = owner?.builders?.find((entry) => entry.name === values.builder);
            return (
              <>
                <label className={rowLabel}>Widget builder
                  <Select aria-label="Widget builder" className={inputStyle} value={String(values.builder)} onChange={(event) => onChange({ builder: event.currentTarget.value })}>
                    {(owner?.builders ?? []).map((entry) => <option key={entry.name}>{entry.name}</option>)}
                  </Select>
                </label>
                <label className={rowLabel}>Preview component
                  <Select aria-label="Preview component" className={inputStyle} value={String(values.preview ?? '')} onChange={(event) => onChange({ preview: event.currentTarget.value || null })}>
                    <option value="">None</option>
                    {(document.components ?? []).filter((component) => component.id !== page.id && builder && !builderMismatch(builder, component)).map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}
                  </Select>
                </label>
              </>
            );
          })()}
        </div>
      )}
      {sectionOrder.map((section) => {
        const props = visible.filter((prop) => sectionOf(prop) === section);
        if (!props.length) return null;
        const title = def.type === 'Scaffold' && section === 'content' ? 'Page (Scaffold) properties' : `${section === 'content' ? `${def.label} properties` : sectionTitles[section]}`;
        return <InspectorSection key={section} title={title} open={isOpen(section)} onToggle={() => toggle(section)}>{props.map(editor)}</InspectorSection>;
      })}
      {animation && (
        <InspectorSection title="Animation" open={isOpen('animation')} onToggle={() => toggle('animation')}>
          <AnimationFields animation={widget.animation} onChange={onAnimation} />
          <label className={rowLabel} title="A widget with the same tag on the next page grows out of this one">Hero tag
            <SettingInput key={`hero:${widget.heroTag ?? ''}`} label="Hero tag" value={widget.heroTag ?? ''} maxLength={100} onChange={onHeroTag} />
          </label>
        </InspectorSection>
      )}
      {translations && (
        <InspectorSection title="Translations" open={isOpen('translations')} onToggle={() => toggle('translations')}>
          {texts.map((name) => document.languages!.slice(1).map((code) => {
            const label = def.props.find((prop) => prop.name === name)!.label;
            const text = widget.translations?.[name]?.[code] ?? '';
            return (
              <label key={`${name}:${code}`} className={rowLabel}>{texts.length > 1 ? `${label}, ${languageNames[code]}` : languageNames[code]}
                <SettingInput key={text} label={`${label} in ${languageNames[code]}`} value={text} maxLength={10_000} onChange={(next) => onTranslate!(name, code, next)} />
              </label>
            );
          }))}
        </InspectorSection>
      )}
      {semantics && (
        <InspectorSection title="Accessibility" open={isOpen('accessibility')} onToggle={() => toggle('accessibility')}>
          <SemanticsFields semantics={widget.semantics ?? {}} onChange={onSemantics} />
        </InspectorSection>
      )}
      {def.type === 'SlotFill' && <p className="p-3 text-xs text-muted-foreground">Drop a widget here to supply child widget {String(values.slot)} for this instance.</p>}
      {!def.props.length && def.type !== 'SlotFill' && <p className="p-3 text-xs text-muted-foreground">This widget has no properties.</p>}
      {term && !visible.length && !conditional && !responsive && !opacity && !animation && !semantics && !translations && <p className="p-3 text-center text-xs text-muted-foreground">No property matches “{filter}”.</p>}
    </fieldset>
    </ThemeColorsContext>
  );
}

/** Text applied when it is entered. */
function SettingInput({ label, value, maxLength, onChange }: { label: string; value: string; maxLength: number; onChange: (value: string) => void }) {
  return (
    <input aria-label={label} className={inputStyle} defaultValue={value} maxLength={maxLength} placeholder="None"
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next !== value) onChange(next); }} />
  );
}

/** What a screen reader announces for the widget. */
function SemanticsFields({ semantics, onChange }: { semantics: WidgetSemantics; onChange: (semantics: WidgetSemantics | null) => void }) {
  const set = (change: Partial<Record<keyof WidgetSemantics, string | boolean>>) => {
    const next = Object.fromEntries(Object.entries({ ...semantics, ...change }).filter(([, value]) => value)) as WidgetSemantics;
    onChange(Object.keys(next).length ? next : null);
  };
  const toggles = { header: 'Is a heading', exclude: 'Hide its content from screen readers' } as const;
  return (
    <>
      <label className={rowLabel}>Label<SettingInput key={`label:${semantics.label ?? ''}`} label="Screen reader label" value={semantics.label ?? ''} maxLength={500} onChange={(label) => set({ label })} /></label>
      <label className={rowLabel}>Hint<SettingInput key={`hint:${semantics.hint ?? ''}`} label="Screen reader hint" value={semantics.hint ?? ''} maxLength={500} onChange={(hint) => set({ hint })} /></label>
      {(['header', 'exclude'] as const).map((name) => (
        <label key={name} className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={Boolean(semantics[name])} onChange={(event) => set({ [name]: event.currentTarget.checked })} />{toggles[name]}
        </label>
      ))}
    </>
  );
}

function AnimationFields({ animation, onChange }: { animation?: WidgetAnimation; onChange: (animation: WidgetAnimation | null) => void }) {
  const time = (label: string, name: 'duration' | 'delay', min: number) => (
    <label className={rowLabel}>{label}
      <input key={animation![name]} aria-label={label} type="number" min={min} max={60_000} step={50} defaultValue={animation![name]} className={inputStyle}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => {
          const next = Number(event.currentTarget.value);
          if (!Number.isSafeInteger(next) || next < min || next > 60_000) event.currentTarget.value = String(animation![name]);
          else if (next !== animation![name]) onChange({ ...animation!, [name]: next });
        }} />
    </label>
  );
  return (
    <>
      <label className={rowLabel}>Effect
        <Select aria-label="Animation effect" className={inputStyle} value={animation?.effect ?? ''}
          onChange={(event) => onChange(event.currentTarget.value ? { ...(animation ?? defaultAnimation), effect: event.currentTarget.value as WidgetAnimation['effect'] } : null)}>
          <option value="">None</option>
          {effects.map((effect) => <option key={effect} value={effect}>{effectLabels[effect]}</option>)}
        </Select>
      </label>
      {animation && (
        <>
          <label className={rowLabel}>Starts
            <Select aria-label="Animation starts" className={inputStyle} value={animation.trigger} onChange={(event) => onChange({ ...animation, trigger: event.currentTarget.value as WidgetAnimation['trigger'] })}>
              <option value="load">When shown</option>
              <option value="action">By an action</option>
            </Select>
          </label>
          {time('Duration (ms)', 'duration', 1)}
          {time('Delay (ms)', 'delay', 0)}
          <label className={rowLabel}>Curve
            <Select aria-label="Animation curve" className={inputStyle} value={animation.curve} onChange={(event) => onChange({ ...animation, curve: event.currentTarget.value as WidgetAnimation['curve'] })}>
              {effectCurves.map((curve) => <option key={curve}>{curve}</option>)}
            </Select>
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={animation.repeat} onChange={(event) => onChange({ ...animation, repeat: event.currentTarget.checked })} />Repeat there and back
          </label>
        </>
      )}
    </>
  );
}

/** Opacity as a slider and an exact value, applied when the slider is released or the value is entered. */
function OpacityField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  const commit = (next: number) => { if (Number.isFinite(next) && next >= 0 && next <= 1 && next !== value) onChange(next); };
  return (
    <div className={rowLabel}>
      <span>Opacity</span>
      <div className="flex items-center gap-2">
        <input type="range" aria-label="Opacity slider" min={0} max={1} step={0.01} value={draft} className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
          onChange={(event) => setDraft(Number(event.currentTarget.value))} onPointerUp={() => commit(draft)} onKeyUp={() => commit(draft)} />
        <input aria-label="Opacity" type="number" min={0} max={1} step={0.05} key={draft} defaultValue={draft} className="h-8 w-14 shrink-0 rounded-md border border-border bg-background px-1.5 text-sm tabular-nums text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => { const next = Number(event.currentTarget.value); if (Number.isFinite(next) && next >= 0 && next <= 1) { setDraft(next); commit(next); } else event.currentTarget.value = String(draft); }} />
      </div>
    </div>
  );
}

/** Project issues: layout problems Flutter would report at runtime, with a jump to each widget. */
export function IssuesPanel({ document, issues, onGo, children }: {
  document: BuilderDocument; issues: readonly Issue[]; onGo: (pageId: string, widgetId: string) => void; children?: React.ReactNode;
}) {
  return (
    <section aria-label="Issues" className="space-y-1">
      <h2 className="px-1 text-xs font-semibold">Issues {issues.length > 0 && <span className="text-destructive">({issues.length})</span>}</h2>
      {issues.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">No layout issues.</p>
      ) : (
        <ul className="space-y-1">
          {issues.map((issue) => {
            const page = findOwner(document, issue.pageId);
            const widget = document.widgets[issue.widgetId];
            return (
              <li key={`${issue.widgetId}:${issue.message}`}>
                <button type="button" className="w-full rounded border border-destructive/40 px-2 py-1 text-left text-xs hover:bg-muted" onClick={() => onGo(issue.pageId, issue.widgetId)}>
                  <span className="block font-medium">{page?.name} · {widgetDef(widget?.type ?? '')?.label ?? widget?.type}</span>
                  <span className="block text-muted-foreground">{issue.message}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {children}
    </section>
  );
}
