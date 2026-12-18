// Flutter Builder API calls: typed definitions, grouped base settings, JSON paths and validation.
// Pure; the Dart client is generated in dart.ts.
import { checkEnvironmentNames, envPattern, withEnvironment, type Environment, type EnvironmentVariable } from './environments.ts';
import { callTexts, checkOperation, secretPattern, type AuthProvider, type BackendOperation, type BackendSettings } from './backend.ts';
import { apiTypes, checkVariables, isReservedName, parseJsonPath, responseFields, type ApiType, type StateVariable, type VarType } from './logic.ts';

import { isCustomType, typeExists } from './data-types.ts';
import type { BuilderDocument } from './model.ts';

export { parseJsonPath, responseFields, responseFieldType } from './logic.ts';

export const httpMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof httpMethods)[number];
export type KeyValue = { name: string; value: string };
/**
 * A named value read from the JSON response, like the reference's JSON paths. A List path holds items that widgets can
 * repeat over; a custom type reads a whole JSON object as a record, or a text as an enum value.
 */
export type ApiPath = { name: string; path: string; type: VarType | 'List' };
/** Shared base URL and headers for related calls. */
export type ApiGroup = { id: string; name: string; baseUrl: string; headers: KeyValue[] };
/**
 * One request. `[name]` in the URL, headers and query parameters and `<name>` in the JSON body
 * are replaced by the call's variables when it runs. In a group, `url` is the path after the base URL.
 */
export type ApiCall = {
  id: string; name: string; group?: string; method: HttpMethod; url: string;
  headers: KeyValue[]; params: KeyValue[]; body: string; variables: StateVariable[]; paths: ApiPath[];
  /** A backend operation instead of a request of its own: the URL, headers, parameters and body stay empty. */
  operation?: BackendOperation;
  /** Send the signed-in user's token with this call, and with no other. */
  signedIn?: true;
  /** Sent by the developer's own server, which adds the secrets. */
  private?: true;
};
export type ApiDefinitions = { groups: ApiGroup[]; calls: ApiCall[] };
export const responseFieldLabels: Record<string, string> = { succeeded: 'Succeeded', statusCode: 'Status code', body: 'Response body', errorMessage: 'Error message' };

export const MAX_API_CALLS = 500;
export const MAX_API_GROUPS = 100;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const callNamePattern = /^[A-Za-z][A-Za-z0-9 ]{0,63}$/;
const pathNamePattern = /^[a-z][A-Za-z0-9]{0,63}$/;
const headerNamePattern = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
/** Names a call variable cannot take, because the generated call method uses them. */
export const apiHelperNames = ['sendApiRequest', 'withQuery', 'jsonAt', 'jsonString', 'jsonInt', 'jsonDouble', 'jsonBool', 'jsonList', 'jsonInner', 'jsonEncode', 'jsonDecode', 'apiClient', 'utf8', 'call'];
/** Names only a backend operation, a private call or a signed-in call reserves. */
const backendHelperNames = ['calledFrom', 'supabaseRequest', 'firestoreRequest', 'firestoreCreate', 'firestoreDocument', 'firestoreQuery', 'containing', 'sendPrivateRequest', 'values'];
export const urlPlaceholder = /\[([A-Za-z_][A-Za-z0-9_]*)\]/g;
export const bodyPlaceholder = /<([A-Za-z_][A-Za-z0-9_]*)>/g;

/** The generated Dart class for a call, such as `GetUserCall` for "Get user". */
export function apiClassName(name: string): string {
  return name.trim().split(/\s+/).map((word) => word[0].toUpperCase() + word.slice(1)).join('') + 'Call';
}

export const findApiCall = (document: { api?: ApiDefinitions }, id: string) => document.api?.calls.find((call) => call.id === id);

/** The full URL template of a call, with its group's base URL. */
export function callUrl(api: ApiDefinitions, call: ApiCall): string {
  const group = call.group ? api.groups.find((candidate) => candidate.id === call.group) : undefined;
  return group ? group.baseUrl.replace(/\/+$/, '') + call.url : call.url;
}

/** Headers sent by a call: its group's first, then its own, which win by case-insensitive name. */
export function callHeaders(api: ApiDefinitions, call: ApiCall): KeyValue[] {
  const group = call.group ? api.groups.find((candidate) => candidate.id === call.group) : undefined;
  const own = new Set(call.headers.map((header) => header.name.toLowerCase()));
  return [...(group?.headers ?? []).filter((header) => !own.has(header.name.toLowerCase())), ...call.headers];
}

type Fail = (message: string) => never;

