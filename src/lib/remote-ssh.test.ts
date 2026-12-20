// SSH/VPS workbench: pure parsing, plus the real SSH paths against a disposable local sshd (scripts/ssh-fixture.mjs)
// when OpenSSH server is installed. Nothing under ~/.ssh is used.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createServer, connect } from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { normalizeRemotePath, parseMetrics, parseProcesses, remoteJoin, remoteParent, signalCommand } from './remote/remote-parse.ts';
import { connectSsh, discoverSshFingerprint, execSsh, HostKeyMismatchError, openSshShell } from './remote/ssh.ts';
import { listRemoteDirectory, openRemoteDownload, uploadRemoteFile } from './remote/sftp.ts';
import { listPortForwards, startPortForward, stopPortForward } from './remote/tunnels.ts';
import { getVpsMetrics, listVpsProcesses, signalVpsProcess } from './remote/vps.ts';
import type { VpsProfile } from './remote/profiles';
// @ts-expect-error The fixture is a plain ES module script without type declarations.
import { sshdBinary, startSshFixture } from '../../scripts/ssh-fixture.mjs';

test('Linux metrics parse from procfs sections', () => {
  const metrics = parseMetrics([
    'HOST', 'web-1', 'KERNEL', 'Linux 6.8.0 x86_64', 'OS', 'Ubuntu 24.04 LTS', 'CPU', '4', 'Intel Xeon',
    'STATS', 'cpu  100 0 50 800 50 0 0 0 0 0', '0.10 0.20 0.30 1/200 999', '3600.5 100.0',
    'MEMORY', 'MemTotal: 8000000', 'MemAvailable: 6000000', 'SwapTotal: 1000', 'SwapFree: 500',
    'DISK', '/dev/sda1 100000 40000 60000 40% /',
    'PROCESSES', '  10  5.0  1.0 node', '  11  0.0  0.1 sshd',
  ].join('\n'));
  assert.equal(metrics.hostname, 'web-1');
  assert.equal(metrics.cores, 4);
  assert.equal(metrics.cpuTotal, 1000);
  assert.equal(metrics.cpuIdle, 850);
  assert.deepEqual(metrics.load, ['0.10', '0.20', '0.30']);
  assert.equal(metrics.uptime, 3600.5);
  assert.deepEqual(metrics.memory, { total: 8000000, available: 6000000 });
  assert.deepEqual(metrics.disk, { total: 100000, available: 60000 });
  assert.deepEqual(metrics.processes.map((entry) => entry.name), ['node', 'sshd']);
});

test('macOS metrics parse from sysctl and vm_stat', () => {
  const metrics = parseMetrics([
    'HOST', 'mac', 'KERNEL', 'Darwin 24.6.0 x86_64', 'OS', 'macOS 15.6', 'CPU', '8', 'Intel Core i9',
    'DARWIN', 'load { 1.50 1.25 1.00 }', 'boot { sec = 1000, usec = 0 } Thu', 'now 4600', 'memsize 17179869184',
    'swap total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)', 'cpu 200',
    'Mach Virtual Memory Statistics: (page size of 4096 bytes)', 'Pages free:                               262144.',
    'Pages inactive:                           262144.', 'Pages speculative:                        0.',
    'DISK', '/dev/disk1 1000 500 500 50% /', 'PROCESSES', ' 1 0.0 0.1 launchd',
  ].join('\n'));
  assert.equal(metrics.os, 'macOS 15.6');
  assert.deepEqual(metrics.load, ['1.50', '1.25', '1.00']);
  assert.equal(metrics.uptime, 3600);
  assert.deepEqual(metrics.memory, { total: 16777216, available: 2097152 });
  assert.deepEqual(metrics.swap, { total: 2097152, available: 1048576 });
  assert.equal(metrics.cpuPercent, 25);
});

test('process rows keep the full command line', () => {
  const rows = parseProcesses('  42     1 alice  0.0  0.1    01:02 sleep 300\n bad line\n 43 42 root 12.5 3.0 1-02:03:04 /usr/bin/python3 -m http.server 8000\n');
  assert.deepEqual(rows.map((row) => [row.pid, row.ppid, row.user, row.command]), [[42, 1, 'alice', 'sleep 300'], [43, 42, 'root', '/usr/bin/python3 -m http.server 8000']]);
});

test('signals are restricted to one safe process target', () => {
  assert.equal(signalCommand(1234, 'TERM'), 'kill -s TERM 1234');
  for (const pid of [0, 1, -1, 1.5, '12', Number.NaN]) assert.throws(() => signalCommand(pid, 'TERM'));
  assert.throws(() => signalCommand(1234, 'TERM; rm -rf /'));
  assert.throws(() => signalCommand(1234, 'SEGV'));
});

