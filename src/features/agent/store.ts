'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { KeptMessage } from '@/lib/agent-history';
import type { AgentChatMode, ToolRisk } from '@/lib/agent-tools';
import type { ChatAttachment } from '@/lib/ai/attachments';

/** What the transcript shows of an attachment; the bytes stay in this window's memory. */
export type AttachmentMeta = Pick<ChatAttachment, 'id' | 'kind' | 'name' | 'mimeType' | 'size' | 'source'> & { preview?: string };

export type ActionStatus = 'running' | 'awaiting' | 'done' | 'error' | 'blocked' | 'denied' | 'cancelled' | 'undone';

/** One tool call in the action history: what was asked, what happened, how long it took, and whether it can be undone. */
export type ActionEntry = {
  id: string;
  messageId: string;
  tool: string;
  risk: ToolRisk;
  input: unknown;
  status: ActionStatus;
  preview?: string;
  reason?: string;
  output?: string;
  startedAt: string;
  durationMs?: number;
  /** How the call was permitted: directly (read or auto approval) or by the user's Allow. */
  permission?: 'direct' | 'allowed';
  undoLabel?: string;
};

export type DockMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  status?: 'running' | 'done' | 'error' | 'stopped';
  error?: string;
  model?: string;
  attachments?: AttachmentMeta[];
  /** Reasoning text the provider streamed separately from the answer. */
  reasoning?: string;
  /** Cross-workbench continuation metadata. The user prompt remains visible in the transcript. */
  handoff?: { from: string; to: string };
};

export type AgentSession = { messages: DockMessage[]; wire: KeptMessage[]; actions: ActionEntry[]; title?: string; titleSource?: 'auto' | 'manual' };

const emptySession = (): AgentSession => ({ messages: [], wire: [], actions: [] });
const MAX_MESSAGES = 60;
const MAX_WIRE = 60;
const MAX_ACTIONS = 120;

type DockState = {
  open: boolean;
  maximized: boolean;
  chatMode: AgentChatMode;
  providerId: string;
  model: string;
  sessions: Record<string, AgentSession>;
  /** Sessions in the tab strip. Closed sessions remain in `sessions` as history until explicitly deleted. */
  openSessionIds: string[];
  /** The conversation selected by every workbench. Workbench tools still follow the active route. */
  activeSessionId: string;
  running: Record<string, boolean>;
  /** The provider that receives what the agent reads in a workbench now, also while a task run works there. */
  sendingTo: Record<string, string>;
  setOpen: (open: boolean) => void;
  setMaximized: (maximized: boolean) => void;
  setChatMode: (mode: AgentChatMode) => void;
  setProvider: (providerId: string, model?: string) => void;
  setModel: (model: string) => void;
  session: (workbench: string) => AgentSession;
  update: (workbench: string, change: (session: AgentSession) => AgentSession) => void;
  setRunning: (workbench: string, running: boolean) => void;
  clear: (workbench: string) => void;
  newSession: () => string;
  selectSession: (sessionId: string) => void;
  closeSession: (sessionId: string) => string;
  reopenSession: (sessionId: string) => void;
  renameSession: (sessionId: string, title: string) => void;
  deleteSession: (sessionId: string) => void;
  clearAllSessions: () => boolean;
};

const DEFAULT_SESSION_ID = 'shared-default';

