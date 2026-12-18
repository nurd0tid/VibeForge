'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Braces, Copy, Download, FileUp, History, Layers, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useDefaultLayout } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useUiStore } from '@/stores/ui.store';
import { apiBridge, type ResponsePreview, type SecretStorage } from '@/features/api-workbench/client';
import { collectionKey } from '@/features/api-workbench/collections';
import { CollectionTree, type TreeAction } from '@/features/api-workbench/CollectionTree';
import {
  ConfirmDialog, EnvironmentDialog, ExportDialog, ImportDialog, NameDialog, RunnerDialog, SaveRequestDialog, VariablesDialog, type RunRow,
} from '@/features/api-workbench/dialogs';
import { RequestEditor, requestBadge } from '@/features/api-workbench/RequestEditor';
import { ResponseViewer, type RunState } from '@/features/api-workbench/ResponseViewer';
import { maxSocketLog, WebSocketPanel, type SocketView } from '@/features/api-workbench/WebSocketPanel';
import type { SchemaState } from '@/features/api-workbench/GraphqlEditor';
import { introspectionQuery, parseSchema } from '@/features/api-workbench/graphql';
import { useApiAgent } from '@/features/agent/tools/api';
import { inputClass } from '@/features/api-workbench/fields';
import {
  addNode, buildPayload, cloneNode, countNodes, duplicateNode, emptyWorkspace, evaluateAssertions, findRequest, graphqlBody, limits, migrateLegacy, moveNode,
  newId, newRequest, parseProtocols, readWorkspace, removeNode, requestsUnder, resolveText, updateNode, variableScope, variablesIn, walk,
  type ApiRequest, type Collection, type Environment, type RequestNode, type Tab, type TreeNode, type Workspace,
} from '@/lib/api-workbench-model';
import { toCurl, toPostmanCollection, toPostmanEnvironment, type ImportResult } from '@/lib/api-workbench-formats';

const noEvents = () => () => {};
const bridgeReady = () => Boolean(apiBridge());
const never = () => false;

type Loaded = { workspace: Workspace; secretStorage: SecretStorage; secrets: Set<string>; notice: string };
type DialogState =
  | { kind: 'confirm'; title: string; description: string; action: string; run: () => void }
  | { kind: 'name'; title: string; label: string; initial: string; action: string; run: (name: string) => void }
  | { kind: 'save'; tabId: string }
  | { kind: 'import' }
  | { kind: 'export'; title: string; description: string; content: string; fileName: string | null }
  | { kind: 'variables'; collectionId: string }
  | { kind: 'environment'; environment: Environment }
  | { kind: 'runner'; collectionId: string; folderId: string | null; title: string };

const stripType = (node: RequestNode): ApiRequest => {
  const { type, ...request } = node;
  void type;
  return structuredClone(request);
};

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

function requestIdsUnder(node: TreeNode | Collection) {
  const ids = new Set<string>();
  if ('type' in node && node.type === 'request') ids.add(node.id);
  else walk('items' in node ? node.items : [], (child) => { if (child.type === 'request') ids.add(child.id); });
  return ids;
}

