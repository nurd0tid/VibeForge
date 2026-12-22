// Track C — API Workbench document model: collections, folders, requests, environments, history,
// variable resolution, query/URL synchronization and response assertions. Pure functions only.

export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type Method = typeof methods[number];
export const bodyModes = ['none', 'json', 'text', 'form', 'multipart'] as const;
export type BodyMode = typeof bodyModes[number];
export const authTypes = ['none', 'bearer', 'basic', 'apikey'] as const;
export type AuthType = typeof authTypes[number];
export const requestKinds = ['http', 'graphql', 'websocket'] as const;
export type RequestKind = typeof requestKinds[number];
export const assertionKinds = ['status', 'jsonEquals', 'jsonExists', 'headerContains', 'bodyContains', 'timeBelow'] as const;
export type AssertionKind = typeof assertionKinds[number];

export type KeyValue = { id: string; name: string; value: string; enabled: boolean };
export type Part = KeyValue & { kind: 'text' | 'file'; fileName: string; contentType: string; size: number };
export type Auth = { type: AuthType; token: string; username: string; password: string; key: string; value: string; in: 'header' | 'query' };
export type Body = { mode: BodyMode; raw: string; form: KeyValue[]; parts: Part[] };
export type Assertion = { id: string; enabled: boolean; kind: AssertionKind; target: string; expected: string };
/** GraphQL requests are sent as POST application/json {query, variables, operationName}. */
export type GraphqlConfig = { query: string; variables: string; operationName: string };
/** WebSocket requests keep their subprotocols (comma separated) and the draft message in the composer. */
export type WebSocketConfig = { protocols: string; message: string; messageFormat: 'text' | 'json' };
export type ApiRequest = {
  id: string; name: string; method: Method; url: string;
  params: KeyValue[]; headers: KeyValue[]; auth: Auth; body: Body; tests: Assertion[]; timeoutMs: number;
  /** Older saved requests have no kind and are HTTP. */
  kind: RequestKind; graphql: GraphqlConfig; websocket: WebSocketConfig;
};
export type RequestNode = ApiRequest & { type: 'request' };
export type FolderNode = { type: 'folder'; id: string; name: string; items: TreeNode[] };
export type TreeNode = RequestNode | FolderNode;
export type Collection = { id: string; name: string; items: TreeNode[]; variables: KeyValue[] };
export type EnvVariable = KeyValue & { secret: boolean };
export type Environment = { id: string; name: string; variables: EnvVariable[] };
export type HistoryEntry = { id: string; at: number; status: number | null; durationMs: number | null; error: string; request: ApiRequest };
export type Tab = { id: string; request: ApiRequest; source: { collectionId: string; requestId: string } | null; dirty: boolean };
export type Workspace = {
  version: 2; collections: Collection[]; environments: Environment[]; activeEnvironmentId: string | null;
  history: HistoryEntry[]; tabs: Tab[]; activeTabId: string | null;
};
export type ResponseLike = { status: number; durationMs: number; headers: { name: string; value: string }[]; preview: string };
export type AssertionResult = { id: string; label: string; passed: boolean; actual: string };

export const limits = { collections: 50, nodes: 1000, depth: 6, environments: 30, variables: 200, history: 50, tabs: 20, fields: 64, tests: 32 };
const identifier = /^[a-zA-Z0-9_-]{1,100}$/;
export const variablePattern = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]{0,63})\s*\}\}/g;
const variableName = /^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/;

