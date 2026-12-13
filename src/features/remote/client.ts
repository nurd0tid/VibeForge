'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DatabaseProfile, VpsProfile } from '@/lib/remote/profiles';

export type VpsConnection = Omit<VpsProfile, 'password' | 'privateKey' | 'passphrase'> & { hasPassword: boolean; hasPrivateKey: boolean; hasPassphrase: boolean };
export type DatabaseConnection = Omit<DatabaseProfile, 'password'> & { hasPassword: boolean };
export type Connection = VpsConnection | DatabaseConnection;
export const workbenchHeaders = { 'X-VibeForge-Client': 'workbench' };

export async function workbenchRequest<T>(endpoint: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint, {
    headers: { ...workbenchHeaders, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  let payload: { error?: string } = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(response.ok
        ? 'The page received a response it could not read.'
        : 'The connection failed. Check the server and try again.');
    }
  }
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'The request failed.');
  return payload as T;
}

export function useConnectionProfiles() {
  return useQuery({
    queryKey: ['workbench-connections'],
    queryFn: async ({ signal }) => (await workbenchRequest<{ profiles: Connection[] }>('/api/remote/profiles', undefined, signal)).profiles,
  });
}

export function useRememberedSelection(kind: 'vps' | 'database', ids: string[], pending: boolean) {
  const storageKey = `vibeforge.selected.${kind}`;
  const [selected, setSelected] = useState<string>();
  const restored = useRef(false);
  const signature = ids.join('\n');

  useEffect(() => {
    if (pending) return;
    const available = signature ? signature.split('\n') : [];
    if (!restored.current) {
      restored.current = true;
      let saved: string | null = null;
      try { saved = localStorage.getItem(storageKey); } catch { saved = null; }
      const next = saved && available.includes(saved) ? saved : available[0];
      if (!next) return;
      setSelected(next);
      try { localStorage.setItem(storageKey, next); } catch { /* storage can be unavailable */ }
      return;
    }
    if (selected && !available.includes(selected)) setSelected(available[0]);
  }, [pending, selected, signature, storageKey]);

  function choose(id?: string) {
    setSelected(id);
    try {
      if (id) localStorage.setItem(storageKey, id);
      else localStorage.removeItem(storageKey);
    } catch { /* storage can be unavailable */ }
  }

  return { selected, choose };
}
