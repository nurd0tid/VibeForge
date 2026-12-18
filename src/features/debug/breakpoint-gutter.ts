'use client';

import type { Monaco, OnMount } from '@monaco-editor/react';
import { breakpointKey, editBreakpoint, evaluate, moveBreakpoints, stoppedLocation, toggleBreakpoint, useDebugStore } from './debug.store';

// Breakpoints in the editor gutter: a red dot per breakpoint (hollow when disabled, grey until the adapter verifies
// it), a click in the glyph margin or F9 toggles one, and the line the program is stopped on is highlighted.
// Needs the Monaco option `glyphMargin: true`.

type Editor = Parameters<OnMount>[0];
type Decoration = { range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }; options: Record<string, unknown> };

const STYLE_ID = 'vibeforge-debug-gutter';
const CSS = `
.vf-bp-glyph { cursor: pointer; }
.vf-bp-glyph::before { content: ''; display: block; width: 10px; height: 10px; margin: 4px 0 0 5px; border-radius: 50%; background: #e51400; }
.vf-bp-glyph.vf-bp-unverified::before { background: #848484; }
.vf-bp-glyph.vf-bp-conditional::before { width: 10px; height: 10px; box-shadow: inset 0 0 0 2.5px #e51400; background: #fff; }
.vf-bp-glyph.vf-bp-log::before { border-radius: 1px; transform: rotate(45deg) scale(0.85); }
.vf-bp-editor { display: flex; align-items: center; gap: 6px; padding: 4px 6px; width: 520px; background: var(--ws-252526, #252526); border: 1px solid var(--ws-007acc, #007acc); border-radius: 2px; font: 12px system-ui, sans-serif; color: var(--ws-cccccc, #ccc); }
.vf-bp-editor select, .vf-bp-editor input { height: 22px; background: var(--ws-3c3c3c, #3c3c3c); color: inherit; border: 1px solid transparent; border-radius: 2px; font: inherit; }
.vf-bp-editor input { flex: 1; padding: 0 6px; outline: none; }
.vf-bp-editor input:focus { border-color: var(--ws-007fd4, #007fd4); }
.vf-bp-glyph.vf-bp-disabled::before { background: transparent; border: 1.5px solid #848484; width: 8px; height: 8px; }
.vf-bp-stopped-glyph::after { content: ''; position: absolute; left: 3px; top: 4px; width: 0; height: 0; border-top: 6px solid transparent; border-bottom: 6px solid transparent; border-left: 10px solid #ffcc00; }
.vf-bp-stopped-line { background: rgba(255, 204, 0, 0.18); }
.vf-bp-frame-line { background: rgba(122, 189, 122, 0.18); }
`;

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

let hoverInstalled = false;

/** Evaluates the word under the mouse while the program is paused (alongside the language server's hover). */
function installDebugHover(monaco: Monaco) {
  if (hoverInstalled) return;
  hoverInstalled = true;
  for (const language of ['javascript', 'typescript', 'dart']) {
    monaco.languages.registerHoverProvider(language, {
      async provideHover(model: { getWordAtPosition(position: unknown): { word: string; startColumn: number; endColumn: number } | null }, position: { lineNumber: number }) {
        if (useDebugStore.getState().session?.state !== 'paused') return null;
        const word = model.getWordAtPosition(position);
        if (!word || !/^[A-Za-z_$][\w$]*$/.test(word.word)) return null;
        try {
          const result = await evaluate(word.word, 'hover');
          return { range: { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }, contents: [{ value: `\`${word.word}\` = \`${result.result.replace(/`/g, "'").slice(0, 400)}\`` }] };
        } catch {
          return null;
        }
      },
    });
  }
}

