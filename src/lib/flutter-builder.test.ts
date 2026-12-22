import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOperations, bodyOf, BuilderError, canUnwrap, copyTree, createDocument, icons, insertionTarget, pageOf, parentOf, placementProps, planDrop, planPaste, resolveColor, responsiveValueAt, screenSizeAt, defaultBreakpoints, starterOperations, tightWidth, validate, wrapOptions } from './flutter-builder/model.ts';
import { customActionStarter, customFunctionStarter, customWidgetStarter, dartColor, dartString, generate, pageIdentifiers } from './flutter-builder/dart.ts';
import { diagnose } from './flutter-builder/diagnostics.ts';
import { localized } from './flutter-builder/localization.ts';
import { panelLayout } from './flutter-builder/panels.ts';
import { storyboard } from './flutter-builder/storyboard.ts';
import { diffFile } from './flutter-builder/diff.ts';
import { evaluateCondition, renameItem, type Action } from './flutter-builder/logic.ts';
import { barcodeWidths } from './flutter-builder/extra-widgets.ts';
import type { BuilderDocument, BuilderOperation, PropValue } from './flutter-builder/model.ts';

function ids() {
  let next = 0;
  return () => `w${++next}`;
}

test('a new app has a valid Home page with a generated widget tree', () => {
  const document = createDocument('Shop', ids());
  assert.equal(document.pages[0].route, '/');
  const root = document.widgets[document.pages[0].rootId];
  assert.equal(root.type, 'Scaffold');
  assert.equal(root.props.appBarTitle, 'Shop');
  assert.equal(document.widgets[root.children[0]].type, 'Column');
});

test('the Icon catalog matches Flutter Material names and generated icons remain stable', () => {
  assert.ok(icons.length > 8000, `expected the full Material catalog, got ${icons.length}`);
  assert.equal(new Set(icons).size, icons.length);
  for (const name of ['home', 'star_rounded', 'ten_k', 'accessibility_new', 'zoom_out_map']) assert.ok((icons as readonly string[]).includes(name), name);
  const base = createDocument('Icons', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'material-icon', widgetType: 'Icon', parentId: column, props: { icon: 'ten_k', size: 32, semanticLabel: 'Ten thousand' } }]);
  const reopened = JSON.parse(JSON.stringify(document)) as typeof document;
  const source = generate(reopened).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(source, /Icons\.ten_k/);
  assert.match(source, /size: 32\.0/);
  assert.throws(() => applyOperations(base, [{ type: 'addWidget', id: 'bad-icon', widgetType: 'Icon', parentId: column, props: { icon: 'not_a_material_icon' } }]), /Icon must be one of/);
});

test('operations are atomic, validated and increment the revision', () => {
  const document = createDocument('App', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const next = applyOperations(document, [
    { type: 'addWidget', id: 'button', widgetType: 'Button', parentId: column, props: { label: 'Go' } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, index: 0, props: { color: '#ff0000', width: 50 } },
  ]);
  assert.equal(next.revision, 1);
  assert.deepEqual(next.widgets[column].children, ['box', 'w4', 'button']);
  assert.equal(next.widgets.box.props.padding, 0, 'defaults fill unspecified properties');
  assert.equal(document.widgets[column].children.length, 1, 'input is not mutated');
  for (const bad of [
    [{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: 'w4' }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Expanded', parentId: document.pages[0].rootId }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: column, props: { fontSize: 0 } }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Container', parentId: column, props: { color: 'red' } }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Nope', parentId: column }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: column, props: { maxLines: 1.5 } }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Image', parentId: column, props: { url: 'javascript:alert(1)' } }],
    [{ type: 'moveWidget', id: column, parentId: column }],
    [{ type: 'removeWidget', id: document.pages[0].rootId }],
    [{ type: 'addWidget', id: 'x', widgetType: 'Scaffold', parentId: column }],
  ] as const) {
    assert.throws(() => applyOperations(document, bad as never), BuilderError, JSON.stringify(bad));
  }
  assert.throws(() => applyOperations(next, [
    { type: 'updateProps', id: 'box', props: { width: 10 } },
    { type: 'updateProps', id: 'button', props: { action: 'navigate', route: 'missing' } },
  ]), /existing page/);
});

test('pages, routes, wrapping, duplication and navigation references', () => {
  let document = createDocument('App', ids());
  const home = document.pages[0];
  const column = document.widgets[home.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addPage', id: 'details', rootId: 'details-root', name: 'Order details', route: '/orders' },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { action: 'navigate', route: 'details' } },
    { type: 'addWidget', id: 'back', widgetType: 'Button', parentId: 'details-root', props: { action: 'back', label: 'Back' } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'addPage', id: 'p3', rootId: 'r3', name: 'Dup', route: '/orders' }]), /more than one page/);
  assert.throws(() => applyOperations(document, [{ type: 'updatePage', id: 'details', route: 'orders' }]), /must start with/);
  assert.throws(() => applyOperations(document, [{ type: 'removePage', id: 'details' }]), /still navigate/);
  const wrapped = applyOperations(document, [{ type: 'wrapWidget', id: 'go', wrapperId: 'pad', widgetType: 'Padding' }]);
  assert.equal(parentOf(wrapped, 'go'), 'pad');
  assert.equal(pageOf(wrapped, 'go')?.id, home.id);
  const copy = applyOperations(wrapped, [{ type: 'duplicateWidget', id: 'pad', newIds: ['pad2', 'go2'] }]);
  assert.deepEqual(copy.widgets[column].children.slice(-2), ['pad', 'pad2']);
  assert.deepEqual(copy.widgets.pad2.children, ['go2']);
  const unlinked = applyOperations(document, [{ type: 'updateProps', id: 'go', props: { action: 'none' } }, { type: 'removePage', id: 'details' }]);
  assert.equal(unlinked.pages.length, 1);
  assert.equal(unlinked.widgets.back, undefined);
});

test('validation rejects structural corruption from disk', () => {
  const document = createDocument('App', ids());
  const orphan = structuredClone(document);
  orphan.widgets.orphan = { type: 'Text', props: {}, children: [] };
  assert.throws(() => validate(orphan), /exactly one page/);
  const cycle = structuredClone(document);
  const column = cycle.widgets[cycle.pages[0].rootId].children[0];
  cycle.widgets[column].children.push(column);
  assert.throws(() => validate(cycle), /more than one parent|cycle/);
  const unknownProp = structuredClone(document);
  unknownProp.widgets[column].props.extra = 1;
  assert.throws(() => validate(unknownProp), /no property extra/);
  assert.throws(() => validate({ ...document, version: 2 }), /Unsupported/);
});

test('Dart literals escape interpolation, quotes and control characters', () => {
  assert.equal(dartString("It's $5 \\ ok\n"), "'It\\'s \\$5 \\\\ ok\\n'");
  assert.equal(dartString('a\u0001b'), "'a\\u{1}b'");
  assert.equal(dartString('日本 👋'), "'日本 👋'");
  assert.equal(dartColor('#12abef'), 'const Color(0xFF12ABEF)');
  assert.equal(dartColor('#12abef80'), 'const Color(0x8012ABEF)');
});

test('page class names are valid, unique Dart identifiers', () => {
  const names = pageIdentifiers([
    { id: 'a', name: 'Home', route: '/', rootId: 'r' },
    { id: 'b', name: 'home', route: '/b', rootId: 'r' },
    { id: 'c', name: '2nd step!', route: '/c', rootId: 'r' },
    { id: 'd', name: 'Café menu', route: '/d', rootId: 'r' },
    { id: 'e', name: '日本', route: '/e', rootId: 'r' },
  ]);
  assert.deepEqual([...names.values()].map((entry) => entry.className), ['HomePage', 'HomePage2', 'Screen2ndStepPage', 'CafeMenuPage', 'ScreenPage']);
  assert.equal(names.get('d')?.file, 'cafe_menu_page.dart');
});

test('generation covers routes, keys, defaults and navigation actions', () => {
  let document = createDocument('Demo "App"', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addPage', id: 'next', rootId: 'next-root', name: 'Next', route: '/next' },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { action: 'navigate', route: 'next', label: 'Open $page' } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, props: { color: '#ff0000', borderRadius: 8 } },
    { type: 'updateProps', id: column, props: { mainAxisAlignment: 'center', spacing: 12 } },
  ]);
  const files = generate(document);
  assert.deepEqual(files.map((file) => file.path), ['lib/vibeforge/pages/home_page.dart', 'lib/vibeforge/pages/next_page.dart', 'lib/vibeforge/app_state.dart', 'lib/vibeforge/app.dart']);
  const home = files[0].content;
  assert.match(home, /class HomePage extends StatelessWidget/);
  assert.match(home, /static const routeName = '\/';/);
  assert.match(home, /onPressed: \(\) \{\n\s*Navigator\.of\(context\)\.pushNamed\('\/next'\);\n\s*\}/);
  assert.match(home, /child: Text\('Open \\\$page'\)/);
  assert.match(home, /mainAxisAlignment: MainAxisAlignment\.center/);
  assert.match(home, /spacing: 12\.0/);
  assert.doesNotMatch(home, /crossAxisAlignment/, 'default values are omitted');
  assert.match(home, /decoration: BoxDecoration\(\n\s+color: const Color\(0xFFFF0000\),\n\s+borderRadius: BorderRadius\.circular\(8\.0\)/);
  assert.match(home, /key: const ValueKey\('vf:go'\)/);
  const app = files.find((file) => file.path.endsWith('/app.dart'))!.content;
  assert.match(app, /title: 'Demo "App"'/);
  assert.match(app, /NextPage\.routeName => const NextPage\(\)/);
});

test('state-management choice is persisted and generates a real Flutter adapter', () => {
  let nextId = 0;
  const base = createDocument('Stateful demo', () => `id${++nextId}`);
  const expected = {
    native: [/return MaterialApp\(/, /class AppState extends ChangeNotifier/],
    provider: [/ChangeNotifierProvider\.value/, /class AppState extends ChangeNotifier/],
    riverpod: [/ProviderScope\(/, /class AppState extends ChangeNotifier/],
    getx: [/GetMaterialApp\(/, /class AppState extends GetxController/],
    bloc: [/BlocProvider<AppState>\.value/, /class AppState extends Bloc<AppStateEvent, int>/],
    cubit: [/BlocProvider<AppState>\.value/, /class AppState extends Cubit<int>/],
  } as const;
  for (const manager of Object.keys(expected) as (keyof typeof expected)[]) {
    const document = applyOperations(base, [{ type: 'setStateManagement', manager }]);
    assert.equal(document.stateManagement, manager === 'native' ? undefined : manager);
    const files = generate(document);
    const app = files.find((file) => file.path.endsWith('/app.dart'))!.content;
    const state = files.find((file) => file.path.endsWith('/app_state.dart'))!.content;
    assert.match(app, expected[manager][0], manager);
    assert.match(state, expected[manager][1], manager);
    if (manager === 'getx') assert.match(state, /update\(\);/);
    if (manager === 'bloc') assert.match(state, /add\(const AppStateChanged\(\)\);/);
    if (manager === 'cubit') assert.match(state, /emit\(state \+ 1\);/);
  }
  const native = applyOperations(base, [{ type: 'setStateManagement', manager: 'provider' }, { type: 'setStateManagement', manager: 'native' }]);
  assert.equal(native.stateManagement, undefined);
  assert.throws(() => applyOperations(base, [{ type: 'setStateManagement', manager: 'nope' as never }]), /strategy is invalid/);
});

test('palette insertion goes into a container with room, else after the selection', async () => {
  const { insertionTarget } = await import('./flutter-builder/model.ts');
  let document = createDocument('App', ids());
  const root = document.pages[0].rootId;
  const column = document.widgets[root].children[0];
  const text = document.widgets[column].children[0];
  assert.deepEqual(insertionTarget(document, column, 'Text'), { parentId: column });
  assert.deepEqual(insertionTarget(document, text, 'Button'), { parentId: column, index: 1 });
  assert.equal(insertionTarget(document, root, 'Text'), undefined, 'the page body is already occupied');
  assert.equal(insertionTarget(document, text, 'Scaffold'), undefined);
  document = applyOperations(document, [{ type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column }, { type: 'addWidget', id: 'pad', widgetType: 'Padding', parentId: column }]);
  assert.deepEqual(insertionTarget(document, 'row', 'Expanded'), { parentId: 'row' });
  assert.deepEqual(insertionTarget(document, 'pad', 'Expanded'), { parentId: column, index: 3 }, 'Expanded skips a Padding and lands in the Column after it');
  assert.equal(insertionTarget(document, root, 'Expanded'), undefined, 'Expanded never lands in a page body');
  assert.deepEqual(insertionTarget(document, text, 'Expanded'), { parentId: column, index: 1 });
});

test('drag-and-drop plans moves and palette inserts that the model accepts', () => {
  let document = createDocument('App', ids());
  const root = document.pages[0].rootId;
  const column = document.widgets[root].children[0];
  const text = document.widgets[column].children[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column },
  ]);
  // Column children: text, box, row.
  assert.deepEqual(planDrop(document, { id: 'row' }, text, 'before'), [{ type: 'moveWidget', id: 'row', parentId: column, index: 0 }]);
  assert.deepEqual(planDrop(document, { id: text }, 'box', 'inside'), [{ type: 'moveWidget', id: text, parentId: 'box', index: undefined }]);
  assert.equal(planDrop(document, { id: text }, 'box', 'before'), undefined, 'already in that place');
  assert.equal(planDrop(document, { id: column }, 'row', 'inside'), undefined, 'a widget cannot go inside its own subtree');
  assert.equal(planDrop(document, { id: 'row' }, root, 'before'), undefined, 'the page root has no siblings');
  assert.equal(planDrop(document, { widgetType: 'Expanded', newId: 'x' }, 'box', 'inside'), undefined, 'Expanded only goes in a Row or Column');
  assert.deepEqual(planDrop(document, { widgetType: 'Expanded', newId: 'x' }, 'row', 'inside'), [
    { type: 'addWidget', id: 'x', widgetType: 'Expanded', parentId: 'row', index: undefined },
  ]);
  const full = applyOperations(document, planDrop(document, { id: text }, 'box', 'inside')!);
  assert.equal(planDrop(full, { widgetType: 'Text', newId: 'y' }, 'box', 'inside'), undefined, 'a single-child container that is full refuses');
  assert.deepEqual(planDrop(full, { widgetType: 'Text', newId: 'y' }, 'box', 'after'), [
    { type: 'addWidget', id: 'y', widgetType: 'Text', parentId: column, index: 1 },
  ]);
});

test('layout catalog widgets validate Flutter constraints and generate real Dart', () => {
  let document = createDocument('Layout', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'stack', widgetType: 'Stack', parentId: column, props: { alignment: 'bottomEnd' } },
    { type: 'addWidget', id: 'pin', widgetType: 'Positioned', parentId: 'stack', props: { left: 4, right: 4 } },
    { type: 'addWidget', id: 'strip', widgetType: 'ListView', parentId: column, props: { direction: 'horizontal', height: 80, spacing: 5 } },
    { type: 'addWidget', id: 'a', widgetType: 'Text', parentId: 'strip' },
    { type: 'addWidget', id: 'b', widgetType: 'Text', parentId: 'strip' },
    { type: 'addWidget', id: 'grid', widgetType: 'GridView', parentId: column, props: { crossAxisCount: 3 } },
    { type: 'addWidget', id: 'gap', widgetType: 'Spacer', parentId: column, props: { flex: 2 } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'pin', props: { width: 10 } }]), /at most two of Left, Right and Width/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'p2', widgetType: 'Positioned', parentId: column }]), /inside Stack/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 's2', widgetType: 'Spacer', parentId: 'stack' }]), /inside Row or Column/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'grid', props: { crossAxisCount: 0 } }]));
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /Stack\(\s*key: const ValueKey\('vf:stack'\),\s*alignment: AlignmentDirectional\.bottomEnd,/);
  assert.match(home, /Positioned\(\s*key: const ValueKey\('vf:pin'\),\s*left: 4\.0,\s*right: 4\.0,\s*child: const SizedBox\.shrink\(\),/);
  assert.match(home, /SizedBox\(\s*key: const ValueKey\('vf:strip'\),\s*height: 80\.0,\s*child: ListView\(\s*scrollDirection: Axis\.horizontal,\s*shrinkWrap: true,/);
  assert.match(home, /const SizedBox\(width: 5\.0\)/);
  assert.match(home, /GridView\.count\(\s*key: const ValueKey\('vf:grid'\),\s*crossAxisCount: 3,\s*shrinkWrap: true,/);
  assert.match(home, /Spacer\(\s*key: const ValueKey\('vf:gap'\),\s*flex: 2,\s*\)/);
});

test('wrap, unwrap, copy and paste are planned as validated operations', () => {
  let document = createDocument('Edit', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const [text] = document.widgets[column].children;
  document = applyOperations(document, [
    { type: 'addWidget', id: 'stack', widgetType: 'Stack', parentId: column },
    { type: 'addWidget', id: 'pin', widgetType: 'Positioned', parentId: 'stack', props: { top: 2 } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: 'pin', props: { text: 'Pinned' } },
  ]);
  const options = wrapOptions(document, text);
  assert.ok(options.includes('Container') && options.includes('Row') && options.includes('Expanded'));
  assert.ok(!options.includes('Positioned') && !options.includes('Scaffold'), 'only wrappers legal in a Column');
  assert.deepEqual(wrapOptions(document, 'pin'), ['Stack'], 'the wrapper becomes the Positioned parent, so only a Stack is legal');
  assert.deepEqual(wrapOptions(document, document.pages[0].rootId), [], 'the page root cannot be wrapped');

  const wrapped = applyOperations(document, [{ type: 'wrapWidget', id: text, wrapperId: 'box', widgetType: 'Container' }]);
  assert.equal(canUnwrap(wrapped, 'box'), true);
  const unwrapped = applyOperations(wrapped, [{ type: 'unwrapWidget', id: 'box' }]);
  assert.deepEqual(unwrapped.widgets[column].children, document.widgets[column].children);
  assert.equal(unwrapped.widgets.box, undefined);
  assert.equal(canUnwrap(document, 'stack'), false, 'a Positioned child cannot move into a Column');
  assert.equal(canUnwrap(document, text), false, 'a widget without children has nothing to unwrap to');

  const clip = copyTree(document, 'stack')!;
  assert.deepEqual(Object.keys(clip.widgets).sort(), ['label', 'pin', 'stack']);
  const next = ids();
  const paste = planPaste(document, clip, text, () => `copy-${next()}`)!;
  const pasted = applyOperations(document, paste.operations);
  const children = pasted.widgets[column].children;
  assert.equal(children[children.indexOf(text) + 1], paste.rootId, 'pastes after a leaf selection');
  assert.equal(pasted.widgets[pasted.widgets[paste.rootId].children[0]].type, 'Positioned');
  assert.equal(Object.keys(pasted.widgets).length, Object.keys(document.widgets).length + 3, 'every pasted widget has a fresh ID');
  const intoStack = planPaste(document, copyTree(document, 'pin')!, 'stack', () => `p-${next()}`)!;
  assert.equal(applyOperations(document, intoStack.operations).widgets.stack.children.length, 2, 'pastes into a selected container');
  assert.equal(planPaste(document, copyTree(document, 'pin')!, text, () => `q-${next()}`), undefined, 'a Positioned cannot be pasted into a Column');
  assert.throws(() => applyOperations(document, [{ type: 'insertTree', rootId: 'x', widgets: { x: { type: 'Text', props: {}, children: ['ghost'] } }, parentId: column }]));
});

test('per-side insets and per-corner radii fall back to the uniform value', () => {
  let document = createDocument('Edges', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, props: { padding: 8, paddingTop: 20, margin: 0, marginLeft: 4, borderRadius: 6, borderRadiusTopLeft: 0, borderRadiusBottomRight: 16, color: '#ffffff' } },
    { type: 'addWidget', id: 'plain', widgetType: 'Container', parentId: column, props: { padding: 3, borderRadius: 2 } },
    { type: 'addWidget', id: 'pad', widgetType: 'Padding', parentId: column, props: { paddingBottom: 0 } },
    { type: 'addWidget', id: 'card', widgetType: 'Card', parentId: column, props: { borderRadius: 0 } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'box', props: { paddingLeft: -1 } }]));
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'box', props: { paddingMiddle: 1 } }]), /no property/);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /padding: const EdgeInsets\.fromLTRB\(8\.0, 20\.0, 8\.0, 8\.0\)/);
  assert.match(home, /margin: const EdgeInsets\.fromLTRB\(4\.0, 0\.0, 0\.0, 0\.0\)/);
  assert.match(home, /borderRadius: BorderRadius\.only\(topRight: Radius\.circular\(6\.0\), bottomRight: Radius\.circular\(16\.0\), bottomLeft: Radius\.circular\(6\.0\)\)/);
  assert.match(home, /padding: const EdgeInsets\.all\(3\.0\)/);
  assert.match(home, /borderRadius: BorderRadius\.circular\(2\.0\)/);
  assert.match(home, /padding: const EdgeInsets\.fromLTRB\(8\.0, 8\.0, 8\.0, 0\.0\)/);
  assert.match(home, /shape: RoundedRectangleBorder\(borderRadius: BorderRadius\.zero\)/);
});

