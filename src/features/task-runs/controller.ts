'use client';

// Works on an unattended task run from this window (AUTO-0001). The database decides what may start and what counts as
// done; this module runs the agent for the task it was handed, reports progress and stops when it is told to.
// Nothing here runs while no task run is open.
import { create } from 'zustand';
import { workbenchHeaders, workbenchRequest } from '@/features/remote/client';
import { useAgentRegistry } from '@/features/agent/registry';
import { readEvents, runAgent } from '@/features/agent/runner';
import { openDesign, useDesignOpen } from '@/lib/design-open';
import { reasoningFor } from '@/features/agent/model-settings';
import { useAgentDock } from '@/features/agent/store';
import { workbenchFor, workbenchRoutes } from '@/features/agent/workbenches';
import { stringifyOutput } from '@/lib/agent-tools';
import { allowedWorkspaceTools, attemptPrompt, estimateTokens, isActiveRun, isRepeating, OPEN_DESIGN, workbenchLabel, type ApprovalRequest, type RunAction, type RunItem, type RunRecord } from '@/lib/task-runner';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { Task } from '@/types';

const endpoint = '/api/task-runs';
const TICK_MS = 1500;
const WATCH_MS = 3000;
const SILENT_STREAM_MS = 180_000;
const OPEN_WORKBENCH_MS = 60_000;
/** Pages without work of their own in progress: a run may leave them to open the workbench a task needs. */
const LEAVABLE = ['/tasks', '/dashboard', '/projects', '/planner', '/schedule', '/logs', '/docs', '/agents'];

type RunUi = {
  run: RunRecord | null;
  /** This window works on the run. */
  working: boolean;
  problem: string;
  /** A task waits for this workbench because you are working somewhere else. */
  wantsWorkbench: string | null;
  preflight: { projectId: number; taskIds: number[] } | null;
  detailsId: number | null;
  dismissedId: number | null;
  historyOpen: boolean;
};
export const useTaskRuns = create<RunUi>()(() => ({ run: null, working: false, problem: '', wantsWorkbench: null, preflight: null, detailsId: null, dismissedId: null, historyOpen: false }));

type Worker = { token: string; abort: AbortController; steps: number; tokens: number; estimated: boolean; lastAction: string; approval: ApprovalRequest | null; denied: boolean; actions: (RunAction & { input: string })[] };
const workers = new Map<number, Worker>();
const owner = typeof crypto === 'undefined' ? '' : crypto.randomUUID();
let navigate: (route: string) => void = () => {};
/** The route this module opened itself; leaving it again takes nothing from you. */
let openedRoute = '';
let loop: ReturnType<typeof setTimeout> | undefined;
let ticking = false;
let presence: AbortController | undefined;

const post = <T,>(body: Record<string, unknown>, signal?: AbortSignal) => workbenchRequest<T>(endpoint, body, signal);
const setRun = (run: RunRecord | null) => useTaskRuns.setState({ run });
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
});

// ---- starting, watching, stopping

/** Called once by the app shell: shows a run that is still open and continues it only when you chose that. */
export async function attachTaskRuns(go: (route: string) => void) {
  navigate = go;
  await refresh();
}

/** Continues an interrupted run only when you chose that in its preflight; the server refuses it otherwise. */
async function continueIfChosen(run: RunRecord) {
  try {
    const reply = await post<{ run: RunRecord }>({ action: 'auto-resume', id: run.id });
    setRun(reply.run);
    begin();
  } catch (error) { useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) }); }
}

async function refresh() {
  try {
    const { run } = await workbenchRequest<{ run: RunRecord | null }>(endpoint);
    const before = useTaskRuns.getState().run;
    // A run that ended in another window is shown with its result.
    if (!run && before && isActiveRun(before.status)) setRun((await workbenchRequest<{ run: RunRecord }>(`${endpoint}?id=${before.id}`)).run);
    else if (run || !before) setRun(run);
    useTaskRuns.setState({ problem: '' });
  } catch (error) {
    useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) });
  }
  const { run } = useTaskRuns.getState();
  if (run && (run.status === 'running' || run.status === 'paused')) schedule(WATCH_MS);
  else if (run?.status === 'interrupted' && run.spec.autoResume) await continueIfChosen(run);
}