function Workbench({ initial }: { initial: Loaded }) {
  const [ws, setWs] = useState(initial.workspace);
  const [secrets, setSecrets] = useState(initial.secrets);
  const [secretStorage, setSecretStorage] = useState(initial.secretStorage);
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [files, setFiles] = useState<Map<string, File>>(new Map());
  const [fileError, setFileError] = useState('');
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [view, setView] = useState<'collections' | 'history' | 'environments'>('collections');
  const [notice, setNotice] = useState(initial.notice);
  const [saveError, setSaveError] = useState('');
  const [runRows, setRunRows] = useState<RunRow[]>([]);
  const [running, setRunning] = useState(false);
  const inflight = useRef(new Map<string, string>());
  const [schemas, setSchemas] = useState<Record<string, SchemaState>>({});
  const [sockets, setSockets] = useState<Record<string, SocketView>>({});
  /** Tab id -> connection id of every WebSocket that is not closed yet, for cleanup on tab close and unmount. */
  const liveSockets = useRef(new Map<string, string>());
  const pollSeq = useRef(new Map<string, number>());
  const polling = useRef(false);
  const stopRun = useRef(false);
  const firstSave = useRef(true);
  const columns = useDefaultLayout({ id: 'api-workbench-columns-v2', onlySaveAfterUserInteractions: true });
  const sections = useDefaultLayout({ id: 'api-workbench-sections-v2', onlySaveAfterUserInteractions: true });

  // Persist to the desktop profile shortly after each change, and flush a pending save when the page closes.
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (firstSave.current) { firstSave.current = false; return; }
    pending.current = JSON.stringify(ws);
    const timer = setTimeout(() => {
      const state = pending.current;
      pending.current = null;
      if (state) void apiBridge()?.({ action: 'save-state', state }).then((result) => {
        setSaveError('error' in result ? result.error : '');
      }, () => setSaveError('API Workbench data could not be saved.'));
    }, 250);
    return () => clearTimeout(timer);
  }, [ws]);
  useEffect(() => () => {
    if (pending.current) void apiBridge()?.({ action: 'save-state', state: pending.current }).catch(() => {});
  }, []);

  useEffect(() => {
    const current = inflight.current;
    const live = liveSockets.current;
    return () => {
      for (const id of current.values()) void apiBridge()?.({ action: 'cancel', id }).catch(() => {});
      // Leaving the workbench closes its WebSockets; the desktop also closes them if the page reloads or the window closes.
      for (const id of live.values()) void apiBridge()?.({ action: 'ws-disconnect', id, code: 1000, reason: 'API Workbench closed' }).catch(() => {});
      live.clear();
    };
  }, []);

  // Poll the desktop for WebSocket events while any connection is not closed.
  const liveKey = Object.entries(sockets).filter(([, socket]) => socket.status !== 'closed').map(([tabId, socket]) => `${tabId}:${socket.connId}`).join('|');
  useEffect(() => {
    if (!liveKey) return;
    const targets = liveKey.split('|').map((entry) => entry.split(':') as [string, string]);
    const timer = setInterval(() => {
      const bridge = apiBridge();
      if (!bridge || polling.current) return;
      polling.current = true;
      void Promise.all(targets.map(async ([tabId, connId]) => {
        const after = pollSeq.current.get(connId) ?? 0;
        const result = await bridge({ action: 'ws-poll', id: connId, after }).catch(() => ({ error: 'The desktop could not read this connection.' }));
        if ('error' in result) {
          liveSockets.current.delete(tabId);
          setSockets((current) => current[tabId]?.connId === connId && current[tabId].status !== 'closed'
            ? { ...current, [tabId]: { ...current[tabId], status: 'closed', error: current[tabId].error || result.error } } : current);
          return;
        }
        const poll = result.data;
        pollSeq.current.set(connId, poll.seq);
        if (poll.state === 'closed') { liveSockets.current.delete(tabId); pollSeq.current.delete(connId); }
        setSockets((current) => {
          const socket = current[tabId];
          if (!socket || socket.connId !== connId) return current;
          const events = poll.events.length ? [...socket.events, ...poll.events].slice(-maxSocketLog) : socket.events;
          return { ...current, [tabId]: {
            ...socket, events, status: poll.state, protocol: poll.protocol, error: poll.error || socket.error,
            closeCode: poll.closeCode, closeReason: poll.closeReason, wasClean: poll.wasClean, dropped: poll.dropped,
          } };
        });
      })).finally(() => { polling.current = false; });
    }, 250);
    return () => clearInterval(timer);
  }, [liveKey]);

  const commit = useCallback((change: (current: Workspace) => Workspace) => setWs(change), []);
  const tab = ws.tabs.find(({ id }) => id === ws.activeTabId) ?? null;
  const environment = ws.environments.find(({ id }) => id === ws.activeEnvironmentId) ?? null;
  useApiAgent({ ws, commit, runs, setRuns, environment }); // Track E: agent tools
  const collectionFor = useCallback((source: Tab['source'], collections: Collection[]) => source ? collections.find(({ id }) => id === source.collectionId) ?? null : null, []);
  const payloadPreview = useMemo(() => tab ? buildPayload(tab.request, collectionFor(tab.source, ws.collections), environment) : null, [tab, ws.collections, environment, collectionFor]);

  const say = (message: string) => setNotice(message);

  function openTab(request: ApiRequest, source: Tab['source'], dirty: boolean) {
    if (ws.tabs.length >= limits.tabs) { say(`Close a tab first; up to ${limits.tabs} requests can be open.`); return; }
    const id = newId();
    commit((current) => ({ ...current, tabs: [...current.tabs, { id, request, source, dirty }], activeTabId: id }));
  }

  function openSaved(collection: Collection, requestId: string) {
    const existing = ws.tabs.find((entry) => entry.source?.requestId === requestId);
    if (existing) { commit((current) => ({ ...current, activeTabId: existing.id })); return; }
    const found = findRequest([collection], requestId);
    if (found) openTab(stripType(found.request), { collectionId: collection.id, requestId }, false);
  }

  function closeTab(id: string, force = false) {
    const target = ws.tabs.find((entry) => entry.id === id);
    if (!target) return;
    if (target.dirty && !force) {
      setDialog({ kind: 'confirm', title: 'Discard unsaved changes?', description: `“${target.request.name}” has changes that are not saved to a collection.`, action: 'Discard', run: () => closeTab(id, true) });
      return;
    }
    const runId = inflight.current.get(id);
    if (runId) void apiBridge()?.({ action: 'cancel', id: runId }).catch(() => {});
    const socketId = liveSockets.current.get(id);
    if (socketId) {
      liveSockets.current.delete(id);
      void apiBridge()?.({ action: 'ws-disconnect', id: socketId, code: 1000, reason: 'Tab closed' }).catch(() => {});
    }
    setSockets((current) => { if (!(id in current)) return current; const next = { ...current }; delete next[id]; return next; });
    setSchemas((current) => { if (!(id in current)) return current; const next = { ...current }; delete next[id]; return next; });
    commit((current) => {
      const index = current.tabs.findIndex((entry) => entry.id === id);
      const tabs = current.tabs.filter((entry) => entry.id !== id);
      const activeTabId = current.activeTabId === id ? tabs[Math.min(index, tabs.length - 1)]?.id ?? null : current.activeTabId;
      return { ...current, tabs, activeTabId };
    });
  }

  function editRequest(request: ApiRequest) {
    if (!tab) return;
    commit((current) => ({ ...current, tabs: current.tabs.map((entry) => entry.id === tab.id ? { ...entry, request, dirty: true } : entry) }));
  }

  /** Send one request through the desktop process and evaluate its tests. */
  async function execute(request: ApiRequest, collection: Collection | null, key: string): Promise<{ response?: ResponsePreview; error: string; results: RunState['results'] }> {
    const bridge = apiBridge();
    if (!bridge) return { error: 'Sending requests needs VibeForge Desktop.', results: [] };
    if (request.kind === 'websocket') return { error: 'WebSocket requests are opened with Connect; the collection runner skips them.', results: [] };
    if (request.kind === 'graphql') {
      const problem = graphqlBody(request.graphql).error;
      if (problem) return { error: problem, results: [] };
    }
    const payload = buildPayload(request, collection, environment);
    const parts = [];
    for (const part of payload.body.parts) {
      if (payload.body.mode !== 'multipart' || part.kind !== 'file') { parts.push(part); continue; }
      const file = files.get(part.id);
      if (!file) return { error: `Choose the file for multipart field “${part.name}” before sending.`, results: [] };
      try { parts.push({ ...part, dataBase64: await readFile(file) }); }
      catch { return { error: `The file ${file.name} could not be read.`, results: [] }; }
    }
    const id = newId();
    inflight.current.set(key, id);
    try {
      const { unresolved, ...rest } = payload;
      void unresolved;
      const result = await bridge({ ...rest, body: { ...rest.body, parts }, action: 'send', id });
      if ('error' in result) return { error: result.error, results: [] };
      return { response: result.data, error: '', results: evaluateAssertions(request.tests, result.data) };
    } catch {
      return { error: 'The desktop could not send this request.', results: [] };
    } finally {
      if (inflight.current.get(key) === id) inflight.current.delete(key);
    }
  }

  async function send() {
    if (!tab || runs[tab.id]?.busy) return;
    const tabId = tab.id;
    const request = tab.request;
    setRuns((current) => ({ ...current, [tabId]: { busy: true, error: '', results: [] } }));
    const outcome = await execute(request, collectionFor(tab.source, ws.collections), tabId);
    setRuns((current) => ({ ...current, [tabId]: { busy: false, ...outcome } }));
    commit((current) => ({
      ...current,
      history: [{ id: newId(), at: Date.now(), status: outcome.response?.status ?? null, durationMs: outcome.response?.durationMs ?? null, error: outcome.error, request: structuredClone(request) },
        ...current.history].slice(0, limits.history),
    }));
  }

  function cancel() {
    if (!tab) return;
    const id = inflight.current.get(tab.id);
    if (id) void apiBridge()?.({ action: 'cancel', id }).catch(() => setRuns((current) => ({ ...current, [tab.id]: { busy: false, error: 'The desktop could not cancel this request.', results: [] } })));
  }

  /** Run the introspection query against the tab's URL, headers and auth, and keep the parsed schema for browsing. */
  async function fetchSchema() {
    if (!tab || schemas[tab.id]?.busy) return;
    const tabId = tab.id;
    const request: ApiRequest = { ...tab.request, tests: [], graphql: { query: introspectionQuery, variables: '', operationName: 'IntrospectionQuery' } };
    setSchemas((current) => ({ ...current, [tabId]: { busy: true, error: '', schema: current[tabId]?.schema ?? null, fetchedAt: current[tabId]?.fetchedAt ?? null } }));
    const outcome = await execute(request, collectionFor(tab.source, ws.collections), `${tabId}:schema`);
    let next: SchemaState;
    if (!outcome.response) next = { busy: false, error: outcome.error, schema: null, fetchedAt: null };
    else if (outcome.response.truncated) next = { busy: false, error: 'The schema is larger than 1 MB and was not read completely.', schema: null, fetchedAt: null };
    else {
      try { next = { busy: false, error: '', schema: parseSchema(outcome.response.preview), fetchedAt: Date.now() }; }
      catch (error) { next = { busy: false, error: `${error instanceof Error ? error.message : 'The schema could not be read.'} (HTTP ${outcome.response.status})`, schema: null, fetchedAt: null }; }
    }
    setSchemas((current) => ({ ...current, [tabId]: next }));
  }

  async function connectSocket() {
    const bridge = apiBridge();
    if (!tab || !bridge || liveSockets.current.has(tab.id)) return;
    const tabId = tab.id;
    const request = tab.request;
    const payload = buildPayload(request, collectionFor(tab.source, ws.collections), environment);
    const connId = newId();
    liveSockets.current.set(tabId, connId);
    pollSeq.current.set(connId, 0);
    setSockets((current) => ({ ...current, [tabId]: { connId, status: 'connecting', events: [], error: '', closeCode: null, closeReason: '', wasClean: false, protocol: '', dropped: 0 } }));
    const result = await bridge({
      action: 'ws-connect', id: connId, url: payload.url, headers: payload.headers, auth: payload.auth, protocols: parseProtocols(request.websocket.protocols),
      timeoutMs: request.timeoutMs, environmentId: payload.environmentId, secretRefs: payload.secretRefs,
    }).catch(() => ({ error: 'The desktop could not open this connection.' }));
    if ('error' in result) {
      // A failed connection is closed in the desktop (or never opened): read its final events once and stop polling.
      const final = await bridge({ action: 'ws-poll', id: connId, after: pollSeq.current.get(connId) ?? 0 }).catch(() => null);
      liveSockets.current.delete(tabId);
      pollSeq.current.delete(connId);
      setSockets((current) => {
        const socket = current[tabId];
        if (socket?.connId !== connId) return current;
        const poll = final && 'data' in final ? final.data : null;
        return { ...current, [tabId]: {
          ...socket, status: 'closed', error: result.error,
          events: poll?.events.length ? [...socket.events, ...poll.events].slice(-maxSocketLog) : socket.events,
          closeCode: poll?.closeCode ?? socket.closeCode, closeReason: poll?.closeReason ?? socket.closeReason, wasClean: poll?.wasClean ?? socket.wasClean,
        } };
      });
    }
    commit((current) => ({
      ...current,
      history: [{ id: newId(), at: Date.now(), status: 'error' in result ? null : 101, durationMs: null, error: 'error' in result ? result.error : '', request: structuredClone(request) },
        ...current.history].slice(0, limits.history),
    }));
  }

  function disconnectSocket() {
    if (!tab) return;
    const tabId = tab.id;
    const connId = liveSockets.current.get(tabId);
    if (!connId) return;
    setSockets((current) => current[tabId]?.connId === connId && current[tabId].status !== 'closed' ? { ...current, [tabId]: { ...current[tabId], status: 'closing' } } : current);
    void apiBridge()?.({ action: 'ws-disconnect', id: connId, code: 1000, reason: 'Closed by user' }).then((result) => {
      if ('error' in result) setSockets((current) => current[tabId]?.connId === connId ? { ...current, [tabId]: { ...current[tabId], error: result.error } } : current);
    }, () => {});
  }

  async function sendSocketMessage(message: string) {
    const bridge = apiBridge();
    if (!tab || !bridge) return;
    const tabId = tab.id;
    const connId = liveSockets.current.get(tabId);
    if (!connId) return;
    const scope = variableScope(collectionFor(tab.source, ws.collections), environment);
    const data = resolveText(message, scope);
    const secretNames = [...new Set(variablesIn(message).filter((name) => scope.secrets.has(name)))];
    const result = await bridge({
      action: 'ws-send', id: connId, data, environmentId: secretNames.length && environment ? environment.id : null,
      secretRefs: secretNames.map((name) => ({ name, id: scope.secrets.get(name)! })),
    }).catch(() => ({ error: 'The desktop could not send this message.' }));
    setSockets((current) => current[tabId]?.connId === connId ? { ...current, [tabId]: { ...current[tabId], error: 'error' in result ? result.error : '' } } : current);
  }

  function save(targetTab: Tab | null = tab) {
    if (!targetTab) return;
    const found = targetTab.source && findRequest(ws.collections, targetTab.source.requestId);
    if (!found) { setDialog({ kind: 'save', tabId: targetTab.id }); return; }
    const request = { ...targetTab.request, id: found.request.id };
    commit((current) => ({
      ...current,
      collections: current.collections.map((collection) => collection.id === found.collection.id ? updateNode(collection, request.id, () => ({ ...request, type: 'request' })) : collection),
      tabs: current.tabs.map((entry) => entry.id === targetTab.id ? { ...entry, request, dirty: false } : entry),
    }));
    say(`Saved “${request.name}”.`);
  }

  function createCollection(name: string, items: TreeNode[] = []) {
    const id = newId();
    commit((current) => ({ ...current, collections: [...current.collections, { id, name, items, variables: [] }] }));
    return id;
  }

  function saveAs(tabId: string, collectionId: string, folderId: string | null, name: string) {
    const target = ws.tabs.find((entry) => entry.id === tabId);
    if (!target) return;
    if (countNodes(ws.collections) >= limits.nodes) { say(`Collections can hold up to ${limits.nodes} items.`); return; }
    const request = { ...structuredClone(target.request), id: newId(), name };
    commit((current) => ({
      ...current,
      collections: current.collections.map((collection) => collection.id === collectionId ? addNode(collection, folderId, { ...request, type: 'request' }) : collection),
      tabs: current.tabs.map((entry) => entry.id === tabId ? { ...entry, request, source: { collectionId, requestId: request.id }, dirty: false } : entry),
    }));
    say(`Saved “${name}”.`);
  }

  function updateCollection(id: string, change: (collection: Collection) => Collection) {
    commit((current) => ({ ...current, collections: current.collections.map((collection) => collection.id === id ? change(collection) : collection) }));
  }

  function treeAction(collection: Collection, node: TreeNode | null, action: TreeAction) {
    const parentId = node?.type === 'folder' ? node.id : null;
    const target = node ?? collection;
    switch (action) {
      case 'add-request': {
        if (countNodes(ws.collections) >= limits.nodes) { say(`Collections can hold up to ${limits.nodes} items.`); return; }
        const request: RequestNode = { ...newRequest({ name: 'New request' }), type: 'request' };
        updateCollection(collection.id, (current) => addNode(current, parentId, request));
        openTab(stripType(request), { collectionId: collection.id, requestId: request.id }, false);
        return;
      }
      case 'add-folder':
        setDialog({ kind: 'name', title: 'New folder', label: 'Folder name', initial: 'New folder', action: 'Create folder', run: (name) => {
          if (countNodes(ws.collections) >= limits.nodes) { say(`Collections can hold up to ${limits.nodes} items.`); return; }
          updateCollection(collection.id, (current) => addNode(current, parentId, { type: 'folder', id: newId(), name, items: [] }));
        } });
        return;
      case 'run':
        setRunRows([]);
        setDialog({ kind: 'runner', collectionId: collection.id, folderId: parentId, title: target.name });
        return;
      case 'variables':
        setDialog({ kind: 'variables', collectionId: collection.id });
        return;
      case 'rename':
        setDialog({ kind: 'name', title: 'Rename', label: 'Name', initial: target.name, action: 'Rename', run: (name) => {
          if (!node) { updateCollection(collection.id, (current) => ({ ...current, name })); return; }
          updateCollection(collection.id, (current) => updateNode(current, node.id, (item) => ({ ...item, name })));
          if (node.type === 'request') commit((current) => ({ ...current, tabs: current.tabs.map((entry) => entry.source?.requestId === node.id ? { ...entry, request: { ...entry.request, name } } : entry) }));
        } });
        return;
      case 'duplicate': {
        const size = node ? requestIdsUnder(node).size + 1 : countNodes([collection]);
        if (countNodes(ws.collections) + size > limits.nodes) { say(`Collections can hold up to ${limits.nodes} items.`); return; }
        if (!node) {
          if (ws.collections.length >= limits.collections) { say(`Up to ${limits.collections} collections are supported.`); return; }
          createCollection(`${collection.name} copy`, collection.items.map((item) => cloneNode(item, false)));
          return;
        }
        updateCollection(collection.id, (current) => duplicateNode(current, node.id).collection);
        return;
      }
      case 'move-up':
      case 'move-down':
        if (node) updateCollection(collection.id, (current) => moveNode(current, node.id, action === 'move-up' ? -1 : 1));
        return;
      case 'export': {
        const { json, droppedCredentials } = toPostmanCollection(collection);
        setDialog({ kind: 'export', title: 'Export collection', fileName: `${collection.name.replace(/[^\w -]/g, '_')}.postman_collection.json`, content: json,
          description: `Postman Collection v2.1. Secret environment values are never included.${droppedCredentials ? ` ${droppedCredentials} literal credential${droppedCredentials === 1 ? ' was' : 's were'} left blank; use {{variables}} to keep them portable.` : ''}` });
        return;
      }
      case 'curl':
        if (node?.type === 'request') setDialog({ kind: 'export', title: 'cURL command', fileName: null, content: toCurl(node), description: 'Variables stay as {{name}} so secrets are never copied.' });
        return;
      case 'delete': {
        const ids = requestIdsUnder(target);
        setDialog({ kind: 'confirm', title: `Delete “${target.name}”?`, action: 'Delete',
          description: node?.type === 'request' ? 'This request is removed from the collection. Open tabs keep an unsaved copy.'
            : `This removes ${node ? 'the folder' : 'the collection'} and ${ids.size} request${ids.size === 1 ? '' : 's'} inside it. Open tabs keep unsaved copies.`,
          run: () => commit((current) => ({
            ...current,
            collections: node ? current.collections.map((item) => item.id === collection.id ? removeNode(item, node.id) : item) : current.collections.filter((item) => item.id !== collection.id),
            tabs: current.tabs.map((entry) => entry.source && (ids.has(entry.source.requestId) || (!node && entry.source.collectionId === collection.id)) ? { ...entry, source: null, dirty: true } : entry),
          })) });
        return;
      }
    }
  }

  async function saveEnvironment(next: Environment, changes: { variableId: string; value: string | null }[]) {
    const bridge = apiBridge();
    if (!bridge) return 'Environments need VibeForge Desktop.';
    const stored = new Set(secrets);
    for (const change of changes) {
      const result = await bridge({ action: 'set-secret', environmentId: next.id, variableId: change.variableId, value: change.value });
      if ('error' in result) return result.error;
      setSecretStorage(result.data);
      if (change.value === null) stored.delete(`${next.id}:${change.variableId}`); else stored.add(`${next.id}:${change.variableId}`);
    }
    setSecrets(stored);
    commit((current) => ({
      ...current,
      environments: current.environments.some(({ id }) => id === next.id) ? current.environments.map((item) => item.id === next.id ? next : item) : [...current.environments, next],
      activeEnvironmentId: current.activeEnvironmentId ?? next.id,
    }));
    return null;
  }

  async function importResult(result: ImportResult) {
    const warnings = result.warnings.length ? ` ${result.warnings.join(' ')}` : '';
    if (result.kind === 'request') {
      openTab(result.request, null, true);
      say(`Imported the cURL request into a new tab.${warnings}`);
      return;
    }
    if (result.kind === 'collection') {
      if (ws.collections.length >= limits.collections) { say(`Up to ${limits.collections} collections are supported.`); return; }
      if (countNodes(ws.collections) + countNodes([result.collection]) > limits.nodes) { say(`Collections can hold up to ${limits.nodes} items.`); return; }
      commit((current) => ({ ...current, collections: [...current.collections, result.collection] }));
      setView('collections');
      say(`Imported collection “${result.collection.name}” with ${requestIdsUnder(result.collection).size} requests.${warnings}`);
      return;
    }
    if (ws.environments.length >= limits.environments) { say(`Up to ${limits.environments} environments are supported.`); return; }
    const problem = await saveEnvironment(result.environment, [...result.secretValues].map(([variableId, value]) => ({ variableId, value })));
    if (problem) { say(problem); return; }
    setView('environments');
    say(`Imported environment “${result.environment.name}”.${result.secretValues.size ? ` ${result.secretValues.size} secret value${result.secretValues.size === 1 ? ' was' : 's were'} stored ${secretStorage === 'encrypted' ? 'encrypted on this device' : 'for this session only'}.` : ''}`);
  }

  async function runCollection(collectionId: string, folderId: string | null) {
    const collection = ws.collections.find(({ id }) => id === collectionId);
    if (!collection) return;
    const requests = requestsUnder(collection, folderId);
    stopRun.current = false;
    setRunning(true);
    setRunRows(requests.map((request) => ({ id: request.id, name: request.name, method: request.method, status: null, durationMs: null, error: '', passed: 0, failed: 0, state: 'queued' })));
    for (const request of requests) {
      if (stopRun.current) break;
      setRunRows((rows) => rows.map((row) => row.id === request.id ? { ...row, state: 'running' } : row));
      const outcome = await execute(stripType(request), collection, 'runner');
      const passed = outcome.results.filter((result) => result.passed).length;
      setRunRows((rows) => rows.map((row) => row.id === request.id ? {
        ...row, state: 'done', status: outcome.response?.status ?? null, durationMs: outcome.response?.durationMs ?? null,
        error: outcome.error, passed, failed: outcome.results.length - passed,
      } : row));
    }
    setRunning(false);
  }

  const busy = tab ? Boolean(runs[tab.id]?.busy) : false;
  const sourceName = (entry: Tab) => entry.source ? ws.collections.find(({ id }) => id === entry.source?.collectionId)?.name : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <Braces className="size-4 text-muted-foreground" />
        <h1 className="text-sm font-semibold">API Workbench</h1>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-muted-foreground">Environment
            <select className={`${inputClass} h-7 text-xs`} aria-label="Active environment" value={ws.activeEnvironmentId ?? ''}
              onChange={(event) => commit((current) => ({ ...current, activeEnvironmentId: event.target.value || null }))}>
              <option value="">No environment</option>
              {ws.environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: 'import' })}><FileUp className="size-3.5" /> Import</Button>
          <Button type="button" size="sm" onClick={() => openTab(newRequest(), null, false)}><Plus className="size-3.5" /> New request</Button>
        </div>
      </header>
      {(notice || saveError) && (
        <div className="flex items-start gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs" role={saveError ? 'alert' : 'status'} data-workbench-notice>
          <span className={`min-w-0 flex-1 ${saveError ? 'text-destructive' : ''}`}>{saveError || notice}</span>
          {notice && !saveError && <Button type="button" size="icon-xs" variant="ghost" aria-label="Dismiss message" onClick={() => setNotice('')}><X className="size-3" /></Button>}
        </div>
      )}
      <ResizablePanelGroup id="api-workbench-columns-v2" direction="horizontal" className="min-h-0 flex-1" defaultLayout={columns.defaultLayout} onLayoutChanged={columns.onLayoutChanged}>
        <ResizablePanel id="api-sidebar" defaultSize="24%" minSize="200px" maxSize="45%">
          <section aria-label="API library" className="flex size-full min-h-0 flex-col overflow-hidden">
            <div className="flex flex-wrap gap-1 border-b p-1.5" role="tablist" aria-label="Library views">
              {([['collections', 'Collections', Layers], ['environments', 'Environments', Braces], ['history', 'History', History]] as const).map(([key, label, Icon]) => (
                <Button key={key} type="button" role="tab" size="sm" variant={view === key ? 'secondary' : 'ghost'} aria-selected={view === key} onClick={() => setView(key)} className="min-w-0 max-w-full" title={label}>
                  <Icon className="size-3.5" /><span className="min-w-0 truncate">{label}</span>
                </Button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2">
              {view === 'collections' && (<>
                <Button type="button" size="sm" variant="outline" className="mb-2 w-full min-w-0" disabled={ws.collections.length >= limits.collections} title={ws.collections.length >= limits.collections ? `Up to ${limits.collections} collections` : undefined}
                  onClick={() => setDialog({ kind: 'name', title: 'New collection', label: 'Collection name', initial: 'My collection', action: 'Create collection', run: (name) => createCollection(name) })}>
                  <Plus className="size-3.5" /> <span className="min-w-0 truncate" title="New collection">New collection</span>
                </Button>
                {ws.collections.length === 0 ? <p className="p-1 text-xs text-muted-foreground">No collections yet. Create one, save a request, or import a Postman collection.</p>
                  : <CollectionTree collections={ws.collections} activeRequestId={tab?.source?.requestId ?? null} onOpen={openSaved} onAction={treeAction} />}
              </>)}
              {view === 'environments' && (<>
                <Button type="button" size="sm" variant="outline" className="mb-2 w-full" disabled={ws.environments.length >= limits.environments} title={ws.environments.length >= limits.environments ? `Up to ${limits.environments} environments` : undefined}
                  onClick={() => setDialog({ kind: 'environment', environment: { id: newId(), name: 'New environment', variables: [] } })}>
                  <Plus className="size-3.5" /> New environment
                </Button>
                {ws.environments.length === 0 && <p className="p-1 text-xs text-muted-foreground">Environments hold {'{{variables}}'} such as base URLs and tokens. Switch them from the header.</p>}
                <ul className="grid gap-1" aria-label="Environments">
                  {ws.environments.map((item) => (
                    <li key={item.id} className="flex items-center gap-1 rounded px-1 hover:bg-muted" data-environment={item.name}>
                      <label className="flex min-w-0 flex-1 items-center gap-2 py-1 text-sm">
                        <input type="radio" name="active-environment" checked={ws.activeEnvironmentId === item.id} aria-label={`Use ${item.name}`}
                          onChange={() => commit((current) => ({ ...current, activeEnvironmentId: item.id }))} />
                        <span className="truncate">{item.name}</span>
                        <span className="text-xs text-muted-foreground">{item.variables.length}</span>
                      </label>
                      <Button type="button" size="icon-xs" variant="ghost" aria-label={`Edit ${item.name}`} onClick={() => setDialog({ kind: 'environment', environment: item })}><Pencil className="size-3" /></Button>
                      <Button type="button" size="icon-xs" variant="ghost" aria-label={`Duplicate ${item.name}`} disabled={ws.environments.length >= limits.environments} title={ws.environments.length >= limits.environments ? `Up to ${limits.environments} environments` : `Duplicate ${item.name}`}
                        onClick={() => commit((current) => ({ ...current, environments: [...current.environments, { id: newId(), name: `${item.name} copy`, variables: item.variables.map((variable) => ({ ...variable, id: newId() })) }] }))}><Copy className="size-3" /></Button>
                      <Button type="button" size="icon-xs" variant="ghost" aria-label={`Export ${item.name}`}
                        onClick={() => setDialog({ kind: 'export', title: 'Export environment', content: toPostmanEnvironment(item), fileName: `${item.name.replace(/[^\w -]/g, '_')}.postman_environment.json`, description: 'Postman environment format. Secret values are exported empty.' })}><Download className="size-3" /></Button>
                      <Button type="button" size="icon-xs" variant="ghost" aria-label={`Delete ${item.name}`}
                        onClick={() => setDialog({ kind: 'confirm', title: `Delete “${item.name}”?`, description: 'The environment and its stored secret values are removed from this device.', action: 'Delete', run: () => {
                          void apiBridge()?.({ action: 'remove-environment', environmentId: item.id }).catch(() => {});
                          setSecrets((current) => new Set([...current].filter((key) => !key.startsWith(`${item.id}:`))));
                          commit((current) => ({ ...current, environments: current.environments.filter(({ id }) => id !== item.id), activeEnvironmentId: current.activeEnvironmentId === item.id ? null : current.activeEnvironmentId }));
                        } })}><Trash2 className="size-3" /></Button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">{secretStorage === 'encrypted' ? 'Secret values are encrypted with the OS keychain.' : 'No OS keychain encryption is available: secret values last until VibeForge closes.'}</p>
              </>)}
              {view === 'history' && (<>
                <Button type="button" size="sm" variant="outline" className="mb-2 w-full" disabled={!ws.history.length} title={ws.history.length ? undefined : 'There is no history yet'}
                  onClick={() => setDialog({ kind: 'confirm', title: 'Clear request history?', description: `${ws.history.length} history entries are removed.`, action: 'Clear history', run: () => commit((current) => ({ ...current, history: [] })) })}>
                  <Trash2 className="size-3.5" /> Clear history
                </Button>
                {ws.history.length === 0 && <p className="p-1 text-xs text-muted-foreground">Sent requests appear here, newest first.</p>}
                <ul className="grid gap-0.5" aria-label="Request history">
                  {ws.history.map((entry) => (
                    <li key={entry.id}>
                      <button type="button" data-history-entry className="grid w-full grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-muted"
                        onClick={() => openTab({ ...structuredClone(entry.request), id: newId() }, null, true)}>
                        <span className="font-mono text-[10px] font-semibold">{requestBadge(entry.request)}</span>
                        <span className="truncate font-mono" title={entry.request.url}>{entry.request.url}</span>
                        <span className={entry.error || (entry.status ?? 0) >= 400 ? 'text-destructive' : 'text-muted-foreground'}>{entry.error ? 'Error' : entry.status}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>)}
            </div>
          </section>
        </ResizablePanel>
        <ResizableHandle withHandle aria-label="Resize API library" />
        <ResizablePanel id="api-main" minSize="360px">
          <div className="flex size-full min-h-0 flex-col overflow-hidden">
            {/* The tabs scroll on their own; the + button stays outside, so a scrollbar never covers it or the close buttons. */}
            <div className="flex min-h-9 items-end gap-0.5 border-b px-1">
            <div className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pt-1 pb-1.5 [scrollbar-width:thin]" role="tablist" aria-label="Open requests">
              {ws.tabs.map((entry) => (
                <div key={entry.id} className={`group flex h-8 max-w-56 shrink-0 items-center gap-1 rounded-t border border-b-0 px-2 text-xs ${entry.id === ws.activeTabId ? 'bg-background' : 'bg-muted/40 text-muted-foreground'}`}>
                  <button type="button" role="tab" aria-selected={entry.id === ws.activeTabId} className="flex min-w-0 items-center gap-1.5" data-request-tab={entry.request.name}
                    title={sourceName(entry) ? `${sourceName(entry)} / ${entry.request.name}` : `${entry.request.name} (not saved)`}
                    onClick={() => commit((current) => ({ ...current, activeTabId: entry.id }))}>
                    <span className="font-mono text-[10px] font-semibold">{requestBadge(entry.request)}</span>
                    <span className="truncate">{entry.request.name}</span>
                    {sockets[entry.id]?.status === 'open' && <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-label="Connected" />}
                    {entry.dirty && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-label="Unsaved changes" />}
                    {runs[entry.id]?.busy && <span className="sr-only">Sending</span>}
                  </button>
                  <Button type="button" size="icon-xs" variant="ghost" aria-label={`Close ${entry.request.name}`} onClick={() => closeTab(entry.id)}><X className="size-3" /></Button>
                </div>
              ))}
            </div>
              <Button type="button" size="icon-sm" variant="ghost" className="mb-1 shrink-0" aria-label="Open a new request tab" onClick={() => openTab(newRequest(), null, false)}><Plus className="size-3.5" /></Button>
            </div>
            {!tab ? (
              <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="max-w-full text-sm text-muted-foreground">No request is open. API Workbench works without a project folder.</p>
                <div className="flex max-w-full flex-wrap justify-center gap-2">
                  <Button type="button" onClick={() => openTab(newRequest(), null, false)}><Plus className="size-3.5" /> New request</Button>
                  <Button type="button" variant="outline" onClick={() => setDialog({ kind: 'import' })}><FileUp className="size-3.5" /> Import cURL or Postman</Button>
                </div>
              </div>
            ) : (
              <ResizablePanelGroup id="api-workbench-sections-v2" direction="vertical" className="min-h-0 flex-1" defaultLayout={sections.defaultLayout} onLayoutChanged={sections.onLayoutChanged}>
                <ResizablePanel id="api-request-v2" defaultSize="55%" minSize="160px">
                  <div className="size-full overflow-auto p-3">
                    <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="truncate" data-request-location>{sourceName(tab) ? `${sourceName(tab)} / ${tab.request.name}` : `${tab.request.name} · not saved`}</span>
                      {tab.source && (
                        <Button type="button" size="icon-xs" variant="ghost" aria-label="Run this request's collection" title="Run collection"
                          onClick={() => { const collection = ws.collections.find(({ id }) => id === tab.source?.collectionId); if (collection) treeAction(collection, null, 'run'); }}><Play className="size-3" /></Button>
                      )}
                    </div>
                    <RequestEditor key={tab.id} request={tab.request} onChange={editRequest} files={files} busy={busy} fileError={fileError}
                      onFile={(partId, file, error) => {
                        setFileError(error ?? '');
                        setFiles((current) => { const next = new Map(current); if (file) next.set(partId, file); else next.delete(partId); return next; });
                      }}
                      onSend={() => void send()} onCancel={cancel} onSave={() => save()} saveLabel={tab.source ? 'Save' : 'Save as…'}
                      onCurl={() => setDialog({ kind: 'export', title: 'cURL command', fileName: null, content: toCurl(tab.request), description: 'Variables stay as {{name}} so secrets are never copied.' })}
                      unresolved={payloadPreview?.unresolved ?? []}
                      socket={sockets[tab.id]} onConnect={() => void connectSocket()} onDisconnect={disconnectSocket} onSendMessage={(message) => void sendSocketMessage(message)}
                      schema={schemas[tab.id]} onFetchSchema={() => void fetchSchema()} />
                  </div>
                </ResizablePanel>
                <ResizableHandle withHandle aria-label={tab.request.kind === 'websocket' ? 'Resize WebSocket messages' : 'Resize HTTP response'} />
                <ResizablePanel id="api-response-v2" minSize="120px">
                  {tab.request.kind === 'websocket'
                    ? <WebSocketPanel key={tab.id} state={sockets[tab.id]} onClear={() => setSockets((current) => current[tab.id] ? { ...current, [tab.id]: { ...current[tab.id], events: [] } } : current)} />
                    : <ResponseViewer key={tab.id} state={runs[tab.id]} onCancel={cancel} graphql={tab.request.kind === 'graphql'} />}
                </ResizablePanel>
              </ResizablePanelGroup>
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>

      {dialog?.kind === 'confirm' && <ConfirmDialog title={dialog.title} description={dialog.description} action={dialog.action} onConfirm={dialog.run} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'name' && <NameDialog title={dialog.title} label={dialog.label} initial={dialog.initial} action={dialog.action} onSubmit={dialog.run} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'save' && (
        <SaveRequestDialog collections={ws.collections} initialName={ws.tabs.find(({ id }) => id === dialog.tabId)?.request.name ?? 'Request'}
          onCreateCollection={(name) => createCollection(name)} onSave={(collectionId, folderId, name) => saveAs(dialog.tabId, collectionId, folderId, name)} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'import' && <ImportDialog onImport={(result) => void importResult(result)} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'export' && <ExportDialog title={dialog.title} description={dialog.description} content={dialog.content} fileName={dialog.fileName} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'variables' && (
        <VariablesDialog title={`${ws.collections.find(({ id }) => id === dialog.collectionId)?.name ?? 'Collection'} variables`}
          variables={ws.collections.find(({ id }) => id === dialog.collectionId)?.variables ?? []}
          onSave={(variables) => updateCollection(dialog.collectionId, (collection) => ({ ...collection, variables }))} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'environment' && (
        <EnvironmentDialog environment={dialog.environment} storedSecrets={secrets} secretStorage={secretStorage} onSave={saveEnvironment} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'runner' && (
        <RunnerDialog title={dialog.title} running={running}
          rows={runRows.length ? runRows : (() => {
            const collection = ws.collections.find(({ id }) => id === dialog.collectionId);
            return collection ? requestsUnder(collection, dialog.folderId).map((request) => ({ id: request.id, name: request.name, method: request.method, status: null, durationMs: null, error: '', passed: 0, failed: 0, state: 'queued' as const })) : [];
          })()}
          onRun={() => void runCollection(dialog.collectionId, dialog.folderId)}
          onStop={() => { stopRun.current = true; const id = inflight.current.get('runner'); if (id) void apiBridge()?.({ action: 'cancel', id }).catch(() => {}); }}
          onClose={() => { setDialog(null); setRunRows([]); }} />
      )}
    </div>
  );
}

function Loader({ project }: { project: string | null }) {
  // Only the project open when the workbench first loads is checked for old templates.
  const [legacyProject] = useState(project);
  const [loaded, setLoaded] = useState<Loaded | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    const bridge = apiBridge();
    if (!bridge) return;
    bridge({ action: 'load-state' }).then((result) => {
      if (!live) return;
      if ('error' in result) { setLoaded({ error: result.error }); return; }
      const workspace = result.data.state ? readWorkspace(result.data.state) : emptyWorkspace();
      let notice = '';
      // Earlier versions kept method/endpoint templates per project; bring them over once.
      if (legacyProject) {
        try {
          const marker = `vibeforge-api-legacy-migrated:${legacyProject}`;
          const legacy = localStorage.getItem(collectionKey(legacyProject));
          if (legacy && !localStorage.getItem(marker)) {
            const migrated = migrateLegacy(legacy).slice(0, Math.max(0, limits.collections - workspace.collections.length));
            workspace.collections.push(...migrated);
            localStorage.setItem(marker, '1');
            if (migrated.length) notice = `Moved ${migrated.length} project collection${migrated.length === 1 ? '' : 's'} into API Workbench.`;
          }
        } catch { /* Local storage is unavailable; nothing to migrate. */ }
      }
      setLoaded({ workspace, secretStorage: result.data.secretStorage, secrets: new Set(result.data.secrets), notice });
    }, () => { if (live) setLoaded({ error: 'API Workbench data could not be loaded.' }); });
    return () => { live = false; };
  }, [legacyProject]);
  if (!loaded) return <p role="status" className="p-4 text-sm text-muted-foreground">Loading API Workbench…</p>;
  if ('error' in loaded) return <p role="alert" className="p-4 text-sm text-destructive">{loaded.error}</p>;
  return <Workbench initial={loaded} />;
}

export default function ApiWorkbenchPage() {
  const desktop = useSyncExternalStore(noEvents, bridgeReady, never);
  const folder = useUiStore((state) => state.openedFolder);
  if (!desktop) return (
    <main className="p-4">
      <h1 className="text-sm font-semibold">API Workbench</h1>
      <p className="mt-2 text-sm text-muted-foreground">Open API Workbench in VibeForge Desktop. Requests are sent by the desktop app, not the browser.</p>
    </main>
  );
  // The workbench is independent of projects; the opened folder is used only to migrate its old templates once.
  return <Loader project={folder?.path ?? null} />;
}
