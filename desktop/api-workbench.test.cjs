const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { gzipSync } = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeApiWorkbench } = require('./api-workbench.cjs');

const defaultInput = { action: 'send', id: 'fixture', method: 'GET', bodyType: 'none', body: '', query: [], headers: [] };
const field = (name, value, enabled = true) => ({ name, value, enabled });

async function fixture(t, listener) {
  const server = createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function expectData(result) {
  assert.ok('data' in result, result.error);
  return result.data;
}

test('API workbench sends real methods, duplicate query fields and explicit JSON data', async (t) => {
  const calls = [];
  let resource;
  const url = await fixture(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const query = [...new URL(req.url, 'http://fixture').searchParams];
    calls.push({ method: req.method, query, headers: req.headers, body });
    if (req.method === 'POST' || req.method === 'PUT') resource = JSON.parse(body);
    if (req.method === 'PATCH') resource = { ...resource, ...JSON.parse(body) };
    if (req.method === 'DELETE') resource = undefined;
    if (req.method === 'HEAD' || req.method === 'OPTIONS') {
      res.writeHead(204, { allow: 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS' });
      res.end();
      return;
    }
    res.writeHead(resource ? 200 : 404, { 'content-type': 'application/json', 'x-fixture': 'roundtrip' });
    res.end(JSON.stringify(resource ?? { found: false }));
  });
  const api = makeApiWorkbench();
  const send = (input) => api.handle({ ...defaultInput, url: url + '/resource', ...input });

  assert.equal(expectData(await send()).status, 404);
  const created = expectData(await send({
    method: 'POST',
    bodyType: 'json',
    body: '{"label":"one","number":1}',
    query: [field('tag', 'a'), field('tag', 'b'), field('ignore', 'omitted', false)],
    headers: [field('X-Fixture', 'request'), field('X-Disabled', 'omitted', false)],
  }));
  assert.deepEqual(JSON.parse(created.preview), { label: 'one', number: 1 });
  assert.ok(created.durationMs >= 0 && Number.isFinite(created.durationMs));
  assert.ok(created.headers.some(({ name, value }) => name === 'x-fixture' && value === 'roundtrip'));
  assert.deepEqual(calls[1].query, [['tag', 'a'], ['tag', 'b']]);
  assert.equal(calls[1].headers['x-fixture'], 'request');
  assert.equal(calls[1].headers['x-disabled'], undefined);
  assert.equal(calls[1].headers['content-type'], 'application/json');
  assert.equal(calls[1].body, '{"label":"one","number":1}');
  await send({ method: 'PUT', bodyType: 'json', body: '{"label":"two","number":2}' });
  await send({ method: 'PATCH', bodyType: 'json', body: '{"number":3}' });
  assert.deepEqual(JSON.parse(expectData(await send()).preview), { label: 'two', number: 3 });
  assert.equal(expectData(await send({ method: 'HEAD' })).bytes, 0);
  assert.equal(expectData(await send({ method: 'OPTIONS' })).status, 204);
  await send({ method: 'DELETE' });
  assert.equal(expectData(await send()).status, 404);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'POST', 'PUT', 'PATCH', 'GET', 'HEAD', 'OPTIONS', 'DELETE', 'GET']);
});

test('response decoding is bounded, binary is safe and redirects remain visible', async (t) => {
  const paths = [];
  const url = await fixture(t, (req, res) => {
    paths.push(req.url);
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/unexpected' }).end();
    } else if (req.url === '/binary') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.from([255, 0, 170]));
    } else {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync('a'.repeat(4096)));
    }
  });
  const api = makeApiWorkbench({ maxResponseBytes: 32 });
  const request = (path) => api.handle({ ...defaultInput, url: url + path });
  const large = expectData(await request('/large'));
  assert.equal(large.bytes, 32);
  assert.equal(large.preview, 'a'.repeat(32));
  assert.equal(large.truncated, true);
  const binary = expectData(await request('/binary'));
  assert.equal(binary.binary, true);
  assert.equal(binary.preview, 'ff 00 aa');
  assert.equal(expectData(await request('/redirect')).status, 302);
  assert.deepEqual(paths, ['/large', '/binary', '/redirect']);
});