export async function startRun(spec: unknown) {
  const { run } = await post<{ run: RunRecord }>({ action: 'start', spec });
  useTaskRuns.setState({ run, preflight: null, problem: '', dismissedId: null });
  begin();
}

function begin() {
  if (!presence) void keepPresence();
  schedule(0);
}

export async function act(action: 'pause' | 'resume' | 'stop') {
  const { run } = useTaskRuns.getState();
  if (!run) return;
  // Stopping does not wait for the server: the agents and the commands they started end now.
  if (action === 'stop') abortAll('Stopped by you.');
  try {
    const reply = await post<{ run: RunRecord; warning?: string }>({ action, id: run.id });
    useTaskRuns.setState({ run: reply.run, problem: reply.warning ?? '' });
    if (action === 'resume') begin();
  } catch (error) {
    useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) });
    await refresh();
  }
}

export async function decide(item: RunItem, allow: boolean) {
  const { run } = useTaskRuns.getState();
  if (!run || !item.approval) return;
  try {
    if (item.approval.id) {
      const response = await fetch('/api/workspace/apply-tool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approvalId: item.approval.id, allow }) });
      if (!response.ok) throw new Error('This approval is no longer waiting.');
    } else setRun((await post<{ run: RunRecord }>({ action: 'decide', id: run.id, taskId: item.taskId, allow })).run);
    schedule(0);
  } catch (error) { useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) }); }
}

export async function review(item: RunItem, accept: boolean) {
  const { run } = useTaskRuns.getState();
  if (!run) return;
  try { setRun((await post<{ run: RunRecord }>({ action: 'review', id: run.id, taskId: item.taskId, accept })).run); schedule(0); } catch (error) { useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) }); }
}

export function openWanted() {
  const { wantsWorkbench, run } = useTaskRuns.getState();
  const route = workbenchRoutes.find((entry) => entry.id === wantsWorkbench)?.route;
  // Flutter Builder works on the opened folder; this click is your choice to open the run's project there.
  if (run && wantsWorkbench === 'flutter-builder' && !projectIsOpen(run)) useUiStore.getState().openFolder({ path: run.projectPath, name: run.projectName, projectId: String(run.spec.projectId) });
  if (route) { openedRoute = route; navigate(route); schedule(0); }
}

function abortAll(reason: string) {
  for (const worker of workers.values()) worker.abort.abort(new DOMException(reason, 'AbortError'));
  workers.clear();
}

/** One open request tells the server this window is still here; when it drops, the run counts as interrupted. */
async function keepPresence() {
  const controller = presence = new AbortController();
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`${endpoint}/presence?owner=${owner}`, { headers: workbenchHeaders, signal: controller.signal });
      const reader = response.body?.getReader();
      while (reader && !(await reader.read()).done);
    } catch { /* reconnect below */ }
    await sleep(1000, controller.signal).catch(() => {});
  }
}

function schedule(ms: number) {
  clearTimeout(loop);
  loop = setTimeout(() => void tick(), ms);
}

// ---- the loop

const projectIsOpen = (run: RunRecord) => useUiStore.getState().openedFolder?.path === run.projectPath;
/** What a workbench has open: its tools act on that, so a task must not start on nothing or on another project. */
const openIn = (id: string) => useAgentRegistry.getState().workbenches[id]?.context() as { design?: unknown; app?: unknown } | undefined;
function hasItsDocument(id: string, run: RunRecord, here: boolean) {
  // The run opens the design a task names; a task without one needs a design you opened yourself.
  if (id === 'design') return Boolean(nextDesign(run)?.design) || (here && Boolean(openIn(id)?.design));
  if (id === 'flutter-builder') return projectIsOpen(run);
  return true;
}
/** The Design Studio task whose turn comes next. */
const nextDesign = (run: RunRecord) => run.items.find((item) => item.workbench === 'design' && (item.status === 'pending' || item.status === 'retry_wait')
  && item.dependsOn.every((taskId) => (run.items.find((other) => other.taskId === taskId)?.status ?? 'done') === 'done'));
