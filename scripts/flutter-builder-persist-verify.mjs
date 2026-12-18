// Verify persisted app state with the real Flutter SDK.
// Usage: node scripts/flutter-builder-persist-verify.mjs [--keep]
// Creates a disposable Flutter app, checks that generation waits for shared_preferences, adds it with
// `flutter pub add` through the desktop adapter, then runs flutter analyze, dart format and widget tests:
// values saved on the device are restored before the first page builds, changes are saved, reset forgets them,
// a value of the wrong type is ignored, and the app still starts when device storage is unavailable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';

const require = createRequire(import.meta.url);
const { makeFlutterBuilder, makeDartFormatter, makePubAdd } = require('../desktop/flutter-builder.cjs');
const keep = process.argv.includes('--keep');
const flutter = process.env.FLUTTER ?? 'flutter';
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-persist-'));
const project = path.join(workspace, 'persist_fixture');

function run(command, args, cwd = project) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: 'true' } });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (status) => {
      if (status !== 0) reject(new Error(`${command} ${args.join(' ')} failed (${status})\n${output.slice(-6000)}`));
      else {
        console.log(`PASS ${command} ${args.join(' ')} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
        resolve(output);
      }
    });
  });
}

const header = (...extra) => `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:persist_fixture/vibeforge/app.dart';
${extra.map((name) => `import 'package:${name}';\n`).join('')}
String shown(WidgetTester tester, String id) => tester.widget<Text>(find.byKey(ValueKey('vf:\$id'))).data!;
`;

const tests = {
  'restore_test.dart': `${header('shared_preferences/shared_preferences.dart')}
void main() {
  testWidgets('persisted values are read before the first page builds', (tester) async {
    SharedPreferences.setMockInitialValues({
      'vibeforge.visits': 41, 'vibeforge.nick': 'Bo', 'vibeforge.ratio': 2.5, 'vibeforge.dark': true,
      'vibeforge.temp': 9, // not persisted, so never read
    });
    await tester.pumpWidget(const VibeForgeApp());
    expect(find.byKey(const ValueKey('vf:visits')), findsNothing, reason: 'no page shows initial values before the load');
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '41');
    expect(shown(tester, 'nick'), 'Bo');
    expect(shown(tester, 'ratio'), '2.5');
    expect(shown(tester, 'dark'), 'true');
    expect(shown(tester, 'temp'), '0');
  });
}
`,
  'save_test.dart': `${header('persist_fixture/vibeforge/app_state.dart', 'shared_preferences/shared_preferences.dart')}
void main() {
  testWidgets('changes are saved on the device and reset forgets them', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('vf:bump')));
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '1');
    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getInt('vibeforge.visits'), 1);
    expect(preferences.getString('vibeforge.nick'), 'Ada');
    expect(preferences.getDouble('vibeforge.ratio'), 1.5);
    expect(preferences.getBool('vibeforge.dark'), true);
    expect(preferences.containsKey('vibeforge.temp'), isFalse, reason: 'only persisted variables are saved');
    AppState.instance.reset();
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '0');
    expect(shown(tester, 'nick'), 'Guest');
    expect(preferences.getKeys().where((key) => key.startsWith('vibeforge.')), isEmpty);
  });
}
`,
  'wrong_type_test.dart': `${header('shared_preferences/shared_preferences.dart')}
void main() {
  testWidgets('a saved value of another type is ignored', (tester) async {
    SharedPreferences.setMockInitialValues({'vibeforge.visits': 'many', 'vibeforge.nick': 7, 'vibeforge.dark': true});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '0');
    expect(shown(tester, 'nick'), 'Guest');
    expect(shown(tester, 'dark'), 'true');
  });
}
`,
  'unavailable_test.dart': `${header('persist_fixture/vibeforge/app_state.dart', 'shared_preferences_platform_interface/shared_preferences_platform_interface.dart')}
/// Device storage that fails every call, like a broken or denied store.
class BrokenStore extends SharedPreferencesStorePlatform {
  @override
  dynamic noSuchMethod(Invocation invocation) => Future<Never>.error(StateError('storage unavailable'));
}

