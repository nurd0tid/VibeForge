'use client';

import { z } from 'zod';
import { type Dispatch, type SetStateAction } from 'react';
import { apiBridge, type ResponsePreview } from '@/features/api-workbench/client';
import type { RunState } from '@/features/api-workbench/ResponseViewer';
import {
  addNode, buildPayload, countNodes, evaluateAssertions, field, findFolder, limits, methods, newId, newRequest, removeNode, requestKinds, requestsUnder, updateNode, walk,
  type ApiRequest, type Collection, type Environment, type FolderNode, type Workspace,
} from '@/lib/api-workbench-model';
import { detectImport, toCurl, toPostmanCollection, toPostmanEnvironment } from '@/lib/api-workbench-formats';
import { useAgentWorkbench, type AgentTool } from '../registry';

/**
 * Agent tools for the API Workbench. A request the agent prepares opens in the workbench editor; sending uses the desktop's
 * API Workbench service with the same payload the Send button builds. Hosts are allow-listed: this computer (localhost)
 * plus hosts the user already typed or saved in the workbench.
 */
export type ApiAgentState = {
  ws: Workspace;
  commit: (change: (current: Workspace) => Workspace) => void;
  runs: Record<string, RunState>;
  setRuns: Dispatch<SetStateAction<Record<string, RunState>>>;
  environment: Environment | null;
};

const pair = z.object({ name: z.string().min(1).max(128), value: z.string().max(8192) });
const requestInput = z.object({
  name: z.string().min(1).max(80).optional(),
  kind: z.enum(requestKinds).default('http'),
  method: z.enum(methods).default('GET'),
  url: z.string().min(1).max(8192),
  params: z.array(pair).max(64).optional(),
  headers: z.array(pair).max(64).optional(),
  bodyType: z.enum(['none', 'json', 'text']).optional(),
  body: z.string().max(256 * 1024).optional(),
  graphqlQuery: z.string().max(256 * 1024).optional(),
  graphqlVariables: z.string().max(256 * 1024).optional(),
  operationName: z.string().max(256).optional(),
  websocketProtocols: z.string().max(2048).optional(),
  websocketMessage: z.string().max(1024 * 1024).optional(),
  websocketMessageFormat: z.enum(['text', 'json']).optional(),
});
type RequestInput = z.infer<typeof requestInput>;
const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'];
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const secretHeader = /(?:authorization|token|secret|cookie|api[-_]?key)/i;
// React state may commit after the next agent turn starts. Keep the latest agent-owned response as an
// imperative fallback so api_read_request can verify a just-completed send without waiting for a render.
const agentResponseCache = new Map<string, ResponsePreview>();
const agentRequestCache = new Map<string, ApiRequest>();
const agentCollectionCache = new Map<string, Collection>();
const agentEnvironmentCache = new Map<string, Environment>();
const agentSocketCache = new Map<string, { tabId: string; request: ApiRequest }>();
let lastAgentTabId: string | undefined;

export function hostOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

export function summarizeResponse(response: ResponsePreview) {
  return {
    status: response.status, statusText: response.statusText, durationMs: Math.round(response.durationMs), bytes: response.bytes, truncated: response.truncated,
    contentType: response.headers.find((header) => header.name.toLowerCase() === 'content-type')?.value,
    headers: response.headers.slice(0, 20).map((header) => ({ name: header.name, value: secretHeader.test(header.name) ? '••••••' : header.value })),
    bodyPreview: response.binary ? '(binary body)' : response.preview.slice(0, 2500),
  };
}

