// The small, always-loaded part of code intelligence: which files have a language server, the marker owner, and the
// inlay-hint setting. The language client itself (src/features/code-intelligence/language-client.ts) loads on demand:
// with the first editor, or the first TypeScript or Dart file.

export type LanguageId = 'typescript' | 'dart';

export const MARKER_OWNER = 'vibeforge-lsp';

export function languageOfPath(path: string): LanguageId | undefined {
  if (/\.dart$/i.test(path)) return 'dart';
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)) return 'typescript';
  return undefined;
}

let inlayHintsOn = true;
const inlayListeners = new Set<() => void>();
/** Turns the language servers' inlay hints (parameter names, inferred types) on or off in every editor. */
export function setInlayHintsEnabled(enabled: boolean) {
  if (inlayHintsOn === enabled) return;
  inlayHintsOn = enabled;
  for (const listener of inlayListeners) listener();
}
export function inlayHintsEnabled() { return inlayHintsOn; }
export function onInlayHintsChange(listener: () => void) { inlayListeners.add(listener); return () => { inlayListeners.delete(listener); }; }

/** Loads the language client module (Monaco providers, LSP client) once. */
export const loadLanguageClient = () => import('./language-client');
