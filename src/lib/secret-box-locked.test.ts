// P0-SEC-0002: when encrypted secrets exist but their key cannot be unlocked, stores refuse to save a new secret
// instead of writing plaintext beside them. No key and no OS credential store is used here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-secret-locked-'));
for (const name of ['VIBEFORGE_E2E_SECRET_KEY', 'VIBEFORGE_SECRET_KEY', 'VIBEFORGE_SECRET_KEY_LOCKED']) delete process.env[name];
const connections = process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(root, 'connections.json');
const providers = process.env.VIBEFORGE_PROVIDER_CONFIG_FILE = path.join(root, 'providers.json');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function foreignSeal(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', randomBytes(32), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `vf1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}
const box = await import('./secret-box.ts');
const profiles = await import('./remote/profiles.ts');
const config = await import('./local-config.ts');
const db = { kind: 'database', name: 'db', host: 'h', port: 5432, username: 'u', engine: 'postgres', database: 'app', tls: false, readOnly: true };

test('connections: a new password is refused, the file is untouched, and the list and removal still work', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const sealed = foreignSeal('old');
  fs.writeFileSync(connections, JSON.stringify([{ ...db, id, password: sealed }]));
  const before = fs.readFileSync(connections, 'utf8');
  assert.equal(box.secretBoxState([connections]), 'locked');
  assert.throws(() => profiles.saveProfile({ ...db, name: 'new', password: 'fresh-secret' }), (error: Error) =>
    error instanceof box.SecretStoreLockedError && /not saved/.test(error.message) && !error.message.includes('fresh-secret'));
  assert.equal(fs.readFileSync(connections, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(root), ['connections.json'], 'no temporary or backup file is left');
  assert.equal(profiles.listProfiles().length, 1, 'a locked secret does not hide the list');
  assert.throws(() => profiles.getProfile('database', id), /cannot unlock/);
  assert.throws(() => profiles.testDatabaseProfile({ ...db, id }), /cannot unlock/);
  profiles.saveProfile({ ...db, id, name: 'renamed' });
  assert.equal(JSON.parse(fs.readFileSync(connections, 'utf8'))[0].password, sealed, 'renaming keeps the encrypted password');
  profiles.removeProfile(id);
  assert.equal(profiles.listProfiles().length, 0);
});

test('providers: a new API key is refused, and a locked key is never handed out sealed', () => {
  const sealed = foreignSeal('old');
  fs.writeFileSync(providers, JSON.stringify({ '-1': { apiKeyMode: 'direct-local', directApiKey: sealed } }));
  assert.throws(() => config.setProviderLocalConfig(-2, { apiKeyMode: 'direct-local', directApiKey: 'sk-fresh' }), box.SecretStoreLockedError);
  assert.ok(!fs.readFileSync(providers, 'utf8').includes('sk-fresh'));
  assert.throws(() => config.resolveApiKey(-1), /cannot unlock/);
  assert.throws(() => config.resolveApiKey(-1, 'direct-local', '', sealed), /cannot unlock/);
});

test('the desktop can report a locked key before any sealed value is saved; without it, no key means plain storage', () => {
  const file = path.join(root, 'empty.json');
  assert.equal(box.secretBoxState([file]), 'none');
  assert.equal(box.sealFor(file)('plain'), 'plain');
  process.env.VIBEFORGE_SECRET_KEY_LOCKED = '1';
  assert.equal(box.secretBoxState([file]), 'locked');
  assert.throws(() => box.sealFor(file)('plain'), box.SecretStoreLockedError);
  delete process.env.VIBEFORGE_SECRET_KEY_LOCKED;
});
