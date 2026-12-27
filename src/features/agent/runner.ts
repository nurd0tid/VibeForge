'use client';

import {
  decideToolPermission, formatToolResult, mergeWorkbenchContext, stringifyOutput, toolCatalog, validateToolInput,
  type AgentChatMode, type ApprovalMode, type AgentWireMessage,
} from '@/lib/agent-tools';
import { needsPermission, sendable, shareWith, withholdPrivate, type KeptMessage } from '@/lib/agent-history';
import { isLegacyAutomaticCanvasCapture, type ChatAttachment } from '@/lib/ai/attachments';
import type { ReasoningRequest } from '@/lib/ai/reasoning';
import { sessionTitleForPrompt } from '@/lib/agent-session-title';
import { assistantTurnWireContent } from '@/lib/agent-turn';
import { persistAttachmentPayloads, restoreAttachmentPayloads } from '@/lib/ai/attachment-payload-store';
import { getActiveDesignContext, getActiveDesignTools } from './design-export-bridge';
import { useAgentRegistry, type AgentTool, type WorkbenchAgent } from './registry';
import { approvals, undoHandlers, useAgentDock, type ActionEntry } from './store';

type TurnEvent =
  | { event: 'model'; data: { provider: string; model: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'reasoning'; data: { text: string } }
  | { event: 'context'; data: { text: string } }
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
  /** Internal continuation context from a workbench route change; never added as a user-authored message. */
  handoff?: { from: string; to: string; instruction?: string; sessionId?: string };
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
    const legacyCapture = message.attachments.filter(isLegacyAutomaticCanvasCapture);
    const remaining = message.attachments.filter((item) => !isLegacyAutomaticCanvasCapture(item));
    const kept = remaining.filter((item) => item.data || item.text !== undefined);
    const lost = remaining.filter((item) => !item.data && item.text === undefined);
    const note = [legacyCapture.length ? '[A canvas screenshot attached automatically by an older VibeForge build was omitted.]' : '', lost.length ? `[Attachments not kept after a reload: ${lost.map((item) => item.name).join(', ')}]` : ''].filter(Boolean).join('\n\n');
    return {
      ...message,
      content: note ? `${message.content}\n\n${note}` : message.content,
      ...(kept.length ? { attachments: kept } : { attachments: undefined }),
    };
  });
}

/**
 * Run one user request: model turns and tool calls alternate until the model answers without tools,
 * the iteration limit is reached, the user stops it, or an error occurs. Every call lands in the action history.
 */
