// P0-SEC-0002: secrets saved through the GUI are encrypted on disk, work after a reload, and old plaintext files migrate.
// Usage: node scripts/desktop-secrets-e2e.mjs  (the isolated server from scripts/e2e-server.mjs must run on 3456)
// The server's sealing key is the throwaway VIBEFORGE_E2E_SECRET_KEY of that server; no OS credential store is used.
// Fixtures: a disposable sshd with throwaway keys, a protocol-level PostgreSQL fixture and a local OpenAI-style /models
// endpoint. Every secret here is generated for this run and is never printed.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateThisProcess } from './credential-guard.mjs';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { startPostgresFixture } from './postgres-fixture.mjs';
import { startSshFixture } from './ssh-fixture.mjs';

process.on('exit', isolateThisProcess());
const base = 'http://127.0.0.1:3456';
const q = JSON.stringify;
const prefix = 'VF E2E SEC';
const workbench = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };

const isolation = await (await fetch(`${base}/api/system/e2e-isolation`)).json();
assert.ok(isolation.isolated && isolation.providerConfigFile, 'the isolated test server is required');
const files = {
  providers: isolation.providerConfigFile,
  connections: path.join(path.dirname(isolation.providerConfigFile), 'connections.local.json'),
  mcp: path.join(path.dirname(isolation.providerConfigFile), 'mcp.json'),
};
const disk = (name) => (existsSync(files[name]) ? readFileSync(files[name], 'utf8') : '');
const json = (name, fallback) => JSON.parse(disk(name) || JSON.stringify(fallback));
/** Writes an old-format (plaintext) entry the way a release before encryption did, keeping what is already there. */
function writeLegacy(name, content) {
  const temporary = `${files[name]}.legacy-${randomUUID()}`;
  writeFileSync(temporary, JSON.stringify(content, null, 2), { mode: 0o600 });
  renameSync(temporary, files[name]);
}
/** The value is absent from every store file and no plaintext backup or temporary file is left beside them. */
async function assertNotOnDisk(secrets) {
  for (const entry of await fs.readdir(path.dirname(files.providers), { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'secret-key') continue;
    const text = await fs.readFile(path.join(path.dirname(files.providers), entry.name), 'utf8');
    for (const [label, value] of Object.entries(secrets)) assert.ok(!text.includes(value), `${label} is in plaintext in ${entry.name}`);
    assert.ok(!/plaintext-backup$|\.tmp$/.test(entry.name), `leftover file ${entry.name}`);
  }
}

const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-secrets-'));
const ssh = await startSshFixture();
const pg = await startPostgresFixture({});
const keys = { provider: `sk-e2e-${randomBytes(16).toString('hex')}`, legacyProvider: `sk-e2e-old-${randomBytes(16).toString('hex')}`, mcp: `mcp-${randomBytes(16).toString('hex')}` };
const seen = [];
const models = http.createServer((request, response) => {
  seen.push(request.headers.authorization ?? '');
  const known = Object.values(keys).some((value) => request.headers.authorization === `Bearer ${value}`);
  response.writeHead(known ? 200 : 401, { 'content-type': 'application/json' });
  response.end(known ? '{"data":[{"id":"fixture-model"}]}' : '{}');
});
await new Promise((resolve) => models.listen(0, '127.0.0.1', resolve));
const modelsUrl = `http://127.0.0.1:${models.address().port}/v1`;
const privateKey = readFileSync(ssh.keys.protected, 'utf8');
// A line from the key body: JSON escapes line breaks, so the whole key would never match even in plaintext.
const keyLine = privateKey.split('\n')[2];
const legacyKey = readFileSync(ssh.keys.ed25519, 'utf8');

async function cleanup() {
  try {
    const { profiles } = await (await fetch(`${base}/api/remote/profiles`, { headers: workbench })).json();
    for (const profile of profiles.filter((entry) => entry.name.startsWith(prefix)).sort((a) => (a.kind === 'database' ? -1 : 1))) {
      await fetch(`${base}/api/remote/profiles`, { method: 'POST', headers: workbench, body: q({ action: 'remove', id: profile.id }) });
    }
    for (const entry of Object.values(json('providers', {}))) {
      if (entry.provider?.name?.startsWith(prefix)) await fetch(`${base}/api/providers/${entry.provider.Id}`, { method: 'DELETE' });
    }
    await fetch(`${base}/api/mcp?name=${encodeURIComponent(`${prefix} mcp`)}`, { method: 'DELETE' });
  } catch (error) { console.error('Cleanup failed:', error.message); }
  models.closeAllConnections();
  models.close();
  await pg.stop();
  await ssh.stop();
  await fs.rm(project, { recursive: true, force: true });
}

await journeys('Saved secrets', launchWorkspace({ project, mainProcess: true, shots: process.env.VF_SHOTS }), async (driver, pass) => {
  const button = (text, scope = 'document') => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${q(text)} && !b.disabled && b.offsetParent)`;
  const field = (label) => `[...document.querySelectorAll('label')].find((l) => l.firstChild?.textContent?.trim() === ${q(label)})?.querySelector('input,textarea,select')`;
  async function click(expression, name) {
    // Server-rendered controls appear before React runs them: a click is lost then, and the marker is a hydration mismatch.
    await driver.waitFor(`(() => { const el = ${expression}; return !!el && Object.keys(el).some((key) => key.startsWith('__reactProps')); })()`, name, 30000);
    await driver.evaluate(`(document.querySelectorAll('[data-e2e-target]').forEach((el) => el.removeAttribute('data-e2e-target')), (${expression}).setAttribute('data-e2e-target', ''), true)`);
    await driver.click(await driver.center('[data-e2e-target]'));
  }
  async function fill(expression, value, name) {
    await click(expression, name);
    await driver.waitFor(`document.activeElement === ${expression}`, `${name} focused`);
    await driver.evaluate('document.activeElement.select()');
    await driver.type(String(value));
    // Compared without printing: several of these values are secrets.
    assert.ok(await driver.evaluate(`${expression}.value.trim() === ${q(String(value).trim())}`), `${name} holds exactly the typed value`);
  }
  const fillField = (label, value) => fill(field(label), value, `field ${label}`);
  async function openEditor(kind, title) {
    for (let attempt = 0; attempt < 10 && !(await driver.evaluate(`!!document.querySelector('h1')?.textContent.includes(${q(title)})`)); attempt++) {
      await click(`document.querySelector('button[aria-label=${q(title)}]')`, kind);
      await delay(700);
    }
  }
  const selectProfile = (name) => click(`[...document.querySelectorAll('aside button[aria-pressed]')].find((b) => b.textContent.includes(${q(name)}))`, `profile ${name}`);
  const overview = () => driver.waitFor(`!!document.querySelector('[role="meter"][aria-label="CPU"]')`, 'VPS overview', 60000);
  const schemas = () => driver.waitFor(`[...document.querySelectorAll('nav[aria-label="Database schemas"] button')].some((b) => b.textContent.trim() === 'public')`, 'database schemas', 60000);
  const providerRow = (name) => `[...document.querySelectorAll('tr')].find((row) => row.textContent.includes(${q(name)}))`;
  async function testProvider(name, key) {
    const before = seen.length;
    // The row can be painted before the page has hydrated, when a click does nothing; click until a request arrives.
    for (let attempt = 0; attempt < 5 && seen.length === before; attempt++) {
      await click(`${providerRow(name)}?.querySelector('button[title="Test Connection"]')`, `test ${name}`);
      for (let wait = 0; wait < 50 && seen.length === before; wait++) await delay(100);
    }
    if (seen.length === before) {
      // Toasts are gone by now: ask the route itself, and show what the pointer would hit.
      const id = Object.values(json('providers', {})).find((entry) => entry.provider?.name === name)?.provider;
      const reply = await (await fetch(`${base}/api/providers/test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: q({ providerId: id?.Id, type: id?.type, baseUrl: id?.base_url }) })).text();
      const hit = await driver.evaluate(`(() => { const r = document.querySelector('[data-e2e-target]')?.getBoundingClientRect(); return r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 160) : 'no target'; })()`);
      throw new Error(`Test Connection sent no request (${id?.type} ${id?.base_url}); route: ${reply.slice(0, 200)}; under the pointer: ${hit}`);
    }
    await driver.waitFor(`document.body.innerText.includes(${q(`${name}: Connection successful`)})`, `${name} connection`, 30000);
    assert.ok(seen.slice(before).includes(`Bearer ${key}`), 'the endpoint received the saved key, opened');
  }

  // Migration: entries as an earlier release saved them.
  const legacyId = randomUUID();
  writeLegacy('connections', [...json('connections', []), {
    kind: 'vps', id: legacyId, name: `${prefix} old server`, host: ssh.host, port: ssh.port, username: ssh.username,
    privateKey: legacyKey, fingerprint: ssh.hostFingerprint,
  }]);
  const legacyProviderId = -Date.now();
  writeLegacy('providers', { ...json('providers', {}), [legacyProviderId]: {
    apiKeyMode: 'direct-local', directApiKey: keys.legacyProvider, presetId: 'custom-openai',
    provider: { Id: legacyProviderId, name: `${prefix} old provider`, type: 'openai-compatible', base_url: modelsUrl, default_model: 'fixture-model', is_active: true, supports_reasoning: false, supports_tools: false, CreatedAt: new Date().toISOString(), UpdatedAt: new Date().toISOString() },
  } });
  assert.ok(disk('providers').includes(keys.legacyProvider) && disk('connections').includes(legacyKey.split('\n')[2]), 'the old files start in plaintext');
  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench');
  await selectProfile(`${prefix} old server`);
  await overview();
  await driver.open('/providers', `!!(${providerRow(`${prefix} old provider`)})`, 'Providers');
  await testProvider(`${prefix} old provider`, keys.legacyProvider);
  await assertNotOnDisk({ 'the old API key': keys.legacyProvider, 'the old SSH key': legacyKey.split('\n')[2] });
  assert.match(json('connections', []).find((entry) => entry.id === legacyId).privateKey, /^vf1:/);
  assert.match(json('providers', {})[legacyProviderId].directApiKey, /^vf1:/);
  pass('plaintext files from an earlier release: the SSH login and provider still work, and both files are now encrypted with no plaintext backup left');

  // SSH key and passphrase through the editor.
  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench');
  await openEditor('add VPS', 'Add VPS');
  for (const [label, value] of [['Name', `${prefix} server`], ['Host', ssh.host], ['Port', ssh.port], ['Username', ssh.username], ['Private key', privateKey], ['Key passphrase', ssh.passphrase]]) await fillField(label, value);
  await click(button('Check SSH host key'), 'check host key');
  await click(`[...document.querySelectorAll('label')].find((l) => l.textContent.includes('Trust this host fingerprint'))?.querySelector('input')`, 'trust');
  await click(button('Save connection'), 'save');
  await overview();
  const server = json('connections', []).find((entry) => entry.name === `${prefix} server`);
  assert.match(server.privateKey, /^vf1:/);
  assert.match(server.passphrase, /^vf1:/);
  pass('SSH private key and passphrase saved in the editor are encrypted on disk, and the login works');

  // Database password through the editor.
  await driver.open('/database', `!!document.querySelector('button[aria-label="Add database"]')`, 'Database workbench');
  await openEditor('add database', 'Add database');
  for (const [label, value] of [['Name', `${prefix} db`], ['Host', '127.0.0.1'], ['Port', pg.port], ['Username', pg.user], ['Password', pg.password], ['Database name', pg.database]]) await fillField(label, value);
  if (await driver.evaluate(`${field('Connection path')}.value !== ''`)) throw new Error('a new database should start with a direct connection');
  await click(button('Save connection'), 'save');
  await schemas();
  assert.match(json('connections', []).find((entry) => entry.name === `${prefix} db`).password, /^vf1:/);
  pass('the database password saved in the editor is encrypted on disk, and the connection works');

  // Provider API key through the dialog.
  await driver.open('/providers', `!!(${button('Add Provider')})`, 'Providers');
  await click(button('Add Provider'), 'add provider');
  for (const [id, value] of [['provider-name', `${prefix} provider`], ['provider-base-url', modelsUrl], ['provider-direct-key', keys.provider]]) await fill(`document.getElementById(${q(id)})`, value, id);
  await click(`document.querySelector('button[form="provider-form"][type="submit"]')`, 'save provider');
  await driver.waitFor(`!!(${providerRow(`${prefix} provider`)}) && !document.querySelector('[role="dialog"]')`, 'saved provider');
  const provider = Object.values(json('providers', {})).find((entry) => entry.provider?.name === `${prefix} provider`);
  assert.match(provider.directApiKey, /^vf1:/);
  pass('the provider API key saved in the dialog is encrypted on disk');

  // MCP environment values: encrypted, never sent back to the page, and kept when the server is switched off and on.
  await driver.open('/settings', `!!(${button('Add MCP Server')}) && document.querySelector('[data-encryption-state]')?.dataset.encryptionState === 'ready'`, 'Settings with encryption on');
  await driver.screenshot('settings-encryption');
  await click(button('Add MCP Server'), 'add MCP server');
  for (const [id, value] of [['mcpName', `${prefix} mcp`], ['mcpCommand', 'true'], ['mcpEnv', q({ TOKEN: keys.mcp })]]) await fill(`document.getElementById(${q(id)})`, value, id);
  await click(button('Add Server'), 'save MCP server');
  const toggle = `document.querySelector(${q(`[aria-label="Use ${prefix} mcp"]`)})`;
  await driver.waitFor(`!!${toggle}`, 'saved MCP server');
  const sealedToken = json('mcp', { servers: [] }).servers.find((entry) => entry.name === `${prefix} mcp`).env.TOKEN;
  assert.match(sealedToken, /^vf1:/);
  await click(toggle, 'switch MCP server off');
  await driver.waitFor(`${toggle}?.getAttribute('aria-checked') === 'false'`, 'MCP server off');
  assert.equal(json('mcp', { servers: [] }).servers.find((entry) => entry.name === `${prefix} mcp`).env.TOKEN, sealedToken, 'switching a server keeps its saved value');
  assert.ok(!JSON.stringify(await (await fetch(`${base}/api/mcp`)).json()).includes(sealedToken), 'the page never receives a saved value');
  pass('Settings reports encryption on; an MCP token is encrypted, not returned to the page, and survives switching the server off');

  // Key reset, page flow only: the test server's own key works, so the locked state, the server reply and the desktop
  // key are stand-ins here. The real file and key changes are covered by secret-reset.test.ts and
  // server-secret-key.test.cjs. Without the stand-in the desktop refuses, because this window did not start the server.
  assert.equal(await driver.evaluate(`!!(${button('Reset encryption key…')})`), false, 'no reset while the key works');
  assert.match((await driver.evaluate(`window.vibeforgeDesktop.resetSecretKey({ step: 'prepare' })`)).error, /did not start/);
  const refused = await fetch(`${base}/api/system/encryption`, { method: 'POST', headers: workbench, body: q({ action: 'reset', confirmed: [] }) });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /not locked/);
  await driver.main(`(() => { const { ipcMain } = require('electron'); globalThis.vfSteps = []; ipcMain.removeHandler('vibeforge:reset-secret-key');
    ipcMain.handle('vibeforge:reset-secret-key', (_event, { step }) => { globalThis.vfSteps.push(step); return globalThis.vfSteps.length === 1 ? { error: 'The system key store did not accept a new key. Nothing was changed.' } : { ok: true, backup: step === 'commit' ? 'server-secret-key.enc.locked-fixture' : undefined }; }); return true; })()`);
  const affected = [{ label: 'Server and database connections', items: ['Shop db: password', 'Server: SSH private key'] }, { label: 'AI providers', items: ['My AI: API key'] }];
  await driver.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = window.fetch; window.vfResets = []; window.fetch = (input, init) => {
    if (!String(input?.url ?? input).endsWith('/api/system/encryption')) return real(input, init);
    if (init?.method !== 'POST') return Promise.resolve(Response.json({ state: 'locked', affected: ${q(affected)} }));
    window.vfResets.push(JSON.parse(init.body)); return Promise.resolve(Response.json({ backups: ['connections.local.json.locked-fixture'] })); }; })()` });
  await driver.open('/settings', `document.querySelector('[data-encryption-state]')?.dataset.encryptionState === 'locked'`, 'Settings while locked');
  await click(button('Reset encryption key…'), 'reset key');
  const review = await driver.evaluate(`document.querySelector('[data-key-reset=review]').innerText`);
  for (const part of ['These 3 saved secrets', ...affected.flatMap((group) => [group.label, ...group.items]), 'Nothing is deleted']) assert.ok(review.includes(part), `${part} missing in: ${review}`);
  await driver.screenshot('settings-key-reset');
  await click(button('Cancel', `document.querySelector('[data-key-reset=review]')`), 'cancel reset');
  assert.deepEqual(await driver.main('globalThis.vfSteps'), [], 'cancel does nothing');
  await click(button('Reset encryption key…'), 'reset key');
  await click(`document.querySelector('[data-key-reset-accept]')`, 'confirm reset');
  await driver.waitFor(`document.querySelector('[data-key-reset=review] [role=alert]')?.textContent.includes('Nothing was changed')`, 'a refused key store');
  assert.deepEqual(await driver.evaluate('window.vfResets'), [], 'no saved secret is given up when a new key cannot be made');
  await click(`document.querySelector('[data-key-reset-accept]')`, 'confirm reset');
  await driver.waitFor(`document.querySelector('[data-key-reset=done]')?.innerText.includes('connections.local.json.locked-fixture')`, 'reset finished');
  assert.deepEqual(await driver.main('globalThis.vfSteps'), ['prepare', 'prepare', 'commit']);
  assert.deepEqual(await driver.evaluate('window.vfResets'), [{ action: 'reset', confirmed: affected }]);
  pass('Reset encryption key: offered only while locked, lists what is lost, cancel does nothing, a refused key store stops it first (stand-in key)');

  await assertNotOnDisk({ 'the API key': keys.provider, 'the SSH key': keyLine, 'the SSH passphrase': `"${ssh.passphrase}"`, 'the database password': `"${pg.password}"`, 'the MCP token': keys.mcp });
  // After a reload everything still works from the encrypted files.
  await driver.send('Page.reload', { ignoreCache: true });
  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench after a reload');
  await selectProfile(`${prefix} server`);
  await overview();
  await driver.open('/database', `!!document.querySelector('button[aria-label="Add database"]')`, 'Database workbench after a reload');
  await selectProfile(`${prefix} db`);
  await schemas();
  await driver.open('/providers', `!!(${providerRow(`${prefix} provider`)})`, 'Providers after a reload');
  await testProvider(`${prefix} provider`, keys.provider);
  pass('after a reload the SSH login, database connection and provider key all work, and no secret is in plaintext in any store file');
}, cleanup);
