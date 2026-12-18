'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Container, RefreshCw } from 'lucide-react';
import { useUiStore } from '@/stores/ui.store';
import { docker, useHasDockerBridge } from '@/features/docker/client';
import { buttonClass, DockerConfirmProvider } from '@/features/docker/ui';
import { ReadinessCard, ReadyBadge, type Readiness } from '@/features/docker/Readiness';
import { ContainersPanel } from '@/features/docker/ContainersPanel';
import { ImagesPanel } from '@/features/docker/ImagesPanel';
import { NetworksPanel, VolumesPanel } from '@/features/docker/VolumesNetworksPanels';
import { ComposePanel, rememberComposeFile } from '@/features/docker/ComposePanel';
import { ProjectStacks } from '@/features/docker/ProjectStacks';
import { SystemPanel } from '@/features/docker/SystemPanel';
import { RemoteEngines } from '@/features/docker/RemoteEngines';

type Target = {
  name: string; current: boolean; transport: 'local' | 'ssh' | 'other' | 'vps'; source: 'context' | 'detected' | 'vps';
  provider: string | null; providerLabel: string | null; endpoint: string; present?: boolean;
};
type Targets = { platform: string; cli: { path: string } | null; contexts: Target[]; detected: Target[]; remote?: Target[] };
const sections = ['Containers', 'Compose', 'Images', 'Volumes', 'Networks', 'System'] as const;
type Section = (typeof sections)[number];
const sectionKey = 'vibeforge-docker-section';

/** Docker contexts plus engines VibeForge detected without a context (for example a Podman machine). */
const listTargets = () => docker<Targets>({ action: 'targets' });

/** The engine this workbench uses: the remembered choice, else the CLI default context, else the first running engine. */
function pickTarget(local: Target[], remembered: string | null) {
  return local.find((option) => option.name === remembered)
    ?? local.find((option) => option.source === 'context' && option.current)
    ?? local.find((option) => option.source === 'context')
    ?? local.find((option) => option.present)
    ?? local[0];
}

function savedSection(): Section {
  try {
    const saved = localStorage.getItem(sectionKey);
    return sections.find((section) => section === saved) ?? 'Containers';
  } catch {
    return 'Containers';
  }
}

