'use client';

import { useState } from 'react';
import { Database, Globe, Lock, Plus, Send, Settings2, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiBridge, type ResponsePreview } from '@/features/api-workbench/client';
import {
  apiClassName, callUrl, httpMethods, pathName, suggestPaths, testRequest,
  type ApiCall, type ApiDefinitions, type ApiGroup, type HttpMethod, type KeyValue,
} from '@/lib/flutter-builder/api';
import { testableValues } from '@/lib/flutter-builder/environments';
import { authProvider, backendWarnings, operationDef } from '@/lib/flutter-builder/backend';
import { defaultValue, parseScalar } from '@/lib/flutter-builder/logic';
import type { BuilderDocument } from '@/lib/flutter-builder/model';
import { isCustomType, typeDefault } from '@/lib/flutter-builder/data-types';
import { TypedValue } from './TypesPanel';
import { attempt, draftPaths, draftVariables, inputStyle, newId, pathDrafts, PathsEditor, saveCall, variableDrafts, VariablesEditor, type Apply, type PathDraft, type VariableDraft } from './ApiFields';
import { FormDialog } from './FormDialog';
import { BackendSettingsDialog, OperationDialog } from './BackendDialogs';
import { Select } from './Select';

const emptyApi: ApiDefinitions = { groups: [], calls: [] };

