'use client';

import { useMemo, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { workbenchRequest } from '@/features/remote/client';
import { confirmDelete } from '@/lib/confirm-delete';
import { parseCsv, planTree, toCsv, toJsonExport, type PlanNode } from '@/lib/database-read-only';

export const action = 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50';
const field = 'w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm';

type Bridge = { openFolder?: () => Promise<string | null> };
const desktop = () => (typeof window === 'undefined' ? undefined : (window as Window & { vibeforgeDesktop?: Bridge }).vibeforgeDesktop);

function PlanNodeView({ node, depth }: { node: PlanNode; depth: number }) {
  return (
    <li>
      <div className="flex flex-wrap items-baseline gap-2 py-0.5" style={{ paddingLeft: depth * 16 }}>
        <span className="font-medium">{node.label}</span>
        {node.relation && <span className="text-muted-foreground">on {node.relation}</span>}
        {node.cost && <span className="font-mono text-[11px] text-muted-foreground">cost {node.cost}</span>}
        {node.rows !== undefined && <span className="font-mono text-[11px] text-muted-foreground">rows {node.rows}</span>}
      </div>
      {node.children.length > 0 && <ul>{node.children.map((child, index) => <PlanNodeView key={index} node={child} depth={depth + 1} />)}</ul>}
    </li>
  );
}

/** Query plan from the Explain action, as a tree with the raw JSON one click away. */
export function PlanView({ plan, sql, onClose }: { plan: unknown; sql: string; onClose: () => void }) {
  const tree = useMemo(() => planTree(plan), [plan]);
  return (
    <section aria-label="Query plan" className="min-h-0 flex-1 overflow-auto p-3 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate text-sm font-medium">Plan for <span className="font-mono">{sql.slice(0, 120)}</span></h2>
        <button type="button" className={action} onClick={onClose}>Close plan</button>
      </div>
      <p className="mb-2 text-muted-foreground">Estimated plan only. The statement was not executed.</p>
      <ul>{tree.map((node, index) => <PlanNodeView key={index} node={node} depth={0} />)}</ul>
      <details className="mt-3"><summary className="cursor-pointer text-muted-foreground">Raw plan</summary>
        <pre className="mt-1 overflow-x-auto rounded border border-border p-2">{typeof plan === 'string' ? plan : JSON.stringify(plan, null, 2)}</pre></details>
    </section>
  );
}

/** Exports the displayed rows, or only the checked ones, to a folder the user picks. */
export function ExportForm({ columns, rows, scope, onClose }: { columns: string[]; rows: Record<string, unknown>[]; scope: string; onClose: () => void }) {
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const [name, setName] = useState('query-results');
  const [folder, setFolder] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const fileName = `${name.trim()}.${format}`;
  const hasPicker = Boolean(desktop()?.openFolder);

  async function save(overwrite = false): Promise<void> {
    setBusy(true);
    setStatus('');
    try {
      const done = await workbenchRequest<{ path: string; bytes: number }>('/api/remote/database', { action: 'export', folder, fileName, format, columns, rows, overwrite });
      setStatus(`Saved ${rows.length} rows to ${done.path} (${done.bytes} bytes).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The export failed.';
      if (/already exists/.test(message)) {
        const { isConfirmed } = await confirmDelete('Replace the existing file?', `${fileName} already exists in ${folder}. Replacing it overwrites that file with ${rows.length} exported rows.`, 'Replace');
        if (isConfirmed) return save(true);
        setStatus('Kept the existing file. Choose another name to export.');
      } else setStatus(message);
    } finally {
      setBusy(false);
    }
  }

  function download() {
    const text = format === 'csv' ? toCsv(columns, rows) : toJsonExport(columns, rows);
    const url = URL.createObjectURL(new Blob([text], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <form aria-label="Export results" className="grid shrink-0 gap-2 border-b border-border bg-muted/20 p-3 text-sm md:grid-cols-[auto_1fr_auto]" onSubmit={(event) => { event.preventDefault(); if (hasPicker) void save(); else download(); }}>
      <p className="md:col-span-3">Export {scope}: {rows.length} rows × {columns.length} columns.</p>
      <label className="grid gap-1 text-xs">Format<select aria-label="Export format" className={field} value={format} onChange={(event) => setFormat(event.target.value as 'csv' | 'json')}><option value="csv">CSV</option><option value="json">JSON</option></select></label>
      <label className="grid gap-1 text-xs">File name<input aria-label="Export file name" className={field} value={name} onChange={(event) => setName(event.target.value)} /></label>
      {hasPicker && <div className="grid gap-1 text-xs">Folder
        <button type="button" className={action} onClick={async () => setFolder((await desktop()?.openFolder?.()) ?? folder)}>{folder ? 'Change folder' : 'Choose folder'}</button></div>}
      {folder && <p className="truncate font-mono text-xs text-muted-foreground md:col-span-3" title={folder}>{folder}/{fileName}</p>}
      <div className="flex flex-wrap items-center gap-2 md:col-span-3">
        <button type="submit" className={`flex items-center gap-1 ${action}`} disabled={busy || !rows.length || !name.trim() || (hasPicker && !folder)} title={!rows.length ? 'There are no rows to export' : !name.trim() ? 'Enter a file name first' : hasPicker && !folder ? 'Choose a folder first' : undefined}><Download className="size-3" />{hasPicker ? 'Save export' : 'Download'}</button>
        <button type="button" className={action} onClick={onClose}>Close</button>
        {status && <span role="status" className="text-xs text-muted-foreground">{status}</span>}
      </div>
    </form>
  );
}

/** CSV import into one table: preview, column check, explicit confirmation naming the target, one transaction. */
export function ImportForm({ profileId, profileName, schema, table, tableColumns, onDone, onClose }: {
  profileId: string; profileName: string; schema: string; table: string; tableColumns: string[]; onDone: (message: string) => void; onClose: () => void;
}) {
  const [parsed, setParsed] = useState<{ file: string; columns: string[]; rows: string[][] }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const unknown = parsed?.columns.filter((column) => !tableColumns.includes(column)) ?? [];
  const [emptyAsNull, setEmptyAsNull] = useState(true);

  async function choose(file: File | undefined) {
    setError('');
    setParsed(undefined);
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setError('Choose a CSV file under 25 MB.'); return; }
    try { setParsed({ file: file.name, ...parseCsv(await file.text()) }); } catch (problem) { setError(problem instanceof Error ? problem.message : 'The file could not be read.'); }
  }

  async function run() {
    if (!parsed) return;
    const target = `${schema}.${table}`;
    const { isConfirmed } = await confirmDelete('Import rows?', `Insert ${parsed.rows.length} rows from ${parsed.file} into ${target} on ${profileName}. The import runs in one transaction; if any row fails, nothing is added.`, 'Import rows');
    if (!isConfirmed) return;
    setBusy(true);
    setError('');
    try {
      const rows = parsed.rows.map((row) => row.map((value) => (emptyAsNull && value === '' ? null : value)));
      const done = await workbenchRequest<{ inserted: number; target: string }>('/api/remote/database', { action: 'import', id: profileId, schema, table, columns: parsed.columns, rows });
      onDone(`Imported ${done.inserted} rows into ${done.target}.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The import failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Import CSV" className="grid gap-2 border-b border-border bg-muted/20 p-3 text-sm">
      <div className="flex items-center justify-between"><h3 className="font-medium">Import CSV into {schema}.{table}</h3><button type="button" aria-label="Close import" className="rounded p-1 hover:bg-muted" onClick={onClose}><X className="size-4" /></button></div>
      <p className="text-xs text-muted-foreground">The first line must name the columns. Columns: {tableColumns.join(', ')}.</p>
      <input aria-label="CSV file" type="file" accept=".csv,text/csv" className="text-xs" onChange={(event) => void choose(event.target.files?.[0])} />
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={emptyAsNull} onChange={(event) => setEmptyAsNull(event.target.checked)} />Import empty values as NULL</label>
      {parsed && <div className="grid gap-1 text-xs">
        <p>{parsed.rows.length} data rows · columns {parsed.columns.join(', ')}</p>
        {unknown.length > 0 && <p role="alert" className="text-destructive">Not columns of {table}: {unknown.join(', ')}. Rename them in the file.</p>}
        <div className="max-h-32 overflow-auto rounded border border-border"><table className="min-w-full font-mono"><thead><tr>{parsed.columns.map((column) => <th key={column} className="border-b border-border px-2 py-1 text-left">{column}</th>)}</tr></thead>
          <tbody>{parsed.rows.slice(0, 5).map((row, index) => <tr key={index}>{row.map((value, cell) => <td key={cell} className="max-w-48 truncate px-2 py-1">{value}</td>)}</tr>)}</tbody></table></div>
      </div>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div><button type="button" className={`flex items-center gap-1 ${action}`} disabled={!parsed || unknown.length > 0 || busy || !parsed.rows.length} title={!parsed ? 'Choose a file first' : unknown.length ? 'The file has columns this table does not' : parsed.rows.length ? undefined : 'The file has no rows'} onClick={() => void run()}><Upload className="size-3" />{busy ? 'Importing…' : 'Import rows'}</button></div>
    </section>
  );
}
