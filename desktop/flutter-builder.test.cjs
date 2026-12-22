const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { declareAssetFolder, detectStateManagement, makeFlutterBuilder, inspectManaged, managedContent } = require('./flutter-builder.cjs');

async function setup(t, { pubspec = true } = {}) {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  if (pubspec) await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\n');
  const builder = makeFlutterBuilder();
  const call = (fields) => builder.handle({ projectPath, ...fields });
  const ok = async (fields) => {
    const result = await call(fields);
    assert.ok('data' in result, result.error);
    return result.data;
  };
  return { projectPath, call, ok };
}

const doc = (revision, appName = 'App') => ({ version: 1, revision, appName, startPageId: 'p', pages: [], widgets: {} });

test('existing Flutter state-management evidence is detected without migrating the Builder document', async (t) => {
  const { projectPath, ok } = await setup(t);
  await fs.mkdir(path.join(projectPath, 'lib', 'vibeforge'), { recursive: true });
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\ndependencies:\n  flutter:\n    sdk: flutter\n  flutter_bloc: ^9.0.0\n');
  await fs.writeFile(path.join(projectPath, 'lib', 'vibeforge', 'app_state.dart'), 'class AppState extends Bloc<AppStateEvent, int> {}\n');
  await fs.writeFile(path.join(projectPath, 'lib', 'vibeforge', 'app.dart'), 'BlocProvider<AppState>.value(value: AppState.instance);\n');

  const document = doc(0);
  document.stateManagement = 'cubit';
  const detection = await detectStateManagement(projectPath, document);
  assert.equal(detection.detected, 'bloc');
  assert.deepEqual(detection.candidates, ['bloc', 'cubit']);
  assert.deepEqual(detection.conflict, { document: 'cubit', detected: 'bloc' });

  await fs.mkdir(path.join(projectPath, '.vibeforge', 'builder'), { recursive: true });
  await fs.writeFile(path.join(projectPath, '.vibeforge', 'builder', 'app.vfapp.json'), JSON.stringify(document));
  const opened = await ok({ action: 'open' });
  assert.equal(opened.document.stateManagement, 'cubit', 'opening must not silently migrate the document');
  assert.deepEqual(opened.stateManagement.conflict, { document: 'cubit', detected: 'bloc' });
});

test('package-only state-management evidence stays non-destructive when source is absent', async (t) => {
  const { projectPath } = await setup(t);
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\ndependencies:\n  provider: ^6.1.2\n');
  const detection = await detectStateManagement(projectPath, doc(0));
  assert.equal(detection.detected, 'provider');
  assert.deepEqual(detection.candidates, ['provider']);
});

test('documents are created, saved by revision, and undone as new revisions', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  assert.deepEqual(await ok({ action: 'open' }), { document: null, history: { canUndo: false, canRedo: false } });
  await ok({ action: 'create', document: doc(0) });
  assert.match((await call({ action: 'create', document: doc(0) })).error, /already has/);
  const saved = await ok({ action: 'save', revision: 0, document: doc(1, 'Renamed') });
  assert.deepEqual(saved.history, { canUndo: true, canRedo: false });
  assert.match((await call({ action: 'save', revision: 0, document: doc(1) })).error, /changed/);
  assert.match((await call({ action: 'save', revision: 1, document: doc(5) })).error, /next revision/);
  const undone = await ok({ action: 'undo', revision: 1 });
  assert.equal(undone.document.appName, 'App');
  assert.equal(undone.document.revision, 2);
  const redone = await ok({ action: 'redo', revision: 2 });
  assert.equal(redone.document.appName, 'Renamed');
  const file = path.join(projectPath, '.vibeforge', 'builder', 'app.vfapp.json');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).revision, 3);
  await fs.writeFile(file, JSON.stringify(doc(9, 'Outside')));
  assert.equal((await ok({ action: 'open' })).history.canUndo, false, 'an outside change discards history');
});

test('a folder without pubspec.yaml and unsupported documents are refused', async (t) => {
  const plain = await setup(t, { pubspec: false });
  assert.match((await plain.call({ action: 'open' })).error, /pubspec/);
  const { projectPath, call } = await setup(t);
  await fs.mkdir(path.join(projectPath, '.vibeforge', 'builder'), { recursive: true });
  await fs.writeFile(path.join(projectPath, '.vibeforge', 'builder', 'app.vfapp.json'), '{"version":7,"revision":0}');
  assert.match((await call({ action: 'open' })).error, /Unsupported/);
});

