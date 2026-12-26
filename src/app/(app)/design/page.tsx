'use client';

import { applyDesign, fitText } from '@/features/design/text-fit';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Clock, Code2, Component, FileInput, FilePlus2, FolderOpen, Layers, LayoutTemplate, Menu, MessageCircle, Play, Plus, Redo2, SlidersHorizontal, Sparkles, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { designSideLimits, SideResizer, useSideWidth } from '@/components/layout/SideResizer';
import { useUiStore } from '@/stores/ui.store';
import { designEdit, designRequest, desktop, isLibraryPage, locationKey, locationLabel, type DesignLocation, type DesignNode, type DesignOperation, type DesignPatch, type DesignRef, type DesignTool, type DesignView, type BranchInfo, type DesignLibrary, type LibraryItem, type RecentDesign, type SharedStyle } from '@/features/design/client';
import { AlignBar, ColorInput, ExportSection, type ExportFormat, Inspector, NumberInput, SectionTitle, inputStyle, sectionStyle, type ComponentActions } from '@/features/design/Inspector';
import { AssetList, LayerTree, PageList } from '@/features/design/Panels';
import { DocumentList, RefreshDocuments } from '@/features/design/Home';
import { PanelResizer } from '@/features/design/PanelResizer';
import { exportScope, pageSlice } from '@/features/design/export-scope';
import { DesignMenu, type MenuEntry } from '@/features/design/DesignMenu';
import { useFigImport } from '@/features/design/fig-import/FigImport';
import { allTools, ToolFamily, toolFamilies } from '@/features/design/Toolbar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { alignCommands, availableCommands, booleanCommands, commandForKey, commandLabels, isAlign, isBoolean, isTextStep, planCommand, planMoveToPage, shortcutLabel, stepText, toolForKey, type DesignCommand, type Plan } from '@/lib/design-commands';
import { frameLayoutNotes } from '@/lib/design-layout-notes';
import type { Point } from '@/lib/design-geometry';
import { followEdit } from '@/lib/design-text-ranges';
import { copyProperties, pasteProperties, type CopiedProperties } from '@/lib/design-properties';
import { BatchRenameDialog } from '@/features/design/BatchRename';
import { anchorAt, CommentPins, type CommentAnchor } from '@/features/design/CommentPins';
import { ShortcutsDialog } from '@/features/design/ShortcutsDialog';
import { CommentsPanel, useComments, VersionHistoryDialog } from '@/features/design/Collaboration';
import { StylesPanel, type StyleActions } from '@/features/design/Fills';
import { QuickActions } from '@/features/design/QuickActions';
import { drawParent, matchingLayers, planAlign, planAutoLayout, planBoolean, planDuplicateMove, planFlatten, planFrameSelection, planGroup, planLayerDrop, planMask, planMove, planOutlineStroke, planSelection, planUngroup, planVariants, rangeInRows, selectAll, selectInverse, selectionRoots, siblingAfter, toggleInSelection, type SelectionPlan } from '@/lib/design-selection';
import { DevPanel, LayerExtras, PrototypePanel, VariablesPanel } from '@/features/design/Advanced';
import { LibrariesPanel } from '@/features/design/Libraries';
import { designTemplates, templateOperations, type DesignTemplate } from '@/lib/design-templates';
import { OpenFromLink, OpenRequests } from '@/features/design/OpenRequests';
import { AgentConsentPrompt, useDesignConsent } from '@/features/design/AgentConsent';
import { useDesignAgent } from '@/features/agent/tools/design';

/** Save bytes as a download named after the layer. */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const fileName = (node: DesignNode) => node.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Layer';

/** Export several layers one after another; layers with the same name get " 2", " 3" and so on. */
async function exportLayers(nodes: DesignNode[], layers: DesignNode[], scale: number, format: ExportFormat, images: ReadonlyMap<string, HTMLImageElement>, suffix: string): Promise<string | void> {
  const used = new Set<string>();
  const notes = new Set<string>();
  for (const layer of layers) {
    const base = fileName(layer);
    let name = base;
    for (let copy = 2; used.has(name.toLowerCase()); copy++) name = `${base} ${copy}`;
    used.add(name.toLowerCase());
    const note = await exportLayer(nodes, layer, scale, format, images, suffix, name);
    if (note) notes.add(note);
  }
  return [...notes].join(' ') || undefined;
}

/**
 * Export a layer: PNG and JPEG are rendered with the canvas painter; SVG and PDF keep shapes and text as vectors
 * and embed images. Returns a note on anything the format could not carry.
 */
