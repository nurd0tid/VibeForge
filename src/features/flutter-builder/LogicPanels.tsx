'use client';

import { languageNames } from '@/lib/flutter-builder/localization';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  actionLabels, variablesOf, appLevel, assignable, findBlock, bindableTypes, bindableTo, outputsRead, renameOutput, repeatableTypes, resettableTypes, comparisonLabels, defaultValue, MAX_ACTION_DEPTH, MAX_BRANCHES, MAX_TERMS, animateOperationLabels, animateOperations, renameItem, type AnimateOperation, pagedTypes, refreshableTypes, pageViewOperationLabels, pageViewOperations, parseScalar, timerOperationLabels, timerOperations, hapticStyleLabels, hapticStyles, settableTypes, triggerLabels, varTypes, widgetValueTypes,
  type PageViewOperation, type TimerOperation, type HapticStyle,
  type Action, type ActionBlock, type ActionType, type Comparison, type Condition, type ItemBinding, type Scalar, type StateVariable, type Term, type ValueSource, type VarRef, type VarScope, type VarType, type WidgetQuery,
} from '@/lib/flutter-builder/logic';
import { builderMismatch, componentOf, MAX_CONDITIONAL_CASES, widgetDef, type BuilderDocument, type BuilderOperation, type ConditionalCase, type Page, type PropDef, type PropValue } from '@/lib/flutter-builder/model';
import { operationDef } from '@/lib/flutter-builder/backend';
import { responseFieldLabels, type ApiCall } from '@/lib/flutter-builder/api';
import { fieldOf, fieldPaths, isCustomType, isDataType, isEnumType, isListType, itemTypeOf, typeDefault, typeLabel } from '@/lib/flutter-builder/data-types';
import { stateManagementLabels, stateManagements, type StateManagement } from '@/lib/flutter-builder/state-management';
import { Select } from './Select';
import { TypedValue, TypeOptions, TypesPanel } from './TypesPanel';

const inputStyle = 'h-7 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-primary';
/** `app:order.address.city`: a variable, or with dots one field of a record variable. */
export const refKey = (ref: VarRef) => `${ref.scope}:${ref.name}${ref.field ? `.${ref.field}` : ''}`;
export const refLabel = (ref: VarRef) => refKey(ref).replace(':', '.');
export const parseRef = (key: string): VarRef | null => {
  const [scope, path] = key.split(':');
  const [name, ...field] = (path ?? '').split('.');
  return scope && name ? { scope: scope as VarScope, name, ...(field.length ? { field: field.join('.') } : {}) } : null;
};
/** The reference to a variable as scopedVariables lists it, where a record's fields have dotted names. */
const toRef = (variable: { scope: VarScope; name: string }): VarRef => parseRef(refKey(variable))!;
const show = (value: string | number | boolean) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

/** A default as a short text: a record and a list say only what they are. */
const showTyped = (document: BuilderDocument, type: VarType, value: string | number | boolean) =>
  (isDataType(type) ? `a ${typeLabel(document, type)}` : isEnumType(type) ? String(value) : show(value));

/** Every variable visible from a page or component: component parameters, its own state, then app state. A record is followed by its fields. */
export function scopedVariables(document: BuilderDocument, page: Page): (StateVariable & { scope: VarScope })[] {
  const variables = [
    ...(page.params ?? []).map((variable) => ({ ...variable, scope: 'param' as const })),
    ...(page.state ?? []).map((variable) => ({ ...variable, scope: 'page' as const })),
    ...(document.appState ?? []).map((variable) => ({ ...variable, scope: 'app' as const })),
    ...(['auth', 'env'] as const).flatMap((scope) => variablesOf(document, scope).map((variable) => ({ ...variable, scope }))),
  ];
  return variables.flatMap((variable) => [variable, ...fieldPaths(document, variable.type).map(({ path }) => ({ ...fieldOf(document, variable, path)!, scope: variable.scope }))]);
}

