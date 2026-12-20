import { BuilderError, applyOperations, validate, type BuilderDocument, type Component, type Widget } from './model.ts';

/** A self-contained, versioned library package used by the local Builder import path. */
export type LibraryPackage = {
  id: string;
  name: string;
  version: string;
  components: Array<{ component: Component; widgets: Record<string, Widget> }>;
};

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const fail = (message: string): never => { throw new BuilderError(`Library import rejected: ${message}`); };

function checkPackage(library: unknown): asserts library is LibraryPackage {
  if (!library || typeof library !== 'object' || Array.isArray(library)) fail('the package must be an object.');
  const value = library as Record<string, unknown>;
  if (Object.keys(value).some((key) => !['id', 'name', 'version', 'components'].includes(key))) fail('the package contains an unknown field.');
  if (typeof value.id !== 'string' || !idPattern.test(value.id)) fail('the package ID is invalid.');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 128) fail('the package name is invalid.');
  if (typeof value.version !== 'string' || !versionPattern.test(value.version)) fail('the package version must use semantic versioning.');
  if (!Array.isArray(value.components) || !value.components.length || value.components.length > 200) fail('the package needs 1–200 components.');
  for (const entry of value.components as unknown[]) {
    if (!entry || typeof entry !== 'object' || !('component' in entry) || !('widgets' in entry)) fail('a package component is invalid.');
    const item = entry as { component: Component; widgets: Record<string, Widget> };
    if (!item.component || typeof item.component !== 'object' || typeof item.component.id !== 'string' || !idPattern.test(item.component.id)) fail('a package component ID is invalid.');
    if (!item.widgets || typeof item.widgets !== 'object' || Array.isArray(item.widgets)) fail(`widgets for ${item.component.id} are invalid.`);
    if (!item.widgets[item.component.rootId]) fail(`${item.component.id} has no root widget.`);
  }
}

function componentName(document: BuilderDocument, library: LibraryPackage, source: Component): string {
  const prefix = library.name.replace(/[^A-Za-z0-9]/g, '') || 'Library';
  const base = `${prefix}${source.name}`.replace(/^[^A-Za-z]+/, 'Library');
  for (let suffix = 1; suffix < 10_000; suffix++) {
    const name = `${base}${suffix === 1 ? '' : suffix}`.slice(0, 64);
    if (!(document.components ?? []).some((component) => component.name === name)) return name;
  }
  fail('no unique component name is available.');
  return fail('unreachable');
}

/** Import one stable component reference and place an instance in the requested parent. */
export function importLibraryComponent(document: BuilderDocument, library: unknown, componentId: string, parentId: string, instanceId: string): BuilderDocument {
  checkPackage(library);
  if (!idPattern.test(componentId) || !idPattern.test(parentId) || !idPattern.test(instanceId)) fail('component, parent and instance IDs must be valid.');
  const entry = library.components.find((candidate) => candidate.component.id === componentId) ?? fail(`component ${componentId} is not in ${library.name} ${library.version}.`);
  const installed = document.libraries?.find((candidate) => candidate.id === library.id);
  if (installed && installed.version !== library.version) fail(`version mismatch: ${library.name} ${installed.version} is installed, not ${library.version}.`);

  let next = structuredClone(document);
  let imported = next.components?.find((component) => component.library?.libraryId === library.id && component.library.componentId === componentId);
  if (!imported) {
    const sourceIds = new Set<string>();
    const visit = (id: string) => {
      if (sourceIds.has(id)) return;
      const widget = entry.widgets[id] ?? fail(`component ${componentId} references missing widget ${id}.`);
      if (widget.type === 'ComponentInstance' || widget.type === 'BuilderSlot' || widget.type === 'SlotFill') fail(`component ${componentId} has a nested component dependency and is not standalone.`);
      sourceIds.add(id);
      for (const child of widget.children) visit(child);
    };
    visit(entry.component.rootId);
    const prefix = `${library.id}-${componentId}`;
    const ids = new Map([...sourceIds].map((id) => [id, `${prefix}-${id}`]));
    const widgets = Object.fromEntries([...sourceIds].map((id) => {
      const widget = structuredClone(entry.widgets[id]);
      widget.children = widget.children.map((child) => ids.get(child)!);
      return [ids.get(id)!, widget];
    }));
    imported = { ...structuredClone(entry.component), id: `${prefix}-component`, name: componentName(next, library, entry.component), rootId: ids.get(entry.component.rootId)!, library: { libraryId: library.id, version: library.version, componentId } };
    (next.components ??= []).push(imported);
    Object.assign(next.widgets, widgets);
    (next.libraries ??= []).push({ id: library.id, name: library.name, version: library.version });
    next = validate(next);
  }
  return applyOperations(next, [{ type: 'addWidget', id: instanceId, widgetType: 'ComponentInstance', parentId, props: { component: imported.id } }]);
}
