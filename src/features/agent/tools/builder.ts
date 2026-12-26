'use client';

import { z } from 'zod';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { builderRequest, type BuilderView, type GenerateResult } from '@/features/flutter-builder/client';
import { designRequest, type DesignView, type RecentDesign } from '@/features/design/client';
import { flutterRequest, type FlutterPlatform } from '@/features/flutter/devices';
import { useUiStore } from '@/stores/ui.store';
import {
  applyOperations, BuilderError, insertionTarget, parentOf, registry, starterOperations, widgetDef,
  type BuilderDocument, type BuilderOperation, type Page, type PropValue,
} from '@/lib/flutter-builder/model';
import { widgetTriggers } from '@/lib/flutter-builder/logic';
import { diagnose } from '@/lib/flutter-builder/diagnostics';
import { generate } from '@/lib/flutter-builder/dart';
import { convertFrame, importableFrames, routeFor } from '@/lib/flutter-builder/from-design';
import { useAgentWorkbench, type AgentTool, type ToolOutcome } from '../registry';

/** Agent tools for the Flutter Builder. Changes run through `applyOperations` and the Builder's save / undo history. */
type BuilderAgentState = {
  projectPath: string;
  page: Page | undefined;
  selectedId: string | undefined;
  setSelected: (id: string | undefined) => void;
  runPreview?: () => void;
};

const propValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const literal = z.union([z.string(), z.number(), z.boolean()]);
/** The actions an agent may set; each is one of the Builder's own action types. */
const agentAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('navigate'), page: z.string().describe('Target page id or page name') }),
  z.object({ type: z.literal('back') }),
  z.object({ type: z.literal('snackBar'), message: literal }),
  z.object({ type: z.literal('alertDialog'), title: literal, message: literal, dismiss: z.string().min(1).default('OK') }),
]);

function treeOf(document: BuilderDocument, rootId: string): unknown {
  const widget = document.widgets[rootId];
  if (!widget) return { id: rootId, missing: true };
  const def = widgetDef(widget.type);
  const props = Object.fromEntries(Object.entries(widget.props).filter(([name, value]) => value !== null && def?.props.find((prop) => prop.name === name)?.default !== value));
  return {
    id: rootId, type: widget.type, ...(widget.name ? { name: widget.name } : {}), ...(Object.keys(props).length ? { props } : {}),
    ...(widget.actions ? { actions: Object.keys(widget.actions) } : {}),
    ...(widget.children.length ? { children: widget.children.map((child) => treeOf(document, child)) } : {}),
  };
}

function createFlutterProjectTool(): AgentTool<{ name: string; org?: string; platforms?: FlutterPlatform[] }> {
  return {
    name: 'builder_create_flutter_project', risk: 'write',
    description: 'Create a Flutter project with the local Flutter SDK when Flutter Builder has no project open. The project is opened and attached to the shared Workspace so the next Builder, design, or code step can continue without a manual folder dialog.',
    input: z.object({ name: z.string().trim().min(1), org: z.string().trim().min(1).optional(), platforms: z.array(z.enum(['android', 'ios', 'web', 'macos', 'windows', 'linux'])).min(1).optional() }),
    preview: ({ name }) => `Create Flutter project ${name}`,
    run: async ({ name, org, platforms }, { signal }) => {
      const created = await flutterRequest<{ path: string | null }>({ action: 'create-project', projectRoot: null, name, org: org ?? 'com.example', platforms: platforms ?? ['android', 'ios', 'web'] }, signal);
      if (!created.path) throw new Error('Flutter did not return the created project path.');
      const projectName = created.path.split(/[\\/]/).filter(Boolean).at(-1) || name;
      useUiStore.getState().openFolder({ path: created.path, name: projectName });
      return { output: { created: true, path: created.path, project: projectName, next: 'Continue with builder_import_design or builder_add_widget, then builder_generate_code.' } };
    },
  };
}

