'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Bot, Check, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, OctagonX, Send, ShieldAlert, Square, Trash2, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { AgentChatMode } from '@/lib/agent-tools';
import type { NocoDBListResponse, Provider } from '@/types';
import { useAgentRegistry } from './registry';
import { decideApproval, runAgent, stopAgent, undoAction } from './runner';
import { undoHandlers, useAgentDock, type ActionEntry, type DockMessage } from './store';
import { workbenchFor, type WorkbenchRoute } from './workbenches';
import { useAttachmentDraft, useAttachmentHandoff } from './attachments-client';
import { AttachmentButtons, AttachmentList, AttachmentPreview, attachmentInputHandlers } from './AttachmentTray';
import { CapabilityBadges, ReasoningPicker } from './ModelCapabilities';
import { acceptedKinds, attachmentGate, reasoningFor, useModelCapabilities, useModelSettings } from './model-settings';
import { hasKind } from '@/lib/ai/attachments';
import { ProjectsAgent, PlannerAgent, SetupAgent } from './tools/workspace';
import { DatabaseAgent, GlobalAgent, ScheduleAgent, TasksAgent, VpsAgent } from './tools/general';
import { DockerAgent } from './tools/docker';

const modes: { id: AgentChatMode; label: string; hint: string }[] = [
  { id: 'agent', label: 'Agent', hint: 'Uses this workbench’s tools to make changes.' },
  { id: 'ask', label: 'Ask', hint: 'Answers and reads only; changes are refused.' },
  { id: 'plan', label: 'Plan', hint: 'Reads, then writes a plan; changes are refused.' },
];
const riskStyle = { read: 'text-emerald-700 dark:text-emerald-400 border-emerald-500/40', write: 'text-sky-700 dark:text-sky-300 border-sky-500/40', destructive: 'text-rose-700 dark:text-rose-300 border-rose-500/50' } as const;
const statusLabel: Record<ActionEntry['status'], string> = {
  running: 'Running', awaiting: 'Waiting for you', done: 'Done', error: 'Failed', blocked: 'Refused', denied: 'Denied', cancelled: 'Cancelled', undone: 'Undone',
};
const noSubscription = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function json(value: unknown) {
  try { return JSON.stringify(value, null, 1); } catch { return String(value); }
}

