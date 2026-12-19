// SSH/VPS workbench GUI journeys (SSH-0001..SSH-0008) in Electron against a disposable local sshd.
// Usage: node scripts/desktop-ssh-e2e.mjs  (the dev server must be running on http://127.0.0.1:3456)
// The fixture sshd runs as the current user on 127.0.0.1 with throwaway keys (scripts/ssh-fixture.mjs); ~/.ssh is never
// read or written. Profiles this run adds to .vibeforge/connections.local.json are removed at the end.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { connect, createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { journeys, launchWorkspace, PRIMARY } from './electron-cdp.mjs';
import { keyFingerprint, startSshFixture } from './ssh-fixture.mjs';
import { isolateThisProcess } from './credential-guard.mjs';

// Standing rule: Electron inherits no SSH agent, credential helper, real docker/git config or OS-keychain secret key.
process.on('exit', isolateThisProcess());

const root = path.resolve(import.meta.dirname, '..');
const connectionsFile = path.join(root, '.vibeforge', 'connections.local.json');
const hadConnectionsFile = existsSync(connectionsFile);
const prefix = 'VF E2E SSH';
const q = JSON.stringify;
const workbench = { 'X-VibeForge-Client': 'workbench', 'Content-Type': 'application/json' };

const fixture = await startSshFixture();
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ssh-e2e-'));
const remoteDir = await fs.realpath(await fs.mkdtemp(path.join(fixture.dir, 'remote-')));
await fs.mkdir(path.join(remoteDir, 'nested'));
await fs.writeFile(path.join(remoteDir, 'seed.txt'), `seed ${Date.now()}\n`.repeat(2000));
await fs.writeFile(path.join(remoteDir, 'nested', 'inner.txt'), 'inner\n');
const uploadSource = path.join(work, 'upload-payload.bin');
await fs.writeFile(uploadSource, Buffer.from(Array.from({ length: 180000 }, (_, index) => (index * 7) % 256)));
const downloadTarget = path.join(work, 'downloaded-seed.txt');
const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-ssh-e2e-project-'));

// An HTTP service reachable only "behind" the SSH server (both are this machine; the app reaches it through the tunnel).
const web = http.createServer((_request, response) => response.end('vf-forwarded-ok'));
await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
const webPort = web.address().port;
// A TCP probe standing in for a database: it records the bytes a client sends and which local process connected.
const probeHits = [];
const probe = createServer((socket) => {
  const hit = { bytes: Buffer.alloc(0), peerCommand: '' };
  probeHits.push(hit);
  socket.on('data', (chunk) => { hit.bytes = Buffer.concat([hit.bytes, chunk]).subarray(0, 4096); });
  socket.on('error', () => {});
  try {
    const owner = execFileSync('lsof', ['-nP', '-a', `-iTCP@127.0.0.1:${socket.remotePort}`, '-sTCP:ESTABLISHED', '-Fc'], { encoding: 'utf8' });
    hit.peerCommand = owner.split('\n').filter((line) => line.startsWith('c')).map((line) => line.slice(1)).join(',');
  } catch { hit.peerCommand = 'unknown'; }
  setTimeout(() => socket.destroy(), 1500);
});
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const probePort = probe.address().port;

const accepted = () => [...fixture.log.matchAll(/Accepted publickey for \S+ from \S+ port \d+ ssh2: (\S+) (SHA256:\S+)/g)].map((match) => match[2]);
const fp = (file) => keyFingerprint(`${file}.pub`);

let sleepPid = 0;
async function cleanup() {
  // The test's own `sleep` normally exits on the signal journey; end it here if that journey did not run.
  if (sleepPid) { try { process.kill(sleepPid, 'SIGTERM'); } catch { /* already exited */ } }
  web.close();
  probe.close();
  try {
    const { profiles } = await (await fetch('http://127.0.0.1:3456/api/remote/profiles', { headers: workbench })).json();
    for (const profile of profiles.filter((entry) => entry.name.startsWith(prefix))) {
      await fetch('http://127.0.0.1:3456/api/remote/profiles', { method: 'POST', headers: workbench, body: q({ action: 'remove', id: profile.id }) });
    }
    if (!hadConnectionsFile && existsSync(connectionsFile) && JSON.parse(readFileSync(connectionsFile, 'utf8')).length === 0) await fs.rm(connectionsFile);
  } catch (error) { console.error('Profile cleanup failed:', error); }
  await fixture.stop();
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(project, { recursive: true, force: true });
  const left = process.platform === 'win32'
    ? ''
    : (spawnSync('pgrep', ['-f', fixture.dir], { encoding: 'utf8' }).stdout ?? '').trim();
  console.log(left ? `WARNING fixture processes still running: ${left}` : 'Fixture sshd and ssh-agent stopped.');
}

