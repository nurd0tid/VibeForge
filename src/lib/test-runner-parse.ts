import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath } from 'node:url';

// Pure parsing for the Code Workspace test runner (src/lib/test-runner.ts): static discovery of test/describe/group
// calls in JavaScript, TypeScript and Dart sources, and the mapping of each framework's machine output (node:test
// reporter lines, Jest/Vitest JSON, Dart/Flutter JSON events) to one result shape. Nothing here touches the disk.

export type TestFramework = 'node' | 'vitest' | 'jest' | 'flutter' | 'dart';
export type TestStatus = 'idle' | 'running' | 'passed' | 'failed' | 'skipped';
export type TestKind = 'suite' | 'test';

export type TestItem = {
  /** `<project-relative file>::<names joined by " > ">`: stable while the names do not change. */
  id: string;
  name: string;
  /** Names from the outermost suite to this item. */
  path: string[];
  kind: TestKind;
  line: number;
  modifier?: 'skip' | 'only' | 'todo' | 'each';
  children: TestItem[];
};

export type TestFile = { file: string; relative: string; framework: TestFramework; items: TestItem[] };

export type TestResult = {
  id: string;
  file: string;
  path: string[];
  kind: TestKind | 'file';
  status: TestStatus;
  durationMs?: number;
  message?: string;
  stack?: string;
  expected?: string;
  actual?: string;
  line?: number;
};

export const SEPARATOR = ' > ';
export const testId = (relative: string, path: string[]) => `${relative.replace(/\\/g, '/')}::${path.join(SEPARATOR)}`;
export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------------------------------------------ static discovery

type Call = { keyword: string; modifiers: string[]; name: string; open: number; end: number; line: number; nameEnd: number };

const JS_CALL = /(describe|suite|context|it|test|specify)((?:\s*\.\s*(?:skip|only|todo|concurrent|sequential|fails|failing|each|skipIf|runIf))*)\s*/y;
const DART_CALL = /(group|testWidgets|testGoldens|test)\s*/y;
const SUITES = new Set(['describe', 'suite', 'context', 'group']);
const isIdent = (char: string | undefined) => !!char && /[\w$]/.test(char);

/** Reads a string literal starting at `index`; returns its text (escapes resolved loosely) and the index after it. */
function readString(text: string, index: number, dart: boolean): { value: string; end: number } | null {
  let raw = false;
  let i = index;
  if (dart && text[i] === 'r' && (text[i + 1] === '"' || text[i + 1] === "'")) { raw = true; i++; }
  const quote = text[i];
  if (quote !== '"' && quote !== "'" && (dart || quote !== '`')) return null;
  const triple = dart && text.startsWith(quote.repeat(3), i);
  const close = triple ? quote.repeat(3) : quote;
  i += close.length;
  let value = '';
  while (i < text.length) {
    if (text.startsWith(close, i)) return { value, end: i + close.length };
    const char = text[i];
    if (!raw && char === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      i += 2;
      continue;
    }
    if (!triple && char === '\n' && quote !== '`') return null;
    value += char;
    i++;
  }
  return null;
}

/**
 * Finds framework calls in source code with the span of their argument list, skipping comments, strings, template
 * literals and (for JavaScript) regular-expression literals, so a name inside a string is never taken for a test.
 */