export async function runAgent({ workbenchId, label, prompt, providerId, model, chatMode, approvalMode, attachments, reasoning, handoff, unattended }: RunOptions): Promise<AgentRunResult | undefined> {
  const store = useAgentDock.getState();
  const sessionKey = unattended?.sessionId ?? handoff?.sessionId ?? store.activeSessionId;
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
  const pushWire = (message: KeptMessage) => useAgentDock.getState().update(sessionKey, (session) => ({
    ...session,
    wire: [...session.wire, message.private && sharing()?.allowed(providerId)
      ? { ...message, sharedWith: [...new Set([...(message.sharedWith ?? []), providerId])] }
      : message],
  }));
  /** Keep a reply or tool results, noting whether they may describe content the workbench asks about. */
  const pushReply = (message: AgentWireMessage) => pushWire({ ...message, private: sharing()?.allowed(providerId) ?? false });

  store.setRunning(sessionKey, true);
  useAgentDock.setState((state) => ({ sendingTo: { ...state.sendingTo, [workbenchId]: providerId } }));
  store.update(sessionKey, (session) => ({
    ...session,
    title: sessionTitleForPrompt(
      session.title,
      session.messages.find((message) => message.role === 'user')?.text
        ?? session.wire.find((message) => message.role === 'user')?.content
        ?? (handoff ? '' : prompt),
      session.titleSource === 'manual',
    ),
    titleSource: session.titleSource === 'manual' ? 'manual' : 'auto',
    messages: [...session.messages, ...(!handoff ? [{
      id: crypto.randomUUID(), role: 'user' as const, text: prompt,
      ...(attachments?.length ? { attachments: attachments.map((item) => ({ id: item.id, kind: item.kind, name: item.name, mimeType: item.mimeType, size: item.size, source: item.source, ...(item.kind === 'image' && item.size < 400_000 ? { preview: `data:${item.mimeType};base64,${item.data}` } : {}) })) } : {}),
    }] : []), { id: messageId, role: 'assistant', text: '', status: 'running' }],
  }));
  const earlier = useAgentDock.getState().session(sessionKey).wire.length;
  if (!handoff) pushWire({ role: 'user', content: prompt, private: Boolean(attachments?.length) && Boolean(sharing()), ...(attachments?.length ? { attachments } : {}) });

  let shown = '';
  let granted = unattended?.granted;
  try {
    // Keep explicitly sent attachments available after a renderer restart. The
    // current turn still proceeds with in-memory bytes if local persistence fails.
    try { await persistAttachmentPayloads(attachments ?? []); } catch { /* The live session still owns these bytes. */ }
    // The chat may have been held with another provider. What it says about the workbench's content is sent on only
    // with permission; otherwise this provider starts from the new message.
    const past = useAgentDock.getState().session(sessionKey).wire.slice(0, earlier);
    const rule = sharing();
    if (rule?.allowed(providerId)) {
      // Persist the provider-specific approval. A later workbench handoff may not
      // have its own sharing rule, but must not erase already approved context.
      useAgentDock.getState().update(sessionKey, (session) => ({ ...session, wire: shareWith(session.wire, earlier, providerId) }));
    } else if (needsPermission(past, providerId)) {
      const allowed = Boolean(rule) && !unattended && await rule!.ask(signal, providerId);
      useAgentDock.getState().update(sessionKey, (session) => ({
        ...session,
        // Keep the user's prompt and ordinary conversation available for the
        // continuation. Withhold only protected content from this provider.
        wire: allowed ? shareWith(session.wire, earlier, providerId) : withholdPrivate(session.wire, earlier, providerId),
      }));
    }
    for (let iteration = 0; !unattended || iteration < unattended.maxSteps; iteration++) {
      signal.throwIfAborted();
      const registered = useAgentRegistry.getState().workbenches;
      const agent: WorkbenchAgent | undefined = registered[workbenchId];
      if (unattended && !agent) throw new Error(`${label} was closed while the task was running.`);
      const shared = workbenchId === 'global' || unattended
        ? []
        : (registered.global?.tools() ?? []);
      const own: AgentTool[] = (agent?.tools() ?? []).filter((tool) => !unattended || unattended.allowTool(tool));
      const crossWorkbenchDesign = workbenchId === 'design' ? [] : getActiveDesignTools();
      const available = [...own, ...shared, ...crossWorkbenchDesign];
      const tools: AgentTool[] = available.filter((tool, index) => available.findIndex((candidate) => candidate.name === tool.name) === index);
      let context: unknown = null;
      try {
        const ownContext = agent ? agent.context(providerId) : { note: `The ${label} page has no workbench tools yet. Use app_open_workbench to move to one that does.` };
        const globalContext = workbenchId !== 'global' && !unattended ? registered.global?.context(providerId) : null;
        const activeDesignContext = workbenchId === 'design' ? null : getActiveDesignContext(providerId);
        const workbenchContext = activeDesignContext
          ? mergeWorkbenchContext(activeDesignContext, ownContext)
          : ownContext;
        context = mergeWorkbenchContext(globalContext, workbenchContext);
      } catch (error) { context = { error: error instanceof Error ? error.message : 'Context unavailable.' }; }
      const current = useAgentDock.getState().session(sessionKey);
      const restoredWire = await restoreAttachmentPayloads(current.wire);
      const messages = wireForSend(sendable(
        restoredWire,
        providerId,
        sharing()?.allowed(providerId) ?? false,
        handoff ? { omitToolResultsBefore: earlier } : undefined,
      ));
      if (!messages.length) {
        throw new Error(handoff
        ? 'Riwayat sesi asal tidak tersedia, jadi percakapan belum diteruskan. Prompt dan sesi tetap tersimpan di riwayat.'
        : 'Pesan kosong tidak dapat dikirim. Tulis pesan lalu coba lagi.');
      }
      const response = await fetch('/api/ai/agent', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId, model: model || undefined, chatMode, approvalMode, workbench: agent?.label ?? label,
          handoffContinuation: Boolean(handoff),
          ...(handoff?.instruction ? { handoffContext: handoff.instruction } : {}),
          context, tools: toolCatalog(tools),
          messages,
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
      let lastStreamPublishAt = performance.now() - 80;
      let publishedText = '';
      let publishedThought = thought;
      const publishStream = (force = false) => {
        const now = performance.now();
        const nextText = base + streamed;
        if (!force && now - lastStreamPublishAt < 80 && nextText.length - publishedText.length < 192 && thought.length - publishedThought.length < 192) return;
        const change: { text?: string; reasoning?: string } = {};
        if (nextText !== publishedText) { change.text = nextText; publishedText = nextText; }
        if (thought !== publishedThought) { change.reasoning = thought; publishedThought = thought; }
        if (Object.keys(change).length) patchMessage(change);
        lastStreamPublishAt = now;
      };
      for await (const item of readEvents(response.body)) {
        if (item.event === 'model') patchMessage({ model: `${item.data.provider} · ${item.data.model}` });
        else if (item.event === 'delta') { streamed += item.data.text; publishStream(); }
        else if (item.event === 'reasoning') { thought += item.data.text; publishStream(); }
        else if (item.event === 'context') { shown = [shown, item.data.text].filter(Boolean).join('\n\n'); publishStream(true); }
        else if (item.event === 'error') throw new Error(item.data.message);
        else if (item.event === 'turn') turn = item.data;
      }
      signal.throwIfAborted();
      if (!turn) throw new Error('The provider stream ended without a reply.');
      const wireContent = assistantTurnWireContent(turn.raw, turn.toolCalls.length);
      if (unattended) {
        const reported = (turn.usage?.prompt_tokens ?? 0) + (turn.usage?.completion_tokens ?? 0);
        const sent = useAgentDock.getState().session(sessionKey).wire.reduce((sum, message) => sum + message.content.length, 0);
        unattended.onStep({ tokens: reported || Math.ceil((sent + turn.raw.length) / 4), estimated: !reported });
      }
      shown = [shown, turn.text].filter(Boolean).join('\n\n');
      patchMessage({ text: shown, ...(thought ? { reasoning: thought } : {}) });
      if (wireContent !== undefined) pushReply({ role: 'assistant', content: wireContent });
      if (!turn.toolCalls.length) break;

      const results: string[] = [];
      const toolAttachments: ChatAttachment[] = [];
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
            pushWire({ role: 'user', kind: 'tool-result', content: [...results, formatToolResult(call.name, 'Not run yet: waiting for the user to allow it.', true)].join('\n\n'), private: sharing()?.allowed(providerId) ?? false });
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
          const outcome = await tool.run(validation.value, { signal, providerId, sessionId: sessionKey });
          signal.throwIfAborted();
          const output = outcome.output;
          if (!outcome.isError && outcome.attachments?.length) {
            for (const attachment of outcome.attachments) {
              toolAttachments.push(attachment);
            }
          }
          const outputText = stringifyOutput(output);
          if (outcome.undo) undoHandlers.set(id, outcome.undo.run);
          finish(outcome.isError ? 'error' : 'done', outputText, { permission, undoLabel: outcome.undo?.label });
          if (call.name === 'app_open_workbench' && !outcome.isError && typeof outcome.output === 'object' && outcome.output !== null) {
            if ('opened' in outcome.output) {
              handoffRequested = true;
              // A route change invalidates the remaining calls from this model
              // turn. Let the destination workbench re-read its live context
              // and choose the next action instead of executing a second
              // handoff from the old workbench's tool batch.
              break;
            }
          }
        } catch (error) {
          if (signal.aborted) throw error;
          finish('error', error instanceof Error ? error.message : String(error), { permission });
        }
      }
      try { await persistAttachmentPayloads(toolAttachments); } catch { /* The live session still owns these bytes. */ }
      pushWire({ role: 'user', kind: 'tool-result', content: results.join('\n\n'), private: sharing()?.allowed(providerId) ?? false, ...(toolAttachments.length ? { attachments: toolAttachments } : {}) });
      if (handoffRequested) {
        patchMessage({ status: 'done', text: shown });
        return { status: 'done', text: shown };
      }
      if (unattended && iteration >= unattended.maxSteps - 1) {
        shown = `${shown}\n\nThis task run stopped after reaching its configured ${unattended.maxSteps}-step limit. No tools are running, and the task is incomplete.`.trim();
        patchMessage({ status: 'stopped', text: shown });
        return { status: 'stopped', text: shown };
      }
    }
    patchMessage({ status: 'done', text: shown || 'Done.' });
    return { status: 'done', text: shown };
  } catch (error) {
    if (signal.aborted) {
      patchMessage({ status: 'stopped', text: shown || 'This run was stopped. No tools are running; the task may be incomplete.' });
      useAgentDock.getState().update(sessionKey, (session) => ({
        ...session,
        actions: session.actions.map((action) => action.messageId === messageId && (action.status === 'running' || action.status === 'awaiting') ? { ...action, status: 'cancelled', reason: 'Stopped by you.' } : action),
      }));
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
