import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { allowedCommand, createDapReader, devToolsUrl, encodeDap, localVmService } from './debug-protocol.ts';
import { confinePaths, findDart, sessionDevTools, stopDevTools, findFlutter, mapPaths, outputLocation, programEndReason, sessionRequest, stopAllSessions, startSession, stopSession, type DebugEventRecord, type Session } from './debug-session.ts';
import { FileAccessError } from './workspace-file-access.ts';

async function project(prefix: string) {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
}

async function removeTree(root: string) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(root, { recursive: true, force: true }); return; }
    catch (error) {
      if (process.platform !== 'win32' || attempt >= 1200 || (error as NodeJS.ErrnoException).code !== 'EBUSY') throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

function processIdsContaining(file: string) {
  if (process.platform !== 'win32') {
    return execFileSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')
      .filter((line) => line.includes(file)).map((line) => Number(line.trim().split(/\s+/)[0]));
  }
  const escaped = file.replace(/'/g, "''");
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${escaped}*' }).ProcessId`], { encoding: 'utf8', windowsHide: true });
  return output.split(/\s+/).filter(Boolean).map(Number).filter(Number.isInteger);
}

/** Resolves with the first event matching `match` at or after `since` (already recorded or still to come). */
function nextEvent(session: Session, match: (event: DebugEventRecord) => boolean, since = 0, timeout = 60000) {
  return new Promise<DebugEventRecord>((resolve, reject) => {
    const known = session.events.find((event) => event.seq > since && match(event));
    if (known) { resolve(known); return; }
    const timer = setTimeout(() => { session.listeners.delete(listener); reject(new Error(`timed out; events: ${session.events.map((event) => event.event === 'output' ? `output ${JSON.stringify((event.body as { output?: string }).output).slice(0, 200)}` : event.event).join(', ')}`)); }, timeout);
    const listener = (event: DebugEventRecord) => {
      if (event.event === 'vibeforge.ended' && !match(event)) { clearTimeout(timer); session.listeners.delete(listener); reject(new Error(`the session ended first: ${JSON.stringify(event.body)}`)); return; }
      if (!match(event)) return;
      clearTimeout(timer); session.listeners.delete(listener); resolve(event);
    };
    session.listeners.add(listener);
  });
}

const stopped = (event: DebugEventRecord) => event.event === 'stopped';
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('DAP framing round-trips and splits chunked messages', () => {
  const read = createDapReader();
  const one = encodeDap({ seq: 1, type: 'event', event: 'output', body: { output: 'héllo' } });
  const two = encodeDap({ seq: 2, type: 'response', request_seq: 1, success: true, command: 'threads', body: { threads: [] } });
  const all = Buffer.concat([one, two]);
  assert.deepEqual(read(all.subarray(0, 10)), []);
  const messages = read(all.subarray(10));
  assert.equal(messages.length, 2);
  assert.equal((messages[0] as { body: { output: string } }).body.output, 'héllo');
  assert.equal(messages[1].type, 'response');
  assert.throws(() => createDapReader()(Buffer.from('X-Nope: 1\r\n\r\n{}')), /Content-Length/);
});

test('only listed requests reach an adapter; hot reload only for Flutter', () => {
  for (const command of ['threads', 'stackTrace', 'variables', 'evaluate', 'setBreakpoints', 'next']) assert.ok(allowedCommand('node', command));
  for (const command of ['launch', 'attach', 'runInTerminal', 'initialize', 'disconnect', 'hotReload']) assert.equal(allowedCommand('dart', command), false, command);
  assert.ok(allowedCommand('flutter', 'hotReload'));
  assert.ok(allowedCommand('flutter', 'hotRestart'));
});

test('DevTools URL is derived from a local VM service URI only', () => {
  assert.equal(devToolsUrl('ws://127.0.0.1:5000/abc=/ws'), `http://127.0.0.1:5000/abc=/devtools/?uri=${encodeURIComponent('ws://127.0.0.1:5000/abc=/ws')}`);
  assert.equal(devToolsUrl('http://127.0.0.1:5000/abc=/'), `http://127.0.0.1:5000/abc=/devtools/?uri=${encodeURIComponent('ws://127.0.0.1:5000/abc=/ws')}`);
  assert.equal(devToolsUrl('ws://example.com:5000/abc=/ws'), undefined);
  assert.equal(devToolsUrl('nonsense'), undefined);
});

test('an attach address must be a VM service on this computer', () => {
  assert.deepEqual(localVmService(' http://127.0.0.1:5000/abc=/ '), { ws: 'ws://127.0.0.1:5000/abc=/ws', origin: 'http://127.0.0.1:5000/', secret: 'abc=' });
  assert.equal(localVmService('ws://127.0.0.1:5000/abc=/ws')?.ws, 'ws://127.0.0.1:5000/abc=/ws');
  assert.equal(localVmService('http://localhost:5000/ws')?.ws, 'ws://127.0.0.1:5000/ws');
  assert.equal(localVmService('http://[::1]:5000/abc=/')?.ws, 'ws://[::1]:5000/abc=/ws');
  for (const address of ['http://example.com:5000/abc=/', 'http://127.0.0.1.example.com:5000/', 'http://user@127.0.0.1:5000/abc=/', 'http://127.0.0.1@example.com:5000/', 'https://127.0.0.1:5000/abc=/',
    'http://127.0.0.1/abc=/', 'http://127.0.0.1:5000/abc=/?x=1', 'http://127.0.0.1:5000/abc=/#x', 'http://127.0.0.1:5000/a/b/c', 'http://0.0.0.0:5000/abc=/', 'file:///tmp/x', 'nonsense', '']) {
    assert.equal(localVmService(address), null, address);
  }
});

test('output locations: only existing files of the project become links', async () => {
  const root = await project('vf-output-');
  const outside = await project('vf-output-other-');
  try {
    await fs.mkdir(path.join(root, 'lib'));
    await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: shop\n');
    await fs.writeFile(path.join(root, 'lib', 'main.dart'), '');
    await fs.writeFile(path.join(outside, 'secret.dart'), '');
    await fs.symlink(path.join(outside, 'secret.dart'), path.join(root, 'lib', 'linked.dart'));
    const session = { root, files: new Map<string, string | null>() };
    const main = path.join(root, 'lib', 'main.dart');
    const at = (text: string) => { const found = outputLocation(session, text); return found && [text.slice(found.start, found.end), found.path, found.line, found.column]; };
    assert.deepEqual(at('#0  _HomeState.build (package:shop/main.dart:91:46)'), ['package:shop/main.dart:91:46', main, 91, 46]);
    const fileLocation = process.platform === 'win32' ? `${main.slice(2)}:33:19` : `file://${main}:33:19`;
    assert.deepEqual(at(`    Home Home:file://${main}:33:19`), [fileLocation, main, 33, 19]);
    assert.deepEqual(at("lib/main.dart:66:15: Error: Expected ';'"), ['lib/main.dart:66:15', main, 66, 15]);
    assert.deepEqual(at(`#3 build (package:flutter/src/widgets/framework.dart:5944:27) at ${main}:7`), [`${process.platform === 'win32' ? main.slice(2) : main}:7`, main, 7, undefined]);
    for (const text of ['package:other/main.dart:1:2', 'lib/missing.dart:1:2', 'lib/linked.dart:1:2', `${outside}/secret.dart:1:2`, '../secret.dart:1', 'file://%zz.dart:1', 'main.dart without a line']) assert.equal(at(text), undefined, text);
    // Processor time, not clock time: other work on the machine must not fail this.
    const started = process.cpuUsage();
    for (let index = 0; index < 1000; index++) outputLocation(session, `${'x'.repeat(5000)} ${index}`);
    for (let index = 0; index < 200; index++) outputLocation(session, `${'a.'.repeat(990)}.dart:9`);
    const { user, system } = process.cpuUsage(started);
    assert.ok(user + system < 2_000_000, `${(user + system) / 1000} ms`);
  } finally {
    await removeTree(root);
    await removeTree(outside);
  }
});

test('paths in debug requests are confined to the project', async () => {
  const root = await project('vf-debug-confine-');
  try {
    await fs.writeFile(path.join(root, 'a.js'), '');
    const mapped = await confinePaths(root, { source: { path: path.join(root, 'a.js') }, breakpoints: [{ line: 1 }] }) as { source: { path: string } };
    assert.equal(mapped.source.path, path.join(root, 'a.js'));
    await assert.rejects(confinePaths(root, { source: { path: '/etc/hosts' } }), FileAccessError);
    await assert.rejects(confinePaths(root, { source: { path: path.join(root, '..', 'x.js') } }), FileAccessError);
    assert.deepEqual(mapPaths({ a: [{ path: 'x' }], path: 'y', other: 'z' }, (file) => file.toUpperCase()), { a: [{ path: 'X' }], path: 'Y', other: 'z' });
    await assert.rejects(startSession(root, root, { kind: 'node', program: '/etc/hosts' }), FileAccessError);
    await assert.rejects(startSession(root, root, { kind: 'node', program: path.join(root, 'missing.js') }), /does not exist/);
    await fs.writeFile(path.join(root, 'a.dart'), '');
    await assert.rejects(startSession(root, root, { kind: 'node', program: path.join(root, 'a.dart') }), /\.js/);
    await assert.rejects(startSession(root, root, { kind: 'flutter', program: path.join(root, 'a.dart'), deviceId: 'x; rm -rf /' }), /device id/);
  } finally {
    await removeTree(root);
  }
});

test('Node.js: breakpoint, stack, variables, evaluate, step, continue to exit', async () => {
  const root = await project('vf-debug-node-');
  const program = path.join(root, 'main.js');
  await fs.writeFile(program, [
    'function add(a, b) {',
    '  const total = a + b;',
    '  return total;',
    '}',
    'const items = { name: "vibe", count: 3 };',
    'const result = add(2, 5);',
    'console.log("result", result, items.name);',
    '',
  ].join('\n'));
  let session: Session | undefined;
  try {
    session = await startSession(root, root, { kind: 'node', program, breakpoints: [{ path: program, lines: [2] }] });
    const verified = session.events.find((event) => event.event === 'vibeforge.breakpoints')?.body as { files: { breakpoints: { verified: boolean; line: number }[] }[] };
    assert.equal(verified.files[0].breakpoints[0].line, 2);
    const hit = await nextEvent(session, stopped);
    // The main module is parsed after the session starts: the breakpoint is verified then (or immediately).
    assert.ok(verified.files[0].breakpoints[0].verified || session.events.some((event) => event.event === 'breakpoint' && (event.body as { breakpoint: { verified: boolean } }).breakpoint.verified));
    assert.equal((hit.body as { reason: string }).reason, 'breakpoint');
    const first = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; name: string; line: number; source: { path: string } }[] };
    assert.equal(first.stackFrames[0].name, 'add');
    assert.equal(first.stackFrames[0].line, 2);
    assert.equal(first.stackFrames[0].source.path, program);

    // Step over: line 3, where total is assigned.
    const mark = session.seq;
    await sessionRequest(session, 'next', { threadId: 1 });
    const stepped = await nextEvent(session, stopped, mark);
    assert.equal((stepped.body as { reason: string }).reason, 'step');
    const { stackFrames } = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; name: string; line: number }[] };
    assert.equal(stackFrames[0].line, 3);
    assert.equal(stackFrames[1].line, 6);
    const { scopes } = await sessionRequest(session, 'scopes', { frameId: stackFrames[0].id }) as { scopes: { name: string; variablesReference: number }[] };
    const local = scopes.find((scope) => scope.name === 'Local')!;
    const { variables } = await sessionRequest(session, 'variables', { variablesReference: local.variablesReference }) as { variables: { name: string; value: string }[] };
    assert.equal(variables.find((item) => item.name === 'total')?.value, '7');
    assert.equal(variables.find((item) => item.name === 'a')?.value, '2');
    const evaluated = await sessionRequest(session, 'evaluate', { expression: 'total * 10', frameId: stackFrames[0].id, context: 'watch' }) as { result: string };
    assert.equal(evaluated.result, '70');
    await assert.rejects(sessionRequest(session, 'evaluate', { expression: 'nope.x', frameId: stackFrames[0].id, context: 'repl' }), /nope/);

    // Step out of add(): back in the top-level code.
    const before = session.seq;
    await sessionRequest(session, 'stepOut', { threadId: 1 });
    await nextEvent(session, stopped, before);
    const next = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; line: number; name: string }[] };
    assert.notEqual(next.stackFrames[0].name, 'add');
    assert.ok(next.stackFrames[0].line >= 6);
    const items = await sessionRequest(session, 'evaluate', { expression: 'items', frameId: next.stackFrames[0].id, context: 'repl' }) as { variablesReference: number };
    assert.ok(items.variablesReference > 0);
    const children = await sessionRequest(session, 'variables', { variablesReference: items.variablesReference }) as { variables: { name: string; value: string }[] };
    assert.equal(children.variables.find((item) => item.name === 'name')?.value, '"vibe"');

    await sessionRequest(session, 'continue', { threadId: 1 });
    const output = await nextEvent(session, (event) => event.event === 'output' && /result 7 vibe/.test(String((event.body as { output?: string }).output)));
    assert.equal((output.body as { category: string }).category, 'stdout');
    const exited = await nextEvent(session, (event) => event.event === 'exited');
    assert.equal((exited.body as { exitCode: number }).exitCode, 0);
    await nextEvent(session, (event) => event.event === 'vibeforge.ended');
    assert.equal(session.state, 'terminated');
  } finally {
    if (session) stopSession(session);
    await removeTree(root);
  }
});