/** Available on the Flutter landing screen so a design handoff can create its target project without a manual setup step. */
export function useBuilderLauncherAgent() {
  useAgentWorkbench('flutter-builder', {
    label: 'Flutter Builder',
    context: () => ({ project: null, app: null, note: 'No Flutter project is open. Create one with the local Flutter SDK, then continue the requested design or code task.' }),
    tools: [createFlutterProjectTool()],
  });
}

function builderTools(state: BuilderAgentState, queryClient: QueryClient): AgentTool[] {
  const key = ['flutter-builder', state.projectPath];
  const view = () => queryClient.getQueryData<BuilderView>(key);
  const documentOrFail = () => {
    const document = view()?.document;
    if (!document) throw new Error('This project has no Builder app yet. Ask the user to create one in the Flutter Builder.');
    return document;
  };
  const currentPage = (document: BuilderDocument) => (state.page && (document.pages.some((page) => page.id === state.page!.id) || document.components?.some((component) => component.id === state.page!.id)) ? state.page : undefined)
    ?? document.pages.find((page) => page.id === document.startPageId);
  async function apply(operations: BuilderOperation[], label: string, select?: string): Promise<{ document: BuilderDocument; undo: ToolOutcome['undo'] }> {
    const document = documentOrFail();
    let next: BuilderDocument;
    try { next = applyOperations(document, operations); } catch (error) {
      throw new Error(error instanceof BuilderError ? error.message : 'That change could not be applied.');
    }
    const saved = await builderRequest<BuilderView>({ action: 'save', projectPath: state.projectPath, revision: document.revision, document: next });
    queryClient.setQueryData(key, saved);
    if (select) state.setSelected(select);
    const revision = saved.document?.revision;
    return {
      document: saved.document!,
      undo: {
        label: `Undo ${label}`,
        run: async () => {
          const now = view()?.document;
          if (!now || now.revision !== revision) throw new Error('The app changed after this action. Use Undo in the Builder to step back through later edits first.');
          const undone = await builderRequest<BuilderView>({ action: 'undo', projectPath: state.projectPath, revision });
          queryClient.setQueryData(key, undone);
          return `${label} was undone.`;
        },
      },
    };
  }
  const widgetOrFail = (document: BuilderDocument, id: string) => document.widgets[id] ?? (() => { throw new Error(`No widget with id ${id}.`); })();
  const sameProjectPath = (left: string, right: string) => left.replace(/[\\/]+$/, '').toLowerCase() === right.replace(/[\\/]+$/, '').toLowerCase();

  const readPage: AgentTool<{ pageId?: string }> = {
    name: 'builder_read_page', risk: 'read',
    description: 'Read the widget tree of the page being edited (or pageId): ids, types, names, non-default properties and action triggers.',
    input: z.object({ pageId: z.string().optional() }),
    run: async ({ pageId }) => {
      const document = documentOrFail();
      const page = pageId ? document.pages.find((candidate) => candidate.id === pageId || candidate.name === pageId) : currentPage(document);
      if (!page) throw new Error(`No page ${pageId}.`);
      return { output: { app: document.appName, page: { id: page.id, name: page.name, route: page.route }, pages: document.pages.map((candidate) => ({ id: candidate.id, name: candidate.name })), tree: treeOf(document, page.rootId) } };
    },
  };

  const listTypes: AgentTool<{ category?: string; type?: string }> = {
    name: 'builder_list_widget_types', risk: 'read',
    description: 'List widget types the Builder supports (optionally one category), or the properties of one type with defaults and allowed values.',
    input: z.object({ category: z.enum(['Layout', 'Base', 'Form', 'Navigation', 'Page', 'Component']).optional(), type: z.string().optional() }),
    run: async ({ category, type }) => {
      if (type) {
        const def = widgetDef(type);
        if (!def) throw new Error(`Unknown widget type ${type}.`);
        return { output: { type: def.type, children: def.children, parents: def.parents, triggers: widgetTriggers[def.type] ?? [], props: def.props.map((prop) => ({ name: prop.name, type: prop.type, default: prop.default, ...(prop.options ? { options: prop.options } : {}), ...(prop.min !== undefined ? { min: prop.min } : {}), ...(prop.max !== undefined ? { max: prop.max } : {}) })) } };
      }
      return { output: registry.filter((def) => !def.slot && (!category || def.category === category)).map((def) => ({ type: def.type, category: def.category, children: def.children })) };
    },
  };

  const addWidget: AgentTool<{ widgetType: string; parentId?: string; index?: number; props?: Record<string, PropValue> }> = {
    name: 'builder_add_widget', risk: 'write',
    description: 'Add a widget. Without parentId it goes into the selected widget, or beside it when the selection has no room, as the palette does.',
    input: z.object({ widgetType: z.string(), parentId: z.string().optional(), index: z.number().int().min(0).optional(), props: z.record(z.string(), propValue).optional() }),
    preview: (input) => `Add ${input.widgetType}${input.props ? ` with ${Object.keys(input.props).join(', ')}` : ''}`,
    run: async ({ widgetType, parentId, index, props }) => {
      const document = documentOrFail();
      const def = widgetDef(widgetType);
      if (!def || def.slot) throw new Error(`Unknown widget type ${widgetType}. Use builder_list_widget_types.`);
      const unknown = Object.keys(props ?? {}).filter((name) => !def.props.some((prop) => prop.name === name));
      if (unknown.length) throw new Error(`${widgetType} has no properties named ${unknown.join(', ')}.`);
      let target: { parentId: string; index?: number } | undefined;
      if (parentId) { widgetOrFail(document, parentId); target = { parentId, index }; }
      else {
        const page = currentPage(document);
        const anchor = state.selectedId && document.widgets[state.selectedId] ? state.selectedId : page?.rootId;
        target = anchor ? insertionTarget(document, anchor, widgetType) : undefined;
      }
      if (!target) throw new Error(`${def.label} cannot go here. Select or name a container with room for it.`);
      const id = crypto.randomUUID();
      const { document: next, undo } = await apply([{ type: 'addWidget', id, widgetType, parentId: target.parentId, ...(target.index !== undefined ? { index: target.index } : {}), ...(props ? { props } : {}) }, ...starterOperations(widgetType, id)], `add ${def.label}`, id);
      return { output: { added: { id, type: widgetType, parentId: target.parentId, props: next.widgets[id]?.props } }, undo };
    },
  };

  const setProperty: AgentTool<{ id: string; props: Record<string, PropValue> }> = {
    name: 'builder_set_property', risk: 'write',
    description: 'Set one or more properties of a widget (names and values as listed by builder_list_widget_types).',
    input: z.object({ id: z.string(), props: z.record(z.string(), propValue).refine((value) => Object.keys(value).length > 0, 'Name at least one property.') }),
    preview: (input) => `Set ${Object.entries(input.props).map(([name, value]) => `${name} = ${JSON.stringify(value)}`).join(', ')}`,
    run: async ({ id, props }) => {
      const document = documentOrFail();
      const widget = widgetOrFail(document, id);
      const def = widgetDef(widget.type);
      const unknown = Object.keys(props).filter((name) => !def?.props.some((prop) => prop.name === name));
      if (unknown.length) throw new Error(`${widget.type} has no properties named ${unknown.join(', ')}.`);
      const { document: next, undo } = await apply([{ type: 'updateProps', id, props }], `set ${Object.keys(props).join(', ')}`, id);
      return { output: { updated: { id, type: widget.type, props: Object.fromEntries(Object.keys(props).map((name) => [name, next.widgets[id]?.props[name]])) } }, undo };
    },
  };

  const setAction: AgentTool<{ id: string; trigger: string; actions: z.infer<typeof agentAction>[] }> = {
    name: 'builder_set_action', risk: 'write',
    description: 'Replace the actions a widget runs on a trigger (for example onTap): navigate to a page, back, snackBar, alertDialog. An empty list removes them.',
    input: z.object({ id: z.string(), trigger: z.string(), actions: z.array(agentAction) }),
    preview: (input) => `${input.trigger}: ${input.actions.map((action) => action.type).join(' → ') || 'no actions'}`,
    run: async ({ id, trigger, actions }) => {
      const document = documentOrFail();
      const widget = widgetOrFail(document, id);
      const triggers = widgetTriggers[widget.type] ?? [];
      if (!triggers.includes(trigger)) throw new Error(`${widget.type} has ${triggers.length ? `only these triggers: ${triggers.join(', ')}` : 'no action triggers'}.`);
      const converted = actions.map((action) => {
        if (action.type === 'navigate') {
          const page = document.pages.find((candidate) => candidate.id === action.page || candidate.name === action.page);
          if (!page) throw new Error(`No page ${action.page}.`);
          return { type: 'navigate' as const, page: page.id };
        }
        if (action.type === 'snackBar') return { type: 'snackBar' as const, message: { literal: action.message } };
        if (action.type === 'alertDialog') return { type: 'alertDialog' as const, title: { literal: action.title }, message: { literal: action.message }, dismiss: action.dismiss };
        return { type: 'back' as const };
      });
      const { undo } = await apply([{ type: 'setActions', id, trigger, actions: converted }], `set ${trigger} actions`, id);
      return { output: { updated: { id, trigger, actions: converted.map((action) => action.type) } }, undo };
    },
  };

  const removeWidget: AgentTool<{ id: string }> = {
    name: 'builder_remove_widget', risk: 'destructive',
    description: 'Remove a widget and its children. Always asks the user first; can be undone.',
    input: z.object({ id: z.string() }),
    preview: (input) => { const widget = view()?.document?.widgets[input.id]; return `Remove ${widget?.type ?? 'widget'} ${widget?.name ?? input.id} and its children`; },
    run: async ({ id }) => {
      const document = documentOrFail();
      const widget = widgetOrFail(document, id);
      const parent = parentOf(document, id);
      if (!parent) throw new Error('A page root cannot be removed.');
      const { undo } = await apply([{ type: 'removeWidget', id }], `remove ${widget.type}`, parent);
      return { output: { removed: { id, type: widget.type } }, undo };
    },
  };

  const analyze: AgentTool<Record<string, never>> = {
    name: 'builder_analyze', risk: 'read',
    description: 'Check the app for layout problems Flutter would report at runtime (overflow, unbounded sizes, invalid combinations).',
    input: z.object({}),
    run: async () => {
      const issues = diagnose(documentOrFail());
      return { output: { issues, count: issues.length } };
    },
  };

  const generateCode: AgentTool<Record<string, never>> = {
    name: 'builder_generate_code', risk: 'write',
    description: 'Generate the Flutter (Dart) source into lib/vibeforge of the project. Files edited by hand are never overwritten; conflicts are reported.',
    input: z.object({}),
    preview: () => 'Write generated Dart files to lib/vibeforge',
    run: async () => {
      const result = await builderRequest<GenerateResult>({ action: 'generate', projectPath: state.projectPath, files: generate(documentOrFail()) });
      return {
        output: {
          written: result.written, unchanged: result.unchanged.length, removed: result.removed,
          conflicts: result.conflicts.map((conflict) => ({ path: conflict.path, reason: conflict.reason })),
          missingDependencies: result.missingDependencies ?? [], formatted: result.formatted,
        },
        isError: result.conflicts.length > 0 || Boolean(result.missingDependencies?.length),
      };
    },
  };

  const importDesign: AgentTool<{ design_id?: string; frame_ids?: string[] }> = {
    name: 'builder_import_design', risk: 'write',
    description: 'Import selected frames from a Design Studio document in this project as editable Builder pages using the same conversion engine as Add pages from Design Studio. Without ids, the first project/recent design that contains importable frames is used; empty documents are skipped.',
    input: z.object({ design_id: z.string().optional(), frame_ids: z.array(z.string()).optional() }),
    preview: (input) => `Import ${input.frame_ids?.length ? `${input.frame_ids.length} Design Studio frame(s)` : 'Design Studio frames'} into Flutter Builder`,
    run: async ({ design_id, frame_ids }) => {
      const document = documentOrFail();
      const location = { kind: 'project', path: state.projectPath } as const;
      const listed = await designRequest<{ id: string; name: string }[]>({ action: 'list', location });
      // A recently opened project design is a useful fallback when the renderer and desktop
      // process briefly disagree about the spelling/casing of the project path.
      const recent = listed.length ? [] : (await designRequest<RecentDesign[]>({ action: 'recent' }))
        .filter((entry) => entry.location.kind === 'project' && sameProjectPath(entry.location.path, state.projectPath))
        .map(({ id, name }) => ({ id, name }));
      const designs = [...listed, ...recent.filter((entry) => !listed.some((known) => known.id === entry.id))];
      const selectedDesign = design_id ? designs.find((entry) => entry.id === design_id || entry.name === design_id) : undefined;
      if (design_id && !selectedDesign) throw new Error(`Design Studio document ${design_id} was not found in this project.`);
      const candidates = selectedDesign ? [selectedDesign] : designs;
      let importedDesign: { id: string; name: string } | undefined;
      let view: DesignView | undefined;
      let chosen: ReturnType<typeof importableFrames> = [];
      for (const candidate of candidates) {
        const candidateView = await designRequest<DesignView>({ action: 'open', location, id: candidate.id });
        const available = importableFrames(candidateView);
        const matching = frame_ids?.length ? available.filter(({ node }) => frame_ids.includes(node.id) || frame_ids.includes(node.name)) : available;
        if (matching.length) {
          importedDesign = candidate;
          view = candidateView;
          chosen = matching;
          break;
        }
      }
      if (!designs.length) throw new Error(`This project has no Design Studio document to import (${state.projectPath}).`);
      if (!chosen.length) throw new Error('No matching importable Design Studio frames were found.');
      const selected = importedDesign!;
      const routes = new Set(document.pages.map((page) => page.route));
      const operations: BuilderOperation[] = [];
      const pages: { name: string; widgets: number }[] = [];
      for (const { node } of chosen) {
        const result = convertFrame(
          { nodes: view!.scene.nodes, frameId: node.id, pageBackground: view!.document.pages.find((page) => page.id === node.pageId)?.background },
          { route: routeFor(node.name, routes), assets: new Map(), newId: () => crypto.randomUUID(), choices: { layout: 'responsive', statusBar: 'device' } },
        );
        operations.push(...result.operations);
        pages.push({ name: node.name, widgets: result.widgetCount });
      }
      const { document: next, undo } = await apply(operations, `import ${selected.name} from Design Studio`);
      return { output: { design: selected.name, pages, totalWidgets: Object.keys(next.widgets).length }, undo };
    },
  };

  const runPreview: AgentTool<Record<string, never>> = {
    name: 'builder_run_web_preview', risk: 'write',
    description: 'Open the Flutter Web preview for the current Builder project using the same run path as the Builder Run button.',
    input: z.object({}),
    run: async () => {
      if (!state.runPreview) throw new Error('The Flutter Web preview control is not mounted.');
      state.runPreview();
      return { output: { started: true, target: 'flutter-web-preview' } };
    },
  };

  return [readPage, listTypes, analyze, addWidget, setProperty, setAction, generateCode, importDesign, runPreview, createFlutterProjectTool(), removeWidget];
}

export function useBuilderAgent(state: BuilderAgentState) {
  const queryClient = useQueryClient();
  useAgentWorkbench('flutter-builder', {
    label: 'Flutter Builder',
    context: () => {
      const document = queryClient.getQueryData<BuilderView>(['flutter-builder', state.projectPath])?.document;
      if (!document) return { project: state.projectPath, app: null, note: 'No Builder app in this project yet.' };
      const page = state.page ?? document.pages.find((candidate) => candidate.id === document.startPageId);
      const selected = state.selectedId ? document.widgets[state.selectedId] : undefined;
      return {
        project: state.projectPath, app: document.appName, revision: document.revision,
        page: page ? { id: page.id, name: page.name, rootId: page.rootId } : null,
        pages: document.pages.map((candidate) => ({ id: candidate.id, name: candidate.name })),
        selected: selected ? { id: state.selectedId, type: selected.type, name: selected.name, props: selected.props, triggers: widgetTriggers[selected.type] ?? [] } : null,
        widgetCount: Object.keys(document.widgets).length,
      };
    },
    tools: builderTools(state, queryClient),
  });
}
