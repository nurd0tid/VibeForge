'use client';

import { z } from 'zod';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { designRequest, isLibraryPage, locationKey, type DesignLocation, type DesignNode, type DesignOperation, type DesignPatch, type DesignRef, type DesignView } from '@/features/design/client';
import { askDesignConsent, mayShareDesign, requireDesignConsent } from '@/features/design/AgentConsent';
import { applyDesign } from '@/features/design/text-fit';
import { autoLayout, color, coordinate, layerPatch, normalizeCreatePosition, pageToParentPosition, rulerGuides, sharedStyle, size, toLayout, toPatch, toStyle, type AutoLayoutInput, type GuidesInput, type LayerPatchInput, type SharedStyleInput } from '@/lib/design-agent';
import { useAgentWorkbench, type AgentTool, type ToolOutcome } from '../registry';

/** Agent tools for Design Studio. Every change goes through the same `apply` / `undo` document commands as the canvas. */
type DesignAgentState = {
  view: DesignView | undefined;
  current: DesignRef | null;
  source: DesignLocation;
  pageId: string | undefined;
  selection: string[];
  setSelection: (ids: string[]) => void;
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
    ...(node.fill ? { fill: node.fill } : {}), ...(node.text !== undefined ? { text: node.text.slice(0, 200), fontSize: node.fontSize, textResize: node.textResize ?? 'fixed' } : {}),
    ...(node.extraFills?.length ? { extraFills: node.extraFills } : {}), ...(node.assetId ? { image: true, imageCrop: node.imageCrop ?? null } : {}),
    ...(node.fillStyle ? { fillStyle: node.fillStyle } : {}), ...(node.textStyle ? { textStyle: node.textStyle } : {}),
    ...(node.devStatus ? { devStatus: node.devStatus } : {}), ...(node.annotations?.length ? { annotations: node.annotations } : {}),
    ...(node.layout ? { autoLayout: node.layout } : {}), ...(node.visible ? {} : { hidden: true }), ...(node.locked ? { locked: true } : {}),
  };
}

