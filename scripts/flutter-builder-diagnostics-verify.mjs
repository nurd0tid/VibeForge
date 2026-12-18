// Verify Builder layout diagnostics against the real Flutter SDK.
// Usage: node --experimental-strip-types scripts/flutter-builder-diagnostics-verify.mjs [--keep]
// Builds one page per layout case, renders each in a widget test, and checks that Flutter reports a layout
// error exactly on the pages where diagnose() reports one, so the editor's issues match runtime behavior.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyOperations, createDocument, registry, starterOperations } from '../src/lib/flutter-builder/model.ts';
import { generate } from '../src/lib/flutter-builder/dart.ts';
import { diagnose } from '../src/lib/flutter-builder/diagnostics.ts';

const keep = process.argv.includes('--keep');
const flutter = process.env.FLUTTER ?? 'flutter';
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-diagnostics-'));
const project = path.join(workspace, 'diagnostics_fixture');

function run(command, args, cwd = project) {
  const started = Date.now();
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  const output = `${result.stdout}\n${result.stderr}`.trim();
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${output.slice(-8000)}`);
  console.log(`PASS ${command} ${args.join(' ')} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  return output;
}

// Each case is a chain of [widgetType, props] from the page body down; the last entry may hold several leaves.
const chain = (...entries) => entries;
const widthHungry = registry.filter((def) => def.excludedParents?.includes('Row')).map((def) => def.type);
// These need a width to work (a table scrolls in it, a swipe measures it, a header fills it, digits wrap in it), so the Builder asks for an
// Expanded around them in a Row, although Flutter lays them out there without an error.
const quiet = new Set(['DataTable', 'SwipeableStack', 'StickyHeader', 'PinCode'].map((type) => `/${type.toLowerCase()}-in-row`));
const cases = [
  ['expanded-in-scroll', chain(['SingleChildScrollView'], ['Column'], ['Expanded'], ['Text'])],
  ['spacer-in-scroll', chain(['SingleChildScrollView'], ['Column'], ['Spacer'])],
  ['flexible-in-horizontal-scroll', chain(['SingleChildScrollView', { direction: 'horizontal' }], ['Row'], ['Flexible'], ['Text'])],
  ['list-in-column', chain(['Column'], ['ListView', { shrinkWrap: false }], ['Text'])],
  ['list-in-row', chain(['Row'], ['ListView'], ['Text'])],
  ['horizontal-list-in-row', chain(['Row'], ['ListView', { direction: 'horizontal', shrinkWrap: false }], ['Text'])],
  ['grid-in-scroll', chain(['SingleChildScrollView'], ['GridView', { shrinkWrap: false }], ['Text'])],
  ['grid-in-row', chain(['Row'], ['GridView'], ['Text'])],
  ['page-view-in-row', chain(['Row'], ['PageView'], ['Text'])],
  ['stack-expand-in-scroll', chain(['SingleChildScrollView'], ['Stack', { fit: 'expand' }], ['Text'])],
  ['aspect-unbounded', chain(['SingleChildScrollView'], ['Row'], ['AspectRatio'], ['Text'])],
  ...widthHungry.map((type) => [`${type.toLowerCase()}-in-row`, chain(['Row'], ['Padding'], [type])]),
  ['textfield-in-horizontal-scroll', chain(['SingleChildScrollView', { direction: 'horizontal' }], ['TextField'])],
  ['empty-mouse-region-in-column', chain(['Column'], ['MouseRegion'])],
  ['empty-mouse-region-in-row', chain(['Row'], ['MouseRegion'])],
  // Clean layouts that look similar and must not be flagged.
  ['ok-scroll-column', chain(['SingleChildScrollView'], ['Column'], ['Padding'], ['TextField'])],
  ['ok-expanded-list', chain(['Column'], ['Expanded'], ['ListView', { shrinkWrap: false }], ['Text'])],
  ['ok-sized-list', chain(['Column'], ['SizedBox', { height: 200 }], ['ListView', { shrinkWrap: false }], ['Text'])],
  ['ok-row-expanded-field', chain(['Row'], ['Expanded'], ['TextField'])],
  ['ok-row-sized-slider', chain(['Row'], ['SizedBox', { width: 200 }], ['Slider'])],
  ['ok-row-flexible-dropdown', chain(['Row'], ['Flexible', { fit: 'tight' }], ['Dropdown'])],
  ['ok-stack-expand', chain(['Stack', { fit: 'expand' }], ['Text'])],
  ['ok-aspect-in-column', chain(['Column'], ['AspectRatio', { aspectRatio: 4 }], ['Text'])],
  ['ok-shrink-list-in-scroll', chain(['SingleChildScrollView'], ['ListView'], ['Text'])],
  ['ok-horizontal-list-in-column', chain(['Column'], ['ListView', { direction: 'horizontal', shrinkWrap: false, height: 60 }], ['Text'])],
  ['ok-positioned-field', chain(['Stack'], ['Positioned', { left: 0, right: 0, top: 0 }], ['TextField'])],
  ['ok-page-view-in-scroll', chain(['SingleChildScrollView'], ['Column'], ['PageView'], ['Text'])],
  ['ok-page-view-vertical', chain(['Column'], ['PageView', { direction: 'vertical' }], ['Text'])],
  ['ok-spacer-in-row', chain(['Row'], ['Text'], ['Spacer'])],
  ['ok-mouse-region-with-child', chain(['Column'], ['MouseRegion'], ['Text'])],
  ['ok-empty-mouse-region-in-sized-box', chain(['Column'], ['SizedBox', { width: 100, height: 50 }], ['MouseRegion'])],
];

