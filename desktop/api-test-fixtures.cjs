// Track C — local fixture servers for API Workbench tests (unit and GUI E2E). Not shipped in the desktop app.
// A minimal RFC 6455 WebSocket echo server on node:http (no extra dependency) and a small GraphQL server
// with a canned introspection schema, so no public service is needed.
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');

const guid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let header;
  if (body.length < 126) header = Buffer.from([0x80 | opcode, body.length]);
  else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

const closeFrame = (code, reason = '') => {
  const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
  payload.writeUInt16BE(code, 0);
  payload.write(reason, 2);
  return frame(8, payload);
};

/** Parse complete client frames from `buffer`; returns the frames and the unparsed rest. */
function parseFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset] & 0x0f;
    const masked = Boolean(buffer[offset + 1] & 0x80);
    let length = buffer[offset + 1] & 0x7f;
    let cursor = offset + 2;
    if (length === 126) { if (buffer.length < cursor + 2) break; length = buffer.readUInt16BE(cursor); cursor += 2; }
    else if (length === 127) { if (buffer.length < cursor + 8) break; length = Number(buffer.readBigUInt64BE(cursor)); cursor += 8; }
    const maskBytes = masked ? 4 : 0;
    if (buffer.length < cursor + maskBytes + length) break;
    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null;
    cursor += maskBytes;
    const payload = Buffer.from(buffer.subarray(cursor, cursor + length));
    if (mask) for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index % 4];
    frames.push({ opcode, payload });
    offset = cursor + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

/**
 * WebSocket echo fixture. On connect it sends a JSON welcome with the negotiated subprotocol and the X-Fixture header.
 * Text "close" makes the server close with 4000 "fixture closing"; "binary" sends 3 binary bytes; anything else is echoed.
 * Path /reject answers the handshake with 403.
 */
