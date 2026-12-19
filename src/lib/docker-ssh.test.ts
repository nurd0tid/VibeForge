// DK-CTX-0005: the Docker Workbench reaches a VPS engine through VibeForge's own SSH tunnel. The SSH server is the
// disposable sshd (scripts/ssh-fixture.mjs); the "remote" engine is the FAKE Docker engine (scripts/docker-engine-fixture.mjs)
// whose Unix socket the sshd forwards to. The Docker CLI, ssh2 stream-local forwarding and the workbench are real.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';
import { startDockerEngineFixture } from '../../scripts/docker-engine-fixture.mjs';
import { assertCredentialIsolation, isolateCredentials } from '../../scripts/credential-guard.mjs';
import { findDockerCli } from '../../desktop/docker-inventory.cjs';

const require = createRequire(import.meta.url);
const { makeDockerWorkbench } = require('../../desktop/docker-workbench.cjs');
const { makeInventory } = require('../../desktop/docker-inventory.cjs');
const sshSocket = require('../../desktop/docker-ssh-socket.cjs');
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-docker-ssh-test-'));
process.env.VIBEFORGE_CONNECTIONS_FILE = path.join(work, 'connections.json');
const profiles = await import('./remote/profiles.ts');
const remote = await import('./remote/docker-ssh.ts');
// The native Windows fake engine is a named pipe, while an SSH VPS exposes a
// POSIX Unix socket. The real Windows Docker-over-SSH path is covered by the
// WSL-backed desktop E2E fixture; do not pretend the incompatible local pipe is
// a remote Linux socket in this unit fixture.
const ready = Boolean(sshdBinary && findDockerCli() && process.platform !== 'win32');
const skip = ready ? false : 'needs OpenSSH sshd and the Docker CLI';

type Ssh = Awaited<ReturnType<typeof startSshFixture>>;
type Engine = Awaited<ReturnType<typeof startDockerEngineFixture>>;
let ssh: Ssh;
let engine: Engine;
let restore = () => {};

before(async () => {
  if (!ready) return;
  engine = await startDockerEngineFixture();
  ssh = await startSshFixture();
  const saved = { ...process.env };
  const isolated = isolateCredentials(process.env, { dockerConfig: engine.config });
  for (const key of Object.keys(process.env)) if (!(key in isolated.env)) delete process.env[key];
  Object.assign(process.env, isolated.env);
  assertCredentialIsolation(process.env);
  restore = () => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); isolated.cleanup(); };
});
after(async () => {
  for (const tunnel of remote.listDockerTunnels()) remote.closeDockerTunnel(tunnel.vpsId);
  await ssh?.stop();
  await engine?.stop();
  restore();
  await fs.rm(work, { recursive: true, force: true });
});

const vps = () => profiles.getProfile('vps', profiles.saveProfile({
  kind: 'vps', name: `Docker host ${Math.random()}`, host: '127.0.0.1', port: ssh.port, username: ssh.username,
  privateKey: readFileSync(ssh.keys.ed25519, 'utf8'), fingerprint: ssh.hostFingerprint,
}).id);

test('the socket path is the same on both sides and fits Unix socket limits', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  for (const platform of ['darwin', 'linux', 'win32'] as const) assert.equal(remote.dockerSshSocket(id, platform, 501), sshSocket.dockerSshSocket(id, platform, 501));
  assert.ok(remote.dockerSshSocket(id, 'darwin', 4294967294).length < 104);
  assert.throws(() => remote.dockerSshSocket('../../etc'), /saved VPS/);
});

test('a VPS engine is used through the verified SSH tunnel; closing removes the socket', { skip }, async () => {
  const profile = vps();
  const tunnel = await remote.openDockerTunnel(profile, { remoteSocket: engine.socket }, AbortSignal.timeout(20000));
  assert.equal(tunnel.socket, sshSocket.dockerSshSocket(profile.id));
  const info = statSync(path.dirname(tunnel.socket));
  assert.equal(info.mode & 0o777, 0o700, 'the socket folder is private');
  assert.deepEqual(await remote.openDockerTunnel(profile, {}, AbortSignal.timeout(5000)), tunnel, 'a second open reuses the tunnel');

  const workbench = makeDockerWorkbench();
  const context = `vps:${profile.id}`;
  const targets = await workbench.handle({ action: 'targets' });
  assert.ok(targets.remote.some((entry: { name: string; transport: string }) => entry.name === context && entry.transport === 'vps'));
  const state = await workbench.handle({ action: 'readiness', context });
  assert.deepEqual([state.state, state.providerLabel, state.source, state.vpsId, state.startSupported], ['ready', 'Remote over SSH', 'vps', profile.id, false]);
  const images = await workbench.handle({ action: 'images', context });
  assert.ok(images.some((image: { ref: string }) => image.ref === 'fixture/alpine:local'), 'the remote engine lists its images');
  const files = await workbench.handle({ action: 'container-files', context, id: engine.shellId, path: '/data' });
  assert.ok(JSON.stringify(files).includes('report.txt'), 'exec into a remote container works through the tunnel');
  const listed = await makeInventory().containers(context);
  assert.ok(listed.some((row: { name: string }) => row.name === 'vf-fixture-shell'), 'the container inventory reads the remote engine too');
  assert.match(ssh.log, /Accepted publickey/);

  assert.equal(remote.closeDockerTunnel(profile.id), true);
  assert.ok(!existsSync(tunnel.socket));
  await assert.rejects(workbench.handle({ action: 'images', context }), /Connect to this VPS Docker engine first/);
});

test('refuses a changed host key, a missing engine socket and an unsafe socket folder', { skip }, async () => {
  const profile = vps();
  await assert.rejects(remote.openDockerTunnel(profile, { remoteSocket: '/nonexistent/docker.sock' }, AbortSignal.timeout(20000)), /could not open \/nonexistent\/docker\.sock/);
  await assert.rejects(remote.openDockerTunnel(profile, { remoteSocket: 'relative.sock' }, AbortSignal.timeout(20000)), /remoteSocket/);
  assert.equal(remote.listDockerTunnels().length, 0);
  await ssh.rotateHostKey();
  await assert.rejects(remote.openDockerTunnel(profile, { remoteSocket: engine.socket }, AbortSignal.timeout(20000)), /host key does not match/);
  // A socket folder that is group- or world-accessible is never used by the workbench.
  const folder = path.dirname(sshSocket.dockerSshSocket(profile.id));
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  await fs.chmod(folder, 0o755);
  try {
    await fs.writeFile(sshSocket.dockerSshSocket(profile.id), '');
    assert.throws(() => sshSocket.vpsEndpoint(`vps:${profile.id}`), /not a private folder/);
  } finally {
    await fs.rm(sshSocket.dockerSshSocket(profile.id), { force: true });
    await fs.chmod(folder, 0o700);
  }
});
