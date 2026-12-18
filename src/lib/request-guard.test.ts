import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseConnectionKey } from './ai/connection-key-rule.ts';
import { isSameAppRequest } from './remote/local-request.ts';

const allowed = (headers: Record<string, string>) => isSameAppRequest(new Headers(headers));

test('API requests are accepted from the app and local tools only', () => {
  const host = '127.0.0.1:38456';
  assert.ok(allowed({ host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' }));
  assert.ok(allowed({ host }), 'a script or the desktop process sends no Origin');
  assert.ok(allowed({ host: 'localhost:3456', 'sec-fetch-site': 'none' }));
  assert.ok(!allowed({ host, origin: 'https://example.com' }));
  assert.ok(!allowed({ host, origin: 'null' }), 'sandboxed page');
  assert.ok(!allowed({ host, origin: 'http://127.0.0.1:8080' }), 'another local server');
  assert.ok(!allowed({ host, 'sec-fetch-site': 'cross-site' }), 'an image or link on another site');
  assert.ok(!allowed({ host, 'sec-fetch-site': 'same-site' }));
  assert.ok(!allowed({ host: 'attacker.example:38456' }), 'a name that resolves to this computer');
  assert.ok(!allowed({}));
});

test('a saved provider key is only used with the server it was saved for', () => {
  const saved = { baseUrl: 'https://api.openai.com/v1', apiKeyMode: 'direct-local' };
  assert.deepEqual(chooseConnectionKey({ providerId: 1, baseUrl: 'https://api.openai.com/v1/' }, saved), { use: 'saved' });
  for (const baseUrl of ['https://evil.example/v1', 'http://api.openai.com/v1', 'https://api.openai.com.evil.example', 'https://api.openai.com@evil.example/v1', '', undefined]) {
    assert.throws(() => chooseConnectionKey({ providerId: 1, baseUrl }, saved), /address was changed/);
  }
  assert.deepEqual(chooseConnectionKey({ providerId: 1, baseUrl: 'https://new.example', directApiKey: 'typed' }, saved), { use: 'typed', key: 'typed' });
  assert.throws(() => chooseConnectionKey({ baseUrl: 'https://new.example', directApiKey: 'vf1:abc' }, null), /stored form/);
});

test('environment keys: app settings are refused and a saved variable follows the same address rule', () => {
  const saved = { baseUrl: 'https://api.openai.com/v1', apiKeyMode: 'env', apiKeyEnvName: 'OPENAI_API_KEY' };
  assert.deepEqual(chooseConnectionKey({ providerId: 1, baseUrl: saved.baseUrl }, saved), { use: 'variable', name: 'OPENAI_API_KEY' });
  assert.throws(() => chooseConnectionKey({ providerId: 1, baseUrl: 'https://evil.example' }, saved), /address was changed/);
  assert.throws(() => chooseConnectionKey({ baseUrl: 'https://x.example', apiKeyMode: 'env', apiKeyEnvName: 'NOCODB_API_TOKEN' }, null), /VibeForge setting/);
  assert.deepEqual(chooseConnectionKey({ baseUrl: 'https://x.example', apiKeyMode: 'env', apiKeyEnvName: 'MY_KEY' }, null), { use: 'variable', name: 'MY_KEY' });
});
