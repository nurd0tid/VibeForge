import assert from 'node:assert/strict';
import test from 'node:test';
import { DartEventParser, expectedActual, NodeReporterParser, NODE_REPORTER_MARK, parseJestReport, parseTestSource, type TestItem } from './test-runner-parse.ts';

const flat = (items: TestItem[]): { id: string; kind: string; line: number; modifier?: string }[] =>
  items.flatMap((item) => [{ id: item.id, kind: item.kind, line: item.line, ...(item.modifier ? { modifier: item.modifier } : {}) }, ...flat(item.children)]);

test('JS parser nests describe/it by the span of each call and keeps modifiers and template names', () => {
  const source = [
    "import { describe, it, expect } from 'vitest';",            // 1
    '// it("commented out", () => {})',                          // 2
    "const note = 'test(\"in a string\")';",                      // 3
    "describe('Cart', () => {",                                   // 4
    "  it('adds an item', () => { expect(add(/\\(/, 1)).toBe(1); });", // 5
    '  describe.skip(`totals ${currency}`, () => {',              // 6
    "    test.only('sums', async () => {",                        // 7
    '      const text = `it("not a test")`;',                     // 8
    '    });',                                                    // 9
    '  });',                                                      // 10
    "  it.each([[1, 2], [3, 4]])('maps %i to %i', (a, b) => {});", // 11
    "  it.todo('later');",                                        // 12
    '});',                                                        // 13
    "test('top level', () => {});",                               // 14
    "test('top level', () => {});",                               // 15
  ].join('\n');
  assert.deepEqual(flat(parseTestSource(source, 'src/cart.test.ts', 'js')), [
    { id: 'src/cart.test.ts::Cart', kind: 'suite', line: 4 },
    { id: 'src/cart.test.ts::Cart > adds an item', kind: 'test', line: 5 },
    { id: 'src/cart.test.ts::Cart > totals ${currency}', kind: 'suite', line: 6, modifier: 'skip' },
    { id: 'src/cart.test.ts::Cart > totals ${currency} > sums', kind: 'test', line: 7, modifier: 'only' },
    { id: 'src/cart.test.ts::Cart > maps %i to %i', kind: 'test', line: 11, modifier: 'each' },
    { id: 'src/cart.test.ts::Cart > later', kind: 'test', line: 12, modifier: 'todo' },
    { id: 'src/cart.test.ts::top level', kind: 'test', line: 14 },
    { id: 'src/cart.test.ts::top level #2', kind: 'test', line: 15 },
  ]);
});

test('JS parser ignores calls whose name is not a literal and identifiers that only start with a keyword', () => {
  const source = "items.forEach((item) => test(item.name, () => {}));\ntesting('x');\nsuite('S', function () { specify('one', () => {}); });\n";
  assert.deepEqual(flat(parseTestSource(source, 'a.spec.js', 'js')).map((item) => item.id), ['a.spec.js::S', 'a.spec.js::S > one']);
});

test('Dart parser handles groups, testWidgets, raw and interpolated strings, comments and skip:', () => {
  const source = [
    "import 'package:flutter_test/flutter_test.dart';",     // 1
    'void main() {',                                        // 2
    "  // test('commented', () {});",                       // 3
    "  group('Counter', () {",                              // 4
    "    test('starts at \\'zero\\'', () {",                 // 5
    "      final s = 'test(\"no\") \${value}';",             // 6
    '    });',                                              // 7
    "    testWidgets(r'renders $title', (tester) async {", // 8
    '      await tester.pump();',                           // 9
    '    });',                                              // 10
    "    test('skipped', () {}, skip: true);",              // 11
    '  });',                                                // 12
    '  test("outside", () {});',                            // 13
    '}',
  ].join('\n');
  assert.deepEqual(flat(parseTestSource(source, 'test/counter_test.dart', 'dart')), [
    { id: 'test/counter_test.dart::Counter', kind: 'suite', line: 4 },
    { id: "test/counter_test.dart::Counter > starts at 'zero'", kind: 'test', line: 5 },
    { id: 'test/counter_test.dart::Counter > renders $title', kind: 'test', line: 8 },
    { id: 'test/counter_test.dart::Counter > skipped', kind: 'test', line: 11, modifier: 'skip' },
    { id: 'test/counter_test.dart::outside', kind: 'test', line: 13 },
  ]);
});