function ActionCard({ action, workbench }: { action: ActionEntry; workbench: string }) {
  const [open, setOpen] = useState(action.status === 'awaiting');
  const expanded = open || action.status === 'awaiting';
  const canUndo = action.status === 'done' && action.undoLabel && undoHandlers.has(action.id);
  return (
    <li data-agent-action={action.tool} data-status={action.status} className="rounded-md border border-border bg-background/60 text-xs">
      <button type="button" aria-expanded={expanded} className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left" onClick={() => setOpen(!open)}>
        {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
        <span className="min-w-0 flex-1 truncate font-mono">{action.tool}</span>
        <span className={`rounded border px-1 text-[10px] uppercase ${riskStyle[action.risk]}`}>{action.risk}</span>
        <span className={`shrink-0 ${action.status === 'done' ? 'text-emerald-700 dark:text-emerald-400' : action.status === 'awaiting' ? 'text-amber-700 dark:text-amber-300' : action.status === 'running' ? 'text-muted-foreground' : 'text-rose-700 dark:text-rose-300'}`}>
          {action.status === 'running' ? <LoaderCircle className="inline size-3 animate-spin" aria-hidden /> : null} {statusLabel[action.status]}
        </span>
        {action.durationMs !== undefined && <span className="shrink-0 text-muted-foreground">{action.durationMs} ms</span>}
      </button>
      {expanded && (
        <div className="space-y-1.5 border-t border-border px-2 py-1.5">
          {action.status === 'awaiting' && (
            <div role="alertdialog" aria-label={`Approve ${action.tool}`} className="space-y-1.5 rounded border border-amber-400/40 bg-amber-400/10 p-2">
              <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-100"><ShieldAlert className="mt-0.5 size-3.5 shrink-0" />{action.preview || action.tool}</p>
              {action.reason && <p className="text-muted-foreground">{action.reason}</p>}
              <div className="flex gap-1.5">
                <Button type="button" size="xs" onClick={() => decideApproval(action.id, true)}><Check />Allow</Button>
                <Button type="button" size="xs" variant="outline" onClick={() => decideApproval(action.id, false)}><X />Deny</Button>
              </div>
            </div>
          )}
          {action.reason && action.status !== 'awaiting' && <p className="text-muted-foreground">{action.reason}</p>}
          <details>
            <summary className="cursor-pointer text-muted-foreground">Input</summary>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-1.5">{json(action.input)}</pre>
          </details>
          {action.output && (
            <details open={action.status === 'error' || action.status === 'blocked' || action.status === 'denied'}>
              <summary className="cursor-pointer text-muted-foreground">{action.status === 'done' || action.status === 'undone' ? 'Result' : 'Details'}</summary>
              <pre data-agent-output className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-1.5">{action.output.slice(0, 4000)}</pre>
            </details>
          )}
          {canUndo && <Button type="button" size="xs" variant="outline" onClick={() => void undoAction(workbench, action.id)}><Undo2 />{action.undoLabel}</Button>}
        </div>
      )}
    </li>
  );
}

function Message({ message, actions, workbench }: { message: DockMessage; actions: ActionEntry[]; workbench: string }) {
  if (message.role === 'user') {
    return (
      <li className="ml-6 space-y-1 rounded-lg bg-muted px-2.5 py-1.5 text-sm" data-user-message>
        {message.attachments?.length ? (
          <ul aria-label="Sent attachments" className="flex flex-wrap gap-1">
            {message.attachments.map((item) => <AttachmentPreview key={item.id} attachment={{ ...item, data: item.preview?.split(',')[1] }} />)}
          </ul>
        ) : null}
        <p className="whitespace-pre-wrap">{message.text}</p>
      </li>
    );
  }
  return (
    <li className="space-y-1.5" data-agent-message={message.status}>
      {message.model && <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{message.model}</p>}
      {message.reasoning && (
        <details data-agent-reasoning className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Reasoning</summary>
          <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{message.reasoning}</p>
        </details>
      )}
      {message.text && <p className="whitespace-pre-wrap text-sm">{message.text}</p>}
      {actions.length > 0 && <ul aria-label="Agent actions" className="space-y-1">{actions.map((action) => <ActionCard key={action.id} action={action} workbench={workbench} />)}</ul>}
      {message.status === 'running' && !message.text && !actions.length && <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="size-3 animate-spin" />Thinking…</p>}
      {message.status === 'stopped' && <p className="text-xs text-muted-foreground">Stopped.</p>}
      {message.status === 'error' && <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{message.error}</p>}
    </li>
  );
}

function DockPanel({ workbench }: { workbench: WorkbenchRoute }) {
  const { chatMode, setChatMode, providerId, model, setProvider, setModel, setOpen } = useAgentDock();
  const session = useAgentDock((state) => state.sessions[workbench.id]);
  const running = useAgentDock((state) => Boolean(state.running[workbench.id]));
  const clear = useAgentDock((state) => state.clear);
  const approvalMode = useWorkspaceStore((state) => state.approvalMode);
  const setApprovalMode = useWorkspaceStore((state) => state.setApprovalMode);
  const registered = useAgentRegistry((state) => state.workbenches[workbench.id]);
  const toolCount = registered?.tools().length ?? 0;
  const [input, setInput] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const draft = useAttachmentDraft();
  // Attachments the workbench handed over after the user approved them (for example a redacted Docker log excerpt).
  const handedOver = useAttachmentHandoff((state) => state.pending[workbench.id]?.length ?? 0);
  const { addAttachment } = draft;
  useEffect(() => {
    if (handedOver) for (const attachment of useAttachmentHandoff.getState().take(workbench.id)) addAttachment(attachment);
  }, [handedOver, workbench.id, addAttachment]);
  const providers = useQuery<NocoDBListResponse<Provider>>({
    queryKey: ['providers'],
    queryFn: async () => {
      const response = await fetch('/api/providers?limit=100');
      if (!response.ok) throw new Error('Providers could not be loaded.');
      return response.json();
    },
  });
  const all = useMemo(() => providers.data?.list ?? [], [providers.data]);
  const active = all.filter((provider) => getFieldBool(provider as unknown as Record<string, unknown>, 'is_active', 'Is Active'));
  const chosen = all.find((provider) => String(provider.Id) === providerId) ?? active[0] ?? all[0];
  const chosenId = chosen ? String(chosen.Id) : '';
  const defaultModel = chosen ? getField(chosen as unknown as Record<string, unknown>, 'default_model', 'Default Model') : '';
  const effectiveModel = model || defaultModel;
  const capabilities = useModelCapabilities(chosenId || undefined, effectiveModel || undefined);
  const setMediaConsent = useModelSettings((state) => state.setMediaConsent);
  const settledView = (!effectiveModel || capabilities.view?.model === effectiveModel) ? capabilities.view : undefined;
  const gate = attachmentGate(settledView, { image: hasKind(draft.attachments, 'image'), document: hasKind(draft.attachments, 'document') });
  const messages = session?.messages ?? [];
  const actions = session?.actions ?? [];
  const lastLength = messages.at(-1)?.text.length ?? 0;
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'end' });
  }, [messages.length, actions.length, lastLength]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = input.trim() || (draft.attachments.length ? 'Look at the attached files.' : '');
    if (!prompt || running || !chosenId || draft.busy) return;
    // Images and files are never dropped silently: a model that cannot read them blocks the send with the reason.
    if (!gate.ok) return;
    const attachments = draft.attachments;
    setInput('');
    draft.clear();
    void runAgent({
      workbenchId: workbench.id, label: workbench.label, prompt, providerId: chosenId, model: effectiveModel, chatMode, approvalMode,
      attachments, reasoning: reasoningFor(chosenId, effectiveModel), accepts: acceptedKinds(settledView),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
  };

  return (
    <aside aria-label="AI agent" data-agent-dock={workbench.id} className="flex h-full w-[clamp(280px,30vw,340px)] shrink-0 flex-col border-l border-border bg-card text-foreground">
      <header className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
        <Bot className="size-4 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">Agent · {workbench.label}</h2>
          <p className="truncate text-[11px] text-muted-foreground" aria-live="polite">
            {running ? 'Working…' : `${toolCount ? `${toolCount} tools` : 'No tools on this page'} · session kept for this workbench`}
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear this workbench’s agent session" disabled={running || !messages.length} title={running ? 'Stop the agent first' : messages.length ? 'Clear session' : 'There is nothing to clear'}
          onClick={() => clear(workbench.id)}><Trash2 /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Collapse AI agent" title={`Collapse (${isMac() ? '⌘⇧J' : 'Ctrl+Shift+J'})`} onClick={() => setOpen(false)}><X /></Button>
      </header>
      {providers.isPending ? <p role="status" className="p-3 text-sm text-muted-foreground">Loading providers…</p>
        : !chosen ? (
          <div className="m-3 space-y-2 rounded-md border border-border p-3 text-sm">
            <p className="font-medium">Connect a model provider</p>
            <p className="text-muted-foreground">The agent uses the same providers as Code Workspace. Everything else in this workbench works without one.</p>
            {/* A workbench can hand off a reviewed attachment before a provider is configured.
                Keep the draft visible and removable so the user never loses control of it. */}
            <AttachmentList draft={draft} />
            {providers.error && <p role="alert" className="text-xs text-destructive">{providers.error.message}</p>}
            <Link href="/providers" className="inline-flex rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">Open Providers</Link>
          </div>
        ) : (
          <>
            <div className="space-y-1.5 border-b border-border px-2.5 py-2 text-xs">
              <div className="flex items-center gap-1.5">
                <label className="sr-only" htmlFor="agent-provider">Provider</label>
                <select id="agent-provider" className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5" value={chosenId} disabled={running}
                  onChange={(event) => setProvider(event.target.value)}>
                  {all.map((provider) => <option key={provider.Id} value={String(provider.Id)}>{getField(provider as unknown as Record<string, unknown>, 'name', 'Name') || 'Provider'}</option>)}
                </select>
                <label className="sr-only" htmlFor="agent-model">Model</label>
                <input id="agent-model" className="h-7 w-28 min-w-0 rounded-md border border-border bg-background px-1.5 font-mono" value={effectiveModel} placeholder="model" disabled={running}
                  onChange={(event) => setModel(event.target.value)} />
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <CapabilityBadges providerId={chosenId} model={effectiveModel} />
                <ReasoningPicker providerId={chosenId} view={capabilities.view} disabled={running} className="ml-auto" />
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <div role="radiogroup" aria-label="Agent mode" className="flex shrink-0 rounded-md bg-muted p-0.5">
                  {modes.map((mode) => (
                    <button key={mode.id} type="button" role="radio" aria-checked={chatMode === mode.id} title={mode.hint} disabled={running}
                      className="rounded px-2 py-0.5 text-muted-foreground aria-checked:bg-background aria-checked:text-foreground" onClick={() => setChatMode(mode.id)}>{mode.label}</button>
                  ))}
                </div>
                <label className="ml-auto flex min-w-0 items-center gap-1 text-muted-foreground" title="Shared with Code Workspace. Destructive actions always ask.">
                  <input type="checkbox" className="shrink-0" checked={approvalMode === 'manual'} disabled={running} onChange={(event) => setApprovalMode(event.target.checked ? 'manual' : 'auto')} />
                  <span className="truncate">Ask before changes</span>
                </label>
              </div>
            </div>
            <ol ref={list} aria-label="Agent conversation" aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2.5 py-3">
              {!messages.length && (
                <li className="text-xs text-muted-foreground">
                  Ask the agent to work in {workbench.label}. It sees {toolCount ? 'what you have open and uses this workbench’s tools' : 'this page'}; reads run directly, changes follow your approval setting, and destructive actions always ask.
                </li>
              )}
              {messages.map((message) => <Message key={message.id} message={message} workbench={workbench.id} actions={message.role === 'assistant' ? actions.filter((action) => action.messageId === message.id) : []} />)}
            </ol>
            <form onSubmit={submit} className="border-t border-border p-2" {...attachmentInputHandlers(draft)}>
              <AttachmentList draft={draft} gate={{ ...gate, onConsent: () => setMediaConsent(chosenId, true) }} />
              <label htmlFor="agent-input" className="sr-only">Message the agent</label>
              <textarea id="agent-input" rows={3} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown} maxLength={8000}
                placeholder={`Ask the ${workbench.label} agent…`} className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring" />
              <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
                <AttachmentButtons draft={draft} label={workbench.label} disabled={running} />
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground" title="Enter to send · Shift+Enter for a new line · paste or drop images">Enter to send · paste or drop images</span>
                {running
                  ? <Button type="button" size="sm" variant="outline" onClick={() => stopAgent(workbench.id)}><Square />Stop</Button>
                  : <Button type="submit" size="sm" disabled={(!input.trim() && !draft.attachments.length) || !gate.ok || draft.busy} title={!input.trim() && !draft.attachments.length ? 'Write a message first' : undefined}><Send />Send</Button>}
              </div>
            </form>
          </>
        )}
    </aside>
  );
}

