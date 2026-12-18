/**
 * Copying layers within a design and between designs. A copy is the raw layers with the styles, variables and image
 * records they use; pasting gives them new IDs. An instance keeps following its main component where the design has
 * it (or the copy brings it) and becomes a frame elsewhere.
 */
const { randomUUID } = require('node:crypto');
const { rename, subtree, walk } = require('./design-library.cjs');

/** The layers `ids` and everything in them. `at` gives each copied layer's position on the canvas. */
function copyLayers(document, ids, at = {}) {
  const inside = new Set(ids.flatMap((id) => subtree(document.nodes, id).slice(1)));
  const roots = [...new Set(ids)].filter((id) => document.nodes[id] && !inside.has(id));
  if (!roots.length) throw new Error('Select a layer to copy.');
  if (roots.some((id) => document.nodes[id].mainId)) throw new Error('A layer of an instance is copied with its instance.');
  const nodes = Object.fromEntries(roots.flatMap((id) => subtree(document.nodes, id)).map((id) => [id, structuredClone(document.nodes[id])]));
  const used = new Set();
  walk(Object.values(nodes), (text) => used.add(text));
  const all = document.variables ?? {};
  // A collection comes along whole: its variables can refer to each other.
  const collections = Object.fromEntries(Object.entries(all.collections ?? {}).filter(([id]) => used.has(id) || Object.entries(all.variables ?? {}).some(([key, variable]) => variable.collectionId === id && used.has(key))));
  const pick = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([id]) => used.has(id)));
  const styles = pick(document.styles);
  return {
    roots: roots.map((id) => ({ id, x: at[id]?.x ?? document.nodes[id].x, y: at[id]?.y ?? document.nodes[id].y })), nodes, styles, collections,
    variables: Object.fromEntries(Object.entries(all.variables ?? {}).filter(([, variable]) => collections[variable.collectionId])),
    assets: pick(document.assets),
  };
}

/**
 * A copy of the design with the copied layers added on `pageId`, in `parentId` or on the page, from `index` up.
 * `positions` are relative to the new parent; `remove` names layers the copy replaces. Returns the new layers' IDs.
 */
function pasteLayers(document, copied, { pageId, parentId = null, index, positions, remove = [] }) {
  const next = structuredClone(document);
  const page = next.pages.find((entry) => entry.id === pageId);
  if (!page) throw new Error('Choose a page to paste on.');
  const parent = parentId ? next.nodes[parentId] : undefined;
  if (parentId && (!parent || parent.mainId || !['frame', 'component', 'section', 'group'].includes(parent.kind))) throw new Error('Layers are pasted into a frame, a section or the page.');
  const ids = new Map(Object.keys(copied.nodes).map((id) => [id, randomUUID()]));
  const added = Object.fromEntries(Object.entries(copied.nodes).map(([id, node]) => [ids.get(id), rename(node, ids)]));
  const known = (id) => Boolean(next.nodes[id] || added[id]);
  for (const [id, node] of Object.entries(added)) {
    if (node.kind === 'instance' && !known(node.componentId)) {
      // Without its main component the instance is plain layers, as detaching makes it.
      const release = (layer) => {
        const own = added[layer];
        delete own.mainId;
        delete own.overrides;
        if (layer === id || !own.componentId) (own.children ?? []).forEach(release);
      };
      release(id);
      node.kind = 'frame';
      delete node.componentId;
      delete node.propertyValues;
    }
    if (node.reactions) {
      node.reactions = node.reactions.map((reaction) => ({ ...reaction, actions: reaction.actions.filter((action) => !action.destination || known(action.destination)) })).filter((reaction) => reaction.actions.length);
      if (!node.reactions.length) delete node.reactions;
    }
  }
  const roots = copied.roots.map(({ id }, order) => {
    const root = added[ids.get(id)];
    Object.assign(root, positions?.[order] ?? { x: root.x, y: root.y });
    if (!parent?.layout) {
      for (const sizing of ['horizontalSizing', 'verticalSizing']) if (root[sizing] === 'fill') delete root[sizing];
      delete root.layoutAbsolute;
    }
    if (!parent) delete root.constraints;
    if (!Object.values(next.nodes).some((node) => node.kind === 'componentSet' && node.id === parentId)) delete root.variant;
    return ids.get(id);
  });
  Object.assign(next.nodes, added);
  for (const [id, style] of Object.entries(copied.styles)) (next.styles ??= {})[id] ??= style;
  if (Object.keys(copied.collections).length) {
    const variables = next.variables ??= {};
    for (const [id, collection] of Object.entries(copied.collections)) {
      if ((variables.collections ??= {})[id]) continue;
      variables.collections[id] = collection;
      for (const [key, variable] of Object.entries(copied.variables)) if (variable.collectionId === id) (variables.variables ??= {})[key] ??= variable;
    }
  }
  for (const [id, asset] of Object.entries(copied.assets)) (next.assets ??= {})[id] ??= asset;
  // A variable or style this design no longer has leaves the value it had.
  for (const id of ids.values()) {
    const node = next.nodes[id];
    for (const key of ['fillStyle', 'textStyle']) if (node[key] && !next.styles?.[node[key]]) delete node[key];
    for (const [property, variable] of Object.entries(node.bindings ?? {})) if (!next.variables?.variables?.[variable]) delete node.bindings[property];
    for (const collection of Object.keys(node.variableModes ?? {})) if (!next.variables?.collections?.[collection]) delete node.variableModes[collection];
  }
  const list = parent ? parent.children ??= [] : page.children;
  list.splice(index === undefined ? list.length : Math.max(0, Math.min(index, list.length)), 0, ...roots);
  for (const id of remove) {
    if (!next.nodes[id] || next.nodes[id].mainId) continue;
    for (const holder of [...next.pages, ...Object.values(next.nodes)]) if (holder.children?.includes(id)) holder.children = holder.children.filter((child) => child !== id);
    for (const child of subtree(next.nodes, id)) delete next.nodes[child];
  }
  return { document: next, ids: roots };
}

module.exports = { copyLayers, pasteLayers };
