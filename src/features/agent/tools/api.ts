'use client';

import { z } from 'zod';
import type { Dispatch, SetStateAction } from 'react';
import { apiBridge, type ResponsePreview } from '@/features/api-workbench/client';
import type { RunState } from '@/features/api-workbench/ResponseViewer';
import {
  buildPayload, evaluateAssertions, field, limits, methods, newId, newRequest, walk,
  type ApiRequest, type Environment, type Workspace,
} from '@/lib/api-workbench-model';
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
  method: z.enum(methods).default('GET'),
  url: z.string().min(1).max(8192),
  params: z.array(pair).max(64).optional(),
  headers: z.array(pair).max(64).optional(),
  bodyType: z.enum(['none', 'json', 'text']).optional(),
  body: z.string().max(256 * 1024).optional(),
});
type RequestInput = z.infer<typeof requestInput>;
const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'];
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const secretHeader = /(?:authorization|token|secret|cookie|api[-_]?key)/i;

export function hostOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.hostname.toLowerCase() : undefined;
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

function apiTools(state: ApiAgentState): AgentTool[] {
  const activeTab = state.ws.tabs.find((tab) => tab.id === state.ws.activeTabId);
  const active = activeTab?.request;
  const response = activeTab ? state.runs[activeTab.id]?.response : undefined;
  const allowedHosts = () => new Set([...loopback, ...knownUrls(state.ws).map(hostOf).filter((host): host is string => Boolean(host))]);
  /** Open the request in a new editor tab, as New request does, and return the tab id. */
  const openRequest = (request: ApiRequest) => {
    if (state.ws.tabs.length >= limits.tabs) throw new Error(`Up to ${limits.tabs} requests can be open. Ask the user to close a tab.`);
    const id = newId();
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
      method: input.method, url: input.url.trim(),
      params: (input.params ?? []).map((entry) => field(entry.name, entry.value)),
      headers: (input.headers ?? []).map((entry) => field(entry.name, entry.value)),
      body: { mode, raw: mode === 'none' ? '' : input.body ?? '', form: [], parts: [] },
    });
  };
  async function send(request: ApiRequest, tabId: string, signal: AbortSignal) {
    const { unresolved, ...payload } = buildPayload(request, null, state.environment);
    if (unresolved.length) throw new Error(`Unknown variables: ${unresolved.join(', ')}. Choose an environment that defines them.`);
    check(payload.url);
    const bridge = apiBridge();
    if (!bridge) throw new Error('Sending requests needs VibeForge Desktop.');
    const id = newId();
    const record = (run: RunState) => {
      state.setRuns((current) => ({ ...current, [tabId]: run }));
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
    run: async () => ({
      output: {
        request: active ? {
          name: active.name, method: active.method, url: active.url, auth: active.auth.type,
          params: active.params.filter((entry) => entry.enabled).map((entry) => entry.name),
          headers: active.headers.filter((entry) => entry.enabled).map((entry) => entry.name), body: active.body.mode,
        } : null,
        response: response ? summarizeResponse(response) : null,
      },
    }),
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
    input: requestInput.refine((input) => safeMethods.has(input.method), 'Use api_send_mutating_request for POST, PUT, PATCH and DELETE.'),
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
    input: requestInput.refine((input) => !safeMethods.has(input.method), 'Use api_send_request for GET, HEAD and OPTIONS.'),
    preview: (input) => `Send ${input.method} ${input.url}${input.body ? ` with a ${input.body.length}-character body` : ''}`,
    run: async (input, { signal }) => {
      check(input.url);
      const request = toRequest(input);
      const tabId = openRequest(request);
      return { output: await send(request, tabId, signal) };
    },
  };

  return [readRequest, createRequest, sendRequest, sendMutating];
}

export function useApiAgent(state: ApiAgentState) {
  useAgentWorkbench('api', {
    label: 'API Workbench',
    context: () => {
      const tab = state.ws.tabs.find((entry) => entry.id === state.ws.activeTabId);
      const response = tab ? state.runs[tab.id]?.response : undefined;
      return {
        activeRequest: tab ? { name: tab.request.name, method: tab.request.method, url: tab.request.url } : null,
        lastResponse: response ? { status: response.status, bytes: response.bytes } : null,
        openTabs: state.ws.tabs.length, collections: state.ws.collections.map((collection) => collection.name).slice(0, 20),
        environment: state.environment?.name ?? null,
        allowedHosts: [...new Set([...loopback.slice(0, 2), ...knownUrls(state.ws).map(hostOf).filter(Boolean)])].slice(0, 30),
      };
    },
    tools: apiTools(state),
  });
}
