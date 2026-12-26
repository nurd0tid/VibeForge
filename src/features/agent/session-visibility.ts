import type { AgentSession } from "./store";

/** Hide the bootstrap session after a real Workspace session has been restored. */
export function visibleAgentSessionIds(
  ids: string[],
  sessions: Record<string, AgentSession>,
  activeSessionId: string,
  defaultSessionId = "shared-default",
) {
  const hasOtherSession = Object.entries(sessions).some(
    ([id, session]) =>
      id !== defaultSessionId &&
      (session.messages.length > 0 ||
        session.wire.length > 0 ||
        session.actions.length > 0),
  );
  if (!hasOtherSession) return ids;
  return ids.filter((id) => id !== defaultSessionId || id === activeSessionId);
}
