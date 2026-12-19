// Flutter Builder journey in a real Electron window for list fields and for custom types as parameters, callback and API
// values, all through the visible controls.
// Usage: node scripts/desktop-builder-types-e2e.mjs [screenshot-directory]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui } from './builder-gui.mjs';

const shots = process.argv[2];
const windowsShell = process.platform === 'win32';
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-types-'));
const project = path.join(workspace, 'orders');
const run = (args, cwd = project) => {
  const result = spawnSync(process.env.FLUTTER ?? (windowsShell ? 'flutter.bat' : 'flutter'), args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, shell: windowsShell, windowsHide: windowsShell });
  assert.equal(result.status, 0, `flutter ${args.join(' ')}\n${result.stdout}\n${result.stderr}`.slice(-5000));
};
run(['create', '--offline', '--suppress-analytics', '--platforms', 'web', '--project-name', 'orders', project], workspace);
run(['pub', 'add', 'http', '--offline']);

try {
  await journeys('Flutter Builder list fields and typed values', launchWorkspace({ project, shots: shots && path.resolve(shots) }), async (driver, pass) => {
    const { evaluate, waitFor, center, click } = driver;
    let doc;
    const { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, openApis, dialogFits, pictures, createApp, writeDart } = builderGui(driver, project, (next) => { doc = next; });
    const dialogOpen = (css) => waitFor(`!!document.querySelector('[role="dialog"] ${css}') && document.querySelector('[role="dialog"]').getAnimations().length === 0`, css);
    const panel = async (name) => click(await center(`[aria-label="${name} panel"]`));
    const initial = (d) => JSON.parse(d.appState[0].initial);

    await createApp('Orders');
    const page = doc.pages[0].id;
    const column = doc.widgets[doc.pages[0].rootId].children[0];
    await panel('App and page state');
    await tap('[aria-label="Custom types"] button', 'New data type');
    await dialogOpen('[aria-label="Type name"]');
    await inDialog('Type name', 'Order');
    await inDialog('Field 1 name', 'title');
    await tap('[role="dialog"] button', 'Add field');
    await inDialog('Field 2 name', 'tags');
    await choose('Field 2 type', 'list:String', '[role="dialog"]');
    await dialogFits('data type with a list');
    await pictures('list-type');
    await tap('[role="dialog"] button', 'Save type');
    await closed();
    await until((d) => d.dataTypes?.[0]?.fields[1].type === 'list:String', 'the list field');
    const order = `data:${doc.dataTypes[0].id}`;
    await enter('[aria-label="New app variable name"]', 'order');
    await waitFor(`!![...document.querySelectorAll('select[aria-label="New app variable type"] option')].find((option) => option.value === ${JSON.stringify(order)} && !option.disabled)`, 'the saved custom type in app state');
    await choose('New app variable type', order);
    await click(await center('[aria-label="Add app variable"]'));
    await until((d) => d.appState?.length === 1, 'the record variable');
    for (const [index, tag] of ['home', 'light', 'wrong'].entries()) {
      await click(await center('[aria-label="Add an item to App variable order tags"]'));
      await until((d) => initial(d).tags.length === index + 1, 'a new item');
      await fill(`App variable order tags item ${index + 1}`, tag, (d) => initial(d).tags[index] === tag, '[aria-label="App variable order"]');
    }
    await pictures('list-value');
    await click(await center('[aria-label="Remove App variable order tags item 3"]'));
    await until((d) => initial(d).tags.join() === 'home,light', 'the third item gone');
    await enter('[aria-label="New parameter variable name"]', 'chosen');
    await waitFor(`!![...document.querySelectorAll('select[aria-label="New parameter variable type"] option')].find((option) => option.value === ${JSON.stringify(order)} && !option.disabled)`, 'the saved custom type in page parameters');
    await choose('New parameter variable type', order);
    await click(await center('[aria-label="Add parameter variable"]'));
    await until((d) => d.pages[0].params?.[0].type === order, 'a page parameter of the data type');
    pass('a data type has a list field whose starting items are added, changed and removed, and a page takes the type as a parameter');

    await palette();
    const list = await add(column, 'column', 'Column', 'Column');
    const tag = await add(list, 'text', 'Text', 'Text');
    await select(list);
    await click(await center('[role="tab"][aria-controls="inspector-query"]'));
    await choose('Repeat for API call', 'list:app:order.tags');
    await until((d) => d.widgets[list].query?.list?.field === 'tags', 'the column repeats the tags');
    await pictures('list-repeat');
    await select(tag);
    await click(await center('[role="tab"][aria-controls="inspector-properties"]'));
    await choose('Bind Text', 'item:item');
    await until((d) => d.widgets[tag].itemBindings?.text?.path === '$', 'the text shows the item');
    const more = await add(column, 'button', 'Button', 'Button');
    await fill('Label', 'Add a tag', (d) => d.widgets[more].props.label === 'Add a tag');
    await choose('Add On tap action', 'updateState');
    await until((d) => d.widgets[more].actions?.onTap?.length === 1, 'an update action');
    await choose('Variable', 'app:order.tags', '[aria-label="On tap actions"]');
    await until((d) => d.widgets[more].actions.onTap[0].operation === 'addItem', 'it adds an item');
    await fill('Item', 'new', (d) => d.widgets[more].actions.onTap[0].value.literal === 'new', '[aria-label="On tap actions"]');
    await pictures('list-action');
    pass('a column repeats its child for the list, and a button adds an item to it');

    await openApis();
    await tap('section[aria-label="API calls"] button', 'Add API call');
    await dialogOpen('[aria-label="Call name"]');
    await inDialog('Call name', 'Save order');
    await inDialog('URL', 'https://orders.test/save');
    await tap('[role="dialog"] button', 'Add variable');
    await inDialog('Variable 1 name', 'order');
    await choose('Variable 1 type', order, '[role="dialog"]');
    await tap('[role="dialog"] button', 'Add JSON path');
    await inDialog('JSON path 1', '$.order');
    await choose('JSON path 1 type', order, '[role="dialog"]');
    await dialogFits('API call with a record');
    await pictures('list-api');
    await tap('[role="dialog"] button', 'Save call');
    await closed();
    await until((d) => d.api?.calls[0]?.paths[0].type === order && d.api.calls[0].variables[0].type === order, 'the typed call');
    await writeDart('lib/vibeforge/pages/home_page.dart');
    const home = await fs.readFile(path.join(project, 'lib/vibeforge/pages/home_page.dart'), 'utf8');
    assert.match(home, /final itemList = AppState\.instance\.order\.tags;/);
    assert.match(home, /\[\.\.\.AppState\.instance\.order\.tags, 'new'\]/);
    run(['analyze', '--no-pub']);
    assert.equal(doc.pages[0].id, page);
    pass('an API call sends and reads the data type, and the generated app has no analyzer findings');
  });
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