test('validation keeps invalid, credential-in-URL and desktop workspace requests local', async (t) => {
  let calls = 0;
  const url = await fixture(t, (_, res) => { calls++; res.end(); });
  const api = makeApiWorkbench();
  const input = { ...defaultInput, url };
  assert.match((await api.handle({ ...input, method: 'POST', bodyType: 'json', body: '{invalid}' })).error, /invalid JSON/);
  assert.match((await api.handle({ ...input, headers: [field('Host', 'elsewhere')] })).error, /reserved/);
  assert.match((await api.handle({ ...input, url: url.replace('http://', 'http://token@') })).error, /credentials/);
  assert.match((await makeApiWorkbench({ getWorkspaceOrigin: () => url }).handle(input)).error, /workspace port/);
  assert.equal(calls, 0);
});

test('cancel and timeout close the local request and release the worker', async (t) => {
  const arrivals = [];
  const settled = [];
  const url = await fixture(t, (req, res) => {
    if (req.url === '/ready') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ready');
    settled.push(once(res, 'close'));
    arrivals.shift()?.();
    res.writeHead(200, { 'content-type': 'text/plain' }).write('waiting');
  });
  const api = makeApiWorkbench({ timeoutMs: 1000 });
  const arrived = new Promise((resolve) => arrivals.push(resolve));
  const request = api.handle({ ...defaultInput, url });
  await arrived;
  assert.equal(expectData(await api.handle({ action: 'cancel', id: 'another' })), false);
  assert.match((await api.handle({ ...defaultInput, url })).error, /already in progress/);
  const other = await api.handle({ ...defaultInput, id: 'parallel', url: url + '/ready' });
  assert.equal(expectData(other).preview, 'ready');
  assert.equal(expectData(await api.handle({ action: 'cancel', id: 'fixture' })), true);
  assert.match((await request).error, /canceled/);
  await settled[0];
  const timeout = makeApiWorkbench({ timeoutMs: 50 });
  assert.match((await timeout.handle({ ...defaultInput, url })).error, /timed out/);
  assert.equal(expectData(await api.handle({ ...defaultInput, url: url + '/ready' })).preview, 'ready');
});

test('saved collection templates keep ordered requests while dropping invalid, duplicate and secret fields', async () => {
  const { collectionKey, readCollections, safeEndpoint } = await import('../src/features/api-workbench/collections.ts');
  const endpoint = 'https://example.test/path?credential=placeholder#section';
  assert.equal(safeEndpoint(endpoint, false), 'https://example.test');
  assert.equal(safeEndpoint(endpoint, true), 'https://example.test/path');
  assert.equal(safeEndpoint('https://username:password@example.test/path', true), null);
  assert.notEqual(collectionKey('/fixture/a'), collectionKey('/fixture/b'));
  const requests = Array.from({ length: 100 }, (_, index) => ({ id: `request-${index}`, name: `Request ${index}`, method: 'POST', endpoint }));
  const stored = JSON.stringify([{ id: 'collection', name: 'Fixture', requests: [
    { id: '', name: 'Invalid' }, { ...requests[0], headers: [{ name: 'Authorization', value: 'placeholder' }] },
    ...requests,
  ] }]);
  const [group] = readCollections(stored);
  assert.equal(group.name, 'Fixture');
  assert.deepEqual(group.requests, requests.map((item) => ({ ...item, endpoint: 'https://example.test/path' })));
});

// Track C additions: auth, form, multipart, secrets, timeouts and profile storage.
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`enc:${Buffer.from(value).toString('hex')}`),
  decryptString: (buffer) => Buffer.from(buffer.toString().slice(4), 'hex').toString(),
};

function echoServer(t) {
  const seen = [];
  return fixture(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    seen.push({ url: req.url, headers: req.headers, body });
    if (req.url.startsWith('/slow')) return setTimeout(() => res.end('late'), 2000);
    res.writeHead(200, { 'content-type': 'application/json', 'x-echo-auth': req.headers.authorization ?? '' });
    res.end(JSON.stringify({ url: req.url, authorization: req.headers.authorization ?? null, key: req.headers['x-api-key'] ?? null, body: body.toString('latin1') }));
  }).then((url) => ({ url, seen }));
}