test('managed output detects modified and unmanaged files and never overwrites them silently', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const read = (relative) => fs.readFile(path.join(projectPath, relative), 'utf8');
  const first = await ok({ action: 'generate', files: [
    { path: 'lib/vibeforge/app.dart', content: 'app v1\n' },
    { path: 'lib/vibeforge/pages/home_page.dart', content: 'home v1\n' },
    { path: 'lib/vibeforge/pages/old_page.dart', content: 'old\n' },
  ] });
  assert.deepEqual(first.written.length, 3);
  assert.equal(inspectManaged(await read('lib/vibeforge/app.dart')).body, 'app v1\n');
  const again = await ok({ action: 'generate', files: [
    { path: 'lib/vibeforge/app.dart', content: 'app v1\n' },
    { path: 'lib/vibeforge/pages/home_page.dart', content: 'home v2\n' },
  ] });
  assert.deepEqual(again.unchanged, ['lib/vibeforge/app.dart']);
  assert.deepEqual(again.written, ['lib/vibeforge/pages/home_page.dart']);
  assert.deepEqual(again.removed, ['lib/vibeforge/pages/old_page.dart'], 'an unmodified managed page no longer in the app is removed');

  // A developer edits a generated file by hand.
  const edited = (await read('lib/vibeforge/pages/home_page.dart')).replace('home v2', 'home manual');
  await fs.writeFile(path.join(projectPath, 'lib/vibeforge/pages/home_page.dart'), edited);
  await fs.writeFile(path.join(projectPath, 'lib/vibeforge/pages/mine.dart'), '// my own file\n');
  const blocked = await ok({ action: 'generate', files: [
    { path: 'lib/vibeforge/app.dart', content: 'app v2\n' },
    { path: 'lib/vibeforge/pages/home_page.dart', content: 'home v3\n' },
  ] });
  assert.deepEqual(blocked.conflicts.map((conflict) => [conflict.path, conflict.reason]), [
    ['lib/vibeforge/pages/home_page.dart', 'modified'],
    ['lib/vibeforge/pages/mine.dart', 'unmanagedStale'],
  ]);
  assert.deepEqual(blocked.written, []);
  assert.equal(inspectManaged(await read('lib/vibeforge/app.dart')).body, 'app v1\n', 'nothing is written while conflicts remain');
  assert.equal(await read('lib/vibeforge/pages/home_page.dart'), edited);

  const forced = await ok({ action: 'generate', overwrite: ['lib/vibeforge/pages/home_page.dart'], files: [
    { path: 'lib/vibeforge/app.dart', content: 'app v2\n' },
    { path: 'lib/vibeforge/pages/home_page.dart', content: 'home v3\n' },
    { path: 'lib/vibeforge/pages/mine.dart', content: 'replaced\n' },
  ] });
  assert.ok(forced.conflicts.length === 1 && forced.conflicts[0].reason === 'unmanaged', 'an unmanaged file with the same name still needs its own confirmation');
  const backups = path.join(projectPath, '.vibeforge', 'backups');
  await assert.rejects(fs.readdir(backups));
  const accepted = await ok({ action: 'generate', overwrite: ['lib/vibeforge/pages/home_page.dart', 'lib/vibeforge/pages/mine.dart'], files: [
    { path: 'lib/vibeforge/app.dart', content: 'app v2\n' },
    { path: 'lib/vibeforge/pages/home_page.dart', content: 'home v3\n' },
    { path: 'lib/vibeforge/pages/mine.dart', content: 'replaced\n' },
  ] });
  assert.equal(accepted.written.length, 3);
  const [stamp] = await fs.readdir(backups);
  assert.equal(await fs.readFile(path.join(backups, stamp, 'lib/vibeforge/pages/home_page.dart'), 'utf8'), edited);
  assert.equal(await fs.readFile(path.join(backups, stamp, 'lib/vibeforge/pages/mine.dart'), 'utf8'), '// my own file\n');

  for (const bad of ['lib/main.dart', '../x.dart', 'lib/vibeforge/../../x.dart', 'lib/vibeforge/pages/A.dart']) {
    assert.match((await call({ action: 'generate', files: [{ path: bad, content: '' }] })).error, /under lib\/vibeforge/);
  }
  assert.equal(inspectManaged(managedContent('x')).state, 'managed');
  assert.equal(inspectManaged('// hand written\nx').state, 'unmanaged');
});

test('a review lists each change without writing, and the last generation can be undone unless a file was edited since', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const read = (relative) => fs.readFile(path.join(projectPath, relative), 'utf8').catch(() => null);
  const app = 'lib/vibeforge/app.dart', home = 'lib/vibeforge/pages/home_page.dart', old = 'lib/vibeforge/pages/old_page.dart';
  assert.match((await call({ action: 'undoGenerate' })).error, /no generation to undo/);
  await ok({ action: 'generate', files: [{ path: app, content: 'app v1\n' }, { path: old, content: 'old\n' }] });
  const before = await Promise.all([app, home, old].map(read));
  const files = [{ path: app, content: 'app v2\n' }, { path: home, content: 'home\n' }];

  const plan = await ok({ action: 'generate', files, dryRun: true });
  assert.deepEqual(plan.changes, [
    { path: app, current: 'app v1\n', next: 'app v2\n' }, { path: home, current: null, next: 'home\n' }, { path: old, current: 'old\n', next: null },
  ]);
  assert.deepEqual(await Promise.all([app, home, old].map(read)), before, 'a review writes nothing');

  await ok({ action: 'generate', files });
  assert.equal(await read(old), null);
  const written = await read(app);
  await fs.writeFile(path.join(projectPath, app), `${written}// mine\n`);
  assert.match((await call({ action: 'undoGenerate' })).error, /Changed since it was generated: lib\/vibeforge\/app\.dart\. Nothing was undone/);
  assert.match(await read(home), /home/);
  await fs.writeFile(path.join(projectPath, app), written);
  assert.deepEqual(await ok({ action: 'undoGenerate' }), { restored: [app, old], deleted: [home] });
  assert.deepEqual(await Promise.all([app, home, old].map(read)), before, 'every file is back as it was');
  assert.match((await call({ action: 'undoGenerate' })).error, /no generation to undo/);

  // A record that names a file outside the generated folder is refused.
  await fs.writeFile(path.join(projectPath, '.vibeforge/builder/last-generation.json'), JSON.stringify({ files: [{ path: 'lib/main.dart', before: 'x', after: null }] }));
  assert.match((await call({ action: 'undoGenerate' })).error, /damaged/);
  assert.equal(await read('lib/main.dart'), null);
});

