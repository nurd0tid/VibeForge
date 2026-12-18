// Verify Flutter Builder API calls with the real Flutter SDK against a local HTTP fixture.
// Usage: node scripts/flutter-builder-api-verify.mjs [--keep]
// Creates a disposable Flutter app, checks that generation waits for the http package, adds it with
// `flutter pub add` through the desktop adapter, then runs flutter analyze, dart format and widget tests
// that send real requests: a grouped GET with path, query and header variables, a JSON POST, a 404 and an unreachable host.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';

const require = createRequire(import.meta.url);
const { makeFlutterBuilder, makeDartFormatter, makePubAdd } = require('../desktop/flutter-builder.cjs');
const keep = process.argv.includes('--keep');
const flutter = process.env.FLUTTER ?? 'flutter';
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-builder-api-'));
const project = path.join(workspace, 'api_fixture');

// The event loop must stay free while Flutter runs, because the fixture server answers its requests.
function run(command, args, cwd = project) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: 'true' } });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (status) => {
      if (status !== 0) reject(new Error(`${command} ${args.join(' ')} failed (${status})\n${output.slice(-6000)}`));
      else {
        console.log(`PASS ${command} ${args.join(' ')} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
        resolve(output);
      }
    });
  });
}

const requests = [];
// Paged feed: 12 posts in pages of `size`; the first request for page 1 with size 4 fails once, to exercise Retry.
let feedFailed = false;
// The third first-page request for size 4 (the Feed's first pull to refresh) fails, to show a failed refresh keeps the items.
let firstPages = 0;
const cursorChunks = { '': [['c1', 'c2', 'c3'], 'k3'], k3: [['c4', 'c5'], 'k5'], k5: [[], ''] };
const server = http.createServer((request, response) => {
  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    requests.push({ method: request.method, url: request.url, headers: request.headers, body });
    const json = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    const url = new URL(request.url, 'http://fixture');
    if (request.method === 'GET' && url.pathname === '/api/feed') {
      const [page, size] = ['page', 'size'].map((name) => Number(url.searchParams.get(name)));
      if (page === 1 && size === 4 && !feedFailed) { feedFailed = true; json(500, { error: 'try again' }); return; }
      if (page === 0 && size === 4 && ++firstPages === 3) { json(503, { error: 'busy' }); return; }
      json(200, { posts: Array.from({ length: Math.max(0, Math.min(size, 12 - page * size)) }, (_, index) => ({ title: `Post ${page * size + index}` })) });
    } else if (request.method === 'GET' && url.pathname === '/api/cursor') {
      const [names, next] = cursorChunks[url.searchParams.get('after') ?? ''] ?? [[], ''];
      json(200, { items: names.map((name) => ({ name })), next });
    } else if (request.method === 'GET' && request.url.startsWith('/api/users?')) {
      json(200, { data: { users: [{ name: 'Zoë Ålund', age: 41 }, { name: 'Bo', age: 7.0 }, { nickname: 'no name' }] } });
    } else if (request.method === 'GET' && request.url.startsWith('/api/users/')) {
      json(200, { data: { name: 'Zoë Ålund', age: 41, score: 7.5, 'is admin': true, tags: ['gold', 'early'] } });
    } else if (request.method === 'POST' && request.url === '/orders') {
      json(201, { id: 1042, echo: JSON.parse(body) });
    } else json(404, { error: 'not found' });
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  await run(flutter, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.fixture', '--platforms', 'web', '--project-name', 'api_fixture', project], workspace);

  let id = 0;
  let document = createDocument('API fixture', () => `w${++id}`);
  const home = document.pages[0];
  const column = document.widgets[home.rootId].children[0];
  const show = (name, type, initial) => ({ name, type, initial });
  document = applyOperations(document, [
    { type: 'setApiGroup', group: { id: 'shop', name: 'Shop API', baseUrl: `${origin}/api/`, headers: [{ name: 'X-App', value: 'vibeforge' }, { name: 'Accept', value: 'text/plain' }] } },
    { type: 'setApiCall', call: {
      id: 'get-user', name: 'Get user', group: 'shop', method: 'GET', url: '/users/[userId]',
      headers: [{ name: 'Authorization', value: 'Bearer [token]' }, { name: 'Accept', value: 'application/json' }],
      params: [{ name: 'verbose', value: '[verbose]' }, { name: 'tag', value: 'a&b' }], body: '',
      variables: [show('userId', 'String', 'u 1/2'), show('verbose', 'bool', false), show('token', 'String', 'secret')],
      paths: [
        { name: 'userName', path: '$.data.name', type: 'String' },
        { name: 'age', path: '$.data.age', type: 'int' },
        { name: 'score', path: '$.data.score', type: 'double' },
        { name: 'admin', path: "$['data']['is admin']", type: 'bool' },
        { name: 'firstTag', path: '$.data.tags[0]', type: 'String' },
        { name: 'missing', path: '$.data.tags[9]', type: 'String' },
      ],
    } },
    { type: 'setApiCall', call: {
      id: 'create-order', name: 'Create order', method: 'POST', url: `${origin}/orders`, headers: [], params: [],
      body: '{"item": <item>, "qty": <qty>, "note": "said \\"<item>\\" x<qty>", "gift": <gift>}',
      variables: [show('item', 'String', ''), show('qty', 'int', 1), show('gift', 'bool', false)],
      paths: [{ name: 'orderId', path: '$.id', type: 'int' }, { name: 'echoNote', path: '$.echo.note', type: 'String' }],
    } },
    { type: 'setApiCall', call: { id: 'broken', name: 'Broken', group: 'shop', method: 'DELETE', url: '/nothing', headers: [], params: [], body: '', variables: [], paths: [] } },
    { type: 'setApiCall', call: { id: 'offline', name: 'Offline', method: 'GET', url: 'http://127.0.0.1:9/down', headers: [], params: [], body: '', variables: [], paths: [] } },
    { type: 'setApiCall', call: {
      id: 'list-users', name: 'List users', group: 'shop', method: 'GET', url: '/users', headers: [], params: [{ name: 'q', value: '[q]' }], body: '',
      variables: [show('q', 'String', '')], paths: [{ name: 'users', path: '$.data.users', type: 'List' }],
    } },
    { type: 'setApiCall', call: { id: 'broken-list', name: 'Broken list', group: 'shop', method: 'GET', url: '/nothing', headers: [], params: [], body: '', variables: [], paths: [{ name: 'items', path: '$.items', type: 'List' }] } },
    // Repeated children: a List view shows one Row per user; a Column whose request fails shows none.
    { type: 'addPage', id: 'people', rootId: 'people-root', name: 'People', route: '/people' },
    { type: 'addWidget', id: 'people-col', widgetType: 'Column', parentId: 'people-root' },
    { type: 'addWidget', id: 'people-list', widgetType: 'ListView', parentId: 'people-col', props: { shrinkWrap: true, spacing: 4 } },
    { type: 'addWidget', id: 'person-row', widgetType: 'Row', parentId: 'people-list' },
    { type: 'addWidget', id: 'person-name', widgetType: 'Text', parentId: 'person-row' },
    { type: 'addWidget', id: 'person-age', widgetType: 'Text', parentId: 'person-row' },
    { type: 'setQuery', id: 'people-list', query: { call: 'list-users', args: { q: { literal: 'all people' } }, path: 'users', item: 'person', refresh: true } },
    { type: 'setItemBinding', id: 'person-name', prop: 'text', binding: { item: 'person', path: '$.name', type: 'String' } },
    { type: 'setItemBinding', id: 'person-age', prop: 'text', binding: { item: 'person', path: "$['age']", type: 'int' } },
    // A component in the repeated row takes an item field and keeps its own state per item; a button there reads the item.
    { type: 'addComponent', id: 'cmp-tag', rootId: 'tag-root', name: 'PersonTag', widgetType: 'Column' },
    { type: 'updateProps', id: 'tag-root', props: { mainAxisSize: 'min' } },
    { type: 'addVariable', scope: 'param', pageId: 'cmp-tag', variable: { name: 'label', type: 'String', initial: 'nobody' } },
    { type: 'addVariable', scope: 'page', pageId: 'cmp-tag', variable: { name: 'liked', type: 'bool', initial: false } },
    { type: 'addWidget', id: 'tag-label', widgetType: 'Text', parentId: 'tag-root' },
    { type: 'setBinding', id: 'tag-label', prop: 'text', ref: { scope: 'param', name: 'label' } },
    { type: 'addWidget', id: 'tag-liked', widgetType: 'Text', parentId: 'tag-root' },
    { type: 'setBinding', id: 'tag-liked', prop: 'text', ref: { scope: 'page', name: 'liked' } },
    { type: 'addWidget', id: 'tag-like', widgetType: 'Button', parentId: 'tag-root', props: { label: 'Tag like', variant: 'text' } },
    { type: 'setActions', id: 'tag-like', trigger: 'onTap', actions: [{ type: 'updateState', target: { scope: 'page', name: 'liked' }, operation: 'toggle' }] },
    { type: 'addWidget', id: 'person-tag', widgetType: 'ComponentInstance', parentId: 'person-row', props: { component: 'cmp-tag' } },
    { type: 'setComponentArg', id: 'person-tag', param: 'label', value: { item: 'person', path: '$.name', type: 'String' } },
    { type: 'addWidget', id: 'person-say', widgetType: 'Button', parentId: 'person-row', props: { label: 'Say', variant: 'text' } },
    { type: 'setActions', id: 'person-say', trigger: 'onTap', actions: [{ type: 'snackBar', message: { item: 'person', path: '$.name', type: 'String' } }] },
    { type: 'addWidget', id: 'empty-col', widgetType: 'Column', parentId: 'people-col' },
    { type: 'addWidget', id: 'empty-item', widgetType: 'Text', parentId: 'empty-col', props: { text: 'never shown' } },
    { type: 'setQuery', id: 'empty-col', query: { call: 'broken-list', args: {}, path: 'items', item: 'thing' } },
    // Infinite scroll: a List view pages through the feed with Next page index and Number of loaded items; a Page view
    // loads more as it reaches its end; a Grid view follows a cursor from the last response.
    { type: 'setApiCall', call: {
      id: 'feed', name: 'Feed', group: 'shop', method: 'GET', url: '/feed', headers: [], params: [{ name: 'page', value: '[page]' }, { name: 'size', value: '[size]' }, { name: 'loaded', value: '[loaded]' }], body: '',
      variables: [show('page', 'int', 99), show('size', 'int', 4), show('loaded', 'int', -1)], paths: [{ name: 'posts', path: '$.posts', type: 'List' }],
    } },
    { type: 'setApiCall', call: {
      id: 'cursor', name: 'Cursor list', group: 'shop', method: 'GET', url: '/cursor', headers: [], params: [{ name: 'after', value: '[after]' }], body: '',
      variables: [show('after', 'String', 'unset')], paths: [{ name: 'items', path: '$.items', type: 'List' }, { name: 'next', path: '$.next', type: 'String' }],
    } },
    { type: 'addPage', id: 'feed', rootId: 'feed-root', name: 'Feed', route: '/feed' },
    { type: 'addWidget', id: 'feed-col', widgetType: 'Column', parentId: 'feed-root' },
    { type: 'addWidget', id: 'feed-expanded', widgetType: 'Expanded', parentId: 'feed-col' },
    { type: 'addWidget', id: 'feed-list', widgetType: 'ListView', parentId: 'feed-expanded', props: { shrinkWrap: false, spacing: 2 } },
    { type: 'addWidget', id: 'feed-title', widgetType: 'Text', parentId: 'feed-list' },
    { type: 'setQuery', id: 'feed-list', query: { call: 'feed', args: {}, path: 'posts', item: 'post', infinite: true, refresh: true, paging: { page: 'nextPageIndex', loaded: 'loadedItems' } } },
    { type: 'setItemBinding', id: 'feed-title', prop: 'text', binding: { item: 'post', path: '$.title', type: 'String' } },
    { type: 'addPage', id: 'slides', rootId: 'slides-root', name: 'Slides', route: '/slides' },
    { type: 'addWidget', id: 'slides-col', widgetType: 'Column', parentId: 'slides-root' },
    { type: 'addWidget', id: 'slides-pages', widgetType: 'PageView', parentId: 'slides-col', props: { height: 200 } },
    { type: 'addWidget', id: 'slides-title', widgetType: 'Text', parentId: 'slides-pages' },
    { type: 'setQuery', id: 'slides-pages', query: { call: 'feed', args: { size: { literal: 2 } }, path: 'posts', item: 'post', infinite: true, paging: { page: 'nextPageIndex' } } },
    { type: 'setItemBinding', id: 'slides-title', prop: 'text', binding: { item: 'post', path: '$.title', type: 'String' } },
    { type: 'addPage', id: 'cursor-page', rootId: 'cursor-root', name: 'Cursor', route: '/cursor' },
    { type: 'addWidget', id: 'cursor-col', widgetType: 'Column', parentId: 'cursor-root' },
    { type: 'addWidget', id: 'cursor-grid', widgetType: 'GridView', parentId: 'cursor-col', props: { crossAxisCount: 2, childAspectRatio: 4 } },
    { type: 'addWidget', id: 'cursor-name', widgetType: 'Text', parentId: 'cursor-grid' },
    { type: 'setQuery', id: 'cursor-grid', query: { call: 'cursor', args: {}, path: 'items', item: 'entry', infinite: true, paging: { after: { lastResponse: 'next' } } } },
    { type: 'setItemBinding', id: 'cursor-name', prop: 'text', binding: { item: 'entry', path: '$.name', type: 'String' } },
    // A Page view with one page per user from the same list; Last moves to the end of the loaded pages.
    { type: 'addPage', id: 'gallery', rootId: 'gallery-root', name: 'Gallery', route: '/gallery' },
    { type: 'addWidget', id: 'gallery-col', widgetType: 'Column', parentId: 'gallery-root' },
    { type: 'addVariable', scope: 'page', pageId: 'gallery', variable: show('at', 'int', -1) },
    { type: 'addWidget', id: 'gallery-pages', widgetType: 'PageView', parentId: 'gallery-col', props: { height: 200 } },
    { type: 'addWidget', id: 'gallery-name', widgetType: 'Text', parentId: 'gallery-pages' },
    { type: 'setQuery', id: 'gallery-pages', query: { call: 'list-users', args: {}, path: 'users', item: 'person' } },
    { type: 'setItemBinding', id: 'gallery-name', prop: 'text', binding: { item: 'person', path: '$.name', type: 'String' } },
    { type: 'setActions', id: 'gallery-pages', trigger: 'onChanged', actions: [{ type: 'updateState', target: { scope: 'page', name: 'at' }, operation: 'set', value: { widget: 'gallery-pages' } }] },
    { type: 'addWidget', id: 'gallery-at', widgetType: 'Text', parentId: 'gallery-col' },
    { type: 'setBinding', id: 'gallery-at', prop: 'text', ref: { scope: 'page', name: 'at' } },
    { type: 'addWidget', id: 'gallery-last', widgetType: 'Button', parentId: 'gallery-col', props: { label: 'Last person' } },
    { type: 'setActions', id: 'gallery-last', trigger: 'onTap', actions: [{ type: 'controlPageView', widget: 'gallery-pages', operation: 'last' }] },
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: show('who', 'String', 'nobody') },
    { type: 'addVariable', scope: 'page', pageId: home.id, variable: show('years', 'int', 0) },
    { type: 'addWidget', id: 'user-id', widgetType: 'TextField', parentId: column, props: { label: 'User', initialValue: 'u 1/2' } },
    { type: 'addWidget', id: 'who', widgetType: 'Text', parentId: column },
    { type: 'setBinding', id: 'who', prop: 'text', ref: { scope: 'page', name: 'who' } },
    { type: 'addWidget', id: 'years', widgetType: 'Text', parentId: column },
    { type: 'setBinding', id: 'years', prop: 'text', ref: { scope: 'page', name: 'years' } },
    { type: 'addWidget', id: 'load', widgetType: 'Button', parentId: column, props: { label: 'Load' } },
    { type: 'setActions', id: 'load', trigger: 'onTap', actions: [
      { type: 'apiCall', call: 'get-user', args: { userId: { widget: 'user-id' }, verbose: { literal: true } }, output: 'user' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'user', field: 'succeeded' }, op: '==', right: { literal: true } }, { left: { output: 'user', field: 'admin' }, op: '==', right: { literal: true } }] },
        then: [
          { type: 'updateState', target: { scope: 'page', name: 'who' }, operation: 'set', value: { output: 'user', field: 'userName' } },
          { type: 'updateState', target: { scope: 'page', name: 'years' }, operation: 'set', value: { output: 'user', field: 'age' } },
          { type: 'snackBar', message: { output: 'user', field: 'firstTag' } },
          { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'user', field: 'missing' }, op: 'isEmpty' }, { left: { output: 'user', field: 'score' }, op: '>', right: { literal: 7 } }] },
            then: [{ type: 'snackBar', message: { literal: 'typed paths ok' } }], else: [] },
        ],
        else: [{ type: 'snackBar', message: { literal: 'load failed' } }] },
    ] },
    { type: 'addWidget', id: 'order', widgetType: 'Button', parentId: column, props: { label: 'Order' } },
    { type: 'setActions', id: 'order', trigger: 'onTap', actions: [
      { type: 'apiCall', call: 'create-order', args: { item: { literal: 'Tea "green" $1' }, qty: { variable: { scope: 'page', name: 'years' } }, gift: { literal: true } }, output: 'placed' },
      { type: 'snackBar', message: { output: 'placed', field: 'orderId' } },
    ] },
    { type: 'addWidget', id: 'fail', widgetType: 'Button', parentId: column, props: { label: 'Fail' } },
    { type: 'setActions', id: 'fail', trigger: 'onTap', actions: [
      { type: 'apiCall', call: 'broken', args: {}, output: 'gone' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'gone', field: 'succeeded' }, op: '==', right: { literal: false } }] },
        then: [{ type: 'alertDialog', title: { literal: 'Request failed' }, message: { output: 'gone', field: 'statusCode' }, dismiss: 'OK' }], else: [] },
      { type: 'apiCall', call: 'offline', args: {}, output: 'down' },
      { type: 'snackBar', message: { output: 'down', field: 'statusCode' } },
    ] },
  ]);

  const dart = (await run('which', ['dart'], workspace)).trim();
  const builder = makeFlutterBuilder({
    formatter: makeDartFormatter(async () => dart),
    pubAdd: makePubAdd(async () => ({ executable: (await run('which', [flutter], workspace)).trim(), prefix: [] })),
  });
  const files = generate(document);
  assert.ok(files.some((file) => file.path === 'lib/vibeforge/api_calls.dart'));
  const blocked = await builder.handle({ action: 'generate', projectPath: project, files });
  assert.deepEqual(blocked.data?.missingDependencies, ['http'], blocked.error);
  assert.deepEqual(blocked.data.written, [], 'nothing is written while http is missing');
  const added = await builder.handle({ action: 'addDependency', projectPath: project, name: 'http' });
  assert.equal(added.data?.added, true, added.error);
  assert.match(await fs.readFile(path.join(project, 'pubspec.yaml'), 'utf8'), /^ {2}http: /m);
  const result = await builder.handle({ action: 'generate', projectPath: project, files });
  assert.ok('data' in result, result.error);
  assert.equal(result.data.written.length, 10);
  assert.ok((await builder.handle({ action: 'useEntry', projectPath: project, content: entryPoint() })).data);

  await fs.rm(path.join(project, 'test'), { recursive: true, force: true });
  await fs.mkdir(path.join(project, 'test'));
  await fs.writeFile(path.join(project, 'test', 'api_test.dart'), `import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:api_fixture/vibeforge/api_calls.dart';
import 'package:api_fixture/vibeforge/app.dart';

/// Tap, then let the real request finish outside the fake clock.
Future<void> tapAndWait(WidgetTester tester, String id) async {
  await tester.runAsync(() async {
    await tester.tap(find.byKey(ValueKey('vf:\$id')));
    await Future<void>.delayed(const Duration(milliseconds: 800));
  });
  await tester.pump();
  await tester.pump();
}

void main() {
  // The test binding answers every request with 400; these tests talk to the local fixture server.
  setUpAll(() => HttpOverrides.global = null);

  testWidgets('a grouped GET fills page state from typed JSON paths', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.text('nobody'), findsOneWidget);
    await tapAndWait(tester, 'load');
    expect(find.text('Zoë Ålund'), findsOneWidget, reason: 'UTF-8 text survives');
    expect(find.text('41'), findsOneWidget);
    expect(find.text('gold'), findsOneWidget);
    ScaffoldMessenger.of(tester.element(find.text('gold'))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    expect(find.text('typed paths ok'), findsOneWidget, reason: 'a missing path reads as empty and a double compares');
  });

  testWidgets('a POST sends a JSON body built from variables', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tapAndWait(tester, 'load');
    ScaffoldMessenger.of(tester.element(find.text('41'))).clearSnackBars();
    await tester.pumpAndSettle();
    await tapAndWait(tester, 'order');
    expect(find.text('1042'), findsOneWidget);
  });

  testWidgets('a 404 takes the failure branch and an unreachable host reports -1', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tapAndWait(tester, 'fail');
    expect(find.text('Request failed'), findsOneWidget);
    expect(find.text('404'), findsOneWidget);
    await tester.runAsync(() async {
      await tester.tap(find.text('OK'));
      await Future<void>.delayed(const Duration(milliseconds: 1500));
    });
    await tester.pump();
    await tester.pump();
    expect(find.text('-1'), findsOneWidget);
  });

  // Let real time pass so requests made inside the fake clock finish, until done holds.
  Future<void> settleRequests(WidgetTester tester, bool Function() done) async {
    for (var step = 0; step < 200 && !done(); step++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
    }
  }

  // Back-to-back requests leave a pooled connection whose 15 s idle timer runs on the test's fake clock.
  Future<void> idleConnections(WidgetTester tester) => tester.pump(const Duration(seconds: 16));

  testWidgets('infinite scroll pages a List view, retries a failed page and stops at an empty one', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/feed')));
    await settleRequests(tester, () => find.text('Retry').evaluate().isNotEmpty);
    // Page 0 fits on screen, so page 1 loads at once and fails; Retry stands in for the progress indicator.
    expect(find.text('Post 3'), findsOneWidget);
    expect(find.text('Post 4'), findsNothing);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await tester.tap(find.text('Retry'));
    await tester.pump();
    await settleRequests(tester, () => find.byType(CircularProgressIndicator).evaluate().isEmpty && find.text('Retry').evaluate().isEmpty);
    await tester.scrollUntilVisible(find.text('Post 11'), 100);
    expect(find.text('Post 11'), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:feed-title:11')), findsOneWidget);
    await tester.drag(find.byType(ListView), const Offset(0, -2000));
    await tester.pumpAndSettle();
    expect(find.byType(CircularProgressIndicator), findsNothing, reason: 'an empty page ends the list');
    await idleConnections(tester);
  });

  Future<void> pullToRefresh(WidgetTester tester, Finder from) async {
    await tester.fling(from, const Offset(0, 300), 1000);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
  }

  testWidgets('pull to refresh reloads an infinite list from its first page, and a failed refresh keeps the items', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/feed')));
    await settleRequests(tester, () => find.text('Post 11').evaluate().isNotEmpty);
    await tester.pumpAndSettle();
    await pullToRefresh(tester, find.text('Post 0'));
    await settleRequests(tester, () => find.text('Could not refresh').evaluate().isNotEmpty);
    expect(find.text('Could not refresh'), findsOneWidget);
    expect(find.text('Post 11'), findsOneWidget, reason: 'a failed refresh keeps the loaded items');
    // The snack bar's timer starts once it has shown; let it run out.
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.text('Could not refresh'), findsNothing);
    await pullToRefresh(tester, find.text('Post 0'));
    expect(find.byType(RefreshProgressIndicator), findsOneWidget, reason: 'the second pull starts a refresh');
    await settleRequests(tester, () => find.byType(RefreshProgressIndicator).evaluate().isEmpty);
    await settleRequests(tester, () => find.text('Post 11').evaluate().isNotEmpty && find.byType(CircularProgressIndicator).evaluate().isEmpty);
    await tester.pumpAndSettle();
    for (var post = 0; post < 12; post++) {
      expect(find.text('Post $post'), findsOneWidget, reason: 'refreshed pages replace the items without duplicates');
    }
    await idleConnections(tester);
  });

  testWidgets('pull to refresh reloads a list that loads once', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/people')));
    await settleRequests(tester, () => find.byType(CircularProgressIndicator).evaluate().isEmpty);
    expect(find.text('Bo'), findsNWidgets(2));
    await pullToRefresh(tester, find.byKey(const ValueKey('vf:person-row:0')));
    await settleRequests(tester, () => find.byType(RefreshProgressIndicator).evaluate().isEmpty);
    await tester.pumpAndSettle();
    expect(find.text('Bo'), findsNWidgets(2));
    expect(find.byKey(const ValueKey('vf:person-row:2')), findsOneWidget);
    await idleConnections(tester);
  });

  testWidgets('infinite scroll in a Page view loads the next page when the user reaches its end', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/slides')));
    await settleRequests(tester, () => find.text('Post 0').evaluate().isNotEmpty);
    expect(find.byType(AnimatedContainer), findsNWidgets(2), reason: 'dots for the loaded pages only');
    await tester.fling(find.text('Post 0'), const Offset(-400, 0), 1000);
    await tester.pumpAndSettle();
    await tester.fling(find.text('Post 1'), const Offset(-400, 0), 1000);
    await tester.pump();
    await settleRequests(tester, () => find.byType(CircularProgressIndicator).evaluate().isEmpty);
    await tester.pumpAndSettle();
    expect(find.text('Post 2'), findsOneWidget);
    expect(find.byType(AnimatedContainer), findsNWidgets(4));
    await idleConnections(tester);
  });

  testWidgets('infinite scroll in a Grid view follows the cursor of the last response', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/cursor')));
    await settleRequests(tester, () => find.text('c5').evaluate().isNotEmpty && find.byType(CircularProgressIndicator).evaluate().isEmpty);
    for (final name in ['c1', 'c2', 'c3', 'c4', 'c5']) {
      expect(find.text(name), findsOneWidget);
    }
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await idleConnections(tester);
  });

  testWidgets('a Page view shows one page per item of an API list and moves to the last loaded page', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/gallery')));
    for (var step = 0; step < 100 && find.byType(CircularProgressIndicator).evaluate().isNotEmpty; step++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
    }
    expect(find.text('Zoë Ålund'), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:gallery-name:0')), findsOneWidget);
    expect(find.byType(AnimatedContainer), findsNWidgets(3), reason: 'one indicator dot per loaded item');
    await tester.fling(find.text('Zoë Ålund'), const Offset(-400, 0), 1000);
    await tester.pumpAndSettle();
    expect(find.text('Bo'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    await tester.tap(find.text('Last person'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('vf:gallery-name:2')), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    await idleConnections(tester);
  });

  testWidgets('a List view repeats its child for each item of an API list', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/people')));
    expect(find.byType(CircularProgressIndicator), findsNWidgets(2), reason: 'both lists show progress while loading');
    // The requests started inside the fake clock, so let real time pass between pumps until both finish.
    for (var step = 0; step < 100 && find.byType(CircularProgressIndicator).evaluate().isNotEmpty; step++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
    }
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.byKey(const ValueKey('vf:person-row:0')), findsOneWidget);
    expect(find.byKey(const ValueKey('vf:person-row:2')), findsOneWidget);
    expect(find.text('Zoë Ålund'), findsNWidgets(2), reason: 'the row text and the component instance both read the name');
    expect(find.text('41'), findsOneWidget);
    expect(find.text('Bo'), findsNWidgets(2));
    final row0 = find.byKey(const ValueKey('vf:person-row:0'));
    final row1 = find.byKey(const ValueKey('vf:person-row:1'));
    expect(find.descendant(of: find.descendant(of: row0, matching: find.byKey(const ValueKey('vf:person-tag'))), matching: find.text('Zoë Ålund')), findsOneWidget);
    expect(find.descendant(of: find.descendant(of: find.byKey(const ValueKey('vf:person-row:2')), matching: find.byKey(const ValueKey('vf:person-tag'))), matching: find.text('')), findsOneWidget, reason: 'a missing item field passes the type default');
    // Each repeated instance keeps its own component state.
    await tester.tap(find.descendant(of: row0, matching: find.text('Tag like')));
    await tester.pump();
    expect(find.descendant(of: row0, matching: find.text('true')), findsOneWidget);
    expect(find.descendant(of: row1, matching: find.text('false')), findsOneWidget);
    // An action inside the repeated row reads that row's item.
    await tester.tap(find.descendant(of: row1, matching: find.text('Say')));
    await tester.pump();
    expect(find.text('Bo'), findsNWidgets(3), reason: 'the snack bar shows the name of the tapped row');
    expect(find.text('7'), findsOneWidget, reason: 'a whole double reads as an int');
    expect(find.text('0'), findsOneWidget, reason: 'a missing field reads as the type default');
    final gap = tester.getTopLeft(find.byKey(const ValueKey('vf:person-row:1'))).dy - tester.getBottomLeft(find.byKey(const ValueKey('vf:person-row:0'))).dy;
    expect(gap, 4, reason: 'the list spacing separates repeated items');
    expect(find.text('never shown'), findsNothing, reason: 'a failed request shows no items');
    await idleConnections(tester);
    // The HTTP client's idle-connection timer was created inside the fake clock; let it expire.
    await tester.pump(const Duration(seconds: 31));
  });

  test('JSON helpers read paths and cast types', () {
    final json = {'a': [1, 2.0, 'x', true, 2.5]};
    expect(jsonInt(jsonAt(json, const <Object>['a', 1])), 2);
    expect(jsonInt(jsonAt(json, const <Object>['a', 4])), isNull);
    expect(jsonString(jsonAt(json, const <Object>['a', 0])), '1');
    expect(jsonBool(jsonAt(json, const <Object>['a', 2])), isNull);
    expect(jsonAt(json, const <Object>['b']), isNull);
    expect(jsonAt(json, const <Object>['a', 'x']), isNull);
    expect(jsonInner('say "hi"\\n'), r'say \\"hi\\"\\n');
  });
}
`);
  const analysis = await run(flutter, ['analyze', '--suppress-analytics']);
  assert.match(analysis, /No issues found/);
  await run('dart', ['format', '--output=none', '--set-exit-if-changed', 'lib/vibeforge']);
  const tests = await run(flutter, ['test', '--suppress-analytics']);
  assert.match(tests, /All tests passed/);

  // What the server actually received.
  const gets = requests.filter((request) => request.method === 'GET' && request.url.startsWith('/api/users/'));
  assert.ok(gets.length >= 2);
  const get = new URL(gets[0].url, origin);
  assert.equal(get.pathname, '/api/users/u%201%2F2', 'path variables are encoded');
  assert.equal(get.searchParams.get('verbose'), 'true');
  assert.equal(get.searchParams.get('tag'), 'a&b');
  assert.equal(gets[0].headers.authorization, 'Bearer secret', 'a variable default fills the header');
  assert.equal(gets[0].headers['x-app'], 'vibeforge', 'group headers are sent');
  assert.equal(gets[0].headers.accept, 'application/json', 'the call header wins over the group header');
  const post = requests.find((request) => request.method === 'POST');
  assert.match(post.headers['content-type'], /^application\/json/);
  assert.deepEqual(JSON.parse(post.body), { item: 'Tea "green" $1', qty: 41, note: 'said "Tea "green" $1" x41', gift: true });
  assert.ok(requests.some((request) => request.method === 'DELETE' && request.url === '/api/nothing'));
  const lists = requests.filter((request) => request.url.startsWith('/api/users?'));
  // One request for the People list and one for the Gallery page view, which rebuilds on every swipe.
  assert.equal(lists.length, 4, 'each list query runs once per page, not on every rebuild, plus one pull to refresh');
  // Paging values: page index and loaded items for the List view, with the failed page retried; the cursor chain.
  const query = (path) => requests.filter((request) => request.url.startsWith(`/api/${path}?`)).map((request) => Object.fromEntries(new URL(request.url, origin).searchParams));
  const firstRun = [['0', '0'], ['1', '4'], ['2', '8'], ['3', '12']];
  assert.deepEqual(query('feed').filter((params) => params.size === '4').map((params) => [params.page, params.loaded]), [
    ['0', '0'], ['1', '4'], ['1', '4'], ['2', '8'], ['3', '12'], // infinite scroll with a retried page
    ...firstRun, ['0', '0'], // the refresh test loads everything, then its failed refresh asks for the first page
    ...firstRun, // the second refresh starts over from page 0 and loads the rest
  ]);
  assert.deepEqual(query('feed').filter((params) => params.size === '2').map((params) => params.page), ['0', '1'], 'the Page view loaded only what it reached');
  assert.deepEqual(query('cursor').map((params) => params.after), ['', 'k3', 'k5']);
  // The Gallery passes no value, so q is empty; the People list passes its own.
  assert.deepEqual(lists.map((request) => new URL(request.url, origin).searchParams.get('q')).sort(), ['', 'all people', 'all people', 'all people']);

  const again = await builder.handle({ action: 'generate', projectPath: project, files: generate(document) });
  assert.deepEqual(again.data.written, []);
  console.log(`\nAPI calls verified against ${origin}: ${requests.length} real requests, analyzer, formatter and widget tests.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  server.close();
  if (keep) console.log(`Kept ${project}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
