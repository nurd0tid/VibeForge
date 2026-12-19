import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FileAccessError, insideProject } from './workspace-file-access.ts';
import { childEnvironment } from './child-env.ts';

// Language servers for the Code Workspace. A server starts when the workspace first asks for one (per project
// folder and language), talks LSP over stdio, and stops when the project closes, after it has been idle, or when
// too many are running. Nothing starts with the app. Every document URI a client sends must name a file inside the
// project, and only the request methods listed here are forwarded.

export type LanguageId = 'typescript' | 'dart';
export type JsonRpcMessage = { jsonrpc?: '2.0'; id?: number | string | null; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };
export type ServerEvent =
  | { type: 'diagnostics'; uri: string; version?: number; diagnostics: unknown[] }
  | { type: 'progress'; busy: boolean; title?: string }
  | { type: 'message'; level: 'error' | 'warning' | 'info'; message: string }
  | { type: 'stopped'; reason: string };
export type LaunchPlan = { command: string; args: string[]; env: NodeJS.ProcessEnv; label: string; initializationOptions?: Record<string, unknown> };

const TS_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export function languageForFile(file: string): LanguageId | undefined {
  if (/\.dart$/i.test(file)) return 'dart';
  return TS_EXTENSIONS.test(file) ? 'typescript' : undefined;
}

/** LSP languageId for textDocument/didOpen. */
export function documentLanguageId(file: string) {
  if (/\.dart$/i.test(file)) return 'dart';
  if (/\.tsx$/i.test(file)) return 'typescriptreact';
  if (/\.jsx$/i.test(file)) return 'javascriptreact';
  if (/\.[cm]?js$/i.test(file)) return 'javascript';
  return 'typescript';
}

// ------------------------------------------------------------------------------------------------ JSON-RPC framing

export function encodeMessage(message: JsonRpcMessage): Buffer {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

/** Splits a byte stream into LSP messages ("Content-Length" framed JSON). Throws on a malformed header. */
export function createMessageReader(maxMessage = 64 * 1024 * 1024) {
  let buffer: Buffer = Buffer.alloc(0);
  return (chunk: Buffer): JsonRpcMessage[] => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    const messages: JsonRpcMessage[] = [];
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        if (buffer.length > 8192) throw new Error('The language server sent an oversized header.');
        return messages;
      }
      const header = buffer.subarray(0, headerEnd).toString('ascii');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) throw new Error('The language server sent a message without Content-Length.');
      const length = Number(match[1]);
      if (length > maxMessage) throw new Error('The language server sent an oversized message.');
      const start = headerEnd + 4;
      if (buffer.length < start + length) return messages;
      const body = buffer.subarray(start, start + length).toString('utf8');
      buffer = buffer.subarray(start + length);
      messages.push(JSON.parse(body) as JsonRpcMessage);
    }
  };
}

// ------------------------------------------------------------------------------------------------ path confinement

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const norm = (value: string) => (caseInsensitive ? value.toLowerCase() : value);

export function uriToPath(uri: string): string | undefined {
  if (!/^file:\/\//i.test(uri)) return undefined;
  try { return fileURLToPath(uri); } catch { return undefined; }
}

/** Replaces the `from` folder prefix of a file URI with `to`; other URIs are returned unchanged. */
export function moveUri(uri: string, from: string, to: string) {
  if (from === to) return uri;
  const file = uriToPath(uri);
  if (!file) return uri;
  const fromNorm = norm(from.replace(/[\\/]+$/, ''));
  const fileNorm = norm(file);
  if (fileNorm !== fromNorm && !fileNorm.startsWith(fromNorm + path.sep)) return uri;
  return pathToFileURL(to.replace(/[\\/]+$/, '') + file.slice(fromNorm.length)).href;
}

const URI_KEYS = new Set(['uri', 'targetUri', 'oldUri', 'newUri', 'scopeUri']);

/** Calls `visit` for every URI in an LSP value: URI-named properties and the keys of WorkspaceEdit.changes. */
export function mapUris(value: unknown, visit: (uri: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => mapUris(item, visit));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (URI_KEYS.has(key) && typeof item === 'string') out[key] = visit(item);
    else if (key === 'changes' && item && typeof item === 'object' && !Array.isArray(item)) {
      out[key] = Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([uri, edits]) => [visit(uri), mapUris(edits, visit)]));
    } else out[key] = mapUris(item, visit);
  }
  return out;
}

