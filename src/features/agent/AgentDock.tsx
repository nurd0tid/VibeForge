'use client';

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { ArrowRight, Bot, Check, ChevronDown, ChevronRight, CircleAlert, Clipboard, History, LoaderCircle, Maximize2, Minimize2, Minus, OctagonX, Pencil, Plus, Send, ShieldAlert, Square, Trash2, Undo2, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { markdownComponents } from '@/components/common/markdown';
import { getField, getFieldBool } from '@/lib/nocodb-fields';
import { fetchAllApiPages } from '@/lib/api-pagination';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { AgentChatMode } from '@/lib/agent-tools';
import type { Provider } from '@/types';
import { useAgentRegistry } from './registry';
import { decideApproval, runAgent, stopAgent, undoAction } from './runner';
import { removeLegacyCanvasCaptures, undoHandlers, useAgentDock, type ActionEntry, type DockMessage } from './store';
import { visibleAgentSessionIds } from './session-visibility';
import { workbenchFor, workbenchRoutes, type WorkbenchRoute } from './workbenches';
import { useAttachmentDraft, useAttachmentHandoff } from './attachments-client';
import { AttachmentButtons, AttachmentList, AttachmentPreview, attachmentInputHandlers } from './AttachmentTray';
import { CapabilityBadges, ReasoningPicker } from './ModelCapabilities';
import { attachmentGate, reasoningFor, useModelCapabilities, useModelSettings } from './model-settings';
import { hasKind } from '@/lib/ai/attachments';
import { proseOf } from '@/lib/agent-tools';
import { sessionTitleForPrompt } from '@/lib/agent-session-title';
import { ProjectsAgent, PlannerAgent, SetupAgent } from './tools/workspace';
import { DatabaseAgent, GlobalAgent, ScheduleAgent, TasksAgent, VpsAgent } from './tools/general';
import { DockerAgent } from './tools/docker';

const modes: { id: AgentChatMode; label: string; hint: string }[] = [
  { id: 'agent', label: 'Agent', hint: 'Uses this workbench’s tools to make changes.' },
  { id: 'ask', label: 'Ask', hint: 'Answers and reads only; changes are refused.' },
  { id: 'plan', label: 'Plan', hint: 'Reads, then writes a plan; changes are refused.' },
];
const riskStyle = { read: 'text-[var(--ws-7ee787)] border-[var(--ws-3fb950)]/40', write: 'text-[var(--ws-8ec8ff)] border-[var(--ws-4c8dff)]/40', destructive: 'text-[var(--ws-ffb4ab)] border-[var(--ws-f85149)]/50' } as const;
const statusLabel: Record<ActionEntry['status'], string> = {
  running: 'Running', awaiting: 'Waiting for you', done: 'Done', error: 'Failed', blocked: 'Refused', denied: 'Denied', cancelled: 'Cancelled', undone: 'Undone',
};
const noSubscription = () => () => {};
const EMPTY_ACTIONS: ActionEntry[] = [];
const clientSnapshot = () => true;
const serverSnapshot = () => false;
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function json(value: unknown) {
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function readableToolOutput(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return value;
  }
}

function readableToolName(name: string) {
  const labels: Record<string, string> = {
    design_list_pages: 'Read design pages',
    design_open_page: 'Open design page',
    design_list_layers: 'Read design layers',
    design_inspect_frame: 'Inspect Figma frame',
    design_read_images: 'Inspect embedded design images',
    design_read_file: 'Read design file',
    workspace_list_files: 'List project files',
    workspace_read_file: 'Read project file',
    workspace_write_file: 'Write project file',
    workspace_edit_file: 'Edit project file',
    app_open_browser: 'Open project preview',
  };
  return labels[name] ?? name.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--ws-8a8a8a)] hover:bg-ws-ink/[0.08] hover:text-[var(--ws-f3f3f3)]" aria-label={label} title={label}
    onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); }); }}>
    {copied ? <Check className="size-3" /> : <Clipboard className="size-3" />}{copied ? 'Copied' : label}
  </button>;
}

