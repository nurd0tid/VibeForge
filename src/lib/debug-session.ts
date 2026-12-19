import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs, { readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDart, searchPath } from './language-server.ts';
import { NodeDebugAdapter, nodeRuntime } from './debug-node-adapter.ts';
import { allowedCommand, createDapReader, DEVICE_ID, devToolsUrl, encodeDap, localVmService, type DapMessage, type DebugAdapter, type DebugKind } from './debug-protocol.ts';
import { FileAccessError, insideProject } from './workspace-file-access.ts';
import { childEnvironment } from './child-env.ts';

// Debug sessions for the Code Workspace. A session starts only when the user starts one, talks the Debug Adapter
// Protocol to a fixed adapter (the in-process Node.js adapter, `dart debug_adapter` or `flutter debug_adapter` from the
// user's SDK), and ends when the program ends, the user stops it, the project closes, or nobody has watched it for a
// while. The program must be a file inside the project; only the listed DAP requests reach the adapter.

export type DebugEventRecord = { seq: number; event: string; body?: unknown };
export type StartOptions = {
  kind: DebugKind; program: string; args?: string[]; deviceId?: string; noDebug?: boolean; stopOnEntry?: boolean;
  /** Flutter only: attach to the app with this VM service address instead of starting one. VibeForge never ends that app. */
  attach?: string;
  breakpoints?: { path: string; lines: number[]; details?: { line: number; condition?: string; hitCondition?: string; logMessage?: string }[] }[]; exceptionFilters?: string[];
};
export type Session = {
  id: string; root: string; clientRoot: string; kind: DebugKind; label: string; program: string;
  adapter: DebugAdapter; capabilities: Record<string, unknown>; events: DebugEventRecord[]; seq: number;
  listeners: Set<(event: DebugEventRecord) => void>; state: 'starting' | 'running' | 'terminated';
  lastUsed: number; vmServiceUri?: string; devToolsUrl?: string; sweep?: ReturnType<typeof setInterval>;
  /** Attached to an app the user started: stopping detaches. `secrets` are the access tokens to it, kept out of events. */
  attached?: boolean; secrets?: string[];
  /** The exit code the adapter reported for the program, if any. */
  exitCode?: number;
  /** Names seen in output and the project file each one means, if any. */
  files: Map<string, string | null>;
};

const runtime = globalThis as typeof globalThis & { vibeForgeDebugSessions?: Map<string, Session> };
const sessions = runtime.vibeForgeDebugSessions ??= new Map<string, Session>();
export const debugLimits = { maxSessions: 4, maxEvents: 2000, idleMs: 15 * 60 * 1000, requestMs: 30000, launchMs: 10 * 60 * 1000, keepEndedMs: 2 * 60 * 1000, stopGraceMs: 8000 };

export class DebugLaunchError extends Error {}
export { findDart };

// ------------------------------------------------------------------------------------------------ SDK discovery

const exists = (file: string) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const realpath = (file: string) => { try { return fs.realpathSync(file); } catch { return file; } };

/** The flutter tool: the project's FVM SDK, FLUTTER_ROOT, then `flutter` found on PATH or in common folders. */
export function findFlutter(root: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()) {
  const name = process.platform === 'win32' ? 'flutter.bat' : 'flutter';
  const candidates = [path.join(root, '.fvm', 'flutter_sdk', 'bin', name)];
  if (env.FLUTTER_ROOT) candidates.push(path.join(env.FLUTTER_ROOT, 'bin', name));
  for (const dir of searchPath(env, home)) candidates.push(path.join(dir, name));
  const found = candidates.find(exists);
  return found ? realpath(found) : undefined;
}

