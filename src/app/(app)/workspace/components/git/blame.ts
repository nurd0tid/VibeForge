'use client';

import type { Monaco, OnMount } from '@monaco-editor/react';
import { relativeTime, type BlameLine } from '@/lib/git-blame';

// Inline Git blame for a Monaco editor: an end-of-line annotation ("author, 3 days ago • summary") on every line or
// only on the cursor line, with the full commit in the hover. Edits re-blame the unsaved text (through fetchBlame),
// so annotations stay on the right lines; uncommitted lines read "Not committed yet".

type Editor = Parameters<OnMount>[0];
export type BlameMode = 'all' | 'line';
export type BlameController = {
  /** Shows blame for `path` (the editor's file), or hides it when it is already shown. Resolves to the new state. */
  toggle: (path: string, mode?: BlameMode) => Promise<boolean>;
  isActive: () => boolean;
  dispose: () => void;
};

const STYLE_ID = 'vf-git-blame-style';
function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = '.vf-blame-after{color:rgba(140,140,140,.75)!important;font-style:italic;margin-left:3em}.vf-blame-after.vf-blame-uncommitted{color:rgba(204,167,0,.75)!important}';
  document.head.appendChild(style);
}

export function blameText(line: BlameLine) {
  if (line.uncommitted) return 'Not committed yet';
  const text = `${line.author}, ${relativeTime(line.authorTime)} • ${line.summary}`;
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

export function blameHover(line: BlameLine) {
  if (line.uncommitted) return '**Not committed yet**\n\nThis line has changes that are not in any commit.';
  const when = new Date(line.authorTime * 1000).toLocaleString();
  const esc = (value: string) => value.replace(/[\\`*_{}[\]()#+\-.!<>|]/g, '\\$&');
  return `**${esc(line.author)}** ${line.authorMail ? `<${esc(line.authorMail)}>` : ''}, ${esc(when)} (${relativeTime(line.authorTime)})\n\n${esc(line.summary)}\n\n\`${line.hash}\`${line.filename ? ` · ${esc(line.filename)}` : ''}`;
}

export function installBlame(editor: Editor, monaco: Monaco, fetchBlame: (path: string) => Promise<BlameLine[]>): BlameController {
  ensureStyle();
  const decorations = editor.createDecorationsCollection([]);
  let active = false;
  let mode: BlameMode = 'all';
  let lines: BlameLine[] = [];
  let path = '';
  let request = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const render = () => {
    const model = editor.getModel();
    if (!active || !model) { decorations.clear(); return; }
    const cursor = editor.getPosition()?.lineNumber ?? 1;
    const shown = mode === 'line' ? lines.filter((line) => line.line === cursor) : lines;
    const count = model.getLineCount();
    decorations.set(shown.filter((line) => line.line <= count).map((line) => {
      const end = model.getLineMaxColumn(line.line);
      return {
        range: new monaco.Range(line.line, 1, line.line, end),
        options: {
          isWholeLine: true,
          hoverMessage: { value: blameHover(line) },
          after: { content: blameText(line), inlineClassName: `vf-blame-after${line.uncommitted ? ' vf-blame-uncommitted' : ''}` },
        },
      };
    }));
  };

  const load = async (report = false) => {
    const id = ++request;
    try {
      const result = await fetchBlame(path);
      if (id !== request || !active) return;
      lines = result;
      render();
    } catch (error) {
      if (id !== request) return;
      lines = [];
      render();
      if (report) throw error;
    }
  };

  const subscriptions = [
    editor.onDidChangeCursorPosition(() => { if (active && mode === 'line') render(); }),
    editor.onDidChangeModelContent(() => {
      if (!active) return;
      clearTimeout(timer);
      timer = setTimeout(() => { void load(); }, 700);
    }),
    editor.onDidChangeModel(() => {
      if (!active) return;
      const next = editor.getModel()?.uri.fsPath;
      lines = [];
      decorations.clear();
      if (!next) return;
      path = next;
      void load();
    }),
  ];

  return {
    async toggle(target, nextMode = 'all') {
      if (active && target === path && nextMode === mode) {
        active = false;
        request++;
        clearTimeout(timer);
        decorations.clear();
        return false;
      }
      active = true;
      mode = nextMode;
      if (target !== path) lines = [];
      path = target;
      try {
        await load(true);
      } catch (error) {
        // The first blame failed (for example an uncommitted file): stay off and let the caller say why.
        active = false;
        decorations.clear();
        throw error;
      }
      return true;
    },
    isActive: () => active,
    dispose() {
      active = false;
      request++;
      clearTimeout(timer);
      decorations.clear();
      for (const subscription of subscriptions) subscription.dispose();
    },
  };
}

/** fetchBlame for installBlame: the route, with the unsaved text so lines line up. */
export async function fetchBlameFromRoute(projectPath: string, file: string, contents?: string): Promise<BlameLine[]> {
  const response = await fetch('/api/workspace/git/blame', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
    body: JSON.stringify({ path: projectPath, file, contents }),
  });
  const data = await response.json().catch(() => ({})) as { lines?: BlameLine[]; error?: string };
  if (!response.ok) throw new Error(data.error || 'Git blame failed.');
  return data.lines ?? [];
}