function checkKeyValues(list: unknown, what: string, where: string, names: Set<string> | undefined, header: boolean, fail: Fail): KeyValue[] {
  if (!Array.isArray(list) || list.length > 50) fail(`${where} can have at most 50 ${what}.`);
  const seen = new Set<string>();
  for (const entry of list as KeyValue[]) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).some((key) => key !== 'name' && key !== 'value')) fail(`${where} has an invalid ${what.replace(/s$/, '')}.`);
    if (typeof entry.name !== 'string' || (header ? !headerNamePattern.test(entry.name) : !entry.name || entry.name.length > 128)) {
      fail(header ? `Header names in ${where} use letters, digits and - only (${String(entry.name)}).` : `Query parameters in ${where} need a name of 1–128 characters.`);
    }
    const key = header ? entry.name.toLowerCase() : entry.name;
    if (seen.has(key)) fail(`${where} sets ${entry.name} more than once.`);
    seen.add(key);
    if (typeof entry.value !== 'string' || entry.value.length > 2048 || /[\r\n]/.test(entry.value)) fail(`The value of ${entry.name} in ${where} must be one line of at most 2048 characters.`);
    checkPlaceholders(entry.value, urlPlaceholder, names, `${entry.name} in ${where}`, fail);
  }
  return list as KeyValue[];
}

function checkPlaceholders(text: string, pattern: RegExp, names: Set<string> | undefined, where: string, fail: Fail) {
  for (const [, name] of text.matchAll(pattern)) {
    if (!names) fail(`${where} cannot use variables. Put [${name}] in the call instead.`);
    if (!names!.has(name)) fail(`${where} uses [${name}], which is not one of the call's variables.`);
  }
}

function checkUrl(url: string, where: string, fail: Fail, environments: readonly Environment[] = []) {
  if (url.includes('[env:')) {
    for (const { name, values } of environments) checkUrl(withEnvironment(url, values), `In ${name}, ${where[0].toLowerCase()}${where.slice(1)}`, fail);
    return;
  }
  let parsed: URL | undefined;
  try { parsed = new URL(url.replace(urlPlaceholder, '0')); } catch { parsed = undefined; }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) fail(`${where} needs a full URL that starts with http:// or https://.`);
}