test('the entry point is replaced only on request and the previous file is backed up', async (t) => {
  const { projectPath, ok } = await setup(t);
  await fs.mkdir(path.join(projectPath, 'lib'));
  await fs.writeFile(path.join(projectPath, 'lib', 'main.dart'), 'void main() {}\n');
  const result = await ok({ action: 'useEntry', content: 'entry\n' });
  assert.equal(result.changed, true);
  assert.equal(await fs.readFile(path.join(projectPath, 'lib', 'main.dart'), 'utf8'), 'entry\n');
  assert.equal(await fs.readFile(path.join(projectPath, result.backup), 'utf8'), 'void main() {}\n');
  assert.equal((await ok({ action: 'useEntry', content: 'entry\n' })).changed, false);
});

test('generated imports of undeclared packages block the write until the package is added explicitly', async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const pubspec = 'name: fixture\n\ndependencies:\n  flutter:\n    sdk: flutter\n  # http: commented out\n\ndev_dependencies:\n  http: ^1.0.0\n';
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), pubspec);
  await fs.writeFile(path.join(projectPath, 'pubspec.lock'), 'lock v1\n');
  let fail = true;
  const added = [];
  const builder = makeFlutterBuilder({
    pubAdd: async (root, name) => {
      added.push(name);
      await fs.writeFile(path.join(root, 'pubspec.lock'), 'lock broken\n');
      if (fail) throw new Error('offline');
      await fs.writeFile(path.join(root, 'pubspec.yaml'), pubspec.replace('    sdk: flutter\n', `    sdk: flutter\n  ${name}: ^1.6.0\n`));
    },
  });
  const call = (fields) => builder.handle({ projectPath, ...fields });
  const files = [
    { path: 'lib/vibeforge/app.dart', content: "import 'package:flutter/material.dart';\n" },
    { path: 'lib/vibeforge/api_calls.dart', content: "import 'dart:convert';\n\nimport 'package:http/http.dart' as http;\n" },
  ];
  const blocked = (await call({ action: 'generate', files })).data;
  assert.deepEqual(blocked.missingDependencies, ['http'], 'a dev dependency or a comment does not count');
  assert.deepEqual(blocked.written, []);
  await assert.rejects(fs.stat(path.join(projectPath, 'lib')), 'nothing is written');
  assert.match((await call({ action: 'addDependency', name: 'left_pad' })).error, /only adds packages/);
  assert.match((await call({ action: 'addDependency', name: 'http' })).error, /could not be added.*restored.*offline/);
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.yaml'), 'utf8'), pubspec);
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.lock'), 'utf8'), 'lock v1\n');
  fail = false;
  const result = (await call({ action: 'addDependency', name: 'http' })).data;
  assert.equal(result.added, true);
  assert.equal(await fs.readFile(path.join(projectPath, result.backup), 'utf8'), pubspec);
  assert.deepEqual((await call({ action: 'addDependency', name: 'http' })).data, { added: false });
  assert.deepEqual(added, ['http', 'http']);
  const written = (await call({ action: 'generate', files })).data;
  assert.deepEqual(written.missingDependencies, []);
  assert.deepEqual(written.written.sort(), ['lib/vibeforge/api_calls.dart', 'lib/vibeforge/app.dart']);
  const removed = (await call({ action: 'generate', files: files.slice(0, 1) })).data;
  assert.deepEqual(removed.removed, ['lib/vibeforge/api_calls.dart'], 'an unused managed API client is removed');
  await fs.writeFile(path.join(projectPath, 'lib/vibeforge/api_calls.dart'), 'hand written\n');
  const kept = (await call({ action: 'generate', files: files.slice(0, 1) })).data;
  assert.deepEqual(kept.conflicts.map((conflict) => [conflict.path, conflict.reason]), [['lib/vibeforge/api_calls.dart', 'unmanagedStale']]);
});

test('asset folders are declared under flutter: assets: without disturbing the rest of pubspec.yaml', () => {
  const created = 'name: app\n\nflutter:\n  uses-material-design: true\n  # assets:\n  #   - images/a.png\n';
  assert.equal(declareAssetFolder(created, 'assets/vibeforge/'), 'name: app\n\nflutter:\n  assets:\n    - assets/vibeforge/\n  uses-material-design: true\n  # assets:\n  #   - images/a.png\n');
  const listed = 'flutter:\n  assets:\n    - images/\n  fonts: []\n';
  assert.equal(declareAssetFolder(listed, 'assets/vibeforge/'), 'flutter:\n  assets:\n    - assets/vibeforge/\n    - images/\n  fonts: []\n');
  const done = declareAssetFolder(listed, 'assets/vibeforge/');
  assert.equal(declareAssetFolder(done, 'assets/vibeforge/'), done);
  assert.equal(declareAssetFolder('name: app\n', 'assets/vibeforge/'), 'name: app\n\nflutter:\n  assets:\n    - assets/vibeforge/\n');
});

