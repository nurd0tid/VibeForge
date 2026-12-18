import assert from 'node:assert/strict';
import test from 'node:test';
import { testRequest } from './flutter-builder/api.ts';
import { generate } from './flutter-builder/dart.ts';
import { applyOperations, createDocument } from './flutter-builder/model.ts';
import type { Environments } from './flutter-builder/environments.ts';

const value: Environments = {
  active: 'dev', variables: [{ name: 'apiBase' }, { name: 'banner' }, { name: 'apiKey', private: true }],
  environments: [
    { id: 'dev', name: 'Development', values: { apiBase: 'http://127.0.0.1:4001', banner: 'Dev "build"' } },
    { id: 'stage', name: 'Staging', values: { apiBase: 'http://127.0.0.1:4002', banner: 'Staging' } },
  ],
};
let next = 0;
const app = () => applyOperations(createDocument('Shop', () => `w${++next}`), [
  { type: 'setEnvironments', value },
  { type: 'setApiGroup', group: { id: 'g', name: 'Shop API', baseUrl: '[env:apiBase]/v1', headers: [{ name: 'x-key', value: '[env:apiKey]' }] } },
  { type: 'setApiCall', call: { id: 'c', name: 'Find', group: 'g', method: 'POST', url: '/items/[id]', headers: [], params: [], body: '{"from": "[env:banner]", "id": <id>}', variables: [{ name: 'id', type: 'int', initial: 1 }], paths: [] } },
]);
const file = (document: ReturnType<typeof app>, name: string) => generate(document).find((entry) => entry.path.endsWith(`/${name}`))!.content;

test('only the active environment is generated, and private values never are', () => {
  const document = app();
  const dart = file(document, 'environment.dart');
  assert.match(dart, /static const environment = String\.fromEnvironment\('VF_ENVIRONMENT', defaultValue: 'Development'\);/);
  assert.match(dart, /static const apiBase = String\.fromEnvironment\('VF_apiBase', defaultValue: 'http:\/\/127\.0\.0\.1:4001'\);/);
  assert.match(dart, /static const apiKey = String\.fromEnvironment\('VF_apiKey'\);/);
  assert.ok(!JSON.stringify(generate(document)).includes('4002'), 'The other environment leaks into the generated code');
  assert.match(file(applyOperations(document, [{ type: 'setEnvironments', value: { ...value, active: 'stage' } }]), 'environment.dart'), /4002/);
});

test('API calls and variables read the environment', () => {
  const document = app();
  const calls = file(document, 'api_calls.dart');
  assert.match(calls, /import 'environment\.dart';/);
  assert.match(calls, /Uri\.parse\('\$\{Environment\.apiBase\}\/v1\/items\/\$\{Uri\.encodeComponent\(id\.toString\(\)\)\}'\)/);
  assert.match(calls, /'x-key': Environment\.apiKey/);
  assert.match(calls, /"from": "\$\{jsonInner\(Environment\.banner\)\}", "id": \$\{jsonEncode\(id\)\}/);
  const text = Object.keys(document.widgets).find((id) => document.widgets[id].type === 'Text')!;
  const bound = applyOperations(document, [{ type: 'setBinding', id: text, prop: 'text', ref: { scope: 'env', name: 'banner' } }]);
  assert.match(file(bound, 'home_page.dart'), /import '\.\.\/environment\.dart';[\s\S]*Environment\.banner/);
  // Renaming a value moves every use; removing one that is used is refused.
  const renamed = applyOperations(bound, [{ type: 'setEnvironments', renames: { banner: 'title' }, value: {
    ...value, variables: [{ name: 'apiBase' }, { name: 'title' }, { name: 'apiKey', private: true }],
    environments: value.environments.map((entry) => ({ ...entry, values: { apiBase: entry.values.apiBase, title: entry.values.banner } })),
  } }]);
  assert.match(file(renamed, 'home_page.dart'), /Environment\.title/);
  assert.match(renamed.api!.calls[0].body, /\[env:title\]/);
  assert.throws(() => applyOperations(bound, [{ type: 'setEnvironments', value: null }]), /environment value/);
  assert.throws(() => applyOperations(bound, [{ type: 'addVariable', scope: 'env', variable: { name: 'x', type: 'String', initial: '' } }]));
});

test('a value that breaks a URL names its environment, and private values stay out of the document', () => {
  const broken = structuredClone(value);
  broken.environments[1].values.apiBase = 'staging.example.com';
  assert.throws(() => applyOperations(app(), [{ type: 'setEnvironments', value: broken }]), /In Staging/);
  const leaked = structuredClone(value);
  leaked.environments[0].values.apiKey = 'abc';
  assert.throws(() => applyOperations(app(), [{ type: 'setEnvironments', value: leaked }]), /private/);
});

test('a test request uses the active values and refuses a private one', () => {
  const { groups, calls } = app().api!;
  const request = testRequest({ groups: [{ ...groups[0], headers: [] }], calls: [] }, calls[0], { id: 7 }, value.environments[0].values);
  assert.deepEqual([request.url, JSON.parse(request.body)], ['http://127.0.0.1:4001/v1/items/7', { from: 'Dev "build"', id: 7 }]);
  assert.throws(() => testRequest({ groups, calls: [] }, calls[0], {}, value.environments[0].values), /apiKey is a private/);
});