/** Validate the app's API groups and calls. */
export function checkApi(api: unknown, fail: Fail, backend?: BackendSettings, provider?: AuthProvider, app?: { environments?: Environment[]; environmentVariables?: EnvironmentVariable[] }, types?: BuilderDocument): ApiDefinitions | undefined {
  if (api === undefined) return undefined;
  const value = api as ApiDefinitions;
  if (!value || typeof value !== 'object' || Object.keys(value).some((key) => key !== 'groups' && key !== 'calls')) fail('The API definitions are invalid.');
  if (!Array.isArray(value.groups) || value.groups.length > MAX_API_GROUPS) fail(`An app can have at most ${MAX_API_GROUPS} API groups.`);
  if (!Array.isArray(value.calls) || value.calls.length > MAX_API_CALLS) fail(`An app can have at most ${MAX_API_CALLS} API calls.`);
  const groupIds = new Set<string>();
  const groupNames = new Set<string>();
  for (const group of value.groups) {
    if (!group || typeof group !== 'object' || Object.keys(group).some((key) => !['id', 'name', 'baseUrl', 'headers'].includes(key))) fail('An API group is invalid.');
    if (typeof group.id !== 'string' || !idPattern.test(group.id) || groupIds.has(group.id)) fail('API group IDs must be unique.');
    groupIds.add(group.id);
    if (typeof group.name !== 'string' || !group.name.trim() || group.name.length > 64) fail('API groups need a name of 1–64 characters.');
    if (groupNames.has(group.name.trim().toLowerCase())) fail(`There is already an API group named ${group.name}.`);
    groupNames.add(group.name.trim().toLowerCase());
    if (typeof group.baseUrl !== 'string' || group.baseUrl.length > 2048) fail(`The base URL of ${group.name} is invalid.`);
    checkPlaceholders(group.baseUrl, urlPlaceholder, undefined, `The base URL of ${group.name}`, fail);
    for (const text of [group.baseUrl, ...group.headers.map((header) => header.value)]) checkEnvironmentNames(text, app, `API group ${group.name}`, fail);
    checkUrl(group.baseUrl, `The base URL of ${group.name}`, fail, app?.environments);
    checkKeyValues(group.headers, 'headers', `group ${group.name}`, undefined, true, fail);
  }
  const callIds = new Set<string>();
  const classes = new Set<string>();
  for (const call of value.calls) {
    if (!call || typeof call !== 'object' || Object.keys(call).some((key) => !['id', 'name', 'group', 'method', 'url', 'headers', 'params', 'body', 'variables', 'paths', 'operation', 'signedIn', 'private'].includes(key))) fail('An API call is invalid.');
    if (typeof call.id !== 'string' || !idPattern.test(call.id) || callIds.has(call.id)) fail('API call IDs must be unique.');
    callIds.add(call.id);
    if (typeof call.name !== 'string' || !callNamePattern.test(call.name.trim()) || call.name !== call.name.trim()) fail(`API call names start with a letter and use letters, digits and spaces (${String(call.name)}).`);
    const className = apiClassName(call.name);
    if (classes.has(className)) fail(`Another API call already generates ${className}. Choose a different name.`);
    classes.add(className);
    const where = `API call ${call.name}`;
    if (call.group !== undefined && !groupIds.has(call.group)) fail(`${where} belongs to a group that does not exist.`);
    if (!httpMethods.includes(call.method)) fail(`${where} has an unsupported method.`);
    const variables = checkVariables(call.variables, where, fail, false, false, types);
    for (const variable of variables) if (variable.type === 'Color') fail(`${where}: a call variable cannot be a Color. Use a String.`);
    if (call.operation || call.private) for (const variable of variables) if (isCustomType(variable.type)) fail(`${where}: ${variable.name} has a custom type, which ${call.private ? 'a call sent by your server' : 'a backend operation'} cannot take. Pass its fields as separate variables.`);
    for (const variable of variables) if (apiHelperNames.includes(variable.name)) fail(`${variable.name} is used by the generated API client. Choose another variable name.`);
    if (call.operation || call.private) for (const variable of variables) if (backendHelperNames.includes(variable.name)) fail(`${variable.name} is used by the generated code. Choose another variable name.`);
    const names = new Set(variables.map((variable) => variable.name));
    if (typeof call.url !== 'string' || call.url.length > 2048 || /\s/.test(call.url.replace(urlPlaceholder, ''))) fail(`The URL of ${where} must be at most 2048 characters without spaces.`);
    checkPlaceholders(call.url, urlPlaceholder, names, `The URL of ${where}`, fail);
    if (call.group !== undefined && call.url && !/^[/?]/.test(call.url)) fail(`In a group, the URL of ${where} is a path that starts with /.`);
    for (const text of callTexts(value, call)) {
      checkEnvironmentNames(text, app, where, fail);
      if (call.private && text.includes('[env:')) fail(`${where} is sent by your server, which has its own environment. Use [secret:NAME] there instead of [env:name].`);
    }
    if (call.operation === undefined) checkUrl(callUrl(value, call).replace(secretPattern, '0'), `The URL of ${where}`, fail, app?.environments);
    checkKeyValues(call.headers, 'headers', where, names, true, fail);
    checkKeyValues(call.params, 'query parameters', where, names, false, fail);
    if (typeof call.body !== 'string' || call.body.length > 65_536) fail(`The body of ${where} can be at most 64 KiB.`);
    if (call.body.trim()) {
      if (call.method === 'GET') fail(`${where} is a GET request, which has no body.`);
      const json = call.body.replace(secretPattern, 'secret').replace(bodyPlaceholder, (match, name: string) => (names.has(name) ? 'null' : match));
      try { JSON.parse(json); } catch (error) { fail(`The JSON body of ${where} is invalid: ${(error as Error).message}`); }
    }
    if (!Array.isArray(call.paths) || call.paths.length > 100) fail(`${where} can have at most 100 JSON paths.`);
    const pathNames = new Set<string>();
    for (const path of call.paths) {
      if (!path || typeof path !== 'object' || Object.keys(path).some((key) => !['name', 'path', 'type'].includes(key))) fail(`${where} has an invalid JSON path.`);
      if (typeof path.name !== 'string' || !pathNamePattern.test(path.name)) fail(`JSON path names start with a lowercase letter and use only letters and digits (${String(path.name)}).`);
      if (isReservedName(path.name) || (Object.hasOwn(responseFields, path.name) && path.name !== 'errorMessage') || path.name === 'call') fail(`${path.name} is reserved. Choose another JSON path name.`);
      if (pathNames.has(path.name)) fail(`${where} already has a JSON path named ${path.name}.`);
      pathNames.add(path.name);
      if (!parseJsonPath(path.path)) fail(`${path.path || 'The JSON path'} in ${where} is not supported. Use $ followed by .key, ['key'] or [index].`);
      if (path.type !== 'List' && !(apiTypes as readonly string[]).includes(path.type) && !(types && typeof path.type === 'string' && isCustomType(path.type) && typeExists(types, path.type))) fail(`JSON path ${path.name} has an unsupported type.`);
    }
  }
  for (const call of value.calls) checkOperation(value, call, backend, provider, fail);
  return value;
}

/** Find a value in a parsed JSON response, like the generated `jsonAt`. Used by the response tester. */
export function jsonAt(json: unknown, steps: (string | number)[]): unknown {
  let current = json;
  for (const step of steps) {
    if (typeof step === 'number' && Array.isArray(current) && step < current.length) current = current[step];
    else if (typeof step === 'string' && current && typeof current === 'object' && !Array.isArray(current) && Object.hasOwn(current, step)) current = (current as Record<string, unknown>)[step];
    else return undefined;
  }
  return current;
}

