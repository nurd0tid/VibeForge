'use client';

import { Fragment, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Database, Download, HardDrive, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { confirmDelete } from '@/lib/confirm-delete';

type Direction = 'local-to-nocodb' | 'nocodb-to-local';
type Counts = Record<string, number>;
interface TableProgress { table: string; label: string; source: number; done: number; created: number; linked: number; orphanLinks: number; droppedFields: string[]; conflicts: number; verified?: number; mismatches?: number }
interface Run { id: number; direction: Direction; status: string; phase: string; startedAt: string; updatedAt: string; progress: Record<string, TableProgress>; report?: { ok: boolean; problems: string[]; notes: string[] } | null; error?: string | null; choice?: string | null }
interface PreviewTable { table: string; label: string; source: number; destination: number; toCreate: number; duplicates: number; alreadyMigrated: number; conflictCount: number; conflicts: { sourceId: number; destId: number; fields: string[] }[]; orphanLinks: number; droppedFields: string[] }
interface Preview { direction: Direction; source: string; destination: string; ok: boolean; blocking: string[]; warnings: string[]; tables: PreviewTable[]; totals: { source: number; toCreate: number; duplicates: number; conflicts: number } }
interface Status {
  mode: 'local' | 'nocodb';
  modeSource: 'saved' | 'existing-nocodb' | 'default';
  dataDir: string;
  local: { file: string; exists: boolean; bytes?: number; counts: Counts | null; problems: string[]; error?: string };
  backups: { name: string; bytes: number; createdAt: string; kind: string }[];
  nocodb: { configured: boolean; baseUrl: string; baseId: string; workspaceId: string; checked: boolean; ok: boolean; problems: string[]; warnings: string[]; missingTables: string[]; missingColumns: Record<string, string[]> };
  migrating: { runId: number } | null;
  migration: Run | null;
}

const LABELS: Record<string, string> = { projects: 'Projects', tasks: 'Tasks', task_plans: 'Plans', schedules: 'Schedule items', daily_logs: 'Daily logs', weekly_logs: 'Weekly logs', agent_runs: 'Agent runs' };
const size = (bytes = 0) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const total = (counts: Counts | null | undefined) => Object.values(counts ?? {}).reduce((sum, n) => sum + n, 0);
const when = (iso: string) => new Date(iso).toLocaleString();

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
  return data as T;
}

