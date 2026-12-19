'use client';

import type { Monaco, OnMount } from '@monaco-editor/react';
import type { WorkspaceProblem } from '@/lib/workspace-diagnostics';
import { documentSymbols, workspaceEditFiles, type LspDocumentSymbol, type LspRange, type LspTextEdit } from '@/lib/lsp-edits';

// The workspace side of the language servers in src/lib/language-server.ts. One service per open project; one
// client per language, started the first time a file of that language is open. Monaco's providers ask the service of
// the project currently open, so switching projects never mixes results.

import { inlayHintsEnabled, languageOfPath, MARKER_OWNER, onInlayHintsChange, setInlayHintsEnabled, type LanguageId } from './language-ids';
export { languageOfPath, MARKER_OWNER, setInlayHintsEnabled, type LanguageId };
export type ClientState = { language: LanguageId; state: 'starting' | 'ready' | 'unavailable' | 'stopped' | 'error'; message?: string; busy?: boolean; label?: string };
type Editor = Parameters<OnMount>[0];
// Monaco's own types are not resolvable from the app (the editor loads at runtime), so the shapes used here are local.
type Pos = { lineNumber: number; column: number };
type Model = { uri: { scheme: string; fsPath: string }; getValue(): string; getWordUntilPosition(position: Pos): { startColumn: number; endColumn: number } };
type Suggestion = { detail?: string; documentation?: unknown; additionalTextEdits?: unknown } & Record<string, unknown>;
type Capabilities = Record<string, unknown> & { completionProvider?: { triggerCharacters?: string[] }; renameProvider?: boolean | { prepareProvider?: boolean } };

const headers = { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' };
const MAX_DOCUMENT = 4 * 1024 * 1024;


function lspLanguageId(path: string) {
  if (/\.dart$/i.test(path)) return 'dart';
  if (/\.tsx$/i.test(path)) return 'typescriptreact';
  if (/\.jsx$/i.test(path)) return 'javascriptreact';
  if (/\.[cm]?js$/i.test(path)) return 'javascript';
  return 'typescript';
}

class RequestError extends Error {
  unavailable: boolean;
  constructor(message: string, unavailable = false) { super(message); this.unavailable = unavailable; }
}

async function post<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/workspace/lsp', { method: 'POST', headers, body: JSON.stringify(body), signal, keepalive: body.action === 'stop' });
  const data = await response.json().catch(() => ({})) as { error?: string; unavailable?: boolean };
  if (!response.ok) throw new RequestError(data.error || `The language server request failed (HTTP ${response.status}).`, Boolean(data.unavailable));
  return data as T;
}

type Document = { version: number; text: string };

class LanguageClient {
  state: ClientState;
  capabilities: Capabilities = {};
  documents = new Map<string, Document>();
  private starting?: Promise<boolean>;
  private stream?: AbortController;
  private queue: Promise<unknown> = Promise.resolve();
  private retryAt = 0;

  constructor(private service: WorkspaceLanguageService, readonly language: LanguageId) {
    this.state = { language, state: 'stopped' };
  }

  private set(state: Partial<ClientState>) {
    this.state = { ...this.state, ...state };
    this.service.changed();
  }

  /** Starts the server once; resolves false while it is unavailable (missing SDK) or failed. */
  ensure(): Promise<boolean> {
    if (this.state.state === 'ready') return Promise.resolve(true);
    if (this.starting) return this.starting;
    if ((this.state.state === 'unavailable' || this.state.state === 'error') && Date.now() < this.retryAt) return Promise.resolve(false);
    this.set({ state: 'starting', message: undefined });
    this.starting = (async () => {
      try {
        const info = await post<{ capabilities: Capabilities; label: string }>({ action: 'start', root: this.service.root, language: this.language });
        if (this.service.disposed) return false;
        this.capabilities = info.capabilities ?? {};
        this.documents.clear();
        this.set({ state: 'ready', label: info.label });
        this.listen();
        this.service.clientReady(this);
        return true;
      } catch (error) {
        const unavailable = error instanceof RequestError && error.unavailable;
        this.retryAt = Date.now() + (unavailable ? 60000 : 15000);
        this.set({ state: unavailable ? 'unavailable' : 'error', message: error instanceof Error ? error.message : 'The language server did not start.' });
        return false;
      } finally {
        this.starting = undefined;
      }
    })();
    return this.starting;
  }

  private async listen() {
    this.stream?.abort();
    const controller = new AbortController();
    this.stream = controller;
    let reason = 'The language server stopped.';
    try {
      const query = new URLSearchParams({ root: this.service.root, language: this.language });
      const response = await fetch(`/api/workspace/lsp?${query}`, { headers, signal: controller.signal });
      if (!response.ok || !response.body) throw new Error('The language server stream did not open.');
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
          const event = JSON.parse(line) as { type: string; uri?: string; diagnostics?: unknown[]; busy?: boolean; reason?: string; message?: string; level?: string };
          if (event.type === 'diagnostics' && event.uri) this.service.diagnostics(this.language, event.uri, (event.diagnostics ?? []) as LspDiagnostic[]);
          else if (event.type === 'progress') this.set({ busy: Boolean(event.busy) });
          else if (event.type === 'stopped') reason = event.reason || reason;
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      reason = error instanceof Error ? error.message : reason;
    }
    if (controller.signal.aborted || this.stream !== controller) return;
    // The server ended (idle, crash or project closed elsewhere). The next request starts it again and reopens files.
    this.documents.clear();
    this.service.clearLanguage(this.language);
    this.set({ state: 'stopped', message: reason, busy: false });
  }

