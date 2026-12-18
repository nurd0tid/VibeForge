'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { GraphqlConfig } from '@/lib/api-workbench-model';
import type { Schema } from './graphql';
import { inputClass } from './fields';

export type SchemaState = { busy: boolean; error: string; schema: Schema | null; fetchedAt: number | null };

const textareaClass = 'w-full resize-y rounded border bg-background p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive';

function variablesProblem(raw: string) {
  if (!raw.trim()) return '';
  try {
    const value: unknown = JSON.parse(raw.replace(/\{\{\s*[^}]+\s*\}\}/g, '0'));
    return value && typeof value === 'object' && !Array.isArray(value) ? '' : 'Variables must be a JSON object.';
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid JSON.';
  }
}

/** Query, variables (JSON object) and optional operation name of a GraphQL request. */
export function GraphqlQueryEditor({ config, onChange }: { config: GraphqlConfig; onChange: (config: GraphqlConfig) => void }) {
  const problem = variablesProblem(config.variables);
  const set = (patch: Partial<GraphqlConfig>) => onChange({ ...config, ...patch });
  return (
    <div className="grid gap-2">
      <label className="grid gap-1 text-xs">Query
        <textarea aria-label="GraphQL query" spellCheck={false} maxLength={256 * 1024} className={`${textareaClass} min-h-36`}
          placeholder={'query User($id: ID!) {\n  user(id: $id) { id name }\n}'} value={config.query} onChange={(event) => set({ query: event.target.value })} />
      </label>
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_14rem]">
        <label className="grid gap-1 text-xs">Variables (JSON)
          <textarea aria-label="GraphQL variables" spellCheck={false} maxLength={256 * 1024} aria-invalid={Boolean(problem)} className={`${textareaClass} min-h-20`}
            placeholder={'{ "id": "1" }'} value={config.variables} onChange={(event) => set({ variables: event.target.value })} />
        </label>
        <label className="grid content-start gap-1 text-xs">Operation name (optional)
          <input className={`${inputClass} font-mono`} aria-label="GraphQL operation name" autoComplete="off" spellCheck={false} maxLength={256}
            placeholder="User" value={config.operationName} onChange={(event) => set({ operationName: event.target.value })} />
        </label>
      </div>
      <div className="flex items-center gap-2 text-xs">
        {problem ? <span role="alert" className="text-destructive" data-graphql-variables-error>{problem}</span>
          : <span className="text-muted-foreground">{config.variables.trim() ? 'Valid variables' : 'No variables'} · sent as POST application/json</span>}
        <Button type="button" size="sm" variant="ghost" disabled={Boolean(problem) || !config.variables.trim() || /\{\{/.test(config.variables)} title={!config.variables.trim() ? 'There is nothing to format' : /\{\{/.test(config.variables) ? 'JSON with {{variables}} cannot be formatted' : problem ? 'Fix the JSON first' : undefined}
          onClick={() => set({ variables: JSON.stringify(JSON.parse(config.variables), null, 2) })}>Format variables</Button>
      </div>
    </div>
  );
}

/** Browse an introspected schema: root types first, filter by type or field name, expand a type to see its fields. */
export function SchemaBrowser({ state, onFetch, disabled }: { state?: SchemaState; onFetch: () => void; disabled: boolean }) {
  const [filter, setFilter] = useState('');
  const [builtIn, setBuiltIn] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const schema = state?.schema ?? null;
  const visible = useMemo(() => {
    if (!schema) return [];
    const needle = filter.trim().toLowerCase();
    return schema.types.filter((type) => (builtIn || !type.name.startsWith('__'))
      && (!needle || type.name.toLowerCase().includes(needle) || type.fields.some((field) => field.name.toLowerCase().includes(needle))));
  }, [schema, filter, builtIn]);
  const toggle = (name: string) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });
  const roots = schema ? new Map([[schema.queryType, 'query'], [schema.mutationType, 'mutation'], [schema.subscriptionType, 'subscription']]) : new Map();
  return (
    <div className="grid gap-2" data-schema-browser>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled || state?.busy} title={disabled ? 'Enter a URL first' : undefined} onClick={onFetch}>
          <RefreshCw className={`size-3.5 ${state?.busy ? 'animate-spin' : ''}`} /> {schema ? 'Refresh schema' : 'Fetch schema'}
        </Button>
        {schema && (<>
          <input className={`${inputClass} h-7 w-44 text-xs`} aria-label="Filter schema" placeholder="Filter types and fields" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={builtIn} onChange={(event) => setBuiltIn(event.target.checked)} /> Built-in types</label>
          <span className="text-xs text-muted-foreground" data-schema-count={visible.length}>{visible.length} of {schema.types.length} types</span>
        </>)}
      </div>
      {state?.busy && <p role="status" className="text-xs text-muted-foreground">Running the introspection query…</p>}
      {state?.error && <p role="alert" className="text-xs text-destructive" data-schema-error>{state.error}</p>}
      {!schema && !state?.busy && !state?.error && (
        <p className="text-xs text-muted-foreground">Fetch the schema with an introspection query to the URL above. Headers and authorization are included.</p>
      )}
      {schema && (
        <ul className="grid gap-0.5 rounded border p-1" aria-label="GraphQL schema types">
          {visible.map((type) => {
            const expanded = open.has(type.name) || Boolean(filter.trim());
            const root = roots.get(type.name);
            return (
              <li key={type.name} data-schema-type={type.name}>
                <button type="button" className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs hover:bg-muted" aria-expanded={expanded} onClick={() => toggle(type.name)}>
                  {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
                  <span className="font-mono font-semibold">{type.name}</span>
                  <span className="text-[10px] uppercase text-muted-foreground">{root ?? type.kind.toLowerCase().replace('_', ' ')}</span>
                  {type.fields.length > 0 && <span className="text-[10px] text-muted-foreground">{type.fields.length} fields</span>}
                </button>
                {expanded && (
                  <div className="ml-5 grid gap-0.5 border-l pl-2 pb-1">
                    {type.description && <p className="text-[11px] text-muted-foreground">{type.description}</p>}
                    {type.fields.map((field) => (
                      <div key={field.name} className="font-mono text-[11px]" data-schema-field={`${type.name}.${field.name}`} title={field.description || undefined}>
                        <span className={field.deprecated ? 'line-through' : ''}>{field.name}</span>
                        {field.args.length > 0 && <span className="text-muted-foreground">({field.args.map((arg) => `${arg.name}: ${arg.type}`).join(', ')})</span>}
                        <span className="text-muted-foreground">: </span><span className="text-sky-700 dark:text-sky-400">{field.type}</span>
                      </div>
                    ))}
                    {type.values.length > 0 && <div className="font-mono text-[11px] text-muted-foreground" data-schema-enum={type.name}>{type.values.join(' | ')}</div>}
                    {!type.fields.length && !type.values.length && <span className="text-[11px] text-muted-foreground">No fields</span>}
                  </div>
                )}
              </li>
            );
          })}
          {visible.length === 0 && <li className="p-1 text-xs text-muted-foreground">No types match.</li>}
        </ul>
      )}
    </div>
  );
}