/** URLs the user typed or saved: open tabs, history and collections. Their hosts are allowed for the agent. */
function knownUrls(ws: Workspace) {
  const urls = [...ws.tabs.map((tab) => tab.request.url), ...ws.history.map((entry) => entry.request.url)];
  for (const collection of ws.collections) walk(collection.items, (node) => { if (node.type === 'request') urls.push(node.url); });
  return urls.filter((url) => !/\{\{/.test(url));
}

function requestSummary(request: ApiRequest) {
  return { id: request.id, name: request.name, kind: request.kind, method: request.method, url: request.url };
}

function apiTools(state: ApiAgentState): AgentTool[] {
  const allowedHosts = () => new Set([...loopback, ...knownUrls(state.ws).map(hostOf).filter((host): host is string => Boolean(host))]);
  /** Open the request in a new editor tab, as New request does, and return the tab id. */
  const openRequest = (request: ApiRequest) => {
    if (state.ws.tabs.length >= limits.tabs) throw new Error(`Up to ${limits.tabs} requests can be open. Ask the user to close a tab.`);
    const id = newId();
    lastAgentTabId = id;
    agentRequestCache.set(id, request);
    state.commit((current) => ({ ...current, tabs: [...current.tabs, { id, request, source: null, dirty: true }], activeTabId: id }));
    return id;
  };
  const check = (url: string) => {
    const host = hostOf(url);
    if (!host) throw new Error('Use an http or https URL without a user name or password.');
    if (!allowedHosts().has(host)) throw new Error(`${host} is not allowed for the agent. It may call this computer (localhost) and hosts you typed or saved in the API Workbench. Enter the URL yourself first if you want the agent to use it.`);
  };
  const toRequest = (input: RequestInput): ApiRequest => {
    const mode = safeMethods.has(input.method) ? 'none' : input.bodyType ?? (input.body ? 'json' : 'none');
    return newRequest({
      name: input.name ?? `${input.method} ${input.url.replace(/^https?:\/\//, '').slice(0, 60)}`,
      kind: input.kind, method: input.method, url: input.url.trim(),
      params: (input.params ?? []).map((entry) => field(entry.name, entry.value)),
      headers: (input.headers ?? []).map((entry) => field(entry.name, entry.value)),
      body: { mode, raw: mode === 'none' ? '' : input.body ?? '', form: [], parts: [] },
      graphql: { query: input.graphqlQuery ?? '', variables: input.graphqlVariables ?? '', operationName: input.operationName ?? '' },
      websocket: { protocols: input.websocketProtocols ?? '', message: input.websocketMessage ?? '', messageFormat: input.websocketMessageFormat ?? 'text' },
    });
  };
  async function send(request: ApiRequest, tabId: string, signal: AbortSignal, collection: Collection | null = null) {
    if (request.kind === 'websocket') throw new Error('Use api_websocket_request for WebSocket connections and messages.');
    const { unresolved, ...payload } = buildPayload(request, collection, state.environment);
    if (unresolved.length) throw new Error(`Unknown variables: ${unresolved.join(', ')}. Choose an environment that defines them.`);
    check(payload.url);
    const bridge = apiBridge();
    if (!bridge) throw new Error('Sending requests needs VibeForge Desktop.');
    const id = newId();
    const record = (run: RunState) => {
      state.setRuns((current) => ({ ...current, [tabId]: run }));
      if (run.response) agentResponseCache.set(tabId, run.response);
      state.commit((current) => ({
        ...current,
        history: [{ id: newId(), at: Date.now(), status: run.response?.status ?? null, durationMs: run.response?.durationMs ?? null, error: run.error, request: structuredClone(request) }, ...current.history].slice(0, limits.history),
      }));
    };
    state.setRuns((current) => ({ ...current, [tabId]: { busy: true, error: '', results: [] } }));
    const cancel = () => { void bridge({ action: 'cancel', id }).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await bridge({ ...payload, action: 'send', id });
      if ('error' in result) { record({ busy: false, error: result.error, results: [] }); throw new Error(result.error); }
      record({ busy: false, response: result.data, error: '', results: evaluateAssertions(request.tests, result.data) });
      return summarizeResponse(result.data);
    } catch (error) {
      if (signal.aborted) record({ busy: false, error: 'Stopped by the agent user.', results: [] });
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  const readRequest: AgentTool<Record<string, never>> = {
    name: 'api_read_request', risk: 'read',
    description: 'Read the request in the active editor tab (method, URL, parameter and header names; values of secret headers are never shown) and its last response.',
    input: z.object({}),
    run: async () => {
      // Resolve the active tab and response at call time. A send tool updates React state asynchronously,
      // so values captured while constructing the tool list can otherwise make a following read look stale.
      const currentActive = state.ws.tabs.find((tab) => tab.id === state.ws.activeTabId);
      const pendingAgentTab = lastAgentTabId && !state.ws.tabs.some((tab) => tab.id === lastAgentTabId)
        ? { id: lastAgentTabId, request: agentRequestCache.get(lastAgentTabId) }
        : undefined;
      const activeTab = pendingAgentTab?.request
        ? pendingAgentTab
        : currentActive;
      const active = activeTab?.request;
      const response = activeTab ? state.runs[activeTab.id]?.response ?? agentResponseCache.get(activeTab.id) : undefined;
      return {
        output: {
          request: active ? {
            name: active.name, method: active.method, url: active.url, auth: active.auth.type,
            params: active.params.filter((entry) => entry.enabled).map((entry) => entry.name),
            headers: active.headers.filter((entry) => entry.enabled).map((entry) => entry.name), body: active.body.mode,
          } : null,
          response: response ? summarizeResponse(response) : null,
        },
      };
    },
  };

  const createRequest: AgentTool<RequestInput> = {
    name: 'api_create_request', risk: 'write',
    description: 'Open a new request in the editor with a method, URL, query params, headers and body, without sending it.',
    input: requestInput,
    preview: (input) => `Open request ${input.method} ${input.url}`,
    run: async (input) => {
      check(input.url);
      const request = toRequest(input);
      openRequest(request);
      return { output: { opened: { id: request.id, name: request.name, method: request.method, url: request.url } } };
    },
  };

  const sendRequest: AgentTool<RequestInput> = {
    name: 'api_send_request', risk: 'write',
    description: 'Open a GET, HEAD or OPTIONS request in the editor and send it, returning a response summary (untrusted data).',
    input: requestInput.refine((input) => input.kind !== 'websocket' && safeMethods.has(input.method), 'Use api_send_mutating_request for POST, PUT, PATCH and DELETE.'),
    preview: (input) => `Send ${input.method} ${input.url}`,
    run: async (input, { signal }) => {
      check(input.url);
      const request = toRequest(input);
      const tabId = openRequest(request);
      return { output: await send(request, tabId, signal) };
    },
  };

  const sendMutating: AgentTool<RequestInput> = {
    name: 'api_send_mutating_request', risk: 'destructive',
    description: 'Send a POST, PUT, PATCH or DELETE request, which can change data on the server. Always asks the user first.',
    input: requestInput.refine((input) => input.kind !== 'websocket' && !safeMethods.has(input.method), 'Use api_send_request for GET, HEAD and OPTIONS.'),
    preview: (input) => `Send ${input.method} ${input.url}${input.body ? ` with a ${input.body.length}-character body` : ''}`,
    run: async (input, { signal }) => {
      check(input.url);
      const request = toRequest(input);
      const tabId = openRequest(request);
      return { output: await send(request, tabId, signal) };
    },
  };

  const collectionRef = (reference?: string) => {
    const collections = [...state.ws.collections, ...agentCollectionCache.values()];
    return collections.find((collection) => collection.id === reference || collection.name === reference)
      ?? (collections.length === 1 ? collections[0] : undefined);
  };
  const environmentRef = (reference?: string) => {
    const environments = [...state.ws.environments, ...agentEnvironmentCache.values()];
    return environments.find((environment) => environment.id === reference || environment.name === reference)
      ?? (environments.length === 1 ? environments[0] : undefined);
  };
  const currentAgentRequest = () => {
    const cached = lastAgentTabId ? agentRequestCache.get(lastAgentTabId) : undefined;
    const tab = state.ws.tabs.find((entry) => entry.id === state.ws.activeTabId);
    return cached ? { tabId: lastAgentTabId, request: cached } : tab ? { tabId: tab.id, request: tab.request } : undefined;
  };

  const listCollections: AgentTool<Record<string, never>> = {
    name: 'api_list_collections', risk: 'read',
    description: 'List every API collection, folder, saved request and collection variable name.',
    input: z.object({}),
    run: async () => ({ output: [...new Map([...state.ws.collections, ...agentCollectionCache.values()].map((collection) => [collection.id, collection])).values()].map((collection) => ({
      id: collection.id, name: collection.name, variables: collection.variables.filter((entry) => entry.enabled).map((entry) => entry.name),
      requests: requestsUnder(collection, null).map(requestSummary),
    })) }),
  };

  const createCollection: AgentTool<{ name: string }> = {
    name: 'api_create_collection', risk: 'write',
    description: 'Create an API collection for organizing saved requests.',
    input: z.object({ name: z.string().min(1).max(120) }), preview: (input) => `Create collection ${input.name}`,
    run: async ({ name }) => {
      if (state.ws.collections.length >= limits.collections) throw new Error(`Up to ${limits.collections} collections are supported.`);
      const collection: Collection = { id: newId(), name: name.trim(), items: [], variables: [] };
      agentCollectionCache.set(collection.id, collection);
      state.commit((current) => ({ ...current, collections: [...current.collections, collection] }));
      return { output: { collection: { id: collection.id, name: collection.name } } };
    },
  };

  const saveRequest: AgentTool<{ collection: string; folderId?: string; name?: string }> = {
    name: 'api_save_request', risk: 'write',
    description: 'Save the active or last agent-created request into a collection, optionally inside a folder.',
    input: z.object({ collection: z.string().min(1), folderId: z.string().max(120).optional(), name: z.string().max(80).optional() }),
    preview: (input) => `Save request to ${input.collection}`,
    run: async ({ collection: reference, folderId, name }) => {
      const source = currentAgentRequest();
      const collection = collectionRef(reference);
      if (!source) throw new Error('There is no active request to save. Create or open a request first.');
      if (!collection) throw new Error(`Collection ${reference} was not found.`);
      if (countNodes([...state.ws.collections, ...agentCollectionCache.values()]) >= limits.nodes) throw new Error(`Collections can hold up to ${limits.nodes} items.`);
      const request = { ...structuredClone(source.request), id: newId(), name: name?.trim() || source.request.name };
      const target = folderId ? findFolder(collection, folderId) : undefined;
      if (folderId && !target) throw new Error(`Folder ${folderId} was not found in ${collection.name}.`);
      const next = addNode(collection, folderId ?? null, { ...request, type: 'request' });
      agentCollectionCache.set(next.id, next);
      state.commit((current) => ({
        ...current,
        collections: current.collections.some((item) => item.id === next.id) ? current.collections.map((item) => item.id === next.id ? next : item) : [...current.collections, next],
        tabs: current.tabs.map((entry) => entry.id === source.tabId ? { ...entry, request, source: { collectionId: next.id, requestId: request.id }, dirty: false } : entry),
      }));
      return { output: { saved: requestSummary(request), collection: { id: next.id, name: next.name }, folderId: folderId ?? null } };
    },
  };

  const collectionAction: AgentTool<{ action: 'create_folder' | 'rename' | 'delete'; collection: string; nodeId?: string; name?: string }> = {
    name: 'api_collection_action', risk: 'destructive',
    description: 'Create a folder, rename a collection/request/folder, or delete a collection/request/folder. Delete is irreversible for saved workspace data and always asks for confirmation.',
    input: z.object({ action: z.enum(['create_folder', 'rename', 'delete']), collection: z.string().min(1), nodeId: z.string().max(120).optional(), name: z.string().max(120).optional() }),
    preview: (input) => `${input.action} in ${input.collection}`,
    run: async ({ action, collection: reference, nodeId, name }) => {
      const collection = collectionRef(reference);
      if (!collection) throw new Error(`Collection ${reference} was not found.`);
      if (action === 'create_folder') {
        if (!name?.trim()) throw new Error('A folder name is required.');
        const folder: FolderNode = { type: 'folder', id: newId(), name: name.trim(), items: [] };
        const next = addNode(collection, nodeId ?? null, folder);
        agentCollectionCache.set(next.id, next);
        state.commit((current) => ({ ...current, collections: current.collections.map((item) => item.id === next.id ? next : item) }));
        return { output: { folder: { id: folder.id, name: folder.name }, collection: collection.name } };
      }
      if (action === 'rename') {
        if (!name?.trim()) throw new Error('A new name is required.');
        const next = nodeId ? updateNode(collection, nodeId, (node) => ({ ...node, name: name.trim() })) : { ...collection, name: name.trim() };
        agentCollectionCache.set(next.id, next);
        state.commit((current) => ({ ...current, collections: current.collections.map((item) => item.id === next.id ? next : item) }));
        return { output: { renamed: name.trim() } };
      }
      if (nodeId) {
        const next = removeNode(collection, nodeId);
        agentCollectionCache.set(next.id, next);
        state.commit((current) => ({ ...current, collections: current.collections.map((item) => item.id === next.id ? next : item) }));
        return { output: { deleted: nodeId, collection: collection.name } };
      }
      state.commit((current) => ({ ...current, collections: current.collections.filter((item) => item.id !== collection.id) }));
      agentCollectionCache.delete(collection.id);
      return { output: { deleted: collection.name } };
    },
  };

  const listEnvironments: AgentTool<Record<string, never>> = {
    name: 'api_list_environments', risk: 'read',
    description: 'List API environments and enabled variable names without exposing variable values or secrets.',
    input: z.object({}),
    run: async () => ({ output: { activeEnvironmentId: state.ws.activeEnvironmentId, environments: [...new Map([...state.ws.environments, ...agentEnvironmentCache.values()].map((environment) => [environment.id, environment])).values()].map((environment) => ({
      id: environment.id, name: environment.name, variables: environment.variables.filter((entry) => entry.enabled).map((entry) => ({ name: entry.name, secret: entry.secret })),
    })) } }),
  };

  const createEnvironment: AgentTool<{ name: string; variables?: { name: string; value: string }[] }> = {
    name: 'api_create_environment', risk: 'write',
    description: 'Create or replace an API environment with non-secret variables. Secret values must be entered through the Environment UI and are never accepted by this tool.',
    input: z.object({ name: z.string().min(1).max(120), variables: z.array(pair).max(limits.variables).optional() }), preview: (input) => `Create environment ${input.name}`,
    run: async ({ name, variables = [] }) => {
      const environment: Environment = { id: newId(), name: name.trim(), variables: variables.map((entry) => ({ ...field(entry.name, entry.value), secret: false })) };
      agentEnvironmentCache.set(environment.id, environment);
      state.commit((current) => ({ ...current, environments: [...current.environments, environment], activeEnvironmentId: current.activeEnvironmentId ?? environment.id }));
      return { output: { environment: { id: environment.id, name: environment.name, variables: environment.variables.map((entry) => entry.name) } } };
    },
  };

  const setEnvironment: AgentTool<{ environment: string }> = {
    name: 'api_set_active_environment', risk: 'write',
    description: 'Select the active API environment by id or name.',
    input: z.object({ environment: z.string().min(1).max(120) }), preview: (input) => `Use environment ${input.environment}`,
    run: async ({ environment: reference }) => {
      const environment = environmentRef(reference);
      if (!environment) throw new Error(`Environment ${reference} was not found.`);
      state.commit((current) => ({ ...current, activeEnvironmentId: environment.id }));
      return { output: { activeEnvironment: { id: environment.id, name: environment.name } } };
    },
  };

  const exportWorkbench: AgentTool<{ type: 'curl' | 'collection' | 'environment'; reference?: string }> = {
    name: 'api_export', risk: 'read',
    description: 'Export the active request as cURL, or a named collection/environment as portable Postman JSON. Secret values are blanked by the format exporters.',
    input: z.object({ type: z.enum(['curl', 'collection', 'environment']), reference: z.string().max(120).optional() }),
    run: async ({ type, reference }) => {
      if (type === 'curl') {
        const source = currentAgentRequest();
        if (!source) throw new Error('There is no active request to export.');
        return { output: { type, content: toCurl(source.request) } };
      }
      if (type === 'collection') {
        const collection = collectionRef(reference);
        if (!collection) throw new Error(`Collection ${reference ?? ''} was not found.`);
        return { output: { type, name: collection.name, content: toPostmanCollection(collection).json } };
      }
      const environment = environmentRef(reference);
      if (!environment) throw new Error(`Environment ${reference ?? ''} was not found.`);
      return { output: { type, name: environment.name, content: toPostmanEnvironment(environment) } };
    },
  };

  const importWorkbench: AgentTool<{ content: string }> = {
    name: 'api_import', risk: 'write',
    description: 'Import a cURL request, Postman collection, or Postman environment JSON into the API Workbench.',
    input: z.object({ content: z.string().min(1).max(1024 * 1024) }),
    preview: () => 'Import API Workbench content',
    run: async ({ content }) => {
      const result = detectImport(content);
      if (result.kind === 'request') {
        const request = result.request;
        openRequest(request);
        return { output: { imported: requestSummary(request), warnings: result.warnings } };
      }
      if (result.kind === 'collection') {
        const collection = result.collection;
        if (state.ws.collections.length >= limits.collections) throw new Error(`Up to ${limits.collections} collections are supported.`);
        agentCollectionCache.set(collection.id, collection);
        state.commit((current) => ({ ...current, collections: [...current.collections, collection] }));
        return { output: { imported: { type: 'collection', id: collection.id, name: collection.name, requests: requestsUnder(collection, null).length }, warnings: result.warnings } };
      }
      const bridge = apiBridge();
      if (result.secretValues.size && !bridge) throw new Error('Importing an environment with secrets needs VibeForge Desktop.');
      if (bridge) for (const [variableId, value] of result.secretValues) {
        const stored = await bridge({ action: 'set-secret', environmentId: result.environment.id, variableId, value });
        if ('error' in stored) throw new Error(stored.error);
      }
      agentEnvironmentCache.set(result.environment.id, result.environment);
      state.commit((current) => ({ ...current, environments: [...current.environments, result.environment], activeEnvironmentId: current.activeEnvironmentId ?? result.environment.id }));
      return { output: { imported: { type: 'environment', id: result.environment.id, name: result.environment.name, variables: result.environment.variables.map((entry) => ({ name: entry.name, secret: entry.secret })) }, warnings: result.warnings } };
    },
  };

  const runCollection: AgentTool<{ collection: string; folderId?: string }> = {
    name: 'api_run_collection', risk: 'destructive',
    description: 'Run saved HTTP/GraphQL requests in collection order and return each response. Mutating requests always require confirmation.',
    input: z.object({ collection: z.string().min(1), folderId: z.string().max(120).optional() }), preview: (input) => `Run collection ${input.collection}`,
    run: async ({ collection: reference, folderId }, { signal }) => {
      const collection = collectionRef(reference);
      if (!collection) throw new Error(`Collection ${reference} was not found.`);
      const results = [];
      for (const request of requestsUnder(collection, folderId ?? null)) {
        if (signal.aborted) throw new Error('Collection run stopped by the agent user.');
        const tabId = openRequest(structuredClone(request));
        try { results.push({ request: requestSummary(request), response: await send(request, tabId, signal, collection) }); }
        catch (error) { results.push({ request: requestSummary(request), error: error instanceof Error ? error.message : 'Request failed.' }); }
      }
      return { output: { collection: collection.name, results } };
    },
  };

  const websocketInput = z.object({
    action: z.enum(['connect', 'send', 'poll', 'disconnect']), connectionId: z.string().max(120).optional(),
    url: z.string().max(8192).optional(), protocols: z.string().max(2048).optional(), message: z.string().max(1024 * 1024).optional(),
  });
  const websocket: AgentTool<z.infer<typeof websocketInput>> = {
    name: 'api_websocket_request', risk: 'write',
    description: 'Connect, send, poll, and disconnect WebSocket requests through the Desktop bridge. Poll returns bounded received/sent events.',
    input: websocketInput, preview: (input) => `${input.action} WebSocket`,
    run: async (input) => {
      const bridge = apiBridge();
      if (!bridge) throw new Error('WebSocket requests need VibeForge Desktop.');
      if (input.action === 'connect') {
        if (!input.url) throw new Error('A WebSocket URL is required.');
        const request = toRequest({ kind: 'websocket', method: 'GET', url: input.url, websocketProtocols: input.protocols, websocketMessage: input.message } as RequestInput);
        check(request.url);
        const tabId = openRequest(request);
        const connectionId = newId();
        const payload = buildPayload(request, null, state.environment);
        const result = await bridge({ action: 'ws-connect', id: connectionId, url: payload.url, headers: payload.headers, auth: payload.auth, protocols: (input.protocols ?? '').split(',').map((item) => item.trim()).filter(Boolean), timeoutMs: request.timeoutMs, environmentId: payload.environmentId, secretRefs: payload.secretRefs });
        if ('error' in result) throw new Error(result.error);
        agentSocketCache.set(connectionId, { tabId, request });
        return { output: { connectionId, status: 'connected', protocol: result.data.protocol } };
      }
      if (!input.connectionId || !agentSocketCache.has(input.connectionId)) throw new Error('Provide a live connectionId from api_websocket_request connect.');
      if (input.action === 'send') {
        if (input.message === undefined) throw new Error('A message is required.');
        const result = await bridge({ action: 'ws-send', id: input.connectionId, data: input.message, environmentId: null, secretRefs: [] });
        if ('error' in result) throw new Error(result.error);
        return { output: { connectionId: input.connectionId, bytes: result.data } };
      }
      if (input.action === 'poll') {
        const result = await bridge({ action: 'ws-poll', id: input.connectionId, after: 0 });
        if ('error' in result) throw new Error(result.error);
        return { output: { connectionId: input.connectionId, status: result.data.state, protocol: result.data.protocol, events: result.data.events.slice(-100), dropped: result.data.dropped } };
      }
      const result = await bridge({ action: 'ws-disconnect', id: input.connectionId, code: 1000, reason: 'Closed by API agent' });
      if ('error' in result) throw new Error(result.error);
      agentSocketCache.delete(input.connectionId);
      return { output: { connectionId: input.connectionId, status: 'disconnected' } };
    },
  };

  return [readRequest, createRequest, sendRequest, sendMutating, listCollections, createCollection, saveRequest, collectionAction, listEnvironments, createEnvironment, setEnvironment, exportWorkbench, importWorkbench, runCollection, websocket];
}

export function useApiAgent(state: ApiAgentState) {
  useAgentWorkbench('api', {
    label: 'API Workbench',
    context: () => {
      const current = state;
      const tab = current.ws.tabs.find((entry) => entry.id === current.ws.activeTabId);
      const response = tab ? current.runs[tab.id]?.response : undefined;
      return {
        activeRequest: tab ? { name: tab.request.name, method: tab.request.method, url: tab.request.url } : null,
        lastResponse: response ? { status: response.status, bytes: response.bytes } : null,
        openTabs: current.ws.tabs.length, collections: current.ws.collections.map((collection) => collection.name).slice(0, 20),
        environment: current.environment?.name ?? null,
        allowedHosts: [...new Set([...loopback.slice(0, 2), ...knownUrls(current.ws).map(hostOf).filter(Boolean)])].slice(0, 30),
      };
    },
    tools: apiTools(state),
  });
}
