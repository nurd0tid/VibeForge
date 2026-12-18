'use client';

import { useQuery } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { useUiStore } from '@/stores/ui.store';
import { docker } from './client';
import { buttonClass } from './ui';

export type StackLink = { id: string; projectId: string | null; file: string; composeProject: string; context: string; linkedAt: string | null; absoluteFile: string; fileExists: boolean };
export type ProjectLinks = { folder: string; file: string; stacks: StackLink[] };

export const projectLinksKey = (folder: string) => ['docker', 'project-links', folder] as const;

/** The Compose stacks linked to the open project folder (XWB-0001). */
export function useProjectLinks() {
  const folder = useUiStore((state) => state.openedFolder?.path ?? '');
  const query = useQuery({ queryKey: projectLinksKey(folder), queryFn: () => docker<ProjectLinks>({ action: 'project-links', folder }), enabled: Boolean(folder), retry: false, refetchOnWindowFocus: false });
  return { folder, ...query };
}

/**
 * XWB-0001: the open project's linked Compose stacks. Opening one selects its own recorded VibeForge context and file
 * on an explicit click; an unavailable context or missing file stays listed with what to do. The CLI's global Docker
 * context is never changed, and stacks are never matched to a project by name.
 */
export function ProjectStacks({ available, current, onOpen }: { available: string[]; current: string | null; onOpen: (link: StackLink) => void }) {
  const opened = useUiStore((state) => state.openedFolder);
  const links = useProjectLinks();
  if (!opened || !links.data?.stacks.length && !links.error) return null;
  return (
    <section aria-label="Stacks linked to this project" className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs" data-docker-project-stacks>
      <span className="flex items-center gap-1 font-medium"><Link2 className="size-3.5" />{opened.name}</span>
      {links.error && <span role="alert" className="text-destructive">{links.error.message}</span>}
      {links.data?.stacks.map((link) => {
        const reachable = available.includes(link.context);
        const problem = !link.fileExists ? `${link.file} is missing from the project` : !reachable ? `context ${link.context.startsWith('vps:') ? 'VPS over SSH (connect it below)' : link.context} is not available` : null;
        return (
          <span key={link.id} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1" data-docker-linked-stack={link.composeProject} data-docker-linked-state={problem ? 'unavailable' : 'available'}>
            <span className="font-mono">{link.composeProject}</span>
            <span className="text-muted-foreground">{link.file} · {link.context.startsWith('vps:') ? `VPS ${link.context.slice(4, 12)}…` : link.context}{current === link.context ? ' (selected)' : ''}</span>
            {problem
              ? <span className="text-amber-700 dark:text-amber-400" data-docker-linked-problem>{problem}; nothing was switched.</span>
              : <button type="button" className={`${buttonClass} h-6`} onClick={() => onOpen(link)}>Open</button>}
          </span>
        );
      })}
    </section>
  );
}
