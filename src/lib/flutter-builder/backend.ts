// Flutter Builder backend operations: Supabase, Firebase, a custom sign-in, a local SQLite database and private API calls.
// An operation is stored on an API call, so actions, lists, conditions and JSON paths use its result like any other call.
// Pure; the Dart is generated in backend-dart.ts.
import type { ApiCall, ApiDefinitions } from './api.ts';
import { isReservedName, type ApiType, type StateVariable } from './logic.ts';

export const backendTypes = ['String', 'int', 'double', 'bool', 'timestamp'] as const;
export type BackendType = (typeof backendTypes)[number];
export const filterOps = ['==', '!=', '<', '<=', '>', '>=', 'contains'] as const;
export type FilterOp = (typeof filterOps)[number];
/** A column or document field. `value` is `[variable]`, or fixed text read as `type`. */
export type BackendField = { name: string; type: BackendType; value: string };
export type BackendFilter = BackendField & { op: FilterOp };
export type BackendOperation = {
  kind: OperationKind;
  /** Table, function, collection or document path; a Firestore path may hold `[variable]` segments. */
  target?: string;
  fields?: BackendField[];
  filters?: BackendFilter[];
  order?: { name: string; descending?: true };
  limit?: number;
  /** Columns that identify an existing row for an upsert. */
  conflict?: string[];
  /** One SQL statement; `[variable]` becomes a bound value, never SQL text. */
  sql?: string;
};
export type BackendSettings = {
  supabase?: { url: string; key: string };
  /** The two URLs point the app at the local Firebase emulators instead of Google's servers. */
  firebase?: { projectId: string; apiKey: string; authUrl?: string; firestoreUrl?: string };
  /** `versions` holds the SQL that brings the database from each version to the next; a released version must not change. */
  database?: { file: string; versions: string[] };
  /** The developer's own server, which holds the secrets of private API calls. */
  server?: { url: string; requireSignIn?: true };
  /** Shown instead of a page that requires sign-in while nobody is signed in. */
  signInPage?: string;
};
type Def = {
  label: string; group: 'Supabase' | 'Firebase' | 'Sign-in' | 'Local database'; needs?: 'supabase' | 'firebase' | 'database';
  target?: string; fields?: string; filters?: 'optional' | 'required'; order?: true; conflict?: true; sql?: true;
  /** Signs a user in with this provider. */
  auth?: AuthProvider;
  /** The result is a list of rows or documents (a List path `$`) instead of one. */
  many?: true;
  note?: string;
};
export type AuthProvider = 'supabase' | 'firebase' | 'custom';
export const operationDefs = {
  supabaseQuery: { label: 'Query rows', group: 'Supabase', needs: 'supabase', target: 'Table', filters: 'optional', order: true, many: true },
  supabaseInsert: { label: 'Insert row', group: 'Supabase', needs: 'supabase', target: 'Table', fields: 'Column', note: 'Returns the new row.' },
  supabaseUpdate: { label: 'Update rows', group: 'Supabase', needs: 'supabase', target: 'Table', fields: 'Column', filters: 'required', many: true, note: 'Returns the changed rows. No matching row is a failure.' },
  supabaseUpsert: { label: 'Upsert row', group: 'Supabase', needs: 'supabase', target: 'Table', fields: 'Column', conflict: true, note: 'Updates the row with the same key, or inserts it. Returns the row.' },
  supabaseDelete: { label: 'Delete rows', group: 'Supabase', needs: 'supabase', target: 'Table', filters: 'required', many: true, note: 'Returns the deleted rows. No matching row is a failure.' },
  supabaseRpc: { label: 'Call database function', group: 'Supabase', needs: 'supabase', target: 'Function', fields: 'Argument' },
  supabaseSignIn: { label: 'Sign in with email (Supabase)', group: 'Sign-in', needs: 'supabase', auth: 'supabase' },
  supabaseSignUp: { label: 'Create account (Supabase)', group: 'Sign-in', needs: 'supabase', auth: 'supabase' },
  firestoreQuery: { label: 'Query collection', group: 'Firebase', needs: 'firebase', target: 'Collection', filters: 'optional', order: true, many: true },
  firestoreGet: { label: 'Read document', group: 'Firebase', needs: 'firebase', target: 'Document' },
  firestoreCreate: { label: 'Create document', group: 'Firebase', needs: 'firebase', target: 'Collection or document', fields: 'Field', note: 'With a collection, Firestore chooses the document ID. With a full document path, an existing document is never replaced.' },
  firestoreUpdate: { label: 'Update document', group: 'Firebase', needs: 'firebase', target: 'Document', fields: 'Field', note: 'Changes only these fields of an existing document.' },
  firestoreDelete: { label: 'Delete document', group: 'Firebase', needs: 'firebase', target: 'Document', note: 'Run it after a confirm dialog. A missing document is a failure.' },
  firebaseSignIn: { label: 'Sign in with email (Firebase)', group: 'Sign-in', needs: 'firebase', auth: 'firebase' },
  firebaseSignUp: { label: 'Create account (Firebase)', group: 'Sign-in', needs: 'firebase', auth: 'firebase' },
  customSignIn: { label: 'Sign in with a custom token', group: 'Sign-in', auth: 'custom', note: 'Keeps a token your own backend issued. Calls that send the signed-in user’s token use it until it expires or the user signs out.' },
  signOut: { label: 'Sign out', group: 'Sign-in' },
  sqlQuery: { label: 'Read with SQL', group: 'Local database', needs: 'database', sql: true, many: true },
  sqlRun: { label: 'Change with SQL', group: 'Local database', needs: 'database', sql: true, note: 'INSERT, UPDATE, DELETE or REPLACE. Returns changed and insertedId.' },
} as const satisfies Record<string, Def>;
export type OperationKind = keyof typeof operationDefs;
export const operationDef = (kind: OperationKind): Def => operationDefs[kind];

