import assert from 'node:assert/strict';
import test from 'node:test';
import type { ApiCall } from './flutter-builder/api.ts';
import { backendWarnings, boundSql, impliedVariables, serverKeyProblem, sqlStatements, startingPaths, type BackendOperation, type BackendSettings } from './flutter-builder/backend.ts';
import { generate } from './flutter-builder/dart.ts';
import { applyOperations, createDocument, validate, type BuilderOperation } from './flutter-builder/model.ts';

const start = () => { let next = 0; return createDocument('App', () => `w${++next}`); };
const call = (name: string, extra: Partial<ApiCall>): BuilderOperation => {
  const operation = extra.operation;
  return { type: 'setApiCall', call: { id: name.replace(/\W/g, '-'), name, method: 'GET', url: '', headers: [], params: [], body: '', variables: operation ? impliedVariables(operation, []) : [], paths: operation ? startingPaths(operation) : [], ...extra } };
};
const settings = (backend: BackendSettings): BuilderOperation => ({ type: 'setBackend', backend });
const op = (name: string, operation: BackendOperation) => call(name, { operation });
const notes: BackendSettings = { database: { file: 'notes.db', versions: ['CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)'] } };
const supabase: BackendSettings = { supabase: { url: 'http://127.0.0.1:1', key: 'sb_publishable_fixture' } };
const firebase: BackendSettings = { firebase: { projectId: 'fixture-app', apiKey: 'fixture-web-key' } };
const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.c2ln`;
const source = (document: Parameters<typeof generate>[0], path: string) => generate(document).find((file) => file.path === path)?.content ?? '';

test('SQL is split and bound without touching quotes, comments or trigger bodies', () => {
  assert.deepEqual(sqlStatements("INSERT INTO a VALUES ('x;y'); -- note; here\nSELECT 1;"), ["INSERT INTO a VALUES ('x;y')", 'SELECT 1']);
  assert.equal(sqlStatements('CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE a SET b = 1; END; SELECT 1').length, 2);
  assert.deepEqual(boundSql("SELECT * FROM a WHERE b = [b] AND c = '[c]' OR d = [b];"), { sql: "SELECT * FROM a WHERE b = ? AND c = '[c]' OR d = ?", variables: ['b', 'b'] });
});

test('a local database needs a schema, one statement per operation, and the right kind of statement', () => {
  const read = op('Read notes', { kind: 'sqlQuery', sql: 'SELECT id, title FROM notes WHERE title LIKE [search]' });
  assert.throws(() => applyOperations(start(), [read]), /local database.*Backend settings/);
  const document = applyOperations(start(), [settings(notes), read]);
  assert.deepEqual(document.api!.calls[0].variables, [{ name: 'search', type: 'String', initial: '' }]);
  const file = source(document, 'lib/vibeforge/api_calls.dart');
  assert.match(file, /WHERE title LIKE \?/);
  for (const [kind, sql, message] of [['sqlQuery', 'DELETE FROM notes', /starts with SELECT/], ['sqlRun', 'DROP TABLE notes', /starts with INSERT/], ['sqlRun', 'DELETE FROM notes; DELETE FROM notes', /one SQL statement/]] as const) {
    assert.throws(() => applyOperations(document, [op('Bad', { kind, sql })]), message);
  }
  assert.throws(() => applyOperations(start(), [settings({ database: { file: '../x.db', versions: ['SELECT 1'] } })]), /file name/);
  assert.throws(() => applyOperations(start(), [settings({ database: { file: 'x.db', versions: ['COMMIT'] } })]), /one transaction/);
  assert.throws(() => applyOperations(document, [{ type: 'setBackend', backend: null }]), /local database/, 'settings in use cannot be removed');
  assert.deepEqual(validate(JSON.parse(JSON.stringify(document))), document);
});

test('a secret stays on the private server and out of every app file', () => {
  const secret = { headers: [{ name: 'X-Rates-Key', value: '[secret:RATES_KEY]' }], url: 'https://rates.example.test/latest' };
  assert.throws(() => applyOperations(start(), [call('Get rate', secret)]), /Keep private/);
  assert.throws(() => applyOperations(start(), [call('Get rate', { ...secret, private: true })]), /private API server/);
  const document = applyOperations(start(), [settings({ server: { url: 'http://127.0.0.1:1' } }), call('Get rate', { ...secret, private: true })]);
  const files = generate(document);
  assert.match(files.find((file) => file.path === 'vibeforge_server/server.dart')!.content, /RATES_KEY/);
  for (const file of files.filter((entry) => entry.path.startsWith('lib/'))) {
    for (const hidden of ['RATES_KEY', 'X-Rates-Key', 'rates.example.test']) assert.ok(!file.content.includes(hidden), `${file.path} names ${hidden}`);
  }
  const bad = { ...secret, headers: [{ name: 'X', value: '[secret:lower]' }], private: true as const };
  assert.throws(() => applyOperations(document, [call('Other', bad)]), /capital letters/);
});

test('server keys are refused and fixed credentials are warned about', () => {
  assert.match(serverKeyProblem(`sb_secret_${'x'.repeat(8)}`)!, /secret key/);
  assert.match(serverKeyProblem(jwt('service_role'))!, /service_role/);
  assert.equal(serverKeyProblem(jwt('anon')), undefined);
  assert.throws(() => applyOperations(start(), [settings({ supabase: { url: 'http://127.0.0.1:1', key: jwt('service_role') } })]), /service_role/);
  const document = applyOperations(start(), [call('Rates', { url: 'https://rates.example.test', headers: [{ name: 'Authorization', value: 'Bearer fixture-credential' }] })]);
  assert.match(backendWarnings(document)[0].message, /Authorization of Rates.*Keep private/);
  const bound = applyOperations(start(), [call('Rates', { url: 'https://rates.example.test', headers: [{ name: 'Authorization', value: 'Bearer [token]' }], variables: [{ name: 'token', type: 'String', initial: '' }] })]);
  assert.deepEqual(backendWarnings(bound), []);
});

test('updates and deletes without a filter, and mixed sign-in providers, are refused', () => {
  const document = applyOperations(start(), [settings({ ...supabase, ...firebase })]);
  assert.throws(() => applyOperations(document, [op('Clear', { kind: 'supabaseDelete', target: 'tasks' })]), /delete every row/);
  const signIn = (kind: 'supabaseSignIn' | 'firebaseSignIn') => op(kind, { kind, fields: [{ name: 'email', type: 'String', value: '[email]' }, { name: 'password', type: 'String', value: '[password]' }] });
  assert.throws(() => applyOperations(document, [signIn('supabaseSignIn'), signIn('firebaseSignIn')]), /already signs in with Supabase/);
  const fixed = op('In', { kind: 'supabaseSignIn', fields: [{ name: 'email', type: 'String', value: '[email]' }, { name: 'password', type: 'String', value: 'typed' }] });
  assert.throws(() => applyOperations(document, [fixed]), /never from a fixed value/);
  assert.throws(() => applyOperations(document, [op('Read', { kind: 'firestoreGet', target: 'notes' })]), /document path/);
});

test('a field used with two types is reported', () => {
  const query = (name: string, type: 'String' | 'int') => op(name, { kind: 'firestoreQuery', target: 'notes', filters: [{ name: 'rank', op: '==', type, value: '1' }] });
  const document = applyOperations(start(), [settings(firebase), query('One', 'int'), query('Two', 'String')]);
  assert.match(backendWarnings(document)[0].message, /notes\.rank is String in Two but int in One/);
});

test('a protected page needs another page to sign in on', () => {
  let document = start();
  const home = document.startPageId;
  assert.throws(() => applyOperations(document, [{ type: 'setPageSignIn', pageId: home, required: true }]), /sign-in page/);
  assert.throws(() => applyOperations(document, [settings({ signInPage: home }), { type: 'setPageSignIn', pageId: home, required: true }]), /cannot require sign-in itself/);
  document = applyOperations(document, [settings({ signInPage: home })]);
  assert.equal(document.backend!.signInPage, home);
});