test('form inputs validate options and bounded width, and make their page stateful', () => {
  let document = createDocument('Forms', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  assert.doesNotMatch(generate(document)[0].content, /StatefulWidget/, 'a page without inputs stays stateless');
  document = applyOperations(document, [
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column },
    { type: 'addWidget', id: 'toggle', widgetType: 'Switch', parentId: 'row', props: { initialValue: true } },
    { type: 'addWidget', id: 'grow', widgetType: 'Expanded', parentId: 'row' },
    { type: 'addWidget', id: 'email', widgetType: 'TextField', parentId: 'grow', props: { label: 'Email', keyboardType: 'emailAddress', initialValue: "it's" } },
    { type: 'addWidget', id: 'size', widgetType: 'Dropdown', parentId: column, props: { options: 'Small\nMedium\n Large ', initialValue: 'Large' } },
    { type: 'addWidget', id: 'tags', widgetType: 'CheckboxGroup', parentId: column, props: { options: 'A\nB', initialValues: 'B' } },
    { type: 'addWidget', id: 'level', widgetType: 'Slider', parentId: column, props: { min: 0, max: 10, initialValue: 5, divisions: 10 } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'bad', widgetType: 'TextField', parentId: 'row' }]), /bounded width.*Expanded/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'size', props: { initialValue: 'Huge' } }]), /Huge is not one of the options/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'size', props: { options: 'A\nA' } }]), /unique/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'level', props: { max: 0 } }]), /less than Maximum/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'email', props: { obscureText: true, maxLines: 3 } }]), /Max lines 1/);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /class HomePage extends StatefulWidget \{/);
  assert.match(home, /State<HomePage> createState\(\) => _HomePageState\(\);/);
  assert.match(home, /bool _switchValue1 = true;/);
  assert.match(home, /final _textController1 = TextEditingController\(text: 'it\\'s'\);/);
  assert.match(home, /String\? _dropdownValue1 = 'Large';/);
  assert.match(home, /final _checkboxGroupValues1 = <String>\{'B'\};/);
  assert.match(home, /double _sliderValue1 = 5\.0;/);
  assert.match(home, /void dispose\(\) \{\n    _textController1\.dispose\(\);\n    super\.dispose\(\);/);
  assert.match(home, /keyboardType: TextInputType\.emailAddress/);
  assert.match(home, /onChanged: \(value\) => setState\(\(\) => _switchValue1 = value\)/);
  assert.match(home, /DropdownMenuItem\(value: 'Large', child: Text\('Large'\)\)/);
});

test('state variables, bindings, visibility and actions validate and generate', () => {
  let document = createDocument('Counter', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  const [text] = document.widgets[column].children;
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'count', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'app', variable: { name: 'signedIn', type: 'bool', initial: false } },
    { type: 'addVariable', scope: 'app', variable: { name: 'userName', type: 'String', initial: 'Guest' } },
    { type: 'addWidget', id: 'plus', widgetType: 'Button', parentId: column, props: { label: 'Add' } },
    { type: 'setBinding', id: text, prop: 'text', ref: { scope: 'page', name: 'count' } },
    { type: 'setActions', id: 'plus', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'increment' },
      { type: 'updateState', target: { scope: 'app', name: 'signedIn' }, operation: 'toggle' },
      { type: 'snackBar', message: { variable: { scope: 'app', name: 'userName' } } },
    ] },
    { type: 'addWidget', id: 'hello', widgetType: 'Text', parentId: column },
    { type: 'setBinding', id: 'hello', prop: 'text', ref: { scope: 'app', name: 'userName' } },
    { type: 'setVisibility', id: 'hello', ref: { scope: 'app', name: 'signedIn' } },
  ]);
  const refuse = (operations: Parameters<typeof applyOperations>[1], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  refuse([{ type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'count', type: 'int', initial: 1 } }], /already has a variable named count/);
  refuse([{ type: 'addVariable', scope: 'app', variable: { name: 'Count', type: 'int', initial: 1 } }], /lowercase letter/);
  refuse([{ type: 'addVariable', scope: 'app', variable: { name: 'context', type: 'int', initial: 1 } }], /reserved/);
  refuse([{ type: 'addVariable', scope: 'app', variable: { name: 'total', type: 'int', initial: 1.5 } }], /must be a int/);
  refuse([{ type: 'setBinding', id: 'plus', prop: 'variant', ref: { scope: 'page', name: 'count' } }], /cannot be bound/);
  refuse([{ type: 'setBinding', id: 'plus', prop: 'label', ref: { scope: 'page', name: 'missing' } }], /does not exist/);
  refuse([{ type: 'setVisibility', id: 'plus', ref: { scope: 'page', name: 'count' } }], /needs a bool variable/);
  refuse([{ type: 'setActions', id: 'plus', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'toggle' }] }], /Only a bool variable can be toggled/);
  refuse([{ type: 'setActions', id: 'plus', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'set', value: { literal: 'x' } }] }], /must be a int/);
  // Layout and display widgets take On tap (Revision 4: actions on any widget); a Spacer has no tap event.
  refuse([{ type: 'addWidget', id: 'gap', widgetType: 'Spacer', parentId: column }, { type: 'setActions', id: 'gap', trigger: 'onTap', actions: [{ type: 'back' }] }], /no On tap event/);
  assert.doesNotThrow(() => applyOperations(document, [{ type: 'setActions', id: text, trigger: 'onTap', actions: [{ type: 'back' }] }]));
  refuse([{ type: 'removeVariable', scope: 'page', pageId: page.id, name: 'count' }], /used in 2 places/);
  refuse([{ type: 'updateVariable', scope: 'page', pageId: page.id, name: 'count', variable: { name: 'count', type: 'String', initial: '' } }], /type cannot change/);

  const renamed = applyOperations(document, [{ type: 'updateVariable', scope: 'page', pageId: page.id, name: 'count', variable: { name: 'taps', type: 'int', initial: 3 } }]);
  assert.deepEqual(renamed.widgets[text].bindings, { text: { scope: 'page', name: 'taps' } });
  assert.deepEqual((renamed.widgets.plus.actions!.onTap[0] as { target: unknown }).target, { scope: 'page', name: 'taps' });

  const second = applyOperations(document, [{ type: 'addPage', id: 'other', rootId: 'other-root', name: 'Other', route: '/other' }]);
  let n = 0;
  assert.equal(planPaste(second, copyTree(second, text)!, 'other-root', () => `n${++n}`), undefined, 'page variables do not travel to another page');
  assert.ok(planPaste(second, copyTree(second, 'hello')!, 'other-root', () => `m${++n}`), 'app variables do');

  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const appState = files.find((file) => file.path.endsWith('app_state.dart'))!.content;
  assert.match(home, /import '\.\.\/app_state\.dart';/);
  assert.match(home, /class HomePage extends StatefulWidget/);
  assert.match(home, /  int count = 0;/);
  assert.match(home, /ListenableBuilder\(\n\s+listenable: AppState\.instance,\n\s+builder: \(context, _\) => Scaffold\(/);
  assert.match(home, /Text\(\n\s+count\.toString\(\),/);
  assert.match(home, /setState\(\(\) => count = count \+ 1\);\n\s+AppState\.instance\.signedIn = !AppState\.instance\.signedIn;\n\s+ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(AppState\.instance\.userName\)\)\);/);
  assert.match(home, /Visibility\(\n\s+visible: AppState\.instance\.signedIn,\n\s+child: Text\(\n\s+AppState\.instance\.userName,/);
  assert.match(appState, /String _userName = 'Guest';\n  String get userName => _userName;\n  set userName\(String value\) \{/);
  assert.match(appState, /void reset\(\) \{\n    _signedIn = false;\n    _userName = 'Guest';\n    notifyListeners\(\);/);
  assert.doesNotMatch(appState, /shared_preferences/, 'no package import without persisted variables');
  assert.doesNotMatch(files.find((file) => file.path.endsWith('/app.dart'))!.content, /initializePersistedState/);

  // Persisted app state: saved on change, restored before the first page builds, forgotten by reset.
  const persisted = applyOperations(document, [{ type: 'updateVariable', scope: 'app', name: 'userName', variable: { name: 'userName', type: 'String', initial: 'Guest', persisted: true } }]);
  assert.equal(persisted.appState!.find((variable) => variable.name === 'userName')!.persisted, true);
  refuse([{ type: 'updateVariable', scope: 'app', name: 'userName', variable: { name: 'userName', type: 'String', initial: 'Guest', persisted: false as unknown as true } }], /invalid persisted flag/);
  refuse([{ type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'kept', type: 'int', initial: 0, persisted: true } }], /invalid variable/);
  const persistedFiles = generate(persisted);
  const saved = persistedFiles.find((file) => file.path.endsWith('app_state.dart'))!.content;
  const app = persistedFiles.find((file) => file.path.endsWith('/app.dart'))!.content;
  assert.match(saved, /import 'package:shared_preferences\/shared_preferences\.dart';/);
  assert.match(saved, /Future<void> initializePersistedState\(\) => _loading \?\?= _load\(\);/);
  assert.match(saved, /final userName = preferences\.get\('vibeforge\.userName'\);\n\s+if \(userName is String\) _userName = userName;/);
  assert.match(saved, /_userName = value;\n    _preferences\?\.setString\('vibeforge\.userName', value\);/);
  assert.doesNotMatch(saved, /vibeforge\.signedIn/, 'only persisted variables are stored');
  assert.match(saved, /_preferences\?\.remove\('vibeforge\.userName'\);\n    notifyListeners\(\);/);
  assert.match(app, /import 'app_state\.dart';/);
  assert.match(app, /_ready = AppState\.instance\.initializePersistedState\(\)\.then\(\(_\) => _loaded = true\);[\s\S]+future: _ready,/);

  // Secure Persisted Fields: flutter_secure_storage, taking over values an earlier plain build saved.
  const secure = applyOperations(persisted, [{ type: 'setSecurePersisted', enabled: true }]);
  assert.equal(secure.securePersisted, true);
  assert.equal(applyOperations(secure, [{ type: 'setSecurePersisted', enabled: false }]).securePersisted, undefined);
  assert.throws(() => applyOperations(persisted, [{ type: 'setSecurePersisted', enabled: 'yes' as unknown as boolean }]), /setting is invalid/);
  const vault = generate(secure).find((file) => file.path.endsWith('app_state.dart'))!.content;
  assert.match(vault, /import 'package:flutter_secure_storage\/flutter_secure_storage\.dart';\nimport 'package:shared_preferences\/shared_preferences\.dart';/);
  assert.match(vault, /final userName = await _restore\('vibeforge\.userName', plain\);/);
  assert.match(vault, /_userName = value;\n    _save\('vibeforge\.userName', value\);/);
  assert.match(vault, /_forget\('vibeforge\.userName'\);\n    notifyListeners\(\);/);
  assert.match(vault, /void _save\(String key, String value\) \{\n    if \(_saving\) _secure\.write\(key: key, value: value\);/);
  assert.doesNotMatch(vault, /_preferences\?\./, 'secure mode never writes plain preferences');
  assert.doesNotMatch(generate(applyOperations(document, [{ type: 'setSecurePersisted', enabled: true }])).find((file) => file.path.endsWith('app_state.dart'))!.content, /secure_storage/, 'no package without persisted variables');
});

test('Credit card form generates local validation and never exposes payment transport', () => {
  const document = createDocument('Checkout', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const withCard = applyOperations(document, [{
    type: 'addWidget',
    id: 'card-form',
    widgetType: 'CreditCardForm',
    parentId: column,
    props: {
      obscureCardNumber: true,
      obscureCvv: true,
      borderType: 'underline',
      borderRadius: 8,
      borderRadiusTopLeft: 12,
      borderRadiusBottomRight: 2,
      fontWeight: 'w600',
      textAlign: 'center',
      filled: true,
    },
  }]);
  const files = generate(withCard);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const helper = files.find((file) => file.path.endsWith('credit_card_form.dart'))!.content;
  assert.match(home, /import '\.\.\/credit_card_form\.dart';/);
  assert.match(home, /CreditCardForm\([\s\S]*borderType: CreditCardBorderType\.underline,[\s\S]*borderRadius: BorderRadius\.only\(topLeft: Radius\.circular\(12\.0\), topRight: Radius\.circular\(8\.0\), bottomRight: Radius\.circular\(2\.0\), bottomLeft: Radius\.circular\(8\.0\)\)/);
  assert.match(helper, /static bool isValidCardNumber\(String input\)/);
  assert.match(helper, /sum % 10 == 0/);
  assert.match(helper, /TextFormField\([\s\S]*Card number[\s\S]*Expiration date[\s\S]*CVV/);
  assert.doesNotMatch(helper, /http|dio|shared_preferences|secure_storage|fetch|post/i);
});

test('Media display generates image rendering and an explicit unsupported-media state', () => {
  const document = createDocument('Media', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const withMedia = applyOperations(document, [{
    type: 'addWidget',
    id: 'media',
    widgetType: 'MediaDisplay',
    parentId: column,
    props: { mediaPath: 'https://example.com/clip.mp4', mediaType: 'auto', width: 240, height: 120, fit: 'contain', borderRadius: 12, semanticLabel: 'Media preview' },
  }]);
  const files = generate(withMedia);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const helper = files.find((file) => file.path.endsWith('media_display.dart'))!.content;
  assert.match(home, /import '\.\.\/media_display\.dart';/);
  assert.match(home, /MediaDisplayView\([\s\S]*mediaType: MediaDisplayType\.auto,[\s\S]*fit: BoxFit\.contain/);
  assert.match(helper, /enum MediaDisplayType \{ auto, image, video, unsupported \}/);
  assert.match(helper, /Unsupported media type:/);
  assert.match(helper, /Image\.network\(/);
  assert.match(helper, /Unsupported media type:/);
});

test('Lottie animation generates an explicit package-backed source and play mode', () => {
  const document = createDocument('Animation', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const withLottie = applyOperations(document, [{
    type: 'addWidget',
    id: 'lottie',
    widgetType: 'LottieAnimation',
    parentId: column,
    props: { source: 'asset', path: 'assets/animations/loading.json', animationType: 'boomerang', autoAnimate: false, width: 160, height: 160, fit: 'contain', semanticLabel: 'Loading animation' },
  }]);
  const files = generate(withLottie);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const helper = files.find((file) => file.path.endsWith('lottie_animation.dart'))!.content;
  assert.match(home, /import '\.\.\/lottie_animation\.dart';/);
  assert.match(home, /VibeForgeLottie\([\s\S]*source: LottieSource\.asset,[\s\S]*animationType: LottieAnimationType\.boomerang,[\s\S]*autoAnimate: false/);
  assert.match(helper, /package:lottie\/lottie\.dart/);
  assert.match(helper, /Lottie\.asset\(/);
  assert.match(helper, /repeat = animationType != LottieAnimationType\.once/);
});

test('Rive animation generates modern package-backed loading and state-machine selection', () => {
  const document = createDocument('Rive', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const withRive = applyOperations(document, [{
    type: 'addWidget',
    id: 'rive',
    widgetType: 'RiveAnimation',
    parentId: column,
    props: { source: 'asset', path: 'assets/animations/loading.riv', artboard: 'Loading', stateMachine: 'State Machine 1', autoAnimate: false, width: 180, height: 120, fit: 'contain', semanticLabel: 'Loading Rive animation' },
  }]);
  const files = generate(withRive);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const helper = files.find((file) => file.path.endsWith('rive_animation.dart'))!.content;
  assert.match(home, /import '\.\.\/rive_animation\.dart';/);
  assert.match(home, /VibeForgeRive\([\s\S]*source: RiveSource\.asset,[\s\S]*artboard: 'Loading',[\s\S]*stateMachine: 'State Machine 1',[\s\S]*autoAnimate: false/);
  assert.match(helper, /package:rive\/rive\.dart/);
  assert.match(helper, /FileLoader\.fromAsset\(/);
  assert.match(helper, /StateMachineSelector\.byName\(stateMachine\)/);
  assert.match(helper, /enum RiveFit/);
  assert.match(helper, /controller\.active = autoAnimate/);
});

test('conditions, alert dialogs, input events, widget values and page load validate and generate', () => {
  let document = createDocument('Signup', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  const [text] = document.widgets[column].children;
  const promo = { scope: 'app', name: 'promo' } as const;
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'tries', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'app', variable: { name: 'promo', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'email', widgetType: 'TextField', parentId: column, props: { label: 'Email' } },
    { type: 'addWidget', id: 'agree', widgetType: 'Checkbox', parentId: column },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { label: 'Join' } },
    { type: 'setBinding', id: text, prop: 'text', ref: { scope: 'page', name: 'tries' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'tries' }, operation: 'increment' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { widget: 'email' }, op: 'isNotEmpty' }, { left: { widget: 'agree' }, op: '==', right: { literal: true } }] },
        then: [{ type: 'snackBar', message: { widget: 'email' } }],
        else: [
          { type: 'alertDialog', title: { literal: 'Check the form' }, message: { literal: 'Enter an email and accept the terms.' }, dismiss: 'OK' },
          { type: 'condition', condition: { combine: 'or', terms: [{ left: { variable: { scope: 'page', name: 'tries' } }, op: '>=', right: { literal: 3 } }] }, then: [{ type: 'back' }], else: [] },
        ] },
    ] },
    { type: 'setActions', id: 'agree', trigger: 'onChanged', actions: [{ type: 'updateState', target: promo, operation: 'set', value: { widget: 'agree' } }] },
    { type: 'setActions', id: 'email', trigger: 'onSubmitted', actions: [{ type: 'snackBar', message: { widget: 'email' } }] },
    { type: 'setPageActions', pageId: page.id, trigger: 'onLoad', actions: [{ type: 'alertDialog', title: { literal: '' }, message: { literal: 'Welcome' }, dismiss: 'Start' }] },
  ]);
  const refuse = (operations: Parameters<typeof applyOperations>[1], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  const condition = (terms: unknown[]) => [{ type: 'condition', condition: { combine: 'and', terms }, then: [{ type: 'back' }], else: [] }] as never;
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: condition([{ left: { widget: 'email' }, op: '>', right: { literal: 2 } }]) }], /compares numbers, not String/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: condition([{ left: { widget: 'agree' }, op: 'isEmpty' }]) }], /applies to text, not bool/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: condition([{ left: { literal: 1 }, op: '==', right: { literal: 1 } }]) }], /starts with a variable or a widget value/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: condition([{ left: { widget: text }, op: 'isEmpty' }]) }], /has no value/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: condition([]) }], /needs 1–10 comparisons/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'updateState', target: promo, operation: 'set', value: { widget: 'email' } }] }], /must be a bool; the chosen value is String/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'alertDialog', title: { literal: '' }, message: { literal: 'x' }, dismiss: ' ' }] }], /needs a label/);
  refuse([{ type: 'setActions', id: 'agree', trigger: 'onTap', actions: [{ type: 'back' }] }], /no On tap event/);
  refuse([{ type: 'setPageActions', pageId: page.id, trigger: 'onTap', actions: [{ type: 'back' }] }], /no On tap event/);
  refuse([{ type: 'removeWidget', id: 'email' }], /reads a widget that is not on Home/);
  let nested: unknown[] = [{ type: 'back' }];
  for (let depth = 0; depth < 9; depth += 1) nested = [{ type: 'condition', condition: { combine: 'and', terms: [{ left: { widget: 'agree' }, op: '==', right: { literal: true } }] }, then: nested, else: [] }];
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: nested as never }], /nest at most 8 levels/);

  // Copies point at their own copied inputs; a widget value does not travel to another page.
  const duplicated = applyOperations(document, [{ type: 'duplicateWidget', id: 'agree', newIds: ['a2'] }]);
  assert.deepEqual(duplicated.widgets.a2.actions!.onChanged[0], { type: 'updateState', target: promo, operation: 'set', value: { widget: 'a2' } });
  const second = applyOperations(document, [{ type: 'addPage', id: 'other', rootId: 'other-root', name: 'Other', route: '/other' }]);
  assert.equal(planPaste(second, copyTree(second, 'go')!, 'other-root', () => `p${Math.random()}`), undefined);
  // Renames reach page load actions too.
  const withVar = applyOperations(document, [
    { type: 'setPageActions', pageId: page.id, trigger: 'onLoad', actions: [{ type: 'updateState', target: { scope: 'page', name: 'tries' }, operation: 'set', value: { literal: 1 } }] },
    { type: 'updateVariable', scope: 'page', pageId: page.id, name: 'tries', variable: { name: 'attempts', type: 'int', initial: 0 } },
  ]);
  assert.deepEqual((withVar.pages[0].actions!.onLoad[0] as { target: unknown }).target, { scope: 'page', name: 'attempts' });

  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /void initState\(\) \{\n    super\.initState\(\);\n    WidgetsBinding\.instance\.addPostFrameCallback\(\(_\) async \{\n      if \(!mounted\) return;\n      await showDialog<void>\(/);
  assert.doesNotMatch(home.slice(home.indexOf('initState'), home.indexOf('Widget build')), /title:/, 'an empty title is omitted');
  assert.match(home, /onPressed: \(\) async \{\n\s+setState\(\(\) => tries = tries \+ 1\);\n\s+if \(\(_textController1\.text\.isNotEmpty\) && \(_checkboxValue1 == true\)\) \{\n\s+ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(_textController1\.text\)\)\);\n\s+\} else \{\n\s+await showDialog<void>\(/);
  assert.match(home, /if \(!context\.mounted\) return;\n\s+if \(tries >= 3\) \{\n\s+Navigator\.of\(context\)\.maybePop\(\);\n\s+\}/);
  assert.match(home, /onChanged: \(value\) \{\n\s+setState\(\(\) => _checkboxValue1 = value \?\? false\);\n\s+AppState\.instance\.promo = _checkboxValue1;\n\s+\}/);
  assert.match(home, /onSubmitted: \(_\) \{\n\s+ScaffoldMessenger/);
  assert.doesNotMatch(home, /onChanged: \(_\)/, 'a TextField without On change actions gets no handler');
});

test('a Form validates its text fields, and form actions validate, set and reset fields', () => {
  let document = createDocument('Register', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'form', widgetType: 'Form', parentId: column },
    { type: 'addWidget', id: 'fields', widgetType: 'Column', parentId: 'form' },
    { type: 'addWidget', id: 'name', widgetType: 'TextField', parentId: 'fields', props: { label: 'Name', required: true, requiredMessage: 'Name is required', minLength: 2, minLengthMessage: 'At least 2' } },
    { type: 'addWidget', id: 'mail', widgetType: 'TextField', parentId: 'fields', props: { label: 'Email', validator: 'email', patternMessage: 'Invalid email', autovalidate: true } },
    { type: 'addWidget', id: 'size', widgetType: 'Dropdown', parentId: 'fields', props: { options: 'Small\nLarge' } },
    { type: 'addWidget', id: 'topics', widgetType: 'CheckboxGroup', parentId: 'fields', props: { options: 'A\nB', initialValues: 'A' } },
    { type: 'addWidget', id: 'save', widgetType: 'Button', parentId: 'fields' },
    { type: 'setActions', id: 'save', trigger: 'onTap', actions: [
      { type: 'validateForm', form: 'form' },
      { type: 'setFormField', widget: 'name', value: { literal: 'Done' } },
      { type: 'setFormField', widget: 'size', value: { literal: 'Large' } },
      { type: 'resetFormField', widget: 'mail' },
      { type: 'resetFormField', widget: 'topics' },
    ] },
  ]);
  const refuse = (operations: Parameters<typeof applyOperations>[1], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  refuse([{ type: 'addWidget', id: 'loose', widgetType: 'TextField', parentId: column, props: { required: true } }], /needs a Form around the field/);
  refuse([{ type: 'updateProps', id: 'name', props: { minLength: 5, maxLength: 3 } }], /cannot exceed/);
  refuse([{ type: 'updateProps', id: 'mail', props: { validator: 'regex', pattern: '([' } }], /regex is not valid/);
  refuse([{ type: 'updateProps', id: 'mail', props: { validator: 'regex', pattern: '' } }], /Enter a regular expression/);
  refuse([{ type: 'updateProps', id: 'name', props: { requiredMessage: '' } }], /cannot be empty/);
  refuse([{ type: 'setActions', id: 'save', trigger: 'onTap', actions: [{ type: 'validateForm', form: 'fields' }] }], /needs a Form/);
  refuse([{ type: 'setActions', id: 'save', trigger: 'onTap', actions: [{ type: 'setFormField', widget: 'size', value: { literal: 'Huge' } }] }], /not one of the field's options/);
  refuse([{ type: 'setActions', id: 'save', trigger: 'onTap', actions: [{ type: 'setFormField', widget: 'topics', value: { literal: 'A' } }] }], /value cannot be set/);
  refuse([{ type: 'setActions', id: 'save', trigger: 'onTap', actions: [{ type: 'setFormField', widget: 'name', value: { literal: 3 } }] }], /must be a String/);
  refuse([{ type: 'setActions', id: 'save', trigger: 'onTap', actions: [{ type: 'resetFormField', widget: 'save' }] }], /not a form field/);
  refuse([{ type: 'removeWidget', id: 'mail' }], /targets a field that is not on Home/);
  // Unwrapping the Form leaves fields with rules outside any Form, which is refused.
  refuse([{ type: 'unwrapWidget', id: 'form' }], /needs a Form around the field/);
  const copy = applyOperations(document, [{ type: 'duplicateWidget', id: 'form', newIds: ['f2', 'c2', 'n2', 'm2', 's2', 't2', 'b2'] }]);
  const fresh = ['f2', 'c2', 'n2', 'm2', 's2', 't2', 'b2'];
  const button = fresh.find((id) => copy.widgets[id].type === 'Button')!;
  const targets = copy.widgets[button].actions!.onTap.map((action) => (action as { form?: string; widget?: string }).form ?? (action as { widget: string }).widget);
  assert.ok(targets.every((id) => fresh.includes(id)), 'every copied action targets the copy');
  assert.equal(copy.widgets[targets[0]].type, 'Form');
  assert.deepEqual(targets.slice(1).map((id) => copy.widgets[id].props.label ?? copy.widgets[id].type), ['Name', 'Dropdown', 'Email', 'CheckboxGroup']);

  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /final _formKey1 = GlobalKey<FormState>\(\);/);
  assert.match(home, /KeyedSubtree\(\n\s+key: const ValueKey\('vf:form'\),\n\s+child: Form\(\n\s+key: _formKey1,/);
  assert.match(home, /TextFormField\(\n\s+key: const ValueKey\('vf:name'\),[\s\S]*?validator: \(value\) \{\n\s+final text = value \?\? '';\n\s+if \(text\.isEmpty\) \{\n\s+return 'Name is required';\n\s+\}\n\s+if \(text\.length < 2\) \{\n\s+return 'At least 2';\n\s+\}\n\s+return null;\n\s+\},/);
  assert.match(home, /autovalidateMode: AutovalidateMode\.onUserInteraction,\n\s+validator: \(value\) \{\n\s+final text = value \?\? '';\n\s+if \(text\.isEmpty\) \{\n\s+return null;\n\s+\}\n\s+if \(!RegExp\('\^\[\^@\\\\s\]\+@/);
  assert.match(home, /if \(!\(_formKey1\.currentState\?\.validate\(\) \?\? false\)\) \{\n\s+return;\n\s+\}\n\s+_textController1\.text = 'Done';\n\s+setState\(\(\) => _dropdownValue1 = const \['Small', 'Large'\]\.contains\('Large'\) \? 'Large' : null\);\n\s+_textController2\.text = '';\n\s+setState\(\(\) => _checkboxGroupValues1\n\s+\.\.clear\(\)\n\s+\.\.addAll\(<String>\{'A'\}\)\);/);
});

test('layout diagnostics flag runtime constraint errors and leave valid layouts alone', async () => {
  const { diagnose } = await import('./flutter-builder/diagnostics.ts');
  let document = createDocument('Layout', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'scroll', widgetType: 'SingleChildScrollView', parentId: column },
    { type: 'addWidget', id: 'inner', widgetType: 'Column', parentId: 'scroll' },
    { type: 'addWidget', id: 'grow', widgetType: 'Expanded', parentId: 'inner' },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: column, props: { shrinkWrap: false } },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column },
    { type: 'addWidget', id: 'pad', widgetType: 'Padding', parentId: 'row' },
    { type: 'addWidget', id: 'field', widgetType: 'Dropdown', parentId: 'pad' },
    { type: 'addWidget', id: 'slider', widgetType: 'Slider', parentId: 'row' },
  ]);
  assert.deepEqual(diagnose(document).map((issue) => issue.widgetId), ['grow', 'list', 'field'], 'a Slider takes its preferred width in a Row, so it is allowed and not flagged');
  const fixed = applyOperations(document, [
    { type: 'removeWidget', id: 'scroll' },
    { type: 'updateProps', id: 'list', props: { shrinkWrap: true } },
    { type: 'wrapWidget', id: 'pad', wrapperId: 'grow2', widgetType: 'Expanded' },
  ]);
  assert.deepEqual(diagnose(fixed), []);
});

test('a confirm dialog sets a bool output that later actions and nested branches read', async () => {
  const { renameOutput } = await import('./flutter-builder/logic.ts');
  let document = createDocument('Confirm', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  const confirm = (output: string) => ({ type: 'confirmDialog', title: { literal: 'Delete?' }, message: { literal: 'This cannot be undone.' }, cancel: 'Keep', confirm: 'Delete', output }) as const;
  const when = (output: string, then: unknown[]) => ({ type: 'condition', condition: { combine: 'and', terms: [{ left: { output }, op: '==', right: { literal: true } }] }, then, else: [] });
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'count', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [
      confirm('confirmed'),
      when('confirmed', [{ type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'increment' }, confirm('again'), when('again', [{ type: 'snackBar', message: { output: 'confirmed' } }])]),
    ] as never },
    { type: 'addWidget', id: 'quiet', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'quiet', trigger: 'onTap', actions: [confirm('ignored')] },
  ]);
  const refuse = (actions: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: actions as never }]), pattern);
  refuse([when('confirmed', [{ type: 'back' }]), confirm('confirmed')], /no earlier action in this list sets/);
  refuse([confirm('a1'), when('a1', [confirm('inner')]), when('inner', [{ type: 'back' }])], /no earlier action in this list sets/);
  refuse([confirm('dup'), confirm('dup')], /already sets an output named dup/);
  refuse([confirm('count')], /is a page variable/);
  refuse([confirm('context')], /reserved/);
  refuse([confirm('Bad')], /lowercase letter/);
  refuse([{ ...confirm('x'), cancel: '' }], /need labels/);
  refuse([confirm('flag'), { type: 'updateState', target: { scope: 'page', name: 'count' }, operation: 'set', value: { output: 'flag' } }], /must be a int; the chosen value is bool/);
  assert.deepEqual(renameOutput([when('confirmed', [{ type: 'snackBar', message: { output: 'confirmed' } }])] as never, 'confirmed', 'sure'),
    [when('sure', [{ type: 'snackBar', message: { output: 'sure' } }])]);

  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /final confirmed =\s+await showDialog<bool>\([\s\S]*?pop\(false\), child: const Text\('Keep'\)\)[\s\S]*?pop\(true\), child: const Text\('Delete'\)\)[\s\S]*?\?\? false;\n\s+if \(!context\.mounted\) return;\n\s+if \(confirmed == true\) \{/);
  assert.match(home, /final again =[\s\S]*?if \(again == true\) \{\n\s+ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(confirmed\.toString\(\)\)\)\);/);
  assert.doesNotMatch(home, /final ignored/, 'an unread output is not stored');
  assert.match(home, /onPressed: \(\) async \{\n\s+await showDialog<bool>\(/);
});