/** Devices Flutter can run on (`flutter devices --machine`). */
export function flutterDevices(root: string, timeout = 60000): Promise<{ id: string; name: string; targetPlatform: string; emulator: boolean; hotReload: boolean }[]> {
  const flutter = findFlutter(root);
  if (!flutter) return Promise.reject(new DebugLaunchError('Flutter is not installed. Install the Flutter SDK, or open Setup to locate it.'));
  // Windows resolves .bat files through a shell. Calling flutter.bat directly
  // with execFile raises EINVAL, which made Run & Debug miss devices even
  // though the Devices & SDK surface could start the same emulator.
  const command = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : flutter;
  const commandArgs = process.platform === 'win32'
    ? ['/d', '/c', flutter, '--suppress-analytics', 'devices', '--machine', '--device-timeout=5']
    : ['--suppress-analytics', 'devices', '--machine', '--device-timeout=5'];
  return new Promise((resolve, reject) => {
    execFile(command, commandArgs, { cwd: root, env: childEnvironment(), timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      const start = stdout.indexOf('[');
      if (start < 0) { reject(new Error(error ? `flutter devices failed: ${error.message.split('\n')[0]}` : 'flutter devices printed no device list.')); return; }
      try {
        const list = JSON.parse(stdout.slice(start)) as { id: string; name: string; targetPlatform: string; emulator?: boolean; isSupported?: boolean; capabilities?: { hotReload?: boolean } }[];
        resolve(list.filter((device) => device.isSupported !== false && DEVICE_ID.test(device.id)).slice(0, 100).map((device) => ({
          id: device.id, name: device.name, targetPlatform: device.targetPlatform, emulator: Boolean(device.emulator), hotReload: device.capabilities?.hotReload !== false,
        })));
      } catch {
        reject(new Error('flutter devices printed an unreadable device list.'));
      }
    });
  });
}

// ------------------------------------------------------------------------------------------------ stdio adapters

/** A debug adapter child process speaking DAP over stdio (dart/flutter debug_adapter). */
export class StdioDebugAdapter implements DebugAdapter {
  private child: ChildProcess;
  private seq = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private events: ((event: { event: string; body?: unknown }) => void)[] = [];
  private exits: ((reason: string) => void)[] = [];
  private gone = false;
  private stderr = '';

  constructor(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, spawner: typeof spawn = spawn) {
    const child = spawner(command, args, {
      cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
      shell: process.platform === 'win32' && /\.bat$/i.test(command),
    });
    this.child = child;
    const read = createDapReader();
    child.stdout?.on('data', (chunk: Buffer) => {
      try { for (const message of read(chunk)) this.receive(message); }
      catch (error) { this.end(error instanceof Error ? error.message : 'The debug adapter sent invalid data.'); this.dispose(); }
    });
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString('utf8')).slice(-4000); });
    child.stdin?.on('error', () => { /* reported through exit */ });
    child.once('error', (error) => this.end(`Could not start the debug adapter: ${error.message}`));
    child.once('exit', (code, signal) => {
      const detail = this.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400);
      this.end(`The debug adapter exited (${signal ?? code ?? 'unknown'}).${detail ? ` ${detail}` : ''}`);
    });
  }

  private send(message: DapMessage) {
    if (this.gone || !this.child.stdin?.writable) throw new Error('The debug adapter is not running.');
    this.child.stdin.write(encodeDap(message));
  }

  private receive(message: DapMessage) {
    if (message.type === 'event') { for (const listener of this.events) listener({ event: message.event, body: message.body }); return; }
    if (message.type === 'request') {
      // Reverse requests (runInTerminal, startDebugging) would start processes outside this session: refuse them.
      try { this.send({ seq: this.seq++, type: 'response', request_seq: message.seq, command: message.command, success: false, message: 'Not supported by VibeForge.' }); } catch { /* gone */ }
      return;
    }
    const waiter = this.pending.get(message.request_seq);
    if (!waiter) return;
    this.pending.delete(message.request_seq);
    clearTimeout(waiter.timer);
    if (message.success) waiter.resolve(message.body ?? {});
    else waiter.reject(new Error(message.message || `${message.command} failed.`));
  }

  request(command: string, args?: unknown, timeout = debugLimits.requestMs) {
    const seq = this.seq++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(seq); reject(new Error(`The debug adapter did not answer ${command} in time.`)); }, timeout);
      timer.unref?.();
      this.pending.set(seq, { resolve, reject, timer });
      try { this.send({ seq, type: 'request', command, arguments: args }); } catch (error) { clearTimeout(timer); this.pending.delete(seq); reject(error as Error); }
    });
  }

  onEvent(listener: (event: { event: string; body?: unknown }) => void) { this.events.push(listener); }
  onExit(listener: (reason: string) => void) { this.exits.push(listener); }

  private end(reason: string) {
    if (this.gone) return;
    this.gone = true;
    for (const waiter of this.pending.values()) { clearTimeout(waiter.timer); waiter.reject(new Error(reason)); }
    this.pending.clear();
    for (const listener of this.exits) listener(reason);
  }

  dispose() {
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    // The adapter's process group holds the debuggee (and flutter's own children): end all of it.
    const kill = (signal: NodeJS.Signals) => {
      try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); } catch { try { child.kill(signal); } catch { /* gone */ } }
    };
    kill('SIGTERM');
    const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) kill('SIGKILL'); }, 2000);
    timer.unref?.();
  }
}

