// Three-way merge of two versions of one Builder app that came from the same earlier version (`base`). Widgets, pages and
// every other resource keep their IDs. A change only one side made is taken; places both sides changed differently are
// conflicts that show both values and wait for a choice. The result is checked like any other Builder document.
import { actionLabels, type Action } from './logic.ts';
import { BuilderError, validate, widgetDef, type BuilderDocument, type Widget } from './model.ts';

export type MergeSide = 'ours' | 'theirs';
/** One difference the other version brings, or a place both changed. `undefined` means the value is not there. */
export type MergeField = { key: string; label: string; base: unknown; ours: unknown; theirs: unknown; conflict: boolean };
/** Everything that differs about one resource. */
export type MergeChange = { entity: string; kind: string; name: string; where?: string; widgetId?: string; pageId?: string; change: 'added' | 'removed' | 'changed'; fields: MergeField[] };
/** Choices by field key for conflicts, and by `skip:<entity>` to leave one resource as it is here. */
export type MergeChoices = Record<string, MergeSide>;
export type MergeResult = {
  /** The merged app; places without a choice yet hold this version's value. */
  document: BuilderDocument;
  changes: MergeChange[];
  unresolved: string[];
  /** Why the merged app would not be valid, such as a link to a page the other side deleted. */
  problem?: string;
};

type Item = Record<string, unknown>;
const isObject = (value: unknown): value is Item => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function same(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((entry, index) => same(entry, right[index]));
  if (!isObject(left) || !isObject(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]));
}

/** Lists of resources at the top of the document, with what one is called. */
const collections: Record<string, string> = {
  pages: 'Page', components: 'Component', actionBlocks: 'Action block', enums: 'Enum', dataTypes: 'Data type',
  customWidgets: 'Custom widget', customActions: 'Custom action', customFunctions: 'Custom function', tests: 'Test', environments: 'Environment',
};
/** Objects merged key by key, and lists merged item by item. Anything else is one value. */
const maps = new Set(['props', 'bindings', 'actions', 'args', 'itemBindings', 'builders', 'conditional', 'responsive', 'translations', 'semantics', 'theme', 'designMappings', 'values']);
const lists = new Set(['appState', 'environmentVariables', 'state', 'params', 'callbacks', 'slots', 'builders', 'actionBlocks', 'variables', 'headers', 'paths', 'fields', 'colors', 'fonts']);
const labels: Record<string, string> = {
  props: '', rootId: 'Root widget', startPageId: 'Start page', appName: 'App name', stateManagement: 'Flutter state management', visibleWhen: 'Visible when', hiddenOn: 'Hidden on', bindings: 'Binding', actions: 'Actions',
  args: 'Value', itemBindings: 'Item binding', navBar: 'Navigation bar', requiresSignIn: 'Requires sign-in', securePersisted: 'Secure persisted fields', navBarStyle: 'Navigation bar style', heroTag: 'Hero tag',
};
const words = (name: string) => { const text = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase(); return text[0].toUpperCase() + text.slice(1); };
const labelOf = (path: string[]) => path.map((part, index) => (index === 0 ? labels[part] ?? words(part) : part)).filter(Boolean).join(' · ') || 'Value';

const keyOf = (item: unknown): string | undefined => {
  if (!isObject(item)) return undefined;
  const key = item.id ?? item.name ?? item.family;
  return typeof key === 'string' ? key : undefined;
};
/** A list as a map by ID or name, or undefined when its items have none or share one. */
function keyed(list: unknown): Map<string, Item> | undefined {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return undefined;
  const map = new Map<string, Item>();
  for (const item of list) {
    const key = keyOf(item);
    if (key === undefined || map.has(key)) return undefined;
    map.set(key, item as Item);
  }
  return map;
}

/** Order of a merged list: the side that reordered wins; items only one side added follow the neighbour they had there. */
function mergeOrder(base: string[], ours: string[], theirs: string[], present: Set<string>): { order: string[]; conflict: boolean } {
  const shared = (list: string[]) => list.filter((id) => base.includes(id) && ours.includes(id) && theirs.includes(id));
  const [was, mine, next] = [shared(base), shared(ours), shared(theirs)];
  const moved = !same(was, mine) && !same(was, next) && !same(mine, next);
  const [first, second] = same(was, mine) && !same(was, next) ? [theirs, ours] : [ours, theirs];
  const order = first.filter((id) => present.has(id));
  second.forEach((id, index) => {
    if (!present.has(id) || order.includes(id)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before--) {
      const position = order.indexOf(second[before]);
      if (position >= 0) { at = position + 1; break; }
    }
    // Two items added at the same place: this version's comes first.
    while (first === ours && at < order.length && !base.includes(order[at]) && !theirs.includes(order[at])) at++;
    order.splice(at, 0, id);
  });
  return { order, conflict: moved };
}