function VariableRow({ document, variable, scope, busy, requirable, persistable, apply }: {
  document: BuilderDocument; variable: StateVariable; scope: string; busy: boolean; requirable?: boolean; persistable?: boolean; apply: (variable: StateVariable | null) => void;
}) {
  const commitName = (name: string) => { if (name !== variable.name) apply({ ...variable, name }); };
  const commitInitial = (raw: string) => {
    const initial = parseScalar(variable.type, raw);
    if (initial !== undefined && initial !== variable.initial) apply({ ...variable, initial });
  };
  return (
    <li className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-1">
      <input aria-label={`${scope} variable ${variable.name} name`} className={`${inputStyle} font-mono`} defaultValue={variable.name} maxLength={64}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => commitName(event.currentTarget.value.trim())} />
      <span className="max-w-24 truncate font-mono text-[10px] text-muted-foreground" title={typeLabel(document, variable.type)}>{typeLabel(document, variable.type)}</span>
      {isEnumType(variable.type) ? (
        <TypedValue document={document} type={variable.type} value={variable.initial} label={`${scope} variable ${variable.name} initial value`} onChange={(initial) => apply({ ...variable, initial })} />
      ) : isDataType(variable.type) ? <span /> : variable.type === 'bool' ? (
        <Select aria-label={`${scope} variable ${variable.name} initial value`} className={inputStyle} value={String(variable.initial)} onChange={(event) => commitInitial(event.currentTarget.value)}>
          <option value="false">false</option><option value="true">true</option>
        </Select>
      ) : (
        <input aria-label={`${scope} variable ${variable.name} initial value`} className={`${inputStyle} tabular-nums`} defaultValue={String(variable.initial)}
          type={variable.type === 'String' || variable.type === 'Color' ? 'text' : 'number'} step="any"
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => commitInitial(event.currentTarget.value)} />
      )}
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete ${scope.toLowerCase()} variable ${variable.name}`} disabled={busy} onClick={() => apply(null)}><Trash2 /></Button>
      {isDataType(variable.type) && (
        <fieldset disabled={busy} className="col-span-4 min-w-0 pl-1">
          <TypedValue document={document} type={variable.type} value={variable.initial} label={`${scope} variable ${variable.name}`} onChange={(initial) => apply({ ...variable, initial })} />
        </fieldset>
      )}
      {requirable && (
        <label className="col-span-4 flex items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
          <input type="checkbox" aria-label={`${scope} variable ${variable.name} required`} checked={Boolean(variable.required)} disabled={busy}
            onChange={(event) => { const { required: _old, ...rest } = variable; void _old; apply(event.currentTarget.checked ? { ...rest, required: true } : rest); }} />
          Required: every Navigate action must pass it
        </label>
      )}
      {persistable && (
        <label className="col-span-4 flex items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
          <input type="checkbox" aria-label={`${scope} variable ${variable.name} constant`} checked={Boolean(variable.constant)} disabled={busy || Boolean(variable.persisted)}
            onChange={(event) => { const { constant: _old, ...rest } = variable; void _old; apply(event.currentTarget.checked ? { ...rest, constant: true } : rest); }} />
          Constant: fixed in the app, so no action can change it
        </label>
      )}
      {persistable && !variable.constant && (
        <label className="col-span-4 flex items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
          <input type="checkbox" aria-label={`${scope} variable ${variable.name} persisted`} checked={Boolean(variable.persisted)} disabled={busy}
            onChange={(event) => { const { persisted: _old, ...rest } = variable; void _old; apply(event.currentTarget.checked ? { ...rest, persisted: true } : rest); }} />
          Persisted: saved on the device and restored when the app starts
        </label>
      )}
    </li>
  );
}

/** `label` names the list in accessible names: Page, Component, App or Parameter. */
function VariableList({ document, title, label, variables, busy, requirable, onAdd, onChange }: {
  document: BuilderDocument; title: string; label: 'Page' | 'Component' | 'App' | 'Parameter' | 'Block'; variables: StateVariable[]; busy: boolean; requirable?: boolean;
  onAdd: (variable: StateVariable) => void; onChange: (name: string, variable: StateVariable | null) => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<VarType>(label === 'Parameter' ? 'String' : 'int');
  const [initial, setInitial] = useState('');
  const scope = label.toLowerCase();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = initial === '' ? typeDefault(document, type) : isEnumType(type) ? initial : parseScalar(type, initial);
    if (!name.trim() || value === undefined) return;
    onAdd({ name: name.trim(), type, initial: value });
    setName('');
    setInitial('');
  };
  return (
    <div className="space-y-1">
      <h3 className="px-1 text-[11px] font-medium text-muted-foreground">{title}</h3>
      {variables.length > 0 && (
        <ul className="space-y-1">
          {variables.map((variable) => (
            <VariableRow document={document} key={`${variable.name}:${variable.type}:${String(variable.initial)}:${String(variable.required)}:${String(variable.persisted)}:${String(variable.constant)}`} variable={variable} scope={label} busy={busy} requirable={requirable} persistable={label === 'App'} apply={(next) => onChange(variable.name, next)} />
          ))}
        </ul>
      )}
      <form className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-1" onSubmit={submit}>
        <input aria-label={`New ${scope} variable name`} placeholder="name" className={`${inputStyle} font-mono`} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <Select aria-label={`New ${scope} variable type`} className={`${inputStyle} w-auto`} value={type} onChange={(event) => { setType(event.currentTarget.value as VarType); setInitial(''); }}>
          {label !== 'Block' ? <TypeOptions document={document} /> : varTypes.map((option) => <option key={option} value={option}>{option}</option>)}
        </Select>
        {isEnumType(type) ? (
          <TypedValue document={document} type={type} value={initial || typeDefault(document, type)} label={`New ${scope} variable initial value`} onChange={(next) => setInitial(String(next))} />
        ) : isDataType(type) ? <span className="truncate text-[11px] text-muted-foreground">Set after adding</span> : type === 'bool' ? (
          <Select aria-label={`New ${scope} variable initial value`} className={inputStyle} value={initial || 'false'} onChange={(event) => setInitial(event.currentTarget.value)}>
            <option value="false">false</option><option value="true">true</option>
          </Select>
        ) : (
          <input aria-label={`New ${scope} variable initial value`} placeholder={show(defaultValue(type))} className={inputStyle} value={initial}
            type={type === 'String' || type === 'Color' ? 'text' : 'number'} step="any" onChange={(event) => setInitial(event.target.value)} />
        )}
        <Button type="submit" variant="outline" size="icon-xs" aria-label={`Add ${scope} variable`} disabled={busy || !name.trim()}><Plus /></Button>
      </form>
    </div>
  );
}

/** Component parameters, page or component state and app state, like the reference's state management panel. */
export function StatePanel({ document, page, busy, apply }: {
  document: BuilderDocument; page: Page; busy: boolean; apply: (operations: BuilderOperation[]) => void;
}) {
  return (
    <section aria-label="State" className="space-y-2">
      <h2 className="px-1 text-xs font-semibold">State</h2>
      <label className="block space-y-1 px-1 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">Flutter state management</span>
        <Select aria-label="Flutter state management" className={inputStyle} value={document.stateManagement ?? 'native'} disabled={busy}
          onChange={(event) => apply([{ type: 'setStateManagement', manager: event.currentTarget.value as StateManagement }])}>
          {stateManagements.map((manager) => <option key={manager} value={manager}>{stateManagementLabels[manager]}</option>)}
        </Select>
        <span className="block">The choice is saved in this project and changes generated Dart. External package choices are surfaced as missing dependencies before writing.</span>
      </label>
      <VariableList document={document} title={page.component ? `Parameters · ${page.name} (default values)` : `Page parameters · ${page.name} (passed by Navigate)`} label="Parameter" variables={page.params ?? []} busy={busy} requirable={!page.component}
        onAdd={(variable) => apply([{ type: 'addVariable', scope: 'param', pageId: page.id, variable }])}
        onChange={(name, variable) => apply([variable
          ? { type: 'updateVariable', scope: 'param', pageId: page.id, name, variable }
          : { type: 'removeVariable', scope: 'param', pageId: page.id, name }])} />
      <VariableList document={document} title={`${page.component ? 'Component' : 'Page'} state · ${page.name}`} label={page.component ? 'Component' : 'Page'} variables={page.state ?? []} busy={busy}
        onAdd={(variable) => apply([{ type: 'addVariable', scope: 'page', pageId: page.id, variable }])}
        onChange={(name, variable) => apply([variable
          ? { type: 'updateVariable', scope: 'page', pageId: page.id, name, variable }
          : { type: 'removeVariable', scope: 'page', pageId: page.id, name }])} />
      <VariableList document={document} title="App state" label="App" variables={document.appState ?? []} busy={busy}
        onAdd={(variable) => apply([{ type: 'addVariable', scope: 'app', variable }])}
        onChange={(name, variable) => apply([variable ? { type: 'updateVariable', scope: 'app', name, variable } : { type: 'removeVariable', scope: 'app', name }])} />
      <TypesPanel document={document} busy={busy} apply={apply} />
      <label className="flex items-start gap-1.5 px-1 text-[11px] text-muted-foreground">
        <input type="checkbox" className="mt-0.5" aria-label="Secure persisted fields" aria-describedby="builder-secure-persisted-note" checked={Boolean(document.securePersisted)} disabled={busy}
          onChange={(event) => apply([{ type: 'setSecurePersisted', enabled: event.currentTarget.checked }])} />
        <span>
          Secure persisted fields
          <span id="builder-secure-persisted-note" className="block">
            {document.securePersisted
              ? 'Persisted values are encrypted with flutter_secure_storage. Values saved in plain preferences move there on first start. Turning this off starts persisted values from their initial values, because the app no longer reads secure storage.'
              : 'Persisted values use shared_preferences, which is not encrypted. Turn this on to keep them in the platform secure storage.'}
          </span>
        </span>
      </label>
    </section>
  );
}

/** The page-level parameter editor shown at the top of the page properties inspector. */
export function PageParametersPanel({ document, page, busy, apply }: {
  document: BuilderDocument; page: Page; busy: boolean; apply: (operations: BuilderOperation[]) => void;
}) {
  return <section aria-label="Page Parameters" className="space-y-2 border-b border-border/70 p-3">
    <h3 className="text-[13px] font-semibold">Page Parameters</h3>
    <p className="text-[11px] leading-snug text-muted-foreground">Values passed by Navigate actions or URL query parameters.</p>
    <VariableList document={document} title={`Parameters · ${page.name}`} label="Parameter" variables={page.params ?? []} busy={busy} requirable
      onAdd={(variable) => apply([{ type: 'addVariable', scope: 'param', pageId: page.id, variable }])}
      onChange={(name, variable) => apply([variable
        ? { type: 'updateVariable', scope: 'param', pageId: page.id, name, variable }
        : { type: 'removeVariable', scope: 'param', pageId: page.id, name }])} />
  </section>;
}

/** A transparent preview of the imports generated for this page. Imports come from the editable Builder model. */
export function PageImportsPanel({ page, imports }: { page: Page; imports: string[] }) {
  return <section aria-label="Page Imports" className="space-y-2 border-b border-border/70 p-3">
    <h3 className="text-[13px] font-semibold">Page Imports</h3>
    <p className="text-[11px] leading-snug text-muted-foreground">These imports are generated for {page.name} from its widgets, components and API usage. Change the page model to update them.</p>
    <pre className="max-h-40 overflow-auto rounded-md border border-border bg-muted/30 p-2 font-mono text-[10px] leading-relaxed" data-page-imports>{imports.length ? imports.join('\n') : '// No additional imports for this page'}</pre>
  </section>;
}

/** Choose a variable or a field of a repeated item for a bindable property, or keep the fixed value. */
export function BindSelect({ prop, bound, itemBound, variables, items = [], onBind, onItemBind }: {
  prop: PropDef; bound?: VarRef; itemBound?: ItemBinding; variables: (StateVariable & { scope: VarScope })[]; items?: readonly string[];
  onBind: (ref: VarRef | null) => void; onItemBind?: (binding: ItemBinding | null) => void;
}) {
  const types = bindableTypes(prop);
  const options = variables.filter((variable) => bindableTo(prop, variable.type));
  // Item fields are JSON values; a color property has no JSON type to read.
  if (!types.some((type) => type !== 'Color')) items = [];
  if (!types.length || (!options.length && !items.length && !bound && !itemBound)) return null;
  const value = itemBound ? `item:${itemBound.item}` : bound ? refKey(bound) : '';
  return (
    <Select aria-label={`Bind ${prop.label}`} title="Bind to a state variable or an item field" className={`${inputStyle} w-auto max-w-28`} value={value}
      onChange={(event) => {
        const next = event.currentTarget.value;
        if (next.startsWith('item:')) { onItemBind?.({ item: next.slice('item:'.length), path: '$', type: types[0] }); return; }
        if (itemBound) onItemBind?.(null);
        onBind(parseRef(next));
      }}>
      <option value="">Fixed value</option>
      {items.length > 0 && <optgroup label="Item">{items.map((item) => <option key={item} value={`item:${item}`}>{item} (item field)</option>)}</optgroup>}
      {options.length > 0 && <optgroup label="State">{options.map((variable) => <option key={refKey(variable)} value={refKey(variable)}>{variable.scope}.{variable.name}</option>)}</optgroup>}
    </Select>
  );
}

/** The JSON path and type of an item binding, relative to the item. */
export function ItemFieldEditor({ prop, binding, onChange }: { prop: PropDef; binding: ItemBinding; onChange: (binding: ItemBinding) => void }) {
  const types = bindableTypes(prop);
  return (
    <div className="grid grid-cols-[1fr_auto] gap-1">
      <input aria-label={`${prop.label} item path`} className={`${inputStyle} font-mono`} defaultValue={binding.path} maxLength={256} placeholder="$.name"
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => { const path = event.currentTarget.value.trim(); if (path && path !== binding.path) onChange({ ...binding, path }); }} />
      <Select aria-label={`${prop.label} item type`} className={`${inputStyle} w-auto`} value={binding.type} onChange={(event) => onChange({ ...binding, type: event.currentTarget.value as VarType })}>
        {types.map((type) => <option key={type}>{type}</option>)}
      </Select>
    </div>
  );
}

/** Repeat a widget's single child for each item of an API call's List path, like the reference's dynamic children. */
export function QueryEditor({ document, page, widgetId, busy, items = [], onChange }: {
  document: BuilderDocument; page: Page; widgetId: string; busy: boolean; items?: readonly string[]; onChange: (query: WidgetQuery | null) => void;
}) {
  const widget = document.widgets[widgetId];
  if (!widget || !repeatableTypes.includes(widget.type)) return null;
  const calls = (document.api?.calls ?? []).filter((call) => call.paths.some((path) => path.type === 'List'));
  const query = widget.query;
  const lists = scopedVariables(document, page).filter((variable) => isListType(variable.type));
  if (!calls.length && !lists.length && !query) return null;
  const list = query?.list;
  const call = query && document.api?.calls.find((candidate) => candidate.id === query.call);
  const env: Env = {
    document, page, variables: scopedVariables(document, page), inputs: pageInputs(document, page), forms: [], fields: [], outputs: [], items, lists: [],
  };
  const start = (callId: string) => {
    const own = callId.startsWith('list:') ? lists.find((variable) => `list:${refKey(variable)}` === callId) : undefined;
    if (own) { onChange({ call: '', args: {}, path: '', item: query?.item ?? 'item', list: toRef(own) }); return; }
    const next = calls.find((candidate) => candidate.id === callId);
    if (!next) { onChange(null); return; }
    onChange({ call: next.id, args: {}, path: next.paths.find((path) => path.type === 'List')!.name, item: query?.item ?? 'item' });
  };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-1.5 border-t border-border p-3">
      <legend className="sr-only">Repeat for a list</legend>
      <h3 className="text-xs font-semibold">Repeat for a list</h3>
      <Select aria-label="Repeat for API call" className={inputStyle} value={list ? `list:${refKey(list)}` : query?.call ?? ''} onChange={(event) => start(event.currentTarget.value)}>
        <option value="">Off</option>
        {calls.length > 0 && <optgroup label="API calls">{calls.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.operation ? operationDef(candidate.operation.kind).label : candidate.method} · {candidate.name}</option>)}</optgroup>}
        {lists.length > 0 && <optgroup label="Lists in state">{lists.map((variable) => <option key={refKey(variable)} value={`list:${refKey(variable)}`}>{variable.scope}.{variable.name}</option>)}</optgroup>}
      </Select>
      {query && (call || list) && (
        <>
          {widget.children.length !== 1 && <p className="text-[11px] text-destructive">Keep exactly one child; it is repeated for each item.</p>}
          {call && (
            <label className="grid gap-0.5 text-[11px] text-muted-foreground">List
              <Select aria-label="List path" className={inputStyle} value={query.path} onChange={(event) => onChange({ ...query, path: event.currentTarget.value })}>
                {call.paths.filter((path) => path.type === 'List').map((path) => <option key={path.name} value={path.name}>{path.name} ({path.path})</option>)}
              </Select>
            </label>
          )}
          <label className="grid gap-0.5 text-[11px] text-muted-foreground">Item name
            <input aria-label="Item name" className={`${inputStyle} font-mono`} defaultValue={query.item} maxLength={64}
              onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              onBlur={(event) => { const item = event.currentTarget.value.trim(); if (item && item !== query.item && /^[a-z][A-Za-z0-9]{0,63}$/.test(item)) onChange({ ...query, item }); else event.currentTarget.value = query.item; }} />
          </label>
          {call && pagedTypes.includes(widget.type) && (
            <label className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">Enable infinite scroll
              <input type="checkbox" aria-label="Enable infinite scroll" checked={query.infinite === true}
                onChange={(event) => {
                  const base: WidgetQuery = { call: query.call, args: query.args, path: query.path, item: query.item, ...(query.refresh ? { refresh: true as const } : {}) };
                  onChange(event.currentTarget.checked ? { ...base, infinite: true } : base);
                }} />
            </label>
          )}
          {call && refreshableTypes.includes(widget.type) && widget.props.direction !== 'horizontal' && (
            <label className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">Enable pull to refresh
              <input type="checkbox" aria-label="Enable pull to refresh" checked={query.refresh === true}
                onChange={(event) => {
                  const next: WidgetQuery = { ...query };
                  if (event.currentTarget.checked) next.refresh = true;
                  else delete next.refresh;
                  onChange(next);
                }} />
            </label>
          )}
          {call?.variables.map((variable) => {
            const paging = query.paging?.[variable.name];
            // With infinite scroll a variable can take a paging value: the reference's Next Page Index, Number of Loaded Items or Last Response.
            const pagingOptions = query.infinite ? [
              ...(assignable('int', variable.type) ? [['nextPageIndex', 'Next page index'], ['loadedItems', 'Number of loaded items']] : []),
              ...call.paths.filter((path) => path.type !== 'List' && assignable(path.type as VarType, variable.type)).map((path) => [`last:${path.name}`, `Last response · ${path.name}`]),
            ] : [];
            const pagingKey = paging === undefined ? '' : typeof paging === 'string' ? paging : `last:${paging.lastResponse}`;
            return (
              <label key={variable.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
                <span><span className="font-mono">{variable.name}</span> ({typeLabel(document, variable.type)}){query.args[variable.name] || paging ? '' : ` · default ${showTyped(document, variable.type, variable.initial)}`}</span>
                {pagingOptions.length > 0 && (
                  <Select aria-label={`Paging value for ${variable.name}`} className={inputStyle} value={pagingKey} onChange={(event) => {
                    const key = event.currentTarget.value;
                    const nextPaging = { ...query.paging };
                    const args = { ...query.args };
                    if (key) {
                      nextPaging[variable.name] = key.startsWith('last:') ? { lastResponse: key.slice(5) } : key as 'nextPageIndex' | 'loadedItems';
                      delete args[variable.name];
                    } else delete nextPaging[variable.name];
                    onChange({ call: query.call, path: query.path, item: query.item, infinite: true, args, ...(query.refresh ? { refresh: true as const } : {}), ...(Object.keys(nextPaging).length ? { paging: nextPaging } : {}) });
                  }}>
                    <option value="">A value</option>
                    {pagingOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                )}
                {!paging && (
                  <ValueInput key={JSON.stringify(query.args[variable.name] ?? null)} label={`Query value for ${variable.name}`} type={variable.type} value={query.args[variable.name]} env={env}
                    onChange={(value) => {
                      const args = { ...query.args };
                      if (value) args[variable.name] = value;
                      else delete args[variable.name];
                      onChange({ ...query, args });
                    }} />
                )}
              </label>
            );
          })}
          <p className="text-[11px] text-muted-foreground">Bind properties inside the child to {query.item} fields with the bind menu.{list && ' Use $ for the item itself, or $.name for one of its fields.'}</p>
        </>
      )}
    </fieldset>
  );
}

type Scoped = (StateVariable & { scope: VarScope })[];
/** An input widget on the page whose current value actions can read. */
export type InputSource = { id: string; label: string; type: VarType };
/** Widgets an action can target on this page: Forms, and every resettable field. */
type Target = { id: string; label: string; type: string };
/** One readable action output: a confirm dialog's result, or one field of an API response. */
export type OutputSource = { name: string; field?: string; type: VarType };
/** Outputs are the results of earlier actions visible at this point of a list. */
/** `items` are the item names of repeating widgets around the edited widget, outermost first. */
type Env = { document: BuilderDocument; page: Page; variables: Scoped; inputs: InputSource[]; forms: Target[]; fields: Target[]; outputs: OutputSource[]; items: readonly string[];
  /** List paths of earlier API calls, for loops. */
  lists: { output: string; field: string }[] };
/** Action blocks a page or component can run: its own, then App level blocks. */
const availableBlocks = (document: BuilderDocument, page: Page) => [
  ...(page.actionBlocks ?? []).map((block) => ({ block, app: false })), ...(document.actionBlocks ?? []).map((block) => ({ block, app: true })),
];
const blocksFor = (document: BuilderDocument, page: Page) => (id: string) => findBlock(document, page, id)?.block;
/** Callbacks of the component being edited, which Execute callback can run. */
const callbacksOf = (env: Env) => (env.page.component ? env.document.components?.find((component) => component.id === env.page.id)?.callbacks ?? [] : []);
/** Variables an Update state action can change: parameters are read-only. */
const writable = (variables: Scoped) => {
  const lists = new Set(variables.filter((variable) => isListType(variable.type)).map((variable) => `${variable.scope}.${variable.name}.length`));
  return variables.filter((variable) => variable.scope !== 'param' && variable.scope !== 'auth' && variable.scope !== 'env' && !variable.constant && !lists.has(`${variable.scope}.${variable.name}`));
};

/** The readable fields an action adds: succeeded, status code, body and each JSON path of an API call. */
function outputsOf(document: BuilderDocument, action: Action, page: Page): OutputSource[] {
  if (action.type === 'confirmDialog') return [{ name: action.output, type: 'bool' }];
  if (action.type === 'pickDate') return [{ name: action.output, type: 'String' }];
  if (action.type === 'actionBlock') {
    const type = action.output ? blocksFor(document, page)(action.block)?.returns?.type : undefined;
    return action.output && type ? [{ name: action.output, type }] : [];
  }
  if (action.type === 'customAction') {
    const type = action.output ? document.customActions?.find((entry) => entry.id === action.action)?.returns : undefined;
    return action.output && type ? [{ name: action.output, type }] : [];
  }
  if (action.type !== 'apiCall') return [];
  const call = document.api?.calls.find((candidate) => candidate.id === action.call);
  if (!call) return [];
  return [
    { name: action.output, field: 'succeeded', type: 'bool' }, { name: action.output, field: 'statusCode', type: 'int' }, { name: action.output, field: 'body', type: 'String' },
    ...(call.paths.some((path) => path.name === 'errorMessage') ? [] : [{ name: action.output, field: 'errorMessage', type: 'String' as const }]),
    ...call.paths.flatMap((path) => (path.type === 'List' ? [] : [{ name: action.output, field: path.name, type: path.type }])),
  ];
}
/** The List JSON paths of earlier API calls, which a loop can walk. */
function listsIn(document: BuilderDocument, actions: readonly Action[]): { output: string; field: string }[] {
  return actions.flatMap((action) => (action.type === 'apiCall'
    ? (document.api?.calls.find((call) => call.id === action.call)?.paths ?? []).filter((path) => path.type === 'List').map((path) => ({ output: action.output, field: path.name })) : []));
}
/** Widgets an action can animate: those with an animation that are not repeated for a list. */
function animatedWidgets(document: BuilderDocument, page: Page): Target[] {
  const found: Target[] = [];
  const visit = (id: string) => {
    const widget = document.widgets[id];
    if (!widget || widget.query) return;
    if (widget.animation) found.push({ id, type: widget.type, label: widget.name ?? `${widgetDef(widget.type)?.label ?? widget.type} · ${id.slice(0, 6)}` });
    widget.children.forEach(visit);
  };
  visit(page.rootId);
  return found;
}
const outputKey = (output: { output: string; field?: string } | OutputSource) => {
  const name = 'output' in output ? output.output : output.name;
  return output.field ? `output:${name}.${output.field}` : `output:${name}`;
};

/** Input widgets on a page, in tree order, labelled by type and their own label. */
export function pageInputs(document: BuilderDocument, page: Page): InputSource[] {
  const inputs: InputSource[] = [];
  const visit = (id: string) => {
    const widget = document.widgets[id];
    if (!widget) return;
    const type = widgetValueTypes[widget.type];
    if (type) {
      const own = [widget.props.label, widget.props.title, widget.props.hint].find((value) => typeof value === 'string' && value.trim());
      const label = widgetDef(widget.type)?.label ?? widget.type;
      inputs.push({ id, type, label: `${label} · ${own ?? id.slice(0, 6)}` });
    }
    widget.children.forEach(visit);
  };
  visit(page.rootId);
  return inputs;
}

/** Widgets of the given types on a page, in tree order, labelled by type and their own label. */
/** Inputs a Set form field action can change: every input except a Page view. */
const settableInputs = (env: Env) => env.inputs.filter((input) => settableTypes.includes(env.document.widgets[input.id]?.type));

export function pageWidgets(document: BuilderDocument, page: Page, types: readonly string[]): Target[] {
  const found: Target[] = [];
  const visit = (id: string) => {
    const widget = document.widgets[id];
    // The App level of an action block has no widgets.
    if (!widget) return;
    if (types.includes(widget.type)) {
      const own = [widget.props.label, widget.props.title, widget.props.hint].find((value) => typeof value === 'string' && value.trim());
      found.push({ id, type: widget.type, label: `${widgetDef(widget.type)?.label ?? widget.type} · ${own ?? id.slice(0, 6)}` });
    }
    widget.children.forEach(visit);
  };
  visit(page.rootId);
  return found;
}

const sourceKey = (source: Exclude<ValueSource, { literal: Scalar }>) => ('widget' in source ? `widget:${source.widget}` : 'output' in source ? outputKey(source)
  : 'item' in source ? `item:${source.item}` : 'function' in source ? `function:${source.function}` : refKey(source.variable));
/** `type` is the type a new item field reads as. */
function parseSource(key: string, type: VarType = 'String'): Exclude<ValueSource, { literal: Scalar }> | null {
  if (key.startsWith('widget:')) return { widget: key.slice('widget:'.length) };
  if (key.startsWith('item:')) return { item: key.slice('item:'.length), path: '$', type };
  if (key.startsWith('function:')) return { function: key.slice('function:'.length), args: {} };
  if (key.startsWith('output:')) {
    const [output, field] = key.slice('output:'.length).split('.');
    return field ? { output, field } : { output };
  }
  const ref = parseRef(key);
  return ref ? { variable: ref } : null;
}
function sourceType(env: Env, source: Exclude<ValueSource, { literal: Scalar }>): VarType | undefined {
  if ('widget' in source) return env.inputs.find((input) => input.id === source.widget)?.type;
  if ('output' in source) return env.outputs.find((output) => output.name === source.output && output.field === source.field)?.type;
  if ('item' in source) return source.type;
  if ('function' in source) return env.document.customFunctions?.find((custom) => custom.id === source.function)?.returns;
  return env.variables.find((variable) => refKey(variable) === refKey(source.variable))?.type;
}

function SourceOptions({ env, accept, functions = true }: { env: Env; accept: (type: VarType) => boolean; functions?: boolean }) {
  const variables = env.variables.filter((variable) => accept(variable.type));
  // A value passed to a custom function is never another function call (functions = false).
  const calls = functions ? (env.document.customFunctions ?? []).filter((custom) => accept(custom.returns)) : [];
  const inputs = env.inputs.filter((input) => accept(input.type));
  const outputs = env.outputs.filter((output) => accept(output.type));
  return (
    <>
      {outputs.length > 0 && <optgroup label="Action output">{outputs.map((output) => (
        <option key={outputKey(output)} value={outputKey(output)}>{output.field ? `${output.name} · ${responseFieldLabels[output.field] ?? output.field}` : `output ${output.name}`}</option>
      ))}</optgroup>}
      {variables.length > 0 && <optgroup label="State">{variables.map((variable) => <option key={refKey(variable)} value={refKey(variable)}>{variable.scope}.{variable.name}</option>)}</optgroup>}
      {inputs.length > 0 && <optgroup label="Widget value">{inputs.map((input) => <option key={input.id} value={`widget:${input.id}`}>{input.label}</option>)}</optgroup>}
      {env.items.length > 0 && <optgroup label="Item">{env.items.map((item) => <option key={item} value={`item:${item}`}>{item} (item field)</option>)}</optgroup>}
      {calls.length > 0 && <optgroup label="Custom function">{calls.map((custom) => <option key={custom.id} value={`function:${custom.id}`}>{custom.name}()</option>)}</optgroup>}
    </>
  );
}

function defaultTerm(env: Env, left: Exclude<ValueSource, { literal: Scalar }>): Term {
  const type = sourceType(env, left);
  if (type === 'bool') return { left, op: '==', right: { literal: true } };
  if (type === 'String' || (type && isListType(type))) return { left, op: 'isNotEmpty' };
  if (type && (type === 'Color' || isEnumType(type))) return { left, op: '==', right: { literal: typeDefault(env.document, type) } };
  return { left, op: '>', right: { literal: 0 } };
}

function firstSource(env: Env): Exclude<ValueSource, { literal: Scalar }> | undefined {
  // A condition added after a confirm dialog or an API call usually tests its result (Succeeded for a call).
  const last = env.outputs.at(-1);
  const output = last && env.outputs.find((candidate) => candidate.name === last.name);
  if (output) return output.field ? { output: output.name, field: output.field } : { output: output.name };
  const variable = env.variables.find((candidate) => !isDataType(candidate.type));
  if (variable) return { variable: toRef(variable) };
  return env.inputs[0] ? { widget: env.inputs[0].id } : undefined;
}

/** A Navigate action to a page, passing each required parameter its default value until the user chooses another. */
/** A Navigate action with new page values; empty values are left out. */
function withArgs(action: Extract<Action, { type: 'navigate' }>, args: Record<string, ValueSource>): Action {
  const next: Extract<Action, { type: 'navigate' }> = { type: 'navigate', page: action.page };
  if (Object.keys(args).length) next.args = args;
  if (action.allowBack === false) next.allowBack = false;
  return next;
}

function navigateTo(target: Page): Action {
  const required = (target.params ?? []).filter((param) => param.required);
  return required.length
    ? { type: 'navigate', page: target.id, args: Object.fromEntries(required.map((param) => [param.name, { literal: param.initial }])) }
    : { type: 'navigate', page: target.id };
}

/** A name no item, output or variable uses here. */
function freshName(base: string, env: Env): string {
  const taken = new Set([...env.items, ...env.outputs.map((output) => output.name), ...env.variables.map((variable) => variable.name)]);
  let name = base;
  for (let count = 2; taken.has(name); count++) name = `${base}${count}`;
  return name;
}

/** A name that is applied when it is entered and valid. */
function NameInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <input key={value} aria-label={label} className={inputStyle} defaultValue={value} maxLength={64}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next !== value && /^[a-z][A-Za-z0-9]{0,63}$/.test(next)) onChange(next); else event.currentTarget.value = value; }} />
  );
}

function defaultAction(type: ActionType, env: Env): Action | undefined {
  const { document, page, variables } = env;
  if (type === 'back' || type === 'closeDrawers') return { type };
  if (type === 'generateCurrentPageLink') return { type, output: freshName('pageLink', env) };
  if (type === 'methodChannel') return { type, channel: 'dev.vibeforge/native', method: 'getValue', output: freshName('nativeResult', env) };
  if (type === 'haptic') return { type, style: 'light' };
  if (type === 'setLanguage') return document.languages ? { type, language: document.languages[1] } : undefined;
  if (type === 'parallel') return { type, branches: [[], []] };
  if (type === 'loop') return env.lists[0] ? { type, list: env.lists[0], item: freshName('item', env), actions: [] } : undefined;
  if (type === 'animate') {
    const target = animatedWidgets(document, page)[0];
    return target ? { type, widget: target.id, operation: 'play' } : undefined;
  }
  if (type === 'openDrawer' || type === 'openEndDrawer') return { type };
  if (type === 'navigate') {
    const target = document.pages.find((candidate) => candidate.id !== page.id) ?? page;
    return navigateTo(target);
  }
  if (type === 'snackBar') return { type, message: { literal: 'Message' } };
  if (type === 'alertDialog') return { type, title: { literal: 'Title' }, message: { literal: 'Message' }, dismiss: 'OK' };
  const taken = new Set([...env.outputs.map((output) => output.name), ...(page.state ?? []).map((variable) => variable.name)]);
  const fresh = (base: string) => {
    let output = base;
    for (let n = 2; taken.has(output); n += 1) output = `${base}${n}`;
    return output;
  };
  if (type === 'pickDate') return { type, pick: 'date', initial: { literal: '' }, output: fresh('pickedDate') };
  if (type === 'confirmDialog') return { type, title: { literal: 'Are you sure?' }, message: { literal: 'Message' }, cancel: 'Cancel', confirm: 'Confirm', output: fresh('confirmed') };
  if (type === 'apiCall') {
    const call = document.api?.calls[0];
    return call ? { type, call: call.id, args: {}, output: fresh('apiResult') } : undefined;
  }
  if (type === 'customAction') {
    const first = document.customActions?.[0];
    return first ? { type, action: first.id, args: {}, ...(first.returns ? { output: fresh('actionResult') } : {}) } : undefined;
  }
  if (type === 'actionBlock') {
    const first = availableBlocks(document, page)[0]?.block;
    return first ? { type, block: first.id, args: {}, ...(first.returns ? { output: fresh('blockResult') } : {}) } : undefined;
  }
  if (type === 'callback') {
    const callback = callbacksOf(env)[0];
    return callback ? { type, name: callback.name, args: {} } : undefined;
  }
  if (type === 'validateForm') return env.forms[0] ? { type, form: env.forms[0].id } : undefined;
  if (type === 'resetFormField') return env.fields[0] ? { type, widget: env.fields[0].id } : undefined;
  if (type === 'controlPageView') {
    const view = pageWidgets(document, page, ['PageView'])[0];
    return view ? { type, widget: view.id, operation: 'next' } : undefined;
  }
  if (type === 'controlTimer') {
    const timer = pageWidgets(document, page, ['Timer'])[0];
    return timer ? { type, widget: timer.id, operation: 'start' } : undefined;
  }
  if (type === 'setFormField') {
    const field = settableInputs(env)[0];
    return field ? { type, widget: field.id, value: { literal: field.type === 'String' ? '' : defaultValue(field.type) } } : undefined;
  }
  if (type === 'condition') {
    const left = firstSource(env);
    return left ? { type, condition: { combine: 'and', terms: [defaultTerm(env, left)] }, then: [], else: [] } : undefined;
  }
  const variable = writable(variables).find((candidate) => !isDataType(candidate.type) && !isListType(candidate.type));
  if (!variable) return undefined;
  const target = toRef(variable);
  if (isEnumType(variable.type)) return { type: 'updateState', target, operation: 'set', value: { literal: typeDefault(env.document, variable.type) } };
  if (variable.type === 'bool') return { type: 'updateState', target, operation: 'toggle' };
  if (variable.type === 'String') return { type: 'updateState', target, operation: 'set', value: { literal: '' } };
  return { type: 'updateState', target, operation: 'increment' };
}

function ValueInput({ label, type, value, env, onChange, functions = true }: {
  label: string; type: VarType; value?: ValueSource; env: Env; onChange: (value: ValueSource | undefined) => void; functions?: boolean;
}) {
  const from = value && !('literal' in value) ? value : undefined;
  const literalValue = value && 'literal' in value ? value.literal : undefined;
  const call = from && 'function' in from ? from : undefined;
  const custom = call && env.document.customFunctions?.find((candidate) => candidate.id === call.function);
  return (
    <div className={from ? 'grid gap-1' : 'grid grid-cols-[minmax(0,1fr)_5.5rem] gap-1'}>
      {from && 'item' in from ? (
        <input aria-label={`${label} item path`} className={`${inputStyle} font-mono`} defaultValue={from.path} maxLength={256} placeholder="$.name" title={`Field of ${from.item}, read as ${from.type}`}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => { const path = event.currentTarget.value.trim(); if (path && path !== from.path) onChange({ ...from, path }); }} />
      ) : from ? (
        null
      ) : isCustomType(type) ? (
        <TypedValue document={env.document} type={type} value={literalValue ?? typeDefault(env.document, type)} label={label} onChange={(literal) => onChange({ literal })} />
      ) : type === 'bool' ? (
        <Select aria-label={label} className={inputStyle} value={String(literalValue ?? false)} onChange={(event) => onChange({ literal: event.currentTarget.value === 'true' })}>
          <option value="false">false</option><option value="true">true</option>
        </Select>
      ) : (
        <input aria-label={label} className={inputStyle} defaultValue={literalValue === undefined ? '' : String(literalValue)} placeholder={type === 'Color' ? '#RRGGBB' : undefined} type={type === 'String' || type === 'Color' ? 'text' : 'number'} step="any"
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => {
            const raw = event.currentTarget.value;
            if (raw === '' && type !== 'String') { onChange(undefined); return; }
            const parsed = parseScalar(type, raw);
            if (parsed !== undefined && parsed !== literalValue) onChange({ literal: parsed });
          }} />
      )}
      <Select aria-label={`${label} source`} className={inputStyle} value={from ? sourceKey(from) : ''}
        onChange={(event) => { const source = parseSource(event.currentTarget.value, type); onChange(source ?? { literal: typeDefault(env.document, type) }); }}>
        <option value="">Value</option>
        <SourceOptions env={env} accept={(candidate) => assignable(candidate, type)} functions={functions} />
      </Select>
      {call && custom && (custom.params ?? []).length > 0 && (
        // The values a custom function is called with: each parameter takes a value, its default when left empty.
        <div className="space-y-1 border-l border-border pl-2">
          {(custom.params ?? []).map((param) => (
            <div key={param.name} className="space-y-0.5">
              <span className="font-mono text-[10px] text-muted-foreground">{param.name}: {typeLabel(env.document, param.type)}</span>
              <ValueInput label={`${custom.name} value for ${param.name}`} type={param.type} value={call.args[param.name]} env={env} functions={false}
                onChange={(next) => {
                  const args = { ...call.args };
                  if (next === undefined) delete args[param.name]; else args[param.name] = next;
                  onChange({ function: call.function, args });
                }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const operatorsFor = (type: VarType | undefined): Comparison[] => (type && isListType(type) ? ['isEmpty', 'isNotEmpty'] : type === 'String' ? ['==', '!=', 'isEmpty', 'isNotEmpty']
  : type === 'bool' || type === 'Color' || (type && isEnumType(type)) ? ['==', '!='] : ['==', '!=', '<', '<=', '>', '>=']);

/** Comparisons joined by and/or, like the reference condition builder. */
function ConditionEditor({ condition, env, onChange }: { condition: Condition; env: Env; onChange: (condition: Condition) => void }) {
  const setTerm = (index: number, term: Term | null) => onChange({ ...condition, terms: term ? condition.terms.map((entry, at) => (at === index ? term : entry)) : condition.terms.filter((_, at) => at !== index) });
  return (
    <div role="group" aria-label="Condition" className="space-y-1 rounded border border-dashed border-border p-1.5">
      {condition.terms.map((term, index) => {
        const left = term.left as Exclude<ValueSource, { literal: Scalar }>;
        const type = sourceType(env, left);
        const n = index + 1;
        return (
          <div key={`${index}:${sourceKey(left)}:${term.op}`} className="space-y-1">
            {index > 0 && (
              <Select aria-label="Combine conditions" className={`${inputStyle} w-auto`} value={condition.combine} onChange={(event) => onChange({ ...condition, combine: event.currentTarget.value as Condition['combine'] })}>
                <option value="and">and</option><option value="or">or</option>
              </Select>
            )}
            <div className="grid grid-cols-[1fr_auto] gap-1">
              <Select aria-label={`Condition ${n} value`} className={inputStyle} value={sourceKey(left)} onChange={(event) => { const source = parseSource(event.currentTarget.value); if (source) setTerm(index, defaultTerm(env, source)); }}>
                <SourceOptions env={env} accept={(candidate) => !isDataType(candidate)} />
              </Select>
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove condition ${n}`} disabled={condition.terms.length === 1} onClick={() => setTerm(index, null)}><Trash2 /></Button>
            </div>
            <Select aria-label={`Condition ${n} operator`} className={inputStyle} value={term.op} onChange={(event) => {
              const op = event.currentTarget.value as Comparison;
              const empty = op === 'isEmpty' || op === 'isNotEmpty';
              setTerm(index, empty ? { left, op } : { left, op, right: term.right ?? { literal: typeDefault(env.document, type ?? 'String') } });
            }}>
              {operatorsFor(type).map((op) => <option key={op} value={op}>{comparisonLabels[op]}</option>)}
            </Select>
            {term.op !== 'isEmpty' && term.op !== 'isNotEmpty' && type && (
              <ValueInput key={JSON.stringify(term.right ?? null)} label={`Condition ${n} compared value`} type={type === 'int' ? 'double' : type} value={term.right} env={env}
                onChange={(right) => setTerm(index, { left, op: term.op, right: right ?? { literal: typeDefault(env.document, type) } })} />
            )}
          </div>
        );
      })}
      {condition.terms.length < MAX_TERMS && (
        <Button type="button" variant="ghost" size="xs" onClick={() => { const left = firstSource(env); if (left) onChange({ ...condition, terms: [...condition.terms, defaultTerm(env, left)] }); }}>
          <Plus className="size-3" />Add condition
        </Button>
      )}
    </div>
  );
}

