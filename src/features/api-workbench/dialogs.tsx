'use client';

import { useRef, useState } from 'react';
import { Check, Copy, FileUp, Lock, Play, Plus, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { field, limits, walk, type Collection, type EnvVariable, type Environment, type KeyValue } from '@/lib/api-workbench-model';
import { detectImport, type ImportResult } from '@/lib/api-workbench-formats';
import { apiBridge } from './client';
import { inputClass, KeyValueTable } from './fields';

export function ConfirmDialog({ title, description, action, onConfirm, onClose }: {
  title: string; description: string; action: string; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="destructive" onClick={() => { onConfirm(); onClose(); }}>{action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NameDialog({ title, label, initial, action, onSubmit, onClose }: {
  title: string; label: string; initial: string; action: string; onSubmit: (name: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) { onSubmit(name.trim()); onClose(); } }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <label className="grid gap-1 text-xs">{label}
            <input autoFocus className={inputClass} aria-label={label} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim()} title={name.trim() ? undefined : 'Enter a name first'}>{action}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Choose where a new request is saved: a collection root or one of its folders. */
export function SaveRequestDialog({ collections, initialName, onSave, onCreateCollection, onClose }: {
  collections: Collection[]; initialName: string;
  onSave: (collectionId: string, folderId: string | null, name: string) => void;
  onCreateCollection: (name: string) => string;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(collections[0] ? `${collections[0].id}:` : '');
  const [newCollection, setNewCollection] = useState(collections.length ? '' : 'My collection');
  const options = collections.flatMap((collection) => {
    const rows = [{ value: `${collection.id}:`, label: collection.name }];
    walk(collection.items, (node, parents) => {
      if (node.type === 'folder') rows.push({ value: `${collection.id}:${node.id}`, label: [collection.name, ...parents.map((parent) => parent.name), node.name].join(' / ') });
    });
    return rows;
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          if (target) {
            const [collectionId, folderId] = target.split(':');
            onSave(collectionId, folderId || null, name.trim());
          } else if (newCollection.trim()) {
            onSave(onCreateCollection(newCollection.trim()), null, name.trim());
          } else return;
          onClose();
        }}>
          <DialogHeader><DialogTitle>Save request</DialogTitle><DialogDescription>Saved requests keep their URL, params, headers, auth, body and tests.</DialogDescription></DialogHeader>
          <label className="grid gap-1 text-xs">Request name
            <input autoFocus className={inputClass} aria-label="Request name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs">Save to
            <select className={inputClass} aria-label="Save to collection or folder" value={target} onChange={(event) => setTarget(event.target.value)}>
              {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              <option value="">New collection…</option>
            </select>
          </label>
          {!target && (
            <label className="grid gap-1 text-xs">New collection name
              <input className={inputClass} aria-label="New collection name" value={newCollection} maxLength={120} onChange={(event) => setNewCollection(event.target.value)} />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || (!target && !newCollection.trim())} title={!name.trim() ? 'Enter a name first' : !target && !newCollection.trim() ? 'Choose or name a collection' : undefined}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ImportDialog({ onImport, onClose }: { onImport: (result: ImportResult) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const run = (value: string) => {
    try {
      onImport(detectImport(value));
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The import could not be read.');
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import</DialogTitle>
          <DialogDescription>Paste a cURL command, or a Postman Collection v2.0/v2.1 or Postman environment JSON, or choose a file.</DialogDescription>
        </DialogHeader>
        <textarea aria-label="Import text" spellCheck={false} placeholder={"curl -X POST https://api.example.com/items -H 'Content-Type: application/json' -d '{\"name\":\"demo\"}'"}
          className="min-h-48 w-full resize-y rounded border bg-background p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
          value={text} onChange={(event) => { setText(event.target.value); setError(''); }} />
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}><FileUp className="size-3.5" /> Choose file…</Button>
          <span className="truncate text-xs text-muted-foreground">{fileName}</span>
          <input ref={file} type="file" accept=".json,.txt,.sh,application/json,text/plain" className="sr-only" aria-label="Import file" tabIndex={-1}
            onChange={async (event) => {
              const chosen = event.target.files?.[0];
              event.target.value = '';
              if (!chosen) return;
              if (chosen.size > 4 * 1024 * 1024) { setError('Choose a file up to 4 MB.'); return; }
              setFileName(chosen.name);
              const content = await chosen.text();
              setText(content);
              setError('');
              run(content);
            }} />
        </div>
        {error && <p role="alert" className="text-xs text-destructive" data-import-error>{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={!text.trim()} title={text.trim() ? undefined : 'Paste something to import first'} onClick={() => run(text)}>Import</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ExportDialog({ title, description, content, fileName, onClose }: {
  title: string; description: string; content: string; fileName: string | null; onClose: () => void;
}) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <textarea readOnly aria-label={`${title} content`} spellCheck={false} value={content}
          className="max-h-[50vh] min-h-48 w-full resize-y rounded border bg-muted/30 p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring" />
        {status && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{status}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={async () => {
            setError('');
            try { await navigator.clipboard.writeText(content); setStatus('Copied to the clipboard.'); }
            catch { setError('The clipboard is unavailable. Select the text and copy it instead.'); }
          }}><Copy className="size-3.5" /> Copy</Button>
          {fileName && (
            <Button type="button" onClick={async () => {
              setError('');
              const result = await apiBridge()?.({ action: 'export-file', defaultName: fileName, content });
              if (!result) setError('Saving files needs VibeForge Desktop.');
              else if ('error' in result) setError(result.error);
              else if (result.data) setStatus(`Saved ${result.data}.`);
            }}>Save to file…</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function VariablesDialog({ title, variables, onSave, onClose }: {
  title: string; variables: KeyValue[]; onSave: (variables: KeyValue[]) => void; onClose: () => void;
}) {
  const [rows, setRows] = useState(variables);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Collection variables are saved and exported with the collection. Put tokens and passwords in a secret environment variable instead.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] overflow-auto"><KeyValueTable label="Variables" rows={rows} onChange={setRows} namePlaceholder="name" maskSecrets={false} /></div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={() => { onSave(rows); onClose(); }}>Save variables</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type SecretChange = { variableId: string; value: string | null };

/** Edit an environment. Secret values are written straight to the desktop secret store and never shown again. */
export function EnvironmentDialog({ environment, storedSecrets, secretStorage, onSave, onClose }: {
  environment: Environment; storedSecrets: Set<string>; secretStorage: string;
  onSave: (environment: Environment, secrets: SecretChange[]) => Promise<string | null>; onClose: () => void;
}) {
  const [name, setName] = useState(environment.name);
  const [rows, setRows] = useState<(EnvVariable & { secretInput: string })[]>(() => environment.variables.map((variable) => ({ ...variable, secretInput: '' })));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const edit = (index: number, patch: Partial<EnvVariable & { secretInput: string }>) => setRows(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  const invalid = rows.find((row) => row.name && !/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(row.name));
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Environment</DialogTitle>
          <DialogDescription>
            Use variables as {'{{name}}'} in URLs, params, headers, auth and bodies. {secretStorage === 'encrypted'
              ? 'Secret values are encrypted with this device’s keychain, masked here and left out of exports.'
              : 'This device has no OS keychain encryption, so secret values are kept only until VibeForge closes.'}
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-xs">Environment name
          <input className={inputClass} aria-label="Environment name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="grid max-h-[50vh] gap-1.5 overflow-auto" data-table="Environment variables">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.5fr)_auto_auto] gap-2 px-1 text-xs text-muted-foreground">
            <span className="w-4" /><span>Variable</span><span>Value</span><span>Secret</span><span className="w-7" />
          </div>
          {rows.map((row, index) => {
            const stored = storedSecrets.has(`${environment.id}:${row.id}`);
            return (
              <div key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.5fr)_auto_auto] items-center gap-2">
                <input type="checkbox" className="size-4 accent-primary" aria-label={`Enable variable ${index + 1}`} checked={row.enabled} onChange={(event) => edit(index, { enabled: event.target.checked })} />
                <input className={`${inputClass} font-mono`} aria-label={`Variable name ${index + 1}`} placeholder="baseUrl" value={row.name} maxLength={64} onChange={(event) => edit(index, { name: event.target.value })} />
                {row.secret ? (
                  <input className={`${inputClass} font-mono`} type="password" autoComplete="off" aria-label={`Secret value ${index + 1}`}
                    placeholder={stored ? '•••••• stored — type to replace' : 'Secret value'} value={row.secretInput} maxLength={16384}
                    onChange={(event) => edit(index, { secretInput: event.target.value })} />
                ) : (
                  <input className={`${inputClass} font-mono`} aria-label={`Variable value ${index + 1}`} placeholder="Value" value={row.value} maxLength={8192} onChange={(event) => edit(index, { value: event.target.value })} />
                )}
                <label className="flex items-center justify-center" title="Secret">
                  <input type="checkbox" className="size-4 accent-primary" aria-label={`Secret variable ${index + 1}`} checked={row.secret}
                    onChange={(event) => edit(index, event.target.checked ? { secret: true, secretInput: row.value, value: '' } : { secret: false, value: '', secretInput: '' })} />
                  <Lock className="ml-1 size-3 text-muted-foreground" aria-hidden />
                </label>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove variable ${index + 1}`} onClick={() => setRows(rows.filter((_, at) => at !== index))}><Trash2 className="size-3.5" /></Button>
              </div>
            );
          })}
          <Button type="button" size="sm" variant="outline" className="w-fit" disabled={rows.length >= limits.variables} title={rows.length >= limits.variables ? `An environment holds up to ${limits.variables} variables` : undefined}
            onClick={() => setRows([...rows, { ...field(), secret: false, secretInput: '' }])}><Plus className="size-3.5" /> Add variable</Button>
        </div>
        {invalid && <p role="alert" className="text-xs text-destructive">“{invalid.name}” is not a valid variable name. Use letters, numbers, _, . or -, starting with a letter or _.</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={saving || !name.trim() || Boolean(invalid)} title={!name.trim() ? 'Enter a name first' : invalid ? 'Fix the marked variable first' : undefined} onClick={async () => {
            setSaving(true);
            setError('');
            const kept = new Set(rows.map((row) => row.id));
            const changes: SecretChange[] = [
              ...rows.filter((row) => row.secret && row.secretInput).map((row) => ({ variableId: row.id, value: row.secretInput })),
              ...rows.filter((row) => !row.secret && storedSecrets.has(`${environment.id}:${row.id}`)).map((row) => ({ variableId: row.id, value: null })),
              ...environment.variables.filter((variable) => !kept.has(variable.id) && storedSecrets.has(`${environment.id}:${variable.id}`)).map((variable) => ({ variableId: variable.id, value: null })),
            ];
            const next: Environment = { ...environment, name: name.trim(), variables: rows.map((row) => ({ id: row.id, name: row.name, value: row.secret ? '' : row.value, enabled: row.enabled, secret: row.secret })) };
            const problem = await onSave(next, changes);
            setSaving(false);
            if (problem) setError(problem); else onClose();
          }}>Save environment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type RunRow = { id: string; name: string; method: string; status: number | null; durationMs: number | null; error: string; passed: number; failed: number; state: 'queued' | 'running' | 'done' };

export function RunnerDialog({ title, rows, running, onRun, onStop, onClose }: {
  title: string; rows: RunRow[]; running: boolean; onRun: () => void; onStop: () => void; onClose: () => void;
}) {
  const done = rows.filter((row) => row.state === 'done');
  const passed = done.reduce((sum, row) => sum + row.passed, 0);
  const failed = done.reduce((sum, row) => sum + row.failed, 0);
  const errors = done.filter((row) => row.error).length;
  const time = done.reduce((sum, row) => sum + (row.durationMs ?? 0), 0);
  const finished = !running && done.length > 0;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !running) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Run {title}</DialogTitle>
          <DialogDescription>Requests run one after another, in collection order, with the active environment.</DialogDescription>
        </DialogHeader>
        <ol className="grid max-h-[50vh] gap-1 overflow-auto" data-runner-rows>
          {rows.map((row, index) => (
            <li key={row.id} data-run-state={row.state} className="grid grid-cols-[2rem_4rem_minmax(0,1fr)_auto_auto_auto] items-center gap-2 rounded px-2 py-1 text-xs odd:bg-muted/40">
              <span className="text-muted-foreground">{index + 1}</span>
              <span className="font-mono font-semibold text-primary">{row.method}</span>
              <span className="truncate">{row.name}</span>
              <span className={row.error || (row.status ?? 0) >= 400 ? 'font-mono text-destructive' : 'font-mono'}>
                {row.state === 'queued' ? 'Queued' : row.state === 'running' ? 'Running…' : row.error ? 'Error' : row.status}
              </span>
              <span className="font-mono text-muted-foreground">{row.durationMs !== null ? `${row.durationMs.toFixed(0)} ms` : ''}</span>
              <span className={row.failed ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}>{row.state === 'done' && !row.error ? `${row.passed}/${row.passed + row.failed} tests` : ''}</span>
              {row.error && <span role="alert" className="col-span-6 pl-[6.5rem] text-destructive">{row.error}</span>}
            </li>
          ))}
          {rows.length === 0 && <li className="text-xs text-muted-foreground">There are no requests to run here.</li>}
        </ol>
        {finished && (
          <p role="status" data-runner-summary={`${done.length}|${passed}|${failed}|${errors}`} className={failed || errors ? 'text-sm text-destructive' : 'text-sm text-emerald-700 dark:text-emerald-400'}>
            {failed || errors ? <span>Finished with problems: </span> : <Check className="mr-1 inline size-4" />}
            {done.length} of {rows.length} requests ran · {passed} tests passed · {failed} failed · {errors} request errors · {time.toFixed(0)} ms total
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={running} onClick={onClose}>Close</Button>
          {running ? <Button type="button" variant="destructive" onClick={onStop}><Square className="size-3.5" /> Stop run</Button>
            : <Button type="button" disabled={!rows.length} title={rows.length ? undefined : 'This collection has no requests'} onClick={onRun}><Play className="size-3.5" /> {finished ? 'Run again' : 'Start run'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
