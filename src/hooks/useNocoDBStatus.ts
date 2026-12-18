'use client';

import { useQuery } from '@tanstack/react-query';

/** NocoDB connection, plus which provider holds projects and tasks (storageMode) and whether it can be used now. */
export function useNocoDBStatus() {
  return useQuery<{ reachable: boolean; configured: boolean; storageMode?: 'local' | 'nocodb'; storageReady?: boolean; problem?: string }>({
    queryKey: ['nocodb-status'],
    queryFn: async () => {
      const response = await fetch('/api/system/nocodb');
      if (!response.ok) throw new Error('Could not check NocoDB connection.');
      return response.json();
    },
    staleTime: 15000,
  });
}

/** Where projects and tasks are kept, worded the same in every status bar. */
export function describeStorage({ data, isPending, isError }: Pick<ReturnType<typeof useNocoDBStatus>, 'data' | 'isPending' | 'isError'>) {
  const mode = data?.storageMode ?? (data?.configured ? 'nocodb' : 'local');
  const error = isError || (mode === 'nocodb' && (data?.storageReady === false || data?.reachable === false));
  const label = isPending ? 'Storage: Checking…' : `Storage: ${mode === 'nocodb' ? 'NocoDB' : 'Local'}`;
  const title = isPending ? 'Checking where projects and tasks are stored'
    : isError ? 'Could not check the storage status'
    : error ? `NocoDB storage is unreachable${data?.problem ? `: ${data.problem}` : ''}. Projects and tasks cannot be loaded or saved until it is back.`
    : mode === 'nocodb' ? 'Projects and tasks are stored in NocoDB' : 'Projects and tasks are stored locally on this computer';
  return { mode, error, label, title };
}