/** What the bar asks you for when a task waits for its workbench. */
export function workbenchNeed(id: string, run: RunRecord) {
  if (id === 'design') return nextDesign(run)?.design ? `The next task works on “${nextDesign(run)!.design!.name}” in Design Studio.` : 'The next task needs its design open in Design Studio.';
  if (id === 'flutter-builder' && !projectIsOpen(run)) return `The next task needs “${run.projectName}” open in Flutter Builder.`;
  return `The next task needs ${workbenchLabel(id)}.`;
}

/** Workbenches that may be used now without taking you away from something. */
function availableWorkbenches(run: RunRecord): string[] {
  const path = window.location.pathname;
  const here = workbenchFor(path);
  const free = LEAVABLE.some((route) => path === route || path.startsWith(`${route}/`)) || (Boolean(openedRoute) && path === openedRoute);
  const dock = useAgentDock.getState().running;
  return workbenchRoutes.filter((entry) => (free || here?.id === entry.id) && hasItsDocument(entry.id, run, here?.id === entry.id) && !dock[entry.id] && !(here && dock[here.id])).map((entry) => entry.id);
}

async function tick() {
  if (ticking) return schedule(200);
  const current = useTaskRuns.getState().run;
  if (!current || !isActiveRun(current.status) || current.status === 'interrupted') return finishLoop();
  // Another window works on it, or worked on it until a moment ago: only watch.
  if (!presence) return refresh();
  ticking = true;
  const reports = [...workers].map(([taskId, worker]) => {
    const report = { taskId, token: worker.token, steps: worker.steps, tokens: worker.tokens, tokensEstimated: worker.estimated, lastAction: worker.lastAction || undefined, approval: worker.approval };
    worker.steps = 0;
    worker.tokens = 0;
    return report;
  });
  try {
    const workbenches = availableWorkbenches(current);
    const result = await post<{ owner: boolean; run: RunRecord; cancel: number[]; start?: { taskId: number; token: string; task: Task } }>({ action: 'tick', id: current.id, owner, accept: true, workbenches, reports });
    for (const taskId of result.cancel) {
      workers.get(taskId)?.abort.abort(new DOMException(result.run.stopReason || 'The run ended.', 'AbortError'));
      workers.delete(taskId);
    }
    const waiting = result.run.status === 'running' && !result.run.items.some((item) => item.status === 'running' || item.status === 'verifying')
      ? result.run.items.find((item) => item.status === 'pending' && item.workbench !== 'workspace' && !workbenches.includes(item.workbench) && item.dependsOn.every((id) => result.run.items.find((other) => other.taskId === id)?.status === 'done'))
      : undefined;
    useTaskRuns.setState({ run: result.run, working: result.owner, problem: '', wantsWorkbench: waiting?.workbench ?? null });
    if (result.start) void work(result.run, result.start);
  } catch (error) {
    // Keep what was not delivered, and try again: a short hiccup must not lose the count.
    for (const report of reports) { const worker = workers.get(report.taskId); if (worker) { worker.steps += report.steps; worker.tokens += report.tokens; } }
    useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) });
  } finally {
    ticking = false;
  }
  const { run } = useTaskRuns.getState();
  if (run && isActiveRun(run.status) && run.status !== 'interrupted') schedule(workers.size ? TICK_MS : WATCH_MS);
  else finishLoop();
}

function finishLoop() {
  clearTimeout(loop);
  abortAll('The run ended.');
  presence?.abort();
  presence = undefined;
  openedRoute = '';
  useTaskRuns.setState({ working: false, wantsWorkbench: null });
  useAgentDock.setState((state) => ({ sessions: Object.fromEntries(Object.entries(state.sessions).filter(([key]) => !key.startsWith('task-run:'))) }));
}

// ---- one attempt

