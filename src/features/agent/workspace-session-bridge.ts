import type { KeptMessage } from '@/lib/agent-history';
import type { AgentStep, AiMessage, ChatSession } from '@/stores/workspace.store';
import type { ActionEntry, AgentSession, DockMessage } from './store';
import { deriveSessionTitle } from '@/lib/agent-session-title';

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
  const messages: DockMessage[] = session.messages.map((message, index) => ({
    id: message.id ?? stableId(session.id, index),
    role: message.role === 'user' ? 'user' : 'assistant',
    text: message.content ?? '',
    status: message.status === 'running' ? 'running' : message.status === 'stopped' ? 'stopped' : message.status === 'failed' ? 'error' : 'done',
    model: message.model,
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
        output: result?.toolOutput?.slice(0, 4000),
        startedAt: message.startedAt ?? new Date(0).toISOString(),
      });
    }
  }
  const wire: KeptMessage[] = session.messages
    .filter((message): message is AiMessage & { role: 'user' | 'assistant' } => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({ role: message.role, content: message.content ?? '' }));
  return { messages, actions, wire, title: session.title };
}

/** Convert a shared AgentDock session back into the rich Workspace transcript. */
export function dockSessionToWorkspace(id: string, session: AgentSession, previous?: ChatSession): ChatSession {
  const messages: AiMessage[] = session.messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.text,
    status: message.status === 'running' ? 'running' : message.status === 'stopped' ? 'stopped' : message.status === 'error' ? 'failed' : 'completed',
    model: message.model,
    steps: session.actions.filter((action) => action.messageId === message.id).flatMap((action) => [
      { type: 'tool_call' as const, toolId: action.id, toolName: action.tool, toolArgs: asArgs(action.input), needsApproval: action.risk !== 'read' },
      { type: 'tool_result' as const, toolId: action.id, toolName: action.tool, toolOutput: action.output, isError: action.status === 'error' },
    ]),
  }));
  const firstUser = messages.find((message) => message.role === 'user');
  return {
    id,
    title: session.title || (firstUser ? deriveSessionTitle(firstUser.content) : undefined) || previous?.title || 'New Agent',
    messages,
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    planDraft: previous?.planDraft,
  };
}

export function workspaceTranscriptToDock(messages: AiMessage[], id: string): AgentSession {
  return workspaceSessionToDock({ id, title: 'Workspace', messages, createdAt: new Date().toISOString() });
}
