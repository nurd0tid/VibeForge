'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { workbenchRequest, type VpsConnection } from './client';
import { DeployCi, FlutterRelease } from './DeployExtras';

type Environment = 'development' | 'staging' | 'production';
type Source = { revision: string; branch: string; dirty: boolean } | null;
type Target = { id: string; name: string; environment: Environment; vpsId: string; projectFolder: string; buildCommand?: string; outputFolder: string; remoteRoot: string; keepReleases: number; destination: string; variableNames: string[] };
type Kind = 'build' | 'deploy' | 'rollback';
type Job = { id: string; targetId: string; kind: Kind; release: string | null; previous: string | null; state: 'running' | 'succeeded' | 'failed' | 'cancelled'; startedAt: string; files: number; bytes: number; log: string[]; environment?: Environment; destination?: string; artifact?: string; checksum?: string; source?: Source; approval?: { at: string; destination: string; checksum: string | null; typedName: boolean } };
type Artifact = { id: string; environment: Environment; builtAt: string; command: string | null; variables: string[]; source: Source; files: number; bytes: number; checksum: string };
type Release = { id: string; checksum: string | null; source: Source; builtAt: string | null; files: number | null };
type Pending = { kind: 'deploy'; target: Target; artifact: Artifact } | { kind: 'rollback'; target: Target; release: Release };

const endpoint = '/api/remote/deploy';
const input = 'w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm';
const button = 'rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-45';
const badge: Record<Environment, string> = { development: 'bg-sky-500/15 text-sky-700 dark:text-sky-400', staging: 'bg-amber-500/15 text-amber-700 dark:text-amber-400', production: 'bg-red-500/15 text-red-700 dark:text-red-400' };
const empty = { id: undefined as string | undefined, variables: [] as { name: string; value: string; saved: boolean }[], name: '', environment: 'staging' as Environment, projectFolder: '', buildCommand: '', outputFolder: 'dist', remoteRoot: '', keepReleases: 5 };

const time = (value: string) => value.replace('T', ' ').slice(0, 19);
const jobNames: Record<Kind, string> = { build: 'Build', deploy: 'Deploy', rollback: 'Restore' };
function SourceText({ source }: { source: Source }) {
  return <>{source ? `${source.branch} ${source.revision.slice(0, 12)}${source.dirty ? ' + uncommitted changes' : ''}` : 'no Git revision'}</>;
}

/** Confirmation naming the exact destination; production also requires typing the target name. */
function ConfirmDeploy({ pending, onCancel, onConfirm }: { pending: Pending; onCancel: () => void; onConfirm: (typedName?: string) => void }) {
  const [typed, setTyped] = useState('');
  const production = pending.target.environment === 'production';
  const checksum = pending.kind === 'deploy' ? pending.artifact.checksum : pending.release.checksum;
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="deploy-confirm-title" data-deploy-confirm className="space-y-2 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm">
      <h3 id="deploy-confirm-title" className="font-medium">{pending.kind === 'deploy' ? `Deploy ${pending.target.name}?` : `Restore ${pending.target.name} to ${pending.release.id}?`}</h3>
      <p>Environment: <strong className={`rounded px-1 ${badge[pending.target.environment]}`}>{pending.target.environment}</strong></p>
      <p className="break-all">Target: <strong className="font-mono">{pending.target.destination}</strong></p>
      {pending.kind === 'deploy' && <p>Build: <span className="font-mono text-xs">{pending.artifact.id}</span>, {pending.artifact.files} {pending.artifact.files === 1 ? 'file' : 'files'}, from <SourceText source={pending.artifact.source} /></p>}
      {checksum && <p className="text-xs">SHA-256: <span className="break-all font-mono">{checksum}</span></p>}
      <p className="text-xs text-muted-foreground">{pending.kind === 'deploy'
        ? 'Checks the kept build against this checksum, uploads it as a new release, then switches current to it. The release that is live now stays available to restore.'
        : 'Reads the release back from the server, compares every file with its recorded checksum, then switches current to it. If anything differs, the live release stays.'}</p>
      {production && <label className="block text-xs">Type <strong>{pending.target.name}</strong> to confirm a production change
        <input aria-label="Type the target name to confirm" className={`${input} mt-1`} value={typed} onChange={(event) => setTyped(event.target.value)} /></label>}
      <div className="flex justify-end gap-2">
        <button type="button" className={button} autoFocus onClick={onCancel}>Cancel</button>
        <button type="button" data-deploy-confirm-accept className="rounded-md bg-destructive px-2.5 py-1.5 text-xs text-white disabled:opacity-45" disabled={production && typed !== pending.target.name} title={production && typed !== pending.target.name ? `Type ${pending.target.name} to confirm` : undefined}
          onClick={() => onConfirm(production ? typed : undefined)}>{pending.kind === 'deploy' ? 'Approve and deploy' : 'Approve and restore'}</button>
      </div>
    </div>
  );
}