  /** Runs notifications and requests in order, so a request always sees the text sent before it. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  sync(path: string, text: string) {
    if (text.length > MAX_DOCUMENT) return Promise.resolve();
    return this.serial(async () => {
      if (this.state.state !== 'ready') return;
      const uri = this.service.uriOf(path);
      const known = this.documents.get(uri);
      if (known && known.text === text) return;
      if (!known) {
        this.documents.set(uri, { version: 1, text });
        await post({ action: 'notify', root: this.service.root, language: this.language, method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: lspLanguageId(path), version: 1, text } } });
        // typescript-language-server can defer its first diagnostics until it sees a change
        // notification. Re-send the initial buffer as version 2 so a freshly opened file is
        // diagnosed consistently on Windows as well as on Unix.
        this.documents.get(uri)!.version++;
        await post({ action: 'notify', root: this.service.root, language: this.language, method: 'textDocument/didChange', params: { textDocument: { uri, version: 2 }, contentChanges: [{ text }] } });
        return;
      }
      known.version++;
      known.text = text;
      await post({ action: 'notify', root: this.service.root, language: this.language, method: 'textDocument/didChange', params: { textDocument: { uri, version: known.version }, contentChanges: [{ text }] } });
    }).catch(() => undefined);
  }

  close(path: string) {
    return this.serial(async () => {
      const uri = this.service.uriOf(path);
      if (!this.documents.delete(uri) || this.state.state !== 'ready') return;
      await post({ action: 'notify', root: this.service.root, language: this.language, method: 'textDocument/didClose', params: { textDocument: { uri } } });
    }).catch(() => undefined);
  }

  request<T>(method: string, params: unknown): Promise<T> {
    return this.serial(async () => (await post<{ result: T }>({ action: 'request', root: this.service.root, language: this.language, method, params })).result);
  }

  dispose() {
    this.stream?.abort();
    this.stream = undefined;
  }
}

type LspDiagnostic = { range: LspRange; severity?: number; message: string; source?: string; code?: string | number; tags?: number[] };
export type LspCodeAction = {
  title: string; kind?: string; isPreferred?: boolean; disabled?: { reason: string }; diagnostics?: LspDiagnostic[]; edit?: unknown; data?: unknown;
  /** A code action's command object, or (for a bare LSP Command) the command name. */
  command?: { command: string; title?: string; arguments?: unknown[] } | string; arguments?: unknown[];
};
export type OpenTarget = { path: string; line: number; column: number };
export type RenameRequest = { path: string; line: number; column: number; placeholder: string };

/** Everything the workspace page needs to hear from the service. */
export type ServiceHost = {
  changed: () => void;
  open: (target: OpenTarget) => void;
  readFile: (path: string) => Promise<string | null>;
  notice: (message: string) => void;
  rename: (request: RenameRequest) => void;
  workspaceSymbols: () => void;
  /** Applies text edits to one file: its open buffer (undoable) or, for a file that is not open, the disk. */
  applyEdits: (path: string, edits: LspTextEdit[]) => Promise<boolean>;
};

export class WorkspaceLanguageService {
  disposed = false;
  clients = new Map<LanguageId, LanguageClient>();
  private problems = new Map<string, WorkspaceProblem[]>();
  private texts = new Map<string, string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private monaco?: Monaco;

  constructor(readonly root: string, private host: ServiceHost) {}

  attach(monaco: Monaco) {
    if (this.monaco === monaco) return;
    this.monaco = monaco;
    installProviders(monaco);
    // Diagnostics can arrive before a tab's model exists; apply them when it is created.
    monaco.editor.onDidCreateModel((model: Model) => {
      if (active === this && model.uri.scheme === 'file') setTimeout(() => {
        for (const path of this.raw.keys()) this.applyMarkers(path);
      }, 0);
    });
    this.refreshBuiltIns();
    for (const path of this.problems.keys()) this.applyMarkers(path);
  }

  changed() { if (!this.disposed) this.host.changed(); }
  hostOf() { return this.host; }

