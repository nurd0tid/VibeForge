// IDE-0020: what a user configured survives replacing the app, and none of it is ever in the app bundle.
// Usage: node scripts/desktop-packaged-upgrade-e2e.mjs <older VibeForge.app> <newer VibeForge.app>   (macOS)
//        node scripts/desktop-packaged-upgrade-e2e.mjs --rehearse    (the same records against the isolated server; proves
//                                                                     the script, not the row)
// The older app is copied to a temporary folder and started with a throwaway profile. Synthetic records are saved, the
// bundle is replaced the way the updater does it, and the newer app starts with the same profile. The same app twice is
// a reinstall. Both apps must know VIBEFORGE_E2E_SECRET_KEY, which keeps the test away from the OS key store; an app
// that does not is refused before it starts.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

const rehearse = process.argv[2] === '--rehearse';
const apps = rehearse ? [] : process.argv.slice(2, 4).map((file) => path.resolve(file));
if (!rehearse && apps.length !== 2) throw new Error('Give the older and the newer VibeForge.app, or --rehearse.');
process.on('exit', isolateThisProcess());
for (const name of ['NOCODB_BASE_URL', 'NOCODB_WORKSPACE_ID', 'NOCODB_BASE_ID', 'NOCODB_API_TOKEN']) delete process.env[name];
const holds = (folder, text) => {
  const found = spawnSync('/usr/bin/grep', ['-rlaF', '--', text, folder], { encoding: 'utf8', maxBuffer: 64e6 });
  if (found.status > 1) throw new Error(`The bundle could not be searched: ${found.stderr.slice(0, 500)}`);
  return found.stdout.split('\n').filter(Boolean);
};
for (const app of apps) if (!holds(path.join(app, 'Contents', 'Resources'), 'VIBEFORGE_E2E_SECRET_KEY').some((file) => file.endsWith('app.asar'))) throw new Error(`${app} is too old for this test: it would use the OS key store.`);