const listOperationLabels: Record<string, string> = { addItem: 'Add an item', removeItem: 'Remove matching items', clear: 'Clear the list' };

function ActionFields({ action, env, depth, onChange }: { action: Action; env: Env; depth: number; onChange: (action: Action) => void }) {
  const { document, variables } = env;
  if (action.type === 'navigate') {
    const target = document.pages.find((candidate) => candidate.id === action.page);
    return (
      <div className="grid gap-1">
        <Select aria-label="Navigate to page" className={inputStyle} value={action.page}
          onChange={(event) => { const next = document.pages.find((candidate) => candidate.id === event.currentTarget.value); if (next) onChange({ ...navigateTo(next), ...(action.allowBack === false ? { allowBack: false } : {}) } as Action); }}>
          {document.pages.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} ({candidate.route})</option>)}
        </Select>
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground" title="Off: the page replaces the back stack, like switching tabs, so Back cannot return here.">
          <input type="checkbox" aria-label="Allow back navigation" checked={action.allowBack !== false}
            onChange={(event) => { const next = { ...action }; if (event.currentTarget.checked) delete next.allowBack; else next.allowBack = false; onChange(next); }} />
          Allow back navigation
        </label>
        {target?.params?.map((param) => (
          <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="min-w-0 flex-1 truncate"><span className="font-mono">{param.name}</span> ({typeLabel(document, param.type)}){param.required ? ' · required' : action.args?.[param.name] ? '' : ` · default ${showTyped(document, param.type, param.initial)}`}</span>
              {!param.required && action.args?.[param.name] && (
                <Button type="button" variant="ghost" size="xs" className="h-5 px-1 text-[10px]" aria-label={`Use the default for page parameter ${param.name}`}
                  onClick={() => { const args = { ...action.args }; delete args[param.name]; onChange(withArgs(action, args)); }}>Default</Button>
              )}
            </span>
            <ValueInput key={JSON.stringify(action.args?.[param.name] ?? null)} label={`Page value for ${param.name}`} type={param.type} value={action.args?.[param.name]} env={env}
              onChange={(value) => {
                const args = { ...action.args };
                if (value) args[param.name] = value;
                else if (param.required) args[param.name] = { literal: param.initial };
                else delete args[param.name];
                onChange(withArgs(action, args));
              }} />
          </div>
        ))}
      </div>
    );
  }
  if (action.type === 'generateCurrentPageLink') {
    return (
      <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
        <NameInput label="Output name" value={action.output} onChange={(output) => onChange({ ...action, output })} />
      </label>
    );
  }
  if (action.type === 'methodChannel') {
    const edit = (label: string, value: string, apply: (value: string) => void, pattern: RegExp) => (
      <input aria-label={label} className={inputStyle} defaultValue={value} maxLength={128}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next && next !== value && pattern.test(next)) apply(next); else event.currentTarget.value = value; }} />
    );
    return (
      <div className="grid gap-1">
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Channel
          {edit('MethodChannel name', action.channel, (channel) => onChange({ ...action, channel }), /^[A-Za-z0-9_.\-/]{1,128}$/)}
        </label>
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Method
          {edit('Native method name', action.method, (method) => onChange({ ...action, method }), /^[a-z][A-Za-z0-9_]{0,63}$/)}
        </label>
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
          <NameInput label="Output name" value={action.output} onChange={(output) => onChange({ ...action, output })} />
        </label>
      </div>
    );
  }
  if (action.type === 'snackBar') {
    return <ValueInput key={JSON.stringify(action.message)} label="Message" type="String" value={action.message} env={env} onChange={(message) => onChange({ ...action, message: message ?? { literal: '' } })} />;
  }
  if (action.type === 'alertDialog') {
    return (
      <div className="grid gap-1">
        <ValueInput key={`title:${JSON.stringify(action.title)}`} label="Dialog title" type="String" value={action.title} env={env} onChange={(title) => onChange({ ...action, title: title ?? { literal: '' } })} />
        <ValueInput key={`message:${JSON.stringify(action.message)}`} label="Dialog message" type="String" value={action.message} env={env} onChange={(message) => onChange({ ...action, message: message ?? { literal: '' } })} />
        <input aria-label="Dialog button" className={inputStyle} defaultValue={action.dismiss} maxLength={64}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => { const dismiss = event.currentTarget.value.trim(); if (dismiss && dismiss !== action.dismiss) onChange({ ...action, dismiss }); }} />
      </div>
    );
  }
  if (action.type === 'confirmDialog') {
    const text = (label: string, value: string, apply: (value: string) => void, pattern?: RegExp) => (
      <input aria-label={label} className={inputStyle} defaultValue={value} maxLength={64}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next && next !== value && (!pattern || pattern.test(next))) apply(next); else event.currentTarget.value = value; }} />
    );
    return (
      <div className="grid gap-1">
        <ValueInput key={`title:${JSON.stringify(action.title)}`} label="Dialog title" type="String" value={action.title} env={env} onChange={(title) => onChange({ ...action, title: title ?? { literal: '' } })} />
        <ValueInput key={`message:${JSON.stringify(action.message)}`} label="Dialog message" type="String" value={action.message} env={env} onChange={(message) => onChange({ ...action, message: message ?? { literal: '' } })} />
        <div className="grid grid-cols-2 gap-1">
          {text('Cancel button', action.cancel, (cancel) => onChange({ ...action, cancel }))}
          {text('Confirm button', action.confirm, (confirm) => onChange({ ...action, confirm }))}
        </div>
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
          {text('Output name', action.output, (output) => onChange({ ...action, output }), /^[a-z][A-Za-z0-9]{0,63}$/)}
        </label>
      </div>
    );
  }
  if (action.type === 'apiCall') return <ApiCallFields action={action} env={env} onChange={onChange} />;
  if (action.type === 'actionBlock') return <ActionBlockFields action={action} env={env} onChange={onChange} />;
  if (action.type === 'customAction') return <CustomActionFields action={action} env={env} onChange={onChange} />;
  if (action.type === 'callback') {
    const callbacks = callbacksOf(env);
    const callback = callbacks.find((candidate) => candidate.name === action.name);
    return (
      <div className="grid gap-1">
        <Select aria-label="Callback" className={inputStyle} value={action.name} onChange={(event) => onChange({ ...action, name: event.currentTarget.value, args: {} })}>
          {callbacks.map((candidate) => <option key={candidate.name} value={candidate.name}>{candidate.name}</option>)}
        </Select>
        {callback?.params?.map((param) => (
          <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
            <span><span className="font-mono">{param.name}</span> ({typeLabel(document, param.type)}){action.args[param.name] ? '' : ` · default ${showTyped(document, param.type, typeDefault(document, param.type))}`}</span>
            <ValueInput key={JSON.stringify(action.args[param.name] ?? null)} label={`Callback value for ${param.name}`} type={param.type} value={action.args[param.name]} env={env}
              onChange={(value) => {
                const args = { ...action.args };
                if (value) args[param.name] = value;
                else delete args[param.name];
                onChange({ ...action, args });
              }} />
          </div>
        ))}
      </div>
    );
  }
  if (action.type === 'validateForm') {
    return (
      <Select aria-label="Form to validate" className={inputStyle} value={action.form} onChange={(event) => onChange({ ...action, form: event.currentTarget.value })}>
        {env.forms.map((form) => <option key={form.id} value={form.id}>{form.label}</option>)}
      </Select>
    );
  }
  if (action.type === 'resetFormField') {
    return (
      <Select aria-label="Form field" className={inputStyle} value={action.widget} onChange={(event) => onChange({ ...action, widget: event.currentTarget.value })}>
        {env.fields.map((field) => <option key={field.id} value={field.id}>{field.label}</option>)}
      </Select>
    );
  }
  if (action.type === 'controlPageView') {
    const views = pageWidgets(env.document, env.page, ['PageView']);
    return (
      <div className="grid gap-1">
        <Select aria-label="Page view to control" className={inputStyle} value={action.widget} onChange={(event) => onChange({ ...action, widget: event.currentTarget.value })}>
          {views.map((view) => <option key={view.id} value={view.id}>{view.label}</option>)}
        </Select>
        <Select aria-label="Page view move" className={inputStyle} value={action.operation} onChange={(event) => {
          const operation = event.currentTarget.value as PageViewOperation;
          onChange(operation === 'jump' ? { type: action.type, widget: action.widget, operation, index: { literal: 0 } } : { type: action.type, widget: action.widget, operation });
        }}>
          {pageViewOperations.map((operation) => <option key={operation} value={operation}>{pageViewOperationLabels[operation]}</option>)}
        </Select>
        {action.operation === 'jump' && <ValueInput key={JSON.stringify(action.index)} label="Page index" type="int" value={action.index} env={env} onChange={(next) => onChange({ ...action, index: next ?? { literal: 0 } })} />}
      </div>
    );
  }
  if (action.type === 'haptic') {
    return (
      <Select aria-label="Haptic style" className={inputStyle} value={action.style} onChange={(event) => onChange({ type: 'haptic', style: event.currentTarget.value as HapticStyle })}>
        {hapticStyles.map((style) => <option key={style} value={style}>{hapticStyleLabels[style]}</option>)}
      </Select>
    );
  }
  if (action.type === 'setLanguage') {
    return (
      <Select aria-label="App language" className={inputStyle} value={action.language} onChange={(event) => onChange({ type: 'setLanguage', language: event.currentTarget.value })}>
        {(env.document.languages ?? []).map((code) => <option key={code} value={code}>{languageNames[code]}</option>)}
        <option value="">The device&apos;s language</option>
      </Select>
    );
  }
  if (action.type === 'pickDate') {
    return (
      <div className="grid gap-1">
        <Select aria-label="Pick a" className={inputStyle} value={action.pick} onChange={(event) => onChange({ ...action, pick: event.currentTarget.value as 'date' | 'time', initial: { literal: '' } })}>
          <option value="date">Date (yyyy-mm-dd)</option>
          <option value="time">Time (HH:mm)</option>
        </Select>
        <ValueInput key={JSON.stringify(action.initial)} label={action.pick === 'date' ? 'First date shown (empty for today)' : 'First time shown (empty for now)'} type="String" value={action.initial} env={env}
          onChange={(initial) => onChange({ ...action, initial: initial ?? { literal: '' } })} />
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
          <NameInput label="Output name" value={action.output} onChange={(output) => onChange({ ...action, output })} />
        </label>
      </div>
    );
  }
  if (action.type === 'loop') {
    const key = (list: { output: string; field: string }) => `${list.output}.${list.field}`;
    return (
      <div className="grid gap-1.5">
        <Select aria-label="List to loop over" className={inputStyle} value={key(action.list)} onChange={(event) => { const list = env.lists.find((entry) => key(entry) === event.currentTarget.value); if (list) onChange({ ...action, list }); }}>
          {env.lists.map((list) => <option key={key(list)} value={key(list)}>{list.output} · {list.field}</option>)}
        </Select>
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Item name
          <NameInput label="Item name" value={action.item} onChange={(item) => onChange({ ...action, item, actions: renameItem(action.actions, action.item, item) })} />
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <input type="checkbox" aria-label="Use the item position" checked={action.index !== undefined} disabled={action.index !== undefined && outputsRead(action.actions).has(action.index)}
            onChange={(event) => { const { index: _old, ...rest } = action; void _old; onChange(event.currentTarget.checked ? { ...rest, index: freshName('itemIndex', { ...env, items: [...env.items, action.item] }) } : rest); }} />
          Position from 0{action.index ? <> as <span className="font-mono">{action.index}</span></> : null}
        </label>
        <ActionList name="For each item" actions={action.actions} env={{ ...env, items: [...env.items, action.item], outputs: action.index ? [...env.outputs, { name: action.index, type: 'int' }] : env.outputs }} depth={depth + 1} onChange={(actions) => onChange({ ...action, actions })} />
      </div>
    );
  }
  if (action.type === 'parallel') {
    return (
      <div className="grid gap-1.5">
        {action.branches.map((branch, index) => (
          <div key={index} className="grid gap-1">
            <ActionList name={`Branch ${index + 1}`} actions={branch} env={env} depth={depth + 1} onChange={(next) => onChange({ ...action, branches: action.branches.map((entry, at) => (at === index ? next : entry)) })} />
            {action.branches.length > 2 && (
              <Button type="button" variant="ghost" size="xs" className="justify-self-start" onClick={() => onChange({ ...action, branches: action.branches.filter((_, at) => at !== index) })}>Remove branch {index + 1}</Button>
            )}
          </div>
        ))}
        {action.branches.length < MAX_BRANCHES && <Button type="button" variant="outline" size="xs" className="justify-self-start" onClick={() => onChange({ ...action, branches: [...action.branches, []] })}>Add branch</Button>}
      </div>
    );
  }
  if (action.type === 'animate') {
    return (
      <div className="grid gap-1">
        <Select aria-label="Widget to animate" className={inputStyle} value={action.widget} onChange={(event) => onChange({ ...action, widget: event.currentTarget.value })}>
          {animatedWidgets(env.document, env.page).map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
        </Select>
        <Select aria-label="Animation action" className={inputStyle} value={action.operation} onChange={(event) => onChange({ ...action, operation: event.currentTarget.value as AnimateOperation })}>
          {animateOperations.map((operation) => <option key={operation} value={operation}>{animateOperationLabels[operation]}</option>)}
        </Select>
      </div>
    );
  }
  if (action.type === 'controlTimer') {
    const timers = pageWidgets(env.document, env.page, ['Timer']);
    return (
      <div className="grid gap-1">
        <Select aria-label="Timer to control" className={inputStyle} value={action.widget} onChange={(event) => onChange({ ...action, widget: event.currentTarget.value })}>
          {timers.map((timer) => <option key={timer.id} value={timer.id}>{timer.label}</option>)}
        </Select>
        <Select aria-label="Timer action" className={inputStyle} value={action.operation} onChange={(event) => onChange({ ...action, operation: event.currentTarget.value as TimerOperation })}>
          {timerOperations.map((operation) => <option key={operation} value={operation}>{timerOperationLabels[operation]}</option>)}
        </Select>
      </div>
    );
  }
  if (action.type === 'setFormField') {
    const inputs = settableInputs(env);
    const field = inputs.find((input) => input.id === action.widget);
    return (
      <div className="grid gap-1">
        <Select aria-label="Form field" className={inputStyle} value={action.widget} onChange={(event) => {
          const next = inputs.find((input) => input.id === event.currentTarget.value);
          if (next) onChange({ ...action, widget: next.id, value: { literal: next.type === 'String' ? '' : defaultValue(next.type) } });
        }}>
          {inputs.map((input) => <option key={input.id} value={input.id}>{input.label}</option>)}
        </Select>
        {field && <ValueInput key={JSON.stringify(action.value)} label="Field value" type={field.type} value={action.value} env={env} onChange={(next) => onChange({ ...action, value: next ?? { literal: defaultValue(field.type) } })} />}
      </div>
    );
  }
  if (action.type === 'condition') {
    return (
      <div className="grid gap-1.5">
        <ConditionEditor condition={action.condition} env={env} onChange={(condition) => onChange({ ...action, condition })} />
        <ActionList name="If true" actions={action.then} env={env} depth={depth + 1} onChange={(then) => onChange({ ...action, then })} />
        <ActionList name="Otherwise" actions={action.else} env={env} depth={depth + 1} onChange={(otherwise) => onChange({ ...action, else: otherwise })} />
      </div>
    );
  }
  if (action.type !== 'updateState') return null;
  const targets = writable(variables);
  const variable = variables.find((candidate) => refKey(candidate) === refKey(action.target));
  const operations = variable && isListType(variable.type) ? ['addItem', 'removeItem', 'clear', 'set'] : variable?.type === 'bool' ? ['set', 'toggle'] : variable && (variable.type === 'String' || variable.type === 'Color' || isEnumType(variable.type) || isDataType(variable.type)) ? ['set'] : ['increment', 'decrement', 'set'];
  return (
    <div className="grid gap-1">
      <Select aria-label="Variable" className={inputStyle} value={refKey(action.target)} onChange={(event) => {
        const next = targets.find((candidate) => refKey(candidate) === event.currentTarget.value);
        if (!next) return;
        const target = toRef(next);
        onChange(isListType(next.type) ? { type: 'updateState', target, operation: 'addItem', value: { literal: typeDefault(document, itemTypeOf(next.type)) } } : next.type === 'bool' ? { type: 'updateState', target, operation: 'toggle' }
          : next.type !== 'int' && next.type !== 'double' ? { type: 'updateState', target, operation: 'set', value: { literal: typeDefault(document, next.type) } }
            : { type: 'updateState', target, operation: 'increment' });
      }}>
        {targets.map((candidate) => <option key={refKey(candidate)} value={refKey(candidate)}>{candidate.scope}.{candidate.name} ({typeLabel(document, candidate.type)})</option>)}
      </Select>
      <Select aria-label="Operation" className={inputStyle} value={action.operation} onChange={(event) => {
        const operation = event.currentTarget.value as typeof action.operation;
        onChange((operation === 'addItem' || operation === 'removeItem') && variable ? { type: 'updateState', target: action.target, operation, value: { literal: typeDefault(document, itemTypeOf(variable.type)) } } : operation === 'toggle' ? { type: 'updateState', target: action.target, operation }
          : operation === 'set' ? { type: 'updateState', target: action.target, operation, value: { literal: typeDefault(document, variable?.type ?? 'String') } }
            : { type: 'updateState', target: action.target, operation });
      }}>
        {operations.map((operation) => <option key={operation} value={operation}>{operation === 'set' ? 'Set value' : listOperationLabels[operation] ?? operation[0].toUpperCase() + operation.slice(1)}</option>)}
      </Select>
      {variable && action.operation !== 'toggle' && action.operation !== 'clear' && (
        <ValueInput key={JSON.stringify(action.value ?? null) + action.operation} label={action.operation === 'set' ? 'New value' : action.operation === 'addItem' || action.operation === 'removeItem' ? 'Item' : 'Step (default 1)'} type={action.operation === 'addItem' || action.operation === 'removeItem' ? itemTypeOf(variable.type) : variable.type}
          value={action.value} env={env} onChange={(value) => onChange({ ...action, value })} />
      )}
    </div>
  );
}

