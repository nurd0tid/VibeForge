import type { KeptMessage } from '@/lib/agent-history';
import type { AgentStep, AiMessage, ChatSession } from '@/stores/workspace.store';
import type { ActionEntry, AgentSession, DockMessage } from './store';
import { isPlaceholderSessionTitle, sessionTitleForPrompt } from '../../lib/agent-session-title.ts';

function stableId(sessionId: string, index: number) {
  return `${sessionId}:message:${index}`;
}

function asArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function actionStatus(step: AgentStep): ActionEntry['status'] {
  if (step.skipped) return 'blocked';
  if (step.isError) return 'error';
  return 'done';
}

/** Convert the legacy Workspace transcript into the shared AgentDock session format. */
export function workspaceSessionToDock(session: ChatSession): AgentSession {
  const firstUser = session.messages.find((message) => message.role === 'user');
  const title = firstUser && isPlaceholderSessionTitle(session.title) ? sessionTitleForPrompt(session.title, firstUser.content) : session.title;
  const attachmentsForDock = (message: AiMessage) => message.attachments?.map((attachment) => ({
    id: attachment.id,
    kind: attachment.kind,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    source: attachment.source ?? 'upload' as const,
    ...(attachment.thumbnail ? { preview: attachment.thumbnail } : {}),
  }));
  const messages: DockMessage[] = session.messages.map((message, index) => ({
    id: message.id ?? stableId(session.id, index),
    role: message.role === 'user' ? 'user' : 'assistant',
    text: message.content ?? '',
    status: message.status === 'running' ? 'running' : message.status === 'stopped' ? 'stopped' : message.status === 'failed' ? 'error' : 'done',
    model: message.model,
    handoff: message.handoff,
    ...(message.attachments?.length ? { attachments: attachmentsForDock(message) } : {}),
  }));
  const actions: ActionEntry[] = [];
  for (const [messageIndex, message] of session.messages.entries()) {
    const messageId = messages[messageIndex].id;
    for (const [stepIndex, step] of (message.steps ?? []).entries()) {
      if (step.type !== 'tool_call' || !step.toolName) continue;
      const result = (message.steps ?? []).slice(stepIndex + 1).find((candidate) => candidate.type === 'tool_result' && candidate.toolId === step.toolId);
      actions.push({
        id: `${messageId}:action:${stepIndex}`,
        messageId,
        tool: step.toolName,
        risk: step.needsApproval ? 'write' : 'read',
        input: step.toolArgs ?? {},
        status: result?.isError ? 'error' : actionStatus(step),
        output: result?.toolOutput,
        startedAt: message.startedAt ?? new Date(0).toISOString(),
      });
    }
  }
  const wire: KeptMessage[] = session.messages
    .filter((message): message is AiMessage & { role: 'user' | 'assistant' } => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({
      role: message.role,
      content: message.content ?? '',
      ...(message.attachments?.length ? { attachments: attachmentsForDock(message)?.map(({ preview: _preview, ...attachment }) => attachment) } : {}),
    }));
  return { messages, actions, wire, title, ...(firstUser && isPlaceholderSessionTitle(session.title) ? { titleSource: 'auto' as const } : {}) };
}

/**
 * Workspace keeps a legacy transcript mirror that can hydrate after AgentDock.
 * AgentDock is the canonical store; the legacy transcript cannot represent the
 * full provider wire history, so any populated shared session must win over it.
 */
export function mergeWorkspaceSessionIntoDock(existing: AgentSession | undefined, incoming: AgentSession): AgentSession {
  if (!existing) return incoming;
  const hasSharedHistory = existing.messages.some((message) => message.text.trim()) || existing.wire.length > 0 || existing.actions.length > 0;
  return hasSharedHistory ? existing : incoming;
}

/** Convert a shared AgentDock session back into the rich Workspace transcript. */
export function dockSessionToWorkspace(id: string, session: AgentSession, previous?: ChatSession): ChatSession {
  const messages: AiMessage[] = session.messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.text,
    status: message.status === 'running' ? 'running' : message.status === 'stopped' ? 'stopped' : message.status === 'error' ? 'failed' : 'completed',
    model: message.model,
    handoff: message.handoff,
    steps: session.actions.filter((action) => action.messageId === message.id).flatMap((action) => [
      { type: 'tool_call' as const, toolId: action.id, toolName: action.tool, toolArgs: asArgs(action.input), needsApproval: action.risk !== 'read' },
      { type: 'tool_result' as const, toolId: action.id, toolName: action.tool, toolOutput: action.output, isError: action.status === 'error' },
    ]),
  }));
  const firstUser = messages.find((message) => message.role === 'user');
  const title = firstUser ? sessionTitleForPrompt(session.title, firstUser.content, session.titleSource === 'manual') : session.title;
  return {
    id,
    title: title || previous?.title || 'New Agent',
    messages,
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    planDraft: previous?.planDraft,
  };
}

export function workspaceTranscriptToDock(messages: AiMessage[], id: string): AgentSession {
  return workspaceSessionToDock({ id, title: '', messages, createdAt: new Date().toISOString() });
}