/** The variables a sign-in operation always has, in order. */
export const signInFields: Partial<Record<OperationKind, BackendField[]>> = Object.fromEntries([
  ...(['supabaseSignIn', 'supabaseSignUp', 'firebaseSignIn', 'firebaseSignUp'] as const).map((kind) => [kind, [
    { name: 'email', type: 'String', value: '[email]' }, { name: 'password', type: 'String', value: '[password]' },
  ]]),
  ['customSignIn', [
    { name: 'token', type: 'String', value: '[token]' }, { name: 'userId', type: 'String', value: '[userId]' },
    { name: 'userEmail', type: 'String', value: '' }, { name: 'expiresInSeconds', type: 'int', value: '0' },
  ]],
]);

/** JSON paths a new operation starts with, so its result can be used at once. */
export function startingPaths(operation: BackendOperation): { name: string; path: string; type: ApiType | 'List' }[] {
  const def = operationDef(operation.kind);
  if (def.auth) return [{ name: 'userId', path: '$.userId', type: 'String' }, { name: 'userEmail', path: '$.userEmail', type: 'String' }];
  if (operation.kind === 'sqlRun') return [{ name: 'changed', path: '$.changed', type: 'int' }, { name: 'insertedId', path: '$.insertedId', type: 'int' }];
  if (operation.kind === 'signOut' || operation.kind === 'supabaseRpc' || operation.kind === 'firestoreDelete') return [];
  if (def.many) return [{ name: 'rows', path: '$', type: 'List' }];
  return (operation.fields ?? []).filter((field) => /^[a-z][A-Za-z0-9]{0,63}$/.test(field.name) && !isReservedName(field.name))
    .map((field) => ({ name: field.name, path: `$.${field.name}`, type: field.type === 'timestamp' ? 'String' : field.type }));
}

