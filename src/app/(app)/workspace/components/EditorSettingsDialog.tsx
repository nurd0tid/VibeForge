'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { DEFAULT_EDITOR_SETTINGS, resolveEditorSettings, useWorkspaceStore, type EditorSettings, type EditorTheme } from '@/stores/workspace.store';

const THEMES: { value: EditorTheme; label: string }[] = [
  { value: 'app', label: 'Follow app theme' },
  { value: 'vs-dark', label: 'Dark' },
  { value: 'vs', label: 'Light' },
  { value: 'hc-black', label: 'High contrast dark' },
  { value: 'hc-light', label: 'High contrast light' },
];

type Key = keyof EditorSettings;
const ROWS: { key: Key; label: string; hint: string }[] = [
  { key: 'tabSize', label: 'Tab size', hint: 'Spaces per indentation level.' },
  { key: 'insertSpaces', label: 'Indent with spaces', hint: 'Off inserts tab characters.' },
  { key: 'fontSize', label: 'Font size', hint: 'Editor font size in pixels (8 to 32).' },
  { key: 'formatOnSave', label: 'Format on save', hint: 'Formats with Prettier, or the Dart formatter for Dart files, before saving.' },
  { key: 'theme', label: 'Editor theme', hint: 'Follows the app theme unless you choose one.' },
  { key: 'wordWrap', label: 'Word wrap', hint: 'Wrap long lines at the editor width.' },
  { key: 'minimap', label: 'Minimap', hint: 'Code overview at the right edge.' },
  { key: 'inlayHints', label: 'Inlay hints', hint: 'Parameter names and inferred types from the language server.' },
];

/**
 * Editor settings for the Code Workspace. "User" settings apply to every project; "This project" settings override
 * them for the open folder only. Changes apply at once and are kept on this computer.
 */
export function EditorSettingsDialog({ projectPath, onClose }: { projectPath: string; onClose: () => void }) {
  const settings = useWorkspaceStore((state) => state.editorSettings);
  const setSetting = useWorkspaceStore((state) => state.setEditorSetting);
  const [scope, setScope] = useState<'user' | 'project'>('user');
  const target = scope === 'user' ? 'user' : projectPath;
  const own = scope === 'user' ? settings.user : settings.projects[projectPath] ?? {};
  const effective = scope === 'user' ? { ...DEFAULT_EDITOR_SETTINGS, ...settings.user } : resolveEditorSettings(settings, projectPath);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const control = (key: Key) => {
    const value = effective[key];
    const set = <K extends Key>(next: EditorSettings[K]) => setSetting(target, key as K, next);
    if (typeof value === 'boolean') {
      return <input type="checkbox" aria-label={key} data-editor-setting={key} checked={value} onChange={(event) => set(event.target.checked)} className="size-4 accent-[var(--ws-007acc)]" />;
    }
    if (typeof value === 'number') {
      return <input type="number" aria-label={key} data-editor-setting={key} value={value} min={key === 'tabSize' ? 1 : 8} max={key === 'tabSize' ? 8 : 32}
        onChange={(event) => { const next = Number(event.target.value); if (Number.isFinite(next) && next > 0) set(next); }}
        className="h-7 w-20 rounded border border-ws-ink/10 bg-[var(--ws-3c3c3c)] px-2 text-[13px] outline-none focus:border-[var(--ws-007fd4)]" />;
    }
    return (
      <select aria-label={key} data-editor-setting={key} value={value} onChange={(event) => set(event.target.value as EditorTheme)}
        className="h-7 rounded border border-ws-ink/10 bg-[var(--ws-3c3c3c)] px-2 text-[13px] outline-none">
        {THEMES.map((theme) => <option key={theme.value} value={theme.value}>{theme.label}</option>)}
      </select>
    );
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Editor Settings" data-editor-settings className="flex max-h-[80vh] w-[min(560px,100%)] flex-col rounded-lg border border-ws-ink/10 bg-[var(--ws-1c1c1c)] text-[13px] text-[var(--ws-cccccc)] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-ws-ink/10 px-4 py-3">
          <h2 className="text-[14px] font-medium text-ws-ink">Editor Settings</h2>
          <div role="tablist" className="ml-4 flex gap-1">
            {(['user', 'project'] as const).map((item) => (
              <button key={item} type="button" role="tab" aria-selected={scope === item} data-settings-scope={item} disabled={item === 'project' && !projectPath} title={item === 'project' && !projectPath ? 'Open a project to change its settings' : undefined} onClick={() => setScope(item)}
                className={`rounded px-2 py-0.5 text-[12px] ${scope === item ? 'bg-ws-ink/15 text-ws-ink' : 'text-[var(--ws-8a8a8a)] hover:text-ws-ink'} disabled:opacity-40`}>
                {item === 'user' ? 'User' : 'This project'}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="ml-auto rounded p-1 hover:bg-ws-ink/10"><X className="size-4" /></button>
        </div>
        <p className="px-4 pt-2 text-[12px] text-[var(--ws-8a8a8a)]">
          {scope === 'user' ? 'Applies to every project.' : 'Overrides the user settings for this folder only. Reset a row to use the user setting again.'}
        </p>
        <ul className="min-h-0 flex-1 overflow-auto px-4 py-2">
          {ROWS.map((row) => (
            <li key={row.key} className="flex items-center gap-3 border-b border-ws-ink/5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-[var(--ws-e0e0e0)]">{row.label}{scope === 'project' && own[row.key] !== undefined && <span className="ml-2 text-[11px] text-[var(--ws-c8a15a)]">project</span>}</p>
                <p className="text-[12px] text-[var(--ws-8a8a8a)]">{row.hint}</p>
              </div>
              {control(row.key)}
              {own[row.key] !== undefined && (
                <button type="button" title="Reset" data-settings-reset={row.key} onClick={() => setSetting(target, row.key, undefined)} className="rounded px-1.5 py-0.5 text-[11px] text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10 hover:text-ws-ink">Reset</button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