test('remote paths normalize without escaping root', () => {
  assert.equal(normalizeRemotePath('/srv/../../etc/./x'), '/etc/x');
  assert.equal(normalizeRemotePath('a/b/../c'), 'a/c');
  assert.equal(remoteJoin('/tmp/', 'file.txt'), '/tmp/file.txt');
  assert.equal(remoteParent('/tmp/x'), '/tmp');
  assert.equal(remoteParent('/'), '/');
  for (const name of ['..', 'a/b', '', 'x\ny']) assert.throws(() => remoteJoin('/tmp', name));
  assert.throws(() => normalizeRemotePath('/tmp/\0'));
});

type Fixture = Awaited<ReturnType<typeof startSshFixture>>;
const live = {
  skip: process.env.VIBEFORGE_RELEASE_CI === '1'
    ? 'External SSH fixtures are not provisioned on GitHub-hosted runners'
    : sshdBinary ? false : 'OpenSSH server (sshd) is not installed',
  concurrency: false,
};
let fixture: Fixture;
let fingerprint = '';
const profile = (fields: Partial<VpsProfile>): VpsProfile => ({
  kind: 'vps', id: '00000000-0000-4000-8000-000000000001', name: 'Fixture', host: '127.0.0.1', port: fixture.port,
  username: fixture.username, fingerprint, ...fields,
});
const key = (name: string) => readFileSync(fixture.keys[name], 'utf8');
const signal = () => AbortSignal.timeout(20000);

before(async () => {
  if (live.skip) return;
  if (!sshdBinary) return;
  fixture = await startSshFixture();
  fingerprint = fixture.hostFingerprint;
});
after(async () => { await fixture?.stop(); });

test('host key discovery returns the fingerprint ssh-keygen reports', live, async () => {
  assert.equal(await discoverSshFingerprint('127.0.0.1', fixture.port), fingerprint);
});

test('ed25519, RSA and passphrase-protected keys authenticate', live, async () => {
  for (const fields of [{ privateKey: key('ed25519') }, { privateKey: key('rsa') }, { privateKey: key('protected'), passphrase: fixture.passphrase }]) {
    const connection = await connectSsh(profile(fields), signal());
    const { stdout } = await execSsh(connection, 'whoami', signal());
    connection.end();
    assert.equal(stdout.trim(), fixture.username);
  }
});

test('a protected key without or with a wrong passphrase is explained', live, async () => {
  await assert.rejects(connectSsh(profile({ privateKey: key('protected') }), signal()), /encrypted\. Enter its passphrase/);
  await assert.rejects(connectSsh(profile({ privateKey: key('protected'), passphrase: 'wrong' }), signal()), /could not be read/);
});

test('an isolated SSH agent socket authenticates', live, async () => {
  const socket = await fixture.startAgent();
  const connection = await connectSsh(profile({ useSshAgent: true, agentSocket: socket }), signal());
  const { stdout } = await execSsh(connection, 'echo agent-ok', signal());
  connection.end();
  assert.equal(stdout.trim(), 'agent-ok');
});

test('an interactive PTY runs commands', live, async () => {
  const connection = await connectSsh(profile({ privateKey: key('ed25519') }), signal());
  const channel = await openSshShell(connection, 80, 24);
  let output = '';
  channel.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  channel.write('echo "pty=$(tty | grep -c /dev/)" VF_$((6*7))\n');
  const started = Date.now();
  while (!/pty=1 VF_42/.test(output) && Date.now() - started < 10000) await new Promise((resolve) => setTimeout(resolve, 50));
  channel.close();
  connection.end();
  assert.match(output, /pty=1 VF_42/);
});