// ------------------------------------------------------------------------------------------------ paths

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
const norm = (value: string) => (caseInsensitive ? value.toLowerCase() : value);

/** Rewrites every `path` property in a DAP value. */
export function mapPaths(value: unknown, visit: (file: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => mapPaths(item, visit));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) =>
    [key, key === 'path' && typeof item === 'string' ? visit(item) : mapPaths(item, visit)]));
}

function moveRoot(file: string, from: string, to: string) {
  if (from === to || !path.isAbsolute(file)) return file;
  const prefix = norm(from.replace(/[\\/]+$/, ''));
  const value = norm(file);
  if (value !== prefix && !value.startsWith(prefix + path.sep)) return file;
  return to.replace(/[\\/]+$/, '') + file.slice(prefix.length);
}

/** Every `path` a window sends must name a file inside the project; it is replaced by its real path. */
export async function confinePaths(root: string, value: unknown): Promise<unknown> {
  const files: string[] = [];
  mapPaths(value, (file) => { files.push(file); return file; });
  const real = new Map<string, string>();
  for (const file of files) real.set(file, await insideProject(root, file));
  return mapPaths(value, (file) => real.get(file) ?? file);
}

// ------------------------------------------------------------------------------------------------ sessions

/** The value with `secret` removed from every string in it. */
function withoutSecret(value: unknown, secret: string): unknown {
  if (typeof value === 'string') return value.replaceAll(secret, '…').replaceAll(encodeURIComponent(secret), '…');
  if (Array.isArray(value)) return value.map((item) => withoutSecret(item, secret));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, withoutSecret(item, secret)]));
}