function ApiCallFields({ action, env, onChange }: { action: Extract<Action, { type: 'apiCall' }>; env: Env; onChange: (action: Action) => void }) {
  const calls = env.document.api?.calls ?? [];
  const call: ApiCall | undefined = calls.find((candidate) => candidate.id === action.call);
  return (
    <div className="grid gap-1">
      <Select aria-label="API call" className={inputStyle} value={action.call} onChange={(event) => onChange({ ...action, call: event.currentTarget.value, args: {} })}>
        {calls.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.operation ? operationDef(candidate.operation.kind).label : candidate.method} · {candidate.name}</option>)}
      </Select>
      {call?.variables.map((variable) => (
        <label key={variable.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
          <span><span className="font-mono">{variable.name}</span> ({typeLabel(env.document, variable.type)}){action.args[variable.name] ? '' : ` · default ${showTyped(env.document, variable.type, variable.initial)}`}</span>
          <ValueInput key={JSON.stringify(action.args[variable.name] ?? null)} label={`Value for ${variable.name}`} type={variable.type} value={action.args[variable.name]} env={env}
            onChange={(value) => {
              const args = { ...action.args };
              if (value) args[variable.name] = value;
              else delete args[variable.name];
              onChange({ ...action, args });
            }} />
        </label>
      ))}
      <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
        <input aria-label="Output name" className={inputStyle} defaultValue={action.output} maxLength={64}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next && next !== action.output && /^[a-z][A-Za-z0-9]{0,63}$/.test(next)) onChange({ ...action, output: next }); else event.currentTarget.value = action.output; }} />
      </label>
    </div>
  );
}