const exactVariable = /^\[([A-Za-z_][A-Za-z0-9_]*)\]$/;
/** The variable a value names, or undefined for a fixed value. */
export const fieldVariable = (value: string): string | undefined => exactVariable.exec(value)?.[1];
export const variableType = (type: BackendType): ApiType => (type === 'timestamp' ? 'String' : type);
/** A fixed value read as its type, or undefined when it is not one. */
export function fixedValue(type: BackendType, value: string): string | number | boolean | undefined {
  if (type === 'String') return value;
  if (type === 'timestamp') return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined;
  if (type === 'bool') return value === 'true' ? true : value === 'false' ? false : undefined;
  if (type === 'int') return /^-?\d{1,15}$/.test(value) ? Number(value) : undefined;
  return value.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

/** `[secret:NAME]`: a value that only the developer's server reads, from its own environment. */
export const secretPattern = /\[secret:([A-Z][A-Z0-9_]{0,63})\]/g;
const anySecret = /\[secret:[^\]]*\]/;
/** Every template of a call that can hold a secret, with its group's headers. */
export const callTexts = (api: ApiDefinitions, call: ApiCall) => {
  const group = api.groups.find((candidate) => candidate.id === call.group);
  return [call.url, call.body, ...call.headers.map((entry) => entry.value), ...call.params.map((entry) => entry.value), ...(group?.headers ?? []).map((entry) => entry.value), group?.baseUrl ?? ''];
};
export const secretsOf = (api: ApiDefinitions, call: ApiCall): string[] => [...new Set(callTexts(api, call).flatMap((text) => [...text.matchAll(secretPattern)].map((match) => match[1])))].sort();

type Documentish = { api?: ApiDefinitions; backend?: BackendSettings; pages?: { id: string; name: string; requiresSignIn?: true }[]; startPageId?: string };
export const operationsIn = (document: Documentish) => (document.api?.calls ?? []).flatMap((call) => (call.operation ? [{ call, operation: call.operation }] : []));
/** The app's one sign-in provider, from its sign-in operations. */
export const authProvider = (document: Documentish): AuthProvider | undefined => operationsIn(document).map(({ operation }) => operationDef(operation.kind).auth).find(Boolean);
/** Read-only values of the signed-in user, which bindings, conditions and actions read in the `auth` scope. */
export const authVariables: StateVariable[] = [
  { name: 'signedIn', type: 'bool', initial: false }, { name: 'userId', type: 'String', initial: '' }, { name: 'userEmail', type: 'String', initial: '' },
];

/** Split SQL into statements at `;`, ignoring quotes and comments and keeping a trigger's body together. */
export function sqlStatements(text: string): string[] {
  const out: string[] = [];
  let current = '';
  let index = 0;
  const flush = () => { if (current.trim()) out.push(current.trim()); current = ''; };
  while (index < text.length) {
    const rest = text.slice(index);
    const skipped = /^--[^\n]*/.exec(rest) ?? /^\/\*[\s\S]*?(?:\*\/|$)/.exec(rest);
    if (skipped) { current += ' '; index += skipped[0].length; continue; }
    const quoted = /^'(?:[^']|'')*'?/.exec(rest) ?? /^"(?:[^"]|"")*"?/.exec(rest) ?? /^`[^`]*`?/.exec(rest);
    if (quoted) { current += quoted[0]; index += quoted[0].length; continue; }
    if (text[index] === ';' && !(/^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(current) && !/\bEND\s*$/i.test(current))) flush();
    else current += text[index];
    index += 1;
  }
  flush();
  return out;
}

/** An SQL statement with `?` for each `[variable]` outside quotes, and the variables in binding order. */
export function boundSql(sql: string): { sql: string; variables: string[] } {
  const variables: string[] = [];
  const bound = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[([A-Za-z_][A-Za-z0-9_]*)\]/g, (match, name?: string) => {
    if (!name) return match;
    variables.push(name);
    return '?';
  });
  return { sql: bound.trim().replace(/;\s*$/, ''), variables };
}

