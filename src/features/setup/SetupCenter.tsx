'use client';

// Track F — Setup / Environment Center: a guided beginner path (target → prerequisites → verify → project → run)
// and an expert view of every tool with paths, versions and manual commands.
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FlaskConical, FolderOpen, FolderPlus, Laptop, Play, RefreshCw, Smartphone, TabletSmartphone, Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { flutterRequest, type FlutterPlatform } from '@/features/flutter/devices';
import {
  capabilityIds, capabilityTitles, doctorOnlyNote, progressFor, projectPlatforms, requirementsFor, runRoute, targetAvailability,
  targetLabels, targets, type Target,
} from '@/lib/environment-readiness';
import { useUiStore } from '@/stores/ui.store';
import { PackagesPanel } from './PackagesPanel';
import { environmentBridge, environmentRequest, recheckAll, useHostInfo, useReadinessMany } from './client';
import { DoctorPanel } from './DoctorPanel';
import { ReadinessCard, SdkPathForm } from './ReadinessCard';

const targetIcons = { android: Smartphone, ios: TabletSmartphone, web: Globe, desktop: Laptop } as const;
const targetStorage = 'vibeforge-setup-target';
const listeners = new Set<() => void>();
const targetStore = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  read: (): Target | null => {
    const value = typeof window === 'undefined' ? null : window.localStorage.getItem(targetStorage);
    return (targets as readonly string[]).includes(value ?? '') ? value as Target : null;
  },
  write: (value: Target) => { window.localStorage.setItem(targetStorage, value); listeners.forEach((listener) => listener()); },
};
const subscribeNothing = () => () => {};
const platformNames: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const inputStyle = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
const dartName = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').replace(/_+$/, '').slice(0, 64);

function Step({ number, title, children, done }: { number: number; title: string; children: ReactNode; done?: boolean }) {
  return (
    <li className="relative grid grid-cols-[2rem_1fr] gap-3" data-setup-step={number}>
      <span aria-hidden className={`grid size-7 place-content-center rounded-full border text-xs font-semibold ${done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-border bg-card'}`}>{number}</span>
      <section aria-label={`Step ${number}: ${title}`} className="min-w-0 space-y-3 pb-6">
        <h2 className="pt-1 text-sm font-semibold">{title}</h2>
        {children}
      </section>
    </li>
  );
}

function ProjectStep({ target, host, flutterReady }: { target: Target; host: string; flutterReady: boolean }) {
  const router = useRouter();
  const folder = useUiStore((state) => state.openedFolder);
  const openFolder = useUiStore((state) => state.openFolder);
  const [name, setName] = useState('my_first_app');
  const [org, setOrg] = useState('com.example');
  const [error, setError] = useState('');
  const project = useQuery({
    queryKey: ['environment', 'project', folder?.path ?? null], enabled: Boolean(folder?.path), retry: false,
    queryFn: () => environmentRequest<{ flutter: boolean; name: string | null }>({ action: 'project', path: folder!.path }),
  });
  const create = useMutation({
    mutationFn: () => flutterRequest<{ path: string | null }>({ action: 'create-project', projectRoot: null, name: dartName(name), org: org.trim(), platforms: projectPlatforms(target, host) as FlutterPlatform[] }),
    onSuccess: ({ path }) => { if (path) openFolder({ path, name: path.split(/[/\\]/).filter(Boolean).at(-1) || path }); },
  });
  const choose = async () => {
    setError('');
    try {
      const bridge = (window as Window & { vibeforgeDesktop?: { openFolder?: () => Promise<string | null> } }).vibeforgeDesktop;
      const chosen = await bridge?.openFolder?.();
      if (chosen) openFolder({ path: chosen, name: chosen.split(/[/\\]/).filter(Boolean).at(-1) || chosen });
    } catch { setError('The project folder could not be opened.'); }
  };
  const isFlutter = project.data?.flutter === true;
  return (
    <div className="space-y-3">
      {folder && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm" data-setup-project={isFlutter ? 'flutter' : 'other'}>
          <FolderOpen className="size-4 text-muted-foreground" aria-hidden />
          <span className="font-medium">{folder.name}</span>
          <span className="text-xs text-muted-foreground">
            {project.isLoading ? 'Checking…' : isFlutter ? `Flutter project${project.data?.name ? ` (${project.data.name})` : ''}` : 'Not a Flutter project (no pubspec.yaml with the Flutter SDK).'}
          </span>
          <span className="flex-1" />
          {isFlutter && <Button type="button" size="sm" onClick={() => router.push('/flutter-builder')} data-setup-open-builder><ArrowRight className="size-3.5" />Open in Flutter Builder</Button>}
        </div>
      )}
      {!isFlutter && (
        <form className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2" onSubmit={(event: FormEvent) => { event.preventDefault(); create.mutate(); }}>
          <label className="space-y-1 text-sm"><span>Project name</span>
            <input className={inputStyle} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} aria-describedby="setup-package-name" />
            <span id="setup-package-name" className="block text-xs text-muted-foreground">Package name: {dartName(name) || '—'}</span>
          </label>
          <label className="space-y-1 text-sm"><span>Organization</span>
            <input className={inputStyle} value={org} maxLength={128} onChange={(event) => setOrg(event.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={!flutterReady || create.isPending || !dartName(name)} title={!flutterReady ? 'Flutter must be ready first' : !dartName(name) ? 'Use a name of lowercase letters, digits and underscores' : undefined}><FolderPlus className="size-3.5" />{create.isPending ? 'Creating…' : `Choose folder and create (${projectPlatforms(target, host).join(', ')})`}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void choose()}><FolderOpen className="size-3.5" />Open an existing project…</Button>
            {!flutterReady && <span className="text-xs text-muted-foreground">Set up Flutter first to create a project.</span>}
          </div>
          {(create.error || error) && <p role="alert" className="whitespace-pre-wrap text-sm text-destructive sm:col-span-2">{create.error?.message || error}</p>}
        </form>
      )}
    </div>
  );
}

