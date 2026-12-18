// Local stand-ins for the services that generated apps talk to: Supabase (PostgREST and Auth), Firebase (Firestore REST,
// Identity Toolkit and Secure Token), a developer's own sign-in backend and a paid rates service that needs a key.
// All data is fictional and in memory. It follows the documented request and error formats, so it checks the generated
// client; it is not evidence about the real services.
// Usage: node scripts/flutter-builder-backend-standin.mjs [port]   (prints its address; port 0 picks a free one)
import http from 'node:http';

const users = { 'ana@example.test': { id: 'user-ana', password: 'blue-river-7' }, 'bo@example.test': { id: 'user-bo', password: 'green-hill-8' } };
export const anonKey = 'sb_publishable_fixture_0001';
export const firebaseKey = 'fixture-web-api-key-0001';
const state = {
  tasks: new Map(), documents: new Map(), tokens: new Map(), refresh: new Map(), log: [], unlocked: false, next: 1, tokenSeconds: 3600, refuseRefresh: false,
};
const columns = { id: 'text', title: 'text', priority: 'int', price: 'float', done: 'bool', due: 'timestamp', owner: 'text' };
function reset() {
  state.tasks.clear(); state.documents.clear(); state.tokens.clear(); state.refresh.clear(); state.log.length = 0;
  Object.assign(state, { unlocked: false, next: 1, tokenSeconds: 3600, refuseRefresh: false });
  for (const [id, title, priority, done] of [['t1', 'Water the plants', 2, false], ['t2', 'Pay the rent', 5, false], ['t3', 'Call Ana', 4, true]]) state.tasks.set(id, { id, title, priority, price: 1.5, done, due: '2026-12-20T09:00:00Z', owner: 'user-ana' });
  for (const [id, title, priority] of [['n1', 'Garden', 2], ['n2', 'Rent', 5], ['n3', 'Phone', 4]]) state.documents.set(`notes/${id}`, { title: { stringValue: title }, priority: { integerValue: String(priority) }, tags: { arrayValue: { values: [{ stringValue: 'home' }] } } });
}
reset();

const session = (email) => {
  const n = state.next++;
  const user = users[email];
  const [token, refresh] = [`session-token-${n}`, `refresh-token-${n}`];
  state.tokens.set(token, { user, email, ends: Date.now() + state.tokenSeconds * 1000 });
  state.refresh.set(refresh, email);
  return { token, refresh, user, email };
};
const reply = (status, body, headers = {}) => ({ status, body, headers });
const bearer = (request) => /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
const known = (token) => { const found = token && state.tokens.get(token); return found && found.ends > Date.now() ? found : undefined; };

