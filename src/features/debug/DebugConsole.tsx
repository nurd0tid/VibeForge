'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { clearConsole, replEvaluate, useDebugStore, type ConsoleLine } from './debug.store';

const colors: Record<ConsoleLine['category'], string> = {
  stdout: 'text-[var(--ws-cccccc)]',
  console: 'text-[var(--ws-cccccc)]',
  stderr: 'text-[var(--ws-f48771)]',
  error: 'text-[var(--ws-f48771)]',
  input: 'text-[var(--ws-75beff)]',
  result: 'text-[var(--ws-8ec8ff)]',
  info: 'text-[var(--ws-8a8a8a)]',
};

type OpenLocation = (path: string, line: number, column?: number) => void;

/** One line of output, drawn once: new output does not touch the lines before it. */
const OutputLine = memo(function OutputLine({ line, onOpen }: { line: ConsoleLine; onOpen: { current?: OpenLocation } }) {
  const { text, link } = line;
  return (
    <pre data-debug-line={line.category} className={`whitespace-pre-wrap break-words ${colors[line.category]}`}>
      {link ? <>
        {text.slice(0, link.start)}
        <button type="button" data-debug-location title={`Open ${link.path.split(/[/\\]/).pop()} at line ${link.line}`} onClick={() => onOpen.current?.(link.path, link.line, link.column)}
          className="rounded-sm text-left underline underline-offset-2 hover:text-[var(--ws-3794ff)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ws-3794ff)]">{text.slice(link.start, link.end)}</button>
        {text.slice(link.end)}
      </> : text}
    </pre>
  );
});

/** Debug Console: program output and the REPL, evaluated in the selected stack frame. */
export function DebugConsole({ projectPath, filter = '', onOpen }: { projectPath: string; filter?: string; onOpen?: OpenLocation }) {
  const lines = useDebugStore((state) => state.console);
  const session = useDebugStore((state) => state.session);
  const [draft, setDraft] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [cursor, setCursor] = useState(-1);
  const scroller = useRef<HTMLDivElement>(null);
  const open = useRef(onOpen);
  useEffect(() => { open.current = onOpen; });
  const live = Boolean(session && session.state !== 'ended' && session.root === projectPath);
  const needle = filter.trim().toLowerCase();
  const shown = needle ? lines.filter((line) => line.text.toLowerCase().includes(needle)) : lines;

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  const submit = () => {
    const expression = draft.trim();
    if (!expression || !live) return;
    setHistory((items) => [...items.filter((item) => item !== expression), expression].slice(-100));
    setCursor(-1);
    setDraft('');
    void replEvaluate(expression);
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-debug-console>
      <div className="flex h-6 shrink-0 items-center justify-end px-2">
        <button type="button" title="Clear Console" aria-label="Clear Console" onClick={clearConsole} className="flex size-[22px] items-center justify-center rounded-sm text-[var(--ws-c8c8c8)] hover:bg-ws-ink/10"><Trash2 className="size-3.5" /></button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-3 font-mono text-[12px] leading-[18px]" role="log" aria-label="Debug output">
        {shown.map((line) => <OutputLine key={line.id} line={line} onOpen={open} />)}
      </div>
      <form className="flex shrink-0 items-center gap-1 border-t border-ws-ink/[0.08] px-2 py-1" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <ChevronRight className="size-3.5 shrink-0 text-[var(--ws-75beff)]" />
        <input aria-label="Evaluate expression" value={draft} disabled={!live} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' && history.length) { event.preventDefault(); const next = cursor < 0 ? history.length - 1 : Math.max(0, cursor - 1); setCursor(next); setDraft(history[next]); }
            if (event.key === 'ArrowDown' && cursor >= 0) { event.preventDefault(); const next = cursor + 1; if (next >= history.length) { setCursor(-1); setDraft(''); } else { setCursor(next); setDraft(history[next]); } }
          }}
          placeholder={live ? (session?.state === 'paused' ? 'Evaluate in the selected frame' : 'Evaluate an expression') : 'Please start a debug session to evaluate expressions.'}
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[var(--ws-cccccc)] outline-none placeholder:text-[var(--ws-858585)] disabled:cursor-not-allowed" />
      </form>
    </div>
  );
}
