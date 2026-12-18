// Disposable OpenSSH server for SSH/VPS workbench tests.
// Runs the system sshd as the current user on 127.0.0.1 with throwaway host keys, a throwaway client key set and its own
// authorized_keys. Nothing under ~/.ssh is read or written, and only processes started here are stopped.
import { spawn, spawnSync } from 'node:child_process';
import { connect, createServer } from 'node:net';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const sshdBinary = ['/usr/sbin/sshd', '/usr/local/sbin/sshd', '/opt/homebrew/sbin/sshd'].find((file) => existsSync(file));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** `SHA256:...` fingerprint of a public key file, as ssh-keygen prints it. */
export function keyFingerprint(publicKeyFile) {
  return run('ssh-keygen', ['-l', '-E', 'sha256', '-f', publicKeyFile]).split(/\s+/)[1];
}

function waitForPort(port, timeout = 10000) {
  const started = Date.now();
  return (async () => {
    while (Date.now() - started < timeout) {
      const open = await new Promise((resolve) => {
        const client = connect(port, '127.0.0.1');
        client.once('connect', () => { client.destroy(); resolve(true); });
        client.once('error', () => resolve(false));
      });
      if (open) return;
      await delay(100);
    }
    throw new Error(`sshd did not listen on ${port}`);
  })();
}

/**
 * Start sshd. Returns paths of the generated client keys (ed25519, rsa, passphrase-protected ed25519), the host key
 * fingerprint, and helpers to rotate the host key, start an isolated ssh-agent, and stop everything.
 */
export async function startSshFixture({ passphrase = 'vf-fixture-passphrase' } = {}) {
  if (!sshdBinary) throw new Error('OpenSSH server (sshd) is not installed.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vibeforge-sshd-'));
  const port = await freePort();
  const hostKey = path.join(dir, 'host_ed25519');
  const keys = {
    ed25519: path.join(dir, 'client_ed25519'),
    rsa: path.join(dir, 'client_rsa'),
    protected: path.join(dir, 'client_protected'),
    agent: path.join(dir, 'client_agent'),
  };
  run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'vibeforge-fixture-host', '-f', hostKey]);
  run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'vibeforge-fixture-ed25519', '-f', keys.ed25519]);
  run('ssh-keygen', ['-q', '-t', 'rsa', '-b', '3072', '-N', '', '-C', 'vibeforge-fixture-rsa', '-f', keys.rsa]);
  run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'vibeforge-fixture-protected', '-f', keys.protected]);
  run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'vibeforge-fixture-agent', '-f', keys.agent]);
  const authorized = path.join(dir, 'authorized_keys');
  const publicKeys = await Promise.all(Object.values(keys).map((file) => fs.readFile(`${file}.pub`, 'utf8')));
  await fs.writeFile(authorized, publicKeys.join(''), { mode: 0o600 });
  const config = path.join(dir, 'sshd_config');
  await fs.writeFile(config, [
    `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${hostKey}`, `AuthorizedKeysFile ${authorized}`,
    `PidFile ${path.join(dir, 'sshd.pid')}`, 'UsePAM no', 'StrictModes no', 'PasswordAuthentication no',
    'KbdInteractiveAuthentication no', 'PubkeyAuthentication yes', 'PermitRootLogin no', 'AllowTcpForwarding local',
    'GatewayPorts no', 'X11Forwarding no', 'PermitTTY yes', `Subsystem sftp ${['/usr/libexec/sftp-server', '/usr/lib/openssh/sftp-server', '/usr/lib/ssh/sftp-server'].find((file) => existsSync(file)) ?? 'internal-sftp'}`,
    'LogLevel VERBOSE', '',
  ].join('\n'), { mode: 0o600 });
  run(sshdBinary, ['-t', '-f', config]);
  let server;
  let log = '';
  const start = async () => {
    server = spawn(sshdBinary, ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] });
    server.stderr.on('data', (chunk) => { log = (log + chunk).slice(-8388608); });
    await waitForPort(port);
  };
  // Login sessions outlive a restarted sshd (as on a real server); they are recorded and ended by stop().
  const sessions = new Set();
  const stopServer = async () => {
    if (!server || server.exitCode !== null) return;
    for (const pid of spawnSync('pgrep', ['-P', String(server.pid)], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean)) sessions.add(Number(pid));
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill('SIGTERM');
    await Promise.race([exited, delay(3000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  };
  await start();
  const agents = [];
  return {
    dir, port, host: '127.0.0.1', username: os.userInfo().username, keys, passphrase,
    get hostFingerprint() { return keyFingerprint(`${hostKey}.pub`); },
    get log() { return log; },
    /** Replace the host key (as a reinstalled or impersonated server would) and restart sshd on the same port. */
    async rotateHostKey() {
      await stopServer();
      await fs.rm(hostKey, { force: true });
      await fs.rm(`${hostKey}.pub`, { force: true });
      run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'vibeforge-fixture-host-rotated', '-f', hostKey]);
      await start();
    },
    /** Start an isolated ssh-agent holding only the fixture agent key. Returns its socket path. */
    async startAgent() {
      const socket = path.join(dir, `agent-${agents.length}.sock`);
      const agent = spawn('ssh-agent', ['-D', '-a', socket], { stdio: 'ignore' });
      agents.push(agent);
      for (let attempt = 0; attempt < 50 && !existsSync(socket); attempt++) await delay(100);
      run('ssh-add', ['-q', keys.agent], { env: { ...process.env, SSH_AUTH_SOCK: socket, SSH_ASKPASS: '', DISPLAY: '' } });
      return socket;
    },
    pid: () => server?.pid,
    running: () => Boolean(server && server.exitCode === null),
    async stop() {
      await stopServer();
      for (const pid of sessions) { try { process.kill(pid, 'SIGTERM'); } catch { /* already ended */ } }
      // A session inherits sshd's stderr; release it so this process can exit.
      server?.stderr.destroy();
      for (const agent of agents) if (agent.exitCode === null) agent.kill('SIGTERM');
      await delay(100);
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}
