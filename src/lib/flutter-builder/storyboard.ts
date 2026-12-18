// The app's pages and the ways between them, read from the same actions the generated app runs.
import { eachAction, triggerLabels, type Action } from './logic.ts';
import { widgetDef, type BuilderDocument } from './model.ts';

/** One way from a page to another: the widget or page event that navigates, with its name and event. */
export type PageLink = { from: string; to: string; label: string; widgetId?: string; ownerId: string; replaces: boolean };
export type Storyboard = {
  links: PageLink[];
  /** Pages by distance from the start page; pages that cannot be reached from it come last. */
  columns: string[][];
  /** Pages that links and tabs do not reach from the start page. */
  unreached: string[];
};

export function storyboard(document: BuilderDocument): Storyboard {
  const links: PageLink[] = [];
  const blocks = new Map([...(document.actionBlocks ?? []), ...[...document.pages, ...(document.components ?? [])].flatMap((owner) => owner.actionBlocks ?? [])].map((block) => [block.id, block]));
  for (const page of document.pages) {
    const seen = new Set<string>();
    const add = (to: string, label: string, ownerId: string, replaces: boolean, widgetId?: string) => {
      const key = `${to}|${widgetId}|${label}|${replaces}`;
      if (seen.has(key)) return;
      seen.add(key);
      links.push({ from: page.id, to, label, ownerId, replaces, ...(widgetId ? { widgetId } : {}) });
    };
    const read = (actions: Action[], label: string, ownerId: string, widgetId?: string, running: readonly string[] = []) => eachAction(actions, (action) => {
      if (action.type === 'navigate') add(action.page, label, ownerId, action.allowBack === false, widgetId);
      const block = action.type === 'actionBlock' && !running.includes(action.block) ? blocks.get(action.block) : undefined;
      if (block) read(block.actions, label, ownerId, widgetId, [...running, block.id]);
    });
    for (const [trigger, actions] of Object.entries(page.actions ?? {})) read(actions, triggerLabels[trigger] ?? trigger, page.id);
    // A component's own widgets navigate from every page that shows it.
    const visit = (id: string, ownerId: string, inside: readonly string[]) => {
      const widget = document.widgets[id];
      if (!widget) return;
      const text = widget.props.label ?? widget.props.text;
      const label = widget.name || (typeof text === 'string' && text.trim() ? text.trim().slice(0, 40) : widgetDef(widget.type)?.label ?? widget.type);
      for (const [trigger, actions] of Object.entries(widget.actions ?? {})) read(actions, `${label}, ${(triggerLabels[trigger] ?? trigger).toLowerCase()}`, ownerId, id);
      if (widget.type === 'Button' && widget.props.action === 'navigate' && typeof widget.props.route === 'string') add(widget.props.route, `${label}, on tap`, ownerId, false, id);
      widget.children.forEach((child) => visit(child, ownerId, inside));
      const component = document.components?.find((candidate) => candidate.id === widget.props.component);
      if (component && !inside.includes(component.id)) visit(component.rootId, component.id, [...inside, component.id]);
    };
    visit(page.rootId, page.id, []);
  }
  const tabs = document.pages.filter((page) => page.navBar).map((page) => page.id);
  const distance = new Map([[document.startPageId, 0]]);
  for (const queue = [document.startPageId]; queue.length;) {
    const from = queue.shift()!;
    const next = [...links.filter((link) => link.from === from).map((link) => link.to), ...(tabs.includes(from) ? tabs : [])];
    for (const to of next) if (!distance.has(to)) { distance.set(to, distance.get(from)! + 1); queue.push(to); }
  }
  const unreached = document.pages.filter((page) => !distance.has(page.id)).map((page) => page.id);
  const columns: string[][] = [];
  for (const page of document.pages) if (distance.has(page.id)) (columns[distance.get(page.id)!] ??= []).push(page.id);
  if (unreached.length) columns.push(unreached);
  return { links, columns, unreached };
}