test('auth options, url-encoded forms and multipart files are sent as typed', async (t) => {
  const { url, seen } = await echoServer(t);
  const api = makeApiWorkbench();
  const send = (input) => api.handle({ ...defaultInput, url: url + '/echo', ...input });
  expectData(await send({ auth: { type: 'bearer', token: 'fixture-token' } }));
  assert.equal(seen[0].headers.authorization, 'Bearer fixture-token');
  expectData(await send({ auth: { type: 'basic', username: 'demo', password: 'pass:word' } }));
  assert.equal(seen[1].headers.authorization, `Basic ${Buffer.from('demo:pass:word').toString('base64')}`);
  expectData(await send({ auth: { type: 'apikey', key: 'X-Api-Key', value: 'k1', in: 'header' } }));
  assert.equal(seen[2].headers['x-api-key'], 'k1');
  expectData(await send({ auth: { type: 'apikey', key: 'api_key', value: 'k 2', in: 'query' } }));
  assert.equal(seen[3].url, '/echo?api_key=k+2');
  expectData(await send({ method: 'POST', body: { mode: 'form', form: [field('user', 'ada lovelace'), field('skip', 'x', false), field('sym', 'a&b=c')] } }));
  assert.equal(seen[4].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(seen[4].body.toString(), 'user=ada+lovelace&sym=a%26b%3Dc');
  const file = Buffer.from([0, 1, 2, 255]);
  expectData(await send({ method: 'POST', headers: [field('Content-Type', 'multipart/form-data')], body: { mode: 'multipart', parts: [
    { name: 'title', value: 'Report', enabled: true, kind: 'text' },
    { name: 'file', value: '', enabled: true, kind: 'file', fileName: 'data.bin', contentType: 'application/octet-stream', dataBase64: file.toString('base64') },
    { name: 'off', value: 'x', enabled: false, kind: 'text' },
  ] } }));
  const boundary = seen[5].headers['content-type'].match(/boundary=(.+)$/)[1];
  const raw = seen[5].body.toString('latin1');
  assert.ok(raw.includes(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nReport\r\n`));
  assert.ok(raw.includes('filename="data.bin"'));
  assert.ok(seen[5].body.includes(file));
  assert.ok(!raw.includes('name="off"'));
  assert.match((await send({ method: 'POST', body: { mode: 'multipart', parts: [{ name: 'f', value: '', enabled: true, kind: 'file' }] } })).error, /Choose a file/);
  assert.match((await send({ auth: { type: 'bearer', token: '' } })).error, /bearer token/);
  assert.match((await send({ auth: { type: 'basic', username: 'a:b', password: '' } })).error, /colon/);
});

test('secret variables resolve only in the desktop process, persist encrypted and are redacted from responses', async (t) => {
  const { url, seen } = await echoServer(t);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-test-api-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const api = makeApiWorkbench({ getUserData: () => userData, safeStorage: fakeSafeStorage });
  assert.equal(expectData(await api.handle({ action: 'set-secret', environmentId: 'env1', variableId: 'var1', value: 'fixture-secret-123' })), 'encrypted');
  const stored = fs.readFileSync(path.join(userData, 'api-workbench', 'secrets.json'), 'utf8');
  assert.ok(!stored.includes('fixture-secret-123'));
  // A fresh service (as after an app restart) reads the encrypted value back.
  const restarted = makeApiWorkbench({ getUserData: () => userData, safeStorage: fakeSafeStorage });
  assert.deepEqual(expectData(await restarted.handle({ action: 'load-state' })).secrets, ['env1:var1']);
  const result = expectData(await restarted.handle({
    ...defaultInput, url: `${url}/echo?t={{token}}`, environmentId: 'env1', secretRefs: [{ name: 'token', id: 'var1' }],
    auth: { type: 'bearer', token: '{{token}}' },
  }));
  assert.equal(seen[0].headers.authorization, 'Bearer fixture-secret-123');
  assert.equal(seen[0].url, '/echo?t=fixture-secret-123');
  assert.ok(!result.preview.includes('fixture-secret-123'));
  assert.ok(result.preview.includes('••••••'));
  assert.ok(result.headers.every(({ value }) => !value.includes('fixture-secret-123')));
  // Unknown placeholders are reported for the URL and left as typed elsewhere.
  assert.match((await restarted.handle({ ...defaultInput, url: '{{missing}}/x' })).error, /undefined variable \{\{missing\}\}/);
  expectData(await restarted.handle({ action: 'remove-environment', environmentId: 'env1' }));
  assert.deepEqual(expectData(await restarted.handle({ action: 'load-state' })).secrets, []);
  // Without OS encryption secrets stay in memory only.
  const session = makeApiWorkbench({ getUserData: () => userData, safeStorage: { isEncryptionAvailable: () => false } });
  assert.equal(expectData(await session.handle({ action: 'set-secret', environmentId: 'env2', variableId: 'v', value: 'x' })), 'session');
});

test('workspace state saves atomically, export writes the chosen file, and per-request timeouts apply', async (t) => {
  const { url } = await echoServer(t);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-test-api-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const target = path.join(userData, 'exported.json');
  let chooser = async () => target;
  const api = makeApiWorkbench({ getUserData: () => userData, chooseSaveFile: (name) => chooser(name) });
  assert.equal(expectData(await api.handle({ action: 'load-state' })).state, null);
  expectData(await api.handle({ action: 'save-state', state: '{"version":2}' }));
  assert.equal(expectData(await api.handle({ action: 'load-state' })).state, '{"version":2}');
  assert.match((await api.handle({ action: 'save-state', state: '{bad' })).error, /could not be saved/);
  assert.equal(expectData(await api.handle({ action: 'export-file', defaultName: 'c.json', content: '{"a":1}' })), 'exported.json');
  assert.equal(fs.readFileSync(target, 'utf8'), '{"a":1}');
  chooser = async () => null;
  assert.equal(expectData(await api.handle({ action: 'export-file', defaultName: 'c.json', content: '{}' })), null);
  assert.match((await api.handle({ ...defaultInput, url: url + '/slow', timeoutMs: 150 })).error, /timed out after 150 ms/);
  assert.match((await api.handle({ ...defaultInput, url: `${url}/slow`, timeoutMs: 5 })).error, /timed out after 5 ms/);
});

// Track C: WebSocket connections in the desktop process and GraphQL requests, against local fixture servers.
const { EventEmitter } = require('node:events');
const { startGraphqlServer, startWebSocketEcho } = require('./api-test-fixtures.cjs');

/** Poll a connection until `done(state, events)` holds, collecting every event (polls after close remove the record). */
async function pollUntil(api, id, done, owner, timeout = 5000) {
  const events = [];
  let after = 0;
  let last;
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const result = await api.handle({ action: 'ws-poll', id, after }, owner);
    if ('error' in result) { if (last) return { state: last, events }; throw new Error(result.error); }
    last = result.data;
    after = last.seq;
    events.push(...last.events);
    if (done(last, events)) return { state: last, events };
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for connection ${id}: ${JSON.stringify(last)}`);
}
const received = (events) => events.filter(({ direction }) => direction === 'received').map(({ data }) => data);

test('WebSocket connects with headers, auth and a subprotocol, exchanges text and binary, and closes with a code', async (t) => {
  const server = await startWebSocketEcho();
  t.after(() => server.close());
  const api = makeApiWorkbench();
  t.after(() => api.dispose());
  const opened = expectData(await api.handle({
    action: 'ws-connect', id: 'socket1', url: `${server.url}/live?room=1`, protocols: ['other', 'vibeforge.echo.v1'],
    headers: [field('X-Fixture', 'hello'), field('X-Off', 'no', false)], auth: { type: 'bearer', token: 'fixture-token' },
  }));
  assert.equal(opened.protocol, 'vibeforge.echo.v1');
  assert.equal(server.handshakes[0].headers['x-fixture'], 'hello');
  assert.equal(server.handshakes[0].headers['x-off'], undefined);
  assert.equal(server.handshakes[0].headers.authorization, 'Bearer fixture-token');
  assert.equal(server.handshakes[0].headers['sec-websocket-protocol'], 'other, vibeforge.echo.v1');
  assert.match((await api.handle({ action: 'ws-connect', id: 'socket1', url: server.url })).error, /already open/);
  expectData(await api.handle({ action: 'ws-send', id: 'socket1', data: '{"type":"ping"}' }));
  expectData(await api.handle({ action: 'ws-send', id: 'socket1', data: 'binary' }));
  let { events } = await pollUntil(api, 'socket1', (_, all) => all.some(({ kind }) => kind === 'binary'));
  const welcome = JSON.parse(received(events)[0]);
  assert.deepEqual(welcome, { type: 'welcome', protocol: 'vibeforge.echo.v1', fixture: 'hello', path: '/live?room=1' });
  assert.ok(received(events).includes('{"type":"ping"}'));
  assert.equal(events.find(({ kind }) => kind === 'binary').data, '01 02 ff');
  assert.deepEqual(events.filter(({ direction }) => direction === 'sent').map(({ data }) => data), ['{"type":"ping"}', 'binary']);
  assert.ok(events.every(({ at, seq }) => at > 0 && seq > 0));
  assert.deepEqual(server.received.filter(({ type }) => type === 'text').map(({ text }) => text), ['{"type":"ping"}', 'binary']);
  assert.match((await api.handle({ action: 'ws-disconnect', id: 'socket1', code: 1001 })).error, /close code/);
  expectData(await api.handle({ action: 'ws-disconnect', id: 'socket1', code: 4001, reason: 'done here' }));
  const closed = await pollUntil(api, 'socket1', (state) => state.state === 'closed');
  assert.equal(closed.state.closeCode, 4001);
  assert.equal(server.received.at(-1).code, 4001);
  assert.equal(server.received.at(-1).reason, 'done here');
  assert.match((await api.handle({ action: 'ws-send', id: 'socket1', data: 'late' })).error, /not open/);
  assert.equal(api.openSockets(), 0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(server.openCount(), 0);
});

test('WebSocket server close, rejected handshakes, refused ports and invalid drafts are reported', async (t) => {
  const server = await startWebSocketEcho();
  t.after(() => server.close());
  const api = makeApiWorkbench({ timeoutMs: 2000 });
  t.after(() => api.dispose());
  expectData(await api.handle({ action: 'ws-connect', id: 'remote-close', url: server.url }));
  expectData(await api.handle({ action: 'ws-send', id: 'remote-close', data: 'close' }));
  const { state } = await pollUntil(api, 'remote-close', (current) => current.state === 'closed');
  assert.deepEqual([state.closeCode, state.closeReason, state.wasClean], [4000, 'fixture closing', true]);
  const rejected = await api.handle({ action: 'ws-connect', id: 'rejected', url: `${server.url}/reject` });
  assert.match(rejected.error, /handshake failed/);
  const rejectedState = await pollUntil(api, 'rejected', (current) => current.state === 'closed');
  assert.equal(rejectedState.state.closeCode, 1006);
  assert.ok(rejectedState.events.some(({ kind }) => kind === 'error'));
  assert.match((await api.handle({ action: 'ws-connect', id: 'refused', url: 'ws://127.0.0.1:1/' })).error, /refused|handshake failed/);
  const invalid = (input) => api.handle({ action: 'ws-connect', id: 'invalid', url: server.url, ...input });
  assert.match((await invalid({ url: server.url.replace('ws://', 'http://') })).error, /ws:\/\/ or wss:\/\//);
  assert.match((await invalid({ url: server.url.replace('ws://', 'ws://user:pass@') })).error, /credentials/);
  assert.match((await invalid({ headers: [field('Sec-WebSocket-Key', 'x')] })).error, /reserved/);
  assert.match((await invalid({ protocols: ['bad protocol'] })).error, /Subprotocols/);
  assert.match((await invalid({ protocols: ['a', 'a'] })).error, /once/);
  assert.match((await makeApiWorkbench({ getWorkspaceOrigin: () => `http://${server.url.slice(5)}` }).handle({ action: 'ws-connect', id: 'reserved', url: server.url })).error, /workspace port/);
  assert.equal(server.handshakes.filter(({ url }) => url !== '/reject').length, 1);
});

test('WebSocket logs retain all events, secrets are redacted, and connections close with their window or the app', async (t) => {
  const server = await startWebSocketEcho();
  t.after(() => server.close());
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeforge-test-api-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const api = makeApiWorkbench({ getUserData: () => userData, safeStorage: fakeSafeStorage });
  expectData(await api.handle({ action: 'set-secret', environmentId: 'env1', variableId: 'var1', value: 'socket-secret-456' }));
  const owner = Object.assign(new EventEmitter(), { id: 7 });
  const other = Object.assign(new EventEmitter(), { id: 8 });
  expectData(await api.handle({
    action: 'ws-connect', id: 'secret', url: server.url, headers: [field('X-Fixture', '{{token}}')],
    environmentId: 'env1', secretRefs: [{ name: 'token', id: 'var1' }],
  }, owner));
  assert.equal(server.handshakes[0].headers['x-fixture'], 'socket-secret-456');
  assert.match((await api.handle({ action: 'ws-poll', id: 'secret', after: 0 }, other)).error, /no longer available/);
  expectData(await api.handle({ action: 'ws-send', id: 'secret', data: 'echo {{token}}', environmentId: 'env1', secretRefs: [{ name: 'token', id: 'var1' }] }, owner));
  const early = await pollUntil(api, 'secret', (_, all) => received(all).length >= 2, owner);
  assert.ok(received(early.events).some((data) => data === 'echo ••••••'), JSON.stringify(early.events));
  assert.ok(JSON.parse(received(early.events)[0]).fixture === '••••••');
  for (let index = 0; index < 600; index++) expectData(await api.handle({ action: 'ws-send', id: 'secret', data: `m${index}` }, owner));
  const { state, events } = await pollUntil(api, 'secret', (_, all) => received(all).includes('m599'), owner);
  assert.ok(state.events.length >= 600 && state.dropped === 0, `log kept ${state.events.length}, dropped ${state.dropped}`);
  const all = JSON.stringify([...early.events, ...events]);
  assert.ok(!all.includes('socket-secret-456'), 'secret leaked into the event log');
  assert.ok(server.received.some(({ text }) => text === 'echo socket-secret-456'));
  // An in-page navigation keeps the connection; a reload or a destroyed window closes it.
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(api.openSockets(), 1);
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  await pollUntil(api, 'secret', (current) => current.state === 'closed', owner);
  expectData(await api.handle({ action: 'ws-connect', id: 'window', url: server.url }, owner));
  owner.emit('destroyed');
  const windowClosed = await pollUntil(api, 'window', (current) => current.state === 'closed', owner);
  assert.equal(windowClosed.state.closeCode, 1000);
  assert.equal(server.received.at(-1).reason, 'The window closed');
  expectData(await api.handle({ action: 'ws-connect', id: 'app', url: server.url }));
  api.dispose();
  await pollUntil(api, 'app', (current) => current.state === 'closed');
  assert.equal(api.openSockets(), 0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(server.openCount(), 0);
});

test('GraphQL requests post query, variables and operation name; introspection parses and errors are extracted', async (t) => {
  const model = await import('../src/lib/api-workbench-model.ts');
  const { graphqlErrors, introspectionQuery, parseSchema } = await import('../src/features/api-workbench/graphql.ts');
  const server = await startGraphqlServer();
  t.after(() => server.close());
  const api = makeApiWorkbench();
  const request = model.newRequest({ kind: 'graphql', method: 'GET', url: server.url,
    graphql: { query: 'query User($id: ID!) { user(id: $id) { id name } }', variables: '{ "id": "{{userId}}" }', operationName: 'User' } });
  const environment = { id: 'env', name: 'Env', variables: [{ id: 'v', name: 'userId', value: '1', enabled: true, secret: false }] };
  const { unresolved, ...payload } = model.buildPayload(request, null, environment);
  assert.deepEqual(unresolved, []);
  assert.equal(payload.method, 'POST');
  const ok = expectData(await api.handle({ ...payload, action: 'send', id: 'gql1' }));
  assert.deepEqual(JSON.parse(ok.preview), { data: { user: { id: '1', name: 'Ada', role: 'ADMIN' } } });
  assert.deepEqual(server.calls[0].body, { query: request.graphql.query, variables: { id: '1' }, operationName: 'User' });
  assert.equal(server.calls[0].headers['content-type'], 'application/json');
  assert.deepEqual(graphqlErrors(ok.preview), []);
  const failing = model.newRequest({ kind: 'graphql', url: server.url, graphql: { query: '{ boom }', variables: '', operationName: '' } });
  const { unresolved: none, ...errorPayload } = model.buildPayload(failing, null, null);
  void none;
  const failed = expectData(await api.handle({ ...errorPayload, action: 'send', id: 'gql2' }));
  assert.equal(failed.status, 200);
  assert.deepEqual(graphqlErrors(failed.preview), [{ message: 'Cannot query field "boom" on type "Query".', path: '', locations: '1:3' }]);
  assert.equal(server.calls[1].body.variables, null);
  const introspection = model.newRequest({ kind: 'graphql', url: server.url, graphql: { query: introspectionQuery, variables: '', operationName: 'IntrospectionQuery' } });
  const { unresolved: unused, ...schemaPayload } = model.buildPayload(introspection, null, null);
  void unused;
  const schema = parseSchema(expectData(await api.handle({ ...schemaPayload, action: 'send', id: 'gql3' })).preview);
  assert.deepEqual(schema.types.slice(0, 2).map(({ name }) => name), ['Query', 'Mutation']);
  assert.equal(schema.types.at(-1).name, '__Schema');
  const user = schema.types.find(({ name }) => name === 'Query').fields.find(({ name }) => name === 'user');
  assert.deepEqual([user.type, user.args], ['User', [{ name: 'id', type: 'ID!' }]]);
  assert.equal(schema.types.find(({ name }) => name === 'Query').fields[1].type, '[User!]!');
  assert.deepEqual(schema.types.find(({ name }) => name === 'Role').values, ['ADMIN', 'MEMBER']);
  assert.throws(() => parseSchema('{"errors":[{"message":"introspection disabled"}]}'), /introspection disabled/);
  assert.match(model.graphqlBody({ query: '{ a }', variables: '{bad', operationName: '' }).error, /not valid JSON/);
  assert.match(model.graphqlBody({ query: '{ a }', variables: '[1]', operationName: '' }).error, /JSON object/);
  assert.match(model.graphqlBody({ query: ' ', variables: '', operationName: '' }).error, /Enter a GraphQL query/);
});

test('GraphQL and WebSocket requests survive storage and Postman round trips; older requests stay HTTP', async () => {
  const model = await import('../src/lib/api-workbench-model.ts');
  const formats = await import('../src/lib/api-workbench-formats.ts');
  const legacy = model.readRequest({ id: 'old', name: 'Old', method: 'PUT', url: 'https://example.test/x' });
  assert.equal(legacy.kind, 'http');
  assert.deepEqual(legacy.graphql, model.emptyGraphql());
  const graphql = { ...model.newRequest({ name: 'Users', kind: 'graphql', url: '{{baseUrl}}/graphql',
    graphql: { query: 'query Users { users { id } }', variables: '{"first": 2}', operationName: 'Users' } }), type: 'request' };
  const socket = { ...model.newRequest({ name: 'Live', kind: 'websocket', url: 'wss://example.test/live',
    websocket: { protocols: 'chat, v2', message: '{"hi":1}', messageFormat: 'json' } }), type: 'request' };
  const workspace = { ...model.emptyWorkspace(), collections: [{ id: 'c', name: 'C', variables: [], items: [graphql, socket] }] };
  const restored = model.readWorkspace(JSON.stringify(workspace)).collections[0].items;
  assert.deepEqual([restored[0].kind, restored[0].graphql, restored[1].kind, restored[1].websocket], [graphql.kind, graphql.graphql, socket.kind, socket.websocket]);
  const { json } = formats.toPostmanCollection(workspace.collections[0]);
  const exported = JSON.parse(json);
  assert.deepEqual(exported.item[0].request.body, { mode: 'graphql', graphql: { query: graphql.graphql.query, variables: '{"first": 2}' } });
  assert.equal(exported.item[0].request.method, 'POST');
  const imported = formats.parsePostmanCollection(json).collection.items;
  assert.deepEqual([imported[0].kind, imported[0].graphql], ['graphql', graphql.graphql]);
  assert.deepEqual([imported[1].kind, imported[1].url, imported[1].websocket], ['websocket', socket.url, socket.websocket]);
  // A Postman GraphQL body with object variables, and a plain ws:// item, are recognized too.
  const postman = JSON.stringify({ info: { name: 'P', schema: formats.postmanSchema }, item: [
    { name: 'Q', request: { method: 'POST', url: 'https://example.test/graphql', body: { mode: 'graphql', graphql: { query: '{ a }', variables: { b: 1 } } } } },
    { name: 'W', request: { method: 'GET', url: 'ws://example.test/socket' } },
  ] });
  const [query, plainSocket] = formats.parsePostmanCollection(postman).collection.items;
  assert.equal(query.kind, 'graphql');
  assert.deepEqual(JSON.parse(query.graphql.variables), { b: 1 });
  assert.equal(plainSocket.kind, 'websocket');
  const curl = formats.toCurl(graphql);
  assert.match(curl, /^curl -X POST '\{\{baseUrl\}\}\/graphql'/);
  assert.ok(curl.includes(`--data-raw '{"query":"query Users { users { id } }","variables":{"first": 2},"operationName":"Users"}'`));
  assert.match(formats.toCurl(socket), /cannot be sent with cURL/);
});
