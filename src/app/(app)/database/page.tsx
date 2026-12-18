'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Database, Download, FileCode, Loader2, Play, Square, Table2 } from 'lucide-react';
import { ConnectionEditor, ConnectionList } from '@/features/remote/ConnectionProfiles';
import { useConnectionProfiles, useRememberedSelection, workbenchHeaders, workbenchRequest, type DatabaseConnection, type VpsConnection } from '@/features/remote/client';
import { confirmDelete } from '@/lib/confirm-delete';
import { destructiveStatement } from '@/lib/database-read-only';
import { action, ExportForm, ImportForm, PlanView } from './database-tools';
import type { DatabaseResult, ObjectType } from '@/lib/remote/database';
import type { OnMount } from '@monaco-editor/react';
import { useTheme } from 'next-themes';

const Editor = dynamic(() => import('@/components/common/monaco').then((module) => module.Editor), { ssr: false });
type DbObject = { name: string; type: ObjectType; key?: string; arguments?: string };
type Description = { columns: { name: string; type: string; nullable: string; default_value: string | null }[]; metadata: Record<string, unknown>[]; definition?: string; preview?: string };
const objectLabels: Record<ObjectType, string> = { table: 'Tables', view: 'Views', 'materialized view': 'Materialized views', sequence: 'Sequences', function: 'Functions', procedure: 'Procedures' };

function textValue(value: unknown) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function DataGrid({ columns, rows, selected, onToggle }: { columns: string[]; rows: Record<string, unknown>[]; selected?: Set<number>; onToggle?: (index: number | 'all') => void }) {
  return (
    <table className="min-w-full border-separate border-spacing-0 text-left font-mono text-xs">
      <thead className="sticky top-0 bg-muted"><tr>
        {onToggle && <th className="w-8 border-b border-r border-border px-2 py-2"><input type="checkbox" aria-label="Select all rows" checked={rows.length > 0 && selected?.size === rows.length} onChange={() => onToggle('all')} /></th>}
        {columns.map((column, index) => <th key={index} className="whitespace-nowrap border-b border-r border-border px-3 py-2">{column}</th>)}
      </tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className={`hover:bg-muted/35 ${selected?.has(index) ? 'bg-primary/10' : ''}`}>
        {onToggle && <td className="border-b border-r border-border/65 px-2 py-1.5"><input type="checkbox" aria-label={`Select row ${index + 1}`} checked={selected?.has(index) ?? false} onChange={() => onToggle(index)} /></td>}
        {columns.map((column, idx) => {
          const value = textValue(row[column]);
          return <td key={idx} title={value} className={`max-w-80 truncate border-b border-r border-border/65 px-3 py-1.5 ${row[column] == null ? 'text-muted-foreground' : ''}`}>{value}</td>;
        })}</tr>)}</tbody>
    </table>
  );
}

function routeLabel(profile: DatabaseConnection, servers: VpsConnection[]) {
  if (profile.socketPath) return 'Unix socket on this computer';
  if (!profile.vpsId) return `Direct · ${profile.host}:${profile.port}`;
  const server = servers.find((item) => item.id === profile.vpsId);
  return server ? `SSH via ${server.name} · ${profile.host}:${profile.port}` : `SSH tunnel · ${profile.host}:${profile.port}`;
}

const historyKey = (id: string) => `vibeforge.database.history.${id}`;
function loadHistory(id: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey(id)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === 'string').slice(0, 30) : [];
  } catch { return []; }
}

type Ran = { sql: string; page: number; result: DatabaseResult };

