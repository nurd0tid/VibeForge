// One widget or component on its own, as an app Flutter can run: the page is kept (its state, parameters and theme) but
// shows only that widget. Written to .vibeforge/preview by the desktop adapter, never to the app's own lib/.
import { entryPoint, generate, GENERATED_ROOT, type GeneratedFile } from './dart.ts';
import { applyOperations, pageOf, parentOf, scaffoldParts, widgetDef, type BuilderDocument } from './model.ts';

function subtree(document: BuilderDocument, id: string): string[] {
  const ids = [id];
  for (let index = 0; index < ids.length; index++) ids.push(...(document.widgets[ids[index]]?.children ?? []));
  return ids;
}

/** Whether a widget only works with something around it: a required parent, or values from a widget or list outside it. */
function needsParent(document: BuilderDocument, id: string): boolean {
  const type = document.widgets[id].type;
  if (widgetDef(type)?.parents && !(scaffoldParts as readonly string[]).includes(type)) return true;
  if (type === 'AppBarAction') return true;
  const inside = new Set(subtree(document, id));
  for (let parent = parentOf(document, id); parent; parent = parentOf(document, parent)) if (document.widgets[parent].query) return true;
  const names = (value: unknown): boolean => {
    if (typeof value === 'string') return Object.hasOwn(document.widgets, value) && !inside.has(value);
    return Boolean(value && typeof value === 'object') && Object.values(value as object).some(names);
  };
  return [...inside].some((item) => {
    const { children: _children, ...rest } = document.widgets[item];
    void _children;
    return names(rest);
  });
}

export type WidgetPreview = { document: BuilderDocument; widgetId: string; label: string };

/**
 * The app reduced to one widget. A widget that cannot stand alone (an Expanded, a list item, a button that reads a text
 * field beside it) is shown with the nearest parent that can; inside a component, the component itself is shown.
 */
export function previewDocument(source: BuilderDocument, id: string): WidgetPreview {
  let document = structuredClone(source);
  let widgetId = id;
  let page = pageOf(document, id);
  let label: string;
  if (!page) {
    const roots = new Map((document.components ?? []).map((component) => [component.rootId, component]));
    let owner = id;
    while (!roots.has(owner)) {
      const parent = parentOf(document, owner);
      if (!parent) throw new Error('This widget is no longer in the app.');
      owner = parent;
    }
    const component = roots.get(owner)!;
    page = document.pages.find((candidate) => candidate.id === document.startPageId)!;
    document = applyOperations(document, [
      { type: 'addPage', id: 'preview-page', rootId: 'preview-root', name: 'Widget preview', route: '/vibeforge-preview' },
      { type: 'addWidget', id: 'preview-widget', widgetType: 'ComponentInstance', parentId: 'preview-root', props: { component: component.id } },
    ]);
    page = document.pages.find((candidate) => candidate.id === 'preview-page')!;
    widgetId = 'preview-widget';
    label = component.name;
  } else {
    while (widgetId !== page.rootId && needsParent(document, widgetId)) widgetId = parentOf(document, widgetId)!;
    const shown = document.widgets[widgetId];
    label = widgetId === page.rootId ? page.name : shown.name ?? widgetDef(shown.type)?.label ?? shown.type;
  }
  if (widgetId !== page.rootId) {
    const root = document.widgets[page.rootId];
    const part = (scaffoldParts as readonly string[]).includes(document.widgets[widgetId].type);
    for (const child of root.children) for (const item of subtree(document, child)) if (item !== widgetId && !subtree(document, widgetId).includes(item)) delete document.widgets[item];
    if (part) root.children = [widgetId];
    else {
      document.widgets['preview-center'] = { type: 'Center', props: {}, children: [widgetId] };
      root.children = ['preview-center'];
    }
    // The widget alone: no app bar title, no tab bar and no sign-in around it.
    root.props = { ...(root.props.backgroundColor == null ? {} : { backgroundColor: root.props.backgroundColor }), showAppBar: part && document.widgets[widgetId].type === 'Drawer' };
    delete page.actions;
  }
  delete page.navBar;
  delete page.requiresSignIn;
  document.startPageId = page.id;
  return { document, widgetId, label };
}

/** The files of a preview, relative to `.vibeforge/preview`. */
export function previewFiles(preview: WidgetPreview): GeneratedFile[] {
  return [
    ...generate(preview.document).filter((file) => file.path.startsWith(`${GENERATED_ROOT}/`)).map((file) => ({ ...file, path: file.path.slice('lib/'.length) })),
    { path: 'main.dart', content: entryPoint() },
  ];
}