/** Every URI in a client message must be a file inside the project; rejects with FileAccessError otherwise. */
export async function confineUris(root: string, value: unknown) {
  const uris: string[] = [];
  mapUris(value, (uri) => { uris.push(uri); return uri; });
  for (const uri of uris) {
    const file = uriToPath(uri);
    if (!file) throw new FileAccessError('Only files inside the project can be sent to the language server.');
    await insideProject(root, file);
  }
}

// ------------------------------------------------------------------------------------------------ server discovery

const exists = (file: string) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const realpath = (file: string) => { try { return fs.realpathSync(file); } catch { return file; } };

/** Folders searched for SDK executables, beyond PATH: an app opened from the Dock has a minimal PATH. */
export function searchPath(env: NodeJS.ProcessEnv = process.env, home = os.homedir()) {
  const extra = process.platform === 'win32'
    ? ['C:\\src\\flutter\\bin', 'C:\\flutter\\bin', path.join(home, 'flutter', 'bin')]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(home, 'flutter', 'bin'), path.join(home, 'development', 'flutter', 'bin'), path.join(home, 'fvm', 'default', 'bin'), '/opt/flutter/bin', '/snap/bin'];
  const listed = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  return [...new Set([...listed, ...extra])];
}

function which(name: string, dirs: string[]) {
  const names = process.platform === 'win32' ? [`${name}.exe`, `${name}.bat`] : [name];
  for (const dir of dirs) for (const file of names) if (exists(path.join(dir, file))) return path.join(dir, file);
  return undefined;
}

/** The Dart executable: the project's FVM SDK, FLUTTER_ROOT, then Flutter or Dart found on PATH or in common folders. */
export function findDart(root: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()) {
  const exe = process.platform === 'win32' ? 'dart.exe' : 'dart';
  const bundled = (flutterRoot: string) => path.join(flutterRoot, 'bin', 'cache', 'dart-sdk', 'bin', exe);
  const candidates: string[] = [];
  candidates.push(bundled(path.join(root, '.fvm', 'flutter_sdk')));
  if (env.FLUTTER_ROOT) candidates.push(bundled(env.FLUTTER_ROOT));
  const dirs = searchPath(env, home);
  const flutter = which('flutter', dirs);
  if (flutter) candidates.push(bundled(path.dirname(path.dirname(realpath(flutter)))));
  const dart = which('dart', dirs);
  if (dart) {
    const real = realpath(dart);
    // Flutter's bin/dart is a wrapper script; its cached SDK starts faster and skips Flutter's update lock.
    candidates.push(bundled(path.dirname(path.dirname(real))), real);
  }
  return candidates.find(exists);
}

function appFile(...parts: string[]) {
  const bases = [process.cwd(), process.argv[1] ? path.dirname(process.argv[1]) : '', process.env.NODE_PATH ? path.dirname(process.env.NODE_PATH) : ''].filter(Boolean);
  for (const base of bases) {
    const file = path.join(base, 'node_modules', ...parts);
    if (exists(file)) return file;
  }
  return undefined;
}

export class LaunchError extends Error {}