test('API calls validate groups, variables, bodies and JSON paths, and their outputs type-check', async () => {
  const { parseJsonPath, apiClassName } = await import('./flutter-builder/api.ts');
  assert.deepEqual(parseJsonPath("$.data.items[2]['full name'].x_y"), ['data', 'items', 2, 'full name', 'x_y']);
  assert.deepEqual(parseJsonPath('$'), []);
  for (const bad of ['data.x', '$.', '$[*]', '$..x', '$[-1]', "$['a"]) assert.equal(parseJsonPath(bad), undefined, bad);
  assert.equal(apiClassName('get  user list'), 'GetUserListCall');

  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const call = {
    id: 'c1', name: 'Get user', group: 'g1', method: 'GET' as const, url: '/users/[id]', headers: [{ name: 'Authorization', value: 'Bearer [token]' }], params: [{ name: 'q', value: '[id]' }], body: '',
    variables: [{ name: 'id', type: 'String' as const, initial: '' }, { name: 'token', type: 'String' as const, initial: '' }],
    paths: [{ name: 'fullName', path: '$.name', type: 'String' as const }, { name: 'age', path: '$.age', type: 'int' as const }],
  };
  const group = { id: 'g1', name: 'Users', baseUrl: 'https://api.example.com/v1', headers: [{ name: 'X-Key', value: 'k' }] };
  const document = applyOperations(base, [{ type: 'setApiGroup', group }, { type: 'setApiCall', call }]);
  const refuse = (change: object, pattern: RegExp) => assert.throws(() => applyOperations(document, [{ type: 'setApiCall', call: { ...call, ...change } }]), pattern);
  refuse({ url: '/users/[nope]' }, /\[nope\].*not one of/);
  refuse({ url: 'users' }, /path that starts with \//);
  refuse({ group: undefined, url: '/users' }, /full URL/);
  refuse({ group: 'missing' }, /group that does not exist/);
  refuse({ headers: [{ name: 'Bad Header', value: 'x' }] }, /Header names/);
  refuse({ headers: [{ name: 'A', value: 'x' }, { name: 'a', value: 'y' }] }, /more than once/);
  refuse({ headers: [{ name: 'A', value: 'x\ny' }] }, /one line/);
  refuse({ body: '{"a": 1}' }, /GET request/);
  refuse({ method: 'POST', body: '{"a": <id>,}' }, /JSON body .* invalid/);
  refuse({ method: 'POST', body: '{"a": <other>}' }, /JSON body .* invalid/);
  refuse({ paths: [{ name: 'succeeded', path: '$.ok', type: 'bool' }] }, /reserved/);
  refuse({ paths: [{ name: 'x', path: '$..x', type: 'String' }] }, /not supported/);
  refuse({ variables: [{ name: 'jsonAt', type: 'String', initial: '' }] }, /generated API client/);
  assert.throws(() => applyOperations(document, [{ type: 'setApiCall', call: { ...call, id: 'c2', name: 'Get User' } }]), /already generates GetUserCall/);
  assert.throws(() => applyOperations(document, [{ type: 'setApiGroup', group: { ...group, baseUrl: 'ftp://x' } }]), /http:\/\//);
  assert.throws(() => applyOperations(document, [{ type: 'setApiGroup', group: { ...group, baseUrl: 'https://[host]' } }]), /cannot use variables/);
  assert.throws(() => applyOperations(document, [{ type: 'removeApiGroup', id: 'g1' }]), /Users has 1 API call/);
  applyOperations(document, [{ type: 'setApiCall', call: { ...call, method: 'POST', body: '{"id": "<id>", "n": <token>}' } }]);

  const action = (actions: unknown[]) => applyOperations(document, [
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'addWidget', id: 'field', widgetType: 'TextField', parentId: column },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'who', type: 'String', initial: '' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: actions as never },
  ]);
  const used = action([
    { type: 'apiCall', call: 'c1', args: { id: { widget: 'field' } }, output: 'user' },
    { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'user', field: 'succeeded' }, op: '==', right: { literal: true } }] },
      then: [{ type: 'updateState', target: { scope: 'page', name: 'who' }, operation: 'set', value: { output: 'user', field: 'fullName' } }],
      else: [{ type: 'snackBar', message: { output: 'user', field: 'statusCode' } }] },
  ]);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: { nope: { literal: '' } }, output: 'user' }]), /no variable named nope/);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: { id: { literal: 3 } }, output: 'user' }]), /must be a String/);
  assert.throws(() => action([{ type: 'apiCall', call: 'zz', args: {}, output: 'user' }]), /does not exist/);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: {}, output: 'user' }, { type: 'snackBar', message: { output: 'user' } }]), /Choose one of its fields/);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: {}, output: 'user' }, { type: 'snackBar', message: { output: 'user', field: 'nope' } }]), /does not return/);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: {}, output: 'user' }, { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'user', field: 'fullName' }, op: '>', right: { literal: 3 } }] }, then: [], else: [] }]), /compares numbers, not String/);
  assert.throws(() => action([{ type: 'apiCall', call: 'c1', args: {}, output: 'who' }]), /page variable/);
  assert.throws(() => applyOperations(used, [{ type: 'removeApiCall', id: 'c1' }]), /used by 1 action/);

  // Renaming a variable and a JSON path follows into the action's values and the fields it reads.
  const renamed = applyOperations(used, [{ type: 'setApiCall', call: { ...call, variables: [{ ...call.variables[0], name: 'userId' }, call.variables[1]], url: '/users/[userId]', params: [], paths: [{ ...call.paths[0], name: 'displayName' }, call.paths[1]] }, renames: { variables: { id: 'userId' }, paths: { fullName: 'displayName' } } }]);
  const [first, branch] = renamed.widgets.go.actions!.onTap as never[] as [{ args: object }, { then: [{ value: object }] }];
  assert.deepEqual(Object.keys(first.args), ['userId']);
  assert.deepEqual(branch.then[0].value, { output: 'user', field: 'displayName' });
  assert.throws(() => applyOperations(used, [{ type: 'setApiCall', call: { ...call, paths: [call.paths[1]] } }]), /does not return/);

  const files = generate(renamed);
  const client = files.find((file) => file.path === 'lib/vibeforge/api_calls.dart')!.content;
  assert.match(client, /import 'package:http\/http.dart' as http;/);
  assert.match(client, /class GetUserCall \{/);
  assert.match(client, /Uri\.parse\('https:\/\/api\.example\.com\/v1\/users\/\$\{Uri\.encodeComponent\(userId\)\}'\)/);
  assert.match(client, /\{'X-Key': 'k', 'Authorization': 'Bearer \$token'\}/);
  assert.match(client, /static String\? displayName\(Object\? json\) => jsonString\(jsonAt\(json, const <Object>\['name'\]\)\);/);
  const home = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /import '\.\.\/api_calls\.dart';/);
  assert.match(home, /final user = await GetUserCall\.call\(userId: _textController1\.text\);\n\s*if \(!context\.mounted\) return;/);
  assert.match(home, /if \(user\.succeeded == true\)/);
  assert.match(home, /who = \(GetUserCall\.displayName\(user\.jsonBody\) \?\? ''\)/);
  assert.match(home, /Text\(user\.statusCode\.toString\(\)\)/);
  assert.ok(!generate(base).some((file) => file.path.endsWith('api_calls.dart')), 'apps without calls have no API client');
});

test('a list query repeats one child per API item, and item bindings stay inside it', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const call = {
    id: 'c1', name: 'List users', method: 'GET' as const, url: 'https://api.example.com/users', headers: [], params: [], body: '',
    variables: [{ name: 'q', type: 'String' as const, initial: '' }],
    paths: [{ name: 'users', path: '$.data', type: 'List' as const }, { name: 'total', path: '$.total', type: 'int' as const }],
  };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: column, props: { shrinkWrap: true } },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: 'list' },
    { type: 'addWidget', id: 'name', widgetType: 'Text', parentId: 'row' },
  ]);
  const query = { call: 'c1', args: { q: { literal: 'a' } }, path: 'users', item: 'user' };
  const repeated = applyOperations(document, [
    { type: 'setQuery', id: 'list', query },
    { type: 'setItemBinding', id: 'name', prop: 'text', binding: { item: 'user', path: "$.profile['full name']", type: 'String' } },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(repeated, operations as never), pattern);
  refuse([{ type: 'setQuery', id: 'list', query: { ...query, path: 'total' } }], /no List JSON path named total/);
  refuse([{ type: 'setQuery', id: 'list', query: { ...query, item: 'class' } }], /reserved/);
  refuse([{ type: 'addWidget', id: 'two', widgetType: 'Text', parentId: 'list' }], /exactly one child/);
  refuse([{ type: 'addWidget', id: 'field', widgetType: 'Switch', parentId: 'row' }], /cannot be inside a widget that repeats/);
  refuse([{ type: 'moveWidget', id: 'name', parentId: column }], /no parent repeats a list with that item name/);
  refuse([{ type: 'setItemBinding', id: 'name', prop: 'text', binding: { item: 'user', path: 'name', type: 'String' } }], /not supported/);
  refuse([{ type: 'removeApiCall', id: 'c1' }], /used by 1 action/);
  assert.throws(() => applyOperations(document, [{ type: 'setQuery', id: 'name', query }]), /Only a Column, Row/);
  refuse([{ type: 'setQuery', id: 'row', query }], /already repeats items named user/);
  const page2 = generate(repeated).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page2, /Future<ApiCallResponse>\? _apiQuery1;/);
  assert.match(page2, /future: _apiQuery1 \?\?= ListUsersCall\.call\(q: 'a'\)/);
  assert.match(page2, /final userList = ListUsersCall\.users\(response\.jsonBody\) \?\? const <Object\?>\[\];/);
  assert.match(page2, /for \(final \(userIndex, user\) in userList\.indexed\)/);
  assert.match(page2, /key: ValueKey\('vf:row:\$userIndex'\)/);
  assert.match(page2, /jsonString\(jsonAt\(user, const <Object>\['profile', 'full name'\]\)\) \?\? ''/);
  const client = generate(repeated).find((file) => file.path.endsWith('api_calls.dart'))!.content;
  assert.match(client, /static List<Object\?>\? users\(Object\? json\) => jsonList\(jsonAt\(json, const <Object>\['data'\]\)\);/);
});

test('components take typed parameters, keep their own state, and generate a widget class per component', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'app', variable: { name: 'userName', type: 'String', initial: 'Ada' } },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'score', type: 'int', initial: 3 } },
    { type: 'addComponent', id: 'card', rootId: 'cardRoot', name: 'ProfileCard', widgetType: 'Column' },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: 'cardRoot' },
    { type: 'addWidget', id: 'like', widgetType: 'Button', parentId: 'cardRoot', props: { label: 'Like' } },
    { type: 'addVariable', scope: 'param', pageId: 'card', variable: { name: 'title', type: 'String', initial: 'Guest' } },
    { type: 'addVariable', scope: 'param', pageId: 'card', variable: { name: 'count', type: 'int', initial: 0 } },
    { type: 'setBinding', id: 'title', prop: 'text', ref: { scope: 'param', name: 'title' } },
    { type: 'addWidget', id: 'one', widgetType: 'ComponentInstance', parentId: column, props: { component: 'card' } },
    { type: 'addWidget', id: 'two', widgetType: 'ComponentInstance', parentId: column, props: { component: 'card' } },
    { type: 'setComponentArg', id: 'one', param: 'title', value: { literal: 'Hello' } },
    { type: 'setComponentArg', id: 'two', param: 'title', value: { variable: { scope: 'app', name: 'userName' } } },
    { type: 'setComponentArg', id: 'two', param: 'count', value: { variable: { scope: 'page', name: 'score' } } },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp, from = document) => assert.throws(() => applyOperations(from, operations as never), pattern);
  refuse([{ type: 'addComponent', id: 'x', rootId: 'xr', name: 'profileCard', widgetType: 'Column' }], /start with a capital letter/);
  refuse([{ type: 'addComponent', id: 'x', rootId: 'xr', name: 'ProfileCard', widgetType: 'Column' }], /already a component named ProfileCard/);
  refuse([{ type: 'addComponent', id: 'x', rootId: 'xr', name: 'Stateless', widgetType: 'Column' }], /clash with a Flutter class/);
  refuse([{ type: 'addComponent', id: 'x', rootId: 'xr', name: 'Wide', widgetType: 'Expanded' }], /cannot be the root of component Wide/);
  refuse([{ type: 'setComponentArg', id: 'one', param: 'nope', value: { literal: 'x' } }], /has no parameter named nope/);
  refuse([{ type: 'setComponentArg', id: 'one', param: 'count', value: { literal: 'x' } }], /parameter count must be a int/);
  refuse([{ type: 'setComponentArg', id: 'one', param: 'title', value: { widget: 'title' } }], /fixed value, a variable or an item field/);
  refuse([{ type: 'setComponentArg', id: 'title', param: 'title', value: { literal: 'x' } }], /Only a component instance/);
  // A component cannot read page state, update its parameters, or place itself.
  refuse([{ type: 'setBinding', id: 'title', prop: 'text', ref: { scope: 'page', name: 'score' } }], /component variable score, which does not exist/);
  refuse([{ type: 'setActions', id: 'like', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'param', name: 'count' }, operation: 'increment' }] }], /read-only/);
  refuse([{ type: 'addWidget', id: 'self', widgetType: 'ComponentInstance', parentId: 'cardRoot', props: { component: 'card' } }], /cannot contain itself \(ProfileCard → ProfileCard\)/);
  refuse([{ type: 'setBinding', id: 'title', prop: 'text', ref: { scope: 'param', name: 'title' } }, { type: 'removeVariable', scope: 'param', pageId: 'card', name: 'title' }], /used in 1 place/);
  refuse([{ type: 'removeComponent', id: 'card' }], /placed 2 times/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'ComponentInstance', parentId: column, props: { component: 'missing' } }], /does not exist/);
  refuse([{ type: 'addVariable', scope: 'param', pageId: 'card', variable: { name: 'x', type: 'int', initial: 0, required: true } }], /has an invalid variable/);
  // Component state is its own, and actions in the component can change it.
  const counting = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: 'card', variable: { name: 'likes', type: 'int', initial: 0 } },
    { type: 'setActions', id: 'like', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'likes' }, operation: 'increment' }] },
  ]);
  refuse([{ type: 'addVariable', scope: 'page', pageId: 'card', variable: { name: 'title', type: 'int', initial: 0 } }], /a parameter and a state variable named title/, counting);
  // Renaming a parameter follows into the component's bindings and every instance's values; removing drops the values.
  const renamed = applyOperations(document, [{ type: 'updateVariable', scope: 'param', pageId: 'card', name: 'title', variable: { name: 'heading', type: 'String', initial: 'Guest' } }]);
  assert.deepEqual(renamed.widgets.title.bindings?.text, { scope: 'param', name: 'heading' });
  assert.deepEqual(renamed.widgets.one.args, { heading: { literal: 'Hello' } });
  const dropped = applyOperations(document, [{ type: 'removeVariable', scope: 'param', pageId: 'card', name: 'count' }]);
  assert.deepEqual(Object.keys(dropped.widgets.two.args ?? {}), ['title']);

  const files = generate(document);
  const component = files.find((file) => file.path === 'lib/vibeforge/components/profile_card_widget.dart')!.content;
  assert.match(component, /class ProfileCardWidget extends StatelessWidget \{/);
  assert.match(component, /const ProfileCardWidget\(\{\n    super\.key,\n    this\.title = 'Guest',\n    this\.count = 0,\n  \}\);/);
  assert.match(component, /final String title;\n  final int count;/);
  assert.match(component, /Text\(\n\s+title,/);
  const home = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /import '\.\.\/components\/profile_card_widget\.dart';/);
  assert.match(home, /ProfileCardWidget\(\n\s+key: const ValueKey\('vf:one'\),\n\s+title: 'Hello',\n\s+\)/);
  assert.match(home, /ProfileCardWidget\(\n\s+key: const ValueKey\('vf:two'\),\n\s+title: AppState\.instance\.userName,\n\s+count: score,\n\s+\)/);
  const stateful = generate(counting).find((file) => file.path.endsWith('profile_card_widget.dart'))!.content;
  assert.match(stateful, /class ProfileCardWidget extends StatefulWidget \{/);
  assert.match(stateful, /class _ProfileCardWidgetState extends State<ProfileCardWidget> \{\n  int likes = 0;/);
  assert.match(stateful, /widget\.title/);
  assert.match(stateful, /setState\(\(\) => likes = likes \+ 1\);/);
});

test('convert to component moves a subtree, keeps visibility on the instance, and refuses page references', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'shown', type: 'bool', initial: true } },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'label', type: 'String', initial: 'x' } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column },
    { type: 'addWidget', id: 'text', widgetType: 'Text', parentId: 'box' },
    { type: 'setVisibility', id: 'box', ref: { scope: 'page', name: 'shown' } },
  ]);
  const extracted = applyOperations(document, [{ type: 'extractComponent', id: 'box', componentId: 'c', instanceId: 'i', name: 'Badge' }]);
  assert.deepEqual(extracted.components, [{ id: 'c', name: 'Badge', rootId: 'box' }]);
  assert.equal(extracted.widgets[column].children.includes('i'), true);
  assert.deepEqual(extracted.widgets.i.visibleWhen, { scope: 'page', name: 'shown' });
  assert.equal(extracted.widgets.box.visibleWhen, undefined);
  assert.equal(pageOf(extracted, 'text'), undefined, 'component widgets belong to no page');
  const bound = applyOperations(document, [{ type: 'setBinding', id: 'text', prop: 'text', ref: { scope: 'page', name: 'label' } }]);
  assert.throws(() => applyOperations(bound, [{ type: 'extractComponent', id: 'box', componentId: 'c', instanceId: 'i', name: 'Badge' }]), /component variable label, which does not exist on Badge/);
  assert.throws(() => applyOperations(document, [{ type: 'extractComponent', id: page.rootId, componentId: 'c', instanceId: 'i', name: 'Badge' }]), /page root cannot become a component/);
  // Deleting the last instance lets the component be deleted, which removes its widgets.
  const gone = applyOperations(extracted, [{ type: 'removeWidget', id: 'i' }, { type: 'removeComponent', id: 'c' }]);
  assert.equal(gone.components, undefined);
  assert.equal(gone.widgets.box, undefined);
});

test('an instance in a repeated child passes item fields, and actions there read the item', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const call = {
    id: 'c1', name: 'List users', method: 'GET' as const, url: 'https://api.example.com/users', headers: [], params: [], body: '',
    variables: [], paths: [{ name: 'users', path: '$.data', type: 'List' as const }],
  };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addComponent', id: 'card', rootId: 'cardRoot', name: 'UserCard', widgetType: 'Container' },
    { type: 'addVariable', scope: 'param', pageId: 'card', variable: { name: 'name', type: 'String', initial: '' } },
    { type: 'addWidget', id: 'list', widgetType: 'Column', parentId: column },
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: 'list' },
    { type: 'addWidget', id: 'inst', widgetType: 'ComponentInstance', parentId: 'row', props: { component: 'card' } },
    { type: 'addWidget', id: 'tap', widgetType: 'Button', parentId: 'row' },
    { type: 'setQuery', id: 'list', query: { call: 'c1', args: {}, path: 'users', item: 'user' } },
    { type: 'setComponentArg', id: 'inst', param: 'name', value: { item: 'user', path: '$.name', type: 'String' } },
    { type: 'setActions', id: 'tap', trigger: 'onTap', actions: [{ type: 'snackBar', message: { item: 'user', path: '$.email', type: 'String' } }] },
  ]);
  const home = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /UserCardWidget\(\n\s+key: const ValueKey\('vf:inst'\),\n\s+name: \(jsonString\(jsonAt\(user, const <Object>\['name'\]\)\) \?\? ''\),/);
  assert.match(home, /SnackBar\(content: Text\(\(jsonString\(jsonAt\(user, const <Object>\['email'\]\)\) \?\? ''\)\)\)/);
  assert.throws(() => applyOperations(document, [{ type: 'moveWidget', id: 'tap', parentId: column }]), /no parent repeats a list with that item name/);
});

test('component callbacks run the actions each instance defines, with typed values', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'picked', type: 'String', initial: '' } },
    { type: 'addComponent', id: 'picker', rootId: 'pickerRoot', name: 'Picker', widgetType: 'Column' },
    { type: 'addWidget', id: 'choose', widgetType: 'Button', parentId: 'pickerRoot', props: { label: 'Choose' } },
    { type: 'setComponentCallbacks', id: 'picker', callbacks: [{ name: 'onPicked', params: [{ name: 'choice', type: 'String' }, { name: 'rank', type: 'int' }] }, { name: 'onCleared' }] },
    { type: 'setActions', id: 'choose', trigger: 'onTap', actions: [
      { type: 'callback', name: 'onPicked', args: { choice: { literal: 'Tea' } } },
      { type: 'snackBar', message: { literal: 'Done' } },
    ] },
    { type: 'addWidget', id: 'inst', widgetType: 'ComponentInstance', parentId: column, props: { component: 'picker' } },
    { type: 'setActions', id: 'inst', trigger: 'onPicked', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'picked' }, operation: 'set', value: { output: 'choice' } },
      { type: 'snackBar', message: { output: 'rank' } },
    ] },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  // An instance takes On tap on the whole instance and its component's callbacks; any other event is refused.
  refuse([{ type: 'setActions', id: 'inst', trigger: 'onLongPress', actions: [{ type: 'back' }] }], /Picker has no/);
  refuse([{ type: 'setActions', id: 'choose', trigger: 'onTap', actions: [{ type: 'callback', name: 'onMissing', args: {} }] }], /no callback named onMissing/);
  refuse([{ type: 'setActions', id: 'choose', trigger: 'onTap', actions: [{ type: 'callback', name: 'onPicked', args: { rank: { literal: 'x' } } }] }], /value rank must be a int/);
  refuse([{ type: 'addWidget', id: 'b', widgetType: 'Button', parentId: column }, { type: 'setActions', id: 'b', trigger: 'onTap', actions: [{ type: 'callback', name: 'onPicked', args: {} }] }], /only inside a component/);
  refuse([{ type: 'setComponentCallbacks', id: 'picker', callbacks: [{ name: 'onCleared' }] }], /onPicked is handled by 1 instance and run by 1 action/);
  refuse([{ type: 'setComponentCallbacks', id: 'picker', callbacks: [{ name: 'onPicked' }, { name: 'onPicked' }] }], /already uses the name onPicked/);
  refuse([{ type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'choice', type: 'String', initial: '' } }], /hides a variable or item named choice/);
  // An action in the handler may not reuse a callback value name as its own output.
  refuse([{ type: 'setActions', id: 'inst', trigger: 'onPicked', actions: [{ type: 'confirmDialog', title: { literal: '' }, message: { literal: '' }, cancel: 'No', confirm: 'Yes', output: 'choice' }] }], /already sets an output named choice/);
  // Renaming a callback and a value follows into the instance and the Execute callback action.
  const renamed = applyOperations(document, [{ type: 'setComponentCallbacks', id: 'picker',
    callbacks: [{ name: 'onChosen', params: [{ name: 'item', type: 'String' }, { name: 'rank', type: 'int' }] }, { name: 'onCleared' }],
    renames: { callbacks: { onPicked: 'onChosen' }, values: { onChosen: { choice: 'item' } } } }]);
  assert.deepEqual(Object.keys(renamed.widgets.inst.actions ?? {}), ['onChosen']);
  assert.deepEqual((renamed.widgets.inst.actions!.onChosen[0] as { value: unknown }).value, { output: 'item' });
  assert.deepEqual(renamed.widgets.choose.actions!.onTap[0], { type: 'callback', name: 'onChosen', args: { item: { literal: 'Tea' } } });

  const files = generate(document);
  const component = files.find((file) => file.path.endsWith('picker_widget.dart'))!.content;
  assert.match(component, /this\.onPicked,\n    this\.onCleared,/);
  assert.match(component, /final Future<void> Function\(String choice, int rank\)\? onPicked;/);
  assert.match(component, /final Future<void> Function\(\)\? onCleared;/);
  assert.match(component, /await onPicked\?\.call\('Tea', 0\);\n\s+if \(!context\.mounted\) return;/);
  const home = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /onPicked: \(choice, rank\) async \{\n\s+setState\(\(\) => picked = choice\);\n\s+ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(rank\.toString\(\)\)\)\);/);
});

test('component child widgets: each instance supplies its own content, built in the page', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'title', type: 'String', initial: 'Hi' } },
    { type: 'addComponent', id: 'frame', rootId: 'frameRoot', name: 'Frame', widgetType: 'Column' },
    { type: 'setComponentSlots', id: 'frame', slots: ['body', 'footer'] },
    { type: 'addWidget', id: 'bodySlot', widgetType: 'ChildSlot', parentId: 'frameRoot', props: { slot: 'body' } },
    { type: 'addWidget', id: 'a', widgetType: 'ComponentInstance', parentId: column, props: { component: 'frame' } },
    { type: 'addWidget', id: 'b', widgetType: 'ComponentInstance', parentId: column, props: { component: 'frame' } },
  ]);
  // Every instance gets one empty content widget per child widget.
  assert.deepEqual(document.widgets.a.children, ['a-body', 'a-footer']);
  assert.deepEqual(document.widgets['a-footer'], { type: 'SlotFill', props: { slot: 'footer' }, children: [] });
  const filled = applyOperations(document, [
    { type: 'addWidget', id: 'aText', widgetType: 'Text', parentId: 'a-body' },
    { type: 'setBinding', id: 'aText', prop: 'text', ref: { scope: 'page', name: 'title' } },
    { type: 'addWidget', id: 'bIcon', widgetType: 'Icon', parentId: 'b-body' },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(filled, operations as never), pattern);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: 'a' }], /holds exactly one content widget for each/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: 'a-body' }], /can contain only one widget/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'ChildSlot', parentId: column, props: { slot: 'body' } }], /only be inside a component/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'ChildSlot', parentId: 'frameRoot', props: { slot: 'body' } }], /placed more than once/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'ChildSlot', parentId: 'frameRoot', props: { slot: 'side' } }], /no child widget named side/);
  refuse([{ type: 'moveWidget', id: 'a-body', parentId: column }], /must be placed directly inside Component/);
  refuse([{ type: 'setComponentSlots', id: 'frame', slots: ['footer'] }], /body has a placeholder in Frame/);
  refuse([{ type: 'setComponentSlots', id: 'frame', slots: ['body', 'title'] }, { type: 'addVariable', scope: 'param', pageId: 'frame', variable: { name: 'title', type: 'String', initial: '' } }], /already uses the name title|parameter/);
  refuse([{ type: 'setComponentSlots', id: 'frame', slots: ['body', 'body'] }], /already uses the name body/);
  // Deleting a content widget clears it; the empty slot stays.
  const cleared = applyOperations(filled, [{ type: 'removeWidget', id: 'a-body' }]);
  assert.equal(cleared.widgets.a.children.length, 2);
  assert.ok(!cleared.widgets.aText);
  // A removed child widget must be empty everywhere; renames follow into placeholders and content.
  const dropped = applyOperations(filled, [{ type: 'setComponentSlots', id: 'frame', slots: ['body'] }]);
  assert.deepEqual(dropped.widgets.a.children, ['a-body']);
  assert.ok(!dropped.widgets['a-footer']);
  const withFooter = applyOperations(filled, [{ type: 'addWidget', id: 'f', widgetType: 'Text', parentId: 'b-footer' }]);
  assert.throws(() => applyOperations(withFooter, [{ type: 'setComponentSlots', id: 'frame', slots: ['body'] }]), /footer holds content in 1 instance/);
  const renamed = applyOperations(filled, [{ type: 'setComponentSlots', id: 'frame', slots: ['content', 'footer'], renames: { body: 'content' } }]);
  assert.equal(renamed.widgets.bodySlot.props.slot, 'content');
  assert.equal(renamed.widgets['a-body'].props.slot, 'content');
  // Copies of an instance keep their own content.
  const copy = applyOperations(filled, [{ type: 'duplicateWidget', id: 'a', newIds: ['c', 'c-body', 'c-footer', 'cText'] }]);
  assert.equal(copy.widgets.cText.bindings?.text.name, 'title');

  const files = generate(filled);
  const frame = files.find((file) => file.path.endsWith('frame_widget.dart'))!.content;
  assert.match(frame, /this\.body,\n    this\.footer,/);
  assert.match(frame, /final Widget\? body;\n  final Widget\? footer;/);
  assert.match(frame, /body \?\? const SizedBox\.shrink\(\)/);
  const home = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /FrameWidget\(\n\s+key: const ValueKey\('vf:a'\),\n\s+body: Text\(\n\s+title,/);
  assert.match(home, /body: Icon\(/);
  assert.doesNotMatch(home, /footer:/);
  // Content is checked where the placeholder puts it: a List view in a component Row has no bounded width.
  const inRow = applyOperations(filled, [
    { type: 'wrapWidget', id: 'bodySlot', wrapperId: 'slotRow', widgetType: 'Row' },
    { type: 'removeWidget', id: 'bIcon' },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: 'b-body' },
  ]);
  const issues = diagnose(inRow).filter((issue) => issue.widgetId === 'list');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].pageId, page.id);
  assert.match(issues[0].message, /bounded width/);
});

