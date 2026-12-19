// Track C — API Workbench desktop service.
// Requests are sent from the main process; the renderer never receives a CORS bypass.
// The workbench state (collections, environments, history) is stored in the desktop profile,
// and secret environment values are stored separately, encrypted with the OS keychain when it is available.
const { makeSecretCipher } = require('./secret-cipher.cjs');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createBrotliDecompress, createGunzip, createInflate } = require('node:zlib');
const { performance } = require('node:perf_hooks');

const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const bodyModes = new Set(['none', 'json', 'text', 'form', 'multipart']);
const controls = /[\x00-\x1f\x7f]/;
const headerName = /^[a-zA-Z0-9!#$%&'*+.^_`|~-]{1,128}$/;
const requestId = /^[a-zA-Z0-9_-]{1,100}$/;
const variableName = /^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/;
const reservedHeaders = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'expect', 'te', 'trailer', 'keep-alive',
]);
const decompress = {
  gzip: createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};
const maxConcurrent = 8;
const maxStateBytes = 4 * 1024 * 1024;
const maxBodyBytes = 10 * 1024 * 1024;
const maxSecretBytes = 16 * 1024;
const mask = '••••••';

function effectivePort(url) {
  return url.port || (url.protocol === 'https:' ? '443' : '80');
}

function fields(value, kind) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 64) throw new Error(`Use at most 64 ${kind} fields.`);
  if (value.some((field) => !field || typeof field.enabled !== 'boolean'
    || typeof field.name !== 'string' || typeof field.value !== 'string')) {
    throw new Error(`Some ${kind} fields are invalid.`);
  }
  return value.filter(({ enabled }) => enabled);
}

/** Replace {{name}} placeholders whose name is a known secret; other placeholders stay as typed. */
function resolveSecrets(text, secrets) {
  if (typeof text !== 'string' || !secrets.size) return text;
  return text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]{0,63})\s*\}\}/g, (match, name) => secrets.has(name) ? secrets.get(name) : match);
}

function normalizeAuth(auth, resolve) {
  if (auth === undefined || auth === null || auth.type === 'none') return null;
  if (typeof auth !== 'object') throw new Error('Select a supported authorization type.');
  const text = (value, label) => {
    if (typeof value !== 'string' || value.length > 8192) throw new Error(`The ${label} is invalid.`);
    const resolved = resolve(value);
    if (controls.test(resolved)) throw new Error(`The ${label} contains control characters.`);
    return resolved;
  };
  if (auth.type === 'bearer') {
    const token = text(auth.token, 'bearer token');
    if (!token) throw new Error('Enter a bearer token or choose No auth.');
    return { header: ['Authorization', `Bearer ${token}`] };
  }
  if (auth.type === 'basic') {
    const username = text(auth.username, 'username');
    const password = text(auth.password ?? '', 'password');
    if (!username || username.includes(':')) throw new Error('Enter a basic auth username without a colon.');
    return { header: ['Authorization', `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`] };
  }
  if (auth.type === 'apikey') {
    const key = text(auth.key, 'API key name');
    const value = text(auth.value, 'API key value');
    if (!key || !value) throw new Error('Enter the API key name and value.');
    if (auth.in === 'query') return { query: [key, value] };
    if (!headerName.test(key)) throw new Error('The API key header name is invalid.');
    return { header: [key, value] };
  }
  throw new Error('Select a supported authorization type.');
}

