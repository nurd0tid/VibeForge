'use client';

import { askText } from '@/lib/ask-text';

import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, ChevronsDownUp, CircleMinus, Ellipsis, ListFilter, Lock, LockOpen, Play, Plus, Search, Square, Trash2, X,
} from 'lucide-react';
import { TerminalWorkbench, type TerminalActions } from '@/features/terminal/TerminalWorkbench';
import type { AiMessage, BottomTab, ChatSession } from '@/stores/workspace.store';
import type { WorkspaceProblem } from '@/lib/workspace-diagnostics';
import dynamic from 'next/dynamic';
import { GitDiffPanel } from './GitDiffPanel';

// The debug console loads with its tab; it shows the output and REPL of the running debug session.
const DebugConsole = dynamic(() => import('@/features/debug/DebugConsole').then((m) => m.DebugConsole), { ssr: false });
import { WorkspaceAgentLogs, WorkspaceOutput, WorkspaceProblems, panelMatch, useWorkspaceChecks } from './WorkspaceRunPanels';

const TABS: { key: BottomTab; label: string }[] = [
  { key: 'problems', label: 'Problems' },
  { key: 'output', label: 'Output' },
  { key: 'debug', label: 'Debug Console' },
  { key: 'terminal', label: 'Terminal' },
  { key: 'ports', label: 'Ports' },
];

const EXTRAS: { key: BottomTab; label: string }[] = [
  { key: 'git-diff', label: 'Git Diff' },
  { key: 'agent-logs', label: 'Agent Logs' },
];

const FILTERS: Record<BottomTab, string> = {
  problems: 'Filter (e.g. text, **/*.ts, !**/node_modules/**)',
  output: 'Filter',
  debug: 'Filter',
  terminal: 'Filter (e.g. text, !exclude, \\escape)',
  ports: 'Filter',
  'git-diff': 'Filter',
  'agent-logs': 'Filter',
};

const iconButton = 'flex size-[22px] items-center justify-center rounded-sm text-[var(--ws-c8c8c8)] hover:bg-ws-ink/10';
const field = 'h-[22px] rounded-sm border border-transparent bg-[var(--ws-3c3c3c)] px-2 text-[12px] text-[var(--ws-cccccc)] outline-none placeholder:text-[var(--ws-8b8b8b)] focus:border-[var(--ws-007fd4)]';