test('widget builders: each instance chooses a compatible component, built with the values the placeholder passes', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addComponent', id: 'input', rootId: 'inputRoot', name: 'HintInput', widgetType: 'Text' },
    { type: 'addVariable', scope: 'param', pageId: 'input', variable: { name: 'hint', type: 'String', initial: '' } },
    { type: 'setBinding', id: 'inputRoot', prop: 'text', ref: { scope: 'param', name: 'hint' } },
    { type: 'addComponent', id: 'chip', rootId: 'chipRoot', name: 'HintChip', widgetType: 'Container' },
    { type: 'addVariable', scope: 'param', pageId: 'chip', variable: { name: 'hint', type: 'String', initial: 'x' } },
    { type: 'addVariable', scope: 'param', pageId: 'chip', variable: { name: 'size', type: 'int', initial: 2 } },
    { type: 'addComponent', id: 'plain', rootId: 'plainRoot', name: 'Plain', widgetType: 'Text' },
    { type: 'addComponent', id: 'form', rootId: 'formRoot', name: 'FieldForm', widgetType: 'Column' },
    { type: 'addVariable', scope: 'param', pageId: 'form', variable: { name: 'label', type: 'String', initial: 'Name' } },
    { type: 'setComponentBuilders', id: 'form', builders: [{ name: 'field', params: [{ name: 'hint', type: 'String' }] }] },
    { type: 'addWidget', id: 'slot', widgetType: 'BuilderSlot', parentId: 'formRoot', props: { builder: 'field', preview: 'input' } },
    { type: 'setComponentArg', id: 'slot', param: 'hint', value: { variable: { scope: 'param', name: 'label' } } },
    { type: 'addWidget', id: 'a', widgetType: 'ComponentInstance', parentId: column, props: { component: 'form' } },
    { type: 'setBuilderChoice', id: 'a', builder: 'field', component: 'input' },
    { type: 'addWidget', id: 'b', widgetType: 'ComponentInstance', parentId: column, props: { component: 'form' } },
    { type: 'setBuilderChoice', id: 'b', builder: 'field', component: 'chip' },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  // An incompatible component is diagnosed before generation.
  refuse([{ type: 'setBuilderChoice', id: 'a', builder: 'field', component: 'plain' }], /Plain cannot be the widget builder field: it needs a String parameter named hint/);
  refuse([{ type: 'updateVariable', scope: 'param', pageId: 'chip', name: 'hint', variable: { name: 'hint', type: 'int', initial: 0 } }], /HintChip cannot be the widget builder field/);
  refuse([{ type: 'setBuilderChoice', id: 'a', builder: 'missing', component: 'input' }], /no widget builder named missing/);
  refuse([{ type: 'addVariable', scope: 'param', pageId: 'form', variable: { name: 'hint', type: 'String', initial: '' } }, { type: 'updateProps', id: 'slot', props: { preview: 'form' } }], /cannot contain itself \(FieldForm → FieldForm\)/);
  refuse([{ type: 'setComponentArg', id: 'slot', param: 'hint', value: { literal: 3 } }], /value hint must be a String/);
  refuse([{ type: 'setComponentArg', id: 'slot', param: 'other', value: { literal: 'x' } }], /has no value named other/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'BuilderSlot', parentId: column, props: { builder: 'field' } }], /only be inside a component/);
  refuse([{ type: 'setComponentBuilders', id: 'form', builders: [] }], /field has 1 placeholder and is chosen by 2 instances/);
  refuse([{ type: 'removeComponent', id: 'chip' }], /chosen as a widget builder or preview 1 time/);
  refuse([{ type: 'setComponentBuilders', id: 'form', builders: [{ name: 'label', params: [{ name: 'hint', type: 'String' }] }], renames: { builders: { field: 'label' } } }], /already uses the name label/);
  // Renames follow into instance choices and placeholder values.
  const renamed = applyOperations(document, [{ type: 'setComponentBuilders', id: 'form', builders: [{ name: 'input', params: [{ name: 'hint', type: 'String' }] }], renames: { builders: { field: 'input' } } }]);
  assert.deepEqual(renamed.widgets.a.builders, { input: 'input' });
  assert.equal(renamed.widgets.slot.props.builder, 'input');

  const files = generate(document);
  const form = files.find((file) => file.path.endsWith('field_form_widget.dart'))!.content;
  assert.match(form, /final Widget Function\(String hint\)\? field;/);
  assert.match(form, /field\?\.call\(label\) \?\? const SizedBox\.shrink\(\)/);
  const home = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /field: \(hint\) => HintInputWidget\(hint: hint\)/);
  assert.match(home, /field: \(hint\) => HintChipWidget\(hint: hint\)/);
  assert.match(home, /import '\.\.\/components\/hint_chip_widget\.dart';/);
  // The chosen component is checked where the placeholder builds it: a List view in a Row has no bounded width.
  const inRow = applyOperations(document, [
    { type: 'wrapWidget', id: 'slot', wrapperId: 'slotRow', widgetType: 'Row' },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: 'chipRoot' },
  ]);
  const issues = diagnose(inRow).filter((issue) => issue.widgetId === 'list');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].pageId, 'chip');
});

test('page parameters: Navigate passes typed values, required ones must be passed, and the page reads them from arguments or the URL', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addPage', id: 'detail', rootId: 'detailRoot', name: 'Detail', route: '/detail' },
    { type: 'addVariable', scope: 'param', pageId: 'detail', variable: { name: 'itemId', type: 'int', initial: 0, required: true } },
    { type: 'addVariable', scope: 'param', pageId: 'detail', variable: { name: 'label', type: 'String', initial: 'None' } },
    { type: 'addWidget', id: 'detailColumn', widgetType: 'Column', parentId: 'detailRoot' },
    { type: 'addWidget', id: 'detailText', widgetType: 'Text', parentId: 'detailColumn' },
    { type: 'setBinding', id: 'detailText', prop: 'text', ref: { scope: 'param', name: 'label' } },
    { type: 'addWidget', id: 'share', widgetType: 'Button', parentId: 'detailColumn', props: { label: 'Share' } },
    { type: 'setActions', id: 'share', trigger: 'onTap', actions: [
      { type: 'generateCurrentPageLink', output: 'currentLink' },
      { type: 'snackBar', message: { output: 'currentLink' } },
    ] },
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'picked', type: 'int', initial: 7 } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { label: 'Open' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail', args: { itemId: { variable: { scope: 'page', name: 'picked' } }, label: { literal: 'Tea' } } }] },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail' }] }], /must pass itemId, a required int parameter/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail', args: { itemId: { literal: 'x' } } }] }], /parameter itemId must be a int/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail', args: { itemId: { literal: 1 }, other: { literal: 1 } } }] }], /Detail has no parameter named other/);
  refuse([{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'param', name: 'label' }, operation: 'set', value: { literal: 'x' } }] }], /uses parameter label, which page Home does not have/);
  refuse([{ type: 'setPageActions', pageId: 'detail', trigger: 'onLoad', actions: [{ type: 'updateState', target: { scope: 'param', name: 'label' }, operation: 'set', value: { literal: 'x' } }] }], /Page parameters are read-only/);
  refuse([{ type: 'addVariable', scope: 'page', pageId: 'detail', variable: { name: 'label', type: 'String', initial: '' } }], /parameter and a state variable named label/);
  // Renaming a parameter follows into Navigate actions; removing one drops their values.
  const renamed = applyOperations(document, [{ type: 'updateVariable', scope: 'param', pageId: 'detail', name: 'itemId', variable: { name: 'productId', type: 'int', initial: 0, required: true } }]);
  assert.deepEqual(Object.keys((renamed.widgets.go.actions!.onTap[0] as { args: object }).args), ['productId', 'label']);
  const optional = applyOperations(document, [{ type: 'updateVariable', scope: 'param', pageId: 'detail', name: 'itemId', variable: { name: 'itemId', type: 'int', initial: 0 } }]);
  const dropped = applyOperations(optional, [{ type: 'removeVariable', scope: 'param', pageId: 'detail', name: 'itemId' }]);
  assert.deepEqual((dropped.widgets.go.actions!.onTap[0] as { args: object }).args, { label: { literal: 'Tea' } });

  const files = generate(document);
  const detail = files.find((file) => file.path.endsWith('detail_page.dart'))!.content;
  assert.match(detail, /const DetailPage\(\{\n    super\.key,\n    this\.itemId = 0,\n    this\.label = 'None',\n  \}\);/);
  assert.match(detail, /factory DetailPage\.fromArguments\(Map<String, Object\?> args\) => DetailPage\(\n    itemId: switch \(args\['itemId'\]\) \{ final int value => value, final String value => int\.tryParse\(value\) \?\? 0, _ => 0 \},/);
  assert.match(detail, /final int itemId;\n  final String label;/);
  assert.match(detail, /class DetailPage extends StatelessWidget/);
  assert.match(detail, /Text\(\n\s+label,/);
  assert.ok(detail.includes("final currentLink = Uri.base.resolve('/detail').replace(queryParameters: <String, String>{'itemId': itemId.toString(), 'label': label.toString()}).toString();"));
  assert.match(detail, /SnackBar\(content: Text\(currentLink\)\)/);
  const homeFile = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(homeFile, /pushNamed\('\/detail', arguments: <String, Object\?>\{'itemId': picked, 'label': 'Tea'\}\)/);
  const app = files.find((file) => file.path.endsWith('app.dart'))!.content;
  assert.match(app, /DetailPage\.routeName => DetailPage\.fromArguments\(args\),/);
  assert.match(app, /HomePage\.routeName => const HomePage\(\),/);
  assert.match(app, /arguments is Map<String, Object\?> \? arguments : uri\.queryParameters/);
  // A stateful page reads its parameters through the widget.
  const stateful = generate(applyOperations(document, [{ type: 'addVariable', scope: 'page', pageId: 'detail', variable: { name: 'seen', type: 'bool', initial: false } }]));
  assert.match(stateful.find((file) => file.path.endsWith('detail_page.dart'))!.content, /Text\(\n\s+widget\.label,/);
});

test('MethodChannel actions generate an async native bridge and a visible unsupported-target fallback', () => {
  const base = createDocument('Native', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'native', widgetType: 'Button', parentId: column, props: { label: 'Read native value' } },
    { type: 'setActions', id: 'native', trigger: 'onTap', actions: [
      { type: 'methodChannel', channel: 'dev.vibeforge/native', method: 'getValue', output: 'nativeValue' },
      { type: 'snackBar', message: { output: 'nativeValue' } },
    ] },
  ]);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import 'package:flutter\/services\.dart' show MethodChannel, MissingPluginException, PlatformException;/);
  assert.match(home, /\(const MethodChannel\('dev\.vibeforge\/native'\)\)\.invokeMethod<Object\?>\('getValue'\)/);
  assert.match(home, /on MissingPluginException/);
  assert.match(home, /Unsupported on this target/);
  assert.match(home, /Native method failed: \$\{error\.code\}/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'native', trigger: 'onTap', actions: [{ type: 'methodChannel', channel: 'bad channel', method: 'getValue', output: 'value' }] }]), /safe channel characters/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'native', trigger: 'onTap', actions: [{ type: 'methodChannel', channel: 'dev.vibeforge/native', method: 'GetValue', output: 'value' }] }]), /start lowercase/);
});

test('Container box shadow and gradients validate their stops and generate BoxDecoration', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'card', widgetType: 'Container', parentId: column, props: { width: 120, height: 60, color: '#FFFFFF', shadowColor: '#00000033', shadowBlur: 8, shadowSpread: 1, shadowOffsetX: 2, shadowOffsetY: 4 } },
    { type: 'addWidget', id: 'band', widgetType: 'Container', parentId: column, props: { height: 40, color: '#FF0000', gradient: 'linear', gradientStops: '#000000 0\n#FF5722 0.3\n#FFFFFF 1', gradientAngle: 0 } },
    { type: 'addWidget', id: 'glow', widgetType: 'Container', parentId: column, props: { height: 40, gradient: 'radial', gradientStops: '#FFEB3B\n#FF9800', gradientCenter: 'topLeft', gradientRadius: 0.8 } },
    { type: 'addWidget', id: 'down', widgetType: 'Container', parentId: column, props: { height: 40, gradient: 'linear' } },
  ]);
  const refuse = (props: Record<string, unknown>, pattern: RegExp) => assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'band', props } as never]), pattern);
  refuse({ gradientStops: '#000000' }, /needs 2–10 colors/);
  refuse({ gradientStops: '#000000 0\n#FFFFFF' }, /for every gradient color, or for none/);
  refuse({ gradientStops: '#000000 0.6\n#FFFFFF 0.2' }, /must not decrease/);
  refuse({ gradientStops: '#000000 0\n#FFFFFF 1.5' }, /from 0 to 1/);
  refuse({ gradientStops: 'red\n#FFFFFF' }, /Gradient color red must be/);
  refuse({ shadowBlur: -1 }, /Shadow blur radius must be between 0 and 1000/);
  // A gradient that is turned off is not checked.
  applyOperations(document, [{ type: 'updateProps', id: 'band', props: { gradient: 'none', gradientStops: 'x' } }]);

  const home = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(home, /boxShadow: \[BoxShadow\(\n\s+color: const Color\(0x33000000\),\n\s+blurRadius: 8\.0,\n\s+spreadRadius: 1\.0,\n\s+offset: Offset\(2\.0, 4\.0\),/);
  assert.match(home, /color: const Color\(0xFFFFFFFF\),\n\s+boxShadow/);
  assert.match(home, /gradient: LinearGradient\(\n\s+begin: Alignment\.topCenter,\n\s+end: Alignment\.bottomCenter,\n\s+colors: \[Color\(0xFF000000\), Color\(0xFFFF5722\), Color\(0xFFFFFFFF\)\],\n\s+stops: \[0\.0, 0\.3, 1\.0\],\n\s+transform: GradientRotation\(-1\.570796\),/);
  assert.doesNotMatch(home, /0xFFFF0000/, 'the fill color under a gradient is left out');
  assert.match(home, /gradient: const RadialGradient\(\n\s+center: Alignment\.topLeft,\n\s+radius: 0\.8,\n\s+colors: \[Color\(0xFFFFEB3B\), Color\(0xFFFF9800\)\],\n\s+\),/);
  assert.match(home, /gradient: const LinearGradient\(\n\s+begin: Alignment\.topCenter,\n\s+end: Alignment\.bottomCenter,\n\s+colors: \[Color\(0xFF3F51B5\), Color\(0xFF00BCD4\)\],\n\s+stops: \[0\.0, 1\.0\],\n\s+\),/);
});

test('a page holds one body plus a floating action button, a drawer and an end drawer, with drawer actions', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'fab', widgetType: 'FloatingActionButton', parentId: home.rootId, props: { icon: 'add', label: 'New', location: 'centerFloat' } },
    { type: 'setActions', id: 'fab', trigger: 'onTap', actions: [{ type: 'openEndDrawer' }] },
    { type: 'addWidget', id: 'drawer', widgetType: 'Drawer', parentId: home.rootId, props: { width: 280 } },
    { type: 'addWidget', id: 'menu', widgetType: 'Column', parentId: 'drawer' },
    { type: 'addWidget', id: 'close', widgetType: 'Button', parentId: 'menu', props: { label: 'Close' } },
    { type: 'setActions', id: 'close', trigger: 'onTap', actions: [{ type: 'closeDrawers' }] },
    { type: 'addWidget', id: 'end', widgetType: 'EndDrawer', parentId: home.rootId },
    { type: 'addWidget', id: 'open', widgetType: 'Button', parentId: column, props: { label: 'Menu' } },
    { type: 'setActions', id: 'open', trigger: 'onTap', actions: [{ type: 'openDrawer' }] },
  ]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'Drawer', parentId: home.rootId }], /only one drawer/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'Text', parentId: home.rootId }], /one body widget/);
  refuse([{ type: 'addWidget', id: 'x', widgetType: 'FloatingActionButton', parentId: column }], /must be placed directly inside Page/);
  refuse([{ type: 'removeWidget', id: 'drawer' }], /Home has no drawer/);
  // Palette insertion puts page parts on the page whatever is selected, and refuses a second one.
  assert.deepEqual(insertionTarget(base, column, 'Drawer'), { parentId: home.rootId });
  assert.equal(insertionTarget(document, 'close', 'Drawer'), undefined);

  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /body: SafeArea\(child: Builder\(builder: \(context\) => Column\(/);
  assert.match(page, /floatingActionButton: Builder\(builder: \(context\) => FloatingActionButton\.extended\(/);
  assert.match(page, /icon: const Icon\(Icons\.add\),\n\s+label: Text\('New'\),/);
  assert.match(page, /floatingActionButtonLocation: FloatingActionButtonLocation\.centerFloat,/);
  assert.match(page, /drawer: Drawer\(\n\s+key: const ValueKey\('vf:drawer'\),\n\s+width: 280\.0,\n\s+child: Builder\(builder: \(context\) => Column\(/);
  assert.match(page, /endDrawer: Drawer\(\n\s+key: const ValueKey\('vf:end'\),\n\s+\),/);
  assert.match(page, /Scaffold\.maybeOf\(context\)\?\.openDrawer\(\);/);
  assert.match(page, /Scaffold\.maybeOf\(context\)\?\.closeDrawer\(\);\n\s+Scaffold\.maybeOf\(context\)\?\.closeEndDrawer\(\);/);
  // Without a drawer the body is generated directly, as before.
  assert.doesNotMatch(generate(base).find((file) => file.path.includes('/pages/'))!.content, /Builder\(/);
});

test('the app bar takes its settings and up to ten action buttons with their own actions', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const document = applyOperations(base, [
    { type: 'updateProps', id: home.rootId, props: { appBarDefaultButton: false, appBarCenterTitle: true, appBarColor: '#3F51B5', appBarForegroundColor: '#FFFFFF', appBarElevation: 4 } },
    { type: 'addWidget', id: 'search', widgetType: 'AppBarAction', parentId: home.rootId, props: { icon: 'search', tooltip: 'Search' } },
    { type: 'setActions', id: 'search', trigger: 'onTap', actions: [{ type: 'snackBar', message: { literal: 'Searching' } }] },
    { type: 'addWidget', id: 'more', widgetType: 'AppBarAction', parentId: home.rootId, props: { icon: 'menu' } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: home.rootId, props: { showAppBar: false } }]), /App bar actions need Show app bar turned on/);
  const many = Array.from({ length: 9 }, (_, index) => ({ type: 'addWidget', id: `a${index}`, widgetType: 'AppBarAction', parentId: home.rootId }));
  assert.throws(() => applyOperations(document, many as never), /at most 10 app bar actions/);
  assert.equal(insertionTarget(document, base.widgets[home.rootId].children[0], 'AppBarAction')?.parentId, home.rootId);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /appBar: AppBar\(\n\s+title: Text\('App'\),\n\s+automaticallyImplyLeading: false,\n\s+centerTitle: true,\n\s+backgroundColor: const Color\(0xFF3F51B5\),\n\s+foregroundColor: const Color\(0xFFFFFFFF\),\n\s+elevation: 4\.0,\n\s+actions: \[IconButton\(/);
  assert.match(page, /tooltip: 'Search',\n\s+icon: const Icon\(Icons\.search\),\n\s+onPressed: \(\) \{\n\s+ScaffoldMessenger/);
  assert.match(page, /icon: const Icon\(Icons\.menu\),\n\s+onPressed: \(\) \{\},/);
});

test('an end drawer that app bar actions leave without a menu button is reported until an action opens it', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'end', widgetType: 'EndDrawer', parentId: home.rootId },
    { type: 'addWidget', id: 'search', widgetType: 'AppBarAction', parentId: home.rootId },
  ]);
  const warnings = diagnose(document).filter((issue) => issue.widgetId === 'end');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].severity, 'warning');
  assert.match(warnings[0].message, /no menu button for the end drawer/);
  const opened = applyOperations(document, [{ type: 'setActions', id: 'search', trigger: 'onTap', actions: [{ type: 'openEndDrawer' }] }]);
  assert.deepEqual(diagnose(opened).filter((issue) => issue.widgetId === 'end'), []);
});

test('a page view swipes between its children, exposes the current page and is moved by Control page view', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'pages', widgetType: 'PageView', parentId: column, props: { initialPage: 5, height: 200 } },
    { type: 'addWidget', id: 'p1', widgetType: 'Text', parentId: 'pages', props: { text: 'One' } },
    { type: 'addWidget', id: 'p2', widgetType: 'Text', parentId: 'pages', props: { text: 'Two' } },
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'seen', type: 'int', initial: 0 } },
    { type: 'setActions', id: 'pages', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'seen' }, operation: 'set', value: { widget: 'pages' } }] },
    { type: 'addWidget', id: 'next', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'next', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'pages', operation: 'next' }, { type: 'controlPageView', widget: 'pages', operation: 'jump', index: { variable: { scope: 'page', name: 'seen' } } }] },
  ]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  // An initial page past the last starts on the last.
  assert.match(page, /final _pageController1 = PageController\(initialPage: 1\);/);
  assert.match(page, /int _pageIndex1 = 1;/);
  assert.match(page, /_pageController1\.dispose\(\);/);
  assert.match(page, /onPageChanged: \(index\) \{\n\s+setState\(\(\) => _pageIndex1 = index\);\n\s+setState\(\(\) => seen = _pageIndex1\);/);
  assert.match(page, /if \(_pageController1\.hasClients\) \{\n\s+await _pageController1\.nextPage\(duration: const Duration\(milliseconds: 300\), curve: Curves\.ease\);/);
  assert.match(page, /animateToPage\(\(seen\)\.clamp\(0, 1\),/);
  assert.match(page, /Stack\(\n\s+children: \[\n\s+PageView\(/);
  assert.match(page, /alignment: const Alignment\(0\.0, 1\.0\),\n\s+child: Padding\(\n\s+padding: const EdgeInsets\.all\(12\.0\),/);
  assert.match(page, /children: List\.generate\(2, \(page\) => AnimatedContainer\(/);
  assert.match(page, /width: _pageIndex1 == page \? 24\.0 : 8\.0,/);
  assert.doesNotMatch(page, /NeverScrollableScrollPhysics|KeepAlivePage/);
  assert.equal(generate(document).some((file) => file.path.endsWith('keep_alive.dart')), false);
  const alive = generate(applyOperations(document, [{ type: 'updateProps', id: 'pages', props: { keepAlive: true } }]));
  assert.match(alive.find((file) => file.path.includes('/pages/'))!.content, /import '\.\.\/keep_alive\.dart';[\s\S]*KeepAlivePage\(child: Text\(/);
  assert.match(alive.find((file) => file.path.endsWith('keep_alive.dart'))!.content, /with AutomaticKeepAliveClientMixin/);
  const locked = generate(applyOperations(document, [{ type: 'updateProps', id: 'pages', props: { allowSwipe: false, indicatorOutline: true, showIndicator: true, margin: 4 } }])).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(locked, /physics: const NeverScrollableScrollPhysics\(\)/);
  assert.match(locked, /border: _pageIndex1 == page \? null : Border\.all\(color: const Color\(0xFFCAC4D0\)\)/);
  assert.match(locked, /child: Padding\(\n\s+padding: const EdgeInsets\.all\(4\.0\),\n\s+child: Stack\(/);
  const set = (actions: unknown) => applyOperations(document, [{ type: 'setActions', id: 'next', trigger: 'onTap', actions } as never]);
  assert.throws(() => set([{ type: 'setFormField', widget: 'pages', value: { literal: 1 } }]), /Use Control page view/);
  assert.throws(() => set([{ type: 'controlPageView', widget: 'p1', operation: 'next' }]), /needs a Page view/);
  assert.throws(() => set([{ type: 'controlPageView', widget: 'pages', operation: 'jump' }]), /needs an index/);
  assert.throws(() => set([{ type: 'controlPageView', widget: 'pages', operation: 'next', index: { literal: 1 } }]), /takes no index/);
  assert.throws(() => set([{ type: 'controlPageView', widget: 'pages', operation: 'jump', index: { literal: -1 } }]), /cannot be negative/);
  assert.throws(() => applyOperations(document, [{ type: 'removeWidget', id: 'pages' }]), /Page view/);
  // In a Row the page view has no bounded width.
  const row = applyOperations(base, [
    { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column },
    { type: 'addWidget', id: 'pages', widgetType: 'PageView', parentId: 'row' },
  ]);
  assert.match(diagnose(row).find((issue) => issue.widgetId === 'pages')!.message, /bounded width/);
});

test('a page view from the palette starts with three pages, and Active page only changes the canvas', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const operations = planDrop(base, { newId: 'pv', widgetType: 'PageView' }, column, 'inside')!;
  assert.deepEqual(operations.map((operation) => operation.type === 'addWidget' && [operation.id, operation.widgetType, operation.parentId]), [
    ['pv', 'PageView', column], ['pv-1', 'Container', 'pv'], ['pv-2', 'Container', 'pv'], ['pv-3', 'Container', 'pv'],
  ]);
  assert.deepEqual(starterOperations('Text', 't'), []);
  const document = applyOperations(base, operations);
  assert.equal(document.widgets.pv.children.length, 3);
  const page = (doc: typeof document) => generate(doc).find((file) => file.path.includes('/pages/'))!.content;
  assert.equal(page(applyOperations(document, [{ type: 'updateProps', id: 'pv', props: { activePage: 2 } }])), page(document));
});

test('a page view repeats one kept-alive page per API item, counts its dots from the list and finds the last loaded page', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const call = {
    id: 'c1', name: 'List users', method: 'GET' as const, url: 'https://api.example.com/users', headers: [], params: [], body: '',
    variables: [], paths: [{ name: 'users', path: '$.data', type: 'List' as const }],
  };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addWidget', id: 'pv', widgetType: 'PageView', parentId: column, props: { keepAlive: true, initialPage: 4 } },
    { type: 'addWidget', id: 'name', widgetType: 'Text', parentId: 'pv' },
    { type: 'setQuery', id: 'pv', query: { call: 'c1', args: {}, path: 'users', item: 'user' } },
    { type: 'setItemBinding', id: 'name', prop: 'text', binding: { item: 'user', path: '$.name', type: 'String' } },
    { type: 'addWidget', id: 'last', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'last', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'pv', operation: 'last' }] },
  ]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /PageController\(initialPage: 4\)/, 'the initial page is not clamped before the list loads');
  assert.match(page, /for \(final \(userIndex, user\) in userList\.indexed\)\n\s+KeepAlivePage\(child: Text\(/);
  assert.match(page, /List\.generate\(userList\.length, \(page\) =>/);
  assert.match(page, /animateToPage\(\(_pageController1\.position\.maxScrollExtent \/ _pageController1\.position\.viewportDimension\)\.round\(\),/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'second', widgetType: 'Text', parentId: 'pv' }]), /exactly one child/);
});

test('infinite scroll loads pages with paging values, and refuses misuse', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const call = {
    id: 'c1', name: 'Feed', method: 'GET' as const, url: 'https://api.example.com/feed', headers: [], params: [], body: '',
    variables: [{ name: 'page', type: 'int' as const, initial: 0 }, { name: 'after', type: 'String' as const, initial: '' }, { name: 'flag', type: 'bool' as const, initial: false }],
    paths: [{ name: 'posts', path: '$.posts', type: 'List' as const }, { name: 'next', path: '$.next', type: 'String' as const }],
  };
  const query = { call: 'c1', args: {}, path: 'posts', item: 'post', infinite: true as const, paging: { page: 'nextPageIndex' as const, after: { lastResponse: 'next' } } };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: column, props: { shrinkWrap: true, spacing: 3 } },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: 'list' },
    { type: 'setQuery', id: 'list', query },
    { type: 'setItemBinding', id: 'title', prop: 'text', binding: { item: 'post', path: '$.title', type: 'String' } },
  ]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /ListView\.separated\(/);
  assert.match(page, /itemCount: _pagedItems1\.length \+ \(_pagedDone1 \? 0 : 1\),/);
  assert.match(page, /await FeedCall\.call\(page: _pagedPages1, after: \(FeedCall\.next\(_pagedLast1\?\.jsonBody\) \?\? ''\)\);/);
  assert.match(page, /if \(postIndex >= _pagedItems1\.length\) \{\n\s+return _pagedFailed1\n\s+\? Center\(child: TextButton\(onPressed: \(\) => setState\(\(\) => _pagedFailed1 = false\), child: const Text\('Retry'\)\)\)/);
  assert.match(page, /final post = _pagedItems1\[postIndex\];/);
  assert.match(page, /separatorBuilder: \(context, index\) => const SizedBox\(height: 3\.0\)/);
  assert.doesNotMatch(page, /FutureBuilder/);
  // Without a paging value that reads them, no page counter or last response is kept.
  const plain = generate(applyOperations(document, [{ type: 'setQuery', id: 'list', query: { ...query, paging: undefined } as never }])).find((file) => file.path.includes('/pages/'))!.content;
  assert.doesNotMatch(plain, /_pagedPages1|_pagedLast1/);
  const refuse = (next: unknown, pattern: RegExp) => assert.throws(() => applyOperations(document, [{ type: 'setQuery', id: 'list', query: next } as never]), pattern);
  refuse({ ...query, infinite: undefined }, /need infinite scroll turned on/);
  refuse({ ...query, paging: { flag: 'loadedItems' } }, /is an int, but flag is bool/);
  refuse({ ...query, paging: { page: { lastResponse: 'posts' } } }, /holds a single value/);
  refuse({ ...query, paging: { missing: 'nextPageIndex' } }, /no variable named missing/);
  refuse({ ...query, args: { page: { literal: 1 } } }, /a value and a paging value/);
  const column2 = applyOperations(document, [
    { type: 'addWidget', id: 'col', widgetType: 'Column', parentId: column },
    { type: 'addWidget', id: 'cell', widgetType: 'Text', parentId: 'col' },
  ]);
  assert.throws(() => applyOperations(column2, [{ type: 'setQuery', id: 'col', query: { call: 'c1', args: {}, path: 'posts', item: 'p', infinite: true } } as never]), /Infinite scroll needs a List view, Grid view or Page view/);
});

test('pull to refresh wraps lists in a RefreshIndicator, drops stale pages and is refused where it cannot work', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const call = {
    id: 'c1', name: 'Feed', method: 'GET' as const, url: 'https://api.example.com/feed', headers: [], params: [], body: '',
    variables: [{ name: 'page', type: 'int' as const, initial: 0 }], paths: [{ name: 'posts', path: '$.posts', type: 'List' as const }],
  };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addWidget', id: 'list', widgetType: 'ListView', parentId: column },
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: 'list' },
    { type: 'addWidget', id: 'grid', widgetType: 'GridView', parentId: column },
    { type: 'addWidget', id: 'cell', widgetType: 'Text', parentId: 'grid' },
    { type: 'setQuery', id: 'list', query: { call: 'c1', args: {}, path: 'posts', item: 'post', infinite: true, refresh: true, paging: { page: 'nextPageIndex' } } },
    { type: 'setQuery', id: 'grid', query: { call: 'c1', args: { page: { literal: 2 } }, path: 'posts', item: 'cellItem', refresh: true } },
  ]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /RefreshIndicator\(\n\s+onRefresh: _refreshPage1,\n\s+child: ListView\.builder\(\n\s+key: const ValueKey\('vf:list'\),\n\s+physics: const AlwaysScrollableScrollPhysics\(\),/);
  assert.match(page, /Future<void> _refreshPage1\(\) async \{\n\s+final generation = \+\+_pagedGeneration1;\n\s+final response = await FeedCall\.call\(page: 0\);/);
  assert.match(page, /final generation = _pagedGeneration1;\n\s+final response = await FeedCall\.call\(page: _pagedPages1\);\n\s+if \(!mounted \|\| generation != _pagedGeneration1\) return;/);
  assert.match(page, /_pagedItems1\n\s+\.\.clear\(\)\n\s+\.\.addAll\(page\);\n\s+_pagedPages1 = 1;/);
  // A list that loads once keeps its items unless the new response succeeds.
  assert.match(page, /RefreshIndicator\(\n\s+onRefresh: \(\) async \{\n\s+final next = FeedCall\.call\(page: 2\);\n\s+final response = await next;\n\s+if \(!context\.mounted\) return;\n\s+if \(!response\.succeeded\) \{\n\s+ScaffoldMessenger/);
  assert.match(page, /setState\(\(\) \{\n\s+_apiQuery1 = next;\n\s+\}\);/);
  assert.match(page, /GridView\.count\(\n\s+key: const ValueKey\('vf:grid'\),\n\s+physics: const AlwaysScrollableScrollPhysics\(\),/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'list', props: { direction: 'horizontal' } }]), /needs a vertical List view/);
  const pageView = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addWidget', id: 'pv', widgetType: 'PageView', parentId: column },
    { type: 'addWidget', id: 'slide', widgetType: 'Text', parentId: 'pv' },
  ]);
  assert.throws(() => applyOperations(pageView, [{ type: 'setQuery', id: 'pv', query: { call: 'c1', args: {}, path: 'posts', item: 'p', refresh: true } }]), /needs a List view or Grid view/);
});

test('responsive visibility hides widgets by screen size from the theme breakpoints', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'wide', widgetType: 'Text', parentId: column },
    { type: 'setHiddenOn', id: 'wide', sizes: ['tablet', 'mobile'] },
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'shown', type: 'bool', initial: true } },
    { type: 'setVisibility', id: 'wide', ref: { scope: 'page', name: 'shown' } },
  ]);
  assert.deepEqual(document.widgets.wide.hiddenOn, ['mobile', 'tablet'], 'kept in narrow-to-wide order');
  const files = generate(document);
  const page = files.find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /import '\.\.\/responsive\.dart';/);
  assert.match(page, /Visibility\(\n\s+visible: shown && !const \{ScreenSize\.mobile, ScreenSize\.tablet\}\.contains\(screenSizeOf\(context\)\),/);
  assert.match(files.find((file) => file.path.endsWith('responsive.dart'))!.content, /const double kBreakpointSmall = 600\.0;/);
  const custom = generate(applyOperations(document, [{ type: 'setBreakpoints', breakpoints: { small: 480, medium: 768, large: 1024 } }]));
  assert.match(custom.find((file) => file.path.endsWith('responsive.dart'))!.content, /kBreakpointMedium = 768\.0;[\s\S]*kBreakpointLarge = 1024\.0;/);
  const cleared = applyOperations(document, [{ type: 'setHiddenOn', id: 'wide', sizes: [] }]);
  assert.equal(cleared.widgets.wide.hiddenOn, undefined);
  assert.equal(generate(cleared).some((file) => file.path.endsWith('responsive.dart')), false);
  assert.equal(screenSizeAt(defaultBreakpoints, 599), 'mobile');
  assert.equal(screenSizeAt(defaultBreakpoints, 600), 'tablet');
  assert.equal(screenSizeAt(defaultBreakpoints, 1199), 'tabletLandscape');
  assert.equal(screenSizeAt(defaultBreakpoints, 1200), 'desktop');
  assert.throws(() => applyOperations(document, [{ type: 'setBreakpoints', breakpoints: { small: 900, medium: 600, large: 1200 } }]), /must grow/);
  assert.throws(() => applyOperations(document, [{ type: 'setHiddenOn', id: 'wide', sizes: ['mobile', 'mobile'] }]), /each hidden screen size once/);
  assert.throws(() => applyOperations(document, [{ type: 'setHiddenOn', id: home.rootId, sizes: ['mobile'] }]), /page cannot be hidden by screen size/);
});

