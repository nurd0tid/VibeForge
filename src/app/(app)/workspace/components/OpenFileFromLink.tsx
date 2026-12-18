'use client';

import { useEffect, useEffectEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { fileFromLink } from '@/lib/workspace-link';

/** Follows `/workspace?file=…&line=…&column=…` once the project it belongs to is open, then takes the request out of the address. */
export function OpenFileFromLink({ projectPath, projectId, onOpen }: {
  projectPath: string; projectId?: string; onOpen: (path: string, line?: number, column?: number) => void;
}) {
  const params = useSearchParams();
  const asked = params.get('project');
  const ready = Boolean(projectPath) && (!asked || asked === projectId);
  const open = useEffectEvent(onOpen);
  useEffect(() => {
    const link = ready && fileFromLink(params);
    if (!link) return;
    // The address keeps no request, so reloading or going back does not move the cursor again.
    const url = new URL(window.location.href);
    for (const name of ['file', 'line', 'column']) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url);
    if ('problem' in link) toast.error('The link could not be opened', { description: link.problem });
    else open(`${projectPath}/${link.file}`, link.line, link.column);
  }, [params, projectPath, ready]);
  return null;
}