/** How to start the language server for `language` in `root`, or a LaunchError explaining what is missing. */
export function planLaunch(language: LanguageId, root: string, env: NodeJS.ProcessEnv = process.env): LaunchPlan {
  const childEnv = childEnvironment({}, env);
  if (language === 'dart') {
    const dart = findDart(root, env);
    if (!dart) throw new LaunchError('Dart language features need the Flutter or Dart SDK. Install Flutter, or open Setup to locate it.');
    return { command: dart, args: ['language-server', '--protocol=lsp', '--client-id=vibeforge', '--client-version=1'], env: childEnv, label: `Dart (${dart})`,
      initializationOptions: { onlyAnalyzeProjectsWithOpenFiles: false, suggestFromUnimportedLibraries: true, closingLabels: false, outline: false, flutterOutline: false } };
  }
  const cli = appFile('typescript-language-server', 'lib', 'cli.mjs');
  if (!cli) throw new LaunchError('The TypeScript language server is missing from this VibeForge installation.');
  const projectTs = path.join(root, 'node_modules', 'typescript', 'lib', 'tsserver.js');
  const tsserver = exists(projectTs) ? projectTs : appFile('typescript', 'lib', 'tsserver.js');
  if (!tsserver) throw new LaunchError('TypeScript language features need TypeScript in this project. Add it with "npm install -D typescript", then reopen the file.');
  // A small young generation (2 MB semi-spaces instead of up to 32 MB) for the wrapper and tsserver, which inherits
  // the environment: about 55 MB less resident memory on a small project, at the cost of more frequent minor GCs.
  // NODE_OPTIONS also reaches the child in the desktop app (Electron's NODE_OPTIONS fuse is on by default).
  childEnv.NODE_OPTIONS = [childEnv.NODE_OPTIONS, '--max-semi-space-size=2'].filter(Boolean).join(' ');
  // In the desktop app process.execPath is Electron, which needs these to act as Node.
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR']) if (env[name]) childEnv[name] = env[name];
  return { command: process.execPath, args: [cli, '--stdio'], env: childEnv, label: `TypeScript ${exists(projectTs) ? '(project)' : '(bundled)'}`,
    // One tsserver instead of a syntax and a semantic one, and no background @types downloads: about 300 MB less.
    // maxTsServerMemory caps tsserver's heap (VS Code's default) so a huge project fails over to a restart, not swap.
    initializationOptions: { tsserver: { path: tsserver, useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true, maxTsServerMemory: 3072, hostInfo: 'vibeforge', preferences: {
      includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, providePrefixAndSuffixTextForRename: false, useAliasesForRenames: false,
      // Inlay hints are computed only when the editor asks for them (the workspace setting turns the requests on and off).
      includeInlayParameterNameHints: 'literals', includeInlayFunctionLikeReturnTypeHints: true, includeInlayVariableTypeHints: true,
      includeInlayPropertyDeclarationTypeHints: true, includeInlayEnumMemberValueHints: true,
    } } };
}

// ------------------------------------------------------------------------------------------------ sessions

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export type Session = {
  key: string; root: string; clientRoot: string; language: LanguageId; label: string;
  process: ChildProcess; pending: Map<number, Pending>; nextId: number;
  capabilities: Record<string, unknown>; listeners: Set<(event: ServerEvent) => void>;
  diagnostics: Map<string, ServerEvent>; ready: Promise<void>; stopped: boolean; lastUsed: number;
  idle?: ReturnType<typeof setTimeout>; stderr: string; busy: number;
  /** Documents the editor has open in this server (didOpen without didClose). */
  openDocuments?: Set<string>;
  /** While the user runs a server command, the edits the server asks the client to apply (workspace/applyEdit). */
  captured?: unknown[];
};

const runtime = globalThis as typeof globalThis & { vibeForgeLanguageServers?: Map<string, Session> };
const sessions = runtime.vibeForgeLanguageServers ??= new Map<string, Session>();
// A server with no open editors of its language stops after idleMs; with editors open, after the longer openIdleMs
// without any request (the client starts it again on the next request and reopens its files).
export const limits = { maxSessions: 4, idleMs: 10 * 60 * 1000, openIdleMs: 30 * 60 * 1000, requestMs: 20000, startMs: 60000 };

export const REQUEST_METHODS = new Set([
  'textDocument/hover', 'textDocument/completion', 'completionItem/resolve', 'textDocument/definition', 'textDocument/typeDefinition',
  'textDocument/implementation', 'textDocument/references', 'textDocument/prepareRename', 'textDocument/rename', 'textDocument/formatting',
  'textDocument/rangeFormatting', 'textDocument/documentSymbol', 'workspace/symbol', 'textDocument/signatureHelp', 'textDocument/documentHighlight',
  'textDocument/codeAction', 'codeAction/resolve', 'textDocument/inlayHint', 'workspace/executeCommand',
]);
export const NOTIFY_METHODS = new Set(['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose', 'textDocument/didSave']);

export const sessionKey = (root: string, language: LanguageId) => `${language}\u0000${root}`;
export const runningSessions = () => [...sessions.values()];

function touch(session: Session) {
  session.lastUsed = Date.now();
  clearTimeout(session.idle);
  const open = session.openDocuments?.size ?? 0;
  session.idle = setTimeout(() => stopSession(session, open ? 'The language server stopped after being idle.' : 'The language server stopped: no files of its language are open.'), open ? limits.openIdleMs : limits.idleMs);
  session.idle.unref?.();
}

function emit(session: Session, event: ServerEvent) {
  for (const listener of session.listeners) listener(event);
}

function send(session: Session, message: JsonRpcMessage) {
  if (session.stopped || !session.process.stdin?.writable) throw new Error('The language server is not running.');
  session.process.stdin.write(encodeMessage(message));
}

function toClient(session: Session, value: unknown) {
  return session.root === session.clientRoot ? value : mapUris(value, (uri) => moveUri(uri, session.root, session.clientRoot));
}

function toServer(session: Session, value: unknown) {
  return session.root === session.clientRoot ? value : mapUris(value, (uri) => moveUri(uri, session.clientRoot, session.root));
}

/** Answers requests the server sends to the client. Workspace edits are never applied on the server's say-so. */
function answerServerRequest(session: Session, message: JsonRpcMessage) {
  const params = message.params as { items?: unknown[] } | undefined;
  const reply = (result: unknown) => send(session, { id: message.id, result });
  switch (message.method) {
    case 'workspace/configuration': return reply((params?.items ?? []).map(() => null));
    case 'client/registerCapability': case 'client/unregisterCapability': case 'window/workDoneProgress/create': return reply(null);
    case 'window/showMessageRequest': return reply(null);
    case 'workspace/applyEdit': {
      // Accepted only while a command the user chose (a code action) runs; the edits go back to the editor, which applies them.
      const edit = (message.params as { edit?: unknown } | undefined)?.edit;
      if (session.captured && edit && session.captured.length < 50) { session.captured.push(toClient(session, edit)); return reply({ applied: true }); }
      return reply({ applied: false, failureReason: 'VibeForge applies edits only from an action the user chose.' });
    }
    case 'workspace/workspaceFolders': return reply([{ uri: pathToFileURL(session.root).href, name: path.basename(session.root) }]);
    default: return send(session, { id: message.id, error: { code: -32601, message: `Unsupported request ${message.method}` } });
  }
}

function handleMessage(session: Session, message: JsonRpcMessage) {
  if (message.method && message.id !== undefined && message.id !== null) { answerServerRequest(session, message); return; }
  if (message.method) {
    const params = message.params as Record<string, unknown> | undefined;
    if (message.method === 'textDocument/publishDiagnostics' && params && typeof params.uri === 'string') {
      const event = toClient(session, { type: 'diagnostics', uri: params.uri, version: params.version, diagnostics: Array.isArray(params.diagnostics) ? params.diagnostics.slice(0, 500) : [] }) as ServerEvent;
      if (event.type === 'diagnostics') {
        if (event.diagnostics.length) session.diagnostics.set(event.uri, event); else session.diagnostics.delete(event.uri);
        if (session.diagnostics.size > 2000) session.diagnostics.delete(session.diagnostics.keys().next().value as string);
      }
      emit(session, event);
    } else if (message.method === '$/progress' && params?.value && typeof params.value === 'object') {
      const value = params.value as { kind?: string; title?: string };
      if (value.kind === 'begin') session.busy++;
      if (value.kind === 'end') session.busy = Math.max(0, session.busy - 1);
      emit(session, { type: 'progress', busy: session.busy > 0, title: value.title });
    } else if (message.method === 'window/showMessage' && params && typeof params.message === 'string') {
      const level = params.type === 1 ? 'error' : params.type === 2 ? 'warning' : 'info';
      emit(session, { type: 'message', level, message: params.message.slice(0, 2000) });
    }
    return;
  }
  if (typeof message.id !== 'number') return;
  const waiter = session.pending.get(message.id);
  if (!waiter) return;
  session.pending.delete(message.id);
  clearTimeout(waiter.timer);
  if (message.error) waiter.reject(new Error(message.error.message || 'The language server reported an error.'));
  else waiter.resolve(message.result ?? null);
}

function rawRequest(session: Session, method: string, params: unknown, timeout = limits.requestMs) {
  const id = session.nextId++;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      session.pending.delete(id);
      try { send(session, { method: '$/cancelRequest', params: { id } }); } catch { /* already stopped */ }
      reject(new Error(`The language server did not answer ${method} in time.`));
    }, timeout);
    session.pending.set(id, { resolve, reject, timer });
    try { send(session, { id, method, params }); } catch (error) { clearTimeout(timer); session.pending.delete(id); reject(error as Error); }
  });
}