function Problem({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /><div className="min-w-0">{children}</div></div>;
}
function Note({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /><div className="min-w-0">{children}</div></div>;
}

export function DataStorageSection() {
  const queryClient = useQueryClient();
  const { data: status, refetch, isLoading, error } = useQuery<Status>({
    queryKey: ['storage-status'],
    queryFn: async () => {
      const res = await fetch('/api/system/storage');
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not read the storage status.');
      return res.json();
    },
  });
  const running = status?.migration?.status === 'running';
  const { data: live } = useQuery<{ run: Run | null }>({
    queryKey: ['storage-migration'],
    queryFn: async () => (await fetch('/api/system/storage/migration')).json(),
    refetchInterval: running ? 800 : false,
    enabled: running,
  });
  const run = (running ? live?.run : null) ?? status?.migration ?? null;
  useEffect(() => {
    if (running && live?.run && live.run.status !== 'running') void refetch();
  }, [running, live?.run, refetch]);

  const [busy, setBusy] = useState<string | null>(null);
  const [direction, setDirection] = useState<Direction>('local-to-nocodb');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [form, setForm] = useState({ baseUrl: '', baseId: '', workspaceId: '', token: '' });
  const [formError, setFormError] = useState<{ field?: string; message: string }>();

  const refreshAll = async () => {
    await refetch();
    for (const key of ['nocodb-status', 'projects', 'tasks', 'plans', 'schedules', 'logs', 'agents']) queryClient.invalidateQueries({ queryKey: [key] });
  };
  const act = async (name: string, work: () => Promise<void>) => {
    setBusy(name);
    try { await work(); } catch (caught) { toast.error(caught instanceof Error ? caught.message : String(caught)); } finally { setBusy(null); }
  };

  const saveConnection = () => act('save', async () => {
    setFormError(undefined);
    const res = await fetch('/api/system/nocodb', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ NOCODB_BASE_URL: form.baseUrl || status?.nocodb.baseUrl || 'https://app.nocodb.com', NOCODB_WORKSPACE_ID: form.workspaceId || status?.nocodb.workspaceId || '', NOCODB_BASE_ID: form.baseId || status?.nocodb.baseId || '', NOCODB_API_TOKEN: form.token }),
    });
    const data = await res.json();
    if (!res.ok) { setFormError({ field: data.field, message: data.error || 'Could not save the NocoDB connection.' }); return; }
    setForm({ baseUrl: '', baseId: '', workspaceId: '', token: '' });
    await refreshAll();
    if (data.reachable && !data.problem) toast.success('NocoDB answered and every table was found.');
    else setFormError({ message: `Saved, but the check failed: ${data.problem ?? 'the base did not answer.'}` });
  });
  const disconnect = () => act('disconnect', async () => {
    const res = await fetch('/api/system/nocodb', { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not disconnect NocoDB.');
    setPreview(null);
    await refreshAll();
    toast.success('NocoDB connection removed from this computer.');
  });
  const setMode = (mode: 'local' | 'nocodb') => act(`mode-${mode}`, async () => {
    if (mode === 'nocodb' && total(status?.local.counts)) {
      const { isConfirmed } = await confirmDelete('Use NocoDB without moving data?', `Local storage has ${total(status?.local.counts)} records. They stay on this computer but are not shown while NocoDB is the provider. To bring them along, use "Move local data to NocoDB" instead.`, 'Use NocoDB');
      if (!isConfirmed) return;
    }
    await post('/api/system/storage', { action: 'set-mode', mode });
    await refreshAll();
    toast.success(mode === 'local' ? 'Projects and tasks are now stored on this computer.' : 'Projects and tasks are now stored in NocoDB.');
  });
  const reconnect = () => act('reconnect', async () => {
    const result = await post<{ ok: boolean; problems: string[] }>('/api/system/storage', { action: 'reconnect' });
    await refreshAll();
    if (result.ok) toast.success('NocoDB answered.'); else toast.error(result.problems.join(' '));
  });
  const backup = () => act('backup', async () => {
    const result = await post<{ backup: { name: string } }>('/api/system/storage', { action: 'backup' });
    await refetch();
    toast.success(`Backup saved: ${result.backup.name}`);
  });
  const restore = (name: string) => act(`restore-${name}`, async () => {
    const { isConfirmed } = await confirmDelete('Restore this backup?', `The local records are replaced by the ones in ${name}. The current local records are saved as a backup first, so this can be undone.`, 'Restore');
    if (!isConfirmed) return;
    await post('/api/system/storage', { action: 'restore-backup', name, confirm: true });
    await refreshAll();
    toast.success('Backup restored.');
  });
  const setAside = () => act('set-aside', async () => {
    const { isConfirmed } = await confirmDelete('Start a new local database?', 'The current database file is kept in the backups folder (renamed, not deleted) and an empty one is started. Restore a backup afterwards if you have one.', 'Start new database');
    if (!isConfirmed) return;
    const result = await post<{ keptAs: string }>('/api/system/storage', { action: 'set-aside', confirm: true });
    await refreshAll();
    toast.success(`Started a new database; the old file is kept as ${result.keptAs}.`);
  });
  const runPreview = () => act('preview', async () => {
    const result = await post<{ preview: Preview }>('/api/system/storage/migration', { action: 'preview', direction });
    setPreview(result.preview);
  });
  const start = () => act('start', async () => {
    await post('/api/system/storage/migration', { action: 'start', direction });
    setPreview(null);
    await refetch();
  });
  const resume = (id: number) => act('resume', async () => { await post('/api/system/storage/migration', { action: 'resume', runId: id }); await refetch(); });
  const cancel = (id: number) => act('cancel', async () => { await post('/api/system/storage/migration', { action: 'cancel', runId: id }); await refreshAll(); });
  const finalize = (id: number, choice: string) => act(`finalize-${choice}`, async () => {
    let confirm: string | undefined;
    if (choice === 'nocodb-only') {
      const { isConfirmed } = await confirmDelete('Delete the local records?', 'Every record was copied to NocoDB and verified. The local copies of projects, tasks, plans, schedules, logs and agent runs are deleted and no backup is kept. This cannot be undone.', 'Delete local records');
      if (!isConfirmed) return;
      confirm = 'delete-local-records';
    }
    if (choice === 'discard-import') {
      const { isConfirmed } = await confirmDelete('Discard the imported records?', 'The records this import created in local storage are removed. NocoDB is not changed and stays the provider.', 'Discard import');
      if (!isConfirmed) return;
    }
    const result = await post<{ backup?: string }>('/api/system/storage/migration', { action: 'finalize', runId: id, choice, confirm });
    await refreshAll();
    toast.success(choice === 'keep-backup' ? `NocoDB is now the provider. Read-only local backup: ${result.backup}` : choice === 'nocodb-only' ? 'NocoDB is now the provider; local records were deleted.' : choice === 'use-local' ? 'Local storage is now the provider.' : 'The import was discarded.');
  });

  if (isLoading) return <Card><CardContent className="py-6 text-sm text-muted-foreground">Reading storage status…</CardContent></Card>;
  if (error || !status) return <Card><CardContent className="space-y-3 py-6"><Problem>{error instanceof Error ? error.message : 'Could not read the storage status.'}</Problem><Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button></CardContent></Card>;

  const localCount = total(status.local.counts);
  const nocoBroken = status.nocodb.configured && status.nocodb.checked && !status.nocodb.ok;
  const sourceText = status.modeSource === 'existing-nocodb' ? 'Kept because NocoDB was already set up on this computer.' : status.modeSource === 'default' ? 'The default: no account or server needed.' : 'Chosen in these settings.';

  return (
    <Card data-testid="data-storage">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary"><Database className="size-5" /></div>
          <div className="min-w-0 flex-1">
            <CardTitle>Data Storage</CardTitle>
            <CardDescription>Where projects, tasks, plans, schedules, logs and agent runs are kept. Code, designs, Flutter projects and app settings always stay in their own files.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <section aria-label="Active provider" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Active provider</p>
              <p className="text-xs text-muted-foreground">{sourceText}</p>
            </div>
            <Badge data-testid="storage-mode" variant="outline" className="gap-1.5 text-sm">
              {status.mode === 'local' ? <HardDrive className="size-3.5" /> : <Database className="size-3.5" />}
              {status.mode === 'local' ? 'Local storage' : 'NocoDB'}
            </Badge>
          </div>
          {status.migrating && <Note>Run {status.migrating.runId} is moving data. Changes to projects and tasks are paused until it finishes.</Note>}
          {status.mode === 'nocodb' && !status.nocodb.configured && <Problem>NocoDB is the provider but no connection is saved, so projects and tasks cannot be read. Save the connection below, or switch to local storage.</Problem>}
          {status.mode === 'nocodb' && nocoBroken && (
            <Problem>
              <p className="font-medium">NocoDB is the provider but cannot be used right now. Nothing is written to local storage instead.</p>
              <ul className="mt-1 list-disc pl-4">{status.nocodb.problems.map((line) => <li key={line}>{line}</li>)}</ul>
            </Problem>
          )}
          <div className="flex flex-wrap gap-2">
            {status.mode === 'nocodb' && <Button size="sm" variant="outline" disabled={!!busy} onClick={reconnect}><RefreshCw className="size-3.5" />Reconnect</Button>}
            {status.mode === 'nocodb' && <Button size="sm" variant="outline" disabled={!!busy || !!status.migrating} onClick={() => setMode('local')}>Use local storage</Button>}
            {status.mode === 'local' && status.nocodb.configured && <Button size="sm" variant="outline" disabled={!!busy || !!status.migrating || !status.nocodb.ok} title={status.nocodb.ok ? undefined : 'NocoDB cannot be reached'} onClick={() => setMode('nocodb')}>Use NocoDB without moving data</Button>}
          </div>
        </section>

        <Separator />

        <section aria-label="Local storage" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Local storage</p>
            <span className="text-xs text-muted-foreground">{status.local.exists ? `${localCount} records · ${size(status.local.bytes)}` : 'Not created yet'}</span>
          </div>
          <p className="break-all font-mono text-[11px] text-muted-foreground" data-testid="storage-location">{status.local.file}</p>
          {status.local.counts && localCount > 0 && (
            <p className="text-xs text-muted-foreground">{Object.entries(status.local.counts).filter(([, n]) => n).map(([table, n]) => `${n} ${LABELS[table]?.toLowerCase() ?? table}`).join(' · ')}</p>
          )}
          {(status.local.error || status.local.problems.length > 0) && (
            <Problem>
              <p className="font-medium">The local database has a problem: {status.local.error ?? status.local.problems.join('; ')}</p>
              <p className="mt-1">Restore a backup below, or start a new database. The current file is kept either way.</p>
              <Button size="sm" variant="outline" className="mt-2" disabled={!!busy} onClick={setAside}>Start a new database</Button>
            </Problem>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!!busy || !status.local.exists} title={status.local.exists ? undefined : 'There are no local records yet'} onClick={backup}>Back up now</Button>
            <a href="/api/system/storage/export" download className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[0.8rem] hover:bg-muted"><Download className="size-3.5" />Export {status.mode === 'local' ? 'local' : 'NocoDB'} data (JSON)</a>
          </div>
          {status.backups.length > 0 && (
            <div className="rounded-md border border-border" data-testid="storage-backups">
              <p className="border-b border-border px-3 py-1.5 text-xs font-medium">Backups (read-only copies)</p>
              <ul className="max-h-48 divide-y divide-border overflow-y-auto">
                {status.backups.map((item) => (
                  <li key={item.name} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                    <span className="min-w-0 truncate"><span className="font-mono">{item.name}</span><span className="ml-2 text-muted-foreground">{item.kind} · {when(item.createdAt)} · {size(item.bytes)}</span></span>
                    <Button size="xs" variant="ghost" disabled={!!busy || !!status.migrating} onClick={() => restore(item.name)}>Restore</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <Separator />

        <section aria-label="NocoDB connection" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">NocoDB connection</p>
              <p className="text-xs text-muted-foreground">Optional. Use it to keep projects and tasks in a NocoDB base you control.</p>
            </div>
            <Badge variant="outline">{!status.nocodb.configured ? 'Not set' : status.nocodb.ok ? 'Connected' : status.nocodb.missingTables.length || Object.keys(status.nocodb.missingColumns).length ? 'Schema incomplete' : 'Not reachable'}</Badge>
          </div>
          {status.nocodb.configured && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              <dt className="text-muted-foreground">Server</dt><dd className="font-mono break-all">{status.nocodb.baseUrl || 'https://app.nocodb.com'}</dd>
              <dt className="text-muted-foreground">Base ID</dt><dd className="font-mono">{status.nocodb.baseId}</dd>
              <dt className="text-muted-foreground">Workspace ID</dt><dd className="font-mono">{status.nocodb.workspaceId || '(not recorded)'}</dd>
              <dt className="text-muted-foreground">Tables</dt>
              <dd>{status.nocodb.checked ? (status.nocodb.missingTables.length ? `Missing: ${status.nocodb.missingTables.join(', ')}` : 'All seven management tables found by name') : 'Not checked'}</dd>
              {Object.entries(status.nocodb.missingColumns).map(([table, columns]) => (<Fragment key={table}><dt className="text-muted-foreground">{table}</dt><dd className="text-destructive">missing {columns.join(', ')}</dd></Fragment>))}
            </dl>
          )}
          {status.mode === 'local' && nocoBroken && <Problem><ul className="list-disc pl-4">{status.nocodb.problems.map((line) => <li key={line}>{line}</li>)}</ul></Problem>}
          {status.nocodb.warnings.map((line) => <Note key={line}>{line}</Note>)}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="noco-url" className="text-xs">Server URL</Label>
              <Input id="noco-url" aria-invalid={formError?.field === 'NOCODB_BASE_URL'} value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder={status.nocodb.baseUrl || 'https://app.nocodb.com'} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="noco-base" className="text-xs">Base ID or base URL</Label>
              <Input id="noco-base" aria-invalid={formError?.field === 'NOCODB_BASE_ID'} value={form.baseId} onChange={(e) => setForm({ ...form, baseId: e.target.value })} placeholder={status.nocodb.baseId || 'p1a2b3c4d5e6f7g, or paste the base URL'} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="noco-workspace" className="text-xs">Workspace ID (optional)</Label>
              <Input id="noco-workspace" aria-invalid={formError?.field === 'NOCODB_WORKSPACE_ID'} value={form.workspaceId} onChange={(e) => setForm({ ...form, workspaceId: e.target.value })} placeholder={status.nocodb.workspaceId || 'w1a2b3c4d5'} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="noco-token" className="text-xs">API token</Label>
              <Input id="noco-token" type="password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder={status.nocodb.configured ? 'Saved. Enter a new one to replace it.' : 'Team & Settings → Tokens'} />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">A base URL looks like <span className="font-mono">app.nocodb.com/#/WORKSPACE_ID/BASE_ID/TABLE_ID</span>: the workspace ID starts with w, the base ID with p, a table ID with m. Tables are matched by name (projects, tasks, task_plans, schedules, daily_logs, weekly_logs, agent_runs; see docs/database/nocodb-schema.md). The token stays on this computer.</p>
          {formError && <Problem>{formError.message}</Problem>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!!busy} onClick={saveConnection}>{busy === 'save' ? 'Saving…' : 'Save and test'}</Button>
            {status.nocodb.configured && status.mode === 'local' && <Button size="sm" variant="outline" disabled={!!busy} onClick={disconnect}>Disconnect</Button>}
            {status.nocodb.configured && status.mode === 'local' && <Button size="sm" variant="outline" disabled={!!busy} onClick={reconnect}><RefreshCw className="size-3.5" />Test again</Button>}
          </div>
        </section>

        <Separator />

        <section aria-label="Move data" className="space-y-3">
          <div>
            <p className="text-sm font-medium">Move data between providers</p>
            <p className="text-xs text-muted-foreground">A one-time copy, checked record by record. Nothing is synchronised afterwards, and nothing in NocoDB is overwritten or deleted.</p>
          </div>
          {!status.nocodb.configured ? (
            <p className="text-xs text-muted-foreground">Save a NocoDB connection first.</p>
          ) : run && run.status === 'running' ? (
            <RunProgress run={run} />
          ) : run && ['failed', 'interrupted', 'verify_failed'].includes(run.status) ? (
            <div className="space-y-2">
              <Problem>
                <p className="font-medium">Run {run.id} ({run.direction === 'local-to-nocodb' ? 'local → NocoDB' : 'NocoDB → local'}) {run.status === 'interrupted' ? 'was interrupted (the app closed while it ran).' : run.status === 'verify_failed' ? 'copied records, but verification found differences.' : 'stopped.'}</p>
                {run.error && <p className="mt-1">{run.error}</p>}
                {run.report?.problems.slice(0, 8).map((line) => <p key={line} className="mt-1">{line}</p>)}
              </Problem>
              <RunTable run={run} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!!busy} onClick={() => resume(run.id)}>Resume</Button>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => cancel(run.id)}>Cancel run</Button>
              </div>
            </div>
          ) : run && run.status === 'verified' ? (
            <div className="space-y-3" data-testid="migration-verified">
              <div className="flex gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />Run {run.id} copied and verified every record ({run.direction === 'local-to-nocodb' ? 'local → NocoDB' : 'NocoDB → local'}).</div>
              <RunTable run={run} />
              {run.report?.notes.map((line) => <Note key={line}>{line}</Note>)}
              {run.direction === 'local-to-nocodb' ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChoiceButton title="Keep Local Backup" text="Switch to NocoDB and keep a read-only backup file of the local records. The backup is never written to." disabled={!!busy} onClick={() => finalize(run.id, 'keep-backup')} />
                  <ChoiceButton title="Use NocoDB Only" text="Switch to NocoDB and delete the local records. Asks for confirmation; no backup is kept." destructive disabled={!!busy} onClick={() => finalize(run.id, 'nocodb-only')} />
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChoiceButton title="Use local storage" text="Switch the provider to local storage. NocoDB keeps its records." disabled={!!busy} onClick={() => finalize(run.id, 'use-local')} />
                  <ChoiceButton title="Discard the import" text="Remove the records this copy created locally and stay on NocoDB." destructive disabled={!!busy} onClick={() => finalize(run.id, 'discard-import')} />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {run?.status === 'finalized' && <p className="text-xs text-muted-foreground">Last run {run.id} finished ({run.choice?.replace('-', ' ')}) on {when(run.updatedAt)}.</p>}
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="sr-only">Direction</legend>
                {(['local-to-nocodb', 'nocodb-to-local'] as const).map((value) => (
                  <label key={value} className={`flex cursor-pointer gap-2 rounded-md border px-3 py-2 text-xs ${direction === value ? 'border-primary bg-primary/5' : 'border-border'}`}>
                    <input type="radio" name="storage-direction" value={value} checked={direction === value} onChange={() => { setDirection(value); setPreview(null); }} />
                    <span><span className="block font-medium">{value === 'local-to-nocodb' ? 'Move local data to NocoDB' : 'Copy NocoDB data to local storage'}</span>
                      <span className="text-muted-foreground">{value === 'local-to-nocodb' ? `${localCount} local records` : 'Export the NocoDB base into this computer'}</span></span>
                  </label>
                ))}
              </fieldset>
              <Button size="sm" variant="outline" disabled={!!busy || !!status.migrating} onClick={runPreview}>{busy === 'preview' ? 'Checking…' : 'Check and preview'}</Button>
              {preview && <PreviewView preview={preview} busy={!!busy} onStart={start} />}
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function ChoiceButton({ title, text, destructive, disabled, onClick }: { title: string; text: string; destructive?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`rounded-md border px-3 py-2 text-left text-xs transition-colors hover:bg-muted disabled:opacity-50 ${destructive ? 'border-destructive/40' : 'border-primary/40'}`}>
      <span className={`block text-sm font-medium ${destructive ? 'text-destructive' : ''}`}>{title}</span>
      <span className="text-muted-foreground">{text}</span>
    </button>
  );
}

function PreviewView({ preview, busy, onStart }: { preview: Preview; busy: boolean; onStart: () => void }) {
  return (
    <div className="space-y-2" data-testid="migration-preview">
      {preview.blocking.map((line) => <Problem key={line}>{line}</Problem>)}
      {preview.ok && (
        <>
          <table className="w-full text-xs">
            <thead className="text-muted-foreground"><tr className="text-left"><th className="py-1 font-medium">Records</th><th className="font-medium">{preview.source}</th><th className="font-medium">{preview.destination} now</th><th className="font-medium">To copy</th><th className="font-medium">Duplicates</th><th className="font-medium">Conflicts</th></tr></thead>
            <tbody>
              {preview.tables.map((row) => (
                <tr key={row.table} className="border-t border-border">
                  <td className="py-1">{row.label}</td><td>{row.source}</td><td>{row.destination}</td><td>{row.toCreate}</td>
                  <td>{row.duplicates + row.alreadyMigrated}</td><td className={row.conflictCount ? 'text-amber-700 dark:text-amber-400' : ''}>{row.conflictCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">{preview.totals.toCreate} records will be copied. {preview.totals.duplicates} already exist in {preview.destination} and are linked instead of copied again.</p>
          {preview.tables.flatMap((row) => row.conflicts.slice(0, 3).map((conflict) => (
            <p key={`${row.table}-${conflict.sourceId}`} className="text-[11px] text-muted-foreground">{row.label} {conflict.sourceId} ↔ {preview.destination} {conflict.destId}: differs in {conflict.fields.join(', ')} ({preview.destination} version kept)</p>
          )))}
          {preview.warnings.map((line) => <Note key={line}>{line}</Note>)}
          <Button size="sm" disabled={busy} onClick={onStart}>Start {preview.direction === 'local-to-nocodb' ? 'moving to NocoDB' : 'copying to local storage'}</Button>
        </>
      )}
    </div>
  );
}

function RunProgress({ run }: { run: Run }) {
  const rows = Object.values(run.progress);
  const done = rows.reduce((sum, row) => sum + row.done, 0);
  const all = rows.reduce((sum, row) => sum + row.source, 0) || 1;
  return (
    <div className="space-y-2" data-testid="migration-progress">
      <p className="text-xs">Run {run.id}: {run.phase === 'verify' ? 'verifying' : 'copying'} records…</p>
      <Progress value={Math.min(100, Math.round((done / all) * 100))} />
      <RunTable run={run} />
    </div>
  );
}

function RunTable({ run }: { run: Run }) {
  const rows = Object.values(run.progress);
  if (!rows.length) return null;
  return (
    <table className="w-full text-xs" data-testid="migration-report">
      <thead className="text-muted-foreground"><tr className="text-left"><th className="py-1 font-medium">Records</th><th className="font-medium">Source</th><th className="font-medium">Copied</th><th className="font-medium">Linked</th><th className="font-medium">Verified</th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.table} className="border-t border-border">
            <td className="py-1">{row.label}</td><td>{row.source}</td><td>{row.created}</td><td>{row.linked}</td>
            <td className={row.mismatches ? 'text-destructive' : ''}>{row.verified ?? '—'}{row.mismatches ? ` (${row.mismatches} differ)` : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
