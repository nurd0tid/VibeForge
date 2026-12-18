'use client';

import { useState } from 'react';
import { Plug, PlugZap, Plus, Save, Send, Square, Terminal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  assertionKinds, authTypes, bodyModes, limits, methods, newId, paramsFromUrl, parseProtocols, requestKinds, urlWithParams,
  type ApiRequest, type Assertion, type AssertionKind, type Auth, type AuthType, type BodyMode, type Method, type RequestKind, type WebSocketConfig,
} from '@/lib/api-workbench-model';
import { inputClass, KeyValueTable, MultipartTable } from './fields';
import { GraphqlQueryEditor, SchemaBrowser, type SchemaState } from './GraphqlEditor';
import type { SocketView } from './WebSocketPanel';

type Section = 'query' | 'schema' | 'message' | 'params' | 'auth' | 'headers' | 'body' | 'tests' | 'settings';
const sectionLabels: Record<Section, string> = {
  query: 'Query', schema: 'Schema', message: 'Message', params: 'Params', auth: 'Authorization', headers: 'Headers', body: 'Body', tests: 'Tests', settings: 'Settings',
};
const kindSections: Record<RequestKind, Section[]> = {
  http: ['params', 'auth', 'headers', 'body', 'tests', 'settings'],
  graphql: ['query', 'schema', 'params', 'auth', 'headers', 'tests', 'settings'],
  websocket: ['message', 'params', 'auth', 'headers', 'settings'],
};
export const kindLabels: Record<RequestKind, string> = { http: 'HTTP', graphql: 'GraphQL', websocket: 'WebSocket' };
/** The short label shown in tabs, the tree and history: the HTTP method, GQL or WS. */
export function requestBadge(request: Pick<ApiRequest, 'kind' | 'method'>) {
  return request.kind === 'graphql' ? 'GQL' : request.kind === 'websocket' ? 'WS' : request.method;
}

