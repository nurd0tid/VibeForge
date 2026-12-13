'use client';

import { useEffect, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import type { SearchAddon } from '@xterm/addon-search';
import { workbenchHeaders, workbenchRequest } from '@/features/remote/client';
import { subscribeAgentTerminal } from './agent-output';
import '@xterm/xterm/css/xterm.css';

const endpoint = '/api/workspace/terminal/session';
export type TerminalSpec = { cwd?: string; vpsId?: string; startup?: string; agentProject?: string };

export function TerminalView({ spec, visible, query = '' }: { spec: TerminalSpec; visible: boolean; query?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const [phase, setPhase] = useState<'connecting' | 'open' | 'failed'>('connecting');
  const [failure, setFailure] = useState('');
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
        theme: { background: '#111417', foreground: '#d9e1e8', cursor: '#e6bd65', selectionBackground: '#33495b' },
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
      if (root.clientWidth && root.clientHeight) { fit.fit(); terminal.focus(); }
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
      const session = await workbenchRequest<{ id: string }>(endpoint, {
        action: 'open', cwd: spec.cwd, vpsId: spec.vpsId, cols: terminal.cols, rows: terminal.rows,
      });
      if (controller.signal.aborted) { close(session.id); return; }
      id = session.id;
      setPhase('open');
      const response = await fetch(`${endpoint}?id=${id}`, { headers: workbenchHeaders, signal: controller.signal });
      if (!response.ok || !response.body) throw new Error('Terminal output could not be opened.');
      if (spec.startup) send({ action: 'write', data: spec.startup + '\r' });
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
      if (id) close(id);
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
    <div className={`absolute inset-0 bg-[#111417] ${visible ? '' : 'hidden'}`}>
      <div ref={host} className="absolute inset-0 px-3 py-1" />
      {phase !== 'open' && (
        <div className="absolute inset-0 grid place-content-center bg-[#111417] px-6 text-center text-sm text-[#bdbdbd]">
          {phase === 'failed' ? failure : 'Connecting to the shell…'}
        </div>
      )}
    </div>
  );
}