void main() {
  testWidgets('the app starts with initial values when device storage is unavailable', (tester) async {
    SharedPreferencesStorePlatform.instance = BrokenStore();
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '0');
    await tester.tap(find.byKey(const ValueKey('vf:bump')));
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '1', reason: 'changes still work in memory');
    expect(AppState.instance.visits, 1);
  });
}
`,
};

const secureHeader = (...extra) => header('flutter_secure_storage/flutter_secure_storage.dart', 'shared_preferences/shared_preferences.dart', ...extra);
const secureTests = {
  'secure_restore_test.dart': `${secureHeader()}
void main() {
  testWidgets('secure persisted values are read before the first page builds', (tester) async {
    FlutterSecureStorage.setMockInitialValues({'vibeforge.visits': '41', 'vibeforge.nick': 'Bo', 'vibeforge.ratio': '2.5', 'vibeforge.dark': 'true'});
    SharedPreferences.setMockInitialValues({'vibeforge.nick': 'stale plain copy'});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '41');
    expect(shown(tester, 'nick'), 'Bo', reason: 'secure storage wins over a plain copy');
    expect(shown(tester, 'ratio'), '2.5');
    expect(shown(tester, 'dark'), 'true');
  });
}
`,
  'secure_save_test.dart': `${secureHeader('persist_fixture/vibeforge/app_state.dart')}
void main() {
  testWidgets('secure changes are saved encrypted, never in plain preferences, and reset forgets them', (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('vf:bump')));
    await tester.pumpAndSettle();
    const storage = FlutterSecureStorage();
    expect(await storage.readAll(), {'vibeforge.visits': '1', 'vibeforge.nick': 'Ada', 'vibeforge.ratio': '1.5', 'vibeforge.dark': 'true'});
    expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
    AppState.instance.reset();
    await tester.pumpAndSettle();
    expect(await storage.readAll(), isEmpty);
    expect(shown(tester, 'nick'), 'Guest');
  });
}
`,
  'secure_migrate_test.dart': `${secureHeader()}
void main() {
  testWidgets('values a plain build saved move into secure storage', (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    SharedPreferences.setMockInitialValues({'vibeforge.visits': 7, 'vibeforge.dark': true, 'vibeforge.ratio': 0.25, 'other.key': 'kept'});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '7');
    expect(shown(tester, 'dark'), 'true');
    expect(shown(tester, 'ratio'), '0.25');
    expect(await const FlutterSecureStorage().readAll(), {'vibeforge.visits': '7', 'vibeforge.dark': 'true', 'vibeforge.ratio': '0.25'});
    expect((await SharedPreferences.getInstance()).getKeys(), {'other.key'}, reason: 'plain copies are removed, other keys are untouched');
  });
}
`,
  'secure_wrong_text_test.dart': `${secureHeader()}
