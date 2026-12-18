// Tests of the app, recorded on the canvas: steps on widgets, what should show, and fixed answers instead of a server.
// Each test becomes one file under test/vibeforge that `flutter test` runs, in VibeForge or anywhere else.
import { callUrl, findApiCall, urlPlaceholder } from './api.ts';
import { dartFile, privatePath } from './backend-dart.ts';
import { activeEnvironment, withEnvironment } from './environments.ts';
import { widgetValueTypes, type Action } from './logic.ts';
import { findOwner, pageOf, parentOf, widgetDef, type BuilderDocument, type Page } from './model.ts';

export type TestStep =
  | { type: 'tap'; widget: string }
  | { type: 'enterText'; widget: string; text: string }
  | { type: 'seeText'; text: string; shown: boolean }
  | { type: 'seeWidget'; widget: string; shown: boolean }
  | { type: 'wait'; milliseconds: number };
/** What a call gets instead of a request; status 0 is a server that cannot be reached. */
export type TestAnswer = { call: string; status: number; body: string };
export type AppTest = { id: string; name: string; page: string; steps: TestStep[]; answers?: TestAnswer[] };

export const MAX_TESTS = 100;
export const MAX_STEPS = 200;
export const TEST_ROOT = 'test/vibeforge';
export const stepLabels: Record<TestStep['type'], string> = { tap: 'Tap', enterText: 'Enter text', seeText: 'Text shows', seeWidget: 'Widget shows', wait: 'Wait' };
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Checks the shape only. A widget, page or call that is gone fails the test when it runs, not the app. */
export function checkTests(tests: unknown, fail: (message: string) => never) {
  if (tests === undefined) return;
  if (!Array.isArray(tests) || !tests.length || tests.length > MAX_TESTS) fail(`An app can have 1 to ${MAX_TESTS} tests.`);
  const ids = new Set<string>();
  const names = new Set<string>();
  const only = (value: unknown, keys: string[]) => Boolean(value) && typeof value === 'object' && Object.keys(value as object).every((key) => keys.includes(key));
  const line = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
  for (const test of tests as AppTest[]) {
    if (!only(test, ['id', 'name', 'page', 'steps', 'answers']) || typeof test.id !== 'string' || !idPattern.test(test.id) || ids.has(test.id)) fail('A test is invalid.');
    ids.add(test.id);
    if (!line(test.name, 80) || !test.name.trim() || /[\r\n]/.test(test.name)) fail('Tests need a name of 1 to 80 characters.');
    if (names.has(test.name.trim().toLowerCase())) fail(`There is already a test named ${test.name}.`);
    names.add(test.name.trim().toLowerCase());
    if (typeof test.page !== 'string' || !idPattern.test(test.page)) fail(`${test.name} needs a page to start on.`);
    if (!Array.isArray(test.steps) || test.steps.length > MAX_STEPS) fail(`${test.name} can have at most ${MAX_STEPS} steps.`);
    for (const step of test.steps) {
      const widget = () => typeof (step as { widget?: unknown }).widget === 'string' && idPattern.test((step as { widget: string }).widget);
      const valid = step?.type === 'tap' ? only(step, ['type', 'widget']) && widget()
        : step?.type === 'enterText' ? only(step, ['type', 'widget', 'text']) && widget() && line(step.text, 2000)
          : step?.type === 'seeText' ? only(step, ['type', 'text', 'shown']) && line(step.text, 2000) && step.text.length > 0 && typeof step.shown === 'boolean'
            : step?.type === 'seeWidget' ? only(step, ['type', 'widget', 'shown']) && widget() && typeof step.shown === 'boolean'
              : step?.type === 'wait' && only(step, ['type', 'milliseconds']) && Number.isInteger(step.milliseconds) && step.milliseconds > 0 && step.milliseconds <= 60_000;
      if (!valid) fail(step?.type === 'seeText' && step.text === '' ? `A step of ${test.name} needs the text to look for.` : `A step of ${test.name} is invalid.`);
    }
    if (test.answers !== undefined && (!Array.isArray(test.answers) || !test.answers.length || test.answers.length > 50)) fail(`${test.name} has invalid server answers.`);
    for (const answer of test.answers ?? []) {
      if (!only(answer, ['call', 'status', 'body']) || typeof answer.call !== 'string' || !line(answer.body, 65_536)) fail(`${test.name} has an invalid server answer.`);
      if (!Number.isInteger(answer.status) || (answer.status !== 0 && (answer.status < 100 || answer.status > 599))) fail(`A server answer in ${test.name} has a status from 100 to 599, or 0 for no connection.`);
    }
  }
}