function multipartBody(parts, resolve) {
  if (!Array.isArray(parts) || parts.length > 64) throw new Error('Use at most 64 multipart fields.');
  const boundary = `----VibeForgeBoundary${randomUUID().replace(/-/g, '')}`;
  const chunks = [];
  const quote = (value) => value.replace(/["\\\r\n]/g, '_');
  for (const part of parts) {
    if (!part || typeof part.name !== 'string' || typeof part.enabled !== 'boolean') throw new Error('Some multipart fields are invalid.');
    if (!part.enabled) continue;
    const name = resolve(part.name);
    if (!name.trim() || name.length > 256 || controls.test(name)) throw new Error('A multipart field name is invalid.');
    if (part.kind === 'file') {
      if (typeof part.dataBase64 !== 'string') throw new Error(`Choose a file for the multipart field “${name}”.`);
      const fileName = typeof part.fileName === 'string' && part.fileName ? part.fileName.slice(0, 255) : 'file';
      const type = typeof part.contentType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(part.contentType) ? part.contentType : 'application/octet-stream';
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(name)}"; filename="${quote(fileName)}"\r\nContent-Type: ${type}\r\n\r\n`));
      chunks.push(Buffer.from(part.dataBase64, 'base64'));
      chunks.push(Buffer.from('\r\n'));
    } else {
      if (typeof part.value !== 'string') throw new Error('A multipart field value is invalid.');
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(name)}"\r\n\r\n${resolve(part.value)}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

function prepareRequest(input, workspaceOrigin, secrets = new Map()) {
  if (typeof input.id !== 'string' || !requestId.test(input.id)) throw new Error('Invalid request ID.');
  if (!methods.has(input.method)) throw new Error('Select a supported HTTP method.');
  const resolve = (value) => resolveSecrets(value, secrets);
  if (typeof input.url !== 'string' || input.url.length > 8192) throw new Error('Enter an HTTP or HTTPS URL.');
  const rawUrl = resolve(input.url.trim());
  if (controls.test(rawUrl)) throw new Error('Enter an HTTP or HTTPS URL.');
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    const unresolved = rawUrl.match(/\{\{\s*([^}]+?)\s*\}\}/);
    throw new Error(unresolved ? `The URL uses an undefined variable {{${unresolved[1]}}}.` : 'Enter a complete HTTP or HTTPS URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use HTTP or HTTPS and enter credentials with Authorization instead of the URL.');
  }
  if (workspaceOrigin && effectivePort(url) === effectivePort(new URL(workspaceOrigin))) {
    throw new Error('The VibeForge workspace port is reserved.');
  }
  url.hash = '';
  for (const { name, value } of fields(input.query, 'query')) {
    const key = resolve(name);
    const resolved = resolve(value);
    if (!key.trim() || controls.test(key) || controls.test(resolved) || key.length > 256 || resolved.length > 8192) {
      throw new Error('Some enabled query fields are invalid.');
    }
    url.searchParams.append(key, resolved);
  }
  const auth = normalizeAuth(input.auth, resolve);
  if (auth?.query) url.searchParams.append(auth.query[0], auth.query[1]);
  if (url.href.length > 8192) throw new Error('The full URL exceeds 8 KiB.');

  const headers = ['Host', url.host, 'Connection', 'close'];
  const pushHeader = (name, value) => {
    const normalized = name.toLowerCase();
    if (!headerName.test(name) || reservedHeaders.has(normalized) || normalized.startsWith('proxy-')
      || normalized.startsWith('x-vibeforge-') || value.length > 8192 || controls.test(value)) {
      throw new Error(`The header “${name.slice(0, 64)}” is invalid or reserved by the HTTP transport.`);
    }
    try {
      http.validateHeaderValue(name, value);
    } catch {
      throw new Error(`The header “${name.slice(0, 64)}” contains an unsupported value.`);
    }
    headers.push(name, value);
  };
  for (const { name, value } of fields(input.headers, 'header')) pushHeader(resolve(name), resolve(value));
  const hasHeader = (wanted) => headers.some((entry, index) => index % 2 === 0 && entry.toLowerCase() === wanted);
  if (auth?.header && !hasHeader(auth.header[0].toLowerCase())) pushHeader(auth.header[0], auth.header[1]);
  if (Buffer.byteLength(headers.join('\n')) > 16 * 1024) throw new Error('Request headers exceed 16 KiB.');

  // The renderer sends `body` as { mode, raw, form, parts }; older callers send bodyType/body strings.
  const structured = input.body && typeof input.body === 'object';
  const mode = structured ? input.body.mode : input.bodyType;
  if (!bodyModes.has(mode ?? 'none')) throw new Error('Select a supported body type.');
  let body;
  let contentType;
  if (mode && mode !== 'none') {
    if (input.method === 'GET' || input.method === 'HEAD') throw new Error('GET and HEAD use no request body.');
    if (mode === 'json' || mode === 'text') {
      const raw = structured ? input.body.raw : input.body;
      if (typeof raw !== 'string' || Buffer.byteLength(raw) > 256 * 1024) throw new Error('The request body exceeds 256 KiB.');
      body = resolve(raw);
      if (mode === 'json') {
        try { JSON.parse(body); }
        catch { throw new Error('The request body is invalid JSON.'); }
      }
      contentType = mode === 'json' ? 'application/json' : 'text/plain; charset=utf-8';
    } else if (mode === 'form') {
      const form = new URLSearchParams();
      for (const { name, value } of fields(input.body.form, 'form')) form.append(resolve(name), resolve(value));
      body = form.toString();
      contentType = 'application/x-www-form-urlencoded';
    } else {
      ({ body, contentType } = multipartBody(input.body.parts, resolve));
    }
    const length = Buffer.byteLength(body);
    if (length > maxBodyBytes) throw new Error('The request body exceeds 10 MiB.');
    // Multipart needs its own boundary, so a typed multipart Content-Type is replaced.
    if (mode === 'multipart') {
      for (let index = headers.length - 2; index >= 4; index -= 2) {
        if (headers[index].toLowerCase() === 'content-type') headers.splice(index, 2);
      }
    }
    if (!hasHeader('content-type')) headers.push('Content-Type', contentType);
    headers.push('Content-Length', String(length));
  }
  let timeoutMs;
  if (input.timeoutMs !== undefined) {
    if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 100 || input.timeoutMs > 300000) {
      throw new Error('Set a timeout between 100 ms and 300 000 ms.');
    }
    timeoutMs = input.timeoutMs;
  }
  return { url, method: input.method, headers, body, timeoutMs };
}