function ActionCard({ action, workbench }: { action: ActionEntry; workbench: string }) {
  const [open, setOpen] = useState(action.status === 'awaiting');
  const expanded = open || action.status === 'awaiting';
  const canUndo = action.status === 'done' && action.undoLabel && undoHandlers.has(action.id);
  const output = action.output ? readableToolOutput(action.output) : '';
  return (
    <li data-agent-action={action.tool} data-status={action.status} className="overflow-hidden rounded-xl border border-ws-ink/10 bg-[var(--ws-161616)] text-[13px]">
      <button type="button" aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-ws-ink/[0.05]" onClick={() => setOpen(!open)}>
        {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--ws-e6e6e6)]">{readableToolName(action.tool)}</span>
        <span className={`rounded border px-1 text-[10px] uppercase ${riskStyle[action.risk]}`}>{action.risk}</span>
        <span className={`shrink-0 text-[12px] ${action.status === 'done' ? 'text-[var(--ws-7ee787)]' : action.status === 'awaiting' ? 'text-[var(--ws-e2c08d)]' : action.status === 'running' ? 'text-[var(--ws-8a8a8a)]' : 'text-[var(--ws-ffb4ab)]'}`}>
          {action.status === 'running' ? <LoaderCircle className="inline size-3 animate-spin" aria-hidden /> : null} {statusLabel[action.status]}
        </span>
        {action.durationMs !== undefined && <span className="shrink-0 text-[11px] text-[var(--ws-6e6e6e)]">{action.durationMs} ms</span>}
      </button>
      {expanded && (
        <div className="space-y-2 border-t border-ws-ink/10 px-3 py-2 text-[12px] text-[var(--ws-bdbdbd)]">
          {action.status === 'awaiting' && (
            <div role="alertdialog" aria-label={`Approve ${action.tool}`} className="space-y-1.5 rounded-lg border border-[var(--ws-e2c08d)]/35 bg-[var(--ws-e2c08d)]/10 p-2">
              <p className="flex items-start gap-1.5 text-[var(--ws-ffdf9f)]"><ShieldAlert className="mt-0.5 size-3.5 shrink-0" />{action.preview || action.tool}</p>
              {action.reason && <p className="text-[var(--ws-bdbdbd)]">{action.reason}</p>}
              <div className="flex gap-1.5">
                <button type="button" className="rounded-md bg-[var(--ws-3b6cff)] px-2 py-1 text-[12px] font-medium text-white hover:bg-[var(--ws-4c8dff)]" onClick={() => decideApproval(action.id, true)}><Check className="mr-1 inline size-3" />Allow</button>
                <button type="button" className="rounded-md px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10" onClick={() => decideApproval(action.id, false)}><X className="mr-1 inline size-3" />Deny</button>
              </div>
            </div>
          )}
          {action.reason && action.status !== 'awaiting' && <p className="text-[var(--ws-8a8a8a)]">{action.reason}</p>}
          <details>
            <summary className="cursor-pointer text-[var(--ws-8a8a8a)]">Input</summary>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--ws-0e0e0e)] p-2 font-mono text-[11px] text-[var(--ws-bdbdbd)]">{json(action.input)}</pre>
          </details>
          {output && (
            <details open={action.status === 'error' || action.status === 'blocked' || action.status === 'denied'}>
              <summary className="cursor-pointer text-[var(--ws-8a8a8a)]">{action.status === 'done' || action.status === 'undone' ? 'Result' : 'Details'}</summary>
            <div className="mt-1 overflow-hidden rounded-lg bg-[var(--ws-0e0e0e)]">
              <div className="flex justify-end border-b border-ws-ink/10 px-1 py-0.5"><CopyButton value={output} /></div>
              <pre data-agent-output className="max-h-48 overflow-auto whitespace-pre-wrap break-all p-2 font-mono text-[11px] text-[var(--ws-bdbdbd)]">{output}</pre>
            </div>
            </details>
          )}
          {canUndo && <button type="button" className="rounded-md border border-ws-ink/15 px-2 py-1 text-[12px] text-[var(--ws-d0d0d0)] hover:bg-ws-ink/10" onClick={() => void undoAction(workbench, action.id)}><Undo2 className="mr-1 inline size-3" />{action.undoLabel}</button>}
        </div>
      )}
    </li>
  );
}

function ActionGroup({ actions, workbench, messageRunning }: { actions: ActionEntry[]; workbench: string; messageRunning: boolean }) {
  // Activity remains visible in the summary while the detail list stays closed
  // until the user opens it. Native details state survives message rerenders.
  const pending = messageRunning || actions.some((action) => action.status === 'running' || action.status === 'awaiting');
  const failed = actions.filter((action) => ['error', 'blocked', 'denied'].includes(action.status)).length;
  const completed = actions.filter((action) => action.status === 'done' || action.status === 'undone').length;
  const summary = actions.length === 1
    ? readableToolName(actions[0].tool)
    : `${actions.length} tool actions · ${completed} completed${failed ? ` · ${failed} failed` : ''}`;
  return <li data-agent-action-group className="min-w-0"><details open={actions.some((action) => action.status === 'awaiting')} className="group rounded-xl border border-ws-ink/10 bg-[var(--ws-161616)]">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12px] text-[var(--ws-bdbdbd)] [&::-webkit-details-marker]:hidden">
      {pending ? <LoaderCircle className="size-3 animate-spin" /> : <ChevronRight className="size-3 transition-transform group-open:rotate-90" />}
      <span className="min-w-0 flex-1 truncate">{summary}</span>
      {pending && <span className="text-[11px] text-[var(--ws-8a8a8a)]">Working</span>}
    </summary>
    <ul className="space-y-2 border-t border-ws-ink/10 p-2">{actions.map((action) => <ActionCard key={action.id} action={action} workbench={workbench} />)}</ul>
  </details></li>;
}