function scanCalls(text: string, dart: boolean): Call[] {
  const calls: Call[] = [];
  const parens: { index: number; call?: Call }[] = [];
  // Template literal / interpolation nesting: 'code' frames hold a brace depth, 'template' frames are inside strings.
  const modes: { kind: 'code' | 'template' | 'dartString'; depth: number; quote?: string }[] = [{ kind: 'code', depth: 0 }];
  let lastSignificant = '';
  const lineStarts: number[] = [0];
  for (let k = 0; k < text.length; k++) if (text[k] === '\n') lineStarts.push(k + 1);
  const lineOf = (index: number) => {
    let low = 0, high = lineStarts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (lineStarts[mid] <= index) low = mid; else high = mid - 1; }
    return low + 1;
  };
  let i = 0;
  while (i < text.length) {
    const mode = modes[modes.length - 1];
    const char = text[i];
    if (mode.kind === 'template' || mode.kind === 'dartString') {
      const quote = mode.quote ?? '`';
      if (char === '\\' && !(mode.kind === 'dartString' && quote.startsWith('r'))) { i += 2; continue; }
      if (text.startsWith(quote, i)) { modes.pop(); i += quote.length; lastSignificant = 'x'; continue; }
      if (char === '$' && text[i + 1] === '{') { modes.push({ kind: 'code', depth: 0 }); i += 2; continue; }
      i++;
      continue;
    }
    if (/\s/.test(char)) { i++; continue; }
    if (char === '/' && text[i + 1] === '/') { const next = text.indexOf('\n', i); i = next < 0 ? text.length : next; continue; }
    if (char === '/' && text[i + 1] === '*') {
      const next = text.indexOf('*/', i + 2);
      const stop = next < 0 ? text.length : next + 2;
      i = stop;
      continue;
    }
    if (dart && (char === '"' || char === "'" || (char === 'r' && (text[i + 1] === '"' || text[i + 1] === "'") && !isIdent(text[i - 1])))) {
      const rawPrefix = char === 'r' ? 'r' : '';
      const start = i + rawPrefix.length;
      const q = text[start];
      const quote = text.startsWith(q.repeat(3), start) ? q.repeat(3) : q;
      if (rawPrefix) {
        const close = text.indexOf(quote, start + quote.length);
        const stop = close < 0 ? text.length : close + quote.length;
        i = stop;
      } else {
        modes.push({ kind: 'dartString', depth: 0, quote });
        i = start + quote.length;
      }
      lastSignificant = 'x';
      continue;
    }
    if (!dart && (char === '"' || char === "'")) {
      let k = i + 1;
      while (k < text.length && text[k] !== char && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1;
      i = k + 1;
      lastSignificant = 'x';
      continue;
    }
    if (!dart && char === '`') { modes.push({ kind: 'template', depth: 0, quote: '`' }); i++; continue; }
    if (!dart && char === '/' && (!lastSignificant || /[(,=:[!&|?{};+\-*%<>~^]/.test(lastSignificant))) {
      // A regular-expression literal.
      let k = i + 1, inClass = false;
      while (k < text.length && text[k] !== '\n') {
        if (text[k] === '\\') { k += 2; continue; }
        if (text[k] === '[') inClass = true;
        else if (text[k] === ']') inClass = false;
        else if (text[k] === '/' && !inClass) break;
        k++;
      }
      i = k + 1;
      while (isIdent(text[i])) i++;
      lastSignificant = 'x';
      continue;
    }
    if (char === '{') { mode.depth++; i++; lastSignificant = char; continue; }
    if (char === '}') {
      if (mode.depth === 0 && modes.length > 1) { modes.pop(); i++; continue; }
      mode.depth--; i++; lastSignificant = char; continue;
    }
    if (char === '(') { parens.push({ index: i }); i++; lastSignificant = char; continue; }
    if (char === ')') {
      const open = parens.pop();
      if (open?.call) open.call.end = i;
      i++; lastSignificant = char; continue;
    }
    if (isIdent(char) && !isIdent(text[i - 1]) && text[i - 1] !== '.') {
      const pattern = dart ? DART_CALL : JS_CALL;
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      if (match) {
        let k = pattern.lastIndex;
        const modifiers = (match[2] ?? '').split('.').map((part) => part.trim()).filter(Boolean);
        // `it.each(table)(name, fn)` / it.each`table`(name, fn): skip the table, the name comes in the second call.
        if (modifiers.includes('each') || modifiers.includes('skipIf') || modifiers.includes('runIf')) {
          if (text[k] === '`') { const close = text.indexOf('`', k + 1); k = close < 0 ? text.length : close + 1; }
          else if (text[k] === '(') {
            let depth = 0;
            for (; k < text.length; k++) { if (text[k] === '(') depth++; else if (text[k] === ')' && --depth === 0) { k++; break; } }
          }
          while (/\s/.test(text[k] ?? '')) k++;
        }
        if (text[k] === '(') {
          let n = k + 1;
          while (/\s/.test(text[n] ?? '')) n++;
          const literal = readString(text, n, dart);
          if (literal) {
            const call: Call = { keyword: match[1], modifiers, name: literal.value.trim(), open: k, end: text.length, line: lineOf(i), nameEnd: literal.end };
            calls.push(call);
            parens.push({ index: k, call });
            i = literal.end;
            lastSignificant = 'x';
            continue;
          }
        }
      }
      while (isIdent(text[i])) i++;
      lastSignificant = 'x';
      continue;
    }
    lastSignificant = char;
    i++;
  }
  return calls;
}

/** The suites and tests of one source file, nested by where each call's argument list ends. */
export function parseTestSource(text: string, relative: string, language: 'js' | 'dart'): TestItem[] {
  const dart = language === 'dart';
  const calls = scanCalls(text, dart).sort((a, b) => a.open - b.open);
  const roots: TestItem[] = [];
  const stack: { call: Call; item: TestItem }[] = [];
  const seen = new Map<string, number>();
  for (const call of calls) {
    while (stack.length && stack[stack.length - 1].call.end < call.open) stack.pop();
    const parent = stack[stack.length - 1];
    let name = call.name || '(unnamed)';
    const pathKey = [...(parent?.item.path ?? []), name].join(SEPARATOR);
    const count = (seen.get(pathKey) ?? 0) + 1;
    seen.set(pathKey, count);
    if (count > 1) name = `${name} #${count}`;
    const path = [...(parent?.item.path ?? []), name];
    const modifier = call.modifiers.includes('skip') ? 'skip' : call.modifiers.includes('only') ? 'only' : call.modifiers.includes('todo') ? 'todo'
      : call.modifiers.includes('each') ? 'each' : undefined;
    const item: TestItem = { id: testId(relative, path), name, path, kind: SUITES.has(call.keyword) ? 'suite' : 'test', line: call.line, children: [] };
    if (modifier) item.modifier = modifier;
    if (dart && item.kind === 'test' && /\bskip\s*:\s*(?:true|['"])/.test(text.slice(call.nameEnd, call.end))) item.modifier = 'skip';
    (parent ? parent.item.children : roots).push(item);
    stack.push({ call, item });
  }
  return roots;
}

export function countTests(items: TestItem[]): number {
  return items.reduce((sum, item) => sum + (item.kind === 'test' ? 1 : 0) + countTests(item.children), 0);
}

// ------------------------------------------------------------------------------------------------ failures

const clean = (value: unknown, limit = 8000) => typeof value === 'string' ? stripVTControlCharacters(value).slice(0, limit) : undefined;

/** Expected/actual values from common assertion messages (Jest, Vitest, node:assert diffs, Dart matchers). */
export function expectedActual(message: string | undefined): { expected?: string; actual?: string } {
  if (!message) return {};
  const pair = /Expected(?: value)?:\s*(.+)\n\s*(?:Received(?: value)?|Actual):\s*(.+)/.exec(message);
  if (pair) return { expected: pair[1].trim(), actual: pair[2].trim() };
  const strict = /\n\n?(.+) !== (.+)\n/.exec(message);
  if (strict) return { actual: strict[1].trim(), expected: strict[2].trim() };
  return {};
}

/** Splits a Jest/Vitest failure text into the message and the stack frames that follow it. */
function splitFailure(text: string) {
  const lines = clean(text)!.split('\n');
  const first = lines.findIndex((line) => /^\s+at /.test(line));
  return first < 0 ? { message: lines.join('\n').trim() } : { message: lines.slice(0, first).join('\n').trim(), stack: lines.slice(first).join('\n').trim() };
}

// ------------------------------------------------------------------------------------------------ node:test

/** The reporter module given to `node --test --test-reporter`: one marked JSON line per event the runner needs. */
export const NODE_REPORTER_MARK = '\u001eVFTEST ';
export const NODE_REPORTER_SOURCE = `import { inspect } from 'node:util';
const mark = ${JSON.stringify(NODE_REPORTER_MARK)};
const show = (value) => typeof value === 'string' ? value : inspect(value, { depth: 4, breakLength: 120 });
export default async function* reporter(source) {
  for await (const event of source) {
    const data = event.data || {};
    if (event.type === 'test:stdout' || event.type === 'test:stderr') { yield mark + JSON.stringify({ type: 'output', text: String(data.message || '') }) + '\\n'; continue; }
    if (event.type !== 'test:start' && event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const error = data.details && data.details.error;
    const cause = error && error.cause && typeof error.cause === 'object' ? error.cause : error;
    yield mark + JSON.stringify({
      type: event.type, name: data.name, nesting: data.nesting, file: data.file, line: data.line,
      kind: data.details && data.details.type, duration: data.details && data.details.duration_ms,
      skip: Boolean(data.skip), todo: Boolean(data.todo),
      error: error ? { message: String((cause && cause.message) || error.message || error), stack: cause && cause.stack ? String(cause.stack) : undefined,
        failureType: error.failureType, expected: cause && 'expected' in cause ? show(cause.expected) : undefined, actual: cause && 'actual' in cause ? show(cause.actual) : undefined } : undefined,
    }) + '\\n';
  }
}
`;

type NodeEvent = { type: string; name?: string; nesting?: number; file?: string; line?: number; kind?: string; duration?: number; skip?: boolean; todo?: boolean; text?: string;
  error?: { message?: string; stack?: string; failureType?: string; expected?: string; actual?: string } };

/** Turns reporter lines into results; keeps the suite names of each file to build full paths. */
export class NodeReporterParser {
  private stacks = new Map<string, string[]>();
  private relative: (file: string) => string;
  private display: (file: string) => string;
  constructor(relative: (file: string) => string, display: (file: string) => string) { this.relative = relative; this.display = display; }

  line(text: string): { result?: TestResult; output?: string } {
    const at = text.indexOf(NODE_REPORTER_MARK);
    if (at < 0) return { output: text };
    let event: NodeEvent;
    try { event = JSON.parse(text.slice(at + NODE_REPORTER_MARK.length)); } catch { return { output: text }; }
    if (event.type === 'output') return { output: event.text ?? '' };
    if (!event.file || typeof event.name !== 'string') return {};
    const nesting = event.nesting ?? 0;
    const stack = this.stacks.get(event.file) ?? [];
    this.stacks.set(event.file, stack);
    const path = [...stack.slice(0, nesting), event.name];
    const base = { id: testId(this.relative(event.file), path), file: this.display(event.file), path, line: event.line };
    if (event.type === 'test:start') {
      stack.length = nesting;
      stack[nesting] = event.name;
      return { result: { ...base, kind: 'test', status: 'running' } };
    }
    const kind: TestKind = event.kind === 'suite' ? 'suite' : 'test';
    const status: TestStatus = event.skip || event.todo ? 'skipped' : event.type === 'test:pass' ? 'passed' : 'failed';
    const result: TestResult = { ...base, kind, status, durationMs: event.duration === undefined ? undefined : Math.round(event.duration * 10) / 10 };
    if (status === 'failed' && event.error) {
      result.message = clean(event.error.message);
      result.stack = clean(event.error.stack);
      const pair = expectedActual(result.message);
      result.expected = clean(event.error.expected) ?? pair.expected;
      result.actual = clean(event.error.actual) ?? pair.actual;
    }
    return { result };
  }
}

// ------------------------------------------------------------------------------------------------ Jest / Vitest

type JestAssertion = { ancestorTitles?: string[]; title: string; status: string; duration?: number | null; failureMessages?: string[]; location?: { line: number; column: number } | null };
type JestReport = { testResults?: { name?: string; testFilePath?: string; status?: string; message?: string; assertionResults?: JestAssertion[] }[] };

/** Results from Jest's `--json` or Vitest's `--reporter=json` report (the same shape). */
export function parseJestReport(report: unknown, relative: (file: string) => string, display: (file: string) => string): TestResult[] {
  const data = report as JestReport;
  const results: TestResult[] = [];
  for (const file of data?.testResults ?? []) {
    const name = file.name ?? file.testFilePath;
    if (!name) continue;
    const rel = relative(name);
    const assertions = file.assertionResults ?? [];
    for (const assertion of assertions) {
      const path = [...(assertion.ancestorTitles ?? []), assertion.title];
      const status: TestStatus = assertion.status === 'passed' ? 'passed' : assertion.status === 'failed' ? 'failed' : 'skipped';
      const result: TestResult = { id: testId(rel, path), file: display(name), path, kind: 'test', status, durationMs: assertion.duration ?? undefined, line: assertion.location?.line };
      if (status === 'failed') {
        const failure = splitFailure((assertion.failureMessages ?? []).join('\n\n') || 'The test failed.');
        Object.assign(result, failure, expectedActual(failure.message));
      }
      results.push(result);
    }
    // A file that failed to load (syntax error, missing module) has no assertions; report it on the file.
    if (file.status === 'failed' && !assertions.some((assertion) => assertion.status === 'failed')) {
      results.push({ id: testId(rel, []), file: display(name), path: [], kind: 'file', status: 'failed', ...splitFailure(file.message || 'The test file failed to run.') });
    }
  }
  return results;
}

// ------------------------------------------------------------------------------------------------ Dart / Flutter

type DartGroup = { id: number; name: string; parentID: number | null };
type DartTest = { id: number; name: string; suiteID: number; groupIDs: number[]; line: number | null; url: string | null; root_line?: number | null; root_url?: string | null; metadata?: { skip?: boolean } };

/** Maps `flutter test --machine` / `dart test --reporter json` events to results. */
export class DartEventParser {
  private suites = new Map<number, string>();
  private groups = new Map<number, DartGroup>();
  private tests = new Map<number, DartTest & { start: number; errors: { error: string; stackTrace?: string }[] }>();
  private relative: (file: string) => string;
  private display: (file: string) => string;
  constructor(relative: (file: string) => string, display: (file: string) => string) { this.relative = relative; this.display = display; }

  private fileOf(test: DartTest) {
    const fromUrl = (url: string | null | undefined) => {
      if (!url?.startsWith('file:')) return undefined;
      try { return fileURLToPath(url); } catch { return undefined; }
    };
    return this.suites.get(test.suiteID) ?? fromUrl(test.root_url) ?? fromUrl(test.url) ?? '';
  }

  /** The group names of a test (without the unnamed root group), each without its parent's prefix, then the test's own name. */
  private pathOf(test: DartTest) {
    const groups = test.groupIDs.map((id) => this.groups.get(id)).filter((group): group is DartGroup => !!group && !!group.name);
    const names: string[] = [];
    let prefix = '';
    for (const group of groups) {
      names.push(prefix && group.name.startsWith(`${prefix} `) ? group.name.slice(prefix.length + 1) : group.name);
      prefix = group.name;
    }
    names.push(prefix && test.name.startsWith(`${prefix} `) ? test.name.slice(prefix.length + 1) : test.name);
    return names;
  }

  line(text: string): { result?: TestResult; output?: string; done?: boolean } {
    let event: Record<string, unknown>;
    try { event = JSON.parse(text); } catch { return { output: text }; }
    if (!event || typeof event !== 'object' || Array.isArray(event)) return {};
    const time = typeof event.time === 'number' ? event.time : 0;
    switch (event.type) {
      case 'suite': {
        const suite = event.suite as { id: number; path?: string };
        if (suite?.path) this.suites.set(suite.id, suite.path);
        return {};
      }
      case 'group': {
        const group = event.group as DartGroup;
        if (group) this.groups.set(group.id, group);
        return {};
      }
      case 'testStart': {
        const test = event.test as DartTest;
        if (!test) return {};
        this.tests.set(test.id, { ...test, start: time, errors: [] });
        if (test.name.startsWith('loading ') && test.line === null) return {};
        const file = this.fileOf(test);
        const path = this.pathOf(test);
        return { result: { id: testId(this.relative(file), path), file: this.display(file), path, kind: 'test', status: 'running', line: this.lineOf(test, file) } };
      }
      case 'error': {
        const test = this.tests.get(event.testID as number);
        test?.errors.push({ error: String(event.error ?? ''), stackTrace: typeof event.stackTrace === 'string' ? event.stackTrace : undefined });
        return {};
      }
      case 'print':
        return { output: String(event.message ?? '') };
      case 'testDone': {
        const test = this.tests.get(event.testID as number);
        if (!test) return {};
        const file = this.fileOf(test);
        const failed = event.result !== 'success';
        if (event.hidden) {
          // The hidden "loading <file>" test: only its failure (the file does not compile) is worth reporting.
          if (!failed) return {};
          return { result: { id: testId(this.relative(file), []), file: this.display(file), path: [], kind: 'file', status: 'failed',
            message: clean(test.errors.map((item) => item.error).join('\n\n')) || 'The test file failed to load.', stack: clean(test.errors[0]?.stackTrace) } };
        }
        const path = this.pathOf(test);
        const status: TestStatus = event.skipped ? 'skipped' : failed ? 'failed' : 'passed';
        const result: TestResult = { id: testId(this.relative(file), path), file: this.display(file), path, kind: 'test', status, durationMs: Math.max(0, time - test.start), line: this.lineOf(test, file) };
        if (failed) {
          result.message = clean(test.errors.map((item) => item.error).join('\n\n')) || 'The test failed.';
          result.stack = clean(test.errors.map((item) => item.stackTrace).filter(Boolean).join('\n\n'));
          Object.assign(result, expectedActual(result.message));
        }
        return { result };
      }
      case 'done':
        return { done: true };
      default:
        return {};
    }
  }

  private lineOf(test: DartTest, file: string) {
    // `line` points at the test call when it is in the test file itself; `root_line` when it was declared via a helper.
    const inFile = (url: string | null | undefined) => !!url && url.startsWith('file:') && (() => { try { return fileURLToPath(url) === file; } catch { return false; } })();
    if (inFile(test.url) && test.line) return test.line;
    if (inFile(test.root_url) && test.root_line) return test.root_line;
    return test.line ?? undefined;
  }
}