  private restoreWindowsDrive(path: string) {
    const root = this.root.replaceAll('\\', '/').replace(/\/$/, '');
    const target = path.replaceAll('\\', '/');
    if (!/^[A-Za-z]:\//.test(root) || /^[A-Za-z]:\//.test(target)) return path;
    if (/^\/[A-Za-z]:\//.test(target)) return target.slice(1);
    const rootWithoutDrive = root.slice(2);
    if (target === rootWithoutDrive || target.startsWith(`${rootWithoutDrive}/`)) {
      return `${root.slice(0, 2)}${target}`;
    }
    return path;
  }

  uriOf(path: string) {
    const absolute = this.restoreWindowsDrive(path);
    const normalized = absolute.replace(/\\/g, '/');
    const uriPath = /^[A-Za-z]:\//.test(normalized) ? `/${normalized}` : (normalized.startsWith('/') ? normalized : `/${normalized}`);
    return `file://${encodeURI(uriPath).replaceAll('#', '%23').replaceAll('?', '%3F')}`;
  }

  pathOf(uri: string) {
    const path = this.monaco ? this.monaco.Uri.parse(uri).fsPath : decodeURIComponent(uri.replace(/^file:\/\//, ''));
    return this.restoreWindowsDrive(path);
  }

  contains(path: string) {
    const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '');
    const root = normalize(this.root);
    const target = normalize(path);
    const stripDrive = (value: string) => value.replace(/^[A-Za-z]:/, '');
    const roots = [root, stripDrive(root)];
    const targets = [target, stripDrive(target)];
    const windows = /^[A-Za-z]:\//.test(root) || /^[A-Za-z]:\//.test(target);
    const compare = windows ? (value: string) => value.toLowerCase() : (value: string) => value;
    return targets.some((candidate) => roots.some((base) => {
      const item = compare(candidate);
      const folder = compare(base);
      return item === folder || item.startsWith(`${folder}/`);
    }));
  }

  client(language: LanguageId) {
    let client = this.clients.get(language);
    if (!client) { client = new LanguageClient(this, language); this.clients.set(language, client); }
    return client;
  }

  states(): ClientState[] { return [...this.clients.values()].map((client) => client.state); }

  /** The open editor tabs: opens, changes (debounced) and closes their documents on the servers. */
  update(files: { path: string; content: string }[]) {
    if (this.disposed) return;
    const seen = new Set<string>();
    for (const file of files) {
      const language = languageOfPath(file.path);
      if (!language || !this.contains(file.path)) continue;
      seen.add(file.path);
      if (this.texts.get(file.path) === file.content) continue;
      const first = !this.texts.has(file.path);
      this.texts.set(file.path, file.content);
      clearTimeout(this.timers.get(file.path));
      this.timers.set(file.path, setTimeout(() => {
        this.timers.delete(file.path);
        const client = this.client(language);
        void client.ensure().then((ok) => { if (ok && this.texts.has(file.path)) void client.sync(file.path, this.texts.get(file.path)!); });
      }, first ? 0 : 250));
    }
    for (const path of [...this.texts.keys()]) {
      if (seen.has(path)) continue;
      this.texts.delete(path);
      clearTimeout(this.timers.get(path));
      const language = languageOfPath(path);
      if (language) void this.clients.get(language)?.close(path);
    }
  }

  /** A restarted server gets every open tab of its language again, and TypeScript's built-in worker steps aside. */
  clientReady(client: LanguageClient) {
    for (const [path, text] of this.texts) if (languageOfPath(path) === client.language) void client.sync(path, text);
    this.refreshBuiltIns();
  }

  /** Sends the model's current text first, so the server answers for exactly what is on screen. */
  async forModel(model: Model): Promise<{ client: LanguageClient; uri: string; path: string } | undefined> {
    if (this.disposed || model.uri.scheme !== 'file') return undefined;
    const path = this.restoreWindowsDrive(model.uri.fsPath);
    const language = languageOfPath(path);
    if (!language || !this.contains(path)) return undefined;
    const client = this.client(language);
    if (!(await client.ensure())) return undefined;
    await client.sync(path, model.getValue());
    return { client, uri: this.uriOf(path), path };
  }

  async request<T>(path: string, method: string, params: unknown): Promise<T | undefined> {
    const language = languageOfPath(path);
    if (!language || !this.contains(path)) return undefined;
    const client = this.client(language);
    if (!(await client.ensure())) return undefined;
    const text = this.monaco?.editor.getModel(this.monaco.Uri.file(path))?.getValue() ?? this.texts.get(path);
    if (text !== undefined) await client.sync(path, text);
    return client.request<T>(method, params);
  }

  async documentSymbols(path: string): Promise<LspDocumentSymbol[]> {
    try {
      return documentSymbols(await this.request(path, 'textDocument/documentSymbol', { textDocument: { uri: this.uriOf(path) } }));
    } catch { return []; }
  }

  async workspaceSymbols(query: string) {
    const results: { name: string; kind: number; containerName?: string; path: string; line: number; column: number }[] = [];
    await Promise.all([...this.clients.values()].filter((client) => client.state.state === 'ready').map(async (client) => {
      try {
        const found = await client.request<{ name: string; kind: number; containerName?: string; location: { uri: string; range?: LspRange } }[] | null>('workspace/symbol', { query });
        for (const item of found ?? []) {
          const path = this.pathOf(item.location.uri);
          if (!this.contains(path) || /[\\/]node_modules[\\/]/.test(path)) continue;
          const start = item.location.range?.start ?? { line: 0, character: 0 };
          results.push({ name: item.name, kind: item.kind, containerName: item.containerName, path, line: start.line + 1, column: start.character + 1 });
        }
      } catch { /* one language failing leaves the other's results */ }
    }));
    return results.slice(0, 200);
  }

  diagnostics(language: LanguageId, uri: string, diagnostics: LspDiagnostic[]) {
    const path = this.pathOf(uri);
    if (!this.contains(path)) return;
    const items = diagnostics.map((item): WorkspaceProblem => ({
      file: path, line: item.range.start.line + 1, column: item.range.start.character + 1,
      severity: item.severity === 1 ? 'error' : item.severity === 2 ? 'warning' : 'info',
      source: item.source || (language === 'dart' ? 'dart' : 'ts'), message: item.message,
    }));
    if (items.length) this.problems.set(path, items); else this.problems.delete(path);
    this.raw.set(path, diagnostics);
    const refreshMarkers = () => { for (const candidate of this.raw.keys()) this.applyMarkers(candidate); };
    refreshMarkers();
    // A diagnostics event may beat Monaco's model creation during a tab switch. Retry on
    // the next few frames so the server result is not lost when the model appears just after it.
    for (const delay of [0, 50, 200]) setTimeout(refreshMarkers, delay);
    this.changed();
  }

  private raw = new Map<string, LspDiagnostic[]>();

  /** The server's own diagnostics on lines `from`..`to` (0-based), sent back as code action context. */
  diagnosticsOn(path: string, from: number, to: number) {
    return (this.raw.get(path) ?? []).filter((item) => item.range.start.line <= to && item.range.end.line >= from).slice(0, 50);
  }

  /** Applies a WorkspaceEdit from a code action, file by file. Edits outside the project, and file operations, are refused. */
  async applyWorkspaceEdit(edit: unknown) {
    let files;
    try { files = workspaceEditFiles(edit); } catch (error) { this.host.notice(error instanceof Error ? error.message : 'This change cannot be applied.'); return false; }
    const paths = files.map((file) => ({ ...file, path: this.pathOf(file.uri) }));
    const outside = paths.find((file) => !this.contains(file.path));
    if (outside) { this.host.notice(`Not applied: the change would edit ${outside.path}, outside this project.`); return false; }
    let ok = true;
    for (const file of paths) ok = (await this.host.applyEdits(file.path, file.edits)) && ok;
    return ok;
  }

  /** Runs a code action the user picked: resolves it if needed, applies its edit, then runs its command. */
  async runCodeAction(path: string, action: LspCodeAction) {
    const language = languageOfPath(path);
    const client = language ? this.clients.get(language) : undefined;
    if (!client || client.state.state !== 'ready') { this.host.notice('The language server is not running.'); return; }
    try {
      if (typeof action.command === 'string') {
        await this.runCommand(client, { command: action.command, arguments: action.arguments });
        return;
      }
      let resolved = action;
      const caps = client.capabilities.codeActionProvider as { resolveProvider?: boolean } | undefined;
      if (!resolved.edit && resolved.data !== undefined && caps?.resolveProvider) resolved = await client.request<LspCodeAction>('codeAction/resolve', resolved) ?? resolved;
      if (resolved.edit && !(await this.applyWorkspaceEdit(resolved.edit))) return;
      if (resolved.command && typeof resolved.command === 'object') await this.runCommand(client, resolved.command);
    } catch (error) {
      this.host.notice(`${action.title}: ${error instanceof Error ? error.message : 'the language server failed.'}`);
    }
  }

  private async runCommand(client: LanguageClient, command: { command: string; arguments?: unknown[] }) {
    const outcome = await client.request<{ edits?: unknown[] } | null>('workspace/executeCommand', command);
    for (const edit of outcome?.edits ?? []) await this.applyWorkspaceEdit(edit);
  }

  /**
   * Organize Imports for a file: removes unused imports, then sorts and combines the rest, applied like any code
   * action (one undo step each). typescript-language-server splits this into two actions (its organizeImports only
   * sorts); the Dart server does both in source.organizeImports.
   */
  async organizeImports(path: string, lineCount: number) {
    const kinds = languageOfPath(path) === 'dart' ? ['source.organizeImports'] : ['source.removeUnusedImports', 'source.organizeImports'];
    const textNow = () => this.monaco?.editor.getModel(this.monaco.Uri.file(path))?.getValue();
    const before = textNow();
    let applied = false;
    for (const kind of kinds) {
      const model = this.monaco?.editor.getModel(this.monaco.Uri.file(path));
      const actions = await this.request<LspCodeAction[] | null>(path, 'textDocument/codeAction', {
        textDocument: { uri: this.uriOf(path) }, range: { start: { line: 0, character: 0 }, end: { line: Math.max(0, model?.getLineCount() ?? lineCount), character: 0 } },
        context: { diagnostics: [], only: [kind], triggerKind: 1 },
      }).catch(() => null);
      const action = (actions ?? []).find((item) => typeof item.kind === 'string' && item.kind.startsWith(kind));
      if (!action) continue;
      await this.runCodeAction(path, action);
      applied = true;
    }
    // Always say what happened: a server may answer with an edit that changes nothing when the imports are in order.
    if (!applied || (before !== undefined && textNow() === before)) this.host.notice('Imports are already organized.');
    return applied;
  }

  clearLanguage(language: LanguageId) {
    for (const path of [...this.problems.keys()]) {
      if (languageOfPath(path) !== language) continue;
      this.problems.delete(path);
      this.raw.delete(path);
      this.applyMarkers(path);
    }
    this.refreshBuiltIns();
    this.changed();
  }

  allProblems(): WorkspaceProblem[] { return [...this.problems.values()].flat(); }

  applyMarkers(path: string) {
    const monaco = this.monaco;
    const variants = (value: string) => {
      const normalized = this.restoreWindowsDrive(value).replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
      return [normalized, normalized.replace(/^\/?[a-z]:/, '')];
    };
    const wanted = new Set(variants(path));
    const models = monaco?.editor.getModels() ?? [];
    const model = models.find((item: Model) => variants(item.uri.fsPath).some((candidate) => wanted.has(candidate)));
    if (!monaco || !model) return;
    const diagnostics = this.raw.get(path) ?? [...this.raw.entries()].find(([candidate]) => variants(candidate).some((item) => wanted.has(item)))?.[1] ?? [];
    monaco.editor.setModelMarkers(model, MARKER_OWNER, diagnostics.map((item) => ({
      startLineNumber: item.range.start.line + 1, startColumn: item.range.start.character + 1,
      endLineNumber: item.range.end.line + 1, endColumn: item.range.end.character + 1,
      message: item.message, source: item.source, code: item.code === undefined ? undefined : String(item.code),
      severity: item.severity === 1 ? monaco.MarkerSeverity.Error : item.severity === 2 ? monaco.MarkerSeverity.Warning : item.severity === 4 ? monaco.MarkerSeverity.Hint : monaco.MarkerSeverity.Info,
      tags: item.tags?.filter((tag) => tag === 1 || tag === 2),
    })));
  }

  /** Monaco's in-browser TypeScript worker cannot see the project; while the real server runs, it stays quiet. */
  refreshBuiltIns() {
    const monaco = this.monaco;
    if (!monaco) return;
    const ready = !this.disposed && this.clients.get('typescript')?.state.state === 'ready';
    setBuiltInTypeScript(monaco, !ready);
  }

  /** Locations from the server, with models created for in-project files so Monaco can preview them. */
  async locations(result: unknown) {
    const monaco = this.monaco;
    if (!monaco || !result) return [];
    const variants = (value: string) => {
      const normalized = this.restoreWindowsDrive(value).replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
      return [normalized, normalized.replace(/^\/?[a-z]:/, '')];
    };
    const modelFor = (path: string) => {
      const wanted = new Set(variants(path));
      return monaco.editor.getModels().find((model: Model) => variants(model.uri.fsPath).some((item) => wanted.has(item)));
    };
    const items = (Array.isArray(result) ? result : [result]) as { uri?: string; range?: LspRange; targetUri?: string; targetSelectionRange?: LspRange }[];
    const locations = items.flatMap((item) => {
      const uri = item.targetUri ?? item.uri;
      const range = item.targetSelectionRange ?? item.range;
      return uri && range ? [{ path: this.pathOf(uri), range }] : [];
    });
    const missing = [...new Set(locations.map((item) => item.path))].filter((path) => this.contains(path) && !modelFor(path)).slice(0, 60);
    await Promise.all(missing.map(async (path) => {
      const text = await this.host.readFile(path);
      if (text === null || modelFor(path)) return;
      monaco.editor.createModel(text, monacoLanguage(path), monaco.Uri.file(this.restoreWindowsDrive(path)));
    }));
    return locations.map((item) => ({ uri: modelFor(item.path)?.uri ?? monaco.Uri.file(this.restoreWindowsDrive(item.path)), range: toRange(item.range) }));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const client of this.clients.values()) client.dispose();
    const monaco = this.monaco;
    if (monaco) for (const path of this.problems.keys()) {
      const model = monaco.editor.getModel(monaco.Uri.file(path));
      if (model) monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
    }
    this.problems.clear();
    if (monaco && active === this) setBuiltInTypeScript(monaco, true);
    if (this.clients.size) void post({ action: 'stop', root: this.root }).catch(() => undefined);
    if (active === this) active = undefined;
  }
}

// ------------------------------------------------------------------------------------------------ Monaco glue

let active: WorkspaceLanguageService | undefined;
let inlayHintsChanged: { fire: () => void } | undefined;
onInlayHintsChange(() => inlayHintsChanged?.fire());
export function setActiveService(service: WorkspaceLanguageService | undefined) { active = service; }
export function activeService() { return active; }

function monacoLanguage(path: string) {
  if (/\.dart$/i.test(path)) return 'dart';
  if (/\.(?:[cm]?ts|tsx)$/i.test(path)) return 'typescript';
  return 'javascript';
}

const toRange = (range: LspRange) => ({
  startLineNumber: range.start.line + 1, startColumn: range.start.character + 1, endLineNumber: range.end.line + 1, endColumn: range.end.character + 1,
});
const toPosition = (position: { lineNumber: number; column: number }) => ({ line: position.lineNumber - 1, character: position.column - 1 });

type BuiltIn = { setModeConfiguration?: (config: Record<string, boolean>) => void; setDiagnosticsOptions?: (options: Record<string, boolean>) => void };
const builtInState = new WeakMap<object, boolean>();
function setBuiltInTypeScript(monaco: Monaco, enabled: boolean) {
  const namespace = ((monaco as unknown as { typescript?: Record<string, BuiltIn> }).typescript
    ?? (monaco.languages as unknown as { typescript?: Record<string, BuiltIn> }).typescript) as Record<string, BuiltIn> | undefined;
  if (!namespace || builtInState.get(namespace) === enabled) return;
  builtInState.set(namespace, enabled);
  for (const defaults of [namespace.typescriptDefaults, namespace.javascriptDefaults]) {
    if (!defaults?.setModeConfiguration) continue;
    defaults.setModeConfiguration({
      completionItems: enabled, hovers: enabled, documentSymbols: enabled, definitions: enabled, references: enabled, documentHighlights: true,
      rename: enabled, diagnostics: enabled, documentRangeFormattingEdits: enabled, signatureHelp: enabled, onTypeFormattingEdits: enabled, codeActions: enabled, inlayHints: enabled,
    });
    defaults.setDiagnosticsOptions?.({ noSemanticValidation: !enabled, noSyntaxValidation: !enabled, noSuggestionDiagnostics: !enabled });
  }
}

function markdown(contents: unknown): { value: string }[] {
  const one = (item: unknown): string => {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return '';
    const value = item as { kind?: string; language?: string; value?: string };
    if (value.language) return `\`\`\`${value.language}\n${value.value ?? ''}\n\`\`\``;
    return value.value ?? '';
  };
  return (Array.isArray(contents) ? contents : [contents]).map(one).filter(Boolean).map((value) => ({ value }));
}

const COMPLETION_KIND: Record<number, number> = {};
const installed = new WeakSet<object>();

function installProviders(monaco: Monaco) {
  if (installed.has(monaco)) return;
  installed.add(monaco);
  const kinds = monaco.languages.CompletionItemKind;
  // LSP CompletionItemKind (1-based) to Monaco's enum.
  const order = [kinds.Text, kinds.Method, kinds.Function, kinds.Constructor, kinds.Field, kinds.Variable, kinds.Class, kinds.Interface, kinds.Module, kinds.Property,
    kinds.Unit, kinds.Value, kinds.Enum, kinds.Keyword, kinds.Snippet, kinds.Color, kinds.File, kinds.Reference, kinds.Folder, kinds.EnumMember, kinds.Constant,
    kinds.Struct, kinds.Event, kinds.Operator, kinds.TypeParameter];
  order.forEach((kind, index) => { COMPLETION_KIND[index + 1] = kind; });
  const ids = ['typescript', 'javascript', 'dart'];
  const service = () => active;

  for (const id of ids) {
    monaco.languages.registerHoverProvider(id, {
      async provideHover(model: Model, position: Pos) {
        const target = await service()?.forModel(model);
        if (!target) return null;
        const result = await target.client.request<{ contents: unknown; range?: LspRange } | null>('textDocument/hover', { textDocument: { uri: target.uri }, position: toPosition(position) }).catch(() => null);
        if (!result) return null;
        const contents = markdown(result.contents);
        return contents.length ? { contents, range: result.range ? toRange(result.range) : undefined } : null;
      },
    });

    monaco.languages.registerCompletionItemProvider(id, {
      triggerCharacters: id === 'dart' ? ['.', '=', '(', '$', '"', "'", '/'] : ['.', '"', "'", '`', '/', '@', '<', '#'],
      async provideCompletionItems(model: Model, position: Pos, context: { triggerCharacter?: string }) {
        const target = await service()?.forModel(model);
        if (!target) return { suggestions: [] };
        const result = await target.client.request<{ items?: LspCompletion[]; isIncomplete?: boolean } | LspCompletion[] | null>('textDocument/completion', {
          textDocument: { uri: target.uri }, position: toPosition(position),
          context: context.triggerCharacter ? { triggerKind: 2, triggerCharacter: context.triggerCharacter } : { triggerKind: 1 },
        }).catch(() => null);
        const items = Array.isArray(result) ? result : result?.items ?? [];
        const word = model.getWordUntilPosition(position);
        const fallback = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        return {
          // An empty answer (a server still analyzing) is incomplete, so the next keystroke asks again.
          incomplete: items.length === 0 || (!Array.isArray(result) && Boolean(result?.isIncomplete)),
          suggestions: items.slice(0, 2000).map((item) => {
            const edit = item.textEdit;
            const range = edit && 'range' in edit ? toRange(edit.range) : edit && 'insert' in edit ? { insert: toRange(edit.insert), replace: toRange(edit.replace) } : fallback;
            return {
              label: item.labelDetails ? { label: item.label, detail: item.labelDetails.detail, description: item.labelDetails.description } : item.label,
              kind: COMPLETION_KIND[item.kind ?? 1] ?? kinds.Text,
              detail: item.detail, documentation: typeof item.documentation === 'string' ? item.documentation : item.documentation ? { value: item.documentation.value } : undefined,
              insertText: edit?.newText ?? item.insertText ?? item.label,
              insertTextRules: item.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
              range, sortText: item.sortText, filterText: item.filterText, preselect: item.preselect,
              additionalTextEdits: item.additionalTextEdits?.map((extra) => ({ range: toRange(extra.range), text: extra.newText })),
              commitCharacters: item.commitCharacters,
              _lsp: { item, path: target.path },
            };
          }),
        };
      },
      async resolveCompletionItem(suggestion: Suggestion, token?: { isCancellationRequested: boolean }) {
        if (token?.isCancellationRequested) return suggestion;
        const stash = (suggestion as unknown as { _lsp?: { item: LspCompletion; path: string } })._lsp;
        const current = service();
        if (!stash || !current) return suggestion;
        const language = languageOfPath(stash.path);
        const client = language ? current.clients.get(language) : undefined;
        const caps = client?.capabilities.completionProvider as { resolveProvider?: boolean } | undefined;
        if (!client || !caps?.resolveProvider) return suggestion;
        const item = await client.request<LspCompletion | null>('completionItem/resolve', stash.item).catch(() => null);
        if (!item || token?.isCancellationRequested) return suggestion;
        return {
          ...suggestion,
          detail: item.detail ?? suggestion.detail,
          documentation: typeof item.documentation === 'string' ? item.documentation : item.documentation ? { value: item.documentation.value } : suggestion.documentation,
          additionalTextEdits: item.additionalTextEdits?.map((extra) => ({ range: toRange(extra.range), text: extra.newText })) ?? suggestion.additionalTextEdits,
        };
      },
    });

    const locate = (method: string) => async (model: Model, position: { lineNumber: number; column: number }, extra?: Record<string, unknown>) => {
      const current = service();
      const target = await current?.forModel(model);
      if (!current || !target) return [];
      const result = await target.client.request(method, { textDocument: { uri: target.uri }, position: toPosition(position), ...extra }).catch(() => null);
      return current.locations(result);
    };
    monaco.languages.registerDefinitionProvider(id, { provideDefinition: (model: Model, position: Pos) => locate('textDocument/definition')(model, position) });
    monaco.languages.registerTypeDefinitionProvider(id, { provideTypeDefinition: (model: Model, position: Pos) => locate('textDocument/typeDefinition')(model, position) });
    monaco.languages.registerImplementationProvider(id, { provideImplementation: (model: Model, position: Pos) => locate('textDocument/implementation')(model, position) });
    monaco.languages.registerReferenceProvider(id, {
      provideReferences: (model: Model, position: Pos, context: { includeDeclaration: boolean }) => locate('textDocument/references')(model, position, { context: { includeDeclaration: context.includeDeclaration } }),
    });

    monaco.languages.registerDocumentSymbolProvider(id, {
      displayName: 'Language server',
      async provideDocumentSymbols(model: Model) {
        const current = service();
        const target = await current?.forModel(model);
        if (!current || !target) return [];
        const convert = (symbol: LspDocumentSymbol): MonacoSymbol => ({
          name: symbol.name || ' ', detail: symbol.detail ?? '', kind: Math.max(0, symbol.kind - 1), tags: [],
          range: toRange(symbol.range), selectionRange: toRange(symbol.selectionRange), children: symbol.children?.map(convert),
        });
        return (await current.documentSymbols(target.path)).map(convert) as never;
      },
    });

    monaco.languages.registerDocumentFormattingEditProvider(id, {
      displayName: 'Language server',
      async provideDocumentFormattingEdits(model: Model, options: { tabSize: number; insertSpaces: boolean }) {
        const target = await service()?.forModel(model);
        if (!target) return [];
        const edits = await target.client.request<LspTextEdit[] | null>('textDocument/formatting', { textDocument: { uri: target.uri }, options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } })
          .catch((error: unknown) => { service()?.hostOf().notice(`Format failed: ${error instanceof Error ? error.message : 'the language server did not answer.'}`); return null; });
        return (edits ?? []).map((edit) => ({ range: toRange(edit.range), text: edit.newText }));
      },
    });

    monaco.languages.registerSignatureHelpProvider(id, {
      signatureHelpTriggerCharacters: ['(', ','],
      async provideSignatureHelp(model: Model, position: Pos) {
        const target = await service()?.forModel(model);
        if (!target) return null;
        const help = await target.client.request<{ signatures: { label: string; documentation?: unknown; parameters?: { label: string | [number, number]; documentation?: unknown }[] }[]; activeSignature?: number; activeParameter?: number } | null>(
          'textDocument/signatureHelp', { textDocument: { uri: target.uri }, position: toPosition(position) }).catch(() => null);
        if (!help?.signatures?.length) return null;
        return {
          value: {
            signatures: help.signatures.map((signature) => ({
              label: signature.label, documentation: markdown(signature.documentation)[0],
              parameters: (signature.parameters ?? []).map((parameter) => ({ label: parameter.label, documentation: markdown(parameter.documentation)[0] })),
            })),
            activeSignature: help.activeSignature ?? 0, activeParameter: help.activeParameter ?? 0,
          },
          dispose() {},
        };
      },
    });
  }

  // Quick fixes, refactorings and source actions (the light bulb, Cmd/Ctrl+.). Picking one runs it through the service,
  // which applies its edits to the open buffers, where Undo reverts them.
  monaco.editor.registerCommand('vibeforge.applyCodeAction', (_accessor: unknown, path: string, action: LspCodeAction) => { void service()?.runCodeAction(path, action); });
  const emitter = new monaco.Emitter<void>();
  inlayHintsChanged = { fire: () => emitter.fire() };
  for (const id of ids) {
    monaco.languages.registerCodeActionProvider(id, {
      async provideCodeActions(model: Model, range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }, context: { only?: string; trigger?: number }) {
        const none = { actions: [], dispose() {} };
        const current = service();
        const target = await current?.forModel(model);
        if (!current || !target || !target.client.capabilities.codeActionProvider) return none;
        const result = await target.client.request<(LspCodeAction | { title: string; command: string; arguments?: unknown[] })[] | null>('textDocument/codeAction', {
          textDocument: { uri: target.uri },
          range: { start: { line: range.startLineNumber - 1, character: range.startColumn - 1 }, end: { line: range.endLineNumber - 1, character: range.endColumn - 1 } },
          context: { diagnostics: current.diagnosticsOn(target.path, range.startLineNumber - 1, range.endLineNumber - 1), ...(context.only ? { only: [context.only] } : {}), triggerKind: context.trigger === 1 ? 1 : 2 },
        }).catch(() => null);
        const actions = (result ?? []).slice(0, 100).map((item) => {
          const action: LspCodeAction = typeof item.command === 'string' && !('kind' in item) ? { title: item.title, command: item.command, arguments: item.arguments } : item as LspCodeAction;
          return {
            title: action.title, kind: action.kind, isPreferred: action.isPreferred, disabled: action.disabled?.reason,
            command: { id: 'vibeforge.applyCodeAction', title: action.title, arguments: [target.path, action] },
          };
        });
        return { actions, dispose() {} };
      },
    }, { providedCodeActionKinds: ['quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source', 'source.organizeImports', 'source.fixAll'] });

    monaco.languages.registerInlayHintsProvider(id, {
      onDidChangeInlayHints: emitter.event,
      async provideInlayHints(model: Model, range: { startLineNumber: number; endLineNumber: number }) {
        const none = { hints: [], dispose() {} };
        if (!inlayHintsEnabled()) return none;
        const target = await service()?.forModel(model);
        if (!target || !target.client.capabilities.inlayHintProvider) return none;
        const hints = await target.client.request<{ position: { line: number; character: number }; label: string | { value: string }[]; kind?: number; paddingLeft?: boolean; paddingRight?: boolean; tooltip?: unknown }[] | null>(
          'textDocument/inlayHint', { textDocument: { uri: target.uri }, range: { start: { line: range.startLineNumber - 1, character: 0 }, end: { line: range.endLineNumber, character: 0 } } }).catch(() => null);
        return {
          hints: (hints ?? []).slice(0, 2000).map((hint) => ({
            label: typeof hint.label === 'string' ? hint.label : hint.label.map((part) => part.value).join(''),
            position: { lineNumber: hint.position.line + 1, column: hint.position.character + 1 },
            kind: hint.kind === 2 ? monaco.languages.InlayHintKind.Parameter : monaco.languages.InlayHintKind.Type,
            paddingLeft: hint.paddingLeft, paddingRight: hint.paddingRight,
            tooltip: typeof hint.tooltip === 'string' ? hint.tooltip : undefined,
          })),
          dispose() {},
        };
      },
    });
  }

