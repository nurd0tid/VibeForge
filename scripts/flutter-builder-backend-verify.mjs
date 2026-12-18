// Checks the Builder's backend operations with the real Flutter SDK: the generated Supabase, Firebase and custom sign-in
// client against local stand-in servers with fictional data, the local database against the system's real SQLite library, and
// the private API server as a running process. Real Supabase and Firebase projects are never contacted.
// Usage: node scripts/flutter-builder-backend-verify.mjs [--keep]
import { sqliteChannel } from './flutter-builder-sqlite-channel.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { applyOperations, createDocument } from '../src/lib/flutter-builder/model.ts';
import { entryPoint, generate } from '../src/lib/flutter-builder/dart.ts';
import { signInFields, startingPaths } from '../src/lib/flutter-builder/backend.ts';
import { anonKey, firebaseKey } from './flutter-builder-backend-standin.mjs';

const { makeFlutterBuilder, makeDartFormatter } = createRequire(import.meta.url)('../desktop/flutter-builder.cjs');
const flutter = process.env.FLUTTER ?? 'flutter';
const ratesKey = `fixture-${Math.random().toString(36).slice(2)}-rates`;
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-backend-'));
const started = [];
/** Start a program and wait for the address it prints. */
const serve = (command, args, env = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { env: { ...process.env, ...env } });
  started.push(child);
  let output = '';
  const seen = (chunk) => { output += chunk; const address = /http:\/\/[\w.]+:\d+/.exec(output)?.[0]; if (address) resolve({ child, address, output: () => output }); };
  child.stdout.on('data', seen); child.stderr.on('data', (chunk) => { output += chunk; });
  child.on('exit', (code) => reject(new Error(`${command} ended (${code})\n${output}`)));
});
/** A port nothing uses, for the private API server whose address the app is generated with. */
const freePort = () => new Promise((resolve) => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const run = (project, args) => {
  const result = spawnSync(flutter, args, { cwd: project, encoding: 'utf8', timeout: 600_000 });
  if (result.status !== 0) throw new Error(`flutter ${args.join(' ')} failed (${result.status})\n${`${result.stdout}\n${result.stderr}`.slice(-9000)}`);
  return result.stdout;
};
const call = (id, name, extra) => ({ type: 'setApiCall', call: { id, name, method: 'GET', url: '', headers: [], params: [], body: '', variables: [], paths: [], ...extra } });
const v = (name, type = 'String') => ({ name, type, initial: { String: '', int: 0, double: 0, bool: false }[type] });
const operation = (id, name, op, variables = [], paths) => call(id, name, { operation: op, variables, paths: paths ?? startingPaths(op) });
const signIn = (id, name, kind) => operation(id, name, { kind, fields: signInFields[kind] }, kind === 'customSignIn' ? [v('token'), v('userId')] : [v('email'), v('password')]);
const f = (name, type, value = `[${name}]`) => ({ name, type, value });
const text = (id, parentId, value) => ({ type: 'addWidget', id, widgetType: 'Text', parentId, props: { text: value } });

/** Pages every provider shares: a sign-in page and a page that requires it. */
function pages(document, signInCall, args) {
  const column = document.widgets[document.pages[0].rootId].children[0];
  return [
    { type: 'addPage', id: 'account', rootId: 'account-root', name: 'Account', route: '/account' },
    { type: 'addWidget', id: 'account-col', widgetType: 'Column', parentId: 'account-root' },
    text('who', 'account-col', 'nobody'),
    { type: 'setBinding', id: 'who', prop: 'text', ref: { scope: 'auth', name: 'userEmail' } },
    { type: 'addWidget', id: 'leave', widgetType: 'Button', parentId: 'account-col', props: { label: 'Sign out' } },
    { type: 'setActions', id: 'leave', trigger: 'onTap', actions: [{ type: 'apiCall', call: 'sign-out', args: {}, output: 'left' }] },
    { type: 'addPage', id: 'login', rootId: 'login-root', name: 'Login', route: '/login' },
    { type: 'addWidget', id: 'login-col', widgetType: 'Column', parentId: 'login-root' },
    text('problem', 'login-col', 'Please sign in'),
    { type: 'addVariable', scope: 'page', pageId: 'login', variable: { name: 'problem', type: 'String', initial: 'Please sign in' } },
    { type: 'setBinding', id: 'problem', prop: 'text', ref: { scope: 'page', name: 'problem' } },
    { type: 'addWidget', id: 'email', widgetType: 'TextField', parentId: 'login-col', props: { label: 'Email' } },
    { type: 'addWidget', id: 'password', widgetType: 'TextField', parentId: 'login-col', props: { label: 'Password' } },
    { type: 'addWidget', id: 'enter', widgetType: 'Button', parentId: 'login-col', props: { label: 'Sign in' } },
    { type: 'setActions', id: 'enter', trigger: 'onTap', actions: [
      ...args.before ?? [],
      { type: 'apiCall', call: signInCall, args: args.values, output: 'entry' },
      { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'entry', field: 'succeeded' }, op: '==', right: { literal: false } }] },
        then: [{ type: 'updateState', target: { scope: 'page', name: 'problem' }, operation: 'set', value: { output: args.problem ?? 'entry', field: 'errorMessage' } }], else: [] },
    ] },
    { type: 'addWidget', id: 'open', widgetType: 'Button', parentId: column, props: { label: 'Open account' } },
    { type: 'setActions', id: 'open', trigger: 'onTap', actions: [{ type: 'navigate', page: 'account' }] },
  ];
}
const ids = () => { const list = ['home', 'root', 'col', 'hello']; return () => list.shift(); };
const typed = { email: { widget: 'email' }, password: { widget: 'password' } };
const guard = (backend) => [{ type: 'setBackend', backend: { ...backend, signInPage: 'login' } }, { type: 'setPageSignIn', pageId: 'account', required: true }];

