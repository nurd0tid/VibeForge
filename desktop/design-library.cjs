/**
 * Local design libraries: the components, styles and variable collections of a design, published as numbered
 * snapshots that never change. A design that uses them keeps its own copy of each item it took (component masters
 * on a page of their own), so it stays complete when a library moves on or disappears; updates are taken item by
 * item. Item IDs carry the library's ID, so they cannot meet the design's own.
 */
const { createHash } = require('node:crypto');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const libraryKey = (id) => `vibeforge.library.${id}`;
const libraryPage = (id) => `library-${id}`;
// Words people typed, never references.
const prose = new Set(['name', 'text', 'annotations']);
const sorted = (value) => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value;
const hash = (value) => digest(JSON.stringify(sorted(value))).slice(0, 24);

function walk(value, visit, key) {
  if (prose.has(key)) return;
  if (typeof value === 'string') visit(value);
  else if (Array.isArray(value)) value.forEach((entry) => walk(entry, visit));
  else if (value && typeof value === 'object') for (const [name, entry] of Object.entries(value)) { visit(name); walk(entry, visit, name); }
}
function rename(value, ids, key) {
  if (prose.has(key)) return value;
  if (typeof value === 'string') return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map((entry) => rename(entry, ids));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, entry]) => [ids.get(name) ?? name, rename(entry, ids, name)]));
  return value;
}
function subtree(nodes, root) {
  const out = [];
  const visit = (id) => { if (nodes[id]) { out.push(id); (nodes[id].children ?? []).forEach(visit); } };
  visit(root);
  return out;
}

/** What a design publishes: { items, nodes, styles, collections, variables, assets }, under the library's IDs. */
function packLibrary(document, libraryId) {
  const roots = [];
  const visit = (id) => {
    const node = document.nodes[id];
    if (!node || node.kind === 'instance') return;
    if (node.kind === 'component' || node.kind === 'componentSet') roots.push(id);
    else (node.children ?? []).forEach(visit);
  };
  // Copies taken from other libraries are theirs to publish.
  for (const page of document.pages) if (!page.id.startsWith('library-')) page.children.forEach(visit);
  const taken = (id) => /^lib-[\da-f]{12}_/.test(id);
  const nodes = {};
  for (const root of roots) for (const id of subtree(document.nodes, root)) nodes[id] = { ...document.nodes[id] };
  const styles = Object.fromEntries(Object.entries(document.styles ?? {}).filter(([id]) => !taken(id)));
  const collections = Object.fromEntries(Object.entries(document.variables?.collections ?? {}).filter(([id]) => !taken(id)));
  const variables = Object.fromEntries(Object.entries(document.variables?.variables ?? {}).filter(([, variable]) => collections[variable.collectionId]));
  const borrowed = new Set();
  for (const node of Object.values(nodes)) {
    walk(node, (text) => { if (taken(text) || (document.nodes[text] && !nodes[text])) borrowed.add(text); });
  }
  const missing = Object.values(nodes).find((node) => node.componentId && !nodes[node.componentId]);
  if (missing) throw new Error(`“${missing.name}” uses a component of another library. Detach it before publishing.`);
  if ([...borrowed].some(taken)) throw new Error('A component uses a style or variable of another library. Detach it before publishing.');
  for (const id of Object.keys(nodes)) {
    const node = nodes[id];
    // Links to screens that are not part of the library stay behind.
    if (node.reactions) {
      node.reactions = node.reactions.map((reaction) => ({ ...reaction, actions: reaction.actions.filter((action) => { let outside = false; walk(action, (text) => { if (borrowed.has(text)) outside = true; }); return !outside; }) })).filter((reaction) => reaction.actions.length);
      if (!node.reactions.length) delete node.reactions;
    }
  }
  for (const root of roots) {
    const node = nodes[root];
    nodes[root] = { ...node, x: 0, y: 0 };
    for (const sizing of ['horizontalSizing', 'verticalSizing']) if (node[sizing] === 'fill') delete nodes[root][sizing];
    delete nodes[root].layoutAbsolute;
    delete nodes[root].constraints;
  }
  const prefix = `lib-${libraryId}_`;
  const ids = new Map([...Object.keys(nodes), ...Object.keys(styles), ...Object.keys(collections), ...Object.keys(variables)]
    .map((id) => [id, prefix.length + id.length <= 128 ? `${prefix}${id}` : `${prefix}${digest(id).slice(0, 32)}`]));
  const renamed = (map) => Object.fromEntries(Object.entries(map).map(([id, value]) => [ids.get(id), rename(value, ids)]));
  const pack = { nodes: renamed(nodes), styles: renamed(styles), collections: renamed(collections), variables: renamed(variables), assets: {} };
  for (const node of Object.values(pack.nodes)) walk(node, (text) => { if (document.assets?.[text]) pack.assets[text] = document.assets[text]; });
  pack.items = [
    ...roots.map((id) => ({ key: `component:${ids.get(id)}`, kind: document.nodes[id].kind, name: document.nodes[id].name, id: ids.get(id) })),
    ...Object.keys(styles).map((id) => ({ key: `style:${ids.get(id)}`, kind: styles[id].value.type === 'text' ? 'textStyle' : 'paintStyle', name: styles[id].name, id: ids.get(id) })),
    ...Object.keys(collections).map((id) => ({ key: `collection:${ids.get(id)}`, kind: 'collection', name: collections[id].name, id: ids.get(id) })),
  ].map((item) => ({ ...item, hash: hash(contentOf(pack, item)) }));
  return pack;
}