  // Go to Definition into another file: open it in a workspace tab at the target instead of Monaco's no-op.
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source: unknown, resource: { scheme: string; fsPath: string }, selectionOrPosition?: { startLineNumber: number; startColumn: number } | Pos) {
      const current = service();
      if (!current || resource.scheme !== 'file') return false;
      const path = resource.fsPath;
      const at = selectionOrPosition && 'startLineNumber' in selectionOrPosition
        ? { line: selectionOrPosition.startLineNumber, column: selectionOrPosition.startColumn }
        : selectionOrPosition ? { line: selectionOrPosition.lineNumber, column: selectionOrPosition.column } : { line: 1, column: 1 };
      if (!current.contains(path)) {
        current.hostOf().notice(`Defined outside this project, in ${path}. Use Peek Definition (Alt+F12) to read it.`);
        return true;
      }
      current.hostOf().open({ path, ...at });
      return true;
    },
  });
}

type MonacoSymbol = { name: string; detail: string; kind: number; tags: never[]; range: ReturnType<typeof toRange>; selectionRange: ReturnType<typeof toRange>; children?: MonacoSymbol[] };
type LspCompletion = {
  label: string; kind?: number; detail?: string; documentation?: string | { kind: string; value: string }; sortText?: string; filterText?: string; preselect?: boolean;
  insertText?: string; insertTextFormat?: number; commitCharacters?: string[]; labelDetails?: { detail?: string; description?: string };
  textEdit?: LspTextEdit | { newText: string; insert: LspRange; replace: LspRange }; additionalTextEdits?: LspTextEdit[]; data?: unknown;
};

