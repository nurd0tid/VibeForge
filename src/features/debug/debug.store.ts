'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// Client side of Code Workspace debugging (see src/lib/debug-session.ts). One debug session at a time per window.
// Breakpoints, watch expressions and the last launch configuration persist; everything about a running session lives
// in memory only and is fetched from the adapter on demand (stack, scopes, variables when a node is expanded).

export type DebugKind = 'node' | 'dart' | 'flutter';
/** `condition` pauses only when it is true; `hitCondition` ("3", ">= 5", "%2") only on those hits; `logMessage` makes a logpoint that prints ("x is {x}") instead of pausing. */
export type Breakpoint = { line: number; enabled: boolean; condition?: string; hitCondition?: string; logMessage?: string };
export type DebugConfig = { kind: DebugKind; program: string; deviceId?: string; noDebug?: boolean };
export type Frame = { id: number; name: string; line: number; column: number; path?: string; source: string; subtle: boolean };
export type Scope = { name: string; variablesReference: number; expensive: boolean };
export type Variable = { name: string; value: string; type?: string; variablesReference: number };
export type ConsoleLine = { id: number; category: 'stdout' | 'stderr' | 'console' | 'input' | 'result' | 'error' | 'info'; text: string; link?: OutputLocation };
/** A place in a console line that names an existing project file; the server finds and checks it. */
export type OutputLocation = { start: number; end: number; path: string; line: number; column?: number };
export type SessionState = 'starting' | 'running' | 'paused' | 'ended';
export type DebugSessionInfo = {
  id: string; root: string; kind: DebugKind; label: string; program: string; state: SessionState; config: DebugConfig;
  vmServiceUri?: string; devToolsUrl?: string; appStarted?: boolean; endReason?: string; attached?: boolean;
};
export type Device = { id: string; name: string; targetPlatform: string; emulator: boolean; hotReload: boolean };

type State = {
  breakpoints: Record<string, Breakpoint[]>;
  watches: Record<string, string[]>;
  configs: Record<string, DebugConfig>;
  exceptionFilters: string[];
  session: DebugSessionInfo | null;
  error: string | null;
  threadId: number | null;
  stopReason: string | null;
  stopEpoch: number;
  frames: Frame[];
  selectedFrameId: number | null;
  scopes: Scope[];
  children: Record<number, Variable[] | 'loading' | { error: string }>;
  watchValues: Record<string, { value: string; ref: number; error?: boolean }>;
  verified: Record<string, boolean>;
  console: ConsoleLine[];
  devices: Device[] | null;
  devicesError: string | null;
  busy: boolean;
};

const CONSOLE_LIMIT = 1000;
let lineId = 0;

export const useDebugStore = create<State>()(persist((): State => ({
  breakpoints: {}, watches: {}, configs: {}, exceptionFilters: [],
  session: null, error: null, threadId: null, stopReason: null, stopEpoch: 0, frames: [], selectedFrameId: null, scopes: [], children: {},
  watchValues: {}, verified: {}, console: [], devices: null, devicesError: null, busy: false,
}), {
  name: 'vibeforge-debug',
  partialize: (state) => ({ breakpoints: state.breakpoints, watches: state.watches, configs: state.configs, exceptionFilters: state.exceptionFilters }),
}));

const set = useDebugStore.setState;
const get = useDebugStore.getState;

export const breakpointKey = (path: string, line: number) => `${path}\u0000${line}`;
const insideRoot = (root: string, path: string) => path.startsWith(`${root.replace(/[\\/]+$/, '')}/`) || path.startsWith(`${root.replace(/[\\/]+$/, '')}\\`);

export function log(category: ConsoleLine['category'], text: string, link?: OutputLocation) {
  if (!text) return;
  set((state) => {
    const next = [...state.console, { id: ++lineId, category, text, link }];
    return { console: next.length > CONSOLE_LIMIT ? next.slice(next.length - CONSOLE_LIMIT) : next };
  });
}

export function clearConsole() { set({ console: [] }); }

// ------------------------------------------------------------------------------------------------ server calls

const headers = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/workspace/debug', { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `The debugger request failed (HTTP ${response.status}).`);
  return data as T;
}

/** Sends a DAP request to the running session. */
export async function dap<T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  const session = get().session;
  if (!session || session.state === 'ended') throw new Error('No debug session is running.');
  return (await post<{ result: T }>({ action: 'request', root: session.root, session: session.id, command, args })).result;
}

