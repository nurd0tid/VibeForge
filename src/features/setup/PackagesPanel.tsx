'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { workbenchRequest } from '@/features/remote/client';
import { useUiStore } from '@/stores/ui.store';

type VersionChange = { name: string; from: string | null; to: string | null; major: boolean };
type Preview = { id: string; manager: string; manifestDiff: string[]; versions: VersionChange[]; majorUpgrades: VersionChange[]; files: { file: string }[]; output: string };
const endpoint = '/api/workspace/packages';
const input = 'rounded-md border border-border bg-background px-2 py-1.5 text-sm';
const button = 'rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-45';

/** Add, remove or upgrade a dependency of the open project with a preview of every file and version change. */
export function PackagesPanel() {
  const project = useUiStore((state) => state.openedFolder?.path ?? '');
  const [op, setOp] = useState<'add' | 'remove' | 'upgrade'>('add');
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [dev, setDev] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [allowMajor, setAllowMajor] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const detected = useQuery({ queryKey: ['packages-manager', project], enabled: Boolean(project), retry: false, queryFn: () => workbenchRequest<{ manager: string }>(endpoint, { action: 'detect', project }) });

  if (!project) return <p className="text-sm text-muted-foreground">Open a project folder to manage its packages.</p>;
  async function runPreview() {
    setBusy('preview'); setMessage(null); setPreview(null); setAllowMajor(false);
    try { setPreview((await workbenchRequest<{ preview: Preview }>(endpoint, { action: 'preview', project, change: { op, name, version: op === 'add' ? version : undefined, dev: op === 'add' ? dev : undefined } })).preview); }
    catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(''); }
  }
  async function apply() {
    if (!preview) return;
    setBusy('apply'); setMessage(null);
    try {
      const result = await workbenchRequest<{ written: string[]; backup: string; install: string }>(endpoint, { action: 'apply', id: preview.id, allowMajor });
      setMessage({ tone: 'ok', text: `Wrote ${result.written.join(', ')}. Backup: ${result.backup}. Run ${result.install} to download the packages.` });
      setPreview(null);
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setBusy(''); }
  }
  return (
    <section aria-label="Project packages" className="space-y-3 text-sm" data-setup-packages>
      <p className="text-xs text-muted-foreground">Project <span className="font-mono">{project}</span>{detected.data ? ` · ${detected.data.manager}` : ''}. Changes run in a temporary copy first; nothing is written until you apply the preview, and no install scripts run.</p>
      {detected.error && <p role="alert" className="text-xs text-destructive">{(detected.error as Error).message}</p>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void runPreview(); }}>
        <label className="text-xs">Change<select aria-label="Package change" className={`${input} block`} value={op} onChange={(event) => setOp(event.target.value as typeof op)}>
          <option value="add">Add</option><option value="remove">Remove</option><option value="upgrade">Upgrade</option></select></label>
        <label className="text-xs">Package{op === 'upgrade' ? ' (empty = all)' : ''}<input aria-label="Package name" className={`${input} block font-mono`} value={name} onChange={(event) => setName(event.target.value)} /></label>
        {op === 'add' && <label className="text-xs">Version (optional)<input aria-label="Package version" placeholder="^1.0.0 or file:../lib" className={`${input} block font-mono`} value={version} onChange={(event) => setVersion(event.target.value)} /></label>}
        {op === 'add' && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={dev} onChange={(event) => setDev(event.target.checked)} />Development only</label>}
        <button type="submit" className={button} disabled={Boolean(busy) || (op !== 'upgrade' && !name.trim())} title={op !== 'upgrade' && !name.trim() ? 'Enter a package name first' : undefined}>{busy === 'preview' ? 'Previewing…' : 'Preview'}</button>
      </form>
      {preview && (
        <div className="space-y-2 rounded-md border border-border p-3" data-package-preview>
          <p className="text-xs">Files to write: {preview.files.map((entry) => entry.file).join(', ') || 'none'}</p>
          {preview.manifestDiff.length > 0 && <pre aria-label="Manifest changes" className="max-h-48 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px]">{preview.manifestDiff.map((line) => <span key={line} className={line.startsWith('+') ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>{line}{'\n'}</span>)}</pre>}
          {preview.versions.length > 0 && (
            <table aria-label="Locked version changes" className="w-full text-left font-mono text-xs"><thead className="text-muted-foreground"><tr><th>Package</th><th>From</th><th>To</th></tr></thead>
              <tbody>{preview.versions.map((entry) => <tr key={entry.name} className={entry.major ? 'text-amber-700 dark:text-amber-400' : ''}><td>{entry.name}</td><td>{entry.from ?? '—'}</td><td>{entry.to ?? 'removed'}{entry.major ? ' (major)' : ''}</td></tr>)}</tbody></table>
          )}
          {preview.majorUpgrades.length > 0 && <label className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300"><input type="checkbox" checked={allowMajor} onChange={(event) => setAllowMajor(event.target.checked)} />Approve {preview.majorUpgrades.length} major-version upgrade(s); they can include breaking changes.</label>}
          <div className="flex gap-2">
            <button type="button" className={button} disabled={Boolean(busy) || !preview.files.length || (preview.majorUpgrades.length > 0 && !allowMajor)} title={!preview.files.length ? 'The preview changes nothing' : preview.majorUpgrades.length > 0 && !allowMajor ? 'Allow the major upgrades first' : undefined} onClick={() => void apply()}>{busy === 'apply' ? 'Applying…' : 'Apply changes'}</button>
            <button type="button" className={button} onClick={() => setPreview(null)}>Discard preview</button>
          </div>
        </div>
      )}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`break-all text-xs ${message.tone === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}>{message.text}</p>}
    </section>
  );
}
