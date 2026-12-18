// Protocol-level MySQL fixture for Database Workbench tests.
// This is NOT MySQL: it speaks the client/server protocol (handshake v10, mysql_native_password with auth switch,
// COM_QUERY text result sets, COM_STMT_PREPARE/EXECUTE binary result sets, OK/ERR/EOF, COM_PING/QUIT) well enough for
// the `mysql2` client the app ships, over a tiny in-memory table engine shared in shape with postgres-fixture.mjs:
// catalog queries, paging, SLEEP with KILL QUERY from a second connection, EXPLAIN FORMAT=JSON, transactions,
// read-only transactions, INSERT/UPDATE/DELETE and duplicate keys. No MySQL server is installed on the test machine;
// live-server verification stays a separate, open check. Listens on 127.0.0.1 (random port) and optionally a socket.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import { fixtureRows } from './postgres-fixture.mjs';

const VAR_STRING = 0xfd, LONGLONG = 0x08, NEWDECIMAL = 0xf6;
const CAPS = 0x1 | 0x2 | 0x4 | 0x8 | 0x200 | 0x2000 | 0x8000 | 0x20000 | 0x80000 | 0x200000;
const PLUGIN_AUTH = 0x80000, LENENC_AUTH = 0x200000, SECURE = 0x8000, WITH_DB = 0x8, CONNECT_ATTRS = 0x100000;
const sha1 = (...parts) => createHash('sha1').update(Buffer.concat(parts)).digest();

class SqlError extends Error {
  constructor(errno, sqlState, message) { super(message); this.errno = errno; this.sqlState = sqlState; }
}

function lenenc(value) {
  if (value < 251) return Buffer.from([value]);
  if (value < 0x10000) { const b = Buffer.alloc(3); b[0] = 0xfc; b.writeUInt16LE(value, 1); return b; }
  if (value < 0x1000000) { const b = Buffer.alloc(4); b[0] = 0xfd; b.writeUIntLE(value, 1, 3); return b; }
  const b = Buffer.alloc(9); b[0] = 0xfe; b.writeBigUInt64LE(BigInt(value), 1); return b;
}
const lenencString = (text) => { const body = Buffer.from(String(text), 'utf8'); return Buffer.concat([lenenc(body.length), body]); };

function readLenenc(buffer, offset) {
  const first = buffer[offset];
  if (first < 251) return [first, offset + 1];
  if (first === 0xfc) return [buffer.readUInt16LE(offset + 1), offset + 3];
  if (first === 0xfd) return [buffer.readUIntLE(offset + 1, 3), offset + 4];
  return [Number(buffer.readBigUInt64LE(offset + 1)), offset + 9];
}

const normalize = (sql) => sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim().replace(/;+\s*$/, '').trim();

