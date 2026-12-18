// A small in-memory stand-in for the NocoDB v1 REST API, for storage and migration tests. It never talks to a real
// NocoDB. It implements what VibeForge calls: the base table list, table column meta, and record list/get/create/
// update/delete, with xc-token checks, NocoDB-like where/sort/limit/offset, and unknown fields dropped on write.
// Faults can be injected to test errors, a failure part-way and resume.
//
// Library: const fake = await startFakeNocoDB(); fake.url, fake.baseId, fake.token, fake.rows('tasks'), fake.failAfter(...)
// CLI:     node scripts/fake-nocodb.mjs [port]   (prints the URL, base ID and token as JSON; POST /__control for faults)
import http from 'node:http';

const COLUMNS = {
  projects: ['Name', 'Slug', 'Description', 'Status', 'Repository URL', 'Local Path', 'Default Branch', 'Tech Stack', 'AI Context Path', 'Created At', 'Updated At'],
  tasks: ['Project ID', 'Title', 'Description', 'Status', 'Priority', 'Type', 'Estimate Days', 'Estimate Hours', 'Assigned Agent', 'Provider ID', 'Acceptance Criteria', 'Related Files', 'Related Docs', 'Branch Name', 'Progress', 'Dependencies', 'Blocked Reason', 'Sort Order', 'Created At', 'Updated At'],
  task_plans: ['Project ID', 'Task ID', 'Title', 'Objective', 'Scope', 'Out of Scope', 'Plan Steps', 'Risks', 'Dependencies', 'Assumptions', 'Estimated Effort', 'Created By Agent', 'Created At'],
  schedules: ['Project ID', 'Task ID', 'Plan ID', 'Day Index', 'Scheduled Date', 'Title', 'Description', 'Expected Output', 'Status', 'Created At', 'Updated At'],
  daily_logs: ['Project ID', 'Task ID', 'Date', 'Summary', 'Tasks Completed', 'Blockers', 'Notes', 'Created At'],
  weekly_logs: ['Project ID', 'Week Start', 'Week End', 'Summary', 'Goals Met', 'Challenges', 'Notes', 'Created At'],
  agent_runs: ['Project ID', 'Task ID', 'Agent Name', 'Provider ID', 'Model', 'Skill', 'Status', 'Input Summary', 'Output Summary', 'Started At', 'Finished At', 'Error Message', 'Input Tokens', 'Output Tokens', 'Created At'],
  providers: ['Name', 'Type', 'Base URL', 'Default Model', 'Is Active'],
};
const NUMERIC = new Set(['Project ID', 'Task ID', 'Plan ID', 'Day Index', 'Estimate Days', 'Estimate Hours', 'Provider ID', 'Progress', 'Sort Order', 'Input Tokens', 'Output Tokens']);

