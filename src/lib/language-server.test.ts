import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  confineUris, createMessageReader, encodeMessage, ensureSession, findDart, languageForFile, mapUris, moveUri, uriToPath,
  limits, planLaunch, runningSessions, sessionNotify, sessionRequest, stopProject, type ServerEvent,
} from './language-server.ts';
import { FileAccessError } from './workspace-file-access.ts';

test('maps file names to language servers', () => {
  assert.equal(languageForFile('/p/a.ts'), 'typescript');
  assert.equal(languageForFile('/p/a.tsx'), 'typescript');
  assert.equal(languageForFile('/p/a.mjs'), 'typescript');
  assert.equal(languageForFile('/p/a.d.ts'), 'typescript');
  assert.equal(languageForFile('/p/lib/main.dart'), 'dart');
  assert.equal(languageForFile('/p/README.md'), undefined);
});

test('frames and reads LSP messages split across chunks', () => {
  const read = createMessageReader();
  const one = encodeMessage({ id: 1, result: { text: 'héllo' } });
  const two = encodeMessage({ method: 'note', params: {} });
  const all = Buffer.concat([one, two]);
  assert.deepEqual(read(all.subarray(0, 10)), []);
  const messages = read(all.subarray(10));
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], { jsonrpc: '2.0', id: 1, result: { text: 'héllo' } });
  assert.equal(messages[1].method, 'note');
  assert.throws(() => createMessageReader()(Buffer.from('Bogus: 1\r\n\r\n{}')), /Content-Length/);
  assert.throws(() => createMessageReader(10)(Buffer.from('Content-Length: 99\r\n\r\n')), /oversized/);
});

test('rewrites URIs in locations and workspace edits between folder spellings', () => {
  const from = path.join(os.tmpdir(), 'vf-lsp-from-proj');
  const to = path.join(os.tmpdir(), 'vf-lsp-to-proj');
  const uri = pathToFileURL(path.join(from, 'src', 'a b.ts')).href;
  assert.equal(moveUri(uri, from, to), pathToFileURL(path.join(to, 'src', 'a b.ts')).href);
  assert.equal(moveUri('file:///elsewhere/x.ts', from, to), 'file:///elsewhere/x.ts');
  assert.equal(moveUri(pathToFileURL(`${from}-other/x.ts`).href, from, to), pathToFileURL(`${from}-other/x.ts`).href, 'sibling folder with the same prefix is not moved');
  const edit = mapUris({ changes: { [uri]: [{ range: {}, newText: 'x' }] }, documentChanges: [{ textDocument: { uri, version: 1 } }] }, (value) => moveUri(value, from, to)) as {
    changes: Record<string, unknown>; documentChanges: { textDocument: { uri: string } }[];
  };
  assert.deepEqual(Object.keys(edit.changes), [pathToFileURL(path.join(to, 'src', 'a b.ts')).href]);
  assert.equal(edit.documentChanges[0].textDocument.uri, pathToFileURL(path.join(to, 'src', 'a b.ts')).href);
});

test('refuses documents outside the project, other schemes and the project folder itself', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-confine-')));
  try {
    await fs.writeFile(path.join(root, 'a.ts'), 'export {}');
    await confineUris(root, { textDocument: { uri: pathToFileURL(path.join(root, 'a.ts')).href }, position: { line: 0, character: 0 } });
    await confineUris(root, { query: 'Thing' });
    await assert.rejects(confineUris(root, { textDocument: { uri: pathToFileURL(path.join(root, '..', 'secret.ts')).href } }), FileAccessError);
    await assert.rejects(confineUris(root, { textDocument: { uri: 'https://example.com/a.ts' } }), FileAccessError);
    await assert.rejects(confineUris(root, { textDocument: { uri: pathToFileURL(root).href } }), FileAccessError);
    await fs.symlink(os.tmpdir(), path.join(root, 'link'));
    await assert.rejects(confineUris(root, { textDocument: { uri: pathToFileURL(path.join(root, 'link', 'x.ts')).href } }), FileAccessError, 'a link out of the project is followed');
  } finally {
    await removeTree(root);
  }
});

test('explains a missing SDK instead of starting anything', () => {
  const empty = { PATH: '' };
  if (!findDart('/nonexistent', empty, '/nonexistent-home')) assert.throws(() => planLaunch('dart', '/nonexistent', empty), /Flutter or Dart SDK/);
  const plan = planLaunch('typescript', '/nonexistent');
  assert.match(plan.args[0], /typescript-language-server/);
  assert.equal(plan.env.PORT, undefined, 'the child never inherits the app server port');
});

