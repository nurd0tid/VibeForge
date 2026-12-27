'use client';

import { z } from 'zod';
import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { designRequest, isLibraryPage, locationKey, type DesignLocation, type DesignNode, type DesignOperation, type DesignPatch, type DesignRef, type DesignView } from '@/features/design/client';
import { askDesignConsent, mayShareDesign, requireDesignConsent } from '@/features/design/AgentConsent';
import { applyDesign } from '@/features/design/text-fit';
import { autoLayout, color, coordinate, designFrameOutline, designNodeForAgent, designNodeForAgentInspection, layerPatch, listDesignFramePage, listDesignLayerPage, normalizeCreatePosition, pageToParentPosition, rulerGuides, sharedStyle, size, toLayout, toPatch, toStyle, type AutoLayoutInput, type GuidesInput, type LayerPatchInput, type SharedStyleInput } from '@/lib/design-agent';
import { useAgentWorkbench, type AgentTool, type ToolOutcome } from '../registry';
import { designImageAttachment } from './design-image-attachments';
import { useUiStore } from '@/stores/ui.store';
import { resolveAttachedProjectRoot, workspaceProjectRoots } from '../workbenches';
import { designExportImagesInput, registerActiveDesignContext, registerActiveDesignTools, registerDesignImageExporter, type DesignExportImagesInput } from '../design-export-bridge';
import type { ToolRunContext } from '../registry';

/** Agent tools for Design Studio. Every change goes through the same `apply` / `undo` document commands as the canvas. */
type DesignAgentState = {
  view: DesignView | undefined;
  current: DesignRef | null;
  source: DesignLocation;
  pageId: string | undefined;
  selection: string[];
  setSelection: (ids: string[]) => void;
  setPage: (id: string) => void;
  openDesign: (view: DesignView, location: DesignLocation) => void;
};

const frameLike = new Set(['frame', 'section', 'component', 'group']);

const documentKey = (ref: DesignRef) => ['design', 'document', locationKey(ref.location), ref.id];

function summary(node: DesignNode) {
  return {
    id: node.id, name: node.name, kind: node.kind, parentId: node.parentId ?? null,
    x: Math.round(node.x), y: Math.round(node.y), width: Math.round(node.width), height: Math.round(node.height),
    cornerRadius: Math.round(node.cornerRadius), ...(node.cornerRadii ? { cornerRadii: node.cornerRadii } : {}),
    matrix: node.matrix.map((value) => Math.round(value * 1000) / 1000),
    ...(node.fill ? { fill: node.fill } : {}), ...(node.text !== undefined ? { text: node.text, fontSize: node.fontSize, textResize: node.textResize ?? 'fixed' } : {}),
    ...(node.extraFills?.length ? { extraFills: node.extraFills } : {}), ...(node.assetId ? { image: true, imageCrop: node.imageCrop ?? null } : {}),
    ...(node.fillStyle ? { fillStyle: node.fillStyle } : {}), ...(node.textStyle ? { textStyle: node.textStyle } : {}),
    ...(node.devStatus ? { devStatus: node.devStatus } : {}), ...(node.annotations?.length ? { annotations: node.annotations } : {}),
    ...(node.layout ? { autoLayout: node.layout } : {}), ...(node.visible ? {} : { hidden: true }), ...(node.locked ? { locked: true } : {}),
  };
}

function layerListing(node: DesignNode) {
  return {
    id: node.id, name: node.name, kind: node.kind, parentId: node.parentId ?? null,
    x: Math.round(node.x), y: Math.round(node.y), width: Math.round(node.width), height: Math.round(node.height),
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(node.assetId ? { hasImage: true } : {}),
    ...(node.visible ? {} : { hidden: true }),
  };
}

