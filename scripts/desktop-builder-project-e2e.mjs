// Flutter Builder journeys in a real Electron window for custom types, hand-edit merging, renames and platform settings,
// all through the visible controls, checked in the saved app, in the files and with flutter analyze and flutter test.
// Usage: node scripts/desktop-builder-project-e2e.mjs [screenshot-directory]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui } from './builder-gui.mjs';

const shots = process.argv[2];
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const q = JSON.stringify;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-project-'));
const project = path.join(workspace, 'orders');
const read = (file) => fs.readFile(path.join(project, file), 'utf8');
const run = (args, cwd = project) => {
  const result = spawnSync(flutter, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, ...flutterOptions });
  assert.equal(result.status, 0, `flutter ${args.join(' ')}\n${result.stdout}\n${result.stderr}`.slice(-5000));
  return result.stdout;
};
run(['create', '--offline', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web,android,macos', '--project-name', 'orders', project], workspace);

try {
  await journeys('Flutter Builder types, merges, renames and settings', launchWorkspace({ project, shots: shots && path.resolve(shots) }), async (driver, pass) => {
    const { evaluate, waitFor, center, click } = driver;
    let doc;
    const { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, dialogFits, pictures, createApp } = builderGui(driver, project, (next) => { doc = next; });
    const home = 'lib/vibeforge/pages/home_page.dart';
    const enumId = () => doc.enums?.[0]?.id;
    const recordId = () => doc.dataTypes?.[0]?.id;
    const alertSays = (text) => waitFor(`[...document.querySelectorAll('[role="alert"]')].some((alert) => alert.textContent.includes(${q(text)}))`, text, 60000);
    const statusSays = (text) => waitFor(`[...document.querySelectorAll('[role="status"]')].some((status) => status.textContent.includes(${q(text)}))`, text, 60000);
    const dialogOpen = (css) => waitFor(`!!document.querySelector('[role="dialog"] ${css}') && document.querySelector('[role="dialog"]').getAnimations().length === 0`, css);
    const panel = async (name) => click(await center(`[aria-label="${name} panel"]`));
    const generateDart = async () => {
      await waitFor(`[...document.querySelectorAll('header button')].some((button) => button.textContent.trim() === 'Generate Dart' && !button.disabled)`, 'generate ready');
      await tap('header button', 'Generate Dart');
    };

    await createApp('Orders');
    const column = doc.widgets[doc.pages[0].rootId].children[0];

    // An enum and a record that uses it.
    await panel('App and page state');
    await tap('[aria-label="Custom types"] button', 'New enum');
    await dialogOpen('[aria-label="Type name"]');
    await inDialog('Type name', 'OrderStatus');
    for (const [index, value] of ['draft', 'paid', 'class'].entries()) {
      if (index) await tap('[role="dialog"] button', 'Add value');
      await inDialog(`Value ${index + 1} name`, value);
    }
    await tap('[role="dialog"] button', 'Save type');
    await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('reserved')`, 'a reserved word is explained');
    await inDialog('Value 3 name', 'shipped');
    await dialogFits('enum dialog');
    await pictures('types-enum');
    await tap('[role="dialog"] button', 'Save type');
    await closed();
    await until((d) => d.enums?.[0]?.values.length === 3, 'the enum');
    await tap('[aria-label="Custom types"] button', 'New data type');
    await dialogOpen('[aria-label="Type name"]');
    await inDialog('Type name', 'Order');
    await inDialog('Field 1 name', 'city');
    await tap('[role="dialog"] button', 'Add field');
    await inDialog('Field 2 name', 'status');
    await choose('Field 2 type', `enum:${enumId()}`, '[role="dialog"]');
    await dialogFits('data type dialog');
    await pictures('types-record');
    await tap('[role="dialog"] button', 'Save type');
    await closed();
    await until((d) => d.dataTypes?.[0]?.fields.length === 2, 'the data type');

    // A variable of the record type, with a value per field.
    await enter('[aria-label="New app variable name"]', 'order');
    await choose('New app variable type', `data:${recordId()}`);
    await click(await center('[aria-label="Add app variable"]'));
    await until((d) => d.appState?.length === 1, 'the record variable');
    await fill('App variable order city', 'Bandung', (d) => JSON.parse(d.appState[0].initial).city === 'Bandung', '[aria-label="App variable order"]');
    await choose('App variable order status', 'paid');
    await until((d) => JSON.parse(d.appState[0].initial).status === 'paid', 'status paid');
    await pictures('types-state');

    // Bind two fields, branch on the enum and change it from a button.
    await palette();
    const city = await add(column, 'text', 'Text', 'Text');
    await choose('Bind Text', 'app:order.city');
    await until((d) => d.widgets[city].bindings?.text?.field === 'city', 'the city field bound');
    const state = await add(column, 'text', 'Text', 'Text');
    await choose('Bind Text', 'app:order.status');
    await until((d) => d.widgets[state].bindings?.text?.field === 'status', 'the status field bound');
    const note = await add(column, 'text', 'Text', 'Text');
    await fill('Text', 'Waiting', (d) => d.widgets[note].props.text === 'Waiting');
    const ship = await add(column, 'button', 'Button', 'Button');
    await fill('Label', 'Ship', (d) => d.widgets[ship].props.label === 'Ship');
    await choose('Add On tap action', 'updateState');
    await until((d) => d.widgets[ship].actions?.onTap?.length === 1, 'an update action');
    await choose('Variable', 'app:order.status', '[aria-label="On tap actions"]');
    await until((d) => d.widgets[ship].actions.onTap[0].target.field === 'status', 'it targets the status');
    await choose('New value', 'shipped', '[aria-label="On tap actions"]');
    await until((d) => d.widgets[ship].actions.onTap[0].value.literal === 'shipped', 'it ships');
    await pictures('types-action');
    await driver.open('/', 'document.readyState === "complete"', 'home');
    await driver.open('/flutter-builder', `[...document.querySelectorAll('[role="treeitem"]')].some((row) => row.textContent.includes('Waiting'))`, 'the reopened app');
    await panel('App and page state');
    await waitFor(`document.querySelector('[aria-label="App variable order status"]')?.value === 'paid' && document.querySelector('[aria-label="App variable order city"]')?.value === 'Bandung'`, 'the values after reopening');
    pass('an enum and a record are made, given values, bound by field and set by an action, and survive reopening');

    // Removing a value in use is refused with its places; a replacement repairs them.
    await click(await center('[aria-label="Edit type OrderStatus"]'));
    await dialogOpen('[aria-label="Remove value shipped"]');
    await click(await center('[role="dialog"] [aria-label="Remove value shipped"]'));
    await tap('[role="dialog"] button', 'Save type');
    await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('shipped is still used by')`, 'the uses are named');
    await tap('[role="dialog"] button', 'Add value');
    await inDialog('Value 3 name', 'delivered');
    const replacement = await evaluate(`[...document.querySelector('[aria-label="Replace shipped with"]').options].find((option) => option.text === 'delivered').value`);
    await choose('Replace shipped with', replacement, '[role="dialog"]');
    await dialogFits('enum dialog with a replacement');
    await pictures('types-replace');
    await tap('[role="dialog"] button', 'Save type');
    await closed();
    await until((d) => d.widgets[ship].actions.onTap[0].value.literal === 'delivered', 'the action uses the new value');
    pass('a removed enum value names where it is used, and choosing a replacement moves every use');

    // Hand edits stay when the app changes elsewhere; the same line asks.
    await generateDart();
    await statusSays('Wrote');
    await panel('Project settings');
    await click(await center('[title^="Use as app entry"]'));
    await waitFor(`document.body.textContent.includes('lib/main.dart now starts the Builder app')`, 'the entry point');
    const edited = (await read(home)).replace(/^class HomePage /m, '// My note.\nclass HomePage ').replace("'Waiting'", "'Please wait'");
    await fs.writeFile(path.join(project, home), edited);
    await palette();
    await select(ship);
    await fill('Label', 'Send', (d) => d.widgets[ship].props.label === 'Send');
    await generateDart();
    await statusSays('Merged with your edits');
    assert.match(await read(home), /My note\.[\s\S]*'Please wait'[\s\S]*'Send'/);
    await pictures('merge-done');
    await select(note);
    await fill('Text', 'Queued', (d) => d.widgets[note].props.text === 'Queued');
    const before = await read(home);
    await generateDart();
    await alertSays('changed the same lines in 1 place');
    assert.equal(await read(home), before, 'nothing is written while a choice is open');
    await waitFor(`[...document.querySelectorAll('button')].find((button) => button.textContent.trim().startsWith('Write files')).disabled`, 'writing waits for the choice');
    await pictures('merge-conflict');
    await click(await center('[aria-label="Keep my lines at place 1"]'));
    await tap('button', 'Write files');
    await waitFor(`![...document.querySelectorAll('[role="alert"]')].some((alert) => alert.textContent.includes('Nothing was written'))`, 'the choice written', 60000);
    assert.match(await read(home), /My note\.[\s\S]*'Please wait'[\s\S]*'Send'/);
    const backups = await fs.readdir(path.join(project, '.vibeforge/backups'), { recursive: true });
    const copies = await Promise.all(backups.filter((entry) => entry.endsWith('home_page.dart')).map((entry) => read(`.vibeforge/backups/${entry}`)));
    assert.ok(copies.includes(edited), 'the hand-edited file is in the backups');
    pass('hand edits are merged with a visual change; the same line waits for a choice, and the edited file stays in the backups');

    // Rename a variable: the generated diff and the own file that uses it are shown before anything changes.
    const mine = "import 'vibeforge/app_state.dart';\n\nString city() => AppState.instance.order.city;\n";
    await fs.writeFile(path.join(project, 'lib/mine.dart'), mine);
    await panel('Project settings');
    await tap('button', 'Rename with references…');
    await dialogOpen('[aria-label="What to rename"]');
    await choose('What to rename', 'app::order', '[role="dialog"]');
    await inDialog('New name', 'class');
    await waitFor(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('reserved')`, 'a reserved name is explained');
    await inDialog('New name', 'basket');
    await waitFor(`document.querySelector('[role="dialog"] [aria-label="What changes"]')?.textContent.includes('lib/mine.dart:3')`, 'the own use', 30000);
    assert.equal(doc.appState[0].name, 'order', 'a preview changes nothing');
    await dialogFits('rename dialog');
    await pictures('rename');
    await waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some((button) => button.textContent === 'Rename' && !button.disabled)`, 'rename ready');
    await tap('[data-slot="dialog-footer"] button', 'Rename');
    await closed();
    await until((d) => d.appState[0].name === 'basket' && d.widgets[city].bindings.text.name === 'basket', 'the variable and its uses');
    await statusSays('Merged with your edits');
    assert.match(await read('lib/vibeforge/app_state.dart'), /basket/);
    assert.equal(await read('lib/mine.dart'), mine);
    pass('a rename shows its Dart changes and the own line that uses the old name, then moves every reference and leaves the own file alone');

    // Platform settings: reviewed as file changes, written to this project only.
    await fs.writeFile(path.join(project, 'lib/mine.dart'), mine.replace('.order.', '.basket.'));
    const bad = async (label, value, reason) => { await enter(`[aria-label="Platform settings"] [aria-label="${label}"]`, value); await tap('[aria-label="Platform settings"] button', 'Review changes…'); await waitFor(`document.querySelector('[aria-label="Platform settings"] [role="alert"]')?.textContent.includes(${q(reason)})`, reason); };
    await bad('App ID', 'orders', 'two or more words');
    await enter('[aria-label="Platform settings"] [aria-label="App ID"]', 'id.nur.orders');
    assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Platform settings"] [role=alert]').length`), 0, 'The message about the old App ID stays after the field was edited');
    await enter('[aria-label="Platform settings"] [aria-label="Display name"]', 'Nur Orders');
    await enter('[aria-label="Platform settings"] [aria-label="App version"]', '2.1.0+7');
    await click(await center('[aria-label="Network access"]'));
    await pictures('settings');
    await tap('[aria-label="Platform settings"] button', 'Review changes…');
    await waitFor(`!!document.querySelector('[aria-label="Changed files"] button[title="web/manifest.json"]') && document.querySelector('[role="dialog"]').getAnimations().length === 0`, 'the file changes');
    assert.doesNotMatch(await read('web/manifest.json'), /Nur Orders/, 'a review writes nothing');
    await pictures('settings-review');
    await tap('[role="dialog"] button', await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent.trim()).find((text) => text.startsWith('Write '))`));
    await closed();
    await waitFor(`document.querySelector('[aria-label="Platform settings"] [aria-label="Display name"]')?.value === 'Nur Orders' && document.querySelector('[aria-label="Network access"]').checked`, 'the new settings');
    assert.match(await read('android/app/src/main/AndroidManifest.xml'), /permission\.INTERNET[\s\S]*android:label="Nur Orders"/);
    assert.match(await read('macos/Runner/Configs/AppInfo.xcconfig'), /PRODUCT_BUNDLE_IDENTIFIER = id\.nur\.orders/);
    assert.match(await read('macos/Runner/Release.entitlements'), /network\.client/);
    pass('a name, app ID, version and network access are checked, reviewed as file changes and written to the platform folders');

    await fs.writeFile(path.join(project, 'test/widget_test.dart'), `import 'package:flutter_test/flutter_test.dart';
import 'package:orders/main.dart' as app;

void main() {
  testWidgets('the app made in the editor', (tester) async {
    app.main();
    await tester.pumpAndSettle();
    expect(find.text('Bandung'), findsOneWidget);
    expect(find.text('paid'), findsOneWidget);
    expect(find.text('Please wait'), findsOneWidget);
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('delivered'), findsOneWidget);
  });
}
`);
    assert.match(run(['analyze']), /No issues found/);
    assert.match(run(['test']), /All tests passed/);
    run(['build', 'web', '--no-web-resources-cdn', '--no-pub']);
    assert.match(await read('build/web/index.html'), /<title>Nur Orders<\/title>/);
    pass('the project passes flutter analyze, a widget test of the enum and record, and a web build with the new name');
  });
} finally {
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