type Outcome = { report: string; workbenchState: string } | { deferred: ApprovalRequest };

async function work(run: RunRecord, start: { taskId: number; token: string; task: Task }) {
  const item = run.items.find((entry) => entry.taskId === start.taskId)!;
  const worker: Worker = { token: start.token, abort: new AbortController(), steps: 0, tokens: 0, estimated: false, lastAction: '', approval: null, denied: false, actions: [] };
  workers.set(start.taskId, worker);
  const { signal } = worker.abort;
  const base = { id: run.id, taskId: start.taskId, token: start.token };
  const used = () => {
    const rest = { steps: worker.steps, tokens: worker.tokens, estimated: worker.estimated };
    worker.steps = 0;
    worker.tokens = 0;
    return rest;
  };
  const actions = () => worker.actions.slice(-60).map((action) => ({ tool: action.tool, ok: action.ok, summary: action.summary, path: action.path }));
  try {
    let reply: { run: RunRecord; warning?: string };
    try {
      const outcome: Outcome = item.workbench === 'workspace' ? await workInWorkspace(run, item, start.task, worker) : await workInWorkbench(run, item, start.task, worker);
      signal.throwIfAborted();
      if ('deferred' in outcome) reply = await post({ action: 'defer', ...base, used: used(), approval: outcome.deferred }, signal);
      else {
        worker.lastAction = '';
        reply = await post({ action: 'finish', ...base, used: used(), report: outcome.report.slice(0, 200_000), actions: actions(), workbenchState: outcome.workbenchState.slice(0, 200_000), denied: worker.denied }, signal);
      }
    } catch (error) {
      if (signal.aborted) return;
      reply = await post({ action: 'error', ...base, used: used(), reason: (error instanceof Error ? error.message : String(error)).slice(0, 2000), retry: !worker.denied, actions: actions() });
    }
    useTaskRuns.setState({ run: reply.run, ...(reply.warning ? { problem: reply.warning } : {}) });
  } catch (error) {
    if (!signal.aborted) useTaskRuns.setState({ problem: error instanceof Error ? error.message : String(error) });
  } finally {
    if (workers.get(start.taskId) === worker) workers.delete(start.taskId);
    schedule(0);
  }
}

const strictest = (run: RunRecord) => (run.spec.approvalMode === 'manual' || useWorkspaceStore.getState().approvalMode === 'manual' ? 'manual' : 'auto');
const stepsLeft = (run: RunRecord) => Math.max(run.spec.limits.steps - run.usage.steps, 1);

function record(worker: Worker, action: Worker['actions'][number]) {
  worker.actions.push(action);
  if (isRepeating(worker.actions)) throw new Error(`No progress: ${action.tool} was called three times in a row with the same result.`);
}

type ChatEvent = { event: string; data: { id?: string; name?: string; args?: Record<string, unknown>; approvalId?: string; delta?: string; replaceIteration?: boolean; message?: string; output?: string; isError?: boolean; skipped?: boolean; total?: number; fileChange?: { path: string; before: string | null; after: string } } };