async function exportLayer(nodes: DesignNode[], node: DesignNode, scale: number, format: ExportFormat, images: ReadonlyMap<string, HTMLImageElement>, suffix = '', name = fileName(node)): Promise<string | void> {
  const base = `${name}${suffix}`;
  nodes = exportScope(nodes, node);
  // An image that could not be loaded leaves its layer empty; say so instead of exporting a design that looks complete.
  const absent = nodes.filter((layer) => layer.assetId && layer.alpha > 0 && !images.has(layer.assetId)).length;
  const note = (omitted?: string) => [omitted, ...(absent ? [`${absent === 1 ? 'A layer is' : `${absent} layers are`} exported without ${absent === 1 ? 'its image' : 'their images'}, which ${absent === 1 ? 'is' : 'are'} missing.`] : [])].filter(Boolean).join(' ') || undefined;
  if (format === 'svg' || format === 'pdf') {
    const { exportPdf, exportSvg } = await import('@/features/design/vector-export');
    if (format === 'svg') {
      download(new Blob([exportSvg(nodes, node.id, images)], { type: 'image/svg+xml' }), `${base}.svg`);
      return note();
    }
    const { bytes, omitted } = await exportPdf(nodes, node.id, images);
    download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${base}.pdf`);
    return note(omitted.length ? `Not in the PDF: ${omitted.join(', ')}.` : undefined);
  }
  const { renderLayer } = await import('@/features/design/DesignCanvas');
  let canvas = renderLayer(nodes, node.id, scale, images);
  if (format === 'jpg') {
    // JPEG has no transparency: composite onto white, as the reference does.
    const flat = document.createElement('canvas');
    [flat.width, flat.height] = [canvas.width, canvas.height];
    const context = flat.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, flat.width, flat.height);
    context.drawImage(canvas, 0, 0);
    canvas = flat;
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', 0.92));
  if (!blob) throw new Error('The image could not be encoded.');
  download(blob, `${base}${scale === 1 || suffix ? '' : `@${scale}x`}.${format}`);
  return note();
}

const DesignCanvas = dynamic(() => import('@/features/design/DesignCanvas').then((module) => module.DesignCanvas), { ssr: false });
const BranchReviewDialog = dynamic(() => import('@/features/design/Branches').then((module) => module.BranchReviewDialog), { ssr: false });
const Presentation = dynamic(() => import('@/features/design/Presentation').then((module) => module.Presentation), { ssr: false });
const subscribe = () => () => {};
const available = () => Boolean(desktop()?.design);
const serverSnapshot = () => false;
const tools = allTools;
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const editable = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

type EditRequest = { previous: DesignView } & ({ operations: DesignOperation[] } | { history: 'undo' | 'redo' });

const propertySideLimits = { min: 208, max: 480, fallback: 240 };
type PendingImage = { sha256: string; mediaType: string; byteLength: number; name: string; width: number; height: number };
const ACTIVE_DESIGN_STORAGE_KEY = 'vibeforge-design-active';


/**
 * Design Studio works without a software project: new designs are drafts in the local design library,
 * any .vfdesign.json file opens through the Open dialog, Save As writes a copy anywhere, and Recent reopens them.
 * With a project open, its designs are one more source.
 */
function OpenProblem({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm text-destructive">
      <span className="min-w-0 flex-1">{message}</span>
      <Button size="sm" variant="outline" type="button" onClick={onDismiss}>Dismiss</Button>
    </div>
  );
}

function DesignWorkspace({ projectPath }: { projectPath?: string }) {
  const queryClient = useQueryClient();
  const sources = useMemo<DesignLocation[]>(() => (projectPath ? [{ kind: 'project', path: projectPath }, { kind: 'library' }] : [{ kind: 'library' }]), [projectPath]);
  // Keep new/imported designs independent from whichever code project happens
  // to be open in Workspace. Saving into a project remains an explicit choice.
  const [source, setSource] = useState<DesignLocation>(() => sources.find((item) => item.kind === 'library') ?? sources[0]);
  const [current, setCurrent] = useState<DesignRef | null>(null);
  const selectedDocument = current?.id ?? '';
  const [name, setName] = useState('');
  const [activePage, setActivePage] = useState('');
  // Ordered selection; the last entry is the primary layer.
  const [selection, setSelection] = useState<string[]>([]);
  const [sampling, setSampling] = useState(false);
  const [quickActions, setQuickActions] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const comments = useComments(current?.location, current?.id);
  const [showComments, setShowComments] = useState(true);
  const [showResolved, setShowResolved] = useState(false);
  const [openComment, setOpenComment] = useState<string>();
  const [commentDraft, setCommentDraft] = useState<CommentAnchor>();
  const [rulers, setRulers] = useState(false);
  const rowAnchor = useRef<string | undefined>(undefined);
  const setSelected = useCallback((id?: string) => setSelection(id ? [id] : []), []);
  const [renaming, setRenaming] = useState<string>();
  const [batchRenaming, setBatchRenaming] = useState(false);
  // Properties copied with Copy properties, ready to paste onto other layers.
  const [copiedProperties, setCopiedProperties] = useState<CopiedProperties>();
  const [notice, setNotice] = useState('');
  const [openProblem, setOpenProblem] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [tool, setTool] = useState<DesignTool>('select');
  const [panels, setPanels] = useState(true);
  const [leftTab, setLeftTab] = useState<'layers' | 'assets' | 'variables' | 'comments'>('layers');
  const [rightTab, setRightTab] = useState<'design' | 'prototype' | 'dev'>('design');
  const [presenting, setPresenting] = useState<string>();
  const [showGrids, setShowGrids] = useState(() => {
    if (typeof window === 'undefined') return true;
    try { return window.localStorage.getItem('vibeforge.design.show-layout-grids') !== 'false'; } catch { return true; }
  });
  const [wireframe, setWireframe] = useState(() => {
    if (typeof window === 'undefined') return false;
    try { return window.localStorage.getItem('vibeforge.design.outline-mode') === 'true'; } catch { return false; }
  });
  const [zoomSlot, setZoomSlot] = useState<HTMLElement | null>(null);
  const mac = useMemo(() => isMac(), []);
  const sharing = useDesignConsent((state) => Object.values(state.allowed).some(Boolean));
  const setImmersive = useUiStore((state) => state.setImmersive);
  const setAppNavigationOpen = useUiStore((state) => state.setAppNavigationOpen);
  // An open design takes the whole window; the app navigation returns from the panel menu or when closing it.
  const editing = Boolean(current);
  useEffect(() => { setImmersive(editing); }, [editing, setImmersive]);
  useEffect(() => () => setImmersive(false), [setImmersive]);
  useEffect(() => {
    try { window.localStorage.setItem('vibeforge.design.show-layout-grids', String(showGrids)); } catch { /* storage can be unavailable */ }
  }, [showGrids]);
  useEffect(() => {
    try { window.localStorage.setItem('vibeforge.design.outline-mode', String(wireframe)); } catch { /* storage can be unavailable */ }
  }, [wireframe]);
  const documentsKey = ['design', 'list', locationKey(source)];
  const documentKey = (ref: DesignRef) => ['design', 'document', locationKey(ref.location), ref.id];
  const recent = useQuery({
    queryKey: ['design', 'recent'],
    queryFn: () => designRequest<RecentDesign[]>({ action: 'recent' }),
    retry: false, refetchOnWindowFocus: false,
  });
  const file = useQuery({
    queryKey: current ? documentKey(current) : ['design', 'document', 'none'],
    queryFn: () => designRequest<DesignView>({ action: 'open', location: current!.location, id: current!.id }),
    enabled: !!current, retry: false, refetchOnWindowFocus: false,
  });
  const branch = useQuery({
    queryKey: ['design', 'branch', current ? locationKey(current.location) : '', current?.id],
    queryFn: () => designRequest<BranchInfo | null>({ action: 'branch-info', location: current!.location, id: current!.id }),
    enabled: !!current, retry: false, refetchOnWindowFocus: false,
  });
  const show = useCallback((view: DesignView, location: DesignLocation) => {
    const ref = { location: view.location ?? location, id: view.id };
    try { sessionStorage.setItem(ACTIVE_DESIGN_STORAGE_KEY, JSON.stringify(ref)); } catch { /* storage may be unavailable */ }
    queryClient.setQueryData(['design', 'document', locationKey(ref.location), ref.id], view);
    void queryClient.invalidateQueries({ queryKey: ['design', 'recent'] });
    setSelected(undefined);
    setActivePage('');
    setCurrent(ref);
  }, [queryClient, setSelected]);
  // Keep the active document through workbench handoffs and full desktop navigations.
  // The Design Studio still starts at its home screen after an explicit Close design.
  useEffect(() => {
    if (current) return;
    let saved: DesignRef | undefined;
    try {
      const parsed = JSON.parse(sessionStorage.getItem(ACTIVE_DESIGN_STORAGE_KEY) || 'null') as Partial<DesignRef> | null;
      if (parsed?.id && parsed.location && ['library', 'project', 'file'].includes(parsed.location.kind)) saved = parsed as DesignRef;
    } catch { /* ignore malformed handoff state */ }
    if (!saved || (saved.location.kind === 'project' && saved.location.path !== projectPath)) return;
    designRequest<DesignView>({ action: 'open', location: saved.location, id: saved.id }).then((view) => show(view, saved!.location)).catch(() => {
      try { sessionStorage.removeItem(ACTIVE_DESIGN_STORAGE_KEY); } catch { /* storage may be unavailable */ }
    });
  }, [current, projectPath, show]);
  const create = useMutation({
    mutationFn: (label: string) => designRequest<DesignView>({ action: 'create', location: source, name: label }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: documentsKey });
      setName('');
      show(data, source);
    },
  });
  const startFrom = useMutation({
    mutationFn: async (template: DesignTemplate) => {
      const view = await designRequest<DesignView>({ action: 'create', location: source, name: name.trim() || template.name });
      return applyDesign(view, source, templateOperations(template, view.document.pages[0].id, () => crypto.randomUUID()));
    },
    onSuccess: (data) => { setName(''); show(data, source); },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: documentsKey }),
  });
  const openFile = useMutation({
    mutationFn: () => designRequest<DesignView | null>({ action: 'open-file' }),
    onSuccess: (data) => { if (data?.location) show(data, data.location); },
  });
  const saveAs = useMutation({
    mutationFn: (ref: DesignRef) => designRequest<DesignView | null>({ action: 'save-as', location: ref.location, id: ref.id }),
    onSuccess: (data) => { if (data?.location) { show(data, data.location); setNotice(`Saved a copy as ${locationLabel(data.location)}. You are now editing the copy.`); } },
  });
  const edit = useMutation({
    mutationFn: (request: EditRequest) => {
      const { id, document } = request.previous;
      const location = request.previous.location ?? current!.location;
      return 'history' in request
        ? designEdit(request.previous, { action: request.history, location, id, revision: document.revision })
        : applyDesign(request.previous, location, request.operations);
    },
    onSuccess: (data) => queryClient.setQueryData(documentKey({ location: data.location ?? current!.location, id: data.id }), data),
  });
  const pasting = useMutation({
    mutationFn: ({ ref, ...request }: { ref: DesignRef; revision: number; pageId: string; parentId: string | null; index?: number; at: Point; origin: Point; within?: { width: number; height: number }; over?: boolean; remove?: string[] }) =>
      designRequest<DesignView & { pasted: string[] }>({ action: 'paste', location: ref.location, id: ref.id, ...request }),
    onSuccess: ({ pasted, ...view }, { ref }) => {
      queryClient.setQueryData(documentKey(ref), view);
      setSelection(pasted);
      setTool('select');
    },
  });
  const fileData = file.data;
  // Components taken from a library live on a page of their own, which is not edited here.
  const pages = useMemo(() => (fileData?.document.pages ?? []).filter((candidate) => !isLibraryPage(candidate.id)), [fileData]);
  const page = pages.find((candidate) => candidate.id === activePage) ?? pages.find((candidate) => candidate.id === fileData?.lastPage) ?? pages[0];
  // Keep the page a design opened on; later views of the document do not name it.
  if (page && !activePage) setActivePage(page.id);
  const pageId = page?.id;
  useEffect(() => {
    if (current && pageId) designRequest({ action: 'remember-page', location: current.location, id: current.id, pageId }).catch(() => {});
  }, [current, pageId]);
  const nodes = useMemo(() => (fileData?.scene.nodes ?? []).filter((node) => node.pageId === page?.id), [fileData, page?.id]);
  const selected = selection.at(-1);
  const node = selection.length === 1 ? nodes.find((candidate) => candidate.id === selected) : undefined;
  const primary = nodes.find((candidate) => candidate.id === selected);
  const parent = node && nodes.find((candidate) => candidate.id === node.parentId);
  const busy = edit.isPending || pasting.isPending || startFrom.isPending || create.isPending || file.isFetching || openFile.isPending || saveAs.isPending;
  const error = create.error || edit.error || pasting.error || startFrom.error || file.error || openFile.error || saveAs.error;
  const history = fileData?.history;
  useDesignAgent({ view: fileData, current, source, pageId: page?.id, selection, setSelection, setPage: setActivePage, openDesign: show }); // Track E: agent tools

  const apply = useCallback((operations: DesignOperation[], onSuccess?: () => void) => {
    if (!fileData || busy) return;
    edit.mutate({ previous: fileData, operations }, { onSuccess });
  }, [busy, edit, fileData]);

  // Image fills: decoded once per digest for the open document; the bytes stay beside the document on disk.
  const [decoded, setDecoded] = useState<{ document: string; images: ReadonlyMap<string, HTMLImageElement> }>({ document: '', images: new Map() });
  const [imageError, setImageError] = useState<string>();
  const loadingImages = useRef({ document: '', digests: new Set<string>() });
  const imageTarget = useRef<{ id: string; restore?: string }>(undefined);
  const imageInput = useRef<HTMLInputElement>(null);
  const currentRef = current ? `${locationKey(current.location)}|${current.id}` : '';
  const images = useMemo(() => decoded.document === currentRef ? decoded.images : new Map<string, HTMLImageElement>(), [decoded, currentRef]);
  const [missing, setMissing] = useState<{ document: string; digests: ReadonlySet<string> }>({ document: '', digests: new Set() });
  const missingImages = useMemo(() => missing.document === currentRef ? missing.digests : new Set<string>(), [missing, currentRef]);
  const markImage = useCallback((sha256: string, gone: boolean) => setMissing((previous) => {
    const digests = new Set(previous.document === currentRef ? previous.digests : []);
    if (gone) digests.add(sha256); else digests.delete(sha256);
    return { document: currentRef, digests };
  }), [currentRef]);
  const decode = useCallback((sha256: string, mediaType: string, data: string) => new Promise<HTMLImageElement | undefined>((resolve) => {
    const image = new Image();
    image.onload = () => {
      setDecoded((previous) => ({ document: currentRef, images: new Map(previous.document === currentRef ? previous.images : []).set(sha256, image) }));
      resolve(image);
    };
    image.onerror = () => { setImageError('An image in this design could not be decoded.'); resolve(undefined); };
    image.src = `data:${mediaType};base64,${data}`;
  }), [currentRef]);
  useEffect(() => {
    if (!current || !fileData) return;
    if (loadingImages.current.document !== currentRef) loadingImages.current = { document: currentRef, digests: new Set() };
    for (const sha256 of new Set(fileData.scene.nodes.flatMap((item) => item.assetId ? [item.assetId] : []))) {
      if (images.has(sha256) || loadingImages.current.digests.has(sha256)) continue;
      loadingImages.current.digests.add(sha256);
      designRequest<{ mediaType: string; data: string }>({ action: 'get-image', location: current.location, id: current.id, sha256 })
        .then(async ({ mediaType, data }) => { await decode(sha256, mediaType, data); })
        .catch((reason: unknown) => {
          markImage(sha256, true);
          setImageError(reason instanceof Error ? `${reason.message.replace(/ Place it again\.$/, '')} Its layers are marked on the canvas; select one to restore or replace the image.` : 'An image could not be loaded.');
        });
    }
  }, [current, currentRef, fileData, images, decode, markImage]);
  // Images chosen with the Image tool, waiting to be placed on the canvas one by one.
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const pickImage = useCallback((targetId?: string, restore?: string) => {
    imageTarget.current = targetId === undefined ? undefined : { id: targetId, restore };
    imageInput.current?.click();
  }, []);
  const placeImage = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const target = imageTarget.current;
    const files = [...event.currentTarget.files ?? []].slice(0, target ? 1 : 20);
    event.currentTarget.value = '';
    if (!files.length || !current) return;
    setImageError(undefined);
    const read = async (chosen: File) => {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      const data = btoa(binary);
      const asset = await designRequest<{ sha256: string; mediaType: string; byteLength: number }>({ action: 'put-image', location: current.location, id: current.id, data, ...(target?.restore ? { expect: target.restore } : {}) });
      const image = await decode(asset.sha256, asset.mediaType, data);
      loadingImages.current.digests.add(asset.sha256);
      markImage(asset.sha256, false);
      return { asset, image };
    };
    try {
      if (!target) {
        const pending: PendingImage[] = [];
        for (const chosen of files) {
          const { asset, image } = await read(chosen);
          if (image) pending.push({ ...asset, name: chosen.name.replace(/\.[^.]+$/, '').slice(0, 64) || 'Image', width: image.naturalWidth, height: image.naturalHeight });
        }
        if (!pending.length) return;
        setPendingImages(pending);
        setTool('image');
        return setNotice(`Click or drag on the canvas to place ${pending.length > 1 ? `${pending.length} images, one by one` : pending[0].name}.`);
      }
      const { asset } = await read(files[0]);
      // Restoring brings the file back; the design never stopped referring to it.
      if (target.restore) return setNotice('The image is back in every layer that uses it.');
      apply([{ type: 'setAsset', id: asset.sha256, asset }, { type: 'updateNode', id: target.id, patch: { assetId: asset.sha256, gradient: null } }]);
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : 'The image could not be placed.');
    }
  }, [apply, current, decode, markImage]);

  const presentedPages = useMemo(() => (presenting && fileData ? fileData.document.pages.map((item) => ({
    id: item.id, name: item.name, flows: item.flows ?? [], variableModes: item.variableModes, nodes: fileData.scene.nodes.filter((node) => node.pageId === item.id),
  })) : []), [presenting, fileData]);

  const present = useCallback((startId?: string) => {
    const screens = nodes.filter((item) => !item.parentId && ['frame', 'component', 'instance', 'section'].includes(item.kind));
    const chosen = startId ?? nodes.find((item) => item.id === selection.at(-1) && !item.parentId && screens.includes(item))?.id ?? page?.flows?.[0]?.startId ?? screens[0]?.id;
    if (!chosen) return setNotice('Add a frame to present a prototype.');
    setPresenting(chosen);
  }, [nodes, selection, page]);

  const runHistory = useCallback((direction: 'undo' | 'redo') => {
    if (!fileData || busy || !(direction === 'undo' ? fileData.history.canUndo : fileData.history.canRedo)) return;
    edit.mutate({ previous: fileData, history: direction });
  }, [busy, edit, fileData]);

  const runPlan = useCallback((plan: Plan | undefined) => {
    if (!plan) return;
    if (plan.rename) setRenaming(plan.rename);
    const select = () => { if (plan.select !== undefined) setSelected(plan.select ?? undefined); };
    if (plan.operations) apply(plan.operations as DesignOperation[], select);
    else select();
  }, [apply, setSelected]);

  const runSelectionPlan = useCallback((plan: SelectionPlan | undefined) => {
    if (!plan) return;
    if (plan.rename) setRenaming(plan.rename);
    const select = () => { if (plan.select !== undefined) setSelection(plan.select); };
    if (plan.operations) apply(plan.operations as DesignOperation[], select);
    else select();
  }, [apply]);

  const chooseTool = useCallback((next: DesignTool) => {
    if (next === 'image') return pickImage();
    setPendingImages([]);
    setTool(next);
    if (next === 'comment') setShowComments(true);
  }, [pickImage]);

  // The clipboard keeps the layers in the desktop process, so a copy can be pasted into another design.
  const viewCenter = useRef<Point>({ x: 0, y: 0 });
  const [copiedIds, setCopiedIds] = useState<string[]>([]);
  const copy = useCallback(async (ids: string[]) => {
    if (!current) return false;
    const roots = selectionRoots(nodes, ids);
    try {
      await designRequest({ action: 'copy-layers', location: current.location, id: current.id, ids: roots.map((item) => item.id), at: Object.fromEntries(roots.map((item) => [item.id, { x: item.x, y: item.y }])) });
      setCopiedIds(roots.map((item) => item.id));
      return true;
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'The layers could not be copied.');
      return false;
    }
  }, [current, nodes]);
  const copyImage = useCallback(async (ids: string[]) => {
    if (!current) return;
    try {
      const roots = new Set(ids);
      // Parents come before their children in the scene.
      const content = nodes.filter((item) => { if (item.parentId && roots.has(item.parentId)) roots.add(item.id); return roots.has(item.id); }).map((item) => (ids.includes(item.id) ? { ...item, parentId: null } : item));
      const target = ids.length === 1 ? nodes.find((item) => item.id === ids[0]) : pageSlice(content, 'Selection');
      if (!target) return;
      const { renderLayer } = await import('@/features/design/DesignCanvas');
      const picture = renderLayer(exportScope(ids.length === 1 ? nodes : content, target), target.id, 1, images);
      await designRequest({ action: 'copy-image', location: current.location, data: picture.toDataURL('image/png').split(',')[1] });
      setNotice(`Copied ${ids.length === 1 ? target.name : `${ids.length} layers`} as PNG.`);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : 'The image could not be copied.');
    }
  }, [current, nodes, images]);
  const paste = useCallback((mode: 'inside' | 'over' | 'replace') => {
    if (!current || !fileData || !page || busy) return;
    const roots = selectionRoots(nodes, selection).filter((item) => !item.mainId);
    if (mode !== 'inside' && !roots.length) return;
    const top = roots.at(-1);
    // Into the selected container; next to the selection otherwise, also when it is what was copied.
    const container = mode === 'inside' && roots.length === 1 && top && ['frame', 'component', 'section'].includes(top.kind) && !top.locked && !copiedIds.includes(top.id) ? top : undefined;
    const parentNode = container ?? nodes.find((item) => item.id === top?.parentId);
    const siblings = nodes.filter((item) => (item.parentId ?? null) === (parentNode?.id ?? null));
    const index = container || !top ? undefined : siblings.indexOf(mode === 'replace' ? roots[0] : top) + (mode === 'replace' ? 0 : 1);
    const over = mode !== 'inside';
    pasting.mutate({
      ref: current, revision: fileData.document.revision, pageId: page.id, parentId: parentNode?.id ?? null, index, over,
      at: over ? { x: Math.min(...roots.map((item) => item.x)), y: Math.min(...roots.map((item) => item.y)) } : viewCenter.current,
      origin: { x: parentNode?.x ?? 0, y: parentNode?.y ?? 0 },
      ...(parentNode && !over ? { within: { width: parentNode.width, height: parentNode.height } } : {}),
      ...(mode === 'replace' ? { remove: roots.filter((item) => !item.locked).map((item) => item.id) } : {}),
    });
  }, [busy, copiedIds, current, fileData, nodes, page, pasting, selection]);

  const runCommand = useCallback((command: DesignCommand, amount?: number) => {
    if (command === 'undo' || command === 'redo') return runHistory(command);
    if (command === 'toggleLayoutGrids') return setShowGrids((shown) => !shown);
    if (command === 'toggleOutlineMode') return setWireframe((shown) => !shown);
    if (command === 'toggleDevMode') { setPanels(true); return setRightTab((tab) => (tab === 'dev' ? 'design' : 'dev')); }
    setNotice('');
    if (command === 'placeImage') return chooseTool('image');
    if (command === 'copy') return void (selection.length && copy(selection));
    if (command === 'cut') {
      if (selection.length && !busy) void copy(selection).then((done) => { if (done) runSelectionPlan(planSelection('delete', nodes, selection, { newIds: [] })); });
      return;
    }
    if (command === 'copyAsPng') return void (selection.length && copyImage(selectionRoots(nodes, selection).map((item) => item.id)));
    if (command === 'paste') return paste('inside');
    if (command === 'pasteOver') return paste('over');
    if (command === 'pasteReplace') return paste('replace');
    if (command === 'selectInverse') return setSelection(selectInverse(nodes, selection));
    if (command === 'selectMatching') return selected ? setSelection(matchingLayers(nodes, selected)) : undefined;
    if (command === 'selectNext' || command === 'selectPrevious') {
      const next = selected && siblingAfter(nodes, selected, command === 'selectNext' ? 1 : -1);
      return next ? setSelection([next]) : undefined;
    }
    if (command === 'swapFillStroke') {
      const targets = nodes.filter((item) => selection.includes(item.id) && !item.locked && !item.gradient && (item.fill || item.stroke) && !['text', 'line', 'group', 'slice'].includes(item.kind));
      if (targets.length) apply(targets.map((item) => ({ type: 'updateNode', id: item.id, patch: { fill: item.stroke ?? null, stroke: item.fill ?? null, strokeWidth: item.fill ? Math.max(1, item.strokeWidth) : item.strokeWidth } })));
      return;
    }
    if (isTextStep(command)) {
      const operations = nodes.filter((item) => selection.includes(item.id) && !item.locked).flatMap((item): DesignOperation[] => {
        const patch = stepText(item, command) as DesignPatch | undefined;
        return patch ? [{ type: 'updateNode', id: item.id, patch: { ...patch, ...fitText(item, patch) } }] : [];
      });
      if (operations.length) apply(operations);
      return;
    }
    if (command === 'selectAll') return setSelection(selectAll(nodes, selection));
    if (command === 'group') {
      const plan = planGroup(nodes, selection, crypto.randomUUID());
      if (plan && 'error' in plan) return setNotice(plan.error);
      return runSelectionPlan(plan);
    }
    if (command === 'ungroup') return runSelectionPlan(planUngroup(nodes, selection));
    if (command === 'frameSelection') {
      const plan = planFrameSelection(nodes, selection, crypto.randomUUID());
      if (plan && 'error' in plan) return setNotice(plan.error);
      return runSelectionPlan(plan);
    }
    if (command === 'addAutoLayout') {
      const plan = planAutoLayout(nodes, selection, crypto.randomUUID());
      if (plan && 'error' in plan) return setNotice(plan.error);
      return runSelectionPlan(plan);
    }
    if (command === 'createComponent' && !(selection.length === 1 && nodes.find((item) => item.id === selection[0])?.kind === 'frame')) {
      // Anything other than one frame is framed first, then the frame becomes the component.
      const id = crypto.randomUUID();
      const plan = planFrameSelection(nodes, selection, id);
      if (plan && 'error' in plan) return setNotice(plan.error);
      if (!plan || nodes.some((item) => selection.includes(item.id) && item.mainId)) return;
      return runSelectionPlan({ ...plan, operations: [...plan.operations!, { type: 'createComponent', id }] });
    }
    if (isAlign(command)) return runSelectionPlan(planAlign(command, nodes, selection));
    const shapePlan = isBoolean(command) ? planBoolean(nodes, selection, command, crypto.randomUUID())
      : command === 'flatten' ? planFlatten(nodes, selection, crypto.randomUUID())
        : command === 'outlineStroke' ? planOutlineStroke(nodes, selection, selection.map(() => crypto.randomUUID()))
          : command === 'useAsMask' ? planMask(nodes, selection, crypto.randomUUID())
            : command === 'combineAsVariants' ? planVariants(nodes, selection, crypto.randomUUID()) : undefined;
    if (shapePlan && 'error' in shapePlan) return setNotice(shapePlan.error);
    if (isBoolean(command) || ['flatten', 'outlineStroke', 'useAsMask', 'combineAsVariants'].includes(command)) return runSelectionPlan(shapePlan);
    if (command === 'copyProperties') {
      const source = nodes.find((item) => item.id === selected);
      if (!source) return;
      setCopiedProperties(copyProperties(source));
      return setNotice(`Copied the properties of ${source.name}.`);
    }
    if (command === 'pasteProperties') {
      if (!copiedProperties) return setNotice(`Copy a layer's properties first (${shortcutLabel('copyProperties', mac)}).`);
      const targets = selectionRoots(nodes, selection).filter((item) => !item.locked);
      if (!targets.length) return;
      return apply(targets.map((item) => ({ type: 'updateNode', id: item.id, patch: pasteProperties(copiedProperties, item) as DesignPatch })));
    }
    if (command === 'rename' && selection.length > 1) return setBatchRenaming(true);
    if (selection.length > 1) {
      return runSelectionPlan(planSelection(command, nodes, selection, { amount, newIds: selection.map(() => crypto.randomUUID()) }));
    }
    runPlan(planCommand(command, nodes, selected, { amount, newId: crypto.randomUUID() }));
  }, [nodes, runHistory, runPlan, runSelectionPlan, selected, selection, copiedProperties, apply, mac, busy, chooseTool, copy, copyImage, paste]);

  // Digits typed within a moment of each other set one opacity: 4 is 40%, 45 is 45%, 0 is 100% and 00 is 0%.
  const digits = useRef<{ text: string; timer?: ReturnType<typeof setTimeout> }>({ text: '' });
  useEffect(() => {
    if (!fileData) return;
    const keydown = (event: KeyboardEvent) => {
      if (editable(event.target) || event.defaultPrevented) return;
      // Alt+Cmd+Enter (Alt+Ctrl+Enter) presents the prototype from the selected frame or the first one.
      if (event.key === 'Enter' && event.altKey && (mac ? event.metaKey : event.ctrlKey)) {
        event.preventDefault();
        present();
        return;
      }
      // Cmd+/ (Ctrl+/) opens Quick actions.
      if (event.key === '/' && (mac ? event.metaKey : event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        setQuickActions(true);
        return;
      }
      // Cmd+\ (Ctrl+\) shows or hides the editor panels, as in the reference editor.
      if (event.key === '\\' && (mac ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        setPanels((shown) => !shown);
        return;
      }
      // Ctrl+Shift+? lists the keyboard shortcuts.
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && (event.key === '?' || event.code === 'Slash')) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // Shift+C shows or hides the comment pins.
      if (event.shiftKey && event.key.toLowerCase() === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setShowComments((shown) => !shown);
        return;
      }
      const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      // F6 (Ctrl+F6) moves the focus to the toolbar.
      if (event.key === 'F6' && !event.metaKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        document.querySelector<HTMLElement>('[role="toolbar"][aria-label="Design tools"] button')?.focus();
        return;
      }
      // Option+1 and Option+2 (Alt) show the layers and the assets.
      if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && (event.code === 'Digit1' || event.code === 'Digit2')) {
        event.preventDefault();
        setPanels(true);
        setLeftTab(event.code === 'Digit1' ? 'layers' : 'assets');
        return;
      }
      if (bare && /^\d$/.test(event.key) && selection.length) {
        event.preventDefault();
        const typed = digits.current;
        clearTimeout(typed.timer);
        typed.text += event.key;
        const commit = () => {
          const { text } = typed;
          typed.text = '';
          const opacity = text.length > 1 ? Number(text) / 100 : text === '0' ? 1 : Number(text) / 10;
          const targets = nodes.filter((item) => selection.includes(item.id) && !item.locked && item.kind !== 'slice');
          if (targets.length) apply(targets.map((item) => ({ type: 'updateNode', id: item.id, patch: { opacity } })));
        };
        if (typed.text.length > 1) commit(); else typed.timer = setTimeout(commit, 400);
        return;
      }
      if (event.key === 'Escape' && (tool === 'image' || tool === 'scale' || tool === 'pencil')) { event.preventDefault(); chooseTool('select'); return; }
      if (event.key === 'Escape' && tool === 'comment') { event.preventDefault(); setCommentDraft(undefined); setTool('select'); return; }
      if (event.key === 'Escape' && sampling) { event.preventDefault(); setSampling(false); return; }
      const shortcut = commandForKey(event, mac);
      if (shortcut) {
        // Tab keeps moving the focus between controls, and Copy keeps copying selected text.
        if (event.key === 'Tab' && (!selection.length || (event.target instanceof HTMLElement && event.target !== document.body && event.target.tagName !== 'CANVAS'))) return;
        if (['copy', 'cut'].includes(shortcut.command) && window.getSelection()?.toString()) return;
        event.preventDefault();
        runCommand(shortcut.command, shortcut.amount);
        return;
      }
      // Shift+R shows or hides the rulers and their guides.
      if (event.shiftKey && event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setRulers((shown) => !shown);
        return;
      }
      // I: eyedropper for the selection's fill (or a text layer's color).
      if (event.key.toLowerCase() === 'i' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && selection.length) {
        event.preventDefault();
        setSampling(true);
        return;
      }
      const next = toolForKey(event);
      if (next) {
        event.preventDefault();
        chooseTool(next);
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [fileData, mac, runCommand, present, sampling, selection, tool, nodes, apply, chooseTool]);

  function menuFor(target?: DesignNode): MenuEntry[] {
    const shortcut = (command: DesignCommand) => shortcutLabel(command, mac);
    const historyEntries: MenuEntry[] = [
      { kind: 'item', label: commandLabels.undo, shortcut: shortcut('undo'), disabled: busy || !history?.canUndo, onSelect: () => runHistory('undo') },
      { kind: 'item', label: commandLabels.redo, shortcut: shortcut('redo'), disabled: busy || !history?.canRedo, onSelect: () => runHistory('redo') },
    ];
    const clip = (label: DesignCommand, ids?: string[], disabled = false): MenuEntry => ({ kind: 'item', label: commandLabels[label], shortcut: shortcut(label), disabled: busy || disabled,
      onSelect: () => (ids && label === 'copy' ? void copy(ids) : ids ? void copyImage(ids) : runCommand(label)) });
    if (!target) return [clip('paste'), { kind: 'separator' }, ...historyEntries];
    const many = selection.length > 1 && selection.includes(target.id);
    const item = (command: DesignCommand, disabled = false): MenuEntry => ({
      kind: 'item', label: commandLabels[command], shortcut: shortcut(command), disabled: busy || (!many && disabled),
      onSelect: () => many ? runCommand(command) : runPlan(planCommand(command, nodes, target.id, { newId: crypto.randomUUID() })),
    });
    if (many) {
      return [
        { kind: 'item', label: `${selection.length} layers selected`, disabled: true, onSelect: () => {} },
        { kind: 'separator' },
        clip('copy', selection), clip('paste'), clip('pasteReplace'), clip('copyAsPng', selectionRoots(nodes, selection).map((entry) => entry.id)),
        { kind: 'separator' },
        item('duplicate'), item('delete'), item('group'), item('frameSelection'),
        { kind: 'item', label: 'Rename…', shortcut: shortcut('rename'), disabled: busy, onSelect: () => setBatchRenaming(true) },
        { kind: 'separator' },
        { kind: 'submenu', label: 'Boolean groups', disabled: busy, items: booleanCommands.map((command) => ({ label: commandLabels[command], onSelect: () => runCommand(command) })) },
        item('flatten'), item('useAsMask'),
        ...(selectionRoots(nodes, selection).every((entry) => entry.kind === 'component') ? [item('combineAsVariants')] : []),
        { kind: 'separator' },
        { kind: 'item', label: commandLabels.pasteProperties, shortcut: shortcut('pasteProperties'), disabled: busy || !copiedProperties, onSelect: () => runCommand('pasteProperties') },
        { kind: 'separator' },
        item('bringToFront'), item('bringForward'), item('sendBackward'), item('sendToBack'),
        {
          kind: 'submenu', label: 'Align', disabled: busy,
          items: alignCommands.map((command) => ({ label: commandLabels[command], disabled: command.startsWith('distribute') && selection.length < 3, onSelect: () => runCommand(command) })),
        },
        { kind: 'separator' },
        item('toggleVisible'), item('toggleLocked'), item('flipHorizontal'), item('flipVertical'),
        { kind: 'separator' },
        ...historyEntries,
      ];
    }
    const groupEntries: MenuEntry[] = [
      { kind: 'item', label: commandLabels.group, shortcut: shortcut('group'), disabled: busy, onSelect: () => runCommand('group') },
      { kind: 'item', label: commandLabels.frameSelection, shortcut: shortcut('frameSelection'), disabled: busy, onSelect: () => runCommand('frameSelection') },
      ...(target.kind === 'group' || target.kind === 'boolean' ? [{ kind: 'item', label: commandLabels.ungroup, shortcut: shortcut('ungroup'), disabled: busy, onSelect: () => runCommand('ungroup') } as MenuEntry] : []),
    ];
    const shapeEntries: MenuEntry[] = target.mainId ? [] : [
      ...(target.kind === 'boolean' ? [{ kind: 'submenu', label: 'Boolean operation', disabled: busy, items: booleanCommands.map((command) => ({ label: commandLabels[command].replace(' selection', ''), onSelect: () => runCommand(command) })) } as MenuEntry] : []),
      ...(['rectangle', 'ellipse', 'polygon', 'star', 'vector', 'boolean', 'line', 'group'].includes(target.kind) ? [{ kind: 'item', label: commandLabels.flatten, shortcut: shortcut('flatten'), disabled: busy || target.locked, onSelect: () => runCommand('flatten') } as MenuEntry] : []),
      ...(target.kind === 'vector' && target.path ? [{ kind: 'item', label: 'Type on path', disabled: busy || target.locked, onSelect: () => textOnPath(target, 0) } as MenuEntry] : []),
      ...(target.stroke && target.strokeWidth > 0 && target.kind !== 'text' ? [{ kind: 'item', label: commandLabels.outlineStroke, shortcut: shortcut('outlineStroke'), disabled: busy || target.locked, onSelect: () => runCommand('outlineStroke') } as MenuEntry] : []),
      ...(!['group', 'section', 'slice', 'componentSet'].includes(target.kind) ? [{ kind: 'item', label: target.isMask ? 'Remove mask' : commandLabels.useAsMask, shortcut: shortcut('useAsMask'), disabled: busy, onSelect: () => runCommand('useAsMask') } as MenuEntry] : []),
    ];
    const frameLike = ['frame', 'component', 'instance'].includes(target.kind);
    const componentEntries: MenuEntry[] = [
      ...(target.kind === 'frame' && !target.mainId ? [item('createComponent')] : []),
      ...(target.kind === 'instance' && !target.mainId ? [
        { kind: 'item', label: 'Go to main component', disabled: busy, onSelect: () => goToMain(target) } as MenuEntry,
        item('resetOverrides'),
        item('detachInstance'),
      ] : target.mainId ? [item('resetOverrides', !target.overrides?.length)] : []),
      ...(frameLike ? [target.layout ? item('removeAutoLayout') : { kind: 'item', label: commandLabels.addAutoLayout, shortcut: shortcut('addAutoLayout'), disabled: busy, onSelect: () => runCommand('addAutoLayout') } as MenuEntry] : []),
    ];
    const inInstance = Boolean(target.mainId);
    return [
      clip('copy', [target.id], inInstance), clip('paste'), clip('pasteReplace', undefined, inInstance || selected !== target.id), clip('copyAsPng', [target.id]),
      { kind: 'separator' },
      item('duplicate', inInstance), item('rename'), item('delete', target.locked || inInstance), ...groupEntries,
      ...(shapeEntries.length ? [{ kind: 'separator' } as MenuEntry, ...shapeEntries] : []),
      ...(componentEntries.length ? [{ kind: 'separator' } as MenuEntry, ...componentEntries] : []),
      { kind: 'separator' },
      { kind: 'item', label: commandLabels.copyProperties, shortcut: shortcut('copyProperties'), disabled: busy, onSelect: () => runCommand('copyProperties') },
      { kind: 'item', label: commandLabels.pasteProperties, shortcut: shortcut('pasteProperties'), disabled: busy || !copiedProperties || target.locked, onSelect: () => runCommand('pasteProperties') },
      { kind: 'separator' },
      item('bringToFront', target.locked || inInstance), item('bringForward', target.locked || inInstance), item('sendBackward', target.locked || inInstance), item('sendToBack', target.locked || inInstance),
      { kind: 'separator' },
      item('selectParent', !target.parentId),
      {
        kind: 'submenu', label: 'Move to page', disabled: busy || target.locked,
        items: pages.filter((candidate) => candidate.id !== target.pageId).map((candidate) => ({
          label: candidate.name, onSelect: () => runPlan(planMoveToPage(nodes, target.id, candidate.id)),
        })),
      },
      { kind: 'separator' },
      { kind: 'item', label: target.visible ? 'Hide' : 'Show', shortcut: shortcut('toggleVisible'), disabled: busy, onSelect: () => runPlan(planCommand('toggleVisible', nodes, target.id)) },
      { kind: 'item', label: target.locked ? 'Unlock' : 'Lock', shortcut: shortcut('toggleLocked'), disabled: busy, onSelect: () => runPlan(planCommand('toggleLocked', nodes, target.id)) },
      item('flipHorizontal', target.locked || target.kind === 'group'), item('flipVertical', target.locked || target.kind === 'group'),
      { kind: 'separator' },
      ...historyEntries,
    ];
  }

  function createFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    edit.reset();
    create.mutate(name);
  }

  const update = (target: DesignNode, patch: DesignPatch) => {
    // Text that follows its content is measured for its new metrics; a new width or Fill container is left to
    // applyDesign, which keeps that width and lets the height follow.
    if (target.kind === 'text' && !('width' in patch) && !('horizontalSizing' in patch)) {
      patch = { ...patch, ...fitText(target, patch) };
    }
    apply([{ type: 'updateNode', id: target.id, patch }]);
  };

  const styleActions: StyleActions = {
    styles: fileData?.document.styles ?? {},
    onCreate: (type, label) => {
      if (!node) return;
      const id = crypto.randomUUID();
      const value: SharedStyle['value'] = type === 'paint'
        ? { type, ...(node.gradient ? { gradient: node.gradient } : { fill: node.fill ?? undefined }) }
        : { type, fontFamily: node.fontFamily, fontWeight: node.fontWeight ?? 400, fontSize: node.fontSize ?? 16, lineHeight: node.lineHeight, letterSpacing: node.letterSpacing, paragraphSpacing: node.paragraphSpacing };
      apply([{ type: 'setStyle', id, style: { name: label, value } }, { type: 'updateNode', id: node.id, patch: type === 'paint' ? { fillStyle: id } : { textStyle: id } }]);
    },
    onChange: (id, style) => {
      apply([{ type: 'setStyle', id, style }]);
    },
  };

  /** Turn a vector into text that runs along it, as the Text tool does on a path: the text takes its place and color. */
  function textOnPath(vector: DesignNode, start: number) {
    if (!page || !vector.path) return;
    const id = crypto.randomUUID();
    const siblings = nodes.filter((item) => (item.parentId ?? null) === (vector.parentId ?? null));
    const parent = nodes.find((item) => item.id === vector.parentId);
    apply([
      { type: 'addNode', id, pageId: page.id, parentId: vector.parentId ?? null, kind: 'text', name: 'Text on path', index: siblings.indexOf(vector) + 1, text: 'Text',
        x: vector.x - (parent?.x ?? 0), y: vector.y - (parent?.y ?? 0), width: Math.max(vector.width, 0.01), height: Math.max(vector.height, 0.01), fill: vector.stroke ?? vector.fill ?? '#e8eaf2' },
      { type: 'updateNode', id, patch: { path: vector.path, closed: vector.closed, textPath: { start: Math.round(start * 10000) / 10000 }, rotation: vector.rotation, flipX: vector.flipX, flipY: vector.flipY, opacity: vector.opacity } },
      { type: 'removeNode', id: vector.id },
    ], () => { setSelected(id); setTool('select'); });
  }

  // Components across every page of the document, for the Assets panel and instance actions.
  const allNodes = fileData?.scene.nodes ?? [];
  const components = allNodes.filter((item) => item.kind === 'component' && !isLibraryPage(item.pageId));
  function goToMain(instance: DesignNode) {
    const main = allNodes.find((item) => item.id === instance.componentId);
    if (!main) return;
    if (isLibraryPage(main.pageId)) return setNotice(`${main.name} comes from the library ${fileData?.document.pages.find((item) => item.id === main.pageId)?.name ?? ''}. Edit it in the design that publishes it.`);
    setActivePage(main.pageId);
    setSelection([main.id]);
  }
  /** Place an instance: inside the selected frame or component, otherwise beside its main component. */
  function insertInstance(main: DesignNode) {
    if (!page) return;
    const id = crypto.randomUUID();
    const host = selection.length === 1 ? nodes.find((item) => item.id === selection[0]) : undefined;
    const inside = host && (host.kind === 'frame' || host.kind === 'component') && !host.mainId && host.id !== main.id ? host : undefined;
    const position = inside ? { x: 0, y: 0 } : main.pageId === page.id && !main.parentId ? { x: main.x + main.width + 40, y: main.y } : { x: 0, y: 0 };
    apply([{ type: 'addInstance', id, componentId: main.id, pageId: page.id, parentId: inside?.id ?? null, ...position }], () => setSelection([id]));
  }
  const takeItem = useMutation({
    mutationFn: async ({ library, item }: { library: DesignLibrary; item: LibraryItem }) => {
      const ref = current!;
      let view = fileData!;
      const missing = !library.installed[item.key];
      if (missing) {
        view = await designRequest<DesignView>({ action: 'library-add', location: ref.location, id: ref.id, libraryId: library.id, keys: [item.key], revision: view.document.revision });
        queryClient.setQueryData(documentKey(ref), view);
      }
      // A set is placed as its default variant: the one at its top left, as in the reference.
      const variants = item.kind === 'componentSet' ? view.scene.nodes.filter((entry) => entry.parentId === item.id && entry.kind === 'component') : [];
      const componentId = item.kind === 'component' ? item.id : variants.sort((a, b) => a.y - b.y || a.x - b.x)[0]?.id;
      if (!componentId) return { view };
      const id = crypto.randomUUID();
      const host = selection.length === 1 ? nodes.find((entry) => entry.id === selection[0]) : undefined;
      const inside = host && (host.kind === 'frame' || host.kind === 'component') && !host.mainId ? host : undefined;
      // Taking the component and placing it is one step to undo.
      view = await designEdit(view, { action: 'apply', location: ref.location, id: ref.id, revision: view.document.revision, amend: missing,
        operations: [{ type: 'addInstance', id, componentId, pageId: page!.id, parentId: inside?.id ?? null, x: 0, y: 0 }] });
      return { view, id };
    },
    onSuccess: ({ view, id }, { library, item }) => {
      queryClient.setQueryData(documentKey({ location: view.location ?? current!.location, id: view.id }), view);
      if (id) setSelection([id]); else setNotice(`Added ${item.name} from ${library.name}.`);
    },
  });
  function componentActions(target: DesignNode): ComponentActions | undefined {
    if (target.kind === 'component') return { mainName: target.name };
    if (target.kind === 'instance' && !target.mainId) {
      return {
        mainName: allNodes.find((item) => item.id === target.componentId)?.name ?? 'Missing component',
        onGoToMain: () => goToMain(target),
        onReset: () => apply([{ type: 'resetOverrides', id: target.id }]),
        onDetach: () => apply([{ type: 'detachInstance', id: target.id }]),
      };
    }
    if (target.mainId) {
      let root: DesignNode | undefined = target;
      while (root?.mainId) root = allNodes.find((item) => item.id === root!.parentId);
      return {
        mainName: allNodes.find((item) => item.id === root?.componentId)?.name ?? 'Instance',
        ...(target.overrides?.length ? { onReset: () => apply([{ type: 'resetOverrides', id: target.id }]) } : {}),
      };
    }
    if (target.kind === 'frame') return { onCreateComponent: () => apply([{ type: 'createComponent', id: target.id }]) };
    return undefined;
  }
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [sideWidth, setSideWidth] = useSideWidth('designStudio', designSideLimits);
  const [propertiesWidth, setPropertiesWidth] = useSideWidth('designProperties', propertySideLimits);
  // A new import follows the explicit source choice; the currently active design
  // must not silently redirect it into an unrelated Workspace project.
  const figImport = useFigImport({
    target: source.kind === 'file' ? { kind: 'library' } : source,
    current,
    onOpened: (view, location) => { edit.reset(); show(view, location); void queryClient.invalidateQueries({ queryKey: ['design', 'list'] }); },
    onSelectLayer: (id) => { const found = allNodes.find((item) => item.id === id); if (found) { setActivePage(found.pageId); setSelection([id]); setLeftTab('layers'); } },
  });

  const unfinished = [
    ...(edit.error || pasting.error ? ['a change that could not be saved'] : []),
    ...(pendingImages.length ? ['images waiting to be placed'] : []),
    ...(figImport.running ? ['a .fig import'] : []),
  ];
  const openRequests = (<>
    <OpenRequests current={current} view={fileData} busy={busy} unfinished={unfinished}
      onReveal={(request) => { if (request.pageId) setActivePage(request.pageId); if (request.layerId) setSelected(request.layerId); }}
      onOpen={(view, request) => {
        edit.reset(); pasting.reset(); create.reset(); setPendingImages([]); setCommentDraft(undefined); setPresenting(undefined); setTool('select'); setNotice('');
        setVersionsOpen(false); setBranchOpen(false); setBatchRenaming(false); setRenaming(undefined); setQuickActions(false); setOpenProblem('');
        show(view, request.location);
        if (request.pageId) setActivePage(request.pageId);
        if (request.layerId) setSelected(request.layerId);
      }} />
    <Suspense fallback={null}><OpenFromLink projectPath={projectPath} onProblem={setOpenProblem} /></Suspense>
  </>);

  const toolbar = (
    <div role="toolbar" aria-label="Design tools" className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-border bg-card/95 p-1 shadow-lg backdrop-blur">
      {toolFamilies.map((family) => <ToolFamily key={family.label} family={family} tool={tool} onTool={chooseTool} />)}
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Undo" title={`Undo (${shortcutLabel('undo', mac)})`}
        disabled={busy || !history?.canUndo} onClick={() => runHistory('undo')}><Undo2 className="size-4" /></Button>
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Redo" title={`Redo (${shortcutLabel('redo', mac)})`}
        disabled={busy || !history?.canRedo} onClick={() => runHistory('redo')}><Redo2 className="size-4" /></Button>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden />
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Actions" title={`Actions (${mac ? '⌘/' : 'Ctrl+/'})`} onClick={() => setQuickActions(true)}><Sparkles className="size-4" /></Button>
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Dev Mode" aria-pressed={rightTab === 'dev'} title={`Dev Mode (${shortcutLabel('toggleDevMode', mac)})`}
        className="aria-pressed:bg-primary aria-pressed:text-primary-foreground" onClick={() => runCommand('toggleDevMode')}><Code2 className="size-4" /></Button>
    </div>
  );
  // Reading it again on the next open also brings back the page that was open.
  const closeDesign = () => {
    if (current) queryClient.removeQueries({ queryKey: documentKey(current) });
    try { sessionStorage.removeItem(ACTIVE_DESIGN_STORAGE_KEY); } catch { /* storage may be unavailable */ }
    setActivePage(''); setCurrent(null); setSelected(undefined); setNotice('');
  };

  if (!fileData || !page || !current) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
          <h1 className="whitespace-nowrap text-sm font-semibold">Design Studio</h1>
          <div className="flex items-center gap-1">
            {figImport.available && <Button variant="outline" size="sm" type="button" disabled={busy || figImport.running} onClick={figImport.start}><FileInput className="size-4" />Import .fig…</Button>}
            <Button variant="outline" size="sm" type="button" disabled={busy} onClick={() => { edit.reset(); openFile.mutate(); }}><FolderOpen className="size-4" />Open…</Button>
          </div>
        </header>
        {figImport.element}
        {openRequests}
        {openProblem && <OpenProblem message={openProblem} onDismiss={() => setOpenProblem('')} />}
      {notice && !error && <p role="status" className="border-b border-border px-3 py-2 text-sm">{notice}</p>}
      {error && (
        <div role="alert" className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm text-destructive">
          {error.message}
          {selectedDocument && <Button size="sm" variant="outline" type="button" disabled={busy} onClick={() => { edit.reset(); create.reset(); saveAs.reset(); void file.refetch(); }}>Reopen design</Button>}
        </div>
      )}
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <AgentConsentPrompt />
          <aside aria-label="Design documents and layers" className="relative flex w-52 min-w-40 shrink flex-col gap-3 overflow-auto border-r border-border bg-card px-2 py-3 xl:w-60">
            <div className="flex items-center justify-between gap-1">
              <h2 className="px-1 text-xs font-semibold">Documents</h2>
              <RefreshDocuments source={source} />
            </div>
            {sources.length > 1 && (
              <div role="radiogroup" aria-label="Design source" className="grid grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5 text-xs">
                {sources.map((option) => (
                  <button key={locationKey(option)} type="button" role="radio" aria-checked={locationKey(option) === locationKey(source)}
                    className="truncate rounded px-2 py-1 text-muted-foreground aria-checked:bg-background aria-checked:text-foreground"
                    onClick={() => setSource(option)}>{option.kind === 'project' ? 'This project' : 'Drafts'}</button>
                ))}
              </div>
            )}
            <form className="flex gap-1" onSubmit={createFile}>
              <input className={`${inputStyle} flex-1`} placeholder="New design" aria-label="New design name" value={name} onChange={(event) => setName(event.target.value)} maxLength={64} />
              <Button type="submit" variant="outline" size="icon-sm" aria-label="Create design" title={name.trim() ? 'Create design' : 'Enter a name first'} disabled={busy || !name.trim()}><Plus className="size-4" /></Button>
            </form>
            <DocumentList source={source} projectPath={projectPath} busy={busy} onOpen={(id) => {
              edit.reset(); create.reset();
              const ref = { location: source, id };
              try { sessionStorage.setItem(ACTIVE_DESIGN_STORAGE_KEY, JSON.stringify(ref)); } catch { /* storage may be unavailable */ }
              setCurrent(ref); setActivePage(''); setSelected(undefined);
            }} />
          </aside>
          {file.isFetching ? <div className="grid flex-1 place-items-center p-5 text-sm text-muted-foreground">Opening design…</div> : (
            <section aria-label="Design home" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-2xl space-y-6 break-words p-4 lg:p-8">
                <div>
                  <h2 className="text-lg font-semibold">Start designing</h2>
                  <p className="mt-1 text-sm text-muted-foreground">New designs are saved as you work, as drafts on this computer{projectPath ? ' or in this project' : ''}. No project is needed.</p>
                </div>
                <div className="flex flex-wrap gap-2 [&>*]:max-w-full [&>*]:min-w-0">
                  <Button type="button" disabled={busy} onClick={() => { edit.reset(); create.mutate(name.trim() || 'Untitled'); }}><FilePlus2 className="size-4" /><span className="min-w-0 truncate" title={`New design${sources.length > 1 ? ` in ${source.kind === 'project' ? 'this project' : 'Drafts'}` : ''}`}>New design{sources.length > 1 ? ` in ${source.kind === 'project' ? 'this project' : 'Drafts'}` : ''}</span></Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => { edit.reset(); openFile.mutate(); }}><FolderOpen className="size-4" />Open…</Button>
                  {figImport.available && <Button type="button" variant="outline" disabled={busy || figImport.running} onClick={figImport.start}><FileInput className="size-4" />Import .fig file…</Button>}
                </div>
                <section aria-label="Templates" className="space-y-1.5">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><LayoutTemplate className="size-3.5" />Start from a template</h3>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {designTemplates.map((template) => (
                      <button key={template.id} type="button" disabled={busy} className="rounded-md border border-border px-3 py-2 text-left hover:bg-muted disabled:opacity-50" onClick={() => { edit.reset(); startFrom.mutate(template); }}>
                        <span className="block text-sm font-medium">{template.name}</span>
                        <span className="block text-xs text-muted-foreground">{template.detail}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section aria-label="Recent designs" className="space-y-1">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Clock className="size-3.5" />Recent</h3>
                  {recent.error && <p role="alert" className="text-sm text-destructive">{recent.error.message}</p>}
                  {recent.data?.length ? <ul className="divide-y divide-border rounded-md border border-border">{recent.data.map((row) => (
                    <li key={`${locationKey(row.location)}/${row.id}`} className="flex items-center">
                      <button type="button" disabled={busy} className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-muted"
                        onClick={() => {
                          edit.reset();
                          const ref = { location: row.location, id: row.id };
                          try { sessionStorage.setItem(ACTIVE_DESIGN_STORAGE_KEY, JSON.stringify(ref)); } catch { /* storage may be unavailable */ }
                          setCurrent(ref); setActivePage(''); setSelected(undefined);
                        }}>
                        <span className="block truncate text-sm">{row.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{row.location.kind === 'library' ? 'Drafts' : row.location.kind === 'project' ? `Project · ${locationLabel(row.location)}` : row.location.path}</span>
                      </button>
                      <Button type="button" variant="ghost" size="icon-sm" className="mr-1" aria-label={`Remove ${row.name} from Recent`} title="Remove from Recent"
                        onClick={() => void designRequest({ action: 'remove-recent', location: row.location, id: row.id }).then(() => recent.refetch())}><X className="size-3.5" /></Button>
                    </li>
                  ))}</ul> : !recent.isPending && <p className="text-sm text-muted-foreground">No recent designs.</p>}
                </section>
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  const fileEntries: MenuEntry[] = [
    { kind: 'item', label: 'Open…', disabled: busy, onSelect: () => { edit.reset(); openFile.mutate(); } },
    { kind: 'item', label: 'Save As…', disabled: busy, onSelect: () => saveAs.mutate(current) },
    ...(figImport.available ? [{ kind: 'item', label: 'Import .fig file…', disabled: busy || figImport.running, onSelect: figImport.start } as MenuEntry] : []),
    ...(figImport.showReport ? [{ kind: 'item', label: 'Import report', onSelect: figImport.showReport } as MenuEntry] : []),
    { kind: 'item', label: 'Version history…', disabled: busy || !fileData, onSelect: () => setVersionsOpen(true) },
    ...(branch.data ? [
      { kind: 'item', label: 'Review branch…', disabled: busy || !branch.data.name, onSelect: () => setBranchOpen(true) } as MenuEntry,
      { kind: 'item', label: branch.data.name ? `Open ${branch.data.name}` : 'Original design is missing', disabled: busy || !branch.data.name, onSelect: () => { edit.reset(); setCurrent(branch.data!.source); setActivePage(''); setSelected(undefined); } } as MenuEntry,
    ] : []),
    { kind: 'separator' },
    { kind: 'item', label: 'Hide panels', shortcut: mac ? '⌘\\' : 'Ctrl+\\', onSelect: () => setPanels(false) },
    { kind: 'item', label: showGrids ? 'Hide layout grids' : 'Show layout grids', shortcut: shortcutLabel('toggleLayoutGrids', mac), onSelect: () => setShowGrids((shown) => !shown) },
    { kind: 'item', label: wireframe ? 'Exit outline mode' : 'Outline mode', shortcut: shortcutLabel('toggleOutlineMode', mac), onSelect: () => setWireframe((shown) => !shown) },
    { kind: 'item', label: rulers ? 'Hide rulers' : 'Show rulers', shortcut: mac ? '⇧R' : 'Shift+R', onSelect: () => setRulers((shown) => !shown) },
    { kind: 'item', label: showComments ? 'Hide comments' : 'Show comments', shortcut: mac ? '⇧C' : 'Shift+C', onSelect: () => setShowComments((shown) => !shown) },
    { kind: 'item', label: 'Keyboard shortcuts…', shortcut: mac ? '⌃⇧?' : 'Ctrl+Shift+?', onSelect: () => setShortcutsOpen(true) },
    ...(sharing ? [{ kind: 'item', label: 'Stop sharing designs with AI providers', onSelect: () => { useDesignConsent.setState({ allowed: {} }); setNotice('The agent asks again before it sends a design to an AI provider.'); } } as MenuEntry] : []),
    { kind: 'item', label: 'Back to designs', disabled: busy, onSelect: closeDesign },
  ];
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {error && (
        <div role="alert" className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm text-destructive">
          {error.message}
          {selectedDocument && <Button size="sm" variant="outline" type="button" disabled={busy} onClick={() => { edit.reset(); create.reset(); saveAs.reset(); void file.refetch(); }}>Reopen design</Button>}
        </div>
      )}
      {imageError && !error && (
        <div role="alert" className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm text-destructive">
          {imageError}
          <Button size="sm" variant="outline" type="button" onClick={() => setImageError(undefined)}>Dismiss</Button>
        </div>
      )}
      {openRequests}
      {openProblem && <OpenProblem message={openProblem} onDismiss={() => setOpenProblem('')} />}
      {figImport.element}
      {shortcutsOpen && <ShortcutsDialog mac={mac} onClose={() => setShortcutsOpen(false)} />}
      {quickActions && fileData && (
        <QuickActions mac={mac} onClose={() => setQuickActions(false)} onRun={(command) => runCommand(command)}
          commands={availableCommands(nodes.filter((item) => selection.includes(item.id)), fileData.history)} />
      )}
      {versionsOpen && current && fileData && (
        <VersionHistoryDialog location={current.location} id={current.id} revision={fileData.document.revision} onClose={() => setVersionsOpen(false)}
          onRestored={(view) => { edit.reset(); queryClient.setQueryData(documentKey(current), view); setNotice('Restored the version. Undo returns to the state before it.'); }}
          onBranched={(branch) => { edit.reset(); void queryClient.invalidateQueries({ queryKey: ['design', 'list'] }); setCurrent({ location: branch.location, id: branch.id }); setActivePage(''); setSelected(undefined); setNotice(`Opened the branch “${branch.name}”.`); }} />
      )}
      {branchOpen && branch.data && (
        <BranchReviewDialog location={current.location} id={current.id} name={fileData.document.name} images={images} onClose={() => setBranchOpen(false)}
          onDone={(view, direction, sourceName) => {
            edit.reset();
            show(view, view.location ?? current.location);
            setNotice(direction === 'merge' ? `Merged ${fileData.document.name} into ${sourceName}. Undo returns to the state before it.` : `Updated the branch from ${sourceName}. Undo returns to the state before it.`);
          }} />
      )}
      {batchRenaming && selection.length > 1 && (
        <BatchRenameDialog names={selectionRoots(nodes, selection).map((item) => item.name)} onClose={() => setBatchRenaming(false)}
          onRename={(names) => {
            const targets = selectionRoots(nodes, selection);
            setBatchRenaming(false);
            apply(targets.flatMap((item, index) => names[index] !== item.name ? [{ type: 'updateNode', id: item.id, patch: { name: names[index] } } as DesignOperation] : []));
          }} />
      )}
      {presenting && (
        <Presentation pages={presentedPages} pageId={page.id} startId={presenting} variables={fileData.document.variables} images={images} onClose={() => setPresenting(undefined)} />
      )}
      <input ref={imageInput} type="file" multiple hidden aria-label="Choose image file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => { void placeImage(event); }} />
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {panels && (
          <div className="flex w-16 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border bg-card py-2">
            <Button variant="ghost" size="icon-sm" type="button" aria-label="Show app navigation" title="Show app navigation" onClick={() => setAppNavigationOpen(true)}><Menu className="size-4" /></Button>
            <div role="tablist" aria-label="Layers and assets" aria-orientation="vertical" className="flex flex-col items-center gap-1">
              {([['layers', 'Layers', Layers], ['assets', 'Assets', Component], ['variables', 'Variables', SlidersHorizontal], ['comments', 'Comments', MessageCircle]] as const).map(([tab, label, Icon]) => (
                <button key={tab} type="button" role="tab" aria-selected={leftTab === tab} onClick={() => setLeftTab(tab)}
                  className="flex w-14 flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-muted-foreground hover:bg-muted aria-selected:bg-muted aria-selected:text-foreground"><Icon className="size-4" aria-hidden />{label}</button>
              ))}
            </div>
          </div>
        )}
        {panels && (
          <aside aria-label="Pages and layers" style={{ width: sideWidth }} className="relative flex shrink-0 flex-col border-r border-border bg-card">
            <SideResizer width={sideWidth} onChange={setSideWidth} limits={designSideLimits} label="Resize layers panel" />
            <header className="flex shrink-0 items-start gap-0.5 border-b border-border px-1.5 py-2">
              <div className="min-w-0 flex-1 px-1">
                <h1 className="truncate text-sm font-semibold" title={fileData.document.name}>{fileData.document.name}</h1>
                <p className="flex min-w-0 gap-1 text-xs text-muted-foreground">
                  <span className="truncate" title={current.location.kind === 'file' ? current.location.path : undefined}>
                    {current.location.kind === 'library' ? 'Drafts' : current.location.kind === 'project' ? `Project · ${locationLabel(current.location)}` : locationLabel(current.location)}{branch.data?.name ? ` · Branch of ${branch.data.name}` : ''}
                  </span>
                  <span aria-hidden>·</span>
                  <span className="shrink-0" aria-live="polite">{edit.isPending ? 'Saving…' : edit.error ? 'Last edit failed' : 'Saved'}</span>
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" type="button" aria-label="File menu" title="File menu" />}><ChevronDown className="size-4" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {fileEntries.map((entry, index) => entry.kind === 'separator' ? <DropdownMenuSeparator key={index} />
                    : entry.kind === 'item' && <DropdownMenuItem key={entry.label} disabled={entry.disabled} onClick={entry.onSelect}>{entry.label}{entry.shortcut && <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="ghost" size="icon-sm" type="button" aria-label="Close design" title="Back to designs" disabled={busy} onClick={closeDesign}><X className="size-4" /></Button>
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-3">
              {leftTab === 'layers' && <PageList pages={pages} activeId={page?.id} busy={busy}
                onSelect={(id) => { setActivePage(id); setSelected(undefined); }}
                onAdd={() => {
                  const id = crypto.randomUUID();
                  apply([{ type: 'addPage', id, name: `Page ${pages.length + 1}` }], () => { setActivePage(id); setSelected(undefined); });
                }}
                onRename={(id, label) => apply([{ type: 'renamePage', id, name: label }])}
                onRemove={(id) => apply([{ type: 'removePage', id }], () => { if (id === page?.id) { setActivePage(''); setSelected(undefined); } })}
                onMove={(id, index) => apply([{ type: 'reorderPage', id, index }])} />}
              {leftTab === 'comments' && current ? (
                <CommentsPanel key={selectedDocument} comments={comments} showResolved={showResolved} onShowResolved={setShowResolved} pageId={page.id} nodes={nodes} selection={selection}
                  onReveal={(id) => { setSelection([id]); setLeftTab('layers'); }} />
              ) : leftTab === 'variables' ? (
                <VariablesPanel variables={fileData.document.variables} pageId={page.id} pageModes={page.variableModes} busy={busy} apply={apply} />
              ) : leftTab === 'assets' ? (
                <section aria-label="Assets">
                  <AssetList components={components} pages={pages} busy={busy} onInsert={insertInstance} onReveal={(main) => { setActivePage(main.pageId); setSelection([main.id]); }} />
                  <LibrariesPanel location={current.location} id={current.id} revision={fileData.document.revision} busy={busy || takeItem.isPending} images={images}
                    onTake={(library, item) => { edit.reset(); takeItem.mutate({ library, item }); }} onNotice={setNotice}
                    onUpdated={(view) => { edit.reset(); queryClient.setQueryData(documentKey(current), view); }} />
                  {takeItem.error && <p role="alert" className="px-1 pt-2 text-xs text-destructive">{takeItem.error.message}</p>}
                </section>
              ) : (
              <section aria-label="Layers" data-tree-scroll className="-mx-2 min-h-0 flex-1 overflow-auto border-t border-border px-2 pb-1 pt-2">
                <LayerTree nodes={nodes} selection={selection} renaming={renaming} onRenaming={setRenaming}
                  onSelect={(id, mode) => {
                    // Shift ranges keep growing or shrinking from the last row clicked without Shift.
                    const anchor = rowAnchor.current && selection.includes(rowAnchor.current) ? rowAnchor.current : selection.at(-1);
                    rowAnchor.current = mode.range ? anchor : id;
                    setSelection((current) => mode.toggle ? toggleInSelection(current, id) : mode.range ? rangeInRows(mode.rows, anchor, id) : [id]);
                    setTool('select');
                  }}
                  onRename={(id, label) => apply([{ type: 'updateNode', id, patch: { name: label } }])}
                  onDrop={busy ? undefined : (ids, targetId, position) => runSelectionPlan(planLayerDrop(nodes, ids, targetId, position))}
                  onToggle={(target, field) => update(target, { [field]: !target[field] })}
                  menu={menuFor} />
              </section>
              )}
            </div>
          </aside>
        )}
            <DesignMenu label="Canvas actions" entries={() => menuFor(primary)}>
              <div className="relative flex min-h-0 min-w-0 flex-1">
                <DesignCanvas key={`${selectedDocument}:${page.id}`} nodes={nodes} selection={selection} tool={tool} busy={busy}
                  background={page.background} images={images} missingImages={missingImages} zoomSlot={panels ? zoomSlot : null} showGrids={showGrids} wireframe={wireframe}
                  onSelect={setSelection}
                  onMove={(ids, delta) => runSelectionPlan(planMove(nodes, ids, delta))}
                  onDuplicate={(ids, delta) => runSelectionPlan(planDuplicateMove(nodes, ids, delta, ids.map(() => crypto.randomUUID())))}
                  onScale={(target, factor, place) => apply([{ type: 'scaleNode', id: target.id, factor }, { type: 'updateNode', id: target.id, patch: place }])}
                  onView={(center) => { viewCenter.current = center; }}
                  onDraw={(shape, bounds) => {
                    const id = crypto.randomUUID();
                    if (shape === 'image') {
                      const [image, ...rest] = pendingImages;
                      if (!image) return setTool('select');
                      const { name: imageName, width, height, ...asset } = image;
                      const { parentId, origin } = drawParent(nodes, bounds);
                      // A click places the image at its own size, a drag in the box drawn.
                      const size = bounds.placed ? { width, height } : { width: bounds.width, height: bounds.height };
                      apply([
                        { type: 'setAsset', id: asset.sha256, asset },
                        { type: 'addNode', id, pageId: page.id, parentId, kind: 'rectangle', name: imageName, x: origin.x, y: origin.y, ...size, fill: null },
                        { type: 'updateNode', id, patch: { assetId: asset.sha256, lockAspectRatio: true } },
                      ], () => { setSelected(id); setPendingImages(rest); if (!rest.length) setTool('select'); });
                      return;
                    }
                    const label = tools.find((entry) => entry.value === shape)?.name ?? shape;
                    // A shape drawn inside a frame or section becomes its child, as in the reference editor.
                    const { parentId, origin } = drawParent(nodes, bounds, shape === 'section');
                    const line = shape === 'line' || shape === 'arrow';
                    const { rotation, placed, ...box } = bounds;
                    const patch: DesignPatch = {
                      // New frames clip their content, as in the reference editor.
                      ...(shape === 'frame' ? { clipsContent: true } : {}),
                      ...(line ? { stroke: '#e8eaf2', strokeWidth: 2, ...(shape === 'arrow' ? { endArrow: true } : {}) } : {}),
                      ...(rotation ? { rotation } : {}),
                      // Clicked text grows with what is typed; a dragged text box keeps its size and wraps.
                      ...(shape === 'text' && placed ? { textResize: 'autoWidth' } : {}),
                    };
                    apply([{
                      type: 'addNode', id, pageId: page.id, parentId, kind: line ? 'line' : shape, name: label,
                      ...box, x: origin.x, y: origin.y,
                      fill: line || shape === 'slice' ? null : shape === 'frame' ? '#292d3b' : shape === 'section' ? '#24262e' : shape === 'text' ? '#e8eaf2' : '#859aff',
                      ...(shape === 'text' ? { text: 'Text' } : {}),
                    },
                    ...(Object.keys(patch).length ? [{ type: 'updateNode', id, patch } as DesignOperation] : [])],
                    () => { setSelected(id); setTool('select'); });
                  }}
                  onComment={(position, target) => { setOpenComment(undefined); setCommentDraft(anchorAt(position, target)); }}
                  overlay={showComments ? (view, size, hitTest) => (
                    <CommentPins view={view} size={size} nodes={nodes} pageId={page.id} comments={comments} draft={commentDraft} openId={openComment} showResolved={showResolved} hitTest={hitTest}
                      onOpen={setOpenComment} onDraft={(anchor) => { setCommentDraft(anchor); if (!anchor && tool === 'comment') setTool('select'); }} />
                  ) : undefined}
                  onTextPath={textOnPath}
                  onPath={(bounds, path, closed, pencil) => {
                    const id = crypto.randomUUID();
                    const { parentId, origin } = drawParent(nodes, bounds);
                    apply([
                      { type: 'addNode', id, pageId: page.id, parentId, kind: 'vector', name: 'Vector', ...bounds, x: origin.x, y: origin.y, fill: null },
                      { type: 'updateNode', id, patch: { path, closed, stroke: '#e8eaf2', strokeWidth: 2 } },
                    ], () => { setSelected(id); if (!pencil) setTool('select'); });
                  }}
                  onTransform={(target, patch) => update(target, patch)}
                  onText={(target, text) => update(target, target.textRanges?.length ? { text, textRanges: followEdit(target.textRanges, target.text ?? '', text) } : { text })}
                  sampling={sampling}
                  guides={rulers ? page.guides ?? [] : undefined} onGuides={(guides) => apply([{ type: 'setGuides', pageId: page.id, guides }])}
                  onSample={(color) => {
                    setSampling(false);
                    const targets = nodes.filter((item) => selection.includes(item.id));
                    if (targets.length) apply(targets.map((item) => ({ type: 'updateNode', id: item.id, patch: item.gradient ? { fill: color, gradient: null } : { fill: color } } as DesignOperation)));
                  }}
                  onTextStyle={(target, text, textRanges) => update(target, text === (target.text ?? '') ? { textRanges } : { text, textRanges })}
                />
                {toolbar}
                <AgentConsentPrompt />
                {/* Over the canvas, so a notice never moves the layers under the pointer. */}
                {notice && !error && <p role="status" className="pointer-events-none absolute left-1/2 top-10 z-20 max-w-[min(28rem,80%)] -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-1.5 text-center text-sm text-popover-foreground shadow-md">{notice}</p>}
                {!panels && <Button variant="outline" size="sm" type="button" className={`absolute z-10 ${rulers ? 'left-8 top-8' : 'left-3 top-3'}`} onClick={() => setPanels(true)}>Show panels</Button>}
              </div>
            </DesignMenu>
        {panels && (
              <div style={{ width: propertiesWidth }} className="relative shrink-0">
              <PanelResizer width={propertiesWidth} onChange={setPropertiesWidth} limits={propertySideLimits} label="Resize properties panel" />
              <aside aria-label="Design properties" className="h-full overflow-y-auto border-l border-border bg-card">
                <div className="flex h-11 items-center justify-between gap-0.5 border-b border-border px-1.5">
                  <div role="tablist" aria-label="Property modes" className="flex items-center gap-0.5">
                    {(['design', 'prototype', 'dev'] as const).map((tab) => (
                      <button key={tab} type="button" role="tab" aria-selected={rightTab === tab} title={tab === 'dev' ? 'Dev Mode' : undefined} onClick={() => setRightTab(tab)}
                        className="rounded px-1 py-1 text-xs font-semibold text-muted-foreground aria-selected:bg-muted aria-selected:text-foreground">{{ design: 'Design', prototype: 'Prototype', dev: 'Dev' }[tab]}</button>
                    ))}
                  </div>
                  <Button variant="ghost" size="icon-xs" type="button" aria-label="Present prototype" title={`Present (${mac ? '⌥⌘↵' : 'Ctrl+Alt+Enter'})`} onClick={() => present()}><Play className="size-3.5" /></Button>
                  <div ref={setZoomSlot} className="flex items-center" />
                </div>
                {rightTab === 'prototype' && (
                  <PrototypePanel node={node} nodes={nodes} variables={fileData.document.variables} flows={page.flows ?? []} pageId={page.id} busy={busy} apply={apply} onPresent={present} />
                )}
                {rightTab === 'dev' && (
                  <DevPanel node={node} parent={parent} variables={fileData.document.variables} layoutNotes={node && frameLayoutNotes(node.id, nodes)} onUpdate={node ? (patch) => update(node, patch) : undefined}
                    exportSlot={node && <ExportSection key={node.id} name={node.name} onExport={(scale, format, suffix) => exportLayer(nodes, node, scale, format, images, suffix)} />} />
                )}
                {rightTab === 'design' && tool === 'scale' && node && !node.mainId && (
                  <section aria-label="Scale" className={sectionStyle}>
                    <SectionTitle>Scale</SectionTitle>
                    <NumberInput key={`${node.id}:${fileData.document.revision}`} label="Scale factor" prefix="×" value={1} min={0.001} onCommit={(factor) => { if (factor !== 1) apply([{ type: 'scaleNode', id: node.id, factor: Math.min(factor, 1000) }]); }} />
                    <p className="text-[11px] text-muted-foreground">Scales the layer with everything in it: text, strokes, corners and effects.</p>
                  </section>
                )}
                {rightTab === 'design' && selection.length > 0 && (
                  <AlignBar count={selection.length} hasParent={Boolean(primary?.parentId)} disabled={busy}
                    label={(command) => commandLabels[command]} shortcut={(command) => shortcutLabel(command, mac)} onAlign={(command) => runCommand(command)} />
                )}
                {rightTab === 'design' && selection.length > 1 && (
                  <section aria-label="Selection" className={sectionStyle}>
                    <p className="text-xs text-muted-foreground" aria-live="polite">{selection.length} layers selected</p>
                    <div role="group" aria-label="Boolean operations" className="flex flex-wrap gap-1">
                      {booleanCommands.map((command) => (
                        <Button key={command} type="button" variant="outline" size="xs" disabled={busy} title={`${commandLabels[command]} (${shortcutLabel(command, mac)})`} onClick={() => runCommand(command)}>{commandLabels[command].replace(' selection', '')}</Button>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => runCommand('flatten')}>{commandLabels.flatten}</Button>
                      <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => runCommand('useAsMask')}>{commandLabels.useAsMask}</Button>
                      {selectionRoots(nodes, selection).every((entry) => entry.kind === 'component') && <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => runCommand('combineAsVariants')}>{commandLabels.combineAsVariants}</Button>}
                    </div>
                  </section>
                )}
                {rightTab === 'design' && selection.length > 1 && (
                  <ExportSection name={`${selectionRoots(nodes, selection).length} layers`}
                    onExport={(scale, format, suffix) => exportLayers(nodes, selectionRoots(nodes, selection), scale, format, images, suffix)} />
                )}
                {rightTab !== 'design' || selection.length > 1 ? null : node
                  ? <Inspector key={`${node.id}:${fileData?.document.revision}`} node={node} parent={parent} live={!busy} update={(patch) => update(node, patch)} component={componentActions(node)} styles={styleActions}
                      exportSlot={<>
                        <LayerExtras node={node} allNodes={allNodes} variables={fileData.document.variables} update={(patch) => update(node, patch)} apply={apply} />
                        <ExportSection key={node.id} name={node.name} onExport={(scale, format, suffix) => exportLayer(nodes, node, scale, format, images, suffix)} />
                      </>}
                      onPickImage={['frame', 'component', 'instance', 'section', 'rectangle', 'ellipse', 'polygon', 'star', 'vector'].includes(node.kind) ? () => pickImage(node.id) : undefined}
                      onRestoreImage={node.assetId && missingImages.has(node.assetId) ? () => pickImage(node.id, node.assetId) : undefined} />
                  : (
                    <section aria-label="Page properties">
                      <div className={sectionStyle}>
                        <SectionTitle>Page</SectionTitle>
                        <ColorInput key={`${page.id}:${page.background ?? ''}`} label="Page background" value={page.background} fallback="#1b1c22" emptyLabel="Default" onAlpha={false}
                          onCommit={(background) => apply([{ type: 'setPageBackground', id: page.id, background }])}
                          onClear={() => apply([{ type: 'setPageBackground', id: page.id, background: null }])} />
                      </div>
                      <StylesPanel actions={styleActions} />
                      {nodes.length > 0 && <ExportSection key={page.id} name={page.name} onExport={async (scale, format, suffix) => {
                        const region = pageSlice(nodes, page.name);
                        if (!region) throw new Error('Nothing on this page is visible.');
                        return exportLayer(nodes, region, scale, format, images, suffix);
                      }} />}
                      <p className="p-3 text-xs text-muted-foreground">Select a layer to edit its properties.</p>
                    </section>
                  )}
              </aside>
            </div>
        )}
      </div>
    </div>
  );
}

export default function DesignPage() {
  const bridge = useSyncExternalStore(subscribe, available, serverSnapshot);
  const folder = useUiStore((state) => state.openedFolder);
  if (!bridge) {
    return (
      <section className="grid min-h-0 flex-1 place-content-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold">Design Studio</h1>
        <p className="text-sm text-muted-foreground">Open Design Studio in VibeForge Desktop.</p>
      </section>
    );
  }
  return <DesignWorkspace key={folder?.path ?? ''} projectPath={folder?.path} />;
}
