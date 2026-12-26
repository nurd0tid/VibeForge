import type { AgentWireMessage } from './agent-tools.ts';

/**
 * A message as kept in a workbench's chat. `private` says whether it may hold content that the workbench asks about
 * before it leaves this computer; unset (a chat from before this was recorded) counts as yes. `withheldFrom` lists the
 * providers the user did not want it sent to.
 */
export type KeptMessage = AgentWireMessage & { private?: boolean; sharedWith?: string[]; withheldFrom?: string[] };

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
export function sendable(wire: readonly KeptMessage[], providerId: string, allowed: boolean): AgentWireMessage[] {
  const kept = allowed ? wire : wire.filter((message) => !message.withheldFrom?.includes(providerId));
  return kept.map((message, index) => {
    const sent: AgentWireMessage = { role: message.role, content: message.content, ...(message.attachments ? { attachments: message.attachments } : {}) };
    if (index || kept.length === wire.length) return sent;
    return { ...sent, content: `[Earlier messages of this chat are left out: the user did not allow sending them to you.]\n\n${sent.content}` };
  });
}
