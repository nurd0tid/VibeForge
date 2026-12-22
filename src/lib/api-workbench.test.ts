// Track C — API Workbench model and format tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addNode, buildPayload, duplicateNode, evaluateAssertions, field, jsonPath, migrateLegacy, moveNode, newRequest, paramsFromUrl,
  readWorkspace, removeNode, requestsUnder, urlWithParams, type Collection, type Environment, type RequestNode,
} from './api-workbench-model.ts';
import { detectImport, parseCurl, parsePostmanCollection, parsePostmanEnvironment, shellWords, toCurl, toPostmanCollection, toPostmanEnvironment } from './api-workbench-formats.ts';

const node = (patch: Partial<RequestNode> = {}): RequestNode => ({ ...newRequest(patch), type: 'request' });

test('api-workbench query rows stay synchronized with the URL and keep disabled rows', () => {
  const rows = paramsFromUrl('https://api.test/items?page=2&tag=a%20b&empty', []);
  assert.deepEqual(rows.map(({ name, value, enabled }) => [name, value, enabled]), [['page', '2', true], ['tag', 'a b', true], ['empty', '', true]]);
  rows[1].enabled = false;
  const url = urlWithParams('https://api.test/items?page=2&tag=a%20b&empty', rows);
  assert.equal(url, 'https://api.test/items?page=2&empty=');
  const reparsed = paramsFromUrl(`${url}&q={{term}}`, rows);
  assert.deepEqual(reparsed.map(({ name, enabled }) => [name, enabled]), [['page', true], ['empty', true], ['q', true], ['tag', false]]);
  assert.equal(urlWithParams('{{base}}/x', [field('q', '{{term}} & more')]), '{{base}}/x?q={{term}}%20%26%20more');
});

test('api-workbench variables resolve with environment precedence and secrets stay as references', () => {
  const collection: Collection = { id: 'c', name: 'C', items: [], variables: [field('base', 'http://collection.test'), field('page', '1')] };
  const environment: Environment = { id: 'env', name: 'Local', variables: [
    { ...field('base', 'http://127.0.0.1:9000'), secret: false },
    { id: 'tokenvar', name: 'token', value: '', enabled: true, secret: true },
  ] };
  const request = newRequest({
    method: 'POST', url: '{{base}}/items?page={{page}}&missing={{nope}}',
    headers: [field('X-Trace', '{{page}}')],
    auth: { type: 'bearer', token: '{{token}}', username: '', password: '', key: '', value: '', in: 'header' },
    body: { mode: 'json', raw: '{"page": {{page}}}', form: [], parts: [] },
  });
  const payload = buildPayload(request, collection, environment);
  assert.equal(payload.url, 'http://127.0.0.1:9000/items?page=1&missing={{nope}}');
  assert.equal(payload.headers[0].value, '1');
  assert.equal(payload.body.raw, '{"page": 1}');
  assert.equal(payload.auth.type, 'bearer');
  assert.equal('token' in payload.auth && payload.auth.token, '{{token}}');
  assert.deepEqual(payload.secretRefs, [{ name: 'token', id: 'tokenvar' }]);
  assert.equal(payload.environmentId, 'env');
  assert.deepEqual(payload.unresolved, ['nope']);
  assert.equal(buildPayload({ ...request, method: 'GET' }, collection, environment).body.mode, 'none');

  const agentRequest = newRequest({ url: 'https://api.test/items', params: [field('page', '2')] });
  assert.equal(buildPayload(agentRequest, null, null).url, 'https://api.test/items?page=2');
});

test('api-workbench folder tree supports add, duplicate, move, remove and runner order', () => {
  let collection: Collection = { id: 'c', name: 'C', items: [], variables: [] };
  const folder = { type: 'folder' as const, id: 'f', name: 'Users', items: [] };
  collection = addNode(collection, null, node({ id: 'r1', name: 'Root' }));
  collection = addNode(collection, null, folder);
  collection = addNode(collection, 'f', node({ id: 'r2', name: 'List users' }));
  collection = addNode(collection, 'f', node({ id: 'r3', name: 'Get user' }));
  const { collection: duplicated, copy } = duplicateNode(collection, 'f');
  assert.equal(copy?.name, 'Users copy');
  assert.notEqual(copy?.id, 'f');
  assert.deepEqual(requestsUnder(duplicated, null).map(({ name }) => name), ['Root', 'List users', 'Get user', 'List users', 'Get user']);
  const ids = requestsUnder(duplicated, null).map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  const moved = moveNode(duplicated, 'r3', -1);
  assert.deepEqual(requestsUnder(moved, 'f').map(({ name }) => name), ['Get user', 'List users']);
  assert.deepEqual(requestsUnder(removeNode(moved, 'f'), null).map(({ name }) => name), ['Root', 'List users', 'Get user']);
});