function DatabaseDetails({ profile, servers, onEdit }: { profile: DatabaseConnection; servers: VpsConnection[]; onEdit: () => void }) {
  const [connected, setConnected] = useState(profile.hasPassword);
  const [schema, setSchema] = useState('');
  const [object, setObject] = useState<DbObject>();
  const [tab, setTab] = useState<'query' | 'structure'>('query');
  const [sql, setSql] = useState('SELECT 1 AS connection_ok');
  // The query editor follows the app theme, as the Workspace editors do.
  const { resolvedTheme } = useTheme();
  const [ran, setRan] = useState<Ran>();
  const [plan, setPlan] = useState<{ sql: string; plan: unknown }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [running, setRunning] = useState<'query' | 'explain' | null>(null);
  const [pageSize, setPageSize] = useState(100);
  // Query history is saved per connection profile and survives a restart.
  const [history, setHistory] = useState<string[]>(() => (typeof window === 'undefined' ? [] : loadHistory(profile.id)));
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [panel, setPanel] = useState<'export' | 'import' | null>(null);
  const [transaction, setTransaction] = useState<{ sessionId: string; statements: number } | null>(null);
  const active = useRef<{ controller: AbortController; requestId: string } | null>(null);
  const transactionRef = useRef(transaction);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  useEffect(() => { transactionRef.current = transaction; }, [transaction]);
  useEffect(() => () => {
    active.current?.controller.abort();
    // Leaving the connection closes an open transaction; the server rolls back uncommitted changes.
    const open = transactionRef.current;
    if (open) void fetch('/api/remote/database', { method: 'POST', keepalive: true, headers: { ...workbenchHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'release', sessionId: open.sessionId }) });
  }, []);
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

  function remember(query: string) {
    setHistory((previous) => {
      const next = [query, ...previous.filter((entry) => entry !== query)].slice(0, 30);
      try { localStorage.setItem(historyKey(profile.id), JSON.stringify(next)); } catch { /* storage full: keep in memory */ }
      return next;
    });
  }

  async function execute(kind: 'query' | 'explain', query: string, page = 0) {
    if (!query.trim() || active.current || !schemas.data) return;
    // In a transaction Commit asks; MySQL commits DROP, TRUNCATE and ALTER at once even there.
    const mysql = profile.engine === 'mysql';
    const removes = kind === 'query' && !profile.readOnly ? destructiveStatement(query, mysql) : undefined;
    if (removes && (!transaction || (mysql && !removes.includes('WHERE')))) {
      const { isConfirmed } = await confirmDelete(`Run ${removes}?`, `It runs at once on ${profile.database} on ${profile.name} (${routeLabel(profile, servers)}) and cannot be undone here.`, 'Run');
      if (!isConfirmed || active.current) return;
    }
    const controller = new AbortController();
    const requestId = crypto.randomUUID();
    const mine = { controller, requestId };
    active.current = mine;
    setRunning(kind);
    setError('');
    setNotice('');
    if (kind === 'query') { setRan(undefined); setPlan(undefined); }
    try {
      if (kind === 'explain') {
        const data = await call<{ plan: unknown }>({ action: 'explain', sql: query, requestId }, controller.signal);
        if (active.current === mine) setPlan({ sql: query, plan: data.plan });
      } else {
        const result = await call<DatabaseResult & { transaction?: { sessionId: string; statements: number } }>(
          { action: 'query', sql: query, requestId, page, pageSize, ...(transaction && { sessionId: transaction.sessionId }) }, controller.signal);
        // A result that arrives after Cancel or after another run started is dropped.
        if (active.current !== mine || controller.signal.aborted) return;
        setRan({ sql: query, page, result });
        setPlan(undefined);
        setSelected(new Set());
        if (result.transaction) setTransaction(result.transaction);
        if (page === 0) remember(query);
      }
    } catch (problem) {
      if (active.current === mine || controller.signal.aborted) setError(controller.signal.aborted ? 'Query cancelled. The server was asked to stop the statement.' : problem instanceof Error ? problem.message : 'Query failed.');
    } finally {
      if (active.current === mine) active.current = null;
      setRunning(null);
    }
  }

  async function cancel() {
    const current = active.current;
    if (!current) return;
    active.current = null;
    setRan(undefined);
    current.controller.abort();
    setRunning(null);
    setError('Query cancelled. The server was asked to stop the statement.');
    await workbenchRequest('/api/remote/database', { action: 'cancel', requestId: current.requestId }).catch(() => {});
  }

  async function begin() {
    setError('');
    try {
      const { sessionId } = await call<{ sessionId: string }>({ action: 'begin' });
      setTransaction({ sessionId, statements: 0 });
      setNotice('Transaction started. Statements now run in it until you commit or roll back.');
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not start a transaction.'); }
  }

  async function finishTransaction(op: 'commit' | 'rollback') {
    if (!transaction) return;
    const count = transaction.statements;
    const { isConfirmed } = await confirmDelete(op === 'commit' ? 'Commit the transaction?' : 'Roll back the transaction?',
      op === 'commit'
        ? `Save ${count} statement${count === 1 ? '' : 's'} permanently to ${profile.database} on ${profile.name} (${routeLabel(profile, servers)}).`
        : `Discard ${count} statement${count === 1 ? '' : 's'} run in this transaction on ${profile.name}. The database returns to its state before the transaction.`,
      op === 'commit' ? 'Commit' : 'Roll back');
    if (!isConfirmed) return;
    setError('');
    try {
      await call({ action: op, sessionId: transaction.sessionId });
      setNotice(op === 'commit' ? `Committed ${count} statement${count === 1 ? '' : 's'}.` : `Rolled back ${count} statement${count === 1 ? '' : 's'}; nothing was saved.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The transaction did not finish.');
    }
    setTransaction(null);
  }

  function queryText() {
    const selection = editor.current?.getSelection();
    const model = editor.current?.getModel();
    return (selection && model?.getValueInRange(selection).trim()) || sql;
  }

  const result = ran?.result;
  const exportRows = result ? (selected.size ? result.rows.filter((_, index) => selected.has(index)) : result.rows) : [];
  const toggle = (index: number | 'all') => setSelected((current) => {
    if (index === 'all') return current.size === result?.rows.length ? new Set() : new Set(result?.rows.map((_, row) => row));
    const next = new Set(current);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-baseline gap-3"><h1 className="truncate text-sm font-semibold">{profile.name}</h1><p className="truncate font-mono text-xs text-muted-foreground">{profile.engine === 'postgres' ? 'PostgreSQL' : 'MySQL / MariaDB'} · {profile.database} · {routeLabel(profile, servers)}{profile.tls ? ' · TLS' : ''}</p></div>
        <div className="flex shrink-0 gap-2"><button type="button" onClick={onEdit} className={action} disabled={Boolean(transaction)} title={transaction ? 'Commit or roll back the open transaction first' : undefined}>Edit</button>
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
                      {entries.map((entry) => <button key={entry.key || entry.name} type="button" onClick={() => { setObject(entry); setTab('structure'); setPanel(null); }} title={`${entry.type} ${entry.name}${entry.arguments ? `(${entry.arguments})` : ''}`} className={`flex w-full items-center gap-1 rounded px-1 py-1.5 text-left text-xs hover:bg-muted ${object === entry ? 'bg-muted' : ''}`}>
                        <Icon className="size-3 shrink-0 text-amber-700 dark:text-amber-400" /><span className="truncate">{entry.name}{entry.arguments ? `(${entry.arguments})` : ''}</span></button>)}
                    </details>;
                  })}
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
            {(['query', 'structure'] as const).map((value) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => { setTab(value); setPanel(null); }} className={`rounded px-2 py-1 text-sm capitalize ${tab === value ? 'bg-muted' : 'text-muted-foreground hover:bg-muted'}`}>{value}</button>)}
            {transaction && <span role="status" className="ml-3 rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">Transaction open · {transaction.statements} statement{transaction.statements === 1 ? '' : 's'}</span>}
            <span className={`ml-auto text-xs ${profile.readOnly ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400'}`}>{profile.readOnly ? 'Read-only' : 'Writes enabled'}</span>
          </div>
          {tab === 'structure' ? (
            <div className="min-h-0 flex-1 overflow-auto">
              {notice && <p role="status" className="border-b border-border p-3 text-sm">{notice}</p>}
              {description.isFetching && <p className="p-3 text-sm text-muted-foreground">Loading structure…</p>}
              {description.error && <p role="alert" className="p-3 text-sm text-destructive">{description.error.message}</p>}
              {!object && <p className="p-3 text-sm text-muted-foreground">Select a table, view, or routine.</p>}
              {object && description.data && <div>
                <div className="flex items-center justify-between gap-2 border-b border-border p-3"><h2 className="break-all font-mono text-sm">{schema}.{object.name}</h2>
                  <div className="flex gap-2">
                    {object.type === 'table' && <button type="button" className={action} disabled={profile.readOnly} title={profile.readOnly ? 'Read-only profile: edit the connection to allow writes before importing' : undefined} onClick={() => setPanel(panel === 'import' ? null : 'import')}>Import CSV…</button>}
                    {description.data.preview && <button type="button" className={action} onClick={() => {
                      const preview = description.data?.preview;
                      if (preview) { setSql(preview); setTab('query'); void execute('query', preview); }
                    }}>Preview rows</button>}
                  </div></div>
                {panel === 'import' && object.type === 'table' && <ImportForm profileId={profile.id} profileName={profile.name} schema={schema} table={object.name} tableColumns={description.data.columns.map((column) => column.name)}
                  onClose={() => setPanel(null)} onDone={(message) => { setPanel(null); setNotice(message); }} />}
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
              <div className="h-36 shrink-0 border-b border-border"><Editor height="100%" language="sql" theme={resolvedTheme === 'light' ? 'vs' : 'vs-dark'} value={sql} onMount={(instance) => { editor.current = instance; }} onChange={(value) => setSql(value ?? '')} options={{ minimap: { enabled: false }, wordWrap: 'on', scrollBeyondLastLine: false, ariaLabel: 'SQL editor' }} /></div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-2">
                {running ? <button type="button" className={`flex items-center gap-1 ${action}`} onClick={() => void cancel()}><Square className="size-3" />Cancel query</button>
                  : <button type="button" className={`flex items-center gap-1 ${action}`} disabled={!schemas.data || !sql.trim()} title={!schemas.data ? 'Connect to the database first' : sql.trim() ? 'Runs selected SQL if text is selected' : 'Write a query first'} onClick={() => void execute('query', queryText())}><Play className="size-3" />Run query</button>}
                <button type="button" className={action} disabled={!schemas.data || !sql.trim() || Boolean(running)} title={!schemas.data ? 'Connect to the database first' : sql.trim() ? undefined : 'Write a query first'} onClick={() => void execute('explain', queryText())}>Explain</button>
                <label className="flex items-center gap-1 text-xs text-muted-foreground">Page size
                  <select aria-label="Page size" value={pageSize} className="rounded border border-border bg-background px-1 py-1 text-xs" onChange={(event) => setPageSize(Number(event.target.value))}>
                    {[50, 100, 500, 1000].map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
                {history.length > 0 && <select aria-label="Query history" value="" className={`${action} max-w-36 bg-background`} onChange={(event) => setSql(history[Number(event.target.value)] ?? '')}>
                  <option value="" disabled>Query history</option>{history.map((entry, index) => <option key={entry} value={index}>{entry.slice(0, 90)}</option>)}
                </select>}
                {!profile.readOnly && (transaction
                  ? <><button type="button" className={action} disabled={Boolean(running)} onClick={() => void finishTransaction('commit')}>Commit</button>
                    <button type="button" className={action} disabled={Boolean(running)} onClick={() => void finishTransaction('rollback')}>Roll back</button></>
                  : <button type="button" className={action} disabled={!schemas.data || Boolean(running)} title={schemas.data ? undefined : 'Connect to the database first'} onClick={() => void begin()}>Begin transaction</button>)}
                {result?.columns.length ? <button type="button" onClick={() => setPanel(panel === 'export' ? null : 'export')} className={`flex items-center gap-1 ${action}`}><Download className="size-3" />Export…</button> : null}
              </div>
              {panel === 'export' && result && <ExportForm columns={result.columns} rows={exportRows} scope={selected.size ? `${selected.size} selected rows` : `the displayed page`} onClose={() => setPanel(null)} />}
              {result?.page && <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1 text-xs text-muted-foreground">
                <button type="button" className={action} disabled={Boolean(running) || result.page.index === 0} title={result.page.index === 0 ? 'This is the first page' : undefined} onClick={() => ran && void execute('query', ran.sql, ran.page - 1)}>Previous page</button>
                <span role="status">Page {result.page.index + 1} · rows {result.rows.length ? result.page.offset + 1 : 0}–{result.page.offset + result.rows.length}{result.page.hasMore ? ' · more rows' : ' · last page'}</span>
                <button type="button" className={action} disabled={Boolean(running) || !result.page.hasMore} title={result.page.hasMore ? undefined : 'There are no more rows'} onClick={() => ran && void execute('query', ran.sql, ran.page + 1)}>Next page</button>
                {selected.size > 0 && <span>{selected.size} selected</span>}
              </div>}
              <div className="min-h-0 flex-1 overflow-auto">
                {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
                {notice && !error && <p role="status" className="border-b border-border p-3 text-sm">{notice}</p>}
                {plan ? <PlanView plan={plan.plan} sql={plan.sql} onClose={() => setPlan(undefined)} />
                  : result?.columns.length ? <DataGrid columns={result.columns} rows={result.rows} selected={selected} onToggle={toggle} />
                  : result ? <p className="p-3 text-sm text-muted-foreground">{result.affected} rows affected{transaction ? ' in the open transaction (not saved until you commit)' : ''}.</p> : null}
                {result && !result.page && result.truncated && <p className="p-3 text-xs text-muted-foreground">Showing the first {result.rows.length} rows. Statements like SHOW are not paged.</p>}
                {!result && !plan && !error && <p className="p-3 text-sm text-muted-foreground">{running ? (running === 'explain' ? 'Planning query…' : 'Running query…') : 'Query results appear here.'}</p>}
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
