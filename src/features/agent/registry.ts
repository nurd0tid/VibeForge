'use client';

import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { AgentToolSpec } from '@/lib/agent-tools';
import type { ChatAttachment } from '@/lib/ai/attachments';

/** What a tool returns. `undo` reverses this one call through the workbench's own history, when it can. */
export type ToolOutcome = {
  output: unknown;
  /** Multimodal data returned by a read tool; it is sent through the model's normal attachment capability gate. */
  attachments?: ChatAttachment[];
  isError?: boolean;
  undo?: { label: string; run: () => Promise<string> };
};

/** `providerId` is the model provider that receives what the tool returns. */
export type ToolRunContext = { signal: AbortSignal; providerId?: string; accepts?: { image: boolean; document: boolean } };

/** A workbench tool: a typed, validated command with a risk level. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AgentTool<Input = any> = AgentToolSpec<Input> & {
  /** One line shown before the user allows a write or destructive call. */
  preview?: (input: Input) => string;
  run: (input: Input, context: ToolRunContext) => Promise<ToolOutcome>;
};

export type WorkbenchAgent = {
  id: string;
  label: string;
  /** A small JSON snapshot of what the user is looking at, read fresh before every model turn. */
  context: (providerId?: string) => unknown;
  tools: () => AgentTool[];
  sharing?: Sharing;
};

/** For a workbench whose content needs permission before it goes to a provider outside this computer. */
export type Sharing = {
  /** Whether this provider may receive it now. */
  allowed: (providerId: string) => boolean;
  /** Ask about the earlier messages of the chat; false when the user declines. Throws when the agent is stopped. */
  ask: (signal: AbortSignal, providerId: string) => Promise<boolean>;
};

type Registry = {
  workbenches: Record<string, WorkbenchAgent>;
  register: (agent: WorkbenchAgent) => void;
  unregister: (id: string, agent: WorkbenchAgent) => void;
};

export const useAgentRegistry = create<Registry>()((set) => ({
  workbenches: {},
  register: (agent) => set((state) => ({ workbenches: { ...state.workbenches, [agent.id]: agent } })),
  unregister: (id, agent) => set((state) => {
    if (state.workbenches[id] !== agent) return state;
    const rest = { ...state.workbenches };
    delete rest[id];
    return { workbenches: rest };
  }),
}));

export type WorkbenchRegistration = { label: string; context: (providerId?: string) => unknown; tools: AgentTool[]; sharing?: Sharing };

/**
 * Register a workbench's context and tools with the agent dock while the component is mounted.
 * The registration is stable; context and tools are read from the latest render, so tools never act on stale state.
 */
export function useAgentWorkbench(id: string, registration: WorkbenchRegistration) {
  const latest = useRef(registration);
  useEffect(() => { latest.current = registration; });
  useEffect(() => {
    const agent: WorkbenchAgent = {
      id,
      get label() { return latest.current.label; },
      context: (providerId) => latest.current.context(providerId),
      tools: () => latest.current.tools,
      get sharing() { return latest.current.sharing; },
    };
    useAgentRegistry.getState().register(agent);
    return () => useAgentRegistry.getState().unregister(id, agent);
  }, [id]);
}