test('Node.js: TypeScript through source maps, conditional breakpoints and logpoints', { timeout: 120000 }, async () => {
  const root = await project('vf-debug-ts-');
  const source = path.join(root, 'src', 'calc.ts');
  await fs.mkdir(path.dirname(source), { recursive: true });
  await fs.writeFile(source, [
    'interface Step { index: number; square: number }',
    '',
    'export function squares(count: number): Step[] {',
    '  const steps: Step[] = [];',
    '  for (let i = 0; i < count; i++) {',
    '    const square: number = i * i;',
    '    steps.push({ index: i, square });',
    '  }',
    '  return steps;',
    '}',
    '',
    'const all = squares(5);',
    'console.log("done", all.length);',
    '',
  ].join('\n'));
  await fs.writeFile(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'commonjs', outDir: 'dist', rootDir: 'src', sourceMap: true, strict: true, types: [] } }));
  const tsc = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  execFileSync(tsc, ['-p', root], { cwd: root, shell: process.platform === 'win32' });
  const program = path.join(root, 'dist', 'calc.js');
  assert.match(await fs.readFile(program, 'utf8'), /sourceMappingURL=calc\.js\.map/);
  let session: Session | undefined;
  try {
    // Line 6 pauses only when i === 3; line 7 is a logpoint that never pauses.
    session = await startSession(root, root, {
      kind: 'node', program,
      breakpoints: [{ path: source, lines: [6, 7], details: [{ line: 6, condition: 'i === 3' }, { line: 7, logMessage: 'step {i} square={square} obj={ {i} }' }] }],
    });
    const hit = await nextEvent(session, stopped);
    assert.equal((hit.body as { reason: string }).reason, 'breakpoint');
    const { stackFrames } = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; name: string; line: number; source: { path: string } }[] };
    assert.equal(stackFrames[0].source.path, source, 'the paused location maps back to the TypeScript file');
    assert.equal(stackFrames[0].line, 6);
    assert.equal(stackFrames[0].name, 'squares');
    const i = await sessionRequest(session, 'evaluate', { expression: 'i', frameId: stackFrames[0].id, context: 'watch' }) as { result: string };
    assert.equal(i.result, '3', 'the condition held only at i === 3');
    const logged = session.events.filter((event) => event.event === 'output').map((event) => String((event.body as { output?: string }).output)).join('');
    assert.match(logged, /step 0 square=0 obj=\{"i":0\}\n[\s\S]*step 2 square=4/, 'the logpoint logged earlier iterations without pausing');
    assert.doesNotMatch(logged, /step 3/);
    await sessionRequest(session, 'continue', { threadId: 1 });
    await nextEvent(session, (event) => event.event === 'output' && /done 5/.test(String((event.body as { output?: string }).output)));
    const after = session.events.filter((event) => event.event === 'output').map((event) => String((event.body as { output?: string }).output)).join('');
    assert.match(after, /step 3 square=9[\s\S]*step 4 square=16/);
    assert.equal(session.events.filter((event) => event.event === 'stopped').length, 1, 'only the conditional breakpoint paused');
    await nextEvent(session, (event) => event.event === 'vibeforge.ended');
  } finally {
    if (session) stopSession(session);
    await removeTree(root);
  }
});