test('a page refuses a condition with a page message', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const document = applyOperations(base, [{ type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'shown', type: 'bool', initial: true } }]);
  assert.throws(() => applyOperations(document, [{ type: 'setVisibility', id: home.rootId, ref: { scope: 'page', name: 'shown' } }]), /A page cannot be hidden by a condition/);
});

test('responsive values pick a number per screen size and fall back to the next narrower one', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, props: { width: 100, padding: 4 } },
    { type: 'setResponsive', id: 'box', prop: 'width', values: { desktop: 400, tablet: 200 } },
    { type: 'setResponsive', id: 'box', prop: 'padding', values: { tabletLandscape: 16 } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: column, props: { fontSize: 12 } },
  ]);
  assert.deepEqual(document.widgets.box.responsive, { width: { tablet: 200, desktop: 400 }, padding: { tabletLandscape: 16 } });
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /width: responsiveValue\(context, 100\.0, tablet: 200\.0, desktop: 400\.0\),/);
  assert.match(page, /padding: EdgeInsets\.all\(responsiveValue\(context, 4\.0, tabletLandscape: 16\.0\)\),/);
  assert.match(page, /import '\.\.\/responsive\.dart';/);
  const box = document.widgets.box;
  assert.deepEqual((['mobile', 'tablet', 'tabletLandscape', 'desktop'] as const).map((size) => responsiveValueAt(box, 'width', size, 100)), [100, 200, 200, 400]);
  assert.deepEqual((['mobile', 'tablet', 'tabletLandscape', 'desktop'] as const).map((size) => responsiveValueAt(box, 'padding', size, 4)), [4, 4, 16, 16]);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  refuse([{ type: 'setResponsive', id: 'box', prop: 'color', values: { tablet: 1 } }], /cannot take a responsive value/);
  refuse([{ type: 'setResponsive', id: 'label', prop: 'fontSize', values: { tablet: 0 } }], /responsive values must be numbers from 1/);
  refuse([{ type: 'updateProps', id: 'box', props: { width: null } }], /Give Width a Mobile value/);
  refuse([{ type: 'updateProps', id: 'box', props: { paddingTop: 2 } }], /one value for every side/);
  refuse([
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'size', type: 'double', initial: 3 } },
    { type: 'setResponsive', id: 'label', prop: 'fontSize', values: { tablet: 20 } },
    { type: 'setBinding', id: 'label', prop: 'fontSize', ref: { scope: 'page', name: 'size' } },
  ], /bound to a variable/);
  const fixed = applyOperations(document, [{ type: 'setResponsive', id: 'box', prop: 'width', values: null }, { type: 'setResponsive', id: 'box', prop: 'padding', values: {} }]);
  assert.equal(fixed.widgets.box.responsive, undefined);
  assert.equal(generate(fixed).some((file) => file.path.endsWith('responsive.dart')), false);
});

test('a Container paints every shadow in order, the first from its shadow fields and the rest from More shadows', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'card', widgetType: 'Container', parentId: column, props: {
    width: 100, height: 60, color: '#ffffff', shadowColor: '#00000014', shadowBlur: 16, shadowOffsetY: 4, moreShadows: '#0000000D 2 0 0 1\n#4160d733 24 -4 0 12',
  } }]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /boxShadow: \[BoxShadow\(\s*color: const Color\(0x14000000\),\s*blurRadius: 16\.0,\s*offset: Offset\(0\.0, 4\.0\),?\s*\), BoxShadow\(\s*color: const Color\(0x0D000000\),\s*blurRadius: 2\.0,\s*offset: Offset\(0\.0, 1\.0\),?\s*\), BoxShadow\(\s*color: const Color\(0x334160D7\),\s*blurRadius: 24\.0,\s*spreadRadius: -4\.0,\s*offset: Offset\(0\.0, 12\.0\),?\s*\)\]/);
  for (const bad of ['red 1 0 0 0', '#000000 -1 0 0 0', '#000000 1 0 0', Array(9).fill('#000000 1 0 0 0').join('\n')]) {
    assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'card', props: { moreShadows: bad } }]), /More shadows/, bad);
  }
});

test('a vector dash pattern is validated and drawn along the path', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'v', widgetType: 'VectorPath', parentId: column, props: { strokeColor: '#000000', dashPattern: '6 2 1' } }]);
  assert.match(generate(document).find((file) => file.path.includes('/pages/'))!.content, /dash: const \[6\.0, 2\.0, 1\.0\]/);
  for (const bad of ['0 0', '4 -1', 'dots', Array(17).fill('1').join(' ')]) {
    assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'v', props: { dashPattern: bad } }]), /dash pattern/, bad);
  }
  const solid = applyOperations(document, [{ type: 'updateProps', id: 'v', props: { dashPattern: '' } }]);
  assert.doesNotMatch(generate(solid).find((file) => file.path.includes('/pages/'))!.content, /dash:/);
});

test('a Navigate action without back navigation replaces the back stack, like a tab switch', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addPage', id: 'wallet', rootId: 'walletRoot', name: 'Wallet', route: '/wallet' },
    { type: 'addWidget', id: 'tab', widgetType: 'Button', parentId: column, props: { label: 'Wallet' } },
    { type: 'setActions', id: 'tab', trigger: 'onTap', actions: [{ type: 'navigate', page: 'wallet', allowBack: false }] },
    { type: 'addWidget', id: 'detail', widgetType: 'Button', parentId: column, props: { label: 'Detail' } },
    { type: 'setActions', id: 'detail', trigger: 'onTap', actions: [{ type: 'navigate', page: 'wallet' }] },
  ]);
  const page = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(page, /Navigator\.of\(context\)\.pushNamedAndRemoveUntil\('\/wallet', \(route\) => false\);/);
  assert.match(page, /Navigator\.of\(context\)\.pushNamed\('\/wallet'\);/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'tab', trigger: 'onTap', actions: [{ type: 'navigate', page: 'wallet', allowBack: true } as never] }]), /Allow back navigation/);
});

test('conditional values pick the first case that holds, else the fixed value, and follow renames', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const is = (value: string) => ({ combine: 'and' as const, terms: [{ left: { variable: { scope: 'page' as const, name: 'period' } }, op: '==' as const, right: { literal: value } }] });
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'period', type: 'String', initial: '1D' } },
    { type: 'addVariable', scope: 'app', variable: { name: 'dark', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'tab', widgetType: 'Container', parentId: column, props: { width: 40, borderRadius: 6 } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: 'tab', props: { text: '5D', color: '#0b0b0f' } },
    { type: 'setConditional', id: 'tab', prop: 'color', cases: [{ condition: is('5D'), value: '#2b2d2e' }] },
    { type: 'setConditional', id: 'tab', prop: 'borderColor', cases: [{ condition: is('5D'), value: '#4160d7' }] },
    { type: 'setConditional', id: 'tab', prop: 'borderWidth', cases: [{ condition: is('5D'), value: 2 }] },
    { type: 'setConditional', id: 'label', prop: 'color', cases: [
      { condition: is('5D'), value: '#ffffff' },
      { condition: { combine: 'and', terms: [{ left: { variable: { scope: 'app', name: 'dark' } }, op: '==', right: { literal: true } }] }, value: '#eeeeee' },
    ] },
    { type: 'setConditional', id: 'label', prop: 'text', cases: [{ condition: is('5D'), value: '5 days' }] },
    // A border only while chosen: the width set under no fixed border color still applies to the conditional one.
    { type: 'addWidget', id: 'card', widgetType: 'Container', parentId: column, props: { borderRadius: 12, borderWidth: 2 } },
    { type: 'setConditional', id: 'card', prop: 'borderColor', cases: [{ condition: is('1M'), value: '#4160d7' }] },
  ]);
  const page = generate(document).find((file) => file.path.includes('/pages/'))!.content;
  assert.match(page, /decoration: BoxDecoration\(\s*color: period == '5D' \? const Color\(0xFF2B2D2E\) : null,/);
  assert.match(page, /border: period == '5D' \? Border\.all\(color: const Color\(0xFF4160D7\), width: period == '5D' \? 2\.0 : 1\.0\) : null,/);
  assert.match(page, /color: period == '5D' \? const Color\(0xFFFFFFFF\) : AppState\.instance\.dark == true \? const Color\(0xFFEEEEEE\) : const Color\(0xFF0B0B0F\)/);
  assert.match(page, /period == '5D' \? '5 days' : '5D',/);
  assert.match(page, /border: period == '1M' \? Border\.all\(color: const Color\(0xFF4160D7\), width: 2\.0\) : null,/);
  // The page listens to app state, so a case reading it follows changes.
  assert.match(page, /ListenableBuilder\(\s*listenable: AppState\.instance/);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  refuse([{ type: 'setConditional', id: 'tab', prop: 'width', cases: [{ condition: is('1D'), value: 10 }] }], /cannot take a conditional value/);
  refuse([{ type: 'setConditional', id: 'tab', prop: 'color', cases: [{ condition: is('1D'), value: 'red' }] }], /#RRGGBB/);
  refuse([{ type: 'setConditional', id: 'label', prop: 'text', cases: [{ condition: is('1D'), value: null }] }], /is required/);
  refuse([{ type: 'setConditional', id: 'tab', prop: 'color', cases: [{ condition: { combine: 'and', terms: [{ left: { variable: { scope: 'page', name: 'missing' } }, op: '==', right: { literal: 'x' } }] }, value: '#000000' }] }], /does not exist/);
  refuse([{ type: 'setBinding', id: 'label', prop: 'text', ref: { scope: 'page', name: 'period' } }], /cannot also take a conditional value/);
  refuse([{ type: 'removeVariable', scope: 'page', pageId: home.id, name: 'period' }], /period/);
  const renamed = applyOperations(document, [{ type: 'updateVariable', scope: 'page', pageId: home.id, name: 'period', variable: { name: 'range', type: 'String', initial: '1D' } }]);
  assert.match(generate(renamed).find((file) => file.path.includes('/pages/'))!.content, /range == '5D' \? '5 days' : '5D'/);
  const fixed = applyOperations(document, [{ type: 'setConditional', id: 'tab', prop: 'color', cases: null }, { type: 'setConditional', id: 'tab', prop: 'borderColor', cases: [] }, { type: 'setConditional', id: 'tab', prop: 'borderWidth', cases: null }]);
  assert.equal(fixed.widgets.tab.conditional, undefined);
  assert.equal(evaluateCondition(is('5D'), (source) => ('literal' in source ? source.literal : '5D')), true);
  assert.equal(evaluateCondition(is('5D'), (source) => ('literal' in source ? source.literal : '1D')), false);
  assert.equal(evaluateCondition(is('5D'), (source) => ('literal' in source ? source.literal : undefined)), undefined);
  assert.equal(evaluateCondition({ combine: 'or', terms: [{ left: { variable: { scope: 'page', name: 'n' } }, op: '>=', right: { literal: 3 } }] }, (source) => ('literal' in source ? source.literal : 3)), true);
});

test('action blocks run with typed parameters and return values at App, Page and Component level', () => {
  let document = createDocument('Shop', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  const total = { id: 'total', name: 'totalCost', params: [{ name: 'price', type: 'double' as const, initial: 0 }, { name: 'qty', type: 'int' as const, initial: 1 }], actions: [
    { type: 'updateState' as const, target: { scope: 'app' as const, name: 'orders' }, operation: 'increment' as const },
  ], returns: { type: 'double' as const, value: { output: 'price' } } };
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'app', variable: { name: 'orders', type: 'int', initial: 0 } },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'shown', type: 'String', initial: '' } },
    { type: 'setActionBlock', owner: null, block: total },
    { type: 'setActionBlock', owner: page.id, block: { id: 'greet', name: 'greet', params: [{ name: 'who', type: 'String', initial: 'you' }], actions: [
      { type: 'updateState', target: { scope: 'page', name: 'shown' }, operation: 'set', value: { output: 'who' } },
      { type: 'actionBlock', block: 'total', args: { price: { literal: 2.5 } }, output: 'cost' },
      { type: 'snackBar', message: { output: 'cost' } },
    ] } },
    { type: 'addWidget', id: 'buy', widgetType: 'Button', parentId: column, props: { label: 'Buy' } },
    { type: 'setActions', id: 'buy', trigger: 'onTap', actions: [
      { type: 'actionBlock', block: 'greet', args: { who: { literal: 'Ada' } } },
      { type: 'actionBlock', block: 'total', args: { qty: { literal: 3 } }, output: 'paid' },
      { type: 'snackBar', message: { output: 'paid' } },
    ] },
  ]);
  const refuse = (operations: Parameters<typeof applyOperations>[1], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  // App level blocks see only app state; page blocks only run on their page.
  refuse([{ type: 'setActionBlock', owner: null, block: { id: 'bad', name: 'bad', actions: [{ type: 'updateState', target: { scope: 'page', name: 'shown' }, operation: 'set', value: { literal: 'x' } }] } }], /page variable shown, which does not exist on App level/);
  refuse([
    { type: 'addPage', id: 'other', rootId: 'other-root', name: 'Other', route: '/other' },
    { type: 'setPageActions', pageId: 'other', trigger: 'onLoad', actions: [{ type: 'actionBlock', block: 'greet', args: {} }] },
  ], /Other cannot use/);
  refuse([{ type: 'setActionBlock', owner: page.id, block: { id: 'clash', name: 'clash', params: [{ name: 'shown', type: 'int', initial: 0 }], actions: [] } }], /parameter named shown, like a page variable/);
  refuse([{ type: 'setActionBlock', owner: null, block: { ...total, returns: { type: 'int', value: { output: 'price' } } } }], /must be a int; the chosen value is double/);
  refuse([{ type: 'setActionBlock', owner: null, block: { id: 'loop', name: 'loop', actions: [{ type: 'actionBlock', block: 'loop', args: {} }] } }], /loop runs itself \(loop → loop\)/);
  refuse([{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'actionBlock', block: 'greet', args: {}, output: 'x' }] }], /greet returns no value/);
  refuse([{ type: 'removeActionBlock', id: 'total' }], /totalCost is run by 2 actions/);
  refuse([{ type: 'setActionBlock', owner: page.id, block: total }], /cannot move to another level/);
  refuse([{ type: 'removeVariable', scope: 'page', pageId: page.id, name: 'shown' }], /used in 1 place/);

  // Renaming a parameter follows into the block and every caller; a removed parameter's values are dropped.
  const renamed = applyOperations(document, [{ type: 'setActionBlock', owner: null, renames: { price: 'amount' }, block: { ...total, params: [{ name: 'amount', type: 'double', initial: 0 }], returns: { type: 'double', value: { output: 'price' } } } }]);
  const renamedTotal = renamed.actionBlocks![0];
  assert.deepEqual(renamedTotal.returns!.value, { output: 'amount' });
  const greet = renamed.pages[0].actionBlocks![0];
  assert.deepEqual((greet.actions[1] as { args: unknown }).args, { amount: { literal: 2.5 } });
  assert.deepEqual((renamed.widgets.buy.actions!.onTap[1] as { args: unknown }).args, {}, 'qty was removed, so its value is dropped');
  const renamedVariable = applyOperations(document, [{ type: 'updateVariable', scope: 'app', name: 'orders', variable: { name: 'sales', type: 'int', initial: 0 } }]);
  assert.deepEqual((renamedVariable.actionBlocks![0].actions[0] as { target: unknown }).target, { scope: 'app', name: 'sales' }, 'variable renames reach blocks');

  const files = generate(document);
  const blocks = files.find((file) => file.path === 'lib/vibeforge/action_blocks.dart')!.content;
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(blocks, /import 'app_state\.dart';\n\n\/\/\/ App level action blocks/);
  assert.match(blocks, /abstract final class ActionBlocks \{\n  \/\/\/ Action block totalCost, returning a double\.\n  static Future<double\?> totalCost\(BuildContext context, \{double price = 0\.0, int qty = 1\}\) async \{\n    AppState\.instance\.orders = AppState\.instance\.orders \+ 1;\n    return price;\n  \}/);
  assert.match(home, /import '\.\.\/action_blocks\.dart';/);
  assert.match(home, /class _HomePageState extends State<HomePage>/);
  assert.match(home, /  Future<void> _greetBlock\(BuildContext context, \{String who = 'you'\}\) async \{\n    setState\(\(\) => shown = who\);\n    final cost = await ActionBlocks\.totalCost\(context, price: 2\.5\) \?\? 0\.0;\n    if \(!context\.mounted\) return;\n    ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(cost\.toString\(\)\)\)\);\n  \}/);
  assert.match(home, /await _greetBlock\(context, who: 'Ada'\);\n\s+if \(!context\.mounted\) return;\n\s+final paid = await ActionBlocks\.totalCost\(context, qty: 3\) \?\? 0\.0;/);
  // A returning block stopped early returns null.
  const early = generate(applyOperations(document, [{ type: 'setActionBlock', owner: null, block: { ...total, actions: [{ type: 'alertDialog', title: { literal: '' }, message: { literal: 'Sure' }, dismiss: 'OK' }] } }]))
    .find((file) => file.path === 'lib/vibeforge/action_blocks.dart')!.content;
  assert.match(early, /if \(!context\.mounted\) return null;\n    return price;/);
  // Removing the last App level block removes the file.
  const none = applyOperations(document, [
    { type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'actionBlock', block: 'greet', args: {} }] },
    { type: 'setActionBlock', owner: page.id, block: { id: 'greet', name: 'greet', actions: [] } },
    { type: 'removeActionBlock', id: 'total' },
  ]);
  assert.equal(none.actionBlocks, undefined);
  assert.ok(!generate(none).some((file) => file.path.endsWith('action_blocks.dart')));
  assert.doesNotThrow(() => validate(JSON.parse(JSON.stringify(document))));
});