// ---------- WebSocket ----------

const socketReservedHeaders = new Set([...reservedHeaders, 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol', 'sec-websocket-accept']);
const subprotocol = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
const maxSockets = 8;
const maxSocketEvents = 500;
const maxSocketPreview = 16 * 1024;
const maxSocketSend = 1024 * 1024;
const socketIdleMs = 60000;

/** Validate a WebSocket connection draft: ws/wss URL, headers, authorization, subprotocols and timeout. */
function prepareSocket(input, workspaceOrigin, secrets = new Map()) {
  if (typeof input.id !== 'string' || !requestId.test(input.id)) throw new Error('Invalid connection ID.');
  const resolve = (value) => resolveSecrets(value, secrets);
  if (typeof input.url !== 'string' || input.url.length > 8192) throw new Error('Enter a ws:// or wss:// URL.');
  const rawUrl = resolve(input.url.trim());
  if (controls.test(rawUrl)) throw new Error('Enter a ws:// or wss:// URL.');
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    const unresolved = rawUrl.match(/\{\{\s*([^}]+?)\s*\}\}/);
    throw new Error(unresolved ? `The URL uses an undefined variable {{${unresolved[1]}}}.` : 'Enter a complete ws:// or wss:// URL.');
  }
  if (!['ws:', 'wss:'].includes(url.protocol)) throw new Error('WebSocket URLs start with ws:// or wss://.');
  if (url.username || url.password) throw new Error('Enter credentials with Authorization instead of the URL.');
  if (workspaceOrigin) {
    const port = url.port || (url.protocol === 'wss:' ? '443' : '80');
    if (port === effectivePort(new URL(workspaceOrigin))) throw new Error('The VibeForge workspace port is reserved.');
  }
  url.hash = '';
  const auth = normalizeAuth(input.auth, resolve);
  if (auth?.query) url.searchParams.append(auth.query[0], auth.query[1]);
  if (url.href.length > 8192) throw new Error('The full URL exceeds 8 KiB.');
  const headers = {};
  const push = (name, value) => {
    const normalized = name.toLowerCase();
    if (!headerName.test(name) || socketReservedHeaders.has(normalized) || normalized.startsWith('proxy-')
      || normalized.startsWith('x-vibeforge-') || value.length > 8192 || controls.test(value)) {
      throw new Error(`The header “${name.slice(0, 64)}” is invalid or reserved by the WebSocket handshake.`);
    }
    try {
      http.validateHeaderValue(name, value);
    } catch {
      throw new Error(`The header “${name.slice(0, 64)}” contains an unsupported value.`);
    }
    headers[name] = value;
  };
  for (const { name, value } of fields(input.headers, 'header')) push(resolve(name), resolve(value));
  if (auth?.header && !Object.keys(headers).some((name) => name.toLowerCase() === auth.header[0].toLowerCase())) push(auth.header[0], auth.header[1]);
  if (Buffer.byteLength(JSON.stringify(headers)) > 16 * 1024) throw new Error('Request headers exceed 16 KiB.');
  const protocols = input.protocols === undefined ? [] : input.protocols;
  if (!Array.isArray(protocols) || protocols.length > 16 || protocols.some((item) => typeof item !== 'string' || !subprotocol.test(item))) {
    throw new Error('Subprotocols are tokens such as graphql-ws, separated by commas (at most 16).');
  }
  if (new Set(protocols).size !== protocols.length) throw new Error('Each subprotocol can be listed once.');
  let timeoutMs;
  if (input.timeoutMs !== undefined) {
    if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 100 || input.timeoutMs > 300000) {
      throw new Error('Set a timeout between 100 ms and 300 000 ms.');
    }
    timeoutMs = input.timeoutMs;
  }
  return { url, headers, protocols, timeoutMs };
}

