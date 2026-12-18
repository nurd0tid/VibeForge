// Verify custom types, hand-edit merging, renames and project settings of the Flutter Builder with the real Flutter SDK.
// Usage: node scripts/flutter-builder-project-verify.mjs [--keep]
// Creates a disposable Flutter app from the local package cache; nothing is downloaded and nothing is signed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { planRename, renameTargets } from '../src/lib/flutter-builder/rename.ts';

const { makeDartFormatter, makeFlutterBuilder } = createRequire(import.meta.url)('../desktop/flutter-builder.cjs');
const flutter = process.env.FLUTTER ?? 'flutter';
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-project-verify-'));
const project = path.join(workspace, 'orders');
const read = (file) => fs.readFile(path.join(project, file), 'utf8');
const write = async (file, text) => { await fs.mkdir(path.dirname(path.join(project, file)), { recursive: true }); await fs.writeFile(path.join(project, file), text); };
const pass = (text) => console.log(`PASS ${text}`);

function attempt(command, args, cwd = project) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  return { ok: result.status === 0, output: `${result.stdout}\n${result.stderr}`.trim() };
}
function run(command, args, cwd = project) {
  const result = attempt(command, args, cwd);
  if (!result.ok) throw new Error(`${command} ${args.join(' ')} failed\n${result.output.slice(-6000)}`);
  pass(`${command} ${args.join(' ')}`);
  return result.output;
}

const dart = path.join(path.dirname(await fs.realpath(spawnSync('which', [flutter], { encoding: 'utf8' }).stdout.trim())), 'dart');

const builder = makeFlutterBuilder({ formatter: makeDartFormatter(async () => dart) });
const call = async (action, fields = {}) => { const result = await builder.handle({ action, projectPath: project, ...fields }); if (!('data' in result)) throw new Error(result.error); return result.data; };
const checks = () => { run(flutter, ['analyze', '--no-pub']); run(dart, ['format', '--output=none', '--set-exit-if-changed', 'lib', 'test']); };

let count = 0;
let document = createDocument('Orders', () => `w${++count}`);
const pageId = document.pages[0].id;
const column = document.widgets[document.pages[0].rootId].children[0];
const order = (field) => ({ scope: 'app', name: 'order', field });
document = applyOperations(document, [
  { type: 'setEnum', definition: { id: 'status', name: 'OrderStatus', values: ['draft', 'paid', 'shipped'] } },
  { type: 'setDataType', definition: { id: 'address', name: 'Address', fields: [{ name: 'city', type: 'String' }, { name: 'floor', type: 'int' }] } },
  { type: 'setDataType', definition: { id: 'order', name: 'Order', fields: [{ name: 'status', type: 'enum:status' }, { name: 'total', type: 'double' }, { name: 'gift', type: 'bool' }, { name: 'accent', type: 'Color' }, { name: 'address', type: 'data:address' }] } },
  { type: 'addVariable', scope: 'app', variable: { name: 'order', type: 'data:order', initial: JSON.stringify({ status: 'paid', total: 12.5, gift: false, accent: '#1a237e', address: { city: 'Bandung', floor: 3 } }), persisted: true } },
  { type: 'addVariable', scope: 'app', variable: { name: 'lastStatus', type: 'enum:status', initial: 'draft', persisted: true } },
  { type: 'addVariable', scope: 'app', variable: { name: 'firstStatus', type: 'enum:status', initial: 'draft', constant: true } },
  { type: 'addVariable', scope: 'page', pageId, variable: { name: 'home', type: 'data:address', initial: '{"city":"Jakarta","floor":1}' } },
  ...[['city', order('address.city')], ['floor', order('address.floor')], ['state', order('status')], ['last', { scope: 'app', name: 'lastStatus' }]].flatMap(([id, ref]) => [
    { type: 'addWidget', id, widgetType: 'Text', parentId: column }, { type: 'setBinding', id, prop: 'text', ref }]),
  { type: 'addWidget', id: 'label', widgetType: 'Text', parentId: column, props: { text: 'Waiting' } },
  { type: 'setConditional', id: 'label', prop: 'text', cases: [{ condition: { combine: 'and', terms: [{ left: { variable: order('status') }, op: '==', right: { literal: 'shipped' } }] }, value: 'On its way' }] },
  { type: 'addWidget', id: 'ship', widgetType: 'Button', parentId: column, props: { label: 'Ship' } },
  { type: 'setActions', id: 'ship', trigger: 'onTap', actions: [
    { type: 'updateState', target: order('status'), operation: 'set', value: { literal: 'shipped' } },
    { type: 'updateState', target: order('address.city'), operation: 'set', value: { variable: { scope: 'page', name: 'home', field: 'city' } } },
    { type: 'updateState', target: order('address.floor'), operation: 'increment' },
    { type: 'updateState', target: { scope: 'app', name: 'lastStatus' }, operation: 'set', value: { variable: order('status') } },
  ] },
]);

