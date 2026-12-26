'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PanelLeft, PanelRight, Workflow, Blocks, Bug, ChevronDown, CircleAlert, CircleCheck, Cloud, Code2, Component, Copy, Database, Eye, FileCode2, FileDiff, Files, FolderOpen, FolderPlus, FlaskConical, GitBranch, GitCommitHorizontal, SlidersHorizontal, Hammer, Link2, ListTree, LoaderCircle, Maximize2, Menu, MousePointerClick, Paintbrush, Palette as PaletteIcon, Play, Plus, Redo2, Search, Settings2, Smartphone, SquarePlus, Star, Stethoscope, TextCursorInput, Trash2, Undo2, Variable, Zap } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useUiStore } from '@/stores/ui.store';
import { DesignImport } from '@/features/flutter-builder/DesignImport';
import { NavBarSettings } from '@/features/flutter-builder/NavBarSettings';
import { MissingProject } from '@/features/flutter-builder/MissingProject';
import { builderSideLimits, SideResizer, useSideWidth } from '@/components/layout/SideResizer';
import { CustomActionsPanel, CustomFunctionsPanel, CustomWidgetsPanel } from '@/features/flutter-builder/CustomWidgetsPanel';
import { GenerateReport } from '@/features/flutter-builder/GenerateReport';
import { RenameDialog } from '@/features/flutter-builder/RenameDialog';
import { EnvironmentsDialog } from '@/features/flutter-builder/EnvironmentsDialog';
import { VersionsDialog } from '@/features/flutter-builder/VersionsDialog';
import { PlatformSettings } from '@/features/flutter-builder/PlatformSettings';
import { builderBridge, builderRequest, type BuilderView, type GenerateResult, type MergeResolutions } from '@/features/flutter-builder/client';
import { LayoutPreview } from '@/features/flutter-builder/LayoutPreview';
import { ActionBlocksPanel, ActionsEditor, ComponentArgsEditor, PageImportsPanel, PageParametersPanel, QueryEditor, StatePanel } from '@/features/flutter-builder/LogicPanels';
import { ComponentCallbacks, ComponentProperties, ComponentSlots, ComponentsPanel, ExtractComponentDialog } from '@/features/flutter-builder/ComponentsPanel';
import { ApiPanel } from '@/features/flutter-builder/ApiPanel';
import { instanceTriggers, pageTriggers, repeatableTypes, widgetTriggers } from '@/lib/flutter-builder/logic';
import { fileBase64, ThemePanel, useProjectFonts } from '@/features/flutter-builder/ThemePanel';
import { StoryboardDialog } from '@/features/flutter-builder/StoryboardDialog';
import { ReviewChanges } from '@/features/flutter-builder/ReviewChanges';
import { LanguagesPanel } from '@/features/flutter-builder/LanguagesPanel';
import { localized } from '@/lib/flutter-builder/localization';
import { usePanels } from '@/features/flutter-builder/usePanels';
import { panelWidths } from '@/lib/flutter-builder/panels';
import { PackagesPanel } from '@/features/flutter-builder/PackagesPanel';
import { BreakpointsPanel, IssuesPanel, itemsAround, Palette, WidgetInspector, WidgetTree, type DropHint } from '@/features/flutter-builder/Panels';
import { diagnose } from '@/lib/flutter-builder/diagnostics';
import {
  applyOperations, BuilderError, canUnwrap, registry, componentOf, copyTree, createDocument, findOwner, insertionTarget, pageOf, parentOf, placementProps, planDrop, planPaste, scaffoldParts, starterOperations, widgetDef, wrapOptions,
  type BuilderDocument, type BuilderOperation, type DropPosition, type DropSource, type PropValue, type WidgetClipboard,
} from '@/lib/flutter-builder/model';
import { DesignMenu, type MenuEntry } from '@/features/design/DesignMenu';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { DeviceCanvas } from '@/features/flutter-builder/DeviceCanvas';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { WidgetIcon } from '@/features/flutter-builder/widget-icons';
import { entryPoint, generate, needsNetwork, pageIdentifiers } from '@/lib/flutter-builder/dart';
import { FlutterDevicesPanel } from '@/features/flutter/DevicesPanel';
import { flutterPlatforms, flutterRequest, type FlutterPlatform } from '@/features/flutter/devices';
import { ReleaseBuild } from '@/features/flutter-builder/ReleaseBuild';
import { previewDocument, previewFiles } from '@/lib/flutter-builder/preview';
import { FlutterWebPreviewPanel, type PreviewTarget } from '@/features/flutter-preview/WebPreviewPanel';
import { previewBridge } from '@/features/flutter-preview/client';
import { CodeProblems, OpenSource } from '@/features/flutter-builder/CodeLinks';
import { GitExportDialog } from '@/features/flutter-builder/GitExportDialog';
import { TestsPanel, type Recording } from '@/features/flutter-builder/TestsPanel';
import { pageAfter, recordStep } from '@/lib/flutter-builder/app-tests';
import { useBuilderAgent, useBuilderLauncherAgent } from '@/features/agent/tools/builder';
import { stateManagementLabels } from '@/lib/flutter-builder/state-management';

const subscribe = () => () => {};
const available = () => Boolean(builderBridge());
const serverSnapshot = () => false;
const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const newId = () => crypto.randomUUID();
/** Copied widgets survive page and route changes for the rest of the session. */
let clipboard: WidgetClipboard | undefined;
const editable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
const routeFor = (name: string) => `/${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page'}`;

type RailId = 'widgets' | 'pages' | 'components' | 'tree' | 'state' | 'actions' | 'api' | 'theme' | 'tests' | 'issues' | 'settings';
const railItems: { id: RailId; label: string; icon: typeof Blocks }[] = [
  { id: 'widgets', label: 'Widget palette', icon: SquarePlus },
  { id: 'pages', label: 'Pages', icon: Files },
  { id: 'components', label: 'Components', icon: Component },
  { id: 'tree', label: 'Widget tree', icon: ListTree },
  { id: 'state', label: 'App and page state', icon: Variable },
  { id: 'actions', label: 'Action blocks', icon: Zap },
  { id: 'api', label: 'API calls', icon: Cloud },
  { id: 'theme', label: 'Theme and breakpoints', icon: PaletteIcon },
  { id: 'tests', label: 'App tests', icon: FlaskConical },
];
type InspectorTab = 'properties' | 'actions' | 'query';

