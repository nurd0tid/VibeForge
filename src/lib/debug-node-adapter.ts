import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DebugAdapter } from './debug-protocol.ts';
import { breakpointExpression, loadSourceMap, type SourceMap } from './debug-sourcemap.ts';
import { childEnvironment } from './child-env.ts';

// A light Debug Adapter Protocol adapter for Node.js, in process: it starts `node --inspect-brk=127.0.0.1:0 <program>`
// and drives the program over the Chrome DevTools Protocol (the inspector Node ships), using the global WebSocket.
// It answers the DAP requests the workspace uses; JavaScript files (CommonJS and ES modules) map 1:1 to the scripts the
// inspector reports, so breakpoints use file URLs. TypeScript works two ways: a .ts file Node runs itself (type
// stripping keeps lines and columns) maps 1:1, and compiled JavaScript with source maps maps breakpoints and paused
// locations between the .ts source and the generated code. Breakpoints may carry a condition or a log message
// (logpoint: logs, never pauses).

export type NodeLaunch = { program: string; args?: string[]; cwd: string; stopOnEntry?: boolean; runtime: { command: string; env: NodeJS.ProcessEnv } };

type RemoteObject = { type: string; subtype?: string; className?: string; value?: unknown; unserializableValue?: string; description?: string; objectId?: string };
type CallFrame = { callFrameId: string; functionName: string; url: string; location: { scriptId: string; lineNumber: number; columnNumber?: number }; scopeChain: { type: string; name?: string; object: RemoteObject }[] };
type Listener<T> = (value: T) => void;
type SourceBreakpoint = { line: number; condition?: string; hitCondition?: string; logMessage?: string };

const OUTPUT_LIMIT = 64 * 1024;
const INSPECTOR_NOISE = /^(Debugger listening on |For help, see: https:\/\/nodejs\.org\/en\/docs\/inspector|Debugger attached\.|Waiting for the debugger to disconnect\.\.\.)/;

/** The Node.js binary for debugging: `node` from the search path, else Electron's own runtime in Node mode. */
export function nodeRuntime(dirs: string[], env: NodeJS.ProcessEnv = process.env) {
  const names = process.platform === 'win32' ? ['node.exe'] : ['node'];
  for (const dir of dirs) for (const name of names) {
    const file = path.join(dir, name);
    try { if (fs.statSync(file).isFile()) return { command: file, env: childEnvironment({}, env) }; } catch { /* next */ }
  }
  const electron = Boolean(process.versions.electron);
  return { command: process.execPath, env: childEnvironment(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}, env) };
}

export function formatValue(value: RemoteObject): string {
  if (value.type === 'undefined') return 'undefined';
  if (value.unserializableValue) return value.unserializableValue;
  if (value.type === 'string') return JSON.stringify(value.value);
  if (value.subtype === 'null') return 'null';
  if (value.type === 'object' || value.type === 'function') return value.description ?? value.className ?? value.type;
  if (value.type === 'bigint') return `${value.description ?? value.value}`;
  return String(value.value ?? value.description ?? '');
}

/** The CDP condition for a DAP breakpoint: its condition, or for a logpoint a condition that logs and never pauses. */
function breakpointCondition(item: SourceBreakpoint, key: string) {
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  return breakpointExpression({ condition: text(item.condition), hitCondition: text(item.hitCondition), logMessage: text(item.logMessage) }, key);
}