const LOCATION = /(?:file:\/\/|package:)?[^\s():'"<>|]{1,300}\.(?:dart|[cm]?[jt]sx?):(\d{1,6})(?::(\d{1,6}))?/g;

/**
 * The first place in a line of program output that names an existing file of the project, as offsets in the text plus the
 * file. Paths relative to the project, absolute paths, file: URLs and `package:` URIs of the project itself count.
 */
export function outputLocation(session: Pick<Session, 'root' | 'files'>, output: string) {
  const text = output.slice(0, 2000);
  if (!/\.(?:dart|[cm]?[jt]sx?):\d/.test(text)) return undefined;
  let tries = 0;
  for (const match of text.matchAll(LOCATION)) {
    if (++tries > 8) return undefined;
    const name = match[0].slice(0, match[0].search(/:\d{1,6}(?::\d{1,6})?$/));
    let file = session.files.get(name);
    if (file === undefined) {
      file = projectFile(session.root, name);
      if (session.files.size < 500) session.files.set(name, file);
    }
    if (file) return { start: match.index, end: match.index + match[0].length, path: file, line: Number(match[1]), column: match[2] ? Number(match[2]) : undefined };
  }
  return undefined;
}

/** The real path of an existing file inside the project, or null. */
function projectFile(root: string, name: string): string | null {
  try {
    let file = name;
    if (name.startsWith('file://')) file = fileURLToPath(name);
    else if (name.startsWith('package:')) {
      const own = /^name:\s*['"]?(\w+)/m.exec(readFileSync(path.join(root, 'pubspec.yaml'), 'utf8'))?.[1];
      if (!own || !name.startsWith(`package:${own}/`)) return null;
      file = path.join('lib', name.slice(`package:${own}/`.length));
    }
    const real = realpathSync(path.resolve(root, file));
    return real.startsWith(root.replace(/[\\/]+$/, '') + path.sep) && statSync(real).isFile() ? real : null;
  } catch { return null; }
}

function record(session: Session, event: string, body?: unknown) {
  for (const secret of session.secrets ?? []) body = withoutSecret(body, secret);
  const output = event === 'output' ? (body as { output?: unknown } | undefined)?.output : undefined;
  if (typeof output === 'string') body = { ...(body as object), location: outputLocation(session, output) };
  const item: DebugEventRecord = { seq: ++session.seq, event, body: session.root === session.clientRoot ? body : mapPaths(body, (file) => moveRoot(file, session.root, session.clientRoot)) };
  session.events.push(item);
  if (session.events.length > debugLimits.maxEvents) session.events.splice(0, session.events.length - debugLimits.maxEvents);
  for (const listener of session.listeners) listener(item);
}

function adapterEvent(session: Session, event: string, body: unknown) {
  if (event === 'output') {
    const output = body as { output?: string; category?: string };
    // Telemetry and adapter-internal categories are not program output.
    if (output?.category === 'telemetry') return;
    if (typeof output?.output === 'string' && output.output.length > 64 * 1024) body = { ...output, output: `${output.output.slice(0, 64 * 1024)}…\n` };
  }
  if (event === 'dart.debuggerUris') {
    const uri = (body as { vmServiceUri?: string })?.vmServiceUri;
    if (typeof uri === 'string') {
      session.vmServiceUri = uri;
      session.devToolsUrl = devToolsUrl(uri);
      // A tool attaching can put its own service, with its own token, in front of the app's.
      const own = session.attached ? localVmService(uri) : null;
      if (own?.secret) session.secrets?.push(own.secret);
      record(session, 'vibeforge.devTools', session.attached ? { vmServiceUri: own?.origin ?? 'attached' } : { vmServiceUri: uri, devToolsUrl: session.devToolsUrl });
      if (session.attached) return;
    }
  }
  if (event === 'exited' && typeof (body as { exitCode?: unknown })?.exitCode === 'number') session.exitCode = (body as { exitCode: number }).exitCode;
  if (event === 'terminated') end(session, session.attached ? 'Detached. The app was not stopped.' : programEndReason(session.exitCode, session.kind !== 'flutter' || Boolean(session.vmServiceUri)));
  record(session, event, body);
}

/** Why a program ended, in words that send the reader to the output when it did not end well. */
export function programEndReason(exitCode: number | undefined, started: boolean): string {
  if (!started) return 'The app did not start: the build or launch failed. Open the Debug Console for the build output.';
  if (typeof exitCode === 'number' && exitCode !== 0) return `The program ended with exit code ${exitCode}. Open the Debug Console for its output.`;
  return 'The program ended.';
}

function end(session: Session, reason: string) {
  if (session.state === 'terminated') return;
  session.state = 'terminated';
  record(session, 'vibeforge.ended', { reason });
  session.adapter.dispose();
  clearInterval(session.sweep);
  const timer = setTimeout(() => { if (sessions.get(session.id) === session) sessions.delete(session.id); session.listeners.clear(); }, debugLimits.keepEndedMs);
  timer.unref?.();
}

export type AdapterFactory = (kind: DebugKind, root: string) => { adapter: DebugAdapter; label: string };

export const defaultAdapterFactory: AdapterFactory = (kind, root) => {
  if (kind === 'node') return { adapter: new NodeDebugAdapter(), label: 'Node.js' };
  const env = childEnvironment();
  if (kind === 'dart') {
    const dart = findDart(root);
    if (!dart) throw new DebugLaunchError('Debugging Dart needs the Dart or Flutter SDK. Install Flutter, or open Setup to locate it.');
    return { adapter: new StdioDebugAdapter(dart, ['debug_adapter'], root, env), label: 'Dart' };
  }
  const flutter = findFlutter(root);
  if (!flutter) throw new DebugLaunchError('Running Flutter needs the Flutter SDK. Install Flutter, or open Setup to locate it.');
  return { adapter: new StdioDebugAdapter(flutter, ['--suppress-analytics', 'debug_adapter'], root, env), label: 'Flutter' };
};

function waitForEvent(session: Session, name: string, timeout: number) {
  return new Promise<void>((resolve, reject) => {
    if (session.events.some((item) => item.event === name)) { resolve(); return; }
    const timer = setTimeout(() => { session.listeners.delete(listener); reject(new Error(`The debug adapter did not send ${name}.`)); }, timeout);
    const listener = (item: DebugEventRecord) => {
      if (item.event === name) { clearTimeout(timer); session.listeners.delete(listener); resolve(); }
      else if (item.event === 'vibeforge.ended') { clearTimeout(timer); session.listeners.delete(listener); reject(new Error((item.body as { reason?: string })?.reason ?? 'The debug session ended.')); }
    };
    session.listeners.add(listener);
  });
}

/** Checks that a Dart VM service answers at the address. The WebSocket handshake fails on a redirect. */
async function vmServiceAnswers(address: string) {
  const socket = new WebSocket(address);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 5000);
      socket.onopen = () => socket.send(JSON.stringify({ jsonrpc: '2.0', id: '1', method: 'getVersion', params: {} }));
      socket.onerror = () => { clearTimeout(timer); reject(new Error('closed')); };
      socket.onmessage = ({ data }) => {
        clearTimeout(timer);
        try { if ((JSON.parse(String(data)) as { result?: { type?: string } }).result?.type === 'Version') { resolve(); return; } } catch { /* not a VM service */ }
        reject(new Error('other'));
      };
    });
  } catch {
    throw new DebugLaunchError('No running Flutter app answers at that address. Copy the VM service address that flutter run printed, and check that the app still runs in debug mode.');
  } finally {
    socket.close();
  }
}