// ------------------------------------------------------------------------------------------------ breakpoints

export function toggleBreakpoint(path: string, line: number) {
  set((state) => {
    const list = state.breakpoints[path] ?? [];
    const next = list.some((item) => item.line === line) ? list.filter((item) => item.line !== line) : [...list, { line, enabled: true }].sort((a, b) => a.line - b.line);
    const breakpoints = { ...state.breakpoints };
    if (next.length) breakpoints[path] = next; else delete breakpoints[path];
    return { breakpoints };
  });
  void syncBreakpoints(path);
}

/**
 * Adds or edits the breakpoint on a line with a condition and/or a log message; both empty leaves a plain breakpoint.
 */
export function editBreakpoint(path: string, line: number, { condition, hitCondition, logMessage }: { condition?: string; hitCondition?: string; logMessage?: string }) {
  const clean = (text?: string) => (text && text.trim() ? text : undefined);
  set((state) => {
    const list = state.breakpoints[path] ?? [];
    const existing = list.find((item) => item.line === line);
    const updated: Breakpoint = { line, enabled: existing?.enabled ?? true, condition: clean(condition), hitCondition: clean(hitCondition), logMessage: clean(logMessage) };
    const next = [...list.filter((item) => item.line !== line), updated].sort((a, b) => a.line - b.line);
    return { breakpoints: { ...state.breakpoints, [path]: next } };
  });
  void syncBreakpoints(path);
}

/** The DAP form of enabled breakpoints. */
function dapBreakpoints(list: Breakpoint[]) {
  return list.filter((item) => item.enabled).map((item) => ({ line: item.line, ...(item.condition ? { condition: item.condition } : {}), ...(item.hitCondition ? { hitCondition: item.hitCondition } : {}), ...(item.logMessage ? { logMessage: item.logMessage } : {}) }));
}

export function setBreakpointEnabled(path: string, line: number, enabled: boolean) {
  set((state) => ({ breakpoints: { ...state.breakpoints, [path]: (state.breakpoints[path] ?? []).map((item) => (item.line === line ? { ...item, enabled } : item)) } }));
  void syncBreakpoints(path);
}

export function removeBreakpoint(path: string, line: number) {
  if (get().breakpoints[path]?.some((item) => item.line === line)) toggleBreakpoint(path, line);
}

export function removeAllBreakpoints(root: string) {
  const paths = Object.keys(get().breakpoints).filter((path) => insideRoot(root, path));
  set((state) => ({ breakpoints: Object.fromEntries(Object.entries(state.breakpoints).filter(([path]) => !paths.includes(path))) }));
  for (const path of paths) void syncBreakpoints(path);
}

/** Lines of a file moved by an edit: breakpoints follow the decorations the editor keeps on their lines. */
export function moveBreakpoints(path: string, lines: { from: number; to: number }[]) {
  set((state) => {
    const list = state.breakpoints[path];
    if (!list) return {};
    const moved = list.map((item) => ({ ...item, line: lines.find((entry) => entry.from === item.line)?.to ?? item.line }));
    const unique = moved.filter((item, index) => moved.findIndex((other) => other.line === item.line) === index).sort((a, b) => a.line - b.line);
    return { breakpoints: { ...state.breakpoints, [path]: unique } };
  });
}

function applyVerified(path: string, requested: number[], results: { verified?: boolean; line?: number }[]) {
  set((state) => {
    const verified = { ...state.verified };
    requested.forEach((line, index) => { verified[breakpointKey(path, line)] = Boolean(results[index]?.verified); });
    return { verified };
  });
}