test('putAsset copies a verified image into assets/vibeforge and declares the folder once, with a backup', async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-asset-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\n\nflutter:\n  uses-material-design: true\n');
  const builder = makeFlutterBuilder();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const sha256 = require('node:crypto').createHash('sha256').update(png).digest('hex');
  const first = await builder.handle({ action: 'putAsset', projectPath, mediaType: 'image/png', data: png.toString('base64'), sha256 });
  assert.equal(first.data.path, `assets/vibeforge/${sha256.slice(0, 16)}.png`);
  assert.equal(first.data.declared, true);
  assert.deepEqual(await fs.readFile(path.join(projectPath, first.data.path)), png);
  assert.match(await fs.readFile(path.join(projectPath, 'pubspec.yaml'), 'utf8'), /flutter:\n  assets:\n    - assets\/vibeforge\//);
  assert.equal(await fs.readFile(path.join(projectPath, first.data.backup), 'utf8'), 'name: fixture\n\nflutter:\n  uses-material-design: true\n');
  const again = await builder.handle({ action: 'putAsset', projectPath, mediaType: 'image/png', data: png.toString('base64') });
  assert.equal(again.data.declared, false);
  assert.match((await builder.handle({ action: 'putAsset', projectPath, mediaType: 'image/png', data: png.toString('base64'), sha256: '0'.repeat(64) })).error, /changed/);
  assert.match((await builder.handle({ action: 'putAsset', projectPath, mediaType: 'image/jpeg', data: png.toString('base64') })).error, /does not match/);
  assert.match((await builder.handle({ action: 'putAsset', projectPath, mediaType: 'image/svg+xml', data: 'PHN2Zz4=' })).error, /Only PNG/);
  const read = await builder.handle({ action: 'readAsset', projectPath, path: first.data.path });
  assert.deepEqual([read.data.mediaType, Buffer.from(read.data.data, 'base64').equals(png)], ['image/png', true]);
  assert.match((await builder.handle({ action: 'readAsset', projectPath, path: 'assets/../pubspec.yaml' })).error, /under assets/);
  assert.match((await builder.handle({ action: 'readAsset', projectPath, path: 'lib/main.dart' })).error, /under assets/);
  assert.match((await builder.handle({ action: 'readAsset', projectPath, path: 'assets/missing.png' })).error, /missing/);
});

test('custom widget files are created once, never replaced, and checked against the Builder definition', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-custom-'));
  await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: demo\n');
  const builder = makeFlutterBuilder();
  const create = (content, file = 'custom/stock_ticker.dart') => builder.handle({ action: 'createCustomFile', projectPath: root, file, content });
  const starter = "import 'package:flutter/material.dart';\nclass StockTicker extends StatelessWidget {\n  const StockTicker({super.key, this.symbol = ''});\n  final String symbol;\n  @override\n  Widget build(BuildContext context) => Text(symbol);\n}\n";
  assert.deepEqual((await create(starter)).data, { path: 'lib/custom/stock_ticker.dart', created: true });
  assert.deepEqual((await create('// replaced')).data, { path: 'lib/custom/stock_ticker.dart', created: false });
  assert.equal(await fs.readFile(path.join(root, 'lib/custom/stock_ticker.dart'), 'utf8'), starter, 'the developer file is kept');
  assert.match((await create(starter, 'vibeforge/pages/x.dart')).error, /outside lib\/vibeforge/);
  assert.match((await create(starter, '../escape.dart')).error, /outside lib\/vibeforge/);
  const status = (await builder.handle({ action: 'customStatus', projectPath: root, widgets: [
    { name: 'StockTicker', file: 'custom/stock_ticker.dart', params: ['symbol', 'price'] },
    { name: 'Missing', file: 'custom/missing.dart', params: [] },
    { name: 'Other', file: 'custom/stock_ticker.dart', params: [] },
  ] })).data;
  assert.deepEqual(status.map((entry) => entry.state), ['missingParams', 'missing', 'noClass']);
  assert.deepEqual(status[0].missingParams, ['price']);
  assert.match((await builder.handle({ action: 'customStatus', projectPath: root, widgets: [{ name: 'x(', file: 'custom/a.dart' }] })).error, /Dart class name/);
});

test('custom action functions are checked by signature', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-custom-action-'));
  await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: demo\n');
  const builder = makeFlutterBuilder();
  await builder.handle({ action: 'createCustomFile', projectPath: root, file: 'custom/actions.dart', content: "import 'package:flutter/material.dart';\nFuture<double> quote(BuildContext context, {String symbol = ''}) async => 1.0;\n" });
  const status = (await builder.handle({ action: 'customStatus', projectPath: root, widgets: [
    { kind: 'function', name: 'quote', file: 'custom/actions.dart', params: ['symbol'] },
    { kind: 'function', name: 'quote', file: 'custom/actions.dart', params: ['symbol', 'days'] },
    { kind: 'function', name: 'missing', file: 'custom/actions.dart', params: [] },
  ] })).data;
  assert.deepEqual(status.map((entry) => entry.state), ['ok', 'missingParams', 'noClass']);
  assert.match((await builder.handle({ action: 'customStatus', projectPath: root, widgets: [{ kind: 'function', name: 'Quote', file: 'custom/actions.dart' }] })).error, /function name/);
});