export type Spawner = (plan: LaunchPlan, cwd: string) => ChildProcess;
const defaultSpawner: Spawner = (plan, cwd) => spawn(plan.command, plan.args, { cwd, env: plan.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

/** The running session for the project and language, started (and initialized) on first use. */
export async function ensureSession(root: string, clientRoot: string, language: LanguageId, spawner: Spawner = defaultSpawner): Promise<Session> {
  const key = sessionKey(root, language);
  const existing = sessions.get(key);
  if (existing && !existing.stopped) {
    existing.clientRoot = clientRoot;
    touch(existing);
    await existing.ready;
    return existing;
  }
  if (sessions.size >= limits.maxSessions) {
    const oldest = [...sessions.values()].sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (oldest) stopSession(oldest, 'Stopped to make room for another project.');
  }
  const plan = planLaunch(language, root);
  const child = spawner(plan, root);
  const session: Session = {
    key, root, clientRoot, language, label: plan.label, process: child, pending: new Map(), nextId: 1, capabilities: {},
    listeners: new Set(), diagnostics: new Map(), ready: Promise.resolve(), stopped: false, lastUsed: Date.now(), stderr: '', busy: 0,
  };
  sessions.set(key, session);
  const read = createMessageReader();
  child.stdout?.on('data', (chunk: Buffer) => {
    try { for (const message of read(chunk)) handleMessage(session, message); }
    catch (error) { stopSession(session, error instanceof Error ? error.message : 'The language server sent invalid data.'); }
  });
  child.stderr?.on('data', (chunk: Buffer) => { session.stderr = (session.stderr + chunk.toString('utf8')).slice(-4000); });
  child.stdin?.on('error', () => { /* reported through exit */ });
  const exited = new Promise<never>((_, reject) => {
    child.once('error', (error) => { stopSession(session, error.message); reject(new LaunchError(`Could not start ${plan.label}: ${error.message}`)); });
    child.once('exit', (code, signal) => {
      const detail = session.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400);
      const reason = `The language server exited (${signal ?? code ?? 'unknown'}).${detail ? ` ${detail}` : ''}`;
      stopSession(session, reason);
      reject(new LaunchError(reason));
    });
  });
  exited.catch(() => {});
  session.ready = (async () => {
    const rootUri = pathToFileURL(root).href;
    const result = await Promise.race([rawRequest(session, 'initialize', {
      processId: process.pid, rootUri, rootPath: root, workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
      clientInfo: { name: 'VibeForge' }, initializationOptions: plan.initializationOptions ?? {},
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        window: { workDoneProgress: true },
        workspace: { configuration: true, workspaceFolders: true, symbol: { dynamicRegistration: false }, applyEdit: true, workspaceEdit: { documentChanges: true }, executeCommand: { dynamicRegistration: false } },
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          publishDiagnostics: { relatedInformation: false, tagSupport: { valueSet: [1, 2] }, versionSupport: true },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], insertReplaceSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }, labelDetailsSupport: true }, contextSupport: true },
          signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true } } },
          definition: { linkSupport: true }, typeDefinition: { linkSupport: true }, implementation: { linkSupport: true }, references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true }, rename: { prepareSupport: true },
          formatting: {}, rangeFormatting: {}, documentHighlight: {},
          codeAction: {
            codeActionLiteralSupport: { codeActionKind: { valueSet: ['', 'quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source', 'source.organizeImports', 'source.fixAll'] } },
            isPreferredSupport: true, disabledSupport: true, dataSupport: true, resolveSupport: { properties: ['edit'] },
          },
          inlayHint: { dynamicRegistration: false },
        },
      },
    }, limits.startMs), exited]) as { capabilities?: Record<string, unknown> } | null;
    session.capabilities = result?.capabilities ?? {};
    send(session, { method: 'initialized', params: {} });
  })();
  session.ready.catch(() => stopSession(session, 'The language server could not start.'));
  touch(session);
  await session.ready;
  return session;
}