void main() {
  testWidgets('secure text that does not fit the type is ignored', (tester) async {
    FlutterSecureStorage.setMockInitialValues({'vibeforge.visits': 'many', 'vibeforge.ratio': 'x', 'vibeforge.dark': 'yes'});
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(shown(tester, 'visits'), '0');
    expect(shown(tester, 'ratio'), '0.5');
    expect(shown(tester, 'dark'), 'false');
  });
}
`,
};

try {
  await run(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web', '--project-name', 'persist_fixture', project], workspace);

  let id = 0;
  let document = createDocument('Persist fixture', () => `w${++id}`);
  const home = document.pages[0];
  const column = document.widgets[home.rootId].children[0];
  const app = (name) => ({ scope: 'app', name });
  document = applyOperations(document, [
    { type: 'addVariable', scope: 'app', variable: { name: 'visits', type: 'int', initial: 0, persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'nick', type: 'String', initial: 'Guest', persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'ratio', type: 'double', initial: 0.5, persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'dark', type: 'bool', initial: false, persisted: true } },
    { type: 'addVariable', scope: 'app', variable: { name: 'temp', type: 'int', initial: 0 } },
    ...['visits', 'nick', 'ratio', 'dark', 'temp'].flatMap((name) => [
      { type: 'addWidget', id: name, widgetType: 'Text', parentId: column },
      { type: 'setBinding', id: name, prop: 'text', ref: app(name) },
    ]),
    { type: 'addWidget', id: 'bump', widgetType: 'Button', parentId: column, props: { label: 'Bump' } },
    { type: 'setActions', id: 'bump', trigger: 'onTap', actions: [
      { type: 'updateState', target: app('visits'), operation: 'increment' },
      { type: 'updateState', target: app('temp'), operation: 'increment' },
      { type: 'updateState', target: app('nick'), operation: 'set', value: { literal: 'Ada' } },
      { type: 'updateState', target: app('ratio'), operation: 'set', value: { literal: 1.5 } },
      { type: 'updateState', target: app('dark'), operation: 'toggle' },
    ] },
  ]);

  const dart = (await run('which', ['dart'], workspace)).trim();
  const builder = makeFlutterBuilder({
    formatter: makeDartFormatter(async () => dart),
    pubAdd: makePubAdd(async () => ({ executable: (await run('which', [flutter], workspace)).trim(), prefix: [] })),
  });
  const files = generate(document);
  const blocked = await builder.handle({ action: 'generate', projectPath: project, files });
  assert.deepEqual(blocked.data?.missingDependencies, ['shared_preferences'], blocked.error);
  assert.deepEqual(blocked.data.written, [], 'nothing is written while shared_preferences is missing');
  const added = await builder.handle({ action: 'addDependency', projectPath: project, name: 'shared_preferences' });
  assert.equal(added.data?.added, true, added.error);
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^ {2}shared_preferences: /m);
  const result = await builder.handle({ action: 'generate', projectPath: project, files });
  assert.ok('data' in result, result.error);
  assert.deepEqual(result.data.written.sort(), ['lib/vibeforge/app.dart', 'lib/vibeforge/app_state.dart', 'lib/vibeforge/pages/home_page.dart']);
  assert.ok((await builder.handle({ action: 'useEntry', projectPath: project, content: entryPoint() })).data);

  // Test-only: the unavailable-storage test injects a failing store through the platform interface.
  await run(flutter, ['pub', 'add', 'dev:shared_preferences_platform_interface', '--offline']);
  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  await fs.mkdir(path.join(project, 'test'));
  for (const [file, content] of Object.entries(tests)) await fs.writeFile(path.join(project, 'test', file), content);
  const analysis = await run(flutter, ['analyze', '--suppress-analytics']);
  assert.match(analysis, /No issues found/);
  await run('dart', ['format', '--output=none', '--set-exit-if-changed', 'lib/vibeforge']);
  const output = await run(flutter, ['test', '--suppress-analytics']);
  assert.match(output, /\+4: All tests passed/);

  // Secure Persisted Fields: generation waits for flutter_secure_storage, then the same app keeps its values encrypted.
  const secured = applyOperations(document, [{ type: 'setSecurePersisted', enabled: true }]);
  const secureFiles = generate(secured);
  const waiting = await builder.handle({ action: 'generate', projectPath: project, files: secureFiles });
  assert.deepEqual(waiting.data?.missingDependencies, ['flutter_secure_storage'], waiting.error);
  const addedSecure = await builder.handle({ action: 'addDependency', projectPath: project, name: 'flutter_secure_storage' });
  assert.equal(addedSecure.data?.added, true, addedSecure.error);
  const securedResult = await builder.handle({ action: 'generate', projectPath: project, files: secureFiles });
  assert.ok('data' in securedResult, securedResult.error);
  assert.deepEqual(securedResult.data.written, ['lib/vibeforge/app_state.dart']);
  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  await fs.mkdir(path.join(project, 'test'));
  for (const [file, content] of Object.entries(secureTests)) await fs.writeFile(path.join(project, 'test', file), content);
  assert.match(await run(flutter, ['analyze', '--suppress-analytics']), /No issues found/);
  await run('dart', ['format', '--output=none', '--set-exit-if-changed', 'lib/vibeforge']);
  assert.match(await run(flutter, ['test', '--suppress-analytics']), /\+4: All tests passed/);

  // Turning persistence off removes the package import, so the app no longer needs shared_preferences.
  const plain = applyOperations(document, ['visits', 'nick', 'ratio', 'dark'].map((name) => {
    const variable = document.appState.find((candidate) => candidate.name === name);
    const { persisted: _persisted, ...rest } = variable;
    void _persisted;
    return { type: 'updateVariable', scope: 'app', name, variable: rest };
  }));
  const appState = generate(plain).find((file) => file.path.endsWith('app_state.dart')).content;
  assert.doesNotMatch(appState, /shared_preferences|_preferences/);
  console.log('\nPersisted app state verified: plain preferences (restore before first build, save, reset, wrong types, unavailable storage) and Secure Persisted Fields (restore, encrypted save, reset, move from plain preferences, wrong text): 8 widget tests.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (keep) console.log(`Kept ${project}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
