'use client';

import { Plus, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { field, formatBytes, limits, newId, type KeyValue, type Part } from '@/lib/api-workbench-model';

export const inputClass = 'h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60';
export const secretName = /(?:authorization|token|secret|cookie|password|api[-_]?key)/i;

/** An editable name/value table whose rows can be disabled without deleting them. */
export function KeyValueTable({ rows, onChange, label, namePlaceholder = 'Key', valuePlaceholder = 'Value', maskSecrets = true }: {
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  label: string;
  namePlaceholder?: string;
  valuePlaceholder?: string;
  maskSecrets?: boolean;
}) {
  const edit = (index: number, patch: Partial<KeyValue>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  return (
    <div className="grid gap-1.5" data-table={label}>
      {rows.length === 0 && <p className="text-xs text-muted-foreground">No {label.toLowerCase()} yet.</p>}
      {rows.map((row, index) => (
        <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1.5fr)_auto] items-center gap-2" key={row.id}>
          <input type="checkbox" aria-label={`Enable ${label} row ${index + 1}`} checked={row.enabled} className="size-4 accent-primary"
            onChange={(event) => edit(index, { enabled: event.target.checked })} />
          <input className={inputClass} aria-label={`${label} name ${index + 1}`} placeholder={namePlaceholder} value={row.name} maxLength={256}
            onChange={(event) => edit(index, { name: event.target.value })} />
          <input className={`${inputClass} font-mono`} aria-label={`${label} value ${index + 1}`} placeholder={valuePlaceholder} value={row.value}
            type={maskSecrets && secretName.test(row.name) && !/^\{\{.*\}\}$/.test(row.value) ? 'password' : 'text'} autoComplete="off" maxLength={8192}
            onChange={(event) => edit(index, { value: event.target.value })} />
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${label} row ${index + 1}`}
            onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 className="size-3.5" /></Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" className="w-fit" disabled={rows.length >= limits.fields} title={rows.length >= limits.fields ? `Up to ${limits.fields} rows` : undefined}
        onClick={() => onChange([...rows, field()])}><Plus className="size-3.5" /> Add {label.toLowerCase().replace(/s$/, '')}</Button>
    </div>
  );
}

/** Multipart rows: text values or a file the user picks in this session (file contents are never stored). */
export function MultipartTable({ parts, files, onChange, onFile }: {
  parts: Part[];
  files: Map<string, File>;
  onChange: (parts: Part[]) => void;
  onFile: (partId: string, file: File | null, error?: string) => void;
}) {
  const edit = (index: number, patch: Partial<Part>) => onChange(parts.map((part, at) => at === index ? { ...part, ...patch } : part));
  return (
    <div className="grid gap-1.5" data-table="Multipart">
      {parts.length === 0 && <p className="text-xs text-muted-foreground">No multipart fields yet.</p>}
      {parts.map((part, index) => {
        const file = files.get(part.id);
        return (
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1.5fr)_auto] items-center gap-2" key={part.id}>
            <input type="checkbox" aria-label={`Enable multipart field ${index + 1}`} checked={part.enabled} className="size-4 accent-primary"
              onChange={(event) => edit(index, { enabled: event.target.checked })} />
            <input className={inputClass} aria-label={`Multipart name ${index + 1}`} placeholder="Field" value={part.name} maxLength={256}
              onChange={(event) => edit(index, { name: event.target.value })} />
            <select className={inputClass} aria-label={`Multipart type ${index + 1}`} value={part.kind}
              onChange={(event) => edit(index, { kind: event.target.value as Part['kind'], value: '' })}>
              <option value="text">Text</option><option value="file">File</option>
            </select>
            {part.kind === 'text' ? (
              <input className={`${inputClass} font-mono`} aria-label={`Multipart value ${index + 1}`} placeholder="Value" value={part.value} maxLength={8192}
                onChange={(event) => edit(index, { value: event.target.value })} />
            ) : (
              <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border border-dashed px-2 py-1 text-xs focus-within:ring-1 focus-within:ring-ring">
                <Upload className="size-3.5 shrink-0" />
                <span className="truncate" data-file-state={file ? 'chosen' : 'missing'}>
                  {file ? `${file.name} (${formatBytes(file.size)})` : part.fileName ? `Choose ${part.fileName} again` : 'Choose file…'}
                </span>
                <input type="file" className="sr-only" aria-label={`Multipart file ${index + 1}`} onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  if (chosen && chosen.size > 8 * 1024 * 1024) { onFile(part.id, null, `${chosen.name} is larger than 8 MB.`); event.target.value = ''; return; }
                  onFile(part.id, chosen);
                  if (chosen) edit(index, { fileName: chosen.name, contentType: chosen.type, size: chosen.size });
                }} />
              </label>
            )}
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove multipart field ${index + 1}`}
              onClick={() => { onFile(part.id, null); onChange(parts.filter((_, at) => at !== index)); }}><Trash2 className="size-3.5" /></Button>
          </div>
        );
      })}
      <Button type="button" size="sm" variant="outline" className="w-fit" disabled={parts.length >= limits.fields} title={parts.length >= limits.fields ? `Up to ${limits.fields} parts` : undefined}
        onClick={() => onChange([...parts, { id: newId(), name: '', value: '', enabled: true, kind: 'text', fileName: '', contentType: '', size: 0 }])}>
        <Plus className="size-3.5" /> Add field
      </Button>
      <p className="text-xs text-muted-foreground">Files up to 8 MB. File contents are kept only while VibeForge is open and are never saved with the collection.</p>
    </div>
  );
}