function PairsEditor({ label, rows, onChange, namePlaceholder, valuePlaceholder }: {
  label: string; rows: KeyValue[]; onChange: (rows: KeyValue[]) => void; namePlaceholder: string; valuePlaceholder: string;
}) {
  const set = (index: number, change: Partial<KeyValue>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...change } : row)));
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-xs font-medium">{label}s</legend>
      {rows.map((row, index) => (
        <div key={index} className="grid grid-cols-[1fr_2fr_auto] gap-1">
          <input aria-label={`${label} ${index + 1} name`} className={`${inputStyle} font-mono`} placeholder={namePlaceholder} value={row.name} onChange={(event) => set(index, { name: event.target.value })} />
          <input aria-label={`${label} ${index + 1} value`} className={`${inputStyle} font-mono`} placeholder={valuePlaceholder} value={row.value} onChange={(event) => set(index, { value: event.target.value })} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="xs" onClick={() => onChange([...rows, { name: '', value: '' }])}><Plus />Add {label.toLowerCase()}</Button>
    </fieldset>
  );
}

/** How to write the app's environment values here. */
const EnvironmentHint = ({ document }: { document: BuilderDocument }) => (document.environmentVariables?.length
  ? <> Environment values: {document.environmentVariables.map((variable) => `[env:${variable.name}]`).join(', ')}.</> : null);

function CallDialog({ document, call, apply, onClose }: { document: BuilderDocument; call?: ApiCall; apply: Apply; onClose: () => void }) {
  const api = document.api ?? emptyApi;
  const [name, setName] = useState(call?.name ?? '');
  const [group, setGroup] = useState(call?.group ?? '');
  const [method, setMethod] = useState<HttpMethod>(call?.method ?? 'GET');
  const [url, setUrl] = useState(call?.url ?? '');
  const [headers, setHeaders] = useState<KeyValue[]>(call?.headers ?? []);
  const [params, setParams] = useState<KeyValue[]>(call?.params ?? []);
  const [body, setBody] = useState(call?.body ?? '');
  const [variables, setVariables] = useState<VariableDraft[]>(() => variableDrafts(call));
  const [paths, setPaths] = useState<PathDraft[]>(() => pathDrafts(call));
  const [signedIn, setSignedIn] = useState(Boolean(call?.signedIn));
  const [isPrivate, setPrivate] = useState(Boolean(call?.private));
  const [error, setError] = useState('');
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [response, setResponse] = useState<ResponsePreview & { json?: unknown }>();
  const [testError, setTestError] = useState('');
  const [sending, setSending] = useState(false);
  const id = call?.id ?? newId();

  const build = (): ApiCall => ({
    id, name: name.trim(), ...(group ? { group } : {}), method, url: url.trim(), headers, params, body: method === 'GET' ? '' : body,
    variables: draftVariables(document, variables), paths: draftPaths(paths),
    ...(signedIn ? { signedIn: true as const } : {}), ...(isPrivate ? { private: true as const } : {}),
  });
  const save = () => {
    try {
      const next = build();
      attempt(document, [saveCall(next, variables, paths)], apply, onClose, setError);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The API call is invalid.');
    }
  };
  const send = async () => {
    const bridge = apiBridge();
    if (!bridge) { setTestError('Testing API calls needs VibeForge Desktop.'); return; }
    setSending(true);
    setTestError('');
    setResponse(undefined);
    try {
      const values = Object.fromEntries(variables.map((variable) => {
        const raw = testValues[variable.name] ?? variable.initial;
        return [variable.name, isCustomType(variable.type) ? raw || typeDefault(document, variable.type) : parseScalar(variable.type, raw) ?? defaultValue(variable.type)];
      }));
      const request = testRequest(api, { ...build(), body }, values, testableValues(document));
      const result = await bridge({ action: 'send', id: newId(), ...request, method: request.method });
      if ('error' in result) { setTestError(result.error); return; }
      let json: unknown;
      try { json = JSON.parse(result.data.preview); } catch { json = undefined; }
      setResponse({ ...result.data, json });
    } catch (problem) {
      setTestError(problem instanceof Error ? problem.message : 'The request could not be sent.');
    } finally {
      setSending(false);
    }
  };
  const taken = new Set(paths.map((path) => path.name));
  const suggestions = response?.json !== undefined ? suggestPaths(response.json).filter((suggestion) => !paths.some((path) => path.path === suggestion.path)) : [];
  const fullUrl = (() => { try { return callUrl(api, { ...build(), url }); } catch { return url; } })();

  return (
    <FormDialog title={call ? `Edit ${call.name}` : 'New API call'} error={error} clearError={() => setError('')} onClose={onClose}
      description={<>Use [name] for a variable in the URL, headers and query, and &lt;name&gt; in the JSON body.<EnvironmentHint document={document} />{name.trim() && /^[A-Za-z]/.test(name.trim()) ? ` Generates ${apiClassName(name)}.` : ''}</>}
      footer={<>
        {call ? <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => attempt(document, [{ type: 'removeApiCall', id: call.id }], apply, onClose, setError)}><Trash2 />Delete call</Button> : null}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" onClick={save}>Save call</Button>
        </div>
      </>}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <label className="grid gap-1 text-xs text-muted-foreground">Call name<input aria-label="Call name" className={inputStyle} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">Group
              <Select aria-label="API group" className={inputStyle} value={group} onChange={(event) => setGroup(event.target.value)}>
                <option value="">None</option>
                {api.groups.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
              </Select>
            </label>
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <Select aria-label="Method" className={`${inputStyle} w-auto font-mono`} value={method} onChange={(event) => setMethod(event.target.value as HttpMethod)}>
              {httpMethods.map((option) => <option key={option}>{option}</option>)}
            </Select>
            <input aria-label={group ? 'Path after the base URL' : 'URL'} className={`${inputStyle} font-mono`} placeholder={group ? '/users/[id]' : 'https://api.example.com/users/[id]'} value={url} maxLength={2048} onChange={(event) => setUrl(event.target.value)} />
          </div>
          {group && <p className="break-all font-mono text-[11px] text-muted-foreground" aria-label="Full URL">{fullUrl}</p>}
          <PairsEditor label="Header" rows={headers} onChange={setHeaders} namePlaceholder="Authorization" valuePlaceholder="Bearer [token]" />
          <PairsEditor label="Query parameter" rows={params} onChange={setParams} namePlaceholder="page" valuePlaceholder="[page]" />
          <label className="grid gap-1 text-xs text-muted-foreground">JSON body
            <textarea aria-label="JSON body" className={`${inputStyle} h-24 py-1 font-mono`} disabled={method === 'GET'} placeholder={method === 'GET' ? 'GET requests have no body.' : '{"name": <name>}'} value={method === 'GET' ? '' : body} onChange={(event) => setBody(event.target.value)} />
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={isPrivate} onChange={(event) => { setPrivate(event.target.checked); if (event.target.checked) setSignedIn(false); }} />
            <span>Keep private<span className="block text-[11px] text-muted-foreground">Your own server sends this call, so its address, headers and secrets never enter the app. Write a secret as [secret:NAME]; the server reads NAME from its environment.</span></span>
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={signedIn} disabled={isPrivate || (!signedIn && !authProvider(document))} onChange={(event) => setSignedIn(event.target.checked)} />
            <span>Send the signed-in user&apos;s token<span className="block text-[11px] text-muted-foreground">{authProvider(document) || signedIn ? 'Adds an Authorization header while someone is signed in.' : 'Add a sign-in operation first.'}</span></span>
          </label>
        </div>
        <div className="min-w-0 space-y-3">
          <VariablesEditor document={document} variables={variables} setVariables={setVariables} />
          <PathsEditor document={document} paths={paths} setPaths={setPaths} />
          <section aria-label="Response and test" className="min-w-0 space-y-1 rounded-md border border-border p-2">
            <h3 className="text-xs font-medium">Response &amp; test</h3>
            {variables.filter((variable) => variable.name.trim()).map((variable) => (
              <label key={variable.name} className="grid grid-cols-[auto_1fr] items-center gap-2 text-[11px] text-muted-foreground">
                <span className="font-mono">{variable.name}</span>
                {isCustomType(variable.type) ? (
                  <div className="min-w-0"><TypedValue document={document} type={variable.type} value={testValues[variable.name] || variable.initial || typeDefault(document, variable.type)} label={`Test value for ${variable.name}`}
                    onChange={(next) => setTestValues({ ...testValues, [variable.name]: String(next) })} /></div>
                ) : (
                  <input aria-label={`Test value for ${variable.name}`} className={inputStyle} value={testValues[variable.name] ?? variable.initial}
                    onChange={(event) => setTestValues({ ...testValues, [variable.name]: event.target.value })} />
                )}
              </label>
            ))}
            <Button type="button" size="xs" variant="outline" disabled={sending || isPrivate} onClick={() => void send()}><Send />{sending ? 'Sending…' : 'Test API call'}</Button>
            {isPrivate && <p className="text-[11px] text-muted-foreground">A private call is tested by running your app with its server, because the editor does not hold the secret.</p>}
            {testError && <p role="alert" className="text-xs text-destructive">{testError}</p>}
            {response && (
              <div className="space-y-1">
                <p className="text-xs" aria-label="Test status">Status {response.status} {response.statusText} · {Math.round(response.durationMs)} ms</p>
                <pre aria-label="Test response" className="max-h-40 overflow-auto rounded bg-muted p-2 text-[11px]">{response.json !== undefined ? JSON.stringify(response.json, null, 2) : response.preview}</pre>
                {suggestions.length > 0 && (
                  <ul aria-label="Suggested JSON paths" className="max-h-40 space-y-0.5 overflow-auto">
                    {suggestions.map((suggestion) => (
                      <li key={suggestion.path} className="flex items-center gap-1 text-[11px]">
                        <span className="min-w-0 flex-1 truncate font-mono" title={suggestion.sample}>{suggestion.path}</span>
                        <span className="text-muted-foreground">{suggestion.type}</span>
                        <Button type="button" size="icon-xs" variant="ghost" aria-label={`Add path ${suggestion.path}`}
                          onClick={() => setPaths([...paths, { name: pathName(suggestion.path, taken), path: suggestion.path, type: suggestion.type }])}><Plus /></Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </FormDialog>
  );
}

function GroupDialog({ document, group, apply, onClose }: { document: BuilderDocument; group?: ApiGroup; apply: Apply; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(group?.baseUrl ?? '');
  const [headers, setHeaders] = useState<KeyValue[]>(group?.headers ?? []);
  const [error, setError] = useState('');
  return (
    <FormDialog title={group ? `Edit ${group.name}` : 'New API group'} className="sm:max-w-lg" error={error} clearError={() => setError('')} onClose={onClose}
      description={<>Calls in a group share its base URL and headers. A call&apos;s own header with the same name wins.<EnvironmentHint document={document} /></>}
      footer={<>
        {group ? <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => attempt(document, [{ type: 'removeApiGroup', id: group.id }], apply, onClose, setError)}><Trash2 />Delete group</Button> : null}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" onClick={() => attempt(document, [{ type: 'setApiGroup', group: { id: group?.id ?? newId(), name: name.trim(), baseUrl: baseUrl.trim(), headers } }], apply, onClose, setError)}>Save group</Button>
        </div>
      </>}>
      <label className="grid gap-1 text-xs text-muted-foreground">Group name<input aria-label="Group name" className={inputStyle} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Base URL<input aria-label="Base URL" className={`${inputStyle} font-mono`} placeholder="https://api.example.com/v1" value={baseUrl} maxLength={2048} onChange={(event) => setBaseUrl(event.target.value)} /></label>
      <PairsEditor label="Header" rows={headers} onChange={setHeaders} namePlaceholder="X-Api-Version" valuePlaceholder="2" />
    </FormDialog>
  );
}

/** API groups and calls, like the reference's API Calls panel. Actions run them with the API call action. */
export function ApiPanel({ document, busy, apply }: { document: BuilderDocument; busy: boolean; apply: Apply }) {
  const [editing, setEditing] = useState<{ kind: 'call' | 'group' | 'operation' | 'settings'; id?: string }>();
  const api = document.api ?? emptyApi;
  const close = () => setEditing(undefined);
  const warnings = backendWarnings(document);
  const callButton = (call: ApiCall) => (
    <li key={call.id}>
      <button type="button" className="flex w-full items-center gap-1 truncate rounded px-2 py-1 text-left text-xs hover:bg-muted" aria-label={`Edit API call ${call.name}`}
        disabled={busy} onClick={() => setEditing({ kind: call.operation ? 'operation' : 'call', id: call.id })}>
        <span className="w-12 shrink-0 font-mono text-[10px] text-muted-foreground">{call.operation ? (operationDef(call.operation.kind).sql ? 'SQL' : operationDef(call.operation.kind).group === 'Sign-in' ? 'AUTH' : 'DATA') : call.method}</span>
        <span className="truncate">{call.name}</span>
        {call.private && <Lock className="ml-auto size-3 shrink-0" aria-label="Private" />}
      </button>
    </li>
  );
  return (
    <section aria-label="API calls" className="space-y-1">
      <h2 className="flex items-center gap-1 px-1 text-xs font-semibold"><Globe className="size-3" />API calls</h2>
      {api.groups.map((group) => (
        <div key={group.id}>
          <button type="button" className="w-full truncate rounded px-2 py-0.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-muted" aria-label={`Edit API group ${group.name}`}
            disabled={busy} onClick={() => setEditing({ kind: 'group', id: group.id })}>{group.name}</button>
          <ul className="ml-2 space-y-0.5">{api.calls.filter((call) => call.group === group.id).map(callButton)}</ul>
        </div>
      ))}
      <ul className="space-y-0.5">{api.calls.filter((call) => !call.group).map(callButton)}</ul>
      {!api.calls.length && <p className="px-1 text-[11px] text-muted-foreground">No API calls yet.</p>}
      {warnings.length > 0 && (
        <ul aria-label="API warnings" className="space-y-1 px-1">
          {warnings.map((warning) => <li key={warning.message} className="flex gap-1 text-[11px] text-amber-700 dark:text-amber-300"><TriangleAlert className="mt-0.5 size-3 shrink-0" /><span className="min-w-0 break-words">{warning.message}</span></li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setEditing({ kind: 'call' })}><Plus />Add API call</Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setEditing({ kind: 'group' })}><Plus />Add group</Button>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setEditing({ kind: 'operation' })}><Database />Add backend operation</Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setEditing({ kind: 'settings' })}><Settings2 />Backend settings</Button>
      </div>
      {editing?.kind === 'call' && <CallDialog document={document} call={api.calls.find((call) => call.id === editing.id)} apply={apply} onClose={close} />}
      {editing?.kind === 'operation' && <OperationDialog document={document} call={api.calls.find((call) => call.id === editing.id)} apply={apply} onClose={close} />}
      {editing?.kind === 'settings' && <BackendSettingsDialog document={document} apply={apply} onClose={close} />}
      {editing?.kind === 'group' && <GroupDialog document={document} group={api.groups.find((group) => group.id === editing.id)} apply={apply} onClose={close} />}
    </section>
  );
}
