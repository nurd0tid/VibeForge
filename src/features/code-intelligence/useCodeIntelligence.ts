'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Monaco } from '@monaco-editor/react';
import { askText } from '@/lib/ask-text';
import { applyTextEdits, flattenSymbols, previewLines, symbolPath, workspaceEditFiles, type LspDocumentSymbol, type LspTextEdit } from '@/lib/lsp-edits';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { WorkspaceLanguageService, ClientState, OpenTarget, RenameRequest } from './language-client';
import { languageOfPath, loadLanguageClient } from './language-ids';

export type RenameFile = { path: string; text: string; edits: LspTextEdit[]; lines: { line: number; before: string; after: string }[] };
export type RenamePlan = { from: string; to: string; files: RenameFile[] };
export type WorkspaceSymbol = { name: string; kind: number; containerName?: string; path: string; line: number; column: number };

type Options = {
  projectPath: string;
  activeFilePath: string | null;
  cursor: { line: number; column: number };
  open: (target: OpenTarget) => void;
  readFile: (path: string) => Promise<string | null>;
  writeFile: (path: string, content: string) => Promise<boolean>;
  notice: (message: string, kind?: 'error' | 'success' | 'info') => void;
};

/** Language-server features for the open project: problems, outline, breadcrumbs, previewed rename, workspace symbols. */
export function useCodeIntelligence({ projectPath, activeFilePath, cursor, open, readFile, writeFile, notice }: Options) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const [rename, setRename] = useState<RenamePlan | null>(null);
  const [applying, setApplying] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [symbols, setSymbols] = useState<{ path: string; items: LspDocumentSymbol[] }>({ path: '', items: [] });
  const host = useRef({ open, readFile, writeFile, notice });
  const startRename = useRef<(request: RenameRequest) => void>(() => {});
  const [service, setService] = useState<WorkspaceLanguageService>();
  const monacoRef = useRef<Monaco | null>(null);

  /**
   * Code action edits: an open tab changes in its editor model (one undo step) and its buffer; a file that is not open
   * is read, changed and written, as a rename does.
   */
  const samePath = (left: string, right: string) => {
    const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
    const a = normalize(left); const b = normalize(right);
    const stripDrive = (value: string) => value.replace(/^\/?[a-z]:/, '');
    return a === b || stripDrive(a) === stripDrive(b);
  };
  const openFileFor = (path: string) => useWorkspaceStore.getState().openFiles.find((file) => samePath(file.path, path));

  const applyFileEdits = async (path: string, edits: LspTextEdit[]) => {
    const openFile = openFileFor(path);
    const monaco = monacoRef.current;
    if (openFile) {
      const model = monaco?.editor.getModel(monaco.Uri.file(path));
      let next: string;
      if (model && model.getValue() === openFile.content) {
        model.pushStackElement();
        model.pushEditOperations([], edits.map((edit) => ({
          range: new monaco!.Range(edit.range.start.line + 1, edit.range.start.character + 1, edit.range.end.line + 1, edit.range.end.character + 1), text: edit.newText,
        })), () => null);
        model.pushStackElement();
        next = model.getValue();
      } else {
        next = applyTextEdits(openFile.content, edits);
      }
      if (next !== openFile.content) useWorkspaceStore.getState().updateFileContent(openFile.path, next);
      return true;
    }
    const text = await host.current.readFile(path);
    if (text === null) { host.current.notice(`Could not read ${path}.`, 'error'); return false; }
    const ok = await host.current.writeFile(path, applyTextEdits(text, edits));
    if (!ok) host.current.notice(`Could not write ${path}.`, 'error');
    return ok;
  };

  // The language client (and its Monaco providers) loads with the first TypeScript or Dart file of the project, not
  // with the workspace: a project of other files never loads it.
  const needsLanguage = useWorkspaceStore((state) => state.openFiles.some((file) => languageOfPath(file.path) !== undefined));
  const [wanted, setWanted] = useState(false);
  if (needsLanguage && !wanted) setWanted(true);
  useEffect(() => {
    if (!projectPath || !wanted) return;
    let created: WorkspaceLanguageService | undefined;
    let cancelled = false;
    const listeners: (() => void)[] = [];
    void loadLanguageClient().then(({ WorkspaceLanguageService, setActiveService }) => {
      if (cancelled) return;
      created = new WorkspaceLanguageService(projectPath, {
      changed: () => rerender(),
      open: (target) => host.current.open(target),
      readFile: (path) => host.current.readFile(path),
      notice: (message) => host.current.notice(message, 'info'),
      rename: (request) => startRename.current(request),
      workspaceSymbols: () => setPaletteOpen(true),
      applyEdits: (path, edits) => applyFileEdits(path, edits),
      });
      const service = created;
      setActiveService(service);
      if (monacoRef.current) service.attach(monacoRef.current);
      serviceRef.current = service;
      setService(service);
      const sync = () => service.update(useWorkspaceStore.getState().openFiles.map((file) => ({ path: file.path, content: file.content })));
      sync();
      listeners.push(useWorkspaceStore.subscribe((state, previous) => { if (state.openFiles !== previous.openFiles) sync(); }));
      // Closing the window ends the servers for this project instead of waiting for the idle timeout.
      const stop = () => service.dispose();
      window.addEventListener('pagehide', stop);
      listeners.push(() => window.removeEventListener('pagehide', stop));
      listeners.push(() => setActiveService(undefined));
    });
    return () => {
      cancelled = true;
      for (const remove of listeners) remove();
      created?.dispose();
      if (serviceRef.current === created) serviceRef.current = undefined;
      setService((current) => (current === created ? undefined : current));
    };
  }, [projectPath, wanted]);

  const serviceRef = useRef<WorkspaceLanguageService | undefined>(undefined);
  const attach = useCallback((monaco: Monaco) => { monacoRef.current = monaco; serviceRef.current?.attach(monaco); }, []);

  // Outline and breadcrumbs: document symbols of the active file, refreshed shortly after edits.
  const activeContent = useWorkspaceStore((state) => state.openFiles.find((file) => file.path === activeFilePath)?.content);
  const states = service?.states() ?? [];
  const activeLanguage = activeFilePath ? languageOfPath(activeFilePath) : undefined;
  const activeReady = states.some((state) => state.language === activeLanguage && state.state === 'ready');
  useEffect(() => {
    if (!service || !activeFilePath || !activeLanguage || !activeReady || activeContent === undefined) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void service.documentSymbols(activeFilePath).then((items) => { if (!cancelled) setSymbols({ path: activeFilePath, items }); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [service, activeFilePath, activeLanguage, activeReady, activeContent]);

  const runRename = async (request: RenameRequest) => {
    if (!service) return;
    const position = { line: request.line - 1, character: request.column - 1 };
    const textDocument = { uri: service.uriOf(request.path) };
    try {
      let from = request.placeholder;
      const language = languageOfPath(request.path)!;
      const caps = service.clients.get(language)?.capabilities.renameProvider;
      if (caps && typeof caps === 'object' && caps.prepareProvider) {
        const prepared = await service.request<{ placeholder?: string; range?: unknown } | { start: unknown } | null>(request.path, 'textDocument/prepareRename', { textDocument, position });
        if (!prepared) { notice('This symbol cannot be renamed.', 'info'); return; }
        if ('placeholder' in prepared && prepared.placeholder) from = prepared.placeholder;
      }
      if (!from) { notice('Place the cursor on a symbol to rename it.', 'info'); return; }
      const to = await askText(`Rename ${from}`, {
        label: 'New name', value: from, confirm: 'Preview',
        check: (value) => !value ? 'Enter a name.' : value === from ? 'Enter a different name.' : /\s/.test(value) ? 'A name cannot contain spaces.' : null,
      });
      if (!to) return;
      const edit = await service.request(request.path, 'textDocument/rename', { textDocument, position, newName: to });
      const changes = workspaceEditFiles(edit);
      if (!changes.length) { notice('The language server found nothing to rename.', 'info'); return; }
      const files: RenameFile[] = [];
      for (const change of changes) {
        const path = service.pathOf(change.uri);
        if (!service.contains(path)) { notice(`Rename refused: it would change ${path}, which is outside this project.`, 'error'); return; }
        const openFile = openFileFor(path);
        const text = openFile ? openFile.content : await readFile(path);
        if (text === null) { notice(`Rename stopped: ${path} could not be read.`, 'error'); return; }
        files.push({ path, text, edits: change.edits, lines: previewLines(text, change.edits) });
      }
      setRename({ from, to, files });
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Rename failed.', 'error');
    }
  };
  useEffect(() => {
    host.current = { open, readFile, writeFile, notice };
    startRename.current = (request) => { void runRename(request); };
  });

  const applyRename = useCallback(async () => {
    if (!rename) return;
    setApplying(true);
    const store = useWorkspaceStore.getState();
    let written = 0;
    try {
      // Check every file first: a file edited since the preview would get edits at the wrong places.
      const current = await Promise.all(rename.files.map(async (file) => {
        const openFile = openFileFor(file.path);
        return openFile ? openFile.content : await readFile(file.path);
      }));
      const stale = rename.files.find((file, index) => current[index] !== file.text);
      if (stale) { notice(`${stale.path.split(/[/\\]/).pop()} changed after the preview. Run Rename again.`, 'error'); return; }
      for (const file of rename.files) {
        const next = applyTextEdits(file.text, file.edits);
        const openFile = openFileFor(file.path);
        if (openFile?.isDirty) { store.updateFileContent(openFile.path, next); continue; }
        if (!(await writeFile(file.path, next))) { notice(`Could not write ${file.path}. Files already renamed keep their changes.`, 'error'); return; }
        written++;
        if (openFile) { store.updateFileContent(openFile.path, next); store.markFileSaved(openFile.path); }
      }
      const edits = rename.files.reduce((sum, file) => sum + file.edits.length, 0);
      notice(`Renamed ${rename.from} to ${rename.to}: ${edits} change${edits === 1 ? '' : 's'} in ${rename.files.length} file${rename.files.length === 1 ? '' : 's'}${written < rename.files.length ? ' (unsaved tabs keep the change until you save)' : ''}.`, 'success');
      setRename(null);
    } finally {
      setApplying(false);
    }
  }, [rename, readFile, writeFile, notice]);

  const searchSymbols = useCallback(async (query: string): Promise<WorkspaceSymbol[]> => {
    if (!service) return [];
    // Workspace symbols come from running servers; start the ones for the languages of open tabs.
    const languages = new Set(useWorkspaceStore.getState().openFiles.map((file) => languageOfPath(file.path)).filter(Boolean) as ('typescript' | 'dart')[]);
    await Promise.all([...languages].map((language) => service.client(language).ensure()));
    return service.workspaceSymbols(query);
  }, [service]);

  const activeSymbols = useMemo(() => (symbols.path === activeFilePath ? symbols.items : []), [symbols, activeFilePath]);
  const outline = useMemo(() => flattenSymbols(activeSymbols).map(({ symbol, depth }) => ({ label: symbol.name, line: symbol.selectionRange.start.line + 1, depth, kind: symbol.kind })), [activeSymbols]);
  const breadcrumb = symbolPath(activeSymbols, { line: cursor.line - 1, character: cursor.column - 1 }).map((symbol) => ({ label: symbol.name, line: symbol.selectionRange.start.line + 1, kind: symbol.kind }));
  const status: ClientState | undefined = activeLanguage ? states.find((state) => state.language === activeLanguage) : undefined;

  return {
    attach, problems: service?.allProblems() ?? [], status, outline: activeReady ? outline : null, breadcrumb,
    rename, applying, applyRename, cancelRename: () => setRename(null),
    paletteOpen, setPaletteOpen, searchSymbols,
  };
}
