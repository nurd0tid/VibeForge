'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui.store';
import { ArrowDownToLine, FolderOpen, Hammer, Play, RefreshCw, RotateCw, ScrollText, Search } from 'lucide-react';
import { chooseFolder, docker, type StreamRequest, useLineStream } from './client';
import { buttonClass, inputClass, LogView, Notice, useConfirm } from './ui';
import { looksLikeDatabase, OpenInDatabase } from './OpenInDatabase';
import { projectLinksKey, useProjectLinks } from './ProjectStacks';

type Discovered = { directory: string; file: string; displayFile: string; name: string; ignored: string[]; overrides: string[] };
type Service = { name: string; image: string | null; build: boolean; profiles: string[]; ports: string[]; dependsOn: string[]; environmentKeys: string[] };
type Config = { valid: true; name: string | null; services: Service[]; volumes: string[]; networks: string[]; profiles: string[]; defaultServices: string[] } | { valid: false; error: string };
type PsRow = { id: string; name: string; service: string; state: string; health: string; status: string; ports: string };
const folderKey = 'vibeforge-docker-compose-folder';

const fileKey = 'vibeforge-docker-compose-file';

function readFolder() {
  try { return localStorage.getItem(folderKey) ?? ''; } catch { return ''; }
}

/** Shows `file` (an absolute Compose file path) the next time the Compose panel mounts. */
export function rememberComposeFile(file: string) {
  try {
    localStorage.setItem(folderKey, file.replace(/[\\/][^\\/]+$/, ''));
    localStorage.setItem(fileKey, file);
  } catch { /* the panel opens with the folder field empty */ }
}

function takeFile() {
  try { const file = localStorage.getItem(fileKey); localStorage.removeItem(fileKey); return file; } catch { return null; }
}

/** XWB-0001: link the validated stack to the open project, by this exact context and file. */
function ProjectLink({ context, file, project }: { context: string; file: string; project: string | undefined }) {
  const opened = useUiStore((state) => state.openedFolder);
  const queryClient = useQueryClient();
  const links = useProjectLinks();
  const [error, setError] = useState('');
  if (!opened) return null;
  const inside = file.startsWith(`${opened.path.replace(/[\\/]+$/, '')}/`) || file.startsWith(`${opened.path.replace(/[\\/]+$/, '')}\\`);
  if (!inside) return <p className="text-xs text-muted-foreground">This Compose file is outside the open project ({opened.name}), so it cannot be linked to it.</p>;
  const linked = links.data?.stacks.find((link) => link.absoluteFile === file && link.context === context);
  const change = async () => {
    setError('');
    try {
      if (linked) await docker({ action: 'project-unlink', folder: opened.path, id: linked.id });
      else await docker({ action: 'project-link', context, folder: opened.path, file, project, projectId: opened.projectId });
      await queryClient.invalidateQueries({ queryKey: projectLinksKey(opened.path) });
    } catch (failure) { setError((failure as Error).message); }
  };
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs" data-docker-project-link={linked ? 'linked' : 'unlinked'}>
      {linked ? <span>Linked to project {opened.name} on this context.</span> : <span className="text-muted-foreground">Not linked to project {opened.name}.</span>}
      <button type="button" className={buttonClass} disabled={!project || links.isPending} title={project ? undefined : 'This file has no Compose project name'} onClick={() => void change()}>{linked ? 'Unlink from project' : `Link to ${opened.name}`}</button>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </p>
  );
}

function StreamOutput({ request, title, onClose, onFinish }: { request: StreamRequest; title: string; onClose: () => void; onFinish: () => void }) {
  const stream = useLineStream(request, 3000);
  const finished = useRef(onFinish);
  useEffect(() => { finished.current = onFinish; });
  const done = !stream.running && (stream.exitCode !== null || stream.error !== null);
  useEffect(() => { if (done) finished.current(); }, [done]);
  return (
    <section aria-label={title} className="flex min-h-56 flex-1 flex-col gap-2 border-t border-border p-3" data-docker-compose-output={request.kind}>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium">{title}{stream.running ? ' · running' : stream.exitCode === 0 ? ' · finished' : stream.error ? ' · failed' : ''}</h3>
        <button type="button" className={buttonClass} onClick={onClose}>{stream.running ? 'Stop' : 'Close'}</button>
      </div>
      <LogView label={title} {...stream} />
    </section>
  );
}