/** Execute action block: the block, a value per parameter (left out uses its default) and the output for a returned value. */
function ActionBlockFields({ action, env, onChange }: { action: Extract<Action, { type: 'actionBlock' }>; env: Env; onChange: (action: Action) => void }) {
  const choices = availableBlocks(env.document, env.page);
  const block = choices.find((choice) => choice.block.id === action.block)?.block;
  const pick = (id: string) => {
    const next = choices.find((choice) => choice.block.id === id)?.block;
    if (!next) return;
    const taken = new Set(env.outputs.map((output) => output.name));
    let output = 'blockResult';
    for (let n = 2; taken.has(output); n += 1) output = `blockResult${n}`;
    onChange({ type: 'actionBlock', block: next.id, args: {}, ...(next.returns ? { output } : {}) });
  };
  return (
    <div className="grid gap-1">
      <Select aria-label="Action block" className={inputStyle} value={action.block} onChange={(event) => pick(event.currentTarget.value)}>
        {choices.map(({ block: entry, app }) => <option key={entry.id} value={entry.id}>{app ? 'App' : env.page.component ? 'Component' : 'Page'} · {entry.name}{entry.returns ? ` → ${entry.returns.type}` : ''}</option>)}
      </Select>
      {block?.params?.map((param) => (
        <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
          <span><span className="font-mono">{param.name}</span> ({typeLabel(env.document, param.type)}){action.args[param.name] ? '' : ` · default ${showTyped(env.document, param.type, param.initial)}`}</span>
          <ValueInput key={JSON.stringify(action.args[param.name] ?? null)} label={`Block value for ${param.name}`} type={param.type} value={action.args[param.name]} env={env}
            onChange={(value) => {
              const args = { ...action.args };
              if (value) args[param.name] = value;
              else delete args[param.name];
              onChange({ ...action, args });
            }} />
        </div>
      ))}
      {block?.returns && (
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
          <input aria-label="Block output name" className={inputStyle} defaultValue={action.output ?? ''} maxLength={64} placeholder="none"
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const next = event.currentTarget.value.trim();
              if (!next) { const { output: _old, ...rest } = action; void _old; if (action.output) onChange(rest); return; }
              if (next !== action.output && /^[a-z][A-Za-z0-9]{0,63}$/.test(next)) onChange({ ...action, output: next });
              else event.currentTarget.value = action.output ?? '';
            }} />
        </label>
      )}
    </div>
  );
}