/** The agent dock: mounted once in the app layout, keyed by the current workbench. Collapsed, it takes no room. */
export function AgentDock() {
  const pathname = usePathname();
  const workbench = workbenchFor(pathname);
  const open = useAgentDock((state) => state.open);
  const setOpen = useAgentDock((state) => state.setOpen);
  const running = useAgentDock((state) => (workbench ? Boolean(state.running[workbench.id]) : false));
  const awaiting = useAgentDock((state) => (workbench ? (state.sessions[workbench.id]?.actions ?? []).some((action) => action.status === 'awaiting') : false));
  // The dock reads saved sessions from this window's storage, so it renders only after hydration on the client.
  const ready = useSyncExternalStore(noSubscription, clientSnapshot, serverSnapshot);
  useEffect(() => {
    if (!workbench) return;
    const keydown = (event: globalThis.KeyboardEvent) => {
      const mod = isMac() ? event.metaKey : event.ctrlKey;
      if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setOpen(!useAgentDock.getState().open);
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [workbench, setOpen]);
  if (!workbench || !ready) return null;
  return (
    <>
      <GlobalAgent />
      {workbench.id === 'docker' && <DockerAgent />}
      {workbench.id === 'tasks' && <TasksAgent />}
      {workbench.id === 'schedule' && <ScheduleAgent />}
      {workbench.id === 'database' && <DatabaseAgent />}
      {workbench.id === 'vps' && <VpsAgent />}
      {workbench.id === 'projects' && <ProjectsAgent />}
      {workbench.id === 'planner' && <PlannerAgent />}
      {(workbench.id === 'settings' || workbench.id === 'setup') && <SetupAgent />}
      {open ? <DockPanel key={workbench.id} workbench={workbench} /> : (
        // Collapsed, the launcher is a narrow strip in the shell's row beside the workbench: it takes its own 28 px and
        // never floats over editor controls (a floating button covered inspector buttons at the bottom right).
        <button type="button" aria-label={`Open AI agent for ${workbench.label}`} title={`AI agent (${isMac() ? '⌘⇧J' : 'Ctrl+Shift+J'})${awaiting ? ' · needs you' : running ? ' · working' : ''}`} data-agent-launcher
          className="flex w-7 shrink-0 flex-col items-center gap-2 border-l border-border bg-card/60 pt-3 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => setOpen(true)}>
          {running ? <LoaderCircle className="size-3.5 animate-spin" /> : awaiting ? <OctagonX className="size-3.5 text-amber-700 dark:text-amber-300" /> : <Bot className="size-3.5" />}
          <span className="[writing-mode:vertical-rl]">Agent{awaiting ? ' · needs you' : running ? ' · working' : ''}</span>
        </button>
      )}
    </>
  );
}