/** Switching to WebSocket turns http(s):// into ws(s)://, and back. */
function convertScheme(url: string, kind: RequestKind) {
  if (kind === 'websocket') return url.replace(/^http(s?):\/\//i, (_, secure: string) => `ws${secure}://`);
  return url.replace(/^ws(s?):\/\//i, (_, secure: string) => `http${secure}://`);
}
const authLabels: Record<AuthType, string> = { none: 'No auth', bearer: 'Bearer token', basic: 'Basic auth', apikey: 'API key' };
const bodyLabels: Record<BodyMode, string> = { none: 'None', json: 'JSON', text: 'Raw text', form: 'x-www-form-urlencoded', multipart: 'multipart/form-data' };
const assertionLabels: Record<AssertionKind, string> = {
  status: 'Status code equals', jsonEquals: 'JSON path equals', jsonExists: 'JSON path exists',
  headerContains: 'Header contains', bodyContains: 'Body contains', timeBelow: 'Response time below (ms)',
};

function jsonProblem(raw: string) {
  if (!raw.trim()) return 'Enter a JSON body.';
  // {{variables}} are filled in before sending, so validate with neutral placeholders.
  try { JSON.parse(raw.replace(/\{\{\s*[^}]+\s*\}\}/g, '0')); return ''; } catch (error) { return error instanceof Error ? error.message : 'Invalid JSON.'; }
}

export function RequestEditor({
  request, onChange, files, onFile, busy, onSend, onCancel, onSave, onCurl, unresolved, saveLabel, fileError,
  socket, onConnect, onDisconnect, onSendMessage, schema, onFetchSchema,
}: {
  request: ApiRequest;
  onChange: (request: ApiRequest) => void;
  files: Map<string, File>;
  onFile: (partId: string, file: File | null, error?: string) => void;
  busy: boolean;
  onSend: () => void;
  onCancel: () => void;
  onSave: () => void;
  onCurl: () => void;
  unresolved: string[];
  saveLabel: string;
  fileError: string;
  socket?: SocketView;
  onConnect: () => void;
  onDisconnect: () => void;
  onSendMessage: (text: string) => void;
  schema?: SchemaState;
  onFetchSchema: () => void;
}) {
  const [chosen, setSection] = useState<Section>(kindSections[request.kind][0]);
  const sections = kindSections[request.kind];
  const section = sections.includes(chosen) ? chosen : sections[0];
  const live = socket && socket.status !== 'closed';
  const set = (patch: Partial<ApiRequest>) => onChange({ ...request, ...patch });
  const setAuth = (patch: Partial<Auth>) => set({ auth: { ...request.auth, ...patch } });
  const noBody = request.kind !== 'http' || request.method === 'GET' || request.method === 'HEAD';
  const counts: Partial<Record<Section, number>> = {
    params: request.params.filter((row) => row.enabled && row.name).length,
    headers: request.headers.filter((row) => row.enabled && row.name).length,
    tests: request.tests.filter((test) => test.enabled).length,
  };
  const setTest = (index: number, patch: Partial<Assertion>) => set({ tests: request.tests.map((test, at) => at === index ? { ...test, ...patch } : test) });
  const jsonError = request.body.mode === 'json' && !noBody ? jsonProblem(request.body.raw) : '';

  return (
    <div className="grid gap-3" onKeyDown={(event) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === 'Enter') { event.preventDefault(); if (request.kind === 'websocket') { if (socket?.status === 'open') onSendMessage(request.websocket.message); } else if (!busy) onSend(); }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); onSave(); }
    }}>
      <form className="flex gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (request.kind === 'websocket') { if (!live) onConnect(); } else if (!busy) onSend();
      }}>
        <select className={`${inputClass} text-xs font-semibold`} value={request.kind} aria-label="Request type" disabled={Boolean(live)}
          title={live ? 'Disconnect before changing the request type' : 'Request type'}
          onChange={(event) => {
            const kind = event.target.value as RequestKind;
            const url = convertScheme(request.url, kind);
            set({ kind, url, params: paramsFromUrl(url, request.params) });
            setSection(kindSections[kind][0]);
          }}>
          {requestKinds.map((kind) => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}
        </select>
        {request.kind === 'http' ? (
          <select className={`${inputClass} font-mono font-semibold`} value={request.method} aria-label="HTTP method" onChange={(event) => set({ method: event.target.value as Method })}>
            {methods.map((method) => <option key={method}>{method}</option>)}
          </select>
        ) : request.kind === 'graphql' ? <span className="grid place-content-center px-1 font-mono text-xs font-semibold text-muted-foreground" title="GraphQL requests are sent as POST">POST</span> : null}
        <input className={`${inputClass} flex-1 font-mono`} aria-label="Request URL" readOnly={Boolean(live)}
          placeholder={request.kind === 'websocket' ? 'wss://echo.example.com/socket or {{wsUrl}}' : request.kind === 'graphql' ? '{{baseUrl}}/graphql' : '{{baseUrl}}/resource or https://api.example.com/resource'}
          autoComplete="off" spellCheck={false} value={request.url} maxLength={8192}
          onChange={(event) => set({ url: event.target.value, params: paramsFromUrl(event.target.value, request.params) })} />
        {request.kind === 'websocket' ? (live ? (
          <Button type="button" variant="outline" size="sm" onClick={onDisconnect} disabled={socket?.status === 'closing'}>
            <PlugZap className="size-3.5" /> {socket?.status === 'connecting' ? 'Cancel' : 'Disconnect'}
          </Button>
        ) : <Button type="submit" size="sm" disabled={!request.url.trim()} title={request.url.trim() ? undefined : 'Enter a URL first'}><Plug className="size-3.5" /> Connect</Button>)
          : busy ? (
            <Button type="button" variant="outline" size="sm" onClick={onCancel}><Square className="size-3.5" /> Cancel</Button>
          ) : <Button type="submit" size="sm" disabled={!request.url.trim()} title={request.url.trim() ? undefined : 'Enter a URL first'}><Send className="size-3.5" /> Send</Button>}
        <Button type="button" variant="outline" size="sm" onClick={onSave}><Save className="size-3.5" /> {saveLabel}</Button>
        {request.kind !== 'websocket' && <Button type="button" variant="ghost" size="icon-sm" aria-label="Show as cURL" title="Show as cURL" onClick={onCurl}><Terminal className="size-3.5" /></Button>}
      </form>
      {unresolved.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-unresolved>
          Undefined {unresolved.length === 1 ? 'variable' : 'variables'}: {unresolved.map((name) => `{{${name}}}`).join(', ')}. Define {unresolved.length === 1 ? 'it' : 'them'} in the active environment or collection variables.
        </p>
      )}
      <div className="flex flex-wrap gap-1 border-b pb-1" role="tablist" aria-label="Request sections">
        {sections.map((key) => (
          <Button key={key} type="button" role="tab" size="sm" variant={section === key ? 'secondary' : 'ghost'} aria-selected={section === key} onClick={() => setSection(key)}>
            {sectionLabels[key]}{counts[key] ? <span className="ml-1 text-muted-foreground">({counts[key]})</span> : null}
            {key === 'auth' && request.auth.type !== 'none' && <span className="ml-1 size-1.5 rounded-full bg-primary" aria-hidden />}
          </Button>
        ))}
      </div>
      <div className="min-w-0">
        {section === 'query' && <GraphqlQueryEditor config={request.graphql} onChange={(graphql) => set({ graphql })} />}
        {section === 'schema' && <SchemaBrowser state={schema} onFetch={onFetchSchema} disabled={!request.url.trim()} />}
        {section === 'message' && (
          <MessageComposer config={request.websocket} open={socket?.status === 'open'} onChange={(websocket) => set({ websocket })} onSend={onSendMessage} />
        )}
        {section === 'params' && (
          <KeyValueTable label="Query params" rows={request.params} maskSecrets={false}
            onChange={(params) => set({ params, url: urlWithParams(request.url, params) })} />
        )}
        {section === 'headers' && <KeyValueTable label="Headers" rows={request.headers} onChange={(headers) => set({ headers })} />}
        {section === 'auth' && (
          <div className="grid max-w-xl gap-2">
            <label className="grid gap-1 text-xs">Type
              <select className={inputClass} aria-label="Authorization type" value={request.auth.type} onChange={(event) => setAuth({ type: event.target.value as AuthType })}>
                {authTypes.map((type) => <option key={type} value={type}>{authLabels[type]}</option>)}
              </select>
            </label>
            {request.auth.type === 'bearer' && (
              <label className="grid gap-1 text-xs">Token
                <input className={`${inputClass} font-mono`} type="password" autoComplete="off" aria-label="Bearer token" placeholder="{{token}}" value={request.auth.token} onChange={(event) => setAuth({ token: event.target.value })} />
              </label>
            )}
            {request.auth.type === 'basic' && (<>
              <label className="grid gap-1 text-xs">Username
                <input className={inputClass} autoComplete="off" aria-label="Basic auth username" value={request.auth.username} onChange={(event) => setAuth({ username: event.target.value })} />
              </label>
              <label className="grid gap-1 text-xs">Password
                <input className={`${inputClass} font-mono`} type="password" autoComplete="off" aria-label="Basic auth password" placeholder="{{password}}" value={request.auth.password} onChange={(event) => setAuth({ password: event.target.value })} />
              </label>
            </>)}
            {request.auth.type === 'apikey' && (<>
              <label className="grid gap-1 text-xs">Key
                <input className={inputClass} autoComplete="off" aria-label="API key name" placeholder="X-API-Key" value={request.auth.key} onChange={(event) => setAuth({ key: event.target.value })} />
              </label>
              <label className="grid gap-1 text-xs">Value
                <input className={`${inputClass} font-mono`} type="password" autoComplete="off" aria-label="API key value" placeholder="{{apiKey}}" value={request.auth.value} onChange={(event) => setAuth({ value: event.target.value })} />
              </label>
              <label className="grid gap-1 text-xs">Add to
                <select className={inputClass} aria-label="API key location" value={request.auth.in} onChange={(event) => setAuth({ in: event.target.value as Auth['in'] })}>
                  <option value="header">Header</option><option value="query">Query params</option>
                </select>
              </label>
            </>)}
            {request.auth.type !== 'none' && (
              <p className="text-xs text-muted-foreground">Tip: reference a secret environment variable such as {'{{token}}'}. Secret values stay encrypted on this device and are left out of exports.</p>
            )}
          </div>
        )}
        {section === 'body' && (noBody ? <p className="text-xs text-muted-foreground">{request.method} requests send no body.</p> : (
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Body type">
              {bodyModes.map((mode) => (
                <label key={mode} className="flex items-center gap-1 text-xs">
                  <input type="radio" name={`body-${request.id}`} value={mode} checked={request.body.mode === mode} onChange={() => set({ body: { ...request.body, mode } })} />
                  {bodyLabels[mode]}
                </label>
              ))}
            </div>
            {(request.body.mode === 'json' || request.body.mode === 'text') && (<>
              <textarea aria-label="Request body" spellCheck={false} maxLength={256 * 1024} aria-invalid={Boolean(jsonError)}
                className="min-h-32 w-full resize-y rounded border bg-background p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive"
                value={request.body.raw} onChange={(event) => set({ body: { ...request.body, raw: event.target.value } })} />
              {request.body.mode === 'json' && (
                <div className="flex items-center gap-2 text-xs">
                  {jsonError ? <span role="alert" className="text-destructive" data-json-error>{jsonError}</span> : <span className="text-emerald-700 dark:text-emerald-400">Valid JSON</span>}
                  <Button type="button" size="sm" variant="ghost" disabled={Boolean(jsonError) || /\{\{/.test(request.body.raw)} title={/\{\{/.test(request.body.raw) ? 'JSON with {{variables}} cannot be formatted' : jsonError ? 'Fix the JSON first' : undefined}
                    onClick={() => set({ body: { ...request.body, raw: JSON.stringify(JSON.parse(request.body.raw), null, 2) } })}>Format</Button>
                </div>
              )}
            </>)}
            {request.body.mode === 'form' && <KeyValueTable label="Form fields" rows={request.body.form} onChange={(form) => set({ body: { ...request.body, form } })} />}
            {request.body.mode === 'multipart' && <MultipartTable parts={request.body.parts} files={files} onFile={onFile} onChange={(parts) => set({ body: { ...request.body, parts } })} />}
            {fileError && <p role="alert" className="text-xs text-destructive">{fileError}</p>}
          </div>
        ))}
        {section === 'tests' && (
          <div className="grid gap-1.5">
            {request.tests.length === 0 && <p className="text-xs text-muted-foreground">Add checks that run after every response, in this tab and in the collection runner.</p>}
            {request.tests.map((test, index) => (
              <div key={test.id} className="grid grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                <input type="checkbox" className="size-4 accent-primary" aria-label={`Enable test ${index + 1}`} checked={test.enabled} onChange={(event) => setTest(index, { enabled: event.target.checked })} />
                <select className={inputClass} aria-label={`Test ${index + 1} check`} value={test.kind} onChange={(event) => setTest(index, { kind: event.target.value as AssertionKind })}>
                  {assertionKinds.map((kind) => <option key={kind} value={kind}>{assertionLabels[kind]}</option>)}
                </select>
                {test.kind === 'jsonEquals' || test.kind === 'jsonExists' || test.kind === 'headerContains' ? (
                  <input className={`${inputClass} font-mono`} aria-label={`Test ${index + 1} target`} placeholder={test.kind === 'headerContains' ? 'Header name' : '$.data[0].id'}
                    value={test.target} onChange={(event) => setTest(index, { target: event.target.value })} />
                ) : <span />}
                {test.kind === 'jsonExists' ? <span /> : (
                  <input className={`${inputClass} font-mono`} aria-label={`Test ${index + 1} expected value`} placeholder={test.kind === 'status' ? '200' : test.kind === 'timeBelow' ? '1000' : 'Expected'}
                    value={test.expected} onChange={(event) => setTest(index, { expected: event.target.value })} />
                )}
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove test ${index + 1}`} onClick={() => set({ tests: request.tests.filter((_, at) => at !== index) })}><Trash2 className="size-3.5" /></Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" className="w-fit" disabled={request.tests.length >= limits.tests} title={request.tests.length >= limits.tests ? `A request holds up to ${limits.tests} tests` : undefined}
              onClick={() => set({ tests: [...request.tests, { id: newId(), enabled: true, kind: 'status', target: '', expected: '200' }] })}>
              <Plus className="size-3.5" /> Add test
            </Button>
          </div>
        )}
        {section === 'settings' && (
          <div className="grid gap-3">
            {request.kind === 'websocket' && (
              <label className="grid max-w-md gap-1 text-xs">Subprotocols
                <input className={`${inputClass} font-mono`} aria-label="WebSocket subprotocols" placeholder="graphql-transport-ws, chat" autoComplete="off" spellCheck={false}
                  maxLength={2048} value={request.websocket.protocols} readOnly={Boolean(live)}
                  onChange={(event) => set({ websocket: { ...request.websocket, protocols: event.target.value } })} />
                <span className="text-muted-foreground">
                  Offered in Sec-WebSocket-Protocol, separated by commas{parseProtocols(request.websocket.protocols).length ? ` (${parseProtocols(request.websocket.protocols).length})` : ''}. The server picks one.
                </span>
              </label>
            )}
            <TimeoutField key={request.id} value={request.timeoutMs} onChange={(timeoutMs) => set({ timeoutMs })} websocket={request.kind === 'websocket'} />
          </div>
        )}
      </div>
    </div>
  );
}

function MessageComposer({ config, open, onChange, onSend }: { config: WebSocketConfig; open: boolean; onChange: (config: WebSocketConfig) => void; onSend: (text: string) => void }) {
  const problem = config.messageFormat === 'json' && config.message.trim() ? jsonProblem(config.message) : '';
  const canSend = open && Boolean(config.message) && !problem;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3" role="radiogroup" aria-label="Message format">
        {(['text', 'json'] as const).map((format) => (
          <label key={format} className="flex items-center gap-1 text-xs">
            <input type="radio" name="websocket-message-format" value={format} checked={config.messageFormat === format} onChange={() => onChange({ ...config, messageFormat: format })} />
            {format === 'json' ? 'JSON' : 'Text'}
          </label>
        ))}
      </div>
      <textarea aria-label="WebSocket message" spellCheck={false} maxLength={1024 * 1024} aria-invalid={Boolean(problem)}
        className="min-h-24 w-full resize-y rounded border bg-background p-2 font-mono text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive"
        placeholder={config.messageFormat === 'json' ? '{ "type": "ping" }' : 'Message text'} value={config.message} onChange={(event) => onChange({ ...config, message: event.target.value })} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button type="button" size="sm" disabled={!canSend} title={canSend ? undefined : 'Connect and enter a valid message first'} onClick={() => onSend(config.message)}><Send className="size-3.5" /> Send message</Button>
        {config.messageFormat === 'json' && (
          <Button type="button" size="sm" variant="ghost" disabled={Boolean(problem) || !config.message.trim() || /\{\{/.test(config.message)} title={!config.message.trim() ? 'There is nothing to format' : /\{\{/.test(config.message) ? 'JSON with {{variables}} cannot be formatted' : problem ? 'Fix the JSON first' : undefined}
            onClick={() => onChange({ ...config, message: JSON.stringify(JSON.parse(config.message), null, 2) })}>Format</Button>
        )}
        {problem ? <span role="alert" className="text-destructive" data-message-json-error>{problem}</span>
          : <span className="text-muted-foreground">{open ? '⌘/Ctrl + Enter sends. {{variables}} are filled in when sent.' : 'Connect to send messages.'}</span>}
      </div>
    </div>
  );
}

function TimeoutField({ value, onChange, websocket = false }: { value: number; onChange: (value: number) => void; websocket?: boolean }) {
  const [text, setText] = useState(String(value));
  const number = Number(text);
  const valid = Number.isInteger(number) && number >= 100 && number <= 300000;
  return (
    <label className="grid max-w-xs gap-1 text-xs">{websocket ? 'Connect timeout (ms)' : 'Timeout (ms)'}
      <input className={inputClass} inputMode="numeric" aria-label="Request timeout in milliseconds" aria-invalid={!valid} value={text}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= 100 && next <= 300000) onChange(next);
        }} />
      <span className={valid ? 'text-muted-foreground' : 'text-destructive'} role={valid ? undefined : 'alert'}>
        {valid ? (websocket ? 'How long to wait for the handshake. An open connection stays open until you disconnect.' : 'Between 100 ms and 5 minutes. Redirects are shown, not followed.') : 'Enter a whole number between 100 and 300000.'}
      </span>
    </label>
  );
}
