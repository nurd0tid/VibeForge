'use client';

// Project settings kept in the platform folders: app name, app ID, version and network access. Each change is reviewed
// as file changes first, and only this project's files are written.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { builderRequest, type ProjectSettings, type SettingsChange, type SettingsReview } from './client';
import { ReviewChanges } from './ReviewChanges';

const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const platformNames: Record<string, string> = { android: 'Android', ios: 'iOS', macos: 'macOS', web: 'Web', windows: 'Windows', linux: 'Linux' };
const values = (byPlatform: Record<string, string>) => [...new Set(Object.values(byPlatform))];
/** Where the platforms differ, what each has now. */
const differing = (byPlatform: Record<string, string>) => (values(byPlatform).length > 1 ? Object.entries(byPlatform).map(([platform, value]) => `${platformNames[platform]}: ${value}`).join(' · ') : '');
const listed = (platforms: string[]) => platforms.map((platform) => platformNames[platform]).join(', ');

export function PlatformSettings({ projectPath, needsNetwork, busy }: { projectPath: string; needsNetwork: boolean; busy: boolean }) {
  const queryClient = useQueryClient();
  const key = ['flutter-builder-settings', projectPath];
  const current = useQuery({ queryKey: key, queryFn: () => builderRequest<{ settings: ProjectSettings; digest: string }>({ action: 'settings', projectPath }), retry: false, refetchOnWindowFocus: false });
  const [review, setReview] = useState<{ change: SettingsChange; plan: SettingsReview }>();
  const [notice, setNotice] = useState('');
  const plan = useMutation({
    mutationFn: (change: SettingsChange) => builderRequest<SettingsReview>({ action: 'settings', projectPath, change, dryRun: true }),
    onMutate: () => setNotice(''),
    onSuccess: (result, change) => setReview({ change, plan: result }),
  });
  const write = useMutation({
    mutationFn: () => builderRequest<{ written: string[]; backup: string }>({ action: 'settings', projectPath, change: review!.change, digest: review!.plan.digest }),
    onSuccess: (result) => setNotice(`Changed ${result.written.length} file${result.written.length === 1 ? '' : 's'}. The previous ${result.written.length === 1 ? 'one is' : 'ones are'} in ${result.backup}.`),
    onSettled: () => { setReview(undefined); void queryClient.invalidateQueries({ queryKey: key }); },
  });
  const settings = current.data?.settings;
  if (!settings) return current.error ? <p role="alert" className="text-destructive">{current.error.message}</p> : null;
  const name = values(settings.name), id = values(settings.id);
  const network = Object.values(settings.network);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (field: string) => String(data.get(field) ?? '').trim();
    const change: SettingsChange = {};
    if (text('name') && (name.length > 1 || text('name') !== name[0])) change.name = text('name');
    if (text('id') && (id.length > 1 || text('id') !== id[0])) change.id = text('id');
    if (text('version') && text('version') !== settings.version) change.version = text('version');
    const wants = data.get('network') === 'on';
    if (network.length && !network.every((on) => on === wants)) change.network = wants;
    if (!Object.keys(change).length) { setNotice('Nothing to change: the project already has these settings.'); return; }
    plan.mutate(change);
  };
  const problem = plan.error ?? write.error;
  return (
    <form key={current.data!.digest} aria-label="Platform settings" className="grid gap-2" onSubmit={submit}
      // A message about the last review goes once a field is edited.
      onChange={() => { if (plan.error) plan.reset(); if (write.error) write.reset(); if (notice) setNotice(''); }}>
      <div>
        <p className="font-medium text-foreground">Platform settings</p>
        <p>Written into this project&apos;s own platform folders, after you review the files.</p>
      </div>
      {name.length > 0 && (
        <label className="grid gap-1">App name people see<input name="name" aria-label="Display name" className={inputStyle} defaultValue={name.length === 1 ? name[0] : ''} placeholder={name.length > 1 ? 'One name for every platform' : undefined} maxLength={50} />
          <span className="text-[11px]">{differing(settings.name) || listed(Object.keys(settings.name))}</span></label>
      )}
      {id.length > 0 && (
        <label className="grid gap-1">App ID<input name="id" aria-label="App ID" className={`${inputStyle} font-mono`} defaultValue={id.length === 1 ? id[0] : ''} placeholder="com.example.shop" maxLength={155} />
          <span className="break-words text-[11px]">{differing(settings.id) || `${listed(Object.keys(settings.id))}. A published app keeps its ID; another one is a new app in the stores.`}</span></label>
      )}
      <label className="grid gap-1">Version<input name="version" aria-label="App version" className={`${inputStyle} font-mono`} defaultValue={settings.version ?? ''} placeholder="1.0.0+1" maxLength={24} /></label>
      {network.length > 0 && (
        <label className="flex items-start gap-1.5">
          <input type="checkbox" name="network" aria-label="Network access" className="mt-0.5" defaultChecked={network.every(Boolean)} />
          <span>Network access on {listed(Object.keys(settings.network))}
            {needsNetwork && !network.every(Boolean) && <span className="block text-amber-600 dark:text-amber-400">This app talks to a server. Generating Dart turns this on, or its release build cannot connect.</span>}</span>
        </label>
      )}
      {problem && <p role="alert" className="text-destructive">{problem.message}</p>}
      {notice && <p role="status">{notice}</p>}
      <Button type="submit" size="xs" variant="outline" className="justify-self-start" disabled={busy || plan.isPending || write.isPending}>Review changes…</Button>
      {review && <ReviewChanges title="Review project settings" plan={{ conflicts: [], changes: review.plan.changes }} busy={write.isPending} onWrite={() => write.mutate()} onClose={() => setReview(undefined)} />}
    </form>
  );
}