/** Lists without IDs, such as actions: merged when the two sides changed separate stretches, else undefined. */
export function mergeStretches(base: unknown[], ours: unknown[], theirs: unknown[]): unknown[] | undefined {
  const span = (list: unknown[]) => {
    let start = 0;
    while (start < base.length && start < list.length && same(base[start], list[start])) start++;
    let tail = 0;
    while (tail < base.length - start && tail < list.length - start && same(base[base.length - 1 - tail], list[list.length - 1 - tail])) tail++;
    return { start, end: base.length - tail, items: list.slice(start, list.length - tail) };
  };
  const [mine, next] = [span(ours), span(theirs)];
  const [first, second] = mine.start <= next.start ? [mine, next] : [next, mine];
  // Changes at the same place or right beside each other may depend on each other.
  if (first.end > second.start || (first.end === second.start && (first.start === first.end || second.start === second.end))) return undefined;
  return [...base.slice(0, first.start), ...first.items, ...base.slice(first.end, second.start), ...second.items, ...base.slice(second.end)];
}

const widgetName = (widget: Widget | undefined) => (widget ? widget.name ?? widgetDef(widget.type)?.label ?? widget.type : 'Widget');

export function mergeDocuments(base: BuilderDocument, ours: BuilderDocument, theirs: BuilderDocument, choices: MergeChoices = {}): MergeResult {
  const changes = new Map<string, MergeChange>();
  const unresolved: string[] = [];
  const skipped = (entity: string) => choices[`skip:${entity}`] === 'ours';

  type About = Omit<MergeChange, 'fields' | 'change'>;
  const record = (about: About, change: MergeChange['change'], field?: MergeField) => {
    const entry = changes.get(about.entity) ?? { ...about, change, fields: [] };
    if (change !== 'changed') entry.change = change;
    if (field) entry.fields.push(field);
    changes.set(about.entity, entry);
  };
  /** One value: the side that changed it, or the chosen side when both did. */
  function leaf(about: About, path: string[], before: unknown, mine: unknown, next: unknown, label = labelOf(path)): unknown {
    if (same(mine, next) || same(before, next)) return mine;
    const key = `${about.entity}/${path.join('/')}`;
    const conflict = !same(before, mine);
    record(about, 'changed', { key, label, base: before, ours: mine, theirs: next, conflict });
    if (skipped(about.entity)) return mine;
    if (!conflict) return next;
    if (!choices[key]) unresolved.push(key);
    return choices[key] === 'theirs' ? next : mine;
  }
  function value(about: About, path: string[], before: unknown, mine: unknown, next: unknown): unknown {
    if (same(mine, next) || same(before, next)) return mine;
    if (same(before, mine) && !Array.isArray(next) && !isObject(next)) return leaf(about, path, before, mine, next);
    const name = path[path.length - 1];
    // Only a whole map or list one side may lack is merged piece by piece; inside an action or condition, fields belong together.
    if (path.length === 1 || name === 'colors' || name === 'fonts') {
      const all = [before, mine, next];
      if (maps.has(name) && all.every((entry) => entry === undefined || isObject(entry))) {
        const [a, b, c] = all.map((entry) => (entry ?? {}) as Item);
        const out: Item = {};
        for (const key of new Set([...Object.keys(b), ...Object.keys(c)])) {
          const merged = value(about, [...path, key], a[key], b[key], c[key]);
          if (merged !== undefined) out[key] = merged;
        }
        return Object.keys(out).length || (mine !== undefined && next !== undefined) ? out : undefined;
      }
      const maps3 = all.map(keyed);
      if (lists.has(name) && maps3.every(Boolean)) {
        const [a, b, c] = maps3 as Map<string, Item>[];
        const out = new Map<string, unknown>();
        for (const key of new Set([...b.keys(), ...c.keys()])) {
          const item = (map: Map<string, Item>) => map.get(key);
          const shown = String((item(b) ?? item(c))?.name ?? (item(b) ?? item(c))?.family ?? key);
          const label = labelOf([...path, shown]);
          const merged = name === 'actionBlocks' && item(a) && item(b) && item(c)
            ? fields(about, [...path, shown], item(a)!, item(b)!, item(c)!)
            : leaf(about, [...path, key], item(a), item(b), item(c), label);
          if (merged !== undefined) out.set(key, merged);
        }
        const { order } = mergeOrder([...a.keys()], [...b.keys()], [...c.keys()], new Set(out.keys()));
        return order.length || (mine !== undefined && next !== undefined) ? order.map((key) => out.get(key)) : undefined;
      }
    }
    if (path.includes('actions') && [before, mine, next].every(Array.isArray) && !same(before, mine) && !skipped(about.entity)) {
      const merged = mergeStretches(before as unknown[], mine as unknown[], next as unknown[]);
      if (merged) {
        record(about, 'changed', { key: `${about.entity}/${path.join('/')}`, label: labelOf(path), base: before, ours: mine, theirs: next, conflict: false });
        return merged;
      }
    }
    return leaf(about, path, before, mine, next);
  }
  function fields(about: About, prefix: string[], before: Item, mine: Item, next: Item, leave: string[] = []): Item {
    const out: Item = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(next)])) {
      if (leave.includes(key)) { if (mine[key] !== undefined) out[key] = mine[key]; continue; }
      const merged = value(about, [...prefix, key], before[key], mine[key], next[key]);
      if (merged !== undefined) out[key] = merged;
    }
    return out;
  }
  /** A list of resources with IDs, where each can be added, removed or changed. `touched` tells of changes outside the item itself. */
  function resources(path: string, kind: string, before: unknown, mine: unknown, next: unknown, touched: (id: string, side: BuilderDocument) => boolean = () => false): unknown[] {
    const [a, b, c] = [before, mine, next].map((list) => keyed(list) ?? new Map<string, Item>());
    const out = new Map<string, Item>();
    for (const key of new Set([...b.keys(), ...c.keys(), ...a.keys()])) {
      const [was, own, other] = [a.get(key), b.get(key), c.get(key)];
      const entity = `${path}:${key}`;
      const about: About = { entity, kind, name: String((own ?? other ?? was)?.name ?? key), ...((path === 'pages' || path === 'components') && { pageId: key }) };
      if (own && other) out.set(key, was ? fields(about, [], was, own, other) : leaf(about, ['item'], undefined, own, other, kind) as Item);
      else if (!was) {
        if (own) out.set(key, own);
        else { record(about, 'added'); if (!skipped(entity)) out.set(key, other!); }
      } else {
        const left = own ?? other;
        if (!left) continue;
        const side = own ? ours : theirs;
        const conflict = !same(was, left) || touched(key, side);
        if (!conflict) {
          if (own) { record(about, 'removed'); if (skipped(entity)) out.set(key, own); }
          continue;
        }
        const field: MergeField = { key: `${entity}/removed`, label: own ? 'Changed here, deleted in the other version' : 'Deleted here, changed in the other version', base: was, ours: own, theirs: other, conflict: true };
        record(about, 'removed', field);
        const choice = skipped(entity) ? 'ours' : choices[field.key];
        if (!choice) unresolved.push(field.key);
        const kept = choice === 'theirs' ? other : own;
        if (kept) out.set(key, kept);
      }
    }
    return mergeOrder([...a.keys()], [...b.keys()], [...c.keys()], new Set(out.keys())).order.map((key) => out.get(key));
  }

  const parents = (document: BuilderDocument) => new Map(Object.entries(document.widgets).flatMap(([id, widget]) => widget.children.map((child) => [child, id] as const)));
  const [wasIn, ownIn, otherIn] = [parents(base), parents(ours), parents(theirs)];
  const under = (document: BuilderDocument, root: string | undefined) => {
    const ids = root && document.widgets[root] ? [root] : [];
    for (let index = 0; index < ids.length; index++) ids.push(...document.widgets[ids[index]].children);
    return ids;
  };
  type Owner = { id: string; rootId: string; name: string };
  const ownersOf = (document: BuilderDocument): Owner[] => [...document.pages, ...(document.components ?? [])];
  const changedIn = (side: BuilderDocument, id: string) => {
    const root = ownersOf(side).find((owner) => owner.id === id)?.rootId;
    const before = ownersOf(base).find((owner) => owner.id === id)?.rootId;
    const ids = new Set([...under(side, root), ...under(base, before)]);
    return [...ids].some((widget) => !same(base.widgets[widget], side.widgets[widget]));
  };

  const document = structuredClone(ours) as BuilderDocument & Item;
  const settings: About = { entity: 'app', kind: 'App', name: 'App settings' };
  const own: string[] = ['version', 'revision', 'widgets', 'api', ...Object.keys(collections)];
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (own.includes(key)) continue;
    const merged = value(settings, [key], (base as Item)[key], (ours as Item)[key], (theirs as Item)[key]);
    if (merged === undefined) delete document[key];
    else document[key] = merged as never;
  }
  for (const [key, kind] of Object.entries(collections)) {
    const [a, b, c] = [base, ours, theirs].map((side) => (side as Item)[key]);
    if (a === undefined && b === undefined && c === undefined) continue;
    const merged = resources(key, kind, a, b, c, key === 'pages' || key === 'components' ? (id, side) => changedIn(side, id) : undefined);
    if (merged.length || (b !== undefined && c !== undefined)) document[key] = merged as never;
    else delete document[key];
  }
  if (base.api || ours.api || theirs.api) {
    const groups = resources('apiGroups', 'API group', base.api?.groups, ours.api?.groups, theirs.api?.groups);
    const calls = resources('apiCalls', 'API call', base.api?.calls, ours.api?.calls, theirs.api?.calls);
    if (groups.length || calls.length || ours.api) document.api = { groups, calls } as never;
    else delete document.api;
  }

  // Widgets: content first, then where each one is.
  const owners = ownersOf(document);
  const roots = new Set(owners.map((owner) => owner.rootId));
  const place = new Map<string, Owner>();
  for (const side of [theirs, ours]) for (const owner of ownersOf(side)) for (const id of under(side, owner.rootId)) place.set(id, owner);
  const aboutWidget = (id: string): About => ({ entity: `widget:${id}`, kind: 'Widget', name: widgetName(ours.widgets[id] ?? theirs.widgets[id] ?? base.widgets[id]), widgetId: id, where: place.get(id)?.name, pageId: place.get(id)?.id });
  const result: Record<string, Widget> = {};
  const restored = new Set<string>();
  /** The topmost widget that one side deleted together with this one. */
  const deletedWith = (id: string, side: BuilderDocument) => {
    let top = id;
    for (let parent = wasIn.get(top); parent && !side.widgets[parent]; parent = wasIn.get(top)) top = parent;
    return top;
  };
  // A deleted part of a page that the other side changed is one conflict, named after its topmost widget.
  const decide = (removedBy: BuilderDocument, keptBy: BuilderDocument) => {
    const tops = new Set(Object.keys(base.widgets).filter((id) => !removedBy.widgets[id]).map((id) => deletedWith(id, removedBy)));
    for (const top of tops) {
      const inside = under(base, top).filter((id) => !removedBy.widgets[id]);
      const now = keptBy.widgets[top] ? under(keptBy, top) : [];
      const left = inside.filter((id) => keptBy.widgets[id]);
      if (!left.length) continue;
      const mine = keptBy === ours;
      const ownerId = ownersOf(base).find((owner) => owner.rootId === top)?.id;
      if (ownerId) {
        // The page or component itself already asked.
        if (owners.some((owner) => owner.id === ownerId)) for (const id of left) restored.add(id);
        continue;
      }
      const about = aboutWidget(top);
      const changed = left.some((id) => !same(keptBy.widgets[id], base.widgets[id])) || now.some((id) => !base.widgets[id] || wasIn.get(id) !== (keptBy === ours ? ownIn : otherIn).get(id));
      if (!changed) {
        if (mine) { record(about, 'removed'); if (skipped(about.entity)) for (const id of left) restored.add(id); }
        continue;
      }
      const field: MergeField = {
        key: `${about.entity}/removed`, label: mine ? 'Changed here, deleted in the other version' : 'Deleted here, changed in the other version',
        base: base.widgets[top], ours: ours.widgets[top], theirs: theirs.widgets[top], conflict: true,
      };
      record(about, 'removed', field);
      const choice = skipped(about.entity) ? 'ours' : choices[field.key];
      if (!choice) unresolved.push(field.key);
      if ((choice === 'theirs') !== mine) for (const id of left) restored.add(id);
    }
  };
  decide(theirs, ours);
  decide(ours, theirs);
  for (const id of new Set([...Object.keys(ours.widgets), ...Object.keys(theirs.widgets)])) {
    const [was, mine, next] = [base.widgets[id], ours.widgets[id], theirs.widgets[id]];
    if (mine && next) {
      result[id] = !was || mine.type !== next.type
        ? leaf(aboutWidget(id), ['widget'], was, mine, next, 'Widget') as Widget
        : fields(aboutWidget(id), [], was as unknown as Item, mine as unknown as Item, next as unknown as Item, ['children']) as unknown as Widget;
    } else if (!was) {
      if (mine) result[id] = mine;
      else {
        // Widgets added inside an added one come along with it.
        const parent = otherIn.get(id);
        const root = !parent || base.widgets[parent] || ours.widgets[parent];
        if (root && parent) record(aboutWidget(id), 'added');
        if (!root || !parent || !skipped(`widget:${id}`)) result[id] = next;
      }
    } else if (restored.has(id)) result[id] = mine ?? next;
  }
  const at = new Map<string, string>();
  for (const id of Object.keys(result)) {
    if (roots.has(id)) continue;
    const options = [ownIn.get(id), otherIn.get(id), wasIn.get(id)];
    let parent = options[0];
    if (base.widgets[id] && ours.widgets[id] && theirs.widgets[id]) {
      const merged = leaf(aboutWidget(id), ['place'], wasIn.get(id), ownIn.get(id), otherIn.get(id), 'Place in the widget tree');
      parent = typeof merged === 'string' ? merged : undefined;
    } else if (!parent) parent = options[1];
    const there = [parent, ...options].find((candidate) => candidate && result[candidate]);
    if (there) at.set(id, there);
  }
  // Each side moved one widget into the other: this version's places are kept.
  for (const id of at.keys()) {
    const path = [id];
    for (let parent = at.get(id); parent; parent = at.get(parent)) {
      if (parent === id) {
        for (const member of path) {
          const back = ownIn.get(member);
          if (back && result[back]) at.set(member, back); else at.delete(member);
        }
        break;
      }
      if (path.includes(parent)) break;
      path.push(parent);
    }
  }
  const inside = new Map<string, Set<string>>();
  for (const [child, parent] of at) inside.set(parent, (inside.get(parent) ?? new Set()).add(child));
  for (const [id, widget] of Object.entries(result)) {
    const [a, b, c] = [base, ours, theirs].map((side) => side.widgets[id]?.children ?? []);
    const present = inside.get(id) ?? new Set<string>();
    const { order, conflict } = mergeOrder(a, b, c, present);
    let children = [...order, ...[...present].filter((child) => !order.includes(child))];
    if (conflict) {
      const chosen = leaf(aboutWidget(id), ['order'], a, b, c, 'Order of the widgets inside') as string[];
      const rank = (child: string) => { const index = chosen.indexOf(child); return index < 0 ? Number.MAX_SAFE_INTEGER : index; };
      children = children.toSorted((left, right) => rank(left) - rank(right));
    } else if (!same(a, c)) {
      const shared = (list: string[]) => list.filter((child) => a.includes(child) && b.includes(child) && c.includes(child));
      if (!same(shared(a), shared(c)) && !same(b, c) && same(shared(a), shared(b))) {
        leaf(aboutWidget(id), ['order'], shared(a), shared(a), shared(c), 'Order of the widgets inside');
        if (skipped(`widget:${id}`)) children = [...b.filter((child) => present.has(child)), ...children.filter((child) => !b.includes(child))];
      }
    }
    result[id] = { ...widget, children };
  }
  document.widgets = {};
  for (const owner of owners) for (const id of under({ ...document, widgets: result }, owner.rootId)) document.widgets[id] = result[id];

  const list = [...changes.values()];
  try {
    return { document: validate(document), changes: list, unresolved };
  } catch (error) {
    if (!(error instanceof BuilderError)) throw error;
    return { document, changes: list, unresolved, problem: error.message };
  }
}

