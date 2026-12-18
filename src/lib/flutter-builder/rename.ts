// Renaming a managed resource with every reference: what can be renamed, the operations that do it, and what it
// changes in the generated Dart, so it can be reviewed before it is applied.
import { apiClassName } from './api.ts';
import { componentIdentifiers, generate, pageIdentifiers } from './dart.ts';
import { diffFile, type FileDiff } from './diff.ts';
import type { StateVariable, VarScope } from './logic.ts';
import { applyOperations, type BuilderDocument, type BuilderOperation } from './model.ts';

export type RenameTarget = {
  key: string;
  /** The kind of resource, for grouping in the list. */
  kind: string;
  name: string;
  /** Where it belongs, for resources of a page, component or type. */
  owner?: string;
  operations: (name: string) => BuilderOperation[];
  /** The Dart names it has in an app, which the developer's own code may use. */
  symbols: (document: BuilderDocument) => string[];
};

/** Every resource of the app whose name appears in generated code. */
export function renameTargets(document: BuilderDocument): RenameTarget[] {
  const targets: RenameTarget[] = [];
  const add = (target: RenameTarget) => targets.push(target);
  for (const page of document.pages) {
    add({ key: `page:${page.id}`, kind: 'Page', name: page.name, operations: (name) => [{ type: 'updatePage', id: page.id, name }], symbols: (app) => Object.values(pageIdentifiers(app.pages).get(page.id)!) });
  }
  for (const component of document.components ?? []) {
    add({ key: `component:${component.id}`, kind: 'Component', name: component.name, operations: (name) => [{ type: 'updateComponent', id: component.id, name }], symbols: (app) => Object.values(componentIdentifiers(app.components).get(component.id)!) });
  }
  const variables = (list: StateVariable[] | undefined, scope: VarScope, kind: string, owner?: { id: string; name: string }) => (list ?? []).forEach((variable, index) => {
    add({
      key: `${scope}:${owner?.id ?? ''}:${variable.name}`, kind, name: variable.name, owner: owner?.name,
      operations: (name) => [{ type: 'updateVariable', scope, ...(owner ? { pageId: owner.id } : {}), name: variable.name, variable: { ...variable, name } }],
      // A page's own state is private to its generated file, so nothing else can name it.
      symbols: (app) => (scope === 'app' ? [app.appState![index].name] : []),
    });
  });
  variables(document.appState, 'app', 'App state');
  for (const page of document.pages) { variables(page.params, 'param', 'Page parameter', page); variables(page.state, 'page', 'Page state', page); }
  for (const component of document.components ?? []) { variables(component.params, 'param', 'Component parameter', component); variables(component.state, 'page', 'Component state', component); }
  for (const entry of document.enums ?? []) {
    add({ key: `enum:${entry.id}`, kind: 'Enum', name: entry.name, operations: (name) => [{ type: 'setEnum', definition: { ...entry, name } }], symbols: (app) => [app.enums!.find((item) => item.id === entry.id)!.name] });
    entry.values.forEach((value, index) => add({
      key: `value:${entry.id}:${value}`, kind: 'Enum value', name: value, owner: entry.name,
      operations: (name) => [{ type: 'setEnum', definition: { ...entry, values: entry.values.map((item) => (item === value ? name : item)) }, renames: { [value]: name } }],
      symbols: (app) => [app.enums!.find((item) => item.id === entry.id)!.values[index]],
    }));
  }
  for (const entry of document.dataTypes ?? []) {
    add({ key: `type:${entry.id}`, kind: 'Data type', name: entry.name, operations: (name) => [{ type: 'setDataType', definition: { ...entry, name } }], symbols: (app) => [app.dataTypes!.find((item) => item.id === entry.id)!.name] });
    entry.fields.forEach((field, index) => add({
      key: `field:${entry.id}:${field.name}`, kind: 'Data type field', name: field.name, owner: entry.name,
      operations: (name) => [{ type: 'setDataType', definition: { ...entry, fields: entry.fields.map((item) => (item === field ? { ...item, name } : item)) }, renames: { [field.name]: name } }],
      symbols: (app) => [app.dataTypes!.find((item) => item.id === entry.id)!.fields[index].name],
    }));
  }
  for (const call of document.api?.calls ?? []) {
    add({ key: `api:${call.id}`, kind: 'API call', name: call.name, operations: (name) => [{ type: 'setApiCall', call: { ...call, name } }], symbols: (app) => [apiClassName(app.api!.calls.find((item) => item.id === call.id)!.name)] });
  }
  for (const [owner, blocks] of [[undefined, document.actionBlocks], ...[...document.pages, ...(document.components ?? [])].map((page) => [page, page.actionBlocks] as const)] as const) {
    for (const block of blocks ?? []) {
      add({ key: `block:${block.id}`, kind: 'Action block', name: block.name, owner: owner?.name, operations: (name) => [{ type: 'setActionBlock', owner: owner?.id ?? null, block: { ...block, name } }], symbols: (app) => (owner ? [] : [app.actionBlocks!.find((item) => item.id === block.id)!.name]) });
    }
  }
  return targets;
}

/** One generated file a rename changes; `from` is its path before when the file is renamed too. */
export type RenameFile = { path: string; from?: string; diff: FileDiff };
export type RenamePlan = {
  operations: BuilderOperation[];
  next: BuilderDocument;
  files: RenameFile[];
  /** Old Dart names that are gone after the rename, each with the new one. */
  symbols: { from: string; to: string }[];
};

/** What renaming a resource changes, or a BuilderError when the new name cannot be used. */
export function planRename(document: BuilderDocument, target: RenameTarget, name: string): RenamePlan {
  const operations = target.operations(name);
  const next = applyOperations(document, operations);
  const [before, after] = [target.symbols(document), target.symbols(next)];
  const symbols = before.map((from, index) => ({ from, to: after[index] })).filter((entry) => entry.from !== entry.to);
  const old = new Map(generate(document).map((file) => [file.path, file.content]));
  const made = generate(next);
  const kept = new Set(made.map((file) => file.path));
  const moved = new Map(symbols.filter((entry) => entry.from.endsWith('.dart')).map((entry) => [entry.to, entry.from]));
  const files = made.flatMap((file): RenameFile[] => {
    const folder = file.path.slice(0, file.path.lastIndexOf('/') + 1);
    const was = moved.get(file.path.slice(folder.length));
    const from = was && !kept.has(folder + was) && old.has(folder + was) ? folder + was : undefined;
    const content = old.get(from ?? file.path) ?? null;
    return content === file.content && !from ? [] : [{ path: file.path, ...(from ? { from } : {}), diff: diffFile(content, file.content, 1) }];
  });
  return { operations, next, files, symbols };
}