const testHead = (name) => `import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
${name.startsWith('supabase') ? "import 'package:http/testing.dart';\n" : ''}import 'package:${name}/vibeforge/api_calls.dart';
import 'package:${name}/vibeforge/app.dart';
import 'package:${name}/vibeforge/auth_session.dart';

const standin = String.fromEnvironment('STANDIN');
Finder key(String id) => find.byKey(ValueKey('vf:$id'));
Future<void> control(Map<String, Object?> change) async => (await http.Client().post(Uri.parse('$standin/__control'), body: jsonEncode(change))).statusCode;
Future<Map<String, dynamic>> state() async => jsonDecode((await http.Client().get(Uri.parse('$standin/__state'))).body) as Map<String, dynamic>;
List<dynamic> sent(Map<String, dynamic> now, String part) => (now['log'] as List).where((entry) => '\${(entry as Map)['path']}'.contains(part)).toList();

/// Lets real HTTP answers arrive while the app rebuilds.
Future<void> settle(WidgetTester tester, bool Function() done) async {
  for (var round = 0; round < 100 && !done(); round++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 20));
  }
  await tester.pumpAndSettle();
  expect(done(), isTrue);
}
`;
const testSetUp = `
  setUp(() async {
    HttpOverrides.global = null;
    apiClient = http.Client();
    FlutterSecureStorage.setMockInitialValues({});
    await AuthSession.instance.clear();
  });
`;
/** The same journey for each provider: protected page, wrong password, sign in, sign out, restart. */
const gateTest = (name, requestPath) => `
  testWidgets('a protected page needs a signed-in user', (tester) async {
    await tester.runAsync(() => control({'reset': true}));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tester.tap(key('open'));
    await tester.pumpAndSettle();
    expect(key('who'), findsNothing);
    expect(key('enter'), findsOneWidget);
    await tester.enterText(key('email'), 'ana@example.test');
    await tester.enterText(key('password'), 'wrong');
    await tester.tap(key('enter'));
    await settle(tester, () => find.text('The email or password is not correct.').evaluate().isNotEmpty);
    expect(AuthSession.instance.signedIn, isFalse);
    expect(await const FlutterSecureStorage().read(key: 'vibeforge.session'), isNull);
    await tester.enterText(key('password'), 'blue-river-7');
    await tester.tap(key('enter'));
    await settle(tester, () => key('who').evaluate().isNotEmpty);
    expect(find.text('ana@example.test'), findsOneWidget);
    final saved = await const FlutterSecureStorage().read(key: 'vibeforge.session');
    expect(saved, contains('session-token'));
    expect(saved, isNot(contains('blue-river-7')));
    // A restart reads the session back from secure storage.
    await tester.runAsync(AuthSession.instance.restore);
    expect(AuthSession.instance.userEmail, 'ana@example.test');
    await tester.tap(key('leave'));
    await settle(tester, () => key('enter').evaluate().isNotEmpty);
    expect(key('who'), findsNothing);
    expect(AuthSession.instance.userId, '');
    expect(await const FlutterSecureStorage().read(key: 'vibeforge.session'), isNull);
    // The service is told after the app has already signed out.
    for (var round = 0; round < 8; round += 1) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 40)));
      await tester.pump();
    }
    final now = (await tester.runAsync(state))!;
    expect(sent(now, '${requestPath}'), hasLength(2));
  });
`;