test('custom functions are plain functions checked by signature, even with a Color default', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-custom-function-'));
  await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: demo\n');
  const builder = makeFlutterBuilder();
  await builder.handle({ action: 'createCustomFile', projectPath: root, file: 'custom/functions.dart', content: [
    "import 'package:flutter/material.dart';",
    "String formatPrice({int cents = 0, Color tint = const Color(0xFF000000), String symbol = '\\$'}) {",
    "  return '$symbol${(cents / 100).toStringAsFixed(2)}';",
    '}',
    'Future<String> later() async => "";',
    'List<int> evens({int upTo = 10}) => [for (var i = 0; i <= upTo; i += 2) i];',
    '',
  ].join('\n') });
  const status = (await builder.handle({ action: 'customStatus', projectPath: root, widgets: [
    { kind: 'pure', name: 'formatPrice', file: 'custom/functions.dart', params: ['cents', 'tint', 'symbol'] },
    { kind: 'pure', name: 'evens', file: 'custom/functions.dart', params: ['upTo'] },
    { kind: 'pure', name: 'formatPrice', file: 'custom/functions.dart', params: ['currency'] },
    { kind: 'pure', name: 'later', file: 'custom/functions.dart', params: [] },
  ] })).data;
  // An async function is an action, not a value: it is not found as a custom function.
  assert.deepEqual(status.map((entry) => entry.state), ['ok', 'ok', 'missingParams', 'noClass']);
  assert.match((await builder.handle({ action: 'customStatus', projectPath: root, widgets: [{ kind: 'pure', name: 'Format', file: 'custom/functions.dart' }] })).error, /custom function name/);
});

test('putFont copies a TrueType or OpenType file with its licence into fonts/<family>, declares it in pubspec once, and readAsset serves it to the canvas', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\nflutter:\n  uses-material-design: true\n');
  const ttf = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60, 7)]);
  const otf = Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(60, 9)]);
  const ofl = 'Copyright 2019 The Work Sans Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n';
  const first = await ok({ action: 'putFont', family: 'Work Sans', weight: 400, data: ttf.toString('base64'), license: ofl });
  assert.deepEqual([first.path, first.license, first.declared], ['fonts/work_sans/WorkSans-400.ttf', 'fonts/work_sans/OFL.txt', true]);
  assert.ok((await fs.readFile(path.join(projectPath, first.path))).equals(ttf));
  assert.equal(await fs.readFile(path.join(projectPath, first.license), 'utf8'), ofl);
  assert.equal(await fs.readFile(path.join(projectPath, first.backup), 'utf8'), 'name: fixture\nflutter:\n  uses-material-design: true\n', 'pubspec is backed up before it changes');
  const bold = await ok({ action: 'putFont', family: 'Work Sans', weight: 600, italic: true, data: otf.toString('base64') });
  assert.equal(bold.path, 'fonts/work_sans/WorkSans-600Italic.otf');
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.yaml'), 'utf8'), [
    'name: fixture', 'flutter:', '  uses-material-design: true', '  fonts:', '    - family: Work Sans', '      fonts:',
    '        - asset: fonts/work_sans/WorkSans-600Italic.otf', '          weight: 600', '          style: italic',
    '        - asset: fonts/work_sans/WorkSans-400.ttf', '          weight: 400', '',
  ].join('\n'));
  assert.equal((await ok({ action: 'putFont', family: 'Work Sans', weight: 400, data: ttf.toString('base64') })).declared, false, 'the same file is declared once');
  const served = await ok({ action: 'readAsset', path: first.path });
  assert.deepEqual([served.mediaType, Buffer.from(served.data, 'base64').equals(ttf)], ['font/ttf', true]);
  for (const [fields, message] of [
    [{ family: 'Work Sans', weight: 400, data: Buffer.from('wOF2xxxxxxxxxxxx').toString('base64') }, /WOFF/],
    [{ family: '../evil', weight: 400, data: ttf.toString('base64') }, /font family/],
    [{ family: 'Work Sans', weight: 450, data: ttf.toString('base64') }, /weight/],
    [{ family: 'Work Sans', weight: 400, data: ttf.toString('base64'), license: '' }, /licence/],
  ]) assert.match((await call({ action: 'putFont', ...fields })).error, message);
  assert.match((await call({ action: 'readAsset', path: 'fonts/../pubspec.yaml' })).error, /under fonts/);
});