test('dividers, transforms and blurs generate their reference properties; a size-only Container becomes a SizedBox', () => {
  let document = createDocument('Effects', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: document.pages[0].id, variable: { name: 'blurOn', type: 'bool', initial: true } },
    { type: 'addWidget', id: 'solid', widgetType: 'Divider', parentId: column, props: { thickness: 2, indent: 4 } },
    { type: 'addWidget', id: 'dots', widgetType: 'VerticalDivider', parentId: column, props: { lineStyle: 'dotted', width: 24, height: 30 } },
    { type: 'addWidget', id: 'spin', widgetType: 'Transform', parentId: column, props: { rotate: 90, originX: 1 } },
    { type: 'addWidget', id: 'move', widgetType: 'Transform', parentId: column, props: { transformType: 'translate', translateX: 3, translateY: -4 } },
    { type: 'addWidget', id: 'lean', widgetType: 'Transform', parentId: column, props: { transformType: 'skew', skewY: 0.25 } },
    { type: 'addWidget', id: 'glass', widgetType: 'Blur', parentId: column, props: { backdrop: true, clip: 'circle' } },
    { type: 'setBinding', id: 'glass', prop: 'applyBlur', ref: { scope: 'page', name: 'blurOn' } },
    { type: 'addWidget', id: 'soft', widgetType: 'Blur', parentId: column, props: { clip: 'rectangle', borderRadius: 8, sigmaX: 2 } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, props: { width: 10, height: 10 } },
    { type: 'addWidget', id: 'tall', widgetType: 'Container', parentId: column, props: { width: 10 } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'spin', props: { originX: 2 } }]), /Origin alignment X/);
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(files.find((file) => file.path === 'lib/vibeforge/dividers.dart')!.content, /enum LineStyle \{ dotted, dashed, dashDotted \}/);
  assert.match(home, /^import 'dart:ui' show ImageFilter;\n\nimport 'package:flutter\/material\.dart';\n\nimport '\.\.\/dividers\.dart';/m);
  assert.match(home, /Divider\(\n\s+key: const ValueKey\('vf:solid'\),\n\s+thickness: 1\.0|Divider\(\n\s+key: const ValueKey\('vf:solid'\),\n\s+thickness: 2\.0,\n\s+indent: 4\.0,/);
  assert.match(home, /SizedBox\(\n\s+key: const ValueKey\('vf:dots'\),\n\s+height: 30\.0,\n\s+child: StyledDivider\(\n\s+style: LineStyle\.dotted,\n\s+vertical: true,\n\s+extent: 24\.0,/);
  assert.match(home, /Transform\.rotate\(\n\s+key: const ValueKey\('vf:spin'\),\n\s+angle: 1\.5707963267948966,\n\s+alignment: Alignment\(1\.0, 0\.0\),/);
  assert.match(home, /Transform\.translate\(\n\s+key: const ValueKey\('vf:move'\),\n\s+offset: Offset\(3\.0, -4\.0\),/);
  assert.match(home, /Transform\(\n\s+key: const ValueKey\('vf:lean'\),\n\s+transform: Matrix4\.skew\(0\.0, 0\.25\),\n\s+alignment: Alignment\.center,/);
  assert.match(home, /ClipOval\(\n\s+key: const ValueKey\('vf:glass'\),\n\s+child: BackdropFilter\(\n\s+enabled: blurOn,\n\s+filter: ImageFilter\.blur\(sigmaX: 4\.0, sigmaY: 4\.0\),/);
  assert.match(home, /ClipRRect\(\n\s+key: const ValueKey\('vf:soft'\),\n\s+borderRadius: BorderRadius\.circular\(8\.0\),\n\s+child: ImageFiltered\(\n\s+imageFilter: ImageFilter\.blur\(sigmaX: 2\.0, sigmaY: 4\.0\),/);
  assert.match(home, /SizedBox\(\n\s+key: const ValueKey\('vf:box'\),\n\s+width: 10\.0,\n\s+height: 10\.0,\n\s+\)/);
  assert.match(home, /Container\(\n\s+key: const ValueKey\('vf:tall'\),\n\s+width: 10\.0,\n\s+\)/, 'one dimension without a child stays a Container, which fills the other');
  // Solid dividers need no generated helper.
  const plain = applyOperations(document, [{ type: 'removeWidget', id: 'dots' }]);
  assert.ok(!generate(plain).some((file) => file.path.endsWith('dividers.dart')));
});

test('badges and tooltips generate their reference properties with their helpers only when placed', () => {
  let document = createDocument('Hints', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: document.pages[0].id, variable: { name: 'count', type: 'int', initial: 2 } },
    { type: 'addVariable', scope: 'page', pageId: document.pages[0].id, variable: { name: 'seen', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'mail', widgetType: 'Badge', parentId: column, props: { position: 'start', elevation: 3, badgeColor: '#00FF00', animate: false, paddingX: 2 } },
    { type: 'setBinding', id: 'mail', prop: 'text', ref: { scope: 'page', name: 'count' } },
    { type: 'setBinding', id: 'mail', prop: 'showBadge', ref: { scope: 'page', name: 'seen' } },
    { type: 'addWidget', id: 'mail-icon', widgetType: 'Icon', parentId: 'mail' },
    { type: 'addWidget', id: 'hint', widgetType: 'Tooltip', parentId: column, props: { message: "Don't", triggerMode: 'tap', direction: 'left', tailLength: 0, waitDuration: 0, showDuration: 2500, showOnFocus: true } },
    { type: 'addWidget', id: 'hint-text', widgetType: 'Text', parentId: 'hint' },
    { type: 'addComponent', id: 'hint-card', rootId: 'hint-card-root', name: 'HintCard', widgetType: 'Container' },
    { type: 'addWidget', id: 'hint-card-text', widgetType: 'Text', parentId: 'hint-card-root', props: { text: 'Details' } },
    { type: 'updateProps', id: 'hint', props: { tooltipType: 'component', component: 'hint-card', customShadows: '#00000040 8 0 0 2' } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'hint', props: { direction: 'up' } }]), /Preferred direction/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'hint', props: { showDuration: 1.5 } }]), /Show duration/);
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/badges\.dart';[\s\S]*import '\.\.\/tooltips\.dart';/);
  assert.match(home, /ValueBadge\(\n\s+key: const ValueKey\('vf:mail'\),\n\s+text: count\.toString\(\),\n\s+show: seen,\n\s+color: const Color\(0xFF00FF00\),\n\s+elevation: 3\.0,\n\s+atStart: true,\n\s+paddingX: 2\.0,\n\s+animate: false,\n\s+child: Icon/);
  assert.match(home, /TailTooltip\(\n\s+key: const ValueKey\('vf:hint'\),\n\s+message: 'Don\\'t',\n\s+content: HintCardWidget\(\),\n\s+tapTrigger: true,\n\s+showOnFocus: true,\n\s+direction: TooltipDirection\.left,\n\s+tailLength: 0\.0,\n\s+waitDuration: const Duration\(milliseconds: 0\),\n\s+showDuration: const Duration\(milliseconds: 2500\),\n\s+shadows: const \[BoxShadow\(color: const Color\(0x40000000\), blurRadius: 8\.0, spreadRadius: 0\.0, offset: Offset\(0\.0, 2\.0\)\)\],\n\s+child: Text/);
  assert.match(home, /content: HintCardWidget\(\),/);
  assert.match(home, /shadows: const \[BoxShadow\(color: const Color\(0x40000000\), blurRadius: 8\.0, spreadRadius: 0\.0, offset: Offset\(0\.0, 2\.0\)\)\],/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/tooltips.dart')!.content, /enum TooltipDirection \{ above, below, left, right \}/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/tooltips.dart')!.content, /final List<BoxShadow> shadows;/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/tooltips.dart')!.content, /widget\.content \?\? Text\(widget\.message/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/badges.dart')!.content, /class ValueBadge extends StatelessWidget/);
  const none = applyOperations(document, [{ type: 'removeWidget', id: 'mail' }, { type: 'removeWidget', id: 'hint' }]);
  assert.ok(!generate(none).some((file) => /badges|tooltips/.test(file.path)));
});

test('progress bars generate circular and linear settings, refuse values outside 0 to 1, and write their helper only when placed', () => {
  let document = createDocument('Progress', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: document.pages[0].id, variable: { name: 'ratio', type: 'int', initial: 1 } },
    { type: 'addWidget', id: 'ring', widgetType: 'ProgressBar', parentId: column, props: { text: '1 of 4', startAngle: 180, strokeCap: 'square', diameter: 50, animate: true } },
    { type: 'addWidget', id: 'bar', widgetType: 'ProgressBar', parentId: column, props: { shape: 'linear', endRadius: 3, thickness: 4, widthPercent: 60 } },
    { type: 'addWidget', id: 'styled', widgetType: 'ProgressBar', parentId: column, props: { diameterPercent: 80, fontWeight: 'w700', fontFamily: 'Inter', lineHeight: 1.4, letterSpacing: 0.25, textAlign: 'end' } },
    { type: 'setBinding', id: 'bar', prop: 'progress', ref: { scope: 'page', name: 'ratio' } },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'ring', props: { progress: 1.5 } }]), /Progress value/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'ring', props: { strokeCap: 'pointed' } }]), /Stroke cap/);
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/progress_bars\.dart';/);
  assert.match(home, /ValueProgressBar\(\n\s+key: const ValueKey\('vf:ring'\),\n\s+progress: 0\.5,\n\s+animate: true,\n\s+text: '1 of 4',\n\s+diameter: 50\.0,\n\s+startAngle: 180\.0,\n\s+strokeCap: StrokeCap\.square,\n\s+\)/);
  assert.match(home, /ValueProgressBar\(\n\s+key: const ValueKey\('vf:bar'\),\n\s+progress: ratio\.toDouble\(\),\n\s+linear: true,\n\s+widthPercent: 60\.0,\n\s+endRadius: 3\.0,\n\s+thickness: 4\.0,\n\s+\)/, 'circular settings are left out of a linear bar');
  assert.match(home, /ValueProgressBar\(\n\s+key: const ValueKey\('vf:styled'\),\n\s+progress: 0\.5,\n\s+diameterPercent: 80\.0,\n\s+fontWeight: FontWeight\.w700,\n\s+fontFamily: 'Inter',\n\s+lineHeight: 1\.4,\n\s+letterSpacing: 0\.25,\n\s+textAlign: TextAlign\.end,\n\s+\)/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/progress_bars.dart')!.content, /progress\.clamp\(0\.0, 1\.0\)/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/progress_bars.dart')!.content, /final double\? diameterPercent;/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/progress_bars.dart')!.content, /LayoutBuilder\(builder: \(context, constraints\)/);
  const none = applyOperations(document, [{ type: 'removeWidget', id: 'ring' }, { type: 'removeWidget', id: 'bar' }, { type: 'removeWidget', id: 'styled' }]);
  assert.ok(!generate(none).some((file) => file.path.endsWith('progress_bars.dart')));
});

test('count controllers and rating bars are inputs with limits, On change and form actions; a display-only rating keeps no field', () => {
  let document = createDocument('Inputs', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'seed', type: 'int', initial: 7 } },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'score', type: 'double', initial: 1 } },
    { type: 'addWidget', id: 'qty', widgetType: 'CountController', parentId: column, props: { initialValue: 1, min: 1, max: null, stepSize: 5 } },
    { type: 'setBinding', id: 'qty', prop: 'initialValue', ref: { scope: 'page', name: 'seed' } },
    { type: 'setActions', id: 'qty', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'seed' }, operation: 'set', value: { widget: 'qty' } }] },
    { type: 'addWidget', id: 'rate', widgetType: 'RatingBar', parentId: column, props: { iconCount: 10, initialValue: 7.5 } },
    { type: 'addWidget', id: 'shown', widgetType: 'RatingBar', parentId: column, props: { interactive: false } },
    { type: 'setBinding', id: 'shown', prop: 'initialValue', ref: { scope: 'page', name: 'score' } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [
      { type: 'setFormField', widget: 'qty', value: { literal: -3 } },
      { type: 'setFormField', widget: 'rate', value: { variable: { scope: 'page', name: 'score' } } },
      { type: 'updateState', target: { scope: 'page', name: 'score' }, operation: 'set', value: { widget: 'shown' } },
    ] },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'qty', props: { max: 1 } }]), /Minimum must be less than Maximum/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'rate', props: { iconCount: 5 } }]), /Rating must not be more than Icon count/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'qty', props: { stepSize: 0.5 } }]), /Step size/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'resetFormField', widget: 'shown' }] }]), /not Interactive/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'rate', props: { interactive: false } }, { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'setFormField', widget: 'rate', value: { literal: 1 } }] }]), /not Interactive/);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /^import 'dart:math' as math;\n\nimport 'package:flutter\/material\.dart';\n\nimport '\.\.\/count_controls\.dart';\nimport '\.\.\/rating_bars\.dart';/m);
  assert.match(home, /late int _countControllerValue1 = math\.max\(seed, 1\);/);
  assert.match(home, /double _ratingBarValue1 = 7\.5;/);
  assert.doesNotMatch(home, /_ratingBarValue2/, 'a display-only rating keeps no field');
  assert.match(home, /CountControl\(\n\s+key: const ValueKey\('vf:qty'\),\n\s+count: _countControllerValue1,\n\s+onChanged: \(value\) \{\n\s+setState\(\(\) => _countControllerValue1 = value\);\n\s+setState\(\(\) => seed = _countControllerValue1\);\n\s+\},\n\s+step: 5,\n\s+min: 1,\n\s+borderRadius: BorderRadius\.circular\(8\.0\),\n\s+\)/);
  assert.match(home, /IconRatingBar\(\n\s+key: const ValueKey\('vf:shown'\),\n\s+rating: score,\n\s+\)/);
  assert.match(home, /setState\(\(\) => _countControllerValue1 = math\.max\(-3, 1\)\);/);
  assert.match(home, /setState\(\(\) => _ratingBarValue1 = \(score\)\.clamp\(0\.0, 10\.0\)\);/);
  assert.match(home, /setState\(\(\) => score = score\);/, 'reading a display-only rating reads its bound variable');
});

test('count controllers render gradients, per-corner radii and the full count text style', () => {
  const base = createDocument('Styled count', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'styled-count', widgetType: 'CountController', parentId: column, props: {
    gradient: 'linear', gradientStops: '#000000 0\n#FFFFFF 1', gradientAngle: 0,
    borderRadius: 8, borderRadiusTopLeft: 2, borderRadiusTopRight: 4, borderRadiusBottomRight: 6, borderRadiusBottomLeft: 10,
    fontFamily: 'Roboto', lineHeight: 1.2, letterSpacing: 0.5, textAlign: 'end',
  } }]);
  const page = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  const helper = generate(document).find((file) => file.path.endsWith('count_controls.dart'))!.content;
  assert.match(page, /CountControl\(\n\s+key: const ValueKey\('vf:styled-count'\),[\s\S]*gradient: LinearGradient\(/);
  assert.match(page, /borderRadius: BorderRadius\.only\(topLeft: Radius\.circular\(2\.0\), topRight: Radius\.circular\(4\.0\), bottomRight: Radius\.circular\(6\.0\), bottomLeft: Radius\.circular\(10\.0\)\)/);
  assert.match(page, /fontFamily: 'Roboto'/);
  assert.match(page, /lineHeight: 1\.2/);
  assert.match(page, /letterSpacing: 0\.5/);
  assert.match(page, /textAlign: TextAlign\.end/);
  assert.match(helper, /final Gradient\? gradient;/);
  assert.match(helper, /DecoratedBox\(/);
});

test('mouse regions run actions On mouse enter and exit with a cursor and opacity', () => {
  let document = createDocument('Hover', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'over', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'zone', widgetType: 'MouseRegion', parentId: column, props: { cursor: 'grab', opaque: false } },
    { type: 'addWidget', id: 'zone-text', widgetType: 'Text', parentId: 'zone' },
    { type: 'setActions', id: 'zone', trigger: 'onMouseEnter', actions: [{ type: 'updateState', target: { scope: 'page', name: 'over' }, operation: 'set', value: { literal: true } }] },
    { type: 'addWidget', id: 'plain', widgetType: 'MouseRegion', parentId: column },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'zone', trigger: 'onTap', actions: [{ type: 'back' }] }]), /has no/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'zone', props: { cursor: 'hand' } }]), /Mouse cursor/);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /MouseRegion\(\n\s+key: const ValueKey\('vf:zone'\),\n\s+cursor: SystemMouseCursors\.grab,\n\s+opaque: false,\n\s+onEnter: \(_\) \{\n\s+setState\(\(\) => over = true\);\n\s+\},\n\s+child: Text/);
  assert.match(home, /MouseRegion\(\n\s+key: const ValueKey\('vf:plain'\),\n\s+\)/);
});

test('timers generate a disposed controller, On timer end and Start, Stop and Reset timer actions, and guard their references', () => {
  let document = createDocument('Clock', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'left', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'clock', widgetType: 'Timer', parentId: column, props: { timerType: 'countUp', initialTime: 500, endTime: 9000, format: 'mm:ss.SS' } },
    { type: 'setActions', id: 'clock', trigger: 'onTimerEnd', actions: [{ type: 'updateState', target: { scope: 'page', name: 'left' }, operation: 'set', value: { widget: 'clock' } }] },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'controlTimer', widget: 'clock', operation: 'reset' }, { type: 'controlTimer', widget: 'clock', operation: 'start' }] },
  ]);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'clock', props: { endTime: 500 } }]), /Count up to must be more than Initial time/);
  assert.throws(() => applyOperations(document, [{ type: 'removeWidget', id: 'clock' }]), /Timer actions need a Timer/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'controlTimer', widget: 'clock', operation: 'pause' as 'stop' }] }]), /unknown operation/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'setFormField', widget: 'clock', value: { literal: 1 } }] }]), /cannot be set/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'clock', trigger: 'onChanged', actions: [{ type: 'back' }] }]), /has no/);
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/timers\.dart';/);
  assert.match(home, /final _timerController1 = TimerController\(initialMs: 500, countDown: false, endMs: 9000, tick: const Duration\(milliseconds: 10\)\);/);
  assert.match(home, /_timerController1\.dispose\(\);/);
  assert.match(home, /CountTimer\(\n\s+key: const ValueKey\('vf:clock'\),\n\s+controller: _timerController1,\n\s+format: 'mm:ss\.SS',\n\s+style: TextStyle\(fontSize: 24\.0\),\n\s+onEnd: \(\) \{\n\s+setState\(\(\) => left = _timerController1\.ms\);\n\s+\},\n\s+\)/);
  assert.match(home, /_timerController1\.reset\(\);\n\s+_timerController1\.start\(\);/);
});

test('flippable cards and expandables keep their fixed slots, start with them from the palette and generate their helpers', () => {
  let document = createDocument('Slots', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  // A palette insertion brings the slots; without them the widget is refused.
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'card', widgetType: 'FlippableCard', parentId: column }]), /Flippable card keeps exactly Card front, Card back/);
  document = applyOperations(document, [{ type: 'addWidget', id: 'card', widgetType: 'FlippableCard', parentId: column, props: { direction: 'vertical', duration: 250, flipOnTap: false } }, ...starterOperations('FlippableCard', 'card')]);
  document = applyOperations(document, [{ type: 'addWidget', id: 'more', widgetType: 'Expandable', parentId: column, props: { headerAlignment: 'right', initiallyExpanded: true } }, ...starterOperations('Expandable', 'more')]);
  assert.deepEqual(document.widgets.card.children.map((id) => document.widgets[id].type), ['CardFront', 'CardBack']);
  assert.deepEqual(document.widgets.more.children.map((id) => document.widgets[id].type), ['ExpandableHeader', 'ExpandableCollapsed', 'ExpandableExpanded']);
  document = applyOperations(document, [{ type: 'addWidget', id: 'face', widgetType: 'Text', parentId: 'card-1' }]);
  // Slots cannot be removed, duplicated, moved out, or placed elsewhere; content inside them can.
  assert.throws(() => applyOperations(document, [{ type: 'removeWidget', id: 'card-2' }]), /keeps exactly/);
  assert.throws(() => applyOperations(document, [{ type: 'duplicateWidget', id: 'more-2', newIds: ['copy'] }]), /keeps exactly/);
  assert.throws(() => applyOperations(document, [{ type: 'moveWidget', id: 'card-1', parentId: column }]), /keeps exactly|must be placed directly inside/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'stray', widgetType: 'CardBack', parentId: column }]), /must be placed directly inside/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column }, { type: 'moveWidget', id: 'more', parentId: 'row' }]), /needs a bounded width/);
  assert.equal(applyOperations(document, [{ type: 'removeWidget', id: 'face' }]).widgets['card-1'].children.length, 0);
  assert.equal(applyOperations(document, [{ type: 'removeWidget', id: 'card' }]).widgets['card-1'], undefined, 'removing the card removes its slots');
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/expandables\.dart';\nimport '\.\.\/flip_cards\.dart';/);
  assert.match(home, /FlipCard\(\n\s+key: const ValueKey\('vf:card'\),\n\s+front: KeyedSubtree\(\n\s+key: const ValueKey\('vf:card-1'\),\n\s+child: Text\([\s\S]*?back: KeyedSubtree\(\n\s+key: const ValueKey\('vf:card-2'\),\n\s+child: const SizedBox\.shrink\(\),\n\s+\),\n\s+vertical: true,\n\s+duration: const Duration\(milliseconds: 250\),\n\s+flipOnTap: false,\n\s+\)/);
  assert.match(home, /ExpandableSection\(\n\s+key: const ValueKey\('vf:more'\),[\s\S]*?initiallyExpanded: true,\n\s+headerAlignment: Alignment\.centerRight,\n\s+\)/);
  assert.ok(files.some((file) => file.path === 'lib/vibeforge/flip_cards.dart') && files.some((file) => file.path === 'lib/vibeforge/expandables.dart'));
});

test('widgets take editor names that follow Dart identifier rules and survive duplication', () => {
  const document = createDocument('App', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const named = applyOperations(document, [
    { type: 'addWidget', id: 'cta', widgetType: 'Button', parentId: column },
    { type: 'renameWidget', id: 'cta', name: '  StartCookingButton ' },
  ]);
  assert.equal(named.widgets.cta.name, 'StartCookingButton');
  assert.equal(validate(structuredClone(named)).widgets.cta.name, 'StartCookingButton', 'a saved name reloads');
  const copied = applyOperations(named, [{ type: 'duplicateWidget', id: 'cta', newIds: ['cta2'] }]);
  assert.equal(copied.widgets.cta2.name, 'StartCookingButton');
  assert.throws(() => applyOperations(named, [{ type: 'renameWidget', id: 'cta', name: '1st button' }]), /starts with a letter/);
  assert.throws(() => applyOperations(named, [{ type: 'renameWidget', id: 'missing', name: 'Other' }]), /does not exist/);
  const cleared = applyOperations(named, [{ type: 'renameWidget', id: 'cta', name: '' }]);
  assert.equal('name' in cleared.widgets.cta, false, 'an empty name shows the type label again');
  assert.throws(() => validate({ ...structuredClone(named), widgets: { ...named.widgets, cta: { ...named.widgets.cta, name: 'has space' } } }), /starts with a letter/);
});

test('opacity is validated, rounded, generated as an Opacity wrapper and refused where a parent needs the widget directly', () => {
  const document = createDocument('App', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const faded = applyOperations(document, [
    { type: 'addWidget', id: 'title', widgetType: 'Text', parentId: column, props: { text: 'Balance' } },
    { type: 'setOpacity', id: 'title', opacity: 0.456 },
  ]);
  assert.equal(faded.widgets.title.opacity, 0.46);
  const code = generate(faded).map((file) => file.content).join('\n');
  assert.match(code, /Opacity\(\s*opacity: 0\.46,\s*child: Text\(/);
  assert.equal('opacity' in applyOperations(faded, [{ type: 'setOpacity', id: 'title', opacity: 1 }]).widgets.title, false, 'full opacity is left out');
  assert.throws(() => applyOperations(faded, [{ type: 'setOpacity', id: 'title', opacity: 1.5 }]), /from 0 to 1/);
  assert.throws(() => applyOperations(document, [
    { type: 'addWidget', id: 'grow', widgetType: 'Expanded', parentId: column },
    { type: 'setOpacity', id: 'grow', opacity: 0.5 },
  ]), /cannot take an opacity/);
  assert.throws(() => applyOperations(document, [{ type: 'setOpacity', id: document.pages[0].rootId, opacity: 0.5 }]), /A page has no opacity/);
});

test('a dashed Container border is painted over the box, outside the margin, and its color can be conditional', () => {
  const base = createDocument('App', ids());
  const home = base.pages[0];
  const column = base.widgets[home.rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: { name: 'picked', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'card', widgetType: 'Container', parentId: column, props: {
      width: 120, height: 40, color: '#ffffff', margin: 8, borderRadius: 10, borderColor: '#16a34a', borderWidth: 2, borderDash: '6 3',
    } },
    { type: 'setConditional', id: 'card', prop: 'borderColor', cases: [{
      condition: { combine: 'and', terms: [{ left: { variable: { scope: 'page', name: 'picked' } }, op: '==', right: { literal: true } }] }, value: '#4160d7',
    }] },
  ]);
  const files = generate(document);
  const page = files.find((file) => file.path.includes('/pages/'))!.content;
  // Margin outside, painter over the box, no solid Border.all, and the dashed painter's file is generated and imported.
  assert.match(page, /Padding\(\s*key: const ValueKey\('vf:card'\),\s*padding: const EdgeInsets\.all\(8\.0\),\s*child: CustomPaint\(\s*foregroundPainter: DashedBorderPainter\(\s*color: picked == true \? const Color\(0xFF4160D7\) : const Color\(0xFF16A34A\),\s*width: 2\.0,\s*borderRadius: BorderRadius\.circular\(10\.0\),\s*dash: const \[6\.0, 3\.0\],\s*\),\s*child: Container\(\s*width: 120\.0,/);
  assert.doesNotMatch(page, /Border\.all/);
  assert.match(page, /import '\.\.\/vectors\.dart';/);
  assert.ok(files.some((file) => file.path.endsWith('/vectors.dart') && file.content.includes('class DashedBorderPainter')));
  for (const bad of ['0 0', '4 -1', 'dots', Array(17).fill('1').join(' ')]) {
    assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'card', props: { borderDash: bad } }]), /border dash pattern/, bad);
  }
  // Empty is the solid border it was before.
  const solid = generate(applyOperations(document, [{ type: 'updateProps', id: 'card', props: { borderDash: '' } }]));
  assert.match(solid.find((file) => file.path.includes('/pages/'))!.content, /border: picked == true \? Border\.all/);
  assert.ok(!solid.some((file) => file.path.endsWith('/vectors.dart')));
});

test('navigation bar tabs share one shell, and navigating to a tab switches instead of pushing', () => {
  const document = createDocument('Bank', ids());
  const homeId = document.pages[0].id;
  const column = document.widgets[document.pages[0].rootId].children[0];
  let next = applyOperations(document, [
    { type: 'addPage', id: 'wallet', rootId: 'wallet-root', name: 'Wallet', route: '/wallet' },
    { type: 'addPage', id: 'detail', rootId: 'detail-root', name: 'Detail', route: '/detail' },
    { type: 'addWidget', id: 'to-wallet', widgetType: 'Text', parentId: column, props: { text: 'Wallet' } },
    { type: 'addWidget', id: 'to-detail', widgetType: 'Text', parentId: column, props: { text: 'Detail' } },
    { type: 'setActions', id: 'to-wallet', trigger: 'onTap', actions: [{ type: 'navigate', page: 'wallet' }] },
    { type: 'setActions', id: 'to-detail', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail' }] },
  ]);
  // One tab is not a bar yet: plain routes.
  next = applyOperations(next, [{ type: 'setNavBarItem', pageId: homeId, item: { label: 'Home', icon: 'home' } }]);
  assert.ok(!generate(next).some((file) => file.path.endsWith('/nav_bar.dart')));
  next = applyOperations(next, [{ type: 'setNavBarItem', pageId: 'wallet', item: { label: ' Wallet ', icon: 'account_balance_wallet' } }]);
  assert.deepEqual(next.pages.find((page) => page.id === 'wallet')!.navBar, { label: 'Wallet', icon: 'account_balance_wallet' });
  const files = generate(next);
  const shell = files.find((file) => file.path.endsWith('/nav_bar.dart'))!.content;
  assert.match(shell, /IndexedStack\(index: _index, children: const \[HomePage\(\), WalletPage\(\)\]\)/);
  assert.match(shell, /NavigationDestination\(icon: const Icon\(Icons\.account_balance_wallet\), label: 'Wallet'\)/);
  assert.match(shell, /static const routes = <String>\[HomePage\.routeName, WalletPage\.routeName\];/);
  const app = files.find((file) => file.path.endsWith('/app.dart'))!.content;
  assert.match(app, /WalletPage\.routeName => const NavBarShell\(initialRoute: WalletPage\.routeName\),/);
  assert.match(app, /DetailPage\.routeName => const DetailPage\(\),/, 'pages that are not tabs keep their own route');
  const home = files.find((file) => file.path.endsWith('/home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/nav_bar\.dart';/);
  assert.match(home, /if \(!NavBarShell\.go\(context, '\/wallet'\)\) \{\s+Navigator\.of\(context\)\.pushNamedAndRemoveUntil\('\/wallet', \(route\) => false\);\s+\}/);
  assert.match(home, /Navigator\.of\(context\)\.pushNamed\('\/detail'\);/, 'a detail page is still pushed above the shell');
  // Designs that draw their own bar: the shell keeps the tabs but shows no Material bar.
  const custom = generate(applyOperations(next, [{ type: 'setNavBarStyle', style: 'custom' }])).find((file) => file.path.endsWith('/nav_bar.dart'))!.content;
  assert.doesNotMatch(custom, /NavigationBar/);
  assert.match(custom, /return IndexedStack/);
  // Invalid items are refused; taking a page off the bar removes it.
  for (const item of [{ label: '', icon: 'home' }, { label: 'X', icon: 'vibeforge_missing_icon' }, { label: 'x'.repeat(41), icon: 'home' }]) {
    assert.throws(() => applyOperations(next, [{ type: 'setNavBarItem', pageId: 'detail', item }]), BuilderError);
  }
  assert.throws(() => applyOperations(next, [{ type: 'setNavBarStyle', style: 'floating' as never }]), /style is invalid/);
  const off = applyOperations(next, [{ type: 'setNavBarItem', pageId: 'wallet', item: null }]);
  assert.equal(off.pages.find((page) => page.id === 'wallet')!.navBar, undefined);
  assert.ok(!generate(off).some((file) => file.path.endsWith('/nav_bar.dart')));
  assert.throws(() => validate({ ...structuredClone(next), navBarStyle: 'x' as never }), /style is invalid/);
});

test('custom code widgets are placed with typed values and imported from the developer file, never generated', () => {
  const document = createDocument('Ticker', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const custom = { id: 'ticker', name: 'StockTicker', file: 'custom/stock_ticker.dart', params: [{ name: 'symbol', type: 'String' as const, initial: '' }, { name: 'price', type: 'double' as const, initial: 0 }] };
  let next = applyOperations(document, [
    { type: 'setCustomWidget', custom },
    { type: 'addWidget', id: 'placed', widgetType: 'CustomWidget', parentId: column, props: { custom: 'ticker', height: 48 } },
    { type: 'setComponentArg', id: 'placed', param: 'symbol', value: { literal: 'AAPL' } },
    { type: 'setComponentArg', id: 'placed', param: 'price', value: { literal: 152.87 } },
  ]);
  const files = generate(next);
  assert.ok(!files.some((file) => file.path.includes('stock_ticker')), 'the developer file is never generated');
  const page = files.find((file) => file.path.endsWith('/home_page.dart'))!.content;
  assert.match(page, /import '\.\.\/\.\.\/custom\/stock_ticker\.dart';/);
  assert.match(page, /KeyedSubtree\(\s+key: const ValueKey\('vf:placed'\),\s+child: SizedBox\(\s+height: 48\.0,\s+child: StockTicker\(\s+symbol: 'AAPL',\s+price: 152\.87,?\s+\),/);
  const starter = customWidgetStarter(custom);
  assert.match(starter, /class StockTicker extends StatelessWidget \{/);
  assert.match(starter, /const StockTicker\(\{super\.key, this\.symbol = '', this\.price = 0\.0\}\);/);
  // Removing a parameter drops its value from placements; a placed widget cannot be deleted; names and files are checked.
  next = applyOperations(next, [{ type: 'setCustomWidget', custom: { ...custom, params: [custom.params[0]] } }]);
  assert.deepEqual(Object.keys(next.widgets.placed.args!), ['symbol']);
  assert.throws(() => applyOperations(next, [{ type: 'removeCustomWidget', id: 'ticker' }]), /still placed/);
  for (const bad of [{ name: 'stockTicker' }, { name: 'HomePage' }, { name: 'Text' }, { file: 'vibeforge/pages/x.dart' }, { file: '../x.dart' }, { file: 'Custom/X.dart' }, { params: [{ name: 'key', type: 'String', initial: '' }] }, { params: [{ name: 'n', type: 'int', initial: 'x' }] }]) {
    assert.throws(() => applyOperations(next, [{ type: 'setCustomWidget', custom: { ...custom, id: 'other', ...bad } as never }]), BuilderError, JSON.stringify(bad));
  }
  assert.throws(() => applyOperations(next, [{ type: 'setComponentArg', id: 'placed', param: 'nope', value: { literal: 'x' } }]), /no parameter named nope/);
  assert.throws(() => applyOperations(next, [{ type: 'setComponentArg', id: 'placed', param: 'symbol', value: { literal: 3 } }]), BuilderError);
  const cleared = applyOperations(next, [{ type: 'removeWidget', id: 'placed' }, { type: 'removeCustomWidget', id: 'ticker' }]);
  assert.equal(cleared.customWidgets, undefined);
});

test('custom code actions are awaited with typed values, and their result is an output later actions read', () => {
  const document = createDocument('Quotes', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const custom = { id: 'quote', name: 'fetchQuote', file: 'custom/actions.dart', returns: 'String' as const, params: [{ name: 'symbol', type: 'String' as const, initial: '' }] };
  let next = applyOperations(document, [
    { type: 'setCustomAction', custom },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { label: 'Quote' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [
      { type: 'customAction', action: 'quote', args: { symbol: { literal: 'AAPL' } }, output: 'quoteText' },
      { type: 'snackBar', message: { output: 'quoteText' } },
    ] },
  ]);
  const page = generate(next).find((file) => file.path.endsWith('/home_page.dart'))!.content;
  assert.match(page, /import '\.\.\/\.\.\/custom\/actions\.dart';/);
  assert.match(page, /final quoteText = await fetchQuote\(context, symbol: 'AAPL'\);\s+if \(!context\.mounted\) return;\s+ScaffoldMessenger\.of\(context\)\.showSnackBar\(SnackBar\(content: Text\(quoteText\)\)\);/);
  assert.match(customActionStarter(custom), /Future<String> fetchQuote\(BuildContext context, \{String symbol = ''\}\) async \{\n {2}return '';\n\}/);
  assert.match(customActionStarter({ id: 'x', name: 'logTap', file: 'custom/a.dart' }), /Future<void> logTap\(BuildContext context\) async \{/);
  // Guards: unknown parameter, wrong type, an output when nothing is returned, deleting while used, dropping the return while read.
  const set = (actions: unknown[]) => applyOperations(next, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: actions as never }]);
  assert.throws(() => set([{ type: 'customAction', action: 'quote', args: { nope: { literal: 'x' } } }]), /no parameter named nope/);
  assert.throws(() => set([{ type: 'customAction', action: 'quote', args: { symbol: { literal: 1 } } }]), BuilderError);
  assert.throws(() => set([{ type: 'customAction', action: 'missing', args: {} }]), /does not exist/);
  assert.throws(() => applyOperations(next, [{ type: 'removeCustomAction', id: 'quote' }]), /still run by actions/);
  assert.throws(() => applyOperations(next, [{ type: 'setCustomAction', custom: { ...custom, returns: undefined } }]), /stops returning/);
  for (const bad of [{ name: 'FetchQuote' }, { name: 'return' }, { file: 'vibeforge/x.dart' }, { returns: 'List' }, { params: [{ name: 'context', type: 'String', initial: '' }] }]) {
    assert.throws(() => applyOperations(next, [{ type: 'setCustomAction', custom: { ...custom, id: 'other', ...bad } as never }]), BuilderError, JSON.stringify(bad));
  }
  next = applyOperations(next, [{ type: 'setCustomAction', custom: { ...custom, params: [] } }]);
  assert.deepEqual((next.widgets.go.actions!.onTap[0] as { args: object }).args, {}, 'values for a removed parameter are dropped');
});

test('Color variables bind colors, take color values, persist as ARGB and refuse text and number uses', () => {
  let n = 0;
  const base = createDocument('Colors', () => `c${++n}`);
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'accent', type: 'Color', initial: '#16A34A' } },
    { type: 'addVariable', scope: 'app', variable: { name: 'brand', type: 'Color', initial: '#3F51B5', persisted: true } },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column, props: { width: 40, height: 40 } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: column },
    { type: 'addWidget', id: 'mark', widgetType: 'Icon', parentId: column },
    { type: 'setBinding', id: 'box', prop: 'color', ref: { scope: 'page', name: 'accent' } },
    { type: 'setBinding', id: 'box', prop: 'borderColor', ref: { scope: 'app', name: 'brand' } },
    { type: 'setBinding', id: 'label', prop: 'color', ref: { scope: 'app', name: 'brand' } },
    { type: 'setBinding', id: 'mark', prop: 'color', ref: { scope: 'page', name: 'accent' } },
    { type: 'setActions', id: 'box', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'accent' }, operation: 'set', value: { literal: '#DC2626' } }] },
  ]);
  refuse([{ type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'bad', type: 'Color', initial: 'red' } }], /invalid|must be a Color/);
  refuse([{ type: 'setBinding', id: 'label', prop: 'text', ref: { scope: 'page', name: 'accent' } }], /./);
  refuse([{ type: 'setActions', id: 'box', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'accent' }, operation: 'increment' }] }], /Only a number/);
  refuse([{ type: 'setActions', id: 'box', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'accent' }, operation: 'set', value: { literal: 'blue' } }] }], /must be a Color/);
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  const appState = files.find((file) => file.path.endsWith('app_state.dart'))!.content;
  assert.match(home, /Color accent = const Color\(0xFF16A34A\);/);
  assert.match(home, /color: accent,/);
  assert.match(home, /border: Border\.all\(color: AppState\.instance\.brand, width: 1\.0\)/);
  assert.match(home, /color: AppState\.instance\.brand,/);
  assert.match(home, /setState\(\(\) => accent = const Color\(0xFFDC2626\)\);/);
  assert.match(appState, /Color _brand = const Color\(0xFF3F51B5\);/);
  assert.match(appState, /setInt\('vibeforge\.brand', value\.toARGB32\(\)\)/);
  assert.match(appState, /if \(brand is int\) _brand = Color\(brand\);/);
});