const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-upgrade-')));
const profile = path.join(temp, 'profile');
const installed = path.join(temp, 'Applications', 'VibeForge.app');
const project = path.join(temp, 'upgrade-project');
await fs.mkdir(project);
await fs.writeFile(path.join(project, 'kept.txt'), 'kept\n');
const install = async (app) => {
  if (!app) return;
  await fs.rm(installed, { recursive: true, force: true });
  await fs.mkdir(path.dirname(installed), { recursive: true });
  execFileSync('/usr/bin/ditto', [app, installed]);
};
const mark = `vfupgrade${randomBytes(6).toString('hex')}`;
const secret = `key-${mark}`;
const received = [];
const model = http.createServer((request, response) => { received.push(request.headers.authorization); response.setHeader('content-type', 'application/json'); response.end('{"data":[]}'); });
await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));
const address = `http://127.0.0.1:${model.address().port}/v1`;
const options = (shots) => ({ project, shots, profile, packagedApp: rehearse ? undefined : installed });
const apiOf = (driver) => async (method, route, body) => {
  const { status, text } = await driver.evaluate(`fetch(${JSON.stringify(route)}, { method: ${JSON.stringify(method)}, headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, ${body ? `body: ${JSON.stringify(JSON.stringify(body))}` : ''} }).then(async (r) => ({ status: r.status, text: await r.text() }))`);
  if (status >= 300) throw new Error(`${method} ${route} answered ${status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
};

let ids;
let cleanup = async () => {};
/** Everything that was saved, read back through the app, without IDs that only the server knows. */
const snapshot = async (call, driver) => ({
  project: (await call('GET', `/api/projects/${ids.project}`)).name,
  task: await call('GET', `/api/tasks/${ids.task}`).then((task) => [task.title, task.status, task.acceptance_criteria]),
  provider: await call('GET', '/api/providers?limit=100').then(({ list }) => list.filter((row) => String(row.Id) === String(ids.provider)).map((row) => [row.name ?? row.Name, row.base_url ?? row['Base URL'], row.default_model ?? row['Default Model']])[0]),
  connection: await call('GET', '/api/remote/profiles').then((reply) => (Array.isArray(reply) ? reply : reply.profiles).filter((row) => row.name === `${mark} database`).map(({ name, host, port, database, readOnly }) => ({ name, host, port, database, readOnly }))[0]),
  mcp: JSON.stringify(await call('GET', '/api/mcp')).includes(`${mark}-mcp`),
  menuView: await driver.evaluate(`JSON.parse(localStorage.getItem('vibeforge-ui-storage')).state.menuView`),
});
const usesKey = async (call) => {
  received.length = 0;
  await call('POST', '/api/providers/test', { providerId: ids.provider, type: 'openai-compatible', baseUrl: address, apiKeyMode: 'direct-local' });
  assert.deepEqual(received, [`Bearer ${secret}`], 'the saved provider key can still be read');
};

let before;
await install(apps[0]);
try {
  await journeys('Before the upgrade', launchWorkspace(options()), async (driver, pass) => {
    const call = apiOf(driver);
    await driver.open('/projects', `!!document.querySelector('[aria-label="Menu view"]')`, 'the app');
    ids = { project: (await call('POST', '/api/projects', { name: `${mark} project`, local_path: project, status: 'active' })).Id };
    ids.task = (await call('POST', '/api/tasks', { title: `${mark} task`, project_id: ids.project, status: 'in_progress', priority: 'medium', type: 'feature', acceptance_criteria: 'Still here' })).Id;
    ids.provider = (await call('POST', '/api/providers', { name: `${mark} provider`, type: 'openai-compatible', base_url: address, default_model: 'upgrade-model', apiKeyMode: 'direct-local', directApiKey: secret, is_active: true })).Id;
    const saved = await call('POST', '/api/remote/profiles', { kind: 'database', name: `${mark} database`, host: '127.0.0.1', port: 5432, username: 'tester', password: secret, engine: 'postgres', database: 'shop', tls: false, readOnly: true });
    ids.connection = saved.id ?? saved.profile?.id;
    await call('POST', '/api/mcp', { name: `${mark}-mcp`, commandOrUrl: 'node', args: ['server.js'], env: {}, enabled: false });
    await driver.click(await driver.centerOfText('[aria-label="Menu view"] button', 'Creator'));
    before = await snapshot(call, driver);
    assert.equal(before.task[1], 'in_progress');
    assert.equal(before.mcp, true);
    assert.equal(before.menuView, 'creator');
    assert.equal(before.connection.database, 'shop');
    await usesKey(call);
    if (rehearse) cleanup = async () => {
      const remove = (route, body) => fetch(`http://127.0.0.1:3456${route}`, { method: body ? 'POST' : 'DELETE', headers: { 'Content-Type': 'application/json', 'X-VibeForge-Client': 'workbench' }, ...(body ? { body: JSON.stringify(body) } : {}) }).then((r) => { if (!r.ok) console.error(`Cleanup of ${route} answered ${r.status}`); });
      await remove(`/api/tasks/${ids.task}`);
      await remove(`/api/projects/${ids.project}`);
      await remove(`/api/providers/${ids.provider}`);
      await remove('/api/remote/profiles', { action: 'remove', id: ids.connection });
      await remove(`/api/mcp?name=${mark}-mcp`);
    };
    pass('a project, task, provider with its key, database connection, MCP server and menu view are saved');
  });
  if (!rehearse) assert.deepEqual(holds(installed, mark), [], 'nothing the user saved is in the app bundle');
  await install(apps[1]);

  await journeys(rehearse ? 'After a restart (rehearsal)' : 'After the upgrade', launchWorkspace({ ...options(process.env.VF_SHOTS), project: undefined }), async (driver, pass) => {
    const call = apiOf(driver);
    await driver.open('/projects', `document.querySelector('main')?.innerText.includes(${JSON.stringify(`${mark} project`)})`, 'the saved project');
    assert.deepEqual(await snapshot(call, driver), before);
    await usesKey(call);
    pass('every record and setting is there after the app was replaced, and the saved key still works');
    await driver.open('/workspace', `document.body.innerText.includes('kept.txt')`, 'the project folder opens again');
    pass('the folder that was open opens again');
    if (!rehearse) {
      assert.deepEqual(holds(installed, mark), [], 'nothing the user saved is in the new app bundle');
      const files = (await fs.readdir(profile, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
      for (const file of files) assert.ok(!(await fs.readFile(file).catch(() => Buffer.alloc(0))).includes(secret), `the key is kept in readable form in ${path.relative(profile, file)}`);
      pass('neither app bundle holds anything the user saved, and the key is nowhere in readable form');
    }
  });
} finally {
  await cleanup();
  model.closeAllConnections();
  model.close();
  await fs.rm(temp, { recursive: true, force: true });
}