/** Sends a file's enabled breakpoints to the running session (DAP setBreakpoints replaces them per file). */
export async function syncBreakpoints(path: string) {
  const session = get().session;
  if (!session || session.state === 'ended' || session.state === 'starting' || !insideRoot(session.root, path)) return;
  const breakpoints = dapBreakpoints(get().breakpoints[path] ?? []);
  const lines = breakpoints.map((item) => item.line);
  try {
    const result = await dap<{ breakpoints?: { verified?: boolean; line?: number }[] }>('setBreakpoints', { source: { path, name: path.split(/[/\\]/).pop() }, breakpoints, lines });
    applyVerified(path, lines, result.breakpoints ?? []);
  } catch (error) {
    log('error', `Breakpoints in ${path.split(/[/\\]/).pop()} could not be set: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

export async function setExceptionFilters(filters: string[]) {
  set({ exceptionFilters: filters });
  if (get().session && get().session!.state !== 'ended') await dap('setExceptionBreakpoints', { filters }).catch(() => undefined);
}

// ------------------------------------------------------------------------------------------------ session

let stream: AbortController | null = null;

function resetPause() {
  return { threadId: get().threadId, frames: [], selectedFrameId: null, scopes: [], children: {}, stopReason: null };
}

/** The default launch configuration for the file in front of the user. */
export function defaultConfig(root: string, activeFilePath: string | null, flutterProject: boolean): DebugConfig {
  const saved = get().configs[root];
  if (activeFilePath && /\.[cm]?[jt]s$/i.test(activeFilePath) && !/\.d\.[cm]?ts$/i.test(activeFilePath)) return { kind: 'node', program: activeFilePath };
  if (activeFilePath && /\.dart$/i.test(activeFilePath) && !flutterProject) return { kind: 'dart', program: activeFilePath };
  if (saved) return saved;
  if (flutterProject) return { kind: 'flutter', program: `${root.replace(/[\\/]+$/, '')}/lib/main.dart` };
  return { kind: 'node', program: activeFilePath ?? '' };
}

/** `attach` is the address of an app the user started. It holds an access token, so it is sent once and never kept. */
export async function startDebugging(root: string, config: DebugConfig, attach?: string) {
  const current = get().session;
  if (current && current.state !== 'ended') throw new Error('Stop the running debug session first.');
  if (!config.program) throw new Error('Choose the program to run.');
  set((state) => ({ busy: true, error: null, configs: { ...state.configs, [root]: config }, verified: {}, watchValues: {}, ...resetPause(), threadId: null }));
  log('info', attach ? 'Attaching to the running app…' : `${config.noDebug ? 'Running' : 'Debugging'} ${config.program.split(/[/\\]/).pop()}${config.kind === 'flutter' && config.deviceId ? ` on ${config.deviceId}` : ''}…`);
  const breakpoints = Object.entries(get().breakpoints).filter(([path]) => insideRoot(root, path))
    .map(([path, list]) => {
      const enabled = dapBreakpoints(list);
      const details = enabled.filter((item) => item.condition || item.hitCondition || item.logMessage);
      return { path, lines: enabled.map((item) => item.line), ...(details.length ? { details } : {}) };
    }).filter((item) => item.lines.length);
  try {
    const summary = await post<{ id: string; kind: DebugKind; label: string; program: string; state: string; devToolsUrl?: string; vmServiceUri?: string; attached?: boolean }>({
      action: 'start', root, kind: config.kind, program: config.program, deviceId: config.kind === 'flutter' ? config.deviceId : undefined,
      noDebug: Boolean(config.noDebug), attach, breakpoints, exceptionFilters: get().exceptionFilters,
    });
    set({ session: { id: summary.id, root, kind: summary.kind, label: summary.label, program: summary.program, state: 'running', config, attached: summary.attached, vmServiceUri: summary.vmServiceUri, devToolsUrl: summary.devToolsUrl } });
    void listen(root, summary.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The debug session could not start.';
    set({ error: message });
    log('error', message);
    throw error;
  } finally {
    set({ busy: false });
  }
}

async function listen(root: string, id: string) {
  stream?.abort();
  const controller = new AbortController();
  stream = controller;
  let since = 0;
  for (let attempt = 0; attempt < 5 && !controller.signal.aborted; attempt++) {
    try {
      const query = new URLSearchParams({ root, session: id, since: String(since) });
      const response = await fetch(`/api/workspace/debug?${query}`, { headers, signal: controller.signal });
      if (!response.ok || !response.body) break;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { seq: number; event: string; body?: Record<string, unknown> };
          if (event.seq) since = event.seq;
          if (get().session?.id !== id) return;
          handleEvent(event.event, event.body ?? {});
          if (event.event === 'vibeforge.ended') return;
        }
      }
    } catch {
      if (controller.signal.aborted) return;
    }
    if (get().session?.id !== id || get().session?.state === 'ended') return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // The stream could not be kept: the session is unreachable from this window.
  if (get().session?.id === id && get().session?.state !== 'ended') ended('The connection to the debug session was lost.');
}

function ended(reason: string) {
  const session = get().session;
  if (!session || session.state === 'ended') return;
  set({ session: { ...session, state: 'ended', endReason: reason }, ...resetPause(), threadId: null, verified: {} });
}

function handleEvent(event: string, body: Record<string, unknown>) {
  const session = get().session;
  if (!session) return;
  switch (event) {
    case 'output': {
      const category = String(body.category ?? 'console');
      const text = String(body.output ?? '').replace(/\n$/, '');
      log(category === 'stderr' ? 'stderr' : category === 'stdout' ? 'stdout' : 'console', text, body.location as OutputLocation | undefined);
      break;
    }
    case 'stopped': {
      const threadId = typeof body.threadId === 'number' ? body.threadId : get().threadId;
      set((state) => ({ session: { ...session, state: 'paused' }, threadId, stopReason: String(body.reason ?? 'pause'), stopEpoch: state.stopEpoch + 1, children: {} }));
      void refreshStack();
      break;
    }
    case 'continued': set({ session: { ...session, state: 'running' }, ...resetPause() }); break;
    case 'thread': if (body.reason === 'started' && typeof body.threadId === 'number' && get().threadId === null) set({ threadId: body.threadId }); break;
    case 'breakpoint': {
      const item = body.breakpoint as { verified?: boolean; line?: number; source?: { path?: string } } | undefined;
      if (item?.source?.path && item.line) set((state) => ({ verified: { ...state.verified, [breakpointKey(item.source!.path!, item.line!)]: Boolean(item.verified) } }));
      else if (item && typeof item.line === 'number') {
        // Dart reports changes by id without a source: verify the line in whichever file has it.
        const path = Object.entries(get().breakpoints).find(([candidate, list]) => insideRoot(session.root, candidate) && list.some((bp) => bp.line === item.line))?.[0];
        if (path) set((state) => ({ verified: { ...state.verified, [breakpointKey(path, item.line!)]: Boolean(item.verified) } }));
      }
      break;
    }
    case 'vibeforge.breakpoints': {
      const files = (body.files ?? []) as { path: string; breakpoints: { verified?: boolean; line?: number }[] }[];
      for (const file of files) applyVerified(file.path, (get().breakpoints[file.path] ?? []).filter((item) => item.enabled).map((item) => item.line), file.breakpoints);
      break;
    }
    case 'vibeforge.devTools': set({ session: { ...session, vmServiceUri: String(body.vmServiceUri ?? ''), devToolsUrl: body.devToolsUrl ? String(body.devToolsUrl) : undefined } }); break;
    case 'flutter.appStarted': set({ session: { ...session, appStarted: true } }); log('info', 'The app started. Hot reload is available.'); break;
    case 'exited': log('info', `The program exited with code ${String(body.exitCode ?? '?')}.`); break;
    case 'vibeforge.ended': {
      const reason = String(body.reason ?? 'The debug session ended.');
      log('info', reason);
      ended(reason);
      break;
    }
  }
}

function toFrame(item: { id: number; name: string; line: number; column: number; source?: { path?: string; name?: string }; presentationHint?: string }): Frame {
  return { id: item.id, name: item.name, line: item.line, column: item.column, path: item.source?.path, source: item.source?.name ?? item.source?.path?.split(/[/\\]/).pop() ?? '', subtle: item.presentationHint === 'subtle' || item.presentationHint === 'deemphasize' };
}

async function refreshStack() {
  const { threadId, stopEpoch } = get();
  if (threadId === null) return;
  // The program may go on by itself, as when a Flutter app pauses only for its breakpoints to be set at the start.
  const gone = () => get().session?.state !== 'paused' || get().stopEpoch !== stopEpoch;
  try {
    const result = await dap<{ stackFrames?: Parameters<typeof toFrame>[0][] }>('stackTrace', { threadId, startFrame: 0, levels: 100 });
    const frames = (result.stackFrames ?? []).map(toFrame);
    const top = frames.find((frame) => frame.path && !frame.subtle) ?? frames[0];
    if (gone()) return;
    set({ frames });
    if (top) await selectFrame(top.id);
  } catch (error) {
    // The answer can come before the event that says the program went on.
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!gone()) log('error', `Could not read the call stack: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

export async function selectFrame(frameId: number) {
  set({ selectedFrameId: frameId, scopes: [], children: {} });
  try {
    const result = await dap<{ scopes?: Scope[] }>('scopes', { frameId });
    if (get().selectedFrameId !== frameId) return;
    const scopes = (result.scopes ?? []).map((scope) => ({ name: scope.name, variablesReference: scope.variablesReference, expensive: Boolean(scope.expensive) }));
    set({ scopes });
    const first = scopes.find((scope) => !scope.expensive);
    if (first) await loadChildren(first.variablesReference);
  } catch (error) {
    if (get().session?.state === 'paused') log('error', `Could not read the scopes: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  await refreshWatches();
}

export async function loadChildren(ref: number) {
  if (!ref) return;
  set((state) => ({ children: { ...state.children, [ref]: 'loading' } }));
  try {
    const result = await dap<{ variables?: Variable[] }>('variables', { variablesReference: ref });
    set((state) => ({ children: { ...state.children, [ref]: (result.variables ?? []).map((item) => ({ name: item.name, value: item.value, type: item.type, variablesReference: item.variablesReference ?? 0 })) } }));
  } catch (error) {
    set((state) => ({ children: { ...state.children, [ref]: { error: error instanceof Error ? error.message : 'Could not read the variables.' } } }));
  }
}

// ------------------------------------------------------------------------------------------------ watch and evaluate

export async function evaluate(expression: string, context: 'repl' | 'watch' | 'hover' = 'repl') {
  const frameId = get().selectedFrameId;
  return dap<{ result: string; variablesReference?: number }>('evaluate', { expression, context, ...(frameId !== null ? { frameId } : {}) });
}

export async function refreshWatches() {
  const session = get().session;
  if (!session) return;
  const list = get().watches[session.root] ?? [];
  const values: State['watchValues'] = {};
  await Promise.all(list.map(async (expression) => {
    try {
      const result = await evaluate(expression, 'watch');
      values[expression] = { value: result.result, ref: result.variablesReference ?? 0 };
    } catch (error) {
      values[expression] = { value: error instanceof Error ? error.message : 'not available', ref: 0, error: true };
    }
  }));
  set({ watchValues: values });
}

export function addWatch(root: string, expression: string) {
  const value = expression.trim();
  if (!value) return;
  set((state) => ({ watches: { ...state.watches, [root]: [...(state.watches[root] ?? []).filter((item) => item !== value), value] } }));
  if (get().session?.state === 'paused') void refreshWatches();
}

export function removeWatch(root: string, expression: string) {
  set((state) => ({ watches: { ...state.watches, [root]: (state.watches[root] ?? []).filter((item) => item !== expression) } }));
}

export async function replEvaluate(expression: string) {
  log('input', `> ${expression}`);
  try {
    const result = await evaluate(expression, 'repl');
    log('result', result.result);
  } catch (error) {
    log('error', error instanceof Error ? error.message : 'Evaluation failed.');
  }
}

// ------------------------------------------------------------------------------------------------ run control

async function threadFor() {
  const known = get().threadId;
  if (known !== null) return known;
  const result = await dap<{ threads?: { id: number }[] }>('threads');
  const id = result.threads?.[0]?.id ?? 1;
  set({ threadId: id });
  return id;
}

async function control(command: 'continue' | 'next' | 'stepIn' | 'stepOut' | 'pause') {
  try {
    const threadId = await threadFor();
    const epoch = get().stopEpoch;
    await dap(command, { threadId });
    // Adapters do not always send `continued` for steps; the next `stopped` replaces this state. A short step can
    // stop again (or end) before the request answers: that newer state must not be overwritten with "running".
    if (command !== 'pause' && get().stopEpoch === epoch) set((state) => (state.session && state.session.state !== 'ended' ? { session: { ...state.session, state: 'running' }, ...resetPause() } : {}));
  } catch (error) {
    log('error', error instanceof Error ? error.message : `${command} failed.`);
  }
}

export const continueRun = () => control('continue');
export const stepOver = () => control('next');
export const stepInto = () => control('stepIn');
export const stepOut = () => control('stepOut');
export const pauseRun = () => control('pause');

export async function stopDebugging() {
  const session = get().session;
  if (!session || session.state === 'ended') return;
  try {
    await post({ action: 'stop', root: session.root, session: session.id });
  } catch (error) {
    log('error', error instanceof Error ? error.message : 'Could not stop the debug session.');
    ended('Stopped.');
  }
}

export async function restartDebugging() {
  const session = get().session;
  if (!session || session.attached) return; // VibeForge cannot start an app it only attached to.
  const { root, config } = session;
  if (session.state !== 'ended') {
    await stopDebugging();
    for (let i = 0; i < 60 && get().session?.state !== 'ended'; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    if (get().session?.state !== 'ended') ended('Restarting.');
  }
  await startDebugging(root, config);
}

export async function hotReload(full = false) {
  const session = get().session;
  if (!session || session.kind !== 'flutter' || session.state === 'ended') return;
  log('info', full ? 'Hot restart…' : 'Hot reload…');
  try {
    const { applied } = await dap<{ applied?: boolean }>(full ? 'hotRestart' : 'hotReload', { reason: 'manual' });
    const name = full ? 'Hot restart' : 'Hot reload';
    if (applied === false) log('error', `${name} did not change the app: the code has errors, listed above. The app still runs the previous code.`);
    else log('info', `${name} finished.`);
  } catch (error) {
    log('error', error instanceof Error ? error.message : 'Hot reload failed.');
  }
}

export async function devToolsLink(): Promise<string> {
  const session = get().session;
  if (!session || session.state === 'ended') throw new Error('No program is running.');
  const { url } = await post<{ url: string }>({ action: 'devtools', root: session.root, session: session.id });
  if (!session.attached) set({ session: { ...session, devToolsUrl: url } });
  return url;
}

export async function loadDevices(root: string) {
  set({ devicesError: null });
  try {
    const { devices } = await post<{ devices: Device[] }>({ action: 'devices', root });
    set({ devices });
    return devices;
  } catch (error) {
    set({ devices: [], devicesError: error instanceof Error ? error.message : 'Could not list devices.' });
    return [];
  }
}

/** Forgets the session of another project (the workspace switched folders); the server stops it on project close. */
export function detachProject(root: string) {
  const session = get().session;
  if (session && session.root === root) {
    stream?.abort();
    stream = null;
    if (session.state !== 'ended') void post({ action: 'stop', root, session: session.id }).catch(() => undefined);
    set({ session: null, ...resetPause(), threadId: null, verified: {}, devices: null });
  }
}

/** The location the program is stopped at (top frame with a file), for the editor highlight and follow. */
export function stoppedLocation(state: State = get()) {
  if (state.session?.state !== 'paused') return null;
  const frame = state.frames.find((item) => item.id === state.selectedFrameId) ?? state.frames.find((item) => item.path && !item.subtle);
  return frame?.path ? { path: frame.path, line: frame.line, column: frame.column, top: frame.id === state.frames[0]?.id } : null;
}

/**
 * Keyboard shortcuts while the Code Workspace is open: F5 start/continue, Shift+F5 stop, Ctrl/Cmd+Shift+F5 restart,
 * F6 pause, F10 step over, F11 step into, Shift+F11 step out. Returns true when the key was handled.
 */
export function debugKeyHandler(event: KeyboardEvent, context: { root: string; activeFilePath: string | null; flutterProject?: boolean }) {
  const session = get().session;
  const live = session && session.state !== 'ended';
  const consume = () => { event.preventDefault(); event.stopPropagation(); return true; };
  switch (event.key) {
    case 'F5':
      if (event.shiftKey && (event.ctrlKey || event.metaKey)) { if (session) { void restartDebugging(); return consume(); } return false; }
      if (event.shiftKey) { if (live) { void stopDebugging(); return consume(); } return false; }
      if (live && session.state === 'paused') { void continueRun(); return consume(); }
      if (live) return consume();
      if (!context.root) return false;
      void startDebugging(context.root, defaultConfig(context.root, context.activeFilePath, Boolean(context.flutterProject))).catch(() => undefined);
      return consume();
    case 'F6': if (live && session.state === 'running') { void pauseRun(); return consume(); } return false;
    case 'F10': if (live && session.state === 'paused') { void stepOver(); return consume(); } return false;
    case 'F11':
      if (!live || session.state !== 'paused') return false;
      void (event.shiftKey ? stepOut() : stepInto());
      return consume();
    default: return false;
  }
}