const Message = memo(function Message({ message, actions, sessionKey }: { message: DockMessage; actions: ActionEntry[]; sessionKey: string }) {
  if (message.role === 'user') {
    return (
      <li className="ml-6 rounded-xl border border-ws-ink/10 bg-[var(--ws-1a1a1a)] px-3.5 py-2.5 text-[14px] leading-relaxed text-[var(--ws-f3f3f3)]" data-user-message>
        {message.handoff && <div role="status" data-agent-handoff className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--ws-8a8a8a)]">
          <ArrowRight className="size-3 shrink-0 text-[var(--ws-8ec8ff)]" />
          <span>Melanjutkan di <strong className="font-medium text-[var(--ws-bdbdbd)]">{message.handoff.to}</strong><span> · dari {message.handoff.from}</span></span>
        </div>}
        {message.attachments?.length ? (
          <ul aria-label="Sent attachments" className="flex flex-wrap gap-1">
            {message.attachments.map((item) => <AttachmentPreview key={item.id} attachment={{ ...item, data: item.preview?.split(',')[1] }} />)}
          </ul>
        ) : null}
        {message.text && <p className="whitespace-pre-wrap break-words">{message.text}</p>}
      </li>
    );
  }
  const displayText = proseOf(message.text);
  return (
    <li className="min-w-0 space-y-2 text-[14px] leading-relaxed text-[var(--ws-e8e8e8)]" data-agent-message={message.status}>
      {message.model && <p className="text-[10px] uppercase tracking-wide text-[var(--ws-6e6e6e)]">{message.model}</p>}
      {message.reasoning && (
        <details data-agent-reasoning className="text-[12px] text-[var(--ws-8a8a8a)]">
          <summary className="cursor-pointer">Reasoning</summary>
          <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{message.reasoning}</p>
        </details>
      )}
      {displayText && <div className="space-y-1"><div className="flex justify-end"><CopyButton value={displayText} /></div><div className="prose prose-sans dark:prose-invert prose-ide max-w-none overflow-hidden break-words text-[var(--ws-e8e8e8)] [&_code]:text-[var(--ws-e8c4a0)] [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:bg-[var(--ws-141414)] [&_pre]:border [&_pre]:border-ws-ink/10 [&_pre]:rounded-xl [&_h1]:text-[var(--ws-f3f3f3)] [&_h2]:text-[var(--ws-f3f3f3)] [&_h3]:text-[var(--ws-f3f3f3)] [&_blockquote]:border-ws-ink/15 [&_strong]:text-ws-ink [&_a]:text-[var(--ws-8ec8ff)] [&_p]:text-[var(--ws-e8e8e8)] [&_li]:text-[var(--ws-e8e8e8)]"><ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{displayText}</ReactMarkdown></div></div>}
      {actions.length > 0 && <ol aria-label="Agent activity" className="space-y-2"><ActionGroup actions={actions} workbench={sessionKey} messageRunning={message.status === 'running'} /></ol>}
      {message.status === 'running' && !message.text && !actions.length && <p role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--ws-8a8a8a)]"><LoaderCircle className="size-3 animate-spin" />Thinking…</p>}
      {message.status === 'stopped' && <p role="status" className="text-[13px] text-[var(--ws-8a8a8a)]">This run is stopped. No tools are running; the task may be incomplete.</p>}
      {message.status === 'error' && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-[var(--ws-ffb4ab)]"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{message.error}</p>}
    </li>
  );
});

