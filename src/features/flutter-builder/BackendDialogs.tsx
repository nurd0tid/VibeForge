'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ApiCall } from '@/lib/flutter-builder/api';
import {
  backendTypes, filterOps, impliedVariables, operationDef, operationDefs, signInFields, startingPaths,
  type BackendFilter, type BackendField, type BackendOperation, type BackendSettings, type BackendType, type FilterOp, type OperationKind,
} from '@/lib/flutter-builder/backend';
import type { BuilderDocument, BuilderOperation } from '@/lib/flutter-builder/model';
import { attempt, draftPaths, draftVariables, inputStyle, newId, pathDrafts, PathsEditor, saveCall, variableDrafts, VariablesEditor, type Apply, type PathDraft, type VariableDraft } from './ApiFields';
import { FormDialog } from './FormDialog';
import { Select } from './Select';

const kinds = Object.keys(operationDefs) as OperationKind[];
const groups = [...new Set(kinds.map((kind) => operationDef(kind).group))];
const labelStyle = 'grid gap-1 text-xs text-muted-foreground';

/** Rows of columns, fields, arguments or filters: a name, a type and a value. */
function ValueRows({ label, rows, onChange, filters }: { label: string; rows: BackendFilter[]; onChange: (rows: BackendFilter[]) => void; filters?: boolean }) {
  const set = (index: number, change: Partial<BackendFilter>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...change } : row)));
  const columns = filters ? 'grid-cols-[1fr_auto_auto_1fr_auto]' : 'grid-cols-[1fr_auto_1fr_auto]';
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-xs font-medium">{label}s</legend>
      {rows.map((row, index) => (
        <div key={index} className={`grid ${columns} gap-1`}>
          <input aria-label={`${label} ${index + 1} name`} className={`${inputStyle} font-mono`} placeholder="name" value={row.name} maxLength={256} onChange={(event) => set(index, { name: event.target.value })} />
          {filters && (
            <Select aria-label={`${label} ${index + 1} comparison`} className={`${inputStyle} w-auto`} value={row.op} onChange={(event) => set(index, { op: event.target.value as FilterOp })}>
              {filterOps.map((option) => <option key={option}>{option}</option>)}
            </Select>
          )}
          <Select aria-label={`${label} ${index + 1} type`} className={`${inputStyle} w-auto`} value={row.type} onChange={(event) => set(index, { type: event.target.value as BackendType })}>
            {backendTypes.map((option) => <option key={option}>{option}</option>)}
          </Select>
          <input aria-label={`${label} ${index + 1} value`} className={`${inputStyle} font-mono`} placeholder="[variable] or text" value={row.value} maxLength={4096} onChange={(event) => set(index, { value: event.target.value })} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="xs" onClick={() => onChange([...rows, { name: '', op: '==', type: 'String', value: '' }])}><Plus />Add {label.toLowerCase()}</Button>
    </fieldset>
  );
}

const asRows = (fields: BackendField[] | undefined): BackendFilter[] => (fields ?? []).map((field) => ({ op: '==', ...field }));

/** A Supabase, Firebase, sign-in or local database operation. It is saved as an API call, so actions and lists use it like one. */
export function OperationDialog({ document, call, apply, onClose }: { document: BuilderDocument; call?: ApiCall; apply: Apply; onClose: () => void }) {
  const saved = call?.operation;
  const ready = (kind: OperationKind) => { const { needs } = operationDef(kind); return !needs || Boolean(document.backend?.[needs]); };
  const [kind, setKind] = useState<OperationKind>(saved?.kind ?? kinds.find(ready) ?? 'sqlQuery');
  const [name, setName] = useState(call?.name ?? '');
  const [target, setTarget] = useState(saved?.target ?? '');
  const [fields, setFields] = useState<BackendFilter[]>(() => asRows(saved?.fields));
  const [filters, setFilters] = useState<BackendFilter[]>(() => asRows(saved?.filters));
  const [orderBy, setOrderBy] = useState(saved?.order?.name ?? '');
  const [descending, setDescending] = useState(Boolean(saved?.order?.descending));
  const [limit, setLimit] = useState(saved?.limit === undefined ? '' : String(saved.limit));
  const [conflict, setConflict] = useState(saved?.conflict?.join(', ') ?? '');
  const [sql, setSql] = useState(saved?.sql ?? '');
  const [variables, setVariables] = useState<VariableDraft[]>(() => variableDrafts(call));
  const [paths, setPaths] = useState<PathDraft[]>(() => pathDrafts(call));
  const [error, setError] = useState('');
  const [id] = useState(() => call?.id ?? newId());
  const def = operationDef(kind);
  const signIn = signInFields[kind];
  const choose = (next: OperationKind) => { setKind(next); setFields(asRows(signInFields[next])); setPaths([]); setError(''); };

  const operation = (): BackendOperation => ({
    kind,
    ...(def.target ? { target: target.trim() } : {}),
    ...(signIn || def.fields ? { fields: fields.map(({ name: field, type, value }) => ({ name: field.trim(), type, value })) } : {}),
    ...(def.filters && filters.length ? { filters: filters.map(({ name: field, op, type, value }) => ({ name: field.trim(), op, type, value })) } : {}),
    ...(def.order && orderBy.trim() ? { order: { name: orderBy.trim(), ...(descending ? { descending: true as const } : {}) } } : {}),
    ...(def.order && limit.trim() ? { limit: Number(limit) } : {}),
    ...(def.conflict ? { conflict: conflict.split(',').map((column) => column.trim()).filter(Boolean) } : {}),
    ...(def.sql ? { sql: sql.trim() } : {}),
  });
  const save = () => {
    try {
      const next = operation();
      const declared = draftVariables(document, variables);
      const saving: ApiCall = {
        id, name: name.trim(), method: 'GET', url: '', headers: [], params: [], body: '',
        variables: [...declared, ...impliedVariables(next, declared)],
        paths: !call && !paths.length ? startingPaths(next) : draftPaths(paths),
        operation: next,
      };
      attempt(document, [saveCall(saving, variables, paths)], apply, onClose, setError);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The operation is invalid.');
    }
  };

  return (
    <FormDialog title={call ? `Edit ${call.name}` : 'New backend operation'} error={error} clearError={() => setError('')} onClose={onClose}
      description={<>Use [name] as a value to pass a variable. Run it with the API call action, or fill a list from it.</>}
      footer={<>
        {call ? <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => attempt(document, [{ type: 'removeApiCall', id: call.id }], apply, onClose, setError)}><Trash2 />Delete operation</Button> : null}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" onClick={save}>Save operation</Button>
        </div>
      </>}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <label className={labelStyle}>Operation name<input aria-label="Operation name" className={inputStyle} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} /></label>
          <label className={labelStyle}>Operation
            <Select aria-label="Operation" className={inputStyle} value={kind} onChange={(event) => choose(event.target.value as OperationKind)}>
              {groups.map((group) => (
                <optgroup key={group} label={group}>
                  {kinds.filter((option) => operationDef(option).group === group).map((option) => <option key={option} value={option}>{operationDef(option).label}</option>)}
                </optgroup>
              ))}
            </Select>
          </label>
          {def.note && <p className="text-[11px] text-muted-foreground">{def.note}</p>}
          {!ready(kind) && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">Set up {def.needs === 'database' ? 'the local database' : def.needs === 'supabase' ? 'Supabase' : 'Firebase'} in Backend settings before you save this operation.</p>}
          {def.target && <label className={labelStyle}>{def.target}<input aria-label="Target" className={`${inputStyle} font-mono`} placeholder={def.group === 'Firebase' ? (def.target === 'Collection' ? 'notes' : 'notes/[noteId]') : def.target === 'Function' ? 'open_total' : 'tasks'} value={target} maxLength={1024} onChange={(event) => setTarget(event.target.value)} /></label>}
          {def.sql && <label className={labelStyle}>SQL<textarea aria-label="SQL" spellCheck={false} className={`${inputStyle} h-28 py-1 font-mono`} placeholder={kind === 'sqlRun' ? 'INSERT INTO notes (title) VALUES ([title])' : 'SELECT id, title FROM notes WHERE title LIKE [search]'} value={sql} maxLength={16_384} onChange={(event) => setSql(event.target.value)} /><span className="text-[11px]">A [variable] is always sent as a value, never as SQL text.</span></label>}
          {signIn && fields.map((field, index) => (
            <label key={field.name} className={labelStyle}>{field.name}<input aria-label={`Value of ${field.name}`} className={`${inputStyle} font-mono`} value={field.value} onChange={(event) => setFields(fields.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)))} /></label>
          ))}
          {signIn && <p className="text-[11px] text-muted-foreground">Passwords and tokens come from a variable, so they are never stored in the project. The session is kept in the device&apos;s secure storage.</p>}
          {def.fields && <ValueRows label={def.fields} rows={fields} onChange={setFields} />}
          {def.filters && <ValueRows label="Filter" rows={filters} onChange={setFilters} filters />}
          {def.order && (
            <div className="grid grid-cols-[1fr_auto_5rem] items-end gap-2">
              <label className={labelStyle}>Order by<input aria-label="Order by" className={`${inputStyle} font-mono`} value={orderBy} maxLength={256} onChange={(event) => setOrderBy(event.target.value)} /></label>
              <label className="flex h-8 items-center gap-1 text-xs"><input type="checkbox" checked={descending} onChange={(event) => setDescending(event.target.checked)} />Descending</label>
              <label className={labelStyle}>Limit<input aria-label="Limit" type="number" min={1} max={1000} className={inputStyle} value={limit} onChange={(event) => setLimit(event.target.value)} /></label>
            </div>
          )}
          {def.conflict && <label className={labelStyle}>Same row when these columns match<input aria-label="Conflict columns" className={`${inputStyle} font-mono`} placeholder="id" value={conflict} onChange={(event) => setConflict(event.target.value)} /></label>}
        </div>
        <div className="min-w-0 space-y-3">
          <VariablesEditor variables={variables} setVariables={setVariables} />
          <PathsEditor document={document} paths={paths} setPaths={setPaths} />
          <p className="text-[11px] text-muted-foreground">Variables named in a value are added when you save.{!call && !paths.length && kind !== 'signOut' ? ' A new operation also gets JSON paths for its result.' : ''}</p>
        </div>
      </div>
    </FormDialog>
  );
}