/**
 * Starts a debug session for `options.program` in the project `root` (a real path from projectRoot). `clientRoot` is the
 * folder as the window names it; paths in events are reported in its terms.
 */
export async function startSession(root: string, clientRoot: string, options: StartOptions, factory: AdapterFactory = defaultAdapterFactory): Promise<Session> {
  if (!['node', 'dart', 'flutter'].includes(options.kind)) throw new DebugLaunchError('Unknown debugger.');
  const program = await insideProject(root, moveRoot(options.program, clientRoot, root));
  if (!exists(program)) throw new FileAccessError('The program file does not exist.', 404);
  if (options.kind === 'node' && !/\.[cm]?[jt]s$/i.test(program)) throw new DebugLaunchError('The Node.js debugger runs .js, .mjs, .cjs and (with a Node.js that strips types) .ts files.');
  if ((options.kind === 'dart' || options.kind === 'flutter') && !/\.dart$/i.test(program)) throw new DebugLaunchError('Choose a .dart file with a main() function.');
  if (options.deviceId !== undefined && !DEVICE_ID.test(options.deviceId)) throw new DebugLaunchError('That device id cannot be used.');
  const service = options.attach === undefined ? null : localVmService(options.attach);
  if (options.attach !== undefined) {
    if (options.kind !== 'flutter') throw new DebugLaunchError('Only Flutter apps can be attached to.');
    if (!service) throw new DebugLaunchError('Enter the VM service address of an app on this computer, such as http://127.0.0.1:50000/token=/.');
    await vmServiceAnswers(service.ws);
  }
  const args = (options.args ?? []).filter((item): item is string => typeof item === 'string').slice(0, 64).map((item) => item.slice(0, 4096));

  if (sessions.size >= debugLimits.maxSessions) {
    const oldest = [...sessions.values()].sort((a, b) => Number(b.state === 'terminated') - Number(a.state === 'terminated') || a.lastUsed - b.lastUsed)[0];
    if (oldest) { stopSession(oldest, 'Stopped to make room for another debug session.'); sessions.delete(oldest.id); }
  }
  const { adapter, label } = factory(options.kind, root);
  const session: Session = {
    id: randomUUID(), root, clientRoot, kind: options.kind, label, program: moveRoot(program, root, clientRoot), adapter, capabilities: {},
    events: [], seq: 0, listeners: new Set(), state: 'starting', lastUsed: Date.now(), files: new Map(),
    ...(service ? { attached: true, secrets: service.secret ? [service.secret] : [] } : {}),
  };
  sessions.set(session.id, session);
  adapter.onEvent(({ event, body }) => adapterEvent(session, event, body));
  adapter.onExit((reason) => end(session, reason));
  session.sweep = setInterval(() => {
    if (session.listeners.size === 0 && Date.now() - session.lastUsed > debugLimits.idleMs) stopSession(session, 'Stopped: no window has watched this debug session for a while.');
  }, 60000);
  session.sweep.unref?.();

  try {
    session.capabilities = (await adapter.request('initialize', {
      clientID: 'vibeforge', clientName: 'VibeForge', adapterID: options.kind, pathFormat: 'path', linesStartAt1: true, columnsStartAt1: true,
      supportsVariableType: true, supportsRunInTerminalRequest: false, supportsProgressReporting: false, locale: 'en',
    })) as Record<string, unknown> ?? {};
    const launchArgs = service
      ? { program, cwd: root, vmServiceUri: service.ws, toolArgs: options.deviceId ? ['-d', options.deviceId] : [] }
      : options.kind === 'node'
      ? { program, args, cwd: root, stopOnEntry: Boolean(options.stopOnEntry), runtime: nodeRuntime(searchPath()) }
      : options.kind === 'dart'
        ? { program, args, cwd: root, noDebug: Boolean(options.noDebug), console: 'debugConsole' }
        : { program, args, cwd: root, noDebug: Boolean(options.noDebug), toolArgs: options.deviceId ? ['-d', options.deviceId] : [] };
    const initialized = waitForEvent(session, 'initialized', options.kind === 'node' ? 30000 : 60000);
    const launched = adapter.request(service ? 'attach' : 'launch', launchArgs, options.kind === 'flutter' ? debugLimits.launchMs : debugLimits.requestMs * 4);
    launched.catch((error: unknown) => {
      if (session.state === 'terminated') return;
      record(session, 'output', { category: 'stderr', output: `${error instanceof Error ? error.message : 'Launch failed.'}\n` });
      stopSession(session, error instanceof Error ? error.message : 'Launch failed.');
    });
    await Promise.race([initialized, launched.then(() => initialized)]);
    const verified: { path: string; breakpoints: unknown }[] = [];
    for (const item of (options.breakpoints ?? []).slice(0, 200)) {
      const file = await insideProject(root, moveRoot(item.path, clientRoot, root)).catch(() => null);
      if (!file) continue;
      const lines = item.lines.filter((line) => Number.isInteger(line) && line > 0).slice(0, 500);
      const detail = (line: number) => item.details?.find((entry) => entry.line === line);
      const breakpoints = lines.map((line) => {
        const extra = detail(line);
        return { line, ...(extra?.condition ? { condition: extra.condition } : {}), ...(extra?.hitCondition ? { hitCondition: extra.hitCondition } : {}), ...(extra?.logMessage ? { logMessage: extra.logMessage } : {}) };
      });
      const result = await adapter.request('setBreakpoints', { source: { path: file, name: path.basename(file) }, breakpoints, lines }).catch(() => null) as { breakpoints?: unknown } | null;
      verified.push({ path: item.path, breakpoints: result?.breakpoints ?? [] });
    }
    const filters = (session.capabilities.exceptionBreakpointFilters as unknown[] | undefined)?.length ? (options.exceptionFilters ?? []).filter((item) => typeof item === 'string') : null;
    if (filters) await adapter.request('setExceptionBreakpoints', { filters }).catch(() => undefined);
    if (session.capabilities.supportsConfigurationDoneRequest) await adapter.request('configurationDone', {});
    // Flutter is launched with --start-paused so the adapter can finish DAP
    // setup first. The workspace's Start Debugging action is expected to run
    // the app immediately; otherwise Android shows a blank surface until a
    // second, invisible Continue command is sent.
    if (options.kind === 'flutter' && !service) await adapter.request('continue', { threadId: 1 }).catch(() => undefined);
    if (session.state === 'starting') session.state = 'running';
    record(session, 'vibeforge.breakpoints', { files: verified });
    return session;
  } catch (error) {
    stopSession(session, error instanceof Error ? error.message : 'The debug session could not start.');
    throw error instanceof FileAccessError || error instanceof DebugLaunchError ? error : new DebugLaunchError(error instanceof Error ? error.message : 'The debug session could not start.');
  }
}