function GuidedSetup({ host }: { host: string }) {
  const router = useRouter();
  const target = useSyncExternalStore(targetStore.subscribe, targetStore.read, () => null);
  const folder = useUiStore((state) => state.openedFolder);
  const requirements = target ? requirementsFor(target, host) : [];
  const results = useReadinessMany(requirements.map((requirement) => requirement.capability));
  const progress = progressFor(requirements, results);
  const ready = target !== null && progress.total > 0 && progress.ready === progress.total;
  const flutterReady = results.flutter?.state === 'ready';
  const project = useQuery({
    queryKey: ['environment', 'project', folder?.path ?? null], enabled: Boolean(folder?.path), retry: false,
    queryFn: () => environmentRequest<{ flutter: boolean; name: string | null }>({ action: 'project', path: folder!.path }),
  });
  const note = target ? doctorOnlyNote(target, host) : null;
  return (
    <ol className="max-w-4xl" aria-label="Guided setup">
      <Step number={1} title="Choose what you want to build" done={Boolean(target)}>
        <div role="radiogroup" aria-label="Target platform" className="grid gap-2 sm:grid-cols-4">
          {targets.map((option) => {
            const availability = targetAvailability(option, host);
            const Icon = targetIcons[option];
            return (
              <button key={option} type="button" role="radio" aria-checked={target === option} disabled={!availability.available} data-setup-target={option}
                onClick={() => targetStore.write(option)} title={availability.reason}
                className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${target === option ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card hover:bg-muted'}`}>
                <Icon className="size-4" aria-hidden /><span className="font-medium">{targetLabels[option]}</span>
                <span className="text-xs text-muted-foreground">{availability.reason}</span>
              </button>
            );
          })}
        </div>
      </Step>
      {target && (
        <>
          <Step number={2} title="Check and fix prerequisites" done={ready}>
            <p className="text-sm text-muted-foreground" role="status" data-setup-progress>
              {progress.unknown.length ? `Checking ${progress.unknown.map((capability) => capabilityTitles[capability]).join(', ')}…` : `${progress.ready} of ${progress.total} required tools ready${progress.blocking.length ? ` — fix ${progress.blocking.map((capability) => capabilityTitles[capability]).join(', ')}` : ''}.`}
            </p>
            {note && <p className="text-xs text-muted-foreground">{note}</p>}
            <div className="grid gap-3">
              {requirements.map((requirement) => (
                <ReadinessCard key={requirement.capability} capability={requirement.capability} required={requirement.required} reason={requirement.reason} defaultOpen={requirement.required} />
              ))}
            </div>
          </Step>
          <Step number={3} title="Verify with flutter doctor">
            <DoctorPanel disabledReason={flutterReady ? undefined : 'Available once the Flutter SDK is ready.'} />
          </Step>
          <Step number={4} title="Create or open a Flutter project" done={project.data?.flutter === true}>
            <ProjectStep target={target} host={host} flutterReady={flutterReady} />
          </Step>
          <Step number={5} title={`Run on ${targetLabels[target]}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={!ready || project.data?.flutter !== true} title={!ready ? 'Finish the checks above first' : project.data?.flutter !== true ? 'Open or create a Flutter project first' : undefined} onClick={() => router.push(runRoute(target))} data-setup-run>
                <Play className="size-3.5" />{target === 'web' ? 'Open web preview' : 'Choose a device and run'}
              </Button>
              <span className="text-xs text-muted-foreground">
                {!ready ? 'Fix the required tools above first.' : project.data?.flutter !== true ? 'Create or open a Flutter project first.' : `Opens the Flutter studio’s ${target === 'web' ? 'Web preview' : 'Devices & SDK'} surface.`}
              </span>
            </div>
          </Step>
        </>
      )}
    </ol>
  );
}

function AllTools() {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const reset = async () => {
    setMessage(''); setError('');
    try {
      await environmentRequest({ action: 'clear-flutter-sdk' });
      await recheckAll(queryClient, ['flutter', 'dart', 'android']);
      setMessage('VibeForge now detects the Flutter SDK automatically.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The selection could not be reset.'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">Every check runs only when you open it here or press Re-check. Results show the exact paths and versions found.</p>
        <span className="flex-1" />
        <Button type="button" size="sm" variant="outline" onClick={() => void recheckAll(queryClient, capabilityIds)} data-setup-recheck-all><RefreshCw className="size-3.5" />Re-check all</Button>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {capabilityIds.map((capability) => <ReadinessCard key={capability} capability={capability} required={capability !== 'node' && capability !== 'chrome'} />)}
      </div>
      <section aria-labelledby="setup-sdk-selection" className="space-y-2 rounded-lg border border-border bg-card p-4">
        <h3 id="setup-sdk-selection" className="text-sm font-semibold">Flutter SDK selection</h3>
        <p className="text-xs text-muted-foreground">Overrides automatic detection for the Flutter Builder, web preview and devices. Projects with FVM or a per-project SDK keep their own.</p>
        <SdkPathForm />
        <Button type="button" size="sm" variant="outline" title="Forgets the folder chosen here. The SDK itself stays." onClick={() => void reset()}>Reset to automatic detection</Button>
        {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </section>
      <DoctorPanel />
    </div>
  );
}

export function SetupCenter() {
  const desktop = useSyncExternalStore(subscribeNothing, () => Boolean(environmentBridge()), () => false);
  const host = useHostInfo();
  const [tab, setTab] = useState<'guided' | 'tools' | 'packages'>('guided');
  if (!desktop) {
    return (
      <section className="grid min-h-0 flex-1 place-content-center gap-2 p-6 text-center">
        <h1 className="text-lg font-semibold">Setup</h1>
        <p className="text-sm text-muted-foreground">Open Setup in VibeForge Desktop to check the tools installed on this computer.</p>
      </section>
    );
  }
  const info = host.data;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-setup-center>
      <div className="mx-auto max-w-5xl space-y-5 p-6">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold">Setup</h1>
          <p className="text-sm text-muted-foreground">
            Check, fix and verify the tools VibeForge uses on this computer{info ? ` (${platformNames[info.platform] ?? info.platform} ${info.arch})` : ''}. Nothing is installed without your click.
          </p>
          {host.error && <p role="alert" className="text-sm text-destructive">{host.error.message}</p>}
          {info?.isolated && (
            <p role="note" className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300" data-setup-isolated>
              <FlaskConical className="size-3.5" aria-hidden />Isolated test mode: checks use only PATH {info.isolatedPath} and a separate home folder. Your real tools are not used or changed.
            </p>
          )}
        </header>
        <div role="tablist" aria-label="Setup views" className="inline-flex rounded-lg bg-muted p-[3px]">
          {([['guided', 'Guided setup'], ['tools', 'All tools'], ['packages', 'Packages']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`setup-tab-${id}`} aria-selected={tab === id} aria-controls={`setup-panel-${id}`} data-setup-tab={id}
              onClick={() => setTab(id)} className={`rounded-md px-3 py-1 text-sm ${tab === id ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {label}
            </button>
          ))}
        </div>
        {info && (
          <div role="tabpanel" id={`setup-panel-${tab}`} aria-labelledby={`setup-tab-${tab}`}>
            {tab === 'guided' ? <GuidedSetup host={info.platform} /> : tab === 'packages' ? <PackagesPanel /> : <AllTools />}
          </div>
        )}
      </div>
    </div>
  );
}