export function stopSession(session: Session, reason = 'The language server stopped.') {
  if (session.stopped) return;
  session.stopped = true;
  clearTimeout(session.idle);
  if (sessions.get(session.key) === session) sessions.delete(session.key);
  for (const waiter of session.pending.values()) { clearTimeout(waiter.timer); waiter.reject(new Error(reason)); }
  session.pending.clear();
  emit(session, { type: 'stopped', reason });
  session.listeners.clear();
  const child = session.process;
  if (child.exitCode === null && child.signalCode === null) {
    try {
      // Ask politely, then make sure: the child must never outlive its session.
      child.stdin?.write(encodeMessage({ id: session.nextId++, method: 'shutdown' }));
      child.stdin?.write(encodeMessage({ method: 'exit' }));
      child.stdin?.end();
    } catch { /* stdin already closed */ }
    if (process.platform === 'win32' && child.pid) {
      // Kill the wrapper tree while its PID still exists; otherwise tsserver can
      // outlive the language-server wrapper and keep the project directory open.
      const taskkill = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      taskkill.unref();
    }
    const kill = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      if (process.platform === 'win32') {
        // TypeScript language-server owns a tsserver child. `ChildProcess.kill`
        // only ends the wrapper on Windows, leaving the project directory locked.
        const taskkill = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        taskkill.unref();
      } else child.kill('SIGKILL');
    }, 200);
    kill.unref?.();
  }
}

