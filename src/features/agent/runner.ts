'use client';

import {
  decideToolPermission, formatToolResult, MAX_AGENT_ITERATIONS, stringifyOutput, toolCatalog, validateToolInput,
  type AgentChatMode, type ApprovalMode, type AgentWireMessage,
} from '@/lib/agent-tools';
import { needsPermission, sendable, withhold, type KeptMessage } from '@/lib/agent-history';
import { withoutUnreadableHistory, type AcceptedKinds, type ChatAttachment } from '@/lib/ai/attachments';
import type { ReasoningRequest } from '@/lib/ai/reasoning';
import { deriveSessionTitle } from '@/lib/agent-session-title';
import { useAgentRegistry, type AgentTool, type WorkbenchAgent } from './registry';
import { approvals, undoHandlers, useAgentDock, type ActionEntry } from './store';

type TurnEvent =
  | { event: 'model'; data: { provider: string; model: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'reasoning'; data: { text: string } }
  | { event: 'turn'; data: { text: string; raw: string; toolCalls: { name: string; args: Record<string, unknown> }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } | null } }
  | { event: 'error'; data: { message: string } };

export async function* readEvents<Event extends { event: string; data: unknown } = TurnEvent>(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split('\n\n');
      buffer = done ? '' : blocks.pop() ?? '';
      for (const block of blocks) {
        const event = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (event && data) {
          try { yield { event, data: JSON.parse(data) } as Event; } catch { /* A malformed event is skipped. */ }
        }
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

const controllers = new Map<string, AbortController>();

export function stopAgent(workbench: string) {
  controllers.get(workbench)?.abort(new DOMException('Stopped by the user.', 'AbortError'));
}

export function decideApproval(actionId: string, allow: boolean) {
  const decide = approvals.get(actionId);
  if (!decide) return false;
  approvals.delete(actionId);
  decide(allow);
  return true;
}

export async function undoAction(workbench: string, actionId: string) {
  const handler = undoHandlers.get(actionId);
  if (!handler) return;
  const store = useAgentDock.getState();
  try {
    const message = await handler();
    undoHandlers.delete(actionId);
    store.update(workbench, (session) => ({
      ...session,
      actions: session.actions.map((action) => action.id === actionId ? { ...action, status: 'undone', output: `${action.output ?? ''}\nUndone: ${message}`.trim(), undoLabel: undefined } : action),
    }));
  } catch (error) {
    store.update(workbench, (session) => ({
      ...session,
      actions: session.actions.map((action) => action.id === actionId ? { ...action, reason: `Undo failed: ${error instanceof Error ? error.message : String(error)}` } : action),
    }));
  }
}

function waitForApproval(actionId: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve, reject) => {
    const abort = () => { approvals.delete(actionId); reject(signal.reason); };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    approvals.set(actionId, (allow) => { signal.removeEventListener('abort', abort); resolve(allow); });
  });
}

type RunOptions = {
  workbenchId: string;
  label: string;
  prompt: string;
  providerId: string;
  model: string;
  chatMode: AgentChatMode;
  approvalMode: ApprovalMode;
  /** Files, images and screenshots the user attached to this prompt. */
  attachments?: ChatAttachment[];
  /** The reasoning setting saved for this provider and model. */
  reasoning?: ReasoningRequest;
  /** What the chosen model reads; earlier attachments it cannot read are left out of the history. */
  accepts?: AcceptedKinds;
  /** Set by an unattended task run (src/features/task-runs): its own session, limits and approval handling. */
  unattended?: UnattendedOptions;
};

export type UnattendedOptions = {
  /** Session the conversation is kept under, so it does not mix with the user's own chat in that workbench. */
  sessionId: string;
  signal: AbortSignal;
  maxSteps: number;
  allowTool: (tool: AgentTool) => boolean;
  /** The one call the user allowed while the task was set aside. */
  granted?: { tool: string; input: string };
  onStep: (usage: { tokens: number; estimated: boolean }) => void;
  onAction: (action: { tool: string; input: string; ok: boolean; output: string }) => void;
  onActivity: (text: string) => void;
};
export type AgentRunResult = { status: 'done' | 'error' | 'stopped'; text: string; error?: string }
  | { status: 'deferred'; text: string; approval: { tool: string; preview: string; input: string } };