async function waitFor<T>(read: () => T | undefined, label: string, timeout = 60000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function removeTree(root: string) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(root, { recursive: true, force: true }); return; }
    catch (error) {
      if (process.platform !== 'win32' || attempt >= 20 || (error as NodeJS.ErrnoException).code !== 'EBUSY') throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

test('TypeScript server: diagnostics, hover, definition across files, rename edit and shutdown', { timeout: 120000 }, async () => {
  const spelled = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-ts-'));
  const root = await fs.realpath(spelled);
  try {
    await fs.writeFile(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', target: 'es2020', moduleResolution: 'bundler' } }));
    await fs.writeFile(path.join(root, 'util.ts'), 'export function greet(name: string): string {\n  return `Hi ${name}`;\n}\n');
    const main = "import { greet } from './util';\nconst n: number = greet('a');\n";
    await fs.writeFile(path.join(root, 'main.ts'), main);
    const session = await ensureSession(root, spelled, 'typescript');
    assert.ok(session.process.pid);
    assert.ok(session.capabilities.hoverProvider, 'server announces hover');
    const events: ServerEvent[] = [];
    session.listeners.add((event) => events.push(event));
    const mainUri = pathToFileURL(path.join(spelled, 'main.ts')).href;
    await sessionNotify(session, 'textDocument/didOpen', { textDocument: { uri: mainUri, languageId: 'typescript', version: 1, text: main } });
    const diag = await waitFor(() => events.find((event) => event.type === 'diagnostics' && event.diagnostics.length > 0), 'diagnostics');
    assert.equal(uriToPath(diag.type === 'diagnostics' ? diag.uri : '')?.toLowerCase(), uriToPath(mainUri)?.toLowerCase(), 'diagnostics come back in the folder spelling the client used');
    assert.match(JSON.stringify(diag), /not assignable to type 'number'/);

    const hover = await sessionRequest(session, 'textDocument/hover', { textDocument: { uri: mainUri }, position: { line: 1, character: 20 } }) as { contents: unknown };
    assert.match(JSON.stringify(hover.contents), /greet\(name: string\): string/);

    const definition = await sessionRequest(session, 'textDocument/definition', { textDocument: { uri: mainUri }, position: { line: 1, character: 20 } }) as { uri?: string; targetUri?: string }[];
    assert.equal(uriToPath((definition[0].uri ?? definition[0].targetUri) as string)?.toLowerCase(), path.join(spelled, 'util.ts').toLowerCase());

    const rename = await sessionRequest(session, 'textDocument/rename', { textDocument: { uri: mainUri }, position: { line: 1, character: 20 }, newName: 'welcome' }) as { changes?: Record<string, unknown>; documentChanges?: unknown[] };
    const touched = JSON.stringify(rename);
    assert.ok(touched.includes('util.ts') && touched.includes('main.ts') && touched.includes('welcome'), 'rename edits both files');

    await assert.rejects(sessionRequest(session, 'workspace/executeCommand', {}), /not available/);
    await assert.rejects(sessionRequest(session, 'textDocument/hover', { textDocument: { uri: pathToFileURL('/etc/hosts').href }, position: { line: 0, character: 0 } }), FileAccessError);

    const pid = session.process.pid!;
    assert.equal(stopProject(root), 1);
    assert.ok(events.some((event) => event.type === 'stopped'));
    await waitFor(() => { try { process.kill(pid, 0); return undefined; } catch { return true; } }, 'server process exit', 10000);
    assert.equal(runningSessions().length, 0);
  } finally {
    stopProject(root);
    await waitFor(() => { try { process.kill(session.process.pid!, 0); return undefined; } catch { return true; } }, 'server process exit', 10000);
    await removeTree(root);
  }
});

test('TypeScript server: quick fixes, organize imports, inlay hints and announced commands only', { timeout: 120000 }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-actions-')));
  try {
    await fs.writeFile(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', target: 'es2020', moduleResolution: 'bundler' } }));
    await fs.writeFile(path.join(root, 'util.ts'), 'export function greet(name: string): string {\n  return name;\n}\nexport const unused = 1;\n');
    const text = "import { unused, greet } from './util';\nconst message = greet('a');\nconsole.log(message.toUpperCas());\n";
    await fs.writeFile(path.join(root, 'main.ts'), text);
    const session = await ensureSession(root, root, 'typescript');
    assert.ok(session.capabilities.codeActionProvider, 'server announces code actions');
    const uri = pathToFileURL(path.join(root, 'main.ts')).href;
    const events: ServerEvent[] = [];
    session.listeners.add((event) => events.push(event));
    await sessionNotify(session, 'textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text } });
    const diag = await waitFor(() => {
      const found = events.find((event) => event.type === 'diagnostics' && event.diagnostics.some((item) => /toUpperCas/.test(JSON.stringify(item))));
      return found?.type === 'diagnostics' ? found : undefined;
    }, 'misspelled method diagnostic');
    const misspelled = diag.diagnostics.find((item) => /toUpperCas/.test(JSON.stringify(item)));
    const fixes = await sessionRequest(session, 'textDocument/codeAction', {
      textDocument: { uri }, range: (misspelled as { range: unknown }).range, context: { diagnostics: [misspelled], only: ['quickfix'] },
    }) as { title: string; edit?: unknown }[];
    const spelling = fixes.find((fix) => /toUpperCase/.test(fix.title));
    assert.ok(spelling, `a spelling quick fix is offered: ${fixes.map((fix) => fix.title).join(' | ')}`);
    assert.match(JSON.stringify(spelling.edit), /toUpperCase/, 'the quick fix carries its edit');

    const organize = await sessionRequest(session, 'textDocument/codeAction', {
      textDocument: { uri }, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, context: { diagnostics: [], only: ['source.organizeImports'] },
    }) as { kind: string; edit?: unknown }[];
    assert.ok(organize.length > 0 && organize[0].kind.startsWith('source.organizeImports'), 'organize imports is offered');
    const organized = JSON.stringify(organize[0].edit);
    assert.ok(organized.includes('greet') && !organized.includes('unused,'), `the unused import is removed: ${organized}`);

    const hints = await sessionRequest(session, 'textDocument/inlayHint', { textDocument: { uri }, range: { start: { line: 0, character: 0 }, end: { line: 3, character: 0 } } }) as { label: unknown; position: { line: number } }[];
    assert.ok(hints.some((hint) => hint.position.line === 1 && /string/.test(JSON.stringify(hint.label))), `a type hint for message: ${JSON.stringify(hints)}`);

    await assert.rejects(sessionRequest(session, 'workspace/executeCommand', { command: 'workbench.action.terminal.new' }), /not available/, 'only commands the server announced');
  } finally {
    stopProject(root);
    await waitFor(() => { try { process.kill(session.process.pid!, 0); return undefined; } catch { return true; } }, 'server process exit', 10000);
    await removeTree(root);
  }
});

test('Dart server: diagnostics and formatting', { timeout: 120000, skip: findDart('/nonexistent') ? false : 'No Dart SDK on this machine' }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-dart-')));
  try {
    await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\n');
    await fs.mkdir(path.join(root, 'lib'));
    const text = "int  add(int a,int b){return a+b;}\nString broken() => add(1, 2);\n";
    await fs.writeFile(path.join(root, 'lib', 'main.dart'), text);
    const session = await ensureSession(root, root, 'dart');
    const events: ServerEvent[] = [];
    session.listeners.add((event) => events.push(event));
    const uri = pathToFileURL(path.join(root, 'lib', 'main.dart')).href;
    await sessionNotify(session, 'textDocument/didOpen', { textDocument: { uri, languageId: 'dart', version: 1, text } });
    const diag = await waitFor(() => events.find((event) => event.type === 'diagnostics' && event.diagnostics.length > 0) ?? [...session.diagnostics.values()].find((event) => event.type === 'diagnostics' && event.diagnostics.length > 0), 'dart diagnostics', 90000);
    assert.match(JSON.stringify(diag), /int.*can't be returned|return_of_invalid_type|isn't a valid/i);
    const edits = await sessionRequest(session, 'textDocument/formatting', { textDocument: { uri }, options: { tabSize: 2, insertSpaces: true } }) as unknown[];
    assert.ok(Array.isArray(edits) && edits.length > 0, 'dart format proposes edits');
  } finally {
    stopProject(root);
    await waitFor(() => { try { process.kill(session.process.pid!, 0); return undefined; } catch { return true; } }, 'server process exit', 10000);
    await removeTree(root);
  }
});

test('Dart server: organize imports runs the announced command and returns its edit without writing', { timeout: 120000, skip: findDart('/nonexistent') ? false : 'No Dart SDK on this machine' }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-dart-actions-')));
  try {
    await fs.writeFile(path.join(root, 'pubspec.yaml'), 'name: probe\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\n');
    await fs.mkdir(path.join(root, 'lib'));
    const text = "import 'dart:math';\nimport 'dart:async';\n\nint pick() => max(1, 2);\n";
    const file = path.join(root, 'lib', 'main.dart');
    await fs.writeFile(file, text);
    const session = await ensureSession(root, root, 'dart');
    const uri = pathToFileURL(file).href;
    await sessionNotify(session, 'textDocument/didOpen', { textDocument: { uri, languageId: 'dart', version: 1, text } });
    type Action = { kind?: string; edit?: unknown; command?: { command: string; arguments?: unknown[] } };
    let actions: Action[] = [];
    // The analyzer answers with no actions until it has analyzed the file.
    for (let attempt = 0; attempt < 60 && !actions.length; attempt++) {
      actions = await sessionRequest(session, 'textDocument/codeAction', {
        textDocument: { uri }, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, context: { diagnostics: [], only: ['source.organizeImports'] },
      }) as Action[];
      if (!actions.length) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const organize = actions.find((action) => action.kind?.startsWith('source.organizeImports'));
    assert.ok(organize, `organize imports offered: ${JSON.stringify(actions)}`);
    let edit = organize.edit;
    if (!edit && organize.command) {
      const ran = await sessionRequest(session, 'workspace/executeCommand', organize.command) as { edits: unknown[] };
      assert.equal(ran.edits.length, 1, 'the server sent its edit back through workspace/applyEdit');
      edit = ran.edits[0];
    }
    assert.ok(organize.command || organize.edit, 'a command or an edit');
    assert.match(JSON.stringify(edit), /dart:math/);
    assert.doesNotMatch(JSON.stringify(edit), /dart:async/, 'the unused import is removed');
    assert.equal(await fs.readFile(file, 'utf8'), text, 'nothing was written to disk');
  } finally {
    stopProject(root);
    await waitFor(() => { try { process.kill(session.process.pid!, 0); return undefined; } catch { return true; } }, 'server process exit', 10000);
    await removeTree(root);
  }
});

test('TypeScript launch: small young generation for the server and tsserver, capped tsserver heap, no type acquisition', () => {
  const plan = planLaunch('typescript', process.cwd(), { ...process.env, NODE_OPTIONS: '--enable-source-maps' });
  assert.equal(plan.env.NODE_OPTIONS, '--enable-source-maps --max-semi-space-size=2', 'the user NODE_OPTIONS is kept');
  assert.equal((plan.initializationOptions as { maxTsServerMemory?: number }).maxTsServerMemory, 3072);
  assert.equal((plan.initializationOptions as { disableAutomaticTypingAcquisition?: boolean }).disableAutomaticTypingAcquisition, true);
});

test('idle stop: soon after the last editor of the language closes, much later while one is open', { timeout: 30000 }, async () => {
  // A stand-in server that answers initialize and shutdown (the real servers are covered above).
  const fake = `let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const end = buf.indexOf('\\r\\n\\r\\n'); if (end < 0) return;
    const length = Number(/Content-Length: (\\d+)/i.exec(buf.slice(0, end).toString())[1]);
    if (buf.length < end + 4 + length) return;
    const message = JSON.parse(buf.slice(end + 4, end + 4 + length).toString()); buf = buf.slice(end + 4 + length);
    if (message.id !== undefined) { const body = JSON.stringify({ jsonrpc: '2.0', id: message.id, result: message.method === 'initialize' ? { capabilities: {} } : null }); process.stdout.write('Content-Length: ' + Buffer.byteLength(body) + '\\r\\n\\r\\n' + body); }
    if (message.method === 'exit') process.exit(0);
  }
});`;
  const { spawn } = await import('node:child_process');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vf-lsp-idle-')));
  const saved = { idleMs: limits.idleMs, openIdleMs: limits.openIdleMs };
  // Long while the stand-in starts (a loaded machine is slow); the short no-editor time is set once a file is open.
  limits.idleMs = 60000;
  limits.openIdleMs = 60000;
  try {
    const session = await ensureSession(root, root, 'typescript', () => spawn(process.execPath, ['-e', fake], { stdio: ['pipe', 'pipe', 'pipe'] }));
    const uri = pathToFileURL(path.join(root, 'a.ts')).href;
    await fs.writeFile(path.join(root, 'a.ts'), 'export {};\n');
    limits.idleMs = 400;
    limits.openIdleMs = 5000;
    await sessionNotify(session, 'textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text: 'export {};\n' } });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(session.stopped, false, 'an open editor keeps the server past the short idle time');
    await sessionNotify(session, 'textDocument/didClose', { textDocument: { uri } });
    const started = Date.now();
    while (!session.stopped && Date.now() - started < 4000) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(session.stopped, true, 'no open editors: stopped after the short idle time');
    assert.ok(Date.now() - started < 2000);
  } finally {
    Object.assign(limits, saved);
    stopProject(root);
    await removeTree(root);
  }
});
