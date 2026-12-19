// One designer's journey from a real .fig file to a running Flutter app, in a real Electron window: import the file in Design
// Studio, edit a nested layer, add the frame to a Builder app, make its drawn button a real one with an action, undo and
// redo, reopen, generate, and press the button in the built app. Only visible controls are used; saved files are read to check.
// Usage: node scripts/desktop-builder-fig-e2e.mjs [screenshot-directory]
// The design is the MIT-licensed openpencil-checkout.fig in scripts/fixtures/fig.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { builderGui } from './builder-gui.mjs';

const shots = process.argv[2] && path.resolve(process.argv[2]);
const fig = path.join(import.meta.dirname, 'fixtures', 'fig', 'openpencil-checkout.fig');
const hash = async () => createHash('sha256').update(await fs.readFile(fig)).digest('hex');
const original = await hash();
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-fig-'));
const project = path.join(workspace, 'checkout');
const flutter = process.env.FLUTTER ?? (process.platform === 'win32' ? 'flutter.bat' : 'flutter');
const flutterOptions = process.platform === 'win32' && /\.bat$/i.test(flutter) ? { shell: true } : {};
const run = (args, cwd = project) => {
  const result = spawnSync(flutter, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' }, ...flutterOptions });
  assert.equal(result.status, 0, `flutter ${args.join(' ')}\n${result.stdout}\n${result.stderr}`.slice(-5000));
};
run(['create', '--offline', '--suppress-analytics', '--platforms', 'web', '--project-name', 'checkout', project], workspace);
const designs = path.join(project, '.vibeforge', 'design');
const design = async () => { const [name] = (await fs.readdir(designs)).filter((file) => file.endsWith('.vfdesign.json')); return JSON.parse(await fs.readFile(path.join(designs, name), 'utf8')); };

try {
  await journeys('Flutter Builder app from a .fig file', launchWorkspace({ project, shots }), async (driver, pass) => {
    const { evaluate, waitFor, center, centerOfText, click, replaceFocused, screenshot, chooseFiles } = driver;
    let doc;
    const { until, choose, tap, fill, select, pictures, createApp, writeDart } = builderGui(driver, project, (next) => { doc = next; });
    const panel = async (name) => click(await center(`[aria-label="${name} panel"]`));
    const named = (name) => Object.entries(doc.widgets).find(([, widget]) => widget.name === name)?.[0];
    const texts = () => Object.values(doc.widgets).filter((widget) => widget.type === 'Text').map((widget) => widget.props.text);

    await driver.open('/design', `[...document.querySelectorAll('button')].some((button) => button.textContent.includes('Import .fig file'))`, 'Design Studio');
    await chooseFiles(async () => click(await centerOfText('button', 'Import .fig file')), [fig]);
    await waitFor(`!!document.querySelector('[data-fig-import-report]')`, 'the import report', 60000);
    await tap('[role=dialog] button', 'Start editing');
    await waitFor(`!document.querySelector('[role=dialog]') && !!document.querySelector('canvas[aria-label="Design canvas"]')`, 'the design');
    const heading = Object.entries((await design()).nodes).find(([, node]) => node.kind === 'text' && node.name === 'Heading')[0];
    await click(await center(`[data-layer-id="${heading}"] button.flex-1`));
    await waitFor(`!!document.querySelector('textarea[aria-label="Layer text"]')`, 'the text inspector');
    await click(await center('textarea[aria-label="Layer text"]'));
    await replaceFocused('Pay for your order');
    await click(await center('input[aria-label="Layer name"]'));
    for (let tries = 0; (await design()).nodes[heading].text !== 'Pay for your order'; tries++) { assert.ok(tries < 100, 'the edited text was not saved'); await delay(100); }
    await screenshot('fig-design');
    assert.equal(await hash(), original);
    pass('a real .fig opens as editable layers, and a nested text is edited');

    await createApp('Checkout');
    await panel('Pages');
    await tap('button', 'Add pages from Design Studio…');
    await waitFor(`document.querySelectorAll('select[aria-label="Design"] option').length === 2`, 'the design in the list');
    await choose('Design', await evaluate(`document.querySelectorAll('select[aria-label="Design"] option')[1].value`));
    await waitFor(`!!document.querySelector('input[aria-label="Convert Checkout"]')`, 'the Checkout frame', 30000);
    await click(await center('input[aria-label="Convert Checkout"]'));
    await choose('Widget for Variant=Primary', 'button');
    await pictures('fig-conversion');
    await tap('[role="dialog"] button', 'Add 1 page');
    await waitFor(`!!document.querySelector('[aria-label="Conversion report"]')`, 'the conversion report', 30000);
    await pictures('fig-report');
    const notes = await evaluate(`[...document.querySelectorAll('[aria-label="Conversion report"] li')].map((item) => item.textContent)`);
    console.log(notes.map((note) => `  ${note}`).join('\n'));
    await tap('[role="dialog"] button', 'Done');
    await until((d) => d.pages.length === 2, 'the page from the design');
    // The layer named Heading held "Rules" and was edited above, so its text is now "Pay for your order".
    const drawn = Object.values((await design()).nodes).filter((node) => node.kind === 'text').map((node) => node.text);
    for (const text of ['Pay for your order', 'Back to cart', 'color/primary', '#F3F4F6', 'Pay now']) { assert.ok(drawn.includes(text), `${text} is missing from the design; it has ${JSON.stringify(drawn)}`); assert.ok(texts().includes(text) || JSON.stringify(doc.components ?? []).includes(text) || JSON.stringify(doc.widgets).includes(text), `${text} is in the app`); }
    const pay = Object.entries(doc.widgets).find(([, widget]) => widget.type === 'Button' && widget.props.label === 'Pay now')?.[0];
    assert.ok(pay, 'the drawn button is a real Button');
    pass('its frame becomes a page of editable widgets, the drawn button a real one, and the report names every difference');

    await panel('Widget tree').catch(() => {});
    await select(pay);
    await click(await center('[role="tab"][aria-controls="inspector-actions"]'));
    await choose('Add On tap action', 'snackBar');
    await until((d) => d.widgets[pay].actions?.onTap?.length === 1, 'a message on tap');
    await fill('Message', 'Order placed', (d) => d.widgets[pay].actions.onTap[0].message.literal === 'Order placed', '#inspector-actions');
    await click(await center('button[aria-label="Undo"]'));
    await until((d) => d.widgets[pay].actions.onTap[0].message.literal !== 'Order placed', 'undo');
    await click(await center('button[aria-label="Redo"]'));
    await until((d) => d.widgets[pay].actions.onTap[0].message.literal === 'Order placed', 'redo');
    const before = JSON.stringify(doc);
    await pictures('fig-builder');
    await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]') || !!document.querySelector('[aria-label="Widget tree panel"]')`, 'the app reopened');
    await until(() => true, 'the reopened app');
    assert.equal(JSON.stringify(doc), before, 'reopening changes nothing');
    await panel('Pages');
    await tap('section[aria-label="Pages"] li button', 'Checkout');
    await waitFor(`[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Make start page' && !button.disabled)`, 'the page selected');
    await tap('button', 'Make start page');
    const page = doc.pages.find((entry) => entry.name === 'Checkout') ?? doc.pages[1];
    await until((d) => d.startPageId === page.id, 'the start page');
    pass('the button gets an action, undo and redo keep it exact, and the app reopens unchanged');
    await writeDart('lib/vibeforge/app.dart');
    void named;
  });

  const app = JSON.parse(await fs.readFile(path.join(project, '.vibeforge', 'builder', 'app.vfapp.json'), 'utf8'));
  const pay = Object.entries(app.widgets).find(([, widget]) => widget.type === 'Button' && widget.props.label === 'Pay now')[0];
  const start = app.pages.find((page) => page.id === app.startPageId);
  await fs.writeFile(path.join(project, 'lib/main.dart'), "import 'package:flutter/material.dart';\n\nimport 'vibeforge/app.dart';\n\nvoid main() => runApp(const VibeForgeApp());\n");
  await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'package:checkout/main.dart' as app;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('the page from the .fig works at phone, tablet and desktop widths', (tester) async {
    for (final size in const [Size(375, 812), Size(768, 1024), Size(1280, 800)]) {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.reset);
      app.main();
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: '$size');
      expect(find.text('Pay for your order'), findsOneWidget);
      await tester.ensureVisible(find.byKey(const ValueKey('vf:${pay}')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('vf:${pay}')));
      await tester.pump(const Duration(milliseconds: 600));
      expect(find.text('Order placed'), findsOneWidget, reason: '$size');
      await tester.pumpWidget(const SizedBox());
    }
  });
}
`);
  run(['pub', 'get', '--offline']);
  run(['analyze', '--no-pub']);
  run(['test', '--no-pub']);
  console.log(`PASS ${start.name} passes flutter analyze, fits a phone, a tablet and a desktop window, and its button shows the message`);
  assert.equal(await hash(), original, 'the .fig is unchanged');
  if (process.env.VF_KEEP) await fs.cp(project, process.env.VF_KEEP, { recursive: true });
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