/** Why a key must not go into an app, or undefined when it is a public client key. */
export function serverKeyProblem(key: string): string | undefined {
  if (/^sb_secret_/.test(key)) return 'This is a Supabase secret key. It gives full access to every row, and anyone can read it from an installed app. Use the publishable (anon) key instead.';
  const payload = /^eyJ[A-Za-z0-9_-]*\.([A-Za-z0-9_-]+)\./.exec(key)?.[1];
  if (payload) {
    try {
      const role = (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown }).role;
      if (role === 'service_role') return 'This is a Supabase service_role key. It ignores every row policy, and anyone can read it from an installed app. Use the publishable (anon) key instead.';
    } catch { /* Not a readable token: the server decides. */ }
  }
  if (/PRIVATE KEY|"private_key"|service_account/.test(key)) return 'This is a service account key, which must never be in an app. Use the Web API key from the Firebase project settings instead.';
  return undefined;
}

/** A placeholder-free value that looks like a credential: a key prefix in common use, a signed token, or a long random word. */
function looksSecret(name: string, value: string): boolean {
  const fixed = value.replace(/\[[^\]]*\]/g, '').replace(/^(?:Bearer|Basic|Token)\s*/i, '').trim();
  if (fixed.length < 8) return false;
  if (serverKeyProblem(fixed) || /^(?:sk|rk|pk_live|ghp|gho|xox[abp]|AKIA|glpat|SG\.)[-_A-Za-z0-9.]{8,}/.test(fixed)) return true;
  return /authorization|api[-_]?key|secret|token|password/i.test(name) && !/\s/.test(fixed);
}

export type BackendWarning = { callId?: string; groupId?: string; message: string };
/** Things that work but deserve the developer's attention: fixed credentials in the app, and columns used with two types. */
export function backendWarnings(document: Documentish): BackendWarning[] {
  const api = document.api ?? { groups: [], calls: [] };
  const warnings: BackendWarning[] = [];
  const advice = 'It ends up in the app, where anyone can read it. Turn on Keep private and write [secret:NAME] instead.';
  for (const group of api.groups) {
    for (const header of group.headers) if (looksSecret(header.name, header.value)) warnings.push({ groupId: group.id, message: `The ${header.name} header of ${group.name} holds a fixed credential. ${advice}` });
  }
  const types = new Map<string, { type: BackendType; call: string }>();
  for (const call of api.calls) {
    for (const entry of [...call.headers, ...call.params]) if (looksSecret(entry.name, entry.value)) warnings.push({ callId: call.id, message: `${entry.name} of ${call.name} holds a fixed credential. ${advice}` });
    const { operation } = call;
    if (!operation?.target || operation.kind === 'supabaseRpc') continue;
    // A document belongs to the collection before its ID; path variables do not change which collection it is.
    const parts = operation.target.split('/');
    const collection = (operationDef(operation.kind).group === 'Firebase' && parts.length % 2 === 0 ? parts.slice(0, -1) : parts).map((part, index) => (index % 2 ? '*' : part)).join('/');
    for (const field of [...(operation.fields ?? []), ...(operation.filters ?? [])]) {
      const key = `${operationDef(operation.kind).group}:${collection}.${field.name}`;
      const known = types.get(key);
      if (!known) types.set(key, { type: field.type, call: call.name });
      else if (known.type !== field.type) warnings.push({ callId: call.id, message: `${collection}.${field.name} is ${field.type} in ${call.name} but ${known.type} in ${known.call}. A filter with the wrong type finds nothing, so use one type.` });
    }
  }
  return warnings;
}

type Fail = (message: string) => never;
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const pathSegment = /^(?:\[[A-Za-z_][A-Za-z0-9_]*\]|[^/[\]\s]{1,128})$/;
export const MAX_FIELDS = 60;

function checkHttpUrl(value: unknown, what: string, fail: Fail) {
  let parsed: URL | undefined;
  try { parsed = new URL(String(value)); } catch { parsed = undefined; }
  if (typeof value !== 'string' || value.length > 2048 || !parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.search || parsed.hash || parsed.username || parsed.password) fail(`${what} is a full URL that starts with https:// (or http:// for a local server), without a query.`);
}