export function installDebugGutter(editor: Editor, monaco: Monaco): () => void {
  ensureStyle();
  installDebugHover(monaco);
  const collection = editor.createDecorationsCollection([]);
  let tracked: { line: number; id: string }[] = [];
  const pathOf = () => {
    const model = editor.getModel();
    return model && model.uri.scheme === 'file' ? model.uri.fsPath : null;
  };

  const render = () => {
    const path = pathOf();
    if (!path) { collection.clear(); tracked = []; return; }
    const state = useDebugStore.getState();
    const live = state.session && state.session.state !== 'ended';
    const decorations: Decoration[] = (state.breakpoints[path] ?? []).map((bp) => {
      const verified = !live || state.verified[breakpointKey(path, bp.line)] !== false;
      const kind = bp.logMessage ? ' vf-bp-log' : bp.condition || bp.hitCondition ? ' vf-bp-conditional' : '';
      const className = `vf-bp-glyph${kind}${bp.enabled ? '' : ' vf-bp-disabled'}${bp.enabled && !verified ? ' vf-bp-unverified' : ''}`;
      const label = bp.logMessage ? `Logpoint: ${bp.logMessage}` : bp.condition ? `Condition: ${bp.condition}` : bp.hitCondition ? `Hit count: ${bp.hitCondition}` : 'Breakpoint';
      return {
        range: { startLineNumber: bp.line, startColumn: 1, endLineNumber: bp.line, endColumn: 1 },
        options: { glyphMarginClassName: className, glyphMarginHoverMessage: { value: bp.enabled ? (verified ? label : `Unverified ${label.charAt(0).toLowerCase()}${label.slice(1)}`) : `Disabled ${label.toLowerCase()}` }, stickiness: 1 },
      };
    });
    const stopped = stoppedLocation(state);
    if (stopped && stopped.path === path) {
      decorations.push({
        range: { startLineNumber: stopped.line, startColumn: 1, endLineNumber: stopped.line, endColumn: 1 },
        options: { isWholeLine: true, className: stopped.top ? 'vf-bp-stopped-line' : 'vf-bp-frame-line', glyphMarginClassName: 'vf-bp-stopped-glyph', stickiness: 1 },
      });
    }
    const ids = collection.set(decorations as never) as unknown as string[];
    tracked = (state.breakpoints[path] ?? []).map((bp, index) => ({ line: bp.line, id: ids[index] }));
  };

  const toggleAt = (line: number) => {
    const path = pathOf();
    if (path) toggleBreakpoint(path, line);
  };

  const mouse = editor.onMouseDown((event: { target: { type: number; position: { lineNumber: number } | null } }) => {
    if (event.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && event.target.position) toggleAt(event.target.position.lineNumber);
  });
  const action = editor.addAction({
    id: 'vibeforge.toggleBreakpoint', label: 'Toggle Breakpoint', keybindings: [monaco.KeyCode.F9], contextMenuGroupId: 'debug', contextMenuOrder: 1,
    run: (ed: Editor) => { const position = ed.getPosition(); if (position) toggleAt(position.lineNumber); },
  });
  // The inline editor for a condition or log message (like other editors' "Edit Breakpoint" widget).
  let widget: { getId(): string; getDomNode(): HTMLElement; getPosition(): unknown } | null = null;
  const closeEditor = () => { if (widget) { editor.removeContentWidget(widget as never); widget = null; } };
  const openEditor = (line: number, mode: 'condition' | 'hit' | 'log') => {
    const path = pathOf();
    if (!path) return;
    closeEditor();
    const current = useDebugStore.getState().breakpoints[path]?.find((bp) => bp.line === line);
    const values = { condition: current?.condition ?? '', hit: current?.hitCondition ?? '', log: current?.logMessage ?? '' };
    const node = document.createElement('div');
    node.className = 'vf-bp-editor';
    node.dataset.breakpointEditor = String(line);
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Breakpoint type');
    for (const [value, text] of [['condition', 'Expression'], ['hit', 'Hit Count'], ['log', 'Log Message']]) {
      const option = document.createElement('option');
      option.value = value; option.textContent = text;
      select.appendChild(option);
    }
    select.value = mode;
    const input = document.createElement('input');
    const placeholder = () => (select.value === 'log' ? 'Message to log when the line runs, {expression} is evaluated. Enter to accept, Esc to cancel.'
      : select.value === 'hit' ? 'Pause when the hit count matches: 3, >= 5 or %2. Enter to accept, Esc to cancel.'
        : 'Pause when this expression is true. Enter to accept, Esc to cancel.');
    input.setAttribute('aria-label', 'Breakpoint expression or log message');
    input.placeholder = placeholder();
    input.value = values[mode];
    select.addEventListener('change', () => { input.value = values[select.value as 'condition' | 'hit' | 'log']; input.placeholder = placeholder(); input.focus(); });
    input.addEventListener('input', () => { values[select.value as 'condition' | 'hit' | 'log'] = input.value; });
    node.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeEditor(); editor.focus(); }
      if (event.key === 'Enter') {
        event.preventDefault();
        editBreakpoint(path, line, { condition: values.condition, hitCondition: values.hit, logMessage: values.log });
        closeEditor();
        editor.focus();
      }
    });
    node.append(select, input);
    widget = {
      getId: () => 'vibeforge.breakpointEditor',
      getDomNode: () => node,
      getPosition: () => ({ position: { lineNumber: line, column: 1 }, preference: [monaco.editor.ContentWidgetPositionPreference.BELOW] }),
    };
    editor.addContentWidget(widget as never);
    setTimeout(() => input.focus(), 0);
  };
  const lineOf = (ed: Editor) => ed.getPosition()?.lineNumber;
  const editorActions = [
    editor.addAction({ id: 'vibeforge.addConditionalBreakpoint', label: 'Add Conditional Breakpoint…', contextMenuGroupId: 'debug', contextMenuOrder: 2, run: (ed: Editor) => { const line = lineOf(ed); if (line) openEditor(line, 'condition'); } }),
    editor.addAction({ id: 'vibeforge.addLogpoint', label: 'Add Logpoint…', contextMenuGroupId: 'debug', contextMenuOrder: 3, run: (ed: Editor) => { const line = lineOf(ed); if (line) openEditor(line, 'log'); } }),
  ];
  const model = editor.onDidChangeModel(() => { closeEditor(); render(); });
  // Lines inserted or removed above a breakpoint move it; the decoration tracks the line and the store follows.
  const content = editor.onDidChangeModelContent((event: { isFlush: boolean; changes: { range: { startLineNumber: number; endLineNumber: number } }[] }) => {
    const path = pathOf();
    const textModel = editor.getModel();
    if (!path || !textModel || !tracked.length) return;
    // A whole-document replacement (formatting, a file reloaded from disk) would collapse every breakpoint onto
    // the first line: lines inside a replaced block keep their number instead.
    if (event.isFlush) { render(); return; }
    const replaced = (line: number) => event.changes.some((change) => change.range.startLineNumber < line && change.range.endLineNumber >= line);
    const moves = tracked.flatMap(({ line, id }) => {
      const range = textModel.getDecorationRange(id);
      return range && range.startLineNumber !== line && !replaced(line) ? [{ from: line, to: range.startLineNumber }] : [];
    });
    if (moves.length) moveBreakpoints(path, moves); else render();
  });
  const unsubscribe = useDebugStore.subscribe((state, previous) => {
    if (state.breakpoints !== previous.breakpoints || state.verified !== previous.verified || state.frames !== previous.frames
      || state.selectedFrameId !== previous.selectedFrameId || state.session?.state !== previous.session?.state) render();
  });
  render();
  return () => {
    unsubscribe();
    mouse.dispose();
    action.dispose();
    for (const item of editorActions) item.dispose();
    closeEditor();
    model.dispose();
    content.dispose();
    collection.clear();
  };
}