function ProjectBuilder({ projectPath, headerSlot, widgetRequest, onRun, onPreview, onDevices }: { projectPath: string; headerSlot: HTMLElement | null; widgetRequest: string | null; onRun: () => void; onPreview: (entry: string, label: string) => void; onDevices: () => void }) {
  const queryClient = useQueryClient();
  const [rail, setRailSection] = useState<RailId | 'issues' | 'settings'>('widgets');
  const { row: panelRow, left: sideOpen, right: propertiesOpen, canvasFits, show: showPanel } = usePanels();
  // Choosing a section opens the panel it is in.
  const [recording, setRecording] = useState<Recording>();
  const setRail = (id: RailId | 'issues' | 'settings') => { setRailSection(id); showPanel('left', true); setRecording(undefined); };
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('properties');
  const [pagePropertiesPanel, setPagePropertiesPanel] = useState<'parameters' | 'route' | 'imports'>('route');
  const [propertyFilter, setPropertyFilter] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [sideWidth, setSideWidth] = useSideWidth('flutterBuilder', builderSideLimits);
  const [commands, setCommands] = useState(false);
  const paletteSearch = useCallback(() => {
    setRailSection('widgets');
    requestAnimationFrame(() => globalThis.document.querySelector<HTMLInputElement>('input[aria-label="Search widgets"]')?.focus());
  }, []);
  const key = ['flutter-builder', projectPath];
  const [pageId, setPageId] = useState('');
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState('');
  const [appName, setAppName] = useState('My App');
  const [newPage, setNewPage] = useState('');
  const [report, setReport] = useState<GenerateResult>();
  const view = useQuery({ queryKey: key, queryFn: () => builderRequest<BuilderView>({ action: 'open', projectPath }), retry: false, refetchOnWindowFocus: false });
  const setView = (data: BuilderView) => queryClient.setQueryData(key, data);
  const save = useMutation({
    mutationFn: (request: { previous: BuilderDocument; next: BuilderDocument } | { previous: BuilderDocument; history: 'undo' | 'redo' }) => 'history' in request
      ? builderRequest<BuilderView>({ action: request.history, projectPath, revision: request.previous.revision })
      : builderRequest<BuilderView>({ action: 'save', projectPath, revision: request.previous.revision, document: request.next }),
    onSuccess: setView,
  });
  const create = useMutation({
    mutationFn: (name: string) => builderRequest<BuilderView>({ action: 'create', projectPath, document: createDocument(name, newId) }),
    onSuccess: setView,
  });
  const codegen = useMutation({
    mutationFn: ({ document, overwrite, resolutions }: { document: BuilderDocument; overwrite?: string[]; resolutions?: MergeResolutions }) =>
      builderRequest<GenerateResult>({ action: 'generate', projectPath, files: generate(document), languages: document.languages, network: needsNetwork(document), overwrite, resolutions }),
    onSuccess: setReport,
  });
  const [plan, setPlan] = useState<GenerateResult>();
  const [storyboardOpen, setStoryboardOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const review = useMutation({
    mutationFn: (document: BuilderDocument) => builderRequest<GenerateResult>({ action: 'generate', projectPath, files: generate(document), languages: document.languages, network: needsNetwork(document), dryRun: true }),
    onSuccess: setPlan,
  });
  const undoCodegen = useMutation({
    mutationFn: () => builderRequest<{ restored: string[]; deleted: string[] }>({ action: 'undoGenerate', projectPath }),
    onSuccess: ({ restored, deleted }) => {
      setReport(undefined);
      setNotice(`Undid the last generation: ${restored.length} file${restored.length === 1 ? '' : 's'} restored, ${deleted.length} new file${deleted.length === 1 ? '' : 's'} deleted. The app in the Builder is unchanged.`);
    },
  });
  const dependency = useMutation({
    mutationFn: (name: string) => builderRequest<{ added: boolean; backup?: string }>({ action: 'addDependency', projectPath, name }),
    onSuccess: (data, name) => {
      setNotice(data.added ? `Added ${name} to pubspec.yaml. The previous file is in ${data.backup}.` : `${name} is already in pubspec.yaml.`);
      void queryClient.invalidateQueries({ queryKey: ['flutter-builder-packages', projectPath] });
      if (view.data?.document) codegen.mutate({ document: view.data.document });
    },
  });
  const entry = useMutation({
    mutationFn: () => builderRequest<{ changed: boolean; backup?: string }>({ action: 'useEntry', projectPath, content: entryPoint() }),
    onSuccess: (data) => setNotice(data.changed ? `lib/main.dart now starts the Builder app.${data.backup ? ` The previous file is in ${data.backup}.` : ''}` : 'lib/main.dart already starts the Builder app.'),
  });

  const [building, setBuilding] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [environmentsOpen, setEnvironmentsOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const widgetPreview = useMutation({
    mutationFn: async ({ document, id }: { document: BuilderDocument; id: string }) => {
      const preview = previewDocument(document, id);
      const written = await builderRequest<{ entry?: string; missingDependencies?: string[] }>({ action: 'writePreview', projectPath, files: previewFiles(preview) });
      if (!written.entry) throw new Error(`The preview needs ${written.missingDependencies?.join(', ')}. Generate Dart first; it offers to add ${written.missingDependencies?.length === 1 ? 'it' : 'them'}.`);
      return { entry: written.entry, label: preview.label };
    },
    onSuccess: ({ entry: file, label }) => onPreview(file, label),
  });

  const document = view.data?.document ?? null;
  const stateManagementDetection = view.data?.stateManagement;
  const history = view.data?.history;
  // The canvas shows the app in the language chosen in Project settings.
  const [language, setLanguage] = useState<string>();
  const shownDocument = useMemo(() => (document ? localized(document, language) : null), [document, language]);
  // The page or component being edited; a component is shaped like a page with its parameters.
  const page = (document && pageId ? findOwner(document, pageId) : undefined) ?? document?.pages.find((candidate) => candidate.id === document.startPageId);
  const pageImports = useMemo(() => {
    if (!document || !page || page.component) return [];
    const file = pageIdentifiers(document.pages).get(page.id)?.file;
    const source = file ? generate(document).find((candidate) => candidate.path === `lib/pages/${file}`)?.content : undefined;
    return source?.split(/\r?\n/).filter((line) => line.trim().startsWith('import ')).map((line) => line.trim()) ?? [];
  }, [document, page]);
  const busy = save.isPending || create.isPending || view.isFetching || codegen.isPending || review.isPending || undoCodegen.isPending || entry.isPending || dependency.isPending || widgetPreview.isPending;
  const error = view.error || save.error || create.error || codegen.error || review.error || undoCodegen.error || entry.error || dependency.error || widgetPreview.error;
  const selectedId = selected && document?.widgets[selected] ? selected : page?.rootId;
  useBuilderAgent({ projectPath, page, selectedId, setSelected, runPreview: onRun }); // Track E: agent tools
  // The project's own font files, so the canvas draws text in the app font.
  useProjectFonts(projectPath, document?.theme);
  // Layout problems Flutter would report at runtime, recomputed on every saved revision.
  const issues = useMemo(() => (document ? diagnose(document) : []), [document]);
  const issueIds = useMemo(() => new Set(issues.map((issue) => issue.widgetId)), [issues]);

  // Asset images the canvas shows, read from the project once per set of paths.
  const assetPaths = useMemo(() => [...new Set(Object.values(document?.widgets ?? {})
    .filter((widget) => widget.type === 'Image' && widget.props.source === 'asset' && typeof widget.props.asset === 'string')
    .map((widget) => String(widget.props.asset)))].sort(), [document]);
  const assetImages = useQuery({
    queryKey: ['flutter-builder-assets', projectPath, assetPaths], enabled: assetPaths.length > 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => new Map(await Promise.all(assetPaths.map(async (path) => {
      const image = await builderRequest<{ mediaType: string; data: string }>({ action: 'readAsset', projectPath, path }).catch(() => undefined);
      return [path, image ? `data:${image.mediaType};base64,${image.data}` : ''] as const;
    }))),
  });
  const apply = useCallback((operations: BuilderOperation[], after?: () => void) => {
    if (!document || busy) return;
    try {
      const next = applyOperations(document, operations);
      setNotice('');
      save.mutate({ previous: document, next }, { onSuccess: after });
    } catch (problem) {
      setNotice(problem instanceof BuilderError ? problem.message : 'That change could not be applied.');
    }
  }, [busy, document, save]);

  const runHistory = useCallback((direction: 'undo' | 'redo') => {
    if (document && !busy && (direction === 'undo' ? history?.canUndo : history?.canRedo)) save.mutate({ previous: document, history: direction });
  }, [busy, document, history, save]);

  const remove = useCallback((id: string) => {
    if (!document) return;
    const parent = parentOf(document, id);
    apply([{ type: 'removeWidget', id }], () => setSelected(parent));
  }, [apply, document]);

  const duplicate = useCallback((id: string) => {
    if (!document) return;
    const count = (target: string): number => 1 + document.widgets[target].children.reduce((sum, child) => sum + count(child), 0);
    const ids = Array.from({ length: count(id) }, newId);
    apply([{ type: 'duplicateWidget', id, newIds: ids }], () => setSelected(ids[0]));
  }, [apply, document]);

  const [wrapping, setWrapping] = useState<string>();
  const [, setClipboardVersion] = useState(0);
  const wrap = useCallback((id: string, type: string) => {
    const wrapperId = newId();
    apply([{ type: 'wrapWidget', id, wrapperId, widgetType: type }], () => setSelected(wrapperId));
  }, [apply]);
  const unwrap = useCallback((id: string) => {
    if (!document) return;
    const [first] = document.widgets[id]?.children ?? [];
    apply([{ type: 'unwrapWidget', id }], () => setSelected(first));
  }, [apply, document]);
  const copy = useCallback((id: string) => {
    if (!document) return false;
    const copied = copyTree(document, id);
    if (!copied) return false;
    clipboard = copied;
    setClipboardVersion((version) => version + 1);
    return true;
  }, [document]);
  const paste = useCallback(() => {
    if (!document || !selectedId || !clipboard) return;
    const plan = planPaste(document, clipboard, selectedId, newId);
    const label = widgetDef(clipboard.widgets[clipboard.rootId]?.type ?? '')?.label ?? 'The copied widget';
    if (!plan) { setNotice(`${label} cannot be pasted here. Select a container with room for it, or a widget beside one.`); return; }
    apply(plan.operations, () => setSelected(plan.rootId));
  }, [apply, document, selectedId]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (editable(event.target) || !document) return;
      const primary = navigator.platform.includes('Mac') ? event.metaKey : event.ctrlKey;
      if (primary && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommands(true); return; }
      if (primary && event.key === '\\') { event.preventDefault(); setFullscreen((value) => !value); return; }
      if (primary && event.key.toLowerCase() === 'z') { event.preventDefault(); runHistory(event.shiftKey ? 'redo' : 'undo'); }
      else if (primary && event.key.toLowerCase() === 'y') { event.preventDefault(); runHistory('redo'); }
      else if (primary && event.key.toLowerCase() === 'd' && selectedId && selectedId !== page?.rootId) { event.preventDefault(); duplicate(selectedId); }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId && selectedId !== page?.rootId) { event.preventDefault(); remove(selectedId); }
      else if (primary && event.key.toLowerCase() === 'b' && selectedId && selectedId !== page?.rootId) { event.preventDefault(); setWrapping(selectedId); }
      else if (primary && event.key.toLowerCase() === 'c' && selectedId && selectedId !== page?.rootId && !globalThis.getSelection()?.toString()) { if (copy(selectedId)) event.preventDefault(); }
      else if (primary && event.key.toLowerCase() === 'x' && selectedId && selectedId !== page?.rootId) { event.preventDefault(); if (copy(selectedId)) remove(selectedId); }
      else if (primary && event.key.toLowerCase() === 'v' && clipboard) { event.preventDefault(); paste(); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [copy, document, duplicate, page?.rootId, paste, remove, runHistory, selectedId]);

  const addWidget = (type: string, props?: Record<string, PropValue>) => {
    if (!document || !selectedId) return;
    const target = insertionTarget(document, selectedId, type);
    const label = (props?.component && document.components?.find((component) => component.id === props.component)?.name) || (widgetDef(type)?.label ?? type);
    if (!target) {
      // A page part the page already has gets its own reason; otherwise name the parents by the labels the palette shows.
      const owner = pageOf(document, selectedId);
      const single = (scaffoldParts as readonly string[]).includes(type) && type !== 'AppBarAction';
      if (single && owner && document.widgets[owner.rootId].children.some((id) => document.widgets[id]?.type === type)) {
        setNotice(`${owner.name} already has a ${label.toLowerCase()}. A page can have only one bottom bar, drawer, end drawer or floating action button.`);
        return;
      }
      const parents = widgetDef(type)?.parents?.map((parent) => widgetDef(parent)?.label ?? parent);
      setNotice(`${label} cannot go here. Select a container with room${parents ? ` (${parents.join(' or ')})` : ''}.`);
      return;
    }
    const id = newId();
    const placed = placementProps(document, type, target.parentId, props);
    apply([{ type: 'addWidget', id, widgetType: type, parentId: target.parentId, index: target.index, ...(placed ? { props: placed } : {}) }, ...starterOperations(type, id)], () => setSelected(id));
  };
  const [extracting, setExtracting] = useState<string>();
  const extract = (id: string, name: string) => {
    const componentId = newId();
    const instanceId = newId();
    // The dialog closes first so a refusal (for example a page variable used inside) shows in the notice bar.
    setExtracting(undefined);
    apply([{ type: 'extractComponent', id, componentId, instanceId, name }], () => setSelected(instanceId));
  };

  // Drag-and-drop from the widget tree or the palette onto tree rows or preview widgets.
  const [drag, setDrag] = useState<{ source: DropSource; x: number; y: number; active: boolean }>();
  const [hint, setHint] = useState<DropHint & { operations: BuilderOperation[] }>();
  const suppressClick = useRef(false);
  const resolveDrop = useCallback((source: DropSource, x: number, y: number) => {
    if (!document) return undefined;
    const element = globalThis.document.elementFromPoint(x, y);
    const row = element?.closest<HTMLElement>('[data-widget-row]');
    const box = row ? undefined : element?.closest<HTMLElement>('[data-widget-id]');
    const targetId = row?.dataset.widgetRow ?? box?.dataset.widgetId;
    if (!targetId || !document.widgets[targetId]) return undefined;
    const rect = (row ?? box)!.getBoundingClientRect();
    const parent = parentOf(document, targetId);
    const parentWidget = parent ? document.widgets[parent] : undefined;
    const horizontal = Boolean(box && parentWidget && (parentWidget.type === 'Row' || (parentWidget.type === 'SingleChildScrollView' && parentWidget.props.direction === 'horizontal')));
    const ratio = horizontal ? (x - rect.left) / rect.width : (y - rect.top) / rect.height;
    const edge = row ? 0.3 : 0.25;
    const order: DropPosition[] = ratio < edge ? ['before', 'inside'] : ratio > 1 - edge ? ['after', 'inside'] : ['inside', ratio < 0.5 ? 'before' : 'after'];
    for (const position of order) {
      const operations = planDrop(document, source, targetId, position);
      if (operations) return { targetId, position, operations };
    }
    return undefined;
  }, [document]);

  // The gesture lives in a ref so pointer events never read a stale render.
  const gesture = useRef<{ source: DropSource; x: number; y: number; active: boolean }>(undefined);
  const latest = useRef({ apply, resolveDrop });
  useEffect(() => { latest.current = { apply, resolveDrop }; });
  const dragging = Boolean(drag);
  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      const current = gesture.current;
      if (!current) return;
      if (!current.active && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 4) return;
      if (!current.active) {
        current.active = true;
        setDrag({ ...current });
      }
      setHint(latest.current.resolveDrop(current.source, event.clientX, event.clientY));
    };
    const up = (event: PointerEvent) => {
      const current = gesture.current;
      gesture.current = undefined;
      if (current?.active) {
        // The click that ends a drag must not also select or insert.
        suppressClick.current = true;
        setTimeout(() => { suppressClick.current = false; }, 0);
        const target = latest.current.resolveDrop(current.source, event.clientX, event.clientY);
        if (target) {
          const id = 'id' in current.source ? current.source.id : current.source.newId;
          latest.current.apply(target.operations, () => setSelected(id));
        }
      }
      setDrag(undefined);
      setHint(undefined);
    };
    const cancel = () => { gesture.current = undefined; setDrag(undefined); setHint(undefined); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [dragging]);
  const startDrag = (source: DropSource, event: { clientX: number; clientY: number }) => {
    gesture.current = { source, x: event.clientX, y: event.clientY, active: false };
    setDrag(gesture.current);
  };

  const move = (id: string, delta: -1 | 1) => {
    if (!document) return;
    const parent = parentOf(document, id);
    if (!parent) return;
    const index = document.widgets[parent].children.indexOf(id) + delta;
    if (index < 0 || index >= document.widgets[parent].children.length) return;
    apply([{ type: 'moveWidget', id, parentId: parent, index }]);
  };

  // A link from the code editor names a widget; one that is not in the app changes nothing here.
  const [seenWidget, setSeenWidget] = useState<string | null>(null);
  if (document && widgetRequest !== seenWidget) {
    setSeenWidget(widgetRequest);
    const owner = widgetRequest && Object.hasOwn(document.widgets, widgetRequest) ? pageOf(document, widgetRequest) : undefined;
    if (owner) { setPageId(owner.id); setSelected(widgetRequest!); setNotice(''); }
    else if (widgetRequest) setNotice('That widget is not in this app. It may have been deleted, or the code is from another project.');
  }
  // The address loses the parameter once it was used, so a reload or a later link to the same widget works.
  useEffect(() => {
    if (!widgetRequest || widgetRequest !== seenWidget) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('widget');
    window.history.replaceState(window.history.state, '', url);
  }, [seenWidget, widgetRequest]);

  const pageCount = document?.pages.length ?? 0;
  const pageTitle = useMemo(() => (page ? (page.component ? `Component ${page.name}` : `${page.name} · ${page.route}`) : ''), [page]);

  if (view.isPending) return <p className="p-6 text-sm text-muted-foreground">Reading the Flutter project…</p>;
  if (view.error && !document && /pubspec\.yaml/.test(view.error.message)) return <MissingProject message={view.error.message} onRetry={() => void view.refetch()} />;
  if (view.error && !document) {
    return (
      <section className="grid flex-1 place-content-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold">Flutter Builder</h1>
        <p role="alert" className="max-w-md text-sm text-destructive">{view.error.message}</p>
        <Button type="button" variant="outline" className="mx-auto" onClick={() => void view.refetch()}>Try again</Button>
      </section>
    );
  }
  if (!document || !page) {
    return (
      <section className="grid flex-1 place-content-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold">Flutter Builder</h1>
        <p className="max-w-md text-sm text-muted-foreground">Build screens visually and generate real Flutter code into lib/vibeforge. Your existing code stays untouched.</p>
        <form className="mx-auto flex w-80 gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); if (appName.trim()) create.mutate(appName.trim()); }}>
          <input className={inputStyle} aria-label="App name" value={appName} maxLength={128} onChange={(event) => setAppName(event.target.value)} />
          <Button type="submit" disabled={busy || !appName.trim()}>Create app</Button>
        </form>
        {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
      </section>
    );
  }

  // Context menu for the widget tree and the preview; right-click first selects the widget under the pointer.
  const mod = typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+';
  const target = selectedId !== page.rootId ? selectedId : undefined;
  const pasteLabel = clipboard ? `Paste ${widgetDef(clipboard.widgets[clipboard.rootId]?.type ?? '')?.label ?? ''}`.trim() : 'Paste';
  const menuEntries: MenuEntry[] = target ? [
    { kind: 'submenu', label: 'Wrap with', disabled: busy, items: wrapOptions(document, target).map((type) => ({ label: widgetDef(type)?.label ?? type, onSelect: () => wrap(target, type) })) },
    { kind: 'item', label: 'Wrap with…', shortcut: `${mod}B`, disabled: busy, onSelect: () => setWrapping(target) },
    { kind: 'item', label: 'Unwrap', disabled: busy || !canUnwrap(document, target), onSelect: () => unwrap(target) },
    { kind: 'item', label: 'Convert to component…', disabled: busy || Boolean(widgetDef(document.widgets[target]?.type ?? '')?.parents) || document.widgets[target]?.type === 'ComponentInstance', onSelect: () => setExtracting(target) },
    { kind: 'item', label: 'Preview in Flutter', disabled: busy, onSelect: () => widgetPreview.mutate({ document, id: target }) },
    { kind: 'separator' },
    { kind: 'item', label: 'Copy', shortcut: `${mod}C`, onSelect: () => copy(target) },
    { kind: 'item', label: 'Cut', shortcut: `${mod}X`, disabled: busy, onSelect: () => { if (copy(target)) remove(target); } },
    { kind: 'item', label: pasteLabel, shortcut: `${mod}V`, disabled: busy || !clipboard, onSelect: paste },
    { kind: 'item', label: 'Duplicate', shortcut: `${mod}D`, disabled: busy, onSelect: () => duplicate(target) },
    { kind: 'separator' },
    { kind: 'item', label: 'Move up', disabled: busy, onSelect: () => move(target, -1) },
    { kind: 'item', label: 'Move down', disabled: busy, onSelect: () => move(target, 1) },
    { kind: 'item', label: 'Delete', shortcut: '⌫', disabled: busy, onSelect: () => remove(target) },
  ] : [{ kind: 'item', label: pasteLabel, shortcut: `${mod}V`, disabled: busy || !clipboard, onSelect: paste }];
  const selectUnderPointer = (event: React.MouseEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-widget-row], [data-widget-id]');
    const id = element?.dataset.widgetRow ?? element?.dataset.widgetId;
    if (id && document.widgets[id]) setSelected(id);
  };
  const wrapTarget = wrapping && document.widgets[wrapping] ? wrapping : undefined;
  const items = selectedId ? itemsAround(document, selectedId) : [];
  const selectedComponent = selectedId ? componentOf(document, document.widgets[selectedId]) : undefined;
  // While a test records, a click on the canvas is a step, and the canvas follows the app to the next page.
  const pick = (id: string) => {
    const test = recording && document.tests?.find((entry) => entry.id === recording.test);
    if (!test) { setSelected(id); return; }
    if (busy) return;
    const recorded = recordStep(document, page, id, recording.check);
    if (!recorded) { setNotice('Click a widget on the page, not the page itself.'); return; }
    apply([{ type: 'setTest', test: { ...test, steps: [...test.steps, recorded.step] } }], () => { if (recorded.page) { setPageId(recorded.page); setSelected(undefined); } });
  };
  const goTo = (target: string, widgetId: string) => { setPageId(target); setSelected(widgetId); };
  const openOwner = (id: string) => { setPageId(id); setSelected(undefined); };

  const selectedWidget = selectedId ? document.widgets[selectedId] : undefined;
  const selectedDef = selectedWidget ? widgetDef(selectedWidget.type) : undefined;
  const pageRoot = selectedId === page.rootId;
  const hasQuery = Boolean(selectedId && !pageRoot && selectedWidget && repeatableTypes.includes(selectedWidget.type));
  const tabs: { id: InspectorTab; label: string; icon: typeof Blocks }[] = [
    { id: 'properties', label: 'Properties', icon: Paintbrush },
    { id: 'actions', label: 'Actions', icon: MousePointerClick },
    ...(hasQuery ? [{ id: 'query' as const, label: 'Backend query', icon: Database }] : []),
  ];
  const tab = tabs.some((entry) => entry.id === inspectorTab) ? inspectorTab : 'properties';
  const railButton = (id: RailId | 'issues' | 'settings', label: string, Icon: typeof Blocks, badge?: number) => (
    <button key={id} type="button" data-reveal-tab={`rail-${id}`} aria-pressed={rail === id && sideOpen} aria-label={`${label} panel`} title={label} onClick={() => setRail(id)}
      className="relative grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary">
      <Icon className="size-[18px]" />
      {badge ? <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[9px] font-semibold text-white">{badge}</span> : null}
    </button>
  );
  const panel = (id: RailId | 'issues' | 'settings', title: string, children: React.ReactNode, actions?: React.ReactNode) => (
    <div data-reveal-panel={`rail-${id}`} hidden={rail !== id} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </div>
  );
  const commandRun = (run: () => void) => { setCommands(false); run(); };
  const status = save.isPending ? 'Saving…' : codegen.isPending ? 'Generating…' : dependency.isPending ? 'Adding package…' : 'Saved';
  const editorBar = (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Undo" title={`Undo (${mod}Z)`} disabled={busy || !history?.canUndo} onClick={() => runHistory('undo')}><Undo2 className="size-4" /></Button>
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Redo" title={`Redo (${mod}⇧Z)`} disabled={busy || !history?.canRedo} onClick={() => runHistory('redo')}><Redo2 className="size-4" /></Button>
      <button type="button" className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-[13px] hover:bg-muted" title="Pages" onClick={() => setRail('pages')}>
        <span className="truncate font-medium">{page.component ? `Component ${page.name}` : page.name}</span>
        {!page.component && <span className="truncate font-mono text-[11px] text-muted-foreground">{page.route}</span>}
        <Link2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      <span className="sr-only">{document.appName} · {pageTitle}</span>
      <div className="flex min-w-9 flex-1 justify-center">
        <button type="button" onClick={() => setCommands(true)} aria-label="Search or run a command" aria-keyshortcuts="Meta+K"
          className="flex h-8 w-full min-w-9 max-w-sm items-center gap-2 overflow-hidden rounded-md border border-border bg-background px-2.5 text-[13px] text-muted-foreground hover:border-primary/50">
          <Search className="size-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate text-left">Search or run a command…</span><kbd className="shrink-0 font-sans text-[11px] max-[1180px]:hidden">{mod}K</kbd>
        </button>
      </div>
      <Button variant="ghost" size="icon-sm" type="button" disabled={busy} title="Generate Dart into lib/vibeforge" onClick={() => codegen.mutate({ document })}><Code2 className="size-4" /><span className="sr-only">Generate Dart</span></Button>
      <Button variant="ghost" size="icon-sm" type="button" disabled={busy} title="Review Dart changes before writing" onClick={() => review.mutate(document)}><FileDiff className="size-4" /><span className="sr-only">Review Dart changes</span></Button>
      <Button variant="ghost" size="icon-sm" type="button" disabled={busy} title="Use as app entry: replace lib/main.dart so the app starts with these pages. The current file is backed up."
        onClick={() => entry.mutate()}><FileCode2 className="size-4" /><span className="sr-only">Use as app entry</span></Button>
      <Button size="sm" type="button" className="gap-1.5" title="Run the app in the built-in Flutter Web preview" onClick={onRun}><Play className="size-3.5 fill-current" />Run</Button>
      <span className="w-16 shrink-0 whitespace-nowrap text-right text-[11px] text-muted-foreground @max-[60rem]/header:sr-only" aria-live="polite">{status}</span>
    </div>
  );

  return (
    <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${drag?.active ? 'cursor-grabbing select-none' : ''}`}
      onClickCapture={(event) => { if (suppressClick.current) { event.stopPropagation(); event.preventDefault(); } }}>
      {headerSlot && createPortal(editorBar, headerSlot)}
      {(error || notice) && (
        <div role="alert" className={`border-b border-border px-3 py-2 text-sm ${error ? 'text-destructive' : 'text-foreground'}`}>
          {error?.message ?? notice}
          {error && <Button size="sm" variant="outline" type="button" className="ml-3" onClick={() => { save.reset(); codegen.reset(); entry.reset(); dependency.reset(); void view.refetch(); }}>Reload</Button>}
        </div>
      )}
      {stateManagementDetection?.conflict && (
        <div role="alert" className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
          Existing Flutter source uses {stateManagementLabels[stateManagementDetection.conflict.detected]}, but this Builder document selects {stateManagementLabels[stateManagementDetection.conflict.document]}. No migration was applied; choose explicitly in the State panel and review the generated diff.
        </div>
      )}
      {!stateManagementDetection?.conflict && stateManagementDetection?.candidates?.length && !stateManagementDetection.detected && (
        <div role="status" className="border-b border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Existing pubspec.yaml declares possible state-management packages: {stateManagementDetection.candidates.map((manager) => stateManagementLabels[manager]).join(', ')}. Source was not changed; select the intended adapter explicitly in the State panel.
        </div>
      )}
      <div ref={panelRow} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <nav aria-label="Builder sections" hidden={fullscreen} className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-card py-2">
          {railItems.map((item) => railButton(item.id, item.label, item.icon))}
          <span className="my-1 h-px w-6 bg-border" aria-hidden />
          {railButton('issues', 'Issues', Bug, issues.length)}
          <span className="flex-1" />
          <button type="button" aria-label="Devices and SDK" title="Devices, emulators and Flutter SDK" onClick={onDevices}
            className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><Smartphone className="size-[18px]" /></button>
          {railButton('settings', 'Project settings', Settings2)}
          {([['left', sideOpen, 'side panel', PanelLeft], ['right', propertiesOpen, 'properties', PanelRight]] as const).map(([side, open, name, Icon]) => (
            <button key={side} type="button" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} ${name}`} title={`${open ? 'Hide' : 'Show'} ${name}`} onClick={() => showPanel(side, !open)}
              className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><Icon className="size-[18px]" /></button>
          ))}
        </nav>
        <aside aria-label="Pages and widgets" hidden={fullscreen || !sideOpen} style={{ width: sideWidth }} className="relative flex min-w-52 shrink-0 flex-col border-r border-border bg-card">
          <SideResizer width={sideWidth} onChange={setSideWidth} limits={builderSideLimits} />
          {panel('widgets', 'Widget palette', (
            <Palette disabled={busy} onAdd={addWidget} components={(document.components ?? []).filter((component) => component.id !== page.id)}
              slots={document.components?.find((component) => component.id === page.id)?.slots}
              builders={document.components?.find((component) => component.id === page.id)?.builders?.map((builder) => builder.name)}
              onDragStart={(type, event, props) => startDrag({ widgetType: type, newId: newId(), ...(props ? { props } : {}) }, event)} />
          ), <span className="truncate text-[11px] text-muted-foreground">Into {selectedDef?.label ?? 'page'}</span>)}
          {panel('pages', 'Pages', (
            <section aria-label="Pages" className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
              <Button type="button" variant="outline" size="sm" className="w-full gap-1.5" onClick={() => setStoryboardOpen(true)}><Workflow className="size-3.5" />Storyboard</Button>
              <ul className="space-y-0.5">{document.pages.map((candidate) => (
                <li key={candidate.id}>
                  <button type="button" aria-pressed={candidate.id === page.id && !page.component} className="flex h-9 w-full items-center gap-2 truncate rounded-md px-2 text-left text-[13px] hover:bg-muted aria-pressed:bg-primary/15"
                    onClick={() => openOwner(candidate.id)}>
                    <Smartphone aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{candidate.name}</span>
                    {candidate.id === document.startPageId && <Star className="size-3 shrink-0 fill-current text-amber-400" aria-label="Start page" />}
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">{candidate.route}</span>
                  </button>
                </li>
              ))}</ul>
              <form className="flex gap-1 px-1" onSubmit={(event: FormEvent) => {
                event.preventDefault();
                const name = newPage.trim();
                if (!name) return;
                const id = newId();
                apply([{ type: 'addPage', id, rootId: newId(), name, route: routeFor(name) }], () => { setNewPage(''); setPageId(id); setSelected(undefined); });
              }}>
                <input className={inputStyle} placeholder="New page" aria-label="New page name" value={newPage} maxLength={128} onChange={(event) => setNewPage(event.target.value)} />
                <Button type="submit" variant="outline" size="icon-sm" aria-label="Add page" disabled={busy || !newPage.trim()}><Plus className="size-4" /></Button>
              </form>
              <DesignImport projectPath={projectPath} document={document} busy={busy} newId={newId} apply={apply}
                onDone={(id) => { setPageId(id); setSelected(undefined); }} />
            </section>
          ))}
          {panel('components', 'Components', <div className="min-h-0 flex-1 overflow-y-auto p-2"><ComponentsPanel document={document} current={page.component ? page.id : undefined} busy={busy} apply={apply} onOpen={openOwner} /><CustomWidgetsPanel projectPath={projectPath} document={document} selectedId={selectedId} busy={busy} apply={apply} onPlaced={setSelected} /><CustomActionsPanel projectPath={projectPath} document={document} busy={busy} apply={apply} /><CustomFunctionsPanel projectPath={projectPath} document={document} busy={busy} apply={apply} /></div>)}
          {panel('tree', 'Widget tree', (
            <DesignMenu label="Widget actions" entries={menuEntries}>
              <div className="flex min-h-0 flex-1 flex-col" onContextMenuCapture={selectUnderPointer}>
                <WidgetTree document={document} page={page} selected={selectedId} busy={busy} hint={hint} issues={issueIds} onSelect={setSelected} onMove={move} onRemove={remove} onDuplicate={duplicate}
                  onDragStart={(id, event) => startDrag({ id }, event)} onAddChild={(id) => { setSelected(id); paletteSearch(); }} />
              </div>
            </DesignMenu>
          ))}
          {panel('state', 'App and page state', <div className="min-h-0 flex-1 overflow-y-auto p-2"><StatePanel document={document} page={page} busy={busy} apply={(operations) => apply(operations)} /></div>)}
          {panel('actions', 'Action blocks', <div className="min-h-0 flex-1 overflow-y-auto p-2"><ActionBlocksPanel document={document} page={page} busy={busy} apply={(operations) => apply(operations)} /></div>)}
          {panel('api', 'API calls', <div className="min-h-0 flex-1 overflow-y-auto p-2"><ApiPanel document={document} busy={busy} apply={apply} /></div>)}
          {panel('theme', 'Theme and breakpoints', <div className="min-h-0 flex-1 overflow-y-auto"><ThemePanel projectPath={projectPath} document={document} busy={busy} apply={apply} /><BreakpointsPanel document={document} busy={busy} onChange={(breakpoints) => apply([{ type: 'setBreakpoints', breakpoints }])} /></div>)}
          {panel('tests', 'App tests', (
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              <TestsPanel projectPath={projectPath} document={document} busy={busy} apply={apply} recording={recording}
                onRecord={(next) => { setRecording(next); const test = next && document.tests?.find((entry) => entry.id === next.test); if (test) { setPageId(pageAfter(document, test)); setSelected(undefined); } }}
                onGenerate={async () => { const result = await codegen.mutateAsync({ document }); return !result.conflicts.length && !result.missingDependencies?.length; }} />
            </div>
          ))}
          {panel('issues', 'Issues', <div className="min-h-0 flex-1 overflow-y-auto p-2"><IssuesPanel document={document} issues={issues} onGo={goTo}><CodeProblems projectPath={projectPath} document={document} onGo={goTo} /></IssuesPanel></div>)}
          {panel('settings', 'Project settings', (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-xs text-muted-foreground">
              <form key={document.appName} className="grid gap-1.5" onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                const name = String(new FormData(event.currentTarget).get('appName') ?? '').trim();
                if (name && name !== document.appName) apply([{ type: 'renameApp', name }]);
              }}>
                <label className="grid gap-1">Application name<input name="appName" aria-label="Application name" className={inputStyle} defaultValue={document.appName} maxLength={128} /></label>
                <Button type="submit" size="xs" variant="outline" className="justify-self-start" disabled={busy}>Rename</Button>
              </form>
              <PlatformSettings projectPath={projectPath} needsNetwork={needsNetwork(document)} busy={busy} />
              <div className="space-y-1.5">
                <p className="font-medium text-foreground">Generated code</p>
                <p>The Builder writes Dart into <code className="font-mono">lib/vibeforge</code>. Your edits in those files are kept: they are merged with later changes, and you choose where both changed the same lines.</p>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => codegen.mutate({ document })}><Code2 className="size-3" />Generate now</Button>
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => entry.mutate()}><FileCode2 className="size-3" />Make it the app entry</Button>
                  <Button type="button" size="xs" variant="outline" onClick={() => setBuilding(true)}><Hammer className="size-3" />Build release…</Button>
                  <Button type="button" size="xs" variant="outline" onClick={() => setGitOpen(true)}><GitCommitHorizontal className="size-3" />Commit to Git…</Button>
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setRenaming(true)}><TextCursorInput className="size-3" />Rename with references…</Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="font-medium text-foreground">Environments</p>
                <p>{document.environments ? `Generated for ${document.environments.find((entry) => entry.id === document.activeEnvironment)?.name}. A release build can use another one.` : 'Give development and staging their own server address and other values.'}</p>
                <Button type="button" size="xs" variant="outline" onClick={() => setEnvironmentsOpen(true)}><SlidersHorizontal className="size-3" />Environments…</Button>
              </div>
              <div className="space-y-1.5">
                <p className="font-medium text-foreground">Versions and branches</p>
                <p>Keep a version to come back to, try a change on a branch, and merge it after a review.</p>
                <Button type="button" size="xs" variant="outline" onClick={() => setVersionsOpen(true)}><GitBranch className="size-3" />Versions and branches…</Button>
              </div>
              <div className="space-y-1.5">
                <p className="font-medium text-foreground">Flutter SDK and devices</p>
                <p>Choose the SDK, check flutter doctor, and start emulators, simulators or attached devices.</p>
                <Button type="button" size="xs" variant="outline" onClick={onDevices}><Smartphone className="size-3" />Open Devices and SDK</Button>
              </div>
              <LanguagesPanel document={document} busy={busy} shown={language} onShow={setLanguage} apply={apply} />
              <PackagesPanel projectPath={projectPath} document={document} busy={busy} />
            </div>
          ))}
        </aside>
        <DesignMenu label="Widget actions" entries={menuEntries}>
          <div style={{ minWidth: canvasFits ? panelWidths.canvas : 0 }} className="flex min-h-0 flex-[1_1_18rem]" onContextMenuCapture={selectUnderPointer}>
            <DeviceCanvas document={document} page={page} selected={selectedId} fullscreen={fullscreen} onFullscreen={setFullscreen}>
              {(canvas) => <LayoutPreview document={shownDocument!} page={page} selected={selectedId} hint={hint} issues={issueIds} onSelect={pick} viewport={canvas.viewport} insets={canvas.insets} keyboard={canvas.keyboard} assets={assetImages.data} />}
            </DeviceCanvas>
          </div>
        </DesignMenu>
        {gitOpen && <GitExportDialog projectPath={projectPath} appName={document.appName} onClose={() => setGitOpen(false)} />}
        {environmentsOpen && <EnvironmentsDialog projectPath={projectPath} document={document} apply={apply} onClose={() => setEnvironmentsOpen(false)} />}
        {versionsOpen && (
          <VersionsDialog projectPath={projectPath} document={document} assets={assetImages.data} onView={(next) => { setView(next); setNotice(''); }} onClose={() => setVersionsOpen(false)} />
        )}
        {building && <ReleaseBuild projectPath={projectPath} document={document} onClose={() => setBuilding(false)} />}
        {extracting && document.widgets[extracting] && (
          <ExtractComponentDialog label={widgetDef(document.widgets[extracting].type)?.label ?? 'The widget'} busy={busy}
            onSubmit={(name) => extract(extracting, name)} onClose={() => setExtracting(undefined)} />
        )}
        <CommandDialog open={Boolean(wrapTarget)} onOpenChange={(open) => { if (!open) setWrapping(undefined); }} title="Wrap with" description="Choose a widget to wrap the selection in.">
          <CommandInput placeholder="Wrap with…" aria-label="Wrap with" />
          <CommandList>
            <CommandEmpty>No widget can wrap this one here.</CommandEmpty>
            {wrapTarget && wrapOptions(document, wrapTarget).map((type) => (
              <CommandItem key={type} value={`${widgetDef(type)?.label} ${type}`} onSelect={() => { setWrapping(undefined); wrap(wrapTarget, type); }}>
                {widgetDef(type)?.label ?? type}
              </CommandItem>
            ))}
          </CommandList>
        </CommandDialog>
        <CommandDialog open={commands} onOpenChange={setCommands} title="Search or run a command" description="Go to a page or panel, add a widget, or run a Builder command.">
          <CommandInput placeholder="Search pages, widgets and commands…" aria-label="Builder command" />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup heading="Pages">
              {document.pages.map((candidate) => <CommandItem key={candidate.id} value={`page ${candidate.name} ${candidate.route}`} onSelect={() => commandRun(() => openOwner(candidate.id))}><Smartphone />Go to {candidate.name}<span className="ml-auto font-mono text-xs text-muted-foreground">{candidate.route}</span></CommandItem>)}
              {(document.components ?? []).map((candidate) => <CommandItem key={candidate.id} value={`component ${candidate.name}`} onSelect={() => commandRun(() => openOwner(candidate.id))}><Component />Edit component {candidate.name}</CommandItem>)}
            </CommandGroup>
            <CommandGroup heading="Commands">
              <CommandItem value="preview selected widget flutter component" disabled={busy || !selectedId} onSelect={() => commandRun(() => widgetPreview.mutate({ document, id: selectedId! }))}><Eye />Preview the selected widget in Flutter</CommandItem>
              <CommandItem value="rename refactor references page component variable type" disabled={busy} onSelect={() => commandRun(() => setRenaming(true))}><TextCursorInput />Rename with references…</CommandItem>
              <CommandItem value="build release app artifact" onSelect={() => commandRun(() => setBuilding(true))}><Hammer />Build release…</CommandItem>
              <CommandItem value="run web preview" onSelect={() => commandRun(onRun)}><Play />Run in Flutter Web preview</CommandItem>
              <CommandItem value="generate dart code" disabled={busy} onSelect={() => commandRun(() => codegen.mutate({ document }))}><Code2 />Generate Dart</CommandItem>
              <CommandItem value="storyboard pages connections" onSelect={() => commandRun(() => setStoryboardOpen(true))}><Workflow />Open storyboard</CommandItem>
              <CommandItem value="review dart changes diff" disabled={busy} onSelect={() => commandRun(() => review.mutate(document))}><FileDiff />Review Dart changes</CommandItem>
              <CommandItem value="versions branches history restore merge save version" onSelect={() => commandRun(() => setVersionsOpen(true))}><GitBranch />Versions and branches…</CommandItem>
              <CommandItem value="commit generated app git export diff revert" onSelect={() => commandRun(() => setGitOpen(true))}><GitCommitHorizontal />Commit the generated app to Git…</CommandItem>
              <CommandItem value="environments development staging production values" onSelect={() => commandRun(() => setEnvironmentsOpen(true))}><SlidersHorizontal />Environments…</CommandItem>
              <CommandItem value="undo last generation rollback dart" disabled={busy} onSelect={() => commandRun(() => undoCodegen.mutate())}><Undo2 />Undo last generation</CommandItem>
              <CommandItem value="use as app entry main.dart" disabled={busy} onSelect={() => commandRun(() => entry.mutate())}><FileCode2 />Use as app entry</CommandItem>
              <CommandItem value="devices sdk emulator simulator doctor" onSelect={() => commandRun(onDevices)}><Smartphone />Open Devices and SDK</CommandItem>
              <CommandItem value="undo" disabled={busy || !history?.canUndo} onSelect={() => commandRun(() => runHistory('undo'))}><Undo2 />Undo</CommandItem>
              <CommandItem value="redo" disabled={busy || !history?.canRedo} onSelect={() => commandRun(() => runHistory('redo'))}><Redo2 />Redo</CommandItem>
              <CommandItem value="toggle side panel" onSelect={() => commandRun(() => { setFullscreen(false); showPanel('left', !sideOpen); })}><PanelLeft />{sideOpen ? 'Hide side panel' : 'Show side panel'}</CommandItem>
              <CommandItem value="toggle properties" onSelect={() => commandRun(() => { setFullscreen(false); showPanel('right', !propertiesOpen); })}><PanelRight />{propertiesOpen ? 'Hide properties' : 'Show properties'}</CommandItem>
              <CommandItem value="full screen canvas" onSelect={() => commandRun(() => setFullscreen(!fullscreen))}><Maximize2 />{fullscreen ? 'Exit full screen canvas' : 'Full screen canvas'}</CommandItem>
            </CommandGroup>
            <CommandGroup heading="Panels">
              {[...railItems, { id: 'issues' as const, label: 'Issues', icon: Bug }, { id: 'settings' as const, label: 'Project settings', icon: Settings2 }].map(({ id, label, icon: Icon }) => (
                <CommandItem key={id} value={`panel ${label}`} onSelect={() => commandRun(() => { setFullscreen(false); setRail(id); })}><Icon />Show {label}</CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Add widget">
              {registry.filter((def) => def.category !== 'Page' && def.category !== 'Component' && !def.slot).map((def) => (
                <CommandItem key={def.type} value={`add ${def.label} ${def.type}`} disabled={busy} onSelect={() => commandRun(() => addWidget(def.type))}><WidgetIcon type={def.type} />Add {def.label}</CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </CommandDialog>
        <aside aria-label="Properties" hidden={fullscreen || !propertiesOpen} className="relative flex w-[20rem] min-w-60 shrink flex-col overflow-x-hidden border-l border-border bg-card">
          <div className="shrink-0 space-y-2 border-b border-border p-3">
            <div className="flex items-center gap-2">
              <WidgetIcon type={selectedWidget?.type ?? 'Scaffold'} className="size-4 text-primary" />
              <span className="text-[13px] font-semibold">{pageRoot ? (page.component ? 'Component' : 'Page') : selectedDef?.label}</span>
              <span className="ml-auto font-mono text-[10px] text-muted-foreground" title="Generated widget key">key: vf:{selectedId?.slice(0, 8)}</span>
            </div>
            {selectedId && !pageRoot && selectedWidget && (
              <div className="flex items-center gap-1">
                <input key={`${selectedId}:${selectedWidget.name ?? ''}`} aria-label="Widget name" placeholder={selectedDef?.label.replace(/[^A-Za-z0-9]/g, '') ?? 'Name'} defaultValue={selectedWidget.name ?? ''} maxLength={64}
                  className={`${inputStyle} font-medium`} disabled={busy}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = selectedWidget.name ?? ''; event.currentTarget.blur(); } }}
                  onBlur={(event) => { const name = event.currentTarget.value.trim(); if (name !== (selectedWidget.name ?? '')) apply([{ type: 'renameWidget', id: selectedId, name }]); }} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Preview selected widget in Flutter" title="Preview in Flutter: run only this widget in the web preview" disabled={busy} onClick={() => widgetPreview.mutate({ document, id: selectedId })}><Eye className="size-4" /></Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Duplicate selected widget" title={`Duplicate (${mod}D)`} disabled={busy} onClick={() => duplicate(selectedId)}><Copy className="size-4" /></Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Delete selected widget" title="Delete (⌫)" disabled={busy} onClick={() => remove(selectedId)}><Trash2 className="size-4" /></Button>
              </div>
            )}
            {selectedDef && !pageRoot && <p className="text-[11px] leading-snug text-muted-foreground">{selectedDef.description}</p>}
            {selectedId && <OpenSource key={`${selectedId}:${document.revision}`} projectPath={projectPath} document={document} id={selectedId} label={pageRoot ? 'page' : selectedDef?.label ?? 'widget'} busy={busy} onGenerate={() => codegen.mutate({ document })} />}
            <div role="tablist" aria-label="Inspector" className="grid grid-flow-col gap-1 rounded-lg bg-muted/50 p-1">
              {tabs.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" role="tab" data-reveal-tab={`inspector-${id}`} aria-selected={tab === id} aria-controls={`inspector-${id}`} title={label} onClick={() => setInspectorTab(id)}
                  className="flex h-7 items-center justify-center gap-1.5 rounded-md text-[12px] text-muted-foreground hover:text-foreground aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm">
                  <Icon className="size-3.5" /><span className="truncate">{label}</span>
                </button>
              ))}
            </div>
            {tab === 'properties' && (
              <label className="flex h-8 items-center gap-2 rounded-md border border-border bg-background px-2 focus-within:border-primary">
                <Search aria-hidden className="size-3.5 text-muted-foreground" />
                <input aria-label="Search properties" placeholder="Search properties…" value={propertyFilter} onChange={(event) => setPropertyFilter(event.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
              </label>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div id="inspector-properties" role="tabpanel" data-reveal-panel="inspector-properties" hidden={tab !== 'properties'}>
              {pageRoot && page.component && (
                <ComponentProperties key={`${page.id}:${document.revision}`} document={document} component={page} busy={busy} apply={apply} onDeleted={() => openOwner('')} />
              )}
              {pageRoot && page.component && document.components?.find((component) => component.id === page.id) && (
                <>
                <ComponentCallbacks document={document} key={`callbacks:${page.id}:${document.revision}`} component={document.components.find((component) => component.id === page.id)!} busy={busy} apply={(operations) => apply(operations)} />
                <ComponentCallbacks document={document} key={`builders:${page.id}:${document.revision}`} kind="builder" component={document.components.find((component) => component.id === page.id)!} busy={busy} apply={(operations) => apply(operations)} />
                <ComponentSlots key={`slots:${page.id}:${document.revision}`} component={document.components.find((component) => component.id === page.id)!} busy={busy} apply={(operations) => apply(operations)} />
                </>
              )}
              {pageRoot && !page.component && (
                <>
                <div role="tablist" aria-label="Page properties" className="grid grid-cols-3 gap-1 border-b border-border/70 p-2">
                  {(['parameters', 'route', 'imports'] as const).map((panel) => (
                    <button key={panel} type="button" role="tab" aria-selected={pagePropertiesPanel === panel} aria-controls={`page-${panel}`} onClick={() => setPagePropertiesPanel(panel)}
                      className="rounded-md px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-muted aria-selected:bg-primary/15 aria-selected:text-foreground">
                      {panel === 'parameters' ? 'Page Parameters' : panel === 'route' ? 'Route Settings' : 'Page Imports'}
                    </button>
                  ))}
                </div>
                {pagePropertiesPanel === 'parameters' && <div id="page-parameters"><PageParametersPanel document={document} page={page} busy={busy} apply={apply} /></div>}
                {pagePropertiesPanel === 'imports' && <div id="page-imports"><PageImportsPanel page={page} imports={pageImports} /></div>}
                {pagePropertiesPanel === 'route' && <form key={`${page.id}:${document.revision}`} id="page-route" aria-label="Route settings" className="space-y-2 border-b border-border/70 p-3" onSubmit={(event: FormEvent<HTMLFormElement>) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  apply([{ type: 'updatePage', id: page.id, name: String(data.get('name')).trim(), route: String(data.get('route')).trim() }]);
                }}>
                  <p className="text-[13px] font-semibold">Route settings</p>
                  <label className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground">Page name<input name="name" className={inputStyle} defaultValue={page.name} maxLength={128} /></label>
                  <label className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-2 text-xs text-muted-foreground">Route<input name="route" className={`${inputStyle} font-mono`} defaultValue={page.route} maxLength={256} /></label>
                  <div className="flex flex-wrap gap-1">
                    <Button type="submit" size="xs" variant="outline" disabled={busy}>Save page</Button>
                    <Button type="button" size="xs" variant="ghost" disabled={busy || document.startPageId === page.id} onClick={() => apply([{ type: 'setStartPage', id: page.id }])}>Make start page</Button>
                    <Button type="button" size="xs" variant="ghost" disabled={busy || pageCount === 1} aria-label="Delete page"
                      onClick={() => apply([{ type: 'removePage', id: page.id }], () => { setPageId(''); setSelected(undefined); })}><Trash2 className="size-3" />Delete</Button>
                  </div>
                </form>}
                </>
              )}
              {pageRoot && !page.component && <NavBarSettings key={`navbar:${page.id}:${document.revision}`} document={document} page={page} busy={busy} apply={(operations) => apply(operations)} />}
              {selectedId && (
                <>
                  <ComponentArgsEditor key={`args:${selectedId}:${document.revision}`} document={document} page={page} widgetId={selectedId} busy={busy} items={items} onOpen={openOwner}
                    onChange={(param, value) => apply([{ type: 'setComponentArg', id: selectedId, param, value }])}
                    onChoose={(builder, component) => apply([{ type: 'setBuilderChoice', id: selectedId, builder, component }])} />
                  <WidgetInspector key={`${selectedId}:${document.revision}`} document={document} page={page} id={selectedId} busy={busy} filter={propertyFilter}
                    onChange={(props: Record<string, PropValue>) => apply([{ type: 'updateProps', id: selectedId, props }])}
                    onBind={(prop, ref) => apply([{ type: 'setBinding', id: selectedId, prop, ref }])}
                    onItemBind={(prop, binding) => apply([{ type: 'setItemBinding', id: selectedId, prop, binding }])}
                    onVisibility={(ref) => apply([{ type: 'setVisibility', id: selectedId, ref }])}
                    onHiddenOn={(sizes) => apply([{ type: 'setHiddenOn', id: selectedId, sizes }])}
                    onOpacity={(opacity) => apply([{ type: 'setOpacity', id: selectedId, opacity }])}
                    onTranslate={(prop, language, text) => apply([{ type: 'setTranslation', id: selectedId, prop, language, text }])}
                    onSemantics={(semantics) => apply([{ type: 'setSemantics', id: selectedId, semantics }])}
                    onAnimation={(animation) => apply([{ type: 'setAnimation', id: selectedId, animation }])}
                    onHeroTag={(tag) => apply([{ type: 'setHeroTag', id: selectedId, tag }])}
                    onChooseAsset={async (file) => {
                      const stored = await builderRequest<{ path: string }>({ action: 'putAsset', projectPath, mediaType: file.type, data: await fileBase64(file) });
                      return stored.path;
                    }}
                    onResponsive={(prop, values) => apply([{ type: 'setResponsive', id: selectedId, prop, values }])}
                    onConditional={(prop, cases) => apply([{ type: 'setConditional', id: selectedId, prop, cases }])}
                    onAddPage={() => apply([
                      { type: 'addWidget', id: newId(), widgetType: 'Container', parentId: selectedId },
                      { type: 'updateProps', id: selectedId, props: { activePage: document.widgets[selectedId].children.length } },
                    ])} />
                </>
              )}
            </div>
            <div id="inspector-actions" role="tabpanel" data-reveal-panel="inspector-actions" hidden={tab !== 'actions'} className="space-y-1">
              {pageRoot && !page.component && (
                <ActionsEditor key={`page-actions:${page.id}:${document.revision}`} document={document} page={page} triggers={pageTriggers} actions={page.actions ?? {}} busy={busy}
                  onChange={(trigger, actions) => apply([{ type: 'setPageActions', pageId: page.id, trigger, actions }])} />
              )}
              {selectedId && (
                <ActionsEditor key={`actions:${selectedId}:${document.revision}`} document={document} page={page} items={items}
                  triggers={selectedComponent ? instanceTriggers(selectedComponent) : widgetTriggers[document.widgets[selectedId].type] ?? []}
                  triggerOutputs={Object.fromEntries((selectedComponent?.callbacks ?? []).map((callback) => [callback.name, (callback.params ?? []).map((param) => ({ name: param.name, type: param.type }))]))}
                  actions={document.widgets[selectedId].actions ?? {}} busy={busy} onChange={(trigger, actions) => apply([{ type: 'setActions', id: selectedId, trigger, actions }])} />
              )}
              {!(pageRoot && !page.component) && selectedId && !(selectedComponent ? instanceTriggers(selectedComponent).length : (widgetTriggers[document.widgets[selectedId].type] ?? []).length) && (
                <p className="p-3 text-xs text-muted-foreground">{selectedDef?.label ?? 'This widget'} has no triggers. Select a button, a form field or another interactive widget to add actions.</p>
              )}
            </div>
            <div id="inspector-query" role="tabpanel" data-reveal-panel="inspector-query" hidden={tab !== 'query'}>
              {selectedId && hasQuery && (
                <>
                  <QueryEditor key={`query:${selectedId}:${document.revision}`} document={document} page={page} widgetId={selectedId} busy={busy} items={items}
                    onChange={(query) => apply([{ type: 'setQuery', id: selectedId, query }])} />
                  {!(document.api?.calls ?? []).length && !selectedWidget?.query && <p className="p-3 text-xs text-muted-foreground">Add an API call in the API calls panel, or a list field to a data type in State, then repeat this widget&apos;s child for each of its items.</p>}
                </>
              )}
            </div>
          </div>
          {report && <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-border p-3"><GenerateReport key={JSON.stringify(report.conflicts.map((c) => c.path))} result={report} busy={busy} onWrite={(overwrite, resolutions) => codegen.mutate({ document, overwrite, resolutions })} onAddDependency={(name) => dependency.mutate(name)} onUndo={() => undoCodegen.mutate()} /></div>}
          {storyboardOpen && <StoryboardDialog document={document} issues={issues} assets={assetImages.data} onClose={() => setStoryboardOpen(false)}
            onOpen={(owner, widget) => { setPageId(owner); setSelected(widget); setStoryboardOpen(false); }} />}
          {renaming && <RenameDialog projectPath={projectPath} document={document} busy={busy} onClose={() => setRenaming(false)}
            onRename={(operations, next, write) => apply(operations, () => { setRenaming(false); if (write) codegen.mutate({ document: next }); })} />}
          {plan && <ReviewChanges plan={plan} busy={busy} onClose={() => setPlan(undefined)} onWrite={() => codegen.mutate({ document }, { onSettled: () => setPlan(undefined) })} />}
        </aside>
      </div>
      <footer aria-label="Builder status" className="flex h-7 shrink-0 items-center gap-4 border-t border-border bg-card px-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><FolderOpen className="size-3" />{projectPath.split(/[/\\]/).filter(Boolean).at(-1)}</span>
        <span>{document.pages.length} {document.pages.length === 1 ? 'page' : 'pages'} · {Object.keys(document.widgets).length} widgets</span>
        <span className="flex items-center gap-1.5">{status === 'Saved' ? <CircleCheck className="size-3 text-emerald-500" /> : <LoaderCircle className="size-3 animate-spin" />}{status === 'Saved' ? 'Synced to .vibeforge/builder' : status}</span>
        <span className="flex-1" />
        <button type="button" onClick={() => { setFullscreen(false); setRail('issues'); }} className={`flex items-center gap-1 hover:text-foreground ${issues.length ? 'text-destructive' : ''}`}>
          {issues.length ? <CircleAlert className="size-3" /> : <CircleCheck className="size-3 text-emerald-500" />}{issues.length ? `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}` : 'No issues'}
        </button>
      </footer>
    </div>
  );
}

type Surface = 'build' | 'web' | 'devices';
const surfaces: { id: Surface; label: string; icon: typeof Blocks }[] = [
  { id: 'build', label: 'Build', icon: Blocks },
  { id: 'web', label: 'Web preview', icon: Eye },
  { id: 'devices', label: 'Devices & SDK', icon: Smartphone },
];
const surfaceFrom = (value: string | null): Surface => (value === 'web' || value === 'devices' ? value : 'build');
const dartName = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').replace(/_+$/, '').slice(0, 64);

/** Shown when no Flutter project is open: create one with the installed SDK, open a folder, reopen a recent one, or set up the SDK. */
function FlutterLauncher({ onSetup }: { onSetup: () => void }) {
  const openFolder = useUiStore((state) => state.openFolder);
  const recent = useUiStore((state) => state.recentFolders);
  const [name, setName] = useState('my_app');
  const [org, setOrg] = useState('com.example');
  const [platforms, setPlatforms] = useState<FlutterPlatform[]>(['android', 'ios', 'web']);
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: () => flutterRequest<{ path: string | null }>({ action: 'create-project', projectRoot: null, name: dartName(name), org: org.trim(), platforms }),
    onSuccess: ({ path }) => { if (path) openFolder({ path, name: path.split(/[/\\]/).filter(Boolean).at(-1) || path }); },
  });
  const choose = async () => {
    setError('');
    try {
      const chosen = await previewBridge()?.openFolder?.();
      if (chosen) openFolder({ path: chosen, name: chosen.split(/[/\\]/).filter(Boolean).at(-1) || chosen });
    } catch {
      setError('The project folder could not be opened.');
    }
  };
  const packageName = dartName(name);
  return (
    <section aria-label="Flutter projects" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-4xl gap-6 p-8 md:grid-cols-[1fr_18rem]">
        <form className="space-y-4 rounded-lg border border-border bg-card p-5" onSubmit={(event: FormEvent) => { event.preventDefault(); create.mutate(); }}>
          <div>
            <h1 className="text-lg font-semibold">Create a Flutter project</h1>
            <p className="mt-1 text-sm text-muted-foreground">Runs <code className="font-mono text-xs">flutter create</code> with your installed SDK in a folder you choose, then opens it here.</p>
          </div>
          <label className="block space-y-1 text-sm">
            <span>Project name</span>
            <input className={inputStyle} aria-label="Project name" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
            {packageName !== name && <span className="block text-xs text-muted-foreground">Package name: {packageName || '—'}</span>}
          </label>
          <label className="block space-y-1 text-sm">
            <span>Organization</span>
            <input className={inputStyle} aria-label="Organization" value={org} maxLength={128} onChange={(event) => setOrg(event.target.value)} />
          </label>
          <fieldset className="space-y-1 text-sm">
            <legend className="mb-1">Platforms</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">{flutterPlatforms.map((target) => (
              <label key={target} className="flex items-center gap-1.5">
                <input type="checkbox" checked={platforms.includes(target)}
                  onChange={(event) => setPlatforms(event.target.checked ? [...platforms, target] : platforms.filter((item) => item !== target))} />
                {platformLabels[target]}
              </label>
            ))}</div>
          </fieldset>
          {create.error && <p role="alert" className="whitespace-pre-wrap text-sm text-destructive">{create.error.message}</p>}
          <Button type="submit" disabled={create.isPending || !packageName || !platforms.length}><FolderPlus className="size-4" />{create.isPending ? 'Creating…' : 'Choose folder and create'}</Button>
        </form>
        <div className="space-y-4">
          <div className="space-y-2">
            <Button type="button" variant="outline" className="w-full justify-start" onClick={() => void choose()}><FolderOpen className="size-4" />Open Flutter project…</Button>
            <Button type="button" variant="outline" className="w-full justify-start" onClick={onSetup}><Stethoscope className="size-4" />Set up Flutter SDK and devices</Button>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <section aria-label="Recent projects" className="space-y-1">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent</h2>
            {recent.length ? <ul className="space-y-0.5">{recent.map((folder) => (
              <li key={folder.path}>
                <button type="button" title={folder.path} onClick={() => openFolder(folder)} className="w-full truncate rounded px-2 py-1.5 text-left text-sm hover:bg-muted">
                  {folder.name}<span className="block truncate text-xs text-muted-foreground">{folder.path}</span>
                </button>
              </li>
            ))}</ul> : <p className="px-2 text-sm text-muted-foreground">No recent projects.</p>}
          </section>
        </div>
      </div>
    </section>
  );
}
const platformLabels: Record<FlutterPlatform, string> = { android: 'Android', ios: 'iOS', web: 'Web', macos: 'macOS', windows: 'Windows', linux: 'Linux' };