export default function DockerPage() {
  const desktop = useHasDockerBridge();
  const remembered = useUiStore((state) => state.dockerContext);
  const remember = useUiStore((state) => state.setDockerContext);
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>(savedSection);
  const [composeOpened, setComposeOpened] = useState(0);
  const contexts = useQuery({ queryKey: ['docker', 'targets'], queryFn: listTargets, enabled: desktop, retry: false, refetchOnWindowFocus: false });
  const contextOptions = contexts.data?.contexts ?? [];
  const detectedOptions = contexts.data?.detected ?? [];
  const remoteOptions = contexts.data?.remote ?? [];
  const local = [...contextOptions, ...detectedOptions, ...remoteOptions].filter((option) => option.transport === 'local' || option.transport === 'vps');
  const context = pickTarget(local, remembered);
  const readiness = useQuery({
    queryKey: ['docker', 'readiness', context?.name ?? ''],
    queryFn: () => docker<Readiness>({ action: 'readiness', context: context?.name ?? '' }),
    enabled: desktop && !contexts.isPending,
    retry: false, refetchOnWindowFocus: false,
  });
  const ready = readiness.data?.state === 'ready' && context;
  const { refetch: refetchTargets } = contexts;
  const { refetch: refetchReadiness } = readiness;
  const recheck = useCallback(async () => {
    await refetchTargets();
    await refetchReadiness();
    await queryClient.invalidateQueries({ queryKey: ['docker'] });
  }, [refetchTargets, refetchReadiness, queryClient]);
  const onChanged = useCallback(() => { void recheck(); }, [recheck]);
  const choose = (next: Section) => {
    setSection(next);
    try { localStorage.setItem(sectionKey, next); } catch { /* the choice stays for this view */ }
  };

  return (
    <DockerConfirmProvider>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-docker-workbench>
        <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2">
          <h1 className="flex items-center gap-2 text-sm font-semibold"><Container className="size-4 text-muted-foreground" />Docker Workbench</h1>
          {readiness.data?.state === 'ready' && <ReadyBadge readiness={readiness.data} />}
          <span className="flex-1" />
          {desktop && contextOptions.length + detectedOptions.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Context
              <select aria-label="Docker context for VibeForge" title={context?.name} className="max-w-64 truncate rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground" value={context?.name ?? ''} onChange={(event) => remember(event.target.value)}>
                {!context && <option value="">No local engine</option>}
                {contextOptions.length > 0 && (
                  <optgroup label="Docker contexts">
                    {contextOptions.map((option) => (
                      <option key={option.name} value={option.name} disabled={option.transport !== 'local'}>
                        {option.name}{option.transport !== 'local' ? ' · remote: use Docker on a VPS over SSH below' : `${option.providerLabel && option.provider !== 'unknown' ? ` · ${option.providerLabel}` : ''}${option.current ? ' · CLI default' : ''}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                {remoteOptions.length > 0 && (
                  <optgroup label="VPS engines over SSH">
                    {remoteOptions.map((option) => <option key={option.name} value={option.name}>{option.name.slice(0, 12)}… · Remote over SSH</option>)}
                  </optgroup>
                )}
                {detectedOptions.length > 0 && (
                  <optgroup label="Detected engines without a context">
                    {detectedOptions.map((option) => (
                      <option key={option.name} value={option.name}>{option.providerLabel} ({option.endpoint}){option.present ? '' : ' · not running'}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          {desktop && <button type="button" className={buttonClass} disabled={contexts.isFetching || readiness.isFetching} onClick={() => void recheck()} aria-label="Refresh Docker status"><RefreshCw className={`size-3.5 ${readiness.isFetching ? 'animate-spin' : ''}`} /></button>}
        </header>
        {desktop && <ProjectStacks available={local.map((option) => option.name)} current={context?.name ?? null} onOpen={(link) => { rememberComposeFile(link.absoluteFile); remember(link.context); choose('Compose'); setComposeOpened((value) => value + 1); }} />}
        {desktop && <RemoteEngines current={context?.name ?? null} onConnected={(next) => { if (next) remember(next); void recheck(); }} />}
        {!desktop && <p className="p-4 text-sm text-muted-foreground">Open VibeForge Desktop to manage a Docker engine.</p>}
        {desktop && (contexts.isPending || readiness.isPending) && <p role="status" className="p-4 text-sm text-muted-foreground">Checking Docker…</p>}
        {contexts.error && <p role="alert" className="px-4 pt-4 text-sm text-destructive">{contexts.error.message}</p>}
        {readiness.error && <p role="alert" className="p-4 text-sm text-destructive">{readiness.error.message}</p>}
        {readiness.data && readiness.data.state !== 'ready' && <ReadinessCard readiness={readiness.data} refreshing={readiness.isFetching} onChanged={onChanged} onUse={remember} />}
        {ready && (
          <>
            <nav role="tablist" aria-label="Docker sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3">
              {sections.map((name) => (
                <button key={name} type="button" role="tab" aria-selected={section === name} data-docker-section={name}
                  className={`border-b-2 px-3 py-2 text-xs font-medium ${section === name ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                  onClick={() => choose(name)}>{name}</button>
              ))}
            </nav>
            <div role="tabpanel" aria-label={section} className="flex min-h-0 flex-1 flex-col">
              {section === 'Containers' && <ContainersPanel key={context.name} context={context.name} />}
              {section === 'Compose' && <ComposePanel key={`${context.name}:${composeOpened}`} context={context.name} />}
              {section === 'Images' && <ImagesPanel key={context.name} context={context.name} />}
              {section === 'Volumes' && <VolumesPanel key={context.name} context={context.name} />}
              {section === 'Networks' && <NetworksPanel key={context.name} context={context.name} />}
              {section === 'System' && <SystemPanel key={context.name} context={context.name} />}
            </div>
          </>
        )}
      </section>
    </DockerConfirmProvider>
  );
}