/** A merged value in words: IDs as the names people gave, and each action on its own line. */
export function describeValue(value: unknown, ...documents: BuilderDocument[]): string {
  const name = (text: string): string => {
    for (const document of documents) {
      const page = [...document.pages, ...(document.components ?? []), ...(document.actionBlocks ?? []), ...(document.api?.calls ?? []), ...(document.customActions ?? [])].find((entry) => entry.id === text);
      if (page) return page.name;
      if (document.widgets[text]) return widgetName(document.widgets[text]);
    }
    return text;
  };
  const detail = (entry: unknown): string => {
    if (entry === null) return 'none';
    if (typeof entry === 'string') return name(entry) || 'empty';
    if (Array.isArray(entry)) return entry.map(detail).join(', ') || 'none';
    if (!isObject(entry)) return String(entry);
    if ('literal' in entry) return detail(entry.literal);
    return Object.entries(entry).filter(([, part]) => part !== undefined && !(isObject(part) && !Object.keys(part).length)).map(([key, part]) => `${words(key).toLowerCase()} ${detail(part)}`).join(', ');
  };
  const action = (entry: Action): string => {
    const { type, ...rest } = entry;
    const text = detail(rest);
    return text ? `${actionLabels[type]}: ${text}` : actionLabels[type];
  };
  if (value === undefined) return 'Not set';
  if (Array.isArray(value) && value.length && value.every((entry) => isObject(entry) && typeof entry.type === 'string' && Object.hasOwn(actionLabels, entry.type))) return (value as Action[]).map(action).join('\n');
  return detail(value);
}