function designTools(state: DesignAgentState, queryClient: QueryClient): AgentTool[] {
  const { current } = state;
  let selectedIds = [...state.selection];
  const createDesign: AgentTool<{ name: string }> = {
    name: 'design_create_design', risk: 'write',
    description: 'Create and open a new Design Studio document in the current design source. Use this first when no design is open.',
    input: z.object({ name: z.string().min(1) }),
    preview: ({ name }) => `Create design "${name}"`,
    run: async ({ name }) => {
      const view = await designRequest<DesignView>({ action: 'create', location: state.source, name });
      const location = view.location ?? state.source;
      queryClient.setQueryData(documentKey({ location, id: view.id }), view);
      state.openDesign(view, location);
      return { output: { created: { id: view.id, name: view.document.name, pages: view.document.pages.map((page) => ({ id: page.id, name: page.name })) } } };
    },
  };
  if (!current) {
    return [createDesign].map((tool): AgentTool => ({
      ...tool,
      run: async (input, context) => {
        await requireDesignConsent(queryClient, context.signal, context.providerId);
        return tool.run(input, context);
      },
    }));
  }
  const latest = () => queryClient.getQueryData<DesignView>(documentKey(current)) ?? state.view;
  const nodesOnPage = (pageId = state.pageId) => (latest()?.scene.nodes ?? []).filter((node) => node.pageId === pageId);
  // A fresh native inspect is used for asset reads. The editor query can hold a view reconstructed from
  // incremental scene changes; image fills are authoritative in the native scene returned by `open`.
  const inspectCurrent = async () => {
    const view = latest();
    if (!view) throw new Error('No design is open.');
    return designRequest<DesignView>({ action: 'open', location: view.location ?? current.location, id: view.id });
  };
  const findNode = (id: string) => {
    const node = latest()?.scene.nodes.find((candidate) => candidate.id === id);
    if (!node) throw new Error(`No layer with id ${id} in this design.`);
    if (isLibraryPage(node.pageId)) throw new Error(`${node.name} comes from a library and is edited in the design that publishes it.`);
    return node;
  };
  async function apply(operations: DesignOperation[], label: string, select?: string[]): Promise<{ view: DesignView; undo: ToolOutcome['undo'] }> {
    const view = latest();
    if (!view) throw new Error('No design is open.');
    const location = view.location ?? current!.location;
    const next = await applyDesign(view, location, operations);
    queryClient.setQueryData(documentKey({ location: next.location ?? location, id: next.id }), next);
    if (select) {
      selectedIds = [...select];
      state.setSelection(select);
    }
    const revision = next.document.revision;
    return {
      view: next,
      undo: {
        label: `Undo ${label}`,
        run: async () => {
          const now = latest();
          if (!now) throw new Error('The design is no longer open.');
          if (now.document.revision !== revision) throw new Error('The design changed after this action. Use Undo in the editor to step back through later edits first.');
          const undone = await designRequest<DesignView>({ action: 'undo', location: now.location ?? location, id: now.id, revision });
          queryClient.setQueryData(documentKey({ location: undone.location ?? location, id: undone.id }), undone);
          return `${label} was undone.`;
        },
      },
    };
  }
  const parentCheck = (parentId: string | null | undefined) => {
    if (!parentId) return null;
    const parent = findNode(parentId);
    if (parent.pageId !== state.pageId) throw new Error('The parent layer is on another page.');
    if (!frameLike.has(parent.kind) || parent.mainId) throw new Error(`${parent.name} (${parent.kind}) cannot hold layers; choose a frame, section, group or component.`);
    return parent.id;
  };
  const positionForCreate = (parentId: string | undefined, x: number, y: number, width: number, height: number) =>
    normalizeCreatePosition(nodesOnPage(), parentId, x, y, width, height);
  const created = (view: DesignView, id: string) => {
    const node = view.scene.nodes.find((candidate) => candidate.id === id);
    return node ? summary(node) : { id };
  };

  const createFrame: AgentTool<{ name: string; x: number; y: number; width: number; height: number; fill?: string; parentId?: string; cornerRadius?: number; autoLayout?: AutoLayoutInput }> = {
    name: 'design_create_frame', risk: 'write',
    description: 'Create a frame on the current page (or inside parentId). x/y are relative to the parent, or the page when there is none. Optional auto layout.',
    input: z.object({ name: z.string().min(1), x: coordinate, y: coordinate, width: size, height: size, fill: color.optional(), parentId: z.string().optional(), cornerRadius: z.number().min(0).optional(), autoLayout: autoLayout.optional() }),
    preview: (input) => `Create frame "${input.name}" ${input.width}×${input.height} at ${input.x}, ${input.y}`,
    run: async (input) => {
      const pageId = state.pageId;
      if (!pageId) throw new Error('Open a page first.');
      const id = crypto.randomUUID();
      const patch: DesignPatch = { clipsContent: true, ...(input.cornerRadius !== undefined ? { cornerRadius: input.cornerRadius } : {}), ...(input.autoLayout ? { layout: toLayout(input.autoLayout) } : {}) };
      const position = positionForCreate(input.parentId, input.x, input.y, input.width, input.height);
      const { view, undo } = await apply([
        { type: 'addNode', id, pageId, parentId: parentCheck(input.parentId), kind: 'frame', name: input.name, x: position.x, y: position.y, width: input.width, height: input.height, fill: input.fill ?? '#ffffff' },
        { type: 'updateNode', id, patch },
      ], `create frame ${input.name}`, [id]);
      return { output: { created: created(view, id), ...(position.recoveredAbsolute ? { note: 'Recovered page-space coordinates into the parent-local space.' } : {}) }, undo };
    },
  };

  const createRectangle: AgentTool<{ name?: string; x: number; y: number; width: number; height: number; fill?: string; parentId?: string; cornerRadius?: number }> = {
    name: 'design_create_rectangle', risk: 'write',
    description: 'Create a rectangle on the current page or inside parentId (x/y relative to the parent).',
    input: z.object({ name: z.string().min(1).optional(), x: coordinate, y: coordinate, width: size, height: size, fill: color.optional(), parentId: z.string().optional(), cornerRadius: z.number().min(0).optional() }),
    preview: (input) => `Create rectangle ${input.width}×${input.height} at ${input.x}, ${input.y}`,
    run: async (input) => {
      if (!state.pageId) throw new Error('Open a page first.');
      const id = crypto.randomUUID();
      const position = positionForCreate(input.parentId, input.x, input.y, input.width, input.height);
      const operations: DesignOperation[] = [{ type: 'addNode', id, pageId: state.pageId, parentId: parentCheck(input.parentId), kind: 'rectangle', name: input.name ?? 'Rectangle', x: position.x, y: position.y, width: input.width, height: input.height, fill: input.fill ?? '#859aff' }];
      if (input.cornerRadius !== undefined) operations.push({ type: 'updateNode', id, patch: { cornerRadius: input.cornerRadius } });
      const { view, undo } = await apply(operations, 'create rectangle', [id]);
      return { output: { created: created(view, id), ...(position.recoveredAbsolute ? { note: 'Recovered page-space coordinates into the parent-local space.' } : {}) }, undo };
    },
  };

  const createText: AgentTool<{ text: string; x: number; y: number; parentId?: string; fontSize?: number; fill?: string; name?: string; width?: number }> = {
    name: 'design_create_text', risk: 'write',
    description: 'Create an editable text layer on the current page or inside parentId (x/y relative to the parent). With a width the text wraps to it; without one it stays on one line per paragraph.',
    input: z.object({ text: z.string().min(1), x: coordinate, y: coordinate, parentId: z.string().optional(), fontSize: z.number().min(1).optional(), fill: color.optional(), name: z.string().min(1).optional(), width: size.optional() }),
    preview: (input) => `Create text "${input.text}"`,
    run: async (input) => {
      if (!state.pageId) throw new Error('Open a page first.');
      const id = crypto.randomUUID();
      const fontSize = input.fontSize ?? 16;
      const longest = Math.max(...input.text.split('\n').map((line) => line.length));
      const width = input.width ?? Math.max(24, Math.ceil(longest * fontSize * 0.6));
      const height = Math.ceil(fontSize * 1.3 * input.text.split('\n').length);
      const position = positionForCreate(input.parentId, input.x, input.y, width, height);
      const { view, undo } = await apply([
        { type: 'addNode', id, pageId: state.pageId, parentId: parentCheck(input.parentId), kind: 'text', name: input.name ?? input.text, x: position.x, y: position.y, width, height, fill: input.fill ?? '#111111', text: input.text },
        // The box is measured with the real font as part of the same step.
        { type: 'updateNode', id, patch: { fontSize, textResize: input.width ? 'autoHeight' : 'autoWidth' } },
      ], 'create text', [id]);
      return { output: { created: created(view, id), ...(position.recoveredAbsolute ? { note: 'Recovered page-space coordinates into the parent-local space.' } : {}) }, undo };
    },
  };

  const updateLayer: AgentTool<{ id: string } & LayerPatchInput> = {
    name: 'design_update_layer', risk: 'write',
    description: 'Change properties of a layer. x/y are page coordinates (the tool converts them to the layer parent-local space); geometry, fill, image crop, text, textResize, auto-layout sizing, styles, opacity, visibility, Dev Mode status and annotations are supported.',
    input: z.object({ id: z.string(), ...layerPatch }),
    preview: (input) => `Update ${findNode(input.id).name}: ${Object.keys(input).filter((key) => key !== 'id').join(', ')}`,
    run: async ({ id, ...input }) => {
      const node = findNode(id);
      if (node.locked) throw new Error(`${node.name} is locked. Unlock it in the Layers panel first.`);
      const patch = toPatch(node, input, latest()?.document.styles);
      if (patch.x !== undefined || patch.y !== undefined) {
        const position = pageToParentPosition(nodesOnPage(), node, patch.x ?? node.x, patch.y ?? node.y);
        patch.x = position.x;
        patch.y = position.y;
      }
      if (!Object.keys(patch).length) throw new Error('Name at least one property to change.');
      const { view, undo } = await apply([{ type: 'updateNode', id, patch }], `update ${node.name}`, [id]);
      return { output: { updated: created(view, id) }, undo };
    },
  };

  const listStyles: AgentTool<Record<string, never>> = {
    name: 'design_list_styles', risk: 'read',
    description: 'List the shared paint and text styles of this design, and the ruler guides of the current page.',
    input: z.object({}),
    run: async () => {
      const view = latest();
      return { output: {
        styles: Object.entries(view?.document.styles ?? {}).map(([id, style]) => ({ id, ...style })),
        guides: view?.document.pages.find((page) => page.id === state.pageId)?.guides ?? [],
      } };
    },
  };

  const setStyle: AgentTool<SharedStyleInput> = {
    name: 'design_set_style', risk: 'write',
    description: 'Create a shared paint or text style, or change one by id. Every layer linked to a changed style follows it. Link layers with design_update_layer fillStyle or textStyle.',
    input: sharedStyle,
    preview: (input) => `${input.id ? 'Change' : 'Create'} style ${input.name ?? (input.id ? latest()?.document.styles?.[input.id]?.name ?? input.id : '')}`,
    run: async (input) => {
      const style = toStyle(input, latest()?.document.styles ?? {});
      const id = input.id ?? crypto.randomUUID();
      const { view, undo } = await apply([{ type: 'setStyle', id, style }], `${input.id ? 'change' : 'create'} style ${style.name}`);
      return { output: { style: { id, ...view.document.styles?.[id] }, linkedLayers: view.scene.nodes.filter((node) => !isLibraryPage(node.pageId) && (node.fillStyle === id || node.textStyle === id)).length }, undo };
    },
  };

  const deleteStyle: AgentTool<{ id: string }> = {
    name: 'design_delete_style', risk: 'destructive',
    description: 'Delete a shared style. Layers linked to it keep their current look and are no longer linked.',
    input: z.object({ id: z.string() }),
    preview: ({ id }) => `Delete style ${latest()?.document.styles?.[id]?.name ?? id}`,
    run: async ({ id }) => {
      const style = latest()?.document.styles?.[id];
      if (!style) throw new Error(`No style with id ${id}.`);
      const { undo } = await apply([{ type: 'setStyle', id, style: null }], `delete style ${style.name}`);
      return { output: { deleted: { id, name: style.name } }, undo };
    },
  };

  const setGuides: AgentTool<{ guides: GuidesInput }> = {
    name: 'design_set_guides', risk: 'write',
    description: 'Replace the ruler guides of the current page: vertical guides on axis x, horizontal on axis y, in page coordinates. An empty list removes them all.',
    input: z.object({ guides: rulerGuides }),
    preview: ({ guides }) => (guides.length ? `Set ${guides.length} ruler guide${guides.length === 1 ? '' : 's'}` : 'Remove every ruler guide'),
    run: async ({ guides }) => {
      if (!state.pageId) throw new Error('Open a page first.');
      const { undo } = await apply([{ type: 'setGuides', pageId: state.pageId, guides }], 'set guides');
      return { output: { guides } , undo };
    },
  };

  const setAutoLayout: AgentTool<{ id: string; autoLayout: AutoLayoutInput | null }> = {
    name: 'design_set_auto_layout', risk: 'write',
    description: 'Add, change or remove (null) auto layout on a frame or component: direction, gap, padding, primaryAlign, counterAlign (baseline for text in a row), wrap, or columns for a grid.',
    input: z.object({ id: z.string(), autoLayout: autoLayout.nullable() }),
    preview: (input) => `${input.autoLayout ? 'Set' : 'Remove'} auto layout on ${findNode(input.id).name}`,
    run: async ({ id, autoLayout: value }) => {
      const node = findNode(id);
      if (!['frame', 'component', 'instance'].includes(node.kind)) throw new Error(`${node.name} is a ${node.kind}; auto layout needs a frame or component.`);
      const { view, undo } = await apply([{ type: 'updateNode', id, patch: { layout: value ? toLayout(value) : null } }], `auto layout on ${node.name}`, [id]);
      return { output: { updated: created(view, id) }, undo };
    },
  };

  const deleteLayer: AgentTool<{ id: string }> = {
    name: 'design_delete_layer', risk: 'destructive',
    description: 'Delete a layer and everything inside it. Always asks the user first; can be undone from the action history or the editor.',
    input: z.object({ id: z.string() }),
    preview: (input) => { const node = findNode(input.id); return `Delete ${node.kind} "${node.name}" and its children`; },
    run: async ({ id }) => {
      const node = findNode(id);
      if (node.locked) throw new Error(`${node.name} is locked.`);
      const { undo } = await apply([{ type: 'removeNode', id }], `delete ${node.name}`, []);
      return { output: { deleted: { id, name: node.name } }, undo };
    },
  };

  const listPages: AgentTool<Record<string, never>> = {
    name: 'design_list_pages', risk: 'read',
    description: 'Inspect every non-library page in the open design in one call: page id/name, layer count, and top-level frame names and sizes. Use this first for a multi-page design to identify the real design page; then use design_list_layers with its pageId and paginate nextOffset when a complete tree is needed. Run it again when the user asks to refresh or the design may have changed.',
    input: z.object({}),
    run: async () => {
      const view = latest();
      if (!view) throw new Error('No design is open.');
      const pages = view.document.pages.filter((page) => !isLibraryPage(page.id));
      return { output: { currentPageId: state.pageId, pages: pages.map((page) => {
        const nodes = view.scene.nodes.filter((node) => node.pageId === page.id);
        return { id: page.id, name: page.name, layerCount: nodes.length, topLevel: nodes.filter((node) => !node.parentId).map((node) => ({ id: node.id, name: node.name, kind: node.kind, width: Math.round(node.width), height: Math.round(node.height), ...(node.text ? { text: node.text } : {}) })) };
      }) } };
    },
  };

  const openPage: AgentTool<{ pageId: string }> = {
    name: 'design_open_page', risk: 'read',
    description: 'Show a page from the current design in the Design Studio canvas by its page id. Use design_list_pages first when the user did not name a page. This changes navigation only, not design content.',
    input: z.object({ pageId: z.string().min(1) }),
    run: async ({ pageId }) => {
      const page = latest()?.document.pages.find((candidate) => candidate.id === pageId && !isLibraryPage(candidate.id));
      if (!page) throw new Error(`Page ${pageId} was not found in this design.`);
      state.setPage(page.id);
      return { output: { openedPage: { id: page.id, name: page.name } } };
    },
  };

  const listLayers: AgentTool<{ pageId?: string; parentId?: string; offset?: number; limit?: number; imagesOnly?: boolean }> = {
    name: 'design_list_layers', risk: 'read',
    description: 'Read the layer listing for one page. By default returns every matching layer in one call. Pass pageId for a non-active page, parentId for direct children of one frame/group, imagesOnly=true to find image-filled nodes, or offset/limit when you explicitly want a page of results.',
    input: z.object({ pageId: z.string().optional(), parentId: z.string().optional(), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).optional(), imagesOnly: z.boolean().optional() }),
    run: async ({ pageId = state.pageId, parentId, offset = 0, limit, imagesOnly = false }) => {
      const targetParentId = parentId?.trim() || undefined;
      const view = imagesOnly ? await inspectCurrent() : latest();
      const page = view?.document.pages.find((candidate) => candidate.id === pageId);
      if (!page || isLibraryPage(page.id)) throw new Error(`Page ${pageId ?? '(none)'} was not found in this design.`);
      const pageNodes = (view?.scene.nodes ?? []).filter((node) => node.pageId === pageId);
      const matchingCount = pageNodes.filter((node) => (targetParentId === undefined || node.parentId === targetParentId) && (!imagesOnly || Boolean(node.assetId))).length;
      const pageSlice = listDesignLayerPage(pageNodes, { parentId: targetParentId, offset, limit: limit ?? matchingCount, imagesOnly });
      return { output: { pageId: page.id, page: page.name, pageNodeCount: pageNodes.length, imageNodeCount: pageNodes.filter((node) => node.assetId).length, ...(targetParentId ? { parentId: targetParentId } : {}), imagesOnly, count: pageSlice.count, offset: pageSlice.offset, layers: pageSlice.layers.map(layerListing), nextOffset: pageSlice.nextOffset } };
    },
  };

  const inspectFrame: AgentTool<{ frameName: string; pageId?: string; offset?: number; limit?: number; imageOffset?: number; imageLimit?: number }> = {
    name: 'design_inspect_frame', risk: 'read',
    description: 'Read one named Figma frame with exact dimensions, ordered sections, nested layer geometry, visual properties, visible text, embedded-image IDs and rendered vector paths. Vector paths are returned as equivalent SVG path data to keep the complete frame readable by the model. Import-only metadata is preserved in the local design and is not needed to reproduce the rendered page. This structural read does not send image pixels. Match frameName against the real frame name shown by design_list_pages; include pageId if names collide. Optional offset/limit paginate layers. Set imageLimit above zero only when image pixels are needed to identify or compare actual image content.',
    input: z.object({ frameName: z.string().trim().min(1), pageId: z.string().optional(), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).optional(), imageOffset: z.number().int().min(0).optional(), imageLimit: z.number().int().min(0).optional() }),
    run: async ({ frameName, pageId, offset = 0, limit, imageOffset = 0, imageLimit = 0 }) => {
      const view = await inspectCurrent();
      const pages = view.document.pages.filter((page) => !isLibraryPage(page.id) && (!pageId || page.id === pageId));
      const pageNodes = view.scene.nodes.filter((node) => pages.some((page) => page.id === node.pageId));
      const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
      const requestedName = normalize(frameName);
      const candidates = pageNodes.filter((node) => frameLike.has(node.kind) && normalize(node.name) === requestedName);
      const matches = candidates.length ? candidates : pageNodes.filter((node) => frameLike.has(node.kind) && normalize(node.name).includes(requestedName));
      if (matches.length !== 1) {
        return { output: { found: matches.length, candidates: matches.map((node) => ({ id: node.id, name: node.name, pageId: node.pageId, page: pages.find((page) => page.id === node.pageId)?.name, width: Math.round(node.width), height: Math.round(node.height) })), note: matches.length ? 'Several frames match. Call again with a more specific exact frameName and pageId.' : 'No frame matched. Use the exact frame name from design_list_pages.' } };
      }
      const frame = matches[0];
      const page = view.document.pages.find((candidate) => candidate.id === frame.pageId)!;
      const scopedNodes = view.scene.nodes.filter((node) => node.pageId === frame.pageId);
      const allFrameNodes = listDesignFramePage(scopedNodes, frame.id, { limit: scopedNodes.length }).layers;
      const framePage = listDesignFramePage(scopedNodes, frame.id, { offset, limit: limit ?? allFrameNodes.length });
      const images = allFrameNodes.filter((node) => node.assetId);
      const uniqueImages = [...new Map(images.map((node) => [node.assetId!, node])).values()];
      const effectiveImageLimit = imageLimit ?? uniqueImages.length;
      const imageBatch = uniqueImages.slice(imageOffset, imageOffset + effectiveImageLimit);
      const attachments = [];
      const returned: { nodeId: string; layer: string; file: string; size: number; mediaType: string }[] = [];
      const unavailable: { nodeId: string; layer: string; reason: string }[] = [];
      if (effectiveImageLimit > 0) {
        for (const node of imageBatch) {
          try {
            const asset = await designRequest<{ mediaType: string; data: string }>({ action: 'get-image', location: view.location ?? current!.location, id: view.id, sha256: node.assetId! });
            const attachment = await designImageAttachment({ id: node.assetId!, name: node.name, mediaType: asset.mediaType, data: asset.data });
            attachments.push(attachment);
            returned.push({ nodeId: node.id, layer: node.name, file: attachment.name, size: attachment.size, mediaType: attachment.mimeType });
          } catch (error) {
            unavailable.push({ nodeId: node.id, layer: node.name, reason: error instanceof Error ? error.message : String(error) });
          }
        }
      }
      return {
        output: {
          page: page.name, pageId: page.id,
          frame: designNodeForAgent(frame), frameLayerCount: framePage.count,
          // The full text and image mapping is already present in the nested
          // layer list below. Keep the outline structural so it does not send
          // a second copy of every text string and image layer to the model.
          sectionOutline: designFrameOutline(scopedNodes, frame.id).map(({ id, name, kind, x, y, width, height, textCount, imageCount }) => ({ id, name, kind, x, y, width, height, textCount, imageCount })),
          offset, layers: framePage.layers.map(designNodeForAgentInspection), nextOffset: framePage.nextOffset,
          imageNodeCount: images.length, uniqueImageCount: uniqueImages.length, imageOffset,
          returnedImages: returned, unavailableImages: unavailable,
          ...(effectiveImageLimit > 0 ? { nextImageOffset: imageOffset + imageBatch.length < uniqueImages.length ? imageOffset + imageBatch.length : null } : {}),
          note: 'Layer geometry, visible text and styles are from the imported Figma document. Returned image attachments contain original embedded image pixels, not a generated canvas screenshot.',
        },
        ...(attachments.length ? { attachments } : {}),
      };
    },
  };

  const readSelection: AgentTool<Record<string, never>> = {
    name: 'design_read_selection', risk: 'read',
    description: 'Read the layers the user has selected, with all their visible properties.',
    input: z.object({}),
    run: async () => {
      const nodes = nodesOnPage();
      return { output: { selected: selectedIds.map((id) => nodes.find((node) => node.id === id)).filter(Boolean).map((node) => summary(node!)) } };
    },
  };

  const readImages: AgentTool<{ pageId?: string; nodeIds?: string[]; offset?: number; limit?: number }> = {
    name: 'design_read_images', risk: 'read',
    description: 'Read embedded Figma image pixels only when the user asks what an image depicts or when a visual comparison genuinely needs the pixels. Prefer exact nodeIds for the specific image(s) in question; do not use this for frame dimensions, layout, text, typography, spacing, or other properties available from layer metadata. Returns original image assets, never a canvas screenshot.',
    input: z.object({ pageId: z.string().optional(), nodeIds: z.array(z.string()).optional(), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).optional() }),
    run: async ({ pageId = state.pageId, nodeIds, offset = 0, limit }) => {
      const view = await inspectCurrent();
      const page = view?.document.pages.find((candidate) => candidate.id === pageId && !isLibraryPage(candidate.id));
      if (!view || !page) throw new Error(`Page ${pageId ?? '(none)'} was not found in this design.`);
      // Models may serialize an omitted optional ID filter as an empty array. Treat that as no filter,
      // otherwise a perfectly valid offset/limit batch is silently reported as having zero images.
      const requested = nodeIds?.length ? new Set(nodeIds) : null;
      const pageNodes = view.scene.nodes.filter((node) => node.pageId === page.id);
      const imageNodes = pageNodes.filter((node) => node.assetId);
      const candidates = imageNodes.filter((node) => !requested || requested.has(node.id));
      const unique = [...new Map(candidates.map((node) => [node.assetId!, node])).values()];
      const batch = unique.slice(offset, offset + (limit ?? unique.length));
      const attachments = [];
      const returned: { nodeId: string; layer: string; file: string; size: number; mediaType: string }[] = [];
      const unavailable: { id: string; name: string; reason: string }[] = [];
      for (const node of batch) {
        try {
          const asset = await designRequest<{ mediaType: string; data: string }>({ action: 'get-image', location: view.location ?? current!.location, id: view.id, sha256: node.assetId! });
          const attachment = await designImageAttachment({ id: node.assetId!, name: node.name, mediaType: asset.mediaType, data: asset.data });
          attachments.push(attachment);
          returned.push({ nodeId: node.id, layer: node.name, file: attachment.name, size: attachment.size, mediaType: attachment.mimeType });
        } catch (error) {
          unavailable.push({ id: node.id, name: node.name, reason: error instanceof Error ? error.message : String(error) });
        }
      }
      return {
        output: {
          page: page.name, pageId: page.id, pageNodeCount: pageNodes.length, imageNodeCount: imageNodes.length,
          imageCount: unique.length, offset, ...(nodeIds ? { requestedNodeIds: nodeIds, matchedNodeIds: candidates.map((node) => node.id), missingNodeIds: nodeIds.filter((id) => !candidates.some((node) => node.id === id)) } : {}),
          returned, unavailable, nextOffset: offset + batch.length < unique.length ? offset + batch.length : null,
          note: attachments.length ? 'The returned image attachments contain pixels from the embedded Figma assets.' : unique.length ? 'Image nodes were found, but no image attachment could be read in this range; see unavailable for exact failures.' : 'No nodes with embedded image asset IDs matched this page and request. This reports scene data, not whether pixels appear elsewhere in the canvas.',
        },
        ...(attachments.length ? { attachments } : {}),
      };
    },
  };

  const exportImages: AgentTool<{ pageId?: string; frameName?: string; nodeIds?: string[]; root?: string; folder?: string }> = {
    name: 'design_export_images', risk: 'write',
    description: 'Export the original embedded image assets from the requested Figma page or named frame into the attached Workspace project. Defaults to the current Design Studio page and the project assets/ folder. Saves real image bytes with usable filenames and returns their relative paths so generated HTML can reference them. This is a file export, not a canvas screenshot.',
    input: designExportImagesInput,
    preview: ({ frameName, folder }) => `Export embedded Figma images${frameName ? ` from ${frameName}` : ''} to ${folder || 'assets'}/`,
    run: async ({ pageId = state.pageId, frameName, nodeIds, root: requestedRoot, folder = 'assets' }, { signal }) => {
      const view = await inspectCurrent();
      const page = view.document.pages.find((candidate) => candidate.id === pageId && !isLibraryPage(candidate.id));
      if (!page) throw new Error(`The requested Design Studio page could not be found.`);
      const pageNodes = view.scene.nodes.filter((node) => node.pageId === page.id);
      let scope = pageNodes;
      if (frameName) {
        const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
        const wanted = normalize(frameName);
        const matches = pageNodes.filter((node) => frameLike.has(node.kind) && normalize(node.name) === wanted);
        if (matches.length !== 1) throw new Error(matches.length ? `More than one frame is named “${frameName}”; provide a page with a unique frame name.` : `Frame “${frameName}” was not found on ${page.name}.`);
        const frame = matches[0];
        scope = listDesignFramePage(pageNodes, frame.id, { limit: pageNodes.length }).layers;
      }
      const requested = nodeIds?.length ? new Set(nodeIds) : null;
      const candidates = scope.filter((node) => node.assetId && (!requested || requested.has(node.id)));
      const unique = [...new Map(candidates.map((node) => [node.assetId!, node])).values()];
      if (!unique.length) return { output: { page: page.name, frame: frameName ?? null, exported: [], unavailable: [], note: requested ? 'No matching image layers were found in this page or frame.' : 'This page or frame has no embedded image assets.' } };

      const ui = useUiStore.getState();
      const roots = workspaceProjectRoots(ui.openedFolder, null, ui.workspaceFolders);
      const projectRoot = resolveAttachedProjectRoot(requestedRoot, ui.openedFolder?.path ?? roots[0]?.path, roots);
      if (!projectRoot) throw new Error('Open or attach the destination project in Workspace before exporting Figma assets.');
      const safeFolder = folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (!safeFolder || safeFolder.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Choose a folder path inside the project, such as assets.');
      const safeStem = (name: string) => name.normalize('NFKD').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'figma-image';
      const extension = (mime: string) => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tiff' } as Record<string, string>)[mime.toLowerCase()] ?? null;
      const exported: { layer: string; nodeId: string; path: string; bytes: number; sha256: string; unchanged?: boolean }[] = [];
      const unavailable: { layer: string; nodeId: string; reason: string }[] = [];
      for (const node of unique) {
        if (signal.aborted) throw new Error('Image export was stopped.');
        try {
          const asset = await designRequest<{ mediaType: string; data: string }>({ action: 'get-image', location: view.location ?? current!.location, id: view.id, sha256: node.assetId! });
          const ext = extension(asset.mediaType);
          if (!ext) throw new Error(`The embedded asset format ${asset.mediaType} cannot be saved as a supported image file.`);
          const bytes = Uint8Array.from(atob(asset.data), (character) => character.charCodeAt(0));
          const filename = `${safeStem(node.name)}-${node.assetId!.slice(0, 12)}.${ext}`;
          const relativePath = `${safeFolder}/${filename}`;
          const response = await fetch(`/api/workspace/asset?root=${encodeURIComponent(projectRoot)}&path=${encodeURIComponent(relativePath)}`, { method: 'PUT', headers: { 'Content-Type': asset.mediaType, 'X-VibeForge-Client': 'workbench' }, body: bytes, signal });
          const result = await response.json().catch(() => ({})) as { error?: string; path?: string; bytes?: number; sha256?: string; unchanged?: boolean };
          if (!response.ok) throw new Error(result.error ?? `Workspace rejected the asset (${response.status}).`);
          exported.push({ layer: node.name, nodeId: node.id, path: result.path ?? relativePath, bytes: result.bytes ?? bytes.byteLength, sha256: result.sha256 ?? node.assetId!, ...(result.unchanged ? { unchanged: true } : {}) });
        } catch (error) {
          unavailable.push({ layer: node.name, nodeId: node.id, reason: error instanceof Error ? error.message : String(error) });
        }
      }
      return { output: { page: page.name, frame: frameName ?? null, project: projectRoot, exported, unavailable, exportedCount: exported.length, unavailableCount: unavailable.length, note: unavailable.length ? 'Each exported path is a real embedded Figma image. Unavailable entries include the exact failure; no placeholder image was created.' : 'Original embedded image bytes were saved in the Workspace project and can be referenced by the returned relative paths.' } };
    },
  };

  const select: AgentTool<{ ids: string[] }> = {
    name: 'design_select', risk: 'read',
    description: 'Select layers on the current page so the user sees them highlighted (changes no content).',
    input: z.object({ ids: z.array(z.string()) }),
    run: async ({ ids }) => {
      const known = new Set(nodesOnPage().map((node) => node.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length) throw new Error(`Not on this page: ${missing.join(', ')}`);
      selectedIds = [...ids];
      state.setSelection(ids);
      return { output: { selected: ids.length } };
    },
  };

  // Every tool answers the model with parts of the design, so each one waits for the user's permission first.
  return [listPages, openPage, readSelection, listLayers, inspectFrame, readImages, exportImages, select, createFrame, createRectangle, createText, updateLayer, setAutoLayout, deleteLayer, listStyles, setStyle, deleteStyle, setGuides].map((tool): AgentTool => ({
    ...tool,
    run: async (input, context) => {
      await requireDesignConsent(queryClient, context.signal, context.providerId);
      return (tool as AgentTool).run(input, context);
    },
  }));
}

export function useDesignAgent(state: DesignAgentState) {
  const queryClient = useQueryClient();
  const context = (providerId?: string) => {
    const view = state.current ? queryClient.getQueryData<DesignView>(documentKey(state.current)) ?? state.view : undefined;
    if (!view) return { design: null, note: 'No design is open yet. Use design_create_design first to create and open a new Design Studio document, then use the design tools to build it.' };
    if (!mayShareDesign(queryClient, providerId)) return { design: 'open', note: 'The user has not yet allowed sending this design to you. Call a design tool when the request needs it; the user is asked then.' };
    const page = view.document.pages.find((candidate) => candidate.id === state.pageId);
    const nodes = view.scene.nodes.filter((node) => node.pageId === state.pageId);
    return {
      design: view.document.name, revision: view.document.revision, page: page?.name,
      visualInspection: 'Use design_read_images only when image contents themselves need inspection or a specific visual comparison needs pixels. Frame geometry, placement, text, typography and styles come from the design scene metadata; do not fetch image pixels just to understand those properties.',
      pages: view.document.pages.filter((candidate) => !isLibraryPage(candidate.id)).map((candidate) => {
        const pageNodes = view.scene.nodes.filter((node) => node.pageId === candidate.id);
        return { id: candidate.id, name: candidate.name, layerCount: pageNodes.length, topLevel: pageNodes.filter((node) => !node.parentId).map((node) => ({ id: node.id, name: node.name, kind: node.kind, width: Math.round(node.width), height: Math.round(node.height), ...(node.text ? { text: node.text } : {}) })) };
      }),
      layerCount: nodes.length, topLevel: nodes.filter((node) => !node.parentId).map(summary),
      selection: state.selection.map((id) => nodes.find((node) => node.id === id)).filter(Boolean).map((node) => summary(node!)),
      canUndo: view.history.canUndo,
    };
  };
  useEffect(() => {
    const tools = designTools(state, queryClient);
    const exporter = tools.find((tool) => tool.name === 'design_export_images');
    registerActiveDesignTools(tools);
    registerActiveDesignContext(context);
    registerDesignImageExporter(exporter?.run as ((input: DesignExportImagesInput, context: ToolRunContext) => Promise<ToolOutcome>) | undefined);
  });
  useAgentWorkbench('design', {
    label: 'Design Studio',
    sharing: { allowed: (providerId) => mayShareDesign(queryClient, providerId), ask: (signal, providerId) => askDesignConsent(queryClient, signal, providerId, true) },
    context,
    tools: designTools(state, queryClient),
  });
}