/** Where the app's data lives, and which pages need a signed-in user. */
export function BackendSettingsDialog({ document, apply, onClose }: { document: BuilderDocument; apply: Apply; onClose: () => void }) {
  const { backend } = document;
  const [supabase, setSupabase] = useState({ url: backend?.supabase?.url ?? '', key: backend?.supabase?.key ?? '' });
  const [firebase, setFirebase] = useState({ projectId: backend?.firebase?.projectId ?? '', apiKey: backend?.firebase?.apiKey ?? '', authUrl: backend?.firebase?.authUrl ?? '', firestoreUrl: backend?.firebase?.firestoreUrl ?? '' });
  const [file, setFile] = useState(backend?.database?.file ?? 'app.db');
  const [versions, setVersions] = useState<string[]>(backend?.database?.versions ?? []);
  const [server, setServer] = useState({ url: backend?.server?.url ?? '', requireSignIn: Boolean(backend?.server?.requireSignIn) });
  const [signInPage, setSignInPage] = useState(backend?.signInPage ?? '');
  const [guarded, setGuarded] = useState<string[]>(() => document.pages.filter((page) => page.requiresSignIn).map((page) => page.id));
  const [error, setError] = useState('');

  const save = () => {
    const next: BackendSettings = {
      ...(supabase.url.trim() || supabase.key.trim() ? { supabase: { url: supabase.url.trim(), key: supabase.key.trim() } } : {}),
      ...(firebase.projectId.trim() || firebase.apiKey.trim() ? { firebase: {
        projectId: firebase.projectId.trim(), apiKey: firebase.apiKey.trim(),
        ...(firebase.authUrl.trim() ? { authUrl: firebase.authUrl.trim() } : {}), ...(firebase.firestoreUrl.trim() ? { firestoreUrl: firebase.firestoreUrl.trim() } : {}),
      } } : {}),
      ...(versions.length ? { database: { file: file.trim(), versions } } : {}),
      ...(server.url.trim() ? { server: { url: server.url.trim(), ...(server.requireSignIn ? { requireSignIn: true as const } : {}) } } : {}),
      ...(signInPage ? { signInPage } : {}),
    };
    const pages: BuilderOperation[] = document.pages.filter((page) => Boolean(page.requiresSignIn) !== guarded.includes(page.id))
      .map((page) => ({ type: 'setPageSignIn', pageId: page.id, required: guarded.includes(page.id) }));
    attempt(document, [{ type: 'setBackend', backend: Object.keys(next).length ? next : null }, ...pages], apply, onClose, setError);
  };
  const text = (label: string, value: string, change: (value: string) => void, placeholder: string) => (
    <label className={labelStyle}>{label}<input aria-label={label} className={`${inputStyle} font-mono`} placeholder={placeholder} value={value} maxLength={4096} onChange={(event) => change(event.target.value)} /></label>
  );
  const section = 'min-w-0 space-y-2 rounded-md border border-border p-3';

  return (
    <FormDialog title="Backend settings" error={error} clearError={() => setError('')} onClose={onClose}
      description={<>Fill in only what this app uses. Everything here is in the app and can be read by anyone who installs it, so never enter a server key.</>}
      footer={<>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button type="button" size="sm" onClick={save}>Save settings</Button>
      </>}>
      <div className="grid gap-3 md:grid-cols-2">
        <section aria-label="Local database" className={`${section} md:col-span-2`}>
          <h3 className="text-xs font-medium">Local database (SQLite)</h3>
          {versions.length > 0 && text('Database file', file, setFile, 'app.db')}
          {versions.map((version, index) => (
            <label key={index} className={labelStyle}>
              <span className="flex items-center justify-between">Schema version {index + 1}
                {index === versions.length - 1 && <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove schema version ${index + 1}`} onClick={() => setVersions(versions.slice(0, -1))}><Trash2 /></Button>}
              </span>
              <textarea aria-label={`Schema version ${index + 1}`} spellCheck={false} className={`${inputStyle} h-24 py-1 font-mono`} placeholder={index ? 'ALTER TABLE notes ADD COLUMN done INTEGER NOT NULL DEFAULT 0' : 'CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL)'} value={version}
                onChange={(event) => setVersions(versions.map((item, at) => (at === index ? event.target.value : item)))} />
            </label>
          ))}
          <Button type="button" variant="outline" size="xs" onClick={() => setVersions([...versions, ''])}><Plus />{versions.length ? 'Add schema version' : 'Add local database'}</Button>
          <p className="text-[11px] text-muted-foreground">{versions.length ? 'To change the tables of an app people already use, add a version and leave the earlier ones as they are. Each version runs once and keeps the data. ' : ''}Works on Android, iOS and macOS.</p>
        </section>
        <section aria-label="Supabase" className={section}>
          <h3 className="text-xs font-medium">Supabase</h3>
          {text('Supabase project URL', supabase.url, (url) => setSupabase({ ...supabase, url }), 'https://project.supabase.co')}
          {text('Supabase publishable key', supabase.key, (key) => setSupabase({ ...supabase, key }), 'sb_publishable_…')}
          <p className="text-[11px] text-muted-foreground">Row policies in your database decide what the app may read and change.</p>
        </section>
        <section aria-label="Private API server" className={section}>
          <h3 className="text-xs font-medium">Private API server</h3>
          {text('Private API server address', server.url, (url) => setServer({ ...server, url }), 'https://api.example.com')}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={server.requireSignIn} onChange={(event) => setServer({ ...server, requireSignIn: event.target.checked })} />Only for signed-in users</label>
          <p className="text-[11px] text-muted-foreground">Private calls generate vibeforge_server/server.dart. Run it on your own server with each secret in its environment.</p>
        </section>
        <section aria-label="Firebase" className={section}>
          <h3 className="text-xs font-medium">Firebase</h3>
          {text('Firebase project ID', firebase.projectId, (projectId) => setFirebase({ ...firebase, projectId }), 'my-app-1234')}
          {text('Firebase web API key', firebase.apiKey, (apiKey) => setFirebase({ ...firebase, apiKey }), 'AIza…')}
          {text('Authentication emulator (optional)', firebase.authUrl, (authUrl) => setFirebase({ ...firebase, authUrl }), 'http://127.0.0.1:9099')}
          {text('Firestore emulator (optional)', firebase.firestoreUrl, (firestoreUrl) => setFirebase({ ...firebase, firestoreUrl }), 'http://127.0.0.1:8080')}
        </section>
        <section aria-label="Protected pages" className={section}>
          <h3 className="text-xs font-medium">Protected pages</h3>
          <label className={labelStyle}>Sign-in page
            <Select aria-label="Sign-in page" className={inputStyle} value={signInPage} onChange={(event) => { setSignInPage(event.target.value); setGuarded(guarded.filter((page) => page !== event.target.value)); }}>
              <option value="">None</option>
              {document.pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
            </Select>
          </label>
          <div className="max-h-32 space-y-1 overflow-y-auto">
            {signInPage && document.pages.filter((page) => page.id !== signInPage).map((page) => (
              <label key={page.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={guarded.includes(page.id)} onChange={(event) => setGuarded(event.target.checked ? [...guarded, page.id] : guarded.filter((item) => item !== page.id))} /><span className="truncate">{page.name} requires sign-in</span></label>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">A protected page shows the sign-in page until someone signs in, then opens by itself.</p>
        </section>
      </div>
    </FormDialog>
  );
}