test('api-workbench stored state is validated, secrets are never restored from state, legacy templates migrate', () => {
  const stored = JSON.stringify({
    version: 2,
    collections: [{ id: 'c', name: 'Stored', variables: [], items: [{ type: 'request', id: 'r', name: 'One', method: 'BOGUS', url: 'http://x.test', timeoutMs: 5 }] }],
    environments: [{ id: 'e', name: 'Env', variables: [{ id: 'v', name: 'token', value: 'leaked', secret: true, enabled: true }] }],
    activeEnvironmentId: 'missing', history: [], tabs: [], activeTabId: null,
  });
  const workspace = readWorkspace(stored);
  const request = workspace.collections[0].items[0] as RequestNode;
  assert.equal(request.method, 'GET');
  assert.equal(request.timeoutMs, 30000);
  assert.equal(workspace.environments[0].variables[0].value, '');
  assert.equal(workspace.activeEnvironmentId, null);
  assert.deepEqual(readWorkspace('{broken').collections, []);
  const legacy = migrateLegacy(JSON.stringify([{ id: 'x', name: 'Old', requests: [{ id: 'y', name: 'Ping', method: 'POST', endpoint: 'https://old.test/ping' }] }]));
  assert.equal(legacy[0].name, 'Old');
  assert.equal((legacy[0].items[0] as RequestNode).url, 'https://old.test/ping');
});

test('api-workbench assertions report pass and fail for status, JSON path, headers, body and time', () => {
  assert.deepEqual(jsonPath({ a: { b: [{ c: 3 }] } }, '$.a.b[0].c'), { found: true, value: 3 });
  assert.deepEqual(jsonPath({ a: [1, 2] }, 'a.1'), { found: true, value: 2 });
  assert.equal(jsonPath({ a: 1 }, '$.b').found, false);
  const response = { status: 201, durationMs: 40, headers: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }], preview: '{"id":7,"tags":["x"],"name":"Ada"}' };
  const results = evaluateAssertions([
    { id: '1', enabled: true, kind: 'status', target: '', expected: '201' },
    { id: '2', enabled: true, kind: 'jsonEquals', target: '$.id', expected: '7' },
    { id: '3', enabled: true, kind: 'jsonEquals', target: '$.name', expected: 'Ada' },
    { id: '4', enabled: true, kind: 'jsonExists', target: '$.tags[0]', expected: '' },
    { id: '5', enabled: true, kind: 'headerContains', target: 'content-type', expected: 'json' },
    { id: '6', enabled: true, kind: 'timeBelow', target: '', expected: '10' },
    { id: '7', enabled: true, kind: 'bodyContains', target: '', expected: 'Ada' },
    { id: '8', enabled: false, kind: 'status', target: '', expected: '500' },
  ], response);
  assert.deepEqual(results.map(({ passed }) => passed), [true, true, true, true, true, false, true]);
  assert.equal(results[5].actual, '40 ms');
});

test('api-workbench cURL import understands quoting, headers, auth, JSON, form and multipart', () => {
  assert.deepEqual(shellWords(`curl -H 'A: b c' "x\\"y" $'n\\tm' plain\\ word`), ['curl', '-H', 'A: b c', 'x"y', 'n\tm', 'plain word']);
  const json = parseCurl(`curl -X PATCH 'https://api.test/items/1?x=1' \\\n  -H 'Content-Type: application/json' -H "X-Trace: abc" \\\n  --data-raw '{"name":"it'\\''s"}' -u demo:pass --compressed`);
  assert.equal(json.request.method, 'PATCH');
  assert.equal(json.request.body.mode, 'json');
  assert.equal(json.request.body.raw, `{"name":"it's"}`);
  assert.equal(json.request.auth.type, 'basic');
  assert.equal(json.request.auth.username, 'demo');
  assert.deepEqual(json.request.params.map(({ name, value }) => [name, value]), [['x', '1']]);
  assert.deepEqual(json.warnings, []);
  const form = parseCurl('curl https://api.test/login -d user=ada -d note=hello%20there');
  assert.equal(form.request.method, 'POST');
  assert.deepEqual(form.request.body.form.map(({ name, value }) => [name, value]), [['user', 'ada'], ['note', 'hello there']]);
  const multipart = parseCurl('curl -F title=Report -F "file=@/home/demo/report.pdf;type=application/pdf" https://api.test/upload -L -k');
  assert.equal(multipart.request.body.mode, 'multipart');
  assert.equal(multipart.request.body.parts[1].fileName, 'report.pdf');
  assert.equal(multipart.request.body.parts[1].contentType, 'application/pdf');
  assert.equal(multipart.warnings.length, 3);
  const get = parseCurl('curl -G https://api.test/search --data-urlencode "q=a b"');
  assert.equal(get.request.method, 'GET');
  assert.equal(get.request.url, 'https://api.test/search?q=a%20b');
  assert.throws(() => parseCurl('wget x'), /starts with curl/);
  assert.throws(() => parseCurl(`curl 'unterminated`), /unclosed/);
});