test('the package manager lists pubspec dependencies, previews with --dry-run, and adds or removes with a backup and restore', async (t) => {
  const { listDependencies, packageCommand } = require('./flutter-builder.cjs');
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  const pubspec = [
    'name: fixture',
    'environment:',
    '  sdk: ^3.9.0',
    'dependencies:',
    '  flutter:',
    '    sdk: flutter',
    "  http: '^1.6.0' # pinned",
    '  local_kit:',
    '    path: ../local_kit',
    '  hosted_kit:',
    '    hosted: https://pub.example.com',
    '    version: ^2.0.0',
    '  # intl: commented out',
    'dev_dependencies:',
    '  flutter_test:',
    '    sdk: flutter',
    '  flutter_lints: ^6.0.0',
    'flutter:',
    '  uses-material-design: true',
    '',
  ].join('\n');
  assert.deepEqual(listDependencies(pubspec), [
    { name: 'flutter', section: 'dependencies', source: 'sdk: flutter' },
    { name: 'http', section: 'dependencies', source: '^1.6.0' },
    { name: 'local_kit', section: 'dependencies', source: 'path' },
    { name: 'hosted_kit', section: 'dependencies', source: '^2.0.0' },
    { name: 'flutter_test', section: 'dev_dependencies', source: 'sdk: flutter' },
    { name: 'flutter_lints', section: 'dev_dependencies', source: '^6.0.0' },
  ]);
  assert.deepEqual(packageCommand({ op: 'add', name: 'intl' }), ['add', 'intl']);
  assert.deepEqual(packageCommand({ op: 'add', name: 'intl', constraint: '^0.20.2', dev: true }), ['add', 'dev:intl:^0.20.2']);
  assert.deepEqual(packageCommand({ op: 'add', name: 'intl', constraint: '>=0.19.0 <0.21.0' }), ['add', 'intl:>=0.19.0 <0.21.0']);
  assert.deepEqual(packageCommand({ op: 'remove', name: 'http' }), ['remove', 'http']);
  for (const [change, message] of [
    [{ op: 'add', name: 'Intl' }, /lowercase/],
    [{ op: 'add', name: 'intl; rm -rf' }, /lowercase/],
    [{ op: 'add', name: 'intl', constraint: '^1.0; echo' }, /version/],
    [{ op: 'add', name: 'intl', constraint: 'git:https://x' }, /version/],
    [{ op: 'remove', name: 'flutter' }, /every Flutter project/],
    [{ op: 'upgrade', name: 'intl' }, /add or remove/],
  ]) assert.throws(() => packageCommand(change), message);

  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), pubspec);
  await fs.writeFile(path.join(projectPath, 'pubspec.lock'), 'lock v1\n');
  const runs = [];
  let fail = false;
  const builder = makeFlutterBuilder({
    pub: async (root, args) => {
      runs.push(args.join(' '));
      if (args.includes('--dry-run')) return `Would change 1 dependency (${args[1]}).`;
      await fs.writeFile(path.join(root, 'pubspec.lock'), 'lock broken\n');
      if (fail) throw new Error('version solving failed');
      const text = await fs.readFile(path.join(root, 'pubspec.yaml'), 'utf8');
      const next = args[0] === 'add' ? text.replace("  # intl: commented out\n", `  ${args[1].split(':')[0]}: ^0.20.2\n`) : text.replace(/^  http: .*\n/m, '');
      await fs.writeFile(path.join(root, 'pubspec.yaml'), next);
      return 'Changed 1 dependency!';
    },
  });
  const call = (fields) => builder.handle({ projectPath, ...fields });
  assert.equal((await call({ action: 'packages' })).data.dependencies.length, 6);
  const previewed = (await call({ action: 'previewPackage', change: { op: 'add', name: 'intl' } })).data;
  assert.deepEqual(previewed, { command: 'flutter pub add intl', output: 'Would change 1 dependency (intl).', declared: null });
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.yaml'), 'utf8'), pubspec, 'a preview writes nothing');
  assert.match((await call({ action: 'previewPackage', change: { op: 'remove', name: 'intl' } })).error, /not a dependency/);
  assert.match((await call({ action: 'changePackage', change: { op: 'remove', name: 'flutter_test' } })).error, /every Flutter project/);

  fail = true;
  assert.match((await call({ action: 'changePackage', change: { op: 'add', name: 'intl' } })).error, /could not be added.*restored.*version solving failed/);
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.yaml'), 'utf8'), pubspec);
  assert.equal(await fs.readFile(path.join(projectPath, 'pubspec.lock'), 'utf8'), 'lock v1\n', 'the lock file is restored too');
  fail = false;
  const added = (await call({ action: 'changePackage', change: { op: 'add', name: 'intl' } })).data;
  assert.ok(added.dependencies.some((entry) => entry.name === 'intl' && entry.source === '^0.20.2'));
  assert.equal(await fs.readFile(path.join(projectPath, added.backup), 'utf8'), pubspec);
  const removed = (await call({ action: 'changePackage', change: { op: 'remove', name: 'http' } })).data;
  assert.ok(!removed.dependencies.some((entry) => entry.name === 'http'));
  assert.deepEqual(runs, ['add intl --dry-run', 'add intl', 'add intl', 'remove http']);
  assert.match((await makeFlutterBuilder().handle({ projectPath, action: 'previewPackage', change: { op: 'add', name: 'intl' } })).error, /needs the desktop app/);
});

test('the app languages are written into Info.plist with a review, a backup and an undo, and nothing else changes', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const file = path.join(projectPath, 'ios', 'Runner', 'Info.plist');
  const plist = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>fixture</string>\n</dict>\n</plist>\n';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, plist);
  const files = [{ path: 'lib/vibeforge/app.dart', content: 'app\n' }];
  const review = await ok({ action: 'generate', files, languages: ['en', 'id'], dryRun: true });
  assert.equal(await fs.readFile(file, 'utf8'), plist, 'a review writes nothing');
  assert.ok(JSON.stringify(review).includes('ios/Runner/Info.plist'));
  const first = await ok({ action: 'generate', files, languages: ['en', 'id'] });
  assert.ok(first.written.includes('ios/Runner/Info.plist'));
  const text = await fs.readFile(file, 'utf8');
  assert.match(text, /<key>CFBundleLocalizations<\/key>\s*<array>\s*<string>en<\/string>\s*<string>id<\/string>\s*<\/array>/);
  assert.equal(text.replace(/\t<key>CFBundleLocalizations[\s\S]*?<\/array>\n/, ''), plist);
  assert.ok(!(await ok({ action: 'generate', files, languages: ['en', 'id'] })).written.includes('ios/Runner/Info.plist'), 'the same languages change nothing');
  await ok({ action: 'generate', files, languages: ['en', 'id', 'ar'] });
  assert.equal((await fs.readFile(file, 'utf8')).match(/CFBundleLocalizations/g).length, 1);
  await ok({ action: 'undoGenerate' });
  assert.equal(await fs.readFile(file, 'utf8'), text, 'undo restores the previous list');
  assert.match((await call({ action: 'generate', files, languages: ['</array>'] })).error, /languages are invalid/);
});

