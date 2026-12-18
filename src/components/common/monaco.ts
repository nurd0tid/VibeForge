import Editor, { DiffEditor, loader } from '@monaco-editor/react';

// The editor files ship with the app (next.config.ts copies them). The library's default is a CDN, which fails offline.
loader.config({ paths: { vs: '/monaco/vs' } });

/** Monaco's own "this task was cancelled" rejection: closing an editor cancels delayed work nobody is waiting for. */
function isMonacoCancellation(reason: unknown) {
  return reason instanceof Error && reason.name === 'Canceled' && reason.message === 'Canceled' && Boolean(reason.stack?.includes('/monaco/vs/'));
}

// Every other rejection is still reported. The flag keeps a hot reload from adding the listener twice.
const installed = Symbol.for('vibeforge.monacoCancellation');
if (typeof window !== 'undefined' && !(installed in window)) {
  Object.defineProperty(window, installed, { value: true });
  window.addEventListener('unhandledrejection', (event) => { if (isMonacoCancellation(event.reason)) event.preventDefault(); });
}

export { DiffEditor, Editor };