/** Run custom code action: the developer's function, a value per parameter (left out uses its default) and the output for a returned value. */
function CustomActionFields({ action, env, onChange }: { action: Extract<Action, { type: 'customAction' }>; env: Env; onChange: (action: Action) => void }) {
  const choices = env.document.customActions ?? [];
  const custom = choices.find((entry) => entry.id === action.action);
  const pick = (id: string) => {
    const next = choices.find((entry) => entry.id === id);
    if (!next) return;
    const taken = new Set(env.outputs.map((output) => output.name));
    let output = 'actionResult';
    for (let n = 2; taken.has(output); n += 1) output = `actionResult${n}`;
    onChange({ type: 'customAction', action: next.id, args: {}, ...(next.returns ? { output } : {}) });
  };
  return (
    <div className="grid gap-1">
      <Select aria-label="Custom action" className={inputStyle} value={action.action} onChange={(event) => pick(event.currentTarget.value)}>
        {choices.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.returns ? ` → ${entry.returns}` : ''}</option>)}
      </Select>
      {custom && <p className="truncate font-mono text-[10px] text-muted-foreground">lib/{custom.file}</p>}
      {custom?.params?.map((param) => (
        <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
          <span><span className="font-mono">{param.name}</span> ({typeLabel(env.document, param.type)}){action.args[param.name] ? '' : ` · default ${showTyped(env.document, param.type, param.initial)}`}</span>
          <ValueInput key={JSON.stringify(action.args[param.name] ?? null)} label={`Custom action value for ${param.name}`} type={param.type} value={action.args[param.name]} env={env}
            onChange={(value) => {
              const args = { ...action.args };
              if (value) args[param.name] = value;
              else delete args[param.name];
              onChange({ ...action, args });
            }} />
        </div>
      ))}
      {custom?.returns && (
        <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Output
          <input aria-label="Custom action output name" className={inputStyle} defaultValue={action.output ?? ''} maxLength={64} placeholder="none"
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={(event) => {
              const next = event.currentTarget.value.trim();
              if (!next) { const { output: _old, ...rest } = action; void _old; if (action.output) onChange(rest); return; }
              if (next !== action.output && /^[a-z][A-Za-z0-9]{0,63}$/.test(next)) onChange({ ...action, output: next });
              else event.currentTarget.value = action.output ?? '';
            }} />
        </label>
      )}
    </div>
  );
}