/** Calls a test can answer: plain requests and private calls, not database or sign-in operations. */
export const answerableCalls = (document: BuilderDocument) => (document.api?.calls ?? []).filter((call) => !call.operation);

const widgetLabel = (document: BuilderDocument, id: string) => {
  const widget = document.widgets[id];
  if (!widget) return 'a widget that is no longer in the app';
  const text = typeof widget.props.text === 'string' ? widget.props.text : typeof widget.props.label === 'string' ? widget.props.label : '';
  return widget.name ?? `${widgetDef(widget.type)?.label ?? widget.type}${text ? ` "${text.slice(0, 40)}"` : ''}`;
};
export function describeStep(document: BuilderDocument, step: TestStep): string {
  if (step.type === 'tap') return `Tap ${widgetLabel(document, step.widget)}`;
  if (step.type === 'enterText') return `Enter "${step.text}" in ${widgetLabel(document, step.widget)}`;
  if (step.type === 'seeText') return `"${step.text}" ${step.shown ? 'shows' : 'does not show'}`;
  if (step.type === 'seeWidget') return `${widgetLabel(document, step.widget)} ${step.shown ? 'shows' : 'does not show'}`;
  return `Wait ${step.milliseconds / 1000} s`;
}

const firstPage = (actions: Action[] | undefined): string | undefined => {
  for (const action of actions ?? []) if (action.type === 'navigate') return action.page;
  return undefined;
};
/** What clicking a widget on the canvas adds to a test, and the page the app goes to then. `check` asks what is there instead of using it. */
export function recordStep(document: BuilderDocument, page: Page, clicked: string, check = false): { step: TestStep; page?: string } | undefined {
  const widget = document.widgets[clicked];
  if (!widget || clicked === page.rootId) return undefined;
  if (!check) {
    // A click on the text of a tappable card is a tap on the card.
    for (let id: string | undefined = clicked; id && id !== page.rootId; id = parentOf(document, id)) {
      const { type, actions } = document.widgets[id];
      if (type === 'TextField') return { step: { type: 'enterText', widget: id, text: '' } };
      if (actions?.onTap?.length || type === 'Button' || Object.hasOwn(widgetValueTypes, type)) return { step: { type: 'tap', widget: id }, page: firstPage(actions?.onTap) };
    }
  }
  const { text } = widget.props;
  if (widget.type === 'Text' && typeof text === 'string' && text && !widget.bindings?.text && !widget.itemBindings?.text && !widget.conditional?.text) return { step: { type: 'seeText', text, shown: true } };
  return { step: { type: 'seeWidget', widget: clicked, shown: true } };
}
/** The page a test is on after its steps, as far as the canvas can tell. */
export function pageAfter(document: BuilderDocument, test: AppTest): string {
  return test.steps.reduce((page, step) => (step.type === 'tap' && pageOf(document, step.widget) ? firstPage(document.widgets[step.widget]?.actions?.onTap) ?? page : page), findOwner(document, test.page) ? test.page : document.startPageId);
}

/** File names by test ID, from the test names. */
export function testFiles(tests: AppTest[]): Map<string, string> {
  const taken = new Set<string>(['support']);
  return new Map(tests.map((test) => {
    const base = test.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'app';
    let name = base;
    for (let number = 2; taken.has(name); number++) name = `${base}_${number}`;
    taken.add(name);
    return [test.id, `${TEST_ROOT}/${name}_test.dart`];
  }));
}

