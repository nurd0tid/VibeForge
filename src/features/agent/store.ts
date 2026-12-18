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
};

export type AgentSession = { messages: DockMessage[]; wire: KeptMessage[]; actions: ActionEntry[] };

const emptySession = (): AgentSession => ({ messages: [], wire: [], actions: [] });
const MAX_MESSAGES = 60;
const MAX_WIRE = 60;
const MAX_ACTIONS = 120;

type DockState = {
  open: boolean;
  chatMode: AgentChatMode;
  providerId: string;
  model: string;
  sessions: Record<string, AgentSession>;
  running: Record<string, boolean>;
  /** The provider that receives what the agent reads in a workbench now, also while a task run works there. */
  sendingTo: Record<string, string>;
  setOpen: (open: boolean) => void;
  setChatMode: (mode: AgentChatMode) => void;
  setProvider: (providerId: string, model?: string) => void;
  setModel: (model: string) => void;
  session: (workbench: string) => AgentSession;
  update: (workbench: string, change: (session: AgentSession) => AgentSession) => void;
  setRunning: (workbench: string, running: boolean) => void;
  clear: (workbench: string) => void;
};

export const useAgentDock = create<DockState>()(persist((set, get) => ({
  open: false,
  chatMode: 'agent',
  providerId: '',
  model: '',
  sessions: {},
  running: {},
  sendingTo: {},
  setOpen: (open) => set({ open }),
  setChatMode: (chatMode) => set({ chatMode }),
  setProvider: (providerId, model = '') => set({ providerId, model }),
  setModel: (model) => set({ model }),
  session: (workbench) => get().sessions[workbench] ?? emptySession(),
  update: (workbench, change) => set((state) => {
    const next = change(state.sessions[workbench] ?? emptySession());
    return { sessions: { ...state.sessions, [workbench]: {
      messages: next.messages.slice(-MAX_MESSAGES), wire: next.wire.slice(-MAX_WIRE), actions: next.actions.slice(-MAX_ACTIONS),
    } } };
  }),
  setRunning: (workbench, running) => set((state) => ({ running: { ...state.running, [workbench]: running } })),
  clear: (workbench) => set((state) => ({ sessions: { ...state.sessions, [workbench]: emptySession() } })),
}), {
  name: 'vibeforge-agent-dock',
  version: 1,
  storage: createJSONStorage(() => localStorage),
  // Running flags and pending approvals belong to this window only; a reload ends any turn.
  // Attachment bytes are not written to storage: after a reload the transcript keeps their names only.
  partialize: (state) => ({
    open: state.open, chatMode: state.chatMode, providerId: state.providerId, model: state.model,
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
    return { ...current, ...saved, sessions };
  },
}));

/** Pending Allow / Deny decisions and undo handlers live only in this window. */
export const approvals = new Map<string, (allow: boolean) => void>();
export const undoHandlers = new Map<string, () => Promise<string>>();
