// XWB-0009 with a REAL Docker engine: start a Compose stack from the GUI, read its logs, open its database and its web
// page in VibeForge, then stop only that stack. Run it only where the owner allows tests on their engine.
// Usage: node scripts/desktop-docker-journey-e2e.mjs [screenshot-directory] [--context orbstack]
// Needs the isolated server (scripts/e2e-server.mjs) and local images nginx:alpine and postgres:16-alpine: nothing is
// downloaded (pull_policy: never). Every resource is named vibeforge-test-* and removed at the end, also on failure.
// Every other container, volume and network must be the same before and after.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';

const args = process.argv.slice(2);
const shots = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : undefined;
const context = args.includes('--context') ? args[args.indexOf('--context') + 1] : 'orbstack';
const project = 'vibeforge-test-journey';
const witness = 'vibeforge-test-witness';
const webPort = 18083;
const dbPort = 15439;
const user = 'vibeforge_test';
const password = 'local-test-only-not-a-secret';
const database = 'finance_demo';
const docker = (...command) => execFileSync('docker', ['--context', context, ...command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const quiet = (...command) => { try { return docker(...command); } catch { return ''; } };
const others = () => [
  docker('container', 'ls', '--all', '--no-trunc', '--format', '{{.ID}} {{.Names}} {{.State}}'),
  docker('volume', 'ls', '--format', '{{.Name}}'),
  docker('network', 'ls', '--no-trunc', '--format', '{{.ID}} {{.Name}}'),
].join('\n').split('\n').filter((line) => line && !line.includes('vibeforge-test-')).sort();

const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-docker-journey-'));
const stack = path.join(work, 'stack');
const file = path.join(stack, 'compose.yaml');
await fs.mkdir(path.join(stack, 'site'), { recursive: true });
await fs.writeFile(path.join(stack, 'site', 'index.html'), '<!doctype html><title>Journey</title><h1>VibeForge live journey</h1>');
await fs.writeFile(path.join(stack, 'init.sql'), "CREATE TABLE journey_accounts (id integer PRIMARY KEY, name text NOT NULL);\nINSERT INTO journey_accounts VALUES (1, 'Fictional savings');\n");
await fs.writeFile(file, `name: ${project}
services:
  web:
    image: nginx:alpine
    pull_policy: never
    ports: ["127.0.0.1:${webPort}:80"]
    volumes: ["./site:/usr/share/nginx/html:ro"]
    depends_on: { db: { condition: service_healthy } }
  db:
    image: postgres:16-alpine
    pull_policy: never
    ports: ["127.0.0.1:${dbPort}:5432"]
    environment: { POSTGRES_USER: ${user}, POSTGRES_PASSWORD: ${password}, POSTGRES_DB: ${database} }
    healthcheck: { test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U ${user} -d ${database}"], interval: 2s, timeout: 3s, retries: 30 }
    volumes: ["db-data:/var/lib/postgresql/data", "./init.sql:/docker-entrypoint-initdb.d/init.sql:ro"]
volumes: { db-data: {} }
`);

const headers = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };
const profilesUrl = 'http://127.0.0.1:3456/api/remote/profiles';
const savedProfiles = async () => (await (await fetch(profilesUrl, { headers })).json()).profiles.filter((entry) => entry.name.startsWith(project));
async function cleanup() {
  quiet('compose', '-f', file, '-p', project, 'down', '--volumes', '--remove-orphans');
  quiet('container', 'rm', '--force', witness);
  try { for (const { id } of await savedProfiles()) await fetch(profilesUrl, { method: 'POST', headers, body: JSON.stringify({ action: 'remove', id }) }); } catch { /* the server is gone */ }
  await fs.rm(work, { recursive: true, force: true });
}

const before = others();
docker('run', '--detach', '--pull', 'never', '--network', 'none', '--name', witness, 'nginx:alpine');

await journeys('Docker journey (real engine)', launchWorkspace({ project: stack, shots }), async (driver, pass) => {
  const text = (selector) => driver.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const click = async (selector) => {
    await driver.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el && !el.disabled; })()`, `${selector} enabled`);
    await driver.click(await driver.center(selector));
  };
  const clickText = async (selector, label) => driver.click(await driver.centerOfText(selector, label));
  const fill = async (selector, value) => { await click(selector); await driver.replaceFocused(value); };
  const bodyHas = (needle, label, timeout = 30000) => driver.waitFor(`document.body.innerText.includes(${JSON.stringify(needle)})`, label, timeout);
  const openDocker = async (section) => {
    await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]"))', 'Docker Workbench');
    await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(context)})`, 'context listed', 30000);
    await driver.evaluate(`(() => { const el = document.querySelector('select[aria-label="Docker context for VibeForge"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(context)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await driver.waitFor('document.querySelector("[data-docker-readiness]")?.dataset.dockerReadiness === "ready"', 'engine ready', 30000);
    await click(`[data-docker-section="${section}"]`);
    await driver.waitFor(`document.querySelector('[data-docker-section="${section}"]')?.getAttribute('aria-selected') === 'true'`, `${section} section`);
  };
  const container = async (name) => {
    await openDocker('Containers');
    await fill('input[aria-label="Filter containers"]', 'vibeforge-test');
    await driver.waitFor(`Boolean(document.querySelector('[data-docker-container="${name}"]'))`, `${name} listed`, 20000);
    await clickText(`[data-docker-container="${name}"] button`, name);
  };
  const confirm = async (parts, hidden = []) => {
    await driver.waitFor('Boolean(document.querySelector("[data-docker-confirm]"))', 'confirmation dialog');
    const dialog = await text('[data-docker-confirm]');
    for (const part of [`Context: ${context}`, ...parts]) assert.ok(dialog.includes(part), `The confirmation names ${part}: ${dialog}`);
    for (const part of hidden) assert.ok(!dialog.includes(part), 'The confirmation hides the password.');
    await click('[data-docker-confirm-accept]');
    await driver.waitFor('!document.querySelector("[data-docker-confirm]")', 'confirmation closed');
  };

  await openDocker('Compose');
  await fill('input[aria-label="Folder to scan for Compose files"]', stack);
  await clickText('button', 'Scan');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-compose-valid]"))', 'valid compose file', 30000);
  await click('[data-docker-compose-up]');
  await driver.waitFor('(document.querySelector(\'[data-docker-compose-output="compose-up"] h3\')?.textContent ?? "").includes("finished")', 'compose up finished', 120000);
  pass('The stack is started from its Compose file in the GUI');

  await container(`${project}-db-1`);
  await click('[data-docker-inspector-tab="Logs"]');
  await bodyHas('database system is ready to accept connections', 'database logs');
  await driver.screenshot('journey-1-logs');
  pass('The real PostgreSQL logs are read in the workbench');

  await click('[data-docker-inspector-tab="Overview"]');
  await click('[data-docker-open-database]');
  await confirm([`${user}@127.0.0.1:${dbPort}/${database}`], [password]);
  await driver.waitFor(`location.pathname === '/database'`, 'Database Workbench opened', 20000);
  await driver.waitFor(`!![...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'public')`, 'schemas of the container database', 40000);
  if (!await driver.evaluate(`document.body.innerText.includes('journey_accounts')`)) await clickText('nav[aria-label="Database schemas"] button', 'public');
  await bodyHas('journey_accounts', 'the table made by the container is listed');
  const [profile] = await savedProfiles();
  assert.deepEqual([profile.engine, profile.host, profile.port, profile.readOnly, 'password' in profile], ['postgres', '127.0.0.1', dbPort, true, false]);
  await driver.screenshot('journey-2-database');
  pass('The container database opens read-only in the Database Workbench and lists its real table');

  await container(`${project}-web-1`);
  await click('[data-docker-inspector-tab="Overview"]');
  await click(`[data-docker-open-port="http://localhost:${webPort}"]`);
  await driver.waitFor(`location.pathname === '/workspace'`, 'Code Workspace opened', 30000);
  await driver.waitFor(`(document.querySelector('webview')?.getAttribute('src') ?? '').startsWith('http://localhost:${webPort}')`, 'workspace browser shows the service', 30000);
  for (let tries = 0; tries < 60 && !/Electron/.test(docker('container', 'logs', `${project}-web-1`)); tries++) await delay(500);
  assert.match(docker('container', 'logs', `${project}-web-1`), /GET \/ .* 200 .*Electron/, 'VibeForge\'s own browser loaded the page');
  await driver.screenshot('journey-3-browser');
  pass('The web service opens in the workspace browser and nginx logged that request');

  await container(`${project}-db-1`);
  await click(`button[aria-label="Stop ${project}-db-1"]`);
  await confirm([`${project}-db-1`]);
  await driver.waitFor(`document.querySelector('[data-docker-container="${project}-db-1"] [data-docker-state]')?.dataset.dockerState === "exited"`, 'database stopped', 30000);
  assert.equal(docker('container', 'inspect', `${project}-web-1`, witness, '--format', '{{.State.Status}}'), 'running\nrunning');
  pass('Stopping the approved container leaves its neighbour and an unrelated container running');

  await driver.open('/database', `document.body.innerText.includes(${JSON.stringify(profile.name)})`, 'Database Workbench with the saved connection');
  await clickText('button', profile.name);
  await driver.waitFor(`/refused|could not connect|not reachable|connection (closed|failed|ended|terminated)|cannot connect/i.test(document.body.innerText)`, 'a clear message that the database is gone', 40000);
  await driver.screenshot('journey-4-disconnected');
  pass('With its container stopped, the Database Workbench says it cannot connect');

  await openDocker('Compose');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-compose-down]"))', 'compose project restored', 30000);
  await click('[data-docker-compose-down]');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-confirm]"))', 'compose down confirmation');
  await click('[data-docker-confirm] input[type="checkbox"]');
  await confirm([`Compose project ${project}`]);
  for (let tries = 0; tries < 120 && quiet('container', 'ls', '--all', '--quiet', '--filter', `label=com.docker.compose.project=${project}`); tries++) await delay(500);
  assert.equal(docker('container', 'ls', '--all', '--quiet', '--filter', `label=com.docker.compose.project=${project}`), '');
  assert.equal(docker('volume', 'ls', '--quiet', '--filter', `label=com.docker.compose.project=${project}`), '');
  assert.equal(docker('container', 'inspect', witness, '--format', '{{.State.Status}}'), 'running');
  assert.deepEqual(others(), before);
  pass('The stack and its volume are removed; every other container, volume and network is unchanged');
}, cleanup);