test('the private API server is the only generated file outside lib', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const written = await ok({ action: 'generate', files: [{ path: 'vibeforge_server/server.dart', content: 'void main() {}\n' }] });
  assert.deepEqual(written.written, ['vibeforge_server/server.dart']);
  assert.match(await fs.readFile(path.join(projectPath, 'vibeforge_server', 'server.dart'), 'utf8'), /void main/);
  for (const bad of ['vibeforge_server/other.dart', 'vibeforge_server/../lib/main.dart', 'server.dart']) assert.ok('error' in await call({ action: 'generate', files: [{ path: bad, content: 'x' }] }), bad);
});

test('a widget preview is written outside lib, with the app\'s own Dart imported from its package', async (t) => {
  const { projectPath, ok, call } = await setup(t);
  const files = [
    { path: 'main.dart', content: "import 'vibeforge/app.dart';\n" },
    { path: 'vibeforge/app.dart', content: "import 'pages/home_page.dart';\n" },
    { path: 'vibeforge/pages/home_page.dart', content: "import '../../custom/card.dart';\nimport '../app_state.dart';\n" },
    { path: 'vibeforge/pages/old_page.dart', content: '' },
  ];
  assert.deepEqual(await ok({ action: 'writePreview', files }), { entry: '.vibeforge/preview/main.dart' });
  const folder = path.join(projectPath, '.vibeforge', 'preview');
  const page = await fs.readFile(path.join(folder, 'vibeforge', 'pages', 'home_page.dart'), 'utf8');
  assert.match(page, /import 'package:fixture\/custom\/card\.dart';\nimport '\.\.\/app_state\.dart';/);
  await ok({ action: 'writePreview', files: files.slice(0, 3) });
  await assert.rejects(fs.stat(path.join(folder, 'vibeforge', 'pages', 'old_page.dart')));
  await assert.rejects(fs.stat(path.join(projectPath, 'lib')));
  for (const bad of ['../main.dart', 'other.dart', 'vibeforge/../../x.dart']) assert.match((await call({ action: 'writePreview', files: [...files, { path: bad, content: '' }] })).error, /invalid/);
  assert.deepEqual(await ok({ action: 'writePreview', files: [...files, { path: 'vibeforge/api_calls.dart', content: "import 'package:http/http.dart';\n" }] }), { missingDependencies: ['http'] });
});

test('hand edits merge into a new generation, and only overlapping changes ask', async (t) => {
  const { projectPath, ok } = await setup(t);
  const path1 = 'lib/vibeforge/pages/home_page.dart';
  const file = path.join(projectPath, path1);
  const body = (title, size = 1) => `class HomePage {\n  final title = '${title}';\n\n  void one() {}\n\n  void two() {}\n\n  final size = ${size};\n}\n`;
  const generate = (content, extra = {}) => ok({ action: 'generate', files: [{ path: path1, content }], ...extra });
  const read = () => fs.readFile(file, 'utf8');
  await generate(body('A'));
  await fs.writeFile(file, (await read()).replace('void two() {}', 'void two() => print(1); // mine'));

  // Nothing changed in the app: the edit stays and nothing is written.
  const same = await generate(body('A'));
  assert.deepEqual([same.kept, same.written, same.conflicts], [[path1], [], []]);

  // Another line changed in the app: both end up in the file, with the edited file backed up.
  const review = await generate(body('B'), { dryRun: true });
  assert.equal(review.changes[0].merged, true);
  assert.match(review.changes[0].next, /title = 'B'[\s\S]*mine/);
  const merged = await generate(body('B'));
  assert.deepEqual(merged.merged, [{ path: path1, edits: 1 }]);
  assert.match(await read(), /title = 'B'[\s\S]*print\(1\); \/\/ mine/);
  const backups = path.join(projectPath, '.vibeforge/backups');
  const [backup] = await fs.readdir(backups);
  assert.match(await fs.readFile(path.join(backups, backup, path1), 'utf8'), /title = 'A'[\s\S]*mine/);
  // The merge keeps counting as edited, so the next generation still protects it.
  assert.equal(inspectManaged(await read()).state, 'modified');
  assert.deepEqual((await generate(body('B'))).kept, [path1]);

  // Undo returns the file and what it is compared with.
  await ok({ action: 'undoGenerate' });
  assert.match(await read(), /title = 'A'[\s\S]*mine/);
  assert.deepEqual((await generate(body('B'))).merged.length, 1);

  // The same line changed on both sides: nothing is written until each place has a choice for these exact versions.
  await fs.writeFile(file, (await read()).replace("title = 'B'", "title = 'Mine'"));
  const before = await read();
  const asked = await generate(body('C', 2));
  assert.equal(await read(), before);
  const [conflict] = asked.conflicts;
  assert.deepEqual(conflict.pieces.filter((piece) => !piece.lines), [{ base: ["  final title = 'B';"], mine: ["  final title = 'Mine';"], next: ["  final title = 'C';"] }]);
  assert.equal((await generate(body('D', 2), { resolutions: { [path1]: { token: conflict.token, choices: ['mine'] } } })).conflicts.length, 1, 'an outdated choice is not used');
  const settled = await generate(body('C', 2), { resolutions: { [path1]: { token: conflict.token, choices: ['mine'] } } });
  assert.equal(settled.conflicts.length, 0);
  assert.match(await read(), /title = 'Mine'[\s\S]*mine[\s\S]*size = 2/);
  // Replacing the whole file is still possible, and ends the edit.
  await generate(body('E', 2), { overwrite: [path1] });
  assert.equal(await read(), managedContent(body('E', 2)));
});

