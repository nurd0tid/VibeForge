const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { changePrivate, environmentDefines } = require('./flutter-environments.cjs');

test('private values stay in an ignored file of this user, and a build gets one environment only', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-env-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(changePrivate(root), /no Builder app/);
  const folder = path.join(root, '.vibeforge', 'builder');
  await fs.mkdir(folder, { recursive: true });
  const app = { environments: [{ id: 'dev', name: 'Development', values: { apiBase: 'http://one' } }, { id: 'stage', name: 'Staging', values: { apiBase: 'http://two' } }], environmentVariables: [{ name: 'apiBase' }, { name: 'apiKey', private: true }], activeEnvironment: 'dev' };
  assert.equal(await environmentDefines(root), undefined);
  await fs.writeFile(path.join(folder, 'app.vfapp.json'), JSON.stringify(app));
  assert.deepEqual(await changePrivate(root, { set: { environment: 'stage', name: 'key', value: 'local-value' } }), { stage: ['key'] });
  assert.deepEqual(await changePrivate(root, { renames: { key: 'apiKey' } }), { stage: ['apiKey'] });
  await assert.rejects(changePrivate(root, { set: { environment: '__proto__', name: 'x', value: 'y' } }), /private value/);
  const build = await environmentDefines(root, { id: 'stage' });
  assert.deepEqual(JSON.parse(await fs.readFile(build.file, 'utf8')), { VF_ENVIRONMENT: 'Staging', VF_apiBase: 'http://two', VF_apiKey: 'local-value' });
  if (process.platform !== 'win32') for (const name of ['build.defines.json', 'private-values.json']) assert.equal((await fs.stat(path.join(folder, name))).mode & 0o777, 0o600);
  await build.remove();
  // The active environment has no private value here: the build says so, and a run needs no file.
  const active = await environmentDefines(root);
  assert.deepEqual([active.name, active.missing], ['Development', ['apiKey']]);
  assert.equal(await environmentDefines(root, { privateOnly: true }), undefined);
  assert.deepEqual(JSON.parse(await fs.readFile((await environmentDefines(root, { id: 'stage', privateOnly: true })).file, 'utf8')), { VF_apiKey: 'local-value' });
  assert.deepEqual((await fs.readFile(path.join(folder, '.gitignore'), 'utf8')).trim().split('\n'), ['private-values.json', '*.defines.json', '.*.tmp']);
  await assert.rejects(environmentDefines(root, { id: 'gone' }), /no longer/);
  assert.deepEqual(await changePrivate(root, { set: { environment: 'stage', name: 'apiKey', value: null } }), { stage: [] });
});