/** Forwards an allow-listed request from the window; paths are confined to the project and mapped both ways. */
export async function sessionRequest(session: Session, command: string, args: unknown) {
  if (!allowedCommand(session.kind, command)) throw new FileAccessError(`${command} is not available.`, 400);
  if (session.state === 'terminated') throw new Error('The debug session has ended.');
  session.lastUsed = Date.now();
  const confined = await confinePaths(session.root, session.root === session.clientRoot ? args : mapPaths(args, (file) => moveRoot(file, session.clientRoot, session.root)));
  const timeout = command === 'hotRestart' || command === 'hotReload' ? 120000 : debugLimits.requestMs;
  const reload = command === 'hotRestart' || command === 'hotReload';
  const mark = session.seq;
  const result = await session.adapter.request(command, confined, timeout);
  if (reload) return { applied: await reloadApplied(session, mark) };
  return session.root === session.clientRoot ? result : mapPaths(result, (file) => moveRoot(file, session.root, session.clientRoot));
}

/**
 * Whether the app runs the edited code. The adapter answers a hot reload the same way when the code does not compile; only
 * its output differs, so that is read: a compile error with no "Reloaded" or "Restarted" line means the old code still runs.
 */
async function reloadApplied(session: Session, mark: number) {
  const lines = () => session.events.filter((event) => event.seq > mark && event.event === 'output').map((event) => String((event.body as { output?: unknown })?.output));
  for (let attempt = 0; ; attempt++) {
    const seen = lines();
    // Flutter may still emit a stale "Reloaded" line after a compile failure. The
    // diagnostic is authoritative: the old code remains running and the edit was
    // not applied.
    if (seen.some((line) => /(?:\.dart:\d+:\d+:\s*)?Error:\s/i.test(line))) return false;
    if (seen.some((line) => /^(Reloaded|Restarted application)\b/.test(line))) return true;
    // The Windows Flutter tester can report the reload acknowledgement before
    // its analyzer diagnostic arrives. Give a failed reload a few more event
    // loop turns, while successful reloads still return on their acknowledgement.
    if (attempt === 60) return !seen.some((line) => /(?:\.dart:\d+:\d+:\s*)?Error:\s|^Failed to Hot Re/i.test(line));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export function stopSession(session: Session, reason = 'The debug session was stopped.') {
  if (session.state === 'terminated') return;
  if (session.attached && session.state === 'running') reason = 'Detached. The app was not stopped.';
  // Ask the adapter to end the program (or only to let go of it), then make sure every process VibeForge started is gone.
  // Flutter stops the app on a phone when asked to terminate it; a bare disconnect can leave it running.
  const terminated = !session.attached && session.kind === 'flutter'
    ? session.adapter.request('terminate', {}, 6000).catch(() => undefined) : Promise.resolve(undefined);
  const polite = terminated.then(() => session.adapter.request('disconnect', { terminateDebuggee: !session.attached, restart: false }, 3000)).catch(() => undefined);
  // Flutter answers `disconnect` before it has told a phone or emulator to stop the app; ending the adapter at once leaves that
  // app running. So wait, for a bounded time, until the adapter has finished and left by itself. Detaching needs no such wait.
  const grace = !session.attached && session.kind === 'flutter' ? debugLimits.stopGraceMs : 0;
  const left = new Promise<void>((resolve) => session.adapter.onExit(() => resolve()));
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());
  const finished = polite.then(() => (grace ? Promise.race([left, sleep(grace)]) : undefined));
  void Promise.race([finished, sleep(9000 + grace)]).finally(() => end(session, reason));
}

// ------------------------------------------------------------------------------------------------ DevTools

type DevToolsServer = { process: ChildProcess; ready: Promise<string>; idle?: ReturnType<typeof setTimeout> };
const devTools = globalThis as typeof globalThis & { vibeForgeDevTools?: DevToolsServer };

/** One `dart devtools` server for the app, started the first time a user opens DevTools; it stops when idle. */
function devToolsServer(root: string): Promise<string> {
  const running = devTools.vibeForgeDevTools;
  if (running && running.process.exitCode === null && running.process.signalCode === null) return running.ready;
  const dart = findDart(root);
  if (!dart) return Promise.reject(new DebugLaunchError('DevTools needs the Dart or Flutter SDK.'));
  const env = childEnvironment();
  const child = spawn(dart, ['devtools', '--machine', '--no-launch-browser'], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const ready = new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('DevTools did not start.')), 60000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (text: string) => {
      buffer = (buffer + text).slice(-64 * 1024);
      for (const line of buffer.split('\n')) {
        try {
          const event = JSON.parse(line) as { event?: string; params?: { host?: string; port?: number } };
          if (event.event === 'server.started' && event.params?.port) { clearTimeout(timer); resolve(`http://${event.params.host ?? '127.0.0.1'}:${event.params.port}/`); }
        } catch { /* partial line */ }
      }
    });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('DevTools exited.')); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
  const server: DevToolsServer = { process: child, ready };
  devTools.vibeForgeDevTools = server;
  ready.catch(() => { if (devTools.vibeForgeDevTools === server) devTools.vibeForgeDevTools = undefined; });
  return ready;
}

