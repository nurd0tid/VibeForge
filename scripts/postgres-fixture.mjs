// Protocol-level PostgreSQL fixture for Database Workbench tests.
// This is NOT PostgreSQL: it speaks the frontend/backend wire protocol (v3) well enough for the `pg` client the app
// ships — startup, cleartext password auth, optional TLS, simple and extended queries, CancelRequest, transactions and
// read-only transactions — over a tiny in-memory table engine. It exists because no PostgreSQL server is installed on
// the test machine; live-server verification stays a separate, open check.
// Listens on 127.0.0.1 (random port) and, optionally, on a Unix socket `${socketDir}/.s.PGSQL.${port}`.
import { createServer } from 'node:net';
import { TLSSocket } from 'node:tls';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const TEXT = 25, INT = 23, BOOL = 16, JSON_TYPE = 114, NUMERIC = 1700;

export function fixtureRows(count = 2503) {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    let note = `row ${id}`;
    if (id === 2) note = 'comma, "double quote" and\nsecond line';
    if (id === 3) note = '=SUM(A1:A2)';
    if (id === 4) note = null;
    return { id, name: `item-${String(id).padStart(5, '0')}`, note, amount: (id * 1.25).toFixed(2) };
  });
}

class SqlError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function writer() {
  const parts = [];
  const self = {
    byte(value) { parts.push(Buffer.from([value])); return self; },
    int16(value) { const b = Buffer.alloc(2); b.writeInt16BE(value); parts.push(b); return self; },
    int32(value) { const b = Buffer.alloc(4); b.writeInt32BE(value); parts.push(b); return self; },
    cstring(value) { parts.push(Buffer.from(`${value}\0`, 'utf8')); return self; },
    bytes(buffer) { parts.push(buffer); return self; },
    message(type) {
      const body = Buffer.concat(parts);
      const head = Buffer.alloc(5);
      head.write(type, 0, 'latin1');
      head.writeInt32BE(body.length + 4, 1);
      return Buffer.concat([head, body]);
    },
  };
  return self;
}

function typeOf(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? INT : NUMERIC;
  if (typeof value === 'boolean') return BOOL;
  if (value && typeof value === 'object') return JSON_TYPE;
  return TEXT;
}

