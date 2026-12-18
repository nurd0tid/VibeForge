'use client';

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, FileCode2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { builderRequest, type CustomStatus } from '@/features/flutter-builder/client';
import { customActionStarter, customFunctionStarter, customWidgetStarter } from '@/lib/flutter-builder/dart';
import { defaultValue, varTypes, type StateVariable, type VarType } from '@/lib/flutter-builder/logic';
import { customFilePattern, insertionTarget, type BuilderDocument, type BuilderOperation, type CustomActionDef, type CustomFunctionDef, type CustomWidgetDef } from '@/lib/flutter-builder/model';
import { Select } from './Select';

const inputStyle = 'h-7 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();
const initialFor = (type: VarType): StateVariable['initial'] => defaultValue(type);
const statusText: Record<CustomStatus['state'], string> = {
  ok: 'Code found',
  missing: 'File not found',
  noClass: 'Class not found in the file',
  missingParams: 'Constructor is missing parameters',
};

/**
 * Custom code: widgets written by hand in the project's own Dart files. The Builder records the class, file and typed
 * parameters, places the widget on pages and passes its values, and never writes to the file after creating a starter.
 */
export function CustomWidgetsPanel({ projectPath, document, selectedId, busy, apply, onPlaced }: {
  projectPath: string; document: BuilderDocument; selectedId?: string; busy: boolean;
  apply: (operations: BuilderOperation[], after?: () => void) => void; onPlaced: (id: string) => void;
}) {
  const customs = document.customWidgets ?? [];
  const [name, setName] = useState('');
  const [file, setFile] = useState('');
  const [params, setParams] = useState<{ name: string; type: VarType }[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const status = useQuery({
    queryKey: ['flutter-builder-custom', projectPath, JSON.stringify(customs)],
    enabled: customs.length > 0,
    queryFn: () => builderRequest<CustomStatus[]>({ action: 'customStatus', projectPath, widgets: customs.map((custom) => ({ name: custom.name, file: custom.file, params: (custom.params ?? []).map((param) => param.name) })) }),
    retry: false,
  });
  const fileFor = file.trim() || (name.trim() ? `custom/${snake(name.trim())}.dart` : '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const custom: CustomWidgetDef = { id: crypto.randomUUID(), name: name.trim(), file: fileFor, params: params.filter((param) => param.name.trim()).map((param) => ({ name: param.name.trim(), type: param.type, initial: initialFor(param.type) })) };
    if (!customFilePattern.test(custom.file)) { setError('Use a lowercase .dart path under lib/, outside lib/vibeforge, such as custom/stock_ticker.dart.'); return; }
    apply([{ type: 'setCustomWidget', custom }], () => {
      setName(''); setFile(''); setParams([]);
      // The starter is written only when the file does not exist yet; an existing file is the developer's and stays as it is.
      builderRequest<{ path: string; created: boolean }>({ action: 'createCustomFile', projectPath, file: custom.file, content: customWidgetStarter(custom) })
        .then((result) => { setMessage(result.created ? `Created lib/${custom.file} with starter code. Edit it in Code.` : `lib/${custom.file} already exists and was left unchanged.`); void status.refetch(); })
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'The starter file could not be written.'));
    });
  };
  const place = (custom: CustomWidgetDef) => {
    const target = selectedId ? insertionTarget(document, selectedId, 'CustomWidget') : undefined;
    if (!target) { setError('Select a widget that can take a child, such as a Column, then place the custom widget.'); return; }
    const id = crypto.randomUUID();
    setError('');
    apply([{ type: 'addWidget', id, widgetType: 'CustomWidget', parentId: target.parentId, index: target.index, props: { custom: custom.id } }], () => onPlaced(id));
  };
  return (
    <section aria-label="Custom code" className="space-y-2 border-t border-border/70 p-2">
      <h3 className="flex items-center gap-1.5 px-1 text-xs font-semibold"><FileCode2 className="size-3.5" />Custom code widgets</h3>
      <p className="px-1 text-[11px] text-muted-foreground">Your own Dart widgets in lib/. The Builder places them and passes values; it never changes those files.</p>
      <ul className="space-y-1">
        {customs.map((custom) => {
          const check = status.data?.find((entry) => entry.name === custom.name);
          return (
            <li key={custom.id} className="rounded-md border border-border/70 p-2 text-xs">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate font-mono">{custom.name}</span>
                <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => place(custom)} aria-label={`Place ${custom.name}`}>Place</Button>
                <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Delete ${custom.name}`}
                  onClick={() => { setError(''); apply([{ type: 'removeCustomWidget', id: custom.id }]); }}><Trash2 className="size-3" /></Button>
              </div>
              <p className="truncate font-mono text-[10px] text-muted-foreground">lib/{custom.file}</p>
              {(custom.params ?? []).length > 0 && <p className="truncate text-[10px] text-muted-foreground">{custom.params!.map((param) => `${param.name}: ${param.type}`).join(', ')}</p>}
              {check && (
                <p role="status" className={`mt-1 flex items-center gap-1 text-[11px] ${check.state === 'ok' ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {check.state === 'ok' ? <CircleCheck className="size-3" /> : <CircleAlert className="size-3" />}
                  {statusText[check.state]}{check.missingParams?.length ? `: ${check.missingParams.join(', ')}` : ''}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {status.error && <p role="alert" className="px-1 text-[11px] text-destructive">{status.error.message}</p>}
      <form onSubmit={submit} className="space-y-1.5 rounded-md border border-dashed border-border p-2" aria-label="New custom widget">
        <input aria-label="Custom widget class" className={inputStyle} placeholder="Class name, e.g. StockTicker" value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <input aria-label="Custom widget file" className={`${inputStyle} font-mono`} placeholder={fileFor || 'custom/stock_ticker.dart'} value={file} maxLength={200} onChange={(event) => setFile(event.target.value)} />
        {params.map((param, index) => (
          <div key={index} className="flex gap-1">
            <input aria-label={`Parameter ${index + 1} name`} className={inputStyle} placeholder="name" value={param.name} maxLength={64}
              onChange={(event) => setParams(params.map((entry, at) => (at === index ? { ...entry, name: event.target.value } : entry)))} />
            <Select aria-label={`Parameter ${index + 1} type`} className={`${inputStyle} w-24`} value={param.type}
              onChange={(event) => setParams(params.map((entry, at) => (at === index ? { ...entry, type: event.target.value as VarType } : entry)))}>
              {varTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </Select>
            <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove parameter ${index + 1}`} onClick={() => setParams(params.filter((_, at) => at !== index))}><Trash2 className="size-3" /></Button>
          </div>
        ))}
        <div className="flex gap-1">
          <Button type="button" size="xs" variant="ghost" disabled={params.length >= 20} onClick={() => setParams([...params, { name: '', type: 'String' }])}><Plus className="size-3" />Parameter</Button>
          <Button type="submit" size="xs" variant="outline" className="ml-auto" disabled={busy || !name.trim()}>Add custom widget</Button>
        </div>
      </form>
      {error && <p role="alert" className="px-1 text-[11px] text-destructive">{error}</p>}
      {message && <p role="status" className="px-1 text-[11px] text-muted-foreground">{message}</p>}
    </section>
  );
}

/**
 * Custom code actions: async Dart functions in the project's own files. Actions run them through Run custom code action,
 * pass typed values and read a typed result; the Builder never writes to the file after creating a starter.
 */
/** Labels of the custom action and custom function panels, which share one form. */
const callableText = {
  action: {
    section: 'Custom actions', heading: 'Custom code actions', hint: 'Async Dart functions in lib/ that actions run with Run custom code action.',
    form: 'New custom action', nameLabel: 'Custom action function', fileLabel: 'Custom action file', returnsLabel: 'Custom action returns',
    paramLabel: 'Action parameter', placeholder: 'Function name, e.g. fetchQuote', filePlaceholder: 'custom/actions.dart', submit: 'Add custom action',
  },
  function: {
    section: 'Custom functions', heading: 'Custom code functions', hint: 'Plain Dart functions in lib/ whose results are values: choose them as a Custom function value.',
    form: 'New custom function', nameLabel: 'Custom function name', fileLabel: 'Custom function file', returnsLabel: 'Custom function returns',
    paramLabel: 'Function parameter', placeholder: 'Function name, e.g. formatPrice', filePlaceholder: 'custom/functions.dart', submit: 'Add custom function',
  },
} as const;

export function CustomActionsPanel(props: { projectPath: string; document: BuilderDocument; busy: boolean; apply: (operations: BuilderOperation[], after?: () => void) => void }) {
  return <CustomCallablesPanel {...props} kind="action" />;
}

export function CustomFunctionsPanel(props: { projectPath: string; document: BuilderDocument; busy: boolean; apply: (operations: BuilderOperation[], after?: () => void) => void }) {
  return <CustomCallablesPanel {...props} kind="function" />;
}

function CustomCallablesPanel({ projectPath, document, busy, apply, kind }: {
  projectPath: string; document: BuilderDocument; busy: boolean; apply: (operations: BuilderOperation[], after?: () => void) => void; kind: 'action' | 'function';
}) {
  const text = callableText[kind];
  const customs: (CustomActionDef | CustomFunctionDef)[] = (kind === 'action' ? document.customActions : document.customFunctions) ?? [];
  const [name, setName] = useState('');
  const [file, setFile] = useState('');
  // A function always returns a value; an action may return nothing.
  const [returns, setReturns] = useState<VarType | ''>(kind === 'function' ? 'String' : '');
  const [params, setParams] = useState<{ name: string; type: VarType }[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const status = useQuery({
    queryKey: [`flutter-builder-custom-${kind}s`, projectPath, JSON.stringify(customs)],
    enabled: customs.length > 0,
    queryFn: () => builderRequest<CustomStatus[]>({ action: 'customStatus', projectPath, widgets: customs.map((custom) => ({ kind: kind === 'action' ? 'function' as const : 'pure' as const, name: custom.name, file: custom.file, params: (custom.params ?? []).map((param) => param.name) })) }),
    retry: false,
  });
  const fileFor = file.trim() || (name.trim() ? `custom/${snake(name.trim())}.dart` : '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const base = {
      id: crypto.randomUUID(), name: name.trim(), file: fileFor,
      params: params.filter((param) => param.name.trim()).map((param) => ({ name: param.name.trim(), type: param.type, initial: initialFor(param.type) })),
    };
    if (!customFilePattern.test(base.file)) { setError(`Use a lowercase .dart path under lib/, outside lib/vibeforge, such as ${text.filePlaceholder}.`); return; }
    const created = kind === 'function'
      ? { operation: { type: 'setCustomFunction', custom: { ...base, returns: (returns || 'String') as VarType } } as BuilderOperation, content: customFunctionStarter({ ...base, returns: (returns || 'String') as VarType }) }
      : { operation: { type: 'setCustomAction', custom: { ...base, ...(returns ? { returns } : {}) } } as BuilderOperation, content: customActionStarter({ ...base, ...(returns ? { returns } : {}) }) };
    apply([created.operation], () => {
      setName(''); setFile(''); setParams([]); setReturns(kind === 'function' ? 'String' : '');
      builderRequest<{ path: string; created: boolean }>({ action: 'createCustomFile', projectPath, file: base.file, content: created.content })
        .then((result) => { setMessage(result.created ? `Created lib/${base.file} with starter code. Edit it in Code.` : `lib/${base.file} already exists and was left unchanged; add ${base.name} to it.`); void status.refetch(); })
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'The starter file could not be written.'));
    });
  };
  return (
    <section aria-label={text.section} className="space-y-2 border-t border-border/70 p-2">
      <h3 className="flex items-center gap-1.5 px-1 text-xs font-semibold"><FileCode2 className="size-3.5" />{text.heading}</h3>
      <p className="px-1 text-[11px] text-muted-foreground">{text.hint}</p>
      <ul className="space-y-1">
        {customs.map((custom) => {
          const check = status.data?.find((entry) => entry.name === custom.name);
          return (
            <li key={custom.id} className="rounded-md border border-border/70 p-2 text-xs">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate font-mono">{custom.name}{custom.returns ? ` → ${custom.returns}` : ''}</span>
                <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Delete ${custom.name}`}
                  onClick={() => { setError(''); apply([kind === 'action' ? { type: 'removeCustomAction', id: custom.id } : { type: 'removeCustomFunction', id: custom.id }]); }}><Trash2 className="size-3" /></Button>
              </div>
              <p className="truncate font-mono text-[10px] text-muted-foreground">lib/{custom.file}</p>
              {(custom.params ?? []).length > 0 && <p className="truncate text-[10px] text-muted-foreground">{custom.params!.map((param) => `${param.name}: ${param.type}`).join(', ')}</p>}
              {check && (
                <p role="status" className={`mt-1 flex items-center gap-1 text-[11px] ${check.state === 'ok' ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {check.state === 'ok' ? <CircleCheck className="size-3" /> : <CircleAlert className="size-3" />}
                  {check.state === 'noClass' ? 'Function not found in the file' : check.state === 'missingParams' ? 'Signature is missing parameters' : statusText[check.state]}
                  {check.missingParams?.length ? `: ${check.missingParams.join(', ')}` : ''}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {status.error && <p role="alert" className="px-1 text-[11px] text-destructive">{status.error.message}</p>}
      <form onSubmit={submit} className="space-y-1.5 rounded-md border border-dashed border-border p-2" aria-label={text.form}>
        <input aria-label={text.nameLabel} className={inputStyle} placeholder={text.placeholder} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <input aria-label={text.fileLabel} className={`${inputStyle} font-mono`} placeholder={fileFor || text.filePlaceholder} value={file} maxLength={200} onChange={(event) => setFile(event.target.value)} />
        <Select aria-label={text.returnsLabel} className={inputStyle} value={returns} onChange={(event) => setReturns(event.target.value as VarType | '')}>
          {kind === 'action' && <option value="">Returns nothing</option>}
          {varTypes.map((type) => <option key={type} value={type}>Returns {type}</option>)}
        </Select>
        {params.map((param, index) => (
          <div key={index} className="flex gap-1">
            <input aria-label={`${text.paramLabel} ${index + 1} name`} className={inputStyle} placeholder="name" value={param.name} maxLength={64}
              onChange={(event) => setParams(params.map((entry, at) => (at === index ? { ...entry, name: event.target.value } : entry)))} />
            <Select aria-label={`${text.paramLabel} ${index + 1} type`} className={`${inputStyle} w-24`} value={param.type}
              onChange={(event) => setParams(params.map((entry, at) => (at === index ? { ...entry, type: event.target.value as VarType } : entry)))}>
              {varTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </Select>
            <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${text.paramLabel.toLowerCase()} ${index + 1}`} onClick={() => setParams(params.filter((_, at) => at !== index))}><Trash2 className="size-3" /></Button>
          </div>
        ))}
        <div className="flex gap-1">
          <Button type="button" size="xs" variant="ghost" disabled={params.length >= 20} onClick={() => setParams([...params, { name: '', type: 'String' }])}><Plus className="size-3" />Parameter</Button>
          <Button type="submit" size="xs" variant="outline" className="ml-auto" disabled={busy || !name.trim()}>{text.submit}</Button>
        </div>
      </form>
      {error && <p role="alert" className="px-1 text-[11px] text-destructive">{error}</p>}
      {message && <p role="status" className="px-1 text-[11px] text-muted-foreground">{message}</p>}
    </section>
  );
}