export function WorkspaceBottom({
  tab, onTab, onClose, projectPath, terminalStarted, terminalOpen, agentSequence, editorProblems, checks, defaultCheck, onOpenProblem,
  activePath, sessions, activeId, activeMessages, onSelectSession, onOpenPort,
}: {
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  onClose: () => void;
  projectPath: string;
  terminalStarted: boolean;
  terminalOpen: boolean;
  agentSequence: number;
  editorProblems: WorkspaceProblem[];
  checks: ReturnType<typeof useWorkspaceChecks>;
  defaultCheck: string;
  onOpenProblem: (problem: WorkspaceProblem) => void;
  activePath: string | null;
  sessions: ChatSession[];
  activeId: string | null;
  activeMessages: AiMessage[];
  onSelectSession: (id: string) => void;
  onOpenPort: (port: number) => void;
}) {
  const [queries, setQueries] = useState<Partial<Record<BottomTab, string>>>({});
  const [menu, setMenu] = useState<'more' | 'severity' | null>(null);
  const [severities, setSeverities] = useState<Record<WorkspaceProblem['severity'], boolean>>({ error: true, warning: true, info: true });
  const [collapseAll, setCollapseAll] = useState(0);
  const [channel, setChannel] = useState<'tasks' | 'agent'>('tasks');
  const [command, setCommand] = useState(defaultCheck);
  const [locked, setLocked] = useState(true);
  const [ports, setPorts] = useState<number[]>([]);
  const [clearTick, setClearTick] = useState(0);
  const terminalActions = useRef<TerminalActions | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const query = queries[tab] ?? '';
  const problemCount = editorProblems.length + checks.problems.length;
  const visible = [...TABS, ...EXTRAS.filter((item) => item.key === tab)];

  // A new default (another project) replaces the command, adjusted while rendering rather than in an effect.
  const [commandDefault, setCommandDefault] = useState(defaultCheck);
  if (commandDefault !== defaultCheck) { setCommandDefault(defaultCheck); setCommand(defaultCheck); }
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  function setQuery(value: string) {
    setQueries((state) => ({ ...state, [tab]: value }));
  }

  async function forwardPort() {
    const portOf = (value: string) => Number(value);
    const raw = await askText('Forward a port', { label: 'Port number (1 to 65535)', confirm: 'Forward', inputMode: 'numeric',
      check: (value) => { const port = portOf(value); return Number.isInteger(port) && port >= 1 && port <= 65535 ? null : 'Enter a whole number from 1 to 65535.'; } });
    if (!raw) return;
    const port = portOf(raw);
    setPorts((items) => items.includes(port) ? items : [...items, port]);
  }

  const shownPorts = ports.filter((port) => panelMatch(`127.0.0.1:${port} ${port}`, query));

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="relative z-20 flex h-[35px] shrink-0 items-stretch border-b border-ws-ink/[0.08] bg-[var(--ws-181818)]">
        <div className="flex h-full shrink-0 items-stretch pl-1">
          {visible.map((item) => {
            const on = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onTab(item.key)}
                className={`relative flex shrink-0 items-center px-2 text-[13px] ${on ? 'text-ws-ink' : 'text-[var(--ws-858585)] hover:text-[var(--ws-cccccc)]'}`}
              >
                {item.label}
                {item.key === 'problems' && problemCount > 0 && (
                  <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ws-007acc)] px-1 text-[10px] leading-none text-white">{problemCount > 99 ? '99+' : problemCount}</span>
                )}
                {on && <span className="absolute inset-x-2 bottom-0 h-px bg-ws-ink" />}
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex h-full min-w-0 items-center gap-0.5 pr-0.5">
          <input
            ref={filterRef}
            aria-label="Filter"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={FILTERS[tab]}
            className={`${field} w-[360px] max-w-[46vw] shrink-0`}
          />
          {tab === 'problems' && (
            <>
              <div className="relative" onMouseDown={(event) => event.stopPropagation()}>
                <button type="button" title="Filter by severity" className={iconButton} onClick={() => setMenu((open) => open === 'severity' ? null : 'severity')}>
                  <ListFilter className="size-3.5" />
                </button>
                {menu === 'severity' && (
                  <div className="absolute right-0 top-7 z-30 w-36 rounded-md border border-ws-ink/10 bg-[var(--ws-252526)] p-1 text-[13px] text-[var(--ws-cccccc)] shadow-xl">
                    {(['error', 'warning', 'info'] as const).map((level) => (
                      <label key={level} className="flex items-center gap-2 rounded px-2 py-1 capitalize hover:bg-ws-ink/10">
                        <input type="checkbox" checked={severities[level]} onChange={() => setSeverities((state) => ({ ...state, [level]: !state[level] }))} />
                        {level === 'info' ? 'Infos' : `${level[0].toUpperCase()}${level.slice(1)}s`}
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" title="Collapse All" className={iconButton} onClick={() => setCollapseAll((value) => value + 1)}>
                <ChevronsDownUp className="size-3.5" />
              </button>
            </>
          )}
          {tab === 'output' && (
            <>
              <div className="relative">
                <select
                  aria-label="Output channel"
                  value={channel}
                  onChange={(event) => setChannel(event.target.value === 'agent' ? 'agent' : 'tasks')}
                  className={`${field} appearance-none pr-6`}
                >
                  <option value="tasks">Workspace tasks</option>
                  <option value="agent">Agent commands</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-1 top-1 size-3.5 text-[var(--ws-c8c8c8)]" />
              </div>
              {checks.running ? (
                <button type="button" title="Stop" className={iconButton} onClick={checks.stop}><Square className="size-3" /></button>
              ) : (
                <button type="button" aria-label="Run" className={iconButton} disabled={!command.trim()} title={command.trim() ? 'Run' : 'Enter a command first'} onClick={() => { setChannel('tasks'); void checks.run(command); }}><Play className="size-3.5" /></button>
              )}
              <button type="button" title="Clear Output" className={iconButton} onClick={() => { checks.clear(); setClearTick((value) => value + 1); }}><CircleMinus className="size-3.5" /></button>
              <button type="button" title={locked ? 'Unlock scroll' : 'Lock scroll'} className={iconButton} onClick={() => setLocked((value) => !value)}>
                {locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
              </button>
            </>
          )}
          {tab === 'terminal' && (
            <>
              <button type="button" title="Find in terminal" className={iconButton} onClick={() => filterRef.current?.focus()}><Search className="size-3.5" /></button>
              <button type="button" title="New Terminal" className={iconButton} onClick={() => terminalActions.current?.newTerminal()}><Plus className="size-3.5" /></button>
              <button type="button" title="Kill Terminal" className={iconButton} onClick={() => terminalActions.current?.killTerminal()}><Trash2 className="size-3.5" /></button>
            </>
          )}
          {tab === 'ports' && (
            <button type="button" title="Forward a Port" className={iconButton} onClick={forwardPort}><Plus className="size-3.5" /></button>
          )}
          <div className="relative" onMouseDown={(event) => event.stopPropagation()}>
            <button type="button" title="Views and more actions" className={iconButton} onClick={() => setMenu((open) => open === 'more' ? null : 'more')}>
              <Ellipsis className="size-3.5" />
            </button>
            {menu === 'more' && (
              <div className="absolute right-0 top-7 z-30 w-44 rounded-md border border-ws-ink/10 bg-[var(--ws-252526)] py-1 text-[13px] text-[var(--ws-cccccc)] shadow-xl">
                {tab === 'problems' && (
                  <button type="button" className="block w-full px-3 py-1 text-left hover:bg-ws-ink/10 disabled:opacity-40" disabled={checks.running || !defaultCheck} title={checks.running ? 'A check is running' : defaultCheck ? undefined : 'This project has no known analysis command'} onClick={() => { setMenu(null); void checks.run(defaultCheck); }}>Run analysis</button>
                )}
                {tab === 'problems' && checks.running && (
                  <button type="button" className="block w-full px-3 py-1 text-left hover:bg-ws-ink/10" onClick={() => { setMenu(null); checks.stop(); }}>Stop analysis</button>
                )}
                {EXTRAS.map((item) => (
                  <button key={item.key} type="button" className="block w-full px-3 py-1 text-left hover:bg-ws-ink/10" onClick={() => { setMenu(null); onTab(item.key); }}>{item.label}</button>
                ))}
              </div>
            )}
          </div>
          <button type="button" title="Close panel" className={iconButton} onClick={onClose}><X className="size-3.5" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden bg-[var(--ws-1e1e1e)]">
        {terminalStarted && (
          <div className={tab === 'terminal' ? 'h-full' : 'hidden'}>
            <TerminalWorkbench key={projectPath} cwd={projectPath} active={terminalOpen && tab === 'terminal'} agentSequence={agentSequence} findQuery={tab === 'terminal' ? query : ''} actionsRef={terminalActions} />
          </div>
        )}
        {terminalOpen && tab === 'problems' && (
          <WorkspaceProblems project={projectPath} editor={editorProblems} checks={checks} query={query} severities={severities} collapseAll={collapseAll} onOpen={onOpenProblem} />
        )}
        {terminalOpen && tab === 'output' && (
          <div className="flex h-full min-h-0 flex-col">
            <form className="flex h-7 shrink-0 items-center gap-2 border-b border-ws-ink/[0.06] px-3" onSubmit={(event) => { event.preventDefault(); if (command.trim() && !checks.running) { setChannel('tasks'); void checks.run(command); } }}>
              <span className="text-[12px] text-[var(--ws-858585)]">$</span>
              <input aria-label="Workspace command" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="pnpm exec tsc --noEmit" className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[var(--ws-cccccc)] outline-none placeholder:text-[var(--ws-6e6e6e)]" />
            </form>
            <div className="min-h-0 flex-1">
              <WorkspaceOutput key={projectPath} project={projectPath} checks={checks} channel={channel} query={query} locked={locked} clearTick={clearTick} />
            </div>
          </div>
        )}
        {terminalOpen && tab === 'debug' && (
          <DebugConsole projectPath={projectPath} filter={query} onOpen={(file, line, column = 1) => onOpenProblem({ severity: 'error', source: '', message: '', file, line, column })} />
        )}
        {terminalOpen && tab === 'ports' && (
          shownPorts.length === 0 ? (
            <p className="px-3 py-1.5 text-[13px] text-[var(--ws-858585)]">No forwarded ports. Forward a port to open a local service.</p>
          ) : (
            <div className="h-full overflow-auto text-[13px] text-[var(--ws-cccccc)]">
              <div className="grid grid-cols-[88px_1fr_72px] border-b border-ws-ink/[0.08] px-3 py-1 text-[var(--ws-858585)]">
                <span>Port</span><span>Local Address</span><span />
              </div>
              {shownPorts.map((port) => (
                <div key={port} className="grid grid-cols-[88px_1fr_72px] items-center px-3 py-1 hover:bg-ws-ink/[0.04]">
                  <span>{port}</span>
                  <button type="button" className="truncate text-left text-[var(--ws-3794ff)] hover:underline" onClick={() => onOpenPort(port)}>127.0.0.1:{port}</button>
                  <button type="button" className="justify-self-end text-[var(--ws-858585)] hover:text-ws-ink" onClick={() => setPorts((items) => items.filter((item) => item !== port))}>Stop</button>
                </div>
              ))}
            </div>
          )
        )}
        {terminalOpen && tab === 'git-diff' && <GitDiffPanel projectPath={projectPath} activePath={activePath} />}
        {terminalOpen && tab === 'agent-logs' && (
          <WorkspaceAgentLogs project={projectPath} sessions={sessions} activeId={activeId} activeMessages={activeMessages} onSelect={onSelectSession} />
        )}
      </div>
    </div>
  );
}