export function testDart(document: BuilderDocument, sources: { path: string; content: string }[], dartString: (value: string) => string): { path: string; content: string }[] {
  if (!document.tests?.length) return [];
  const imports = (name: string) => sources.some((file) => file.path.startsWith('lib/') && file.content.includes(`package:${name}/`));
  const http = Boolean(document.api?.calls.length);
  const files = testFiles(document.tests);
  // The URL of a call with any value for its variables, whatever its query.
  const pattern = (id: string): { method: string; url: string } | undefined => {
    const call = findApiCall(document, id);
    if (!call || call.operation) return undefined;
    const quote = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    if (call.private) return { method: 'POST', url: `${quote(`/${privatePath(call.name).replace(/^\/+/, '')}`)}$` };
    const url = withEnvironment(callUrl(document.api!, call), activeEnvironment(document)?.values ?? {}).split('?')[0].replace(new RegExp(urlPlaceholder.source, 'g'), '\u0000');
    return { method: call.method, url: `^${quote(url).replaceAll('\u0000', '[^/?#]*')}(?:[?#].*)?$` };
  };
  const step = (entry: TestStep, index: number): string => {
    const label = dartString(`Step ${index + 1}, ${describeStep(document, entry)}`);
    if ('widget' in entry && !document.widgets[entry.widget]) return `    fail(${dartString(`Step ${index + 1}: the widget is no longer in the app. Change or remove this step in the Builder.`)});`;
    if (entry.type === 'tap') return `    await app.tap(${label}, ${dartString(entry.widget)});`;
    if (entry.type === 'enterText') return `    await app.enterText(${label}, ${dartString(entry.widget)}, ${dartString(entry.text)});`;
    if (entry.type === 'seeText') return `    await app.see(${label}, find.textContaining(${dartString(entry.text)}, findRichText: true), shown: ${entry.shown});`;
    if (entry.type === 'seeWidget') return `    await app.see(${label}, app.widget(${dartString(entry.widget)}), shown: ${entry.shown});`;
    return `    await app.wait(const Duration(milliseconds: ${entry.milliseconds}));`;
  };
  const tests = document.tests.map((test) => {
    const page = document.pages.find((candidate) => candidate.id === test.page);
    const answers = (test.answers ?? []).flatMap((answer) => {
      const match = pattern(answer.call);
      return match ? [`      Answer(${dartString(match.method)}, RegExp(${dartString(match.url)}), ${answer.status}, ${dartString(answer.body)}),`] : [];
    });
    const body = page ? [
      `    final app = await TestApp.start(tester, route: ${dartString(page.route)}${answers.length ? ', answers: [' : ');'}`,
      ...(answers.length ? [...answers, '    ]);'] : []),
      ...test.steps.map(step),
      '    await app.close();',
    ] : [`    fail(${dartString('The page this test starts on is no longer in the app. Choose another one in the Builder.')});`];
    // Nothing after a step that always fails can run.
    const end = body.findIndex((line) => line.trimStart().startsWith('fail('));
    const lines = end < 0 ? body : body.slice(0, end + 1);
    return {
      path: files.get(test.id)!,
      content: dartFile([
        "import 'package:flutter_test/flutter_test.dart';",
        ...(page ? ['', "import 'support.dart';"] : []),
        '', 'void main() {', `  testWidgets(${dartString(test.name)}, (tester) async {`, ...lines, '  });', '}', '',
      ]),
    };
  });
  return [...tests, { path: `${TEST_ROOT}/support.dart`, content: dartFile([
    ...(http ? ["import 'dart:convert';", ''] : []),
    "import 'package:flutter/material.dart';",
    ...(imports('flutter_secure_storage') ? ["import 'package:flutter_secure_storage/flutter_secure_storage.dart';"] : []),
    "import 'package:flutter_test/flutter_test.dart';",
    ...(http ? ["import 'package:http/http.dart' as http;", "import 'package:http/testing.dart';"] : []),
    ...(imports('shared_preferences') ? ["import 'package:shared_preferences/shared_preferences.dart';"] : []),
    ...(http ? ["import '../../lib/vibeforge/api_calls.dart';"] : []),
    "import '../../lib/vibeforge/app.dart';",
    '',
    '/// A fixed answer for a request; status 0 is a server that cannot be reached.',
    'class Answer {',
    '  const Answer(this.method, this.url, this.status, this.body);',
    '  final String method;', '  final RegExp url;', '  final int status;', '  final String body;',
    '}',
    '',
    '/// The app in a test, on a 390 by 844 phone screen. No request leaves the computer.',
    'class TestApp {',
    '  TestApp._(this.tester);',
    '',
    '  final WidgetTester tester;',
    '  final List<String> _unanswered = [];',
    '  void Function(FlutterErrorDetails)? _report;',
    '',
    '  static Future<TestApp> start(WidgetTester tester, {required String route, List<Answer> answers = const []}) async {',
    '    final app = TestApp._(tester);',
    '    tester.view.devicePixelRatio = 3;',
    '    tester.view.physicalSize = const Size(390 * 3, 844 * 3);',
    '    addTearDown(tester.view.reset);',
    '    tester.platformDispatcher.defaultRouteNameTestValue = route;',
    '    addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);',
    ...(imports('shared_preferences') ? ['    SharedPreferences.setMockInitialValues({});'] : []),
    ...(imports('flutter_secure_storage') ? ['    FlutterSecureStorage.setMockInitialValues({});'] : []),
    ...(http ? [
      '    apiClient = MockClient((request) async {',
      '      for (final answer in answers) {',
      '        if (answer.method != request.method || !answer.url.hasMatch(request.url.toString())) continue;',
      "        if (answer.status == 0) throw http.ClientException('No connection', request.url);",
      "        return http.Response.bytes(utf8.encode(answer.body), answer.status, headers: {'content-type': 'application/json; charset=utf-8'});",
      '      }',
      "      app._unanswered.add('${request.method} ${request.url}');",
      "      throw http.ClientException('This test has no answer for the request', request.url);",
      '    });',
    ] : []),
    '    // The test font is wider than a real one, so text that fits on a device can overflow here.',
    '    final report = app._report = FlutterError.onError;',
    '    FlutterError.onError = (details) {',
    "      if (!details.exceptionAsString().contains(' overflowed by ')) report?.call(details);",
    '    };',
    '    await app._guard(() async {',
    '      await tester.pumpWidget(const VibeForgeApp());',
    '      await app._settle();',
    '    });',
    '    return app;',
    '  }',
    '',
    '  /// The widget with this ID in the Builder; in a list or a reused component, the first one.',
    '  Finder widget(String id) => find.byWidgetPredicate((widget) {',
    '        final key = widget.key;',
    "        return key is ValueKey<String> && (key.value == 'vf:$id' || key.value.startsWith('vf:$id:'));",
    '      });',
    '',
    '  Future<void> tap(String step, String id) => _step(step, () async {',
    '        await tester.tap(await _reach(widget(id)));',
    '      });',
    '',
    '  Future<void> enterText(String step, String id, String text) => _step(step, () async {',
    '        await tester.enterText(await _reach(find.descendant(of: widget(id), matching: find.byType(EditableText), matchRoot: true)), text);',
    '      });',
    '',
    '  Future<void> see(String step, Finder finder, {required bool shown}) => _step(step, () async {',
    '        if (shown) await _scrollTo(finder);',
    "        expect(finder, shown ? findsWidgets : findsNothing, reason: shown ? 'It is not on the page.' : 'It is on the page.');",
    '      });',
    '',
    '  Future<void> wait(Duration time) => _guard(() async {',
    '        await tester.pump(time);',
    '        await _settle();',
    '      });',
    '',
    '  /// Leave the app, so its timers stop, and make sure every request had an answer.',
    '  Future<void> close() => _guard(() async {',
    '        await tester.pumpWidget(const SizedBox());',
    "        expect(_unanswered, isEmpty, reason: 'The app sent requests this test has no answer for. Add an answer for each in the Builder.');",
    '        FlutterError.onError = _report;',
    '      });',
    '',
    '  Future<void> _step(String step, Future<void> Function() run) => _guard(() async {',
    '        try {',
    '          await run();',
    '        } on TestFailure catch (failure) {',
    "          throw TestFailure('$step failed.\\n${failure.message}${_unanswered.isEmpty ? '' : '\\nRequests without an answer: ${_unanswered.join(', ')}'}');",
    '        }',
    '        await _settle();',
    '      });',
    '',
    "  /// The test framework needs its own error handler back before a test ends.",
    '  Future<void> _guard(Future<void> Function() run) async {',
    '    try {',
    '      await run();',
    '    } catch (_) {',
    '      FlutterError.onError = _report;',
    '      rethrow;',
    '    }',
    '  }',
    '',
    '  Future<Finder> _reach(Finder finder) async {',
    '    await _scrollTo(finder);',
    "    expect(finder, findsWidgets, reason: 'The widget is not on the page.');",
    '    await tester.ensureVisible(finder.first);',
    '    await tester.pump();',
    '    return finder.first;',
    '  }',
    '',
    '  /// Lists build only what is near the screen, so scroll until it is there.',
    '  Future<void> _scrollTo(Finder finder) async {',
    '    final list = find.byType(Scrollable);',
    '    for (var tries = 0; tries < 30 && !tester.any(finder) && tester.any(list); tries++) {',
    '      await tester.drag(list.first, const Offset(0, -400), warnIfMissed: false);',
    '      await tester.pump(const Duration(milliseconds: 300));',
    '    }',
    '  }',
    '',
    '  /// Let requests, routes and animations finish; an animation that repeats is not waited for.',
    '  Future<void> _settle() async {',
    '    for (var frame = 0; frame < 30; frame++) {',
    '      await tester.pump(const Duration(milliseconds: 100));',
    '      if (frame > 2 && !tester.binding.hasScheduledFrame) break;',
    '    }',
    '  }',
    '}',
    '',
  ]) }];
}