function scrubber(secrets) {
  const values = [...secrets.values()].filter((value) => value.length >= 4).sort((a, b) => b.length - a.length);
  return (text) => values.reduce((current, value) => current.split(value).join(mask), text);
}

function openResponse({ url, method, headers, body }, signal) {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, { method, headers, signal, agent: false, maxHeaderSize: 32 * 1024 }, resolve);
    request.once('error', reject);
    request.end(body);
  });
}

async function captureResponse(response, maxBytes, canHaveBody) {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  const decoded = canHaveBody && Object.hasOwn(decompress, encoding);
  const source = decoded ? response.pipe(decompress[encoding]()) : response;
  const chunks = [];
  let bytes = 0;
  let truncated = false;
  try {
    if (decoded) response.on('error', (error) => source.destroy(error));
    for await (const chunk of source) {
      const remaining = maxBytes - bytes;
      chunks.push(chunk.subarray(0, remaining));
      bytes += Math.min(remaining, chunk.length);
      if (chunk.length > remaining) {
        truncated = true;
        break;
      }
    }
  } finally {
    if (source !== response) source.destroy();
    response.destroy();
  }
  const content = Buffer.concat(chunks, bytes);
  const mediaType = response.headers['content-type']?.toLowerCase() ?? '';
  const supportsText = !encoding || encoding === 'identity' || decoded;
  const text = supportsText && (mediaType.startsWith('text/') || /(?:json|xml|javascript|x-www-form-urlencoded)(?:[\s;]|$)/i.test(mediaType));
  const headers = [];
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    headers.push({ name: response.rawHeaders[index], value: response.rawHeaders[index + 1] });
  }
  return {
    status: response.statusCode,
    statusText: response.statusMessage,
    headers,
    preview: !bytes || text ? content.toString('utf8') : content.subarray(0, 128).toString('hex').match(/../g)?.join(' ') ?? '',
    binary: Boolean(bytes && !text),
    bytes,
    truncated,
  };
}

/** Remove secret values the server echoed back, so they never reach the renderer, history or evidence. */
function redact(result, secrets) {
  const values = [...secrets.values()].filter((value) => value.length >= 4).sort((a, b) => b.length - a.length);
  if (!values.length) return result;
  const scrub = (text) => values.reduce((current, value) => current.split(value).join(mask), text);
  const encoded = values.map((value) => Buffer.from(value).toString('base64')).filter((value) => value.length >= 4);
  const scrubAll = (text) => encoded.reduce((current, value) => current.split(value).join(mask), scrub(text));
  return {
    ...result,
    preview: result.binary ? result.preview : scrubAll(result.preview),
    headers: result.headers.map(({ name, value }) => ({ name, value: scrubAll(value) })),
  };
}

function readJson(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.length <= maxStateBytes ? text : null;
  } catch {
    return null;
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, text, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/**
 * Secret environment values. With OS encryption each value is encrypted before it reaches the disk;
 * without it values live only for the current app session and the UI says so.
 */
function makeSecretStore({ getUserData, safeStorage }) {
  const memory = new Map();
  const cipher = makeSecretCipher(safeStorage);
  const encrypted = () => Boolean(getUserData && cipher.available());
  const file = () => path.join(getUserData(), 'api-workbench', 'secrets.json');
  const key = (environmentId, variableId) => `${environmentId}:${variableId}`;
  let loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
    if (!encrypted()) return;
    try {
      const stored = JSON.parse(fs.readFileSync(file(), 'utf8'));
      for (const [entry, value] of Object.entries(stored)) {
        if (typeof value === 'string') memory.set(entry, cipher.decrypt(value));
      }
    } catch { /* No stored secrets yet, or they cannot be decrypted by this OS account. */ }
  }
  function flush() {
    if (!encrypted()) return;
    const stored = {};
    for (const [entry, value] of memory) stored[entry] = cipher.encrypt(value);
    writeAtomic(file(), JSON.stringify(stored));
  }
  return {
    mode: () => encrypted() ? 'encrypted' : 'session',
    list() {
      load();
      return [...memory.keys()];
    },
    set(environmentId, variableId, value) {
      load();
      if (value === null) memory.delete(key(environmentId, variableId));
      else memory.set(key(environmentId, variableId), value);
      flush();
    },
    resolve(environmentId, refs) {
      load();
      const values = new Map();
      for (const { name, id } of refs) {
        const value = memory.get(key(environmentId, id));
        if (value !== undefined) values.set(name, value);
      }
      return values;
    },
    removeEnvironment(environmentId) {
      load();
      for (const entry of [...memory.keys()]) if (entry.startsWith(`${environmentId}:`)) memory.delete(entry);
      flush();
    },
  };
}

