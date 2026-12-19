// Flutter Builder backend journey in a real Electron window: a local SQLite database, a private API call, a loop over the
// rows, a carousel that reports its page and an app constant are made through the UI only, saved, reopened, generated, and
// the generated app is run against a real SQLite file. Data is fictional; no server is contacted.
// Usage: node scripts/desktop-builder-backend-e2e.mjs [screenshot-directory]   (needs the isolated development server)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { builderGui, savedApp } from './builder-gui.mjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { sqliteChannel } from './flutter-builder-sqlite-channel.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-backend-'));
const project = path.join(workspace, 'notes_app');
function run(args) {
  const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', ...flutterOptions });
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${output.slice(-6000)}`);
  return output;
}
const create = spawnSync(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.e2e', '--platforms', 'web', '--offline', '--project-name', 'notes_app', project], { encoding: 'utf8', ...flutterOptions });
if (create.status !== 0) throw new Error(`flutter create failed\n${create.stderr}`);
// These are deliberately installed online when the cache is incomplete. The journey validates
// the Builder's generated backend against the real packages, so an offline cache miss is not a
// product result and must not turn into a false blocker on Windows.
run(['pub', 'add', 'http', 'sqflite', 'shared_preferences']);
// Host-side Flutter tests on Windows do not have the mobile sqflite plugin. Install sqlite3's
// bundled native asset and answer the sqflite channel with it for a real file verification.
run(['pub', 'add', 'sqlite3']);
run(['pub', 'add', 'flutter_localizations', '--sdk=flutter', '--offline']);
// Only the file that lists the app's languages: flutter create for iOS would look up the owner's signing identities.
const plist = path.join(project, 'ios', 'Runner', 'Info.plist');
await fs.mkdir(path.dirname(plist), { recursive: true });
await fs.writeFile(plist, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>notes_app</string>\n</dict>\n</plist>\n');

const saved = () => savedApp(project);
const q = JSON.stringify;

await journeys('Flutter Builder backend', launchWorkspace({ project, shots }), async (driver, pass) => {
  const { evaluate, waitFor, center, click } = driver;
  let doc;
  const { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, openApis, dialogFits, pictures, createApp, writeDart } = builderGui(driver, project, (next) => { doc = next; });

  await createApp('Notes');
  const column = Object.keys(doc.widgets).find((id) => doc.widgets[id].type === 'Column');

  // A local database is refused with a reason until its schema is valid.
  await openApis();
  await tap('button', 'Backend settings');
  await waitFor(`!!document.querySelector('[role="dialog"] section[aria-label="Local database"]')`, 'backend settings');
  await tap('[role="dialog"] button', 'Add local database');
  await inDialog('Database file', 'notes.db');
  await tap('[role="dialog"] button', 'Save settings');
  await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('Schema version 1 needs')`, 'the reason an empty schema is refused');
  await dialogFits('backend settings');
  await pictures('backend-settings-refused');
  await inDialog('Schema version 1', 'CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, stars INTEGER NOT NULL)');
  await inDialog('Private API server address', 'http://127.0.0.1:8787');
  assert.equal(await evaluate(`document.querySelectorAll('[role="dialog"] [role="alert"]').length`), 0, 'an edit clears the old error');
  await pictures('backend-settings');
  await tap('[role="dialog"] button', 'Save settings');
  await closed();
  await until((d) => d.backend?.database?.versions.length === 1 && d.backend.server?.url === 'http://127.0.0.1:8787', 'backend settings');

  const operation = async (name, kind, sql) => {
    await tap('button', 'Add backend operation');
    await waitFor(`!!document.querySelector('[role="dialog"] [aria-label="Operation name"]')`, 'operation dialog');
    await inDialog('Operation name', name);
    await choose('Operation', kind, '[role="dialog"]');
    await inDialog('SQL', sql);
    if (name === 'Add note') { await dialogFits('operation'); await pictures('backend-operation'); }
    await tap('[role="dialog"] button', 'Save operation');
    await closed();
    await until((d) => d.api?.calls.some((call) => call.name === name), name);
    return doc.api.calls.find((call) => call.name === name);
  };
  const addNote = await operation('Add note', 'sqlRun', 'INSERT INTO notes (title, stars) VALUES ([title], 3)');
  assert.deepEqual(addNote.variables, [{ name: 'title', type: 'String', initial: '' }], 'the variable in the SQL is declared');
  const readNotes = await operation('Read notes', 'sqlQuery', 'SELECT id, title, stars FROM notes ORDER BY id');
  assert.deepEqual(readNotes.paths, [{ name: 'rows', path: '$', type: 'List' }]);
  pass('set up a local database and two SQL operations; an empty schema is refused with the reason');

  // A fixed credential works but is pointed out; a secret is only accepted in a private call.
  await tap('button', 'Add API call');
  await waitFor(`!!document.querySelector('[role="dialog"] [aria-label="Call name"]')`, 'call dialog');
  await inDialog('Call name', 'Get rate');
  await inDialog('URL', 'https://rates.example.test/latest');
  await tap('[role="dialog"] button', 'Add header');
  await inDialog('Header 1 name', 'X-Api-Key');
  await inDialog('Header 1 value', 'fixture-credential-1');
  await tap('[role="dialog"] button', 'Save call');
  await closed();
  await waitFor(`document.querySelector('[aria-label="API warnings"]')?.textContent.includes('X-Api-Key of Get rate holds a fixed credential')`, 'the warning about a fixed credential');
  await pictures('backend-warning');
  await click(await center('[aria-label="Edit API call Get rate"]'));
  await waitFor(`!!document.querySelector('[role="dialog"] [aria-label="Header 1 value"]')`, 'call dialog again');
  await inDialog('Header 1 value', '[secret:RATES_KEY]');
  await tap('[role="dialog"] button', 'Save call');
  await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('Turn on Keep private')`, 'a secret outside a private call is refused');
  await tap('[role="dialog"] label', 'Keep private');
  await waitFor(`!document.querySelector('[role="dialog"] [role="alert"]')`, 'the old error gone after a change');
  await waitFor(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.includes('Test API call')).disabled`, 'no test from the editor for a private call');
  await dialogFits('API call');
  await pictures('backend-private-call');
  await tap('[role="dialog"] button', 'Save call');
  await closed();
  await until((d) => d.api.calls.find((call) => call.name === 'Get rate')?.private === true, 'private call');
  await waitFor(`!document.querySelector('[aria-label="API warnings"]')`, 'the warning gone');
  pass('a fixed credential is warned about; a secret is refused until the call is kept private');

  await click(await center('[aria-label="App and page state panel"]'));
  for (const [name, kind, initial] of [['total', 'int', '0'], ['last', 'int', '9'], ['slide', 'int', '9'], ['supportEmail', 'String', 'help@example.test']]) {
    await enter('[aria-label="New app variable name"]', name);
    await choose('New app variable type', kind);
    await enter('[aria-label="New app variable initial value"]', initial);
    await click(await center('[aria-label="Add app variable"]'));
    await until((d) => d.appState?.some((variable) => variable.name === name), name);
  }
  await waitFor(`!!document.querySelector('[aria-label="App variable supportEmail constant"]')`, 'supportEmail row rendered');
  await click(await center('[aria-label="App variable supportEmail constant"]'));
  await until((d) => d.appState.find((variable) => variable.name === 'supportEmail').constant === true, 'constant');
  await palette();
  const texts = {};
  for (const name of ['total', 'last', 'slide', 'supportEmail']) {
    texts[name] = await add(column, 'text', 'Text', 'Text');
    await choose('Bind Text', `app:${name}`);
    await until((d) => d.widgets[texts[name]].bindings?.text?.name === name, `${name} bound`);
  }
  await waitFor(`document.querySelector('[data-widget-id="${texts.supportEmail}"]')?.textContent.includes('help@example.test')`, 'the constant on the canvas');

  const reel = await add(column, 'carousel', 'Carousel', 'Carousel');
  await fill('Height', '80', (d) => d.widgets[reel].props.height === 80);
  for (const name of ['One', 'Two', 'Three']) { const id = await add(reel, 'text', 'Text', 'Text'); await fill('Text', name, (d) => d.widgets[id].props.text === name); }
  await select(reel);
  await choose('Add On change action', 'updateState');
  await until((d) => d.widgets[reel].actions?.onChanged?.length === 1, 'page change action');
  assert.ok(!await evaluate(`[...document.querySelector('#inspector-actions select[aria-label="Variable"]').options].some((option) => option.value.includes('supportEmail'))`), 'no action can change the constant');
  await choose('Variable', 'app:slide');
  await until((d) => d.widgets[reel].actions.onChanged[0].target.name === 'slide', 'slide');
  await choose('Operation', 'set', '#inspector-actions');
  await until((d) => d.widgets[reel].actions.onChanged[0].operation === 'set', 'set');
  await choose('New value source', `widget:${reel}`);
  await until((d) => d.widgets[reel].actions.onChanged[0].value?.widget === reel, 'the carousel page as the value');
  pass('add a carousel whose page change is stored, and bind a constant that Update state does not offer');

  const save = await add(column, 'button', 'Button', 'Button');
  await fill('Label', 'Save', (d) => d.widgets[save].props.label === 'Save');
  await choose('Add On tap action', 'apiCall');
  await until((d) => d.widgets[save].actions?.onTap?.length === 1, 'save action');
  await choose('API call', addNote.id);
  await fill('Value for title', "It's; here", (d) => d.widgets[save].actions.onTap[0].args.title?.literal === "It's; here");
  const count = await add(column, 'button', 'Button', 'Button');
  await fill('Label', 'Count', (d) => d.widgets[count].props.label === 'Count');
  const steps = () => doc.widgets[count].actions?.onTap ?? [];
  await choose('Add On tap action', 'apiCall');
  await until(() => steps().length === 1, 'read action');
  await choose('API call', readNotes.id);
  await until(() => steps()[0].call === readNotes.id, 'read notes');
  await choose('Add On tap action', 'loop');
  await until(() => steps()[1]?.type === 'loop', 'loop');
  await click(await center('[aria-label="Use the item position"]'));
  await until(() => steps()[1].index === 'itemIndex', 'position');
  await choose('Add For each item action', 'updateState');
  await until(() => steps()[1].actions.length === 1, 'add stars');
  await choose('Step (default 1) source', 'item:item');
  await until(() => steps()[1].actions[0].value?.item === 'item', 'item value');
  await fill('Step (default 1) item path', '$.stars', () => steps()[1].actions[0].value.path === '$.stars');
  await choose('Add For each item action', 'updateState');
  await until(() => steps()[1].actions.length === 2, 'store position');
  const second = '[aria-label="For each item actions"] > ol > li:nth-child(2)';
  await choose('Variable', 'app:last', second);
  await until(() => steps()[1].actions[1].target.name === 'last', 'last');
  await choose('Operation', 'set', second);
  await until(() => steps()[1].actions[1].operation === 'set', 'set position');
  await choose('New value source', 'output:itemIndex', second);
  await until(() => steps()[1].actions[1].value?.output === 'itemIndex', 'position value');
  await waitFor(`document.querySelector('[aria-label="Use the item position"]').disabled`, 'a position in use cannot be turned off');
  // Chosen sources are stacked under their field, so a long name has the panel's width; the tooltip holds all of it.
  const source = await evaluate(`(() => { const select = document.querySelector('[aria-label="For each item actions"] [aria-label="New value source"]'); const row = select.closest('li'); return { width: select.offsetWidth, row: row.clientWidth }; })()`);
  assert.ok(source.width > source.row * 0.8, `the value source is ${source.width} of ${source.row} px wide`);
  await driver.mouse('mouseMoved', await center(`${second} [aria-label="New value source"]`), { button: 'none' });
  await waitFor(`document.querySelector(${q(`${second} [aria-label="New value source"]`)}).title.includes('itemIndex')`, 'a tooltip with the whole choice');
  await pictures('backend-loop');
  pass('build a loop that adds a field of each row and stores its position');

  await click(await center('[aria-label="Project settings panel"]'));
  await choose('Add a language', 'fr');
  await until((d) => d.languages?.join() === 'en,fr', 'French added');

  // Reopen: everything is still there, and the generated source matches the saved app.
  const before = await saved();
  await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'Flutter Builder again');
  assert.deepEqual(await saved(), before, 'opening changes nothing');
  await select(count);
  await waitFor(`document.querySelector('[aria-label="For each item actions"] > ol')?.children.length === 2 && document.querySelector('[aria-label="Step (default 1) item path"]')?.value === '$.stars'`, 'the loop after reopening');
  await select(texts.supportEmail);
  await waitFor(`document.querySelector('select[aria-label="Bind Text"]')?.value === 'app:supportEmail'`, 'the constant binding after reopening');
  await openApis();
  await waitFor(`!!document.querySelector('[aria-label="Edit API call Add note"]') && document.querySelector('[aria-label="Edit API call Get rate"] [aria-label="Private"]') !== null`, 'the calls after reopening');
  await click(await center('[aria-label="Edit API call Add note"]'));
  await waitFor(`document.querySelector('[role="dialog"] [aria-label="SQL"]')?.value.startsWith('INSERT INTO notes')`, 'the SQL after reopening');
  await tap('[role="dialog"] button', 'Cancel');
  await closed();
  await select(reel);
  await fill('Height', '90', (d) => d.widgets[reel].props.height === 90);
  assert.deepEqual(Object.keys(doc.widgets), Object.keys(before.widgets), 'an edit keeps every widget ID');
  await writeDart('ios/Runner/Info.plist');
  assert.match(await fs.readFile(plist, 'utf8'), /CFBundleLocalizations<\/key>\s*<array>\s*<string>en<\/string>\s*<string>fr<\/string>/);
  assert.match(await fs.readFile(path.join(project, 'vibeforge_server/server.dart'), 'utf8'), /RATES_KEY/);
  for (const entry of await fs.readdir(path.join(project, 'lib'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const content = await fs.readFile(path.join(entry.parentPath, entry.name), 'utf8');
    for (const hidden of ['RATES_KEY', 'X-Api-Key', 'rates.example.test', 'fixture-credential-1']) assert.ok(!content.includes(hidden), `${entry.name} holds ${hidden}`);
  }
  pass('reopen with every widget ID, edit and generate: Info.plist lists the languages, and no app file names the secret');

  const databases = path.join(workspace, 'databases');
  await fs.mkdir(databases);
  await fs.rm(path.join(project, 'test'), { recursive: true });
  await fs.mkdir(path.join(project, 'test'));
  await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:notes_app/vibeforge/app.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite/sqflite.dart';
${sqliteChannel}
Finder vf(String id) => find.byKey(ValueKey('vf:$id'));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));
  SqliteChannel.install(${q(databases)});

  testWidgets('the app saves and counts rows, follows the carousel and shows the constant', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    String shown(String id) => tester.widget<Text>(vf(id)).data!;
    Future<void> tap(String id) async {
      await tester.ensureVisible(vf(id));
      await tester.tap(vf(id));
      for (var round = 0; round < 10; round++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
        await tester.pump();
      }
    }

    expect(shown('${texts.supportEmail}'), 'help@example.test');
    await tap('${count}');
    expect([shown('${texts.total}'), shown('${texts.last}')], ['0', '9'], reason: 'no rows, no loop body');
    await tap('${save}');
    await tap('${save}');
    await tap('${count}');
    expect([shown('${texts.total}'), shown('${texts.last}')], ['6', '1']);
    await tester.fling(vf('${reel}'), const Offset(-200, 0), 800);
    await tester.pumpAndSettle();
    expect(shown('${texts.slide}'), '1');
    await tester.fling(vf('${reel}'), const Offset(200, 0), 800);
    await tester.pumpAndSettle();
    expect(shown('${texts.slide}'), '0');
    expect(tester.takeException(), isNull);
  });
}
`);
  run(['pub', 'get', '--offline']);
  assert.match(run(['analyze']), /No issues found/);
  assert.match(run(['test']), /All tests passed/);
  pass('the generated app analyzes clean, writes and reads a real SQLite file, loops over the rows and follows the carousel');
}, async () => {
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
});
