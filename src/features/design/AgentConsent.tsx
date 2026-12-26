'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { QueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { askConsent, remoteTarget, type ConsentState, type ConsentTarget } from '@/lib/design-consent';
import { useAgentDock } from '@/features/agent/store';

/**
 * The agent sends what it reads to the chosen model provider. For a provider on this computer nothing leaves it; for
 * any other, the design stays here until the user allows that provider to receive it.
 */
export const useDesignConsent = create<ConsentState>()(persist((): ConsentState => ({ allowed: {} }), {
  name: 'vibeforge-design-agent-consent', version: 2, storage: createJSONStorage(() => localStorage), partialize: ({ allowed }) => ({ allowed }),
  migrate: () => ({ allowed: {} }),
}));

type Row = Record<string, unknown>;
/** The provider outside this computer that the running agent uses, or nothing when it runs here. */
function remoteProvider(rows: Row[] | undefined, providerId?: string): ConsentTarget | undefined {
  const dock = useAgentDock.getState();
  // The caller's own provider: a chat and a task run can be answered at the same time by different ones. Without it,
  // the provider of the latest reply: the one chosen in the agent panel, or a task run's own.
  return remoteTarget(rows, providerId ?? dock.sendingTo.design ?? dock.providerId);
}

const providers = (client: QueryClient) => client.getQueryData<{ list: Row[] }>(['providers'])?.list;

/** Whether the design may be described to the model now, without asking. */
export function mayShareDesign(client: QueryClient, providerId?: string): boolean {
  const target = remoteProvider(providers(client), providerId);
  return !target || Boolean(useDesignConsent.getState().allowed[target.id]);
}

/** Ask once per provider, about the open design or the `earlier` messages of the chat. Throws when the agent is stopped. */
export async function askDesignConsent(client: QueryClient, signal: AbortSignal, providerId?: string, earlier = false): Promise<boolean> {
  if (!providers(client)) {
    const response = await fetch('/api/providers?limit=100', { signal });
    if (response.ok) client.setQueryData(['providers'], await response.json());
  }
  const target = remoteProvider(providers(client), providerId);
  if (!target || useDesignConsent.getState().allowed[target.id]) return true;
  const allowed = await askConsent(useDesignConsent, target, signal, earlier);
  signal.throwIfAborted();
  return allowed;
}

/** For a design tool: throws when the user declines, so the model hears why nothing was read. */
export async function requireDesignConsent(client: QueryClient, signal: AbortSignal, providerId?: string): Promise<void> {
  if (!await askDesignConsent(client, signal, providerId)) throw new Error('The user did not allow sending this design to the model provider. Nothing was read or changed. Do not ask again in this reply.');
}

/** The question, over the canvas, while the agent waits for it. */
export function AgentConsentPrompt() {
  const pending = useDesignConsent((state) => state.pending);
  if (!pending) return null;
  return (
    <div role="alertdialog" aria-label="Share this design with the agent" className="absolute left-1/2 top-4 z-30 w-[min(26rem,calc(100%-2rem))] -translate-x-1/2 space-y-2 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-lg">
      <p className="font-medium">{pending.earlier ? `Send the earlier messages of this chat to ${pending.name}?` : `Send this design to ${pending.name}?`}</p>
      <p className="text-xs text-muted-foreground">{pending.earlier
        ? 'They describe your design: layer names, texts, sizes and colors, and any files you attached yourself. They leave this computer, and the provider may then read the open design too. Without them, it gets only your new message.'
        : 'The agent can read layer names, text, sizes and colors. If it uses the image inspection tool, the actual embedded image assets from the requested layers are also sent to this provider. It does not attach a canvas screenshot automatically.'} You can take this back in the File menu.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => pending.answer(false)}>Don’t allow</Button>
        <Button type="button" size="sm" onClick={() => pending.answer(true)}>Allow</Button>
      </div>
    </div>
  );
}