const same = (file: string) => file.replace(/^\/p\//, '');
const show = (file: string) => `/client/${same(file)}`;

test('node:test reporter lines become results with suite paths, durations and assertion details', () => {
  const parser = new NodeReporterParser(same, show);
  const line = (value: object) => `${NODE_REPORTER_MARK}${JSON.stringify(value)}`;
  const file = '/p/a.test.mjs';
  assert.equal(parser.line(line({ type: 'test:start', name: 'math', nesting: 0, file, line: 4 })).result?.status, 'running');
  parser.line(line({ type: 'test:start', name: 'fails', nesting: 1, file, line: 5 }));
  const failed = parser.line(line({ type: 'test:fail', name: 'fails', nesting: 1, file, line: 5, kind: 'test', duration: 1.234,
    error: { message: 'Expected values to be strictly equal:\n\n2 !== 3\n', stack: 'AssertionError\n    at a.test.mjs:5', expected: '3', actual: '2' } })).result;
  assert.deepEqual(failed, { id: 'a.test.mjs::math > fails', file: '/client/a.test.mjs', path: ['math', 'fails'], line: 5, kind: 'test', status: 'failed', durationMs: 1.2,
    message: 'Expected values to be strictly equal:\n\n2 !== 3\n', stack: 'AssertionError\n    at a.test.mjs:5', expected: '3', actual: '2' });
  assert.equal(parser.line(line({ type: 'test:pass', name: 'skipme', nesting: 1, file, skip: true, kind: 'test' })).result?.status, 'skipped');
  const suite = parser.line(line({ type: 'test:fail', name: 'math', nesting: 0, file, kind: 'suite', error: { message: '1 subtest failed' } })).result;
  assert.equal(suite?.kind, 'suite');
  assert.equal(suite?.id, 'a.test.mjs::math');
  assert.deepEqual(parser.line('plain output'), { output: 'plain output' });
});

test('Jest/Vitest JSON reports map assertions, locations, failures and files that failed to load', () => {
  // Shape of `jest --json --testLocationInResults` (Vitest's json reporter writes the same fields).
  const report = {
    numFailedTests: 1,
    testResults: [
      { name: '/p/src/sum.test.ts', status: 'failed', message: '', assertionResults: [
        { ancestorTitles: ['sum'], title: 'adds', fullName: 'sum adds', status: 'passed', duration: 3, failureMessages: [], location: { line: 4, column: 3 } },
        { ancestorTitles: ['sum'], title: 'breaks', fullName: 'sum breaks', status: 'failed', duration: 5,
          failureMessages: ['\u001b[31mError: expect(received).toBe(expected) // Object.is equality\n\nExpected: 3\nReceived: 2\u001b[39m\n    at Object.<anonymous> (/p/src/sum.test.ts:8:19)'], location: { line: 7, column: 3 } },
        { ancestorTitles: [], title: 'later', fullName: 'later', status: 'pending', duration: null, failureMessages: [] },
      ] },
      { name: '/p/src/broken.test.ts', status: 'failed', message: 'SyntaxError: Unexpected token (3:4)', assertionResults: [] },
    ],
  };
  const results = parseJestReport(report, same, show);
  assert.deepEqual(results.map((result) => [result.id, result.status, result.line]), [
    ['src/sum.test.ts::sum > adds', 'passed', 4], ['src/sum.test.ts::sum > breaks', 'failed', 7], ['src/sum.test.ts::later', 'skipped', undefined], ['src/broken.test.ts::', 'failed', undefined],
  ]);
  const failure = results[1];
  assert.equal(failure.message, 'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 3\nReceived: 2');
  assert.match(failure.stack ?? '', /sum\.test\.ts:8:19/);
  assert.equal(failure.expected, '3');
  assert.equal(failure.actual, '2');
  assert.equal(results[3].kind, 'file');
  assert.equal(results[3].message, 'SyntaxError: Unexpected token (3:4)');
});

test('Dart JSON events map group paths, failures, skips, prints and compile failures', () => {
  const parser = new DartEventParser(same, show);
  const url = 'file:///p/test/a_test.dart';
  const events = [
    { type: 'suite', suite: { id: 0, path: '/p/test/a_test.dart' } },
    { type: 'testStart', time: 1, test: { id: 1, name: 'loading /p/test/a_test.dart', suiteID: 0, groupIDs: [], line: null, url: null } },
    { type: 'testDone', time: 5, testID: 1, result: 'success', hidden: true, skipped: false },
    { type: 'group', group: { id: 2, name: '', parentID: null } },
    { type: 'group', group: { id: 4, name: 'math', parentID: 2 } },
    { type: 'group', group: { id: 7, name: 'math deep', parentID: 4 } },
    { type: 'testStart', time: 10, test: { id: 5, name: 'math deep fails here', suiteID: 0, groupIDs: [2, 4, 7], line: 8, url } },
    { type: 'print', testID: 5, message: 'hello' },
    { type: 'error', testID: 5, error: 'Expected: <3>\n  Actual: <2>\n', stackTrace: 'test/a_test.dart 9:7  main.<fn>', isFailure: true },
    { type: 'testDone', time: 22, testID: 5, result: 'failure', hidden: false, skipped: false },
    { type: 'testStart', time: 23, test: { id: 6, name: 'math skipped', suiteID: 0, groupIDs: [2, 4], line: 11, url } },
    { type: 'testDone', time: 24, testID: 6, result: 'success', hidden: false, skipped: true },
    { type: 'done', success: false },
  ].map((event) => parser.line(JSON.stringify(event)));
  const results = events.flatMap((event) => (event.result ? [event.result] : []));
  assert.deepEqual(results.map((result) => [result.id, result.status, result.line]), [
    ['test/a_test.dart::math > deep > fails here', 'running', 8],
    ['test/a_test.dart::math > deep > fails here', 'failed', 8],
    ['test/a_test.dart::math > skipped', 'running', 11],
    ['test/a_test.dart::math > skipped', 'skipped', 11],
  ]);
  assert.equal(results[1].durationMs, 12);
  assert.equal(results[1].expected, '<3>');
  assert.equal(results[1].actual, '<2>');
  assert.equal(results[1].file, '/client/test/a_test.dart');
  assert.ok(events.some((event) => event.output === 'hello'));
  assert.ok(events.at(-1)?.done);
  assert.deepEqual(parser.line('[{"event":"test.startedProcess"}]'), {});
  assert.deepEqual(parser.line('Running "flutter pub get"'), { output: 'Running "flutter pub get"' });

  const broken = new DartEventParser(same, show);
  for (const event of [
    { type: 'suite', suite: { id: 0, path: '/p/test/b_test.dart' } },
    { type: 'testStart', time: 1, test: { id: 1, name: 'loading /p/test/b_test.dart', suiteID: 0, groupIDs: [], line: null, url: null } },
    { type: 'error', testID: 1, error: "test/b_test.dart:3:1: Error: Expected ';'", stackTrace: '' },
  ]) broken.line(JSON.stringify(event));
  const failedLoad = broken.line(JSON.stringify({ type: 'testDone', time: 3, testID: 1, result: 'error', hidden: true, skipped: false })).result;
  assert.deepEqual([failedLoad?.id, failedLoad?.kind, failedLoad?.status], ['test/b_test.dart::', 'file', 'failed']);
  assert.match(failedLoad?.message ?? '', /Expected ';'/);
});

test('expected/actual extraction understands Jest, Dart and node:assert messages', () => {
  assert.deepEqual(expectedActual('Expected: "a"\nReceived: "b"'), { expected: '"a"', actual: '"b"' });
  assert.deepEqual(expectedActual('Expected: <3>\n  Actual: <2>'), { expected: '<3>', actual: '<2>' });
  assert.deepEqual(expectedActual('Expected values to be strictly equal:\n\n2 !== 3\n'), { actual: '2', expected: '3' });
  assert.deepEqual(expectedActual('boom'), {});
});