const variablesOf = (source, collection) => Object.fromEntries(Object.entries(source.variables ?? {}).filter(([, variable]) => variable.collectionId === collection));
function contentOf(pack, item) {
  if (item.key.startsWith('style:')) return pack.styles[item.id];
  if (item.key.startsWith('collection:')) return [pack.collections[item.id], variablesOf(pack, item.id)];
  return subtree(pack.nodes, item.id).map((id) => [id, pack.nodes[id]]);
}

/** The given items and everything they need. */
function withNeeds(pack, keys) {
  const owner = new Map();
  for (const item of pack.items) {
    if (item.key.startsWith('component:')) for (const id of subtree(pack.nodes, item.id)) owner.set(id, item.key);
    else owner.set(item.id, item.key);
    if (item.key.startsWith('collection:')) for (const id of Object.keys(variablesOf(pack, item.id))) owner.set(id, item.key);
  }
  const all = new Set();
  const add = (key) => {
    const item = pack.items.find((entry) => entry.key === key);
    if (!item || all.has(key)) return;
    all.add(key);
    walk(contentOf(pack, item), (text) => { if (owner.has(text)) add(owner.get(text)); });
  };
  keys.forEach(add);
  return all;
}

const installedOf = (document, libraryId) => document.extensions?.[libraryKey(libraryId)]?.items ?? {};