/** One ordered action list; conditions nest their own If true and Otherwise lists. */
function ActionList({ name, actions, env, depth, onChange }: { name: string; actions: Action[]; env: Env; depth: number; onChange: (actions: Action[]) => void }) {
  const replace = (index: number, action: Action | null) => {
    if (!action) { onChange(actions.filter((_, at) => at !== index)); return; }
    const before = actions[index];
    // Renaming an output renames its uses in the actions after it.
    const outputOf = (entry: Action) => (entry.type === 'confirmDialog' || entry.type === 'pickDate' || entry.type === 'apiCall' || entry.type === 'actionBlock' || entry.type === 'customAction' ? entry.output : undefined);
    const [from, to] = [outputOf(before), outputOf(action)];
    const after = before.type === action.type && from && to && from !== to ? renameOutput(actions.slice(index + 1), from, to) : actions.slice(index + 1);
    onChange([...actions.slice(0, index), action, ...after]);
  };
  // Outputs of earlier actions in this list are visible to each later action and to the add menu.
  const envAt = (index: number): Env => ({
    ...env,
    outputs: [...env.outputs, ...actions.slice(0, index).flatMap((action) => outputsOf(env.document, action, env.page))],
    lists: [...env.lists, ...listsIn(env.document, actions.slice(0, index))],
  });
  const move = (index: number, delta: -1 | 1) => {
    const next = [...actions];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  const unavailable = (type: ActionType) => (type === 'updateState' && !writable(env.variables).length ? ' (add a variable first)'
    : type === 'condition' && !env.variables.length && !env.inputs.length && !envAt(actions.length).outputs.length ? ' (add a variable or input first)'
      : ['condition', 'loop', 'parallel'].includes(type) && depth >= MAX_ACTION_DEPTH ? ' (nested too deeply)'
        : type === 'loop' && !envAt(actions.length).lists.length ? ' (call an API with a List path first)'
        : type === 'animate' && !animatedWidgets(env.document, env.page).length ? ' (give a widget an animation first)'
        : type === 'validateForm' && !env.forms.length ? ' (add a Form first)'
          : type === 'setFormField' && !settableInputs(env).length ? ' (add a form field first)'
            : type === 'controlPageView' && !pageWidgets(env.document, env.page, ['PageView']).length ? ' (add a Page view first)'
            : type === 'controlTimer' && !pageWidgets(env.document, env.page, ['Timer']).length ? ' (add a Timer first)'
            : type === 'resetFormField' && !env.fields.length ? ' (add a form field first)'
              : type === 'apiCall' && !env.document.api?.calls.length ? ' (add an API call first)'
              : type === 'actionBlock' && !availableBlocks(env.document, env.page).length ? ' (create an action block first)'
              : type === 'customAction' && !env.document.customActions?.length ? ' (add a custom action under Components first)'
              : (type === 'openDrawer' || type === 'openEndDrawer') && !env.page.component
                && !env.document.widgets[env.page.rootId]?.children.some((id) => env.document.widgets[id]?.type === (type === 'openDrawer' ? 'Drawer' : 'EndDrawer')) ? ` (add ${type === 'openDrawer' ? 'a drawer' : 'an end drawer'} first)`
                : type === 'callback' && !callbacksOf(env).length ? (env.page.component ? ' (add a callback to the component first)' : ' (only inside a component)') : '');
  return (
    <section aria-label={`${name} actions`} className={depth ? 'min-w-0 space-y-1.5 border-l-2 border-border pl-2' : 'min-w-0 space-y-2'}>
      <h3 className={depth ? 'text-[11px] font-medium text-muted-foreground' : 'text-xs font-semibold'}>{name}{depth ? '' : ' actions'}</h3>
      {actions.length > 0 && (
        <ol className="space-y-2">
          {actions.map((action, index) => (
            <li key={`${index}:${action.type}`} aria-label={`Action ${index + 1}: ${actionLabels[action.type]}`} className="min-w-0 space-y-1 rounded-md border border-border p-2">
              <div className="flex items-center gap-1">
                <span className="flex-1 truncate text-xs font-medium">{index + 1}. {actionLabels[action.type]}</span>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move action ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move action ${index + 1} down`} disabled={index === actions.length - 1} onClick={() => move(index, 1)}><ArrowDown /></Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove action ${index + 1}`} onClick={() => replace(index, null)}><Trash2 /></Button>
              </div>
              <ActionFields action={action} env={envAt(index)} depth={depth} onChange={(next) => replace(index, next)} />
            </li>
          ))}
        </ol>
      )}
      <Select aria-label={`Add ${name} action`} className={inputStyle} value="" onChange={(event) => {
        const action = defaultAction(event.currentTarget.value as ActionType, envAt(actions.length));
        if (action) onChange([...actions, action]);
      }}>
        <option value="">Add action…</option>
        {(Object.keys(actionLabels) as ActionType[]).map((type) => (
          <option key={type} value={type} disabled={Boolean(unavailable(type))}>{actionLabels[type]}{unavailable(type)}</option>
        ))}
      </Select>
    </section>
  );
}

/** Ordered action lists per event of a widget or a page, like the reference action editor. */
export function ActionsEditor({ document, page, triggers, actions, busy, items = [], triggerOutputs = {}, onChange }: {
  document: BuilderDocument; page: Page; triggers: readonly string[]; actions: Record<string, Action[]>; busy: boolean;
  /** Item names of repeating widgets around the widget, which its actions can read. */
  items?: readonly string[];
  /** Values each event passes to its actions, such as a component callback's values. */
  triggerOutputs?: Record<string, OutputSource[]>;
  onChange: (trigger: string, actions: Action[]) => void;
}) {
  if (!triggers.length) return null;
  const env: Env = {
    document, page, variables: scopedVariables(document, page), inputs: pageInputs(document, page),
    forms: pageWidgets(document, page, ['Form']), fields: pageWidgets(document, page, resettableTypes), outputs: [], items, lists: [],
  };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 border-t border-border p-3">
      <legend className="sr-only">Actions</legend>
      {triggers.map((trigger) => (
        <ActionList key={trigger} name={triggerLabels[trigger] ?? trigger} actions={actions[trigger] ?? []} env={{ ...env, outputs: triggerOutputs[trigger] ?? [] }} depth={0} onChange={(list) => onChange(trigger, list)} />
      ))}
    </fieldset>
  );
}

/**
 * The values a component instance passes to its component's parameters, like the reference's component parameter
 * pass-through: a fixed value, a variable or a list item field. An empty value uses the parameter's default.
 */
