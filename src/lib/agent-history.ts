import type { AgentWireMessage } from './agent-tools.ts';

/**
 * A message as kept in a workbench's chat. `private` says whether it may hold content that the workbench asks about
 * before it leaves this computer; unset (a chat from before this was recorded) counts as yes. `withheldFrom` lists the
 * providers the user did not want it sent to.
 */
export type KeptMessage = AgentWireMessage & { private?: boolean; withheldFrom?: string[] };

/** Whether earlier messages need the user's permission before `providerId` receives them. */
export const needsPermission = (earlier: readonly KeptMessage[], providerId: string) =>
  earlier.some((message) => message.private !== false && !message.withheldFrom?.includes(providerId));

/** Mark every message of a chat so far as not to be sent to a provider. */
export const withhold = (wire: readonly KeptMessage[], earlier: number, providerId: string): KeptMessage[] => wire.map((message, index) =>
  index >= earlier || message.withheldFrom?.includes(providerId) ? message : { ...message, withheldFrom: [...message.withheldFrom ?? [], providerId] });

/** Remove legacy model-generated handoff notes from provider history using their transcript metadata. */
export function withoutHandoffPrompts(wire: readonly KeptMessage[], transcript: readonly { role: string; text: string; handoff?: unknown }[]): KeptMessage[] {
  const result = [...wire];
  for (const message of [...transcript].reverse()) {
    if (message.role !== 'user' || !message.handoff || !message.text.trim()) continue;
    for (let index = result.length - 1; index >= 0; index--) {
      if (result[index].role === 'user' && result[index].content === message.text) {
        result.splice(index, 1);
        break;
      }
    }
  }
  return result;
}

/** The messages a provider may receive, without the marks of this computer. */
export function sendable(wire: readonly KeptMessage[], providerId: string, allowed: boolean): AgentWireMessage[] {
  const kept = allowed ? wire : wire.filter((message) => !message.withheldFrom?.includes(providerId));
  return kept.map((message, index) => {
    const sent: AgentWireMessage = { role: message.role, content: message.content, ...(message.attachments ? { attachments: message.attachments } : {}) };
    if (index || kept.length === wire.length) return sent;
    return { ...sent, content: `[Earlier messages of this chat are left out: the user did not allow sending them to you.]\n\n${sent.content}` };
  });
}