export const useAgentDock = create<DockState>()(persist((set, get) => ({
  open: false,
  maximized: false,
  chatMode: 'agent',
  providerId: '',
  model: '',
  // Keep one real session in the store so every workbench renders the same
  // tab strip as Workspace even before the first message is sent.
  sessions: { [DEFAULT_SESSION_ID]: emptySession() },
  openSessionIds: [DEFAULT_SESSION_ID],
  activeSessionId: DEFAULT_SESSION_ID,
  running: {},
  sendingTo: {},
  setOpen: (open) => set({ open }),
  setMaximized: (maximized) => set({ maximized, open: true }),
  setChatMode: (chatMode) => set({ chatMode }),
  setProvider: (providerId, model = '') => set({ providerId, model }),
  setModel: (model) => set({ model }),
  session: (workbench) => get().sessions[workbench] ?? emptySession(),
  update: (workbench, change) => set((state) => {
    const next = change(state.sessions[workbench] ?? emptySession());
    return { sessions: { ...state.sessions, [workbench]: {
      messages: next.messages.slice(-MAX_MESSAGES), wire: next.wire.slice(-MAX_WIRE), actions: next.actions.slice(-MAX_ACTIONS), title: next.title ?? state.sessions[workbench]?.title, titleSource: next.titleSource ?? state.sessions[workbench]?.titleSource,
    } } };
  }),
  setRunning: (workbench, running) => set((state) => ({ running: { ...state.running, [workbench]: running } })),
  clear: (workbench) => set((state) => ({ sessions: { ...state.sessions, [workbench]: emptySession() } })),
  newSession: () => {
    const sessionId = `session-${crypto.randomUUID()}`;
    set((state) => ({ activeSessionId: sessionId, openSessionIds: [...state.openSessionIds, sessionId], sessions: { ...state.sessions, [sessionId]: emptySession() } }));
    return sessionId;
  },
  selectSession: (sessionId) => set((state) => ({ activeSessionId: sessionId, openSessionIds: state.openSessionIds.includes(sessionId) ? state.openSessionIds : [...state.openSessionIds, sessionId], sessions: state.sessions[sessionId] ? state.sessions : { ...state.sessions, [sessionId]: emptySession() } })),
  closeSession: (sessionId) => {
    const state = get();
    if (state.running[sessionId]) return state.activeSessionId;
    const remaining = state.openSessionIds.filter((id) => id !== sessionId);
    if (remaining.length) {
      const activeSessionId = state.activeSessionId === sessionId ? remaining.at(-1)! : state.activeSessionId;
      set({ openSessionIds: remaining, activeSessionId });
      return activeSessionId;
    }
    const replacement = `session-${crypto.randomUUID()}`;
    set((current) => ({ activeSessionId: replacement, openSessionIds: [replacement], sessions: { ...current.sessions, [replacement]: emptySession() } }));
    return replacement;
  },
  reopenSession: (sessionId) => set((state) => state.sessions[sessionId] && !state.openSessionIds.includes(sessionId)
    ? { openSessionIds: [...state.openSessionIds, sessionId], activeSessionId: sessionId }
    : { activeSessionId: sessionId }),
  renameSession: (sessionId, title) => set((state) => ({ sessions: { ...state.sessions, [sessionId]: { ...(state.sessions[sessionId] ?? emptySession()), title: title.trim().slice(0, 80), titleSource: 'manual' } } })),
  deleteSession: (sessionId) => set((state) => {
    if (state.running[sessionId]) return state;
    const sessions = { ...state.sessions };
    delete sessions[sessionId];
    const openSessionIds = state.openSessionIds.filter((id) => id !== sessionId);
    const activeSessionId = state.activeSessionId === sessionId ? (openSessionIds.at(-1) ?? DEFAULT_SESSION_ID) : state.activeSessionId;
    if (!sessions[DEFAULT_SESSION_ID]) sessions[DEFAULT_SESSION_ID] = emptySession();
    if (!openSessionIds.length) openSessionIds.push(activeSessionId);
    if (!sessions[activeSessionId]) sessions[activeSessionId] = emptySession();
    return { sessions, openSessionIds, activeSessionId };
  }),
  clearAllSessions: () => {
    if (Object.values(get().running).some(Boolean)) return false;
    const sessionId = `session-${crypto.randomUUID()}`;
    set({ sessions: { [sessionId]: emptySession() }, openSessionIds: [sessionId], activeSessionId: sessionId });
    return true;
  },
}), {
  name: 'vibeforge-agent-dock',
  version: 1,
  storage: createJSONStorage(() => localStorage),
  // Running flags and pending approvals belong to this window only; a reload ends any turn.
  // Attachment bytes are not written to storage: after a reload the transcript keeps their names only.
  partialize: (state) => ({
    open: state.open, maximized: state.maximized, chatMode: state.chatMode, providerId: state.providerId, model: state.model, activeSessionId: state.activeSessionId, openSessionIds: state.openSessionIds,
    sessions: Object.fromEntries(Object.entries(state.sessions).map(([key, session]) => [key, {
      ...session,
      messages: session.messages.map((message) => message.attachments ? { ...message, attachments: message.attachments.map((meta) => ({ ...meta, preview: undefined })) } : message),
      wire: session.wire.map((message) => message.attachments ? { ...message, attachments: message.attachments.map((item) => ({ ...item, data: undefined, text: undefined })) } : message),
    }])),
  }),
  merge: (persisted, current) => {
    const saved = (persisted ?? {}) as Partial<DockState>;
    const sessions = Object.fromEntries(Object.entries(saved.sessions ?? {}).map(([key, session]) => [key, {
      ...session,
      messages: session.messages.map((message) => message.status === 'running' ? { ...message, status: 'stopped' as const } : message),
      actions: session.actions.map((action) => action.status === 'running' || action.status === 'awaiting' ? { ...action, status: 'cancelled' as const } : action),
    }]));
    const activeSessionId = saved.activeSessionId || DEFAULT_SESSION_ID;
    if (!sessions[DEFAULT_SESSION_ID]) sessions[DEFAULT_SESSION_ID] = emptySession();
    if (!sessions[activeSessionId]) {
      const legacy = Object.entries(sessions).filter(([key]) => key !== DEFAULT_SESSION_ID).map(([, session]) => session);
      sessions[activeSessionId] = legacy.length
        ? {
          messages: legacy.flatMap((session) => session.messages).slice(-MAX_MESSAGES),
          wire: legacy.flatMap((session) => session.wire).slice(-MAX_WIRE),
          actions: legacy.flatMap((session) => session.actions).slice(-MAX_ACTIONS),
        }
        : emptySession();
    }
    const savedOpen = Array.isArray(saved.openSessionIds) ? saved.openSessionIds.filter((id): id is string => typeof id === 'string' && Boolean(sessions[id])) : Object.keys(sessions);
    const openSessionIds = savedOpen.length ? savedOpen : [DEFAULT_SESSION_ID];
    const nextActive = openSessionIds.includes(activeSessionId) ? activeSessionId : openSessionIds.at(-1)!;
    return { ...current, ...saved, activeSessionId: nextActive, openSessionIds, sessions };
  },
}));

/** Pending Allow / Deny decisions and undo handlers live only in this window. */
export const approvals = new Map<string, (allow: boolean) => void>();
export const undoHandlers = new Map<string, () => Promise<string>>();

/** Remove the old implicit canvas capture from live transcripts and provider history. */
export function removeLegacyCanvasCaptures() {
  useAgentDock.setState((state) => ({
    ...state,
    sessions: Object.fromEntries(Object.entries(state.sessions).map(([id, session]) => [id, {
      ...session,
      messages: session.messages.map((message) => {
        const attachments = message.attachments?.filter((item) => !(item.source === 'screenshot' && item.name.toLowerCase() === 'design-canvas.jpg'));
        return attachments?.length ? { ...message, attachments } : { ...message, attachments: undefined };
      }),
      wire: session.wire.map((message) => {
        const attachments = message.attachments?.filter((item) => !(item.source === 'screenshot' && item.name.toLowerCase() === 'design-canvas.jpg'));
        return attachments?.length ? { ...message, attachments } : { ...message, attachments: undefined };
      }),
    }]))
  }));
}
