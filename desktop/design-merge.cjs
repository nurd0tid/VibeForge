/**
 * Three-way merge of design documents, for local branches. `base` is the state both sides started from, `ours` the
 * design being updated and `theirs` the one its changes come from. Changes made on one side only are combined, down
 * to single properties; where both sides changed the same thing differently, `choices[key]` decides ('ours' unless
 * set to 'theirs'). The result still has to pass the visual engine, which settles layout, instances and variables.
 */
const { isDeepStrictEqual: same } = require('node:util');

const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
// Maps merged entry by entry; every other value is merged whole.
const maps = new Set(['values', 'variableModes', 'bindings', 'propertyRefs', 'propertyValues', 'componentProperties', 'variant', 'extensions', 'modes']);
// Set through the tree, not property by property.
const structural = new Set(['children', 'revision']);

/** Merge the fields of one entry. `conflicts` collects the names both sides changed differently. */
function mergeFields(base, ours, theirs, take, conflicts, changed, derived = () => false, prefix = '') {
  const out = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base)])) {
    if (!prefix && structural.has(key)) continue;
    const [was, our, their] = [base[key], ours[key], theirs[key]];
    const name = prefix ? `${prefix}.${key}` : key;
    let value;
    if (same(our, their) || same(their, was)) value = our;
    else if (!prefix && maps.has(key) && [was ?? {}, our ?? {}, their ?? {}].every(plain)) {
      const merged = mergeFields(was ?? {}, our ?? {}, their ?? {}, take, conflicts, changed, undefined, name);
      value = Object.keys(merged).length ? merged : undefined;
    } else {
      const calculated = derived(key);
      if (!calculated) changed.push(name);
      if (same(our, was)) value = their;
      else {
        if (!calculated) conflicts.push(name);
        value = take ? their : our;
      }
    }
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Keep one side's order and slot the other side's additions in after the neighbour they followed there. */
function mergeOrder(base, ours, theirs, members, theirsFirst) {
  const common = (list, other) => list.filter((id) => other.includes(id));
  const moved = !same(common(theirs, base), common(base, theirs));
  const [first, second] = moved && (theirsFirst || same(common(ours, base), common(base, ours))) ? [theirs, ours] : [ours, theirs];
  const out = first.filter((id) => members.has(id));
  second.forEach((id, index) => {
    if (!members.has(id) || out.includes(id)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before--) {
      const found = out.indexOf(second[before]);
      if (found >= 0) { at = found + 1; break; }
    }
    out.splice(at, 0, id);
  });
  for (const id of members) if (!out.includes(id)) out.push(id);
  return out;
}

/** Pages and layers as one tree: `p:` pages at the top, `n:` layers below. */
function treeOf(document) {
  const entries = new Map();
  for (const page of document.pages) entries.set(`p:${page.id}`, { value: page, parent: null, children: page.children ?? [] });
  for (const [id, node] of Object.entries(document.nodes)) entries.set(`n:${id}`, { value: node, parent: null, children: node.children ?? [] });
  for (const [key, entry] of entries) for (const child of entry.children) { const found = entries.get(`n:${child}`); if (found) found.parent = key; }
  return entries;
}

function mergeDesigns(base, ours, theirs, choices = {}) {
  const changes = [];
  const pick = (key) => choices[key] === 'theirs';
  const trees = [base, ours, theirs].map(treeOf);
  const [baseTree, ourTree, theirTree] = trees;
  const keys = new Set([...ourTree.keys(), ...theirTree.keys(), ...baseTree.keys()]);
  const ownChange = (tree, key) => {
    const [was, now] = [baseTree.get(key), tree.get(key)];
    if (!was || !now) return Boolean(was) !== Boolean(now);
    if (was.parent !== now.parent) return true;
    // An instance's layers follow its component; only their overrides are edits.
    if (now.value.mainId) return !same(was.value.overrides ?? [], now.value.overrides ?? []);
    return !same({ ...was.value, children: 0 }, { ...now.value, children: 0 });
  };
  const changedInside = (tree, key) => ownChange(tree, key) || (tree.get(key)?.children ?? []).some((child) => changedInside(tree, `n:${child}`));

  // Which entries stay. A removal holds unless the other side changed something inside what was removed.
  const kept = new Map();
  const keep = (key) => {
    if (kept.has(key)) return kept.get(key);
    const [was, our, their] = trees.map((tree) => tree.get(key));
    let result = { stays: Boolean(our || their) };
    kept.set(key, result);
    if (was && Boolean(our) !== Boolean(their)) {
      const removedByUs = !our;
      const other = removedByUs ? theirTree : ourTree;
      const above = was.parent && !(removedByUs ? ourTree : theirTree).get(was.parent) && other.get(key).parent === was.parent ? keep(was.parent) : undefined;
      if (above) result = { stays: above.stays };
      else {
        const conflict = changedInside(other, key);
        // The removal stands when its side is chosen: ours by default.
        const removalWins = !conflict || (removedByUs ? !pick(key) : pick(key));
        result = { stays: !removalWins, conflict, removedBy: removedByUs ? 'ours' : 'theirs', top: true };
      }
      kept.set(key, result);
    }
    return result;
  };
  for (const key of keys) keep(key);

  // Where each layer sits: the parent chosen by whichever side moved it.
  const parents = new Map();
  for (const key of keys) {
    if (!kept.get(key).stays || key.startsWith('p:')) continue;
    const [was, our, their] = trees.map((tree) => tree.get(key));
    let parent = (our ?? their).parent;
    let conflict = false;
    if (our && their && our.parent !== their.parent) {
      conflict = Boolean(was) && was.parent !== our.parent && was.parent !== their.parent;
      if (!conflict ? was && our.parent === was.parent : pick(key)) parent = their.parent;
    }
    parents.set(key, { parent, conflict });
  }
  // A layer whose chosen parent is gone, or that two moves would put inside itself, stays where our side has it.
  const rooted = (key) => {
    const seen = new Set();
    for (let at = key; at; at = parents.get(at)?.parent) {
      if (seen.has(at) || !kept.get(at)?.stays) return false;
      if (at.startsWith('p:')) return true;
      seen.add(at);
    }
    return false;
  };
  for (const tree of [ourTree, theirTree]) {
    for (const [key, entry] of parents) if (!rooted(key) && tree.get(key)) entry.parent = tree.get(key).parent;
  }
  const dropped = new Set();
  for (const key of parents.keys()) if (!rooted(key)) dropped.add(key);

  const merged = new Map();
  const pageOf = (tree, key) => { let at = key; while (at && !at.startsWith('p:')) at = tree.get(at)?.parent; return at?.slice(2); };
  for (const key of keys) {
    const state = kept.get(key);
    const [was, our, their] = trees.map((tree) => tree.get(key));
    const row = { key, entity: key.startsWith('p:') ? 'page' : 'layer', id: key.slice(2), name: (their ?? our ?? was).value.name, layerKind: (their ?? our ?? was).value.kind };
    const page = pageOf(theirTree, key) ?? pageOf(ourTree, key) ?? pageOf(baseTree, key);
    if (page) row.pageId = page;
    if (state.top && (state.conflict || state.removedBy === 'theirs')) {
      changes.push({ ...row, change: state.removedBy === 'theirs' ? 'removed' : 'changed', properties: state.removedBy === 'theirs' ? [] : ['removed in this design'], conflicts: state.conflict ? ['removed'] : [] });
    }
    if (!state.stays || dropped.has(key)) continue;
    if (!our || !their) {
      merged.set(key, { ...(our ?? their).value });
      // Report the top of an added subtree only.
      if (!was && their && !(their.parent && !baseTree.get(their.parent) && !ourTree.get(their.parent)) && !their.value.mainId) changes.push({ ...row, change: 'added', properties: [], conflicts: [] });
      continue;
    }
    const container = parents.get(key)?.parent && merged.get(parents.get(key).parent);
    const layout = (container ?? theirTree.get(their.parent)?.value)?.layout;
    const derived = (property) => Boolean(their.value.mainId && property !== 'overrides' && !(their.value.overrides ?? []).includes(property))
      || (['x', 'y'].includes(property) && Boolean(layout) && !their.value.layoutAbsolute)
      || (property === 'width' && (their.value.horizontalSizing ?? 'fixed') !== 'fixed')
      || (property === 'height' && (their.value.verticalSizing ?? 'fixed') !== 'fixed')
      || (['width', 'height'].includes(property) && Boolean(their.value.textResize));
    const conflicts = [];
    const properties = [];
    merged.set(key, mergeFields((was ?? our).value, our.value, their.value, pick(key), conflicts, properties, derived));
    if (!key.startsWith('p:')) {
      if (parents.get(key).conflict) { conflicts.push('position in layers'); properties.push('position in layers'); }
      else if (was && was.parent !== their.parent && our.parent !== their.parent) properties.push('position in layers');
    }
    const order = (tree) => (tree.get(key)?.children ?? []).filter((id) => ourTree.has(`n:${id}`) && theirTree.has(`n:${id}`) && baseTree.has(`n:${id}`) && trees.every((each) => each.get(`n:${id}`).parent === key));
    if (was && !same(order(baseTree), order(theirTree)) && !same(order(ourTree), order(theirTree))) {
      properties.push('layer order');
      if (!same(order(baseTree), order(ourTree))) conflicts.push('layer order');
    }
    if (properties.length) changes.push({ ...row, change: 'changed', properties, conflicts });
  }

  // Rebuild the child lists from the chosen parents.
  const children = new Map();
  for (const [key, { parent }] of parents) if (!dropped.has(key) && merged.has(key)) children.set(parent, [...(children.get(parent) ?? []), key.slice(2)]);
  const listOf = (key) => mergeOrder(baseTree.get(key)?.children ?? [], ourTree.get(key)?.children ?? [], theirTree.get(key)?.children ?? [], new Set(children.get(key) ?? []), pick(key));
  const nodes = {};
  for (const [key, value] of merged) {
    if (key.startsWith('p:')) continue;
    const list = listOf(key);
    nodes[key.slice(2)] = { ...value, ...(list.length ? { children: list } : {}) };
    if (!list.length) delete nodes[key.slice(2)].children;
  }
  const pageIds = [base, ours, theirs].map((document) => document.pages.map((page) => page.id));
  const pages = mergeOrder(...pageIds, new Set([...merged.keys()].filter((key) => key.startsWith('p:')).map((key) => key.slice(2))), false)
    .map((id) => ({ ...merged.get(`p:${id}`), children: listOf(`p:${id}`) }));

  /** A map of named entries: styles, variable collections, variables and images. */
  const mergeMap = (entity, read) => {
    const [was, our, their] = [base, ours, theirs].map((document) => read(document) ?? {});
    const out = {};
    for (const id of new Set([...Object.keys(our), ...Object.keys(their), ...Object.keys(was)])) {
      const key = `${entity}:${id}`;
      const row = { key, entity, id, name: (their[id] ?? our[id] ?? was[id])?.name ?? id };
      if (our[id] && their[id]) {
        const [conflicts, properties] = [[], []];
        out[id] = mergeFields(was[id] ?? our[id], our[id], their[id], pick(key), conflicts, properties);
        if (entity !== 'image' && properties.length) changes.push({ ...row, change: 'changed', properties, conflicts });
        continue;
      }
      if (!our[id] && !their[id]) continue;
      if (!was[id]) {
        out[id] = our[id] ?? their[id];
        if (their[id] && entity !== 'image') changes.push({ ...row, change: 'added', properties: [], conflicts: [] });
        continue;
      }
      // Images stay while either side has them; other entries follow the removal unless the other side changed them.
      if (entity === 'image') { out[id] = our[id] ?? their[id]; continue; }
      const removedByUs = !our[id];
      const conflict = !same(was[id], our[id] ?? their[id]);
      const removalWins = !conflict || (removedByUs ? !pick(key) : pick(key));
      if (!removalWins) out[id] = our[id] ?? their[id];
      if (conflict || !removedByUs) changes.push({ ...row, change: removedByUs ? 'changed' : 'removed', properties: removedByUs ? ['removed in this design'] : [], conflicts: conflict ? ['removed'] : [] });
    }
    return out;
  };
  const document = { ...ours, pages, nodes };
  const put = (key, value) => { if (Object.keys(value).length) document[key] = value; else delete document[key]; };
  put('styles', mergeMap('style', (each) => each.styles));
  put('assets', mergeMap('image', (each) => each.assets));
  const collections = mergeMap('collection', (each) => each.variables?.collections);
  const variables = mergeMap('variable', (each) => each.variables?.variables);
  put('variables', { ...(Object.keys(collections).length ? { collections } : {}), ...(Object.keys(variables).length ? { variables } : {}) });
  for (const key of ['application', 'extensions']) {
    if (same(ours[key], base[key]) && !same(theirs[key], base[key])) {
      if (theirs[key] === undefined) delete document[key]; else document[key] = theirs[key];
    }
  }
  return { document, changes };
}

module.exports = { mergeDesigns };