/** Stops every language server for the project folder (the workspace closed it). */
export function stopProject(root: string) {
  let stopped = 0;
  for (const session of [...sessions.values()]) if (norm(session.root) === norm(root)) { stopSession(session, 'The project was closed.'); stopped++; }
  return stopped;
}

export async function sessionRequest(session: Session, method: string, params: unknown) {
  if (!REQUEST_METHODS.has(method)) throw new FileAccessError(`${method} is not available.`, 400);
  if (method === 'workspace/executeCommand') return executeCommand(session, params);
  if (method === 'textDocument/codeAction') params = withoutRelatedInformation(params);
  await confineUris(session.root, params);
  touch(session);
  return toClient(session, await rawRequest(session, method, toServer(session, params)));
}

/** Diagnostics sent back as code action context may point at library files (relatedInformation); those are not needed. */
function withoutRelatedInformation(params: unknown) {
  const value = params as { context?: { diagnostics?: unknown[] } } | null;
  if (!value?.context || !Array.isArray(value.context.diagnostics)) return params;
  const diagnostics = value.context.diagnostics.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const { relatedInformation: _related, ...rest } = item as Record<string, unknown>;
    void _related;
    return rest;
  });
  return { ...value, context: { ...value.context, diagnostics } };
}

/**
 * Runs a command the server itself announced (executeCommandProvider), as a code action the user picked asks for.
 * Edits the server sends back meanwhile (workspace/applyEdit) are collected and returned, never written here:
 * the editor applies them to its buffers, where they can be undone.
 */
async function executeCommand(session: Session, params: unknown) {
  const value = params as { command?: unknown; arguments?: unknown } | null;
  const announced = (session.capabilities.executeCommandProvider as { commands?: unknown } | undefined)?.commands;
  if (!value || typeof value.command !== 'string' || !Array.isArray(announced) || !announced.includes(value.command)) {
    throw new FileAccessError(`The command ${typeof value?.command === 'string' ? value.command : '(none)'} is not available.`, 400);
  }
  if (session.captured) throw new FileAccessError('Another command is still running.', 409);
  await confineUris(session.root, value.arguments);
  touch(session);
  session.captured = [];
  try {
    const result = await rawRequest(session, 'workspace/executeCommand', toServer(session, { command: value.command, arguments: value.arguments ?? [] }));
    return { result: toClient(session, result), edits: session.captured };
  } finally {
    session.captured = undefined;
  }
}

export async function sessionNotify(session: Session, method: string, params: unknown) {
  if (!NOTIFY_METHODS.has(method)) throw new FileAccessError(`${method} is not available.`, 400);
  await confineUris(session.root, params);
  const uri = (params as { textDocument?: { uri?: unknown } } | null)?.textDocument?.uri;
  if (typeof uri === 'string') {
    session.openDocuments ??= new Set();
    if (method === 'textDocument/didOpen') session.openDocuments.add(uri);
    else if (method === 'textDocument/didClose') session.openDocuments.delete(uri);
  }
  touch(session);
  send(session, { method, params: toServer(session, params) });
}

/** Process ids of running servers, for resource reporting and tests. */
export function sessionInfo(session: Session) {
  return { language: session.language, label: session.label, pid: session.process.pid ?? null, capabilities: session.capabilities, busy: session.busy > 0 };
}

export function findSession(root: string, language: LanguageId) {
  const session = sessions.get(sessionKey(root, language));
  return session && !session.stopped ? session : undefined;
}