export function checkBackend(backend: BackendSettings | undefined, pages: { id: string; name: string; requiresSignIn?: true }[], fail: Fail) {
  for (const page of pages) if (page.requiresSignIn !== undefined && page.requiresSignIn !== true) fail(`${page.name} has an invalid sign-in setting.`);
  const guarded = pages.find((page) => page.requiresSignIn);
  if (guarded && !backend?.signInPage) fail(`${guarded.name} requires sign-in. Choose the app's sign-in page in Backend settings first.`);
  if (backend === undefined) return;
  if (!backend || typeof backend !== 'object' || !Object.keys(backend).length || Object.keys(backend).some((key) => !['supabase', 'firebase', 'database', 'server', 'signInPage'].includes(key))) fail('The backend settings are invalid.');
  const shape = (value: object | undefined, required: string[], optional: string[] = []) => value !== undefined && (typeof value !== 'object' || value === null || required.some((key) => !(key in value)) || Object.keys(value).some((key) => ![...required, ...optional].includes(key)));
  const { supabase, firebase, database, server, signInPage } = backend;
  if (shape(supabase, ['url', 'key'])) fail('The Supabase settings are invalid.');
  if (supabase) {
    checkHttpUrl(supabase.url, 'The Supabase project URL', fail);
    const problem = serverKeyProblem(String(supabase.key));
    if (problem) fail(problem);
    if (typeof supabase.key !== 'string' || !/^\S{8,4096}$/.test(supabase.key)) fail('Enter the Supabase publishable (anon) key from the project’s API settings.');
  }
  if (shape(firebase, ['projectId', 'apiKey'], ['authUrl', 'firestoreUrl'])) fail('The Firebase settings are invalid.');
  if (firebase) {
    const problem = serverKeyProblem(String(firebase.apiKey));
    if (problem) fail(problem);
    if (typeof firebase.projectId !== 'string' || !/^[a-z][a-z0-9-]{3,38}[a-z0-9]$/.test(firebase.projectId)) fail('A Firebase project ID has 6 to 40 lowercase letters, digits or hyphens, such as my-app-1234.');
    if (typeof firebase.apiKey !== 'string' || !/^[A-Za-z0-9_-]{8,256}$/.test(firebase.apiKey)) fail('Enter the Web API key from the Firebase project settings.');
    if (firebase.authUrl !== undefined) checkHttpUrl(firebase.authUrl, 'The authentication emulator address', fail);
    if (firebase.firestoreUrl !== undefined) checkHttpUrl(firebase.firestoreUrl, 'The Firestore emulator address', fail);
  }
  if (shape(database, ['file', 'versions'])) fail('The local database settings are invalid.');
  if (database) {
    if (typeof database.file !== 'string' || !/^[a-z0-9_]{1,64}\.db$/.test(database.file)) fail('A database file name uses lowercase letters, digits and _, and ends with .db.');
    if (!Array.isArray(database.versions) || !database.versions.length || database.versions.length > 100) fail('The local database needs 1 to 100 schema versions.');
    database.versions.forEach((text, index) => {
      if (typeof text !== 'string' || text.length > 65_536 || !sqlStatements(text).length) fail(`Schema version ${index + 1} needs at least one SQL statement.`);
      for (const statement of sqlStatements(text)) if (/^(?:BEGIN|COMMIT|ROLLBACK|END|VACUUM|ATTACH|DETACH)\b/i.test(statement)) fail(`Schema version ${index + 1} runs in one transaction, so it cannot contain ${statement.split(/\s/)[0].toUpperCase()}.`);
    });
  }
  if (shape(server, ['url'], ['requireSignIn'])) fail('The private API server settings are invalid.');
  if (server) {
    checkHttpUrl(server.url, 'The private API server address', fail);
    if (server.requireSignIn !== undefined && server.requireSignIn !== true) fail('The private API server settings are invalid.');
  }
  if (signInPage !== undefined) {
    const page = pages.find((candidate) => candidate.id === signInPage) ?? fail('The sign-in page no longer exists. Choose another one in Backend settings.');
    if (page.requiresSignIn) fail(`${page.name} is the sign-in page, so it cannot require sign-in itself.`);
  }
}