export async function startFakeNocoDB({ port = 0, token = 'fake-token-for-tests', baseId = 'pFakeBase001', columns = COLUMNS } = {}) {
  const tables = new Map(); // tableId -> { name, columns, rows: Map<id, row>, nextId }
  let n = 0;
  for (const [name, cols] of Object.entries(columns)) {
    const id = `mFake${String(++n).padStart(3, '0')}${name.replace(/_/g, '')}`;
    tables.set(id, { id, name, columns: cols, rows: new Map(), nextId: 1 });
  }
  const faults = []; // { method, table, after, status, times }
  const calls = { POST: 0, PATCH: 0, DELETE: 0, GET: 0 };
  let down = false;
  const byName = (name) => [...tables.values()].find((table) => table.name === name);

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const clean = (table, body) => {
    const out = {};
    for (const [key, value] of Object.entries(body ?? {})) {
      if (!table.columns.includes(key)) continue; // NocoDB ignores fields that are not columns
      out[key] = NUMERIC.has(key) && value !== null && value !== '' ? Number(value) : value;
    }
    return out;
  };
  const shape = (table, row) => {
    const out = { Id: row.Id };
    for (const column of table.columns) out[column] = row[column] ?? null;
    out.CreatedAt = row.CreatedAt;
    out.UpdatedAt = row.UpdatedAt;
    return out;
  };
  const matches = (row, where) => {
    if (!where) return true;
    return where.split('~and').every((part) => {
      const m = /^\((.+?),(eq|neq|like),(.*)\)$/.exec(part.trim());
      if (!m) throw Object.assign(new Error(`unsupported where ${part}`), { status: 400 });
      const value = m[1] === 'Id' ? row.Id : row[m[1]];
      const text = value === null || value === undefined ? '' : String(value);
      if (m[2] === 'eq') return text === m[3];
      if (m[2] === 'neq') return text !== m[3];
      return text.toLowerCase().includes(m[3].replace(/%/g, '').toLowerCase());
    });
  };
  const fault = (method, table) => {
    const entry = faults.find((item) => item.method === method && (!item.table || item.table === table.name));
    if (!entry) return null;
    if (entry.after > 0) { entry.after--; return null; }
    if (--entry.times <= 0) faults.splice(faults.indexOf(entry), 1);
    return entry.status;
  };

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://fake');
    try {
      if (url.pathname === '/__control' && req.method === 'POST') {
        const body = JSON.parse(raw || '{}');
        if (body.down !== undefined) down = Boolean(body.down);
        if (body.fail) faults.push({ times: 1, after: 0, status: 500, ...body.fail });
        if (body.clearFaults) faults.length = 0;
        return send(res, 200, { ok: true, counts: Object.fromEntries([...tables.values()].map((t) => [t.name, t.rows.size])) });
      }
      if (url.pathname === '/__rows' && req.method === 'GET') {
        const table = byName(url.searchParams.get('table'));
        return send(res, 200, { list: table ? [...table.rows.values()].map((row) => shape(table, row)) : [] });
      }
      if (down) return send(res, 503, { msg: 'Service Unavailable' });
      if (req.headers['xc-token'] !== token) return send(res, 401, { msg: 'Invalid token' });
      calls[req.method] = (calls[req.method] ?? 0) + 1;
      let m = /^\/api\/v1\/db\/meta\/projects\/([^/]+)\/tables$/.exec(url.pathname);
      if (m) {
        if (m[1] !== baseId) return send(res, 404, { msg: 'Base not found' });
        return send(res, 200, { list: [...tables.values()].map((t) => ({ id: t.id, title: t.name, table_name: `nc_fake___${t.name}` })) });
      }
      m = /^\/api\/v1\/db\/meta\/tables\/([^/]+)$/.exec(url.pathname);
      if (m) {
        const table = tables.get(m[1]);
        if (!table) return send(res, 404, { msg: 'Table not found' });
        return send(res, 200, { id: table.id, title: table.name, columns: [
          { title: 'Id', column_name: 'id', uidt: 'ID', pk: true, system: false },
          ...table.columns.map((title) => ({ title, column_name: title.toLowerCase().replace(/ /g, '_'), uidt: NUMERIC.has(title) ? 'Number' : 'LongText' })),
          { title: 'CreatedAt', column_name: 'created_at', uidt: 'CreatedTime', system: true },
          { title: 'UpdatedAt', column_name: 'updated_at', uidt: 'LastModifiedTime', system: true },
        ] });
      }
      m = /^\/api\/v1\/db\/data\/noco\/([^/]+)\/([^/]+)(?:\/(\d+))?$/.exec(url.pathname);
      if (!m) return send(res, 404, { msg: 'Not found' });
      if (m[1] !== baseId) return send(res, 404, { msg: 'Base not found' });
      const table = tables.get(m[2]);
      if (!table) return send(res, 404, { msg: 'Table not found' });
      const failed = fault(req.method, table);
      if (failed) return send(res, failed, { msg: 'Injected failure' });
      const id = m[3] ? Number(m[3]) : null;
      const stamp = new Date().toISOString();
      if (req.method === 'GET' && id === null) {
        let rows = [...table.rows.values()].filter((row) => matches(row, url.searchParams.get('where')));
        const sort = url.searchParams.get('sort');
        if (sort) {
          const desc = sort.startsWith('-');
          const key = sort.replace(/^-/, '');
          rows.sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')) * (desc ? -1 : 1));
        }
        const limit = Math.min(Number(url.searchParams.get('limit') || 25), 1000);
        const offset = Number(url.searchParams.get('offset') || 0);
        const page = rows.slice(offset, offset + limit).map((row) => shape(table, row));
        return send(res, 200, { list: page, pageInfo: { totalRows: rows.length, page: Math.floor(offset / limit) + 1, pageSize: limit, isFirstPage: offset === 0, isLastPage: offset + limit >= rows.length } });
      }
      if (req.method === 'POST' && id === null) {
        const row = { ...clean(table, JSON.parse(raw || '{}')), Id: table.nextId++, CreatedAt: stamp, UpdatedAt: stamp };
        table.rows.set(row.Id, row);
        return send(res, 200, shape(table, row));
      }
      const row = id !== null ? table.rows.get(id) : null;
      if (!row) return send(res, 404, { msg: 'Record not found' });
      if (req.method === 'GET') return send(res, 200, shape(table, row));
      if (req.method === 'PATCH') {
        Object.assign(row, clean(table, JSON.parse(raw || '{}')), { UpdatedAt: stamp });
        return send(res, 200, shape(table, row));
      }
      if (req.method === 'DELETE') { table.rows.delete(id); return send(res, 200, 1); }
      return send(res, 405, { msg: 'Method not allowed' });
    } catch (error) {
      return send(res, error.status ?? 500, { msg: error.message });
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, baseId, token, calls,
    rows: (name) => { const table = byName(name); return table ? [...table.rows.values()].map((row) => shape(table, row)) : []; },
    insert: (name, fields) => { const table = byName(name); const stamp = new Date().toISOString(); const row = { ...clean(table, fields), Id: table.nextId++, CreatedAt: stamp, UpdatedAt: stamp }; table.rows.set(row.Id, row); return shape(table, row); },
    /** The next request of this method (optionally to one table) fails with status, after `after` successful ones. */
    failAfter: (method, after, { table, status = 500, times = 1 } = {}) => faults.push({ method, after, table, status, times }),
    setDown: (value) => { down = value; },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fake = await startFakeNocoDB({ port: Number(process.argv[2] || 0) });
  console.log(JSON.stringify({ url: fake.url, baseId: fake.baseId, token: fake.token }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => fake.close().then(() => process.exit(0)));
}