/** A copy of the design with these library items added or replaced; what they need comes along when it is missing. */
function installItems(document, library, pack, keys) {
  const next = structuredClone(document);
  const installed = installedOf(document, library.id);
  const wanted = [...withNeeds(pack, keys)].filter((key) => keys.includes(key) || !installed[key]);
  const pageId = libraryPage(library.id);
  let page = next.pages.find((entry) => entry.id === pageId);
  const record = { ...installed };
  for (const key of wanted) {
    const item = pack.items.find((entry) => entry.key === key);
    record[key] = { version: library.version, hash: item.hash };
    if (key.startsWith('style:')) { (next.styles ??= {})[item.id] = pack.styles[item.id]; continue; }
    if (key.startsWith('collection:')) {
      const variables = ((next.variables ??= {}).variables ??= {});
      (next.variables.collections ??= {})[item.id] = pack.collections[item.id];
      const incoming = variablesOf(pack, item.id);
      const used = new Set();
      walk([next.nodes, next.styles ?? {}], (text) => used.add(text));
      const modes = (pack.collections[item.id].modes ?? []).map((mode) => mode.id);
      for (const [id, variable] of Object.entries(variables)) {
        if (variable.collectionId !== item.id || incoming[id]) continue;
        // A variable the library dropped stays while this design uses it.
        if (used.has(id)) variables[id] = { ...variable, values: Object.fromEntries(modes.map((mode) => [mode, variable.values[mode] ?? Object.values(variable.values)[0]])) };
        else delete variables[id];
      }
      Object.assign(variables, incoming);
      for (const holder of [...next.pages, ...Object.values(next.nodes)]) {
        if (holder.variableModes?.[item.id] && !modes.includes(holder.variableModes[item.id])) { holder.variableModes = { ...holder.variableModes }; delete holder.variableModes[item.id]; }
      }
      continue;
    }
    if (!page) { page = { id: pageId, name: library.name, children: [] }; next.pages.push(page); }
    const at = next.nodes[item.id] ? { x: next.nodes[item.id].x, y: next.nodes[item.id].y } : { x: 0, y: page.children.reduce((bottom, id) => Math.max(bottom, (next.nodes[id]?.y ?? 0) + (next.nodes[id]?.height ?? 0) + 40), 0) };
    const incoming = new Set(subtree(pack.nodes, item.id));
    // A component that moved into a set, or out of one, is there once.
    for (const holder of [page, ...Object.values(next.nodes)]) {
      if (holder.children?.some((id) => incoming.has(id) && (holder !== page || id !== item.id))) holder.children = holder.children.filter((id) => !incoming.has(id) || (holder === page && id === item.id));
    }
    for (const id of incoming) if (id !== item.id) delete record[`component:${id}`];
    for (const root of incoming) for (const id of subtree(next.nodes, root)) delete next.nodes[id];
    for (const id of incoming) next.nodes[id] = pack.nodes[id];
    next.nodes[item.id] = { ...pack.nodes[item.id], ...at };
    if (!page.children.includes(item.id)) page.children.push(item.id);
    for (const id of incoming) walk(pack.nodes[id], (text) => { if (pack.assets[text]) (next.assets ??= {})[text] = pack.assets[text]; });
  }
  next.extensions = { ...next.extensions, [libraryKey(library.id)]: { name: library.name, items: record } };
  return next;
}

/** The items this design took that the library has since changed or dropped. */
function libraryChanges(document, libraryId, pack) {
  return Object.entries(installedOf(document, libraryId)).flatMap(([key, entry]) => {
    const item = pack.items.find((candidate) => candidate.key === key);
    const id = key.slice(key.indexOf(':') + 1);
    const own = key.startsWith('style:') ? document.styles?.[id]
      : key.startsWith('collection:') ? document.variables?.collections?.[id] && [document.variables.collections[id], variablesOf(document.variables, id)] : undefined;
    const name = item?.name ?? document.nodes[id]?.name ?? document.styles?.[id]?.name ?? document.variables?.collections?.[id]?.name ?? 'Removed item';
    if (!item) return [{ key, id, name, kind: key.split(':')[0], change: 'removed', version: entry.version }];
    if (item.hash === entry.hash) return [];
    return [{ key, id, name, kind: item.kind, change: 'changed', version: entry.version, ...(own && hash(own) !== entry.hash ? { edited: true } : {}) }];
  });
}

/** What publishing would change against the last version. */
function publishChanges(pack, previous) {
  const before = new Map((previous?.items ?? []).map((item) => [item.key, item]));
  const rows = pack.items.flatMap((item) => {
    const was = before.get(item.key);
    before.delete(item.key);
    return was?.hash === item.hash ? [] : [{ key: item.key, kind: item.kind, name: item.name, change: was ? 'changed' : 'added' }];
  });
  return [...rows, ...[...before.values()].map((item) => ({ key: item.key, kind: item.kind, name: item.name, change: 'removed' }))];
}

module.exports = { installItems, installedOf, libraryChanges, libraryKey, libraryPage, packLibrary, publishChanges, rename, subtree, walk };
