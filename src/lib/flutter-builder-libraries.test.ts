import assert from 'node:assert/strict';
import test from 'node:test';
import { importLibraryComponent } from './flutter-builder/libraries.ts';
import { createDocument, type Component, type Widget } from './flutter-builder/model.ts';

let serial = 0;
const ids = () => `lib${++serial}`;

function packageOf(component: Component, widgets: Record<string, Widget>) {
  return { id: 'shared-ui', name: 'Shared UI', version: '1.2.0', components: [{ component, widgets }] };
}

test('imports a pinned library component by stable reference and inserts an instance', () => {
  const document = createDocument('Shop', ids);
  const column = document.widgets[document.pages[0].rootId].children[0];
  const libraryRoot = 'lib-root';
  const component: Component = { id: 'price-card', name: 'PriceCard', rootId: libraryRoot };
  const widgets: Record<string, Widget> = {
    [libraryRoot]: { type: 'Container', props: { color: '#E8F5E9', borderRadius: 12 }, children: ['lib-title'] },
    'lib-title': { type: 'Text', props: { text: 'Library price' }, children: [] },
  };
  const next = importLibraryComponent(document, packageOf(component, widgets), 'price-card', column, 'library-instance');
  assert.deepEqual(next.libraries, [{ id: 'shared-ui', name: 'Shared UI', version: '1.2.0' }]);
  const imported = next.components!.find((entry) => entry.library?.componentId === 'price-card')!;
  assert.equal(imported.library?.version, '1.2.0');
  assert.equal(next.widgets['library-instance'].props.component, imported.id);
  assert.equal(next.widgets[imported.rootId].children.length, 1);
});

test('library import rejects missing components, version conflicts and nested dependencies', () => {
  const document = createDocument('Shop', ids);
  const column = document.widgets[document.pages[0].rootId].children[0];
  const component: Component = { id: 'card', name: 'Card', rootId: 'root' };
  const base = packageOf(component, { root: { type: 'Container', props: {}, children: [] } });
  const reject = (value: unknown, componentId: string, pattern: RegExp) => assert.throws(() => importLibraryComponent(document, value, componentId, column, 'instance'), pattern);
  reject(packageOf(component, { root: { type: 'Container', props: {}, children: [] } }), 'missing', /not in/);
  const installed = importLibraryComponent(document, base, 'card', column, 'one');
  assert.throws(() => importLibraryComponent(installed, { ...base, version: '2.0.0' }, 'card', column, 'two'), /version mismatch/);
  reject(packageOf(component, { root: { type: 'Container', props: {}, children: ['nested'] }, nested: { type: 'ComponentInstance', props: { component: 'other' }, children: [] } }), 'card', /nested component dependency/);
});