test('metrics, process list and a TERM signal work on the server', live, async () => {
  const fields = { privateKey: key('ed25519') };
  const metrics = await getVpsMetrics(profile(fields), signal());
  assert.ok(metrics.hostname);
  assert.ok(metrics.cores > 0);
  assert.ok(metrics.processes.length > 0);
  const connection = await connectSsh(profile(fields), signal());
  const channel = await openSshShell(connection, 80, 24);
  let output = '';
  channel.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  channel.write('echo VF_PID=$$; exec sleep 413\n');
  const started = Date.now();
  while (!/VF_PID=(\d+)/.test(output) && Date.now() - started < 10000) await new Promise((resolve) => setTimeout(resolve, 50));
  const pid = Number(/VF_PID=(\d+)/.exec(output)?.[1]);
  assert.ok(pid > 0, `the remote shell did not report its PID: ${output}`);
  const { processes } = await listVpsProcesses(profile(fields), signal());
  const row = processes.find((entry) => entry.pid === pid);
  assert.ok(row && (process.platform === 'win32' ? row.command.includes('sleep') : row.command.includes('sleep 413')));
  await signalVpsProcess(profile(fields), pid, 'TERM', signal());
  const stopped = Date.now();
  let alive = true;
  while (alive && Date.now() - stopped < 5000) {
    alive = (await listVpsProcesses(profile(fields), signal())).processes.some((entry) => entry.pid === pid);
  }
  channel.close();
  connection.end();
  assert.equal(alive, false);
  await assert.rejects(signalVpsProcess(profile(fields), pid, 'TERM', signal()), /no longer running/);
});

test('SFTP lists, uploads atomically and downloads byte for byte', live, async () => {
  const fields = { privateKey: key('ed25519') };
  const directory = await fs.realpath(await fs.mkdtemp(path.join(fixture.dir, 'files-')));
  const bytes = Buffer.from(Array.from({ length: 300000 }, (_, index) => index % 251));
  const uploaded = await uploadRemoteFile(profile(fields), { directory, name: 'payload.bin' }, Readable.from([bytes]), signal());
  assert.equal(uploaded.size, bytes.length);
  assert.deepEqual(await fs.readFile(path.join(directory, 'payload.bin')), bytes);
  await assert.rejects(uploadRemoteFile(profile(fields), { directory, name: 'payload.bin' }, Readable.from([Buffer.from('x')]), signal()), /already exists/);
  const replaced = await uploadRemoteFile(profile(fields), { directory, name: 'payload.bin', overwrite: true }, Readable.from([Buffer.from('second')]), signal());
  assert.equal(replaced.replaced, true);
  assert.equal(await fs.readFile(path.join(directory, 'payload.bin'), 'utf8'), 'second');
  const listing = await listRemoteDirectory(profile(fields), directory, signal());
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['payload.bin'], 'no partial upload file is left behind');
  const download = await openRemoteDownload(profile(fields), path.join(directory, 'payload.bin'), signal());
  assert.equal(Buffer.from(await new Response(download.stream).arrayBuffer()).toString(), 'second');
  await assert.rejects(listRemoteDirectory(profile(fields), path.join(directory, 'missing'), signal()), /does not exist/);
});

test('a port forward reaches a TCP service behind the server and stops cleanly', live, async () => {
  const fields = { privateKey: key('ed25519') };
  const service = http.createServer((_request, response) => response.end('behind-the-tunnel'));
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const servicePort = (service.address() as { port: number }).port;
  try {
    const forward = await startPortForward(profile(fields), { remoteHost: '127.0.0.1', remotePort: servicePort }, signal());
    assert.notEqual(forward.localPort, servicePort);
    assert.equal(await (await fetch(`http://127.0.0.1:${forward.localPort}/`)).text(), 'behind-the-tunnel');
    assert.equal(listPortForwards(forward.vpsId).find((entry) => entry.id === forward.id)?.stats.connections, 1);
    assert.equal(stopPortForward(forward.id), true);
    const refused = await new Promise((resolve) => {
      const socket = connect(forward.localPort, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(false); });
      socket.once('error', () => resolve(true));
    });
    assert.equal(refused, true);
  } finally {
    service.close();
  }
});

test('a changed host key is refused and names both fingerprints', live, async () => {
  const fields = { privateKey: key('ed25519') };
  const trusted = fingerprint;
  await fixture.rotateHostKey();
  const rotated = fixture.hostFingerprint;
  assert.notEqual(rotated, trusted);
  const error = await connectSsh(profile(fields), signal()).then(() => null, (failure: unknown) => failure);
  assert.ok(error instanceof HostKeyMismatchError);
  assert.equal(error.expected, trusted);
  assert.equal(error.observed, rotated);
  // ssh-keygen agrees with what the client observed.
  const reported = spawnSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', path.join(fixture.dir, 'host_ed25519.pub')], { encoding: 'utf8' }).stdout.split(/\s+/)[1];
  assert.equal(reported, rotated);
  fingerprint = rotated;
});

test('a refused port is explained', live, async () => {
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const port = (closed.address() as { port: number }).port;
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(connectSsh(profile({ port, privateKey: key('ed25519') }), signal()), /refused the connection/);
});
