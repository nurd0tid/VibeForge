// XWB-0008: an existing Flutter project with its own code gets a visual page without its code being rewritten.
// Real Electron window, real Flutter SDK, throwaway Git project. The Builder adds a page, its Dart is reviewed, staged and
// committed from Source Control; hand-written Dart stays byte for byte the same, opens in the Code Workspace and can be
// edited by hand between two visual changes.
// Usage: node scripts/desktop-flutter-existing-e2e.mjs [screenshot-directory]
// With FLUTTER_ROOT and VF_RUN_WITH set as for scripts/desktop-builder-native-e2e.mjs (an SDK whose bin/flutter has no access
// to the Keychain), the app also runs on this Mac and the last visual edit reaches it by hot reload. Without them that part
// is reported as not run.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { builderGui } from './builder-gui.mjs';
import { journeys, launchWorkspace, PRIMARY } from './electron-cdp.mjs';
import { connectVm } from './flutter-vm.mjs';

const q = JSON.stringify;
// The project pins this SDK with FVM later; the Builder accepts a pinned SDK only from the FVM cache.
if (process.env.FLUTTER_ROOT && process.env.VF_RUN_WITH) process.env.FVM_CACHE_PATH = path.dirname(await fs.realpath(process.env.FLUTTER_ROOT));
const sdk = process.platform === 'darwin' && process.env.VF_RUN_WITH ? process.env.FLUTTER_ROOT : undefined;
const windowsShell = process.platform === 'win32';
const flutter = process.env.FLUTTER ?? (sdk ? path.join(sdk, 'bin', 'flutter') : (windowsShell ? 'flutter.bat' : 'flutter'));
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-existing-')));
const project = path.join(workspace, 'shop_app');
const run = (args) => {
  const fullArgs = ['--suppress-analytics', ...args];
  const result = windowsShell
    ? spawnSync('cmd.exe', ['/d', '/c', flutter, ...fullArgs.map((value) => /\s/.test(String(value)) ? `"${String(value)}"` : String(value))], { cwd: project, encoding: 'utf8', windowsHide: true })
    : spawnSync(flutter, fullArgs, { cwd: project, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${`${result.stdout}\n${result.stderr}`.slice(-5000)}`);
  return result.stdout;
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: project, encoding: 'utf8' });

const created = spawnSync(flutter, ['create', '--suppress-analytics', '--offline', '--org', 'dev.vibeforge.e2e', '--platforms', 'web,macos', '--project-name', 'shop_app', project], { encoding: 'utf8', shell: windowsShell, windowsHide: windowsShell });
if (created.status !== 0) throw new Error(`flutter create failed\n${created.stderr}`);
// What a developer wrote: a painter and an inherited cart, which the visual editor cannot show, with its own formatting.
const manual = {
  'lib/main.dart': `import 'package:flutter/material.dart';

import 'cart.dart';
import 'stock_ring.dart';

void main() => runApp(const ShopApp());

/// Hand-written shell: the app keeps its own routes and theme.
class ShopApp extends StatelessWidget {
  const ShopApp({super.key, this.about});

  final WidgetBuilder? about;

  @override
  Widget build(BuildContext context) => Cart(
    items: const ['Tea', 'Rice'],
    child: MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: Column(children: [Text('\${Cart.of(context).items.length} items'), const StockRing(share: .4)]),
        ),
      ),
      routes: {'/about': ?about},
    ),
  );
}
`,
  'lib/cart.dart': `import 'package:flutter/widgets.dart';

class Cart extends InheritedWidget {
  const Cart({super.key, required this.items, required super.child});

  final List<String> items;

  static Cart of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<Cart>()!;

  @override
  bool updateShouldNotify(Cart old) => old.items != items;
}
`,
  'lib/stock_ring.dart': `import 'dart:math' as math;

import 'package:flutter/widgets.dart';

// Aligned by hand on purpose; a formatter would change it.
const  ringSize   = 64.0;

class StockRing extends StatelessWidget {
  const StockRing({super.key, required this.share});

  final double share;

  @override
  Widget build(BuildContext context) => CustomPaint(size: const Size.square(ringSize), painter: _Ring(share));
}

class _Ring extends CustomPainter {
  _Ring(this.share);

  final double share;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawArc(Offset.zero & size, 0, share * 2 * math.pi, true, Paint()..color = const Color(0xFF2563EB));

  @override
  bool shouldRepaint(_Ring old) => old.share != share;
}
`,
  'test/widget_test.dart': `import 'package:flutter_test/flutter_test.dart';
import 'package:shop_app/main.dart';
import 'package:shop_app/vibeforge/app.dart';

