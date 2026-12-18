// A stand-in for safeStorage with a throwaway key: no OS credential store is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeServerSecretKey } = require('./server-secret-key.cjs');

function fakeStorage(key = crypto.randomBytes(32)) {
  return {
    key, available: true,
    isEncryptionAvailable() { return this.available; },
    encryptString(text) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', this.key, iv); const body = Buffer.concat([c.update(text), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); },
    decryptString(raw) { const d = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12)); d.setAuthTag(raw.subarray(12, 28)); return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString(); },
  };
}
function setup(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = fakeStorage();
  const make = () => makeServerSecretKey({ getSafeStorage: () => storage, getUserData: () => dir, env });
  return { dir, storage, make, file: path.join(dir, 'server-secret-key.enc') };
}

test('a lost key is replaced: the old file stays as a renamed backup and the next start reads the new key', (t) => {
  const { dir, storage, make, file } = setup(t);
  const first = make().read();
  assert.equal(make().read(), first);
  const old = fs.readFileSync(file);
  storage.key = crypto.randomBytes(32);
  const keys = make();
  assert.equal(keys.read(), null);
  assert.equal(keys.locked(null), true);
  assert.match(keys.reset('commit').error, /again/, 'commit needs prepare');
  assert.deepEqual(keys.reset('prepare'), { ok: true });
  assert.deepEqual(fs.readFileSync(file), old, 'prepare leaves the old key in place');
  const { backup } = keys.reset('commit');
  assert.deepEqual(fs.readFileSync(path.join(dir, backup)), old);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.match(keys.reset('prepare').error, /already reset/);
  const next = make().read();
  assert.match(next, /^[0-9a-f]{64}$/);
  assert.notEqual(next, first);
});

test('nothing changes when the key opens again, the store is unavailable, or it refuses a new key', (t) => {
  const { dir, storage, make, file } = setup(t);
  make().read();
  const old = fs.readFileSync(file);
  assert.match(make().reset('prepare').error, /can be unlocked again/);
  storage.key = crypto.randomBytes(32);
  storage.available = false;
  assert.match(make().reset('prepare').error, /not available/);
  storage.available = true;
  storage.encryptString = () => { throw new Error('denied'); };
  assert.match(make().reset('prepare').error, /did not accept/);
  assert.deepEqual(fs.readdirSync(dir), ['server-secret-key.enc']);
  assert.deepEqual(fs.readFileSync(file), old);
});

test('a test key keeps the OS store out of reach, for reading and for a reset', (t) => {
  const dir = setup(t).dir;
  const keys = makeServerSecretKey({ getSafeStorage: () => assert.fail('the OS store must not be used'), getUserData: () => dir, env: { VIBEFORGE_E2E_SECRET_KEY: 'a'.repeat(64) } });
  assert.equal(keys.read(), 'a'.repeat(64));
  assert.match(keys.reset('prepare').error, /not available/);
});