export function VpsDeploy({ profile }: { profile: VpsConnection }) {
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState('');
  const [artifactId, setArtifactId] = useState('');
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const targets = useQuery({ queryKey: ['deploy-targets'], queryFn: () => workbenchRequest<{ targets: Target[] }>(endpoint, { action: 'list' }) });
  const mine = (targets.data?.targets ?? []).filter((target) => target.vpsId === profile.id);
  const target = mine.find((entry) => entry.id === selected) ?? mine[0];
  const artifacts = useQuery({ queryKey: ['deploy-artifacts', target?.id, job?.id, job?.state], enabled: Boolean(target), queryFn: () => workbenchRequest<{ artifacts: Artifact[] }>(endpoint, { action: 'artifacts', id: target!.id }) });
  const builds = (artifacts.data?.artifacts ?? []).filter((entry) => entry.environment === target?.environment);
  const chosen = builds.find((entry) => entry.id === artifactId) ?? builds[0];
  const busy = job?.state === 'running';
  // The log belongs to one target; it is not shown under another one.
  const shownJob = job && job.targetId === target?.id ? job : null;
  const releases = useQuery({ queryKey: ['deploy-releases', target?.id, job?.id, job?.state], enabled: Boolean(target), retry: false, queryFn: () => workbenchRequest<{ current: string | null; releases: Release[] }>(endpoint, { action: 'releases', id: target!.id }) });
  const log = useQuery({ queryKey: ['deploy-history', target?.id, job?.id, job?.state], enabled: Boolean(target), queryFn: () => workbenchRequest<{ history: Job[] }>(endpoint, { action: 'history', id: target!.id }) });

  useEffect(() => {
    if (!job || job.state !== 'running') return;
    const timer = setTimeout(async () => {
      try { setJob((await workbenchRequest<{ job: Job }>(endpoint, { action: 'status', job: job.id })).job); } catch (failure) { setError((failure as Error).message); }
    }, 500);
    return () => clearTimeout(timer);
  }, [job]);

  async function save() {
    setError('');
    try {
      const saved = await workbenchRequest<{ target: Target }>(endpoint, { action: 'save', target: { ...form, buildCommand: form.buildCommand.trim() || undefined, vpsId: profile.id, variables: Object.fromEntries(form.variables.filter((entry) => entry.name.trim()).map((entry) => [entry.name.trim(), entry.value])) } });
      setEditing(false);
      setForm(empty);
      setSelected(saved.target.id);
      await targets.refetch();
    } catch (failure) { setError((failure as Error).message); }
  }

  async function run(typedName?: string) {
    if (!pending) return;
    setError('');
    const approval = { id: pending.target.id, destination: pending.target.destination, typedName };
    const body = pending.kind === 'deploy'
      ? { action: 'deploy', artifact: pending.artifact.id, checksum: pending.artifact.checksum, ...approval }
      : { action: 'rollback', release: pending.release.id, checksum: pending.release.checksum ?? undefined, ...approval };
    setPending(null);
    await start(body);
  }

  async function start(body: object) {
    setError('');
    try { setJob((await workbenchRequest<{ job: Job }>(endpoint, body)).job); } catch (failure) { setError((failure as Error).message); }
  }

  function edit(entry: Target) {
    setForm({ id: entry.id, name: entry.name, environment: entry.environment, projectFolder: entry.projectFolder, buildCommand: entry.buildCommand ?? '', outputFolder: entry.outputFolder, remoteRoot: entry.remoteRoot, keepReleases: entry.keepReleases, variables: entry.variableNames.map((name) => ({ name, value: '', saved: true })) });
    setEditing(true);
  }

  async function remove(entry: Target) {
    setRemoving(false);
    setError('');
    try { await workbenchRequest(endpoint, { action: 'remove', id: entry.id }); setJob(null); await targets.refetch(); } catch (failure) { setError((failure as Error).message); }
  }

  /** A pending approval or an open form belongs to the target it was opened for. */
  function choose(id: string) { setSelected(id); setArtifactId(''); setPending(null); setRemoving(false); setEditing(false); }

  async function chooseProject() {
    const folder = await (window as Window & { vibeforgeDesktop?: { openFolder?: () => Promise<string | null> } }).vibeforgeDesktop?.openFolder?.();
    if (folder) setForm({ ...form, projectFolder: folder });
  }

  return (
    <div className="space-y-3 text-sm" data-vps-deploy>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">Deployments</h3>
        {mine.length > 0 && (
          <select aria-label="Deployment target" className="rounded-md border border-border bg-background px-2 py-1 text-xs" value={target?.id ?? ''} onChange={(event) => choose(event.target.value)}>
            {mine.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.environment}</option>)}
          </select>
        )}
        <button type="button" className={button} onClick={() => { setForm(empty); setEditing(!editing); }}>{editing ? 'Close' : 'New target'}</button>
      </div>
      {targets.isSuccess && mine.length === 0 && !editing && <p className="text-xs text-muted-foreground">No deployment targets for this server. Add one to build a project folder and upload it as a release.</p>}
      {editing && (
        <form aria-label="Deployment target" className="grid gap-2 rounded-md border border-border p-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className="text-xs">Name<input aria-label="Target name" className={input} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label className="text-xs">Environment<select aria-label="Environment" className={input} value={form.environment} onChange={(event) => setForm({ ...form, environment: event.target.value as Environment })}>
            <option value="development">development</option><option value="staging">staging</option><option value="production">production</option></select></label>
          <div className="text-xs md:col-span-2">Project folder
            <div className="flex gap-2"><input aria-label="Project folder" className={`${input} font-mono`} value={form.projectFolder} onChange={(event) => setForm({ ...form, projectFolder: event.target.value })} /><button type="button" className={button} onClick={() => void chooseProject()}>Choose…</button></div></div>
          <div className="flex flex-wrap items-center gap-2 text-xs md:col-span-2">Build preset
            <button type="button" className={button} onClick={() => setForm({ ...form, buildCommand: 'flutter build web --release', outputFolder: 'build/web' })}>Flutter Web</button>
            <span className="text-muted-foreground">Fills in the build command and output folder.</span></div>
          <label className="text-xs">Build command (optional, runs in the project folder)<input aria-label="Build command" className={`${input} font-mono`} placeholder="pnpm build" value={form.buildCommand} onChange={(event) => setForm({ ...form, buildCommand: event.target.value })} /></label>
          <label className="text-xs">Output folder to upload<input aria-label="Output folder" className={`${input} font-mono`} value={form.outputFolder} onChange={(event) => setForm({ ...form, outputFolder: event.target.value })} /></label>
          <label className="text-xs">Server folder (releases/ and current live here)<input aria-label="Server folder" className={`${input} font-mono`} placeholder="/srv/apps/my-app" value={form.remoteRoot} onChange={(event) => setForm({ ...form, remoteRoot: event.target.value })} /></label>
          <label className="text-xs">Releases to keep<input aria-label="Releases to keep" type="number" min={2} max={30} className={input} value={form.keepReleases} onChange={(event) => setForm({ ...form, keepReleases: Number(event.target.value) })} /></label>
          <fieldset className="space-y-1 text-xs md:col-span-2"><legend>Build variables for {form.environment} (optional)</legend>
            <p className="text-muted-foreground">Passed to this target&apos;s build only and saved encrypted where this computer supports it. A web build can copy them into files anyone can read.</p>
            {form.variables.map((entry, index) => {
              const update = (change: Partial<typeof entry>) => setForm({ ...form, variables: form.variables.map((other, position) => (position === index ? { ...other, ...change } : other)) });
              return (
                <div key={index} className="flex gap-2">
                  <input aria-label={`Variable ${index + 1} name`} className={`${input} font-mono`} placeholder="API_URL" value={entry.name} readOnly={entry.saved} onChange={(event) => update({ name: event.target.value })} />
                  <input aria-label={`Variable ${index + 1} value`} type="password" autoComplete="off" className={`${input} font-mono`} placeholder={entry.saved ? 'Saved; leave empty to keep' : 'Value'} value={entry.value} onChange={(event) => update({ value: event.target.value })} />
                  <button type="button" aria-label={`Remove variable ${index + 1}`} className={button} onClick={() => setForm({ ...form, variables: form.variables.filter((_, position) => position !== index) })}>Remove</button>
                </div>
              );
            })}
            <button type="button" className={button} onClick={() => setForm({ ...form, variables: [...form.variables, { name: '', value: '', saved: false }] })}>Add variable</button>
          </fieldset>
          <div className="md:col-span-2"><button type="submit" className={button} disabled={!form.name.trim() || !form.projectFolder || !form.remoteRoot} title={form.name.trim() && form.projectFolder && form.remoteRoot ? undefined : 'Enter a name, the project folder and the remote folder'}>Save target</button></div>
        </form>
      )}
      {target && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="flex flex-wrap items-center gap-2"><strong>{target.name}</strong><span className={`rounded px-1.5 text-xs ${badge[target.environment]}`}>{target.environment}</span><span className="break-all font-mono text-xs text-muted-foreground">{target.destination}</span></p>
          <p className="text-xs text-muted-foreground">Project <code className="break-all">{target.projectFolder}</code>; keeps {target.keepReleases} builds and releases{target.variableNames.length ? <>; build variables <code>{target.variableNames.join(', ')}</code></> : ''}.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy} onClick={() => edit(target)}>Edit target</button>
            <button type="button" className={button} disabled={busy} onClick={() => setRemoving(true)}>Remove target…</button>
          </div>
          {removing && (
            <div role="alertdialog" aria-label={`Remove ${target.name}?`} className="space-y-2 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-xs">
              <p>Remove <strong>{target.name}</strong> with its kept builds and history from this computer? Nothing on {target.destination} is changed.</p>
              <div className="flex justify-end gap-2"><button type="button" className={button} autoFocus onClick={() => setRemoving(false)}>Keep</button><button type="button" data-deploy-remove-accept className="rounded-md bg-destructive px-2.5 py-1.5 text-white" onClick={() => void remove(target)}>Remove</button></div>
            </div>
          )}

          <section aria-label="Build" className="space-y-2 border-t border-border pt-2">
            <div className="flex flex-wrap items-center gap-2"><h4 className="font-medium">1. Build on this computer</h4>
              <button type="button" className={button} disabled={busy} onClick={() => void start({ action: 'build', id: target.id })}>Build</button>
              {busy && <button type="button" className={button} onClick={() => void start({ action: 'cancel', job: job!.id })}>Cancel {job!.kind === 'build' ? 'build' : job!.kind === 'deploy' ? 'deployment' : 'restore'}</button>}</div>
            <p className="text-xs text-muted-foreground">{target.buildCommand ? <>Runs <code>{target.buildCommand}</code>, then keeps </> : 'Keeps '}a copy of <code>{target.outputFolder}</code> with its checksum. Nothing is uploaded.</p>
            {artifacts.error && <p role="alert" className="text-xs text-destructive">{(artifacts.error as Error).message}</p>}
            {builds.length > 0 && (
              <ul aria-label="Kept builds" className="divide-y divide-border rounded border border-border text-xs">
                {builds.map((entry) => (
                  <li key={entry.id} className="px-2 py-1" data-deploy-artifact={entry.id}>
                    <label className="flex flex-wrap items-center gap-x-2"><input type="radio" name="deploy-artifact" checked={entry.id === chosen?.id} onChange={() => setArtifactId(entry.id)} />
                      <span className="font-mono">{time(entry.builtAt)}</span><span><SourceText source={entry.source} /></span><span className="text-muted-foreground">{entry.files} {entry.files === 1 ? 'file' : 'files'}</span>
                      <span className="font-mono text-muted-foreground" title={entry.checksum}>SHA-256 {entry.checksum.slice(0, 12)}…</span></label>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Deploy" className="space-y-2 border-t border-border pt-2">
            <h4 className="font-medium">2. Approve and deploy</h4>
            <button type="button" className={button} disabled={busy || !chosen} title={chosen ? undefined : 'Build or choose an artifact first'} onClick={() => chosen && setPending({ kind: 'deploy', target, artifact: chosen })}>Review deployment…</button>
            {!chosen && artifacts.isSuccess && <p className="text-xs text-muted-foreground">Build first. Only a kept {target.environment} build can be deployed to this target.</p>}
            {pending?.kind === 'deploy' && <ConfirmDeploy pending={pending} onCancel={() => setPending(null)} onConfirm={(typed) => void run(typed)} />}
          </section>

          <h4 className="border-t border-border pt-2 font-medium">3. Releases on the server</h4>
          {releases.error && <p role="alert" className="text-xs text-destructive">{(releases.error as Error).message}</p>}
          {releases.data && (
            <ul aria-label="Releases" className="divide-y divide-border rounded border border-border font-mono text-xs">
              {releases.data.releases.length === 0 && <li className="px-2 py-1 text-muted-foreground">No releases yet.</li>}
              {releases.data.releases.map((release) => (
                <li key={release.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1" data-deploy-release={release.id}>
                  <span>{release.id}{release.id === releases.data.current && <strong className="ml-2 text-emerald-700 dark:text-emerald-400">live</strong>}
                    <span className="ml-2 text-muted-foreground" title={release.checksum ?? undefined}>{release.checksum ? <>SHA-256 {release.checksum.slice(0, 12)}… · <SourceText source={release.source} /></> : 'no checksum recorded, cannot be verified or restored'}</span></span>
                  {release.id !== releases.data.current && release.checksum && <button type="button" className={button} disabled={busy} onClick={() => setPending({ kind: 'rollback', target, release })}>Restore this</button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {pending?.kind === 'rollback' && <ConfirmDeploy pending={pending} onCancel={() => setPending(null)} onConfirm={(typed) => void run(typed)} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {shownJob && (
        <section aria-label="Deployment log" className="space-y-1">
          <p className="text-xs" data-deploy-state={shownJob.state} data-deploy-kind={shownJob.kind}><strong>{jobNames[shownJob.kind]}</strong> · {shownJob.state}{shownJob.environment && <> · <span className={`rounded px-1 ${badge[shownJob.environment]}`}>{shownJob.environment}</span></>}{shownJob.release ? ` · ${shownJob.release}` : ''}</p>
          <pre className="max-h-56 overflow-auto rounded-md border border-border bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">{shownJob.log.join('\n')}</pre>
        </section>
      )}
      {target && <FlutterRelease folder={target.projectFolder} refreshKey={shownJob?.state} />}
      {target && <DeployCi key={target.id} targetId={target.id} revision={chosen?.source?.revision} />}
      {log.data && log.data.history.length > 0 && (
        <details className="text-xs"><summary className="cursor-pointer">History ({log.data.history.length})</summary>
          <ul className="mt-1 space-y-0.5 font-mono">{log.data.history.map((entry) => <li key={entry.id}>{time(entry.startedAt)} · {jobNames[entry.kind]} · {entry.state}{entry.release ? ` · ${entry.release}` : ''}{entry.checksum ? ` · SHA-256 ${entry.checksum.slice(0, 12)}…` : ''}{entry.approval ? ` · approved ${time(entry.approval.at)} for ${entry.approval.destination}` : ''}</li>)}</ul></details>
      )}
    </div>
  );
}
