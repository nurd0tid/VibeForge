'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronRight, Info } from 'lucide-react';
import { parseWorkspaceProblem, type WorkspaceProblem } from '@/lib/workspace-diagnostics';
import { subscribeAgentTerminal } from '@/features/terminal/agent-output';
import type { AiMessage, ChatSession } from '@/stores/workspace.store';

const ansi = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;  
const button = 'flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-[var(--ws-e6e6e6)] hover:bg-ws-ink/10 disabled:opacity-40';

export function panelMatch(text: string, query: string) {
  const parts = query.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return true;
  const hay = text.toLowerCase();
  return parts.every((part) => {
    if (part.startsWith('!')) {
      const needle = part.slice(1).toLowerCase();
      return needle ? !hay.includes(needle) : true;
    }
    const needle = part.replace(/\*/g, '').toLowerCase();
    return needle ? hay.includes(needle) : true;
  });
}

function relativePath(project: string, file: string) {
  const norm = file.replaceAll('\\', '/');
  const root = project.replaceAll('\\', '/').replace(/\/$/, '');
  return norm.startsWith(`${root}/`) ? norm.slice(root.length + 1) : norm;
}

export function useWorkspaceChecks(project: string) {
  const active = useRef<AbortController | null>(null);
  const [output, setOutput] = useState('');
  const [problems, setProblems] = useState<WorkspaceProblem[]>([]);
  const [running, setRunning] = useState(false);

  // Another project starts with empty results (adjusted while rendering); its running check is cancelled below.
  const [resultsFor, setResultsFor] = useState(project);
  if (resultsFor !== project) { setResultsFor(project); setOutput(''); setProblems([]); setRunning(false); }
  useEffect(() => () => { active.current?.abort(); active.current = null; }, [project]);

  async function run(command: string) {
    if (!command.trim() || active.current || !project) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setOutput(`$ ${command}\n`);
    setProblems([]);
    let partialLine = '';
    let pending = '';
    let flushId: number | undefined;
    const findings = new Map<string, WorkspaceProblem>();
    const flush = () => {
      if (flushId !== undefined) cancelAnimationFrame(flushId);
      flushId = undefined;
      if (active.current !== controller) return;
      const text = pending;
      pending = '';
      setOutput((previous) => (previous + text).slice(-262144));
      setProblems(Array.from(findings.values()));
    };
    function push(text: string) {
      pending = (pending + text).slice(-262144);
      const lines = (partialLine + text).split(/\r?\n/);
      partialLine = (lines.pop() ?? '').slice(-8192);
      for (const line of lines) {
        const problem = parseWorkspaceProblem(line, project);
        if (problem && findings.size < 500) findings.set(`${problem.file}:${problem.line}:${problem.column}:${problem.message}`, problem);
      }
      if (flushId === undefined) flushId = requestAnimationFrame(flush);
    }

    try {
      const response = await fetch('/api/workspace/terminal/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' },
        body: JSON.stringify({ action: 'workspaceTask', command, cwd: project }), signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error('Could not start the command.');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      let closed = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const event of events) {
          const packet = event.split('\n');
          if (!packet[1]?.startsWith('data: ')) continue;
          const payload = JSON.parse(packet[1].slice(6));
          if (packet[0] === 'event: close') { closed = true; push(`\n[Process exited with code ${payload.code ?? 'unknown'}]\n`); }
          else if (packet[0] === 'event: error') { closed = true; push(`\n[${payload.text}]\n`); }
          else if (typeof payload.text === 'string') push(payload.text);
        }
      }
      if (!closed) throw new Error('The command stream ended early.');
    } catch (error) {
      push(`\n[${controller.signal.aborted ? 'Command stopped' : error instanceof Error ? error.message : 'Command failed'}]\n`);
    } finally {
      flush();
      if (active.current === controller) { active.current = null; setRunning(false); }
    }
  }

  return { output, problems, running, run, stop: () => active.current?.abort(), clear: () => setOutput('') };
}

export function WorkspaceOutput({ project, checks, channel, query, locked, clearTick }: {
  project: string; checks: ReturnType<typeof useWorkspaceChecks>; channel: 'tasks' | 'agent'; query: string; locked: boolean; clearTick: number;
}) {
  const [agentOutput, setAgentOutput] = useState('');
  const display = useRef<HTMLPreElement>(null);
  const seenClear = useRef(clearTick);
  useEffect(() => channel === 'agent' ? subscribeAgentTerminal(project, (text) => setAgentOutput((previous) => (previous + text.replace(ansi, '')).slice(-262144))) : undefined, [project, channel]);
  useEffect(() => {
    if (seenClear.current === clearTick) return;
    seenClear.current = clearTick;
    setAgentOutput('');
  }, [clearTick]);
  const content = channel === 'tasks' ? checks.output : agentOutput;
  const shown = content.split('\n').filter((line) => panelMatch(line, query)).join('\n');
  useEffect(() => { const element = display.current; if (element && locked) element.scrollTop = element.scrollHeight; }, [shown, locked]);

  return <div className="flex h-full min-h-0 flex-col">
    <pre ref={display} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[13px] leading-5 text-[var(--ws-cccccc)]" aria-label="Command output">{shown || (channel === 'tasks' ? 'Run a workspace command to see its output.' : 'Agent command output will appear here.')}</pre>
  </div>;
}

