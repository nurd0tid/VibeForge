'use client';

import { useQuery } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui.store';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { describeStorage, useNocoDBStatus } from '@/hooks/useNocoDBStatus';
import { Badge } from '@/components/ui/badge';
import { Database, Cpu } from 'lucide-react';
import { getField } from '@/lib/nocodb-fields';
import type { Provider, NocoDBListResponse } from '@/types';

export function StatusBar() {
  const hasHydrated = useHasHydrated();
  const storedFolder = useUiStore((state) => state.openedFolder);
  const folder = hasHydrated ? storedFolder : null;

  const { data: providersData } = useQuery<NocoDBListResponse<Provider>>({
    queryKey: ['providers'],
    queryFn: async () => {
      const res = await fetch('/api/providers');
      if (!res.ok) throw new Error('Failed to fetch providers');
      return res.json();
    },
  });

  const { data: git } = useQuery<{ isRepo?: boolean; branch?: string }>({
    queryKey: ['git-status', folder?.path],
    enabled: Boolean(folder?.path),
    queryFn: async () => {
      const res = await fetch(`/api/workspace/git/status?path=${encodeURIComponent(folder?.path || '')}`);
      if (!res.ok) throw new Error('Failed to read git status');
      return res.json();
    },
    refetchInterval: 60_000,
  });

  const storage = useNocoDBStatus();
  const { isPending } = storage;

  const activeProvider = providersData?.list?.find((provider) => {
    const record = provider as unknown as Record<string, unknown>;
    return getField(record, 'is_active', 'Is Active');
  });
  const providerName = activeProvider ? getField(activeProvider as unknown as Record<string, unknown>, 'name', 'Name') : '';
  const providerModel = activeProvider ? getField(activeProvider as unknown as Record<string, unknown>, 'default_model', 'Default Model') : '';
  const providerLabel = activeProvider
    ? `${providerName || 'Provider'} - ${providerModel || 'unknown'}`
    : 'No AI Provider';
  const branchLabel = folder ? (git?.isRepo && git.branch ? git.branch : 'no git') : 'No folder';
  // Where projects and tasks are kept: the local store, or NocoDB (an error when NocoDB mode cannot be reached).
  const { mode: storageMode, error: storageError, label: storageLabel, title: storageTitle } = describeStorage(storage);

  return (
    <div data-status-bar className="flex items-center justify-between px-4 py-1 text-xs border-t bg-muted/40 text-muted-foreground select-none">
      <div className="flex items-center gap-4">
        <span>{branchLabel}</span>
        {folder && (
          <div className="flex items-center gap-1">
            <span className="opacity-50">|</span>
            <span className="ml-1 text-foreground/80 font-medium">{folder.name}</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <Cpu className="size-3" />
          <span>{providerLabel}</span>
        </div>

        <div className={`flex items-center gap-1.5 ${storageError ? 'text-destructive' : ''}`} title={storageTitle} role="status" aria-label={storageError ? `${storageLabel}, unreachable` : storageLabel} data-storage-status={isPending ? 'checking' : storageError ? 'error' : storageMode}>
          <Database className="size-3" aria-hidden />
          <span>{storageLabel}</span>
          {storageError && (
            <Badge variant="outline" className="h-4 rounded-sm border-destructive/30 bg-destructive/10 px-1 py-0 text-[10px] text-destructive">Unreachable</Badge>
          )}
        </div>
      </div>
    </div>
  );
}