function encode(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 't' : 'f';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const normalize = (sql) => sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim().replace(/;+\s*$/, '').trim();

/** One server. `rows` is the committed `public.items` table; each connection may hold an uncommitted copy. */
export async function startPostgresFixture({ password = 'fixture-password', user = 'fixture', database = 'fixture', tls, socketDir, rowCount = 2503 } = {}) {
  const state = { items: fixtureRows(rowCount), log: [], connections: new Map(), cancelled: [] };
  let nextPid = 4100;
  const sockets = new Set();

  function evaluate(conn, sql, params) {
    const text = normalize(sql);
    const lower = text.toLowerCase();
    state.log.push({ pid: conn.pid, sql: text, params });
    const table = conn.tx ? conn.tx.items : state.items;
    if (conn.status === 'E' && !/^(rollback|abort)\b/.test(lower)) throw new SqlError('25P02', 'current transaction is aborted, commands ignored until end of transaction block');
    if (/^(begin|start transaction)( read only| isolation level [a-z ]+)?$/.test(lower)) {
      conn.tx = { items: state.items.map((row) => ({ ...row })), readOnly: lower.endsWith('read only') };
      return { tag: 'BEGIN' };
    }
    if (/^(commit|end)$/.test(lower)) {
      if (conn.tx && conn.status !== 'E') state.items = conn.tx.items;
      const tag = conn.status === 'E' ? 'ROLLBACK' : 'COMMIT';
      conn.tx = null;
      return { tag };
    }
    if (/^(rollback|abort)$/.test(lower)) { conn.tx = null; return { tag: 'ROLLBACK' }; }
    if (/^set /.test(lower)) return { tag: 'SET' };
    const write = /^(insert|update|delete|create|drop|alter|truncate|grant|copy)\b/.exec(lower);
    if (write && conn.tx?.readOnly) throw new SqlError('25006', `cannot execute ${write[1].toUpperCase()} in a read-only transaction`);
    if (/^select version\(\)/.test(lower)) return rows(['version'], [{ version: 'PostgreSQL 16.0 (VibeForge protocol fixture)' }]);
    if (lower.includes('information_schema.schemata')) return rows(['name'], [{ name: 'public' }, { name: 'sales' }]);
    if (lower.includes('pg_catalog.pg_class')) {
      const list = params[0] === 'public' ? [{ name: 'item_summary', type: 'view' }, { name: 'items', type: 'table' }] : params[0] === 'sales' ? [{ name: 'orders', type: 'table' }] : [];
      return rows(['name', 'type'], list);
    }
    if (lower.includes('from pg_proc')) return rows(['name', 'key', 'arguments', 'type'], params[0] === 'public' ? [{ name: 'refresh_items', key: '16500', arguments: 'since integer', type: 'function' }] : []);
    if (lower.includes('from pg_attribute')) {
      return rows(['name', 'type', 'nullable', 'default_value'], params[1] === 'items' ? [
        { name: 'id', type: 'integer', nullable: 'NO', default_value: "nextval('items_id_seq'::regclass)" },
        { name: 'name', type: 'text', nullable: 'NO', default_value: null },
        { name: 'note', type: 'text', nullable: 'YES', default_value: null },
        { name: 'amount', type: 'numeric(10,2)', nullable: 'YES', default_value: null },
      ] : []);
    }
    if (lower.includes('from pg_indexes')) return rows(['kind', 'name', 'definition'], [{ kind: 'Index', name: 'items_pkey', definition: 'CREATE UNIQUE INDEX items_pkey ON public.items USING btree (id)' }]);
    if (lower.includes('pg_get_viewdef')) return rows(['definition'], [{ definition: ' SELECT count(*) AS total FROM items;' }]);
    if (lower.includes('pg_get_functiondef')) return rows(['definition'], [{ definition: 'CREATE FUNCTION public.refresh_items(since integer) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$' }]);
    const paged = /^select \* from \((.+)\) as \w+ limit (\d+) offset (\d+)$/i.exec(text);
    if (paged) {
      const inner = evaluate(conn, paged[1], params);
      if (!inner.columns) return inner;
      return rows(inner.columns, inner.rows.slice(Number(paged[3]), Number(paged[3]) + Number(paged[2])));
    }
    const sleep = /^select pg_sleep\((\d+(?:\.\d+)?)\)/.exec(lower);
    if (sleep) return { sleep: Number(sleep[1]) * 1000 };
    const explain = /^explain(?: \((?:format (json|text))\))? (.+)$/i.exec(text);
    if (explain) {
      const inner = explain[2].toLowerCase();
      if (/^analyze\b/.test(inner)) throw new SqlError('0A000', 'EXPLAIN ANALYZE is not supported by the fixture');
      const relation = /from (?:public\.)?"?(\w+)"?/.exec(inner)?.[1] ?? 'items';
      const plan = { Plan: { 'Node Type': 'Limit', 'Startup Cost': 0, 'Total Cost': 41.03, 'Plan Rows': table.length, 'Plan Width': 48,
        Plans: [{ 'Node Type': 'Seq Scan', 'Parent Relationship': 'Outer', 'Relation Name': relation, Alias: relation, 'Startup Cost': 0, 'Total Cost': 41.03, 'Plan Rows': table.length, 'Plan Width': 48 }] } };
      if (explain[1]?.toLowerCase() === 'json') return rows(['QUERY PLAN'], [{ 'QUERY PLAN': [plan] }]);
      return rows(['QUERY PLAN'], [{ 'QUERY PLAN': `Seq Scan on ${relation}  (cost=0.00..41.03 rows=${table.length} width=48)` }]);
    }
    const insert = /^insert into (?:"?public"?\.)?"?items"? \(([^)]+)\) values \((.+)\)$/i.exec(text);
    if (insert) {
      const columns = insert[1].split(',').map((name) => name.trim().replace(/"/g, ''));
      const values = splitValues(insert[2]).map((token) => literal(token, params));
      const row = Object.fromEntries(columns.map((name, index) => [name, values[index]]));
      row.id = Number(row.id ?? Math.max(0, ...table.map((entry) => entry.id)) + 1);
      if (table.some((entry) => entry.id === row.id)) throw new SqlError('23505', 'duplicate key value violates unique constraint "items_pkey"');
      table.push({ id: row.id, name: row.name ?? null, note: row.note ?? null, amount: row.amount == null ? null : Number(row.amount).toFixed(2) });
      if (!conn.tx) state.items = table;
      return { tag: 'INSERT 0 1' };
    }
    const update = /^update (?:public\.)?"?items"? set (\w+) = (\S+) where id = (\S+)$/i.exec(text);
    if (update) {
      const id = Number(literal(update[3], params));
      const value = literal(update[2], params);
      const hits = table.filter((entry) => entry.id === id);
      for (const entry of hits) entry[update[1]] = value;
      return { tag: `UPDATE ${hits.length}` };
    }
    const remove = /^delete from (?:public\.)?"?items"? where id = (\S+)$/i.exec(text);
    if (remove) {
      const id = Number(literal(remove[1], params));
      const before = table.length;
      const kept = table.filter((entry) => entry.id !== id);
      if (conn.tx) conn.tx.items = kept; else state.items = kept;
      return { tag: `DELETE ${before - kept.length}` };
    }
    if (write) throw new SqlError('0A000', `the fixture does not support ${write[1].toUpperCase()} here`);
    return select(text, params, table);
  }

  function rows(columns, list) {
    return { columns, rows: list, tag: `SELECT ${list.length}` };
  }

  function literal(token, params) {
    const trimmed = token.trim();
    const param = /^\$(\d+)$/.exec(trimmed);
    if (param) return params[Number(param[1]) - 1] ?? null;
    if (/^null$/i.test(trimmed)) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    const quoted = /^'((?:''|[^'])*)'$/.exec(trimmed);
    if (quoted) return quoted[1].replaceAll("''", "'");
    throw new SqlError('42601', `syntax error at or near "${trimmed.slice(0, 20)}"`);
  }

  function splitValues(text) {
    const out = [];
    let current = '';
    let quoted = false;
    for (const char of text) {
      if (char === "'") quoted = !quoted;
      if (char === ',' && !quoted) { out.push(current); current = ''; } else current += char;
    }
    out.push(current);
    return out;
  }

  function select(text, params, table) {
    const paged = /^select \* from \((.+)\) as (\w+) limit (\d+) offset (\d+)$/i.exec(text);
    if (paged) {
      const inner = select(paged[1], params, table);
      const list = inner.rows.slice(Number(paged[4]), Number(paged[4]) + Number(paged[3]));
      return rows(inner.columns, list);
    }
    const constant = /^select (.+?) as (\w+)$/i.exec(text);
    if (constant && !/\bfrom\b/i.test(text)) return rows([constant[2]], [{ [constant[2]]: literal(constant[1], params) }]);
    const query = /^select (.+?) from (?:public\.)?"?items"?(?: where (\w+) (=|<=|>=|<|>) (\S+))?(?: order by (\w+)(?: (asc|desc))?)?(?: limit (\d+))?(?: offset (\d+))?$/i.exec(text);
    if (!query) throw new SqlError('42601', `the protocol fixture cannot evaluate: ${text.slice(0, 80)}`);
    const [, projection, whereColumn, operator, whereValue, orderColumn, direction, limit, offset] = query;
    let list = table.slice();
    if (whereColumn) {
      const value = literal(whereValue, params);
      const test = { '=': (a, b) => a == b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '>': (a, b) => a > b }[operator];
      list = list.filter((row) => test(row[whereColumn], value));
    }
    if (orderColumn) {
      list.sort((a, b) => (a[orderColumn] < b[orderColumn] ? -1 : a[orderColumn] > b[orderColumn] ? 1 : 0) * (direction?.toLowerCase() === 'desc' ? -1 : 1));
    }
    if (offset) list = list.slice(Number(offset));
    if (limit) list = list.slice(0, Number(limit));
    const count = /^count\(\*\)(?: as (\w+))?$/i.exec(projection.trim());
    if (count) return rows([count[1] ?? 'count'], [{ [count[1] ?? 'count']: list.length }]);
    const columns = projection.trim() === '*' ? ['id', 'name', 'note', 'amount'] : projection.split(',').map((name) => name.trim());
    return rows(columns, list.map((row) => Object.fromEntries(columns.map((name) => [name, row[name]]))));
  }

  function handle(rawSocket) {
    sockets.add(rawSocket);
    rawSocket.on('close', () => sockets.delete(rawSocket));
    let socket = rawSocket;
    let buffer = Buffer.alloc(0);
    let started = false;
    const conn = { pid: nextPid++, key: Math.floor(Math.random() * 2 ** 31), tx: null, status: 'I', busy: null, statements: new Map(), portals: new Map(), skipToSync: false, closed: false };
    const send = (data) => { if (!socket.destroyed) socket.write(data); };
    const ready = () => send(writer().byte((conn.tx ? (conn.status === 'E' ? 'E' : 'T') : 'I').charCodeAt(0)).message('Z'));
    const error = (err) => {
      const w = writer().byte(83).cstring('ERROR').byte(86).cstring('ERROR').byte(67).cstring(err.code ?? 'XX000').byte(77).cstring(err.message).byte(0);
      send(w.message('E'));
      if (conn.tx) conn.status = 'E';
    };
    const describeRows = (result) => {
      const w = writer().int16(result.columns.length);
      for (const name of result.columns) {
        const sample = result.rows.find((row) => row[name] !== null && row[name] !== undefined)?.[name];
        w.cstring(name).int32(0).int16(0).int32(typeOf(sample)).int16(-1).int32(-1).int16(0);
      }
      return w.message('T');
    };
    const dataRows = (result) => {
      for (const row of result.rows) {
        const w = writer().int16(result.columns.length);
        for (const name of result.columns) {
          const value = encode(row[name]);
          if (value === null) w.int32(-1); else { const bytes = Buffer.from(value, 'utf8'); w.int32(bytes.length).bytes(bytes); }
        }
        send(w.message('D'));
      }
    };
    const complete = (tag) => send(writer().cstring(tag).message('C'));
    const afterStatement = (result) => { if (/^(BEGIN|COMMIT|ROLLBACK)/.test(result.tag)) conn.status = 'I'; };

    async function execute(sql, params) {
      const result = evaluate(conn, sql, params);
      if (result.sleep !== undefined) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, result.sleep);
          conn.busy = () => { clearTimeout(timer); reject(new SqlError('57014', 'canceling statement due to user request')); };
        }).finally(() => { conn.busy = null; });
        return rows(['pg_sleep'], [{ pg_sleep: '' }]);
      }
      return result;
    }

    let chain = Promise.resolve();
    const enqueue = (type, body) => {
      chain = chain.then(() => message(type, body)).catch(() => {});
    };

    async function message(type, body) {
      if (conn.closed) return;
      if (type === 'X') { conn.closed = true; socket.end(); return; }
      if (type === 'S') { conn.skipToSync = false; ready(); return; }
      if (type === 'H') return;
      if (conn.skipToSync) return;
      try {
        if (type === 'p') {
          const given = body.subarray(0, body.length - 1).toString('utf8');
          if (given !== password) {
            send(writer().byte(83).cstring('FATAL').byte(86).cstring('FATAL').byte(67).cstring('28P01').byte(77).cstring(`password authentication failed for user "${conn.user}"`).byte(0).message('E'));
            socket.end();
            return;
          }
          send(writer().int32(0).message('R'));
          for (const [name, value] of [['server_version', '16.0'], ['client_encoding', 'UTF8'], ['standard_conforming_strings', 'on'], ['integer_datetimes', 'on'], ['DateStyle', 'ISO, MDY']]) {
            send(writer().cstring(name).cstring(value).message('S'));
          }
          send(writer().int32(conn.pid).int32(conn.key).message('K'));
          ready();
          return;
        }
        if (type === 'Q') {
          const sql = body.subarray(0, body.length - 1).toString('utf8');
          try {
            const result = await execute(sql, []);
            if (result.columns) { send(describeRows(result)); dataRows(result); }
            complete(result.tag);
            afterStatement(result);
          } catch (err) { error(err); }
          ready();
          return;
        }
        if (type === 'P') {
          let offset = 0;
          const name = body.toString('utf8', offset, body.indexOf(0, offset)); offset = body.indexOf(0, offset) + 1;
          const sql = body.toString('utf8', offset, body.indexOf(0, offset));
          conn.statements.set(name, sql);
          send(writer().message('1'));
          return;
        }
        if (type === 'B') {
          let offset = 0;
          const portal = body.toString('utf8', offset, body.indexOf(0, offset)); offset = body.indexOf(0, offset) + 1;
          const statement = body.toString('utf8', offset, body.indexOf(0, offset)); offset = body.indexOf(0, offset) + 1;
          const formats = body.readInt16BE(offset); offset += 2 + formats * 2;
          const count = body.readInt16BE(offset); offset += 2;
          const params = [];
          for (let index = 0; index < count; index++) {
            const length = body.readInt32BE(offset); offset += 4;
            if (length < 0) params.push(null);
            else { params.push(body.toString('utf8', offset, offset + length)); offset += length; }
          }
          conn.portals.set(portal, { sql: conn.statements.get(statement) ?? '', params, result: null });
          send(writer().message('2'));
          return;
        }
        if (type === 'D') {
          const kind = String.fromCharCode(body[0]);
          const name = body.toString('utf8', 1, body.length - 1);
          if (kind === 'S') { send(writer().int16(0).message('t')); send(writer().message('n')); return; }
          const portal = conn.portals.get(name);
          portal.result = await execute(portal.sql, portal.params);
          if (portal.result.columns) send(describeRows(portal.result)); else send(writer().message('n'));
          return;
        }
        if (type === 'E') {
          const name = body.toString('utf8', 0, body.indexOf(0));
          const portal = conn.portals.get(name);
          const result = portal.result ?? await execute(portal.sql, portal.params);
          if (result.columns) dataRows(result);
          complete(result.tag);
          afterStatement(result);
          return;
        }
        if (type === 'C') { send(writer().message('3')); return; }
      } catch (err) {
        error(err);
        conn.skipToSync = true;
      }
    }

    function onData(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      while (true) {
        if (!started) {
          if (buffer.length < 8) return;
          const length = buffer.readInt32BE(0);
          if (buffer.length < length) return;
          const code = buffer.readInt32BE(4);
          const packet = buffer.subarray(0, length);
          buffer = buffer.subarray(length);
          if (code === 80877103) { // SSLRequest
            if (!tls) { rawSocket.write('N'); continue; }
            rawSocket.write('S');
            rawSocket.removeListener('data', onData);
            const secure = new TLSSocket(rawSocket, { isServer: true, key: tls.key, cert: tls.cert });
            secure.on('error', () => secure.destroy());
            secure.on('data', onData);
            socket = secure;
            return;
          }
          if (code === 80877102) { // CancelRequest
            const pid = packet.readInt32BE(8);
            const key = packet.readInt32BE(12);
            const target = state.connections.get(pid);
            if (target && target.key === key) { state.cancelled.push(pid); target.busy?.(); }
            rawSocket.end();
            return;
          }
          if (tls?.required && !(socket instanceof TLSSocket)) {
            send(writer().byte(83).cstring('FATAL').byte(67).cstring('28000').byte(77).cstring('no encryption: TLS is required by this fixture').byte(0).message('E'));
            socket.end();
            return;
          }
          const fields = packet.toString('utf8', 8).split('\0');
          const params = {};
          for (let index = 0; index + 1 < fields.length; index += 2) if (fields[index]) params[fields[index]] = fields[index + 1];
          conn.user = params.user;
          if (params.user !== user || params.database !== database) {
            send(writer().byte(83).cstring('FATAL').byte(67).cstring('3D000').byte(77).cstring(`database "${params.database}" does not exist or role "${params.user}" is not permitted`).byte(0).message('E'));
            socket.end();
            return;
          }
          started = true;
          state.connections.set(conn.pid, conn);
          send(writer().int32(3).message('R'));
          continue;
        }
        if (buffer.length < 5) return;
        const type = String.fromCharCode(buffer[0]);
        const length = buffer.readInt32BE(1);
        if (buffer.length < length + 1) return;
        const body = buffer.subarray(5, length + 1);
        buffer = buffer.subarray(length + 1);
        enqueue(type, body);
      }
    }
    rawSocket.on('data', onData);
    const close = () => {
      conn.closed = true;
      conn.busy?.();
      state.connections.delete(conn.pid);
      if (conn.tx) state.log.push({ pid: conn.pid, sql: '<disconnect: transaction discarded>' });
      conn.tx = null;
    };
    rawSocket.on('close', close);
    rawSocket.on('error', () => {});
  }

  const tcp = createServer(handle);
  await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  const port = tcp.address().port;
  let unix;
  let socketPath;
  if (socketDir) {
    socketPath = path.join(socketDir, `.s.PGSQL.${port}`);
    if (existsSync(socketPath)) rmSync(socketPath);
    unix = createServer(handle);
    await new Promise((resolve) => unix.listen(socketPath, resolve));
  }
  return {
    host: '127.0.0.1', port, user, password, database, socketPath, state,
    /** Open protocol connections, by backend pid. */
    get connectionCount() { return state.connections.size; },
    /** Drop every client connection, as a server restart or network loss would. */
    dropConnections() { for (const socket of sockets) socket.destroy(); },
    async stop() {
      for (const conn of state.connections.values()) conn.busy?.();
      for (const socket of sockets) socket.destroy();
      await Promise.all([tcp, unix].filter(Boolean).map((server) => new Promise((resolve) => server.close(() => resolve()))));
      if (socketPath && existsSync(socketPath)) rmSync(socketPath, { force: true });
    },
  };
}

// Standalone use for manual GUI checks: node scripts/postgres-fixture.mjs  → prints the connection and runs until Ctrl-C.
if (import.meta.url === `file://${process.argv[1]}`) {
  const fixture = await startPostgresFixture();
  console.log(JSON.stringify({ host: fixture.host, port: fixture.port, user: fixture.user, password: fixture.password, database: fixture.database }));
  const stop = async () => { await fixture.stop(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
