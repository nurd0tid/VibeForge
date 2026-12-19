import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const name of ['VIBEFORGE_E2E_SECRET_KEY', 'VIBEFORGE_SECRET_KEY', 'VIBEFORGE_SECRET_KEY_LOCKED']) delete process.env[name];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-reset-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const { affectedSecrets, resetSecrets } = await import('./secret-reset.ts');
const { secretBoxState } = await import('./secret-box.ts');
const sealed = () => `vf1:${randomBytes(60).toString('base64')}`;
const at = (name: string) => path.join(root, name);

function assertPrivateMode(file: string) {
  // Windows ACLs do not expose POSIX permission bits through fs.stat(). The implementation still requests 0600.
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
}

test('lists exactly the unreadable secrets, keeps backups and everything else, and deletes nothing', () => {
  const stores = [
    { label: 'Connections', file: at('connections.json') }, { label: 'AI providers', file: at('providers.json') }, { label: 'MCP servers', file: at('mcp.json') },
    { label: 'GitHub', file: at('github.json') }, { label: 'NocoDB', file: at('.env.local') }, { label: 'Never used', file: at('none.json') },
  ];
  const values = [sealed(), sealed(), sealed(), sealed(), sealed(), sealed()];
  fs.writeFileSync(stores[0].file, JSON.stringify([{ id: '1', name: 'Shop db', host: 'h', password: values[0] }, { id: '2', name: 'Server', privateKey: values[1], passphrase: values[2] }]));
  fs.writeFileSync(stores[1].file, JSON.stringify({ '-1': { apiKeyMode: 'direct-local', directApiKey: values[3], provider: { Id: -1, name: 'My AI' } } }));
  fs.writeFileSync(stores[2].file, JSON.stringify({ servers: [{ name: 'search', env: { TOKEN: values[4], MODE: 'plain' } }] }));
  fs.writeFileSync(stores[3].file, JSON.stringify({ token: 'readable-plain' }));
  fs.writeFileSync(stores[4].file, `# note\nNOCODB_API_TOKEN=${values[5]}\nOTHER=kept\n`);
  const before = new Map(stores.slice(0, 5).map((store) => [store.file, fs.readFileSync(store.file, 'utf8')]));

  const affected = affectedSecrets(stores);
  assert.deepEqual(affected, [
    { label: 'Connections', items: ['Shop db: password', 'Server: SSH private key', 'Server: key passphrase'] },
    { label: 'AI providers', items: ['My AI: API key'] }, { label: 'MCP servers', items: ['search: TOKEN'] }, { label: 'NocoDB', items: ['NOCODB_API_TOKEN'] },
  ]);
  assert.throws(() => resetSecrets(stores, affected.slice(1)), /changed since/);
  for (const [file, text] of before) assert.equal(fs.readFileSync(file, 'utf8'), text);

  const backups = resetSecrets(stores, affected);
  assert.equal(backups.length, 4);
  for (const [file, text] of before) {
    const backup = backups.find((name) => name.startsWith(`${path.basename(file)}.locked-`));
    if (backup) { assert.equal(fs.readFileSync(at(backup), 'utf8'), text); assertPrivateMode(at(backup)); }
    else assert.equal(fs.readFileSync(file, 'utf8'), text, 'a file without locked secrets is not touched');
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(stores[0].file, 'utf8')), [{ id: '1', name: 'Shop db', host: 'h' }, { id: '2', name: 'Server' }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(stores[2].file, 'utf8')).servers[0].env, { TOKEN: '', MODE: 'plain' });
  assert.equal(fs.readFileSync(stores[4].file, 'utf8'), '# note\nNOCODB_API_TOKEN=\nOTHER=kept\n');
  assert.equal(secretBoxState(stores.map((store) => store.file)), 'none');
  assert.throws(() => resetSecrets(stores, []), /not locked/);
});

test('an unreadable store stops the reset before anything changes', () => {
  const good = { label: 'A', file: at('a.json') };
  const bad = { label: 'B', file: at('b.json') };
  fs.writeFileSync(good.file, JSON.stringify({ token: sealed() }));
  fs.writeFileSync(bad.file, `{ "token": "${sealed()}"`);
  const before = fs.readdirSync(root).length;
  assert.throws(() => resetSecrets([good, bad], []), /not valid, so nothing was reset/);
  assert.equal(fs.readdirSync(root).length, before);
});