function stopIdleDevTools() {
  const server = devTools.vibeForgeDevTools;
  if (!server) return;
  clearTimeout(server.idle);
  server.idle = setTimeout(() => {
    if ([...sessions.values()].some((session) => session.state !== 'terminated')) return;
    server.process.kill();
    devTools.vibeForgeDevTools = undefined;
  }, debugLimits.idleMs);
  server.idle.unref?.();
}

/**
 * A DevTools page for the session's VM service: the one DDS serves (flutter run starts it) when it answers,
 * otherwise a `dart devtools` server connected to the VM service.
 */
export async function sessionDevTools(session: Session, probe: typeof fetch = fetch): Promise<string> {
  if (!session.vmServiceUri) throw new Error('The program has not started its VM service yet.');
  const served = devToolsUrl(session.vmServiceUri);
  if (served) {
    const reply = await probe(served, { signal: AbortSignal.timeout(3000) }).catch(() => null);
    await reply?.body?.cancel().catch(() => undefined);
    if (reply?.ok) return served;
  }
  const base = await devToolsServer(session.root);
  stopIdleDevTools();
  const ws = session.vmServiceUri.replace(/^http/, 'ws').replace(/\/?$/, '').replace(/(\/ws)?$/, '/ws');
  return `${base}?uri=${encodeURIComponent(ws)}`;
}