/** A code task: the same agent, tools and approvals as the Workspace chat, in a conversation of its own. */
async function workInWorkspace(run: RunRecord, item: RunItem, task: Task, worker: Worker): Promise<Outcome> {
  const { signal } = worker.abort;
  const quiet = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(new Error('The provider sent nothing for 3 minutes.')), SILENT_STREAM_MS); };
  const prompt = attemptPrompt(task, item, run.spec.tools);
  let text = '';
  let current = '';
  let finished = false;
  /** Tools ran after the last reply: the agent was cut off by its step limit before it could conclude. */
  let cutOff = false;
  let failure = '';
  let tokensReported = false;
  const calls = new Map<string, { name: string; input: string; path?: string }>();
  try {
    heard();
    const response = await fetch('/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.any([signal, quiet.signal]),
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }], providerId: run.spec.providerId, model: run.spec.model || undefined, reasoning: reasoningFor(run.spec.providerId, run.spec.model),
        skill: 'task-play-workflow', mode: 'agent', projectPath: run.projectPath, projectId: String(run.spec.projectId), approval: strictest(run),
        allowedTools: allowedWorkspaceTools(run.spec.tools), maxIterations: stepsLeft(run),
      }),
    });
    if (!response.ok || !response.body) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || `The agent request failed (${response.status}).`);
    for await (const { event, data } of readEvents<ChatEvent>(response.body)) {
      heard();
      if (event === 'iteration') { cutOff = false; worker.steps += 1; if (current) text = current; current = ''; worker.lastAction = 'Thinking'; } else if (event === 'content_stream') current += data.delta ?? '';
      else if (event === 'content') current = data.replaceIteration ? data.delta ?? '' : current + (data.delta ?? '');
      else if (event === 'usage') { if (data.total) { tokensReported = true; worker.tokens += data.total; } } else if (event === 'error') failure = data.message || 'The agent run failed.';
      else if (event === 'tool_call') {
        const target = String(data.args?.path ?? data.args?.command ?? data.args?.file ?? '');
        const preview = `${(data.name ?? '').replace(/_/g, ' ')}${target ? `: ${target}` : ''}`.slice(0, 280);
        calls.set(data.id ?? '', { name: data.name ?? '', input: JSON.stringify(data.args ?? {}), path: typeof data.args?.path === 'string' ? data.args.path : undefined });
        worker.lastAction = data.approvalId ? `Waiting for approval: ${preview}` : preview;
        if (data.approvalId) { worker.approval = { id: data.approvalId, tool: data.name ?? '', preview: preview.slice(0, 600), input: JSON.stringify(data.args ?? {}).slice(0, 300_000) }; clearTimeout(timer); schedule(0); }
      } else if (event === 'tool_running') { worker.approval = null; schedule(0); } else if (event === 'terminal_start') clearTimeout(timer);
      else if (event === 'tool_result') {
        worker.approval = null;
        cutOff = true;
        worker.denied ||= Boolean(data.skipped);
        const call = calls.get(data.id ?? '');
        if (data.fileChange) updateOpenFile(data.fileChange);
        record(worker, { tool: data.name ?? call?.name ?? '', ok: !data.isError && !data.skipped, summary: (data.output ?? '').slice(0, 600), path: call?.name === 'edit_file' || call?.name === 'write_file' ? call.path?.replace(/^\/+/, '') : undefined, input: call?.input ?? '' });
      } else if (event === 'done') { finished = true; break; }
    }
  } catch (error) {
    if (quiet.signal.aborted) throw quiet.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
    // Ends the server's side too when this attempt is given up (no progress, for example).
    quiet.abort(new Error('The attempt ended.'));
    if (!tokensReported) { worker.tokens += estimateTokens(prompt + text + current + worker.actions.map((action) => action.input + action.summary).join('')); worker.estimated = true; }
  }
  if (failure) throw new Error(failure);
  if (!finished) throw new Error('The connection to the agent ended before it finished.');
  if (cutOff) throw new Error('The agent used every step it was given without finishing.');
  return { report: current || text, workbenchState: '' };
}

/** A file open in the editor follows the change, unless it has your unsaved edits. */
function updateOpenFile(change: { path: string; after: string }) {
  const store = useWorkspaceStore.getState();
  const open = store.openFiles.find((file) => file.path === change.path);
  if (!open || open.isDirty) return;
  store.updateFileContent(change.path, change.after);
  store.markFileSaved(change.path);
}