export function ComponentArgsEditor({ document, page, widgetId, busy, items = [], onOpen, onChange, onChoose }: {
  document: BuilderDocument; page: Page; widgetId: string; busy: boolean; items?: readonly string[];
  onOpen: (componentId: string) => void; onChange: (param: string, value: ValueSource | null) => void;
  /** Choose or clear the component an instance builds for a widget builder. */
  onChoose?: (builder: string, component: string | null) => void;
}) {
  const widget = document.widgets[widgetId];
  // Widget values and action outputs do not exist while the page builds, so only values, variables and items are offered.
  const env: Env = { document, page, variables: scopedVariables(document, page), inputs: [], forms: [], fields: [], lists: [], outputs: [], items };
  if (widget?.type === 'BuilderSlot') {
    // A widget builder placeholder passes its values to whichever component the instance chose.
    const builder = document.components?.find((entry) => entry.id === page.id)?.builders?.find((entry) => entry.name === widget.props.builder);
    if (!builder) return null;
    return (
      <fieldset disabled={busy} className="min-w-0 space-y-1.5 border-t border-border p-3">
        <legend className="sr-only">Widget builder values</legend>
        <h3 className="truncate text-xs font-semibold">Values for {builder.name}</h3>
        {!builder.params?.length && <p className="text-[11px] text-muted-foreground">This widget builder passes no values. Add them under Widget builders on the component.</p>}
        {(builder.params ?? []).map((param) => (
          <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
            <span><span className="font-mono">{param.name}</span> ({typeLabel(document, param.type)}){widget.args?.[param.name] ? '' : ` · default ${showTyped(document, param.type, typeDefault(document, param.type))}`}</span>
            <ValueInput key={JSON.stringify(widget.args?.[param.name] ?? null)} label={`Widget builder value for ${param.name}`} type={param.type} value={widget.args?.[param.name]} env={env}
              onChange={(value) => onChange(param.name, value ?? null)} />
          </div>
        ))}
      </fieldset>
    );
  }
  if (widget?.type === 'CustomWidget') {
    // Values for a developer's own widget: each goes to the constructor parameter of the same name.
    const custom = document.customWidgets?.find((entry) => entry.id === widget.props.custom);
    if (!custom) return null;
    return (
      <fieldset disabled={busy} className="min-w-0 space-y-1.5 border-t border-border p-3">
        <legend className="sr-only">Custom widget values</legend>
        <h3 className="truncate text-xs font-semibold">Values for {custom.name}</h3>
        <p className="truncate font-mono text-[10px] text-muted-foreground">lib/{custom.file}</p>
        {!custom.params?.length && <p className="text-[11px] text-muted-foreground">{custom.name} takes no values.</p>}
        {(custom.params ?? []).map((param) => (
          <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
            <span><span className="font-mono">{param.name}</span> ({typeLabel(document, param.type)}){widget.args?.[param.name] ? '' : ' · constructor default'}</span>
            <ValueInput key={JSON.stringify(widget.args?.[param.name] ?? null)} label={`Custom widget value for ${param.name}`} type={param.type} value={widget.args?.[param.name]} env={env}
              onChange={(value) => onChange(param.name, value ?? null)} />
          </div>
        ))}
      </fieldset>
    );
  }
  const component = componentOf(document, widget);
  if (!widget || !component) return null;
  const params = component.params ?? [];
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-1.5 border-t border-border p-3">
      <legend className="sr-only">Component values</legend>
      <div className="flex items-center gap-1">
        <h3 className="flex-1 truncate text-xs font-semibold">{component.name}</h3>
        <Button type="button" size="xs" variant="outline" onClick={() => onOpen(component.id)}>Edit component</Button>
      </div>
      {!params.length && <p className="text-[11px] text-muted-foreground">This component has no parameters. Add them while editing the component.</p>}
      {params.map((param) => (
        <div key={param.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="min-w-0 flex-1 truncate"><span className="font-mono">{param.name}</span> ({typeLabel(document, param.type)}){widget.args?.[param.name] ? '' : ` · default ${showTyped(document, param.type, param.initial)}`}</span>
            {widget.args?.[param.name] && <Button type="button" variant="ghost" size="xs" className="h-5 px-1 text-[10px]" aria-label={`Use the default for ${param.name}`} onClick={() => onChange(param.name, null)}>Default</Button>}
          </span>
          <ValueInput key={JSON.stringify(widget.args?.[param.name] ?? null)} label={`Component value for ${param.name}`} type={param.type} value={widget.args?.[param.name]} env={env}
            onChange={(value) => onChange(param.name, value ?? null)} />
        </div>
      ))}
      {(component.builders ?? []).map((builder) => (
        <label key={builder.name} className="grid gap-0.5 text-[11px] text-muted-foreground">
          <span><span className="font-mono">{builder.name}</span> (widget builder{builder.params?.length ? ` · ${builder.params.map((param) => `${param.type} ${param.name}`).join(', ')}` : ''})</span>
          <Select aria-label={`Widget builder ${builder.name} component`} className={inputStyle} value={widget.builders?.[builder.name] ?? ''}
            onChange={(event) => onChoose?.(builder.name, event.currentTarget.value || null)}>
            <option value="">None</option>
            {(document.components ?? []).filter((entry) => !builderMismatch(builder, entry)).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </Select>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Action blocks, the reference's reusable action lists: App level blocks any page or component can run, and the Page or
 * Component level blocks of the one being edited. Each block has typed parameters with defaults, actions and an optional return value.
 */
export function ActionBlocksPanel({ document, page, busy, apply }: {
  document: BuilderDocument; page: Page; busy: boolean; apply: (operations: BuilderOperation[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [level, setLevel] = useState<'local' | 'app'>('local');
  const local = page.component ? 'Component' : 'Page';
  const entries = [...(page.actionBlocks ?? []).map((block) => ({ block, app: false })), ...(document.actionBlocks ?? []).map((block) => ({ block, app: true }))];
  const current = entries.find((entry) => entry.block.id === open);
  const save = (app: boolean, block: ActionBlock, renames?: Record<string, string>) => apply([{ type: 'setActionBlock', owner: app ? null : page.id, block, ...(renames ? { renames } : {}) }]);
  const create = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = `blk-${crypto.randomUUID().slice(0, 8)}`;
    apply([{ type: 'setActionBlock', owner: level === 'app' ? null : page.id, block: { id, name: trimmed, actions: [] } }]);
    setOpen(id);
    setName('');
  };
  return (
    <section aria-label="Action blocks" className="space-y-2">
      <h2 className="px-1 text-xs font-semibold">Action blocks</h2>
      {entries.length > 0 && (
        <ul className="space-y-1">
          {entries.map(({ block, app }) => (
            <li key={block.id} className="flex items-center gap-1">
              <Button type="button" variant={open === block.id ? 'secondary' : 'ghost'} size="xs" className="min-w-0 flex-1 justify-start truncate font-mono" aria-pressed={open === block.id}
                aria-label={`Edit action block ${block.name}`} onClick={() => setOpen(open === block.id ? null : block.id)}>
                {block.name}<span className="ml-1 font-sans text-[10px] text-muted-foreground">{app ? 'App' : local}{block.returns ? ` · → ${block.returns.type}` : ''}</span>
              </Button>
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete action block ${block.name}`} disabled={busy}
                onClick={() => { apply([{ type: 'removeActionBlock', id: block.id }]); if (open === block.id) setOpen(null); }}><Trash2 /></Button>
            </li>
          ))}
        </ul>
      )}
      <form className="grid grid-cols-[1fr_auto_auto] items-center gap-1" onSubmit={create}>
        <input aria-label="New action block name" placeholder="blockName" className={`${inputStyle} font-mono`} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
        <Select aria-label="New action block level" className={`${inputStyle} w-auto`} value={level} onChange={(event) => setLevel(event.currentTarget.value as 'local' | 'app')}>
          <option value="local">{local} level</option><option value="app">App level</option>
        </Select>
        <Button type="submit" variant="outline" size="icon-xs" aria-label="Create action block" disabled={busy || !name.trim()}><Plus /></Button>
      </form>
      {current && <BlockEditor key={current.block.id} document={document} page={page} block={current.block} app={current.app} busy={busy} save={(block, renames) => save(current.app, block, renames)} />}
    </section>
  );
}

function BlockEditor({ document, page, block, app, busy, save }: {
  document: BuilderDocument; page: Page; block: ActionBlock; app: boolean; busy: boolean; save: (block: ActionBlock, renames?: Record<string, string>) => void;
}) {
  // App level blocks see only app state; others see the page or component they belong to.
  const view = app ? appLevel() : page;
  const params = block.params ?? [];
  const env: Env = {
    document, page: view, variables: scopedVariables(document, view), inputs: app ? [] : pageInputs(document, page),
    forms: app ? [] : pageWidgets(document, page, ['Form']), fields: app ? [] : pageWidgets(document, page, resettableTypes),
    lists: [], outputs: params.map((param) => ({ name: param.name, type: param.type })), items: [],
  };
  const withParams = (next: StateVariable[]) => {
    const { params: _old, ...rest } = block;
    void _old;
    return next.length ? { ...rest, params: next } : rest;
  };
  const returnEnv: Env = { ...env, outputs: [...env.outputs, ...block.actions.flatMap((action) => outputsOf(document, action, view))] };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-2 rounded-md border border-border p-2">
      <legend className="sr-only">Action block {block.name}</legend>
      <label className="grid grid-cols-[auto_1fr] items-center gap-1 text-[11px] text-muted-foreground">Name
        <input aria-label="Action block name" className={`${inputStyle} font-mono`} defaultValue={block.name} maxLength={64}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={(event) => { const next = event.currentTarget.value.trim(); if (next && next !== block.name) save({ ...block, name: next }); else event.currentTarget.value = block.name; }} />
      </label>
      <VariableList document={document} title="Parameters (default values)" label="Block" variables={params} busy={busy}
        onAdd={(variable) => save(withParams([...params, variable]))}
        onChange={(name, variable) => {
          if (!variable) { save(withParams(params.filter((param) => param.name !== name))); return; }
          save(withParams(params.map((param) => (param.name === name ? variable : param))), variable.name !== name ? { [name]: variable.name } : undefined);
        }} />
      <ActionList name={block.name} actions={block.actions} env={env} depth={0} onChange={(actions) => save({ ...block, actions })} />
      <div className="grid gap-1">
        <Select aria-label="Return value type" className={inputStyle} value={block.returns?.type ?? ''} onChange={(event) => {
          const type = event.currentTarget.value as VarType | '';
          const { returns: _old, ...rest } = block;
          void _old;
          save(type ? { ...rest, returns: { type, value: { literal: defaultValue(type) } } } : rest);
        }}>
          <option value="">Returns nothing</option>
          {varTypes.map((type) => <option key={type} value={type}>Returns {type}</option>)}
        </Select>
        {block.returns && (
          <ValueInput key={JSON.stringify(block.returns)} label="Return value" type={block.returns.type} value={block.returns.value} env={returnEnv}
            onChange={(value) => save({ ...block, returns: { type: block.returns!.type, value: value ?? { literal: defaultValue(block.returns!.type) } } })} />
        )}
      </div>
    </fieldset>
  );
}

/**
 * Conditional values of one property, like the reference's Conditional Value: cases checked in order, each a condition and
 * the value it gives; when none holds, the property's fixed value applies. Action outputs do not exist while the page builds.
 */
export function ConditionalValueEditor({ document, page, items = [], label, cases, fallback, renderValue, onChange }: {
  document: BuilderDocument; page: Page; items?: readonly string[]; label: string; cases: ConditionalCase[] | undefined;
  /** The value a new case starts with: the property's fixed value. */
  fallback: PropValue;
  renderValue: (value: PropValue, onChange: (value: PropValue) => void, label: string) => ReactNode;
  onChange: (cases: ConditionalCase[] | null) => void;
}) {
  const env: Env = { document, page, variables: scopedVariables(document, page), inputs: pageInputs(document, page), forms: [], fields: [], lists: [], outputs: [], items };
  const list = cases ?? [];
  const add = () => {
    const left = firstSource(env);
    if (left) onChange([...list, { condition: { combine: 'and', terms: [defaultTerm(env, left)] }, value: fallback }]);
  };
  const canAdd = list.length < MAX_CONDITIONAL_CASES && Boolean(firstSource(env));
  const set = (index: number, entry: ConditionalCase | null) => {
    const next = entry ? list.map((current, at) => (at === index ? entry : current)) : list.filter((_, at) => at !== index);
    onChange(next.length ? next : null);
  };
  if (!list.length) {
    return (
      <Button type="button" variant="ghost" size="xs" className="justify-self-start text-[11px]" disabled={!canAdd} aria-label={`Add conditional value for ${label}`}
        title={canAdd ? undefined : 'Add a page or app variable first; a conditional value compares variables or widget values.'} onClick={add}>
        <Plus className="size-3" />Conditional value
      </Button>
    );
  }
  return (
    <div role="group" aria-label={`Conditional values of ${label}`} className="space-y-1.5 rounded-md border border-primary/40 p-1.5">
      {list.map((entry, index) => (
        <div key={index} className="space-y-1">
          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className="flex-1">{index ? 'Else if' : 'If'}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${label} case ${index + 1}`} onClick={() => set(index, null)}><Trash2 /></Button>
          </div>
          <ConditionEditor condition={entry.condition} env={env} onChange={(condition) => set(index, { ...entry, condition })} />
          <div className="text-[11px] text-muted-foreground">then {label}</div>
          {renderValue(entry.value, (value) => set(index, { ...entry, value }), `${label} case ${index + 1} value`)}
        </div>
      ))}
      <div className="flex items-center gap-1">
        <span className="flex-1 text-[11px] text-muted-foreground">Otherwise the value above.</span>
        <Button type="button" variant="ghost" size="xs" disabled={!canAdd} aria-label={`Add ${label} case`} onClick={add}><Plus className="size-3" />Case</Button>
      </div>
    </div>
  );
}