let counter = 0;
export function newId() {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${(counter++).toString(36)}`;
  return random.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function emptyAuth(): Auth {
  return { type: 'none', token: '', username: '', password: '', key: '', value: '', in: 'header' };
}
export function emptyBody(): Body {
  return { mode: 'none', raw: '', form: [], parts: [] };
}
export function emptyGraphql(): GraphqlConfig {
  return { query: '', variables: '', operationName: '' };
}
export function emptyWebSocket(): WebSocketConfig {
  return { protocols: '', message: '', messageFormat: 'text' };
}
export function field(name = '', value = '', enabled = true): KeyValue {
  return { id: newId(), name, value, enabled };
}
export function newRequest(patch: Partial<ApiRequest> = {}): ApiRequest {
  return { id: newId(), name: 'Untitled request', method: 'GET', url: '', params: [], headers: [], auth: emptyAuth(), body: emptyBody(), tests: [], timeoutMs: 30000,
    kind: 'http', graphql: emptyGraphql(), websocket: emptyWebSocket(), ...patch };
}
export function emptyWorkspace(): Workspace {
  return { version: 2, collections: [], environments: [], activeEnvironmentId: null, history: [], tabs: [], activeTabId: null };
}

// ---------- defensive parsing of stored or imported state ----------

const text = (value: unknown, max: number, fallback = '') => typeof value === 'string' ? value.slice(0, max) : fallback;
const idOf = (value: unknown) => typeof value === 'string' && identifier.test(value) ? value : newId();
const nameOf = (value: unknown, fallback: string) => {
  const name = text(value, 120).trim();
  return name || fallback;
};
const list = (value: unknown) => Array.isArray(value) ? value : [];
const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};

function readFields(value: unknown): KeyValue[] {
  return list(value).slice(0, limits.fields).map((item) => {
    const entry = record(item);
    return { id: idOf(entry.id), name: text(entry.name, 256), value: text(entry.value, 8192), enabled: entry.enabled !== false };
  });
}

function readParts(value: unknown): Part[] {
  return list(value).slice(0, limits.fields).map((item) => {
    const entry = record(item);
    return {
      id: idOf(entry.id), name: text(entry.name, 256), value: entry.kind === 'file' ? '' : text(entry.value, 8192), enabled: entry.enabled !== false,
      kind: entry.kind === 'file' ? 'file' : 'text', fileName: text(entry.fileName, 255), contentType: text(entry.contentType, 128),
      size: typeof entry.size === 'number' && entry.size >= 0 ? entry.size : 0,
    };
  });
}

export function readRequest(value: unknown): ApiRequest {
  const entry = record(value);
  const auth = record(entry.auth);
  const body = record(entry.body);
  const timeout = Number(entry.timeoutMs);
  const graphql = record(entry.graphql);
  const websocket = record(entry.websocket);
  return {
    id: idOf(entry.id),
    name: nameOf(entry.name, 'Untitled request'),
    method: methods.includes(entry.method as Method) ? entry.method as Method : 'GET',
    url: text(entry.url, 8192),
    params: readFields(entry.params),
    headers: readFields(entry.headers),
    auth: {
      type: authTypes.includes(auth.type as AuthType) ? auth.type as AuthType : 'none',
      token: text(auth.token, 8192), username: text(auth.username, 512), password: text(auth.password, 8192),
      key: text(auth.key, 256), value: text(auth.value, 8192), in: auth.in === 'query' ? 'query' : 'header',
    },
    body: {
      mode: bodyModes.includes(body.mode as BodyMode) ? body.mode as BodyMode : 'none',
      raw: text(body.raw, 256 * 1024), form: readFields(body.form), parts: readParts(body.parts),
    },
    tests: list(entry.tests).slice(0, limits.tests).map((item) => {
      const test = record(item);
      return {
        id: idOf(test.id), enabled: test.enabled !== false,
        kind: assertionKinds.includes(test.kind as AssertionKind) ? test.kind as AssertionKind : 'status',
        target: text(test.target, 256), expected: text(test.expected, 4096),
      };
    }),
    timeoutMs: Number.isInteger(timeout) && timeout >= 100 && timeout <= 300000 ? timeout : 30000,
    kind: requestKinds.includes(entry.kind as RequestKind) ? entry.kind as RequestKind : 'http',
    graphql: { query: text(graphql.query, 256 * 1024), variables: text(graphql.variables, 256 * 1024), operationName: text(graphql.operationName, 256) },
    websocket: {
      protocols: text(websocket.protocols, 2048), message: text(websocket.message, 1024 * 1024),
      messageFormat: websocket.messageFormat === 'json' ? 'json' : 'text',
    },
  };
}

/** The JSON body of a GraphQL request, or the reason it cannot be sent. Variables may use {{placeholders}}. */
export function graphqlBody(config: GraphqlConfig): { raw: string; error: '' } | { raw: ''; error: string } {
  if (!config.query.trim()) return { raw: '', error: 'Enter a GraphQL query.' };
  const variables = config.variables.trim();
  if (variables) {
    let parsed: unknown;
    // {{variables}} are filled in before sending, so validate with neutral placeholders.
    try { parsed = JSON.parse(variables.replace(/\{\{\s*[^}]+\s*\}\}/g, '0')); } catch (error) {
      return { raw: '', error: `GraphQL variables are not valid JSON: ${error instanceof Error ? error.message : 'parse error'}` };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { raw: '', error: 'GraphQL variables must be a JSON object.' };
  }
  const operationName = config.operationName.trim();
  return {
    raw: `{"query":${JSON.stringify(config.query)},"variables":${variables || 'null'}${operationName ? `,"operationName":${JSON.stringify(operationName)}` : ''}}`,
    error: '',
  };
}

export function parseProtocols(value: string) {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function readNodes(value: unknown, depth: number, budget: { left: number }): TreeNode[] {
  const nodes: TreeNode[] = [];
  const seen = new Set<string>();
  for (const item of list(value)) {
    if (budget.left <= 0) break;
    const entry = record(item);
    budget.left--;
    if (entry.type === 'folder') {
      if (depth >= limits.depth) continue;
      const folder: FolderNode = { type: 'folder', id: idOf(entry.id), name: nameOf(entry.name, 'Folder'), items: readNodes(entry.items, depth + 1, budget) };
      if (seen.has(folder.id)) folder.id = newId();
      seen.add(folder.id);
      nodes.push(folder);
    } else {
      const request: RequestNode = { ...readRequest(entry), type: 'request' };
      if (seen.has(request.id)) request.id = newId();
      seen.add(request.id);
      nodes.push(request);
    }
  }
  return nodes;
}

export function readCollection(value: unknown, budget = { left: limits.nodes }): Collection {
  const entry = record(value);
  return { id: idOf(entry.id), name: nameOf(entry.name, 'Collection'), items: readNodes(entry.items, 1, budget), variables: readFields(entry.variables) };
}

export function readEnvironment(value: unknown): Environment {
  const entry = record(value);
  return {
    id: idOf(entry.id), name: nameOf(entry.name, 'Environment'),
    variables: list(entry.variables).slice(0, limits.variables).map((item) => {
      const variable = record(item);
      const secret = variable.secret === true;
      // Secret values are never stored in workspace state; the desktop keeps them encrypted.
      return { id: idOf(variable.id), name: text(variable.name, 64), value: secret ? '' : text(variable.value, 8192), enabled: variable.enabled !== false, secret };
    }),
  };
}

export function readWorkspace(stored: string | null): Workspace {
  if (!stored) return emptyWorkspace();
  let value: unknown;
  try { value = JSON.parse(stored); } catch { return emptyWorkspace(); }
  const entry = record(value);
  if (entry.version !== 2) return emptyWorkspace();
  const budget = { left: limits.nodes };
  const collections = list(entry.collections).slice(0, limits.collections).map((item) => readCollection(item, budget));
  const environments = list(entry.environments).slice(0, limits.environments).map(readEnvironment);
  const tabs = list(entry.tabs).slice(0, limits.tabs).map((item) => {
    const tab = record(item);
    const source = record(tab.source);
    return {
      id: idOf(tab.id), request: readRequest(tab.request), dirty: tab.dirty === true,
      source: typeof source.collectionId === 'string' && typeof source.requestId === 'string' ? { collectionId: source.collectionId, requestId: source.requestId } : null,
    };
  });
  const activeEnvironmentId = environments.some(({ id }) => id === entry.activeEnvironmentId) ? entry.activeEnvironmentId as string : null;
  const activeTabId = tabs.some(({ id }) => id === entry.activeTabId) ? entry.activeTabId as string : tabs[0]?.id ?? null;
  const history = list(entry.history).slice(0, limits.history).map((item) => {
    const row = record(item);
    return {
      id: idOf(row.id), at: typeof row.at === 'number' ? row.at : 0,
      status: typeof row.status === 'number' ? row.status : null,
      durationMs: typeof row.durationMs === 'number' ? row.durationMs : null,
      error: text(row.error, 300), request: readRequest(row.request),
    };
  });
  return { version: 2, collections, environments, activeEnvironmentId, history, tabs, activeTabId };
}

/** Old project-scoped templates (method and endpoint only) become one collection each. */
export function migrateLegacy(stored: string | null): Collection[] {
  if (!stored) return [];
  try {
    return list(JSON.parse(stored)).slice(0, limits.collections).map((group) => {
      const entry = record(group);
      return {
        id: newId(), name: nameOf(entry.name, 'Collection'), variables: [],
        items: list(entry.requests).slice(0, 100).map((item) => {
          const request = record(item);
          return { ...newRequest({ name: nameOf(request.name, 'Request'), method: methods.includes(request.method as Method) ? request.method as Method : 'GET', url: text(request.endpoint, 8192) }), type: 'request' as const };
        }),
      };
    });
  } catch {
    return [];
  }
}

// ---------- tree operations ----------

export function walk(nodes: TreeNode[], visit: (node: TreeNode, parents: FolderNode[]) => void, parents: FolderNode[] = []) {
  for (const node of nodes) {
    visit(node, parents);
    if (node.type === 'folder') walk(node.items, visit, [...parents, node]);
  }
}

export function countNodes(collections: Collection[]) {
  let total = 0;
  for (const collection of collections) walk(collection.items, () => { total++; });
  return total;
}

export function findRequest(collections: Collection[], requestId: string) {
  for (const collection of collections) {
    let found: RequestNode | undefined;
    walk(collection.items, (node) => { if (!found && node.type === 'request' && node.id === requestId) found = node; });
    if (found) return { collection, request: found };
  }
  return null;
}

export function findFolder(collection: Collection, folderId: string) {
  let found: FolderNode | undefined;
  walk(collection.items, (node) => { if (!found && node.type === 'folder' && node.id === folderId) found = node; });
  return found;
}

function mapNodes(nodes: TreeNode[], change: (node: TreeNode) => TreeNode | null): TreeNode[] {
  const result: TreeNode[] = [];
  for (const node of nodes) {
    const next = change(node);
    if (!next) continue;
    result.push(next.type === 'folder' ? { ...next, items: mapNodes(next.items, change) } : next);
  }
  return result;
}

export function updateNode(collection: Collection, id: string, patch: (node: TreeNode) => TreeNode): Collection {
  return { ...collection, items: mapNodes(collection.items, (node) => node.id === id ? patch(node) : node) };
}

export function removeNode(collection: Collection, id: string): Collection {
  return { ...collection, items: mapNodes(collection.items, (node) => node.id === id ? null : node) };
}

/** Add `node` to a folder, or to the collection root when `parentId` is the collection id or missing. */
export function addNode(collection: Collection, parentId: string | null, node: TreeNode): Collection {
  if (!parentId || parentId === collection.id) return { ...collection, items: [...collection.items, node] };
  return updateNode(collection, parentId, (folder) => folder.type === 'folder' ? { ...folder, items: [...folder.items, node] } : folder);
}

export function cloneNode(node: TreeNode, rename = true): TreeNode {
  const name = rename ? `${node.name} copy` : node.name;
  if (node.type === 'folder') return { ...node, id: newId(), name, items: node.items.map((child) => cloneNode(child, false)) };
  return { ...structuredClone(node), id: newId(), name };
}

/** Insert a copy directly after the original. */
export function duplicateNode(collection: Collection, id: string): { collection: Collection; copy: TreeNode | null } {
  let copy: TreeNode | null = null;
  const insert = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((node) => {
    const current = node.type === 'folder' ? { ...node, items: insert(node.items) } : node;
    if (node.id !== id) return [current];
    copy = cloneNode(node);
    return [current, copy];
  });
  const items = insert(collection.items);
  return { collection: { ...collection, items }, copy };
}

/** Move a node one position up or down within its own folder. */
export function moveNode(collection: Collection, id: string, offset: -1 | 1): Collection {
  const move = (nodes: TreeNode[]): TreeNode[] => {
    const index = nodes.findIndex((node) => node.id === id);
    if (index >= 0) {
      const target = index + offset;
      if (target < 0 || target >= nodes.length) return nodes;
      const next = [...nodes];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    }
    return nodes.map((node) => node.type === 'folder' ? { ...node, items: move(node.items) } : node);
  };
  return { ...collection, items: move(collection.items) };
}

/** Requests under a collection or folder, in the order a runner executes them. */
export function requestsUnder(collection: Collection, folderId: string | null): RequestNode[] {
  const root = folderId && folderId !== collection.id ? findFolder(collection, folderId)?.items ?? [] : collection.items;
  const result: RequestNode[] = [];
  walk(root, (node) => { if (node.type === 'request') result.push(node); });
  return result;
}

// ---------- query parameters and URL ----------

const decode = (value: string) => {
  try { return decodeURIComponent(value.replace(/\+/g, ' ')); } catch { return value; }
};

export function splitUrl(url: string) {
  const hash = url.indexOf('#');
  const withoutHash = hash >= 0 ? url.slice(0, hash) : url;
  const mark = withoutHash.indexOf('?');
  return mark >= 0 ? { base: withoutHash.slice(0, mark), query: withoutHash.slice(mark + 1) } : { base: withoutHash, query: null };
}

export function parseQuery(url: string): { name: string; value: string }[] {
  const { query } = splitUrl(url);
  if (!query) return [];
  return query.split('&').filter(Boolean).map((pair) => {
    const equals = pair.indexOf('=');
    return equals >= 0 ? { name: decode(pair.slice(0, equals)), value: decode(pair.slice(equals + 1)) } : { name: decode(pair), value: '' };
  });
}

const encodePart = (value: string) => value.replace(/[%&#=+ ]/g, (char) => char === ' ' ? '%20' : encodeURIComponent(char))
  .replace(/%7B%7B|%7D%7D/g, (match) => match === '%7B%7B' ? '{{' : '}}');

/** Rebuild the URL query from the enabled parameter rows; disabled rows are kept only in the table. */
export function urlWithParams(url: string, params: KeyValue[]) {
  const { base } = splitUrl(url);
  const query = params.filter((param) => param.enabled && param.name).map(({ name, value }) => `${encodePart(name)}=${encodePart(value)}`).join('&');
  return query ? `${base}?${query}` : base;
}

/** Re-read parameter rows after the URL was typed: enabled rows follow the URL, disabled rows stay. */
export function paramsFromUrl(url: string, previous: KeyValue[]): KeyValue[] {
  const parsed = parseQuery(url);
  const enabled = previous.filter((param) => param.enabled && param.name);
  const rows = parsed.map(({ name, value }, index) => {
    const prior = enabled[index];
    return { id: prior?.id ?? newId(), name, value, enabled: true };
  });
  return [...rows, ...previous.filter((param) => !param.enabled)].slice(0, limits.fields);
}

// ---------- variables ----------

export type VariableScope = { values: Map<string, string>; secrets: Map<string, string> };

/** Environment values override collection values; secret variables resolve only in the desktop process. */
export function variableScope(collection: Collection | null, environment: Environment | null): VariableScope {
  const values = new Map<string, string>();
  const secrets = new Map<string, string>();
  for (const variable of collection?.variables ?? []) if (variable.enabled && variableName.test(variable.name)) values.set(variable.name, variable.value);
  for (const variable of environment?.variables ?? []) {
    if (!variable.enabled || !variableName.test(variable.name)) continue;
    if (variable.secret) { secrets.set(variable.name, variable.id); values.delete(variable.name); }
    else { values.set(variable.name, variable.value); secrets.delete(variable.name); }
  }
  return { values, secrets };
}

export function variablesIn(textValue: string) {
  return [...textValue.matchAll(variablePattern)].map((match) => match[1]);
}

/** Substitute non-secret values. Secret placeholders stay for the desktop to fill; unknown names are reported. */
export function resolveText(textValue: string, scope: VariableScope, unresolved?: Set<string>) {
  return textValue.replace(variablePattern, (match, name: string) => {
    if (scope.values.has(name)) return scope.values.get(name)!;
    if (!scope.secrets.has(name)) unresolved?.add(name);
    return match;
  });
}

export type SendPayload = {
  method: Method; url: string; timeoutMs: number;
  headers: { name: string; value: string; enabled: boolean }[];
  auth: Omit<Auth, 'type'> & { type: AuthType } | { type: 'none' };
  body: { mode: BodyMode; raw: string; form: { name: string; value: string; enabled: boolean }[]; parts: (Part & { dataBase64?: string })[] };
  environmentId: string | null; secretRefs: { name: string; id: string }[]; unresolved: string[];
};

export function buildPayload(request: ApiRequest, collection: Collection | null, environment: Environment | null): SendPayload {
  const scope = variableScope(collection, environment);
  const unresolved = new Set<string>();
  const resolve = (value: string) => resolveText(value, scope, unresolved);
  const rows = (fields: KeyValue[]) => fields.filter((entry) => entry.enabled && entry.name).map(({ name, value }) => ({ name: resolve(name), value: resolve(value), enabled: true }));
  // Agent-created requests keep query rows separately from the raw URL. Rebuild the URL
  // when enabled rows exist so the desktop bridge sends exactly what the editor displays.
  const requestUrl = request.params.some((param) => param.enabled && param.name)
    ? urlWithParams(request.url.trim(), request.params)
    : request.url.trim();
  const used = new Set<string>();
  const mark = (value: string) => { for (const name of variablesIn(value)) if (scope.secrets.has(name)) used.add(name); };
  const graphql = request.kind === 'graphql' ? graphqlBody(request.graphql) : null;
  const http = request.kind === 'http';
  const all = [request.url, ...request.headers.flatMap((h) => [h.name, h.value]), request.auth.token, request.auth.username, request.auth.password,
    request.auth.key, request.auth.value, ...(graphql ? [graphql.raw] : http ? [request.body.raw, ...request.body.form.flatMap((f) => [f.name, f.value]), ...request.body.parts.flatMap((p) => [p.name, p.value])] : [])];
  all.forEach(mark);
  const method: Method = graphql ? 'POST' : request.kind === 'websocket' ? 'GET' : request.method;
  const noBody = !http || method === 'GET' || method === 'HEAD';
  const auth = request.auth.type === 'none' ? { type: 'none' as const } : {
    ...request.auth, token: resolve(request.auth.token), username: resolve(request.auth.username), password: resolve(request.auth.password),
    key: resolve(request.auth.key), value: resolve(request.auth.value),
  };
  return {
    method, url: resolve(requestUrl), timeoutMs: request.timeoutMs,
    headers: rows(request.headers), auth,
    body: graphql ? { mode: 'json', raw: resolve(graphql.raw), form: [], parts: [] } : noBody ? { mode: 'none', raw: '', form: [], parts: [] } : {
      mode: request.body.mode, raw: resolve(request.body.raw), form: rows(request.body.form),
      parts: request.body.parts.filter((part) => part.enabled && part.name).map((part) => ({ ...part, name: resolve(part.name), value: part.kind === 'text' ? resolve(part.value) : '' })),
    },
    environmentId: environment && used.size ? environment.id : null,
    secretRefs: [...used].map((name) => ({ name, id: scope.secrets.get(name)! })),
    unresolved: [...unresolved],
  };
}

// ---------- assertions ----------

/** Read a value with a small JSONPath subset: $.a.b[0].c, a.b.0, $["key"]. */
export function jsonPath(value: unknown, pathText: string): { found: boolean; value?: unknown } {
  let rest = pathText.trim();
  if (rest.startsWith('$')) rest = rest.slice(1);
  const segments: string[] = [];
  const pattern = /^(?:\.?([a-zA-Z_$][\w$-]*)|\[(\d+)\]|\[["']([^"']*)["']\]|\.(\d+))/;
  while (rest) {
    const match = rest.match(pattern);
    if (!match) return { found: false };
    segments.push(match[1] ?? match[2] ?? match[3] ?? match[4]);
    rest = rest.slice(match[0].length);
  }
  let current: unknown = value;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current as object, segment)) return { found: false };
    current = (current as Record<string, unknown>)[segment];
  }
  return { found: true, value: current };
}

const show = (value: unknown) => value === undefined ? 'undefined' : typeof value === 'string' ? value : JSON.stringify(value);

export function describeAssertion(assertion: Assertion) {
  switch (assertion.kind) {
    case 'status': return `Status is ${assertion.expected}`;
    case 'jsonEquals': return `${assertion.target || '$'} equals ${assertion.expected}`;
    case 'jsonExists': return `${assertion.target || '$'} exists`;
    case 'headerContains': return `Header ${assertion.target} contains “${assertion.expected}”`;
    case 'bodyContains': return `Body contains “${assertion.expected}”`;
    case 'timeBelow': return `Response time below ${assertion.expected} ms`;
  }
}

export function evaluateAssertions(assertions: Assertion[], response: ResponseLike): AssertionResult[] {
  let parsed: { ok: boolean; value?: unknown } | undefined;
  const json = () => {
    if (!parsed) {
      try { parsed = { ok: true, value: JSON.parse(response.preview) }; } catch { parsed = { ok: false }; }
    }
    return parsed;
  };
  return assertions.filter((assertion) => assertion.enabled).map((assertion) => {
    const label = describeAssertion(assertion);
    switch (assertion.kind) {
      case 'status':
        return { id: assertion.id, label, passed: String(response.status) === assertion.expected.trim(), actual: String(response.status) };
      case 'timeBelow': {
        const limit = Number(assertion.expected);
        return { id: assertion.id, label, passed: Number.isFinite(limit) && response.durationMs < limit, actual: `${Math.round(response.durationMs)} ms` };
      }
      case 'headerContains': {
        const header = response.headers.find(({ name }) => name.toLowerCase() === assertion.target.trim().toLowerCase());
        return { id: assertion.id, label, passed: Boolean(header && header.value.includes(assertion.expected)), actual: header ? header.value : 'missing header' };
      }
      case 'bodyContains':
        return { id: assertion.id, label, passed: response.preview.includes(assertion.expected), actual: `${response.preview.length} characters` };
      case 'jsonExists':
      case 'jsonEquals': {
        const body = json();
        if (!body.ok) return { id: assertion.id, label, passed: false, actual: 'response is not JSON' };
        const found = jsonPath(body.value, assertion.target);
        if (assertion.kind === 'jsonExists') return { id: assertion.id, label, passed: found.found, actual: found.found ? show(found.value) : 'not found' };
        if (!found.found) return { id: assertion.id, label, passed: false, actual: 'not found' };
        let expected: unknown = assertion.expected;
        try { expected = JSON.parse(assertion.expected); } catch { /* Compare as a string. */ }
        const passed = JSON.stringify(found.value) === JSON.stringify(expected) || show(found.value) === assertion.expected;
        return { id: assertion.id, label, passed, actual: show(found.value) };
      }
    }
  });
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
