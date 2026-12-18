'use client';

// The app's environments and the value each one gives a name. Private values go to a file of this computer only.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Environments } from '@/lib/flutter-builder/environments';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { attempt, inputStyle, newId, type Apply } from './ApiFields';
import { builderRequest } from './client';
import { FormDialog } from './FormDialog';

type Row = { key: string; old?: string; name: string; private: boolean; values: Record<string, string> };

/** One private value: typed values go straight to this computer's file and are never shown again. */
function PrivateValue({ label, kept, onSave, busy }: { label: string; kept: boolean; onSave: (value: string | null) => void; busy: boolean }) {
  const [value, setValue] = useState('');
  return (
    <span className="flex min-w-0 items-center gap-1">
      <input type="password" aria-label={label} className={`${inputStyle} font-mono`} autoComplete="off" value={value} maxLength={4096} placeholder={kept ? 'Kept on this computer' : 'Not set here'} onChange={(event) => setValue(event.target.value)} />
      {value ? <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => { onSave(value); setValue(''); }}>Keep</Button>
        : kept && <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => onSave(null)}>Clear</Button>}
    </span>
  );
}

export function EnvironmentsDialog({ projectPath, document, apply, onClose }: { projectPath: string; document: BuilderDocument; apply: Apply; onClose: () => void }) {
  const queryClient = useQueryClient();
  const key = ['flutter-builder-private-values', projectPath];
  const started = Boolean(document.environments?.length);
  const [environments, setEnvironments] = useState(() => document.environments?.map(({ id, name }) => ({ id, name })) ?? [{ id: newId(), name: 'Development' }, { id: newId(), name: 'Staging' }]);
  const [active, setActive] = useState(document.activeEnvironment ?? environments[0].id);
  const [rows, setRows] = useState<Row[]>(() => (document.environmentVariables ?? (started ? [] : [{ name: 'apiBase' }])).map((variable) => ({
    key: newId(), ...(started && { old: variable.name }), name: variable.name, private: Boolean(variable.private), values: Object.fromEntries((document.environments ?? []).map((entry) => [entry.id, entry.values[variable.name] ?? ''])),
  })));
  const [error, setError] = useState('');
  const kept = useQuery({ queryKey: key, retry: false, queryFn: () => builderRequest<Record<string, string[]>>({ action: 'privateValues', projectPath }) });
  const keep = useMutation({
    mutationFn: (change: { set?: { environment: string; name: string; value: string | null }; renames?: Record<string, string> }) => builderRequest<Record<string, string[]>>({ action: 'privateValues', projectPath, ...change }),
    onSuccess: (data) => queryClient.setQueryData(key, data),
    onError: (problem) => setError(problem.message),
  });
  const change = (row: Row, next: Partial<Row>) => setRows((all) => all.map((entry) => (entry === row ? { ...entry, ...next } : entry)));
  const renames = Object.fromEntries(rows.filter((row) => row.old && row.old !== row.name.trim()).map((row) => [row.old!, row.name.trim()]));
  const save = () => {
    const value: Environments = {
      active,
      variables: rows.map((row) => ({ name: row.name.trim(), ...(row.private && { private: true as const }) })),
      environments: environments.map((entry) => ({ id: entry.id, name: entry.name.trim(), values: Object.fromEntries(rows.filter((row) => !row.private && row.values[entry.id]).map((row) => [row.name.trim(), row.values[entry.id].trim()])) })),
    };
    attempt(document, [{ type: 'setEnvironments', value, renames }], apply, () => { if (Object.keys(renames).length) keep.mutate({ renames }); onClose(); }, setError);
  };
  return (
    <FormDialog title="Environments" error={error} clearError={() => setError('')} onClose={onClose}
      description={<>Give each environment its own values, such as the address of its server. Write <code className="font-mono">[env:apiBase]</code> in an API call, or choose the value wherever a variable can be used.</>}
      footer={<>
        {started && <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => attempt(document, [{ type: 'setEnvironments', value: null }], apply, onClose, setError)}><Trash2 />Remove environments</Button>}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" onClick={save}>Save environments</Button>
        </div>
      </>}>
      <div className="space-y-4 text-xs">
        <fieldset className="space-y-1">
          <legend className="pb-1 text-xs font-medium">Environments, and the one Run and Generate use</legend>
          {environments.map((entry, index) => (
            <div key={entry.id} className="flex items-center gap-2">
              <input type="radio" name="active-environment" aria-label={`Use ${entry.name || `environment ${index + 1}`}`} checked={active === entry.id} onChange={() => setActive(entry.id)} />
              <input aria-label={`Environment ${index + 1} name`} className={inputStyle} value={entry.name} maxLength={40} onChange={(event) => { const name = event.target.value; setEnvironments((all) => all.map((other) => (other.id === entry.id ? { ...other, name } : other))); }} />
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete environment ${entry.name}`} disabled={environments.length < 2}
                onClick={() => { const left = environments.filter((other) => other.id !== entry.id); setEnvironments(left); if (active === entry.id) setActive(left[0].id); }}><Trash2 /></Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="xs" onClick={() => setEnvironments([...environments, { id: newId(), name: '' }])}><Plus />Add environment</Button>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="pb-1 text-xs font-medium">Values</legend>
          {rows.map((row, index) => (
            <div key={row.key} data-environment-value={row.name} className="space-y-1.5 rounded-md border border-border p-2">
              <div className="flex items-center gap-2">
                <input aria-label={`Value ${index + 1} name`} placeholder="apiBase" className={`${inputStyle} font-mono`} value={row.name} maxLength={64} onChange={(event) => change(row, { name: event.target.value })} />
                <label className="flex shrink-0 items-center gap-1.5"><input type="checkbox" aria-label={`Value ${index + 1} private`} checked={row.private} onChange={(event) => change(row, { private: event.target.checked })} />Private</label>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete value ${row.name}`} onClick={() => setRows(rows.filter((other) => other !== row))}><Trash2 /></Button>
              </div>
              {environments.map((entry) => (
                <div key={entry.id} className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-2">
                  <span className="truncate text-muted-foreground" title={entry.name}>{entry.name}</span>
                  {row.private
                    ? <PrivateValue label={`${row.name} in ${entry.name}`} kept={Boolean(kept.data?.[entry.id]?.includes(row.old ?? row.name))} busy={keep.isPending || !row.name.trim()}
                        onSave={(value) => keep.mutate({ set: { environment: entry.id, name: row.old ?? row.name.trim(), value } })} />
                    : <input aria-label={`${row.name} in ${entry.name}`} className={`${inputStyle} font-mono`} value={row.values[entry.id] ?? ''} maxLength={2048} onChange={(event) => change(row, { values: { ...row.values, [entry.id]: event.target.value } })} />}
                </div>
              ))}
              {row.private && <p className="text-amber-600 dark:text-amber-400">Kept out of the project files, but not secret: whoever has the built app can read it. Put real secrets in a private API call, where only your server has them.</p>}
            </div>
          ))}
          <Button type="button" variant="outline" size="xs" onClick={() => setRows([...rows, { key: newId(), name: '', private: false, values: {} }])}><Plus />Add value</Button>
        </fieldset>
        <p className="text-muted-foreground">After a change, generate Dart again. A release build asks which environment it is for and contains only that one&apos;s values.</p>
      </div>
    </FormDialog>
  );
}