/** Editor actions for one editor instance: Rename Symbol (with preview) and Go to Symbol in Workspace. */
export function installEditorActions(editor: Editor, monaco: Monaco) {
  // Monaco's own rename applies edits without a preview; F2 runs VibeForge's previewed rename instead.
  monaco.editor.addKeybindingRule({ keybinding: monaco.KeyCode.F2, command: '-editor.action.rename' });
  editor.addAction({
    id: 'vibeforge.rename', label: 'Rename Symbol', keybindings: [monaco.KeyCode.F2], contextMenuGroupId: '1_modification', contextMenuOrder: 1.1,
    run: (ed) => {
      const model = ed.getModel();
      const position = ed.getPosition();
      const current = active;
      if (!model || !position || !current) return;
      const path = model.uri.fsPath;
      if (!languageOfPath(path) || !current.contains(path)) { current.hostOf().notice('Rename needs a TypeScript, JavaScript or Dart file in this project.'); return; }
      const word = model.getWordAtPosition(position);
      current.hostOf().rename({ path, line: position.lineNumber, column: position.column, placeholder: word?.word ?? '' });
    },
  });
  editor.addAction({
    id: 'vibeforge.organizeImports', label: 'Organize Imports', keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyO],
    contextMenuGroupId: '1_modification', contextMenuOrder: 1.3,
    run: async (ed) => {
      const model = ed.getModel();
      const current = active;
      if (!model || !current) return;
      const path = model.uri.fsPath;
      if (!languageOfPath(path) || !current.contains(path)) { current.hostOf().notice('Organize Imports needs a TypeScript, JavaScript or Dart file in this project.'); return; }
      await current.organizeImports(path, model.getLineCount());
    },
  });
  editor.addAction({
    id: 'vibeforge.workspaceSymbols', label: 'Go to Symbol in Workspace…', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyT],
    run: () => { active?.hostOf().workspaceSymbols(); },
  });
}
