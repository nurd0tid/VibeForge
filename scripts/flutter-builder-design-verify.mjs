// Real Flutter checks for converted design frames whose sizing rules differ from Flutter's: the page is analyzed and
// laid out at several widths and text sizes without a layout error. Uses the local pub cache only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { convertFrame } from '../src/lib/flutter-builder/from-design.ts';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { heldDesign, sizingDesign } from '../src/lib/flutter-builder-design-sizing.fixture.ts';

const flutter = await fs.realpath(process.env.FLUTTER ?? spawnSync('which', ['flutter'], { encoding: 'utf8' }).stdout.trim());
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-design-')));
const project = path.join(workspace, 'sizes');
const run = (command, args, cwd = project) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed\n${`${result.stdout}\n${result.stderr}`.slice(-9000)}`);
  return result.stdout;
};
try {
  run(flutter, ['create', '--offline', '--no-pub', '--platforms=web', '--project-name', 'sizes', project], workspace);
  let next = 0;
  const newId = () => `w${++next}`;
  let document = createDocument('Sizes', newId);
  const ids = {};
  for (const [nodes, route, layout] of [[sizingDesign(), '/flow', 'responsive'], [heldDesign(), '/held', 'fixed']]) {
    const before = new Set(Object.keys(document.widgets));
    document = applyOperations(document, convertFrame({ nodes, frameId: nodes[0].id }, { route, assets: new Map(), newId, choices: { layout } }).operations);
    for (const [id, widget] of Object.entries(document.widgets)) if (!before.has(id) && widget.name) ids[widget.name] = id;
  }
  for (const file of generate(document)) {
    await fs.mkdir(path.dirname(path.join(project, file.path)), { recursive: true });
    await fs.writeFile(path.join(project, file.path), file.content);
  }
  await fs.writeFile(path.join(project, 'lib/main.dart'), entryPoint());
  const key = (name) => { assert.ok(ids[name], name); return `find.byKey(const ValueKey('vf:${ids[name]}'))`; };
  await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sizes/vibeforge/pages/held_page.dart';
import 'package:sizes/vibeforge/pages/screen_page.dart';

Future<void> show(WidgetTester tester, Widget page, Size size, [double scale = 1]) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = size;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(key: UniqueKey(), home: MediaQuery(data: MediaQueryData(size: size, textScaler: TextScaler.linear(scale)), child: page)));
  await tester.pump();
}

void main() {
  testWidgets('a filling child of a content-sized frame lays out in a scroll view', (tester) async {
    for (final size in const [Size(320, 568), Size(375, 812), Size(430, 932), Size(900, 700)]) {
      for (final scale in const [1.0, 1.3]) {
        await show(tester, const ScreenPage(), size, scale);
        expect(tester.takeException(), isNull, reason: '$size at $scale');
        expect(tester.getSize(${key('Filler')}).height, 90);
      }
    }
    await show(tester, const ScreenPage(), const Size(900, 700));
    expect(tester.getSize(${key('Filler')}).width, 820);
    expect(tester.getSize(${key('Chip')}).width, 150);
  });

  // The test font draws every letter as wide as it is high, far wider than the design's font.
  testWidgets('text as wide as its words stays on one line in a wider font', (tester) async {
    await show(tester, const ScreenPage(), const Size(375, 812));
    expect(tester.getSize(find.text('My orders')).height, 24);
  });

  testWidgets('layers hold to the edges their constraints name', (tester) async {
    await show(tester, const HeldPage(), const Size(300, 200));
${['Far', 'Both', 'Middle', 'Corner'].map((name) => `    final ${name.toLowerCase()} = tester.getRect(${key(name)});`).join('\n')}
    await show(tester, const HeldPage(), const Size(400, 300));
    expect(tester.takeException(), isNull);
    expect(tester.getRect(${key('Corner')}), corner);
    expect(tester.getRect(${key('Far')}), far.shift(const Offset(100, 100)));
    expect(tester.getRect(${key('Middle')}), middle.shift(const Offset(50, 0)));
    expect(tester.getRect(${key('Both')}), Rect.fromLTRB(both.left, both.top, both.right + 100, both.bottom + 100));
  });
}
`);
  run(flutter, ['pub', 'get', '--offline']);
  run(flutter, ['analyze', '--no-pub']);
  console.log('PASS the converted pages have no analyzer findings');
  console.log(run(flutter, ['test', '--no-pub']).trim().split('\n').slice(-1)[0]);
  console.log('PASS filling children, held edges and free text widths lay out in real Flutter');
} finally {
  await fs.rm(workspace, { recursive: true, force: true });
}