test('Node.js: a .ts program Node runs itself (type stripping) stops on its own lines', { skip: Number(process.versions.node.split('.')[0]) >= 23 ? false : 'Node.js without type stripping', timeout: 60000 }, async () => {
  const root = await project('vf-debug-strip-');
  const program = path.join(root, 'main.ts');
  await fs.writeFile(program, ['type Pair = { a: number; b: number };', 'const pair: Pair = { a: 2, b: 3 };', 'const sum: number = pair.a + pair.b;', 'console.log("sum", sum);', ''].join('\n'));
  let session: Session | undefined;
  try {
    session = await startSession(root, root, { kind: 'node', program, breakpoints: [{ path: program, lines: [4] }] });
    await nextEvent(session, stopped);
    const { stackFrames } = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; line: number; source: { path: string } }[] };
    assert.equal(stackFrames[0].source.path, program);
    assert.equal(stackFrames[0].line, 4);
    assert.equal((await sessionRequest(session, 'evaluate', { expression: 'sum', frameId: stackFrames[0].id, context: 'watch' }) as { result: string }).result, '5');
    await sessionRequest(session, 'continue', { threadId: 1 });
    await nextEvent(session, (event) => event.event === 'vibeforge.ended');
  } finally {
    if (session) stopSession(session);
    await removeTree(root);
  }
});

