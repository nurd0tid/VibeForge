'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { pathName, type ApiCall, type ApiPath } from '@/lib/flutter-builder/api';
import { apiTypes, defaultValue, parseScalar, type StateVariable, type VarType } from '@/lib/flutter-builder/logic';
import { applyOperations, BuilderError, type BuilderDocument, type BuilderOperation } from '@/lib/flutter-builder/model';
import { enumOf, isDataType, isEnumType, typeDefault } from '@/lib/flutter-builder/data-types';
import { Select } from './Select';
import { TypedValue, TypeOptions } from './TypesPanel';

export const inputStyle = 'h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-primary';
export const newId = () => crypto.randomUUID();
export type Apply = (operations: BuilderOperation[], after?: () => void) => void;

/** Try operations locally first, so a refusal is shown inside the dialog. */
export function attempt(document: BuilderDocument, operations: BuilderOperation[], apply: Apply, after: () => void, setError: (message: string) => void) {
  try {
    applyOperations(document, operations);
    setError('');
    apply(operations, after);
  } catch (problem) {
    setError(problem instanceof BuilderError || problem instanceof Error ? problem.message : 'That change could not be applied.');
  }
}

export type VariableDraft = { name: string; type: VarType; initial: string; origin?: string };
export type PathDraft = ApiPath & { origin?: string };

export const variableDrafts = (call?: ApiCall): VariableDraft[] => call?.variables.map((variable) => ({ name: variable.name, type: variable.type, initial: String(variable.initial), origin: variable.name })) ?? [];
export const pathDrafts = (call?: ApiCall): PathDraft[] => call?.paths.map((path) => ({ ...path, origin: path.name })) ?? [];
export const draftVariables = (document: BuilderDocument, variables: VariableDraft[]): StateVariable[] => variables.map((variable) => {
  const initial = variable.initial === '' ? typeDefault(document, variable.type) : isEnumType(variable.type) || isDataType(variable.type) ? variable.initial : parseScalar(variable.type, variable.initial);
  if (initial === undefined) throw new Error(`The default of ${variable.name || 'a variable'} must be a ${variable.type}.`);
  return { name: variable.name.trim(), type: variable.type, initial };
});
export const draftPaths = (paths: PathDraft[]): ApiPath[] => paths.map(({ name, path, type }) => ({ name: name.trim(), path: path.trim(), type }));
const renamed = (rows: { name: string; origin?: string }[]) => Object.fromEntries(rows.filter((row) => row.origin && row.origin !== row.name.trim()).map((row) => [row.origin!, row.name.trim()]));
/** The operation that saves a call and keeps everything that reads its renamed variables and paths. */
export const saveCall = (call: ApiCall, variables: VariableDraft[], paths: PathDraft[]): BuilderOperation => ({ type: 'setApiCall', call, renames: { variables: renamed(variables), paths: renamed(paths) } });

export function VariablesEditor({ document, variables, setVariables }: { /** Left out where custom types cannot be sent. */ document?: BuilderDocument; variables: VariableDraft[]; setVariables: (variables: VariableDraft[]) => void }) {
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-xs font-medium">Variables</legend>
      {variables.map((variable, index) => (
        <div key={index} className="grid grid-cols-[1fr_auto_1fr_auto] items-start gap-1">
          <input aria-label={`Variable ${index + 1} name`} className={`${inputStyle} font-mono`} value={variable.name} maxLength={64}
            onChange={(event) => setVariables(variables.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} />
          <Select aria-label={`Variable ${index + 1} type`} className={`${inputStyle} w-auto`} value={variable.type}
            onChange={(event) => setVariables(variables.map((item, at) => (at === index ? { ...item, type: event.target.value as VarType, initial: '' } : item)))}>
            {document ? <TypeOptions document={document} plain={apiTypes} /> : apiTypes.map((option) => <option key={option}>{option}</option>)}
          </Select>
          {document && isEnumType(variable.type) ? (
            <Select aria-label={`Variable ${index + 1} default`} className={inputStyle} value={variable.initial || String(typeDefault(document, variable.type))}
              onChange={(event) => setVariables(variables.map((item, at) => (at === index ? { ...item, initial: event.target.value } : item)))}>
              {enumOf(document, variable.type)?.values.map((option) => <option key={option}>{option}</option>)}
            </Select>
          ) : document && isDataType(variable.type) ? (
            <div className="min-w-0"><TypedValue document={document} type={variable.type} value={variable.initial || typeDefault(document, variable.type)} label={`Variable ${index + 1} default`}
              onChange={(next) => setVariables(variables.map((item, at) => (at === index ? { ...item, initial: String(next) } : item)))} /></div>
          ) : (
            <input aria-label={`Variable ${index + 1} default`} className={inputStyle} placeholder={String(defaultValue(variable.type))} value={variable.initial}
              onChange={(event) => setVariables(variables.map((item, at) => (at === index ? { ...item, initial: event.target.value } : item)))} />
          )}
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove variable ${index + 1}`} onClick={() => setVariables(variables.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="xs" onClick={() => setVariables([...variables, { name: '', type: 'String', initial: '' }])}><Plus />Add variable</Button>
    </fieldset>
  );
}

export function PathsEditor({ document, paths, setPaths }: { document: BuilderDocument; paths: PathDraft[]; setPaths: (paths: PathDraft[]) => void }) {
  const taken = new Set(paths.map((path) => path.name));
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-xs font-medium">JSON paths</legend>
      {paths.map((path, index) => (
        <div key={index} className="grid grid-cols-[1fr_1.4fr_auto_auto] gap-1">
          <input aria-label={`JSON path ${index + 1} name`} className={`${inputStyle} font-mono`} value={path.name} maxLength={64}
            onChange={(event) => setPaths(paths.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} />
          <input aria-label={`JSON path ${index + 1}`} className={`${inputStyle} font-mono`} placeholder="$.data.name" value={path.path} maxLength={256}
            onChange={(event) => setPaths(paths.map((item, at) => (at === index ? { ...item, path: event.target.value } : item)))} />
          <Select aria-label={`JSON path ${index + 1} type`} className={`${inputStyle} w-auto`} value={path.type}
            onChange={(event) => setPaths(paths.map((item, at) => (at === index ? { ...item, type: event.target.value as ApiPath['type'] } : item)))}>
            <TypeOptions document={document} plain={apiTypes} /><option value="List">List</option>
          </Select>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove JSON path ${index + 1}`} onClick={() => setPaths(paths.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="xs" onClick={() => setPaths([...paths, { name: pathName('$.value', taken), path: '$.', type: 'String' }])}><Plus />Add JSON path</Button>
    </fieldset>
  );
}