export async function startMysqlFixture({ user = 'fixture', password = 'fixture-password', database = 'fixture', rowCount = 2503, socketPath } = {}) {
  const state = { items: fixtureRows(rowCount), log: [], killed: [], connections: 0, nextThread: 100 };
  const sockets = new Set();
  const threads = new Map();

  function evaluate(conn, sql, params = []) {
    const text = normalize(sql);
    const lower = text.toLowerCase();
    state.log.push({ thread: conn.thread, sql: text, params });
    const table = conn.tx ? conn.tx.items : state.items;
    if (/^(begin|start transaction)( read only| read write)?$/.test(lower)) {
      conn.tx = { items: state.items.map((row) => ({ ...row })), readOnly: lower.endsWith('read only') };
      return ok();
    }
    if (lower === 'commit') { if (conn.tx) state.items = conn.tx.items; conn.tx = null; return ok(); }
    if (lower === 'rollback') { conn.tx = null; return ok(); }
    if (/^set /.test(lower)) return ok();
    const kill = /^kill query (\d+)$/.exec(lower);
    if (kill) {
      const target = threads.get(Number(kill[1]));
      if (!target) throw new SqlError(1094, 'HY000', `Unknown thread id: ${kill[1]}`);
      state.killed.push(Number(kill[1]));
      target.kill?.();
      return ok();
    }
    const write = /^(insert|update|delete|create|drop|alter|truncate|grant|replace)\b/.exec(lower);
    if (write && conn.tx?.readOnly) throw new SqlError(1792, '25006', 'Cannot execute statement in a READ ONLY transaction.');
    if (lower.includes('information_schema.schemata')) return rows(['name'], [{ name: database }, { name: 'sales' }]);
    if (lower.includes('information_schema.tables')) {
      return rows(['name', 'type'], params[0] === database ? [{ name: 'item_summary', type: 'view' }, { name: 'items', type: 'table' }] : params[0] === 'sales' ? [{ name: 'orders', type: 'table' }] : []);
    }
    if (lower.includes('information_schema.routines')) return rows(['name', 'type'], params[0] === database ? [{ name: 'refresh_items', type: 'procedure' }] : []);
    if (lower.includes('information_schema.columns')) {
      return rows(['name', 'type', 'nullable', 'default_value'], params[1] === 'items' || /table_name = 'items'/.test(lower) ? [
        { name: 'id', type: 'int', nullable: 'NO', default_value: null },
        { name: 'name', type: 'varchar(64)', nullable: 'NO', default_value: null },
        { name: 'note', type: 'text', nullable: 'YES', default_value: null },
        { name: 'amount', type: 'decimal(10,2)', nullable: 'YES', default_value: null },
      ] : []);
    }
    if (lower.includes('information_schema.statistics')) return rows(['kind', 'name', 'definition'], [{ kind: 'Index', name: 'PRIMARY', definition: 'id' }, { kind: 'Constraint', name: 'PRIMARY', definition: 'PRIMARY KEY' }]);
    const showCreate = /^show create (table|view|procedure|function) (.+)$/i.exec(text);
    if (showCreate) {
      const kind = showCreate[1].toLowerCase();
      if (kind === 'view') return rows(['View', 'Create View'], [{ View: 'item_summary', 'Create View': 'CREATE VIEW `item_summary` AS select count(0) AS `total` from `items`' }]);
      if (kind === 'procedure') return rows(['Procedure', 'Create Procedure'], [{ Procedure: 'refresh_items', 'Create Procedure': 'CREATE PROCEDURE `refresh_items`() SELECT 1' }]);
      return rows(['Table', 'Create Table'], [{ Table: 'items', 'Create Table': 'CREATE TABLE `items` (\n  `id` int NOT NULL,\n  `name` varchar(64) NOT NULL,\n  `note` text,\n  `amount` decimal(10,2),\n  PRIMARY KEY (`id`)\n)' }]);
    }
    const paged = /^select \* from \((.+)\) as \w+ limit (\d+) offset (\d+)$/i.exec(text);
    if (paged) {
      const inner = evaluate(conn, paged[1], params);
      if (inner.sleep || !inner.columns) return inner;
      return rows(inner.columns, inner.rows.slice(Number(paged[3]), Number(paged[3]) + Number(paged[2])));
    }
    const sleep = /^select sleep\((\d+(?:\.\d+)?)\)/.exec(lower);
    if (sleep) return { sleep: Number(sleep[1]) * 1000, column: `SLEEP(${sleep[1]})` };
    const version = /^select version\(\)(?: as `?(\w+)`?)?$/.exec(lower);
    if (version) { const name = version[1] ?? 'VERSION()'; return rows([name], [{ [name]: '8.0.0-vibeforge-protocol-fixture' }]); }
    const explain = /^explain format=json (.+)$/i.exec(text);
    if (explain) {
      if (/^analyze\b/i.test(explain[1])) throw new SqlError(1235, '42000', 'This version of MySQL doesn\'t yet support EXPLAIN ANALYZE with FORMAT=JSON');
      const relation = /from `?(?:\w+`?\.`?)?(\w+)`?/i.exec(explain[1])?.[1] ?? 'items';
      return rows(['EXPLAIN'], [{ EXPLAIN: JSON.stringify({ query_block: { select_id: 1, cost_info: { query_cost: '254.55' }, table: { table_name: relation, access_type: 'ALL', rows_examined_per_scan: table.length, cost_info: { prefix_cost: '254.55' } } } }) }]);
    }
    const target = '(?:`?\\w+`?\\.)?`?items`?';
    const insert = new RegExp(`^insert into ${target} \\(([^)]+)\\) values \\((.+)\\)$`, 'i').exec(text);
    if (insert) {
      const columns = insert[1].split(',').map((name) => name.trim().replace(/`/g, ''));
      let next = 0;
      const values = splitValues(insert[2]).map((token) => (token.trim() === '?' ? params[next++] ?? null : literal(token)));
      const row = Object.fromEntries(columns.map((name, index) => [name, values[index]]));
      row.id = Number(row.id ?? Math.max(0, ...table.map((entry) => entry.id)) + 1);
      if (table.some((entry) => entry.id === row.id)) throw new SqlError(1062, '23000', `Duplicate entry '${row.id}' for key 'items.PRIMARY'`);
      table.push({ id: row.id, name: row.name ?? null, note: row.note ?? null, amount: row.amount == null ? null : Number(row.amount).toFixed(2) });
      return ok(1, row.id);
    }
    const update = new RegExp(`^update ${target} set (\\w+) = (\\S+) where id = (\\S+)$`, 'i').exec(text);
    if (update) {
      let next = 0;
      const value = update[2] === '?' ? params[next++] : literal(update[2]);
      const id = Number(update[3] === '?' ? params[next++] : literal(update[3]));
      const hits = table.filter((entry) => entry.id === id);
      for (const entry of hits) entry[update[1]] = value;
      return ok(hits.length);
    }
    const remove = new RegExp(`^delete from ${target} where id = (\\S+)$`, 'i').exec(text);
    if (remove) {
      const id = Number(remove[1] === '?' ? params[0] : literal(remove[1]));
      const before = table.length;
      const kept = table.filter((entry) => entry.id !== id);
      if (conn.tx) conn.tx.items = kept; else state.items = kept;
      return ok(before - kept.length);
    }
    if (write) throw new SqlError(1064, '42000', `The protocol fixture does not support ${write[1].toUpperCase()} here`);
    return select(text, params, table);
  }

  const ok = (affected = 0, insertId = 0) => ({ ok: true, affected, insertId });
  const rows = (columns, list) => ({ columns, rows: list });

  function literal(token) {
    const trimmed = token.trim();
    if (/^null$/i.test(trimmed)) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    const quoted = /^'((?:''|\\'|[^'])*)'$/.exec(trimmed);
    if (quoted) return quoted[1].replaceAll("''", "'").replaceAll("\\'", "'");
    throw new SqlError(1064, '42000', `You have an error in your SQL syntax near '${trimmed.slice(0, 20)}'`);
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
    const constant = /^select (.+?)(?: as `?(\w+)`?)?$/i.exec(text);
    if (constant && !/\bfrom\b/i.test(text)) { const name = constant[2] ?? constant[1]; return rows([name], [{ [name]: literal(constant[1]) }]); }
    const query = /^select (.+?) from (?:`?\w+`?\.)?`?items`?(?: where `?(\w+)`? (=|<=|>=|<|>) (\S+))?(?: order by `?(\w+)`?(?: (asc|desc))?)?(?: limit (\d+))?(?: offset (\d+))?$/i.exec(text);
    if (!query) {
      if (/\bfrom (?:`?\w+`?\.)?`?(\w+)`?/i.test(text) && !/items/i.test(text)) throw new SqlError(1146, '42S02', `Table '${/\bfrom (?:`?\w+`?\.)?`?(\w+)`?/i.exec(text)[1]}' doesn't exist`);
      throw new SqlError(1064, '42000', `The protocol fixture cannot evaluate: ${text.slice(0, 80)}`);
    }
    const [, projection, whereColumn, operator, whereValue, orderColumn, direction, limit, offset] = query;
    let list = table.slice();
    if (whereColumn) {
      const value = whereValue === '?' ? params[0] : literal(whereValue);
      const test = { '=': (a, b) => a == b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '>': (a, b) => a > b }[operator];
      list = list.filter((row) => test(row[whereColumn], value));
    }
    if (orderColumn) list.sort((a, b) => (a[orderColumn] < b[orderColumn] ? -1 : a[orderColumn] > b[orderColumn] ? 1 : 0) * (direction?.toLowerCase() === 'desc' ? -1 : 1));
    if (offset) list = list.slice(Number(offset));
    if (limit) list = list.slice(0, Number(limit));
    const count = /^count\(\*\)(?: as `?(\w+)`?)?$/i.exec(projection.trim());
    if (count) return rows([count[1] ?? 'COUNT(*)'], [{ [count[1] ?? 'COUNT(*)']: list.length }]);
    const columns = projection.trim() === '*' ? ['id', 'name', 'note', 'amount'] : projection.split(',').map((name) => name.trim().replace(/`/g, ''));
    return rows(columns, list.map((row) => Object.fromEntries(columns.map((name) => [name, row[name]]))));
  }

  function handle(socket) {
    sockets.add(socket);
    state.connections++;
    const conn = { thread: state.nextThread++, tx: null, authed: false, scramble: randomBytes(20).map((byte) => (byte % 94) + 33), statements: new Map(), nextStatement: 1, busy: null, closed: false };
    threads.set(conn.thread, conn);
    socket.on('close', () => { sockets.delete(socket); threads.delete(conn.thread); state.connections--; conn.closed = true; conn.kill?.(); });
    socket.on('error', () => {});
    let buffer = Buffer.alloc(0);
    let seq = 0;
    let pendingSwitch = false;
    let clientCaps = 0;
    let queue = Promise.resolve();
    const send = (body) => {
      const head = Buffer.alloc(4);
      head.writeUIntLE(body.length, 0, 3);
      head[3] = seq++ & 0xff;
      socket.write(Buffer.concat([head, body]));
    };
    const status = () => (conn.tx ? 0x0001 : 0x0002);
    const sendOk = (affected = 0, insertId = 0) => send(Buffer.concat([Buffer.from([0x00]), lenenc(affected), lenenc(insertId), Buffer.from([status() & 0xff, status() >> 8, 0, 0])]));
    const sendEof = () => send(Buffer.from([0xfe, 0, 0, status() & 0xff, status() >> 8]));
    const sendErr = (errno, sqlState, message) => send(Buffer.concat([Buffer.from([0xff, errno & 0xff, errno >> 8]), Buffer.from(`#${sqlState}${message}`, 'utf8')]));
    // Integer columns are BIGINT (as MySQL types integer expressions), amount is DECIMAL, everything else text.
    const columnType = (name, list) => (name === 'amount' ? NEWDECIMAL : list.some((row) => row[name] != null) && list.every((row) => row[name] == null || Number.isInteger(row[name])) ? LONGLONG : VAR_STRING);
    const column = (name, type) => Buffer.concat([lenencString('def'), lenencString(database), lenencString('items'), lenencString('items'), lenencString(name), lenencString(name),
      Buffer.from([0x0c, 33, 0]), Buffer.from([0, 1, 0, 0]), Buffer.from([type, type === LONGLONG ? 0x01 : 0, 0, type === NEWDECIMAL ? 2 : 0, 0, 0])]);

    function sendResult(result, binary) {
      if (result.ok) return sendOk(result.affected, result.insertId);
      const types = result.columns.map((name) => columnType(name, result.rows));
      send(lenenc(result.columns.length));
      result.columns.forEach((name, index) => send(column(name, types[index])));
      sendEof();
      for (const row of result.rows) {
        const values = result.columns.map((name) => row[name]);
        if (!binary) {
          send(Buffer.concat(values.map((value) => (value == null ? Buffer.from([0xfb]) : lenencString(typeof value === 'object' ? JSON.stringify(value) : value)))));
          continue;
        }
        const nulls = Buffer.alloc(Math.floor((values.length + 7 + 2) / 8));
        const parts = [];
        values.forEach((value, index) => {
          if (value == null) { nulls[Math.floor((index + 2) / 8)] |= 1 << ((index + 2) % 8); return; }
          if (types[index] === LONGLONG) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(value)); parts.push(b); } else parts.push(lenencString(typeof value === 'object' ? JSON.stringify(value) : value));
        });
        send(Buffer.concat([Buffer.from([0x00]), nulls, ...parts]));
      }
      sendEof();
    }

    async function run(sql, params, binary) {
      try {
        const result = evaluate(conn, sql, params);
        if (result.sleep !== undefined) {
          const killed = await new Promise((resolve) => {
            const timer = setTimeout(() => { conn.kill = null; resolve(false); }, result.sleep);
            conn.kill = () => { clearTimeout(timer); conn.kill = null; resolve(true); };
          });
          if (conn.closed) return;
          if (killed) return sendErr(1317, '70100', 'Query execution was interrupted');
          return sendResult(rows([result.column], [{ [result.column]: 0 }]), binary);
        }
        sendResult(result, binary);
      } catch (error) {
        if (error instanceof SqlError) sendErr(error.errno, error.sqlState, error.message);
        else sendErr(1105, 'HY000', error.message);
      }
    }

    function parseParams(statement, body) {
      const count = statement.params;
      if (!count) return [];
      let offset = 10; // command, statement id, cursor flags, iteration count
      const nulls = body.subarray(offset, offset + Math.floor((count + 7) / 8));
      offset += nulls.length;
      const bound = body[offset++];
      const types = [];
      if (bound) { for (let i = 0; i < count; i++) { types.push(body[offset]); offset += 2; } statement.types = types; }
      const known = statement.types ?? [];
      const values = [];
      for (let i = 0; i < count; i++) {
        if (nulls[Math.floor(i / 8)] & (1 << (i % 8))) { values.push(null); continue; }
        const type = known[i];
        if (type === 0x01) { values.push(body.readInt8(offset)); offset += 1; }
        else if (type === 0x02) { values.push(body.readInt16LE(offset)); offset += 2; }
        else if (type === 0x03) { values.push(body.readInt32LE(offset)); offset += 4; }
        else if (type === 0x08) { values.push(Number(body.readBigInt64LE(offset))); offset += 8; }
        else if (type === 0x05) { values.push(body.readDoubleLE(offset)); offset += 8; }
        else if (type === 0x04) { values.push(body.readFloatLE(offset)); offset += 4; }
        else { const [length, next] = readLenenc(body, offset); values.push(body.subarray(next, next + length).toString('utf8')); offset = next + length; }
      }
      return values;
    }

    function verify(auth) {
      if (!password) return auth.length === 0;
      const stage1 = sha1(Buffer.from(password, 'utf8'));
      const expected = Buffer.from(sha1(conn.scramble, sha1(stage1)).map((byte, index) => byte ^ stage1[index]));
      return auth.length === 20 && expected.equals(auth);
    }

    function onPacket(body) {
      if (!conn.authed) {
        if (pendingSwitch) {
          pendingSwitch = false;
          if (!verify(body)) { sendErr(1045, '28000', `Access denied for user '${user}'@'localhost' (using password: YES)`); socket.end(); return; }
          conn.authed = true;
          return sendOk();
        }
        clientCaps = body.readUInt32LE(0);
        let offset = 32;
        const end = body.indexOf(0, offset);
        const name = body.subarray(offset, end).toString('utf8');
        offset = end + 1;
        let auth;
        if (clientCaps & LENENC_AUTH) { const [length, next] = readLenenc(body, offset); auth = body.subarray(next, next + length); offset = next + length; }
        else if (clientCaps & SECURE) { const length = body[offset]; auth = body.subarray(offset + 1, offset + 1 + length); offset += 1 + length; }
        else { const stop = body.indexOf(0, offset); auth = body.subarray(offset, stop); offset = stop + 1; }
        let db = '';
        if (clientCaps & WITH_DB && offset < body.length) { const stop = body.indexOf(0, offset); db = body.subarray(offset, stop).toString('utf8'); offset = stop + 1; }
        let plugin = 'mysql_native_password';
        if (clientCaps & PLUGIN_AUTH && offset < body.length) { const stop = body.indexOf(0, offset); plugin = body.subarray(offset, stop === -1 ? body.length : stop).toString('utf8'); }
        void CONNECT_ATTRS;
        if (name !== user) { sendErr(1045, '28000', `Access denied for user '${name}'@'localhost' (using password: YES)`); socket.end(); return; }
        if (db && db !== database) { sendErr(1049, '42000', `Unknown database '${db}'`); socket.end(); return; }
        if (plugin !== 'mysql_native_password') {
          pendingSwitch = true;
          return send(Buffer.concat([Buffer.from([0xfe]), Buffer.from('mysql_native_password\0'), conn.scramble, Buffer.from([0])]));
        }
        if (!verify(auth)) { sendErr(1045, '28000', `Access denied for user '${name}'@'localhost' (using password: YES)`); socket.end(); return; }
        conn.authed = true;
        return sendOk();
      }
      const command = body[0];
      if (command === 0x01) { socket.end(); return; }
      if (command === 0x0e) return sendOk();
      if (command === 0x02) return sendOk();
      if (command === 0x03) { queue = queue.then(() => run(body.subarray(1).toString('utf8'), [], false)); return; }
      if (command === 0x16) {
        const sql = body.subarray(1).toString('utf8');
        const params = (normalize(sql).match(/\?/g) ?? []).length;
        const id = conn.nextStatement++;
        conn.statements.set(id, { sql, params });
        const head = Buffer.alloc(12);
        head[0] = 0; head.writeUInt32LE(id, 1); head.writeUInt16LE(0, 5); head.writeUInt16LE(params, 7); head[9] = 0; head.writeUInt16LE(0, 10);
        send(head);
        if (params) { for (let i = 0; i < params; i++) send(column('?', VAR_STRING)); sendEof(); }
        return;
      }
      if (command === 0x17) {
        const statement = conn.statements.get(body.readUInt32LE(1));
        if (!statement) return sendErr(1243, 'HY000', 'Unknown prepared statement handler');
        const params = parseParams(statement, body);
        queue = queue.then(() => run(statement.sql, params, true));
        return;
      }
      if (command === 0x19) { conn.statements.delete(body.readUInt32LE(1)); return; }
      if (command === 0x1a) return sendOk();
      sendErr(1047, '08S01', 'Unknown command');
    }

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readUIntLE(0, 3);
        if (buffer.length < 4 + length) break;
        seq = (buffer[3] + 1) & 0xff;
        const body = buffer.subarray(4, 4 + length);
        buffer = buffer.subarray(4 + length);
        onPacket(body);
      }
    });

    // Initial handshake v10.
    const greeting = Buffer.concat([
      Buffer.from([10]), Buffer.from('8.0.0-vibeforge-protocol-fixture\0'),
      (() => { const b = Buffer.alloc(4); b.writeUInt32LE(conn.thread); return b; })(),
      conn.scramble.subarray(0, 8), Buffer.from([0]),
      Buffer.from([CAPS & 0xff, (CAPS >> 8) & 0xff]), Buffer.from([33]), Buffer.from([0x02, 0]),
      Buffer.from([(CAPS >> 16) & 0xff, (CAPS >> 24) & 0xff]), Buffer.from([21]), Buffer.alloc(10),
      conn.scramble.subarray(8), Buffer.from([0]), Buffer.from('mysql_native_password\0'),
    ]);
    seq = 0;
    send(greeting);
  }

  const server = createServer(handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let socketServer = null;
  if (socketPath) {
    socketServer = createServer(handle);
    await new Promise((resolve, reject) => { socketServer.once('error', reject); socketServer.listen(socketPath, resolve); });
  }
  return {
    host: '127.0.0.1', port: server.address().port, user, password, database, socketPath, state,
    connectionCount: () => state.connections,
    dropConnections: () => { for (const socket of sockets) socket.destroy(); },
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
      if (socketServer) { await new Promise((resolve) => socketServer.close(() => resolve())); rmSync(socketPath, { force: true }); }
    },
  };
}
