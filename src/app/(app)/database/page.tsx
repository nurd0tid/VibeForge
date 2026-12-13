'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Database, Download, FileCode, Loader2, Play, Square, Table2 } from 'lucide-react';
import { ConnectionEditor, ConnectionList } from '@/features/remote/ConnectionProfiles';
import { useConnectionProfiles, useRememberedSelection, workbenchRequest, type DatabaseConnection, type VpsConnection } from '@/features/remote/client';
import type { DatabaseResult, ObjectType } from '@/lib/remote/database';
import type { OnMount } from '@monaco-editor/react';

const Editor = dynamic(() => import('@monaco-editor/react').then((module) => module.default), { ssr: false });
type DbObject = { name: string; type: ObjectType; key?: string; arguments?: string };
type Description = { columns: { name: string; type: string; nullable: string; default_value: string | null }[]; metadata: Record<string, unknown>[]; definition?: string; preview?: string };
const objectLabels: Record<ObjectType, string> = { table: 'Tables', view: 'Views', 'materialized view': 'Materialized views', sequence: 'Sequences', function: 'Functions', procedure: 'Procedures' };
const action = 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50';

function textValue(value: unknown) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function DataGrid({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  return (
    <table className="min-w-full border-separate border-spacing-0 text-left font-mono text-xs">
      <thead className="sticky top-0 bg-muted"><tr>{columns.map((column, index) => <th key={index} className="whitespace-nowrap border-b border-r border-border px-3 py-2">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className="hover:bg-muted/35">{columns.map((column, idx) => {
        const value = textValue(row[column]);
        return <td key={idx} title={value} className={`max-w-80 truncate border-b border-r border-border/65 px-3 py-1.5 ${row[column] == null ? 'text-muted-foreground' : ''}`}>{value}</td>;
      })}</tr>)}</tbody>
    </table>
  );
}

function downloadResults(result: DatabaseResult) {
  function cell(value: unknown) {
    const text = value == null ? '' : textValue(value);
    const safe = typeof value === 'string' && /^\s*[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  const rows = [result.columns.map(cell), ...result.rows.map((row) => result.columns.map((column) => cell(row[column])))];
  const url = URL.createObjectURL(new Blob([rows.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'vibeforge-query.csv';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function routeLabel(profile: DatabaseConnection, servers: VpsConnection[]) {
  if (profile.socketPath) return 'Unix socket on this computer';
  if (!profile.vpsId) return `Direct · ${profile.host}:${profile.port}`;
  const server = servers.find((item) => item.id === profile.vpsId);
  return server ? `SSH via ${server.name} · ${profile.host}:${profile.port}` : `SSH tunnel · ${profile.host}:${profile.port}`;
}

function DatabaseDetails({ profile, servers, onEdit }: { profile: DatabaseConnection; servers: VpsConnection[]; onEdit: () => void }) {
  const [connected, setConnected] = useState(profile.hasPassword);
  const [schema, setSchema] = useState('');
  const [object, setObject] = useState<DbObject>();
  const [tab, setTab] = useState<'query' | 'structure'>('query');
  const [sql, setSql] = useState('SELECT 1 AS connection_ok');
  const [result, setResult] = useState<DatabaseResult>();
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const active = useRef<AbortController | null>(null);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const call = <T,>(body: object, signal?: AbortSignal) => workbenchRequest<T>('/api/remote/database', { id: profile.id, ...body }, signal);
  const schemas = useQuery({
    queryKey: ['db-schemas', profile.id], enabled: connected, retry: false,
    queryFn: ({ signal }) => call<{ schemas: string[] }>({ action: 'connect' }, signal),
  });
  const objects = useQuery({
    queryKey: ['db-objects', profile.id, schema], enabled: Boolean(schema && schemas.data), retry: false,
    queryFn: ({ signal }) => call<{ objects: DbObject[]; truncated: boolean }>({ action: 'objects', schema }, signal),
  });
  const description = useQuery({
    queryKey: ['db-description', profile.id, schema, object], enabled: Boolean(schema && object), retry: false,
    queryFn: ({ signal }) => call<Description>({ action: 'describe', schema, ...object }, signal),
  });
  async function run(query: string) {
    if (!query.trim() || active.current || !schemas.data) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setError('');
    setResult(undefined);
    try {
      setResult(await call<DatabaseResult>({ action: 'query', sql: query }, controller.signal));
      setHistory((previous) => [query, ...previous.filter((entry) => entry !== query)].slice(0, 15));
    }
    catch (error) {
      setError(controller.signal.aborted ? 'Query cancelled.' : error instanceof Error ? error.message : 'Query failed.');
    } finally {
      active.current = null;
      setRunning(false);
    }
  }

  function queryText() {
    const selection = editor.current?.getSelection();
    const model = editor.current?.getModel();
    return (selection && model?.getValueInRange(selection).trim()) || sql;
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-baseline gap-3"><h1 className="truncate text-sm font-semibold">{profile.name}</h1><p className="truncate font-mono text-xs text-muted-foreground">{profile.engine === 'postgres' ? 'PostgreSQL' : 'MySQL / MariaDB'} · {profile.database} · {routeLabel(profile, servers)}{profile.tls ? ' · TLS' : ''}</p></div>
        <div className="flex shrink-0 gap-2"><button type="button" onClick={onEdit} className={action}>Edit</button>
          <button type="button" onClick={() => connected ? void schemas.refetch() : setConnected(true)} className={action} disabled={schemas.isFetching}>{schemas.isFetching ? 'Connecting…' : schemas.isError ? 'Retry connection' : schemas.data ? 'Refresh schemas' : 'Connect'}</button></div>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col">
      {connected && schemas.isFetching && !schemas.data && (
        <div className="absolute inset-0 z-10 grid place-content-center gap-2 bg-background text-sm text-muted-foreground">
          <Loader2 className="mx-auto size-5 animate-spin" />
          {profile.vpsId ? `Opening the SSH tunnel to ${profile.database}…` : `Connecting directly to ${profile.database}…`}
        </div>
      )}
      {connected && schemas.isError && !schemas.data && !schemas.isFetching && (
        <div className="absolute inset-0 z-10 grid place-content-center gap-3 bg-background px-6 text-center">
          <p role="alert" className="max-w-md text-sm text-destructive">{schemas.error.message}</p>
          <button type="button" className={`${action} justify-self-center`} onClick={() => void schemas.refetch()}>Retry connection</button>
        </div>
      )}
      {schemas.data && <div className="flex min-h-0 min-w-0 flex-1">
        <nav aria-label="Database schemas" className="w-36 shrink-0 overflow-y-auto border-r border-border p-2 md:w-52">
          {schemas.error && <p role="alert" className="break-words px-1 py-2 text-xs text-destructive">{schemas.error.message}</p>}
          {schemas.data?.schemas.length === 0 && <p className="px-1 text-xs text-muted-foreground">No visible schemas.</p>}
          {schemas.data?.schemas.map((name) => (
            <div key={name}>
              <button type="button" aria-expanded={schema === name} onClick={() => { setSchema(schema === name ? '' : name); setObject(undefined); }} className="flex w-full items-center gap-1 px-1 py-1.5 text-left text-sm hover:bg-muted">
                <ChevronRight className={`size-3 shrink-0 ${schema === name ? 'rotate-90' : ''}`} /><span className="truncate">{name}</span>
              </button>
              {schema === name && (
                <div className="border-l border-border pl-1.5 ml-2">
                  {objects.isFetching && <p className="p-1 text-xs text-muted-foreground">Loading objects…</p>}
                  {objects.error && <p role="alert" className="break-words p-1 text-xs text-destructive">{objects.error.message}</p>}
                  {objects.data?.objects.length === 0 && <p className="p-1 text-xs text-muted-foreground">Schema is empty.</p>}
                  {objects.data?.truncated && <p className="p-1 text-xs text-muted-foreground">Showing the first 500 objects of each type.</p>}
                  {(Object.keys(objectLabels) as ObjectType[]).map((type) => {
                    const entries = objects.data?.objects.filter((entry) => entry.type === type) ?? [];
                    const Icon = type === 'function' || type === 'procedure' ? FileCode : Table2;
                    if (!entries.length) return null;
                    return <details key={type} open={type === 'table' || undefined} className="mb-1 border-b border-border/60 pb-1">
                      <summary className="cursor-pointer px-1 py-1 text-xs text-muted-foreground">{objectLabels[type]} <span className="text-[10px]">{entries.length}</span></summary>
                      {entries.map((entry) => <button key={entry.key || entry.name} type="button" onClick={() => { setObject(entry); setTab('structure'); }} title={`${entry.type} ${entry.name}${entry.arguments ? `(${entry.arguments})` : ''}`} className={`flex w-full items-center gap-1 rounded px-1 py-1.5 text-left text-xs hover:bg-muted ${object === entry ? 'bg-muted' : ''}`}>
                        <Icon className="size-3 shrink-0 text-amber-400" /><span className="truncate">{entry.name}{entry.arguments ? `(${entry.arguments})` : ''}</span></button>)}
                    </details>;
                  })}
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
            {(['query', 'structure'] as const).map((value) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)} className={`rounded px-2 py-1 text-sm capitalize ${tab === value ? 'bg-muted' : 'text-muted-foreground hover:bg-muted'}`}>{value}</button>)}
            <span className={`ml-auto text-xs ${profile.readOnly ? 'text-muted-foreground' : 'text-amber-400'}`}>{profile.readOnly ? 'Read-only' : 'Writes enabled'}</span>
          </div>
          {tab === 'structure' ? (
            <div className="min-h-0 flex-1 overflow-auto">
              {description.isFetching && <p className="p-3 text-sm text-muted-foreground">Loading structure…</p>}
              {description.error && <p role="alert" className="p-3 text-sm text-destructive">{description.error.message}</p>}
              {!object && <p className="p-3 text-sm text-muted-foreground">Select a table, view, or routine.</p>}
              {object && description.data && <div>
                <div className="flex items-center justify-between border-b border-border p-3"><h2 className="break-all font-mono text-sm">{schema}.{object.name}</h2>
                  {description.data.preview && <button className={action} onClick={() => {
                    const preview = description.data?.preview;
                    if (preview) { setSql(preview); setTab('query'); void run(preview); }
                  }}>Preview rows</button>}</div>
                {description.data.columns.length > 0 && <DataGrid columns={['name', 'type', 'nullable', 'default_value']} rows={description.data.columns} />}
                {description.data.metadata.length > 0 && <section>
                  <h3 className="border-y border-border px-3 py-2 text-sm font-medium">Indexes, constraints and triggers</h3>
                  <DataGrid columns={['kind', 'name', 'definition']} rows={description.data.metadata} />
                </section>}
                {description.data.definition && <pre className="overflow-x-auto border-t border-border p-4 text-xs">{description.data.definition}</pre>}
                {!description.data.columns.length && !description.data.definition && <p className="p-3 text-sm text-muted-foreground">The connection has no visible definition for this object.</p>}
              </div>}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="h-36 shrink-0 border-b border-border"><Editor height="100%" language="sql" theme="vs-dark" value={sql} onMount={(instance) => { editor.current = instance; }} onChange={(value) => setSql(value ?? '')} options={{ minimap: { enabled: false }, wordWrap: 'on', scrollBeyondLastLine: false, ariaLabel: 'SQL editor' }} /></div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-2">
                {running ? <button type="button" className={`flex items-center gap-1 ${action}`} onClick={() => active.current?.abort()}><Square className="size-3" />Cancel query</button>
                  : <button type="button" className={`flex items-center gap-1 ${action}`} title="Runs selected SQL if text is selected" disabled={!schemas.data || !sql.trim()} onClick={() => void run(queryText())}><Play className="size-3" />Run query</button>}
                <button type="button" className={action} disabled={!schemas.data || !sql.trim() || running} onClick={() => void run(`EXPLAIN ${queryText()}`)}>Explain</button>
                {history.length > 0 && <select aria-label="Query history" value="" className={`${action} max-w-36 bg-background`} onChange={(event) => setSql(history[Number(event.target.value)] ?? '')}>
                  <option value="" disabled>Query history</option>{history.map((entry, index) => <option key={entry} value={index}>{entry.slice(0, 90)}</option>)}
                </select>}
                {result?.columns.length ? <button type="button" onClick={() => downloadResults(result)} className={`flex items-center gap-1 ${action}`}><Download className="size-3" />Export CSV</button> : null}
                {result && <span className="text-xs text-muted-foreground">{result.columns.length ? `${result.rows.length} rows${result.truncated ? ' shown · truncated' : ''}` : `${result.affected} rows affected`}</span>}
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
                {result?.columns.length ? <DataGrid columns={result.columns} rows={result.rows} /> : null}
                {!result && !error && <p className="p-3 text-sm text-muted-foreground">{running ? 'Running query…' : 'Query results appear here.'}</p>}
              </div>
            </div>
          )}
        </div>
      </div>}
      {!connected && (
        <div className="absolute inset-0 z-10 grid place-content-center gap-2 bg-background text-sm text-muted-foreground">
          Save a password, then connect.
        </div>
      )}
      </div>
    </section>
  );
}

export default function DatabasePage() {
  const { data, isPending, error } = useConnectionProfiles();
  const profiles = (data ?? []).filter((profile): profile is DatabaseConnection => profile.kind === 'database');
  const servers = (data ?? []).filter((profile): profile is VpsConnection => profile.kind === 'vps');
  const { selected, choose, ready } = useRememberedSelection('database', profiles.map((profile) => profile.id), isPending);
  const [editor, setEditor] = useState<'new' | 'edit'>();
  const profile = profiles.find((entry) => entry.id === selected);
  return (
    <div className="flex h-full min-h-0 flex-1">
      <ConnectionList kind="database" profiles={profiles} loading={isPending} error={error?.message} selected={selected} onSelect={(id) => { choose(id); setEditor(undefined); }} onCreate={() => setEditor('new')} />
      {editor ? <ConnectionEditor key={editor === 'new' ? 'new' : selected} kind="database" initial={editor === 'edit' ? profile : undefined} vpsProfiles={servers} onSaved={(id) => { choose(id); setEditor(undefined); }} onCancel={() => setEditor(undefined)} />
        : profile ? <DatabaseDetails key={profile.id} profile={profile} servers={servers} onEdit={() => setEditor('edit')} />
          : !ready || isPending ? <div className="grid min-w-0 flex-1 place-content-center gap-2 p-4 text-center text-sm text-muted-foreground"><Loader2 className="mx-auto size-5 animate-spin" />Opening the saved connection…</div>
          : <div className="grid min-w-0 flex-1 place-content-center gap-3 p-4 text-center text-sm text-muted-foreground"><Database className="mx-auto size-7" />Select a connection or add a PostgreSQL or MySQL database.</div>}
    </div>
  );
}