export function WorkspaceProblems({ project, editor, checks, query, severities, collapseAll, onOpen }: {
  project: string; editor: WorkspaceProblem[]; checks: ReturnType<typeof useWorkspaceChecks>;
  query: string; severities: Record<WorkspaceProblem['severity'], boolean>; collapseAll: number;
  onOpen: (problem: WorkspaceProblem) => void;
}) {
  const problems = [...editor, ...checks.problems].filter((problem) => severities[problem.severity] && panelMatch(`${relativePath(project, problem.file)} ${problem.message} ${problem.source}`, query));
  const groups = new Map<string, WorkspaceProblem[]>();
  for (const problem of problems) {
    const list = groups.get(problem.file) ?? [];
    list.push(problem);
    groups.set(problem.file, list);
  }
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  // Compare with the last Collapse All seen, not a one-shot flag: a re-run effect (React strict mode) must not collapse.
  const seenCollapse = useRef(collapseAll);
  const groupFiles = [...groups.keys()];
  useEffect(() => {
    if (seenCollapse.current === collapseAll) return;
    seenCollapse.current = collapseAll;
    setClosed(Object.fromEntries(groupFiles.map((file) => [file, true])));
    // groupFiles is read when Collapse All is clicked, not on every list change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseAll]);

  return <div className="flex h-full min-h-0 flex-col">
    {!problems.length && <p className="px-3 py-1.5 text-[13px] text-[var(--ws-858585)]">{checks.running ? 'Analyzing workspace…' : 'No problems have been detected in the workspace.'}</p>}
    <ul className="min-h-0 flex-1 overflow-auto">
      {[...groups.entries()].map(([file, items]) => {
        const label = relativePath(project, file);
        const name = label.split('/').pop() || label;
        const dir = label.slice(0, Math.max(0, label.length - name.length)).replace(/\/$/, '');
        const open = !closed[file];
        return <li key={file}>
          <button type="button" className="flex h-[22px] w-full items-center gap-1 px-2 text-left text-[13px] text-[var(--ws-cccccc)] hover:bg-ws-ink/[0.04]" onClick={() => setClosed((state) => ({ ...state, [file]: open }))}>
            <ChevronRight className={`size-3.5 shrink-0 text-[var(--ws-c8c8c8)] ${open ? 'rotate-90' : ''}`} />
            <span className="shrink-0">{name}</span>
            {dir && <span className="min-w-0 truncate text-[var(--ws-858585)]">{dir}</span>}
            <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ws-007acc)] px-1 text-[10px] leading-none text-white">{items.length}</span>
          </button>
          {open && items.map((problem, index) => {
            const Icon = problem.severity === 'error' ? AlertCircle : problem.severity === 'warning' ? AlertTriangle : Info;
            return <button key={`${problem.source}:${problem.line}:${problem.column}:${index}`} type="button" className="flex h-[22px] w-full items-center gap-2 pl-7 pr-3 text-left text-[13px] hover:bg-ws-ink/[0.04]" onClick={() => onOpen(problem)}>
              <Icon className={`size-3.5 shrink-0 ${problem.severity === 'error' ? 'text-[var(--ws-f14c4c)]' : problem.severity === 'warning' ? 'text-[var(--ws-cca700)]' : 'text-[var(--ws-3794ff)]'}`} />
              <span className="min-w-0 flex-1 truncate text-[var(--ws-cccccc)]">{problem.message}</span>
              <span className="shrink-0 text-[var(--ws-858585)]">Ln {problem.line}, Col {problem.column}</span>
            </button>;
          })}
        </li>;
      })}
    </ul>
  </div>;
}

export function WorkspaceAgentLogs({ project, sessions, activeId, activeMessages, onSelect }: {
  project: string; sessions: ChatSession[]; activeId: string | null; activeMessages: AiMessage[]; onSelect: (id: string) => void;
}) {
  const runs = sessions.flatMap((session) => (session.id === activeId ? activeMessages : session.messages)
    .filter((message) => message.role === 'assistant' && message.workspacePath === project && message.status)
    .map((message) => ({ session, message }))).sort((left, right) => (right.message.startedAt ?? '').localeCompare(left.message.startedAt ?? '')).slice(0, 40);

  if (!runs.length) return <p className="p-3 text-xs text-[var(--ws-a3a3a3)]">No agent runs recorded for this project.</p>;
  return <div className="h-full overflow-auto px-2 py-1">
    {runs.map(({ session, message }) => <details key={message.id} className="border-b border-ws-ink/10">
      <summary className="cursor-pointer px-2 py-2 text-xs text-[var(--ws-e6e6e6)]">
        <span className={message.status === 'failed' ? 'text-rose-700 dark:text-rose-300' : message.status === 'completed' ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-200'}>{message.status}</span> · {session.title} · {message.mode ?? 'agent'}{message.model ? ` · ${message.model}` : ''}
      </summary>
      {(message.steps ?? []).filter((step) => step.type === 'tool_call').map((step, index) => <div key={step.toolId ?? index} className="flex gap-2 px-5 py-1 text-xs">
        <span className="min-w-24 text-[var(--ws-e6e6e6)]">{step.toolName}</span><span className={step.isError ? 'text-rose-700 dark:text-rose-300' : 'text-[var(--ws-a3a3a3)]'}>{step.skipped ? 'Skipped' : step.needsApproval ? 'Awaiting approval' : step.isError ? 'Failed' : step.toolOutput ? 'Finished' : 'Started'}</span>
        {step.toolName === 'run_command' && typeof step.toolArgs?.command === 'string' && <code className="truncate text-[var(--ws-a3a3a3)]">{step.toolArgs.command}</code>}
      </div>)}
      <button className={`${button} my-1 ml-3`} type="button" onClick={() => onSelect(session.id)}>Open chat</button>
    </details>)}
  </div>;
}
