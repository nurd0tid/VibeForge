'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { capabilityStatus, permissionFor, type CapabilityRow, type CapabilityStatus, type ModelCapabilityReport, type PermissionDimension, type VerifiedDimension } from '@/lib/ai/capabilities';
import type { CapabilityKey } from '@/lib/ai/model-catalog';
import type { ReasoningRequest } from '@/lib/ai/reasoning';

/** Saved per provider and model: the reasoning setting and the results of real verification requests. */
type ModelSettingsState = {
  reasoning: Record<string, ReasoningRequest>;
  verified: Record<string, Partial<Record<CapabilityKey, VerifiedDimension>>>;
  /** Per provider: the user allowed sending images and files to it. */
  mediaConsent: Record<string, boolean>;
  setReasoning: (providerId: string, model: string, setting: ReasoningRequest) => void;
  recordVerification: (providerId: string, model: string, key: CapabilityKey, result: VerifiedDimension) => void;
  setMediaConsent: (providerId: string, allowed: boolean) => void;
};

export const modelKey = (providerId: string, model: string) => `${providerId}::${model}`;

export const useModelSettings = create<ModelSettingsState>()(persist((set) => ({
  reasoning: {},
  verified: {},
  mediaConsent: {},
  setReasoning: (providerId, model, setting) => set((state) => ({ reasoning: { ...state.reasoning, [modelKey(providerId, model)]: setting } })),
  recordVerification: (providerId, model, key, result) => set((state) => {
    const id = modelKey(providerId, model);
    return { verified: { ...state.verified, [id]: { ...state.verified[id], [key]: result } } };
  }),
  setMediaConsent: (providerId, allowed) => set((state) => ({ mediaConsent: { ...state.mediaConsent, [providerId]: allowed } })),
}), { name: 'vibeforge-model-settings', version: 1, storage: createJSONStorage(() => localStorage) }));

export function reasoningFor(providerId: string, model: string): ReasoningRequest {
  return useModelSettings.getState().reasoning[modelKey(providerId, model)] ?? { mode: 'default' };
}

export type CapabilityView = CapabilityRow & { permission: PermissionDimension; verified: VerifiedDimension; status: CapabilityStatus };
export type CapabilitiesView = ModelCapabilityReport & { providerId: string; providerName: string; capabilities: CapabilityView[]; byKey: Record<CapabilityKey, CapabilityView> };

const NOT_VERIFIED: VerifiedDimension = { value: 'not-verified' };

/** The server report for a provider and model, combined with this user's consent and verification results. */
export function useModelCapabilities(providerId: string | undefined, typedModel: string | undefined) {
  // The model can be a typed field: wait for typing to pause before asking the server.
  const [model, setModel] = useState(typedModel);
  useEffect(() => {
    const timer = setTimeout(() => setModel(typedModel), 350);
    return () => clearTimeout(timer);
  }, [typedModel]);
  const query = useQuery<ModelCapabilityReport & { providerId: string; providerName: string }>({
    queryKey: ['model-capabilities', providerId, model],
    enabled: Boolean(providerId),
    staleTime: 5 * 60 * 1000,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/providers/capabilities', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ providerId, model: model || undefined }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Capabilities could not be read.');
      return data;
    },
  });
  const key = modelKey(providerId ?? '', query.data?.model ?? model ?? '');
  const verified = useModelSettings((state) => state.verified[key]);
  const consent = useModelSettings((state) => Boolean(providerId && state.mediaConsent[providerId]));
  let view: CapabilitiesView | undefined;
  if (query.data) {
    const capabilities = query.data.rows.map((row) => {
      const permission = permissionFor(row.key, query.data.local, consent);
      const result = verified?.[row.key] ?? NOT_VERIFIED;
      return { ...row, permission, verified: result, status: capabilityStatus(row, permission, result) };
    });
    view = { ...query.data, capabilities, byKey: Object.fromEntries(capabilities.map((item) => [item.key, item])) as CapabilitiesView['byKey'] };
  }
  return { ...query, view };
}

/**
 * The selected provider decides whether it can parse the attachment format. VibeForge only asks for the user's
 * explicit consent before sending media to a remote provider; catalog guesses never block a request.
 */
export function attachmentGate(view: CapabilitiesView | undefined, kinds: { image: boolean; document: boolean }): { ok: true; warning?: string } | { ok: false; reason: string; needsConsent?: boolean } {
  if (!kinds.image && !kinds.document) return { ok: true };
  if (!view) return { ok: true };
  for (const [needed, key, what] of [[kinds.image, 'vision', 'images'], [kinds.document, 'files', 'files']] as const) {
    if (!needed) continue;
    const capability = view.byKey[key];
    if (capability.permission.value === 'required') return { ok: false, needsConsent: true, reason: `Allow sending ${what} to ${view.providerName}? They leave this computer.` };
  }
  return { ok: true };
}