function FlutterBuilderLauncherAgent() {
  useBuilderLauncherAgent();
  return null;
}

/** One Flutter destination: visual building, the real Flutter Web runtime, and SDK/device management. */
function FlutterStudio() {
  const bridge = useSyncExternalStore(subscribe, available, serverSnapshot);
  const folder = useUiStore((state) => state.openedFolder);
  const closeFolder = useUiStore((state) => state.closeFolder);
  const setImmersive = useUiStore((state) => state.setImmersive);
  const setAppNavigationOpen = useUiStore((state) => state.setAppNavigationOpen);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  // An open project is an immersive editor: the app navigation opens on request and the app status bar is hidden.
  const editing = Boolean(folder && bridge);
  useEffect(() => { setImmersive(editing); }, [editing, setImmersive]);
  useEffect(() => () => setImmersive(false), [setImmersive]);
  const params = useSearchParams();
  const [surface, setSurface] = useState<Surface>(() => surfaceFrom(params.get('surface')));
  // Surfaces stay mounted once visited, so a running preview or device check survives switching tabs.
  const [visited, setVisited] = useState<Set<Surface>>(() => new Set([surfaceFrom(params.get('surface'))]));
  const show = useCallback((next: Surface) => {
    setSurface(next);
    setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
    const url = new URL(window.location.href);
    if (next === 'build') url.searchParams.delete('surface'); else url.searchParams.set('surface', next);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, []);
  // A link or command to another surface while the studio is open switches to it.
  // A single widget to show in the web preview instead of the app.
  const [target, setTarget] = useState<PreviewTarget>();
  const requested = params.get('surface');
  const [seenRequest, setSeenRequest] = useState(requested);
  if (requested !== seenRequest) {
    setSeenRequest(requested);
    if (requested) {
      const next = surfaceFrom(requested);
      setSurface(next);
      setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
    }
  }
  if (!bridge) {
    return (
      <>
        <FlutterBuilderLauncherAgent />
        <section className="grid min-h-0 flex-1 place-content-center gap-3 p-6 text-center">
          <h1 className="text-lg font-semibold">Flutter Builder</h1>
          <p className="text-sm text-muted-foreground">Open the Flutter Builder in VibeForge Desktop.</p>
        </section>
      </>
    );
  }
  const surfaceIcons: Record<Surface, typeof Blocks> = { build: Blocks, web: Eye, devices: Smartphone };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!folder && <FlutterBuilderLauncherAgent />}
      <header className="@container/header flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-card px-2">
        {folder && <Button variant="ghost" size="icon-sm" type="button" aria-label="Show app navigation" title="Show app navigation" onClick={() => setAppNavigationOpen(true)}><Menu className="size-4" /></Button>}
        <Blocks className="mx-1 size-4 shrink-0 text-primary" aria-hidden />
        <h1 className="max-w-48 truncate text-[13px] font-semibold" title={folder?.path}>{folder?.name ?? 'Flutter Builder'}</h1>
        {folder && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" type="button" aria-label="Project menu" title="Project" />}><ChevronDown className="size-3.5" /></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48">
              <DropdownMenuItem onClick={() => closeFolder()}><FolderOpen />Switch project…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => show('devices')}><Smartphone />Devices and SDK</DropdownMenuItem>
              <DropdownMenuItem onClick={() => show('web')}><Eye />Web preview</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <div ref={setSlot} className={`flex min-w-0 flex-1 items-center ${surface === 'build' && folder ? '' : 'invisible'}`} />
        <div role="tablist" aria-label="Flutter Builder surfaces" className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted/50 p-0.5">
          {surfaces.map(({ id, label }) => {
            const Icon = surfaceIcons[id];
            return (
              <button key={id} type="button" role="tab" aria-selected={surface === id} aria-controls={`flutter-surface-${id}`} title={label} onClick={() => show(id)}
                className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted-foreground hover:text-foreground aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm">
                <Icon className="size-3.5 shrink-0" /><span className="whitespace-nowrap @max-[60rem]/header:sr-only">{label}</span>
              </button>
            );
          })}
        </div>
        {folder && <Button type="button" size="sm" variant="ghost" className="sr-only focus:not-sr-only" onClick={() => closeFolder()}>Switch project</Button>}
      </header>
      <div id="flutter-surface-build" role="tabpanel" aria-label="Build" hidden={surface !== 'build'} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {folder ? <ProjectBuilder key={folder.path} projectPath={folder.path} headerSlot={slot} widgetRequest={params.get('widget')} onRun={() => { setTarget(undefined); show('web'); }} onPreview={(entry, label) => { setTarget({ entry, label, id: Date.now() }); show('web'); }} onDevices={() => show('devices')} /> : <FlutterLauncher onSetup={() => show('devices')} />}
      </div>
      {visited.has('web') && (
        <div id="flutter-surface-web" role="tabpanel" aria-label="Web preview" hidden={surface !== 'web'} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <FlutterWebPreviewPanel key={folder?.path ?? ''} onOpenDevices={() => show('devices')} target={target} onWholeApp={() => setTarget(undefined)} />
        </div>
      )}
      {visited.has('devices') && (
        <div id="flutter-surface-devices" role="tabpanel" aria-label="Devices and SDK" hidden={surface !== 'devices'} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <FlutterDevicesPanel />
        </div>
      )}
    </div>
  );
}

export default function FlutterBuilderPage() {
  return <Suspense fallback={null}><FlutterStudio /></Suspense>;
}