function Project({ context, entry }: { context: string; entry: Discovered }) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [profiles, setProfiles] = useState<string[]>([]);
  const [service, setService] = useState('');
  const [output, setOutput] = useState<{ request: StreamRequest; title: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const config = useQuery({ queryKey: ['docker', 'compose-config', context, entry.file], queryFn: () => docker<Config>({ action: 'compose-config', context, file: entry.file }), retry: false, refetchOnWindowFocus: false });
  const project = config.data?.valid ? config.data.name ?? undefined : undefined;
  const ps = useQuery({
    queryKey: ['docker', 'compose-ps', context, entry.file, project],
    queryFn: () => docker<PsRow[]>({ action: 'compose-ps', context, file: entry.file, project }),
    enabled: Boolean(project), retry: false, refetchOnWindowFocus: false,
  });
  const refresh = async () => {
    await Promise.all([config.refetch(), ps.refetch()]);
    await queryClient.invalidateQueries({ queryKey: ['docker', 'containers', context] });
  };
  const command = async (op: 'down' | 'restart') => {
    let volumes = false;
    if (op === 'down') {
      const answer = await confirm({
        title: 'Bring the stack down?', context, resources: [`Compose project ${project}`, ...(ps.data ?? []).map((row) => row.name)],
        description: 'Containers and the project networks are removed. Named volumes are kept unless you choose otherwise.',
        confirmLabel: 'Down', option: 'Also delete the project’s named volumes (data loss)',
      });
      if (!answer.confirmed) return;
      volumes = answer.option;
    }
    setBusy(op);
    setMessage(null);
    try {
      await docker({ action: 'compose', context, file: entry.file, project, op, profiles, service: op === 'restart' ? service || undefined : undefined, volumes });
      setMessage({ tone: 'success', text: op === 'down' ? `Stack ${project} is down.` : `Restarted ${service || 'all services'} in ${project}.` });
    } catch (error) {
      setMessage({ tone: 'error', text: (error as Error).message });
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const data = config.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="space-y-3 p-4 text-sm">
        <header className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate font-medium" title={entry.displayFile}>{data?.valid && data.name ? data.name : entry.name}<span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{entry.displayFile}</span></h3>
          <button type="button" className={buttonClass} disabled={config.isFetching} onClick={() => void refresh()}><RefreshCw className="size-3.5" />Validate again</button>
        </header>
        {entry.ignored.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Compose uses {entry.name}; also present but ignored: {entry.ignored.join(', ')}.</p>}
        {entry.overrides.length > 0 && <p className="text-xs text-muted-foreground">Override files in this folder are not applied automatically by VibeForge: {entry.overrides.map((file) => file.split(/[\\/]/).pop()).join(', ')}.</p>}
        {config.isPending && <p role="status" className="text-xs text-muted-foreground">Validating with docker compose config…</p>}
        {config.error && <p role="alert" className="text-xs text-destructive">{config.error.message}</p>}
        {data && !data.valid && <p role="alert" className="whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/5 p-2 font-mono text-xs text-destructive" data-docker-compose-invalid>{data.error}</p>}
        {data?.valid && (
          <>
            <p className="text-xs text-emerald-700 dark:text-emerald-400" data-docker-compose-valid>Valid configuration · {data.services.length} services · {data.volumes.length} volumes · {data.networks.length} networks</p>
            <ProjectLink context={context} file={entry.file} project={project} />
            {data.profiles.length > 0 && (
              <fieldset className="flex flex-wrap items-center gap-3 text-xs">
                <legend className="mb-1 font-medium">Profiles</legend>
                {data.profiles.map((profile) => (
                  <label key={profile} className="flex items-center gap-1">
                    <input type="checkbox" checked={profiles.includes(profile)} onChange={(event) => setProfiles(event.target.checked ? [...profiles, profile] : profiles.filter((item) => item !== profile))} />{profile}
                  </label>
                ))}
              </fieldset>
            )}
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground"><tr><th scope="col" className="py-1">Service</th><th scope="col">Image</th><th scope="col">Ports</th><th scope="col">Profiles</th><th scope="col">State</th><th scope="col"><span className="sr-only">Database</span></th></tr></thead>
              <tbody>
                {data.services.map((item) => {
                  const running = ps.data?.find((row) => row.service === item.name);
                  return (
                    <tr key={item.name} className="border-t border-border/60" data-docker-compose-service={item.name}>
                      <td className="py-1 font-mono">{item.name}</td>
                      <td className="font-mono">{item.image ?? (item.build ? 'build' : '—')}</td>
                      <td className="font-mono">{item.ports.join(', ') || '—'}</td>
                      <td>{item.profiles.join(', ') || 'default'}</td>
                      <td data-docker-compose-state={running?.state ?? 'not created'}>{running ? `${running.state}${running.health ? ` (${running.health})` : ''}` : 'not created'}</td>
                      <td>{running?.state === 'running' && looksLikeDatabase(item.image ?? '', item.ports.map((port) => Number(port.split(':').pop()?.split('/')[0]))) && <OpenInDatabase context={context} containerId={running.id} label="Open in Database…" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={buttonClass} disabled={Boolean(busy) || output?.request.kind === 'compose-up'} title={busy || output ? 'Wait for the running command' : undefined} data-docker-compose-up
                onClick={() => setOutput({ request: { kind: 'compose-up', context, file: entry.file, project, profiles }, title: `Up ${project}` })}><Play className="size-3.5" />Up</button>
              <button type="button" className={buttonClass} disabled={Boolean(busy) || Boolean(output?.request.kind.startsWith('compose-b'))} title={busy || output ? 'Wait for the running command' : undefined} data-docker-compose-build
                onClick={() => setOutput({ request: { kind: 'compose-build', context, file: entry.file, project, profiles, services: service ? [service] : undefined }, title: `Build ${project}${service ? ` · ${service}` : ''}` })}><Hammer className="size-3.5" />Build</button>
              <select aria-label="Service for restart and logs" className={`${inputClass} h-7 w-44 text-xs`} value={service} onChange={(event) => setService(event.target.value)}>
                <option value="">All services</option>
                {data.services.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
              <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void command('restart')}><RotateCw className="size-3.5" />{busy === 'restart' ? 'Restarting…' : 'Restart'}</button>
              <button type="button" className={buttonClass} data-docker-compose-logs
                onClick={() => setOutput({ request: { kind: 'compose-logs', context, file: entry.file, project, profiles, service: service || undefined }, title: `Logs ${project}${service ? ` · ${service}` : ''}` })}><ScrollText className="size-3.5" />Logs</button>
              <button type="button" className={`${buttonClass} text-destructive`} disabled={Boolean(busy)} data-docker-compose-down onClick={() => void command('down')}><ArrowDownToLine className="size-3.5" />{busy === 'down' ? 'Bringing down…' : 'Down'}</button>
            </div>
          </>
        )}
        {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`whitespace-pre-wrap text-xs ${message.tone === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{message.text}</p>}
      </div>
      {output && <StreamOutput key={JSON.stringify(output.request)} request={output.request} title={output.title} onClose={() => { setOutput(null); void refresh(); }} onFinish={() => void refresh()} />}
    </div>
  );
}

export function ComposePanel({ context }: { context: string }) {
  const [folder, setFolder] = useState(readFolder);
  const [scanned, setScanned] = useState(() => readFolder());
  const [selected, setSelected] = useState<string | null>(takeFile);
  const discovered = useQuery({
    queryKey: ['docker', 'compose-discover', scanned],
    queryFn: () => docker<Discovered[]>({ action: 'compose-discover', folder: scanned }),
    enabled: Boolean(scanned), retry: false, refetchOnWindowFocus: false,
  });
  const scan = (path: string) => {
    setFolder(path);
    setScanned(path);
    setSelected(null);
    try { localStorage.setItem(folderKey, path); } catch { /* the folder stays for this view */ }
  };
  const entry = discovered.data?.find((item) => item.file === selected) ?? (discovered.data?.length === 1 ? discovered.data[0] : undefined);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2" onSubmit={(event) => { event.preventDefault(); if (folder.trim()) scan(folder.trim()); }}>
        <h2 className="text-sm font-medium">Compose</h2>
        <input aria-label="Folder to scan for Compose files" placeholder="~/path/to/project" className={`${inputClass} h-7 max-w-xl flex-1 font-mono text-xs`} value={folder} onChange={(event) => setFolder(event.target.value)} />
        <button type="submit" className={buttonClass} disabled={!folder.trim()} title={folder.trim() ? undefined : 'Choose a folder first'}><Search className="size-3.5" />Scan</button>
        <button type="button" className={buttonClass} onClick={async () => { const chosen = await chooseFolder(); if (chosen) scan(chosen); }}><FolderOpen className="size-3.5" />Choose folder…</button>
      </form>
      {!scanned && <Notice>Choose a folder. VibeForge finds compose.yaml, compose.yml, docker-compose.yaml or docker-compose.yml there and in its direct subfolders.</Notice>}
      {discovered.isFetching && <Notice>Scanning…</Notice>}
      {discovered.error && <Notice tone="error">{discovered.error.message}</Notice>}
      {discovered.isSuccess && discovered.data.length === 0 && <Notice>No Compose files in this folder or its direct subfolders.</Notice>}
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        {discovered.data && discovered.data.length > 1 && (
          <nav aria-label="Compose files" className="max-h-48 shrink-0 overflow-y-auto border-b border-border p-2 xl:max-h-none xl:w-64 xl:border-b-0 xl:border-r">
            <ul className="space-y-0.5">
              {discovered.data.map((item) => (
                <li key={item.file}>
                  <button type="button" aria-pressed={entry?.file === item.file} className={`w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-muted ${entry?.file === item.file ? 'bg-muted' : ''}`} title={item.displayFile} onClick={() => setSelected(item.file)}>
                    {item.directory.split(/[\\/]/).pop()}/{item.name}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {entry ? <Project key={`${context}:${entry.file}`} context={context} entry={entry} /> : discovered.data && discovered.data.length > 1 && <Notice>Select a Compose file.</Notice>}
      </div>
    </div>
  );
}
