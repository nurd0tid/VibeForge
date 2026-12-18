'use client';

// Custom types of the app: enums and records for state variables, with editors for their values.
import { useState } from 'react';
import { Braces, List, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { customTypes, dataTypeOf, isListType, itemTypeOf, jsonOf, listItems, MAX_LIST_ITEMS, scalarOf, typeDefault, enumOf, fieldValueAt, isDataType, isEnumType, typeLabel, typeUsers, withFieldValue, type DataTypeDef, type EnumDef } from '@/lib/flutter-builder/data-types';
import { parseScalar, varTypes, type Scalar, type VarType } from '@/lib/flutter-builder/logic';
import { applyOperations, type BuilderDocument, type BuilderOperation } from '@/lib/flutter-builder/model';
import { FormDialog } from './FormDialog';
import { Select } from './Select';

const inputStyle = 'h-7 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-primary';

/** Options for a type list: the plain types, then the app's own, then lists of them for the fields of a record. */
export function TypeOptions({ document, without, plain = varTypes, lists }: { document: BuilderDocument; without?: VarType; plain?: readonly VarType[]; lists?: boolean }) {
  const own = customTypes(document).filter((type) => type !== without);
  return (
    <>
      {plain.map((type) => <option key={type} value={type}>{type}</option>)}
      {own.length > 0 && <optgroup label="Custom types">{own.map((type) => <option key={type} value={type}>{typeLabel(document, type)}</option>)}</optgroup>}
      {lists && <optgroup label="Lists">{[...plain, ...customTypes(document)].map((type) => <option key={type} value={`list:${type}`}>List of {typeLabel(document, type)}</option>)}</optgroup>}
    </>
  );
}

/** A value of any type: a list for an enum, one input per field for a record. */
export function TypedValue({ document, type, value, label, onChange }: { document: BuilderDocument; type: VarType; value: Scalar; label: string; onChange: (value: Scalar) => void }) {
  if (isEnumType(type) || type === 'bool') {
    const options = isEnumType(type) ? enumOf(document, type)?.values ?? [] : ['false', 'true'];
    return (
      <Select aria-label={label} className={inputStyle} value={String(value)} onChange={(event) => onChange(type === 'bool' ? event.currentTarget.value === 'true' : event.currentTarget.value)}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </Select>
    );
  }
  if (isListType(type)) {
    const of = itemTypeOf(type);
    const items = (listItems(value) ?? []).map((item) => scalarOf(of, item) as Scalar);
    const save = (next: Scalar[]) => onChange(JSON.stringify(next.map((item) => jsonOf(of, item))));
    return (
      <div role="group" aria-label={label} className="min-w-0 space-y-1">
        {items.map((item, index) => (
          <div key={`${items.length}:${index}`} className="flex items-start gap-1">
            <div className="min-w-0 flex-1"><TypedValue document={document} type={of} value={item} label={`${label} item ${index + 1}`} onChange={(next) => save(items.map((entry, at) => (at === index ? next : entry)))} /></div>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${label} item ${index + 1}`} onClick={() => save(items.filter((_, at) => at !== index))}><Trash2 /></Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="xs" className="h-auto min-h-6 max-w-full whitespace-normal py-0.5 text-left" aria-label={`Add an item to ${label}`} disabled={items.length >= MAX_LIST_ITEMS} onClick={() => save([...items, typeDefault(document, of)])}><Plus className="size-3" />{items.length ? 'Item' : 'Empty list. Add an item'}</Button>
      </div>
    );
  }
  const record = dataTypeOf(document, type);
  if (record) {
    return (
      <div role="group" aria-label={label} className="min-w-0 space-y-1 border-l border-border pl-2">
        {record.fields.map((field) => (
          <div key={field.name} className={isDataType(field.type) || isListType(field.type) ? 'space-y-0.5' : 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-1'}>
            <span className="truncate font-mono text-[10px] text-muted-foreground" title={`${field.name}: ${typeLabel(document, field.type)}`}>{field.name}</span>
            <TypedValue document={document} type={field.type} value={fieldValueAt(document, type, value, field.name)} label={`${label} ${field.name}`}
              onChange={(next) => onChange(withFieldValue(document, type, value, field.name, next))} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <input key={String(value)} aria-label={label} className={`${inputStyle} tabular-nums`} defaultValue={String(value)} type={type === 'String' || type === 'Color' ? 'text' : 'number'} step="any"
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => { const next = parseScalar(type, event.currentTarget.value); if (next === undefined) event.currentTarget.value = String(value); else if (next !== value) onChange(next); }} />
  );
}

type Row = { id: string; original?: string; name: string; type: VarType };
type Draft = { kind: 'enum' | 'data'; id: string; isNew: boolean; name: string; rows: Row[] };

function TypeDialog({ document, draft, onClose, apply }: { document: BuilderDocument; draft: Draft; onClose: () => void; apply: (operations: BuilderOperation[]) => void }) {
  const [name, setName] = useState(draft.name);
  const [rows, setRows] = useState(draft.rows);
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const isEnum = draft.kind === 'enum';
  const what = isEnum ? 'value' : 'field';
  const removed = draft.rows.map((row) => row.original).filter((original): original is string => original !== undefined && !rows.some((row) => row.original === original));
  const change = (id: string, part: Partial<Row>) => setRows((current) => current.map((row) => (row.id === id ? { ...row, ...part } : row)));
  const submit = () => {
    const entries = rows.map((row) => ({ ...row, name: row.name.trim() })).filter((row) => row.name || row.original);
    const renames = {
      ...Object.fromEntries(entries.filter((row) => row.original !== undefined && row.original !== row.name).map((row) => [row.original!, row.name])),
      ...(isEnum ? Object.fromEntries(removed.filter((value) => replacements[value]).map((value) => [value, entries.find((row) => row.id === replacements[value])?.name ?? ''])) : {}),
    };
    const head = { id: draft.id, name: name.trim() };
    const operations: BuilderOperation[] = [isEnum
      ? { type: 'setEnum', definition: { ...head, values: entries.map((row) => row.name) }, renames }
      : { type: 'setDataType', definition: { ...head, fields: entries.map((row) => ({ name: row.name, type: row.type })) }, renames }];
    try { applyOperations(document, operations); } catch (problem) { setError(problem instanceof Error ? problem.message : 'The type could not be saved.'); return; }
    apply(operations);
    onClose();
  };
  return (
    <FormDialog title={`${draft.isNew ? 'New' : 'Edit'} ${isEnum ? 'enum' : 'data type'}`} error={error} clearError={() => setError('')} onClose={onClose} className="sm:max-w-lg"
      description={isEnum ? 'A fixed list of values, such as draft, paid and shipped. A state variable of this type always has one of them.' : 'A record with named, typed fields. A field can be another data type, an enum or a list.'}
      footer={<><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="builder-type-form">Save type</Button></>}>
      <form id="builder-type-form" className="space-y-3 text-xs" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <label className="grid gap-1 text-muted-foreground">Name<input aria-label="Type name" autoFocus className={`${inputStyle} font-mono`} placeholder={isEnum ? 'OrderStatus' : 'Address'} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} /></label>
        <fieldset className="space-y-1">
          <legend className="mb-1 text-muted-foreground">{isEnum ? 'Values' : 'Fields'}</legend>
          {rows.map((row, index) => (
            <div key={row.id} className="flex items-center gap-1">
              <input aria-label={`${isEnum ? 'Value' : 'Field'} ${index + 1} name`} className={`${inputStyle} font-mono`} placeholder={isEnum ? 'paid' : 'city'} value={row.name} maxLength={64} onChange={(event) => change(row.id, { name: event.target.value })} />
              {!isEnum && (
                <Select aria-label={`Field ${index + 1} type`} className={`${inputStyle} max-w-40`} value={row.type} onChange={(event) => change(row.id, { type: event.currentTarget.value as VarType })}>
                  <TypeOptions document={document} without={`data:${draft.id}`} lists />
                </Select>
              )}
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${what} ${row.name || index + 1}`} onClick={() => setRows((current) => current.filter((entry) => entry.id !== row.id))}><Trash2 /></Button>
            </div>
          ))}
          <Button type="button" size="xs" variant="outline" onClick={() => setRows((current) => [...current, { id: crypto.randomUUID(), name: '', type: 'String' }])}><Plus className="size-3" />Add {what}</Button>
        </fieldset>
        {isEnum && removed.length > 0 && (
          <fieldset className="space-y-1 rounded-md border border-border p-2">
            <legend className="px-1 text-muted-foreground">Removed values</legend>
            {removed.map((value) => (
              <label key={value} className="grid grid-cols-2 items-center gap-2"><span className="truncate"><span className="font-mono">{value}</span> becomes</span>
                <Select aria-label={`Replace ${value} with`} className={inputStyle} value={replacements[value] ?? ''} onChange={(event) => { const to = event.currentTarget.value; setReplacements((current) => ({ ...current, [value]: to })); }}>
                  <option value="">Nothing (it must be unused)</option>
                  {rows.filter((row) => row.name.trim()).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </Select>
              </label>
            ))}
          </fieldset>
        )}
      </form>
    </FormDialog>
  );
}

/** The app's enums and data types, with the variables and fields that use each. */
export function TypesPanel({ document, busy, apply }: { document: BuilderDocument; busy: boolean; apply: (operations: BuilderOperation[]) => void }) {
  const [draft, setDraft] = useState<Draft>();
  const id = () => crypto.randomUUID();
  const edit = (kind: Draft['kind'], entry?: EnumDef | DataTypeDef) => setDraft({
    kind, id: entry?.id ?? id(), isNew: !entry, name: entry?.name ?? '',
    rows: !entry ? [{ id: id(), name: '', type: 'String' }] : 'values' in entry ? entry.values.map((value) => ({ id: id(), original: value, name: value, type: 'String' as const })) : entry.fields.map((field) => ({ id: id(), original: field.name, ...field })),
  });
  const entries = [...(document.enums ?? []).map((entry) => ['enum', entry] as const), ...(document.dataTypes ?? []).map((entry) => ['data', entry] as const)];
  return (
    <section aria-label="Custom types" className="space-y-1">
      <h3 className="px-1 text-[11px] font-medium text-muted-foreground">Custom types</h3>
      {entries.length > 0 && (
        <ul className="space-y-0.5">
          {entries.map(([kind, entry]) => {
            const type: VarType = `${kind}:${entry.id}`;
            const users = typeUsers(document, type);
            const members = 'values' in entry ? entry.values : entry.fields.map((field) => field.name);
            const Icon = kind === 'enum' ? List : Braces;
            return (
              <li key={type} className="flex items-center gap-1 rounded-md px-1 hover:bg-muted">
                <Icon aria-label={kind === 'enum' ? 'Enum' : 'Data type'} className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 py-1 text-xs" title={users.length ? `Used by ${users.join(', ')}` : 'Not used yet'}><span className="block truncate font-mono">{entry.name}</span><span className="block truncate text-[11px] text-muted-foreground">{members.join(', ')}</span></span>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Edit type ${entry.name}`} disabled={busy} onClick={() => edit(kind, entry)}><Pencil /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete type ${entry.name}`} disabled={busy} onClick={() => apply([{ type: 'removeType', kind, id: entry.id }])}><Trash2 /></Button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-1 px-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => edit('enum')}><Plus className="size-3" />New enum</Button>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => edit('data')}><Plus className="size-3" />New data type</Button>
      </div>
      {draft && <TypeDialog key={draft.id} document={document} draft={draft} onClose={() => setDraft(undefined)} apply={apply} />}
    </section>
  );
}