/** Fill a call's templates with test values the way the generated client does: encoded in the URL, raw in headers and query, JSON in the body. */
export function testRequest(source: ApiDefinitions, sourceCall: ApiCall, values: Record<string, string | number | boolean>, environment: Record<string, string> = {}) {
  const fill = <T>(part: T): T => JSON.parse(JSON.stringify(part).replace(envPattern, (_, name: string) => {
    if (environment[name] === undefined) throw new Error(`${name} is a private environment value, which only a built app gets. Test the call with a fixed value in its place.`);
    return JSON.stringify(environment[name]).slice(1, -1);
  })) as T;
  const own = fill({ ...sourceCall, body: '' });
  // Inside the JSON body a value is JSON text once more.
  const call = { ...own, body: sourceCall.body.replace(envPattern, (_, name: string) => JSON.stringify(fill(`[env:${name}]`)).slice(1, -1)) };
  const api = fill({ ...source, calls: [] });
  const value = (name: string) => values[name] ?? call.variables.find((variable) => variable.name === name)?.initial ?? '';
  const known = new Set(call.variables.map((variable) => variable.name));
  const raw = (text: string) => text.replace(urlPlaceholder, (match, name: string) => (known.has(name) ? String(value(name)) : match));
  const url = callUrl(api, call).replace(urlPlaceholder, (match, name: string) => (known.has(name) ? encodeURIComponent(String(value(name))) : match));
  let body = '';
  if (call.body.trim()) {
    let inside = false;
    for (let index = 0; index < call.body.length; index++) {
      const char = call.body[index];
      const match = char === '<' ? /^<([A-Za-z_][A-Za-z0-9_]*)>/.exec(call.body.slice(index)) : null;
      if (match && known.has(match[1])) {
        // A record is JSON text already; outside a string it goes in as the object it describes.
        const record = !inside && call.variables.find((variable) => variable.name === match[1])?.type.startsWith('data:');
        const json = record ? String(value(match[1])) : JSON.stringify(inside ? String(value(match[1])) : value(match[1]));
        body += inside ? json.slice(1, -1) : json;
        index += match[0].length - 1;
        continue;
      }
      if (inside && char === '\\') { body += char + (call.body[index + 1] ?? ''); index++; continue; }
      if (char === '"') inside = !inside;
      body += char;
    }
  }
  const fields = (list: KeyValue[]) => list.map((entry) => ({ name: entry.name, value: raw(entry.value), enabled: true }));
  return {
    method: call.method, url, headers: fields(callHeaders(api, call)), query: fields(call.params),
    bodyType: (body ? 'json' : 'none') as 'json' | 'none', body,
  };
}

/** JSON paths to scalar values in a response, with their types, for the response tester (first 200). */
export function suggestPaths(json: unknown): { path: string; type: ApiType | 'List'; sample: string }[] {
  const found: { path: string; type: ApiType | 'List'; sample: string }[] = [];
  const key = (name: string) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) ? `.${name}` : `['${name}']`);
  const visit = (node: unknown, path: string, depth: number) => {
    if (found.length >= 200 || depth > 12) return;
    if (Array.isArray(node)) {
      found.push({ path, type: 'List', sample: `${node.length} item${node.length === 1 ? '' : 's'}` });
      node.slice(0, 3).forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
    }
    else if (node && typeof node === 'object') {
      for (const [name, item] of Object.entries(node)) if (!/['\\]/.test(name)) visit(item, path + key(name), depth + 1);
    } else if (node !== null && node !== undefined) {
      const type: ApiType = typeof node === 'boolean' ? 'bool' : typeof node === 'number' ? (Number.isInteger(node) ? 'int' : 'double') : 'String';
      found.push({ path, type, sample: String(node).slice(0, 80) });
    }
  };
  visit(json, '$', 0);
  return found;
}

/** A JSON path name derived from its last key, such as `fullName` for `$.data['full name']`. */
export function pathName(path: string, taken: Set<string>): string {
  const steps = parseJsonPath(path) ?? [];
  const last = [...steps].reverse().find((step) => typeof step === 'string') as string | undefined;
  const words = (last ?? 'value').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word[0].toLowerCase() + word.slice(1))).join('') || 'value';
  if (!/^[a-z]/.test(base)) base = `value${base}`;
  if (isReservedName(base) || Object.hasOwn(responseFields, base) || base === 'call') base += 'Value';
  let name = base;
  for (let suffix = 2; taken.has(name); suffix++) name = `${base}${suffix}`;
  return name;
}