const realpath = (file: string) => { try { return fs.realpathSync(file); } catch { return file; } };
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class NodeDebugAdapter implements DebugAdapter {
  private child?: ChildProcess;
  private socket?: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private eventListeners: Listener<{ event: string; body?: unknown }>[] = [];
  private exitListeners: Listener<string>[] = [];
  private scripts = new Map<string, string>();
  private maps = new Map<string, SourceMap>();
  /** Breakpoints per source file as the client asked for them, kept to place them in scripts that load later. */
  private requestedBreakpoints = new Map<string, { file: string; items: { id: number; item: SourceBreakpoint }[] }>();
  /** Breakpoints placed through a source map: source key -> CDP breakpoint ids. */
  private mappedBreakpoints = new Map<string, string[]>();
  /** Placements in flight: the program resumes from its first pause only after they are done. */
  private placing = new Set<Promise<unknown>>();
  private frames: CallFrame[] = [];
  private refs = new Map<number, string>();
  private nextRef = 1;
  private epoch = 0;
  private breakpoints = new Map<string, string[]>();
  private bpLines = new Map<string, { id: number; line: number; path: string }>();
  private nextBreakpoint = 1;
  private launch?: NodeLaunch;
  private stepping = false;
  private pausing = false;
  private started = false;
  private exited = false;
  private disposed = false;
  private stderrBuffer = '';

  request(command: string, args: unknown = {}): Promise<unknown> {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (command) {
      case 'initialize':
        // `initialized` follows the launch: breakpoints can only be set once the inspector is connected.
        return Promise.resolve({
          supportsConfigurationDoneRequest: true, supportsEvaluateForHovers: true, supportsTerminateRequest: true,
          supportsConditionalBreakpoints: true, supportsHitConditionalBreakpoints: true, supportsLogPoints: true,
          exceptionBreakpointFilters: [{ filter: 'uncaught', label: 'Uncaught Exceptions', default: false }, { filter: 'all', label: 'All Exceptions', default: false }],
        });
      case 'launch': return this.start(a as unknown as NodeLaunch);
      case 'setBreakpoints': return this.setBreakpoints(a);
      case 'setExceptionBreakpoints': {
        const filters = Array.isArray(a.filters) ? a.filters : [];
        return this.cdp('Debugger.setPauseOnExceptions', { state: filters.includes('all') ? 'all' : filters.includes('uncaught') ? 'uncaught' : 'none' }).then(() => ({}));
      }
      case 'configurationDone': return this.cdp('Runtime.runIfWaitingForDebugger').then(() => ({}));
      case 'threads': return Promise.resolve({ threads: [{ id: 1, name: 'Main Thread' }] });
      case 'stackTrace': return Promise.resolve(this.stackTrace());
      case 'scopes': return Promise.resolve(this.scopes(Number(a.frameId)));
      case 'variables': return this.variables(Number(a.variablesReference));
      case 'continue': return this.resume('Debugger.resume').then(() => ({ allThreadsContinued: true }));
      case 'next': return this.resume('Debugger.stepOver', true).then(() => ({}));
      case 'stepIn': return this.resume('Debugger.stepInto', true).then(() => ({}));
      case 'stepOut': return this.resume('Debugger.stepOut', true).then(() => ({}));
      case 'pause': this.pausing = true; return this.cdp('Debugger.pause').then(() => ({}));
      case 'evaluate': return this.evaluate(String(a.expression ?? ''), a.frameId === undefined ? undefined : Number(a.frameId), String(a.context ?? 'repl'));
      case 'disconnect': case 'terminate': this.dispose(); return Promise.resolve({});
      default: return Promise.reject(new Error(`${command} is not supported by the Node.js debugger.`));
    }
  }

  onEvent(listener: Listener<{ event: string; body?: unknown }>) { this.eventListeners.push(listener); }
  onExit(listener: Listener<string>) { this.exitListeners.push(listener); }

  private emit(event: string, body?: unknown) { for (const listener of this.eventListeners) listener({ event, body }); }

  private output(category: 'stdout' | 'stderr' | 'console', text: string) {
    if (text) this.emit('output', { category, output: text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}…\n` : text });
  }

  private cdp<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The Node.js program is not running.'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Node.js did not answer ${method}.`)); }, 15000);
      this.pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value as T); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  private async start(launch: NodeLaunch) {
    if (this.started) throw new Error('This debug session already started a program.');
    this.started = true;
    this.launch = launch;
    const child = spawn(launch.runtime.command, ['--inspect-brk=127.0.0.1:0', launch.program, ...(launch.args ?? [])], {
      cwd: launch.cwd, env: launch.runtime.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
    });
    this.child = child;
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (text: string) => this.output('stdout', text));
    const address = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Node.js did not open its inspector.')), 20000);
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (text: string) => {
        this.stderrBuffer += text;
        const lines = this.stderrBuffer.split('\n');
        this.stderrBuffer = lines.pop() ?? '';
        const shown: string[] = [];
        for (const line of lines) {
          const match = /Debugger listening on (ws:\/\/\S+)/.exec(line);
          if (match) { clearTimeout(timer); resolve(match[1]); continue; }
          // The program finished but the inspector keeps Node alive until the debugger leaves: leave.
          if (/^Waiting for the debugger to disconnect/.test(line)) { this.socket?.close(); continue; }
          if (!INSPECTOR_NOISE.test(line)) shown.push(line);
        }
        if (shown.length) this.output('stderr', `${shown.join('\n')}\n`);
      });
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Node.js exited (${code}) before the debugger connected.`)); });
    });
    child.once('exit', (code, signal) => {
      if (this.stderrBuffer && !INSPECTOR_NOISE.test(this.stderrBuffer)) this.output('stderr', this.stderrBuffer);
      this.exited = true;
      this.emit('exited', { exitCode: code ?? (signal ? 1 : 0) });
      this.finish(`The program exited (${signal ?? code}).`);
    });
    const url = await address;
    const socket = new WebSocket(url);
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('Could not connect to the Node.js inspector.')), { once: true });
    });
    socket.addEventListener('message', (message) => this.receive(String(message.data)));
    socket.addEventListener('close', () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error('The Node.js inspector closed.'));
      this.pending.clear();
    });
    await this.cdp('Runtime.enable');
    await this.cdp('Debugger.enable');
    // Pause before any script with a source map runs, so mapped breakpoints are placed before its code executes.
    await this.cdp('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptWithSourceMapExecution' }).catch(() => undefined);
    this.emit('initialized');
    return {};
  }

  private receive(raw: string) {
    let message: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } };
    try { message = JSON.parse(raw); } catch { return; }
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message)); else waiter.resolve(message.result);
      return;
    }
    const params = message.params ?? {};
    switch (message.method) {
      case 'Debugger.scriptParsed': {
        const url = String(params.url ?? '');
        const scriptId = String(params.scriptId);
        if (url.startsWith('file://')) { try { this.scripts.set(scriptId, fileURLToPath(url)); } catch { /* not a path */ } }
        else if (path.isAbsolute(url)) this.scripts.set(scriptId, url);
        const script = this.scripts.get(scriptId);
        const mapUrl = typeof params.sourceMapURL === 'string' ? params.sourceMapURL : '';
        // Only program scripts: Node's own and dependency code keep their generated locations.
        if (script && mapUrl && this.launch && !script.split(path.sep).includes('node_modules')) {
          const map = loadSourceMap(script, mapUrl, this.launch.cwd);
          if (map) { this.maps.set(scriptId, map); this.track(this.placeMapped(scriptId)); }
        }
        break;
      }
      case 'Debugger.paused': this.paused(params as { callFrames: CallFrame[]; reason: string; hitBreakpoints?: string[] }); break;
      case 'Debugger.resumed': break;
      case 'Debugger.breakpointResolved': {
        for (const [key, ids] of this.breakpoints) {
          if (!ids.includes(String(params.breakpointId))) continue;
          const known = this.bpLines.get(`${key}\u0000${params.breakpointId}`);
          if (known) this.emit('breakpoint', { reason: 'changed', breakpoint: { id: known.id, verified: true, line: known.line, source: { path: known.path } } });
        }
        break;
      }
      case 'Runtime.exceptionThrown': {
        const details = params.exceptionDetails as { exception?: RemoteObject; text?: string } | undefined;
        if (details) this.output('stderr', `${details.exception?.description ?? details.text ?? 'Uncaught exception'}\n`);
        break;
      }
    }
  }

  private paused(params: { callFrames: CallFrame[]; reason: string; hitBreakpoints?: string[]; data?: { scriptId?: string } }) {
    if (params.reason === 'instrumentation') {
      // A script with a source map is about to run: place its breakpoints, then let it run.
      const scriptId = String(params.data?.scriptId ?? params.callFrames?.[0]?.location.scriptId ?? '');
      this.track(this.placeMapped(scriptId));
      void this.settled().then(() => this.cdp('Debugger.resume').catch(() => undefined));
      return;
    }
    this.epoch++;
    this.frames = params.callFrames ?? [];
    this.refs.clear();
    const firstBreak = params.reason === 'Break on start' || (params.reason === 'other' && !this.stepping && !this.pausing && !params.hitBreakpoints?.length && this.epoch === 1);
    // Breakpoints mapped into scripts parsed so far must be in place before the program runs past its first pause.
    if (firstBreak && !this.launch?.stopOnEntry) { void this.settled().then(() => this.cdp('Debugger.resume').catch(() => undefined)); return; }
    const reason = params.hitBreakpoints?.length ? 'breakpoint'
      : params.reason === 'exception' || params.reason === 'promiseRejection' ? 'exception'
        : firstBreak ? 'entry' : this.pausing ? 'pause' : this.stepping ? 'step' : 'pause';
    this.stepping = false;
    this.pausing = false;
    this.emit('stopped', { reason, threadId: 1, allThreadsStopped: true });
  }

  private async resume(method: string, step = false) {
    this.stepping = step;
    this.frames = [];
    this.refs.clear();
    const epoch = this.epoch;
    await this.cdp(method);
    // A short step can pause again before Node answers the step request: report "continued" only if it has not.
    if (this.epoch === epoch) this.emit('continued', { threadId: 1, allThreadsContinued: true });
  }

  private frameId(index: number) { return this.epoch * 10000 + index + 1; }
  private frameAt(id: number) {
    const index = id - this.epoch * 10000 - 1;
    return index >= 0 && index < this.frames.length ? this.frames[index] : undefined;
  }

  private stackTrace() {
    const stackFrames = this.frames.slice(0, 200).map((frame, index) => {
      const generated = this.scripts.get(frame.location.scriptId) ?? (frame.url.startsWith('file://') ? fileURLToPath(frame.url) : undefined);
      // Through the source map, the TypeScript line; code without a mapping keeps its generated location.
      const original = this.maps.get(frame.location.scriptId)?.originalFor(frame.location.lineNumber, frame.location.columnNumber ?? 0);
      const file = original?.path ?? generated;
      const internal = !file || frame.url.startsWith('node:');
      return {
        id: this.frameId(index), name: frame.functionName || '(anonymous)',
        line: (original?.line ?? frame.location.lineNumber) + 1, column: (original?.column ?? frame.location.columnNumber ?? 0) + 1,
        source: file ? { name: path.basename(file), path: file } : { name: frame.url || 'internal' },
        presentationHint: internal ? 'subtle' : 'normal',
      };
    });
    return { stackFrames, totalFrames: stackFrames.length };
  }

  private reference(objectId: string) {
    const ref = this.nextRef++;
    this.refs.set(ref, objectId);
    return ref;
  }

  private scopes(frameId: number) {
    const frame = this.frameAt(frameId);
    if (!frame) return { scopes: [] };
    const names: Record<string, string> = { local: 'Local', closure: 'Closure', global: 'Global', block: 'Block', module: 'Module', script: 'Script', catch: 'Catch', with: 'With', eval: 'Eval' };
    return {
      scopes: frame.scopeChain.filter((scope) => scope.object.objectId).map((scope) => ({
        name: names[scope.type] ?? scope.type, variablesReference: this.reference(scope.object.objectId!), expensive: scope.type === 'global',
      })),
    };
  }

  private async variables(ref: number) {
    const objectId = this.refs.get(ref);
    if (!objectId) return { variables: [] };
    const result = await this.cdp<{ result: { name: string; value?: RemoteObject; get?: RemoteObject }[] }>('Runtime.getProperties', { objectId, ownProperties: true, generatePreview: false });
    const variables = (result.result ?? []).filter((item) => item.value).slice(0, 500).map((item) => {
      const value = item.value!;
      const expandable = value.type === 'object' && value.subtype !== 'null' && value.objectId;
      return { name: item.name, value: formatValue(value), type: value.className ?? value.type, variablesReference: expandable ? this.reference(value.objectId!) : 0 };
    });
    return { variables };
  }

  private async evaluate(expression: string, frameId: number | undefined, context: string) {
    if (!expression.trim()) return { result: '', variablesReference: 0 };
    const frame = frameId === undefined ? undefined : this.frameAt(frameId);
    const options = { expression, generatePreview: false, throwOnSideEffect: context === 'hover', silent: context !== 'repl' };
    const reply = frame
      ? await this.cdp<{ result: RemoteObject; exceptionDetails?: { exception?: RemoteObject; text?: string } }>('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, ...options })
      : await this.cdp<{ result: RemoteObject; exceptionDetails?: { exception?: RemoteObject; text?: string } }>('Runtime.evaluate', { ...options, replMode: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description?.split('\n')[0] ?? reply.exceptionDetails.text ?? 'Evaluation failed.');
    const value = reply.result;
    const expandable = value.type === 'object' && value.subtype !== 'null' && value.objectId;
    return { result: formatValue(value), type: value.className ?? value.type, variablesReference: expandable ? this.reference(value.objectId!) : 0 };
  }

  private async setBreakpoints(args: Record<string, unknown>) {
    const source = args.source as { path?: string } | undefined;
    const file = source?.path;
    if (!file) throw new Error('A breakpoint needs a file.');
    const real = realpath(file);
    const key = real;
    for (const id of [...(this.breakpoints.get(key) ?? []), ...(this.mappedBreakpoints.get(key) ?? [])]) {
      await this.cdp('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => undefined);
      this.bpLines.delete(`${key}\u0000${id}`);
    }
    this.mappedBreakpoints.delete(key);
    const requested = ((Array.isArray(args.breakpoints) ? args.breakpoints : []) as SourceBreakpoint[]).slice(0, 500);
    const ids: string[] = [];
    const result: { id: number; verified: boolean; line: number; source?: { path: string }; message?: string }[] = [];
    const items = requested.map((item) => ({ id: this.nextBreakpoint++, item }));
    this.requestedBreakpoints.set(key, { file, items });
    // A file URL for ES modules and CommonJS alike; also match the plain path some loaders report.
    const urlRegex = `^(${escape(pathToFileURL(real).href)}|${escape(real)})$`;
    for (const { id, item } of items) {
      try {
        const condition = breakpointCondition(item, `${key}:${id}`);
        const reply = await this.cdp<{ breakpointId: string; locations: { lineNumber: number }[] }>('Debugger.setBreakpointByUrl', {
          urlRegex, lineNumber: Math.max(0, Number(item.line) - 1), columnNumber: 0, ...(condition ? { condition } : {}),
        });
        ids.push(reply.breakpointId);
        const line = reply.locations[0] ? reply.locations[0].lineNumber + 1 : Number(item.line);
        this.bpLines.set(`${key}\u0000${reply.breakpointId}`, { id, line, path: file });
        result.push({ id, verified: reply.locations.length > 0, line, source: { path: file } });
      } catch (error) {
        result.push({ id, verified: false, line: Number(item.line), message: error instanceof Error ? error.message : 'Breakpoint failed.' });
      }
    }
    this.breakpoints.set(key, ids);
    // Scripts already loaded whose source map includes this file get the breakpoints now; later ones when they load.
    for (const scriptId of this.maps.keys()) {
      for (const placed of await this.placeMapped(scriptId, key)) {
        const entry = result.find((candidate) => candidate.id === placed.id);
        if (entry) { entry.verified = true; entry.line = placed.line; }
      }
    }
    return { breakpoints: result };
  }

  private track(work: Promise<unknown>) {
    this.placing.add(work);
    void work.catch(() => undefined).finally(() => this.placing.delete(work));
  }

  private async settled() {
    while (this.placing.size) await Promise.allSettled([...this.placing]);
  }

  /** Places the requested breakpoints of mapped sources (all, or one source `only`) in a script with a source map. */
  private async placeMapped(scriptId: string, only?: string) {
    const map = this.maps.get(scriptId);
    const placed: { id: number; line: number }[] = [];
    if (!map) return placed;
    for (const [key, { file, items }] of this.requestedBreakpoints) {
      if (only && key !== only) continue;
      const sourceIndex = map.sourceIndex(file);
      if (sourceIndex < 0) continue;
      for (const { id, item } of items) {
        const target = map.generatedFor(sourceIndex, Math.max(0, Number(item.line) - 1));
        if (!target) continue;
        let condition: string | undefined;
        try { condition = breakpointCondition(item, `${key}:${id}`); } catch { continue; }
        try {
          const reply = await this.cdp<{ breakpointId: string }>('Debugger.setBreakpoint', {
            location: { scriptId, lineNumber: target.line, columnNumber: target.column }, ...(condition ? { condition } : {}),
          });
          this.mappedBreakpoints.set(key, [...(this.mappedBreakpoints.get(key) ?? []), reply.breakpointId]);
          const line = target.originalLine + 1;
          this.bpLines.set(`${key}\u0000${reply.breakpointId}`, { id, line, path: file });
          placed.push({ id, line });
          if (!only) this.emit('breakpoint', { reason: 'changed', breakpoint: { id, verified: true, line, source: { path: file } } });
        } catch { /* the same location already has a breakpoint, or the script is gone */ }
      }
    }
    return placed;
  }

  private finish(reason: string) {
    if (this.disposed) return;
    this.disposed = true;
    this.socket?.close();
    this.emit('terminated', {});
    for (const listener of this.exitListeners) listener(reason);
  }

  dispose() {
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      const kill = (signal: NodeJS.Signals) => {
        try {
          if (child.pid && process.platform === 'win32') {
            try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
            try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Stop-Process -Id ${Number(child.pid)} -Force -ErrorAction SilentlyContinue`], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
            // taskkill can return before Node releases its file handles. Ask
            // the ChildProcess as well so its exit event and handle cleanup are
            // observed by the adapter before the session is considered ended.
            try { child.kill('SIGKILL'); } catch { /* already gone */ }
          } else if (child.pid) process.kill(-child.pid, signal);
          else child.kill(signal);
        } catch { try { child.kill(signal); } catch { /* gone */ } }
      };
      kill('SIGTERM');
      const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) kill('SIGKILL'); }, 1500);
      timer.unref?.();
    } else if (!this.exited) {
      this.finish('The debug session stopped.');
    }
    this.socket?.close();
  }
}