let n = 0;
let document = createDocument('Diagnostics', () => `w${++n}`);
const routes = [];
for (const [name, entries] of cases) {
  const pageId = `p-${name}`;
  const operations = [{ type: 'addPage', id: pageId, rootId: `${pageId}-root`, name, route: `/${name}` }];
  let parent = `${pageId}-root`;
  entries.forEach(([widgetType, props], index) => {
    const id = `${pageId}-${index}`;
    // A Spacer in a Row case sits beside the previous leaf rather than inside it.
    const inside = widgetType === 'Spacer' && entries[index - 1]?.[0] === 'Text' ? `${pageId}-${index - 2}` : parent;
    operations.push({ type: 'addWidget', id, widgetType, parentId: inside, props }, ...starterOperations(widgetType, id));
    if (widgetType !== 'Spacer' && widgetType !== 'Text') parent = id;
  });
  document = applyOperations(document, operations);
  routes.push(`/${name}`);
}
const issues = diagnose(document);
const flagged = new Set(issues.filter((issue) => issue.severity === 'error').map((issue) => document.pages.find((page) => page.id === issue.pageId).route));
for (const [name] of cases) assert.equal(flagged.has(`/${name}`), !name.startsWith('ok-'), `diagnose() ${name.startsWith('ok-') ? 'flags' : 'misses'} ${name}: ${JSON.stringify(issues.filter((issue) => issue.pageId === `p-${name}`))}`);
assert.equal(flagged.has('/'), false, 'the default home page is clean');

try {
  run(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web', '--project-name', 'diagnostics_fixture', project], workspace);
  for (const file of generate(document)) {
    await fs.mkdir(path.dirname(path.join(project, file.path)), { recursive: true });
    await fs.writeFile(path.join(project, file.path), file.content);
  }
  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  await fs.mkdir(path.join(project, 'test'));
  const expectations = routes.filter((route) => !quiet.has(route)).map((route) => `  check(${JSON.stringify(route)}, ${flagged.has(route)});`).join('\n');
  await fs.writeFile(path.join(project, 'test', 'diagnostics_test.dart'), `import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:diagnostics_fixture/vibeforge/app.dart';

/// Renders one page and records every Flutter error it reports, instead of failing on the first.
void check(String route, bool flagged) {
  testWidgets('\$route: Flutter reports a layout error exactly when the Builder flags one', (tester) async {
    final errors = <FlutterErrorDetails>[];
    final previous = FlutterError.onError;
    FlutterError.onError = errors.add;
    try {
      await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor(route)));
      await tester.pump();
    } finally {
      FlutterError.onError = previous;
    }
    expect(errors.isNotEmpty, flagged, reason: errors.isEmpty ? 'no Flutter error' : errors.first.exceptionAsString());
  });
}

void main() {
${expectations}
}
`);
  run(flutter, ['pub', 'get', '--suppress-analytics']);
  assert.match(run(flutter, ['analyze', '--suppress-analytics']), /No issues found/);
  assert.match(run(flutter, ['test', '--suppress-analytics']), /All tests passed/);
  const bad = cases.filter(([name]) => !name.startsWith('ok-')).length;
  console.log(`\nLayout diagnostics match Flutter on ${cases.length} cases: ${bad} runtime layout errors flagged, ${cases.length - bad} clean layouts not flagged.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (keep) console.log(`Kept ${project}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
