// Real Flutter checks for custom types as parameters, callback and API values and for list fields: the generated app is
// analyzed and driven by widget tests against a stand-in HTTP client. Uses the local pub cache only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { shopApp } from '../src/lib/flutter-builder-typed-values.fixture.ts';

const { makeDartFormatter, makeFlutterBuilder } = createRequire(import.meta.url)('../desktop/flutter-builder.cjs');
const flutter = await fs.realpath(process.env.FLUTTER ?? spawnSync('which', ['flutter'], { encoding: 'utf8' }).stdout.trim());
const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-types-')));
const project = path.join(workspace, 'shop');
const run = (command, args, cwd = project) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed\n${`${result.stdout}\n${result.stderr}`.slice(-9000)}`);
  return result.stdout;
};
try {
  run(flutter, ['create', '--offline', '--no-pub', '--platforms=web', '--project-name', 'shop', project], workspace);
  const builder = makeFlutterBuilder({ formatter: makeDartFormatter(async () => path.join(path.dirname(flutter), 'cache', 'dart-sdk', 'bin', 'dart')) });
  const send = async (request) => { const { data, error } = await builder.handle({ projectPath: project, ...request }); if (error) throw new Error(error); return data; };
  const { document } = shopApp();
  await send({ action: 'create', document: { ...document, revision: 0 } });
  run(flutter, ['pub', 'add', '--offline', 'http', 'shared_preferences']);
  const result = await send({ action: 'generate', files: generate(document) });
  assert.deepEqual([result.conflicts, result.missingDependencies], [[], []]);
  await fs.writeFile(path.join(project, 'lib/main.dart'), entryPoint());
  await fs.writeFile(path.join(project, 'test', 'widget_test.dart'), `import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shop/vibeforge/api_calls.dart' as api;
import 'package:shop/vibeforge/app_state.dart';
import 'package:shop/vibeforge/data_types.dart';
import 'package:shop/vibeforge/pages/detail_page.dart';
import 'package:shop/vibeforge/pages/home_page.dart';
import 'package:shop/main.dart' as app;

void main() {
  test('a list field reads what fits and compares by value', () {
    final basket = Basket.fromJson(const {'orders': [{'title': 'Desk', 'status': 'lost', 'tags': ['a', 4]}, 7], 'sizes': [1, 'x', 2.5], 'steps': ['paid', 'nope'], 'shades': [4278190335]});
    expect(basket.orders, [const Order(title: 'Desk', tags: ['a'])]);
    expect(basket.sizes, [1.0, 2.5]);
    expect(basket.steps, [OrderStatus.paid]);
    expect(basket.shades, [const Color(0xFF0000FF)]);
    expect(Basket.decode(basket.encode()), basket);
    expect(Basket.decode(basket.encode()).hashCode, basket.hashCode);
    expect(Basket.fromJson(const {'orders': 'none'}), const Basket());
  });

  test('a page reads a record from its route arguments, a web address or nothing', () {
    const order = Order(title: 'Lamp', status: OrderStatus.paid, tags: ['x']);
    expect(DetailPage.fromArguments(const {'order': order, 'state': OrderStatus.shipped}).order, order);
    expect(DetailPage.fromArguments({'order': order.encode(), 'state': 'shipped'}).order, order);
    expect(DetailPage.fromArguments(const {'state': 'shipped'}).state, OrderStatus.shipped);
    expect(DetailPage.fromArguments(const {}).order.title, 'Nothing');
  });

  testWidgets('a list, a component, a page and an API call pass whole records', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final sent = <http.Request>[];
    api.apiClient = MockClient((request) async {
      sent.add(request);
      final body = jsonDecode(request.body) as Map<String, Object?>;
      return http.Response(jsonEncode({'order': {...body['order']! as Map<String, Object?>, 'status': 'paid'}}), 200);
    });
    app.main();
    await tester.pumpAndSettle();
    expect(find.byType(HomePage), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(find.text('Two lamps'), findsOneWidget);
    await tester.tap(find.text('Load'));
    await tester.pumpAndSettle();
    expect(sent.single.url.path, '/orders/paid');
    expect(jsonDecode(sent.single.url.queryParameters['order']!), {'title': 'New chair', 'status': 'draft', 'tags': ['wood']});
    expect(jsonDecode(sent.single.body), {'order': {'title': 'New chair', 'status': 'draft', 'tags': ['wood']}, 'status': 'paid', 'note': 'for paid'});
    expect(find.text('2'), findsOneWidget);
    expect(AppState.instance.basket.orders.last, const Order(title: 'New chair', status: OrderStatus.paid, tags: ['wood']));
    await tester.tap(find.text('Open').last);
    await tester.pumpAndSettle();
    expect(find.text('New chair'), findsOneWidget);
    expect(find.text('wood'), findsOneWidget);
    expect(find.text('shipped'), findsOneWidget);
    Navigator.of(tester.element(find.byType(DetailPage))).pop();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Empty'));
    await tester.pumpAndSettle();
    expect(find.text('0'), findsOneWidget);
    expect(find.text('Open'), findsNothing);
    expect(AppState.instance.basket.steps, [OrderStatus.paid]);
    final saved = (await SharedPreferences.getInstance()).getString('vibeforge.basket');
    expect(Basket.decode(saved), AppState.instance.basket);
  });
}
`);
  run(flutter, ['analyze', '--no-pub']);
  console.log('PASS the generated app has no analyzer findings');
  console.log(run(flutter, ['test', '--no-pub', 'test/widget_test.dart']).split('\n').slice(-3).join('\n'));
  console.log('PASS records, enums and lists pass through state, components, pages and an API call');
} finally {
  if (process.env.KEEP) console.log(project); else await fs.rm(workspace, { recursive: true, force: true });
}