test('custom functions are values: called with typed arguments, imported from their own file, guarded on removal', () => {
  let n = 0;
  const base = createDocument('Functions', () => `f${++n}`);
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const fn = { id: 'fmt', name: 'formatPrice', file: 'custom/functions.dart', returns: 'String' as const, params: [{ name: 'cents', type: 'int' as const, initial: 0 }, { name: 'symbol', type: 'String' as const, initial: '$' }] };
  let document = applyOperations(base, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'cents', type: 'int', initial: 33121 } },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'label', type: 'String', initial: '' } },
    { type: 'setCustomFunction', custom: fn },
    { type: 'setCustomFunction', custom: { id: 'tint', name: 'tintFor', file: 'custom/functions.dart', returns: 'Color', params: [{ name: 'up', type: 'bool', initial: true }] } },
    { type: 'addWidget', id: 'buy', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'buy', trigger: 'onTap', actions: [
      { type: 'updateState', target: { scope: 'page', name: 'label' }, operation: 'set', value: { function: 'fmt', args: { cents: { variable: { scope: 'page', name: 'cents' } } } } },
      { type: 'snackBar', message: { function: 'fmt', args: { cents: { literal: 999 }, symbol: { literal: '€' } } } },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { function: 'fmt', args: {} }, op: 'isNotEmpty' }] }, then: [{ type: 'back' }], else: [] },
    ] },
  ] as never);
  const refuse = (operations: unknown[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations as never), pattern);
  refuse([{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'snackBar', message: { function: 'fmt', args: { cents: { function: 'fmt', args: {} } } } }] }], /cannot be another custom function/);
  refuse([{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'snackBar', message: { function: 'fmt', args: { price: { literal: 1 } } } }] }], /has no parameter price/);
  refuse([{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'snackBar', message: { function: 'fmt', args: { cents: { literal: 'x' } } } }] }], /must be a int/);
  refuse([{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [{ type: 'snackBar', message: { function: 'tint', args: {} } }] }], /must be a String; the chosen value is Color/);
  refuse([{ type: 'removeCustomFunction', id: 'fmt' }], /formatPrice is still used as a value/);
  refuse([{ type: 'setCustomFunction', custom: { id: 'x', name: 'formatPrice', file: 'custom/other.dart', returns: 'int' } }], /already named formatPrice/);
  refuse([{ type: 'setCustomFunction', custom: { id: 'x', name: 'noReturn', file: 'custom/other.dart' } }], /needs a return type/);

  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/\.\.\/custom\/functions\.dart';/);
  assert.match(home, /setState\(\(\) => label = formatPrice\(cents: cents\)\);/);
  assert.match(home, /SnackBar\(content: Text\(formatPrice\(cents: 999, symbol: '€'\)\)\)/);
  assert.match(home, /if \(formatPrice\(\)\.isNotEmpty\)/);
  assert.equal(customFunctionStarter(fn), [
    '/// formatPrice: your own function. The Flutter Builder uses its result as a value and never changes this file.',
    '/// Keep it quick and free of side effects: it can run each time a page builds.',
    "String formatPrice({int cents = 0, String symbol = '\\$'}) {",
    "  return '';",
    '}',
    '',
  ].join('\n'));
  assert.match(customFunctionStarter({ id: 'tint', name: 'tintFor', file: 'custom/functions.dart', returns: 'Color' }), /^import 'package:flutter\/material\.dart';\n\n[\s\S]*Color tintFor\(\) \{\n  return const Color\(0xFF000000\);/);

  // Dropping a parameter drops the values passed for it.
  document = applyOperations(document, [{ type: 'setCustomFunction', custom: { ...fn, params: [fn.params[0]] } }]);
  const message = (document.widgets.buy.actions!.onTap[1] as { message: { args: Record<string, unknown> } }).message;
  assert.deepEqual(Object.keys(message.args), ['cents']);
  // Once nothing uses it, it can be removed.
  document = applyOperations(document, [{ type: 'setActions', id: 'buy', trigger: 'onTap', actions: [] }, { type: 'removeCustomFunction', id: 'fmt' }]);
  assert.deepEqual(document.customFunctions?.map((custom) => custom.name), ['tintFor']);
});

test('a bottom bar is a page part generated as the Scaffold bottom navigation bar', () => {
  let n = 0;
  let document = createDocument('Bar', () => `id${++n}`);
  const page = document.pages[0];
  document = applyOperations(document, [
    { type: 'addWidget', id: 'bar', widgetType: 'BottomBar', parentId: page.rootId, props: { backgroundColor: '#112233' } },
    { type: 'addWidget', id: 'barText', widgetType: 'Text', parentId: 'bar', props: { text: 'Checkout' } },
  ]);
  // The body is still the page's Column, not the bar.
  assert.equal(bodyOf(document, page.rootId), document.widgets[page.rootId].children[0]);
  const code = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(code, /bottomNavigationBar: Material\(\s*key: const ValueKey\('vf:bar'\),\s*color: const Color\(0xFF112233\),\s*child: SafeArea\(top: false, child: Text\(/);
  assert.doesNotMatch(code, /body: SafeArea\(child: Column\([\s\S]*Checkout[\s\S]*bottomNavigationBar/);
  const plain = applyOperations(document, [{ type: 'updateProps', id: 'bar', props: { safeArea: false } }]);
  assert.match(generate(plain).find((file) => file.path.endsWith('home_page.dart'))!.content, /bottomNavigationBar: Material\(\s*key: const ValueKey\('vf:bar'\),\s*color: const Color\(0xFF112233\),\s*child: Text\(/);
  // One per page, and only on a page.
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'bar2', widgetType: 'BottomBar', parentId: page.rootId }]), /only one bottom bar/);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'bar3', widgetType: 'BottomBar', parentId: document.widgets[page.rootId].children[0] }]), BuilderError);
  // A Material style tab page would show two bars.
  const tabs = applyOperations(document, [
    { type: 'addPage', id: 'second', rootId: 'secondRoot', name: 'Second', route: '/second' },
    { type: 'setNavBarItem', pageId: 'second', item: { label: 'Second', icon: 'list' } },
  ]);
  // A warning, not a refusal, so the tabs can be chosen before the style.
  const doubled = applyOperations(tabs, [{ type: 'setNavBarItem', pageId: page.id, item: { label: 'Home', icon: 'home' } }]);
  assert.deepEqual(diagnose(doubled).filter((issue) => issue.widgetId === 'bar').map((issue) => [issue.severity, issue.message]),
    [['warning', "Home is a navigation bar tab with its own bottom bar, so two bars show. Choose the Custom bar style to use the page's bar, or remove it."]]);
  const custom = applyOperations(doubled, [{ type: 'setNavBarStyle', style: 'custom' }]);
  assert.equal(diagnose(custom).filter((issue) => issue.widgetId === 'bar').length, 0);
  assert.match(generate(custom).find((file) => file.path.endsWith('home_page.dart'))!.content, /bottomNavigationBar: Material\(/);
});

test('a line chart validates its data points, switches its series and icon colors by conditional values, and generates charts.dart only when placed', () => {
  let document = createDocument('Chart', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  const is = (period: string) => ({ combine: 'and' as const, terms: [{ left: { variable: { scope: 'page' as const, name: 'period' } }, op: '==' as const, right: { literal: period } }] });
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'period', type: 'String', initial: '1D' } },
    { type: 'addWidget', id: 'chart', widgetType: 'LineChart', parentId: column, props: { values: '1, 2.5 2', height: 180, areaColor: '#16A34A40', valuePrefix: '$' } },
    { type: 'addWidget', id: 'mark', widgetType: 'Icon', parentId: column, props: { icon: 'trending_up' } },
  ]);
  for (const values of ['1', '1 two 3', '', Array.from({ length: 201 }, () => '1').join(' ')]) {
    assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'chart', props: { values } }]), /Data points are 2 to 200 numbers/, values.slice(0, 20));
  }
  assert.throws(() => applyOperations(document, [{ type: 'setConditional', id: 'chart', prop: 'values', cases: [{ condition: is('5D'), value: 'x y' }] }]), /Data points are 2 to 200 numbers/, 'a case value is checked like the fixed value');
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'bad', widgetType: 'LineChart', parentId: column, index: 0, props: {} }, { type: 'wrapWidget', id: 'bad', wrapperId: 'row', widgetType: 'Row' }]), /Line chart[\s\S]*Row/, 'a chart needs a bounded width');
  document = applyOperations(document, [
    { type: 'setConditional', id: 'chart', prop: 'values', cases: [{ condition: is('5D'), value: '4 3 5' }, { condition: is('1Y'), value: '9 1' }] },
    { type: 'setConditional', id: 'chart', prop: 'lineColor', cases: [{ condition: is('1Y'), value: '#DC2626' }] },
    { type: 'setConditional', id: 'mark', prop: 'color', cases: [{ condition: is('1Y'), value: '#DC2626' }] },
  ]);
  const files = generate(document);
  const home = files.find((file) => file.path.endsWith('home_page.dart'))!.content;
  assert.match(home, /import '\.\.\/charts\.dart';/);
  assert.match(home, /LineChartView\(\n\s+key: const ValueKey\('vf:chart'\),\n\s+values: period == '5D'\n?\s*\? const \[4\.0, 3\.0, 5\.0\]\n?\s*: period == '1Y'\n?\s*\? const \[9\.0, 1\.0\]\n?\s*: const \[1\.0, 2\.5, 2\.0\],\n\s+height: 180\.0,\n\s+lineColor: period == '1Y' \? const Color\(0xFFDC2626\) : const Color\(0xFF16A34A\),\n\s+areaColor: const Color\(0x4016A34A\),\n\s+valuePrefix: '\\\$',\n\s+\)/);
  assert.match(home, /Icon\(\n\s+Icons\.trending_up,\n\s+key: const ValueKey\('vf:mark'\),\n\s+size: 24\.0,\n\s+color: period == '1Y' \? const Color\(0xFFDC2626\) : null,\n\s+\)/);
  assert.match(files.find((file) => file.path === 'lib/vibeforge/charts.dart')!.content, /class LineChartView extends StatefulWidget/);
  assert.ok(!generate(applyOperations(document, [{ type: 'removeWidget', id: 'chart' }])).some((file) => file.path.endsWith('charts.dart')));
});

test('a Button takes a full style: fill, text color, font, size, padding, radius, border, elevation and a disabled state bound to a variable', () => {
  let document = createDocument('Buttons', ids());
  const page = document.pages[0];
  const column = document.widgets[page.rootId].children[0];
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'busy', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'buy', widgetType: 'Button', parentId: column, props: {
      label: 'Buy Stock', variant: 'filled', backgroundColor: '#0038FF', foregroundColor: '#FFFFFF', fontSize: 16, fontWeight: 'w600',
      height: 52, paddingHorizontal: 24, paddingVertical: 14, borderRadius: 12, borderColor: '#0028C0', borderWidth: 2, elevation: 0,
      disabledBackgroundColor: '#A1AFBA', disabledForegroundColor: '#EEF0F3',
    } },
    { type: 'setBinding', id: 'buy', prop: 'disabled', ref: { scope: 'page', name: 'busy' } },
    { type: 'addWidget', id: 'plain', widgetType: 'Button', parentId: column, props: { label: 'Plain' } },
    { type: 'addWidget', id: 'off', widgetType: 'Button', parentId: column, props: { label: 'Off', variant: 'outlined', disabled: true, icon: 'add' } },
  ]);
  for (const bad of [{ backgroundColor: 'blue' }, { borderRadius: -1 }, { fontWeight: 'bold' }, { icon: 'nope' }, { elevation: 101 }]) {
    assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'plain', props: bad }]), BuilderError, JSON.stringify(bad));
  }
  const home = generate(document).find((file) => file.path.endsWith('home_page.dart'))!.content;
  const buy = home.slice(home.indexOf('SizedBox(\n'), home.indexOf("child: Text('Buy Stock')"));
  assert.match(buy, /height: 52\.0,\n\s+child: FilledButton\(\n\s+key: const ValueKey\('vf:buy'\),\n\s+onPressed: busy \? null : \(\) \{\},/);
  assert.match(buy, /style: FilledButton\.styleFrom\(\n\s+backgroundColor: const Color\(0xFF0038FF\),\n\s+foregroundColor: const Color\(0xFFFFFFFF\),\n\s+disabledBackgroundColor: const Color\(0xFFA1AFBA\),\n\s+disabledForegroundColor: const Color\(0xFFEEF0F3\),\n\s+elevation: 0\.0,\n\s+padding: const EdgeInsets\.symmetric\(horizontal: 24\.0, vertical: 14\.0\),\n\s+shape: RoundedRectangleBorder\(borderRadius: BorderRadius\.circular\(12\.0\)\),\n\s+side: BorderSide\(color: const Color\(0xFF0028C0\), width: 2\.0\),\n\s+textStyle: TextStyle\(\n\s+fontSize: 16\.0,\n\s+fontWeight: FontWeight\.w600,/);
  assert.match(home, /ElevatedButton\(\n\s+key: const ValueKey\('vf:plain'\),\n\s+onPressed: \(\) \{\},\n\s+child: Text\('Plain'\),\n\s+\)/, 'an unstyled button keeps the plain Material form');
  assert.match(home, /OutlinedButton\.icon\(\n\s+key: const ValueKey\('vf:off'\),\n\s+onPressed: null,\n\s+icon: Icon\(Icons\.add\),\n\s+label: Text\('Off'\),/);
});

test('the app theme sets the seed color, light or dark mode and the app font from bundled font files with a licence', () => {
  let document = createDocument('Themed', ids());
  const defaults = generate(document).find((file) => file.path === 'lib/vibeforge/app.dart')!.content;
  assert.match(defaults, /theme: ThemeData\(colorSchemeSeed: Colors\.indigo\),/, 'no theme keeps the default');
  assert.doesNotMatch(defaults, /themeMode/);
  const fonts = [{ family: 'Work Sans', license: 'fonts/work_sans/OFL.txt', files: [{ asset: 'fonts/work_sans/WorkSans-400.ttf', weight: 400 }, { asset: 'fonts/work_sans/WorkSans-600.ttf', weight: 600 }] }];
  document = applyOperations(document, [{ type: 'setTheme', theme: { seedColor: '#0038ff', mode: 'light', fontFamily: 'Work Sans', fonts } }]);
  assert.deepEqual(document.theme, { seedColor: '#0038FF', mode: 'light', fontFamily: 'Work Sans', fonts });
  const app = generate(document).find((file) => file.path === 'lib/vibeforge/app.dart')!.content;
  assert.match(app, /theme: ThemeData\(\n\s+colorSchemeSeed: const Color\(0xFF0038FF\),\n\s+brightness: Brightness\.light,\n\s+fontFamily: 'Work Sans',\n\s+\),/);
  assert.match(app, /darkTheme: ThemeData\(\n\s+colorSchemeSeed: const Color\(0xFF0038FF\),\n\s+brightness: Brightness\.dark,\n\s+fontFamily: 'Work Sans',\n\s+\),\n\s+themeMode: ThemeMode\.light,/);
  // A button's own text style replaces the theme's label style, so it names the app font again.
  const column = document.widgets[document.pages[0].rootId].children[0];
  document = applyOperations(document, [{ type: 'addWidget', id: 'styledLabel', widgetType: 'Button', parentId: column, props: { label: 'Go', fontSize: 16 } }]);
  const page = generate(document).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page, /textStyle: TextStyle\(\n\s+fontFamily: 'Work Sans',\n\s+fontSize: 16\.0,/);
  for (const bad of [
    { seedColor: 'blue' }, { mode: 'dim' }, { fontFamily: "Work'Sans" }, { fonts: [] }, { extra: 1 },
    { fonts: [{ family: 'A', files: [{ asset: '../a.ttf', weight: 400 }] }] },
    { fonts: [{ family: 'A', files: [{ asset: 'fonts/a/A-400.woff2', weight: 400 }] }] },
    { fonts: [{ family: 'A', files: [{ asset: 'fonts/a/A-400.ttf', weight: 450 }] }] },
    { fonts: [{ family: 'A', files: [{ asset: 'fonts/a/A-400.ttf', weight: 400 }, { asset: 'fonts/a/B-400.ttf', weight: 400 }] }] },
    { fonts: [{ family: 'A', license: 'fonts/a/..', files: [{ asset: 'fonts/a/A-400.ttf', weight: 400 }] }] },
    { fonts: [{ family: 'A', files: [{ asset: 'fonts/a/A-400.ttf', weight: 400 }] }, { family: 'a', files: [{ asset: 'fonts/a/A-700.ttf', weight: 700 }] }] },
  ]) {
    assert.throws(() => validate({ ...document, theme: bad as never }), BuilderError, JSON.stringify(bad));
  }
  const reset = applyOperations(document, [{ type: 'setTheme', theme: null }]);
  assert.equal(reset.theme, undefined);
  assert.equal(applyOperations(document, [{ type: 'setTheme', theme: { fontFamily: '' } }]).theme, undefined, 'an empty theme is left out');
});

test('theme colors have a light and a dark value, widget colors read them by name, and a used color cannot be removed', () => {
  let document = createDocument('Themed colors', ids());
  const column = document.widgets[document.pages[0].rootId].children[0];
  const colors = [{ name: 'background', light: '#ffffff', dark: '#0f1115' }, { name: 'primaryText', light: '#141414', dark: '#F2F4F7' }];
  document = applyOperations(document, [
    { type: 'setTheme', theme: { mode: 'dark', colors } },
    { type: 'updateProps', id: document.pages[0].rootId, props: { backgroundColor: 'theme.background' } },
    { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: column, props: { text: 'Hello', color: 'theme.primaryText' } },
  ]);
  assert.deepEqual(document.theme!.colors, [{ name: 'background', light: '#FFFFFF', dark: '#0F1115' }, { name: 'primaryText', light: '#141414', dark: '#F2F4F7' }]);
  assert.equal(resolveColor(document.theme, 'theme.primaryText'), '#F2F4F7', 'the canvas draws the mode the theme starts in');
  assert.equal(resolveColor(document.theme, 'theme.primaryText', 'light'), '#141414');
  assert.equal(resolveColor(document.theme, '#123456'), '#123456');
  const files = generate(document);
  const page = files.find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page, /import '\.\.\/app_colors\.dart';/);
  assert.match(page, /backgroundColor: AppColors\.of\(context\)\.background/);
  assert.match(page, /color: AppColors\.of\(context\)\.primaryText/);
  const appColors = files.find((file) => file.path === 'lib/vibeforge/app_colors.dart')!.content;
  assert.match(appColors, /class AppColors extends ThemeExtension<AppColors>/);
  assert.match(appColors, /static const light = AppColors\(\n\s+background: Color\(0xFFFFFFFF\),\n\s+primaryText: Color\(0xFF141414\),/);
  assert.match(appColors, /static const dark = AppColors\(\n\s+background: Color\(0xFF0F1115\),\n\s+primaryText: Color\(0xFFF2F4F7\),/);
  const app = files.find((file) => file.path === 'lib/vibeforge/app.dart')!.content;
  assert.match(app, /import 'app_colors\.dart';/);
  assert.match(app, /brightness: Brightness\.light,\n\s+extensions: const \[AppColors\.light\],/);
  assert.match(app, /brightness: Brightness\.dark,\n\s+extensions: const \[AppColors\.dark\],/);
  // Without theme colors read, a page leaves app_colors.dart out.
  const plain = generate(applyOperations(document, [{ type: 'removeWidget', id: 'label' }, { type: 'updateProps', id: document.pages[0].rootId, props: { backgroundColor: '#FFFFFF' } }]));
  assert.doesNotMatch(plain.find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content, /app_colors/);
  // A color that is in use cannot be removed, an unknown name is refused, and names are Dart fields that do not clash.
  assert.throws(() => applyOperations(document, [{ type: 'setTheme', theme: { mode: 'dark', colors: [colors[0]] } }]), /uses the theme color primaryText, which the theme does not define/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'label', props: { color: 'theme.accent' } }]), /theme color accent/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'label', props: { color: 'primaryText' } }]), /#RRGGBB, #RRGGBBAA or a theme color/);
  for (const bad of [
    { colors: [] }, { colors: [{ name: 'Background', light: '#FFFFFF', dark: '#000000' }] }, { colors: [{ name: 'lerp', light: '#FFFFFF', dark: '#000000' }] },
    { colors: [{ name: 'a', light: '#FFFFFF', dark: 'black' }] }, { colors: [{ name: 'a', light: '#FFFFFF', dark: '#000000' }, { name: 'a', light: '#FFFFFF', dark: '#000000' }] },
    { colors: [{ name: 'a', light: '#FFFFFF', dark: '#000000', extra: 1 }] },
  ]) {
    assert.throws(() => validate({ ...document, theme: bad as never }), BuilderError, JSON.stringify(bad));
  }
});

