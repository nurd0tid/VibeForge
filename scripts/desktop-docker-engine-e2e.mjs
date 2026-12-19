// Docker Workbench GUI journeys against a FAKE Docker Engine (scripts/docker-engine-fixture.mjs), not a real engine.
// Usage: node scripts/desktop-docker-engine-e2e.mjs  (the isolated server from scripts/e2e-server.mjs must run on 3456)
// Electron inherits a throwaway DOCKER_CONFIG whose only extra context points at the fixture socket, so the user's own
// contexts, engine (which stays stopped), containers, volumes, images and registry credentials are never touched.
// Covers: container Files tab and copy-out, interactive Shell (TTY), volume browse/backup/cancel/restore with confirmation,
// registry sign-in and push with a confirmation naming the registry, and image build with a masked build argument.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace } from './electron-cdp.mjs';
import { startDockerEngineFixture } from './docker-engine-fixture.mjs';
import { startPostgresFixture } from './postgres-fixture.mjs';
import { sshdBinary, startSshFixture } from './ssh-fixture.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { isolateThisProcess } from './credential-guard.mjs';
import { startWslDockerSshFixture } from './wsl-docker-ssh-fixture.mjs';

// Metadata only: the user's Docker config is never read, but it must not change during the run.
const userConfigFile = path.join(os.homedir(), '.docker', 'config.json');
const userConfigStamp = () => { try { const info = statSync(userConfigFile); return `${info.size}:${info.mtimeMs}`; } catch { return 'absent'; } };
const userConfigBefore = userConfigStamp();
// XWB-0002: the fake engine lists a PostgreSQL container whose published port is served by the PostgreSQL protocol fixture.
const pg = await startPostgresFixture();
// XWB-0003/XWB-0009: a local HTTP fixture stands in for the stack's web service; the fake engine publishes its port.
const webHits = [];
const webServer = http.createServer((request, response) => { webHits.push(request.url); response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>vf-fixture-web</title><h1>vf-fixture-web OK</h1>'); });
await new Promise((resolve) => webServer.listen(0, '127.0.0.1', resolve));
const webPort = webServer.address().port;
const fixture = await startDockerEngineFixture({ web: { port: webPort }, database: { port: pg.port, env: [`POSTGRES_USER=${pg.user}`, `POSTGRES_PASSWORD=${pg.password}`, `POSTGRES_DB=${pg.database}`, 'PGDATA=/var/lib/postgresql/data'] } });
const workbench = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };
// DK-CTX-0005: a disposable sshd stands in for a VPS; its "remote" Docker socket is the fake engine's socket.
const ssh = process.platform === 'win32'
  ? await startWslDockerSshFixture()
  : sshdBinary ? await startSshFixture() : null;
const savedProfiles = async () => (await (await fetch('http://127.0.0.1:3456/api/remote/profiles', { headers: workbench })).json()).profiles;
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-docker-engine-e2e-'));
const project = path.join(work, 'project');
const copies = path.join(work, 'copies');
const backups = path.join(work, 'backups');
const buildRoot = path.join(work, 'build');
for (const dir of [project, copies, backups, buildRoot]) await fs.mkdir(dir);
await fs.writeFile(path.join(buildRoot, 'Dockerfile'), 'FROM fixture/alpine:local\nARG TOKEN\nCOPY . /app\n');
await fs.writeFile(path.join(buildRoot, 'app.txt'), 'hello');
const secret = 'gui-build-secret-9182';
// Electron inherits this environment: no credential helper on PATH, no SSH agent, a throwaway DOCKER_CONFIG.
// Fails fast here if any credential store is still reachable.
// XWB-0001: `docker compose config` runs locally (no engine); the Compose plugin that sits beside the Docker CLI is linked
// into the throwaway DOCKER_CONFIG so the CLI finds it without reading ~/.docker.
const dockerCli = process.env.PATH.split(path.delimiter).map((dir) => path.join(dir, 'docker')).find((file) => existsSync(file));
const composePlugin = dockerCli && [path.join(path.dirname(realpathSync(dockerCli)), 'docker-compose'), '/usr/local/lib/docker/cli-plugins/docker-compose', '/usr/libexec/docker/cli-plugins/docker-compose'].find((file) => existsSync(file));
if (!composePlugin) throw new Error('XWB-0001 needs the Docker Compose CLI plugin next to the docker CLI; none was found.');
await fs.mkdir(path.join(fixture.config, 'cli-plugins'), { recursive: true });
await fs.symlink(composePlugin, path.join(fixture.config, 'cli-plugins', 'docker-compose'));
await fs.mkdir(path.join(project, 'infra'));
await fs.writeFile(path.join(project, 'infra', 'compose.yaml'), 'name: vf-link-stack\nservices:\n  web:\n    image: fixture/alpine:local\n');
const removeShim = isolateThisProcess({ dockerConfig: fixture.config });
process.env.VIBEFORGE_DOCKER_REGISTRY_CONFIG = path.join(work, 'registry-config');
process.env.DOCKER_BUILDKIT = '0';
const sha = (data) => createHash('sha256').update(data).digest('hex');

async function cleanup() {
  try {
    await fetch('http://127.0.0.1:3456/api/remote/docker', { method: 'POST', headers: workbench, body: JSON.stringify({ action: 'list' }) }).then((r) => r.json()).then(async ({ tunnels = [] }) => {
      const ours = new Set((await savedProfiles()).filter((entry) => entry.name.startsWith('VF E2E Docker VPS')).map((entry) => entry.id));
      for (const tunnel of tunnels.filter((entry) => ours.has(entry.vpsId))) await fetch('http://127.0.0.1:3456/api/remote/docker', { method: 'POST', headers: workbench, body: JSON.stringify({ action: 'close', id: tunnel.vpsId }) });
    });
    for (const profile of (await savedProfiles()).filter((entry) => entry.name.startsWith('vf-fixture-stack') || entry.name.startsWith('VF E2E Docker VPS'))) {
      await fetch('http://127.0.0.1:3456/api/remote/profiles', { method: 'POST', headers: workbench, body: JSON.stringify({ action: 'remove', id: profile.id }) });
    }
  } catch (error) { console.error('Profile cleanup failed:', error); }
  await pg.stop();
  await new Promise((resolve) => webServer.close(resolve));
  await ssh?.stop();
  await fixture.stop();
  removeShim();
  await fs.rm(work, { recursive: true, force: true });
  console.log('Fake Docker engine stopped.');
}

await journeys('Docker (fake engine)', launchWorkspace({ project, mainProcess: true }), async (driver, pass) => {
  const text = (selector) => driver.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const click = async (selector) => {
    await driver.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el && !el.disabled; })()`, `${selector} enabled`);
    await driver.click(await driver.center(selector));
  };
  const clickText = async (selector, label) => driver.click(await driver.centerOfText(selector, label));
  const fill = async (selector, value) => { await click(selector); await driver.replaceFocused(value); };
  const choose = (selector, value) => driver.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
  const bodyHas = (needle, label, timeout = 20000) => driver.waitFor(`document.body.innerText.includes(${JSON.stringify(needle)})`, label, timeout);
  const section = async (name) => {
    await driver.waitFor(`Boolean(document.querySelector('[data-docker-section="${name}"]'))`, `${name} section tab`, 30000);
    // The section strip scrolls horizontally on narrow windows; bring the tab into view within the strip only.
    await driver.evaluate(`(() => { const tab = document.querySelector('[data-docker-section="${name}"]'); const strip = tab.parentElement; strip.scrollLeft = tab.offsetLeft - strip.offsetLeft; return true; })()`);
    await click(`[data-docker-section="${name}"]`);
    await driver.waitFor(`document.querySelector('[data-docker-section="${name}"]')?.getAttribute('aria-selected') === 'true'`, `${name} section`).catch(async (error) => {
      throw new Error(`${error.message}: ${JSON.stringify(await driver.box(`[data-docker-section="${name}"]`))} top=${await driver.evaluate(`(() => { const r = document.querySelector('[data-docker-section="${name}"]').getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el?.outerHTML?.slice(0, 160); })()`)} shell=${await driver.evaluate('Boolean(document.querySelector("[data-docker-shell]"))')} section=${await driver.evaluate('document.querySelector("[aria-selected=true][data-docker-section]")?.dataset.dockerSection')}`);
    });
  };
  const confirmDialog = async (resources, accept = true) => {
    await driver.waitFor('Boolean(document.querySelector("[data-docker-confirm]"))', 'confirmation dialog');
    const dialog = await text('[data-docker-confirm]');
    assert.ok(dialog.includes(`Context: ${fixture.context}`), `The confirmation names the context: ${dialog}`);
    const portable = (value) => String(value).replaceAll(/\\/g, '/');
    for (const resource of resources) assert.ok(portable(dialog).includes(portable(resource)), `The confirmation names ${resource}: ${dialog}`);
    await (accept ? click('[data-docker-confirm-accept]') : clickText('[data-docker-confirm] button', 'Cancel'));
    await driver.waitFor('!document.querySelector("[data-docker-confirm]")', 'confirmation closed');
  };

  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]"))', 'Docker Workbench');
  await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(fixture.context)})`, 'fixture context listed', 30000);
  await choose('select[aria-label="Docker context for VibeForge"]', fixture.context);
  await driver.waitFor('Boolean(document.querySelector("[data-docker-section=Containers]"))', 'engine ready', 30000);

  // Files tab: browse, explain permission denied, copy a file out with its hash.
  await section('Containers');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-container="vf-fixture-shell"]\'))', 'fixture container listed', 20000);
  await clickText('[data-docker-container="vf-fixture-shell"] button', 'vf-fixture-shell');
  await click('[data-docker-inspector-tab="Files"]');
  await fill('input[aria-label="Container folder"]', '/data');
  await clickText('[role="tabpanel"] form button', 'Open');
  await driver.waitFor('Boolean(document.querySelector(\'ul[aria-label="Files in /data"]\'))', 'files listed').catch(async (error) => {
    throw new Error(`${error.message}: ${await text('[role="tabpanel"]')}`);
  });
  assert.match(await text('ul[aria-label="Files in /data"]'), /sub\/.*report\.txt/s);
  await fill('input[aria-label="Container folder"]', '/root/secret');
  await clickText('[role="tabpanel"] form button', 'Open');
  await bodyHas("Permission denied: the container's user cannot read /root/secret", 'permission explained');
  await fill('input[aria-label="Container folder"]', '/data');
  await clickText('[role="tabpanel"] form button', 'Open');
  await driver.waitFor('Boolean(document.querySelector(\'button[aria-label="Copy report.txt to this computer"]\'))', 'copy button');
  await driver.answerNextOpenDialog([copies]);
  await click('button[aria-label="Copy report.txt to this computer"]');
  await bodyHas(`Copied /data/report.txt to ${path.join(copies, 'report.txt')}`, 'copy reported');
  assert.equal(await fs.readFile(path.join(copies, 'report.txt'), 'utf8'), 'fixture report\nline two\n');
  await driver.answerNextOpenDialog([copies]);
  await click('button[aria-label="Copy report.txt to this computer"]');
  await bodyHas('report.txt already exists in that folder', 'existing file protected');
  pass('Container Files: browse, permission-denied explanation, copy out with hash, no overwrite');

  // Shell tab: a real TTY through node-pty and `docker exec -it`.
  await click('[data-docker-inspector-tab="Shell"]');
  await clickText('button', 'Open shell');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-shell] .xterm"))', 'terminal mounted', 20000);
  await driver.waitFor('(document.querySelector("[data-docker-shell] .xterm-rows")?.textContent ?? "").includes("/ #")', 'shell prompt', 20000);
  await click('[data-docker-shell] .xterm');
  await driver.type('echo gui-tty-ok');
  await driver.press('Enter', 0, 'Enter');
  // The typed command echoes once; the command's own output makes a second occurrence.
  await driver.waitFor('((document.querySelector("[data-docker-shell] .xterm-rows")?.textContent ?? "").match(/gui-tty-ok/g) ?? []).length >= 2', 'echo output', 15000);
  await driver.type('tty');
  await driver.press('Enter', 0, 'Enter');
  await driver.waitFor('(document.querySelector("[data-docker-shell] .xterm-rows")?.textContent ?? "").includes("/dev/pts/0")', 'tty output', 15000).catch(async (error) => {
    throw new Error(`${error.message}: ${JSON.stringify(await text('[data-docker-shell] .xterm-rows'))} input=${JSON.stringify([...fixture.state.execs.values()].map((exec) => exec.input))}`);
  });
  assert.ok([...fixture.state.execs.values()].some((exec) => exec.tty), 'the exec was created with a TTY');
  await clickText('button', 'Close shell');
  await driver.waitFor('!document.querySelector("[data-docker-shell]")', 'shell closed', 10000);
  assert.equal(fixture.state.containers.get(fixture.shellId).State, 'running', 'closing the shell leaves the container running');
  pass('Container Shell: interactive TTY runs commands; closing leaves the container running');

  // Volumes: browse via helper, back up, cancel a slow backup, restore with confirmation and overwrite protection.
  await section('Volumes');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-volume="vf-fixture-data"] button'))`, 'vf-fixture-data listed', 20000);
  await clickText('[data-docker-volume="vf-fixture-data"] button', 'vf-fixture-data');
  await driver.waitFor('Boolean(document.querySelector(\'ul[aria-label="Volume vf-fixture-data files"]\'))', 'volume files', 20000);
  assert.match(await text('ul[aria-label="Volume vf-fixture-data files"]'), /nested\/.*empty\.txt.*notes\.txt/s);
  await clickText('ul[aria-label="Volume vf-fixture-data files"] button', 'nested/');
  await driver.waitFor('(document.querySelector(\'ul[aria-label="Volume vf-fixture-data files"]\')?.textContent ?? "").includes("data.bin")', 'nested listing', 20000);
  await fill('input[aria-label="Backup name"]', 'gui-backup');
  await driver.answerNextOpenDialog([backups]);
  await clickText('button', 'Back up to folder…');
  await driver.waitFor('(document.querySelector(\'[aria-label="Volume job"]\')?.textContent ?? "").includes("done")', 'backup done', 30000);
  const archive = path.join(backups, 'gui-backup.tar');
  const manifest = JSON.parse(await fs.readFile(`${archive}.manifest.json`, 'utf8'));
  assert.equal(manifest.sha256, sha(await fs.readFile(archive)));
  fixture.state.archiveDelayMs = 4000;
  await fill('input[aria-label="Backup name"]', 'gui-cancelled');
  await driver.answerNextOpenDialog([backups]);
  await clickText('button', 'Back up to folder…');
  await driver.waitFor('Boolean([...document.querySelectorAll(\'[aria-label="Volume job"] button\')].find((b) => b.textContent === "Cancel"))', 'cancel offered', 10000);
  await clickText('[aria-label="Volume job"] button', 'Cancel');
  await driver.waitFor('(document.querySelector(\'[aria-label="Volume job"]\')?.textContent ?? "").includes("no backup file was written")', 'backup cancelled', 20000);
  fixture.state.archiveDelayMs = 0;
  assert.deepEqual((await fs.readdir(backups)).sort(), ['gui-backup.tar', 'gui-backup.tar.manifest.json']);
  pass('Volume browse through a removed helper, verified backup with manifest, cancelled backup leaves nothing behind');

  await section('Volumes');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-volume="vf-fixture-empty"] button'))`, 'vf-fixture-empty listed', 20000);
  await clickText('[data-docker-volume="vf-fixture-empty"] button', 'vf-fixture-empty');
  await driver.waitFor('document.body.innerText.includes("Empty.")', 'empty volume', 20000);
  await driver.answerNextOpenDialog([backups]);
  await clickText('button', 'Choose backup folder');
  await fill('input[aria-label="Backup file"]', 'gui-backup.tar');
  await clickText('button', 'Restore into vf-fixture-empty');
  // The renderer composes the displayed archive path with `/` so the same
  // confirmation remains portable across Windows and POSIX. The native file
  // APIs above intentionally keep the host separator.
  await confirmDialog(['volume vf-fixture-empty', `from ${archive.replaceAll(/\\/g, '/')}`]);
  await driver.waitFor('(document.querySelector(\'[aria-label="Volume job"]\')?.textContent ?? "").includes("Restored and verified 3 files into vf-fixture-empty")', 'restore verified', 30000);
  assert.equal(fixture.state.volumes.get('vf-fixture-empty').files.get('notes.txt').content.toString(), 'volume note\n');
  await clickText('button', 'Restore into vf-fixture-empty');
  await confirmDialog(['volume vf-fixture-empty']);
  await confirmDialog(['volume vf-fixture-empty'], false);
  await bodyHas('Restore cancelled. The volume was not changed.', 'overwrite declined');
  pass('Volume restore names the volume and archive, verifies every file, and asks again before overwriting content');

  // Images: registry sign-in, push with a confirmation naming the registry, build with a masked build argument.
  await section('Images');
  const ref = `${fixture.state.registry}/team/gui:1.0`;
  await click('button[aria-label="Tag fixture/alpine:local"]');
  await fill('input[aria-label="New tag"]', ref);
  await clickText('button', 'Create tag');
  await driver.waitFor(`Boolean(document.querySelector('[data-docker-image="${ref}"]'))`, 'tagged image', 20000);
  await clickText('button', 'Registries');
  await driver.waitFor(`document.querySelector('[data-registry-mode]')?.dataset.registryMode === 'vibeforge' && document.querySelector('[data-registry-store]')?.textContent.includes('VibeForge encrypted store')`, 'VibeForge store is the default', 20000);
  await fill('input[aria-label="Registry host"]', fixture.state.registry);
  await fill('input[aria-label="Registry user name"]', 'fixture-user');
  await fill('input[aria-label="Registry password or token"]', 'fixture-pass');
  await clickText('section[aria-label="Registries"] button', 'Sign in');
  await bodyHas(`Signed in to ${fixture.state.registry}.`, 'signed in');
  await click(`button[aria-label="Push ${ref}"]`);
  await confirmDialog([ref, `registry ${fixture.state.registry}`]);
  await driver.waitFor('(document.querySelector(\'[data-docker-stream="push"] h3\')?.textContent ?? "").includes("complete")', 'push complete', 30000);
  assert.match(await text('[data-docker-stream="push"] [data-docker-log]'), new RegExp(fixture.state.pushed.at(-1).digest));
  await clickText('[data-docker-stream="push"] button', 'Close');
  pass('Registry sign-in saved in the VibeForge encrypted store by default, and push with a confirmation naming the registry');

  await clickText('button', 'Build…');
  await driver.answerNextOpenDialog([buildRoot]);
  await clickText('form[aria-label="Build image"] button', 'Choose build folder…');
  await driver.waitFor(`document.querySelector('[data-docker-build-root]')?.textContent === ${JSON.stringify(buildRoot)}`, 'build folder');
  await fill('input[aria-label="Build tag"]', 'vf-gui-built:dev');
  await clickText('form[aria-label="Build image"] button', 'Add build argument');
  await fill('input[aria-label="Build argument 1 name"]', 'TOKEN');
  await fill('input[aria-label="Build argument 1 value"]', secret);
  await clickText('form[aria-label="Build image"] button', 'Build');
  await driver.waitFor('(document.querySelector(\'[data-docker-stream="build"] h3\')?.textContent ?? "").includes("complete")', 'build complete', 60000);
  const log = await text('[data-docker-stream="build"] [data-docker-log]');
  assert.match(log, /Successfully tagged vf-gui-built:dev/);
  assert.ok(!log.includes(secret), 'the build-argument value is not shown');
  assert.deepEqual(fixture.state.builds.at(-1).buildargs, ['TOKEN']);
  await clickText('[data-docker-stream="build"] button', 'Close');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-image="vf-gui-built:dev"]\'))', 'built image listed', 20000);
  pass('Image build from a chosen folder with a masked build argument');

  // XWB-0001: link the project to a Compose stack by exact context and file; reopen it from the project bar; an
  // unavailable linked context stays listed with guidance and nothing is switched.
  await section('Compose');
  await fill('input[aria-label="Folder to scan for Compose files"]', project);
  await clickText('form button', 'Scan');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-compose-valid]"))', 'Compose file validated', 60000).catch(async (error) => { throw new Error(`${error.message}: ${await text('[role="tabpanel"]')}`); });
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-project-link="unlinked"] button:not([disabled])\'))', 'link button');
  await click('[data-docker-project-link="unlinked"] button');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-project-link="linked"]\'))', 'stack linked');
  const linkFile = path.join(project, '.vibeforge', 'docker-stacks.json');
  const stored = JSON.parse(await fs.readFile(linkFile, 'utf8'));
  assert.equal(stored.stacks.length, 1);
  assert.deepEqual({ file: stored.stacks[0].file, composeProject: stored.stacks[0].composeProject, context: stored.stacks[0].context }, { file: 'infra/compose.yaml', composeProject: 'vf-link-stack', context: fixture.context });
  await driver.waitFor('document.querySelector(\'[data-docker-linked-stack="vf-link-stack"]\')?.dataset.dockerLinkedState === "available"', 'project bar lists the stack');
  // Reopen: a fresh page load with the scan folder forgotten finds the stack from the project file alone.
  await driver.evaluate('localStorage.removeItem("vibeforge-docker-compose-folder"), true');
  stored.stacks.push({ id: '6f1b2c3d-0000-4000-8000-000000000001', file: 'infra/compose.yaml', composeProject: 'vf-link-stack', context: 'vps:00000000-0000-4000-8000-00000000abcd' });
  await fs.writeFile(linkFile, JSON.stringify(stored));
  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-project-stacks]"))', 'Docker Workbench with project stacks');
  await section('Containers');
  const contextBefore = await driver.evaluate('document.querySelector(\'select[aria-label="Docker context for VibeForge"]\').value');
  await driver.waitFor('document.querySelectorAll("[data-docker-linked-stack]").length === 2', 'both links listed');
  const unavailable = await text('[data-docker-linked-state="unavailable"]');
  assert.match(unavailable, /VPS over SSH \(connect it below\) is not available; nothing was switched/);
  assert.equal(await driver.evaluate('Boolean(document.querySelector(\'[data-docker-linked-state="unavailable"] button\'))'), false, 'an unavailable link offers no Open');
  assert.equal(await driver.evaluate('document.querySelector(\'select[aria-label="Docker context for VibeForge"]\').value'), contextBefore, 'listing links changes no context');
  await clickText('[data-docker-linked-state="available"] button', 'Open');
  await driver.waitFor('document.querySelector(\'[data-docker-section="Compose"]\')?.getAttribute("aria-selected") === "true"', 'Compose section opened');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-project-link="linked"]\'))', 'linked stack opened', 60000);
  assert.equal(await driver.evaluate('document.querySelector(\'input[aria-label="Folder to scan for Compose files"]\').value'), path.join(project, 'infra'));
  await clickText('[data-docker-project-link="linked"] button', 'Unlink from project');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-project-link="unlinked"]\'))', 'stack unlinked');
  assert.deepEqual(JSON.parse(await fs.readFile(linkFile, 'utf8')).stacks.map((entry) => entry.context), ['vps:00000000-0000-4000-8000-00000000abcd']);
  await fs.rm(path.join(project, '.vibeforge'), { recursive: true, force: true });
  pass('XWB-0001 project linked to a Compose stack by exact context and file, reopened from the project, unavailable target listed with guidance, unlinked');

  // XWB-0004: review a redacted log selection, consent, and attach it to the Docker agent draft (nothing is sent).
  await section('Containers');
  await clickText('[data-docker-container="vf-fixture-shell"] button', 'vf-fixture-shell');
  await click('[data-docker-inspector-tab="Logs"]');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-log-share]"))', 'log share panel', 20000);
  await driver.evaluate('document.querySelector("[data-docker-log-share]").open = true');
  await fill('input[aria-label="Log line filter"]', 'error');
  await clickText('[data-docker-log-share] form button', 'Review excerpt');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-log-excerpt]"))', 'log excerpt', 20000).catch(async (error) => { throw new Error(`${error.message}: ${await text('[data-docker-log-share]')}`); });
  const shared = await text('[data-docker-log-excerpt] pre');
  for (const leak of ['fixture-log-secret-7731', 'fixture-db-pass-5521', 'abcdefghijklmnop']) assert.ok(!shared.includes(leak), `${leak} is shown in the excerpt`);
  assert.match(shared, /\[redacted API_TOKEN\]/);
  assert.equal(shared.split('\n').length, 3, 'only the three ERROR lines are selected');
  assert.match(await text('[data-docker-log-redactions]'), /value of API_TOKEN/);
  await clickText('[data-docker-log-excerpt] button', 'Attach to agent message…');
  await confirmDialog(['vf-fixture-shell: 3 lines', 'Redacted:']);
  await driver.waitFor('Boolean(document.querySelector(\'[data-agent-dock="docker"] [data-attachment="text"]\'))', 'attachment in the Docker agent draft', 20000);
  assert.match(await text('[data-agent-dock="docker"] [data-attachment="text"]'), /vf-fixture-shell-logs-.*\.log/);
  assert.equal(await driver.evaluate('document.querySelectorAll(\'[data-agent-dock="docker"] [data-agent-message]\').length'), 0, 'nothing was sent');
  await click('[data-agent-dock="docker"] [data-attachment="text"] button[aria-label^="Remove"]');
  await driver.waitFor('!document.querySelector(\'[data-agent-dock="docker"] [data-attachment="text"]\')', 'attachment removed');
  pass('XWB-0004 container logs: filtered selection reviewed with secrets redacted, consent, attached to the agent draft and removable; nothing sent');

  // XWB-0002: Open in Database from the container; the password is masked in the confirmation and the profile opens.
  await section('Containers');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-container="vf-fixture-postgres"]\'))', 'database container listed', 20000);
  await clickText('[data-docker-container="vf-fixture-postgres"] button', 'vf-fixture-postgres');
  await click('[data-docker-inspector-tab="Overview"]');
  await click('[data-docker-open-database]');
  await driver.waitFor('Boolean(document.querySelector("[data-docker-confirm]"))', 'open-in-database confirmation');
  const shown = await text('[data-docker-confirm]');
  assert.ok(!shown.includes(pg.password), 'the password is masked in the confirmation');
  assert.match(shown, /Password: •••••• \(POSTGRES_PASSWORD\)/);
  await confirmDialog([`PostgreSQL · ${pg.user}@127.0.0.1:${pg.port}/${pg.database}`, 'Compose vf-fixture-stack · service db']);
  await driver.waitFor(`location.pathname === '/database'`, 'Database Workbench opened', 20000);
  await driver.waitFor(`!![...document.querySelectorAll('nav[aria-label="Database schemas"] button')].find((b) => b.textContent.trim() === 'public')`, 'container database schemas', 40000);
  const opened = (await savedProfiles()).filter((entry) => entry.name === 'vf-fixture-stack · db (container)');
  assert.equal(opened.length, 1);
  assert.deepEqual([opened[0].engine, opened[0].host, opened[0].port, opened[0].username, opened[0].database, opened[0].readOnly, opened[0].hasPassword, 'password' in opened[0]],
    ['postgres', '127.0.0.1', pg.port, pg.user, pg.database, true, true, false]);
  assert.ok(pg.state.log.some((entry) => /information_schema\.schemata/.test(entry.sql)), 'the Database Workbench queried the container database');
  // Opening again reuses the saved connection instead of duplicating it.
  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]"))', 'Docker Workbench again');
  await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(fixture.context)})`, 'fixture context listed again', 30000);
  await choose('select[aria-label="Docker context for VibeForge"]', fixture.context);
  await section('Containers');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-container="vf-fixture-postgres"]\'))', 'database container listed again', 20000);
  await clickText('[data-docker-container="vf-fixture-postgres"] button', 'vf-fixture-postgres');
  await click('[data-docker-inspector-tab="Overview"]');
  await click('[data-docker-open-database]');
  await confirmDialog([`${pg.user}@127.0.0.1:${pg.port}`]);
  await driver.waitFor(`location.pathname === '/database'`, 'Database Workbench opened again', 20000);
  assert.equal((await savedProfiles()).filter((entry) => entry.name.startsWith('vf-fixture-stack')).length, 1, 'no duplicate connection');
  pass('XWB-0002 Open in Database from a container: masked confirmation, read-only profile saved once, opened and queried');

  // XWB-0003 + XWB-0009 (fake engine): the stack's web service opens in the Code Workspace browser, its logs are read,
  // its database was opened above, and stopping the web container after confirmation stops only that container.
  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]"))', 'Docker Workbench for the web service');
  await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(fixture.context)})`, 'fixture context listed for web', 30000);
  await choose('select[aria-label="Docker context for VibeForge"]', fixture.context);
  await section('Containers');
  await driver.waitFor('Boolean(document.querySelector(\'[data-docker-container="vf-fixture-web"]\'))', 'web container listed', 20000);
  await clickText('[data-docker-container="vf-fixture-web"] button', 'vf-fixture-web');
  await click('[data-docker-inspector-tab="Logs"]');
  await bodyHas('ERROR upstream db timeout (fixture)', 'web container logs', 20000);
  await click('[data-docker-inspector-tab="Overview"]');
  const webUrl = `http://localhost:${webPort}`;
  await click(`[data-docker-open-port="${webUrl}"]`);
  await driver.waitFor(`location.pathname === '/workspace'`, 'Code Workspace opened', 30000);
  await driver.waitFor(`(document.querySelector('webview')?.getAttribute('src') ?? '').startsWith(${JSON.stringify(webUrl)})`, 'workspace browser shows the service', 30000);
  for (let tries = 0; tries < 60 && webHits.length === 0; tries++) await delay(500);
  assert.ok(webHits.length > 0, 'the workspace browser loaded the service page');
  await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-workbench]"))', 'Docker Workbench to stop the service');
  await driver.waitFor(`[...document.querySelectorAll('select[aria-label="Docker context for VibeForge"] option')].some((o) => o.value === ${JSON.stringify(fixture.context)})`, 'fixture context listed to stop', 30000);
  await choose('select[aria-label="Docker context for VibeForge"]', fixture.context);
  await section('Containers');
  const stoppedBefore = (fixture.state.stopped ?? []).length;
  const runningNow = () => [...fixture.state.containers.values()].filter((container) => container.State === 'running').map((container) => container.Name);
  const othersRunning = runningNow().filter((name) => name !== '/vf-fixture-web');
  await click('button[aria-label="Stop vf-fixture-web"]');
  await confirmDialog(['vf-fixture-web']);
  await driver.waitFor('document.querySelector(\'[data-docker-container="vf-fixture-web"] [data-docker-state]\')?.dataset.dockerState === "exited"', 'web container stopped', 20000);
  assert.deepEqual(fixture.state.stopped.slice(stoppedBefore), ['/vf-fixture-web'], 'only the approved container was stopped');
  assert.ok(othersRunning.includes('/vf-fixture-postgres'));
  assert.deepEqual(runningNow(), othersRunning, 'every other container keeps running in the engine');
  pass('XWB-0003/XWB-0009 stack web service opened in the workspace browser, logs read, database opened, only the approved container stopped');

  if (ssh) {
    // DK-CTX-0005: connect to the VPS engine through VibeForge's own SSH connection and manage it like a local one.
    const saved = await (await fetch('http://127.0.0.1:3456/api/remote/profiles', { method: 'POST', headers: workbench, body: JSON.stringify({
      kind: 'vps', name: 'VF E2E Docker VPS', host: '127.0.0.1', port: ssh.port, username: ssh.username,
      privateKey: ssh.privateKey ?? readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
    }) })).json();
    const vpsId = (saved.profile ?? saved).id;
    await driver.open('/docker', 'Boolean(document.querySelector("[data-docker-remote]"))', 'Docker Workbench with remote engines');
    await driver.evaluate('document.querySelector("[data-docker-remote]").open = true');
    await driver.waitFor(`[...document.querySelectorAll('select[aria-label="VPS for Docker"] option')].some((o) => o.value === ${JSON.stringify(vpsId)})`, 'VPS listed', 20000);
    await choose('select[aria-label="VPS for Docker"]', vpsId);
    await fill('input[aria-label="Remote Docker socket"]', ssh.remoteSocket ?? fixture.socket);
    await clickText('[data-docker-remote] button', 'Connect');
    await driver.waitFor('Boolean(document.querySelector("[data-docker-remote-state=connected]"))', 'tunnel connected', 30000).catch(async (error) => {
      throw new Error(`${error.message}: ${await text('[data-docker-remote]')}`);
    });
    await driver.waitFor(`document.querySelector('select[aria-label="Docker context for VibeForge"]')?.value === ${JSON.stringify(`vps:${vpsId}`)}`, 'VPS context selected', 30000);
    await bodyHas('Remote over SSH', 'remote readiness badge', 30000);
    await section('Containers');
    await driver.waitFor('Boolean(document.querySelector(\'[data-docker-container="vf-fixture-shell"]\'))', 'remote containers listed', 20000).catch(async (error) => {
      throw new Error(`${error.message}: ${await text('[data-docker-workbench]')}`);
    });
    assert.match(ssh.log, /Accepted publickey/);
    await clickText('[data-docker-remote] button', 'Disconnect');
    await driver.waitFor('!document.querySelector("[data-docker-remote-state=connected]")', 'tunnel closed', 20000);
    await driver.waitFor(`document.querySelector('select[aria-label="Docker context for VibeForge"]')?.value !== ${JSON.stringify(`vps:${vpsId}`)}`, 'VPS context released', 30000);
    pass('DK-CTX-0005 Docker on a VPS: verified SSH tunnel to the engine socket, containers listed, disconnect releases the context');
  }

  assert.equal(userConfigStamp(), userConfigBefore, 'the user Docker config file was not modified');
  pass('The user\'s Docker config file is unchanged and no credential store was reachable');
  await delay(100);
}, cleanup);
