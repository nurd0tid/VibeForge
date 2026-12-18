// Project issues: layout problems Flutter reports only at runtime, found from the widget tree before generation.
// The analysis follows Flutter's box constraint rules for the widgets in the registry: which parents leave a
// child's width or height unbounded, and which widgets fail when given an unbounded axis.
import { extraMismatch } from './extra-widgets.ts';
import { eachAction } from './logic.ts';
import { componentOf, navBarPages, needsBoundedWidth, propsFor, widgetDef, type BuilderDocument, type PropValue } from './model.ts';

/** `pageId` is the page or component whose tree holds the widget. */
export type Issue = { severity: 'error' | 'warning'; pageId: string; widgetId: string; message: string };
type Bounds = { width: boolean; height: boolean };

const flexTypes = new Set(['Expanded', 'Flexible', 'Spacer']);

/**
 * Every layout issue in the app, in page and tree order. A component's widgets are checked where each
 * instance places them, because their constraints come from that place; each issue is reported once.
 */
/** The content an instance supplies for each child widget, checked where the component's placeholder puts it. */
type Fills = { bySlot: Map<string, string>; builders: Record<string, string>; ownerId: string; outer?: Fills };

export function diagnose(document: BuilderDocument): Issue[] {
  const issues: Issue[] = [];
  const reported = new Set<string>();
  for (const page of document.pages) {
    const visit = (id: string, bounds: Bounds, parentType: string | null, ownerId = page.id, depth = 0, fills?: Fills) => {
      const report = (widgetId: string, message: string, severity: Issue['severity'] = 'error') => {
        const key = `${ownerId}:${widgetId}:${message}`;
        if (reported.has(key)) return;
        reported.add(key);
        issues.push({ severity, pageId: ownerId, widgetId, message });
      };
      const widget = document.widgets[id];
      if (!widget) return;
      const component = componentOf(document, widget);
      if (component) {
        const bySlot = new Map(widget.children.flatMap((child) => {
          const fill = document.widgets[child];
          return fill?.children[0] ? [[String(fill.props.slot), fill.children[0]] as const] : [];
        }));
        if (depth < 32) visit(component.rootId, bounds, parentType, component.id, depth + 1, { bySlot, builders: widget.builders ?? {}, ownerId, outer: fills });
        return;
      }
      if (widget.type === 'BuilderSlot') {
        // The chosen component is checked where the placeholder builds it.
        const chosen = document.components?.find((entry) => entry.id === fills?.builders[String(widget.props.builder)]);
        if (chosen && depth < 32) visit(chosen.rootId, bounds, parentType, chosen.id, depth + 1);
        return;
      }
      if (widget.type === 'ChildSlot') {
        const content = fills?.bySlot.get(String(widget.props.slot));
        if (content) visit(content, bounds, parentType, fills!.ownerId, depth, fills!.outer);
        return;
      }
      const def = widgetDef(widget.type);
      const p = propsFor(widget.type, widget.props) as Record<string, PropValue>;
      const label = def?.label ?? widget.type;
      let child: Bounds = bounds;
      const mismatch = extraMismatch(widget.type, p);
      if (mismatch) report(id, mismatch, 'warning');
      switch (widget.type) {
        case 'Scaffold': {
          child = { width: true, height: true };
          // Flutter adds the end drawer's menu button only to an app bar without actions.
          const endDrawer = widget.children.find((childId) => document.widgets[childId]?.type === 'EndDrawer');
          const hasActions = widget.children.some((childId) => document.widgets[childId]?.type === 'AppBarAction');
          if (endDrawer && hasActions && p.showAppBar === true && !opensEndDrawer(document, id)) {
            report(endDrawer, 'The app bar has actions, so Flutter shows no menu button for the end drawer. Add an Open end drawer action to a button, or the end drawer cannot be opened.', 'warning');
          }
          break;
        }
        case 'Column': case 'Row': {
          const vertical = widget.type === 'Column';
          const mainBounded = vertical ? bounds.height : bounds.width;
          for (const childId of widget.children) {
            const childType = document.widgets[childId]?.type;
            if (childType && flexTypes.has(childType)) {
              if (!mainBounded) report(childId, `${widgetDef(childType)?.label ?? childType} needs a ${widget.type} with a bounded ${vertical ? 'height' : 'width'}, but this ${widget.type} is inside something that scrolls or sizes to its content ${vertical ? 'vertically' : 'horizontally'}. Remove it or give the ${widget.type} a fixed ${vertical ? 'height' : 'width'}.`);
              visit(childId, vertical ? { width: bounds.width, height: true } : { width: true, height: bounds.height }, widget.type, ownerId, depth, fills);
            } else {
              visit(childId, vertical ? { width: bounds.width, height: false } : { width: false, height: bounds.height }, widget.type, ownerId, depth, fills);
            }
          }
          return;
        }
        case 'SingleChildScrollView':
          child = p.direction === 'horizontal' ? { width: false, height: bounds.height } : { width: bounds.width, height: false };
          break;
        case 'ListView': {
          const horizontal = p.direction === 'horizontal';
          // The generator places a horizontal list in a SizedBox of its List height.
          const main = horizontal ? bounds.width : bounds.height;
          const cross = horizontal ? true : bounds.width;
          if (!main && p.shrinkWrap !== true) report(id, `A ${horizontal ? 'horizontal' : 'vertical'} List view inside something that sizes to its content needs Size to children turned on, or an Expanded or fixed-size parent.`);
          if (!cross) report(id, 'A vertical List view needs a bounded width. Wrap it in Expanded inside a Row, or give it a fixed width.');
          child = horizontal ? { width: false, height: true } : { width: true, height: false };
          break;
        }
        case 'PageView':
          // The generator gives it its Height; each page fills the viewport.
          if (!bounds.width) report(id, 'A Page view needs a bounded width. Wrap it in Expanded inside a Row, or give it a fixed width.');
          child = { width: true, height: true };
          break;
        case 'GridView':
          if (!bounds.height && p.shrinkWrap !== true) report(id, 'A Grid view inside something that sizes to its content needs Size to children turned on, or an Expanded or fixed-size parent.');
          if (!bounds.width) report(id, 'A Grid view needs a bounded width. Wrap it in Expanded inside a Row, or give it a fixed width.');
          child = { width: true, height: true };
          break;
        case 'TabBar': {
          const tabs = String(p.labels ?? '').split('\n').length;
          if (tabs !== widget.children.length) report(id, `This Tab bar has ${tabs} ${tabs === 1 ? 'label' : 'labels'} and ${widget.children.length} tab ${widget.children.length === 1 ? 'view' : 'views'}. Give each child one line in Tab labels.`, 'warning');
          child = p.viewHeight === null || p.viewHeight === undefined ? { width: bounds.width, height: false } : { width: bounds.width, height: true };
          break;
        }
        case 'Wrap':
          child = p.direction === 'vertical' ? { width: bounds.width, height: bounds.height } : { width: bounds.width, height: false };
          break;
        case 'SizedBox': case 'Container':
          child = { width: bounds.width || p.width !== null, height: bounds.height || p.height !== null };
          break;
        case 'Positioned':
          child = { width: (p.left !== null && p.right !== null) || p.width !== null, height: (p.top !== null && p.bottom !== null) || p.height !== null };
          break;
        case 'Stack':
          if (p.fit === 'expand' && (!bounds.width || !bounds.height)) report(id, 'A Stack with Fit expand needs a bounded width and height.');
          break;
        case 'MouseRegion':
          // Without a child, Flutter's mouse region takes the largest size its parent allows.
          if (!widget.children.length && (!bounds.width || !bounds.height)) {
            report(id, `A Mouse region without a child fills its parent, but this one is inside something that sizes to its content ${!bounds.height ? 'vertically' : 'horizontally'}. Add a child or give it a fixed-size parent.`);
          }
          break;
        case 'AspectRatio':
          if (!bounds.width && !bounds.height) report(id, 'Aspect ratio needs a bounded width or height.');
          child = { width: true, height: true };
          break;
      }
      // Inputs that stretch to the available width fail when the width is unbounded (the registry already refuses a direct Row child).
      if (def && needsBoundedWidth(def, widget.props) && !bounds.width && !(parentType && def.excludedParents!.includes(parentType))) {
        report(id, `${label} needs a bounded width, but it is inside something that sizes to its content horizontally. Wrap it in Expanded or give it a fixed width.`);
      }
      for (const childId of widget.children) visit(childId, child, widget.type, ownerId, depth, fills);
    };
    visit(page.rootId, { width: true, height: true }, null);
  }
  // With the Material style the shell draws its bar under every tab page; a tab page's own bottom bar shows on top of it.
  // This is a warning, not a refusal: choosing the tabs before switching to the Custom style passes through this state.
  if ((document.navBarStyle ?? 'material') === 'material' && navBarPages(document).length >= 2) {
    for (const page of navBarPages(document)) {
      const bar = document.widgets[page.rootId]?.children.find((id) => document.widgets[id]?.type === 'BottomBar');
      if (bar) issues.push({ severity: 'warning', pageId: page.id, widgetId: bar, message: `${page.name} is a navigation bar tab with its own bottom bar, so two bars show. Choose the Custom bar style to use the page's bar, or remove it.` });
    }
  }
  return issues;
}

/** Whether any widget or page action in the tree under `rootId` opens the end drawer. */
function opensEndDrawer(document: BuilderDocument, rootId: string): boolean {
  const page = document.pages.find((entry) => entry.rootId === rootId);
  const holders = [page, ...subtree(document, rootId).map((id) => document.widgets[id])];
  let found = false;
  for (const holder of holders) {
    for (const actions of Object.values(holder?.actions ?? {})) eachAction(actions, (action) => { if (action.type === 'openEndDrawer') found = true; });
  }
  return found;
}

function subtree(document: BuilderDocument, rootId: string): string[] {
  const ids: string[] = [];
  const stack = [rootId];
  while (stack.length > 0 && ids.length < 100_000) {
    const id = stack.pop()!;
    ids.push(id);
    stack.push(...(document.widgets[id]?.children ?? []));
  }
  return ids;
}
