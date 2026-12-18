// Design variables in the editor: collection, mode and variable edits as pure document transforms, and the
// resolver the prototype player uses when a "Set variable" action changes a value while presenting. The
// visual core resolves bound properties for editing; this mirrors its rules (aliases resolve with the layer's
// mode for the aliased variable's collection; the first mode is the default).
import type { DesignNode, Variable, VariableCollection, VariableKind, Variables, VariableValue } from '../features/design/client';

export type VariableSet = { collections: Record<string, VariableCollection>; variables: Record<string, Variable> };

export const emptyVariables = (): VariableSet => ({ collections: {}, variables: {} });

export function normalize(variables?: Variables): VariableSet {
  return { collections: { ...(variables?.collections ?? {}) }, variables: { ...(variables?.variables ?? {}) } };
}

/** The default literal for a new variable of a kind. */
export function defaultValue(kind: VariableKind): VariableValue {
  return kind === 'color' ? '#000000' : kind === 'number' ? 0 : kind === 'boolean' ? true : '';
}

export function addCollection(set: VariableSet, id: string, name: string, modeId: string): VariableSet {
  return { ...set, collections: { ...set.collections, [id]: { name, modes: [{ id: modeId, name: 'Mode 1' }] } } };
}

export function renameCollection(set: VariableSet, id: string, name: string): VariableSet {
  const collection = set.collections[id];
  return collection ? { ...set, collections: { ...set.collections, [id]: { ...collection, name } } } : set;
}

/** Remove a collection and every variable in it. */
export function removeCollection(set: VariableSet, id: string): VariableSet {
  const collections = { ...set.collections };
  delete collections[id];
  const variables = Object.fromEntries(Object.entries(set.variables).filter(([, variable]) => variable.collectionId !== id));
  return { collections, variables: dropAliases(variables) };
}

/** Add a mode; every variable of the collection starts with its value from the first mode. */
export function addMode(set: VariableSet, collectionId: string, modeId: string, name: string): VariableSet {
  const collection = set.collections[collectionId];
  if (!collection) return set;
  const first = collection.modes[0]?.id;
  const variables = Object.fromEntries(Object.entries(set.variables).map(([id, variable]) => [id, variable.collectionId === collectionId
    ? { ...variable, values: { ...variable.values, [modeId]: first !== undefined ? variable.values[first] ?? defaultValue(variable.kind) : defaultValue(variable.kind) } }
    : variable]));
  return { collections: { ...set.collections, [collectionId]: { ...collection, modes: [...collection.modes, { id: modeId, name }] } }, variables };
}

export function renameMode(set: VariableSet, collectionId: string, modeId: string, name: string): VariableSet {
  const collection = set.collections[collectionId];
  if (!collection) return set;
  return { ...set, collections: { ...set.collections, [collectionId]: { ...collection, modes: collection.modes.map((mode) => mode.id === modeId ? { ...mode, name } : mode) } } };
}

/** Remove a mode (a collection keeps at least one) and its values. */
export function removeMode(set: VariableSet, collectionId: string, modeId: string): VariableSet {
  const collection = set.collections[collectionId];
  if (!collection || collection.modes.length < 2) return set;
  const variables = Object.fromEntries(Object.entries(set.variables).map(([id, variable]) => {
    if (variable.collectionId !== collectionId) return [id, variable];
    const values = { ...variable.values };
    delete values[modeId];
    return [id, { ...variable, values }];
  }));
  return { collections: { ...set.collections, [collectionId]: { ...collection, modes: collection.modes.filter((mode) => mode.id !== modeId) } }, variables };
}

export function addVariable(set: VariableSet, id: string, collectionId: string, kind: VariableKind, name: string): VariableSet {
  const collection = set.collections[collectionId];
  if (!collection) return set;
  const values = Object.fromEntries(collection.modes.map((mode) => [mode.id, defaultValue(kind)]));
  return { ...set, variables: { ...set.variables, [id]: { name, collectionId, kind, values } } };
}

export function updateVariable(set: VariableSet, id: string, change: Partial<Pick<Variable, 'name' | 'scopes'>>): VariableSet {
  const variable = set.variables[id];
  return variable ? { ...set, variables: { ...set.variables, [id]: { ...variable, ...change } } } : set;
}

export function setValue(set: VariableSet, id: string, modeId: string, value: VariableValue): VariableSet {
  const variable = set.variables[id];
  return variable ? { ...set, variables: { ...set.variables, [id]: { ...variable, values: { ...variable.values, [modeId]: value } } } } : set;
}

/** Remove a variable; aliases to it become its value in the first mode, so other variables keep their values. */
export function removeVariable(set: VariableSet, id: string): VariableSet {
  const variables = { ...set.variables };
  delete variables[id];
  return { ...set, variables: dropAliases(variables, set) };
}

function dropAliases(variables: Record<string, Variable>, before?: VariableSet): Record<string, Variable> {
  return Object.fromEntries(Object.entries(variables).map(([id, variable]) => [id, {
    ...variable,
    values: Object.fromEntries(Object.entries(variable.values).map(([mode, value]) => {
      if (typeof value !== 'object' || variables[value.alias]) return [mode, value];
      const resolved = before ? resolve(before, value.alias, {}) : undefined;
      return [mode, resolved ?? defaultValue(variable.kind)];
    })),
  }]));
}

