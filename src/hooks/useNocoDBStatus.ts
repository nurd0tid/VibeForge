'use client';

import { useQuery } from '@tanstack/react-query';

export function useNocoDBStatus() {
  return useQuery<{ reachable: boolean; configured: boolean }>({
    queryKey: ['nocodb-status'],
    queryFn: async () => {
      const response = await fetch('/api/system/nocodb');
      if (!response.ok) throw new Error('Could not check NocoDB connection.');
      return response.json();
    },
    staleTime: 15000,
  });
}