const apps = {
  supabase: (address) => {
    const document = createDocument('Supabase app', ids());
    const task = [f('title', 'String'), f('priority', 'int'), f('owner', 'String')];
    return {
      document: applyOperations(document, [
        { type: 'setBackend', backend: { supabase: { url: address, key: anonKey } } },
        signIn('sign-in', 'Sign in', 'supabaseSignIn'), signIn('sign-up', 'Sign up', 'supabaseSignUp'), operation('sign-out', 'Sign out', { kind: 'signOut' }),
        operation('find', 'Find tasks', { kind: 'supabaseQuery', target: 'tasks', filters: [{ ...f('priority', 'int', '[least]'), op: '>=' }, { ...f('done', 'bool', 'false'), op: '==' }], order: { name: 'priority', descending: true }, limit: 10 }, [v('least', 'int')]),
        operation('search', 'Search tasks', { kind: 'supabaseQuery', target: 'tasks', filters: [{ ...f('title', 'String', '[words]'), op: 'contains' }] }, [v('words')]),
        operation('add', 'Add task', { kind: 'supabaseInsert', target: 'tasks', fields: [f('id', 'String'), ...task] }, [v('id'), v('title'), v('priority', 'int'), v('owner')]),
        operation('keep', 'Keep task', { kind: 'supabaseUpsert', target: 'tasks', fields: [f('id', 'String'), ...task], conflict: ['id'] }, [v('id'), v('title'), v('priority', 'int'), v('owner')]),
        operation('finish', 'Finish task', { kind: 'supabaseUpdate', target: 'tasks', fields: [f('done', 'bool', 'true')], filters: [{ ...f('id', 'String'), op: '==' }] }, [v('id')]),
        operation('drop', 'Drop task', { kind: 'supabaseDelete', target: 'tasks', filters: [{ ...f('id', 'String'), op: '==' }] }, [v('id')]),
        operation('total', 'Open total', { kind: 'supabaseRpc', target: 'open_priority_total', fields: [f('min_priority', 'int', '[least]')] }, [v('least', 'int')], [{ name: 'total', path: '$', type: 'int' }]),
        ...pages(document, 'sign-in', { values: typed }), ...guard({ supabase: { url: address, key: anonKey } }),
        { type: 'addWidget', id: 'tasks', widgetType: 'Column', parentId: 'col' }, text('task', 'tasks', ''),
        { type: 'setQuery', id: 'tasks', query: { call: 'find', args: { least: { literal: 2 } }, path: 'rows', item: 'task' } },
        { type: 'setItemBinding', id: 'task', prop: 'text', binding: { item: 'task', path: '$.title', type: 'String' } },
        text('total', 'col', '0'), { type: 'addVariable', scope: 'app', variable: { name: 'sum', type: 'String', initial: '-' } },
        { type: 'setBinding', id: 'total', prop: 'text', ref: { scope: 'app', name: 'sum' } },
        { type: 'addWidget', id: 'count', widgetType: 'Button', parentId: 'col', props: { label: 'Count' } },
        { type: 'setActions', id: 'count', trigger: 'onTap', actions: [
          { type: 'apiCall', call: 'total', args: { least: { literal: 1 } }, output: 'answer' },
          { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'answer', field: 'succeeded' }, op: '==', right: { literal: true } }] },
            then: [{ type: 'updateState', target: { scope: 'app', name: 'sum' }, operation: 'set', value: { output: 'answer', field: 'total' } }],
            else: [{ type: 'updateState', target: { scope: 'app', name: 'sum' }, operation: 'set', value: { output: 'answer', field: 'errorMessage' } }] },
        ] },
      ]),
      test: `${testHead('supabase_app')}
void main() {${testSetUp}
  Future<void> ana() async => expect((await SignInCall.call(email: 'ana@example.test', password: 'blue-river-7')).succeeded, isTrue);

  test('filters fetch only matching rows, and sign-out ends access', () async {
    await control({'reset': true});
    final found = await FindTasksCall.call(least: 3);
    expect([for (final row in FindTasksCall.rows(found.jsonBody)!) (row as Map)['title']], ['Pay the rent']);
    expect(FindTasksCall.rows((await SearchTasksCall.call(words: 'THE')).jsonBody), hasLength(2));
    // Wildcards in the searched text are ordinary characters.
    expect(FindTasksCall.rows((await SearchTasksCall.call(words: '%')).jsonBody), isEmpty);
    final path = sent(await state(), '/rest/v1/tasks').first as Map;
    expect('\${path['path']}', allOf(contains('priority=gte.3'), contains('done=eq.false'), contains('limit=10')));
  });

  test('insert writes exactly one row and returns it; a policy refuses safely', () async {
    await control({'reset': true});
    final refused = await AddTaskCall.call(id: 't9', title: 'Sneak in', priority: 1, owner: 'user-ana');
    expect(refused.succeeded, isFalse);
    expect(refused.errorMessage, 'You do not have permission to do this.');
    expect(refused.bodyText, '');
    await ana();
    final added = await AddTaskCall.call(id: 't9', title: 'Buy milk', priority: 3, owner: 'user-ana');
    expect([AddTaskCall.id(added.jsonBody), AddTaskCall.title(added.jsonBody), AddTaskCall.priority(added.jsonBody)], ['t9', 'Buy milk', 3]);
    expect((await AddTaskCall.call(id: 't9', title: 'Again', priority: 3, owner: 'user-ana')).errorMessage, 'This already exists.');
    expect((await AddTaskCall.call(id: 't10', title: 'For Bo', priority: 3, owner: 'user-bo')).errorMessage, 'You do not have permission to do this.');
    final rows = (await state())['tasks'] as List;
    expect(rows, hasLength(4));
    expect(rows.where((row) => (row as Map)['title'] == 'Buy milk'), hasLength(1));
  });

  test('upsert keeps one row per key; update and delete touch only the target', () async {
    await control({'reset': true});
    await ana();
    expect((await KeepTaskCall.call(id: 't7', title: 'First', priority: 1, owner: 'user-ana')).statusCode, 201);
    final again = await KeepTaskCall.call(id: 't7', title: 'Second', priority: 2, owner: 'user-ana');
    expect(KeepTaskCall.title(again.jsonBody), 'Second');
    expect((await state())['tasks'], hasLength(4));
    final stolen = await KeepTaskCall.call(id: 't7', title: 'Stolen', priority: 2, owner: 'user-bo');
    expect(stolen.succeeded, isFalse);
    expect((await FinishTaskCall.call(id: 't1')).succeeded, isTrue);
    expect((await DropTaskCall.call(id: 't2')).succeeded, isTrue);
    final missing = await DropTaskCall.call(id: 'nothing');
    expect([missing.succeeded, missing.errorMessage], [false, 'No matching row was found, or you may not change it.']);
    final rows = {for (final row in (await state())['tasks'] as List) (row as Map)['id']: row};
    expect(rows.keys.toSet(), {'t1', 't3', 't7'});
    expect([(rows['t1'] as Map)['done'], (rows['t7'] as Map)['title']], [true, 'Second']);
  });

  test('a database function returns a typed result, and is refused without a user', () async {
    await control({'reset': true});
    expect((await OpenTotalCall.call(least: 1)).errorMessage, 'You do not have permission to do this.');
    await ana();
    final total = await OpenTotalCall.call(least: 3);
    expect(OpenTotalCall.total(total.jsonBody), 5);
  });

  test('an expired token is renewed once; a refused renewal signs out', () async {
    await control({'reset': true});
    await ana();
    await control({'expireTokens': true});
    final both = await Future.wait([OpenTotalCall.call(least: 1), OpenTotalCall.call(least: 1)]);
    expect(both.every((answer) => answer.succeeded), isTrue);
    expect(sent(await state(), 'grant_type=refresh_token'), hasLength(1));
    await control({'expireTokens': true, 'refuseRefresh': true});
    expect((await OpenTotalCall.call(least: 1)).errorMessage, 'Sign in to continue.');
    expect(AuthSession.instance.signedIn, isFalse);
    await control({'refuseRefresh': false, 'tokenSeconds': 30});
    await ana();
    // A token about to end is renewed before the request, so the server never sees it expire.
    expect((await OpenTotalCall.call(least: 1)).succeeded, isTrue);
    expect(sent(await state(), 'grant_type=refresh_token'), hasLength(3));
  });

  test('account creation, and an unreachable server', () async {
    await control({'reset': true});
    expect((await SignUpCall.call(email: 'ana@example.test', password: 'x')).errorMessage, 'An account with this email already exists.');
    final fresh = await SignUpCall.call(email: 'new@example.test', password: 'orange-lake-9');
    expect([fresh.errorMessage, AuthSession.instance.signedIn], ['', false], reason: fresh.errorMessage);
  }, skip: false);

  test('no server', () async {
    await ana();
    apiClient = http.Client();
    apiClient = MockClient((_) async => throw const SocketException('offline'));
    final answer = await FindTasksCall.call(least: 1);
    expect([answer.statusCode, answer.errorMessage], [-1, 'Could not reach the server. Check your connection and try again.']);
    apiClient = http.Client();
    expect(AuthSession.instance.signedIn, isTrue);
  });
${gateTest('supabase', 'grant_type=password')}
  testWidgets('rows fill a list, and a function result or its refusal is shown', (tester) async {
    await tester.runAsync(() => control({'reset': true}));
    await tester.pumpWidget(const VibeForgeApp());
    await settle(tester, () => find.text('Pay the rent').evaluate().isNotEmpty);
    expect(find.text('Water the plants'), findsOneWidget);
    expect(find.text('Call Ana'), findsNothing);
    await tester.tap(key('count'));
    await settle(tester, () => find.text('You do not have permission to do this.').evaluate().isNotEmpty);
    await tester.runAsync(ana);
    await tester.tap(key('count'));
    await settle(tester, () => find.text('7').evaluate().isNotEmpty);
  });
}
`,
    };
  },
  firebase: (address) => {
    const document = createDocument('Firebase app', ids());
    const backend = { firebase: { projectId: 'fixture-app-1', apiKey: firebaseKey, authUrl: address, firestoreUrl: address } };
    const note = [f('title', 'String'), f('priority', 'int'), f('price', 'double', '2'), f('due', 'timestamp', '2026-12-20T09:00:00Z')];
    return {
      document: applyOperations(document, [
        { type: 'setBackend', backend },
        signIn('sign-in', 'Sign in', 'firebaseSignIn'), signIn('sign-up', 'Sign up', 'firebaseSignUp'), operation('sign-out', 'Sign out', { kind: 'signOut' }),
        operation('find', 'Find notes', { kind: 'firestoreQuery', target: 'notes', filters: [{ ...f('priority', 'int', '[least]'), op: '>=' }] }, [v('least', 'int')]),
        operation('tagged', 'Tagged notes', { kind: 'firestoreQuery', target: 'notes', filters: [{ ...f('tags', 'String', '[tag]'), op: 'contains' }, { ...f('priority', 'int', '3'), op: '>' }] }, [v('tag')]),
        operation('sorted', 'Sorted notes', { kind: 'firestoreQuery', target: 'notes', filters: [{ ...f('priority', 'int', '1'), op: '>' }], order: { name: 'title' } }),
        operation('read', 'Read note', { kind: 'firestoreGet', target: 'notes/[noteId]' }, [v('noteId')], [{ name: 'title', path: '$.title', type: 'String' }, { name: 'id', path: '$.id', type: 'String' }]),
        operation('add', 'Add note', { kind: 'firestoreCreate', target: 'notes', fields: note }, [v('title'), v('priority', 'int')]),
        operation('named', 'Add named note', { kind: 'firestoreCreate', target: 'notes/[noteId]', fields: [f('title', 'String')] }, [v('noteId'), v('title')]),
        operation('locked', 'Add locked', { kind: 'firestoreCreate', target: 'locked', fields: [f('title', 'String')] }, [v('title')]),
        operation('change', 'Change note', { kind: 'firestoreUpdate', target: 'notes/[noteId]', fields: [f('priority', 'int')] }, [v('noteId'), v('priority', 'int')], [{ name: 'priority', path: '$.priority', type: 'int' }]),
        operation('remove', 'Remove note', { kind: 'firestoreDelete', target: 'notes/[noteId]' }, [v('noteId')]),
        ...pages(document, 'sign-in', { values: typed }), ...guard(backend),
        { type: 'addWidget', id: 'delete', widgetType: 'Button', parentId: 'col', props: { label: 'Delete' } },
        { type: 'setActions', id: 'delete', trigger: 'onTap', actions: [
          { type: 'confirmDialog', title: { literal: 'Delete this note?' }, message: { literal: 'Garden' }, cancel: 'Keep', confirm: 'Delete it', output: 'sure' },
          { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'sure' }, op: '==', right: { literal: true } }] }, then: [
            { type: 'apiCall', call: 'remove', args: { noteId: { literal: 'n1' } }, output: 'gone' },
            { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'gone', field: 'succeeded' }, op: '==', right: { literal: true } }] },
              then: [{ type: 'snackBar', message: { literal: 'Deleted' } }], else: [{ type: 'snackBar', message: { output: 'gone', field: 'errorMessage' } }] },
          ], else: [] },
        ] },
      ]),
      test: `${testHead('firebase_app')}
void main() {${testSetUp}
  Future<void> ana() async => expect((await SignInCall.call(email: 'ana@example.test', password: 'blue-river-7')).succeeded, isTrue);
  Future<Map<String, dynamic>> notes() async => (await state())['documents'] as Map<String, dynamic>;

  test('typed filters fetch only matching documents; a missing index says so', () async {
    await control({'reset': true});
    final found = await FindNotesCall.call(least: 4);
    expect({for (final note in FindNotesCall.rows(found.jsonBody)!) (note as Map)['title']}, {'Rent', 'Phone'});
    expect((FindNotesCall.rows(found.jsonBody)!.first as Map)['priority'], isA<int>());
    expect(TaggedNotesCall.rows((await TaggedNotesCall.call(tag: 'home')).jsonBody), hasLength(2));
    expect(TaggedNotesCall.rows((await TaggedNotesCall.call(tag: 'work')).jsonBody), isEmpty);
    final sorted = await SortedNotesCall.call();
    expect([sorted.succeeded, sorted.errorMessage], [false, 'This list needs a database index that has not been created yet.']);
    expect(ReadNoteCall.title((await ReadNoteCall.call(noteId: 'n1')).jsonBody), 'Garden');
    expect((await ReadNoteCall.call(noteId: 'none')).errorMessage, 'This no longer exists.');
  });

  test('create writes exactly one document; a rule refuses until it is unlocked', () async {
    await control({'reset': true});
    expect((await AddNoteCall.call(title: 'Milk', priority: 1)).errorMessage, 'You do not have permission to do this.');
    expect(await notes(), hasLength(3));
    await ana();
    final added = await AddNoteCall.call(title: 'Milk', priority: 1);
    expect([AddNoteCall.title(added.jsonBody), AddNoteCall.priority(added.jsonBody), AddNoteCall.price(added.jsonBody)], ['Milk', 1, 2.0]);
    final stored = (await notes())['notes/\${(added.jsonBody as Map)['id']}'] as Map;
    expect(stored, {'title': {'stringValue': 'Milk'}, 'priority': {'integerValue': '1'}, 'price': {'doubleValue': 2.0}, 'due': {'timestampValue': '2026-12-20T09:00:00Z'}});
    expect(await notes(), hasLength(4));
    expect((await AddNamedNoteCall.call(noteId: 'n1', title: 'Other')).errorMessage, 'This already exists.');
    expect((await AddLockedCall.call(title: 'x')).errorMessage, 'You do not have permission to do this.');
    await control({'unlocked': true});
    expect((await AddLockedCall.call(title: 'x')).succeeded, isTrue);
  });

  test('update changes only the named fields of the target; failures keep old values', () async {
    await control({'reset': true});
    final before = jsonEncode(await notes());
    expect((await ChangeNoteCall.call(noteId: 'n1', priority: 9)).succeeded, isFalse);
    await ana();
    expect((await ChangeNoteCall.call(noteId: 'none', priority: 9)).errorMessage, 'This no longer exists.');
    for (final id in ['', '.', '..', 'a/b']) {
      expect((await ChangeNoteCall.call(noteId: id, priority: 9)).errorMessage, 'Choose a document first.');
    }
    expect(jsonEncode(await notes()), before);
    final changed = await ChangeNoteCall.call(noteId: 'n1', priority: 9);
    expect(ChangeNoteCall.priority(changed.jsonBody), 9);
    final after = await notes();
    expect((after['notes/n1'] as Map)['priority'], {'integerValue': '9'});
    expect((after['notes/n1'] as Map)['title'], {'stringValue': 'Garden'});
    expect((after['notes/n2'] as Map)['priority'], {'integerValue': '5'});
  });

  test('an expired token is renewed; a refused renewal signs out; a new account signs in', () async {
    await control({'reset': true});
    await ana();
    await control({'expireTokens': true});
    expect((await ChangeNoteCall.call(noteId: 'n1', priority: 8)).succeeded, isTrue);
    await control({'expireTokens': true, 'refuseRefresh': true});
    expect((await ChangeNoteCall.call(noteId: 'n1', priority: 7)).succeeded, isFalse);
    expect(AuthSession.instance.signedIn, isFalse);
    expect((await SignUpCall.call(email: 'cy@example.test', password: 'abc')).errorMessage, 'Choose a stronger password.');
    expect((await SignUpCall.call(email: 'cy@example.test', password: 'quiet-hill-3')).succeeded, isTrue);
    expect(AuthSession.instance.userEmail, 'cy@example.test');
  });
${gateTest('firebase', 'signInWithPassword')}
  testWidgets('delete asks first; cancel and refusal keep the document', (tester) async {
    await tester.runAsync(() => control({'reset': true}));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    Future<void> tapDelete(String choice) async {
      await tester.tap(key('delete'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(choice));
      await tester.pumpAndSettle();
    }
    await tapDelete('Keep');
    expect(sent((await tester.runAsync(state))!, 'notes/n1'), isEmpty);
    await tapDelete('Delete it');
    await settle(tester, () => find.text('You do not have permission to do this.').evaluate().isNotEmpty);
    expect((await tester.runAsync(notes))!.keys, contains('notes/n1'));
    ScaffoldMessenger.of(tester.element(key('delete'))).clearSnackBars();
    await tester.runAsync(ana);
    await tester.pumpAndSettle();
    await tapDelete('Delete it');
    await settle(tester, () => find.text('Deleted').evaluate().isNotEmpty);
    expect((await tester.runAsync(notes))!.keys.toSet(), {'notes/n2', 'notes/n3'});
  });
}
`,
    };
  },
};
/** A custom token, private calls and the local database in one app. */
apps.custom = (address, serverAddress) => {
  const document = createDocument('Custom app', ids());
  const versions = ["CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE, done INTEGER NOT NULL DEFAULT 0); -- first\nINSERT INTO notes (title) VALUES ('It''s; here');"];
  const backend = { database: { file: 'notes.db', versions }, server: { url: serverAddress } };
  return {
    versions, backend,
    document: applyOperations(document, [
      { type: 'setBackend', backend },
      call('login', 'Own login', { method: 'POST', url: `${address}/own/login`, body: '{"email": <email>, "password": <password>}', variables: [v('email'), v('password')], paths: [{ name: 'token', path: '$.token', type: 'String' }, { name: 'userId', path: '$.userId', type: 'String' }, { name: 'expires', path: '$.expiresIn', type: 'int' }, { name: 'errorMessage', path: '$.message', type: 'String' }] }),
      operation('keep', 'Keep session', { kind: 'customSignIn', fields: [f('token', 'String'), f('userId', 'String'), f('userEmail', 'String'), f('expiresInSeconds', 'int', '[expires]')] }, [v('token'), v('userId'), v('userEmail'), v('expires', 'int')]),
      operation('sign-out', 'Sign out', { kind: 'signOut' }),
      call('profile', 'Own profile', { url: `${address}/own/profile`, signedIn: true, paths: [{ name: 'name', path: '$.name', type: 'String' }] }),
      call('public', 'Own public', { url: `${address}/own/public` }),
      call('rates', 'Get rate', { url: `${address}/rates/latest`, private: true, headers: [{ name: 'X-Rates-Key', value: '[secret:RATES_KEY]' }], params: [{ name: 'base', value: '[currency]' }], variables: [{ name: 'currency', type: 'String', initial: 'USD' }], paths: [{ name: 'rate', path: '$.rate', type: 'double' }] }),
      call('unset', 'Get unset', { method: 'POST', url: `${address}/rates/latest`, private: true, body: '{"key": "[secret:UNSET_KEY]"}' }),
      operation('notes', 'Read notes', { kind: 'sqlQuery', sql: 'SELECT id, title, done FROM notes WHERE title LIKE [words] ORDER BY id' }, [{ name: 'words', type: 'String', initial: '%' }]),
      operation('save', 'Save note', { kind: 'sqlRun', sql: 'INSERT INTO notes (title, done) VALUES ([title], [done])' }, [v('title'), v('done', 'bool')]),
      operation('finish', 'Finish note', { kind: 'sqlRun', sql: 'UPDATE notes SET done = 1 WHERE id = [id]' }, [v('id', 'int')]),
      operation('broken', 'Broken read', { kind: 'sqlQuery', sql: 'SELECT * FROM missing_table' }),
      ...pages(document, 'keep', {
        before: [{ type: 'apiCall', call: 'login', args: typed, output: 'login' }, { type: 'condition', condition: { combine: 'and', terms: [{ left: { output: 'login', field: 'succeeded' }, op: '==', right: { literal: false } }] }, then: [{ type: 'snackBar', message: { output: 'login', field: 'errorMessage' } }], else: [] }],
        values: { token: { output: 'login', field: 'token' }, userId: { output: 'login', field: 'userId' }, userEmail: { widget: 'email' }, expires: { output: 'login', field: 'expires' } },
      }), ...guard(backend),
      { type: 'addWidget', id: 'list', widgetType: 'Column', parentId: 'col' }, { type: 'addWidget', id: 'row', widgetType: 'Row', parentId: 'list' }, text('note', 'row', ''),
      { type: 'setQuery', id: 'list', query: { call: 'notes', args: {}, path: 'rows', item: 'note' } },
      { type: 'setItemBinding', id: 'note', prop: 'text', binding: { item: 'note', path: '$.title', type: 'String' } },
      { type: 'addVariable', scope: 'app', variable: { name: 'result', type: 'String', initial: '-' } },
      text('result', 'col', ''), { type: 'setBinding', id: 'result', prop: 'text', ref: { scope: 'app', name: 'result' } },
      { type: 'addWidget', id: 'bad', widgetType: 'Button', parentId: 'col', props: { label: 'Read it' } },
      { type: 'setActions', id: 'bad', trigger: 'onTap', actions: [{ type: 'apiCall', call: 'broken', args: {}, output: 'read' }, { type: 'updateState', target: { scope: 'app', name: 'result' }, operation: 'set', value: { output: 'read', field: 'errorMessage' } }] },
    ]),
    test: `${testHead('custom_app').replace("import 'dart:convert';\n", "import 'dart:convert';\nimport 'dart:ffi';\n").replace("import 'package:flutter/material.dart';", "import 'package:flutter/material.dart';\nimport 'package:flutter/services.dart';").replace('/auth_session.dart\';', "/auth_session.dart';\nimport 'package:custom_app/vibeforge/local_database.dart';\nimport 'package:sqflite/sqflite.dart';")}
${sqliteChannel}
const folder = String.fromEnvironment('DATABASES');
const upgraded = bool.fromEnvironment('UPGRADED');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  SqliteChannel.install(folder);${testSetUp}
  if (upgraded) {
    test('a reopened database keeps its rows; a new schema version is applied once, and a failing one changes nothing', () async {
      final rows = ReadNotesCall.rows((await ReadNotesCall.call()).jsonBody);
      if (const bool.fromEnvironment('FAILING')) {
        final failed = await ReadNotesCall.call(calledFrom: 'Home, List');
        expect([failed.succeeded, failed.errorMessage], [false, 'Read notes (Home, List) failed: no such table: nowhere']);
        expect(SqliteChannel.direct('SELECT title FROM notes ORDER BY id'), [["It's; here"], ['Milk']]);
        expect(SqliteChannel.direct('PRAGMA user_version'), [[2]]);
        expect(SqliteChannel.direct("SELECT count(*) FROM sqlite_master WHERE name = 'half'"), [[0]]);
        return;
      }
      expect([for (final row in rows!) (row as Map)['title']], ["It's; here", 'Milk']);
      expect(SqliteChannel.direct('SELECT pinned FROM notes'), [[7], [7]]);
      expect(SqliteChannel.direct('PRAGMA user_version'), [[2]]);
    });
    return;
  }

  test('SQL reads and writes a real SQLite file with bound values', () async {
    final first = await ReadNotesCall.call();
    expect([for (final row in ReadNotesCall.rows(first.jsonBody)!) (row as Map)['title']], ["It's; here"]);
    final saved = await SaveNoteCall.call(title: 'Milk', done: true);
    expect([SaveNoteCall.changed(saved.jsonBody), SaveNoteCall.insertedId(saved.jsonBody)], [1, 2]);
    // Text that looks like SQL stays text.
    expect(ReadNotesCall.rows((await ReadNotesCall.call(words: "x' OR '1'='1")).jsonBody), isEmpty);
    final twice = await SaveNoteCall.call(title: 'Milk', calledFrom: 'Home, Save');
    expect([twice.succeeded, twice.errorMessage], [false, 'Save note (Home, Save) failed: UNIQUE constraint failed: notes.title']);
    expect(FinishNoteCall.changed((await FinishNoteCall.call(id: 1)).jsonBody), 1);
    expect(FinishNoteCall.changed((await FinishNoteCall.call(id: 99)).jsonBody), 0);
    await LocalDatabase.close();
    final again = ReadNotesCall.rows((await ReadNotesCall.call()).jsonBody)!;
    expect([for (final row in again) ((row as Map)['title'], row['done'])], [("It's; here", 1), ('Milk', 1)]);
  });

  test('a custom token is sent only with the calls that ask for it', () async {
    await control({'reset': true});
    expect((await OwnProfileCall.call()).errorMessage, 'Sign in to continue.');
    expect(sent(await state(), '/own/profile'), isEmpty);
    final login = await OwnLoginCall.call(email: 'bo@example.test', password: 'green-hill-8');
    await KeepSessionCall.call(token: OwnLoginCall.token(login.jsonBody)!, userId: 'user-bo', expires: 3600);
    expect(OwnProfileCall.name((await OwnProfileCall.call()).jsonBody), 'bo');
    await OwnPublicCall.call();
    await GetRateCall.call();
    final log = (await state())['log'] as List;
    for (final entry in log.cast<Map<String, dynamic>>()) {
      expect(entry['authorization'], '\${entry['path']}' == '/own/profile' ? startsWith('Bearer session-token') : isNull, reason: '$entry');
    }
    // The server no longer accepts the token: the session ends.
    await control({'expireTokens': true});
    expect((await OwnProfileCall.call()).errorMessage, 'Sign in to continue.');
    expect(AuthSession.instance.signedIn, isFalse);
    // A token with an end signs out by itself.
    await KeepSessionCall.call(token: 'short', userId: 'user-bo', expires: 1);
    await Future<void>.delayed(const Duration(milliseconds: 1200));
    expect(AuthSession.instance.signedIn, isFalse);
  });

  test('a private call gets its answer without the app or the answer holding the secret', () async {
    final answer = await GetRateCall.call(currency: 'EUR');
    expect(GetRateCall.rate(answer.jsonBody), 15800.5);
    expect((answer.jsonBody as Map)['base'], 'EUR');
    expect((answer.jsonBody as Map)['usedKey'], '[removed]');
    final missing = await GetUnsetCall.call();
    expect([missing.succeeded, missing.errorMessage, missing.bodyText], [false, 'This request is not set up on the server yet.', '']);
  });

  testWidgets('a custom sign-in opens the protected page and ends with sign-out', (tester) async {
    await tester.runAsync(() => control({'reset': true}));
    await tester.pumpWidget(const VibeForgeApp());
    await settle(tester, () => find.text('Milk').evaluate().isNotEmpty);
    await tester.tap(key('bad'));
    await settle(tester, () => find.textContaining('no such table').evaluate().isNotEmpty);
    expect(find.text('Broken read (Home, Button Read it) failed: no such table: missing_table'), findsOneWidget);
    await tester.tap(key('open'));
    await tester.pumpAndSettle();
    await tester.enterText(key('email'), 'ana@example.test');
    await tester.enterText(key('password'), 'wrong');
    await tester.tap(key('enter'));
    await settle(tester, () => find.text('Wrong email or password').evaluate().isNotEmpty);
    expect(AuthSession.instance.signedIn, isFalse);
    await tester.enterText(key('password'), 'blue-river-7');
    await tester.tap(key('enter'));
    await settle(tester, () => key('who').evaluate().isNotEmpty);
    await tester.tap(key('leave'));
    await settle(tester, () => key('enter').evaluate().isNotEmpty);
    expect(await const FlutterSecureStorage().read(key: 'vibeforge.session'), isNull);
  });
}
`,
  };
};