test('api-workbench cURL export round-trips through import', () => {
  const request = newRequest({
    method: 'POST', url: '{{base}}/items?debug=1', params: [field('debug', '1'), field('off', 'x', false)],
    headers: [field('Accept', 'application/json'), field('X-Off', 'no', false)],
    auth: { type: 'bearer', token: '{{token}}', username: '', password: '', key: '', value: '', in: 'header' },
    body: { mode: 'json', raw: `{"quote":"it's"}`, form: [], parts: [] },
  });
  const command = toCurl(request);
  assert.match(command, /^curl -X POST '\{\{base\}\}\/items\?debug=1'/);
  assert.doesNotMatch(command, /X-Off/);
  const back = parseCurl(command).request;
  assert.equal(back.method, 'POST');
  assert.equal(back.url, '{{base}}/items?debug=1');
  assert.equal(back.body.raw, `{"quote":"it's"}`);
  assert.ok(back.headers.some(({ name, value }) => name === 'Authorization' && value === 'Bearer {{token}}'));
});

test('api-workbench Postman v2.1 export and import round-trip folders, bodies, auth, variables and assertions', () => {
  const collection: Collection = {
    id: 'c', name: 'Fixture API', variables: [field('base', 'http://127.0.0.1:9000')],
    items: [
      node({ name: 'Health', url: '{{base}}/health', tests: [{ id: 't', enabled: true, kind: 'status', target: '', expected: '200' }] }),
      { type: 'folder', id: 'f', name: 'Users', items: [
        node({ name: 'Create', method: 'POST', url: '{{base}}/users?notify=1', params: [field('notify', '1'), field('dry', 'true', false)],
          auth: { type: 'bearer', token: 'literal-token-value', username: '', password: '', key: '', value: '', in: 'header' },
          headers: [field('Authorization', 'Basic literal'), field('X-Trace', 'abc')],
          body: { mode: 'json', raw: '{"name":"Ada"}', form: [], parts: [] },
          tests: [
            { id: 'a', enabled: true, kind: 'jsonEquals', target: '$.user.name', expected: '"Ada"' },
            { id: 'b', enabled: false, kind: 'timeBelow', target: '', expected: '500' },
            { id: 'c', enabled: true, kind: 'headerContains', target: 'content-type', expected: 'json' },
          ] }),
        node({ name: 'Upload', method: 'POST', url: '{{base}}/upload', auth: { type: 'apikey', key: 'X-Key', value: '{{apiKey}}', in: 'header', token: '', username: '', password: '' },
          body: { mode: 'multipart', raw: '', form: [], parts: [
            { ...field('title', 'Doc'), kind: 'text', fileName: '', contentType: '', size: 0 },
            { ...field('file', ''), kind: 'file', fileName: 'a.txt', contentType: 'text/plain', size: 3 },
          ] } }),
        node({ name: 'Login', method: 'POST', url: '{{base}}/login', body: { mode: 'form', raw: '', form: [field('user', 'ada'), field('skip', '1', false)], parts: [] } }),
      ] },
    ],
  };
  const { json, droppedCredentials } = toPostmanCollection(collection);
  assert.equal(droppedCredentials, 2);
  assert.doesNotMatch(json, /literal-token-value|Basic literal/);
  const parsed = JSON.parse(json);
  assert.equal(parsed.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
  assert.ok(parsed.item[0].event[0].script.exec.some((line: string) => line.includes('pm.response.to.have.status(200)')));
  const { collection: back, warnings } = parsePostmanCollection(json);
  assert.ok(warnings.some((warning) => warning.includes('chosen again')));
  assert.equal(back.name, 'Fixture API');
  assert.deepEqual(back.variables.map(({ name, value }) => [name, value]), [['base', 'http://127.0.0.1:9000']]);
  const folder = back.items[1];
  assert.equal(folder.type, 'folder');
  if (folder.type !== 'folder') return;
  const [create, upload, login] = folder.items as RequestNode[];
  assert.equal(create.url, '{{base}}/users?notify=1');
  assert.deepEqual(create.params.map(({ name, enabled }) => [name, enabled]), [['notify', true], ['dry', false]]);
  assert.equal(create.body.mode, 'json');
  assert.equal(create.auth.type, 'bearer');
  assert.equal(create.auth.token, '');
  assert.deepEqual(create.tests.map(({ kind, target, expected, enabled }) => [kind, target, expected, enabled]), [
    ['jsonEquals', '$.user.name', '"Ada"', true], ['timeBelow', '', '500', false], ['headerContains', 'content-type', 'json', true],
  ]);
  assert.equal(upload.auth.type, 'apikey');
  assert.equal(upload.auth.value, '{{apiKey}}');
  assert.deepEqual(upload.body.parts.map(({ kind, name, fileName }) => [kind, name, fileName]), [['text', 'title', ''], ['file', 'file', 'a.txt']]);
  assert.deepEqual(login.body.form.map(({ name, enabled }) => [name, enabled]), [['user', true], ['skip', false]]);
  // A second export of the imported collection is stable.
  const again = JSON.parse(toPostmanCollection(back).json);
  delete again.info._postman_id; delete parsed.info._postman_id;
  assert.deepEqual(again, parsed);
});

test('api-workbench imports foreign Postman features with explicit warnings and inherited auth', () => {
  const foreign = JSON.stringify({
    info: { name: 'Foreign', schema: 'https://schema.getpostman.com/json/collection/v2.0.0/collection.json' },
    auth: { type: 'bearer', bearer: { token: '{{token}}' } },
    item: [
      { name: 'String request', request: 'https://api.test/a' },
      { name: 'Scripted', request: { method: 'POST', url: { raw: 'https://api.test/b' }, body: { mode: 'graphql', graphql: {} } },
        event: [{ listen: 'test', script: { exec: ['pm.test("ok", function () {', '  pm.response.to.have.status(202);', '  pm.expect(1).to.eql(1);', '});'] } },
          { listen: 'prerequest', script: { exec: ['pm.variables.set("x", 1)'] } }] },
      { name: 'Digest', request: { method: 'GET', url: 'https://api.test/c', auth: { type: 'digest' } } },
    ],
  });
  const { collection, warnings } = parsePostmanCollection(foreign);
  const [plain, scripted, digest] = collection.items as RequestNode[];
  assert.equal(plain.auth.type, 'bearer');
  assert.equal(plain.auth.token, '{{token}}');
  assert.deepEqual(scripted.tests.map(({ expected }) => expected), ['202']);
  assert.equal(digest.auth.type, 'none');
  // GraphQL bodies are imported as GraphQL requests; custom scripts, pre-request scripts and digest auth still warn.
  assert.equal(scripted.kind, 'graphql');
  assert.equal(warnings.length, 3);
  assert.throws(() => parsePostmanCollection('{"info":{}}'), /Postman Collection/);
});

test('api-workbench environments export without secret values and import secrets separately', () => {
  const environment: Environment = { id: 'e', name: 'Staging', variables: [
    { ...field('base', 'https://staging.test'), secret: false }, { id: 's', name: 'token', value: '', enabled: true, secret: true },
  ] };
  const exported = toPostmanEnvironment(environment);
  assert.match(exported, /"type": "secret"/);
  const imported = parsePostmanEnvironment(JSON.stringify({ name: 'Imported', values: [
    { key: 'base', value: 'http://x.test', enabled: true }, { key: 'token', value: 'fixture-secret', type: 'secret', enabled: true },
  ] }));
  const secret = imported.environment.variables.find(({ name }) => name === 'token')!;
  assert.equal(secret.value, '');
  assert.equal(imported.secretValues.get(secret.id), 'fixture-secret');
  assert.equal(detectImport(exported).kind, 'environment');
  assert.equal(detectImport('curl https://api.test').kind, 'request');
  assert.throws(() => detectImport('{"a":1}'), /neither/);
});
