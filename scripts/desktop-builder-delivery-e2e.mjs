// Flutter Builder journeys in a real Electron window for versions and branches, environments, recorded tests, the way
// between a widget and its Dart, and a local Git export, all through the visible controls.
// Usage: node scripts/desktop-builder-delivery-e2e.mjs [screenshot-directory]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui } from './builder-gui.mjs';

const shots = process.argv[2];
const windowsShell = process.platform === 'win32';
const q = JSON.stringify;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-delivery-'));
const project = path.join(workspace, 'orders');
const read = (file) => fs.readFile(path.join(project, file), 'utf8');
const run = (command, args, cwd = project) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, shell: windowsShell, windowsHide: windowsShell });
  assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`.slice(-5000));
  return result.stdout;
};
const flutter = process.env.FLUTTER ?? (windowsShell ? 'flutter.bat' : 'flutter');
run(flutter, ['create', '--offline', '--suppress-analytics', '--platforms', 'web', '--project-name', 'orders', project], workspace);
run(flutter, ['pub', 'add', 'http', '--offline']);
await fs.rm(path.join(project, 'test/widget_test.dart'));
run('git', ['init', '-q', '-b', 'work']);
for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) run('git', ['config', key, value]);
run('git', ['add', '-A']);
run('git', ['commit', '-qm', 'Start']);

try {
  await journeys('Flutter Builder versions, environments, tests, sources and Git', launchWorkspace({ project, shots: shots && path.resolve(shots) }), async (driver, pass) => {
    const { evaluate, waitFor, center, click } = driver;
    let doc;
    const { until, choose, enter, inDialog, closed, tap, fill, select, add, palette, openApis, dialogFits, pictures, createApp, writeDart } = builderGui(driver, project, (next) => { doc = next; });
    const says = (role, text, wait = 60000) => waitFor(`[...document.querySelectorAll('[role="${role}"]')].some((element) => element.textContent.includes(${q(text)}))`, text, wait);
    const panel = async (name) => click(await center(`[aria-label="${name} panel"]`));
    const dialogOpen = (css) => waitFor(`!!document.querySelector('[role="dialog"] ${css}') && document.querySelector('[role="dialog"]').getAnimations().length === 0`, css);
    /** Click a button once it can be used. */
    const press = async (css, text) => {
      await waitFor(`[...document.querySelectorAll(${q(css)})].some((button) => button.textContent.trim() === ${q(text)} && !button.disabled)`, `${text} ready`, 30000);
      await tap(css, text);
    };
    const canvas = (id) => `[data-canvas-width] [data-widget-id="${id}"]`;

    await createApp('Orders');
    const column = doc.widgets[doc.pages[0].rootId].children[0];
    const title = await add(column, 'text', 'Text', 'Text');
    await fill('Text', 'Orders today', (d) => d.widgets[title].props.text === 'Orders today');

    // Versions and branches.
    const versions = async () => { await panel('Project settings'); await tap('button', 'Versions and branches…'); await dialogOpen('[aria-label="Version or branch name"]'); };
    const close = async () => { await click(await center('[role="dialog"] [data-slot="dialog-close"]')); await closed(); };
    await versions();
    await inDialog('Version or branch name', 'Before the change');
    await press('[role="dialog"] button', 'Save version');
    await waitFor(`!!document.querySelector('[data-version="Before the change"]')`, 'the version');
    await inDialog('Version or branch name', 'Friendly');
    await press('[role="dialog"] button', 'New branch');
    await waitFor(`document.querySelector('[data-branch="Friendly"]')?.textContent.includes('open')`, 'the open branch');
    await close();
    await palette();
    await select(title);
    await fill('Text', 'Your orders today', (d) => d.widgets[title].props.text === 'Your orders today');
    const hello = await add(column, 'text', 'Text', 'Text');
    await fill('Text', 'Good morning', (d) => d.widgets[hello].props.text === 'Good morning');
    await versions();
    await press('[data-branch]:not([data-branch="Friendly"]) button', 'Open');
    await until((d) => !d.widgets[hello] && d.widgets[title].props.text === 'Orders today', 'the first branch as it was');
    await close();
    await palette();
    await select(title);
    await fill('Text', 'Orders this week', (d) => d.widgets[title].props.text === 'Orders this week');
    await versions();
    await press('[data-branch="Friendly"] button', 'Merge…');
    await dialogOpen('[data-merge-conflict]');
    assert.equal(await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === 'Merge').disabled`), true, 'a merge waits for the conflict');
    const alternatives = await evaluate(`document.querySelector('[data-merge-conflict]').textContent`);
    assert.ok(alternatives.includes('Orders this week') && alternatives.includes('Your orders today'), alternatives);
    await pictures('merge');
    await click(await center('[data-merge-conflict] label:last-of-type input'));
    await press('[role="dialog"] button', 'Merge');
    await until((d) => d.widgets[hello]?.props.text === 'Good morning' && d.widgets[title].props.text === 'Your orders today', 'the merged app with the same widget IDs');
    await waitFor(`document.querySelectorAll('[data-version]').length >= 2`, 'the automatic version');
    await pictures('versions');
    await click(await center('[data-version="Before the change"] button[aria-pressed]'));
    await press('[data-version="Before the change"] button', 'Restore');
    await until((d) => !d.widgets[hello] && d.widgets[title].props.text === 'Orders today', 'the restored version');
    await close();
    await click(await center('header [aria-label="Undo"]'));
    await until((d) => d.widgets[hello] && d.widgets[title].props.text === 'Your orders today', 'the merge after undo');
    pass('a branch merges its own widget and asks about the text both changed, and a version comes back and can be undone');

    // Environments, and an API call that uses one.
    await panel('Project settings');
    await tap('button', 'Environments…');
    await dialogOpen('[aria-label="apiBase in Development"]');
    await inDialog('apiBase in Development', 'https://dev.orders.test');
    await inDialog('apiBase in Staging', 'https://stage.orders.test');
    await dialogFits('environments');
    await pictures('environments');
    await press('[role="dialog"] button', 'Save environments');
    await closed();
    await until((d) => d.environments?.length === 2 && d.environments[1].values.apiBase === 'https://stage.orders.test', 'two environments');
    await openApis();
    await press('section[aria-label="API calls"] button', 'Add API call');
    await dialogOpen('[aria-label="Call name"]');
    await inDialog('Call name', 'loadOrder');
    await inDialog('URL', '[env:apiBase]/order');
    await press('[role="dialog"] button', 'Save call');
    await closed();
    await until((d) => d.api?.calls[0]?.url === '[env:apiBase]/order', 'the call');
    await panel('Project settings');
    await tap('button', 'Build release…');
    await dialogOpen('select');
    await waitFor(`[...document.querySelectorAll('[role="dialog"] option')].some((option) => option.text.startsWith('Staging'))`, 'the environments to build for');
    await pictures('build-environment');
    await close();
    pass('development and staging each have their own address, a call uses it, and a release build asks which one');

    // Record a test on the canvas, run it, make it wrong and read why.
    await palette();
    const note = await add(column, 'text field', 'Text field', 'TextField');
    const button = await add(column, 'button', 'Button', 'Button');
    await fill('Label', 'Finish', (d) => d.widgets[button].props.label === 'Finish');
    await panel('Pages');
    await enter('[aria-label="New page name"]', 'Done');
    await click(await center('[aria-label="Add page"]'));
    await until((d) => d.pages.length === 2, 'a second page');
    await palette();
    const done = doc.pages[1];
    const thanks = await add(doc.widgets[done.rootId].children[0] ?? done.rootId, 'text', 'Text', 'Text');
    await fill('Text', 'Thank you', (d) => d.widgets[thanks].props.text === 'Thank you');
    await panel('Pages');
    await click(await center('section[aria-label="Pages"] li:first-child button'));
    await palette();
    await select(button);
    await choose('Add On tap action', 'navigate');
    await until((d) => d.widgets[button].actions?.onTap?.length === 1, 'a navigation');
    await choose('Navigate to page', done.id);
    await until((d) => d.widgets[button].actions.onTap[0].page === done.id, 'it opens Done');
    await panel('App tests');
    await press('section[aria-label="App tests"] button', 'New test');
    await until((d) => d.tests?.length === 1, 'a test');
    const steps = (count) => until((d) => d.tests[0].steps.length === count, `${count} steps`);
    await press('[aria-label="Record steps"] button', 'Record use');
    await click(await center(canvas(note)));
    await steps(1);
    await enter('[aria-label="Text of step 1"]', 'Ring twice');
    await evaluate('document.activeElement.blur()');
    await until((d) => d.tests[0].steps[0].text === 'Ring twice', 'the text to enter');
    await click(await center(canvas(button)));
    await steps(2);
    await waitFor(`!!document.querySelector(${q(canvas(thanks))})`, 'the canvas on the next page');
    await press('[aria-label="Record steps"] button', 'Record checks');
    await waitFor(`!!document.querySelector(${q(canvas(thanks))})`, 'the canvas still on that page');
    await click(await center(canvas(thanks)));
    await steps(3);
    assert.deepEqual(doc.tests[0].steps, [{ type: 'enterText', widget: note, text: 'Ring twice' }, { type: 'tap', widget: button }, { type: 'seeText', text: 'Thank you', shown: true }]);
    await press('section[aria-label="App tests"] button', 'Run all');
    await waitFor(`!!document.querySelector('[data-app-test] [aria-label="Passed"], [data-app-test] p[role="status"].text-destructive, section[aria-label="App tests"] [role="alert"]')`, 'a result', 120000);
    assert.equal(await evaluate(`!!document.querySelector('[data-app-test] [aria-label="Passed"]')`), true, await evaluate(`document.querySelector('section[aria-label="App tests"]').textContent`));
    await pictures('tests-passed');
    await enter('[aria-label="Text of step 3"]', 'See you');
    await evaluate('document.activeElement.blur()');
    await until((d) => d.tests[0].steps[2].text === 'See you', 'another text');
    await press('section[aria-label="App tests"] button', 'Run all');
    await waitFor(`!!document.querySelector('[data-app-test] [aria-label="Failed"]') && document.querySelector('[data-app-test]').textContent.includes('Step 3, "See you" shows failed')`, 'the failed step', 120000);
    await pictures('tests-failed');
    await driver.open('/', 'document.readyState === "complete"', 'home');
    await driver.open('/flutter-builder', `!!document.querySelector('[aria-label="App tests panel"]')`, 'the reopened app');
    await panel('App tests');
    await waitFor(`!!document.querySelector('[data-app-test] [aria-label="Failed"]')`, 'the kept result');
    await fs.access(path.join(project, 'test/vibeforge/test_1_test.dart'));
    pass('a test is recorded on the canvas across two pages, passes, fails with the step and reason when it is wrong, and keeps its result');

    // From the widget to its Dart and back.
    await palette();
    await select(title);
    await press('aside[aria-label="Properties"] button', 'Open Dart source');
    await waitFor(`location.pathname.startsWith('/workspace')`, 'the code editor', 60000);
    const link = new URLSearchParams(await evaluate('location.search'));
    if (link.has('file')) {
      const line = (await read(link.get('file'))).split('\n')[Number(link.get('line')) - 1];
      assert.match(line.slice(Number(link.get('column')) - 1), /^(const )?Text\(/);
    }
    await driver.open(`/flutter-builder?widget=${thanks}`, `!!document.querySelector(${q(canvas(thanks))})`, 'the page of the linked widget');
    await waitFor(`document.querySelector('[title="Generated widget key"]')?.textContent.includes(${q(thanks.slice(0, 8))}) && !location.search.includes('widget')`, 'the linked widget selected');
    await driver.open('/flutter-builder?widget=not-here', `[...document.querySelectorAll('[role="alert"]')].some((alert) => alert.textContent.includes('That widget is not in this app'))`, 'the message about an unknown widget');
    const homeFile = 'lib/vibeforge/pages/home_page.dart';
    await fs.writeFile(path.join(project, homeFile), (await read(homeFile)).replace("'Your orders today'", 'ordersTitle'));
    await panel('Issues');
    await press('[aria-label="Dart code problems"] button', 'Check code');
    await waitFor(`document.querySelector('[aria-label="Dart code problems"]').textContent.includes('ordersTitle')`, 'the analyzer error', 120000);
    await pictures('code-problems');
    await click(await center('[aria-label="Dart code problems"] li button'));
    await waitFor(`document.querySelector('[title="Generated widget key"]')?.textContent.includes(${q(title.slice(0, 8))})`, 'the widget of the error');
    await fs.writeFile(path.join(project, homeFile), (await read(homeFile)).replace('ordersTitle', "'Your orders today'"));
    await palette();
    await select(title);
    await fill('Text', 'All orders', (d) => d.widgets[title].props.text === 'All orders');
    await press('aside[aria-label="Properties"] button', 'Open Dart source');
    await says('alert', 'The app changed after this Dart was generated');
    await pictures('source-outdated');
    pass('a widget opens its real Dart line, a link selects its widget, an unknown one is explained, an analyzer error leads to its widget, and old code is not opened silently');

    // A local commit of the generated files, and its revert.
    await writeDart(homeFile);
    await fs.appendFile(path.join(project, 'lib/main.dart'), '// my own change\n');
    await panel('Project settings');
    await tap('button', 'Commit to Git…');
    await dialogOpen(`[aria-label="Include ${homeFile}"]`);
    assert.deepEqual(await evaluate(`[${q(homeFile)}, 'lib/main.dart'].map((file) => document.querySelector('[aria-label="Include ' + file + '"]').checked)`), [true, false]);
    await tap('[role="dialog"] fieldset button', 'pages/home_page.dart');
    await waitFor(`document.querySelector('[role="dialog"] [role="region"]').textContent.includes('All orders')`, 'the diff');
    await pictures('git');
    await press('[role="dialog"] button', await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].map((button) => button.textContent.trim()).find((text) => text.startsWith('Commit '))`));
    await waitFor(`document.querySelector('[role="dialog"]').textContent.includes('Last export:')`, 'the export', 60000);
    const committed = run('git', ['show', '--name-only', '--format=', 'HEAD']).trim().split('\n');
    assert.ok(committed.includes(homeFile) && committed.includes('.vibeforge/builder/app.vfapp.json') && !committed.includes('lib/main.dart'), committed.join(', '));
    await press('[role="dialog"] button', 'Revert…');
    await press('[role="dialog"] button', 'Revert');
    await waitFor(`![...document.querySelectorAll('[role="dialog"] button')].some((button) => button.textContent === 'Keep it')`, 'the revert', 60000);
    assert.equal(run('git', ['log', '--format=%s']).trim().split('\n').length, 3);
    assert.match(await read('lib/main.dart'), /my own change/);
    assert.match(run('git', ['show', `HEAD~1:${homeFile}`]), /All orders/);
    pass('the generated files go into one local commit without the own change, and a revert takes them back while the export stays in the history');
  });
} finally {
  if (process.env.KEEP) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