function DockPanel({ workbench }: { workbench: WorkbenchRoute }) {
  const { chatMode, setChatMode, providerId, model, setProvider, setModel, setOpen, maximized, setMaximized, activeSessionId, newSession, selectSession, closeSession, reopenSession, renameSession, deleteSession, clearAllSessions } = useAgentDock();
  const session = useAgentDock((state) => state.sessions[state.activeSessionId]);
  const sessionMap = useAgentDock((state) => state.sessions);
  const openSessionIds = useAgentDock((state) => state.openSessionIds);
  const sessionIds = openSessionIds.filter((id) => Boolean(sessionMap[id]));
  const visibleSessionIds = visibleAgentSessionIds(sessionIds, sessionMap, activeSessionId);
  const historySessionIds = visibleAgentSessionIds(Object.keys(sessionMap).toReversed(), sessionMap, activeSessionId);
  const actionsByMessage = useMemo(() => {
    const grouped = new Map<string, ActionEntry[]>();
    for (const action of session?.actions ?? []) {
      const entries = grouped.get(action.messageId);
      if (entries) entries.push(action);
      else grouped.set(action.messageId, [action]);
    }
    return grouped;
  }, [session?.actions]);
  const anySessionRunning = useAgentDock((state) => Object.values(state.running).some(Boolean));
  const running = useAgentDock((state) => Boolean(state.running[state.activeSessionId]));
  const approvalMode = useWorkspaceStore((state) => state.approvalMode);
  const setApprovalMode = useWorkspaceStore((state) => state.setApprovalMode);
  const registered = useAgentRegistry((state) => state.workbenches[workbench.id]);
  const globalRegistered = useAgentRegistry((state) => state.workbenches.global);
  // Cross-workbench continuations must wait for the destination's own tool
  // registration. The global tools are a fallback for the Workspace host only;
  // treating them as ready on every route starts a handoff before Flutter or
  // Design has mounted and makes the model repeatedly call app_open_workbench.
  const toolOwner = registered ?? (workbench.id === 'workspace' ? globalRegistered : undefined);
  const toolCount = toolOwner?.tools().length ?? 0;
  const [input, setInput] = useState('');
  const [stopReadySession, setStopReadySession] = useState('');
  const [handoffPrompt, setHandoffPrompt] = useState<{ id: string; prompt: string; from: string; sessionId: string } | null>(null);
  const [handoffWaitIssue, setHandoffWaitIssue] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const handoffConsumed = useRef('');
  const list = useRef<HTMLOListElement>(null);
  const tabStrip = useRef<HTMLDivElement>(null);
  const tabDrag = useRef<{ x: number; scrollLeft: number } | null>(null);
  const draft = useAttachmentDraft();
  useEffect(() => {
    if (!running) {
      return;
    }
    // Submit replaces the Send button in place. Keep the replacement inert for
    // one short beat so the pointer-up from the same click cannot hit Stop.
    const timer = window.setTimeout(() => setStopReadySession(activeSessionId), 700);
    return () => window.clearTimeout(timer);
  }, [activeSessionId, running]);
  // Attachments the workbench handed over after the user approved them (for example a redacted Docker log excerpt).
  const handedOver = useAttachmentHandoff((state) => state.pending[workbench.id]?.length ?? 0);
  const { addAttachment } = draft;
  useEffect(() => {
    if (handedOver) for (const attachment of useAttachmentHandoff.getState().take(workbench.id)) addAttachment(attachment);
  }, [handedOver, workbench.id, addAttachment]);
  const providers = useQuery<Provider[]>({
    // Other screens cache the raw { list, pageInfo } response under ['providers']; keep
    // this flattened, all-pages array in a distinct cache entry to avoid shape collisions.
    queryKey: ['providers', 'all'],
    queryFn: ({ signal }) => fetchAllApiPages<Provider>('/api/providers', signal),
  });
  const all = useMemo(() => providers.data ?? [], [providers.data]);
  const active = all.filter((provider) => getFieldBool(provider as unknown as Record<string, unknown>, 'is_active', 'Is Active'));
  const chosen = all.find((provider) => String(provider.Id) === providerId) ?? active[0] ?? all[0];
  const chosenId = chosen ? String(chosen.Id) : '';
  const defaultModel = chosen ? getField(chosen as unknown as Record<string, unknown>, 'default_model', 'Default Model') : '';
  const effectiveModel = model || defaultModel;
  const providerModels = useQuery<{ models: { id: string; name?: string }[] }>({
    queryKey: ['provider-models', chosenId],
    enabled: Boolean(chosen),
    queryFn: async () => {
      if (!chosen) return { models: [] };
      const config = typeof chosen.config === 'string' ? JSON.parse(chosen.config || '{}') : (chosen.config || {});
      const response = await fetch('/api/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: chosen.Id,
          type: chosen.type,
          baseUrl: getField(chosen as unknown as Record<string, unknown>, 'base_url', 'Base URL'),
          apiKeyMode: config.apiKeyMode,
          apiKeyEnvName: config.apiKeyEnvName,
          directApiKey: config.directApiKey,
        }),
      });
      if (!response.ok) throw new Error('Could not load models for this provider.');
      return response.json();
    },
  });
  const availableModels = providerModels.data?.models ?? [];
  const capabilities = useModelCapabilities(chosenId || undefined, effectiveModel || undefined);
  const setMediaConsent = useModelSettings((state) => state.setMediaConsent);
  const settledView = (!effectiveModel || capabilities.view?.model === effectiveModel) ? capabilities.view : undefined;
  const settledViewRef = useRef(settledView);
  useEffect(() => { settledViewRef.current = settledView; }, [settledView]);
  const workbenchId = workbench.id;
  const workbenchLabel = workbench.label;
  const workbenchRoute = workbench.route;
  const gate = attachmentGate(settledView, { image: hasKind(draft.attachments, 'image'), document: hasKind(draft.attachments, 'document') });
  const messages = session?.messages ?? [];
  const actions = session?.actions ?? [];
  const lastLength = messages.at(-1)?.text.length ?? 0;
  useEffect(() => {
    const conversation = list.current;
    if (conversation) conversation.scrollTop = conversation.scrollHeight;
  }, [messages.length, actions.length, lastLength]);
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', onKey); };
  }, [contextMenu]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = input.trim() || (draft.attachments.length ? 'Look at the attached files.' : '');
    if (!prompt || running || !chosenId || draft.busy) return;
    // Images and files are never dropped silently: a model that cannot read them blocks the send with the reason.
    if (!gate.ok) return;
    const attachments = draft.attachments;
    setStopReadySession('');
    setInput('');
    draft.clear();
    void runAgent({
      workbenchId: workbench.id, label: workbench.label, prompt, providerId: chosenId, model: effectiveModel, chatMode, approvalMode,
      attachments, reasoning: reasoningFor(chosenId, effectiveModel),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
  };

  // A tool can move the shared conversation to another workbench. Its generated
  // note is consumed as internal context, never replayed as a user message.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const prompt = params.get('agentPrompt')?.trim() ?? '';
    if (!prompt) return;
    const id = params.get('agentHandoffId') || crypto.randomUUID();
    const fromId = params.get('agentHandoffFrom') || '';
    const state = useAgentDock.getState();
    const requestedSessionId = params.get('agentSessionId') || state.activeSessionId;
    const requestedSession = state.sessions[requestedSessionId];
    const activeSession = state.sessions[state.activeSessionId];
    const requestedHasHistory = Boolean(requestedSession?.wire.length || requestedSession?.messages.some((message) => message.role === 'user' && message.text.trim()));
    const activeHasHistory = Boolean(activeSession?.wire.length || activeSession?.messages.some((message) => message.role === 'user' && message.text.trim()));
    // The tab selection can change during route navigation. Prefer the explicit
    // source id when it has history; if it is stale/empty, continue the visible
    // active conversation instead of handing the model an empty session.
    const sessionId = requestedHasHistory || !activeHasHistory ? requestedSessionId : state.activeSessionId;
    const from = workbenchRoutes.find((entry) => entry.id === fromId)?.label ?? 'another workbench';
    // Keep the one shared conversation selected after navigation. The session id
    // is also passed directly to runAgent so route hydration cannot switch it.
    if (useAgentDock.getState().sessions[sessionId]) selectSession(sessionId);
    const timer = window.setTimeout(() => setHandoffPrompt({ id, prompt, from, sessionId }), 0);
    return () => window.clearTimeout(timer);
  }, [workbenchRoute, selectSession]);
  useEffect(() => {
    if (!handoffPrompt || !chosenId || running || draft.busy || handoffConsumed.current === handoffPrompt.id) return;
    if (toolCount === 0 && workbenchId !== 'dashboard') return;
    // Design Studio registers only its global tools while it restores the active
    // document. Wait for document-scoped design tools before consuming a handoff.
    if (workbenchId === 'design' && toolCount <= 1) return;
    handoffConsumed.current = handoffPrompt.id;
    setHandoffWaitIssue('');
    window.history.replaceState(null, '', workbenchRoute);
    const timer = window.setTimeout(() => {
      void runAgent({
        workbenchId, label: workbenchLabel, prompt: '', handoff: { from: handoffPrompt.from, to: workbenchLabel, instruction: handoffPrompt.prompt, sessionId: handoffPrompt.sessionId }, providerId: chosenId, model: effectiveModel,
        chatMode, approvalMode, reasoning: reasoningFor(chosenId, effectiveModel),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [handoffPrompt, chosenId, running, draft.busy, toolCount, workbenchId, workbenchLabel, workbenchRoute, effectiveModel, chatMode, approvalMode]);
  useEffect(() => {
    if (!handoffPrompt || handoffConsumed.current === handoffPrompt.id) return;
    const id = handoffPrompt.id;
    const timer = window.setTimeout(() => {
      if (handoffConsumed.current === id || useAgentDock.getState().running[handoffPrompt.sessionId]) return;
      setHandoffWaitIssue(!chosenId
        ? 'Belum ada provider AI yang siap. Pilih provider; prompt dan sesi tetap tersimpan.'
        : workbenchId === 'design' && toolCount <= 1
          ? 'Alat Design Studio belum selesai dimuat. Prompt dan sesi tetap tersimpan; coba lagi setelah dokumen siap.'
          : toolCount === 0
            ? `Alat ${workbenchLabel} belum tersedia. Prompt dan sesi tetap tersimpan; coba lagi setelah workbench siap.`
            : 'Agent belum melanjutkan. Prompt dan sesi tetap tersimpan; kirim pesan lagi untuk mencoba kembali.');
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [handoffPrompt, chosenId, workbenchId, workbenchLabel, toolCount]);

  return (
    <aside aria-label="AI agent secondary side bar" data-vscode-secondary-sidebar data-agent-dock={workbench.id} data-agent-maximized={maximized ? '' : undefined}
      className={`${maximized ? 'absolute inset-0 z-[300] flex h-full w-full' : 'flex h-full w-[clamp(300px,34vw,430px)] shrink-0'} flex-col border border-[var(--ws-ink)]/[0.08] bg-[var(--ws-1c1c1c)] font-sans text-[var(--ws-e8e8e8)] shadow-2xl`}>
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-ws-ink/[0.06] bg-[var(--ws-181818)] px-3">
        <Bot className="size-3.5 text-[var(--ws-8ec8ff)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[13px] text-[var(--ws-f3f3f3)]">Agent</h2>
        </div>
        <span className="max-w-[10rem] truncate text-[11px] text-[var(--ws-8a8a8a)]" aria-live="polite">
          {running ? 'Working…' : `${toolCount ? `${toolCount} tools` : 'No tools'} · ${workbench.label}`}
        </span>
        <button type="button" className="flex size-7 items-center justify-center rounded-md text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink" aria-label={maximized ? 'Restore AI agent panel' : 'Maximize AI agent'} title={maximized ? 'Restore panel' : 'Maximize panel'} onClick={() => setMaximized(!maximized)}>{maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>
        <button type="button" className="flex size-7 items-center justify-center rounded-md text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink" aria-label="Minimize AI agent" title="Minimize (keeps the agent running)" onClick={() => setOpen(false)}><Minus className="size-3.5" /></button>
      </header>
      {providers.isPending ? <p role="status" className="p-3 text-sm text-muted-foreground">Loading providers…</p>
        : !chosen ? (
          <div className="m-3 space-y-2 rounded-xl border border-ws-ink/10 bg-[var(--ws-181818)] p-3 text-[13px]">
            <p className="font-medium text-[var(--ws-f3f3f3)]">Connect a model provider</p>
            <p className="text-[var(--ws-8a8a8a)]">The agent uses the same providers as Code Workspace. Everything else in this workbench works without one.</p>
            {/* A workbench can hand off a reviewed attachment before a provider is configured.
                Keep the draft visible and removable so the user never loses control of it. */}
            <AttachmentList draft={draft} />
            {providers.error && <p role="alert" className="text-xs text-destructive">{providers.error.message}</p>}
            <Link href="/providers" className="inline-flex rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">Open Providers</Link>
          </div>
        ) : (
          <>
            <div className="relative flex h-9 shrink-0 border-b border-ws-ink/[0.06] bg-[var(--ws-181818)]">
              <div ref={tabStrip} className="scrollbar-hover flex min-w-0 flex-1 touch-pan-x items-stretch overflow-x-auto overscroll-x-contain" aria-label="Agent sessions"
                onWheel={(event) => { if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && tabStrip.current) tabStrip.current.scrollLeft += event.deltaY; }}
                onPointerDown={(event) => { if (event.button === 0 && !(event.target as HTMLElement).closest('button') && tabStrip.current) { tabDrag.current = { x: event.clientX, scrollLeft: tabStrip.current.scrollLeft }; tabStrip.current.setPointerCapture(event.pointerId); } }}
                onPointerMove={(event) => { if (tabDrag.current && tabStrip.current) tabStrip.current.scrollLeft = tabDrag.current.scrollLeft - (event.clientX - tabDrag.current.x); }}
                onPointerUp={(event) => { tabDrag.current = null; tabStrip.current?.releasePointerCapture(event.pointerId); }}
                onPointerCancel={() => { tabDrag.current = null; }}>
                {visibleSessionIds.map((id, index) => {
                  const activeSession = sessionMap[id];
                  const firstPrompt = activeSession?.messages.find((message) => message.role === 'user')?.text.trim().replace(/\s+/g, ' ');
                  const title = firstPrompt ? sessionTitleForPrompt(activeSession?.title, firstPrompt, activeSession?.titleSource === 'manual') : activeSession?.title || (id === 'shared-default' ? 'New Agent' : `Session ${index}`);
                  const active = id === activeSessionId;
                  return <div key={id} data-agent-session-tab={id} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setContextMenu({ id, x: event.clientX, y: event.clientY }); }} className={`group flex w-[168px] shrink-0 items-center border-r border-ws-ink/[0.06] text-[13px] ${active ? 'bg-[var(--ws-1c1c1c)] text-[var(--ws-f3f3f3)]' : 'text-[var(--ws-8d8d8d)] hover:text-[var(--ws-d0d0d0)]'}`}>
                    <button type="button" className="min-w-0 flex-1 truncate px-3 text-left" aria-label={`Open session ${title}`} aria-pressed={active}
                      onDoubleClick={() => {
                        const next = window.prompt('Rename session', title);
                        if (next?.trim()) renameSession(id, next);
                      }} onClick={() => selectSession(id)}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {active && running ? <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--ws-4c8dff)]" /> : null}
                        <span className="truncate">{title || 'New Agent'}</span>
                      </span>
                    </button>
                    <button type="button" className={`mr-1 flex size-6 shrink-0 items-center justify-center rounded text-[var(--ws-8a8a8a)] hover:bg-ws-ink/10 hover:text-ws-ink focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ws-8ec8ff)] ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`} aria-label={`Close session ${title}`} title="Close session (keeps it in history)" disabled={Boolean(useAgentDock.getState().running[id])} onPointerDown={(event) => { event.stopPropagation(); }} onClick={(event) => { event.preventDefault(); event.stopPropagation(); closeSession(id); }}><X className="size-3" /></button>
                  </div>;
                })}
              </div>
              <button type="button" className={`flex size-9 shrink-0 items-center justify-center border-l border-ws-ink/[0.06] ${historyOpen ? 'bg-[var(--ws-2a2a2a)] text-ws-ink' : 'text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink'}`} aria-label="Session history" title="Session history" onClick={() => setHistoryOpen((open) => !open)}><History className="size-3.5" /></button>
              <button type="button" title="New agent" aria-label="New agent session" disabled={running} onClick={() => newSession()} className="flex size-9 shrink-0 items-center justify-center border-l border-ws-ink/[0.06] text-[var(--ws-9a9a9a)] hover:bg-ws-ink/[0.06] hover:text-ws-ink disabled:opacity-40">
                <Plus className="size-3.5" />
              </button>
              {contextMenu && (() => {
                const stored = sessionMap[contextMenu.id];
                const firstPrompt = stored?.messages.find((message) => message.role === 'user')?.text.trim().replace(/\s+/g, ' ');
                const title = firstPrompt ? sessionTitleForPrompt(stored?.title, firstPrompt, stored?.titleSource === 'manual') : stored?.title || 'New Agent';
                const closeFromMenu = () => { closeSession(contextMenu.id); setContextMenu(null); };
                const renameFromMenu = () => { const next = window.prompt('Rename session', title); if (next?.trim()) renameSession(contextMenu.id, next); setContextMenu(null); };
                const deleteFromMenu = () => { if (window.confirm(`Delete “${title}” permanently?`)) deleteSession(contextMenu.id); setContextMenu(null); };
                return <div role="menu" aria-label={`Actions for ${title}`} className="fixed z-[400] min-w-44 rounded-lg border border-ws-ink/15 bg-[var(--ws-242424)] p-1.5 shadow-2xl" style={{ left: contextMenu.x, top: contextMenu.y }} onPointerDown={(event) => event.stopPropagation()}>
                  <button type="button" role="menuitem" className="block w-full rounded px-2 py-1.5 text-left text-[12px] hover:bg-ws-ink/10" onClick={renameFromMenu}><Pencil className="mr-2 inline size-3" />Rename</button>
                  {sessionIds.includes(contextMenu.id) && <button type="button" role="menuitem" disabled={Boolean(useAgentDock.getState().running[contextMenu.id])} className="block w-full rounded px-2 py-1.5 text-left text-[12px] hover:bg-ws-ink/10 disabled:opacity-40" onClick={closeFromMenu}><X className="mr-2 inline size-3" />Close tab</button>}
                  <button type="button" role="menuitem" className="block w-full rounded px-2 py-1.5 text-left text-[12px] text-[var(--ws-ffb4ab)] hover:bg-ws-ink/10" onClick={deleteFromMenu}><Trash2 className="mr-2 inline size-3" />Delete permanently</button>
                </div>;
              })()}
              {historyOpen && <div role="dialog" aria-label="Session history" className="absolute right-0 top-full z-[250] w-80 max-w-[calc(100vw-1rem)] rounded-b-lg border border-ws-ink/10 bg-[var(--ws-242424)] p-2 shadow-2xl">
                <div className="mb-1 flex items-center justify-between px-1"><span className="text-[11px] font-medium uppercase tracking-wide text-[var(--ws-8a8a8a)]">All sessions</span><button type="button" aria-label="Close session history" onClick={() => setHistoryOpen(false)}><X className="size-3" /></button></div>
                {historySessionIds.length ? <ul className="max-h-64 space-y-1 overflow-y-auto">{historySessionIds.map((id) => {
                  const stored = sessionMap[id]; const firstPrompt = stored?.messages.find((message) => message.role === 'user')?.text.trim().replace(/\s+/g, ' '); const title = firstPrompt ? sessionTitleForPrompt(stored?.title, firstPrompt, stored?.titleSource === 'manual') : stored?.title || 'New Agent';
                  const isOpen = openSessionIds.includes(id);
                  const isActive = activeSessionId === id;
                  return <li key={id} className="flex items-center gap-1 rounded px-1 py-1 hover:bg-ws-ink/[0.06]"><button type="button" className="min-w-0 flex-1 truncate text-left text-[12px]" title={title} aria-label={`${isActive ? 'Active' : isOpen ? 'Open' : 'Closed'} session ${title}`} onClick={() => { if (isOpen) selectSession(id); else reopenSession(id); setHistoryOpen(false); }}>{title}</button><span className="text-[10px] text-[var(--ws-6e6e6e)]">{isActive ? 'Active' : isOpen ? 'Open' : 'Closed'}</span><button type="button" aria-label={`Rename session ${title}`} title="Rename" onClick={() => { const next = window.prompt('Rename session', title); if (next?.trim()) renameSession(id, next); }}><Pencil className="size-3" /></button><button type="button" aria-label={`Delete session ${title}`} title="Delete permanently" disabled={Boolean(useAgentDock.getState().running[id])} onClick={() => { if (window.confirm(`Delete “${title}” permanently?`)) deleteSession(id); }}><Trash2 className="size-3 text-[var(--ws-ffb4ab)]" /></button></li>;
                })}</ul> : <p className="px-1 py-3 text-[12px] text-[var(--ws-8a8a8a)]">No sessions.</p>}
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-ws-ink/10 px-1 pt-2"><p className="text-[10px] text-[var(--ws-6e6e6e)]">Open and closed conversations appear here.</p><button type="button" className="shrink-0 rounded px-1.5 py-1 text-[10px] text-[var(--ws-ffb4ab)] hover:bg-ws-ink/10 disabled:opacity-40" disabled={anySessionRunning} onClick={() => { if (!window.confirm('Clear every session and conversation permanently?')) return; if (!clearAllSessions()) return; useWorkspaceStore.getState().clearChatHistory(); setHistoryOpen(false); }}>Clear all</button></div>
              </div>}
            </div>
            <div className="space-y-2 border-b border-ws-ink/[0.06] bg-[var(--ws-1c1c1c)] px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5">
                <label className="sr-only" htmlFor="agent-provider">Provider</label>
                <select id="agent-provider" className="h-7 min-w-0 flex-1 rounded-md border border-ws-ink/10 bg-[var(--ws-2a2a2a)] px-1.5 text-[12px] text-[var(--ws-c8c8c8)] outline-none" value={chosenId} disabled={running}
                  onChange={(event) => setProvider(event.target.value)}>
                  {all.map((provider) => <option key={provider.Id} value={String(provider.Id)}>{getField(provider as unknown as Record<string, unknown>, 'name', 'Name') || 'Provider'}</option>)}
                </select>
                <label className="sr-only" htmlFor="agent-model">Model</label>
                {availableModels.length ? <select id="agent-model" aria-label="Model" className="h-7 w-32 min-w-0 rounded-md border border-ws-ink/10 bg-[var(--ws-2a2a2a)] px-1.5 font-mono text-[12px] text-[var(--ws-c8c8c8)] outline-none" value={effectiveModel} disabled={running}
                  onChange={(event) => setModel(event.target.value)}>
                  {effectiveModel && !availableModels.some((item) => item.id === effectiveModel) && <option value={effectiveModel}>{effectiveModel}</option>}
                  {availableModels.map((item) => <option key={item.id} value={item.id}>{item.name && item.name !== item.id ? `${item.name} (${item.id})` : item.id}</option>)}
                </select> : <input id="agent-model" aria-label="Model ID" className="h-7 w-32 min-w-0 rounded-md border border-ws-ink/10 bg-[var(--ws-2a2a2a)] px-1.5 font-mono text-[12px] text-[var(--ws-c8c8c8)] outline-none" value={effectiveModel} placeholder={providerModels.isError ? 'Models unavailable' : 'Loading models…'} disabled={running}
                  onChange={(event) => setModel(event.target.value)} />}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <CapabilityBadges providerId={chosenId} model={effectiveModel} />
                <ReasoningPicker providerId={chosenId} view={capabilities.view} disabled={running} className="ml-auto" />
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <div role="radiogroup" aria-label="Agent mode" className="flex shrink-0 rounded-md bg-[var(--ws-2a2a2a)] p-0.5">
                  {modes.map((mode) => (
                    <button key={mode.id} type="button" role="radio" aria-checked={chatMode === mode.id} title={mode.hint} disabled={running}
                      className="rounded px-2 py-0.5 text-[var(--ws-8a8a8a)] aria-checked:bg-[var(--ws-1c1c1c)] aria-checked:text-[var(--ws-f3f3f3)]" onClick={() => setChatMode(mode.id)}>{mode.label}</button>
                  ))}
                </div>
                <label className="ml-auto flex min-w-0 items-center gap-1 text-[var(--ws-8a8a8a)]" title="Shared with Code Workspace. Destructive actions always ask.">
                  <input type="checkbox" className="shrink-0" checked={approvalMode === 'manual'} disabled={running} onChange={(event) => setApprovalMode(event.target.checked ? 'manual' : 'auto')} />
                  <span className="truncate">Ask before changes</span>
                </label>
              </div>
            </div>
            <ol ref={list} data-agent-conversation-scroll aria-label="Agent conversation" aria-live="polite" className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-[var(--ws-1c1c1c)] px-4 py-4">
              {!messages.length && (
                <li className="rounded-xl border border-ws-ink/10 bg-[var(--ws-181818)] p-3 text-[13px] leading-5 text-[var(--ws-8a8a8a)]">
                  Ask the agent to work in {workbench.label}. It sees {toolCount ? 'what you have open and uses this workbench’s tools' : 'this page'}; reads run directly, changes follow your approval setting, and destructive actions always ask.
                </li>
              )}
              {messages.map((message) => <Message key={message.id} message={message} sessionKey={activeSessionId} actions={actionsByMessage.get(message.id) ?? EMPTY_ACTIONS} />)}
              {handoffWaitIssue && <li role="alert" data-agent-handoff-issue className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-[13px] leading-5 text-amber-100">{handoffWaitIssue}</li>}
            </ol>
            <form onSubmit={submit} className="border-t border-ws-ink/[0.06] bg-[var(--ws-181818)] p-3" {...attachmentInputHandlers(draft)}>
              <AttachmentList draft={draft} gate={{ ...gate, onConsent: () => setMediaConsent(chosenId, true) }} />
              <label htmlFor="agent-input" className="sr-only">Message the agent</label>
              <textarea id="agent-input" rows={3} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown}
                placeholder={`Ask the ${workbench.label} agent…`} className="w-full resize-none rounded-xl border border-ws-ink/10 bg-[var(--ws-1e1e1e)] px-3 py-2 text-[13px] leading-5 text-[var(--ws-f2f2f2)] outline-none placeholder:text-[var(--ws-6e6e6e)] focus:border-[var(--ws-4c8dff)]" />
              <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
                <AttachmentButtons draft={draft} label={workbench.label} disabled={running} className="text-[var(--ws-bdbdbd)]" />
                <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--ws-6e6e6e)]" title="Enter to send · Shift+Enter for a new line · paste or drop images">Enter to send · paste or drop images</span>
                {running
                  ? <button type="button" aria-label={stopReadySession === activeSessionId ? 'Stop agent' : 'Starting agent'} title={stopReadySession === activeSessionId ? 'Stop generation' : 'Starting…'} disabled={stopReadySession !== activeSessionId} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 text-[12px] font-medium text-rose-200 enabled:hover:bg-rose-500/20 disabled:cursor-wait disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400" onClick={() => { if (stopReadySession === activeSessionId) stopAgent(activeSessionId); }}>{stopReadySession === activeSessionId ? <><Square className="size-3 fill-current" />Stop</> : <><LoaderCircle className="size-3 animate-spin" />Starting…</>}</button>
                  : <button type="submit" className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--ws-3b6cff)] px-2.5 text-[12px] font-medium text-white hover:bg-[var(--ws-4c8dff)] disabled:cursor-not-allowed disabled:opacity-40" disabled={(!input.trim() && !draft.attachments.length) || !gate.ok || draft.busy} title={!input.trim() && !draft.attachments.length ? 'Write a message first' : undefined}><Send className="size-3" />Send</button>}
              </div>
            </form>
          </>
        )}
    </aside>
  );
}

/** The agent dock: mounted once in the app layout, keyed by the current workbench. Collapsed, it takes no room. */
export function AgentDock() {
  useEffect(() => { removeLegacyCanvasCaptures(); }, []);
  const pathname = usePathname();
  const workbench = workbenchFor(pathname);
  const open = useAgentDock((state) => state.open);
  const setOpen = useAgentDock((state) => state.setOpen);
  const maximized = useAgentDock((state) => state.maximized);
  const [maximizeTarget, setMaximizeTarget] = useState<{ target: HTMLElement; selector: string } | null>(null);
  const running = useAgentDock((state) => Boolean(state.running[state.activeSessionId]));
  const awaiting = useAgentDock((state) => Boolean(workbench && (state.sessions[state.activeSessionId]?.actions ?? []).some((action) => action.status === 'awaiting')));
  // The dock reads saved sessions from this window's storage, so it renders only after hydration on the client.
  const ready = useSyncExternalStore(noSubscription, clientSnapshot, serverSnapshot);
  const maximizeSelector = pathname === '/workspace' || pathname.startsWith('/workspace/')
    ? '[data-vscode-editor-region]'
    : '[data-app-main]';
  useEffect(() => {
    if (!open || !maximized) return;
    const locate = () => {
      const target = document.querySelector<HTMLElement>(maximizeSelector);
      if (target) {
        setMaximizeTarget({ target, selector: maximizeSelector });
        return true;
      }
      return false;
    };
    if (locate()) return;
    // Route content may mount after the persistent dock. Observe that mount instead of
    // polling forever when a route has no editor region (for example, an empty workspace).
    const observer = new MutationObserver(() => {
      if (locate()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [open, maximized, maximizeSelector]);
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
  return (
    <>
      {/* Global tools are registered once and are available from every AgentDock host, including Workspace. */}
      <GlobalAgent />
      {(!workbench || !ready) ? null : <>
      {workbench.id === 'docker' && <DockerAgent />}
      {workbench.id === 'tasks' && <TasksAgent />}
      {workbench.id === 'schedule' && <ScheduleAgent />}
      {workbench.id === 'database' && <DatabaseAgent />}
      {workbench.id === 'vps' && <VpsAgent />}
      {workbench.id === 'projects' && <ProjectsAgent />}
      {workbench.id === 'planner' && <PlannerAgent />}
      {(workbench.id === 'settings' || workbench.id === 'setup') && <SetupAgent />}
      {open ? (maximized && maximizeTarget?.selector === maximizeSelector && maximizeTarget.target.isConnected
        ? createPortal(<DockPanel workbench={workbench} />, maximizeTarget.target)
        : <DockPanel workbench={workbench} />) : (
        // Collapsed, the launcher is a narrow strip in the shell's row beside the workbench: it takes its own 28 px and
        // never floats over editor controls (a floating button covered inspector buttons at the bottom right).
        <button type="button" aria-label={`Open AI agent for ${workbench.label}`} title={`AI agent secondary side bar (${isMac() ? '⌘⇧J' : 'Ctrl+Shift+J'})${awaiting ? ' · needs you' : running ? ' · working' : ''}`} data-vscode-secondary-sidebar-launcher data-agent-launcher
          className="flex w-7 shrink-0 flex-col items-center gap-2 border-l border-border bg-card/60 pt-3 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => setOpen(true)}>
          {running ? <LoaderCircle className="size-3.5 animate-spin" /> : awaiting ? <OctagonX className="size-3.5 text-amber-700 dark:text-amber-300" /> : <Bot className="size-3.5" />}
          <span className="[writing-mode:vertical-rl]">Agent{awaiting ? ' · needs you' : running ? ' · working' : ''}</span>
        </button>
      )}
      </>}
    </>
  );
}
