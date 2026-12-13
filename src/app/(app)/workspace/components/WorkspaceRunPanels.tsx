'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Info, Play, Square } from 'lucide-react';
import { parseWorkspaceProblem, type WorkspaceProblem } from '@/lib/workspace-diagnostics';
import { subscribeAgentTerminal } from '@/features/terminal/agent-output';
import type { AiMessage, ChatSession } from '@/stores/workspace.store';

const ansi = /\u001b\[[0-9;?]*[ -/]*[@-~]/g; // eslint-disable-line no-control-regex
const button = 'flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-neutral-200 hover:bg-white/10 disabled:opacity-40';
const toolbar = 'flex shrink-0 flex-wrap items-center gap-1 border-b border-white/10 px-2 py-1';

export function useWorkspaceChecks(project: string) {
  const active = useRef<AbortController | null>(null);
  const [output, setOutput] = useState('');
  const [problems, setProblems] = useState<WorkspaceProblem[]>([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setOutput('');
    setProblems([]);
    setRunning(false);
    return () => { active.current?.abort(); active.current = null; };
  }, [project]);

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

export function WorkspaceOutput({ project, checks, defaultCheck }: { project: string; checks: ReturnType<typeof useWorkspaceChecks>; defaultCheck: string }) {
  const [channel, setChannel] = useState<'tasks' | 'agent'>('tasks');
  const [command, setCommand] = useState(defaultCheck);
  const [agentOutput, setAgentOutput] = useState('');
  const display = useRef<HTMLPreElement>(null);
  useEffect(() => channel === 'agent' ? subscribeAgentTerminal(project, (text) => setAgentOutput((previous) => (previous + text.replace(ansi, '')).slice(-262144))) : undefined, [project, channel]);
  const content = channel === 'tasks' ? checks.output : agentOutput;
  useEffect(() => { const element = display.current; if (element) element.scrollTop = element.scrollHeight; }, [content]);

  return <div className="flex h-full min-h-0 flex-col">
    <form className={toolbar} onSubmit={(event) => { event.preventDefault(); setChannel('tasks'); void checks.run(command); }}>
      <select aria-label="Output channel" className="rounded bg-neutral-900 px-2 py-1 text-xs" value={channel} onChange={(event) => { setAgentOutput(''); setChannel(event.target.value === 'agent' ? 'agent' : 'tasks'); }}>
        <option value="tasks">Workspace tasks</option><option value="agent">Agent commands</option>
      </select>
      <input aria-label="Workspace command" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="e.g. flutter run" className="min-w-28 flex-1 rounded border border-white/10 bg-neutral-900 px-2 py-1 font-mono text-xs" />
      {checks.running ? <button type="button" className={button} onClick={checks.stop}><Square className="size-3" />Stop command</button>
        : <button className={button} disabled={!command.trim()}><Play className="size-3" />Run command</button>}
      {channel === 'tasks' && <button type="button" className={button} onClick={checks.clear}>Clear output</button>}
    </form>
    <pre ref={display} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-5 text-neutral-200" aria-label="Command output">{content || (channel === 'tasks' ? 'Run a workspace command to see its output.' : 'Agent command output will appear here.')}</pre>
  </div>;
}

export function WorkspaceProblems({ project, editor, checks, defaultCheck, onOpen, onAnalyze }: {
  project: string; editor: WorkspaceProblem[]; checks: ReturnType<typeof useWorkspaceChecks>; defaultCheck: string;
  onOpen: (problem: WorkspaceProblem) => void; onAnalyze: () => void;
}) {
  const problems = [...editor, ...checks.problems];
  return <div className="flex h-full min-h-0 flex-col">
    <div className={toolbar}>
      <span className="px-1 text-xs text-neutral-300">{problems.length} problems</span>
      <button className={button} type="button" disabled={checks.running || !defaultCheck} onClick={onAnalyze}><Play className="size-3" />Run analysis</button>
      {checks.running && <button className={button} type="button" onClick={checks.stop}>Stop analysis</button>}
    </div>
    {!problems.length && <p className="p-3 text-xs text-neutral-400">{checks.running ? 'Analyzing workspace…' : 'No current diagnostics. Open a file or run analysis.'}</p>}
    <ul className="min-h-0 flex-1 overflow-auto">
      {problems.map((problem, index) => {
        const Icon = problem.severity === 'error' ? AlertCircle : problem.severity === 'warning' ? AlertTriangle : Info;
        const label = problem.file.startsWith(`${project}/`) ? problem.file.slice(project.length + 1) : problem.file;
        return <li key={`${problem.source}:${problem.file}:${problem.line}:${problem.column}:${index}`}>
          <button type="button" className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs hover:bg-white/10" onClick={() => onOpen(problem)}>
            <Icon className={`size-3.5 shrink-0 ${problem.severity === 'error' ? 'text-rose-400' : problem.severity === 'warning' ? 'text-amber-300' : 'text-sky-300'}`} />
            <span className="min-w-0 flex-1 break-words text-neutral-200">{problem.message}</span>
            <span className="shrink-0 text-neutral-400">{label}:{problem.line}:{problem.column} · {problem.source}</span>
          </button>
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

  if (!runs.length) return <p className="p-3 text-xs text-neutral-400">No agent runs recorded for this project.</p>;
  return <div className="h-full overflow-auto px-2 py-1">
    {runs.map(({ session, message }) => <details key={message.id} className="border-b border-white/10">
      <summary className="cursor-pointer px-2 py-2 text-xs text-neutral-200">
        <span className={message.status === 'failed' ? 'text-rose-300' : message.status === 'completed' ? 'text-emerald-300' : 'text-amber-200'}>{message.status}</span> · {session.title} · {message.mode ?? 'agent'}{message.model ? ` · ${message.model}` : ''}
      </summary>
      {(message.steps ?? []).filter((step) => step.type === 'tool_call').map((step, index) => <div key={step.toolId ?? index} className="flex gap-2 px-5 py-1 text-xs">
        <span className="min-w-24 text-neutral-200">{step.toolName}</span><span className={step.isError ? 'text-rose-300' : 'text-neutral-400'}>{step.skipped ? 'Skipped' : step.needsApproval ? 'Awaiting approval' : step.isError ? 'Failed' : step.toolOutput ? 'Finished' : 'Started'}</span>
        {step.toolName === 'run_command' && typeof step.toolArgs?.command === 'string' && <code className="truncate text-neutral-400">{step.toolArgs.command}</code>}
      </div>)}
      <button className={`${button} my-1 ml-3`} type="button" onClick={() => onSelect(session.id)}>Open chat</button>
    </details>)}
  </div>;
}