/** Ends the DevTools server (app shutdown, tests). */
export function stopDevTools() {
  const server = devTools.vibeForgeDevTools;
  devTools.vibeForgeDevTools = undefined;
  if (server) { clearTimeout(server.idle); server.process.kill(); }
}

export function findDebugSession(id: string) { return sessions.get(id); }
export function projectSessions(root: string) { return [...sessions.values()].filter((session) => norm(session.root) === norm(root)); }
export function runningDebugSessions() { return [...sessions.values()]; }

/**
 * Stops every session that is still running, for the app closing: an app VibeForge started is stopped, an attached one only
 * let go. Resolves when all have ended or after `limitMs`.
 */
export async function stopAllSessions(limitMs = 12000) {
  const live = [...sessions.values()].filter((session) => session.state !== 'terminated');
  for (const session of live) stopSession(session, 'VibeForge closed.');
  for (const end = Date.now() + limitMs; Date.now() < end && live.some((session) => session.state !== 'terminated');) await new Promise((resolve) => setTimeout(resolve, 100));
  return live.length;
}

/** Stops every debug session of the project (the workspace closed it). */
export function stopProjectSessions(root: string) {
  let stopped = 0;
  for (const session of projectSessions(root)) if (session.state !== 'terminated') { stopSession(session, 'The project was closed.'); stopped++; }
  return stopped;
}

export function sessionSummary(session: Session) {
  return { id: session.id, kind: session.kind, label: session.label, program: session.program, state: session.state, capabilities: session.capabilities, attached: Boolean(session.attached), seq: session.seq,
    ...(session.attached ? { vmServiceUri: session.vmServiceUri && 'attached' } : { devToolsUrl: session.devToolsUrl, vmServiceUri: session.vmServiceUri }) };
}