void main() {
  testWidgets('the hand-written app works and opens the visual page', (tester) async {
    await tester.pumpWidget(ShopApp(about: (_) => const VibeForgeApp()));
    expect(find.text('2 items'), findsOneWidget);
    expect(find.byType(VibeForgeApp), findsNothing);
    tester.state<NavigatorState>(find.byType(Navigator)).pushNamed('/about');
    await tester.pumpAndSettle();
    expect(find.text(const String.fromEnvironment('SHOWN')), findsOneWidget);
  });
}
`,
};
manual['test/widget_test.dart'] = manual['test/widget_test.dart'].replace("import 'package:flutter_test/flutter_test.dart';", "import 'package:flutter/widgets.dart';\nimport 'package:flutter_test/flutter_test.dart';");
for (const [file, text] of Object.entries(manual)) await fs.writeFile(path.join(project, file), text);
git('init', '-q');
git('add', '-A');
git('commit', '-qm', 'Existing app');
const owned = git('ls-files').split('\n').filter(Boolean);
const hashes = async () => Object.fromEntries(await Promise.all(owned.map(async (file) => [file, createHash('sha256').update(await fs.readFile(path.join(project, file))).digest('hex')])));
const before = await hashes();
const changed = async (reference) => { const now = await hashes(); return Object.keys(reference).filter((file) => now[file] !== reference[file]); };
const running = [];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

await journeys('Existing Flutter project', launchWorkspace({ project, shots: process.argv[2] && path.resolve(process.argv[2]) }), async (driver, pass) => {
  const { evaluate, waitFor, screenshot } = driver;
  let doc;
  const gui = builderGui(driver, project, (next) => { doc = next; });
  const at = async (expression, label, timeout = 20000) => {
    await waitFor(`!!(${expression})?.getClientRects().length`, label, timeout);
    return evaluate(`(() => { const el = ${expression}; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  };
  const click = async (expression, label) => driver.click(await at(expression, label));
  const labelled = (label) => `[...document.querySelectorAll('button[aria-label=${q(label)}]')].find((b) => b.getClientRects().length)`;
  const panel = (title) => click(`[...document.querySelectorAll('button[title=${q(title)}]')].find((b) => b.getClientRects().length)`, title);
  const editor = `monaco.editor.getEditors().find((e) => e.getModel() && e.getDomNode()?.getClientRects().length && !e.getOption(monaco.editor.EditorOption.readOnly))`;
  const openFile = async (file) => {
    const parts = file.split('/');
    for (let depth = 1; depth <= parts.length; depth++) {
      const row = `[...document.querySelectorAll('[data-tree-path]')].find((el) => el.dataset.treePath.endsWith(${q(`shop_app/${parts.slice(0, depth).join('/')}`)}))`;
      const next = depth < parts.length && `[...document.querySelectorAll('[data-tree-path]')].some((el) => el.dataset.treePath.endsWith(${q(`shop_app/${parts.slice(0, depth + 1).join('/')}`)}))`;
      if (!next || !(await evaluate(next))) await click(row, file);
    }
    await waitFor(`(${editor})?.getModel().uri.path.endsWith(${q(`/${file}`)})`, `${file} in the editor`, 60000);
  };
  const openWorkspace = () => driver.open('/workspace', `document.body.innerText.includes('pubspec.yaml')`, 'workspace');
  const page = 'lib/vibeforge/pages/home_page.dart';

  // A first visual page, kept by the developer in a commit made from Source Control.
  await gui.createApp('Shop about');
  const column = Object.keys(doc.widgets).find((id) => doc.widgets[id].type === 'Column');
  const text = await gui.add(column, 'text', 'Text', 'Text');
  await gui.fill('Text', 'About_the_shop', (d) => d.widgets[text].props.text === 'About_the_shop');
  await gui.writeDart(page);
  assert.equal((await changed(before)).join(', '), '', `generating changed nothing the developer wrote (files that changed)\n${git('diff', '--', ...(await changed(before)))}`);
  assert.match(run(['analyze']), /No issues found/);
  run(['test', '--dart-define=SHOWN=About_the_shop']);
  assert.deepEqual(await hashes(), before);
  pass('a visual page is added beside the hand-written app; every existing file keeps its SHA-256, the project analyzes clean and its own test opens the page');

  await openWorkspace();
  await panel('Source Control');
  const added = git('status', '--porcelain', '-uall').split('\n').filter(Boolean).map((line) => line.slice(3));
  assert.ok(added.includes(page) && added.every((file) => file.startsWith('lib/vibeforge/') || file.startsWith('.vibeforge/')), added.join());
  git('add', '-A');
  git('commit', '-qm', 'Visual page');

  // The code the visual editor cannot show is all there in the Code Workspace, exactly, and stays editable.
  await panel('Explorer');
  await openFile('lib/stock_ring.dart');
  assert.equal(await evaluate(`(${editor}).getModel().getValue()`), manual['lib/stock_ring.dart'], 'the custom painter opens exactly as written');
  await evaluate(`(() => { const e = ${editor}; const m = e.getModel(); const at = m.findMatches('64.0', false, false, true, null, false)[0].range; e.setSelection(at); e.focus(); return true; })()`);
  await driver.type('72.0');
  await waitFor(`(${editor}).getModel().getValue().includes('= 72.0;')`, 'typed by hand');
  await driver.press('s', PRIMARY);
  const painter = manual['lib/stock_ring.dart'].replace('64.0', '72.0');
  for (let tries = 0; tries < 60 && await fs.readFile(path.join(project, 'lib/stock_ring.dart'), 'utf8') !== painter; tries++) await delay(200);
  assert.equal(await fs.readFile(path.join(project, 'lib/stock_ring.dart'), 'utf8'), painter, 'only the typed number changed');
  pass('a custom painter that has no visual form opens exactly as written in the Code Workspace and is edited by hand there');

  // A second visual edit after the manual one: only the page changes, and that is what gets staged.
  const kept = await hashes();
  await driver.open('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'the saved visual app');
  await gui.until((d) => d.widgets[text]?.props.text === 'About the shop', 'the saved app');
  await gui.select(text);
  await gui.fill('Text', 'Open until nine', (d) => d.widgets[text].props.text === 'Open until nine');
  await gui.writeDart(page);
  assert.deepEqual(await hashes(), kept, 'the hand edit and every other file survive the visual edit');
  const head = git('show', `HEAD:${page}`);
  const current = await fs.readFile(path.join(project, page), 'utf8');
  assert.ok(head.includes('About the shop') && current.includes('Open until nine') && !current.includes('About the shop'));
  await openWorkspace();
  await panel('Source Control');
  await click(labelled(`Stage ${page}`), `Stage ${page}`);
  await click(`${labelled(`Unstage ${page}`)}?.parentElement.querySelector('button[title=${q(page)}]')`, 'the staged page');
  await waitFor(`(monaco.editor.getDiffEditors?.() ?? []).some((d) => d.getContainerDomNode()?.getClientRects().length && d.getModel()?.original.getValue() === ${q(head)} && d.getModel()?.modified.getValue() === ${q(current)})`, 'the staged diff of the page', 30000);
  assert.equal(git('diff', '--cached', '--name-only').trim(), page, 'only the page is staged');
  assert.equal(git('diff', '--name-only', '--', 'lib', 'test').trim(), 'lib/stock_ring.dart', 'the hand edit stays a separate, unstaged change');
  await screenshot('1-staged-diff');
  assert.match(run(['analyze']), /No issues found/);
  run(['test', '--dart-define=SHOWN=Open until nine']);
  assert.deepEqual(await hashes(), kept);
  pass('the next visual edit shows as the only staged change, with the real diff against the last commit; the hand edit survives and the test sees the new text');
  if (!sdk) { console.log('not run: hot reload on this Mac (set FLUTTER_ROOT and VF_RUN_WITH)'); return; }

  // The developer opens the visual page from the hand-written app, then runs it from Run and Debug.
  const main = path.join(project, 'lib/main.dart');
  const wired = manual['lib/main.dart']
    .replace("import 'stock_ring.dart';", "import 'stock_ring.dart';\nimport 'vibeforge/app.dart';")
    .replace('runApp(const ShopApp())', 'runApp(ShopApp(about: (_) => const VibeForgeApp()))')
    .replace('const StockRing(share: .4)]', "const StockRing(share: .4), TextButton(onPressed: () => Navigator.of(context).pushNamed('/about'), child: const Text('About us'))]");
  assert.ok(wired.includes('VibeForgeApp()') && wired.includes('About us') && wired.includes('vibeforge/app.dart'));
  await fs.writeFile(main, wired);
  await fs.mkdir(path.join(project, '.fvm'));
  await fs.symlink(sdk, path.join(project, '.fvm', 'flutter_sdk'));
  git('add', 'lib', 'test');
  git('commit', '-qm', 'Open the visual page');
  const manualNow = await hashes();

  const go = async (route, ready, label) => { await evaluate(`window.next.router.push(${q(route)}), true`); await waitFor(ready, label, 120000); };
  const status = `document.querySelector('[data-debug-status]')?.dataset.debugStatus`;
  const lines = `[...document.querySelectorAll('[data-debug-line]')].map((l) => l.innerText).join('\\n')`;
  const act = async (name) => click(`document.querySelector('[data-debug-action="${name}"]:not([disabled])')`, name);
  const setValue = (css, value) => evaluate(`(() => { const e = document.querySelector(${q(css)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${q(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  await openWorkspace();
  await panel('Run and Debug');
  await click(`document.querySelector('[data-debug-kind="flutter"]')`, 'Flutter');
  await waitFor(`[...(document.querySelector('select[aria-label="Device"]')?.options ?? [])].some((o) => o.value === 'macos')`, 'the Mac as a device', 60000);
  await setValue('select[aria-label="Device"]', 'macos');
  await setValue('input[aria-label="Program"]', 'lib/main.dart');
  const consoleTab = `[...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith('Debug Console') && (() => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })())`;
  const showConsole = async () => {
    if (!(await evaluate(`!!${consoleTab}`))) await panel('Terminal');
    await waitFor(`!!${consoleTab}`, 'the bottom panel');
    await evaluate(`${consoleTab}.click()`);
    await waitFor(`!!document.querySelector('[data-debug-console]')?.getClientRects().length`, 'Debug Console');
  };
  await act('start');
  await showConsole();
  await waitFor(`${lines}.includes('The app started')`, 'the app on this Mac', 300000).catch(async (error) => { throw new Error(`${error.message}: ${(await evaluate(lines)).slice(-3000)}`); });
  await act('devtools');
  await waitFor(`!!document.querySelector('[data-debug-devtools]')`, 'DevTools address', 60000);
  const vm = await connectVm(new URL(await evaluate(`document.querySelector('[data-debug-devtools]').title`)).searchParams.get('uri'));
  const { pid } = await vm.call('getVM');
  running.push(pid);
  await vm.waitForText('2 items');
  await vm.tap('Text("About us"');
  await vm.waitForText('Open until nine');
  pass(`the hand-written app runs on this Mac from Run and Debug (process ${pid}) and opens the visual page`);

  await go('/flutter-builder', `!!document.querySelector('[role="tree"][aria-label="Widget tree"]')`, 'the Builder beside the running app');
  assert.ok(alive(pid), 'the app keeps running when the workspace is left');
  await gui.until((d) => d.widgets[text]?.props.text === 'Open until nine', 'the saved app');
  await gui.select(text);
  await gui.fill('Text', 'Closed on Sundays', (d) => d.widgets[text].props.text === 'Closed on Sundays');
  await gui.writeDart(page);
  assert.equal(git('diff', '--name-only', '--', 'lib', 'test').trim(), page, `only the page changed: ${git('diff', '--', 'lib/vibeforge/app.dart', 'lib/main.dart')}`);
  assert.match(git('diff', '--', page), /-.*Open until nine[\s\S]*\+.*Closed on Sundays/);
  assert.ok(alive(pid), 'the app keeps running while the Builder is open');
  assert.ok((await vm.texts()).includes('Open until nine'), 'the app still runs the earlier code');
  // A window that runs the app comes back to Run and Debug; otherwise to the Explorer.
  await go('/workspace', `document.body.innerText.includes('pubspec.yaml') || !!document.querySelector('[data-debug-sidebar]')`, 'workspace');
  if (!(await evaluate(`!!document.querySelector('[data-debug-sidebar]')?.getClientRects().length`))) await panel('Run and Debug');
  await waitFor(`${status} === 'running'`, 'the same debug session');
  await showConsole();
  await act('hotReload');
  await waitFor(`${lines}.includes('Hot reload finished.')`, 'hot reload', 120000);
  await vm.waitForText('Closed on Sundays');
  assert.equal((await vm.call('getVM')).pid, pid, 'the same process');
  assert.ok(!(await vm.texts()).includes('Open until nine'));
  assert.deepEqual(await hashes(), manualNow, 'every hand-written file keeps its SHA-256');
  if (process.argv[2]) await vm.screenshot(path.join(path.resolve(process.argv[2]), '2-app-after-hot-reload.png'));
  await screenshot('3-after-hot-reload');
  pass('a visual edit reaches the running app by hot reload: the open page shows the new text in the same process, and every hand-written file keeps its SHA-256');

  vm.close();
  await act('stop');
  for (let tries = 0; tries < 100 && alive(pid); tries++) await delay(200);
  assert.ok(!alive(pid), 'Stop ends the app');
  pass('Stop ends the app');
}, async () => {
  for (const pid of running) if (alive(pid)) process.kill(pid); await fs.rm(workspace, { recursive: true, force: true }); });