/** A task in a workbench: that workbench's own agent tools, in a conversation of its own. */
async function workInWorkbench(run: RunRecord, item: RunItem, task: Task, worker: Worker): Promise<Outcome> {
  const { signal } = worker.abort;
  const label = workbenchLabel(item.workbench);
  const route = workbenchRoutes.find((entry) => entry.id === item.workbench)!.route;
  if (item.design) {
    const { design } = item;
    worker.lastAction = `Opening “${design.name}”`;
    const asking = useDesignOpen.subscribe((state) => { worker.lastAction = state.asking ? `Waiting for you: may “${design.name}” be opened?` : `Opening “${design.name}”`; });
    // Unfinished work in the design that is open is never left without your answer.
    const opened = await openDesign({ location: design.in === 'drafts' ? { kind: 'library' } : { kind: 'project', path: run.projectPath }, id: design.id }, { signal, navigate: (to) => { openedRoute = to; navigate(to); } }).finally(asking);
    if (opened.status !== 'opened') return { deferred: { tool: OPEN_DESIGN, preview: `Open “${design.name}” in Design Studio. You kept the design that was open.`, input: JSON.stringify({ design: design.name }) } };
  } else if (workbenchFor(window.location.pathname)?.id !== item.workbench) {
    worker.lastAction = `Opening ${label}`;
    openedRoute = route;
    navigate(route);
  }
  const until = Date.now() + OPEN_WORKBENCH_MS;
  while (!useAgentRegistry.getState().workbenches[item.workbench]) {
    if (Date.now() > until) throw new Error(`${label} did not open.`);
    await sleep(200, signal);
  }
  while (item.design && !openIn(item.workbench)?.design) {
    if (Date.now() > until) throw new Error(`“${item.design.name}” did not open.`);
    await sleep(200, signal);
  }
  while (item.workbench === 'flutter-builder' && !openIn(item.workbench)?.app) {
    if (Date.now() > until) throw new Error('This project has no Flutter Builder app yet. Create it in Flutter Builder first.');
    await sleep(300, signal);
  }
  await sleep(500, signal); // Saved workbench content loads right after the page registers.
  const sessionId = `task-run:${run.id}:${item.taskId}`;
  const granted = item.approval?.granted && item.approval.tool !== OPEN_DESIGN ? { tool: item.approval.tool, input: item.approval.input } : undefined;
  const known = useAgentDock.getState().session(sessionId).wire.length > 0;
  const allowed = granted ? `The user allowed ${granted.tool}. Call it now with exactly these arguments: ${granted.input}` : '';
  if (!granted && known) useAgentDock.getState().clear(sessionId);
  const giveUp = new AbortController();
  let stuck: Error | undefined;
  const result = await runAgent({
    workbenchId: item.workbench, label, prompt: granted && known ? allowed : `${attemptPrompt(task, item, run.spec.tools)}${allowed ? `\n\n${allowed}` : ''}`,
    providerId: run.spec.providerId, model: run.spec.model, chatMode: 'agent', approvalMode: strictest(run), reasoning: reasoningFor(run.spec.providerId, run.spec.model),
    unattended: {
      sessionId, signal: AbortSignal.any([signal, giveUp.signal]), maxSteps: stepsLeft(run), granted,
      allowTool: (tool) => tool.risk === 'read' || run.spec.tools.workbenchChanges,
      onStep: ({ tokens, estimated }) => { worker.steps += 1; worker.tokens += tokens; worker.estimated ||= estimated; },
      onActivity: (text) => { worker.lastAction = item.workbench === 'design' && openIn('design')?.design === 'open' ? 'Waiting for your permission to send this design to the agent' : text; },
      onAction: ({ tool, input, ok, output }) => {
        try { record(worker, { tool, ok, summary: output.slice(0, 600), input }); } catch (error) { stuck = error as Error; giveUp.abort(error); }
      },
    },
  });
  signal.throwIfAborted();
  if (stuck) throw stuck;
  if (!result) throw new Error(`The ${label} agent is busy.`);
  if (result.status === 'deferred') return { deferred: { tool: result.approval.tool, preview: result.approval.preview.slice(0, 600), input: result.approval.input } };
  if (result.status === 'error') throw new Error(result.error || 'The agent run failed.');
  if (result.status === 'stopped') throw new Error('The agent was stopped.');
  await sleep(400, signal); // The workbench shows its last change before its state is read.
  const agent = useAgentRegistry.getState().workbenches[item.workbench];
  if (!agent) throw new Error(`${label} was closed before the result could be checked.`);
  return { report: result.text, workbenchState: stringifyOutput(agent.context(run.spec.providerId)) };
}