function designTools(state: DesignAgentState, queryClient: QueryClient): AgentTool[] {
  const { current } = state;
  let selectedIds = [...state.selection];
  const createDesign: AgentTool<{ name: string }> = {
    name: 'design_create_design', risk: 'write',
    description: 'Create and open a new Design Studio document in the current design source. Use this first when no design is open.',
    input: z.object({ name: z.string().min(1).max(80) }),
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
  const nodesOnPage = () => (latest()?.scene.nodes ?? []).filter((node) => node.pageId === state.pageId);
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
    input: z.object({ name: z.string().min(1).max(80), x: coordinate, y: coordinate, width: size, height: size, fill: color.optional(), parentId: z.string().max(80).optional(), cornerRadius: z.number().min(0).max(1000).optional(), autoLayout: autoLayout.optional() }),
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
    input: z.object({ name: z.string().min(1).max(80).optional(), x: coordinate, y: coordinate, width: size, height: size, fill: color.optional(), parentId: z.string().max(80).optional(), cornerRadius: z.number().min(0).max(1000).optional() }),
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
    input: z.object({ text: z.string().min(1).max(2000), x: coordinate, y: coordinate, parentId: z.string().max(80).optional(), fontSize: z.number().min(1).max(400).optional(), fill: color.optional(), name: z.string().min(1).max(80).optional(), width: size.optional() }),
    preview: (input) => `Create text "${input.text.slice(0, 40)}"`,
    run: async (input) => {
      if (!state.pageId) throw new Error('Open a page first.');
      const id = crypto.randomUUID();
      const fontSize = input.fontSize ?? 16;
      const longest = Math.max(...input.text.split('\n').map((line) => line.length));
      const width = input.width ?? Math.max(24, Math.ceil(longest * fontSize * 0.6));
      const height = Math.ceil(fontSize * 1.3 * input.text.split('\n').length);
      const position = positionForCreate(input.parentId, input.x, input.y, width, height);
      const { view, undo } = await apply([
        { type: 'addNode', id, pageId: state.pageId, parentId: parentCheck(input.parentId), kind: 'text', name: input.name ?? input.text.slice(0, 40), x: position.x, y: position.y, width, height, fill: input.fill ?? '#111111', text: input.text },
        // The box is measured with the real font as part of the same step.
        { type: 'updateNode', id, patch: { fontSize, textResize: input.width ? 'autoHeight' : 'autoWidth' } },
      ], 'create text', [id]);
      return { output: { created: created(view, id), ...(position.recoveredAbsolute ? { note: 'Recovered page-space coordinates into the parent-local space.' } : {}) }, undo };
    },
  };

  const updateLayer: AgentTool<{ id: string } & LayerPatchInput> = {
    name: 'design_update_layer', risk: 'write',
    description: 'Change properties of a layer. x/y are page coordinates (the tool converts them to the layer parent-local space); geometry, fill, image crop, text, textResize, auto-layout sizing, styles, opacity, visibility, Dev Mode status and annotations are supported.',
    input: z.object({ id: z.string().max(80), ...layerPatch }),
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
    input: z.object({ id: z.string().max(80) }),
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
    input: z.object({ id: z.string().max(80), autoLayout: autoLayout.nullable() }),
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
    input: z.object({ id: z.string().max(80) }),
    preview: (input) => { const node = findNode(input.id); return `Delete ${node.kind} "${node.name}" and its children`; },
    run: async ({ id }) => {
      const node = findNode(id);
      if (node.locked) throw new Error(`${node.name} is locked.`);
      const { undo } = await apply([{ type: 'removeNode', id }], `delete ${node.name}`, []);
      return { output: { deleted: { id, name: node.name } }, undo };
    },
  };

  const listLayers: AgentTool<{ limit?: number }> = {
    name: 'design_list_layers', risk: 'read',
    description: 'List the layers on the current page (id, name, kind, parent, geometry, fill, text).',
    input: z.object({ limit: z.number().int().min(1).max(300).optional() }),
    run: async ({ limit }) => {
      const nodes = nodesOnPage();
      return { output: { count: nodes.length, layers: nodes.slice(0, limit ?? 150).map(summary) } };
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

  const select: AgentTool<{ ids: string[] }> = {
    name: 'design_select', risk: 'read',
    description: 'Select layers on the current page so the user sees them highlighted (changes no content).',
    input: z.object({ ids: z.array(z.string().max(80)).max(50) }),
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
  return [readSelection, listLayers, select, createFrame, createRectangle, createText, updateLayer, setAutoLayout, deleteLayer, listStyles, setStyle, deleteStyle, setGuides].map((tool): AgentTool => ({
    ...tool,
    run: async (input, context) => {
      await requireDesignConsent(queryClient, context.signal, context.providerId);
      return (tool as AgentTool).run(input, context);
    },
  }));
}

export function useDesignAgent(state: DesignAgentState) {
  const queryClient = useQueryClient();
  useAgentWorkbench('design', {
    label: 'Design Studio',
    sharing: { allowed: (providerId) => mayShareDesign(queryClient, providerId), ask: (signal, providerId) => askDesignConsent(queryClient, signal, providerId, true) },
    context: (providerId) => {
      const view = state.current ? queryClient.getQueryData<DesignView>(documentKey(state.current)) ?? state.view : undefined;
      if (!view) return { design: null, note: 'No design is open yet. Use design_create_design first to create and open a new Design Studio document, then use the design tools to build it.' };
      if (!mayShareDesign(queryClient, providerId)) return { design: 'open', note: 'The user has not yet allowed sending this design to you. Call a design tool when the request needs it; the user is asked then.' };
      const page = view.document.pages.find((candidate) => candidate.id === state.pageId);
      const nodes = view.scene.nodes.filter((node) => node.pageId === state.pageId);
      return {
        design: view.document.name, revision: view.document.revision, page: page?.name, pages: view.document.pages.filter((candidate) => !isLibraryPage(candidate.id)).map((candidate) => candidate.name),
        layerCount: nodes.length, topLevel: nodes.filter((node) => !node.parentId).slice(0, 30).map(summary),
        selection: state.selection.map((id) => nodes.find((node) => node.id === id)).filter(Boolean).map((node) => summary(node!)),
        canUndo: view.history.canUndo,
      };
    },
    tools: designTools(state, queryClient),
  });
}