test('a tab bar labels one tab per child, starts on its initial tab and warns when labels and views differ', () => {
  const base = createDocument('Tabs', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const operations = planDrop(base, { newId: 'tabs', widgetType: 'TabBar' }, column, 'inside')!;
  assert.deepEqual(operations.map((operation) => operation.type === 'addWidget' && [operation.id, operation.widgetType]), [['tabs', 'TabBar'], ['tabs-1', 'Container'], ['tabs-2', 'Container']]);
  let document = applyOperations(base, operations);
  document = applyOperations(document, [
    { type: 'updateProps', id: 'tabs', props: { labels: 'Statistics\nNews\nRisk', initialIndex: 1, labelColor: '#141414', indicatorColor: '#0038FF', indicatorSize: 'label', viewSpacing: 12 } },
    { type: 'addWidget', id: 'tabs-3', widgetType: 'Text', parentId: 'tabs', props: { text: 'Risk' } },
  ]);
  assert.equal(diagnose(document).length, 0, 'three labels for three views');
  const page = generate(document).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page, /import '\.\.\/tabs\.dart';/);
  assert.match(page, /TabsView\(\n\s+key: const ValueKey\('vf:tabs'\),\n\s+labels: const \['Statistics', 'News', 'Risk'\],\n\s+initialIndex: 1,/);
  assert.match(page, /labelStyle: const TextStyle\(\n\s+fontSize: 14\.0,\n\s+fontWeight: FontWeight\.w500,\n\s+\),/);
  assert.match(page, /indicatorSize: TabBarIndicatorSize\.label/);
  assert.match(page, /viewSpacing: 12\.0/);
  assert.ok(generate(document).some((file) => file.path === 'lib/vibeforge/tabs.dart'));
  // Active tab only changes the canvas.
  const pageOf = (doc: typeof document) => generate(doc).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.equal(pageOf(applyOperations(document, [{ type: 'updateProps', id: 'tabs', props: { activeTab: 2 } }])), pageOf(document));
  const short = applyOperations(document, [{ type: 'updateProps', id: 'tabs', props: { labels: 'Statistics\nNews' } }]);
  assert.match(diagnose(short).find((issue) => issue.widgetId === 'tabs')!.message, /2 labels and 3 tab views/);
  assert.match(pageOf(short), /labels: const \['Statistics', 'News', 'Tab 3'\]/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'tabs', props: { labels: 'A\n\nC' } }]), /tab labels/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'tabs', props: { activeTab: 3 } }]), /active tab/);
  const row = applyOperations(document, [{ type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column }]);
  assert.throws(() => applyOperations(row, [{ type: 'moveWidget', id: 'tabs', parentId: 'row', index: 0 }]), /bounded width/);
});

test('a line chart with a width is a compact chart that can sit in a Row, such as a sparkline', () => {
  const base = createDocument('Spark', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'row', widgetType: 'Row', parentId: column }]);
  assert.throws(() => applyOperations(document, [{ type: 'addWidget', id: 'spark', widgetType: 'LineChart', parentId: 'row' }]), /bounded width/);
  const spark = applyOperations(document, [{ type: 'addWidget', id: 'spark', widgetType: 'LineChart', parentId: 'row', props: { width: 56, height: 28, tooltip: false, values: '3 4 3 6 5 8' } }]);
  assert.equal(diagnose(spark).length, 0);
  const page = generate(spark).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page, /SizedBox\(\n\s+width: 56\.0,\n\s+child: LineChartView\(/);
  assert.throws(() => applyOperations(spark, [{ type: 'updateProps', id: 'spark', props: { width: null } }]), /bounded width/, 'clearing the width needs a bounded parent again');
  // Placed from the palette or by a drop, a chart in a Row gets a width so it can go there; in a Column it fills.
  assert.deepEqual(placementProps(document, 'LineChart', 'row'), { width: 120 });
  assert.deepEqual(placementProps(document, 'LineChart', 'row', { width: 40, height: 20 }), { width: 40, height: 20 });
  assert.equal(placementProps(document, 'LineChart', column), undefined);
  assert.equal(placementProps(document, 'TextField', 'row'), undefined, 'a widget without its own width is unchanged');
  const dropped = planDrop(document, { widgetType: 'LineChart', newId: 'drop' }, 'row', 'inside');
  assert.equal(dropped?.[0].type === 'addWidget' && dropped[0].props?.width, 120);
});

test('a Haptic feedback action calls HapticFeedback with its style and imports services only where used', () => {
  const base = createDocument('Haptics', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'buzz', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'buzz', trigger: 'onTap', actions: [{ type: 'haptic', style: 'selection' }, { type: 'haptic', style: 'heavy' }] },
  ]);
  const page = generate(document).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page, /^import 'package:flutter\/services\.dart';$/m);
  assert.match(page, /HapticFeedback\.selectionClick\(\);\n\s+HapticFeedback\.heavyImpact\(\);/);
  assert.doesNotMatch(generate(base).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content, /services\.dart/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'buzz', trigger: 'onTap', actions: [{ type: 'haptic', style: 'loud' } as never] }]), /Haptic feedback action needs a style/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'buzz', trigger: 'onTap', actions: [{ type: 'haptic' } as never] }]), /Haptic feedback action needs a style/);
});

test('an Image sets its alignment in the box its fit leaves, and the default center is not written', () => {
  const base = createDocument('Photo', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [{ type: 'addWidget', id: 'photo', widgetType: 'Image', parentId: column, props: { height: 120, fit: 'contain', alignment: 'topLeft' } }]);
  const page = () => generate(document).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content;
  assert.match(page(), /fit: BoxFit\.contain,\n\s+alignment: Alignment\.topLeft,/);
  const centered = applyOperations(document, [{ type: 'updateProps', id: 'photo', props: { alignment: 'center' } }]);
  assert.doesNotMatch(generate(centered).find((file) => file.path.startsWith('lib/vibeforge/pages/'))!.content, /alignment: Alignment/);
  assert.throws(() => applyOperations(document, [{ type: 'updateProps', id: 'photo', props: { alignment: 'none' } }]));
});

test('extra widgets validate their data, generate their support file only when placed, and keep values actions read', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const add = (id: string, widgetType: string, props = {}) => ({ type: 'addWidget' as const, id, widgetType, parentId: column, props });
  const refuse = (widgetType: string, props: Record<string, string | number | boolean | null>, pattern: RegExp) => assert.throws(() => applyOperations(base, [add('x', widgetType, props)]), pattern);
  refuse('BarChart', { values: '1 two' }, /1 to 50 numbers/);
  refuse('PieChart', { values: '0 0' }, /at least one above 0/);
  refuse('PieChart', { colors: 'red' }, /#RRGGBB/);
  refuse('Barcode', { data: 'café' }, /without accents/);
  // Fields that do not match yet are a warning, because only one can be changed at a time.
  const uneven = applyOperations(base, [add('bars', 'BarChart', { values: '1 2', labels: 'a\nb\nc' }), add('table', 'DataTable', { columns: 'A\nB', rows: '1 | 2 | 9\n3' })]);
  assert.deepEqual(diagnose(uneven).map((issue) => issue.widgetId), ['bars', 'table']);
  assert.match(generate(uneven)[0].content, /labels: const \['a', 'b'\][\s\S]+\['1', '2'\],\s+\['3', ''\]/);
  refuse('Calendar', { initialValue: '2026-02-30' }, /real date/);
  refuse('PinCode', { length: 2, initialValue: '123' }, /longer than/);
  refuse('PinCode', { initialValue: 'a1' }, /only digits/);
  const files = (document: BuilderDocument) => generate(document).map((file) => file.path);
  assert.equal(files(base).some((path) => /shape_charts|calendars|pin_codes|signatures|barcodes|markdown_views|data_tables|carousels|drag_drop|pickers|animations/.test(path)), false);
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'app', variable: { name: 'code', type: 'String', initial: 'A1' } },
    add('bars', 'BarChart'), add('pie', 'PieChart'), add('bar', 'Barcode'), add('md', 'Markdown'), add('table', 'DataTable'), add('reel', 'Carousel'), add('deck', 'SwipeableStack'), add('sticky', 'StickyHeader'),
    add('day', 'Calendar', { initialValue: '2026-12-18' }), add('pin', 'PinCode'), add('sign', 'Signature'), add('from', 'Draggable'), add('to', 'DragTarget', { accepts: 'a\nb' }),
    { type: 'setBinding', id: 'bar', prop: 'data', ref: { scope: 'app', name: 'code' } },
    { type: 'setActions', id: 'to', trigger: 'onAccept', actions: [{ type: 'updateState', target: { scope: 'app', name: 'code' }, operation: 'set', value: { widget: 'to' } }, { type: 'resetFormField', widget: 'sign' }, { type: 'setFormField', widget: 'day', value: { literal: '2026-01-02' } }] },
  ]);
  const code = generate(document)[0].content;
  assert.match(code, /String _calendarValue1 = '2026-12-18';/);
  assert.match(code, /data: AppState\.instance\.code/);
  assert.match(code, /setState\(\(\) => _dropValue1 = value\);\s+AppState\.instance\.code = _dropValue1;\s+setState\(\(\) => _signatureValue1 = false\);\s+setState\(\(\) => _calendarValue1 = '2026-01-02'\);/);
  assert.match(code, /accepts: const \['a', 'b'\]/);
  for (const name of ['shape_charts', 'calendars', 'pin_codes', 'signatures', 'barcodes', 'markdown_views', 'data_tables', 'carousels', 'drag_drop', 'swipe_stacks', 'sticky_headers']) {
    assert.ok(files(document).includes(`lib/vibeforge/${name}.dart`), name);
    assert.match(code, new RegExp(`import '\\.\\./${name}\\.dart';`));
  }
  // What was dropped is not a field an action can set.
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'sign', trigger: 'onChanged', actions: [{ type: 'setFormField', widget: 'to', value: { literal: 'a' } }] }]), BuilderError);
});

test('a barcode is Code 128: every symbol is 11 modules, the stop 13, and the check symbol closes the sum', () => {
  const widths = barcodeWidths('VF-2026')!;
  const sum = (list: number[]) => list.reduce((total, width) => total + width, 0);
  // Start, seven characters, check, stop.
  assert.equal(widths.length, 9 * 6 + 7);
  for (let at = 0; at < 9; at++) assert.equal(sum(widths.slice(at * 6, at * 6 + 6)), 11);
  assert.equal(sum(widths.slice(-7)), 13);
  assert.equal(barcodeWidths('é'), undefined);
});

test('loops, parallel branches, pickers and widget animations validate, follow renames and generate awaited code', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const call = {
    id: 'c1', name: 'List users', method: 'GET' as const, url: 'https://api.example.com/users', headers: [], params: [], body: '', variables: [],
    paths: [{ name: 'users', path: '$.data', type: 'List' as const }, { name: 'total', path: '$.total', type: 'int' as const }],
  };
  const document = applyOperations(base, [
    { type: 'setApiCall', call },
    { type: 'addVariable', scope: 'page', pageId: page.id, variable: { name: 'last', type: 'String', initial: '' } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column },
    { type: 'setAnimation', id: 'box', animation: { effect: 'shake', trigger: 'action', duration: 300, delay: 0, curve: 'linear', repeat: false } },
  ]);
  const last = { scope: 'page' as const, name: 'last' };
  const apiCall: Action = { type: 'apiCall', call: 'c1', args: {}, output: 'reply' };
  const loop: Action = { type: 'loop', list: { output: 'reply', field: 'users' }, item: 'user', actions: [{ type: 'updateState', target: last, operation: 'set', value: { item: 'user', path: '$.name', type: 'String' } }] };
  const act = (actions: Action[], from = document) => applyOperations(from, [{ type: 'setActions', id: 'go', trigger: 'onTap', actions }]);
  const code = (from: BuilderDocument) => generate(from)[0].content;
  assert.match(code(act([apiCall, loop])), /final reply = await ListUsersCall\.call\(\);\s+if \(!context\.mounted\) return;\s+for \(final user in ListUsersCall\.users\(reply\.jsonBody\) \?\? const <Object\?>\[\]\) \{\s+setState/);
  assert.match(code(act([apiCall, { ...loop, actions: [{ type: 'haptic', style: 'light' }] }])), /for \(final _ in /);
  // The position is an optional int that only the loop's own actions read.
  const total: Action = { type: 'snackBar', message: { output: 'at' } };
  assert.match(code(act([apiCall, { ...loop, index: 'at', actions: [total] }])), /for \(final \(at, _\) in \(ListUsersCall\.users\(reply\.jsonBody\) \?\? const <Object\?>\[\]\)\.indexed\) \{/);
  assert.match(code(act([apiCall, { ...loop, index: 'at' }])), /for \(final user in /);
  assert.throws(() => act([apiCall, { ...loop, index: 'at' }, total]), /at/);
  assert.throws(() => act([apiCall, { ...loop, index: 'user' }]), /name of a list item/);
  assert.throws(() => act([loop]), /no earlier action/);
  assert.throws(() => act([apiCall, { ...loop, list: { output: 'reply', field: 'total' } }]), /no List JSON path named total/);
  assert.throws(() => act([apiCall, { ...loop, item: 'last' }]), /page variable/);
  assert.throws(() => act([apiCall, { ...loop, actions: [loop] }]), /already repeats items named user/);
  // Renaming a path follows into the loop.
  const renamed = applyOperations(act([apiCall, loop]), [{ type: 'setApiCall', call: { ...call, paths: [{ name: 'people', path: '$.data', type: 'List' }] }, renames: { paths: { users: 'people' } } }]);
  assert.match(code(renamed), /ListUsersCall\.people\(reply\.jsonBody\)/);
  assert.deepEqual(renameItem([loop], 'user', 'person')[0], loop.type === 'loop' && { ...loop, actions: [{ type: 'updateState', target: last, operation: 'set', value: { item: 'person', path: '$.name', type: 'String' } }] });

  const both = act([{ type: 'parallel', branches: [[apiCall], [{ type: 'pickDate', pick: 'date', initial: { literal: '' }, output: 'day' }, { type: 'updateState', target: last, operation: 'set', value: { output: 'day' } }]] }]);
  assert.match(code(both), /await Future\.wait<void>\(\[\s+\(\) async \{\s+await ListUsersCall\.call\(\);[\s\S]+\(\) async \{\s+final day = await pickDate\(context, ''\);/);
  assert.throws(() => act([{ type: 'parallel', branches: [[]] }]), /2 to 5 branches/);
  // An output set in one branch is not visible after the branches.
  assert.throws(() => act([{ type: 'parallel', branches: [[apiCall], []] }, loop]), /no earlier action/);
  assert.throws(() => act([{ type: 'pickDate', pick: 'time', initial: { literal: '25:00' }, output: 'at' }]), /HH:mm/);

  const animated = act([{ type: 'animate', widget: 'box', operation: 'play' }]);
  assert.match(code(animated), /final _effect1 = EffectController\(\);/);
  assert.match(code(animated), /_effect1\.play\(\);/);
  assert.match(code(animated), /effect: Effect\.shake,\s+controller: _effect1,\s+onLoad: false,\s+duration: const Duration\(milliseconds: 300\),\s+curve: Curves\.linear/);
  assert.throws(() => applyOperations(animated, [{ type: 'setAnimation', id: 'box', animation: null }]), /Change the action before/);
  assert.throws(() => act([{ type: 'animate', widget: 'go', operation: 'play' }]), /needs a widget with an animation/);
});

test('accessibility settings, gestures, hero tags and app lifecycle events generate their Flutter widgets and refuse misuse', () => {
  const base = createDocument('App', ids());
  const page = base.pages[0];
  const column = base.widgets[page.rootId].children[0];
  const tap: Action[] = [{ type: 'haptic', style: 'light' }];
  const document = applyOperations(base, [
    { type: 'addWidget', id: 'box', widgetType: 'Container', parentId: column },
    { type: 'setSemantics', id: 'box', semantics: { label: 'Photo', hint: 'Opens it', header: true } },
    { type: 'setHeroTag', id: 'box', tag: ' photo ' },
    { type: 'setPageActions', pageId: page.id, trigger: 'onResume', actions: tap },
    { type: 'setPageActions', pageId: page.id, trigger: 'onPause', actions: tap },
  ]);
  const code = (from: BuilderDocument) => generate(from)[0].content;
  assert.match(code(document), /Hero\(\s+tag: 'photo',\s+child: Semantics\(\s+container: true,\s+header: true,\s+label: 'Photo',\s+hint: 'Opens it',/);
  assert.match(code(document), /late final AppLifecycleListener _lifecycle;[\s\S]+_lifecycle = AppLifecycleListener\(\s+onResume: [\s\S]+onPause: [\s\S]+_lifecycle\.dispose\(\);/);
  const gestures = applyOperations(document, (['onDoubleTap', 'onLongPress'] as const).map((trigger) => ({ type: 'setActions' as const, id: 'box', trigger, actions: tap })));
  assert.match(code(gestures), /GestureDetector\(\s+behavior: HitTestBehavior\.opaque,\s+onDoubleTap: [\s\S]+onLongPress: /);
  assert.doesNotMatch(code(gestures), /button: true|container: true/);
  assert.match(code(applyOperations(document, [{ type: 'setSemantics', id: 'box', semantics: { exclude: true } }])), /ExcludeSemantics\(/);
  const refuse = (operations: BuilderOperation[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  refuse([{ type: 'setSemantics', id: 'box', semantics: { label: ' ' } }], /1 to 500 characters/);
  refuse([{ type: 'setSemantics', id: page.rootId, semantics: { header: true } }], /page body/);
  refuse([{ type: 'addWidget', id: 'two', widgetType: 'Text', parentId: column }, { type: 'setHeroTag', id: 'two', tag: 'photo' }], /used twice/);
  refuse([{ type: 'addWidget', id: 'inner', widgetType: 'Text', parentId: 'box' }, { type: 'setHeroTag', id: 'inner', tag: 'other' }], /cannot contain another/);
  // A copy cannot share the tag, and an empty tag removes it.
  assert.equal(applyOperations(document, [{ type: 'duplicateWidget', id: 'box', newIds: ['copy'] }]).widgets.copy.heroTag, undefined);
  assert.equal('heroTag' in applyOperations(document, [{ type: 'setHeroTag', id: 'box', tag: '' }]).widgets.box, false);
});

test('a diff keeps unchanged lines apart from added and removed ones, in hunks with context', () => {
  const before = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
  const after = before.map((line) => (line === 'line 5' ? 'five' : line)).filter((line) => line !== 'line 25');
  after.splice(6, 0, 'extra');
  const diff = diffFile(`${before.join('\n')}\n`, `${after.join('\n')}\n`);
  assert.deepEqual([diff.added, diff.removed, diff.hunks.length], [2, 2, 2]);
  assert.deepEqual(diff.hunks[0].map((line) => `${{ same: ' ', add: '+', remove: '-' }[line.type]}${line.text}`), [' line 2', ' line 3', ' line 4', '-line 5', '+five', ' line 6', '+extra', ' line 7', ' line 8', ' line 9']);
  assert.deepEqual(diff.hunks[1].find((line) => line.type === 'remove'), { type: 'remove', text: 'line 25', before: 25 });
  assert.deepEqual(diffFile(null, 'a\nb\n').hunks, [[{ type: 'add', text: 'a', after: 1 }, { type: 'add', text: 'b', after: 2 }]]);
  assert.deepEqual(diffFile('a\n', 'a\n'), { added: 0, removed: 0, hunks: [] });
});

test('a widget without a width fills a tight one, as Flutter lays it out', () => {
  let next = 0;
  const base = createDocument('Widths', () => `d${++next}`);
  const column = Object.keys(base.widgets).find((id) => base.widgets[id].type === 'Column')!;
  const add = (id: string, widgetType: string, parentId: string, props: Record<string, PropValue> = {}) => ({ type: 'addWidget' as const, id, widgetType, parentId, index: 0, props });
  const doc = applyOperations(base, [
    add('outer', 'Column', column, { crossAxisAlignment: 'stretch' }), add('box', 'Container', 'outer', { alignment: 'none' }), add('filled', 'Button', 'box'),
    add('aligned', 'Container', 'outer', { alignment: 'topLeft' }), add('loose', 'Button', 'aligned'),
    add('row', 'Row', 'outer'), add('direct', 'Button', 'row'), add('expanded', 'Expanded', 'row'), add('shared', 'Button', 'expanded'),
  ]);
  assert.deepEqual(['filled', 'loose', 'direct', 'shared'].map((id) => tightWidth(doc, id)), [true, false, false, true]);
});

test('languages translate fixed texts, show on the canvas and refuse what the app lacks', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [
    { type: 'setLanguages', languages: ['en', 'fr'] },
    { type: 'addWidget', id: 'hello', widgetType: 'Text', parentId: column, props: { text: 'Hello' } },
    { type: 'setTranslation', id: 'hello', prop: 'text', language: 'fr', text: 'Bonjour' },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'setLanguage', language: 'fr' }] },
  ]);
  const files = generate(document);
  assert.match(files[0].content, /context\.tr\('Hello', const \{'fr': 'Bonjour'\}\)/);
  assert.match(files[0].content, /await AppLocale\.use\('fr'\);/);
  assert.match(files.find((file) => file.path.endsWith('/app.dart'))!.content, /supportedLocales: AppLocale\.supported/);
  assert.ok(files.some((file) => file.path.endsWith('/localization.dart')));
  assert.equal(localized(document, 'fr').widgets.hello.props.text, 'Bonjour');
  assert.equal(localized(document, 'en'), document);
  const refuse = (operations: BuilderOperation[], pattern: RegExp) => assert.throws(() => applyOperations(document, operations), pattern);
  refuse([{ type: 'setLanguages', languages: ['en'] }], /2 to 20 languages/);
  refuse([{ type: 'setLanguages', languages: ['en', 'xx'] }], /offered languages/);
  refuse([{ type: 'setLanguages', languages: null }], /needs an app with languages/);
  refuse([{ type: 'setLanguages', languages: ['en', 'de'] }], /no longer has/);
  refuse([{ type: 'setTranslation', id: 'hello', prop: 'fontSize', language: 'fr', text: 'x' }], /no text named fontSize/);
  // Clearing the only translation leaves no trace, and an app without languages generates plain texts.
  const cleared = applyOperations(document, [{ type: 'setTranslation', id: 'hello', prop: 'text', language: 'fr', text: '' }]);
  assert.equal('translations' in cleared.widgets.hello, false);
  assert.match(generate(cleared)[0].content, /'Hello'/);
  assert.ok(!generate(base).some((file) => file.path.endsWith('/localization.dart')));
});

test('side panels fold away before the canvas gets too narrow, and a choice by hand wins', () => {
  const at = (room: number, choices = {}) => { const { left, right, canvasFits } = panelLayout(room, choices); return [left, right, canvasFits]; };
  assert.deepEqual(at(Infinity), [true, true, true]);
  assert.deepEqual(at(896), [true, true, true]);
  assert.deepEqual(at(895), [false, true, true]);
  assert.deepEqual(at(680), [true, false, true]);
  assert.deepEqual(at(500), [false, false, true]);
  // The opened panel takes the room the other one had; both can be open by choice, and the canvas then shrinks.
  assert.deepEqual(at(895, { left: true }), [true, false, true]);
  assert.deepEqual(at(700, { left: true, right: true }), [true, true, false]);
  assert.deepEqual(at(Infinity, { right: false }), [true, false, true]);
});

test('the storyboard reads real navigation, through components and action blocks, and finds pages nothing opens', () => {
  const base = createDocument('App', ids());
  const start = base.pages[0];
  const column = base.widgets[start.rootId].children[0];
  const document = applyOperations(base, [
    ...['detail', 'deep', 'lost'].map((id) => ({ type: 'addPage' as const, id, rootId: `${id}-root`, name: id, route: `/${id}` })),
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column, props: { label: 'Details' } },
    { type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'navigate', page: 'detail' }] },
    { type: 'addComponent', id: 'link', rootId: 'link-root', name: 'Link', widgetType: 'Container' },
    { type: 'addWidget', id: 'inner', widgetType: 'Button', parentId: 'link-root', props: { label: 'Deeper' } },
    { type: 'setActions', id: 'inner', trigger: 'onTap', actions: [{ type: 'navigate', page: 'deep', allowBack: false }] },
    { type: 'addWidget', id: 'placed', widgetType: 'ComponentInstance', parentId: 'detail-root', props: { component: 'link' } },
  ]);
  const board = storyboard(document);
  assert.deepEqual(board.links, [
    { from: start.id, to: 'detail', label: 'Details, on tap', ownerId: start.id, replaces: false, widgetId: 'go' },
    { from: 'detail', to: 'deep', label: 'Deeper, on tap', ownerId: 'link', replaces: true, widgetId: 'inner' },
  ]);
  assert.deepEqual(board.columns, [[start.id], ['detail'], ['deep'], ['lost']]);
  assert.deepEqual(board.unreached, ['lost']);
});

test('a constant generates a compile-time value that can be bound but not changed', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'app', variable: { name: 'supportEmail', type: 'String', initial: 'help@example.com', constant: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'taps', type: 'int', initial: 0 } },
    { type: 'addWidget', id: 'mail', widgetType: 'Text', parentId: column },
    { type: 'setBinding', id: 'mail', prop: 'text', ref: { scope: 'app', name: 'supportEmail' } },
    { type: 'addWidget', id: 'go', widgetType: 'Button', parentId: column },
  ]);
  const files = generate(document);
  const state = files.find((file) => file.path.endsWith('/app_state.dart'))!.content;
  assert.match(state, /static const String supportEmail = 'help@example\.com';/);
  assert.doesNotMatch(state, /_supportEmail/);
  assert.match(files[0].content, /Text\(\s*AppState\.supportEmail,/);
  assert.doesNotMatch(files[0].content, /ListenableBuilder/, 'a constant needs no rebuild');
  const change = (name: string): BuilderOperation[] => [{ type: 'setActions', id: 'go', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name }, operation: 'set', value: { literal: name === 'taps' ? 1 : 'x' } }] }];
  assert.throws(() => applyOperations(document, change('supportEmail')), /supportEmail is a constant/);
  const counting = applyOperations(document, change('taps'));
  assert.throws(() => applyOperations(counting, [{ type: 'updateVariable', scope: 'app', name: 'taps', variable: { name: 'taps', type: 'int', initial: 0, constant: true } }]), /taps is a constant/);
  assert.throws(() => applyOperations(document, [{ type: 'updateVariable', scope: 'app', name: 'supportEmail', variable: { name: 'supportEmail', type: 'String', initial: '', constant: true, persisted: true } }]), /Turn off Persisted/);
});

test('a swipeable stack runs an action per side, and a sticky header takes its first child as the header', () => {
  const base = createDocument('App', ids());
  const column = base.widgets[base.pages[0].rootId].children[0];
  const add = (id: string, widgetType: string, parentId: string, props: Record<string, PropValue> = {}): BuilderOperation => ({ type: 'addWidget', id, widgetType, parentId, props });
  const document = applyOperations(base, [
    { type: 'addVariable', scope: 'app', variable: { name: 'liked', type: 'int', initial: 0 } },
    add('deck', 'SwipeableStack', column, { loop: true }), add('card', 'Text', 'deck', { text: 'Card' }),
    add('sticky', 'StickyHeader', column), add('head', 'Text', 'sticky', { text: 'Head' }), add('row1', 'Text', 'sticky', { text: 'Row 1' }), add('row2', 'Text', 'sticky', { text: 'Row 2' }),
    add('bare', 'StickyHeader', column),
    { type: 'setActions', id: 'deck', trigger: 'onSwipeRight', actions: [{ type: 'updateState', target: { scope: 'app', name: 'liked' }, operation: 'increment' }] },
  ]);
  const code = generate(document)[0].content;
  assert.match(code, /SwipeStack\(\s*key: [^\n]+\s*loop: true,\s*onSwipeRight: \(\) \{?/);
  assert.doesNotMatch(code, /onSwipeLeft/);
  assert.match(code, /header: [^\n]*Text\([\s\S]{0,120}'Head'[\s\S]{0,300}content: Column\(\s*crossAxisAlignment: CrossAxisAlignment\.stretch[\s\S]{0,200}'Row 1'[\s\S]{0,200}'Row 2'/);
  assert.match(code, /header: const SizedBox\.shrink\(\),\s*content: const SizedBox\.shrink\(\)/);
  assert.throws(() => applyOperations(document, [{ type: 'setActions', id: 'deck', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'app', name: 'liked' }, operation: 'increment' }] }]), BuilderError);
});