await journeys('SSH', launchWorkspace({ project, shots: process.env.VF_SHOTS, mainProcess: true }), async (driver, pass) => {
  const find = (expression, name) => driver.evaluate(`(() => { const el = ${expression}; if (!el) return false; el.setAttribute('data-e2e', ${q(name)}); return true; })()`);
  const field = (label, scope = 'document') => `[...${scope}.querySelectorAll('label')].find((l) => l.firstChild?.textContent?.trim() === ${q(label)})?.querySelector('input,textarea,select')`;
  const button = (text, scope = 'document') => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${q(text)} && !b.disabled && b.offsetParent)`;
  async function clickElement(expression, name) {
    await driver.waitFor(`!!(${expression})`, name, 30000);
    await find(expression, name);
    await driver.click(await driver.center(`[data-e2e=${q(name)}]`));
  }
  const clickButton = (text, scope) => clickElement(button(text, scope), `button ${text}`);
  async function clearFocused() {
    await driver.evaluate(`document.activeElement.select?.(), true`);
    await driver.press('a', PRIMARY);
    await driver.press('Backspace');
    // Number inputs ignore select-all in some Chromium builds; delete what is left key by key.
    for (let left = 0; left < 12 && await driver.evaluate(`document.activeElement.value.length > 0`); left++) {
      await driver.press('Delete');
      await driver.press('Backspace');
    }
  }
  async function fill(label, value) {
    await clickElement(field(label), `field ${label}`);
    await clearFocused();
    if (value) await driver.type(String(value));
  }
  async function fillInput(ariaLabel, value) {
    await clickElement(`document.querySelector('input[aria-label=${q(ariaLabel)}]')`, `input ${ariaLabel}`);
    await clearFocused();
    await driver.type(String(value));
  }
  async function choose(label, text) {
    await find(field(label), `select ${label}`);
    const done = await driver.evaluate(`(() => { const el = document.querySelector('[data-e2e="select ${label}"]'); const option = [...el.options].find((o) => o.textContent.includes(${q(text)})); if (!option) return false; el.focus();
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    assert.ok(done, `option ${text} in ${label}`);
  }
  const bodyText = () => driver.evaluate('document.body.innerText');
  const waitText = (text, label = text, timeout = 30000) => driver.waitFor(`document.body.innerText.includes(${q(text)})`, label, timeout);
  const terminalText = () => driver.evaluate(`[...document.querySelectorAll('.xterm-rows')].map((rows) => rows.textContent).join('\\n')`);
  async function confirm(label) {
    await driver.waitFor(`!!document.querySelector('[role="alertdialog"]')`, 'confirmation dialog');
    const text = await driver.evaluate(`document.querySelector('[role="alertdialog"]').innerText`);
    await clickButton(label, `document.querySelector('[role="alertdialog"]')`);
    await driver.waitFor(`!document.querySelector('[role="alertdialog"]')`, 'confirmation closed');
    return text;
  }
  async function selectProfile(name) {
    await clickElement(`[...document.querySelectorAll('aside button[aria-pressed]')].find((b) => b.textContent.includes(${q(name)}))`, `profile ${name}`);
  }
  async function overviewShowsHost() {
    await driver.waitFor(`document.querySelector('#vps-tab-panel')?.innerText.includes(${q(os.hostname().split('.')[0])}) && !!document.querySelector('[role="meter"][aria-label="CPU"]')`, 'overview metrics', 40000);
  }
  /** Add a VPS through the editor, checking that the shown host key matches what ssh-keygen reports for the server. */
  async function addVps({ name, privateKey, passphrase, agentSocket }) {
    // The first click can land before the page has hydrated; click again until the editor opens.
    for (let attempt = 0; attempt < 10 && !(await driver.evaluate(`!!document.querySelector('h1')?.textContent.includes('Add VPS')`)); attempt++) {
      await clickElement(`document.querySelector('button[aria-label="Add VPS"]')`, 'add vps');
      await delay(700);
    }
    await driver.waitFor(`document.querySelector('h1')?.textContent.includes('Add VPS')`, 'VPS editor');
    await fill('Name', name);
    await fill('Host', fixture.host);
    await fill('Port', fixture.port);
    await fill('Username', fixture.username);
    if (privateKey) await fill('Private key', privateKey);
    if (passphrase) await fill('Key passphrase', passphrase);
    if (agentSocket) {
      await clickElement(`${field('Use SSH agent')} ?? [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Use SSH agent')?.querySelector('input')`, 'agent checkbox');
      await fill('SSH agent socket', agentSocket);
    }
    await clickButton('Check SSH host key');
    await driver.waitFor(`/SHA256:[A-Za-z0-9+/]{43}/.test(document.querySelector('form')?.innerText ?? '')`, 'host fingerprint', 20000);
    const shown = (await driver.evaluate(`document.querySelector('form').innerText`)).match(/SHA256:[A-Za-z0-9+/]{43}/)[0];
    assert.equal(shown, fixture.hostFingerprint, 'the editor shows the fingerprint ssh-keygen reports for the fixture host key');
    await clickElement(`[...document.querySelectorAll('label')].find((l) => l.textContent.includes('Trust this host fingerprint'))?.querySelector('input')`, 'trust');
    await clickButton('Save connection');
    await driver.waitFor(`!!document.querySelector('#vps-tab-panel')`, 'saved profile details', 30000);
    return shown;
  }
  async function editProfile(changes) {
    await clickButton('Edit');
    await waitText('Edit VPS');
    for (const [label, value] of changes) await fill(label, value);
    await clickButton('Save connection');
    await driver.waitFor(`!!document.querySelector('#vps-tab-panel')`, 'saved profile details', 30000);
  }
  async function tab(name) {
    await clickElement(`[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === ${q(name)})`, `tab ${name}`);
    await driver.waitFor(`[...document.querySelectorAll('[role="tab"][aria-selected="true"]')].some((t) => t.textContent.trim() === ${q(name)})`, `${name} selected`);
  }

  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench');
  pass('VPS workbench opens');

  // SSH-0002: private-key options. A protected key without its passphrase is explained, then works with it.
  const name = `${prefix} key`;
  const fingerprint = await addVps({ name, privateKey: readFileSync(fixture.keys.protected, 'utf8') });
  pass(`SSH-0001 add host: shown fingerprint ${fingerprint} equals ssh-keygen -l of the server host key`);
  await driver.waitFor(`document.querySelector('#vps-tab-panel [role="alert"]')?.innerText.includes('encrypted. Enter its passphrase')`, 'passphrase required', 30000);
  pass('SSH-0002 protected key without passphrase is refused with an actionable message');
  await editProfile([['Key passphrase', fixture.passphrase]]);
  await overviewShowsHost();
  assert.equal(accepted().at(-1), fp(fixture.keys.protected), 'sshd accepted the passphrase-protected ed25519 key');
  pass('SSH-0002 passphrase-protected ed25519 key authenticates (sshd log names that key)');
  await editProfile([['Private key', readFileSync(fixture.keys.rsa, 'utf8')]]);
  await overviewShowsHost();
  assert.equal(accepted().at(-1), fp(fixture.keys.rsa));
  pass('SSH-0002 RSA key authenticates (sshd log names the RSA key)');
  await editProfile([['Private key', readFileSync(fixture.keys.ed25519, 'utf8')]]);
  await overviewShowsHost();
  assert.equal(accepted().at(-1), fp(fixture.keys.ed25519));
  pass('SSH-0002 unencrypted ed25519 key authenticates (sshd log names the ed25519 key)');
  const agentSocket = await fixture.startAgent();
  await addVps({ name: `${prefix} agent`, agentSocket });
  await overviewShowsHost();
  assert.equal(accepted().at(-1), fp(fixture.keys.agent), 'sshd accepted the key held only by the isolated agent');
  pass('SSH-0002 SSH agent: a profile with no stored key authenticates through an isolated ssh-agent socket');
  await selectProfile(name);
  await overviewShowsHost();

  // SSH-0003: the interactive shell under the server view is a real PTY.
  await driver.waitFor(`!!document.querySelector('.xterm-rows')`, 'SSH terminal', 30000);
  await driver.waitFor(`document.querySelector('.xterm-rows').textContent.trim().length > 0`, 'shell prompt', 30000);
  await driver.click(await driver.center('.xterm-screen'));
  await driver.type('echo VF_PTY_$((6*7)) $(tty) $TERM');
  await driver.press('Enter');
  await driver.waitFor(`/VF_PTY_42 \\/dev\\/\\S+ xterm-256color/.test([...document.querySelectorAll('.xterm-rows')].map((r) => r.textContent).join(''))`, 'PTY output', 20000);
  await driver.type('nohup sleep 4242 >/dev/null 2>&1 & echo VF_SLEEP_PID=$!');
  await driver.press('Enter');
  await driver.waitFor(`/VF_SLEEP_PID=\\d+/.test([...document.querySelectorAll('.xterm-rows')].map((r) => r.textContent).join(''))`, 'sleep pid', 20000);
  sleepPid = Number((await terminalText()).match(/VF_SLEEP_PID=(\d+)/)[1]);
  if (process.platform === 'win32') {
    await driver.type(`kill -0 ${sleepPid} && echo VF_SLEEP_ALIVE`);
    await driver.press('Enter');
    await driver.waitFor(`([...document.querySelectorAll('.xterm-rows')].map((r) => r.textContent).join('')).includes('VF_SLEEP_ALIVE')`, 'Windows fixture sleep process alive', 20000);
  } else {
    assert.equal(spawnSync('ps', ['-p', String(sleepPid), '-o', 'command=']).stdout.toString().trim(), 'sleep 4242');
  }
  pass(`SSH-0003 interactive PTY: typed command ran on a TTY (${'$TERM'}=xterm-256color) and started sleep ${sleepPid}`);

  // SSH-0004: monitoring start/stop. Each reading is one SSH login, so the sshd log shows whether polling runs.
  await waitText('Monitoring on');
  const before = accepted().length;
  await delay(11000);
  assert.ok(accepted().length >= before + 1, 'monitoring keeps reading while on');
  await clickButton('Stop monitoring');
  await waitText('Monitoring stopped');
  await waitText('Stopped; showing the last reading');
  await delay(1500);
  const stopped = accepted().length;
  await delay(11000);
  assert.equal(accepted().length, stopped, 'no SSH login happens while monitoring is stopped');
  await clickButton('Start monitoring');
  await waitText('Monitoring on');
  await driver.waitFor(`document.body.innerText.includes('Refreshes every 5s')`, 'monitoring resumed', 20000);
  for (let waited = 0; waited < 15000 && accepted().length <= stopped; waited += 250) await delay(250);
  assert.ok(accepted().length > stopped, `monitoring reads again after Start (${accepted().length} logins, ${stopped} when stopped)`);
  pass('SSH-0004 monitoring start/stop: readings stop (no new SSH logins in 11 s) and resume');

  // SSH-0007: signal the selected remote process after confirmation.
  await tab('Processes');
  await driver.waitFor(`!!document.querySelector('table[aria-label="Remote processes"] tbody tr')`, 'process list', 30000);
  await fillInput('Filter processes', process.platform === 'win32' ? 'sleep' : 'sleep 4242');
  await driver.waitFor(`!!document.querySelector('tr[data-pid="${sleepPid}"]')`, 'sleep process listed', 30000);
  await clickElement(`document.querySelector('tr[data-pid="${sleepPid}"] button')`, 'sleep row');
  await waitText(`Selected ${sleepPid}: ${process.platform === 'win32' ? '/usr/bin/sleep' : 'sleep 4242'}`);
  await clickButton('Send signal');
  const prompt = await confirm('Send TERM');
  assert.match(prompt, new RegExp(`process ${sleepPid}`));
  assert.match(prompt, new RegExp(`${fixture.username}@127\\.0\\.0\\.1:${fixture.port}`));
  await waitText(`Sent TERM to process ${sleepPid}.`);
  await driver.waitFor(`!document.querySelector('tr[data-pid="${sleepPid}"]')`, 'process gone from list', 20000);
  if (process.platform !== 'win32') assert.equal(spawnSync('ps', ['-p', String(sleepPid)]).status, 1, 'the sleep process exited');
  pass(`SSH-0007 TERM sent to remote sleep ${sleepPid} after a confirmation naming the host; process exited`);

  // SSH-0005/0006: SFTP browse, upload (with replace confirmation) and download.
  await tab('Files');
  await driver.waitFor(`!!document.querySelector('table[aria-label="Remote files"] tbody tr') || document.body.innerText.includes('This folder is empty')`, 'home listing', 30000);
  await fillInput('Remote path', remoteDir);
  await clickButton('Open');
  await driver.waitFor(`!!document.querySelector('tr[data-remote-name="seed.txt"]') && !!document.querySelector('tr[data-remote-name="nested"]')`, 'remote listing', 30000);
  await clickElement(`document.querySelector('tr[data-remote-name="nested"] button')`, 'nested folder');
  await driver.waitFor(`!!document.querySelector('tr[data-remote-name="inner.txt"]')`, 'nested listing', 20000);
  await clickElement(`document.querySelector('button[aria-label="Parent folder"]')`, 'parent');
  await driver.waitFor(`!!document.querySelector('tr[data-remote-name="seed.txt"]')`, 'back in parent', 20000);
  pass('SSH-0005 SFTP browse: opened a path, entered a folder and returned to its parent');
  await driver.chooseFiles(() => clickButton('Upload'), [uploadSource]);
  await waitText(`Uploaded upload-payload.bin`);
  await driver.waitFor(`!!document.querySelector('tr[data-remote-name="upload-payload.bin"]')`, 'uploaded file listed', 20000);
  assert.deepEqual(await fs.readFile(path.join(remoteDir, 'upload-payload.bin')), await fs.readFile(uploadSource));
  await fs.writeFile(uploadSource, 'replacement contents\n');
  await driver.chooseFiles(() => clickButton('Upload'), [uploadSource]);
  const replace = await confirm('Replace');
  assert.match(replace, /already exists/);
  await waitText(`Uploaded upload-payload.bin`);
  assert.equal(await fs.readFile(path.join(remoteDir, 'upload-payload.bin'), 'utf8'), 'replacement contents\n');
  assert.deepEqual((await fs.readdir(remoteDir)).filter((file) => file.endsWith('.part')), [], 'no partial upload files remain');
  await driver.main(`(() => { const { session } = require('electron'); session.defaultSession.once('will-download', (_event, item) => item.setSavePath(${q(downloadTarget)})); return true; })()`);
  await clickElement(`document.querySelector('button[aria-label="Download seed.txt"]')`, 'download seed');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (existsSync(downloadTarget) && (await fs.stat(downloadTarget)).size === (await fs.stat(path.join(remoteDir, 'seed.txt'))).size) break;
    await delay(200);
  }
  await delay(300);
  assert.deepEqual(await fs.readFile(downloadTarget), await fs.readFile(path.join(remoteDir, 'seed.txt')));
  pass('SSH-0006 SFTP transfer: 180 KB upload byte-identical, replace needed confirmation, download byte-identical');

  // SSH-0008 (part 1): a port forward reaches a TCP service that sits behind the SSH server.
  await tab('Port forwards');
  await fill('Port', webPort);
  await clickButton('Start forward');
  await driver.waitFor(`!!document.querySelector('[data-forward-port]')`, 'forward listed', 30000);
  const localPort = Number(await driver.evaluate(`document.querySelector('[data-forward-port]').dataset.forwardPort`));
  assert.notEqual(localPort, webPort);
  assert.equal(await (await fetch(`http://127.0.0.1:${localPort}/`)).text(), 'vf-forwarded-ok');
  await driver.waitFor(`document.querySelector('[data-forward-port]').innerText.includes('1 connection')`, 'connection counted', 15000);
  await clickButton('Stop');
  await waitText('No port forwards are running for this server.');
  const refused = await new Promise((resolve) => { const socket = connect(localPort, '127.0.0.1'); socket.once('connect', () => { socket.destroy(); resolve(false); }); socket.once('error', () => resolve(true)); });
  assert.equal(refused, true, 'the forwarded port closes on Stop');
  pass(`SSH-0008 port forward 127.0.0.1:${localPort} -> 127.0.0.1:${webPort} served the HTTP fixture, then closed on Stop`);

  // SSH-0008 (part 2): a database profile set to "SSH via" this server reaches its host and port through the tunnel.
  await driver.open('/database', `!!document.querySelector('button[aria-label="Add database"]')`, 'database workbench');
  for (let attempt = 0; attempt < 10 && !(await driver.evaluate(`!!document.querySelector('h1')?.textContent.includes('Add database')`)); attempt++) {
    await clickElement(`document.querySelector('button[aria-label="Add database"]')`, 'add database');
    await delay(700);
  }
  await driver.waitFor(`document.querySelector('h1')?.textContent.includes('Add database')`, 'database editor');
  await fill('Name', `${prefix} tunnel db`);
  await fill('Host', '127.0.0.1');
  await fill('Port', probePort);
  await fill('Username', 'vf_tunnel_user');
  await fill('Database name', 'vf_tunnel_probe');
  await choose('Connection path', `SSH via ${name}`);
  await waitText(`SSH logs in to ${name} on its own`);
  const logins = accepted().length;
  await clickButton('Test connection');
  await driver.waitFor(`!!document.querySelector('form [role="alert"]')`, 'database test result', 40000);
  const hit = probeHits.find((entry) => entry.bytes.includes('vf_tunnel_probe'));
  assert.ok(hit, 'the TCP probe received the PostgreSQL startup message naming the database');
  assert.ok(hit.bytes.includes('vf_tunnel_user'));
  if (process.platform === 'win32') assert.equal(hit.peerCommand, 'unknown', 'Windows has no lsof process-owner probe; the SSH tunnel and accepted-login checks remain authoritative');
  else assert.match(hit.peerCommand, /sshd/, `the probe's peer is the SSH server, not a direct client (${hit.peerCommand})`);
  assert.ok(accepted().length > logins, 'the test opened its own SSH login');
  const dbError = await driver.evaluate(`document.querySelector('form [role="alert"]').innerText`);
  await clickButton('Cancel');
  pass(`SSH-0008 database profile via SSH: startup packet for vf_tunnel_probe arrived at port ${probePort} from ${hit.peerCommand} (no engine, UI: "${dbError.slice(0, 80)}")`);

  // SSH-0001: the server's host key changes; the saved profile refuses to connect and names both keys.
  await fixture.rotateHostKey();
  const rotated = fixture.hostFingerprint;
  assert.notEqual(rotated, fingerprint);
  const loginsBefore = accepted().length;
  await driver.open('/vps', `!!document.querySelector('button[aria-label="Add VPS"]')`, 'VPS workbench');
  await selectProfile(name);
  await driver.waitFor(`document.querySelector('#vps-tab-panel [role="alert"]')?.innerText.includes('host key does not match')`, 'mismatch refused', 40000);
  const refusal = await driver.evaluate(`document.querySelector('#vps-tab-panel [role="alert"]').innerText`);
  assert.ok(refusal.includes(fingerprint) && refusal.includes(rotated), 'the refusal names the saved and the presented fingerprints');
  await driver.waitFor(`/host key does not match/.test([...document.querySelectorAll('.xterm-rows')].map((r) => r.textContent).join('') + document.body.innerText)`, 'terminal refused', 20000);
  assert.equal(accepted().length, loginsBefore, 'no login was attempted with the changed host key');
  await clickButton('Review host key');
  await waitText('Edit VPS');
  await clickButton('Check SSH host key');
  await waitText(rotated, 'new fingerprint shown for review');
  assert.equal((await bodyText()).includes('Trust this host fingerprint'), true);
  await clickButton('Cancel');
  pass(`SSH-0001 mismatched host key refused: saved ${fingerprint}, presented ${rotated}; no login; new key offered for explicit review`);

  // Removing a profile from the GUI deletes the saved login.
  await selectProfile(name);
  await clickButton('Edit');
  await clickButton('Remove');
  await confirm('Remove');
  pass('test profile removed through the editor');
}, cleanup);
