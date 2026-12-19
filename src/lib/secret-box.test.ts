// P0-SEC-0002: saved secrets are sealed at rest; legacy plaintext is migrated on read with a verified backup step.
// A per-run test key is used; no OS credential store is reached. Values are never printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-secret-box-'));
process.env.VIBEFORGE_E2E_SECRET_KEY = randomBytes(32).toString('hex');
process.env.VIBEFORGE_SECRET_KEY = 'should-be-ignored-and-removed';
process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(root, 'connections.local.json');
process.env.VIBEFORGE_PROVIDER_CONFIG_FILE = path.join(root, 'providers.local.json');
const box = await import('./secret-box.ts');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function assertPrivateMode(file: string) {
  // Windows ACLs do not expose POSIX permission bits through fs.stat(). The implementation still requests 0600.
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
}

test('seal and open round-trip; tampered or foreign values fail without revealing them', () => {
  assert.ok(box.secretBoxAvailable());
  assert.equal(process.env.VIBEFORGE_SECRET_KEY, undefined, 'the desktop key variable is removed from the environment');
  const sealed = box.seal('hunter2-secret')!;
  assert.match(sealed, /^vf1:/);
  assert.ok(!sealed.includes('hunter2'));
  assert.notEqual(box.seal('hunter2-secret'), sealed, 'a fresh IV each time');
  assert.equal(box.open(sealed), 'hunter2-secret');
  assert.equal(box.open('legacy-plain'), 'legacy-plain');
  assert.equal(box.seal(''), '');
  const tampered = `vf1:${Buffer.from(Buffer.from(sealed.slice(4), 'base64').map((byte, index) => (index === 40 ? byte ^ 1 : byte))).toString('base64')}`;
  assert.throws(() => box.open(tampered), (error: Error) => /could not be decrypted/.test(error.message) && !error.message.includes('hunter2'));
  process.env.SOME_TOKEN = sealed;
  assert.equal(box.envSecret('SOME_TOKEN'), 'hunter2-secret');
});

test('connection profiles: plaintext passwords and keys are migrated, kept readable, and new saves are sealed', async () => {
  const file = process.env.VIBEFORGE_CONNECTIONS_FILE!;
  const legacy = [
    { kind: 'vps', id: '11111111-1111-4111-8111-111111111111', name: 'box', host: 'h', port: 22, username: 'u', password: 'vps-pass-1', privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nAAA\n-----END OPENSSH PRIVATE KEY-----', passphrase: 'phrase-1', fingerprint: `SHA256:${'A'.repeat(43)}` },
    { kind: 'database', id: '22222222-2222-4222-8222-222222222222', name: 'db', host: 'h', port: 5432, username: 'u', password: 'db-pass-1', engine: 'postgres', database: 'app', tls: false, readOnly: true },
  ];
  fs.writeFileSync(file, JSON.stringify(legacy));
  const profiles = await import('./remote/profiles.ts');
  const vps = profiles.getProfile('vps', legacy[0].id);
  assert.equal(vps.password, 'vps-pass-1');
  assert.equal(vps.passphrase, 'phrase-1');
  assert.equal(profiles.getProfile('database', legacy[1].id).password, 'db-pass-1');
  const disk = fs.readFileSync(file, 'utf8');
  for (const value of ['vps-pass-1', 'phrase-1', 'db-pass-1', 'OPENSSH PRIVATE KEY']) assert.ok(!disk.includes(value), 'a plaintext secret is still on disk');
  assert.equal(fs.existsSync(`${file}.plaintext-backup`), false, 'the backup is removed once the sealed file is verified');
  assertPrivateMode(file);
  profiles.saveProfile({ ...legacy[1], id: undefined, name: 'db2', password: 'db-pass-2' });
  assert.ok(!fs.readFileSync(file, 'utf8').includes('db-pass-2'));
  assert.ok(profiles.listProfiles().every((profile) => !('password' in profile)), 'listings never carry secrets');
});

test('provider API keys are migrated and sealed', async () => {
  const file = process.env.VIBEFORGE_PROVIDER_CONFIG_FILE!;
  fs.writeFileSync(file, JSON.stringify({ '-1': { apiKeyMode: 'direct-local', directApiKey: 'sk-test-plain-123' } }));
  const config = await import('./local-config.ts');
  assert.equal(config.resolveApiKey(-1), 'sk-test-plain-123');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('sk-test-plain-123'));
  config.setProviderLocalConfig(-2, { apiKeyMode: 'direct-local', directApiKey: 'sk-test-new-456' });
  assert.ok(!fs.readFileSync(file, 'utf8').includes('sk-test-new-456'));
  assert.equal(config.resolveApiKey(-2), 'sk-test-new-456');
});

test('a failed verification restores the original file', () => {
  const file = path.join(root, 'restore.json');
  fs.writeFileSync(file, '{"password":"keep-me"}');
  assert.throws(() => box.migrateFile(file, '{"password":"vf1:x"}', () => false), /left unchanged/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"password":"keep-me"}');
  assert.equal(fs.existsSync(`${file}.plaintext-backup`), false);
});

test('a secret sealed with another key can be replaced, and does not block the other connections', async () => {
  const profiles = await import('./remote/profiles.ts');
  const file = process.env.VIBEFORGE_CONNECTIONS_FILE!;
  const id = '33333333-3333-4333-8333-333333333333';
  const entry = { kind: 'database', id, name: 'old', host: 'h', port: 5432, username: 'u', engine: 'postgres', database: 'app', tls: false, readOnly: true };
  fs.writeFileSync(file, JSON.stringify([{ ...entry, password: `vf1:${randomBytes(48).toString('base64')}` }]));
  assert.throws(() => profiles.getProfile('database', id), /Enter it again/);
  profiles.saveProfile({ ...entry, password: 'entered-again' });
  assert.equal(profiles.getProfile('database', id).password, 'entered-again');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('entered-again'));
});