async function startWebSocketEcho() {
  const sockets = new Set();
  const received = [];
  const handshakes = [];
  const server = createServer((_, res) => res.writeHead(426, { 'content-type': 'text/plain' }).end('Upgrade required'));
  server.on('upgrade', (req, socket) => {
    handshakes.push({ url: req.url, headers: req.headers });
    if (req.url.startsWith('/reject') || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const offered = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const protocol = offered.find((item) => item === 'vibeforge.echo.v1') ?? '';
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + guid).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${protocol ? `Sec-WebSocket-Protocol: ${protocol}\r\n` : ''}\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
    socket.write(frame(1, JSON.stringify({ type: 'welcome', protocol, fixture: req.headers['x-fixture'] ?? null, path: req.url })));
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      const { frames, rest } = parseFrames(Buffer.concat([pending, chunk]));
      pending = rest;
      for (const { opcode, payload } of frames) {
        if (opcode === 8) {
          const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
          received.push({ type: 'close', code, reason: payload.subarray(2).toString() });
          socket.end(closeFrame(code === 1005 ? 1000 : code, 'bye'));
        } else if (opcode === 9) socket.write(frame(10, payload));
        else if (opcode === 1) {
          const text = payload.toString('utf8');
          received.push({ type: 'text', text });
          if (text === 'close') socket.end(closeFrame(4000, 'fixture closing'));
          else if (text === 'binary') socket.write(frame(2, Buffer.from([1, 2, 255])));
          else socket.write(frame(1, text));
        } else if (opcode === 2) {
          received.push({ type: 'binary', bytes: payload.length });
          socket.write(frame(2, payload));
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `ws://127.0.0.1:${server.address().port}`,
    received, handshakes,
    openCount: () => sockets.size,
    async close() {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections?.();
      server.close();
    },
  };
}

const typeRef = (kind, name, ofType = null) => ({ kind, name, ofType });
const nonNull = (inner) => typeRef('NON_NULL', null, inner);
const listOf = (inner) => typeRef('LIST', null, inner);
const scalar = (name) => typeRef('SCALAR', name);
const object = (name) => typeRef('OBJECT', name);
const fieldDef = (name, type, args = [], description = null) => ({ name, description, args, type, isDeprecated: false, deprecationReason: null });
const arg = (name, type) => ({ name, description: null, type, defaultValue: null });

/** A small schema: Query.user(id), Query.users, Mutation.rename(id, name), User, Role enum and built-in scalars. */
const fixtureSchema = {
  queryType: { name: 'Query' },
  mutationType: { name: 'Mutation' },
  subscriptionType: null,
  types: [
    { kind: 'OBJECT', name: 'Query', description: 'Fixture root query', fields: [
      fieldDef('user', object('User'), [arg('id', nonNull(scalar('ID')))], 'Find one user'),
      fieldDef('users', nonNull(listOf(nonNull(object('User')))), [], 'All users'),
    ], inputFields: null, interfaces: [], enumValues: null, possibleTypes: null },
    { kind: 'OBJECT', name: 'Mutation', description: null, fields: [
      fieldDef('rename', object('User'), [arg('id', nonNull(scalar('ID'))), arg('name', nonNull(scalar('String')))]),
    ], inputFields: null, interfaces: [], enumValues: null, possibleTypes: null },
    { kind: 'OBJECT', name: 'User', description: 'A fictional user', fields: [
      fieldDef('id', nonNull(scalar('ID'))), fieldDef('name', nonNull(scalar('String'))), fieldDef('role', typeRef('ENUM', 'Role')),
    ], inputFields: null, interfaces: [], enumValues: null, possibleTypes: null },
    { kind: 'ENUM', name: 'Role', description: null, fields: null, inputFields: null, interfaces: null,
      enumValues: [{ name: 'ADMIN', description: null, isDeprecated: false, deprecationReason: null }, { name: 'MEMBER', description: null, isDeprecated: false, deprecationReason: null }], possibleTypes: null },
    ...['ID', 'String', 'Boolean', 'Int', 'Float'].map((name) => ({ kind: 'SCALAR', name, description: null, fields: null, inputFields: null, interfaces: null, enumValues: null, possibleTypes: null })),
    { kind: 'OBJECT', name: '__Schema', description: null, fields: [fieldDef('types', nonNull(listOf(nonNull(object('__Type')))))], inputFields: null, interfaces: [], enumValues: null, possibleTypes: null },
  ],
  directives: [],
};

/**
 * GraphQL fixture on POST /graphql. Introspection queries get `fixtureSchema`; `user(id:)` and `users` resolve
 * from a fictional list; `rename` changes a name; any other field returns a GraphQL `errors` array (HTTP 200).
 */
async function startGraphqlServer() {
  const calls = [];
  const users = [{ id: '1', name: 'Ada', role: 'ADMIN' }, { id: '2', name: 'Grace', role: 'MEMBER' }];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
    if (req.method !== 'POST' || !req.url.startsWith('/graphql')) return json(404, { error: 'not found' });
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(400, { errors: [{ message: 'Body is not JSON.' }] }); }
    calls.push({ headers: req.headers, body });
    const query = typeof body.query === 'string' ? body.query : '';
    const variables = body.variables && typeof body.variables === 'object' ? body.variables : {};
    if (!query.trim()) return json(400, { errors: [{ message: 'Must provide query string.' }] });
    if (query.includes('__schema')) return json(200, { data: { __schema: fixtureSchema } });
    if (/\brename\s*\(/.test(query)) {
      const user = users.find(({ id }) => id === String(variables.id));
      if (user && typeof variables.name === 'string') user.name = variables.name;
      return json(200, { data: { rename: user ?? null } });
    }
    if (/\busers\b/.test(query)) return json(200, { data: { users } });
    if (/\buser\s*\(/.test(query)) {
      const user = users.find(({ id }) => id === String(variables.id)) ?? null;
      return json(200, user ? { data: { user } } : { data: { user: null }, errors: [{ message: `No user with id ${variables.id}.`, path: ['user'], locations: [{ line: 1, column: 3 }] }] });
    }
    const unknown = query.match(/\{\s*([A-Za-z_]\w*)/)?.[1] ?? 'unknown';
    return json(200, { errors: [{ message: `Cannot query field "${unknown}" on type "Query".`, locations: [{ line: 1, column: 3 }] }] });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}/graphql`,
    calls,
    async close() {
      server.closeAllConnections?.();
      server.close();
    },
  };
}

module.exports = { startWebSocketEcho, startGraphqlServer, fixtureSchema };