function supabase(request, url, body) {
  if (request.headers.apikey !== anonKey) return reply(401, { message: 'Invalid API key' });
  const token = bearer(request);
  if (url.pathname === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      const email = state.refresh.get(body.refresh_token);
      if (!email || state.refuseRefresh) return reply(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
      state.refresh.delete(body.refresh_token);
      const next = session(email);
      return reply(200, { access_token: next.token, token_type: 'bearer', expires_in: state.tokenSeconds, refresh_token: next.refresh, user: { id: next.user.id, email } });
    }
    const user = users[body.email];
    if (!user || user.password !== body.password) return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    const next = session(body.email);
    return reply(200, { access_token: next.token, token_type: 'bearer', expires_in: state.tokenSeconds, refresh_token: next.refresh, user: { id: user.id, email: body.email } });
  }
  if (url.pathname === '/auth/v1/signup') {
    if (users[body.email]) return reply(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
    return reply(200, { id: 'user-new', email: body.email, confirmation_sent_at: '2026-12-18T00:00:00Z' });
  }
  if (url.pathname === '/auth/v1/logout') { state.tokens.delete(token); return reply(204, undefined); }
  if (url.pathname === '/auth/v1/user') return known(token) ? reply(200, { id: known(token).user.id }) : reply(401, { msg: 'invalid JWT' });
  if (token && !known(token)) return reply(401, { code: 'PGRST301', message: 'JWT expired' });
  const user = known(token)?.user;
  const denied = reply(user ? 403 : 401, { code: '42501', message: 'new row violates row-level security policy for table "tasks"' });
  if (url.pathname === '/rest/v1/rpc/open_priority_total') {
    if (!user) return reply(401, { code: '42501', message: 'permission denied for function open_priority_total' });
    if (!Number.isInteger(body.min_priority)) return reply(400, { code: '22P02', message: 'invalid input syntax for type integer' });
    return reply(200, [...state.tasks.values()].filter((row) => !row.done && row.priority >= body.min_priority).reduce((sum, row) => sum + row.priority, 0));
  }
  if (url.pathname !== '/rest/v1/tasks') return reply(404, { code: 'PGRST205', message: `Could not find the table '${url.pathname.slice(9)}' in the schema cache` });
  const checks = [];
  for (const [name, raw] of url.searchParams) {
    if (['order', 'limit', 'on_conflict', 'select'].includes(name)) continue;
    if (!columns[name]) return reply(400, { code: '42703', message: `column tasks.${name} does not exist` });
    const [, op, text] = /^(\w+)\.([\s\S]*)$/.exec(raw) ?? [];
    if (columns[name] === 'int' && !/^-?\d+$/.test(text)) return reply(400, { code: '22P02', message: `invalid input syntax for type integer: "${text}"` });
    const value = columns[name] === 'int' || columns[name] === 'float' ? Number(text) : columns[name] === 'bool' ? text === 'true' : text;
    const pattern = op === 'ilike' && new RegExp(`^${text.replace(/\\(.)|([*%])|(_)|([.*+?^${}()|[\]])/g, (_, literal, any, one, special) => (literal ? `\\u{${literal.codePointAt(0).toString(16)}}` : any ? '.*' : one ? '.' : `\\${special}`))}$`, 'iu');
    const compare = { eq: (a) => a === value, neq: (a) => a !== value, gt: (a) => a > value, gte: (a) => a >= value, lt: (a) => a < value, lte: (a) => a <= value, ilike: (a) => pattern.test(a) }[op];
    if (!compare) return reply(400, { code: 'PGRST100', message: 'failed to parse filter' });
    checks.push((row) => compare(row[name]));
  }
  const matching = () => [...state.tasks.values()].filter((row) => checks.every((check) => check(row)));
  if (request.method === 'GET') {
    let rows = matching();
    const [by, direction] = (url.searchParams.get('order') ?? '').split('.');
    if (by) rows = rows.sort((a, b) => (a[by] < b[by] ? -1 : a[by] > b[by] ? 1 : 0) * (direction === 'desc' ? -1 : 1));
    return reply(200, rows.slice(0, Number(url.searchParams.get('limit') ?? 1000)));
  }
  if (!user) return denied;
  for (const [name, value] of Object.entries(body ?? {})) {
    if (!columns[name]) return reply(400, { code: 'PGRST204', message: `Could not find the '${name}' column of 'tasks' in the schema cache` });
    if (columns[name] === 'int' && !Number.isInteger(value)) return reply(400, { code: '22P02', message: 'invalid input syntax for type integer' });
  }
  // Row policy: a user writes only rows they own; a row of someone else is hidden from changes.
  const own = () => matching().filter((row) => row.owner === user.id);
  if (request.method === 'DELETE') { const rows = own(); rows.forEach((row) => state.tasks.delete(row.id)); return reply(200, rows); }
  if (request.method === 'PATCH') { const rows = own(); rows.forEach((row) => Object.assign(row, body)); return reply(200, rows); }
  if (body.owner !== user.id) return denied;
  const id = body.id ?? `t${state.tasks.size + 1}`;
  if (!body.title) return reply(400, { code: '23502', message: 'null value in column "title" violates not-null constraint' });
  const existing = state.tasks.get(id);
  if (existing && !(request.headers.prefer ?? '').includes('merge-duplicates')) return reply(409, { code: '23505', message: 'duplicate key value violates unique constraint "tasks_pkey"' });
  if (existing && existing.owner !== user.id) return denied;
  const row = { priority: 0, price: 0, done: false, due: null, ...existing, ...body, id };
  state.tasks.set(id, row);
  return reply(existing ? 200 : 201, request.headers.accept === 'application/vnd.pgrst.object+json' ? row : [row]);
}

const google = (status, code, message) => reply(status, { error: { code: status, message, status: code } });
function identity(url, body) {
  if (url.searchParams.get('key') !== firebaseKey) return google(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.');
  if (url.pathname.endsWith('securetoken.googleapis.com/v1/token')) {
    const email = state.refresh.get(body.refresh_token);
    if (!email || state.refuseRefresh || body.grant_type !== 'refresh_token') return google(400, 'INVALID_ARGUMENT', 'INVALID_REFRESH_TOKEN');
    const next = session(email);
    return reply(200, { id_token: next.token, refresh_token: next.refresh, expires_in: String(state.tokenSeconds), user_id: next.user.id });
  }
  if (url.pathname.endsWith(':lookup')) return known(body.idToken) ? reply(200, { users: [{ localId: known(body.idToken).user.id }] }) : google(400, 'INVALID_ARGUMENT', 'INVALID_ID_TOKEN');
  if (url.pathname.endsWith(':signUp')) {
    if (users[body.email]) return google(400, undefined, 'EMAIL_EXISTS');
    if (String(body.password).length < 6) return google(400, undefined, 'WEAK_PASSWORD : Password should be at least 6 characters');
    users[body.email] = { id: `user-${Object.keys(users).length + 1}`, password: body.password };
  } else if (users[body.email]?.password !== body.password || !users[body.email]) return google(400, undefined, 'INVALID_LOGIN_CREDENTIALS');
  const next = session(body.email);
  return reply(200, { localId: next.user.id, email: body.email, idToken: next.token, refreshToken: next.refresh, expiresIn: String(state.tokenSeconds) });
}

const root = 'projects/fixture-app-1/databases/(default)/documents';
const plain = (value) => { const [type, content] = Object.entries(value ?? { nullValue: null })[0]; return { type: ['integerValue', 'doubleValue'].includes(type) ? 'number' : type, value: type === 'integerValue' ? Number(content) : content }; };
function firestore(request, url, body) {
  const token = bearer(request);
  if (token && !known(token)) return google(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.');
  const user = known(token)?.user;
  const path = decodeURIComponent(url.pathname.slice(`/v1/${root}`.length)).replace(/^\//, '');
  const doc = (name) => ({ name: `${root}/${name}`, fields: state.documents.get(name), createTime: '2026-12-18T00:00:00Z', updateTime: '2026-12-18T00:00:00Z' });
  const deny = google(403, 'PERMISSION_DENIED', 'Missing or insufficient permissions.');
  // Rules: anyone reads notes, signed-in users write them, and nobody writes "locked" until the fixture unlocks it.
  const mayWrite = (name) => Boolean(user) && (!name.startsWith('locked') || state.unlocked);
  if (path.endsWith(':runQuery')) {
    const query = body.structuredQuery;
    const collection = [path.slice(0, -':runQuery'.length).replace(/\/$/, ''), query.from[0].collectionId].filter(Boolean).join('/');
    const filters = query.where?.compositeFilter?.filters ?? (query.where ? [query.where] : []);
    const [order] = query.orderBy ?? [];
    if (order && filters.some(({ fieldFilter }) => fieldFilter.field.fieldPath !== order.field.fieldPath)) return reply(400, [{ error: { code: 400, status: 'FAILED_PRECONDITION', message: 'The query requires an index. You can create it here: https://console.firebase.google.com/fixture' } }]);
    const rows = [...state.documents].filter(([name]) => name.startsWith(`${collection}/`) && name.split('/').length === collection.split('/').length + 1).filter(([, fields]) => filters.every(({ fieldFilter }) => {
      const stored = plain(fields[fieldFilter.field.fieldPath]);
      const wanted = plain(fieldFilter.value);
      if (fieldFilter.op === 'ARRAY_CONTAINS') return stored.type === 'arrayValue' && (stored.value.values ?? []).some((item) => plain(item).type === wanted.type && plain(item).value === wanted.value);
      if (stored.type !== wanted.type) return false;
      return { EQUAL: stored.value === wanted.value, NOT_EQUAL: stored.value !== wanted.value, LESS_THAN: stored.value < wanted.value, LESS_THAN_OR_EQUAL: stored.value <= wanted.value, GREATER_THAN: stored.value > wanted.value, GREATER_THAN_OR_EQUAL: stored.value >= wanted.value }[fieldFilter.op];
    }));
    if (order) rows.sort(([, a], [, b]) => (plain(a[order.field.fieldPath]).value < plain(b[order.field.fieldPath]).value ? -1 : 1) * (order.direction === 'DESCENDING' ? -1 : 1));
    const found = rows.slice(0, query.limit ?? rows.length).map(([name]) => ({ document: doc(name), readTime: '2026-12-18T00:00:00Z' }));
    return reply(200, found.length ? found : [{ readTime: '2026-12-18T00:00:00Z' }]);
  }
  if (request.method === 'POST') {
    const name = `${path}/${url.searchParams.get('documentId') ?? `auto${state.next++}`}`;
    if (!mayWrite(name)) return deny;
    if (state.documents.has(name)) return google(409, 'ALREADY_EXISTS', 'Document already exists');
    state.documents.set(name, body.fields);
    return reply(200, doc(name));
  }
  if (request.method === 'GET') return state.documents.has(path) ? reply(200, doc(path)) : google(404, 'NOT_FOUND', `Document "${path}" not found.`);
  if (!mayWrite(path)) return deny;
  if (!state.documents.has(path) && url.searchParams.get('currentDocument.exists') === 'true') return google(404, 'NOT_FOUND', 'No document to update');
  if (request.method === 'DELETE') { state.documents.delete(path); return reply(200, {}); }
  const mask = url.searchParams.getAll('updateMask.fieldPaths');
  if (typeof body.fields.priority?.integerValue === 'string' && !/^-?\d+$/.test(body.fields.priority.integerValue)) return google(400, 'INVALID_ARGUMENT', 'Invalid value');
  state.documents.set(path, { ...state.documents.get(path), ...Object.fromEntries(mask.map((name) => [name, body.fields[name]])) });
  return reply(200, doc(path));
}

function other(request, url, body) {
  if (url.pathname === '/own/login') {
    const user = users[body.email];
    if (user?.password !== body.password || !user) return reply(401, { message: 'Wrong email or password' });
    return reply(200, { token: session(body.email).token, userId: user.id, expiresIn: state.tokenSeconds });
  }
  if (url.pathname === '/own/profile') return known(bearer(request)) ? reply(200, { name: known(bearer(request)).email.split('@')[0] }) : reply(401, { message: 'Token refused' });
  if (url.pathname === '/own/public') return reply(200, { name: 'everyone' });
  // A paid service that needs a key; its answer repeats the key, as careless services do.
  if (url.pathname === '/rates/latest') {
    if (request.headers['x-rates-key'] !== process.env.STANDIN_RATES_KEY) return reply(401, { message: 'Bad key' });
    return reply(200, { base: url.searchParams.get('base'), rate: 15800.5, usedKey: request.headers['x-rates-key'] });
  }
  if (url.pathname === '/__state') return reply(200, { tasks: [...state.tasks.values()], documents: Object.fromEntries(state.documents), log: state.log });
  if (url.pathname === '/__control') {
    if (body.reset) reset();
    for (const key of ['unlocked', 'tokenSeconds', 'refuseRefresh']) if (key in body) state[key] = body[key];
    if (body.expireTokens) for (const token of state.tokens.values()) token.ends = 0;
    return reply(200, {});
  }
  return reply(404, { message: 'Not found' });
}

export function startStandin(port = 0) {
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url, 'http://standin');
    let answer;
    try {
      const body = !text ? undefined : (request.headers['content-type'] ?? '').includes('urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text);
      if (!url.pathname.startsWith('/__')) state.log.push({ method: request.method, path: url.pathname + url.search, authorization: request.headers.authorization, body: text });
      answer = /^\/(rest|auth)\/v1\//.test(url.pathname) ? supabase(request, url, body)
        : url.pathname.startsWith('/identitytoolkit.') || url.pathname.startsWith('/securetoken.') ? identity(url, body)
          : url.pathname.startsWith(`/v1/${root}`) || decodeURIComponent(url.pathname).startsWith(`/v1/${root}`) ? firestore(request, url, body) : other(request, url, body);
    } catch (error) { answer = reply(500, { message: String(error) }); }
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    response.writeHead(request.method === 'OPTIONS' ? 204 : answer.status, { 'content-type': 'application/json', connection: 'close', ...cors, ...answer.headers });
    response.end(request.method === 'OPTIONS' || answer.body === undefined ? undefined : JSON.stringify(answer.body));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const server = await startStandin(Number(process.argv[2] ?? 0));
  console.log(`http://127.0.0.1:${server.address().port}`);
}
