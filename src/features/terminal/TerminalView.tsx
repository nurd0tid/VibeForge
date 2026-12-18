'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import type { Terminal } from '@xterm/xterm';
import type { SearchAddon } from '@xterm/addon-search';
import { workbenchHeaders, workbenchRequest } from '@/features/remote/client';
import { attachSession, detachSession, keptSession } from './kept-terminals';
import { subscribeAgentTerminal } from './agent-output';
import '@xterm/xterm/css/xterm.css';

const endpoint = '/api/workspace/terminal/session';
const TERMINAL_THEMES = {
  dark: { background: '#111417', foreground: '#d9e1e8', cursor: '#e6bd65', selectionBackground: '#33495b' },
  light: { background: '#ffffff', foreground: '#1f2328', cursor: '#9a6700', selectionBackground: '#b6d3f2', black: '#24292f', white: '#6e7781', brightWhite: '#8c959f', yellow: '#9a6700', brightYellow: '#7d4e00' },
};
/** `keep` names a shell that goes on when this view leaves the page (see kept-terminals.ts). */
export type TerminalSpec = { keep?: string; cwd?: string; vpsId?: string; startup?: string; agentProject?: string; docker?: { endpoint: string; container: string; shell: string } };

export function TerminalView({ spec, visible, query = '' }: { spec: TerminalSpec; visible: boolean; query?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [phase, setPhase] = useState<'connecting' | 'open' | 'failed'>('connecting');
  const [failure, setFailure] = useState('');
  const { resolvedTheme } = useTheme();
  const terminalTheme = resolvedTheme === 'light' ? TERMINAL_THEMES.light : TERMINAL_THEMES.dark;
  const themeRef = useRef(terminalTheme);
  useEffect(() => {
    themeRef.current = terminalTheme;
    if (instance.current) instance.current.options.theme = terminalTheme;
  }, [terminalTheme]);
  const term = query.trim().split(/\s+/).find((part) => part && !part.startsWith('!'))?.replace(/\\/g, '') ?? '';

  useEffect(() => {
    if (!visible) return;
    instance.current?.focus();
  }, [visible]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const controller = new AbortController();
    let id: string | undefined;
    let dispose = () => {};
    const close = (id: string) => {
      void fetch(endpoint, {
        method: 'POST', headers: { ...workbenchHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close', id }), keepalive: true,
      }).catch(() => {});
    };
    async function start(root: HTMLDivElement) {
      setPhase('connecting');
      setFailure('');
      const [{ Terminal }, { FitAddon }, { SearchAddon }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/addon-search'),
      ]);
      if (controller.signal.aborted) return;
      const terminal = new Terminal({
        cursorBlink: true, convertEol: Boolean(spec.agentProject), disableStdin: Boolean(spec.agentProject),
        scrollback: 3000, fontSize: 13, fontFamily: 'Menlo, Consolas, monospace',
        theme: themeRef.current,
      });
      instance.current = terminal;
      const fit = new FitAddon();
      const search = new SearchAddon();
      terminal.loadAddon(fit);
      terminal.loadAddon(search);
      searchRef.current = search;
      terminal.open(root);
      terminal.textarea?.setAttribute('aria-label', spec.agentProject ? 'Agent terminal output' : 'Terminal input');

      let requests = Promise.resolve();
      const send = (body: Record<string, unknown>) => {
        requests = requests.then(async () => {
          if (id && !controller.signal.aborted) {
            await workbenchRequest(endpoint, { ...body, id }, controller.signal);
          }
        }).catch((error: unknown) => {
          if (!controller.signal.aborted) terminal.writeln(`\r\n${error instanceof Error ? error.message : 'Terminal request failed.'}`);
        });
      };
      const resize = new ResizeObserver(() => {
        if (!root.clientWidth || !root.clientHeight) return;
        fit.fit();
      });
      resize.observe(root);
      if (root.clientWidth && root.clientHeight) {
        fit.fit();
        // The shell starts asynchronously: take focus only if the user has not moved on to another field or dialog.
        const focused = document.activeElement;
        if (!focused || focused === document.body || root.contains(focused)) terminal.focus();
      }
      const dimensions = terminal.onResize(({ cols, rows }) => send({ action: 'resize', cols, rows }));
      const input = terminal.onData((data) => {
        for (let offset = 0; offset < data.length; offset += 32768) {
          send({ action: 'write', data: data.slice(offset, offset + 32768) });
        }
      });
      let unsubscribe: (() => void) | undefined;
      dispose = () => {
        unsubscribe?.();
        input.dispose();
        dimensions.dispose();
        resize.disconnect();
        instance.current = null;
        searchRef.current = null;
        terminal.dispose();
      };
      if (spec.agentProject) {
        unsubscribe = subscribeAgentTerminal(spec.agentProject, (data) => terminal.write(data));
        setPhase('open');
        return;
      }
      const read = (session: string) => fetch(`${endpoint}?id=${session}`, { headers: workbenchHeaders, signal: controller.signal });
      const running = spec.keep ? keptSession(spec.keep) : undefined;
      let response = running ? await read(running) : undefined;
      if (running && response?.ok) {
        // The same shell as before this view was away; the stream starts with its recent output.
        id = running;
        attachSession(spec.keep!, id);
        setPhase('open');
        send({ action: 'resize', cols: terminal.cols, rows: terminal.rows });
      } else {
        const session = await workbenchRequest<{ id: string }>(endpoint, {
          action: 'open', cwd: spec.cwd, vpsId: spec.vpsId, docker: spec.docker, cols: terminal.cols, rows: terminal.rows,
        });
        if (controller.signal.aborted) { close(session.id); return; }
        id = session.id;
        if (spec.keep) attachSession(spec.keep, id);
        setPhase('open');
        response = await read(id);
      }
      if (!response?.ok || !response.body) throw new Error('Terminal output could not be opened.');
      if (spec.startup && id !== running) send({ action: 'write', data: spec.startup + '\r' });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) if (line) terminal.write(JSON.parse(line));
        }
        if (!controller.signal.aborted) terminal.writeln('\r\nTerminal disconnected. Open a new tab to reconnect.');
      } finally {
        reader.releaseLock();
      }
    }
    void start(element).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'Terminal connection failed.';
      setPhase('failed');
      setFailure(message);
      instance.current?.writeln(`\r\n${message}`);
    });
    return () => {
      controller.abort();
      if (id && !(spec.keep && detachSession(spec.keep))) close(id);
      dispose();
    };
  }, [spec]);

  useEffect(() => {
    const addon = searchRef.current;
    if (!addon || !visible) return;
    if (!term) addon.clearDecorations();
    else addon.findNext(term, { incremental: true });
  }, [term, visible]);

  return (
    <div className={`absolute inset-0 bg-white dark:bg-[#111417] ${visible ? '' : 'hidden'}`}>
      <div ref={host} className="absolute inset-0 px-3 py-1" />
      {phase !== 'open' && (
        <div className="absolute inset-0 grid place-content-center bg-white px-6 text-center text-sm text-[#555] dark:bg-[#111417] dark:text-[#bdbdbd]">
          {phase === 'failed' ? failure : 'Connecting to the shell…'}
        </div>
      )}
    </div>
  );
}