/** A variable's literal value with modes per collection (first mode when unset), following aliases. */
export function resolve(set: VariableSet, id: string, modes: Record<string, string>, depth = 0): Exclude<VariableValue, { alias: string }> | undefined {
  const variable = set.variables[id];
  if (!variable || depth > 32) return undefined;
  const collection = set.collections[variable.collectionId];
  const mode = modes[variable.collectionId] && variable.values[modes[variable.collectionId]] !== undefined ? modes[variable.collectionId] : collection?.modes[0]?.id;
  const value = mode !== undefined ? variable.values[mode] : undefined;
  if (value === undefined) return undefined;
  return typeof value === 'object' ? resolve(set, value.alias, modes, depth + 1) : value;
}

/** Variables of the kinds that fit a property, for binding pickers. */
export const propertyKinds: Record<string, VariableKind> = {
  fill: 'color', stroke: 'color', width: 'number', height: 'number', opacity: 'number', cornerRadius: 'number', strokeWidth: 'number',
  fontSize: 'number', lineHeight: 'number', letterSpacing: 'number', paragraphSpacing: 'number', gap: 'number',
  paddingTop: 'number', paddingRight: 'number', paddingBottom: 'number', paddingLeft: 'number', text: 'string', fontFamily: 'string', visible: 'boolean',
};

export const propertyLabels: Record<string, string> = {
  fill: 'Fill', stroke: 'Stroke', width: 'Width', height: 'Height', opacity: 'Opacity', cornerRadius: 'Corner radius', strokeWidth: 'Stroke weight',
  fontSize: 'Font size', lineHeight: 'Line height', letterSpacing: 'Letter spacing', paragraphSpacing: 'Paragraph spacing', gap: 'Gap',
  paddingTop: 'Padding top', paddingRight: 'Padding right', paddingBottom: 'Padding bottom', paddingLeft: 'Padding left', text: 'Text content',
  fontFamily: 'Font family', visible: 'Visibility',
};

/** The properties of a layer that can take a variable, as the visual core accepts them. */
export function bindableProperties(node: Pick<DesignNode, 'kind' | 'layout'>): string[] {
  const text = node.kind === 'text';
  const frame = ['frame', 'component', 'instance', 'componentSet'].includes(node.kind);
  return Object.keys(propertyKinds).filter((property) => {
    if (['text', 'fontSize', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'fontFamily'].includes(property)) return text;
    if (property === 'gap' || property.startsWith('padding')) return frame && Boolean(node.layout);
    if (property === 'cornerRadius') return ['frame', 'rectangle', 'component', 'instance', 'componentSet'].includes(node.kind);
    if (property === 'width' || property === 'height') return !['group', 'boolean', 'vector'].includes(node.kind) && !(property === 'height' && node.kind === 'line');
    return true;
  });
}

/** Whether a variable may bind to a property: same kind, and within its scopes when it has any. */
export function fits(variable: Variable, property: string): boolean {
  return propertyKinds[property] === variable.kind && (!variable.scopes?.length || variable.scopes.includes(property));
}

/** The modes in effect for a layer: the page's, overridden by each ancestor's and then its own. */
export function modesFor(byId: ReadonlyMap<string, Pick<DesignNode, 'parentId' | 'variableModes'>>, id: string, pageModes: Record<string, string> = {}): Record<string, string> {
  const chain: Pick<DesignNode, 'parentId' | 'variableModes'>[] = [];
  for (let node = byId.get(id); node; node = node.parentId ? byId.get(node.parentId) : undefined) chain.unshift(node);
  return Object.assign({}, pageModes, ...chain.map((node) => node.variableModes ?? {}));
}

/**
 * Apply variable values changed while presenting to the scene: each bound property takes its variable's value,
 * with overrides for changed variables. Layout is not recomputed; sizes from variables apply to the layer alone.
 */
export function applyVariables(nodes: DesignNode[], set: VariableSet, pageModes: Record<string, string>, overrides: Record<string, VariableValue>): DesignNode[] {
  if (!Object.keys(overrides).length) return nodes;
  const withOverrides: VariableSet = {
    ...set,
    variables: Object.fromEntries(Object.entries(set.variables).map(([id, variable]) => [id, id in overrides
      ? { ...variable, values: Object.fromEntries(Object.keys(variable.values).map((mode) => [mode, overrides[id]])) }
      : variable])),
  };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const changed = nodes.map((node) => {
    if (!node.bindings) return node;
    const modes = modesFor(byId, node.id, pageModes);
    const patch: Record<string, unknown> = {};
    for (const [property, id] of Object.entries(node.bindings)) {
      const value = resolve(withOverrides, id, modes);
      if (value === undefined) continue;
      if (property === 'opacity' && typeof value === 'number') patch.opacity = Math.min(1, Math.max(0, value / 100));
      else if (property === 'visible' && typeof value === 'boolean') patch.visible = value;
      else if (property !== 'gap' && !property.startsWith('padding')) patch[property] = value;
    }
    return { ...node, ...patch } as DesignNode;
  });
  // Effective opacity follows visibility and opacity down the tree (nodes are in paint order, parents first).
  const alpha = new Map<string, number>();
  return changed.map((node) => {
    const parent = node.parentId ? alpha.get(node.parentId) ?? 1 : 1;
    const own = parent * (node.visible ? node.opacity : 0);
    alpha.set(node.id, own);
    return own === node.alpha ? node : { ...node, alpha: own };
  });
}

/** A short display of a value: colors and numbers as they are, aliases by variable name. */
export function displayValue(set: VariableSet, value: VariableValue | undefined): string {
  if (value === undefined) return '—';
  if (typeof value === 'object') return set.variables[value.alias]?.name ?? 'Missing variable';
  return String(value);
}