/** Validate what an operation, a signed-in call or a private call adds to an API call. `names` are the call's variables. */
export function checkOperation(api: ApiDefinitions, call: ApiCall, backend: BackendSettings | undefined, provider: AuthProvider | undefined, fail: Fail) {
  const where = call.name;
  if (call.signedIn !== undefined && call.signedIn !== true) fail(`${where} has an invalid sign-in setting.`);
  if (call.private !== undefined && call.private !== true) fail(`${where} has an invalid private setting.`);
  const texts = callTexts(api, call);
  if (call.private) {
    if (call.operation || call.signedIn) fail(`${where} is private, so your server sends it. Turn off the other options.`);
    if (!backend?.server) fail(`${where} is private. Enter your private API server in Backend settings first.`);
    if (backend!.server!.requireSignIn && (!provider || provider === 'custom')) fail('The private API server can check sign-ins only with Supabase or Firebase sign-in. Add a sign-in operation, or turn that setting off.');
    for (const text of texts) if (anySecret.test(text.replace(secretPattern, ''))) fail(`A secret in ${where} is written [secret:NAME] with capital letters, digits and _.`);
  } else if (texts.some((text) => anySecret.test(text))) fail(`${where} uses a secret. Turn on Keep private, so the secret stays on your server and never enters the app.`);
  if (call.signedIn && !provider) fail(`${where} sends the signed-in user's token, but the app has no sign-in operation yet.`);
  const { operation } = call;
  if (operation === undefined) return;
  if (!operation || typeof operation !== 'object' || !Object.hasOwn(operationDefs, operation.kind) || Object.keys(operation).some((key) => !['kind', 'target', 'fields', 'filters', 'order', 'limit', 'conflict', 'sql'].includes(key))) fail(`${where} has an invalid backend operation.`);
  const def = operationDef(operation.kind);
  if (call.group || call.url || call.body || call.headers.length || call.params.length || call.signedIn) fail(`${where} is a backend operation, so it has no URL, headers, parameters or body of its own.`);
  if (def.needs && !backend?.[def.needs]) fail(`${where} needs ${def.needs === 'database' ? 'a local database' : def.needs === 'supabase' ? 'a Supabase project' : 'a Firebase project'}. Set it up in Backend settings first.`);
  if (def.auth && provider && def.auth !== provider) fail(`The app already signs in with ${provider === 'custom' ? 'a custom token' : provider === 'supabase' ? 'Supabase' : 'Firebase'}. Remove those operations before using another provider.`);
  if (operation.kind === 'signOut' && !provider) fail(`${where} signs out, but the app has no sign-in operation yet.`);
  const variables = new Map(call.variables.map((variable) => [variable.name, variable]));
  const value = (field: BackendField, secret = false) => {
    if (!backendTypes.includes(field.type)) fail(`${field.name} in ${where} has an unsupported type.`);
    if (typeof field.value !== 'string' || field.value.length > 4096) fail(`The value of ${field.name} in ${where} is invalid.`);
    const name = fieldVariable(field.value);
    if (name !== undefined) {
      const variable = variables.get(name) ?? fail(`${field.name} in ${where} uses [${name}], which is not one of its variables.`);
      const wanted = variableType(field.type);
      if (variable.type !== wanted && !(wanted === 'double' && variable.type === 'int')) fail(`${field.name} in ${where} is ${field.type === 'timestamp' ? 'a timestamp (a String)' : `a ${field.type}`}, but its variable ${name} is a ${variable.type}. Give both the same type.`);
      if (secret && variable.initial !== '') fail(`${name} in ${where} cannot have a default, because it would be readable in the app.`);
    } else if (secret) fail(`${field.name} in ${where} must come from a variable such as [${field.name}], never from a fixed value in the app.`);
    else if (fixedValue(field.type, field.value) === undefined) fail(`${field.name} in ${where} must be a ${field.type}${field.type === 'timestamp' ? ' such as 2026-12-18T09:00:00Z' : ''}, or a variable such as [${/^[a-z][A-Za-z0-9]*$/.test(field.name) ? field.name : 'value'}].`);
  };
  const shape = (entry: object, keys: string[]) => Boolean(entry) && typeof entry === 'object' && Object.keys(entry).sort().join() === [...keys].sort().join();
  const supabase = def.needs === 'supabase';
  const nameOk = (name: unknown): name is string => typeof name === 'string' && (supabase ? identifier.test(name) : /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name) && name.length <= 256);
  const list = <T extends BackendField>(entries: unknown, what: string, keys: string[], unique: boolean): T[] => {
    if (entries === undefined) return [];
    if (!Array.isArray(entries) || entries.length > MAX_FIELDS) fail(`${where} can have at most ${MAX_FIELDS} ${what}s.`);
    const seen = new Set<string>();
    for (const entry of entries as T[]) {
      if (!shape(entry, keys)) fail(`${where} has an invalid ${what}.`);
      if (!nameOk(entry.name)) fail(`A ${what} name in ${where} starts with a letter or _ and uses letters, digits and _ (${String(entry.name)}).`);
      if (unique && seen.has(entry.name)) fail(`${where} sets ${entry.name} more than once.`);
      seen.add(entry.name);
    }
    return entries as T[];
  };
  // Parts the kind does not have must be left out, so nothing is stored that the app ignores.
  for (const [key, used] of [['target', def.target], ['filters', def.filters], ['order', def.order], ['limit', def.order], ['conflict', def.conflict], ['sql', def.sql], ['fields', def.fields || signInFields[operation.kind]]] as const) {
    if (!used && operation[key] !== undefined) fail(`${where} cannot have ${key}.`);
  }
  const signIn = signInFields[operation.kind];
  if (signIn) {
    if (!Array.isArray(operation.fields) || operation.fields.length !== signIn.length || operation.fields.some((field, index) => !shape(field, ['name', 'type', 'value']) || field.name !== signIn[index].name || field.type !== signIn[index].type)) fail(`${where} has invalid sign-in values.`);
    for (const field of operation.fields!) value(field, field.name === 'password' || field.name === 'token');
  }
  if (def.target) {
    if (typeof operation.target !== 'string' || !operation.target) fail(`Enter the ${def.target.toLowerCase()} of ${where}.`);
    const target = operation.target!;
    if (supabase) { if (!identifier.test(target)) fail(`The ${def.target.toLowerCase()} of ${where} uses letters, digits and _ (${target}).`); }
    else {
      const parts = target.split('/');
      if (parts.length > 20 || parts.some((part) => !pathSegment.test(part) || part === '.' || part === '..' || /^__.*__$/.test(part))) fail(`The path of ${where} is written collection/document, such as notes/[noteId].`);
      for (const part of parts) { const name = fieldVariable(part); if (name !== undefined && variables.get(name)?.type !== 'String') fail(variables.has(name) ? `${name} is part of the path of ${where}, so it must be a String.` : `The path of ${where} uses [${name}], which is not one of its variables.`); }
      if (parts.some((part, index) => index % 2 === 0 && fieldVariable(part) !== undefined)) fail(`A collection name in the path of ${where} cannot be a variable.`);
      const wantsCollection = def.target === 'Collection';
      if (def.target !== 'Collection or document' && parts.length % 2 !== (wantsCollection ? 1 : 0)) fail(wantsCollection ? `${where} needs a collection path such as notes or users/[userId]/notes.` : `${where} needs a document path such as notes/[noteId].`);
    }
  }
  if (def.fields) {
    const fields = list<BackendField>(operation.fields, def.fields.toLowerCase(), ['name', 'type', 'value'], true);
    if (!fields.length && operation.kind !== 'supabaseRpc') fail(`${where} needs at least one ${def.fields.toLowerCase()}.`);
    for (const field of fields) {
      if (field.name.includes('.')) fail(`Fields inside a map cannot be set yet (${field.name} in ${where}). Set a top-level field.`);
      value(field);
    }
  }
  const filters = list<BackendFilter>(operation.filters, 'filter', ['name', 'type', 'value', 'op'], false);
  for (const filter of filters) {
    if (!filterOps.includes(filter.op)) fail(`The filter on ${filter.name} in ${where} has an unknown comparison.`);
    if (filter.op === 'contains' && supabase && filter.type !== 'String') fail(`Contains searches text, so ${filter.name} in ${where} must be a String.`);
    if (filter.type === 'bool' && !['==', '!=', 'contains'].includes(filter.op)) fail(`${filter.name} in ${where} is a bool, which is only equal or not equal.`);
    value(filter);
  }
  if (def.filters === 'required' && !filters.length) fail(`${where} needs a filter. Without one it would ${operation.kind === 'supabaseDelete' ? 'delete' : 'change'} every row.`);
  if (operation.order !== undefined && (!operation.order || !nameOk(operation.order.name) || (operation.order.descending !== undefined && operation.order.descending !== true) || Object.keys(operation.order).some((key) => key !== 'name' && key !== 'descending'))) fail(`The order of ${where} is invalid.`);
  if (operation.limit !== undefined && (!Number.isSafeInteger(operation.limit) || operation.limit < 1 || operation.limit > 1000)) fail(`The limit of ${where} is 1 to 1000.`);
  if (def.conflict) {
    if (!Array.isArray(operation.conflict) || !operation.conflict.length || operation.conflict.length > 10) fail(`${where} needs the column that identifies an existing row, such as id.`);
    for (const column of operation.conflict!) if (!operation.fields?.some((field) => field.name === column)) fail(`${where} identifies rows by ${column}, so it must also set ${column}.`);
  }
  if (def.sql) {
    if (typeof operation.sql !== 'string' || operation.sql.length > 16_384 || !operation.sql.trim()) fail(`Enter the SQL of ${where}.`);
    if (sqlStatements(operation.sql!).length !== 1) fail(`${where} runs one SQL statement. Make another operation for the next one.`);
    const first = /^[A-Za-z]+/.exec(sqlStatements(operation.sql!)[0])?.[0].toUpperCase() ?? '';
    if (operation.kind === 'sqlQuery' && !['SELECT', 'WITH'].includes(first)) fail(`${where} reads, so its SQL starts with SELECT or WITH. Use Change with SQL to write.`);
    if (operation.kind === 'sqlRun' && !['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(first)) fail(`${where} changes data, so its SQL starts with INSERT, UPDATE, DELETE or REPLACE. Put CREATE TABLE in the database's schema versions.`);
    for (const name of boundSql(operation.sql!).variables) if (!variables.has(name)) fail(`The SQL of ${where} uses [${name}], which is not one of its variables.`);
  }
}

/** Variables an operation names but does not declare yet, with the type its field gives them, for the editor to add. */
export function impliedVariables(operation: BackendOperation, declared: readonly { name: string }[]): StateVariable[] {
  const found = new Map<string, ApiType>();
  for (const field of [...(operation.fields ?? []), ...(operation.filters ?? [])]) { const name = fieldVariable(field.value); if (name) found.set(name, found.get(name) ?? variableType(field.type)); }
  for (const part of operation.target?.split('/') ?? []) { const name = fieldVariable(part); if (name) found.set(name, 'String'); }
  for (const name of operation.sql ? boundSql(operation.sql).variables : []) found.set(name, found.get(name) ?? 'String');
  const defaults: Record<ApiType, string | number | boolean> = { String: '', int: 0, double: 0, bool: false };
  return [...found].filter(([name]) => !declared.some((variable) => variable.name === name)).map(([name, type]) => ({ name, type, initial: defaults[type] }));
}