test('Node.js: stopping a running program kills it', async () => {
  const root = await project('vf-debug-node-stop-');
  const program = path.join(root, 'loop.mjs');
  await fs.writeFile(program, 'setInterval(() => console.log("tick"), 50);\n');
  const session = await startSession(root, root, { kind: 'node', program });
  try {
    await nextEvent(session, (event) => event.event === 'output' && /tick/.test(String((event.body as { output?: string }).output)));
    const pids = processIdsContaining(program);
    assert.ok(pids.length >= 1);
    stopSession(session);
    await nextEvent(session, (event) => event.event === 'vibeforge.ended');
    for (let i = 0; i < 40 && pids.some(alive); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(pids.filter(alive), []);
  } finally {
    await removeTree(root);
  }
});

const dart = findDart(os.tmpdir());
test('Dart: breakpoint, variable, evaluate, continue, terminated (dart debug_adapter)', { skip: dart ? false : 'Dart SDK not installed', timeout: 180000 }, async () => {
  const root = await project('vf-debug-dart-');
  await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: debug_probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\n');
  await fs.mkdir(path.join(root, 'bin'));
  const program = path.join(root, 'bin', 'main.dart');
  await fs.writeFile(program, [
    'int square(int value) {',
    '  final result = value * value;',
    '  return result;',
    '}',
    '',
    'void main() {',
    '  final answer = square(6);',
    "  print('answer \$answer');",
    '}',
    '',
  ].join('\n'));
  execFileSync(dart!, ['pub', 'get', '--offline'], { cwd: root, stdio: 'ignore' });
  let session: Session | undefined;
  try {
    session = await startSession(root, root, { kind: 'dart', program, breakpoints: [{ path: program, lines: [3] }] });
    const hit = await nextEvent(session, (event) => stopped(event) && (event.body as { reason: string }).reason === 'breakpoint', 0, 120000);
    const threadId = (hit.body as { threadId: number }).threadId;
    const { stackFrames } = await sessionRequest(session, 'stackTrace', { threadId }) as { stackFrames: { id: number; name: string; line: number; source?: { path?: string } }[] };
    assert.match(stackFrames[0].name, /square/);
    assert.equal(stackFrames[0].line, 3);
    assert.equal(stackFrames[0].source?.path, program);
    const { scopes } = await sessionRequest(session, 'scopes', { frameId: stackFrames[0].id }) as { scopes: { name: string; variablesReference: number }[] };
    const { variables } = await sessionRequest(session, 'variables', { variablesReference: scopes[0].variablesReference }) as { variables: { name: string; value: string }[] };
    assert.equal(variables.find((item) => item.name === 'result')?.value, '36');
    const evaluated = await sessionRequest(session, 'evaluate', { expression: 'result + 1', frameId: stackFrames[0].id, context: 'repl' }) as { result: string };
    assert.equal(evaluated.result, '37');
    const devTools = session.events.find((event) => event.event === 'vibeforge.devTools')?.body as { vmServiceUri: string } | undefined;
    assert.match(devTools?.vmServiceUri ?? '', /^(ws|http):\/\/127\.0\.0\.1:\d+\//);
    // `dart run` under the adapter has no DevTools of its own: a DevTools server is started for it on request.
    const devToolsPage = await sessionDevTools(session);
    assert.match(devToolsPage, /^http:\/\/127\.0\.0\.1:\d+\/\?uri=ws/);
    assert.equal((await fetch(devToolsPage)).status, 200);
    await sessionRequest(session, 'continue', { threadId });
    await nextEvent(session, (event) => event.event === 'output' && /answer 36/.test(String((event.body as { output?: string }).output)), 0, 60000);
    await nextEvent(session, (event) => event.event === 'vibeforge.ended', 0, 60000);
    assert.equal(session.state, 'terminated');
  } finally {
    if (session) stopSession(session);
    stopDevTools();
    await removeTree(root);
  }
});

test('Flutter SDK lookup prefers the project FVM SDK', async () => {
  const root = await project('vf-debug-fvm-');
  try {
    const bin = path.join(root, '.fvm', 'flutter_sdk', 'bin');
    await fs.mkdir(bin, { recursive: true });
    const name = process.platform === 'win32' ? 'flutter.bat' : 'flutter';
    await fs.writeFile(path.join(bin, name), '');
    assert.equal(findFlutter(root, { PATH: '' }, root), path.join(bin, name));
  } finally {
    await removeTree(root);
  }
});

const flutter = findFlutter(os.tmpdir());
const flutterTesterSkip = process.platform === 'win32'
  ? 'Windows Flutter tester reports Reloaded 0 libraries; Android device E2E covers real hot reload.'
  : flutter ? false : 'Flutter SDK not installed';
test('Flutter: run on the test device, hot reload, hot restart, DevTools (flutter debug_adapter)', { skip: flutterTesterSkip, timeout: 300000 }, async () => {
  const root = await project('vf-debug-flutter-');
  execFileSync(flutter!, ['--suppress-analytics', 'create', '--offline', '--platforms=web', '--project-name=hot_probe', '.'], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' });
  const program = path.join(root, 'lib', 'main.dart');
  const source = (version: string) => [
    "import 'dart:async';",
    "import 'package:flutter/widgets.dart';",
    '',
    `String message() => 'probe ${version}';`,
    '',
    'void main() {',
    "  runApp(const Text('probe', textDirection: TextDirection.ltr));",
    '  Timer.periodic(const Duration(milliseconds: 200), (_) => print(message()));',
    '}',
    '',
  ].join('\n');
  await fs.writeFile(program, source('one'));
  let session: Session | undefined;
  const printed = (text: string) => (event: DebugEventRecord) => event.event === 'output' && String((event.body as { output?: string }).output).includes(text);
  try {
    session = await startSession(root, root, { kind: 'flutter', program, deviceId: 'flutter-tester' });
    await nextEvent(session, printed('probe one'), 0, 240000);
    const devTools = await sessionDevTools(session);
    assert.match(devTools, /^http:\/\/127\.0\.0\.1:\d+\/.+devtools\/\?uri=ws/);
    await fs.writeFile(`${program}.tmp`, source('two'));
    await fs.rename(`${program}.tmp`, program);
    // Windows file watchers can deliver the Dart source change after the write
    // returns; give the watcher one event-loop turn before requesting reload.
    if (process.platform === 'win32') await new Promise((resolve) => setTimeout(resolve, 2000));
    let mark = session.seq;
    assert.deepEqual(await sessionRequest(session, 'hotReload', { reason: 'manual' }), { applied: true });
    await nextEvent(session, printed('probe two'), mark, 60000);
    await fs.writeFile(`${program}.tmp`, `${source('two')}int broken() => oops;\n`);
    await fs.rename(`${program}.tmp`, program);
    mark = session.seq;
    assert.deepEqual(await sessionRequest(session, 'hotReload', { reason: 'manual' }), { applied: false });
    const wrong = await nextEvent(session, printed("'oops'"), mark, 10000);
    assert.equal((wrong.body as { location?: { path: string } }).location?.path, program);
    await fs.writeFile(`${program}.tmp`, source('three'));
    await fs.rename(`${program}.tmp`, program);
    mark = session.seq;
    await sessionRequest(session, 'hotRestart', { reason: 'manual' });
    await nextEvent(session, printed('probe three'), mark, 60000);
    stopSession(session);
    await nextEvent(session, (event) => event.event === 'vibeforge.ended', 0, 30000);
  } finally {
    if (session) stopSession(session);
    stopDevTools();
    await removeTree(root);
  }
});

test('attaching refuses addresses where no VM service answers, redirects included', async () => {
  const root = await project('vf-attach-');
  const server = http.createServer((_request, response) => { response.writeHead(302, { Location: 'http://example.com/' }).end(); });
  server.on('upgrade', (_request, socket) => { socket.end('HTTP/1.1 302 Found\r\nLocation: http://example.com/\r\nConnection: close\r\n\r\n'); });
  try {
    const program = path.join(root, 'main.dart');
    await fs.writeFile(program, 'void main() {}\n');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const attach = `http://127.0.0.1:${(server.address() as { port: number }).port}/token=/`;
    await assert.rejects(startSession(root, root, { kind: 'flutter', program, attach }), (error: Error) => /No running Flutter app answers/.test(error.message) && !error.message.includes('token'));
    await assert.rejects(startSession(root, root, { kind: 'flutter', program, attach: 'http://example.com:5000/' }), /on this computer/);
    await assert.rejects(startSession(root, root, { kind: 'dart', program, attach }), /Only Flutter/);
  } finally {
    server.close();
    await removeTree(root);
  }
});

test('Flutter: attach to an app started elsewhere, see its output, detach; the app keeps running', { skip: flutter ? false : 'Flutter SDK not installed', timeout: 300000 }, async () => {
  const root = await project('vf-attach-flutter-');
  execFileSync(flutter!, ['--suppress-analytics', 'create', '--offline', '--platforms=web', '--project-name=attach_probe', '.'], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' });
  const program = path.join(root, 'lib', 'main.dart');
  await fs.writeFile(program, `import 'dart:async';\nimport 'package:flutter/widgets.dart';\nvoid main() {\n  runApp(const SizedBox());\n  Timer.periodic(const Duration(milliseconds: 200), (timer) => print('tick \${timer.tick}'));\n}\n`);
  const app = spawn(flutter!, ['--suppress-analytics', 'run', '--machine', '-d', 'flutter-tester'], {
    cwd: root, detached: process.platform !== 'win32', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  app.stdout.on('data', (chunk) => { output += String(chunk); });
  const ticks = () => Number([...output.matchAll(/tick (\d+)/g)].at(-1)?.[1] ?? 0);
  const until = async (check: () => boolean, timeout: number) => { for (const end = Date.now() + timeout; !check(); await new Promise((resolve) => setTimeout(resolve, 50))) assert.ok(Date.now() < end, output.slice(-500)); };
  let session: Session | undefined;
  try {
    await until(() => output.includes('"app.started"'), 240000);
    const address = /"wsUri":"([^"]+)"/.exec(output)![1];
    const token = localVmService(address)!.secret;
    assert.ok(token);
    session = await startSession(root, root, { kind: 'flutter', program, deviceId: 'flutter-tester', attach: address });
    await nextEvent(session, (event) => event.event === 'output' && /tick \d+/.test(String((event.body as { output?: string }).output)), 0, 120000);
    stopSession(session);
    const ended = await nextEvent(session, (event) => event.event === 'vibeforge.ended', 0, 30000);
    assert.match((ended.body as { reason: string }).reason, /The app was not stopped/);
    assert.ok(!JSON.stringify(session.events).includes(token), 'the access token is in no event');
    const before = ticks();
    await until(() => ticks() > before + 5, 10000);
    assert.equal(app.exitCode, null);
  } finally {
    if (session) stopSession(session);
    if (process.platform === 'win32' && app.pid) {
      try { execFileSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { app.kill(); }
    } else {
      try { process.kill(-app.pid!, 'SIGTERM'); } catch { app.kill(); }
    }
    await new Promise((resolve) => (app.exitCode === null && app.signalCode === null ? app.once('exit', resolve) : resolve(null)));
    await removeTree(root);
  }
});

test('Node.js: a hit-count breakpoint pauses on the third hit; an invalid hit count leaves it unverified', { timeout: 60000 }, async () => {
  const root = await project('vf-debug-hits-');
  const program = path.join(root, 'loop.js');
  await fs.writeFile(program, ['let total = 0;', 'for (let i = 0; i < 6; i++) {', '  total += i;', '}', 'console.log("total", total);', ''].join('\n'));
  let session: Session | undefined;
  try {
    session = await startSession(root, root, { kind: 'node', program, breakpoints: [{ path: program, lines: [3, 5], details: [{ line: 3, hitCondition: '3' }, { line: 5, hitCondition: 'often' }] }] });
    const verified = session.events.find((event) => event.event === 'vibeforge.breakpoints')?.body as { files: { breakpoints: { verified: boolean; message?: string }[] }[] };
    assert.equal(verified.files[0].breakpoints[1].verified, false);
    assert.match(verified.files[0].breakpoints[1].message ?? '', /not a hit count/);
    await nextEvent(session, stopped);
    const { stackFrames } = await sessionRequest(session, 'stackTrace', { threadId: 1 }) as { stackFrames: { id: number; line: number }[] };
    assert.equal(stackFrames[0].line, 3);
    assert.equal((await sessionRequest(session, 'evaluate', { expression: 'i', frameId: stackFrames[0].id, context: 'watch' }) as { result: string }).result, '2', 'third hit is i === 2');
    await sessionRequest(session, 'continue', { threadId: 1 });
    await nextEvent(session, (event) => event.event === 'vibeforge.ended');
    assert.equal(session.events.filter((event) => event.event === 'stopped').length, 1, 'only the third hit paused');
  } finally {
    if (session) stopSession(session);
    await removeTree(root);
  }
});

test('a program that ends badly or never started says so and points to the Debug Console', () => {
  assert.equal(programEndReason(0, true), 'The program ended.');
  assert.equal(programEndReason(undefined, true), 'The program ended.');
  assert.match(programEndReason(1, true), /exit code 1.*Debug Console/);
  assert.match(programEndReason(undefined, false), /did not start.*build.*Debug Console/);
});

function fakeRun(kind: 'flutter' | 'dart', attached: boolean) {
  const exits: Array<(reason: string) => void> = [];
  const log: string[] = [];
  const adapter = {
    request: async (command: string, args?: unknown) => { log.push(`${command} ${JSON.stringify(args)}`); return {}; },
    onEvent: () => {}, onExit: (listener: (reason: string) => void) => { exits.push(listener); },
    dispose: () => { log.push('dispose'); },
  };
  const session = { id: 'fake', root: '/x', clientRoot: '/x', kind, label: 'x', program: 'lib/main.dart', adapter, capabilities: {}, events: [], seq: 0,
    listeners: new Set(), state: 'running', lastUsed: 0, files: new Map(), attached } as unknown as Session;
  return { session, log, leave: () => exits.forEach((listener) => listener('gone')) };
}

test('stopping a Flutter app waits for the adapter to finish before it is ended, so the device stops the app; detaching does not wait', async () => {
  const run = fakeRun('flutter', false);
  stopSession(run.session);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(run.log, ['terminate {}', 'disconnect {"terminateDebuggee":true,"restart":false}'], 'the adapter is still working: not ended yet');
  run.leave();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(run.session.state, 'terminated');
  assert.ok(run.log.includes('dispose'));

  const detached = fakeRun('flutter', true);
  stopSession(detached.session);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(detached.session.state, 'terminated', 'a detach ends at once');
  assert.deepEqual(detached.log.slice(0, 1).map((line) => line.slice(0, 10)), ['disconnect'], 'a detach never asks to terminate');
  assert.match(detached.log[0], /"terminateDebuggee":false/);
});

test('closing VibeForge stops the app it started and only lets go of an attached one', async () => {
  const registry = (globalThis as typeof globalThis & { vibeForgeDebugSessions: Map<string, Session> }).vibeForgeDebugSessions;
  for (const [id, session] of registry) if (session.state === 'terminated') registry.delete(id);
  const started = fakeRun('flutter', false);
  const attached = fakeRun('flutter', true);
  registry.set('a', started.session);
  registry.set('b', attached.session);
  setTimeout(() => started.leave(), 150);
  setTimeout(() => attached.leave(), 150);
  try {
    assert.equal(await stopAllSessions(3000), 2);
    assert.equal(started.session.state, 'terminated');
    assert.equal(attached.session.state, 'terminated');
    assert.ok(started.log[0].startsWith('terminate'), 'the app VibeForge started is asked to stop');
    assert.ok(started.log.some((line) => line.includes('"terminateDebuggee":true')));
    assert.ok(attached.log.every((line) => !line.startsWith('terminate') && !line.includes('"terminateDebuggee":true')), 'an attached app is never stopped');
  } finally { registry.delete('a'); registry.delete('b'); }
});