try {
  run(flutter, ['create', '--offline', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web,android,macos', '--project-name', 'orders', project], workspace);
  run(flutter, ['pub', 'add', '--offline', 'shared_preferences']);

  // FF-STATE-0005 and FF-STATE-0006: values, the enum branch and persistence in a running app.
  await call('generate', { files: generate(document), languages: document.languages });
  await write('lib/main.dart', entryPoint());
  await write('test/widget_test.dart', `import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:orders/main.dart' as app;
import 'package:orders/vibeforge/app_state.dart';
import 'package:orders/vibeforge/data_types.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('record fields and the enum branch', (tester) async {
    SharedPreferences.setMockInitialValues({});
    app.main();
    await tester.pumpAndSettle();
    expect(find.text('Bandung'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);
    expect(find.text('paid'), findsOneWidget);
    expect(find.text('Waiting'), findsOneWidget);
    await tester.tap(find.text('Ship'));
    await tester.pumpAndSettle();
    expect(find.text('Jakarta'), findsOneWidget);
    expect(find.text('4'), findsOneWidget);
    expect(find.text('shipped'), findsNWidgets(2));
    expect(find.text('On its way'), findsOneWidget);
    expect(AppState.instance.order.total, 12.5);
    final stored = await SharedPreferences.getInstance();
    final saved = stored.getKeys().map(stored.get).toList();
    expect(saved, contains('shipped'));
    final record = saved.whereType<String>().firstWhere(
      (text) => text.startsWith('{'),
    );
    expect((jsonDecode(record) as Map)['address'], {
      'city': 'Jakarta',
      'floor': 4,
    });
    expect(Order.decode(record), AppState.instance.order);
    expect(Order.decode('not json'), isNull);
  });
}
`);
  checks();
  run(flutter, ['test', '--no-pub']);

  // A wrong type in hand-written code is a compile error at its own line, not a silent value.
  await write('lib/wrong.dart', "import 'vibeforge/data_types.dart';\n\nfinal wrong = const Address().copyWith(floor: 'three');\n");
  const mismatch = attempt(flutter, ['analyze', '--no-pub']);
  assert.ok(!mismatch.ok && /wrong\.dart:3.*argument_type_not_assignable/.test(mismatch.output), mismatch.output);
  await fs.rm(path.join(project, 'lib/wrong.dart'));
  pass('a String for an int field is reported by the Dart analyzer at lib/wrong.dart:3');
  assert.throws(() => applyOperations(document, [{ type: 'setEnum', definition: { id: 'status', name: 'OrderStatus', values: ['draft', 'paid'] } }]), /value shipped is still used by/);

  // FF-CODE-0007: edits apart from the app's change merge by themselves, the same lines ask.
  const home = 'lib/vibeforge/pages/home_page.dart';
  await write(home, (await read(home)).replace(/^class HomePage /m, '// My note about the page.\nclass HomePage ').replace("'Waiting'", "'Please wait'"));
  const edited = await read(home);
  const relabelled = applyOperations(document, [{ type: 'updateProps', id: 'ship', props: { label: 'Send' } }]);
  const merged = await call('generate', { files: generate(relabelled) });
  assert.deepEqual(merged.merged.map((entry) => entry.path), [home]);
  assert.match(await read(home), /My note about the page[\s\S]*'Please wait'[\s\S]*'Send'/);
  const clash = applyOperations(relabelled, [{ type: 'updateProps', id: 'label', props: { text: 'Queued' } }]);
  const asked = await call('generate', { files: generate(clash) });
  const [conflict] = asked.conflicts;
  assert.equal(asked.written.length, 0);
  assert.match(await read(home), /'Please wait'/, 'a conflict writes nothing');
  const places = conflict.pieces.filter((piece) => !piece.lines);
  assert.equal(places.length, 1);
  await call('generate', { files: generate(clash), resolutions: { [home]: { token: conflict.token, choices: ['mine'] } } });
  assert.match(await read(home), /My note about the page[\s\S]*'Please wait'[\s\S]*'Send'/);
  const backups = await fs.readdir(path.join(project, '.vibeforge/backups'), { recursive: true });
  const copies = await Promise.all(backups.filter((entry) => entry.endsWith('home_page.dart')).map((entry) => read(`.vibeforge/backups/${entry}`)));
  assert.ok(copies.includes(edited), 'the file as edited by hand is in the backups');
  checks();
  pass('hand edits merge with a visual change; the same line waits for a choice, and the edited file stays in the backups');

  // FF-SHELL-0010: rename an enum value, a variable and the page, then build the same behaviour.
  await write('lib/mine.dart', "import 'vibeforge/app_state.dart';\n\nString total() => AppState.instance.order.total.toStringAsFixed(2);\n");
  const mine = await read('lib/mine.dart');
  let renamed = clash;
  const rename = (kind, name, to) => { const plan = planRename(renamed, renameTargets(renamed).find((target) => target.kind === kind && target.name === name), to); renamed = plan.next; return plan; };
  rename('Enum value', 'shipped', 'sent');
  const page = rename('Page', 'Home', 'Order list');
  assert.ok(page.files.some((entry) => entry.path.endsWith('pages/order_list_page.dart') && entry.from === home));
  const variable = rename('App state', 'order', 'basket');
  const { uses } = await call('findSymbols', { names: variable.symbols.map((entry) => entry.from) });
  assert.ok(uses.some((use) => use.path === 'lib/mine.dart' && use.line === 3), JSON.stringify(uses));
  const replaced = await call('generate', { files: generate(renamed) });
  // The old page file was edited by hand, so removing it asks first.
  assert.deepEqual(replaced.conflicts.map((entry) => entry.path), [home]);
  await call('generate', { files: generate(renamed), overwrite: [home] });
  assert.equal(await read('lib/mine.dart'), mine, 'the developer\'s file is not touched');
  const broken = attempt(flutter, ['analyze', '--no-pub']);
  assert.match(broken.output, /mine\.dart:3/);
  await write('lib/mine.dart', mine.replace('.order.', '.basket.'));
  await write('test/widget_test.dart', (await read('test/widget_test.dart')).replaceAll('AppState.instance.order', 'AppState.instance.basket').replaceAll("'shipped'", "'sent'").replace("find.text('Ship')", "find.text('Send')").replace("find.text('Waiting')", "find.text('Queued')"));
  checks();
  run(flutter, ['test', '--no-pub']);
  pass('a renamed enum value, page and variable follow everywhere; the own file is listed with its line and left alone');

  // FF-SHELL-0011: settings change the platform files of this project only.
  const review = await call('settings');
  assert.equal(review.settings.id.android, 'dev.vibeforge.fixture.orders');
  await call('settings', { change: { name: 'Nur Orders', id: 'id.nur.orders', version: '2.1.0+7', network: true }, digest: review.digest });
  const { settings } = await call('settings');
  assert.deepEqual(settings.name, { android: 'Nur Orders', macos: 'Nur Orders', web: 'Nur Orders' });
  assert.deepEqual(settings.id, { android: 'id.nur.orders', macos: 'id.nur.orders' });
  assert.deepEqual(settings.network, { android: true, macos: true });
  if (process.platform === 'darwin') for (const name of ['DebugProfile', 'Release']) run('plutil', ['-lint', `macos/Runner/${name}.entitlements`]);
  run(flutter, ['build', 'web', '--no-web-resources-cdn', '--no-pub']);
  assert.match(await read('build/web/index.html'), /<title>Nur Orders<\/title>/);
  assert.equal(JSON.parse(await read('build/web/manifest.json')).name, 'Nur Orders');
  const version = JSON.parse(await read('build/web/version.json'));
  assert.deepEqual([version.version, version.build_number], ['2.1.0', '7']);
  pass('name, app ID, version and network access are in the platform files and the built web app');
} finally {
  if (process.argv.includes('--keep')) console.log(`Kept ${project}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
