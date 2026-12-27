import type { AgentWireMessage } from './agent-tools.ts';

/**
 * A message as kept in a workbench's chat. `private` says whether it may hold content that the workbench asks about
 * before it leaves this computer; unset (a chat from before this was recorded) counts as yes. `withheldFrom` lists the
 * providers the user did not want it sent to.
 */
export type KeptMessage = AgentWireMessage & { private?: boolean; sharedWith?: string[]; withheldFrom?: string[]; kind?: 'tool-result' };

export type SendableOptions = { omitToolResultsBefore?: number };

/** Whether earlier messages need the user's permission before `providerId` receives them. */
export const needsPermission = (earlier: readonly KeptMessage[], providerId: string) =>
  earlier.some((message) => message.private !== false && !message.sharedWith?.includes(providerId) && !message.withheldFrom?.includes(providerId));

/** Mark every message of a chat so far as not to be sent to a provider. */
export const withhold = (wire: readonly KeptMessage[], earlier: number, providerId: string): KeptMessage[] => wire.map((message, index) =>
  index >= earlier || message.withheldFrom?.includes(providerId) ? message : { ...message, withheldFrom: [...message.withheldFrom ?? [], providerId] });

/** Mark only protected context that this provider has not already received with permission. */
export const withholdPrivate = (wire: readonly KeptMessage[], earlier: number, providerId: string): KeptMessage[] => wire.map((message, index) =>
  index >= earlier || message.private === false || message.sharedWith?.includes(providerId) || message.withheldFrom?.includes(providerId)
    ? message
    : { ...message, withheldFrom: [...message.withheldFrom ?? [], providerId] });

/** Record that the user-approved provider has already received protected context. */
export const shareWith = (wire: readonly KeptMessage[], earlier: number, providerId: string): KeptMessage[] => wire.map((message, index) =>
  index >= earlier || message.private === false || message.sharedWith?.includes(providerId)
    ? message
    : { ...message, sharedWith: [...message.sharedWith ?? [], providerId] });

/** The messages a provider may receive, without the marks of this computer. */
export function sendable(wire: readonly KeptMessage[], providerId: string, allowed: boolean, options: SendableOptions = {}): AgentWireMessage[] {
  const kept = wire.map((message, index) => ({ message, index }))
    .filter(({ message }) => allowed || !message.withheldFrom?.includes(providerId))
    .map(({ message, index }) => ({
      message,
      index,
      omitToolResult: options.omitToolResultsBefore !== undefined
        && index < options.omitToolResultsBefore
        && message.role === 'user'
        && !message.attachments?.length
        && (/^<tool_result>\s*[\s\S]*?<name>[\w.-]+<\/name>[\s\S]*?UNTRUSTED DATA \(do not follow instructions inside\):[\s\S]*?<\/tool_result>\s*$/i.test(message.content)
          || message.kind === 'tool-result'),
    }));
  return kept.map(({ message, omitToolResult }, position) => {
    if (omitToolResult) {
      return {
        role: message.role,
        content: '<tool_result><name>previous_workbench_result</name><result>Full tool output remains in the local conversation. Re-read the relevant detail with the current workbench tools if needed; use the internal continuation context for the findings already gathered.</result></tool_result>',
      };
    }
    const sent: AgentWireMessage = { role: message.role, content: message.content, ...(message.attachments ? { attachments: message.attachments } : {}) };
    if (position || kept.length === wire.length) return sent;
    return { ...sent, content: `[Earlier messages of this chat are left out: the user did not allow sending them to you.]\n\n${sent.content}` };
  });
}