try {
  const standin = await serve(process.execPath, [path.join(import.meta.dirname, 'flutter-builder-backend-standin.mjs')], { STANDIN_RATES_KEY: ratesKey });
  const dart = spawnSync(flutter, ['--version', '--machine'], { encoding: 'utf8' });
  const sdk = JSON.parse(dart.stdout.slice(dart.stdout.indexOf('{'))).flutterRoot;
  const dartBin = path.join(sdk, 'bin', 'dart');
  const builder = makeFlutterBuilder({ formatter: makeDartFormatter(async () => dartBin) });
  const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice(7);
  for (const name of ['supabase', 'firebase', 'custom'].filter((entry) => !only || entry === only)) {
    const project = path.join(workspace, `${name}_app`);
    run(workspace, ['create', '--suppress-analytics', '--org', 'dev.vibeforge.test', '--platforms', 'web', '--offline', '--project-name', `${name}_app`, project]);
    const probe = name === 'custom' ? await freePort() : 0;
    const app = apps[name](standin.address, `http://127.0.0.1:${probe}`);
    const write = async (document) => {
      const result = await builder.handle({ action: 'generate', projectPath: project, files: generate(document) });
      assert.deepEqual(result?.data?.conflicts, [], JSON.stringify(result));
      return result.data;
    };
    const first = await write(app.document);
    assert.deepEqual(first.missingDependencies, name === 'custom' ? ['flutter_secure_storage', 'http', 'sqflite'] : ['flutter_secure_storage', 'http']);
    assert.deepEqual(first.written, [], 'nothing is written before the packages are added');
    run(project, ['pub', 'add', ...first.missingDependencies, '--offline', '--suppress-analytics']);
    await write(app.document);
    await fs.writeFile(path.join(project, 'lib', 'main.dart'), entryPoint());
    await fs.rm(path.join(project, 'test'), { recursive: true });
    await fs.mkdir(path.join(project, 'test'));
    await fs.writeFile(path.join(project, 'test', 'backend_test.dart'), app.test);
    run(project, ['analyze', '--suppress-analytics']);
    const define = [`--dart-define=STANDIN=${standin.address}`];
    if (name !== 'custom') { run(project, ['test', '--suppress-analytics', ...define]); console.log(`PASS ${name}`); continue; }

    const serverFile = path.join(project, 'vibeforge_server', 'server.dart');
    const privateServer = await serve(dartBin, [serverFile], { PORT: String(probe), RATES_KEY: ratesKey });
    const databases = path.join(workspace, 'databases');
    await fs.mkdir(databases);
    define.push(`--dart-define=DATABASES=${databases}`);
    run(project, ['test', '--suppress-analytics', ...define]);
    // The blocking run above kept this process from reading the server's log.
    for (let round = 0; round < 50 && !privateServer.output().includes('get-unset'); round += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.match(privateServer.output(), /get-unset: set UNSET_KEY in the environment/);
    assert.ok(!privateServer.output().includes(ratesKey), 'the server log never holds a secret');
    for (const [method, route, body, status] of [['GET', 'get-rate', undefined, 404], ['POST', 'other', '{}', 404], ['POST', 'get-rate', '[]', 400], ['POST', 'get-rate', 'x'.repeat(70_000), 413]]) {
      const answer = await fetch(`${privateServer.address}/${route}`, { method, body });
      assert.equal(answer.status, status, `${method} ${route}`);
    }
    // The next schema version keeps the rows; a version with a mistake changes nothing.
    const withVersions = (...added) => applyOperations(app.document, [{ type: 'setBackend', backend: { ...app.document.backend, database: { file: 'notes.db', versions: [...app.versions, ...added] } } }]);
    await write(withVersions('ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 7'));
    run(project, ['test', '--suppress-analytics', ...define, '--dart-define=UPGRADED=true']);
    await write(withVersions('ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 7', 'CREATE TABLE half (id INTEGER); INSERT INTO nowhere VALUES (1)'));
    run(project, ['test', '--suppress-analytics', ...define, '--dart-define=UPGRADED=true', '--dart-define=FAILING=true']);
    await write(app.document);
    // Static audit: neither the secret nor its name is in the app, its source or its release build.
    run(project, ['build', 'web', '--release', '--no-web-resources-cdn', '--suppress-analytics']);
    for (const folder of ['lib', 'build/web', '.vibeforge']) {
      for (const entry of await fs.readdir(path.join(project, folder), { recursive: true, withFileTypes: true }).catch(() => [])) {
        if (!entry.isFile()) continue;
        const content = await fs.readFile(path.join(entry.parentPath, entry.name), 'latin1');
        assert.ok(!content.includes(ratesKey), `${entry.name} holds the secret`);
        if (folder !== '.vibeforge') assert.ok(!content.includes('RATES_KEY') && !content.includes('X-Rates-Key'), `${entry.name} names the secret`);
      }
    }
    assert.ok(!(await fs.readFile(serverFile, 'utf8')).includes(ratesKey));
    console.log('PASS custom');
  }
} finally {
  for (const child of started) { child.removeAllListeners('exit'); child.kill(); }
  if (process.argv.includes('--keep')) console.log(`Kept ${workspace}`);
  else await fs.rm(workspace, { recursive: true, force: true });
}