test('a merge that is not valid Dart asks instead of being written', async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-'));
  t.after(() => fs.rm(projectPath, { recursive: true, force: true }));
  await fs.writeFile(path.join(projectPath, 'pubspec.yaml'), 'name: fixture\n');
  const builder = makeFlutterBuilder({ formatter: async (_root, files) => { for (const body of files.values()) if (/x\(;/.test(body)) throw new Error('Dart could not format'); return files; } });
  const path1 = 'lib/vibeforge/pages/home_page.dart';
  const generate = async (content) => (await builder.handle({ projectPath, action: 'generate', files: [{ path: path1, content }] })).data;
  await generate('a();\n\nb();\n\nc();\n');
  const file = path.join(projectPath, path1);
  await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('c();', 'x(;'));
  const result = await generate('a(1);\n\nb();\n\nc();\n');
  assert.match(result.conflicts[0].broken, /could not format/);
  assert.match(await fs.readFile(file, 'utf8'), /a\(\);/);
});

test('a web app gets its text font from the Flutter SDK, once, and keeps a font the developer chose or took out', async (t) => {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-font-'));
  const sdk = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-font-sdk-'));
  t.after(() => Promise.all([projectPath, sdk].map((folder) => fs.rm(folder, { recursive: true, force: true }))));
  const cache = path.join(sdk, 'bin', 'cache', 'artifacts', 'material_fonts');
  await fs.mkdir(cache, { recursive: true });
  for (const name of ['Roboto-Regular.ttf', 'Roboto-Medium.ttf', 'Roboto-Bold.ttf', 'Roboto_LICENSE.txt']) await fs.writeFile(path.join(cache, name), name);
  const own = 'name: shop\n\ndependencies:\n  flutter:\n    sdk: flutter\n\nflutter:\n  uses-material-design: true\n';
  const pubspec = path.join(projectPath, 'pubspec.yaml');
  await fs.writeFile(pubspec, own);
  const builder = makeFlutterBuilder({ pubAdd: { resolveSdk: async () => ({ root: sdk }) } });
  const generate = async (more) => { const { data, error } = await builder.handle({ action: 'generate', projectPath, files: [{ path: 'lib/vibeforge/app.dart', content: 'void main() {}\n' }], ...more }); assert.equal(error, undefined); return data; };
  assert.deepEqual((await generate({ dryRun: true })).pending, ['lib/vibeforge/app.dart'], 'an app without a web folder needs no font');
  await fs.mkdir(path.join(projectPath, 'web'));
  await fs.writeFile(path.join(projectPath, 'web', 'index.html'), '<html></html>');
  assert.deepEqual((await generate({ dryRun: true })).pending, ['lib/vibeforge/app.dart'], 'a project the developer made keeps its pubspec.yaml');
  await fs.mkdir(path.join(projectPath, '.vibeforge'), { recursive: true });
  await fs.writeFile(path.join(projectPath, '.vibeforge', 'created-by-builder'), 'x\n');
  const review = await generate({ dryRun: true });
  assert.deepEqual(review.changes.map((change) => change.path), ['lib/vibeforge/app.dart', 'pubspec.yaml']);
  assert.equal(await fs.readFile(pubspec, 'utf8'), own, 'a review writes nothing');
  await assert.rejects(fs.access(path.join(projectPath, 'fonts')));
  await generate();
  const text = await fs.readFile(pubspec, 'utf8');
  assert.match(text, / {2}assets:\n {4}- fonts\/roboto\/LICENSE\.txt\n/);
  assert.match(text, / {2}fonts:\n {4}- family: Roboto\n {6}fonts:\n {8}- asset: fonts\/roboto\/Roboto-Regular\.ttf\n {10}weight: 400\n {8}- asset: fonts\/roboto\/Roboto-Medium\.ttf\n {10}weight: 500\n {8}- asset: fonts\/roboto\/Roboto-Bold\.ttf\n {10}weight: 700\n/);
  assert.equal(await fs.readFile(path.join(projectPath, 'fonts/roboto/Roboto-Bold.ttf'), 'utf8'), 'Roboto-Bold.ttf');
  assert.deepEqual((await generate({ dryRun: true })).pending, []);
  assert.deepEqual((await builder.handle({ action: 'undoGenerate', projectPath })).data.deleted, ['lib/vibeforge/app.dart']);
  assert.equal(await fs.readFile(pubspec, 'utf8'), text, 'undoing the Dart keeps the font');
  await fs.writeFile(pubspec, own);
  assert.deepEqual((await generate({ dryRun: true })).pending, ['lib/vibeforge/app.dart'], 'a font taken out stays out');
});