/**
 * The conversation as sent to the provider. Attachments whose bytes were not kept (after a reload) are replaced by a
 * note, so the model is told something is missing instead of the request failing validation.
 */
export function wireForSend(wire: AgentWireMessage[]): AgentWireMessage[] {
  return wire.map((message) => {
    if (!message.attachments?.length) return message;
    const kept = message.attachments.filter((item) => item.data || item.text !== undefined);
    const lost = message.attachments.filter((item) => !item.data && item.text === undefined);
    return {
      ...message,
      content: lost.length ? `${message.content}\n\n[Attachments not kept after a reload: ${lost.map((item) => item.name).join(', ')}]` : message.content,
      ...(kept.length ? { attachments: kept } : { attachments: undefined }),
    };
  });
}

/**
 * Run one user request: model turns and tool calls alternate until the model answers without tools,
 * the iteration limit is reached, the user stops it, or an error occurs. Every call lands in the action history.
 */
export async function runAgent({ workbenchId, label, prompt, providerId, model, chatMode, approvalMode, attachments, reasoning, accepts = { image: true, document: true }, unattended }: RunOptions): Promise<AgentRunResult | undefined> {
  const store = useAgentDock.getState();
  const sessionKey = unattended?.sessionId ?? store.activeSessionId;
  if (store.running[sessionKey]) return;
  const controller = new AbortController();
  controllers.set(sessionKey, controller);
  const signal = unattended ? AbortSignal.any([controller.signal, unattended.signal]) : controller.signal;
  const messageId = crypto.randomUUID();
  const patchMessage = (change: Partial<{ text: string; status: 'running' | 'done' | 'error' | 'stopped'; error: string; model: string; reasoning: string }>) =>
    useAgentDock.getState().update(sessionKey, (session) => ({
      ...session, messages: session.messages.map((message) => message.id === messageId ? { ...message, ...change } : message),
    }));
  const patchAction = (id: string, change: Partial<ActionEntry>) =>
    useAgentDock.getState().update(sessionKey, (session) => ({
      ...session, actions: session.actions.map((action) => action.id === id ? { ...action, ...change } : action),
    }));
  const sharing = () => useAgentRegistry.getState().workbenches[workbenchId]?.sharing;
  const pushWire = (message: KeptMessage) => useAgentDock.getState().update(sessionKey, (session) => ({ ...session, wire: [...session.wire, message] }));
  /** Keep a reply or tool results, noting whether they may describe content the workbench asks about. */
  const pushReply = (message: AgentWireMessage) => pushWire({ ...message, private: sharing()?.allowed(providerId) ?? false });

  store.setRunning(sessionKey, true);
  useAgentDock.setState((state) => ({ sendingTo: { ...state.sendingTo, [workbenchId]: providerId } }));
  store.update(sessionKey, (session) => ({
    ...session,
    title: session.title ?? deriveSessionTitle(prompt),
    messages: [...session.messages, {
      id: crypto.randomUUID(), role: 'user', text: prompt,
      ...(attachments?.length ? { attachments: attachments.map((item) => ({ id: item.id, kind: item.kind, name: item.name, mimeType: item.mimeType, size: item.size, source: item.source, ...(item.kind === 'image' && item.size < 400_000 ? { preview: `data:${item.mimeType};base64,${item.data}` } : {}) })) } : {}),
    }, { id: messageId, role: 'assistant', text: '', status: 'running' }],
  }));
  const earlier = useAgentDock.getState().session(sessionKey).wire.length;
  pushWire({ role: 'user', content: prompt, private: Boolean(attachments?.length) && Boolean(sharing()), ...(attachments?.length ? { attachments } : {}) });

  let shown = '';
  const maxSteps = unattended ? Math.min(unattended.maxSteps, 50) : MAX_AGENT_ITERATIONS;
  let granted = unattended?.granted;
  try {
    // The chat may have been held with another provider. What it says about the workbench's content is sent on only
    // with permission; otherwise this provider starts from the new message.
    const past = useAgentDock.getState().session(sessionKey).wire.slice(0, earlier);
    const rule = sharing();
    if (rule ? !rule.allowed(providerId) && needsPermission(past, providerId) : past.some((message) => message.private)) {
      const allowed = Boolean(rule) && !unattended && await rule!.ask(signal, providerId);
      if (!allowed) useAgentDock.getState().update(sessionKey, (session) => ({ ...session, wire: withhold(session.wire, session.wire.length - 1, providerId) }));
    }
    for (let iteration = 0; iteration < maxSteps; iteration++) {
      signal.throwIfAborted();
      const registered = useAgentRegistry.getState().workbenches;
      const agent: WorkbenchAgent | undefined = registered[workbenchId];
      if (unattended && !agent) throw new Error(`${label} was closed while the task was running.`);
      const shared = workbenchId === 'global' || unattended
        ? []
        : (registered.global?.tools() ?? []);
      const own: AgentTool[] = (agent?.tools() ?? []).filter((tool) => !unattended || unattended.allowTool(tool));
      const tools: AgentTool[] = [...own, ...shared.filter((tool) => !own.some((item) => item.name === tool.name))];
      let context: unknown = null;
      try { context = agent ? agent.context(providerId) : { note: `The ${label} page has no workbench tools yet. Use app_open_workbench to move to one that does.` }; } catch (error) { context = { error: error instanceof Error ? error.message : 'Context unavailable.' }; }
      const response = await fetch('/api/ai/agent', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId, model: model || undefined, chatMode, approvalMode, workbench: agent?.label ?? label,
          context, tools: toolCatalog(tools), messages: withoutUnreadableHistory(wireForSend(sendable(useAgentDock.getState().session(sessionKey).wire, providerId, sharing()?.allowed(providerId) ?? false)), accepts),
          ...(reasoning && (reasoning.mode !== 'default' || reasoning.format) ? { reasoning } : {}),
        }),
      });
      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(detail.error || `The agent request failed (${response.status}).`);
      }
      let turn: Extract<TurnEvent, { event: 'turn' }>['data'] | undefined;
      const base = shown ? `${shown}\n\n` : '';
      let streamed = '';
      let thought = useAgentDock.getState().session(sessionKey).messages.find((message) => message.id === messageId)?.reasoning ?? '';
      for await (const item of readEvents(response.body)) {
        if (item.event === 'model') patchMessage({ model: `${item.data.provider} · ${item.data.model}` });
        else if (item.event === 'delta') { streamed += item.data.text; patchMessage({ text: base + streamed }); }
        else if (item.event === 'reasoning') { thought += item.data.text; patchMessage({ reasoning: thought.slice(-20_000) }); }
        else if (item.event === 'error') throw new Error(item.data.message);
        else if (item.event === 'turn') turn = item.data;
      }
      signal.throwIfAborted();
      if (!turn) throw new Error('The provider stream ended without a reply.');
      if (unattended) {
        const reported = (turn.usage?.prompt_tokens ?? 0) + (turn.usage?.completion_tokens ?? 0);
        const sent = useAgentDock.getState().session(sessionKey).wire.reduce((sum, message) => sum + message.content.length, 0);
        unattended.onStep({ tokens: reported || Math.ceil((sent + turn.raw.length) / 4), estimated: !reported });
      }
      shown = [shown, turn.text].filter(Boolean).join('\n\n');
      patchMessage({ text: shown });
      pushReply({ role: 'assistant', content: turn.raw || '(no reply)' });
      if (!turn.toolCalls.length) break;

      const results: string[] = [];
      let handoffRequested = false;
      for (const call of turn.toolCalls) {
        signal.throwIfAborted();
        const tool = tools.find((candidate) => candidate.name === call.name);
        const id = crypto.randomUUID();
        const started = performance.now();
        const entry: ActionEntry = {
          id, messageId, tool: call.name, risk: tool?.risk ?? 'read', input: call.args, status: 'running', startedAt: new Date().toISOString(),
        };
        useAgentDock.getState().update(sessionKey, (session) => ({ ...session, actions: [...session.actions, entry] }));
        const finish = (status: ActionEntry['status'], output: string, extra: Partial<ActionEntry> = {}) => {
          patchAction(id, { status, output, durationMs: Math.round(performance.now() - started), ...extra });
          unattended?.onAction({ tool: call.name, input: JSON.stringify(call.args), ok: status === 'done', output });
          results.push(formatToolResult(call.name, status === 'done' ? output : `${status.toUpperCase()}: ${output}`, status !== 'done'));
        };
        if (!tool) { finish('error', `Unknown tool ${call.name}. Available here: ${tools.map((item) => item.name).join(', ') || 'none'}.`); continue; }
        const validation = validateToolInput(tool, call.args);
        if (!validation.ok) { finish('error', validation.error); continue; }
        const decision = decideToolPermission(tool.risk, chatMode, approvalMode);
        if (decision.action === 'block') { finish('blocked', decision.reason, { reason: decision.reason }); continue; }
        let permission: ActionEntry['permission'] = 'direct';
        const callInput = JSON.stringify(call.args);
        if (decision.action === 'approve' && granted && granted.tool === call.name && granted.input === callInput) {
          // Allowed while the task was set aside: exactly this call, once.
          granted = undefined;
          permission = 'allowed';
        } else if (decision.action === 'approve') {
          let preview = '';
          try { preview = tool.preview?.(validation.value) ?? ''; } catch { preview = ''; }
          if (unattended) {
            // Nobody may be watching: nothing runs, and the task is set aside so other tasks can go on.
            patchAction(id, { status: 'cancelled', reason: 'Set aside until you decide.', preview });
            patchMessage({ status: 'stopped', text: shown });
            pushReply({ role: 'user', content: [...results, formatToolResult(call.name, 'Not run yet: waiting for the user to allow it.', true)].join('\n\n') });
            return { status: 'deferred', text: shown, approval: { tool: call.name, preview: preview || call.name, input: callInput } };
          }
          patchAction(id, { status: 'awaiting', reason: decision.reason, preview });
          const allowed = await waitForApproval(id, signal);
          if (!allowed) { finish('denied', 'The user denied this action. Do not retry it.', { reason: 'Denied by you.' }); continue; }
          permission = 'allowed';
          patchAction(id, { status: 'running' });
        }
        unattended?.onActivity(call.name.replace(/_/g, ' '));
        try {
          const outcome = await tool.run(validation.value, { signal, providerId });
          signal.throwIfAborted();
          if (outcome.undo) undoHandlers.set(id, outcome.undo.run);
          finish(outcome.isError ? 'error' : 'done', stringifyOutput(outcome.output), { permission, undoLabel: outcome.undo?.label });
          if (call.name === 'app_open_workbench' && !outcome.isError) handoffRequested = true;
        } catch (error) {
          if (signal.aborted) throw error;
          finish('error', error instanceof Error ? error.message : String(error), { permission });
        }
      }
      pushReply({ role: 'user', content: results.join('\n\n') });
      if (handoffRequested) {
        patchMessage({ status: 'done', text: shown || 'Continuing in the requested workbench.' });
        return { status: 'done', text: shown };
      }
      if (iteration === maxSteps - 1) {
        shown = `${shown}\n\nStopped after ${maxSteps} steps. Send another message to continue.`.trim();
        patchMessage({ text: shown });
      }
    }
    patchMessage({ status: 'done', text: shown || 'Done.' });
    return { status: 'done', text: shown };
  } catch (error) {
    if (signal.aborted) {
      patchMessage({ status: 'stopped', text: shown || 'Stopped.' });
      useAgentDock.getState().update(sessionKey, (session) => ({
        ...session,
        actions: session.actions.map((action) => action.messageId === messageId && (action.status === 'running' || action.status === 'awaiting') ? { ...action, status: 'cancelled', reason: 'Stopped by you.' } : action),
      }));
      pushWire({ role: 'user', content: 'The user stopped the previous request.', private: false });
      return { status: 'stopped', text: shown };
    }
    const message = error instanceof Error ? error.message : String(error);
    patchMessage({ status: 'error', error: message, text: shown });
    return { status: 'error', text: shown, error: message };
  } finally {
    controllers.delete(sessionKey);
    useAgentDock.getState().setRunning(sessionKey, false);
  }
}