function makeApiWorkbench({
  getWorkspaceOrigin = () => null, timeoutMs = 30000, maxResponseBytes = 1024 * 1024,
  getUserData, safeStorage, chooseSaveFile,
} = {}) {
  const active = new Map();
  const secrets = makeSecretStore({ getUserData, safeStorage });
  const stateFile = () => path.join(getUserData(), 'api-workbench', 'workspace.json');
  const sockets = new Map();
  const owners = new Set();
  let watchdog = null;

  // ----- WebSocket connections live here, in the main process; the renderer polls their bounded event log. -----
  function socketEvent(conn, direction, kind, data, extra = {}) {
    conn.seq++;
    conn.events.push({ seq: conn.seq, at: Date.now(), direction, kind, data, ...extra });
    if (conn.events.length > maxSocketEvents) {
      conn.dropped += conn.events.length - maxSocketEvents;
      conn.events.splice(0, conn.events.length - maxSocketEvents);
    }
  }

  function messagePreview(conn, data) {
    if (typeof data === 'string') {
      const bytes = Buffer.byteLength(data);
      const text = bytes > maxSocketPreview ? Buffer.from(data).subarray(0, maxSocketPreview).toString('utf8') : data;
      return { kind: 'text', data: conn.scrub(text), bytes, truncated: bytes > maxSocketPreview };
    }
    const buffer = Buffer.from(data instanceof ArrayBuffer ? data : data.buffer ?? []);
    return { kind: 'binary', data: buffer.subarray(0, 128).toString('hex').match(/../g)?.join(' ') ?? '', bytes: buffer.length, truncated: buffer.length > 128 };
  }

  // The WebSocket client accepts only 1000 and 3000-4999 from applications, so cleanup closes use 1000 with a reason.
  function closeSocket(conn, code, reason) {
    if (conn.state === 'closed' || !conn.ws) return;
    if (conn.state !== 'closing') socketEvent(conn, 'system', 'info', reason ? `Closing: ${reason}` : 'Closing');
    conn.state = 'closing';
    try {
      conn.ws.close(code, reason);
    } catch {
      try { conn.ws.close(); } catch { /* Already closing. */ }
    }
    // A peer that never answers the close handshake must not keep the record open.
    clearTimeout(conn.forceTimer);
    conn.forceTimer = setTimeout(() => finishSocket(conn, 1006, 'The peer did not complete the close handshake.', false), 5000);
    conn.forceTimer.unref?.();
  }

  function finishSocket(conn, code, reason, wasClean) {
    if (conn.state === 'closed') return;
    clearTimeout(conn.forceTimer);
    clearTimeout(conn.connectTimer);
    conn.state = 'closed';
    conn.closeCode = code;
    conn.closeReason = conn.scrub(reason ?? '');
    conn.wasClean = Boolean(wasClean);
    conn.closedAt = Date.now();
    socketEvent(conn, 'system', 'info', `Disconnected · code ${code}${conn.closeReason ? ` · ${conn.closeReason}` : ''}`);
    if (conn.ws) {
      conn.ws.onopen = conn.ws.onmessage = conn.ws.onerror = conn.ws.onclose = null;
      conn.ws = null;
    }
    conn.settle?.();
  }

  function startWatchdog() {
    if (watchdog) return;
    watchdog = setInterval(() => {
      const now = Date.now();
      for (const conn of sockets.values()) {
        if (conn.state === 'closed') { if (now - conn.closedAt > socketIdleMs) sockets.delete(conn.id); continue; }
        // A renderer that stopped polling (crashed or navigated away without cleanup) does not keep the socket alive.
        if (now - conn.lastPoll > socketIdleMs) closeSocket(conn, 1000, 'API Workbench is no longer open');
      }
      if (!sockets.size) { clearInterval(watchdog); watchdog = null; }
    }, 5000);
    watchdog.unref?.();
  }

  function watchOwner(owner) {
    if (!owner || typeof owner.id !== 'number' || owners.has(owner.id)) return;
    const ownerId = owner.id;
    owners.add(ownerId);
    const closeAll = (reason) => { for (const conn of sockets.values()) if (conn.ownerId === ownerId) closeSocket(conn, 1000, reason); };
    owner.once?.('destroyed', () => { owners.delete(ownerId); closeAll('The window closed'); });
    owner.on?.('did-start-navigation', (details, url, isInPlace, isMainFrame) => {
      const sameDocument = typeof details?.isSameDocument === 'boolean' ? details.isSameDocument : isInPlace;
      const mainFrame = typeof details?.isMainFrame === 'boolean' ? details.isMainFrame : isMainFrame;
      if (mainFrame && !sameDocument) closeAll('The page reloaded');
    });
  }

  function ownedSocket(input, owner) {
    if (typeof input.id !== 'string' || !requestId.test(input.id)) return null;
    const conn = sockets.get(input.id);
    if (!conn || (owner && typeof owner.id === 'number' && conn.ownerId !== owner.id)) return null;
    return conn;
  }

  async function connect(input, owner) {
    if (typeof WebSocket !== 'function') return { error: 'WebSocket connections need a newer VibeForge Desktop.' };
    if (typeof input.id === 'string' && sockets.has(input.id)) return { error: 'This connection is already open.' };
    if ([...sockets.values()].filter(({ state }) => state !== 'closed').length >= maxSockets) {
      return { error: `At most ${maxSockets} WebSocket connections can be open at once. Disconnect one first.` };
    }
    let draft;
    let values;
    try {
      values = secretRefs(input);
      draft = prepareSocket(input, getWorkspaceOrigin(), values);
    } catch (error) {
      return { error: error.message };
    }
    const scrub = scrubber(values);
    const conn = {
      id: input.id, ownerId: typeof owner?.id === 'number' ? owner.id : null, state: 'connecting', events: [], seq: 0, dropped: 0,
      closeCode: null, closeReason: '', wasClean: false, error: '', protocol: '', extensions: '', lastPoll: Date.now(), closedAt: 0, scrub, values,
    };
    sockets.set(conn.id, conn);
    watchOwner(owner);
    startWatchdog();
    socketEvent(conn, 'system', 'info', `Connecting to ${scrub(draft.url.href)}${draft.protocols.length ? ` · subprotocols ${draft.protocols.join(', ')}` : ''}`);
    try {
      conn.ws = new WebSocket(draft.url.href, { protocols: draft.protocols, headers: draft.headers });
    } catch {
      sockets.delete(conn.id);
      return { error: 'The WebSocket connection could not be started.' };
    }
    conn.ws.binaryType = 'arraybuffer';
    const limit = draft.timeoutMs ?? timeoutMs;
    return new Promise((resolve) => {
      let settled = false;
      const settle = (result) => { if (!settled) { settled = true; resolve(result); } };
      conn.settle = () => settle({ error: conn.error || `The connection closed with code ${conn.closeCode}${conn.closeReason ? `: ${conn.closeReason}` : ''}.` });
      conn.connectTimer = setTimeout(() => {
        if (conn.state !== 'connecting') return;
        conn.error = 'The WebSocket handshake failed: the server is unreachable or did not accept the upgrade.';
        socketEvent(conn, 'system', 'error', conn.error);
        // A rejected upgrade may leave Node's WebSocket in CONNECTING without
        // emitting close. Finish the record directly instead of leaving it in
        // `closing` for the force-close grace period.
        finishSocket(conn, 1006, '', false);
        settle({ error: conn.error });
      }, limit);
      conn.ws.onopen = () => {
        clearTimeout(conn.connectTimer);
        conn.state = 'open';
        conn.protocol = conn.ws.protocol ?? '';
        conn.extensions = conn.ws.extensions ?? '';
        socketEvent(conn, 'system', 'info', `Connected${conn.protocol ? ` · subprotocol ${conn.protocol}` : ''}`);
        settle({ data: { protocol: conn.protocol, extensions: conn.extensions } });
      };
      conn.ws.onmessage = (event) => {
        const preview = messagePreview(conn, event.data);
        socketEvent(conn, 'received', preview.kind, preview.data, { bytes: preview.bytes, truncated: preview.truncated });
      };
      conn.ws.onerror = (event) => {
        const handshake = conn.state === 'connecting';
        const detail = String(event?.error?.cause?.code ?? event?.error?.code ?? '');
        const message = detail === 'ECONNREFUSED' ? 'The target refused the connection.'
          : detail === 'ENOTFOUND' || detail === 'EAI_AGAIN' ? 'The target hostname could not be resolved.'
            : /CERT|SSL|TLS/i.test(detail) ? 'The server TLS certificate could not be verified.'
              : handshake ? 'The WebSocket handshake failed: the server is unreachable or did not accept the upgrade.'
                : 'The WebSocket connection failed.';
        if (!conn.error) conn.error = message;
        socketEvent(conn, 'system', 'error', message);
        // Node's WebSocket can emit `error` for an HTTP 400/403 handshake without
        // closing promptly. Resolve the connect request immediately so callers do
        // not wait for the watchdog timeout on a rejected upgrade.
        if (handshake) settle({ error: conn.error });
      };
      conn.ws.onclose = (event) => finishSocket(conn, event.code, event.reason, event.wasClean);
    });
  }

  function socketSend(input, owner) {
    const conn = ownedSocket(input, owner);
    if (!conn) return { error: 'This WebSocket connection is not open.' };
    if (conn.state !== 'open' || !conn.ws) return { error: 'Connect before sending messages.' };
    if (typeof input.data !== 'string') return { error: 'Enter a message to send.' };
    let extra;
    try {
      extra = input.secretRefs ? secretRefs(input) : new Map();
    } catch (error) {
      return { error: error.message };
    }
    const values = new Map([...conn.values, ...extra]);
    const text = resolveSecrets(input.data, values);
    if (Buffer.byteLength(text) > maxSocketSend) return { error: 'Messages are limited to 1 MiB.' };
    try {
      conn.ws.send(text);
    } catch {
      return { error: 'The message could not be sent.' };
    }
    const preview = messagePreview({ scrub: scrubber(values) }, text);
    socketEvent(conn, 'sent', 'text', preview.data, { bytes: preview.bytes, truncated: preview.truncated });
    return { data: conn.seq };
  }

  function socketPoll(input, owner) {
    const conn = ownedSocket(input, owner);
    if (!conn) return { error: 'This WebSocket connection is no longer available.' };
    conn.lastPoll = Date.now();
    const after = Number.isInteger(input.after) ? input.after : 0;
    const events = conn.events.filter(({ seq }) => seq > after);
    const result = {
      state: conn.state, protocol: conn.protocol, extensions: conn.extensions, error: conn.error,
      closeCode: conn.closeCode, closeReason: conn.closeReason, wasClean: conn.wasClean, seq: conn.seq, dropped: conn.dropped, events,
    };
    if (conn.state === 'closed') sockets.delete(conn.id);
    return { data: result };
  }

  function socketDisconnect(input, owner) {
    const conn = ownedSocket(input, owner);
    if (!conn) return { data: false };
    const code = input.code === undefined ? 1000 : input.code;
    if (!Number.isInteger(code) || (code !== 1000 && (code < 3000 || code > 4999))) return { error: 'Use close code 1000 or a code from 3000 to 4999.' };
    const reason = typeof input.reason === 'string' ? input.reason : '';
    if (Buffer.byteLength(reason) > 123 || controls.test(reason)) return { error: 'The close reason is limited to 123 bytes of text.' };
    closeSocket(conn, code, reason);
    return { data: true };
  }

  const dispose = () => {
    for (const run of active.values()) run.controller.abort();
    for (const conn of sockets.values()) closeSocket(conn, 1000, 'VibeForge is closing');
    clearInterval(watchdog);
    watchdog = null;
  };

  function secretRefs(input) {
    if (input.environmentId === undefined || input.environmentId === null) return new Map();
    if (typeof input.environmentId !== 'string' || !requestId.test(input.environmentId) || !Array.isArray(input.secretRefs)
      || input.secretRefs.length > 200) throw new Error('The active environment is invalid.');
    const refs = input.secretRefs.filter((ref) => ref && typeof ref.name === 'string' && variableName.test(ref.name)
      && typeof ref.id === 'string' && requestId.test(ref.id));
    return secrets.resolve(input.environmentId, refs);
  }

  async function send(input) {
    if (active.has(input.id)) return { error: 'This request is already in progress.' };
    if (active.size >= maxConcurrent) return { error: `At most ${maxConcurrent} requests can run at once. Cancel one before sending another.` };
    let draft;
    let values;
    try {
      values = secretRefs(input);
      draft = prepareRequest(input, getWorkspaceOrigin(), values);
    } catch (error) {
      return { error: error.message };
    }
    const controller = new AbortController();
    active.set(input.id, { controller });
    let timedOut = false;
    const limit = draft.timeoutMs ?? timeoutMs;
    const start = performance.now();
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, limit);
    try {
      const response = await openResponse(draft, controller.signal);
      const result = await captureResponse(response, maxResponseBytes, draft.method !== 'HEAD' && ![204, 304].includes(response.statusCode));
      return { data: redact({ ...result, durationMs: performance.now() - start }, values) };
    } catch (error) {
      if (timedOut) return { error: `The request timed out after ${limit} ms.` };
      if (controller.signal.aborted) return { error: 'The request was canceled.' };
      if (error.code === 'ECONNREFUSED') return { error: 'The target refused the connection.' };
      if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return { error: 'The target hostname could not be resolved.' };
      if (error.code === 'ECONNRESET') return { error: 'The server closed the connection before responding.' };
      if (/CERT|SSL|TLS/i.test(error.code ?? '')) return { error: 'The server TLS certificate could not be verified.' };
      return { error: 'The server connection or response could not be read.' };
    } finally {
      clearTimeout(timeout);
      active.delete(input.id);
    }
  }

  /** `owner` is the calling webContents: its WebSocket connections close when it reloads or is destroyed. */
  async function handle(input, owner) {
    if (!input || typeof input !== 'object') return { error: 'Unknown API Workbench action.' };
    switch (input.action) {
      case 'ws-connect':
        return connect(input, owner);
      case 'ws-send':
        return socketSend(input, owner);
      case 'ws-poll':
        return socketPoll(input, owner);
      case 'ws-disconnect':
        return socketDisconnect(input, owner);
      case 'cancel': {
        const run = active.get(input.id);
        if (!run) return { data: false };
        run.controller.abort();
        return { data: true };
      }
      case 'send':
        return send(input);
      case 'load-state': {
        if (!getUserData) return { error: 'API Workbench storage needs VibeForge Desktop.' };
        return { data: { state: readJson(stateFile()), secretStorage: secrets.mode(), secrets: secrets.list() } };
      }
      case 'save-state': {
        if (!getUserData) return { error: 'API Workbench storage needs VibeForge Desktop.' };
        if (typeof input.state !== 'string' || Buffer.byteLength(input.state) > maxStateBytes) return { error: 'The API Workbench data exceeds 4 MiB.' };
        try {
          JSON.parse(input.state);
          writeAtomic(stateFile(), input.state);
          return { data: true };
        } catch {
          return { error: 'The API Workbench data could not be saved.' };
        }
      }
      case 'set-secret': {
        if (typeof input.environmentId !== 'string' || !requestId.test(input.environmentId)
          || typeof input.variableId !== 'string' || !requestId.test(input.variableId)) return { error: 'The secret variable is invalid.' };
        if (input.value !== null && (typeof input.value !== 'string' || Buffer.byteLength(input.value) > maxSecretBytes)) {
          return { error: 'Secret values are limited to 16 KiB.' };
        }
        try {
          secrets.set(input.environmentId, input.variableId, input.value);
          return { data: secrets.mode() };
        } catch {
          return { error: 'The secret could not be stored.' };
        }
      }
      case 'remove-environment': {
        if (typeof input.environmentId !== 'string' || !requestId.test(input.environmentId)) return { error: 'The environment is invalid.' };
        try {
          secrets.removeEnvironment(input.environmentId);
          return { data: true };
        } catch {
          return { error: 'The environment secrets could not be removed.' };
        }
      }
      case 'export-file': {
        if (!chooseSaveFile) return { error: 'Saving files needs VibeForge Desktop.' };
        if (typeof input.content !== 'string' || Buffer.byteLength(input.content) > maxStateBytes) return { error: 'The export exceeds 4 MiB.' };
        const name = typeof input.defaultName === 'string' ? input.defaultName.replace(/[^\w. -]/g, '_').slice(0, 120) : 'export.json';
        try {
          const chosen = await chooseSaveFile(name || 'export.json');
          if (!chosen) return { data: null };
          writeAtomic(chosen, input.content);
          return { data: path.basename(chosen) };
        } catch {
          return { error: 'The export file could not be written.' };
        }
      }
      default:
        return { error: 'Unknown API Workbench action.' };
    }
  }

  return { handle, dispose, openSockets: () => [...sockets.values()].filter(({ state }) => state !== 'closed').length };
}

module.exports = { makeApiWorkbench, prepareRequest, prepareSocket };
